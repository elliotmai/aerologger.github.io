/*
 * Sky: the sky dome. Aircraft from the last Nearby scan are placed on a dome
 * seen from below, by bearing and elevation from you (elevation = the angle
 * up from the horizon, from altitude and ground distance). The compass turns
 * with the heading you face. Each aircraft leaves a short contrail behind it
 * along its track; aircraft whose registration is already in your logbook get
 * an orange contrail, and an aircraft you have caught before is labeled with the date of the last catch.
 *
 * Loaded after app.js and nearby.js. Uses their globals: $, esc, plural,
 * toast, S, openSpotForm, and window.Nearby (the live feed and its actions).
 * Nothing here calls a new service: scanning still goes through Nearby.scan(),
 * and the Ask bar only fills in a spot form. Nothing is saved until you save it.
 */
(function () {
    const RANGES = [10, 25, 40];          // km, the same choices the map radius offers
    const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const TAU = Math.PI * 2;
    const FT_TO_M = 0.3048;
    const KM_PER_KT_MS = 1.852 / 3600000;
    const TAIL_STEPS = 6;                  // contrail points behind each aircraft
    const TAIL_STEP_MS = 20000;            // 20 s apart: about two minutes of track
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const cv = document.getElementById('dome');
    const ctx = cv.getContext('2d');
    const view = { heading: 0, geo: null, dpr: 1, dirty: true, raf: 0, dragX: null, dragMoved: false };
    let pulses = [];                      // { az, el, t0 }
    let stars = [];
    let cache = { flights: [], at: 0, logRegs: new Map() };
    let lastNotice = '';

    const hasNearby = () => !!window.Nearby;
    const N = () => window.Nearby;
    const isVisible = () => {
        const sec = document.getElementById('screen-sky');
        return !!sec && sec.classList.contains('active');
    };
    const pad3 = (n) => String(Math.round(((n % 360) + 360) % 360)).padStart(3, '0');
    const dirOf = (deg) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
    /** 'Caught before' with the month and day of the last catch when the logbook has one. */
    function caughtLabel(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
        if (!m) return 'Caught before';
        const d = new Date(+m[1], +m[2] - 1, +m[3]);
        const opts = d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' };
        return 'Caught before · ' + d.toLocaleDateString(undefined, opts);
    }
    const norm = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');

    /* ---------------- geometry ---------------- */

    /** Bearing (0 = north, 90 = east) and ground km from the observer to a point. */
    function bearingKm(o, p) {
        const dLat = p.lat - o.lat;
        const dLon = (p.lon - o.lon) * Math.cos((o.lat * Math.PI) / 180);
        const az = (Math.atan2(dLon, dLat) * 180) / Math.PI;
        const km = N().distKm(o, p);
        return { az: (az + 360) % 360, km };
    }

    /** Where an aircraft is on the dome: its bearing and its angle up (degrees). */
    function skyPoint(o, p, f) {
        const { az, km } = bearingKm(o, p);
        const altM = f.alt > 0 ? f.alt * FT_TO_M : 0;
        const el = (Math.atan2(altM, Math.max(km, 0.01) * 1000) * 180) / Math.PI;
        return { az, km, el: Math.min(88, Math.max(2, el)) };
    }

    /** The point a few seconds back along the track, for the contrail. */
    function backAlong(f, base, backMs) {
        if (!f.gspeed || !Number.isFinite(f.track) || !(f.alt > 0)) return null;
        const d = -f.gspeed * KM_PER_KT_MS * backMs;
        const t = (f.track * Math.PI) / 180;
        const lat = base.lat + (d * Math.cos(t)) / 111.32;
        const lon = base.lon + (d * Math.sin(t)) / (111.32 * Math.max(0.2, Math.cos((base.lat * Math.PI) / 180)));
        return { lat, lon };
    }

    function toXY(az, el) {
        const { cx, cy, R } = view.geo;
        const r = R * (1 - el / 90);
        const th = ((az - view.heading) * Math.PI) / 180;
        return { x: cx + r * Math.sin(th), y: cy - r * Math.cos(th) };
    }

    /* ---------------- data for the frame ---------------- */

    function rebuild() {
        const nb = N();
        const o = nb && nb.origin;
        const logged = S.entries ? [...S.entries.values()] : [];
        // Registration -> date of the latest catch of that individual aircraft ('' when the entry has no date).
        cache.logRegs = new Map();
        for (const e of logged) {
            const k = norm(e.aircraftId);
            if (!k) continue;
            const d = String(e.dateSpotted || '');
            if (!cache.logRegs.has(k) || d > cache.logRegs.get(k)) cache.logRegs.set(k, d);
        }
        const rangeKm = nb ? nb.radiusKm : RANGES[0];
        const out = [];
        if (nb && o && nb.fetchedAt) {
            for (const f of nb.flights) {
                const now = nb.projected(f);
                const sp = skyPoint(o, now, f);
                if (sp.km > rangeKm) continue;
                const tail = [];
                for (let k = TAIL_STEPS; k >= 1; k--) {
                    const b = backAlong(f, now, k * TAIL_STEP_MS);
                    if (b) tail.push(skyPoint(o, b, f));
                }
                const reg = norm(f.reg);
                        out.push({
                    f, id: f.id, az: sp.az, el: sp.el, km: sp.km, tail,
                    ground: !(f.alt > 0),
                    loggedBefore: !!reg && cache.logRegs.has(reg),
                    lastCaught: reg ? cache.logRegs.get(reg) || '' : '',
                    code: f.type || nb.label(f) || '',
                });
            }
        }
        cache.flights = out.sort((a, b) => a.km - b.km);
        cache.at = Date.now();
    }

    /* ---------------- drawing ---------------- */

    function layout() {
        const w = cv.clientWidth || 300;
        const h = cv.clientHeight || 300;
        view.dpr = Math.min(window.devicePixelRatio || 1, 2);
        cv.width = Math.round(w * view.dpr);
        cv.height = Math.round(h * view.dpr);
        ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
        // Leave room for the compass labels and the controls above and below the dome.
        const R = Math.max(70, Math.min(w / 2 - 62, h / 2 - 100));
        view.geo = { w, h, cx: w / 2, cy: h / 2, R };
        if (!stars.length) {
            // Fixed, seeded stars so the sky looks the same on every draw.
            let seed = 7;
            const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
            stars = Array.from({ length: 70 }, () => {
                const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.9;
                return { u: Math.cos(a) * r, v: Math.sin(a) * r, s: 0.4 + rnd() * 1.1 };
            });
        }
        view.dirty = true;
        requestFrame();
    }

    function strokeTrail(points, rgb, amax, width) {
        if (points.length < 2) return;
        ctx.lineCap = 'round';
        ctx.lineWidth = width;
        for (let i = 1; i < points.length; i++) {
            const a = toXY(points[i - 1].az, points[i - 1].el);
            const b = toXY(points[i].az, points[i].el);
            ctx.strokeStyle = `rgba(${rgb},${((amax * i) / points.length).toFixed(3)})`;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
    }

    function draw(now) {
        if (!view.geo) return;
        const { w, h, cx, cy, R } = view.geo;
        ctx.clearRect(0, 0, w, h);

        // The dome: dark overhead, a lit band at the horizon.
        ctx.save();
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.clip();
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
        g.addColorStop(0, '#04131f');
        g.addColorStop(0.55, '#0a2d4b');
        g.addColorStop(0.86, '#1d5a82');
        g.addColorStop(0.95, '#c4553a');
        g.addColorStop(1, '#f0743a');
        ctx.fillStyle = g;
        ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);

        for (const s of stars) {
            const r = Math.hypot(s.u, s.v);
            if (r > 0.85) continue;
            ctx.fillStyle = `rgba(241,236,226,${((1 - r) * 0.7).toFixed(3)})`;
            ctx.beginPath(); ctx.arc(cx + s.u * R, cy + s.v * R, s.s, 0, TAU); ctx.fill();
        }

        // Elevation rings at 30 and 60 degrees.
        ctx.setLineDash([3, 6]);
        ctx.strokeStyle = 'rgba(241,236,226,0.16)';
        ctx.lineWidth = 1;
        for (const el of [30, 60]) { ctx.beginPath(); ctx.arc(cx, cy, R * (1 - el / 90), 0, TAU); ctx.stroke(); }
        ctx.setLineDash([]);

        // Contrails: orange for aircraft already in your logbook, pale for the rest.
        for (const a of cache.flights) {
            if (a.loggedBefore) strokeTrail(a.tail.concat([{ az: a.az, el: a.el }]), '255,160,106', 0.85, 2.2);
        }
        for (const a of cache.flights) {
            if (!a.loggedBefore) strokeTrail(a.tail.concat([{ az: a.az, el: a.el }]), '241,236,226', 0.5, 1.4);
        }

        pulses = pulses.filter((p) => now - p.t0 < 900);
        for (const p of pulses) {
            const k = (now - p.t0) / 900;
            const q = toXY(p.az, p.el);
            ctx.beginPath(); ctx.arc(q.x, q.y, 12 + k * 40, 0, TAU);
            ctx.strokeStyle = `rgba(255,160,106,${(0.9 * (1 - k)).toFixed(3)})`;
            ctx.lineWidth = 2.5; ctx.stroke();
        }
        ctx.restore();

        // Blips. Drawn after the clip so the labels can sit on the horizon.
        const selId = N() ? N().selected : null;
        const placed = [];
        const free = (x, y, w, h) => {
            if (placed.some((r) => x < r.x + r.w && x + w > r.x && y - h / 2 < r.y + r.h / 2 && y + h / 2 > r.y - r.h / 2)) return false;
            placed.push({ x, y, w, h });
            return true;
        };
        for (const a of [...cache.flights].sort((x, y) => (y.id === selId) - (x.id === selId))) {
            const p = toXY(a.az, a.el);
            const sel = a.id === selId;
            const col = sel || a.loggedBefore ? '#ffa06a' : '#f1ece2';
            ctx.beginPath(); ctx.arc(p.x, p.y, sel ? 14 : 10, 0, TAU);
            ctx.strokeStyle = sel ? '#ffa06a' : 'rgba(241,236,226,0.45)';
            ctx.lineWidth = sel ? 2.5 : 1.5; ctx.stroke();
            ctx.beginPath(); ctx.arc(p.x, p.y, sel ? 6 : 4.5, 0, TAU);
            ctx.fillStyle = a.ground ? '#56656E' : col; ctx.fill();
            ctx.font = "600 12px 'IBM Plex Sans', system-ui, sans-serif";
            ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
            ctx.shadowColor = 'rgba(3,12,20,0.95)'; ctx.shadowBlur = 6;
            ctx.fillStyle = '#f1ece2';
            const codeY = p.y - (a.loggedBefore ? 6 : 0);
            const code = a.code || '?';
            if (a.id === selId || free(p.x + 13, codeY, ctx.measureText(code).width, 14)) ctx.fillText(code, p.x + 13, codeY);
            if (a.loggedBefore) {
                ctx.font = "600 11px 'IBM Plex Sans', system-ui, sans-serif";
                const t = caughtLabel(a.lastCaught);
                const w = ctx.measureText(t).width;
                if (a.id === selId || free(p.x + 13, p.y + 9, w, 13)) { ctx.fillStyle = '#ffa06a'; ctx.fillText(t, p.x + 13, p.y + 9); }
            }
            ctx.shadowBlur = 0;
        }

        // Horizon edge and zenith mark.
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU);
        ctx.strokeStyle = 'rgba(255,160,106,0.75)'; ctx.lineWidth = 2; ctx.stroke();
        ctx.strokeStyle = 'rgba(241,236,226,0.5)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy); ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6); ctx.stroke();

        // Compass ring: ticks and letters turn with the heading.
        ctx.beginPath(); ctx.arc(cx, cy, R + 12, 0, TAU);
        ctx.strokeStyle = 'rgba(241,236,226,0.28)'; ctx.lineWidth = 1; ctx.stroke();
        for (let d = 0; d < 360; d += 5) {
            const th = ((d - view.heading) * Math.PI) / 180;
            const major = d % 30 === 0;
            const r1 = R + 12, r2 = R + 12 + (major ? 9 : 5);
            ctx.beginPath();
            ctx.moveTo(cx + r1 * Math.sin(th), cy - r1 * Math.cos(th));
            ctx.lineTo(cx + r2 * Math.sin(th), cy - r2 * Math.cos(th));
            ctx.strokeStyle = major ? 'rgba(241,236,226,0.7)' : 'rgba(241,236,226,0.3)';
            ctx.stroke();
        }
        ctx.font = "600 15px 'Unbounded', 'IBM Plex Sans', system-ui, sans-serif";
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (const [lab, d] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
            const th = ((d - view.heading) * Math.PI) / 180;
            const r = R + 40;
            ctx.fillStyle = lab === 'N' ? '#ffa06a' : '#f1ece2';
            ctx.fillText(lab, cx + r * Math.sin(th), cy - r * Math.cos(th));
        }
        // Fixed index: straight ahead is always the top of the dome.
        ctx.beginPath(); ctx.moveTo(cx, cy - R - 20); ctx.lineTo(cx, cy - R - 30);
        ctx.strokeStyle = '#f0743a'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
        view.dirty = false;
        if (pulses.length) requestFrame();
    }

    function requestFrame() {
        if (view.raf) return;
        view.raf = requestAnimationFrame((t) => { view.raf = 0; draw(t); });
    }

    /* ---------------- HUD and notices ---------------- */

    function renderHud() {
        const nb = N();
        const range = nb ? nb.radiusKm : RANGES[0];
        const idx = RANGES.indexOf(range);
        document.getElementById('rVal').textContent = `${range} km`;
        document.getElementById('rOut').disabled = idx <= 0;
        document.getElementById('rIn').disabled = idx < 0 || idx >= RANGES.length - 1;
        const h = pad3(view.heading);
        document.getElementById('facing').textContent = `Facing ${h}° ${dirOf(view.heading)}`;

        const btn = document.getElementById('skyScan');
        const fetched = nb && nb.fetchedAt;
        const wait = nb ? Math.ceil((nb.cooldownUntil - Date.now()) / 1000) : 0;
        const scanning = nb && nb.scanning;
        btn.disabled = !nb || scanning || wait > 0;
        btn.textContent = scanning ? 'Scanning…' : wait > 0 ? `Scan in ${wait} s` : fetched ? 'Scan again' : 'Scan the sky';

        const count = cache.flights.length;
        const countEl = document.getElementById('skyCount');
        countEl.textContent = !fetched ? '' : count ? `${plural(count, 'aircraft', 'aircraft')} in ${range} km` : `Nothing in ${range} km`;

        document.getElementById('skyStatus').textContent = document.getElementById('nearbyStatus').textContent;
        renderNotice(nb, range, fetched, count);
    }

    function renderNotice(nb, range, fetched, count) {
        const box = document.getElementById('skyNotice');
        let html = '';
        if (!nb) {
            html = '<h2>Aircraft aren’t available here</h2><p>The live feed did not load. Your logbook still works.</p>';
        } else if (nb.scanning) {
            html = '<h2>Listening for aircraft</h2><p>Checking the sky around you.</p>';
        } else if (nb.error && !fetched) {
            html = `<h2>The live feed is unavailable</h2><p>${esc(nb.error)}</p><button type="button" class="btn btn-primary" data-sky-act="retry">Try again</button>`;
        } else if (!fetched) {
            html = '<h2>Scan the sky to see what’s overhead</h2><p>A scan costs Flightradar24 credits, so it only runs when you press Scan.</p>';
        } else if (!count) {
            const next = RANGES.find((r) => r > range);
            html = `<h2>Nothing within ${range} km</h2><p>Nothing is in range right now.${next ? ' Widen it to see more.' : ''}</p>` +
                (next ? `<button type="button" class="btn btn-secondary" data-sky-act="widen">Widen to ${next} km</button>` : '');
        } else if (nb.scannedKm && range > nb.scannedKm) {
            html = `<h2>Scan again to see out to ${range} km</h2><p>The last scan covered ${nb.scannedKm} km.</p>`;
        }
        if (html === lastNotice) { box.hidden = !html; return; }
        lastNotice = html;
        box.innerHTML = html;
        box.hidden = !html;
    }

    /* ---------------- sheet for one aircraft ---------------- */

    function openSheet(id) {
        const nb = N();
        const a = cache.flights.find((x) => x.id === id) || null;
        const f = nb && nb.flights.find((x) => x.id === id);
        if (!f) return;
        if (nb) nb.selected = id;
        const sheet = document.getElementById('skySheet');
        const typeName = nb.typeName(f) || f.type || 'Unknown type';
        const regSpots = [...S.entries.values()].filter((e) => norm(e.aircraftId) && norm(e.aircraftId) === norm(f.reg)).length;
        const km = a ? a.km : (nb.origin ? nb.distKm(nb.origin, nb.projected(f)) : null);
        const bearing = a ? `${dirOf(a.az)} ${pad3(a.az)}°, ${Math.round(a.el)}° up` : '';
        const route = f.orig || f.dest ? `${f.orig || '?'} to ${f.dest || '?'}` : '';
        const logLine = regSpots
            ? `${caughtLabel(cache.logRegs.get(norm(f.reg)))}. ${plural(regSpots, 'spot')} for this aircraft`
            : '';
        document.getElementById('skySheetBody').innerHTML = `
            <div class="sheet-head">
                <div class="sky-sheet-title">
                    <p class="sheet-kicker">${esc(f.reg || nb.label(f))}</p>
                    <h2 id="skySheetTitle">${esc(typeName)}</h2>
                    <p class="sub">${esc([nb.airlineName(f.airline) || f.airline, f.flight && f.flight !== f.reg ? f.flight : ''].filter(Boolean).join(' · '))}</p>
                </div>
                <button type="button" class="icon-btn" data-close aria-label="Close details"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button>
            </div>
            <div class="sheet-scroll">
                <dl class="kv">
                    <div><dt>Distance</dt><dd>${km == null ? 'Unknown' : km.toFixed(1) + ' km'}</dd></div>
                    <div><dt>Altitude</dt><dd>${f.alt > 0 ? Math.round(f.alt).toLocaleString('en-US') + ' ft' : 'On the ground'}</dd></div>
                    ${bearing ? `<div><dt>Bearing</dt><dd>${esc(bearing)}</dd></div>` : ''}
                    ${f.gspeed ? `<div><dt>Speed</dt><dd>${Math.round(f.gspeed)} kt</dd></div>` : ''}
                    ${route ? `<div><dt>Route</dt><dd>${esc(route)}</dd></div>` : ''}
                    ${logLine ? `<div><dt>In your logbook</dt><dd>${esc(logLine)}</dd></div>` : ''}
                </dl>
                <div class="sheet-actions">
                    <button type="button" class="btn btn-primary" data-sky-act="log" data-id="${esc(id)}">Log this aircraft</button>
                </div>
            </div>`;
        if (!sheet.open) sheet.showModal();
        setTimeout(() => { const t = document.getElementById('skySheetTitle'); if (t) t.focus(); }, 30);
        requestFrame();
    }

    /* ---------------- Ask bar ---------------- */

    /** Plain words, no AI: "Log the A320 from Ridge Hill" matches a live aircraft or a type. */
    function ask(text) {
        const nb = N();
        const raw = String(text || '').trim();
        if (!raw) { toast('Type what to log, like “Log the A320 from Ridge Hill”.'); return; }
        const from = /\bfrom\s+(.+)$/i.exec(raw);
        const place = from ? from[1].trim() : '';
        const rest = raw.replace(/\bfrom\s+.+$/i, '').replace(/^\s*log\s+(the\s+)?/i, '').trim();
        const words = rest.split(/\s+/).filter(Boolean).map(norm);
        const live = nb ? nb.flights.find((f) => words.some((w) => w && (norm(f.type) === w || norm(f.reg) === w || norm(f.flight) === w || norm(f.callsign) === w))) : null;
        if (live) {
            nb.logFlight(live.id);
            if (place) setLocation(place);
            return;
        }
        const type = words.find((w) => /^[A-Z]\d{2,3}[A-Z]?$/.test(w) || /^[A-Z]{1,2}\d{2,4}$/.test(w));
        if (type) {
            openSpotForm(null);
            document.getElementById('aircraftType').value = type;
            if (place) setLocation(place);
            toast(`Filled in ${type}. Check it and save.`);
            return;
        }
        toast('No live aircraft or type matched that. Try a type, like “Log the A320”, or pick one from the list.', 'error');
    }
    function setLocation(place) {
        const el = document.getElementById('location');
        if (el) el.value = place;
    }

    /* ---------------- zoom, heading, keyboard ---------------- */

    function setRange(km) {
        if (!hasNearby()) return;
        N().setRadius(km);
        renderHud();
        requestFrame();
    }
    function stepRange(dir) {
        if (!hasNearby()) return;
        const i = RANGES.indexOf(N().radiusKm);
        const j = Math.min(RANGES.length - 1, Math.max(0, i + dir));
        if (j !== i) setRange(RANGES[j]);
    }
    function turn(deg) {
        view.heading = ((view.heading + deg) % 360 + 360) % 360;
        renderHud();
        requestFrame();
    }
    /** The aircraft closest to you, for Enter on the dome and for the list. */
    function nearest() {
        return cache.flights.length ? cache.flights[0] : null;
    }

    cv.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') { turn(-15); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { turn(15); e.preventDefault(); }
        else if (e.key === '+' || e.key === '=') { stepRange(1); e.preventDefault(); }
        else if (e.key === '-' || e.key === '_') { stepRange(-1); e.preventDefault(); }
        else if (e.key === 'n' || e.key === 'N') { view.heading = 0; renderHud(); requestFrame(); }
        else if (e.key === 'Enter' || e.key === ' ') {
            const a = nearest();
            if (a) { e.preventDefault(); openSheet(a.id); }
        }
    });

    // Drag the dome to turn the compass; a short press on a blip opens it.
    cv.addEventListener('pointerdown', (e) => {
        view.dragX = e.clientX;
        view.dragMoved = false;
        cv.setPointerCapture && cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
        if (view.dragX === null) return;
        const dx = e.clientX - view.dragX;
        if (Math.abs(dx) > 4) view.dragMoved = true;
        if (view.dragMoved) { view.heading = ((view.heading - dx * 0.35) % 360 + 360) % 360; view.dragX = e.clientX; renderHud(); requestFrame(); }
    });
    cv.addEventListener('pointerup', (e) => {
        const wasDrag = view.dragMoved;
        view.dragX = null;
        view.dragMoved = false;
        if (wasDrag) return;
        const rect = cv.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        let best = null, bd = 22;
        for (const a of cache.flights) {
            const p = toXY(a.az, a.el);
            const d = Math.hypot(p.x - x, p.y - y);
            if (d < bd) { bd = d; best = a; }
        }
        if (best) openSheet(best.id);
    });
    cv.addEventListener('pointercancel', () => { view.dragX = null; view.dragMoved = false; });

    /* ---------------- wiring ---------------- */

    document.getElementById('rotL').addEventListener('click', () => turn(-15));
    document.getElementById('rotR').addEventListener('click', () => turn(15));
    document.getElementById('north').addEventListener('click', () => { view.heading = 0; renderHud(); requestFrame(); });
    document.getElementById('rIn').addEventListener('click', () => stepRange(1));
    document.getElementById('rOut').addEventListener('click', () => stepRange(-1));
    document.getElementById('skyScan').addEventListener('click', () => { if (hasNearby()) N().scan(); });
    document.getElementById('skyLocate').addEventListener('click', () => { if (hasNearby()) N().locate(); });

    document.getElementById('skyNotice').addEventListener('click', (e) => {
        const b = e.target.closest('[data-sky-act]');
        if (!b || !hasNearby()) return;
        if (b.dataset.skyAct === 'retry') N().scan();
        if (b.dataset.skyAct === 'widen') stepRange(1);
    });

    document.getElementById('skySheet').addEventListener('click', (e) => {
        const dlg = document.getElementById('skySheet');
        if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }
        const b = e.target.closest('[data-sky-act="log"]');
        if (!b || !hasNearby()) return;
        dlg.close();
        N().logFlight(b.dataset.id);
    });

    document.getElementById('askForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('askIn');
        ask(input.value);
    });

    // Picks from the list open the dome's sheet (the map keeps its own card).
    if (hasNearby()) N().onPick = (id) => { openSheet(id); return true; };

    document.addEventListener('nearby:change', () => {
        rebuild();
        renderHud();
        requestFrame();
    });
    document.addEventListener('sky:show', () => {
        rebuild();
        layout();
        renderHud();
    });
    window.addEventListener('resize', () => { if (isVisible()) layout(); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (isVisible()) layout(); }).observe(cv);

    // Positions drift between scans: redraw once a second while the dome is showing.
    setInterval(() => { if (isVisible() && cache.flights.length) { rebuild(); requestFrame(); } }, 1000);

    layout();
    rebuild();
    renderHud();
})();
