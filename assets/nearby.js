/*
 * Nearby: aircraft around you right now, from Flightradar24, and one tap to
 * log one. Loaded after app.js and uses its helpers ($, esc, toast,
 * openSpotForm, auth, S).
 *
 * Live data comes through Hive's Supabase function aerologger-fr24, which
 * holds the FR24 key and keeps the credit budget (8 credits per aircraft
 * returned), so the page only scans when asked. Between scans each aircraft
 * keeps moving along its last track and speed, so the map stays useful for a
 * couple of minutes without spending anything.
 */
(function () {
    const FN_URL = 'https://fcjiummxpacwriwopcho.supabase.co/functions/v1/aerologger-fr24';
    const LEAFLET = {
        js: ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js', 'sha384-NElt3Op+9NBMCYaef5HxeJmU4Xeard/Lku8ek6hoPTvYkQPh3zLIrJP7KiRocsxO'],
        css: ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css', 'sha384-c6Rcwz4e4CITMbu/NBmnNS8yN2sC3cUElMEMfP3vqqKFp7GOYaaBBCqmaWBjmkjb'],
    };
    const STALE_MS = 3 * 60 * 1000;
    const KM_PER_KT_MS = 1.852 / 3600000;

    // ICAO type designators → the names people write in a logbook.
    const TYPES = {
        A19N: 'Airbus A319neo', A20N: 'Airbus A320neo', A21N: 'Airbus A321neo', A318: 'Airbus A318', A319: 'Airbus A319', A320: 'Airbus A320', A321: 'Airbus A321',
        A332: 'Airbus A330-200', A333: 'Airbus A330-300', A338: 'Airbus A330-800neo', A339: 'Airbus A330-900neo', A342: 'Airbus A340-200', A343: 'Airbus A340-300', A345: 'Airbus A340-500', A346: 'Airbus A340-600',
        A359: 'Airbus A350-900', A35K: 'Airbus A350-1000', A388: 'Airbus A380-800', A306: 'Airbus A300-600', A310: 'Airbus A310', BCS1: 'Airbus A220-100', BCS3: 'Airbus A220-300',
        B712: 'Boeing 717-200', B721: 'Boeing 727-100', B722: 'Boeing 727-200', B732: 'Boeing 737-200', B733: 'Boeing 737-300', B734: 'Boeing 737-400', B735: 'Boeing 737-500',
        B736: 'Boeing 737-600', B737: 'Boeing 737-700', B738: 'Boeing 737-800', B739: 'Boeing 737-900', B37M: 'Boeing 737 MAX 7', B38M: 'Boeing 737 MAX 8', B39M: 'Boeing 737 MAX 9', B3XM: 'Boeing 737 MAX 10',
        B742: 'Boeing 747-200', B744: 'Boeing 747-400', B748: 'Boeing 747-8', B752: 'Boeing 757-200', B753: 'Boeing 757-300', B762: 'Boeing 767-200', B763: 'Boeing 767-300', B764: 'Boeing 767-400',
        B772: 'Boeing 777-200', B77L: 'Boeing 777-200LR', B773: 'Boeing 777-300', B77W: 'Boeing 777-300ER', B778: 'Boeing 777-8', B779: 'Boeing 777-9', B788: 'Boeing 787-8', B789: 'Boeing 787-9', B78X: 'Boeing 787-10',
        MD11: 'McDonnell Douglas MD-11', MD82: 'McDonnell Douglas MD-82', MD83: 'McDonnell Douglas MD-83', MD88: 'McDonnell Douglas MD-88', MD90: 'McDonnell Douglas MD-90', DC10: 'McDonnell Douglas DC-10', DC93: 'Douglas DC-9-30',
        E170: 'Embraer E170', E75L: 'Embraer E175', E75S: 'Embraer E175', E190: 'Embraer E190', E195: 'Embraer E195', E290: 'Embraer E190-E2', E295: 'Embraer E195-E2', E145: 'Embraer ERJ-145', E135: 'Embraer ERJ-135', E45X: 'Embraer ERJ-145XR',
        CRJ2: 'Bombardier CRJ200', CRJ7: 'Bombardier CRJ700', CRJ9: 'Bombardier CRJ900', CRJX: 'Bombardier CRJ1000', DH8D: 'De Havilland Dash 8-400', DH8C: 'De Havilland Dash 8-300', AT72: 'ATR 72', AT76: 'ATR 72-600', AT75: 'ATR 72-500', AT45: 'ATR 42-500',
        C130: 'Lockheed C-130 Hercules', C30J: 'Lockheed Martin C-130J', C17: 'Boeing C-17 Globemaster III', C5M: 'Lockheed C-5M Super Galaxy', K35R: 'Boeing KC-135R', KC46: 'Boeing KC-46 Pegasus', E3TF: 'Boeing E-3 Sentry', P8: 'Boeing P-8 Poseidon', F16: 'General Dynamics F-16', F35: 'Lockheed Martin F-35', T38: 'Northrop T-38 Talon', B52: 'Boeing B-52', V22: 'Bell Boeing V-22 Osprey',
        C172: 'Cessna 172', C182: 'Cessna 182', C152: 'Cessna 152', C208: 'Cessna 208 Caravan', C25A: 'Cessna Citation CJ2', C25B: 'Cessna Citation CJ3', C525: 'Cessna Citation CJ1', C560: 'Cessna Citation V', C56X: 'Cessna Citation Excel', C68A: 'Cessna Citation Latitude', C700: 'Cessna Citation Longitude', C750: 'Cessna Citation X',
        PC12: 'Pilatus PC-12', PC24: 'Pilatus PC-24', SR22: 'Cirrus SR22', SF50: 'Cirrus Vision Jet', BE20: 'Beechcraft King Air 200', B350: 'Beechcraft King Air 350', BE9L: 'Beechcraft King Air 90', BE36: 'Beechcraft Bonanza', PA28: 'Piper PA-28', PA32: 'Piper PA-32', P28A: 'Piper PA-28 Cherokee',
        GLF4: 'Gulfstream IV', GLF5: 'Gulfstream V', GLF6: 'Gulfstream G650', GL7T: 'Bombardier Global 7500', GLEX: 'Bombardier Global Express', GL5T: 'Bombardier Global 5000', CL30: 'Bombardier Challenger 300', CL35: 'Bombardier Challenger 350', CL60: 'Bombardier Challenger 600', LJ45: 'Learjet 45', LJ75: 'Learjet 75',
        E55P: 'Embraer Phenom 300', E50P: 'Embraer Phenom 100', E545: 'Embraer Legacy 450', E550: 'Embraer Praetor 600', HDJT: 'Honda HondaJet', FA7X: 'Dassault Falcon 7X', FA8X: 'Dassault Falcon 8X', F900: 'Dassault Falcon 900', F2TH: 'Dassault Falcon 2000',
        EC35: 'Airbus H135', EC45: 'Airbus H145', EC30: 'Airbus H130', AS50: 'Airbus AS350', B06: 'Bell 206', B407: 'Bell 407', B429: 'Bell 429', S76: 'Sikorsky S-76', H60: 'Sikorsky UH-60 Black Hawk', R44: 'Robinson R44', R66: 'Robinson R66',
        AN12: 'Antonov An-12', A124: 'Antonov An-124', A225: 'Antonov An-225', IL76: 'Ilyushin Il-76', BLCF: 'Boeing 747 Dreamlifter', BELF: 'Airbus Beluga', CONC: 'Concorde',
    };

    // Airlines by ICAO code; anything else comes back named from FR24.
    const AIRLINES = {
        AAL: 'American Airlines', DAL: 'Delta Air Lines', UAL: 'United Airlines', SWA: 'Southwest Airlines', ASA: 'Alaska Airlines', JBU: 'JetBlue', NKS: 'Spirit Airlines', FFT: 'Frontier Airlines', AAY: 'Allegiant Air', HAL: 'Hawaiian Airlines', SCX: 'Sun Country Airlines', MXY: 'Breeze Airways',
        ENY: 'Envoy Air', SKW: 'SkyWest Airlines', RPA: 'Republic Airways', ASH: 'Mesa Airlines', EDV: 'Endeavor Air', JIA: 'PSA Airlines', PDT: 'Piedmont Airlines', GJS: 'GoJet Airlines', ASQ: 'ExpressJet', QXE: 'Horizon Air', AWI: 'Air Wisconsin', CPZ: 'Compass Airlines',
        FDX: 'FedEx Express', UPS: 'UPS Airlines', GTI: 'Atlas Air', ABX: 'ABX Air', ATN: 'Air Transport International', CKS: 'Kalitta Air', PAC: 'Polar Air Cargo', NCR: 'National Airlines', WGN: 'Western Global Airlines', CLX: 'Cargolux', SOO: 'Southern Air', AJT: 'Amerijet', MTN: 'Mountain Air Cargo',
        ACA: 'Air Canada', WJA: 'WestJet', ROU: 'Air Canada Rouge', JZA: 'Jazz Aviation', AMX: 'Aeroméxico', VOI: 'Volaris', VIV: 'Viva Aerobus', CMP: 'Copa Airlines', AVA: 'Avianca', LAN: 'LATAM Airlines', TAM: 'LATAM Brasil', GLO: 'Gol', AZU: 'Azul',
        BAW: 'British Airways', VIR: 'Virgin Atlantic', AFR: 'Air France', KLM: 'KLM', DLH: 'Lufthansa', SWR: 'Swiss', AUA: 'Austrian Airlines', IBE: 'Iberia', AEA: 'Air Europa', EIN: 'Aer Lingus', TAP: 'TAP Air Portugal', SAS: 'SAS', FIN: 'Finnair', ICE: 'Icelandair', THY: 'Turkish Airlines', RYR: 'Ryanair', EZY: 'easyJet',
        UAE: 'Emirates', QTR: 'Qatar Airways', ETD: 'Etihad Airways', SVA: 'Saudia', ELY: 'El Al', QFA: 'Qantas', ANZ: 'Air New Zealand', JAL: 'Japan Airlines', ANA: 'All Nippon Airways', KAL: 'Korean Air', AAR: 'Asiana Airlines', CPA: 'Cathay Pacific', SIA: 'Singapore Airlines', EVA: 'EVA Air', CAL: 'China Airlines', CCA: 'Air China', CES: 'China Eastern', CSN: 'China Southern', AIC: 'Air India', PAL: 'Philippine Airlines',
        RCH: 'US Air Force (Air Mobility Command)', CNV: 'US Navy', PAT: 'US Army', CGX: 'US Coast Guard', NJE: 'NetJets Europe', EJA: 'NetJets', LXJ: 'Flexjet', XOJ: 'XOJET', TWY: 'Solairus Aviation', JSX: 'JSX',
    };

    const N = {
        map: null, layer: null, markers: new Map(), flights: [], airlines: {}, fetchedAt: 0,
        selected: null, center: null, me: null, meMarker: null, radiusKm: 25, scanning: false,
        cooldownUntil: 0, tick: null, leaflet: null,
    };

    const store2 = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };

    /* -------------------------------------------------------------- */
    /* Loading Leaflet on first visit                                  */
    /* -------------------------------------------------------------- */

    function loadLeaflet() {
        if (window.L) return Promise.resolve(window.L);
        if (N.leaflet) return N.leaflet;
        N.leaflet = new Promise((resolve, reject) => {
            const css = document.createElement('link');
            css.rel = 'stylesheet'; css.href = LEAFLET.css[0]; css.integrity = LEAFLET.css[1]; css.crossOrigin = 'anonymous';
            document.head.appendChild(css);
            const js = document.createElement('script');
            js.src = LEAFLET.js[0]; js.integrity = LEAFLET.js[1]; js.crossOrigin = 'anonymous';
            js.onload = () => resolve(window.L);
            js.onerror = () => { N.leaflet = null; reject(new Error('map')); };
            document.head.appendChild(js);
        });
        return N.leaflet;
    }

    const dark = () => window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

    async function ensureMap() {
        if (N.map) { N.map.invalidateSize(); return N.map; }
        let L;
        try { L = await loadLeaflet(); } catch (e) {
            $('#nearbyStatus').textContent = 'The map could not load. Check your connection and try again.';
            return null;
        }
        const saved = (store2.get('nearbyCenter') || '').split(',').map(Number);
        const start = saved.length === 2 && saved.every(Number.isFinite) ? saved : [32.897, -97.038];
        N.center = { lat: start[0], lon: start[1] };
        N.map = L.map('nearbyMap', { zoomControl: true, attributionControl: true, worldCopyJump: true }).setView(start, saved.length === 2 ? 10 : 9);
        // Esri's grey canvas: quiet enough that the aircraft stand out, and no key needed.
        N.map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
        const tone = dark() ? 'Dark' : 'Light';
        const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_' + tone + '_Gray_';
        L.tileLayer(esri + 'Base/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 16,
            attribution: 'Map &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors · Aircraft from Flightradar24',
        }).addTo(N.map);
        L.tileLayer(esri + 'Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 }).addTo(N.map);
        N.layer = L.layerGroup().addTo(N.map);
        N.ring = L.circle(start, { radius: N.radiusKm * 1000, color: '#066F88', weight: 1.5, fill: false, dashArray: '4 6', interactive: false }).addTo(N.map);
        N.map.on('moveend', () => {
            const c = N.map.getCenter();
            N.center = { lat: c.lat, lon: c.lng };
            N.ring.setLatLng(c);
            store2.set('nearbyCenter', `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`);
        });
        N.map.on('click', () => select(null));
        const tags = () => N.map.getContainer().classList.toggle('few-tags', N.map.getZoom() < 9);
        N.map.on('zoomend', tags); tags();
        return N.map;
    }

    /* -------------------------------------------------------------- */
    /* Where you are                                                   */
    /* -------------------------------------------------------------- */

    function locate(thenScan) {
        if (!navigator.geolocation) {
            $('#nearbyStatus').textContent = 'This browser can’t share your location. Move the map to where you are, then scan.';
            return;
        }
        const btn = $('#nearbyLocate');
        btn.disabled = true;
        $('#nearbyStatus').textContent = 'Finding you…';
        navigator.geolocation.getCurrentPosition((pos) => {
            btn.disabled = false;
            N.me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
            store2.set('nearbyLocated', '1');
            N.map.setView([N.me.lat, N.me.lon], 10);
            N.center = { ...N.me };
            if (N.meMarker) N.meMarker.setLatLng([N.me.lat, N.me.lon]);
            else N.meMarker = L.circleMarker([N.me.lat, N.me.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#E7995D', fillOpacity: 1, interactive: false }).addTo(N.map);
            if (thenScan) scan(); else status();
        }, (err) => {
            btn.disabled = false;
            $('#nearbyStatus').textContent = err.code === 1
                ? 'Location is off for AeroLogger. Allow it in your browser’s site settings, or move the map to where you are and scan.'
                : 'Couldn’t find your location just now. Move the map to where you are and scan.';
        }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
    }

    /* -------------------------------------------------------------- */
    /* Scanning                                                        */
    /* -------------------------------------------------------------- */

    async function scan() {
        if (N.scanning || Date.now() < N.cooldownUntil) return;
        if (!auth.currentUser) return;
        const map = await ensureMap();
        if (!map) return;
        N.scanning = true;
        renderControls();
        $('#nearbyStatus').textContent = 'Scanning the sky…';
        const at = N.center || { lat: map.getCenter().lat, lon: map.getCenter().lng };
        let failed = false;
        try {
            const token = await auth.currentUser.getIdToken();
            const res = await fetch(FN_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
                body: JSON.stringify({ lat: at.lat, lon: at.lon, radiusKm: N.radiusKm }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                failed = true;
                if (body.retryIn) N.cooldownUntil = Date.now() + body.retryIn * 1000;
                $('#nearbyStatus').textContent = body.code === 'not-configured'
                    ? 'Live aircraft aren’t switched on yet. They appear here once the Flightradar24 key is added.'
                    : (body.error || 'Couldn’t reach Flightradar24 right now. Try again in a minute.');
                return;
            }
            N.flights = (body.flights || []).filter((f) => Number.isFinite(f.lat) && Number.isFinite(f.lon));
            N.airlines = Object.assign(N.airlines, body.airlines || {});
            N.fetchedAt = Date.now();
            N.scanCenter = at;
            N.lastCredits = body.credits || 0;
            N.cooldownUntil = Date.now() + 15000;
            if (N.selected && !N.flights.some((f) => f.id === N.selected)) N.selected = null;
            draw();
            startTicking();
        } catch (e) {
            failed = true;
            $('#nearbyStatus').textContent = 'Couldn’t reach Flightradar24 right now. Check your connection and try again.';
        } finally {
            N.scanning = false;
            renderControls();
            if (!failed) status();
        }
    }

    /* -------------------------------------------------------------- */
    /* Drawing                                                         */
    /* -------------------------------------------------------------- */

    const typeName = (f) => (f.type && TYPES[f.type]) || f.type || '';
    const airlineName = (code) => (code && (AIRLINES[code] || N.airlines[code])) || '';
    const label = (f) => f.flight || f.callsign || f.reg || 'Unknown';
    const ft = (n) => (Number.isFinite(n) ? `${Math.round(n).toLocaleString()} ft` : '');
    const kt = (n) => (Number.isFinite(n) ? `${Math.round(n)} kt` : '');

    function distKm(a, b) {
        const R = 6371, r = Math.PI / 180;
        const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
        const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.asin(Math.sqrt(h));
    }

    /** Where the aircraft should be now, from its last track and ground speed. */
    function projected(f) {
        const age = Math.min(Date.now() - N.fetchedAt, STALE_MS);
        if (!f.gspeed || !Number.isFinite(f.track) || f.alt <= 0) return { lat: f.lat, lon: f.lon };
        const d = f.gspeed * KM_PER_KT_MS * age;
        const t = (f.track * Math.PI) / 180;
        const lat = f.lat + (d * Math.cos(t)) / 111.32;
        const lon = f.lon + (d * Math.sin(t)) / (111.32 * Math.max(0.2, Math.cos((f.lat * Math.PI) / 180)));
        return { lat, lon };
    }

    function icon(f) {
        const sel = f.id === N.selected;
        const ground = !(f.alt > 0);
        return L.divIcon({
            className: 'ac-marker' + (sel ? ' sel' : '') + (ground ? ' ground' : ''),
            iconSize: [34, 34], iconAnchor: [17, 17],
            html: `<span class="ac-plane" style="transform:rotate(${Number(f.track) || 0}deg)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c.8 0 1.4.9 1.4 2.2v5.2l7.6 4.4v2l-7.6-2.3v4.6l2.2 1.6V21L12 20.1 8.4 21v-1.3l2.2-1.6v-4.6L3 15.8v-2l7.6-4.4V4.2C10.6 2.9 11.2 2 12 2Z"/></svg></span><span class="ac-tag">${esc(label(f))}</span>`,
        });
    }

    function draw() {
        if (!N.map) return;
        const seen = new Set();
        N.flights.forEach((f) => {
            seen.add(f.id);
            const p = projected(f);
            let m = N.markers.get(f.id);
            if (!m) {
                m = L.marker([p.lat, p.lon], { icon: icon(f), keyboard: true, title: `${label(f)} ${typeName(f)}`.trim(), riseOnHover: true });
                m.on('click', (e) => { L.DomEvent.stopPropagation(e); select(f.id); });
                m.addTo(N.layer);
                N.markers.set(f.id, m);
            } else {
                m.setLatLng([p.lat, p.lon]);
                m.setIcon(icon(f));
            }
        });
        for (const [id, m] of N.markers) if (!seen.has(id)) { N.layer.removeLayer(m); N.markers.delete(id); }
        renderList();
        renderCard();
    }

    function startTicking() {
        clearInterval(N.tick);
        N.tick = setInterval(() => {
            if (S.tab !== 'nearby' || document.hidden) return;
            const stale = Date.now() - N.fetchedAt > STALE_MS;
            N.flights.forEach((f) => {
                const m = N.markers.get(f.id);
                if (!m) return;
                const p = projected(f);
                m.setLatLng([p.lat, p.lon]);
                const el = m.getElement();
                if (el) el.classList.toggle('stale', stale);
            });
            renderControls();
            status();
            if (stale) clearInterval(N.tick);
        }, 1000);
    }

    function sorted() {
        const from = N.me || N.scanCenter || N.center;
        return N.flights
            .map((f) => ({ f, d: from ? distKm(from, projected(f)) : 0 }))
            .sort((a, b) => a.d - b.d);
    }

    function renderList() {
        const list = $('#nearbyList');
        if (!N.fetchedAt) { list.innerHTML = ''; return; }
        if (!N.flights.length) {
            list.innerHTML = `<div class="nearby-empty"><h2>Quiet skies</h2><p>Nothing within ${N.radiusKm} km right now. Try a bigger radius, or scan again in a few minutes.</p></div>`;
            return;
        }
        list.innerHTML = `<h2 class="nearby-list-title">${N.flights.length} aircraft, nearest first</h2><ul class="ac-list">${sorted().map(({ f, d }) => `
            <li class="ac-row${f.id === N.selected ? ' sel' : ''}" data-ac="${esc(f.id)}">
                <button type="button" class="ac-main" data-ac-select="${esc(f.id)}" aria-pressed="${f.id === N.selected}">
                    <span class="ac-id mono">${esc(label(f))}</span>
                    <span class="ac-type">${esc(typeName(f) || 'Type unknown')}</span>
                    <span class="ac-meta">${[f.reg, airlineName(f.airline), f.orig || f.dest ? `${f.orig || '?'} to ${f.dest || '?'}` : ''].filter(Boolean).map(esc).join(' · ')}</span>
                </button>
                <span class="ac-dist mono">${d < 10 ? d.toFixed(1) : Math.round(d)} km</span>
                <button type="button" class="btn btn-secondary btn-sm" data-ac-log="${esc(f.id)}" aria-label="Log ${esc(label(f))}">Log</button>
            </li>`).join('')}</ul>`;
    }

    function renderCard() {
        const card = $('#nearbyCard');
        const f = N.flights.find((x) => x.id === N.selected);
        if (!f) { card.hidden = true; card.innerHTML = ''; return; }
        const route = f.orig || f.dest ? `${esc(f.orig || '?')} <span aria-hidden="true">→</span><span class="sr-only">to</span> ${esc(f.dest || '?')}` : '';
        card.hidden = false;
        card.innerHTML = `
            <div class="nc-head">
                <div>
                    <p class="nc-id mono">${esc(label(f))}${f.callsign && f.flight && f.callsign !== f.flight ? ` <span class="nc-cs">${esc(f.callsign)}</span>` : ''}</p>
                    <p class="nc-type">${esc(typeName(f) || 'Type unknown')}</p>
                </div>
                <button type="button" class="icon-btn" data-ac-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4 6.4 5Z"/></svg></button>
            </div>
            <dl class="nc-facts">
                ${f.reg ? `<div><dt>Registration</dt><dd class="mono">${esc(f.reg)}</dd></div>` : ''}
                ${f.airline ? `<div><dt>Operator</dt><dd>${esc(airlineName(f.airline) || f.airline)}</dd></div>` : ''}
                ${route ? `<div><dt>Route</dt><dd class="mono">${route}</dd></div>` : ''}
                <div><dt>Altitude</dt><dd class="mono">${f.alt > 0 ? esc(ft(f.alt)) : 'On the ground'}</dd></div>
                ${f.gspeed ? `<div><dt>Speed</dt><dd class="mono">${esc(kt(f.gspeed))}</dd></div>` : ''}
            </dl>
            <button type="button" class="btn btn-primary nc-log" data-ac-log="${esc(f.id)}">Log this aircraft</button>`;
    }

    function select(id) {
        N.selected = id;
        draw();
        if (id) {
            const f = N.flights.find((x) => x.id === id);
            if (f && N.map) N.map.panTo([projected(f).lat, projected(f).lon], { animate: true });
            const row = $(`#nearbyList [data-ac="${CSS.escape(id)}"]`);
            const wide = window.matchMedia('(min-width: 900px)').matches;
            if (row && wide) row.scrollIntoView({ block: 'nearest' });
            // On a phone the card sits under the map: bring it up into view.
            if (!wide) $('#nearbyCard').scrollIntoView({ block: 'end', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
    }

    function renderControls() {
        const btn = $('#nearbyScan');
        const wait = Math.ceil((N.cooldownUntil - Date.now()) / 1000);
        btn.disabled = N.scanning || wait > 0;
        clearTimeout(N.cdTimer);
        if (wait > 0 && !N.scanning) N.cdTimer = setTimeout(renderControls, 1000);
        btn.textContent = N.scanning ? 'Scanning…' : wait > 0 ? `Scan in ${wait} s` : (N.fetchedAt ? 'Scan again' : 'Scan the sky');
    }

    function status() {
        const el = $('#nearbyStatus');
        if (N.scanning) return;
        if (!N.fetchedAt) {
            el.textContent = N.me ? `Ready to scan ${N.radiusKm} km around you.` : 'Use your location, or move the map to where you are, then scan.';
            return;
        }
        const age = Math.round((Date.now() - N.fetchedAt) / 1000);
        const when = age < 60 ? `${age} s ago` : `${Math.floor(age / 60)} min ago`;
        el.textContent = Date.now() - N.fetchedAt > STALE_MS
            ? `Positions are from ${when}. Scan again to refresh.`
            : `Updated ${when}. Positions are estimated between scans.`;
    }

    /* -------------------------------------------------------------- */
    /* Logging one                                                     */
    /* -------------------------------------------------------------- */

    function logFlight(id) {
        const f = N.flights.find((x) => x.id === id);
        if (!f) return;
        openSpotForm(null);
        const el = $('#spotForm').elements;
        const set = (k, v) => { if (v) el[k].value = v; };
        set('aircraftType', typeName(f));
        set('operator', airlineName(f.airline) || f.airline || '');
        set('aircraftId', f.reg);
        set('flightNumber', f.flight || f.callsign);
        set('origin', f.orig);
        set('destination', f.dest);
        setTimeout(() => {
            const next = !el.aircraftType.value ? el.aircraftType : el.location;
            next.focus();
        }, 60);
        toast(`Filled in from ${label(f)}. Add where you are and any photos.`);
    }

    /* -------------------------------------------------------------- */
    /* Wiring                                                          */
    /* -------------------------------------------------------------- */

    $('#nearbyScan').addEventListener('click', () => scan());
    $('#nearbyLocate').addEventListener('click', async () => { if (await ensureMap()) locate(!N.fetchedAt); });
    $('#nearbyRadius').addEventListener('change', (e) => {
        N.radiusKm = Number(e.target.value) || 25;
        store2.set('nearbyRadius', String(N.radiusKm));
        if (N.ring) N.ring.setRadius(N.radiusKm * 1000);
        status();
    });
    $('#screen-nearby').addEventListener('click', (e) => {
        const log = e.target.closest('[data-ac-log]');
        if (log) { logFlight(log.dataset.acLog); return; }
        const sel = e.target.closest('[data-ac-select]');
        if (sel) { select(sel.dataset.acSelect === N.selected ? null : sel.dataset.acSelect); return; }
        if (e.target.closest('[data-ac-close]')) select(null);
    });

    const savedRadius = Number(store2.get('nearbyRadius'));
    if ([10, 25, 40].includes(savedRadius)) { N.radiusKm = savedRadius; $('#nearbyRadius').value = String(savedRadius); }

    /** Called by showTab when the Nearby screen opens. */
    window.openNearby = async function () {
        const map = await ensureMap();
        if (!map) return;
        setTimeout(() => map.invalidateSize(), 50);
        renderControls();
        status();
        // Already allowed before: find them again without asking.
        if (!N.me && store2.get('nearbyLocated') === '1' && navigator.permissions) {
            try {
                const p = await navigator.permissions.query({ name: 'geolocation' });
                if (p.state === 'granted') locate(false);
            } catch (e) { /* not supported */ }
        }
    };
})();
