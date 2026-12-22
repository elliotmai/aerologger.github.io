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
        cooldownUntil: 0, tick: null, leaflet: null, error: null, scannedKm: 0,
    };

    const store2 = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };

    /** Tells the sky dome (assets/sky.js) and anything else that the feed changed. */
    function emit() { document.dispatchEvent(new Event('nearby:change')); }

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
        // Esri's gray canvas: quiet enough that the aircraft stand out, and no key needed.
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
        if (!map) { N.error = 'The map could not load, and the scan needs it. Check your connection and try again.'; emit(); return; }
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
                const msg = body.code === 'not-configured'
                    ? 'Live aircraft aren’t switched on yet. They appear here once the Flightradar24 key is added.'
                    : (body.error || 'Couldn’t reach Flightradar24 right now. Try again in a minute.');
                $('#nearbyStatus').textContent = msg;
                N.error = msg;
                return;
            }
            N.flights = (body.flights || []).filter((f) => Number.isFinite(f.lat) && Number.isFinite(f.lon));
            N.airlines = Object.assign(N.airlines, body.airlines || {});
            N.fetchedAt = Date.now();
            N.error = null;
            N.scannedKm = N.radiusKm;
            N.scanCenter = at;
            N.lastCredits = body.credits || 0;
            N.cooldownUntil = Date.now() + 15000;
            if (N.selected && !N.flights.some((f) => f.id === N.selected)) N.selected = null;
            draw();
            startTicking();
        } catch (e) {
            failed = true;
            $('#nearbyStatus').textContent = 'Couldn’t reach Flightradar24 right now. Check your connection and try again.';
            N.error = 'Couldn’t reach Flightradar24 right now. Check your connection and try again.';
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
            html: `<span class="ac-plane" style="transform:rotate(${Number(f.track) || 0}deg)"><svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M240,136v32a8,8,0,0,1-8,8,7.61,7.61,0,0,1-1.57-.16L156,161v23.73l17.66,17.65A8,8,0,0,1,176,208v24a8,8,0,0,1-11,7.43l-37-14.81L91,239.43A8,8,0,0,1,80,232V208a8,8,0,0,1,2.34-5.66L100,184.69V161L25.57,175.84A7.61,7.61,0,0,1,24,176a8,8,0,0,1-8-8V136a8,8,0,0,1,4.42-7.16L100,89.06V44a28,28,0,0,1,56,0V89.06l79.58,39.78A8,8,0,0,1,240,136Z"/></svg></span><span class="ac-tag">${esc(label(f))}</span>`,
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
        emit();
    }

    function startTicking() {
        clearInterval(N.tick);
        N.tick = setInterval(() => {
            if (document.hidden) return;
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
        const route = f.orig || f.dest ? `${esc(f.orig || '?')} <svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" style="width:1em;height:1em;vertical-align:-0.125em"><path d="M224.49,136.49l-72,72a12,12,0,0,1-17-17L187,140H40a12,12,0,0,1,0-24H187L135.51,64.48a12,12,0,0,1,17-17l72,72A12,12,0,0,1,224.49,136.49Z"/></svg><span class="sr-only">to</span> ${esc(f.dest || '?')}` : '';
        card.hidden = false;
        card.innerHTML = `
            <div class="nc-head">
                <div>
                    <p class="nc-id mono">${esc(label(f))}${f.callsign && f.flight && f.callsign !== f.flight ? ` <span class="nc-cs">${esc(f.callsign)}</span>` : ''}</p>
                    <p class="nc-type">${esc(typeName(f) || 'Type unknown')}</p>
                </div>
                <button type="button" class="icon-btn" data-ac-close aria-label="Close"><svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z"/></svg></button>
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
        emit();
        const btn = $('#nearbyScan');
        const wait = Math.ceil((N.cooldownUntil - Date.now()) / 1000);
        btn.disabled = N.scanning || wait > 0;
        clearTimeout(N.cdTimer);
        if (wait > 0 && !N.scanning) N.cdTimer = setTimeout(renderControls, 1000);
        btn.textContent = N.scanning ? 'Scanning…' : wait > 0 ? `Scan in ${wait} s` : (N.fetchedAt ? 'Scan again' : 'Scan the sky');
    }

    function status() {
        const el = $('#nearbyStatus');
        emit();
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
        setTimeout(() => { if (!el.aircraftType.value) el.aircraftType.focus(); }, 60);
        // Where you're spotting from: your location if you shared it, else the scan's center.
        const from = N.me || N.scanCenter;
        if (from) {
            placeName(from).then((place) => {
                if (place && !el.location.value && $('#spotDialog').open) el.location.value = place;
            });
        }
        toast(`Filled in from ${label(f)}. Check the location and add any photos.`);
    }

    // Spotting hotspots: within 6 km of one, the location reads like "DFW, Grapevine, TX".
    const AIRPORTS = [
        ['DFW', 32.8998, -97.0403], ['DAL', 32.8471, -96.8518], ['AFW', 32.9876, -97.3188], ['FTW', 32.8198, -97.3624], ['ADS', 32.9686, -96.8364], ['GKY', 32.6639, -97.0943], ['NFW', 32.7692, -97.4415],
        ['IAH', 29.9902, -95.3368], ['HOU', 29.6454, -95.2789], ['AUS', 30.1975, -97.6664], ['SAT', 29.5337, -98.4698], ['ELP', 31.8072, -106.3776], ['OKC', 35.3931, -97.6007], ['TUL', 36.1984, -95.8881],
        ['ATL', 33.6407, -84.4277], ['ORD', 41.9742, -87.9073], ['MDW', 41.7868, -87.7522], ['DEN', 39.8561, -104.6737], ['LAX', 33.9416, -118.4085], ['SFO', 37.6213, -122.379], ['SEA', 47.4502, -122.3088],
        ['JFK', 40.6413, -73.7781], ['LGA', 40.7769, -73.874], ['EWR', 40.6895, -74.1745], ['BOS', 42.3656, -71.0096], ['IAD', 38.9531, -77.4565], ['DCA', 38.8512, -77.0402], ['PHL', 39.8744, -75.2424],
        ['CLT', 35.214, -80.9431], ['MIA', 25.7959, -80.287], ['FLL', 26.0742, -80.1506], ['MCO', 28.4312, -81.3081], ['TPA', 27.9755, -82.5332], ['MSP', 44.8848, -93.2223], ['DTW', 42.2162, -83.3554],
        ['PHX', 33.4373, -112.0078], ['LAS', 36.084, -115.1537], ['SAN', 32.7338, -117.1933], ['SLC', 40.7899, -111.9791], ['PDX', 45.5898, -122.5951], ['MSY', 29.9934, -90.258], ['BNA', 36.1263, -86.6774],
        ['STL', 38.7499, -90.3748], ['MCI', 39.2976, -94.7139], ['CVG', 39.0489, -84.6678], ['SDF', 38.1744, -85.736], ['MEM', 35.0424, -89.9767], ['ANC', 61.1743, -149.9963], ['HNL', 21.3245, -157.925],
        ['LHR', 51.47, -0.4543], ['LGW', 51.1537, -0.1821], ['CDG', 49.0097, 2.5479], ['AMS', 52.3105, 4.7683], ['FRA', 50.0379, 8.5622], ['MUC', 48.3537, 11.775], ['DXB', 25.2532, 55.3657], ['DOH', 25.2731, 51.6081],
        ['YYZ', 43.6777, -79.6248], ['YVR', 49.1967, -123.1815], ['MEX', 19.4361, -99.0719], ['CUN', 21.0365, -86.8771], ['NRT', 35.772, 140.3929], ['HND', 35.5494, 139.7798], ['SYD', -33.9399, 151.1753],
    ];
    const placeCache = new Map();

    async function placeName(p) {
        const key = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
        if (placeCache.has(key)) return placeCache.get(key);
        let near = null, best = 6;
        for (const [code, lat, lon] of AIRPORTS) {
            const d = distKm(p, { lat, lon });
            if (d < best) { best = d; near = code; }
        }
        let town = '';
        try {
            const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}&localityLanguage=en`);
            if (res.ok) {
                const g = await res.json();
                const city = g.city || g.locality || '';
                const region = g.countryCode === 'US' ? String(g.principalSubdivisionCode || '').replace(/^US-/, '') : (g.countryName || '');
                town = [city, region].filter(Boolean).join(', ');
            }
        } catch (e) { /* offline: the airport alone, or nothing */ }
        const place = [near, town].filter(Boolean).join(', ');
        placeCache.set(key, place);
        return place;
    }

    /* -------------------------------------------------------------- */
    /* Wiring                                                          */
    /* -------------------------------------------------------------- */

    $('#nearbyScan').addEventListener('click', () => scan());
    $('#nearbyLocate').addEventListener('click', async () => { if (await ensureMap()) locate(!N.fetchedAt); });
    function setRadius(km) {
        N.radiusKm = Number(km) || 25;
        store2.set('nearbyRadius', String(N.radiusKm));
        $('#nearbyRadius').value = String(N.radiusKm);
        if (N.ring) N.ring.setRadius(N.radiusKm * 1000);
        status();
    }
    $('#nearbyRadius').addEventListener('change', (e) => setRadius(e.target.value));
    document.addEventListener('click', (e) => {
        const log = e.target.closest('[data-ac-log]');
        if (log) { logFlight(log.dataset.acLog); return; }
        const sel = e.target.closest('[data-ac-select]');
        if (sel) {
            const id = sel.dataset.acSelect;
            // The sky dome takes list picks (opens its detail sheet); the map keeps its own card.
            if (api.onPick && api.onPick(id)) return;
            select(id === N.selected ? null : id);
            return;
        }
        if (e.target.closest('[data-ac-close]')) select(null);
    });

    const savedRadius = Number(store2.get('nearbyRadius'));
    if ([10, 25, 40].includes(savedRadius)) { N.radiusKm = savedRadius; $('#nearbyRadius').value = String(savedRadius); }

    /** What the sky dome and the Ask bar use. Read-only state, plus actions that go through the same code as the buttons. */
    const api = {
        onPick: null,
        get flights() { return N.flights; },
        get fetchedAt() { return N.fetchedAt; },
        get radiusKm() { return N.radiusKm; },
        get origin() { return N.me || N.scanCenter || N.center; },
        get scanning() { return N.scanning; },
        get cooldownUntil() { return N.cooldownUntil; },
        get selected() { return N.selected; },
        get error() { return N.error; },
        get scannedKm() { return N.scannedKm; },
        get located() { return !!N.me; },
        typeName, airlineName, label, projected, distKm,
        scan,
        locate: async () => { if (await ensureMap()) locate(!N.fetchedAt); },
        setRadius,
        logFlight,
    };
    window.Nearby = api;

    /** Called by showTab when the Map screen opens. */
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
