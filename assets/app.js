/*
 * AeroLogger
 *
 * Data (unchanged from the first version, so every existing spot and photo stays put):
 *   users/{uid}                                   { firstName, lastName, username, email }
 *   users/{uid}/logbooks/{id}                     a spot: aircraftType, operator, aircraftId, flightNumber,
 *                                                 dateSpotted, location, origin, destination, notes, entryName, createdAt
 *   users/{uid}/logbooks/{id}/galleries/{id}      { title, createdAt }
 *   .../galleries/{id}/photos/{id}                { photoUrl, createdAt }
 *   usernames/{lowercased name}                   { uid }
 *   publicGallery/{id}                            { url, details, username, userId, userRef, logbookRef }
 * Photos are in Storage under users/{uid}/logbooks/{logbookId}/galleries/{galleryId}/.
 *
 * `auth` and `db` stay global: assets/hive.js (Sign in with Hive) uses them.
 */

const firebaseConfig = {
    apiKey: "AIzaSyApq0Wj12n2Gn8tjD0HJ-MsR3ON8hbh7QQ",
    authDomain: "aerologger-ec6a6.firebaseapp.com",
    projectId: "aerologger-ec6a6",
    storageBucket: "aerologger-ec6a6.appspot.com",
    messagingSenderId: "1080261936802",
    appId: "1:1080261936802:web:59543e21bc5c2a4faab9fb",
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
const storage = firebase.storage();
const serverTime = () => firebase.firestore.FieldValue.serverTimestamp();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* private mode */ } },
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
const ms = (ts) => (ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return iso || '';
    return `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}`;
}
function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const ICON = {
    arrow: '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M224.49,136.49l-72,72a12,12,0,0,1-17-17L187,140H40a12,12,0,0,1,0-24H187L135.51,64.48a12,12,0,0,1,17-17l72,72A12,12,0,0,1,224.49,136.49Z"/></svg>',
    close: '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z"/></svg>',
};

/** The name a spot has always been saved under (kept identical so exports and galleries match). */
function generateEntryName(logbook) {
    const aircraftType = logbook.aircraftType || '';
    const flightNumber = logbook.flightNumber || '';
    const aircraftId = logbook.aircraftId || '';
    const dateSpotted = logbook.dateSpotted ? `(${logbook.dateSpotted})` : '';
    let headerText = aircraftType;
    if (aircraftId || flightNumber) headerText += ` - ${aircraftId || flightNumber} `;
    headerText += ` ${dateSpotted}`.trim();
    return headerText;
}

const FIELDS = [
    ['aircraftType', 'Aircraft type', 'text'],
    ['operator', 'Operator', 'text'],
    ['aircraftId', 'Aircraft ID', 'text'],
    ['flightNumber', 'Flight number', 'text'],
    ['dateSpotted', 'Date spotted', 'date'],
    ['location', 'Location', 'text'],
    ['origin', 'Origin', 'text'],
    ['destination', 'Destination', 'text'],
    ['notes', 'Notes', 'text'],
];
const FIELD_LABEL = Object.fromEntries(FIELDS.map(([k, l]) => [k, l]));

/* ------------------------------------------------------------------ */
/* Feedback: toasts, confirm, busy                                     */
/* ------------------------------------------------------------------ */

function toast(message, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'error' ? ' error' : '');
    el.textContent = message;
    $('#toasts').appendChild(el);
    setTimeout(() => {
        el.classList.add('leaving');
        setTimeout(() => el.remove(), 200);
    }, kind === 'error' ? 6000 : 3200);
}

function confirmAction({ title, text, ok = 'OK', danger = false }) {
    const dlg = $('#confirmDialog');
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text || '';
    const okBtn = $('#confirmOk');
    okBtn.textContent = ok;
    okBtn.className = 'btn ' + (danger ? 'btn-destructive' : 'btn-primary');
    dlg.returnValue = '';
    return new Promise((resolve) => {
        dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
        dlg.showModal();
        $('#confirmCancel').focus();
    });
}

let busyDepth = 0;
function busy(text) {
    busyDepth++;
    $('#busyText').textContent = text || 'Working';
    $('#busy').hidden = false;
}
function busyText(text) { $('#busyText').textContent = text; }
function idle() {
    busyDepth = Math.max(0, busyDepth - 1);
    if (!busyDepth) $('#busy').hidden = true;
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

const S = {
    user: null,
    profile: null,
    entries: new Map(),     // logbookId -> spot data (+ id)
    entriesLoaded: false,
    galleries: new Map(),   // logbookId -> Map(galleryId -> { id, title, createdAt, photos: [] })
    publicPhotos: [],
    publicLoaded: false,
    publicLoading: false,
    publicUser: '',
    tab: 'sky',
    logFilter: 'all',       // logbook chips: all | repeats | photos
    openEntry: null,        // logbookId shown in the details sheet
    openGallery: null,      // { logbookId, galleryId }
    lb: null,               // lightbox: { mode: 'own'|'public', items, index }
    editing: null,          // logbookId being edited, or null when adding
    holdAuth: false,        // true while sign-in or sign-up checks the account
};

const unsubs = [];               // everything to stop on sign-out
const galleryUnsubs = new Map(); // logbookId -> unsubscribe
const photoUnsubs = new Map();   // `${logbookId}/${galleryId}` -> unsubscribe

const userRef = () => db.collection('users').doc(S.user.uid);
const logbookRef = (id) => userRef().collection('logbooks').doc(id);
const galleryRef = (lid, gid) => logbookRef(lid).collection('galleries').doc(gid);

function photosOf(logbookId) {
    const gals = S.galleries.get(logbookId);
    if (!gals) return [];
    return [...gals.values()].sort((a, b) => ms(a.createdAt) - ms(b.createdAt)).flatMap((g) => g.photos);
}
function isPublished(url) {
    return S.publicPhotos.some((p) => p.url === url && p.userId === (S.user && S.user.uid));
}

let renderQueued = false;
function render() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
        renderQueued = false;
        renderSummary();
        if (S.tab === 'logbook') renderLogbook();
        if (S.tab === 'stats') renderStats();
        if (S.tab === 'gallery') renderGallery();
        if (S.tab === 'public-gallery') renderPublic();
        if ($('#entryDialog').open) renderEntrySheet();
        if ($('#galleryDialog').open) renderGallerySheet();
    });
}

/* ------------------------------------------------------------------ */
/* Live data                                                           */
/* ------------------------------------------------------------------ */

function subscribe(uid) {
    unsubs.push(db.collection('users').doc(uid).onSnapshot((doc) => {
        S.profile = doc.exists ? doc.data() : null;
        renderWho();
        if (S.tab === 'account' && !accountDirty) fillAccount();
    }, (err) => console.warn('profile', err)));

    unsubs.push(db.collection('users').doc(uid).collection('logbooks').onSnapshot((snap) => {
        const seen = new Set();
        S.entries = new Map();
        snap.forEach((doc) => {
            seen.add(doc.id);
            S.entries.set(doc.id, { id: doc.id, ...doc.data({ serverTimestamps: 'estimate' }) });
            if (!galleryUnsubs.has(doc.id)) watchGalleries(uid, doc.id);
        });
        for (const id of [...galleryUnsubs.keys()]) if (!seen.has(id)) unwatchGalleries(id);
        S.entriesLoaded = true;
        render();
    }, (err) => {
        console.error('logbooks', err);
        toast('Could not load your logbook. Check your connection and reload.', 'error');
    }));
}

function watchGalleries(uid, logbookId) {
    const un = db.collection('users').doc(uid).collection('logbooks').doc(logbookId).collection('galleries').onSnapshot((snap) => {
        const prev = S.galleries.get(logbookId) || new Map();
        const next = new Map();
        snap.forEach((g) => {
            const old = prev.get(g.id);
            next.set(g.id, { id: g.id, ...g.data({ serverTimestamps: 'estimate' }), photos: old ? old.photos : [] });
            const key = `${logbookId}/${g.id}`;
            if (!photoUnsubs.has(key)) watchPhotos(uid, logbookId, g.id);
        });
        for (const key of [...photoUnsubs.keys()]) {
            const [lid, gid] = key.split('/');
            if (lid === logbookId && !next.has(gid)) { photoUnsubs.get(key)(); photoUnsubs.delete(key); }
        }
        S.galleries.set(logbookId, next);
        render();
    }, (err) => console.warn('galleries', err));
    galleryUnsubs.set(logbookId, un);
}

function unwatchGalleries(logbookId) {
    const un = galleryUnsubs.get(logbookId);
    if (un) un();
    galleryUnsubs.delete(logbookId);
    for (const key of [...photoUnsubs.keys()]) {
        if (key.startsWith(logbookId + '/')) { photoUnsubs.get(key)(); photoUnsubs.delete(key); }
    }
    S.galleries.delete(logbookId);
}

function watchPhotos(uid, logbookId, galleryId) {
    const un = db.collection('users').doc(uid).collection('logbooks').doc(logbookId)
        .collection('galleries').doc(galleryId).collection('photos').onSnapshot((snap) => {
            const gal = S.galleries.get(logbookId) && S.galleries.get(logbookId).get(galleryId);
            if (!gal) return;
            gal.photos = snap.docs
                .map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }), logbookId, galleryId }))
                .filter((p) => p.photoUrl)
                .sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
            render();
        }, (err) => console.warn('photos', err));
    photoUnsubs.set(`${logbookId}/${galleryId}`, un);
}

function stopAll() {
    unsubs.splice(0).forEach((u) => u());
    for (const u of galleryUnsubs.values()) u();
    for (const u of photoUnsubs.values()) u();
    galleryUnsubs.clear();
    photoUnsubs.clear();
    S.entries = new Map();
    S.galleries = new Map();
    S.entriesLoaded = false;
    S.publicPhotos = [];
    S.publicLoaded = false;
    S.profile = null;
}

function loadPublicGallery() {
    if (S.publicLoading) return Promise.resolve();
    S.publicLoading = true;
    return db.collection('publicGallery').get().then((snap) => {
        S.publicPhotos = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((p) => p && p.url);
        S.publicLoaded = true;
    }).catch((err) => {
        console.error('public gallery', err);
        if (S.tab === 'public-gallery') toast('Could not load the public gallery. Try again in a moment.', 'error');
    }).then(() => {
        S.publicLoading = false;
        render();
    });
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

const TABS = ['sky', 'nearby', 'logbook', 'stats', 'map', 'gallery', 'public-gallery', 'account'];
// Screens that share a section: "Nearby" is the aircraft list beside the dome.
const SCREEN_OF = { nearby: 'sky' };

function showTab(tab) {
    if (!TABS.includes(tab)) tab = 'sky';
    S.tab = tab;
    store.set('activeContainer', tab);
    document.body.dataset.view = tab;
    const screen = SCREEN_OF[tab] || tab;
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + screen));
    $('#screen-sky').classList.toggle('list-mode', tab === 'nearby');
    $$('[data-tab]').forEach((b) => {
        if (b.closest('.topnav, .tabbar')) {
            if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
            else b.removeAttribute('aria-current');
        }
    });
    $('#fab').hidden = tab !== 'logbook';
    if (tab === 'public-gallery' && !S.publicLoaded) loadPublicGallery();
    if (tab === 'account') fillAccount();
    if (tab === 'map' && window.openNearby) window.openNearby();
    if (tab === 'sky' || tab === 'nearby') document.dispatchEvent(new Event('sky:show'));
    closeMore();
    window.scrollTo(0, 0);
    render();
}

/* More menu (top bar): the screens that are not in the bottom bar. */
function closeMore() {
    const m = $('#moreMenu');
    if (m.hidden) return;
    m.hidden = true;
    $('#moreBtn').setAttribute('aria-expanded', 'false');
}
function toggleMore() {
    const m = $('#moreMenu');
    const open = m.hidden;
    m.hidden = !open;
    $('#moreBtn').setAttribute('aria-expanded', String(open));
    if (open) { const first = m.querySelector('button'); if (first) first.focus(); }
}
$('#moreBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleMore(); });
document.addEventListener('click', (e) => {
    if (!$('#moreMenu').hidden && !e.target.closest('#moreMenu, #moreBtn')) closeMore();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#moreMenu').hidden) { closeMore(); $('#moreBtn').focus(); }
});

document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { e.preventDefault(); showTab(t.dataset.tab); return; }
    const f = e.target.closest('[data-logf]');
    if (f) { S.logFilter = f.dataset.logf; render(); return; }
    const a = e.target.closest('[data-action="add-spot"]');
    if (a) openSpotForm(null);
});

/* ------------------------------------------------------------------ */
/* Toolbars: search, search-in, sort                                   */
/* ------------------------------------------------------------------ */

const SORTS = [
    ['createdAt:desc', 'Newest added'],
    ['createdAt:asc', 'Oldest added'],
    ['dateSpotted:desc', 'Spotted, newest first'],
    ['dateSpotted:asc', 'Spotted, oldest first'],
    ['aircraftType:asc', 'Aircraft type, A to Z'],
    ['aircraftType:desc', 'Aircraft type, Z to A'],
    ['operator:asc', 'Operator, A to Z'],
    ['operator:desc', 'Operator, Z to A'],
    ['aircraftId:asc', 'Aircraft ID, A to Z'],
    ['aircraftId:desc', 'Aircraft ID, Z to A'],
    ['flightNumber:asc', 'Flight number, A to Z'],
    ['flightNumber:desc', 'Flight number, Z to A'],
    ['location:asc', 'Location, A to Z'],
    ['location:desc', 'Location, Z to A'],
    ['origin:asc', 'Origin, A to Z'],
    ['origin:desc', 'Origin, Z to A'],
    ['destination:asc', 'Destination, A to Z'],
    ['destination:desc', 'Destination, Z to A'],
];

function fillSelect(sel, options, value) {
    sel.innerHTML = options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    if (value && options.some(([v]) => v === value)) sel.value = value;
}

const fieldOptions = [['', 'All fields'], ...FIELDS.map(([k, l]) => [k, l])];
fillSelect($('#logbookField'), fieldOptions);
fillSelect($('#galleryField'), fieldOptions);
fillSelect($('#publicField'), [['', 'All fields'], ...FIELDS.map(([k, l]) => [k, l]), ['username', 'Username']]);
fillSelect($('#logbookSort'), SORTS, store.get('aerologger.logbookSort'));
fillSelect($('#gallerySort'), SORTS, store.get('aerologger.gallerySort'));

['logbookSearch', 'logbookField', 'gallerySearch', 'galleryField', 'publicSearch', 'publicField'].forEach((id) => {
    $('#' + id).addEventListener('input', render);
});
$('#logbookSort').addEventListener('change', (e) => { store.set('aerologger.logbookSort', e.target.value); render(); });

/* Logbook groups: a heading per aircraft, registration, operator, airport or month. */
const GROUPS = [
    ['', 'None'],
    ['aircraftType', 'Aircraft'],
    ['aircraftId', 'Registration'],
    ['operator', 'Operator'],
    ['origin', 'Origin'],
    ['destination', 'Destination'],
    ['month', 'Date (month)'],
];
fillSelect($('#logbookGroup'), GROUPS, store.get('aerologger.logbookGroup'));
$('#logbookGroup').addEventListener('change', (e) => { store.set('aerologger.logbookGroup', e.target.value); render(); });

function groupKey(e, by) {
    if (by === 'month') {
        const d = String(e.dateSpotted || '');
        return /^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : '';
    }
    const v = String(e[by] || '').trim();
    return by === 'aircraftId' || by === 'origin' || by === 'destination' ? v.toUpperCase() : v;
}

function groupLabel(key, by) {
    if (!key) return by === 'month' ? 'No date' : 'Not recorded';
    if (by === 'month') {
        const [y, m] = key.split('-').map(Number);
        return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }
    return key;
}

// Groups you fold stay folded while the logbook redraws.
const closedGroups = new Set();
document.addEventListener('toggle', (ev) => {
    const d = ev.target;
    if (!d.matches || !d.matches('.entry-group')) return;
    if (d.open) closedGroups.delete(d.dataset.group); else closedGroups.add(d.dataset.group);
}, true);

/** Entries (already sorted) into [key, entries] groups: newest month first, else A to Z, blanks last. */
function groupEntries(list, by) {
    const map = new Map();
    list.forEach((e) => {
        const k = groupKey(e, by);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(e);
    });
    return [...map.entries()].sort(([a], [b]) => {
        if (!a !== !b) return a ? -1 : 1;
        if (by === 'month') return b.localeCompare(a);
        return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
    });
}
$('#gallerySort').addEventListener('change', (e) => { store.set('aerologger.gallerySort', e.target.value); render(); });

function matches(data, field, q, extra) {
    if (!q) return true;
    const pick = (k) => String((k === 'username' ? extra && extra.username : data[k]) || '').toLowerCase();
    const hay = field ? pick(field) : [...FIELDS.map(([k]) => pick(k)), extra ? pick('username') : ''].join(' ');
    return hay.includes(q);
}

function sortEntries(list, sortValue) {
    const [field, dir] = (sortValue || 'createdAt:desc').split(':');
    const sign = dir === 'desc' ? -1 : 1;
    return list.slice().sort((a, b) => {
        let x, y;
        if (field === 'createdAt') { x = ms(a.createdAt); y = ms(b.createdAt); return (x - y) * sign; }
        x = String(a[field] || ''); y = String(b[field] || '');
        if (!x && y) return 1;      // empty values always last
        if (x && !y) return -1;
        return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) * sign;
    });
}

/* ------------------------------------------------------------------ */
/* Rendering: shared bits                                              */
/* ------------------------------------------------------------------ */

function regOf(e) { return e.aircraftId || e.flightNumber || ''; }

function routeHtml(e) {
    if (!e.origin && !e.destination) return '';
    return `<span class="route">${esc(e.origin || '---')}${ICON.arrow}${esc(e.destination || '---')}</span>`;
}

function metaLine(e) {
    return [e.operator, fmtDate(e.dateSpotted)].filter(Boolean).map(esc).join(' · ');
}

function renderWho() {
    const p = S.profile || {};
    $('#whoami').textContent = p.username ? '@' + p.username : (S.user && S.user.email) || '';
}

function renderSummary() {
    const entries = S.entries.size;
    let photos = 0;
    for (const id of S.entries.keys()) photos += photosOf(id).length;
    $('#logbookSummary').textContent = S.entriesLoaded ? `${plural(entries, 'spot')} · ${plural(photos, 'photo')}` : 'Loading';
}

/* ------------------------------------------------------------------ */
/* Logbook                                                             */
/* ------------------------------------------------------------------ */

/** Entries for an aircraft (by registration) that was already in the logbook earlier: id -> date of the catch before it. */
function caughtBeforeOf() {
    const sorted = [...S.entries.values()].sort((a, b) =>
        String(a.dateSpotted || '').localeCompare(String(b.dateSpotted || '')) || ms(a.createdAt) - ms(b.createdAt));
    const lastByReg = new Map();
    const out = new Map();
    sorted.forEach((e) => {
        const k = String(e.aircraftId || '').trim().toUpperCase().replace(/\s+/g, '');
        if (!k) return;
        if (lastByReg.has(k)) out.set(e.id, lastByReg.get(k) || '');
        lastByReg.set(k, e.dateSpotted || '');
    });
    return out;
}
function typeKey(e) { return String(e.aircraftType || '').trim().toLowerCase(); }

/* Stats: counted from the logbook, nothing stored. */
function renderStats() {
    const list = [...S.entries.values()];
    const counts = new Map();
    const names = new Map();
    list.forEach((e) => {
        const k = typeKey(e);
        if (!k) return;
        counts.set(k, (counts.get(k) || 0) + 1);
        if (!names.has(k)) names.set(k, String(e.aircraftType).trim());
    });
    const types = [...counts.entries()]
        .map(([k, n]) => ({ name: names.get(k), n }))
        .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    const max = types.length ? types[0].n : 1;
    const withPhotos = list.filter((e) => photosOf(e.id).length > 0).length;
    $('#statsSummary').textContent = S.entriesLoaded ? `${plural(list.length, 'spot')} · ${plural(types.length, 'type')}` : 'Loading';
    const empty = S.entriesLoaded && !list.length;
    $('#statsBody').hidden = empty || !S.entriesLoaded;
    $('#statsEmpty').hidden = !empty;
    $('#nums').innerHTML = [['Spots', list.length], ['Types seen', types.length], ['With photos', withPhotos]]
        .map(([k, v]) => `<div class="num"><b>${v}</b><span>${k}</span></div>`).join('');
    $('#shelf').innerHTML = types.map((t) => `<div class="shelf-tile" style="--n:${t.n}" role="listitem" aria-label="${esc(t.name)}, ${plural(t.n, 'spot')}"><b>${esc(t.name)}</b><small>${plural(t.n, 'spot')}</small></div>`).join('');
    $('#bars').innerHTML = types.map((t) => `<li><span>${esc(t.name)}</span><span class="track"><i style="width:${Math.round(t.n / max * 100)}%" aria-hidden="true"></i></span><b>${t.n}</b></li>`).join('');
}

function renderLogbook() {
    const list = $('#logbookList');
    const empty = S.entriesLoaded && !S.entries.size;
    $('#screen-logbook').classList.toggle('is-empty', empty);
    $('#fab').hidden = empty || S.tab !== 'logbook';
    if (!S.entriesLoaded) {
        list.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
        return;
    }
    if (!S.entries.size) {
        list.innerHTML = `<div class="empty">
            <h2>Your logbook is empty</h2>
            <p>Log the first aircraft you spot. Only the aircraft type is required, and photos can come later.</p>
            <button type="button" class="btn btn-primary" data-action="add-spot">Log a spot</button>
        </div>`;
        return;
    }
    const q = $('#logbookSearch').value.trim().toLowerCase();
    const field = $('#logbookField').value;
    const repeats = caughtBeforeOf();
    const chip = S.logFilter || 'all';
    document.querySelectorAll('#logFilters [data-logf]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.logf === chip)));
    const shown = sortEntries([...S.entries.values()]
        .filter((e) => matches(e, field, q))
        .filter((e) => chip === 'all' || (chip === 'repeats' && repeats.has(e.id)) || (chip === 'photos' && photosOf(e.id).length > 0)),
        $('#logbookSort').value);
    if (!shown.length) {
        list.innerHTML = `<div class="empty">
            <h2>No spots match “${esc(q)}”</h2>
            <p>Searching in ${esc(field ? FIELD_LABEL[field].toLowerCase() : 'all fields')}. Try a registration, an operator or an airport code.</p>
            <button type="button" class="btn btn-secondary" data-clear="logbook">Clear search</button>
        </div>`;
        return;
    }
    const card = (e) => {
        const photos = photosOf(e.id);
        const thumb = photos.length
            ? `<img src="${esc(photos[0].photoUrl)}" alt="" loading="lazy" decoding="async">`
            : '<div class="tile bare"><span>No photo</span></div>';
        return `<button type="button" class="entry-card" data-entry="${esc(e.id)}">
            <div class="entry-thumb">${thumb}</div>
            <div class="entry-body">
                <span class="entry-top">${regOf(e) ? `<span class="entry-reg">${esc(regOf(e))}</span>` : ''}${repeats.has(e.id) ? `<span class="caught">Caught before${repeats.get(e.id) ? ` · ${esc(fmtDate(repeats.get(e.id)))}` : ''}</span>` : ''}</span>
                <h3 class="entry-type">${esc(e.aircraftType || 'Unknown type')}</h3>
                ${metaLine(e) ? `<span class="entry-meta">${metaLine(e)}</span>` : ''}
                <div class="entry-foot">${routeHtml(e)}<span class="count">${photos.length ? plural(photos.length, 'photo') : 'No photos'}</span></div>
            </div>
        </button>`;
    };
    const by = $('#logbookGroup').value;
    list.classList.toggle('grouped', !!by);
    if (!by) { list.innerHTML = shown.map(card).join(''); return; }
    list.innerHTML = groupEntries(shown, by).map(([key, items]) => `
        <details class="entry-group" data-group="${esc(by + ':' + key)}"${closedGroups.has(by + ':' + key) ? '' : ' open'}>
            <summary><h2>${esc(groupLabel(key, by))}</h2><span class="count">${plural(items.length, 'spot')}</span></summary>
            <div class="entry-list">${items.map(card).join('')}</div>
        </details>`).join('');
}

$('#logbookList').addEventListener('click', (e) => {
    const card = e.target.closest('[data-entry]');
    if (card) openEntry(card.dataset.entry);
});

document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-clear]');
    if (!c) return;
    const which = c.dataset.clear;
    if (which === 'logbook') { $('#logbookSearch').value = ''; $('#logbookField').value = ''; }
    if (which === 'gallery') { $('#gallerySearch').value = ''; $('#galleryField').value = ''; }
    if (which === 'public') { $('#publicSearch').value = ''; $('#publicField').value = ''; S.publicUser = ''; }
    render();
});

/* ------------------------------------------------------------------ */
/* Spot details sheet                                                  */
/* ------------------------------------------------------------------ */

function openEntry(id) {
    S.openEntry = id;
    renderEntrySheet();
    const dlg = $('#entryDialog');
    if (!dlg.open) dlg.showModal();
    $('#entryBody').scrollTop = 0;
}

function renderEntrySheet() {
    const e = S.entries.get(S.openEntry);
    const dlg = $('#entryDialog');
    if (!e) { if (dlg.open) dlg.close(); return; }
    const photos = photosOf(e.id);
    const strip = photos.length
        ? `<div class="entry-strip${photos.length === 1 ? ' single' : ''}">${photos.map((p, i) =>
            `<button type="button" data-photo-index="${i}" aria-label="Open photo ${i + 1} of ${photos.length}"><img src="${esc(p.photoUrl)}" alt="" loading="lazy" decoding="async"></button>`).join('')}</div>`
        : `<div class="entry-nophoto"><span>No photos for this spot yet.</span>
            <label class="btn btn-secondary" for="entryAddPhotos">Add photos</label>
            <input type="file" id="entryAddPhotos" accept="image/*" multiple class="sr-only"></div>`;
    const rows = [
        ['Spotted', fmtDate(e.dateSpotted)],
        ['Location', e.location],
        ['Aircraft ID', e.aircraftId, true],
        ['Flight', e.flightNumber, true],
    ].filter((r) => r[1]);
    const hasRoute = e.origin || e.destination;
    $('#entryBody').innerHTML = `
        <div class="sheet-head">
            <span class="entry-reg">${esc(regOf(e)) || 'Spot'}</span>
            <button type="button" class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
        </div>
        <div class="sheet-scroll" style="padding:0">
            ${strip}
            <div class="entry-head">
                <h2 id="entryTitle" class="entry-type">${esc(e.aircraftType || 'Unknown type')}</h2>
                ${e.operator ? `<p class="entry-meta">${esc(e.operator)}</p>` : ''}
            </div>
            ${hasRoute ? `<div class="entry-route">
                <span class="codes">${esc(e.origin || '---')}${ICON.arrow}${esc(e.destination || '---')}</span>
                ${e.flightNumber ? `<span class="flt">${esc(e.flightNumber)}</span>` : ''}
            </div>` : ''}
            <dl class="kv">
                ${rows.map(([k, v, mono]) => `<dt>${k}</dt><dd${mono ? ' class="mono"' : ''}>${esc(v)}</dd>`).join('')}
                ${e.notes ? `<div class="notes"><dt>Notes</dt><dd>${esc(e.notes)}</dd></div>` : ''}
            </dl>
            <div class="sheet-actions">
                <button type="button" class="btn btn-primary" data-entry-action="edit">Edit</button>
                <button type="button" class="btn btn-secondary" data-entry-action="photos">${photos.length ? 'Photos' : 'Gallery'}</button>
                <button type="button" class="btn btn-secondary" data-entry-action="export">Export</button>
                <span class="spacer"></span>
                <button type="button" class="btn-danger-text" data-entry-action="delete">Delete spot</button>
            </div>
        </div>`;
}

$('#entryDialog').addEventListener('click', (ev) => {
    const dlg = $('#entryDialog');
    if (ev.target === dlg) { dlg.close(); return; }
    if (ev.target.closest('[data-close]')) { dlg.close(); return; }
    const id = S.openEntry;
    const ph = ev.target.closest('[data-photo-index]');
    if (ph) { openLightboxOwn(photosOf(id), +ph.dataset.photoIndex); return; }
    const act = ev.target.closest('[data-entry-action]');
    if (!act) return;
    const a = act.dataset.entryAction;
    if (a === 'edit') openSpotForm(id);
    if (a === 'photos') openGalleryFor(id);
    if (a === 'export') exportSingleLogbook(id);
    if (a === 'delete') deleteSpotFlow(id);
});

$('#entryDialog').addEventListener('change', (ev) => {
    if (ev.target.id !== 'entryAddPhotos') return;
    const files = Array.from(ev.target.files || []);
    if (!files.length) return;
    const lid = S.openEntry;
    ensureGallery(lid).then((gid) => uploadPhotos(lid, gid, files));
});

/** The spot's gallery, made if it somehow has none (the first version always made one). */
function ensureGallery(logbookId) {
    const gals = S.galleries.get(logbookId);
    if (gals && gals.size) return Promise.resolve([...gals.values()].sort((a, b) => ms(a.createdAt) - ms(b.createdAt))[0].id);
    const e = S.entries.get(logbookId) || {};
    return logbookRef(logbookId).collection('galleries').add({
        title: e.entryName || generateEntryName(e),
        createdAt: serverTime(),
    }).then((r) => r.id);
}

function openGalleryFor(logbookId) {
    ensureGallery(logbookId).then((gid) => openGallery(logbookId, gid));
}

async function deleteSpotFlow(id) {
    const n = photosOf(id).length;
    const ok = await confirmAction({
        title: 'Delete this spot?',
        text: n ? `Its ${plural(n, 'photo')} will be deleted too, including any you published. This can't be undone.` : "This can't be undone.",
        ok: 'Delete spot',
        danger: true,
    });
    if (!ok) return;
    $('#entryDialog').close();
    busy('Deleting spot');
    try {
        await deleteLogbookDeep(id);
        toast('Spot deleted.');
    } catch (err) {
        console.error(err);
        toast('Could not delete the spot. Try again.', 'error');
    } finally {
        idle();
    }
}

/* ------------------------------------------------------------------ */
/* Add / edit a spot                                                   */
/* ------------------------------------------------------------------ */

const spotForm = $('#spotForm');
const SPOT_FIELDS = ['aircraftType', 'operator', 'aircraftId', 'flightNumber', 'dateSpotted', 'location', 'origin', 'destination', 'notes'];

function openSpotForm(id) {
    S.editing = id;
    const e = id ? S.entries.get(id) : null;
    spotForm.reset();
    $('#aircraftTypeError').hidden = true;
    $('#aircraftType').removeAttribute('aria-invalid');
    SPOT_FIELDS.forEach((k) => { spotForm.elements[k].value = e ? (e[k] || '') : ''; });
    if (!e) spotForm.elements.dateSpotted.value = todayIso();
    $('#spotFormTitle').textContent = e ? 'Edit spot' : 'Log a spot';
    $('#spotSubmit').textContent = e ? 'Save changes' : 'Save spot';
    $('#photosFieldset').hidden = !!e;
    $('#photoPreviews').innerHTML = '';
    $('#photosMeta').textContent = 'Optional. You can add more later.';
    const dlg = $('#spotDialog');
    if (!dlg.open) dlg.showModal();
    $('.sheet-scroll', spotForm).scrollTop = 0;
    setTimeout(() => $('#aircraftType').focus(), 30);
}

$('#photos').addEventListener('change', () => {
    const files = Array.from($('#photos').files || []);
    $('#photosMeta').textContent = files.length ? `${plural(files.length, 'photo')} selected. Tap to change.` : 'Optional. You can add more later.';
    // Thumbnails drawn on canvases: nothing from the file goes into the page as markup or a URL.
    const box = $('#photoPreviews');
    box.replaceChildren();
    files.slice(0, 24).forEach((f) => {
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        c.setAttribute('aria-hidden', 'true');
        box.appendChild(c);
        if (!window.createImageBitmap) return;
        createImageBitmap(f).then((bmp) => {
            const s = Math.min(bmp.width, bmp.height);
            c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 128, 128);
            if (bmp.close) bmp.close();
        }).catch(() => {});
    });
});

$('#spotDialog').addEventListener('click', (ev) => {
    const dlg = $('#spotDialog');
    if (ev.target === dlg || ev.target.closest('[data-close]')) dlg.close();
});

$('#aircraftType').addEventListener('input', () => {
    if ($('#aircraftType').value.trim()) {
        $('#aircraftTypeError').hidden = true;
        $('#aircraftType').removeAttribute('aria-invalid');
    }
});

spotForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = {};
    SPOT_FIELDS.forEach((k) => { v[k] = spotForm.elements[k].value.trim(); });
    if (!v.aircraftType) {
        $('#aircraftTypeError').hidden = false;
        $('#aircraftType').setAttribute('aria-invalid', 'true');
        $('#aircraftType').focus();
        return;
    }
    const entryName = generateEntryName(v);
    const files = Array.from($('#photos').files || []);
    const editing = S.editing;
    $('#spotDialog').close();

    if (editing) {
        busy('Saving changes');
        try {
            await logbookRef(editing).update({ ...v, entryName });
            // Published copies carry the spot's details: keep them in step.
            const fresh = await logbookRef(editing).get();
            const snap = await db.collection('publicGallery').where('logbookRef', '==', logbookRef(editing)).get();
            await Promise.all(snap.docs.map((d) => d.ref.update({ details: fresh.data() }).catch((err) => console.warn('public details', err))));
            if (snap.size) loadPublicGallery();
            toast('Changes saved.');
        } catch (err) {
            console.error(err);
            toast('Could not save your changes. Try again.', 'error');
        } finally {
            idle();
        }
        return;
    }

    busy('Saving spot');
    try {
        const ref = await userRef().collection('logbooks').add({ ...v, entryName, createdAt: serverTime() });
        const gal = await ref.collection('galleries').add({ title: entryName, createdAt: serverTime() });
        if (files.length) await uploadPhotos(ref.id, gal.id, files, true);
        toast(files.length ? `Spot saved with ${plural(files.length, 'photo')}.` : 'Spot saved.');
    } catch (err) {
        console.error(err);
        toast('Could not save the spot. Check your connection and try again.', 'error');
    } finally {
        idle();
    }
});

/* ------------------------------------------------------------------ */
/* Photos: upload, delete, publish                                     */
/* ------------------------------------------------------------------ */

function safeName(name) {
    return String(name || 'photo').replace(/[^\w.\-]+/g, '_').slice(-80);
}

async function uploadPhotos(logbookId, galleryId, files, quiet) {
    const uid = S.user.uid;
    if (!quiet) busy('Uploading');
    let done = 0;
    try {
        for (const file of files) {
            busyText(files.length > 1 ? `Uploading photo ${done + 1} of ${files.length}` : 'Uploading photo');
            const path = `users/${uid}/logbooks/${logbookId}/galleries/${galleryId}/${Date.now()}-${safeName(file.name)}`;
            const ref = storage.ref().child(path);
            await ref.put(file);
            const photoUrl = await ref.getDownloadURL();
            await galleryRef(logbookId, galleryId).collection('photos').add({ photoUrl, createdAt: serverTime() });
            done++;
        }
        if (!quiet) toast(`${plural(done, 'photo')} added.`);
    } catch (err) {
        console.error('upload', err);
        toast(done ? `Added ${done} of ${files.length} photos. The rest failed; try them again.` : 'Upload failed. Check your connection and try again.', 'error');
    } finally {
        if (!quiet) idle();
    }
}

/** Remove a photo everywhere: its record, its file, and any published copy of it. */
async function deletePhotoDeep(logbookId, galleryId, photo) {
    await galleryRef(logbookId, galleryId).collection('photos').doc(photo.id).delete();
    try { await storage.refFromURL(photo.photoUrl).delete(); } catch (err) { console.warn('storage delete', err && err.code); }
    try {
        const pub = await db.collection('publicGallery').where('userId', '==', S.user.uid).where('url', '==', photo.photoUrl).get();
        await Promise.all(pub.docs.map((d) => d.ref.delete()));
        if (pub.size) S.publicPhotos = S.publicPhotos.filter((p) => !pub.docs.some((d) => d.id === p.id));
    } catch (err) { console.warn('unpublish', err); }
}

async function deleteGalleryDeep(logbookId, galleryId) {
    const gref = galleryRef(logbookId, galleryId);
    const photos = await gref.collection('photos').get();
    for (const d of photos.docs) await deletePhotoDeep(logbookId, galleryId, { id: d.id, ...d.data() });
    await gref.delete();
}

async function deleteLogbookDeep(logbookId) {
    const gals = await logbookRef(logbookId).collection('galleries').get();
    for (const g of gals.docs) await deleteGalleryDeep(logbookId, g.id);
    await logbookRef(logbookId).delete();
}

async function publishPhoto(photo) {
    const username = S.profile && S.profile.username;
    if (!username) {
        toast('Pick a username in Account first. It is shown next to published photos.', 'error');
        return false;
    }
    const ok = await confirmAction({
        title: 'Publish this photo?',
        text: `It appears in the public gallery with this spot's details and your username, @${username}. You can remove it any time.`,
        ok: 'Publish',
    });
    if (!ok) return false;
    busy('Publishing');
    try {
        const uref = userRef();
        const lref = logbookRef(photo.logbookId);
        const logbook = await lref.get();
        const doc = await db.collection('publicGallery').add({
            url: photo.photoUrl,
            details: logbook.data(),
            username,
            userId: S.user.uid,
            userRef: uref,
            logbookRef: lref,
        });
        S.publicPhotos.push({ id: doc.id, url: photo.photoUrl, details: logbook.data(), username, userId: S.user.uid });
        toast('Published to the public gallery.');
        return true;
    } catch (err) {
        console.error('publish', err);
        toast('Could not publish the photo. Try again.', 'error');
        return false;
    } finally {
        idle();
    }
}

async function unpublishUrl(url) {
    const mine = S.publicPhotos.filter((p) => p.url === url && p.userId === S.user.uid);
    busy('Removing from the public gallery');
    try {
        const snap = await db.collection('publicGallery').where('userId', '==', S.user.uid).where('url', '==', url).get();
        await Promise.all(snap.docs.map((d) => d.ref.delete()));
        const ids = new Set([...mine.map((p) => p.id), ...snap.docs.map((d) => d.id)]);
        S.publicPhotos = S.publicPhotos.filter((p) => !ids.has(p.id));
        toast('Removed from the public gallery.');
        return true;
    } catch (err) {
        console.error('unpublish', err);
        toast('Could not remove the photo. Try again.', 'error');
        return false;
    } finally {
        idle();
    }
}

/* ------------------------------------------------------------------ */
/* Gallery tab                                                         */
/* ------------------------------------------------------------------ */

function allGalleries() {
    const out = [];
    for (const [lid, gals] of S.galleries) {
        const e = S.entries.get(lid);
        if (!e) continue;
        for (const g of gals.values()) out.push({ e, g });
    }
    return out;
}

function renderGallery() {
    const grid = $('#galleryGrid');
    const all = allGalleries();
    const withPhotos = all.filter(({ g }) => g.photos.length);
    const photoTotal = withPhotos.reduce((n, { g }) => n + g.photos.length, 0);
    $('#gallerySummary').textContent = S.entriesLoaded ? `${plural(photoTotal, 'photo')} across ${plural(withPhotos.length, 'spot')}` : 'Loading';
    if (!S.entriesLoaded) {
        grid.innerHTML = '<div class="skeleton" style="aspect-ratio:4/3"></div><div class="skeleton" style="aspect-ratio:4/3"></div>';
        return;
    }
    if (!withPhotos.length) {
        grid.innerHTML = `<div class="empty">
            <h2>No photos yet</h2>
            <p>Photos you add to a spot show up here, one gallery per spot. Open a spot in your logbook and add some.</p>
            <button type="button" class="btn btn-secondary" data-tab="logbook">Go to logbook</button>
        </div>`;
        return;
    }
    const q = $('#gallerySearch').value.trim().toLowerCase();
    const field = $('#galleryField').value;
    const order = sortEntries(withPhotos.filter(({ e }) => matches(e, field, q)).map(({ e }) => e), $('#gallerySort').value);
    const rank = new Map(order.map((e, i) => [e.id, i]));
    const shown = withPhotos.filter(({ e }) => rank.has(e.id)).sort((a, b) => rank.get(a.e.id) - rank.get(b.e.id) || ms(a.g.createdAt) - ms(b.g.createdAt));
    if (!shown.length) {
        grid.innerHTML = `<div class="empty">
            <h2>No galleries match “${esc(q)}”</h2>
            <p>Searching in ${esc(field ? FIELD_LABEL[field].toLowerCase() : 'all fields')}. Try a registration, an operator or an airport code.</p>
            <button type="button" class="btn btn-secondary" data-clear="gallery">Clear search</button>
        </div>`;
        return;
    }
    const without = S.entries.size - new Set(withPhotos.map(({ e }) => e.id)).size;
    grid.innerHTML = shown.map(({ e, g }) => `
        <button type="button" class="gal-card" data-gallery="${esc(e.id)}/${esc(g.id)}">
            <div class="gal-cover"><img src="${esc(g.photos[0].photoUrl)}" alt="" loading="lazy" decoding="async"><span class="count">${g.photos.length}</span></div>
            <div class="gal-text">
                ${regOf(e) ? `<span class="entry-reg">${esc(regOf(e))}</span>` : ''}
                <span class="entry-type">${esc(e.aircraftType || 'Unknown type')}</span>
                <span class="entry-meta">${metaLine(e) || '&nbsp;'}</span>
            </div>
        </button>`).join('')
        + (without && !q ? `<p class="footnote" style="grid-column:1/-1">${plural(without, 'spot')} without photos ${without === 1 ? 'is' : 'are'} only in your <button type="button" class="link" data-tab="logbook">logbook</button>.</p>` : '');
}

$('#galleryGrid').addEventListener('click', (e) => {
    const c = e.target.closest('[data-gallery]');
    if (!c) return;
    const [lid, gid] = c.dataset.gallery.split('/');
    openGallery(lid, gid);
});

/* ------------------------------------------------------------------ */
/* Gallery sheet                                                       */
/* ------------------------------------------------------------------ */

function openGallery(logbookId, galleryId) {
    S.openGallery = { logbookId, galleryId };
    renderGallerySheet();
    const dlg = $('#galleryDialog');
    if (!dlg.open) dlg.showModal();
}

function currentGallery() {
    const o = S.openGallery;
    if (!o) return null;
    const gals = S.galleries.get(o.logbookId);
    const g = gals && gals.get(o.galleryId);
    const e = S.entries.get(o.logbookId);
    return g && e ? { e, g } : null;
}

function renderGallerySheet() {
    const cur = currentGallery();
    const dlg = $('#galleryDialog');
    if (!cur) { if (dlg.open) dlg.close(); return; }
    const { e, g } = cur;
    $('#galleryBody').innerHTML = `
        <div class="sheet-head">
            <div style="min-width:0">
                ${regOf(e) ? `<span class="entry-reg">${esc(regOf(e))}</span>` : ''}
                <h2 id="galleryDialogTitle">${esc(e.aircraftType || 'Gallery')}</h2>
            </div>
            <button type="button" class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
        </div>
        <div class="sheet-scroll" style="padding:0">
            <div class="gal-toolbar">
                <label class="btn btn-primary" for="galleryAddPhotos">Add photos</label>
                <input type="file" id="galleryAddPhotos" accept="image/*" multiple class="sr-only">
                <button type="button" class="btn btn-secondary" data-gal-action="export"${g.photos.length ? '' : ' disabled aria-describedby="galNoExport"'}>Export</button>
                <span class="spacer"></span>
                <span class="count num">${plural(g.photos.length, 'photo')}</span>
            </div>
            ${g.photos.length
                ? `<div class="photo-grid" style="padding:0 20px">${g.photos.map((p, i) => `
                    <button type="button" data-gal-photo="${i}" class="${isPublished(p.photoUrl) ? 'pub-dot' : ''}" aria-label="Open photo ${i + 1} of ${g.photos.length}${isPublished(p.photoUrl) ? ', published' : ''}">
                        <img src="${esc(p.photoUrl)}" alt="" loading="lazy" decoding="async">
                    </button>`).join('')}</div>`
                : `<p class="gal-empty" id="galNoExport">No photos here yet. Add some from your phone or computer.</p>`}
            <div class="sheet-actions">
                <button type="button" class="btn btn-secondary" data-gal-action="details">Spot details</button>
                <span class="spacer"></span>
                <button type="button" class="btn-danger-text" data-gal-action="delete">Delete spot and photos</button>
            </div>
        </div>`;
}

$('#galleryDialog').addEventListener('click', (ev) => {
    const dlg = $('#galleryDialog');
    if (ev.target === dlg || ev.target.closest('[data-close]')) { dlg.close(); return; }
    const cur = currentGallery();
    if (!cur) return;
    const ph = ev.target.closest('[data-gal-photo]');
    if (ph) { openLightboxOwn(cur.g.photos, +ph.dataset.galPhoto); return; }
    const act = ev.target.closest('[data-gal-action]');
    if (!act) return;
    const a = act.dataset.galAction;
    if (a === 'export') exportSingleGallery(cur.e.id, cur.g.id);
    if (a === 'details') { dlg.close(); openEntry(cur.e.id); }
    if (a === 'delete') deleteGalleryFlow(cur.e.id, cur.g.id);
});

$('#galleryDialog').addEventListener('change', (ev) => {
    if (ev.target.id !== 'galleryAddPhotos') return;
    const files = Array.from(ev.target.files || []);
    const o = S.openGallery;
    if (files.length && o) uploadPhotos(o.logbookId, o.galleryId, files);
});

async function deleteGalleryFlow(logbookId, galleryId) {
    const cur = currentGallery();
    const n = cur ? cur.g.photos.length : 0;
    const gals = S.galleries.get(logbookId);
    const last = !gals || gals.size <= 1;
    const ok = await confirmAction({
        title: last ? 'Delete this spot and its photos?' : 'Delete this gallery?',
        text: `${n ? `All ${plural(n, 'photo')} will be deleted, including any you published.` : 'It has no photos.'}${last ? ' The spot is removed from your logbook too.' : ''} This can't be undone.`,
        ok: 'Delete',
        danger: true,
    });
    if (!ok) return;
    $('#galleryDialog').close();
    busy('Deleting');
    try {
        await deleteGalleryDeep(logbookId, galleryId);
        const rest = await logbookRef(logbookId).collection('galleries').get();
        if (rest.empty) await logbookRef(logbookId).delete();
        toast(last ? 'Spot and photos deleted.' : 'Gallery deleted.');
    } catch (err) {
        console.error(err);
        toast('Could not delete everything. Try again.', 'error');
    } finally {
        idle();
    }
}

/* ------------------------------------------------------------------ */
/* Public gallery                                                      */
/* ------------------------------------------------------------------ */

function publicShown() {
    const q = $('#publicSearch').value.trim().toLowerCase();
    const field = $('#publicField').value;
    return S.publicPhotos.filter((p) => {
        if (S.publicUser && String(p.username || '').toLowerCase() !== S.publicUser.toLowerCase()) return false;
        return matches(p.details || {}, field, q, p);
    });
}

function renderPublic() {
    const grid = $('#publicGrid');
    const chip = $('#publicChip');
    if (chip) chip.remove();
    if (S.publicUser) {
        grid.insertAdjacentHTML('beforebegin', `<div class="filter-chip" id="publicChip"><span>Photos by <span class="mono">@${esc(S.publicUser)}</span></span><button type="button" data-public-user="">Show everyone</button></div>`);
    }
    if (!S.publicLoaded) {
        grid.innerHTML = '<div class="skeleton" style="height:180px;margin-bottom:12px"></div><div class="skeleton" style="height:240px"></div>';
        $('#publicSummary').textContent = 'Photos spotters chose to share.';
        return;
    }
    $('#publicSummary').textContent = `${plural(S.publicPhotos.length, 'photo')} spotters chose to share.`;
    if (!S.publicPhotos.length) {
        grid.innerHTML = `<div class="empty" style="column-span:all">
            <h2>Nothing published yet</h2>
            <p>Open one of your photos and choose Publish to share it here, with the spot's details and your username.</p>
        </div>`;
        return;
    }
    const shown = publicShown();
    if (!shown.length) {
        grid.innerHTML = `<div class="empty" style="column-span:all">
            <h2>No photos match</h2>
            <p>Try another aircraft type, operator or username.</p>
            <button type="button" class="btn btn-secondary" data-clear="public">Clear search</button>
        </div>`;
        return;
    }
    grid.innerHTML = shown.map((p, i) => {
        const d = p.details || {};
        return `<figure class="pub-item">
            <button type="button" class="pub-photo" data-pub="${i}" aria-label="Open ${esc(d.aircraftType || 'photo')}${p.username ? ' by ' + esc(p.username) : ''}">
                <img src="${esc(p.url)}" alt="" loading="lazy" decoding="async">
            </button>
            <figcaption class="pub-cap">
                <span class="t">${esc(d.aircraftType || 'Unknown type')}${regOf(d) ? ` <span class="mono" style="font-size:12px;color:var(--mute)">${esc(regOf(d))}</span>` : ''}</span>
                ${p.username ? `<button type="button" class="by" data-public-user="${esc(p.username)}">@${esc(p.username)}</button>` : ''}
            </figcaption>
        </figure>`;
    }).join('');
}

$('#screen-public-gallery').addEventListener('click', (e) => {
    const u = e.target.closest('[data-public-user]');
    if (u) { S.publicUser = u.dataset.publicUser; window.scrollTo(0, 0); render(); return; }
    const p = e.target.closest('[data-pub]');
    if (p) openLightboxPublic(publicShown(), +p.dataset.pub);
});

/* ------------------------------------------------------------------ */
/* Lightbox                                                            */
/* ------------------------------------------------------------------ */

function openLightboxOwn(photos, index) {
    if (!photos.length) return;
    S.lb = { mode: 'own', items: photos.slice(), index };
    showLightbox();
}
function openLightboxPublic(items, index) {
    if (!items.length) return;
    S.lb = { mode: 'public', items: items.slice(), index };
    showLightbox();
}

function showLightbox() {
    const dlg = $('#lightbox');
    renderLightbox();
    if (!dlg.open) { dlg.showModal(); setTimeout(hintSwipe, 450); }
}

function lbStep(d) {
    if (!S.lb || S.lb.items.length < 2) return;
    S.lb.index = (S.lb.index + d + S.lb.items.length) % S.lb.items.length;
    renderLightbox();
}

function detailRows(d) {
    const rows = [
        ['Operator', d.operator],
        ['Aircraft ID', d.aircraftId, true],
        ['Flight', d.flightNumber, true],
        ['Route', (d.origin || d.destination) ? `${d.origin || '---'} → ${d.destination || '---'}` : '', true],
        ['Spotted', fmtDate(d.dateSpotted)],
        ['Location', d.location],
    ].filter((r) => r[1]);
    return `<dl class="kv">${rows.map(([k, v, mono]) => `<dt>${k}</dt><dd${mono ? ' class="mono"' : ''}>${esc(v)}</dd>`).join('')}
        ${d.notes ? `<div class="notes"><dt>Notes</dt><dd>${esc(d.notes)}</dd></div>` : ''}</dl>`;
}

function renderLightbox() {
    const lb = S.lb;
    if (!lb) return;
    const item = lb.items[lb.index];
    const many = lb.items.length > 1;
    $('#lbCount').textContent = many ? `${lb.index + 1} / ${lb.items.length}` : '';
    $('#lbPrev').hidden = !many;
    $('#lbNext').hidden = !many;
    const img = $('#lbImage');
    let d, actions = '';
    if (lb.mode === 'own') {
        d = S.entries.get(item.logbookId) || {};
        img.src = item.photoUrl;
        const pub = isPublished(item.photoUrl);
        actions = `<div class="lb-actions">
            ${pub
                ? `<span class="lb-status">In the public gallery</span><button type="button" class="btn btn-secondary" data-lb="unpublish">Unpublish</button>`
                : `<button type="button" class="btn btn-secondary" data-lb="publish">Publish</button>`}
            <span class="spacer"></span>
            <button type="button" class="btn-danger-text" data-lb="delete">Delete photo</button>
        </div>`;
    } else {
        d = item.details || {};
        img.src = item.url;
        const mine = S.user && item.userId === S.user.uid;
        actions = `<div class="lb-actions">
            ${item.username ? `<span class="lb-status mono">@${esc(item.username)}</span>` : ''}
            <span class="spacer"></span>
            ${mine ? '<button type="button" class="btn-danger-text" data-lb="remove-public">Remove from public</button>' : ''}
        </div>`;
    }
    img.alt = [d.aircraftType, regOf(d)].filter(Boolean).join(' ') || 'Photo';
    $('#lbInfo').innerHTML = `
        <div>
            ${regOf(d) ? `<span class="entry-reg">${esc(regOf(d))}</span>` : ''}
            <p class="entry-type">${esc(d.aircraftType || 'Unknown type')}</p>
        </div>
        ${detailRows(d)}
        ${actions}`;
}

$('#lbPrev').addEventListener('click', () => lbStep(-1));
$('#lbNext').addEventListener('click', () => lbStep(1));
$('#lightbox').addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-close]')) { $('#lightbox').close(); return; }
    const a = ev.target.closest('[data-lb]');
    if (!a || !S.lb) return;
    const item = S.lb.items[S.lb.index];
    const act = a.dataset.lb;
    if (act === 'publish') { if (await publishPhoto(item)) { renderLightbox(); render(); } }
    if (act === 'unpublish') { if (await unpublishUrl(item.photoUrl)) { renderLightbox(); render(); } }
    if (act === 'delete') {
        const ok = await confirmAction({
            title: 'Delete this photo?',
            text: isPublished(item.photoUrl) ? "It's also removed from the public gallery. This can't be undone." : "This can't be undone.",
            ok: 'Delete photo',
            danger: true,
        });
        if (!ok) return;
        busy('Deleting photo');
        try {
            await deletePhotoDeep(item.logbookId, item.galleryId, item);
            S.lb.items.splice(S.lb.index, 1);
            if (!S.lb.items.length) $('#lightbox').close();
            else { S.lb.index = Math.min(S.lb.index, S.lb.items.length - 1); renderLightbox(); }
            toast('Photo deleted.');
        } catch (err) {
            console.error(err);
            toast('Could not delete the photo. Try again.', 'error');
        } finally {
            idle();
        }
    }
    if (act === 'remove-public') {
        const ok = await confirmAction({ title: 'Remove from the public gallery?', text: 'The photo stays in your own gallery.', ok: 'Remove', danger: true });
        if (!ok) return;
        busy('Removing');
        try {
            await db.collection('publicGallery').doc(item.id).delete();
            S.publicPhotos = S.publicPhotos.filter((p) => p.id !== item.id);
            S.lb.items.splice(S.lb.index, 1);
            if (!S.lb.items.length) $('#lightbox').close();
            else { S.lb.index = Math.min(S.lb.index, S.lb.items.length - 1); renderLightbox(); }
            toast('Removed from the public gallery.');
            render();
        } catch (err) {
            console.error(err);
            toast('Could not remove the photo. Try again.', 'error');
        } finally {
            idle();
        }
    }
});
$('#lightbox').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); lbStep(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); lbStep(1); }
});
$('#lightbox').addEventListener('close', () => { S.lb = null; $('#lbImage').removeAttribute('src'); render(); });
(function swipe() {
    // The photo follows the finger, so a swipe is something you can feel, then
    // glides off to the next one. Usage showed "Next photo" tapped 8 times in a
    // row and no swipes at all: people didn't know they could.
    let x0 = null, y0 = null, dx = 0, sideways = null;
    const el = $('.lb-image'), img = $('#lbImage');
    const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const many = () => S.lb && S.lb.items.length > 1;
    const slide = (x, animate) => {
        img.style.transition = animate && !reduce() ? 'transform .22s var(--ease), opacity .22s var(--ease)' : 'none';
        img.style.transform = x ? `translateX(${x}px)` : '';
        img.style.opacity = x ? String(Math.max(0.35, 1 - Math.abs(x) / 600)) : '';
    };
    el.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1 || !many()) return;
        x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; sideways = null;
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
        if (x0 == null) return;
        dx = e.touches[0].clientX - x0;
        const dy = e.touches[0].clientY - y0;
        if (sideways == null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) sideways = Math.abs(dx) > Math.abs(dy);
        if (sideways) slide(dx, false);
    }, { passive: true });
    const end = () => {
        if (x0 == null) return;
        const go = sideways && Math.abs(dx) > 50;
        x0 = y0 = null;
        if (!go) { slide(0, true); return; }
        const dir = dx < 0 ? 1 : -1, w = el.clientWidth || 400;
        slide(-dir * w, true);
        setTimeout(() => {
            lbStep(dir);
            slide(dir * w * 0.4, false);   // the next photo comes in from the side it's on
            requestAnimationFrame(() => requestAnimationFrame(() => slide(0, true)));
        }, reduce() ? 0 : 160);
    };
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
})();

/* The first few times a set of photos opens on a touch screen, the photo
   nudges sideways once, so the swipe is discoverable without a tip to read. */
function hintSwipe() {
    if (!S.lb || S.lb.items.length < 2 || !matchMedia('(pointer: coarse)').matches) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let n = 0;
    try { n = Number(localStorage.getItem('aero.swipeHint') || 0); } catch { /* private mode */ }
    if (n >= 3) return;
    try { localStorage.setItem('aero.swipeHint', String(n + 1)); } catch { /* private mode */ }
    const img = $('#lbImage');
    img.classList.remove('lb-peek');
    void img.offsetWidth;
    img.classList.add('lb-peek');
    img.addEventListener('animationend', () => img.classList.remove('lb-peek'), { once: true });
}

/* ------------------------------------------------------------------ */
/* Account                                                             */
/* ------------------------------------------------------------------ */

const usernameKey = (username) => String(username || '').trim().toLowerCase();

function validateUsersUsername(username) {
    return db.collection('usernames').doc(usernameKey(username)).get().then((doc) => {
        return !doc.exists || (auth.currentUser && doc.data().uid === auth.currentUser.uid);
    });
}

// Claim a username for this account (and let go of the old one).
function claimUsername(uid, username, previous) {
    const key = usernameKey(username);
    if (!key) return Promise.resolve();
    const claim = db.collection('usernames').doc(key).get().then((doc) => {
        if (!doc.exists) return db.collection('usernames').doc(key).set({ uid });
    });
    const release = previous && usernameKey(previous) !== key
        ? db.collection('usernames').doc(usernameKey(previous)).delete().catch(() => {})
        : Promise.resolve();
    return Promise.all([claim, release]).catch((error) => console.warn('Username claim:', error));
}

let accountDirty = false;
$('#accountForm').addEventListener('input', () => { accountDirty = true; });

function fillAccount() {
    const p = S.profile || {};
    const f = $('#accountForm');
    accountDirty = false;
    f.firstName.value = p.firstName || '';
    f.lastName.value = p.lastName || '';
    f.username.value = p.username || '';
    f.email.value = (S.user && S.user.email) || p.email || '';
    $('#accountError').hidden = true;
    const n = S.entries.size;
    $('#accountSummary').textContent = S.entriesLoaded ? `${plural(n, 'spot')} logged` : '';
    $('#sessionText').textContent = S.user ? `Signed in as ${S.user.email || 'you'}.` : '';
    $('#usernameHint').textContent = p.username ? 'Shown next to photos you publish. Changing it updates them too.' : 'Pick one to publish photos. It is shown next to them.';
    $('#usernameHint').className = 'hint';
}

$('#accountForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const user = auth.currentUser;
    if (!user) return;
    const firstName = f.firstName.value.trim();
    const lastName = f.lastName.value.trim();
    const username = f.username.value.trim();
    const email = f.email.value.trim();
    const err = $('#accountError');
    err.hidden = true;
    if (!username) { err.textContent = 'Enter a username. It is shown next to photos you publish.'; err.hidden = false; f.username.focus(); return; }
    if (!/^\S+@\S+\.\S+$/.test(email)) { err.textContent = 'Enter a valid email, like name@example.com.'; err.hidden = false; f.email.focus(); return; }
    const btn = $('#accountSubmit');
    btn.disabled = true;
    try {
        const current = (await userRef().get()).data() || {};
        const changedName = username !== current.username;
        if (changedName && !(await validateUsersUsername(username))) {
            err.textContent = `@${username} is taken. Try another.`;
            err.hidden = false;
            f.username.focus();
            return;
        }
        if (email !== user.email) await user.updateEmail(email);
        await userRef().update({ firstName, lastName, username, email });
        if (changedName) {
            await claimUsername(user.uid, username, current.username);
            const pub = await db.collection('publicGallery').where('userId', '==', user.uid).get();
            if (!pub.empty) {
                const batch = db.batch();
                pub.forEach((d) => batch.update(d.ref, { username }));
                await batch.commit();
                S.publicPhotos.forEach((p) => { if (p.userId === user.uid) p.username = username; });
            }
        }
        accountDirty = false;
        toast('Account saved.');
    } catch (e) {
        console.error('account', e);
        err.textContent = e && e.code === 'auth/requires-recent-login'
            ? 'To change your email, sign out and back in, then try again.'
            : e && e.code === 'auth/email-already-in-use' ? 'That email belongs to another account.'
            : 'Could not save your account. Try again.';
        err.hidden = false;
    } finally {
        btn.disabled = false;
    }
});

$('#username').addEventListener('blur', async () => {
    const v = $('#username').value.trim();
    const hint = $('#usernameHint');
    if (!v || (S.profile && v === S.profile.username)) return;
    try {
        const free = await validateUsersUsername(v);
        hint.textContent = free ? `@${v} is available.` : `@${v} is taken. Try another.`;
        hint.className = 'hint ' + (free ? 'ok' : 'bad');
    } catch (e) { /* checked again on save */ }
});

$('#logoutBtn').addEventListener('click', () => {
    stopAll();
    store.del('activeContainer');
    auth.signOut().catch((e) => console.error('Logout Error:', e));
});

$('#deleteAccountBtn').addEventListener('click', async () => {
    const user = auth.currentUser;
    if (!user) return;
    const ok = await confirmAction({
        title: 'Delete your account?',
        text: `Every spot, photo and published photo goes, along with your profile. There is no undo.`,
        ok: 'Delete account',
        danger: true,
    });
    if (!ok) return;
    busy('Deleting your data');
    const uid = user.uid;
    try {
        const logbooks = await userRef().collection('logbooks').get();
        let i = 0;
        for (const l of logbooks.docs) {
            busyText(`Deleting spot ${++i} of ${logbooks.size}`);
            await deleteLogbookDeep(l.id);
        }
        const pub = await db.collection('publicGallery').where('userId', '==', uid).get();
        await Promise.all(pub.docs.map((d) => d.ref.delete()));
        const name = S.profile && S.profile.username;
        if (name) await db.collection('usernames').doc(usernameKey(name)).delete().catch(() => {});
        stopAll();
        await db.collection('users').doc(uid).delete();
        await user.delete();
        store.del('activeContainer');
        toast('Your account was deleted.');
    } catch (e) {
        console.error('delete account', e);
        toast(e && e.code === 'auth/requires-recent-login'
            ? 'Your data is deleted, but the sign-in itself needs a fresh login. Sign out, sign back in, and delete again.'
            : 'Could not finish deleting your account. Try again.', 'error');
    } finally {
        idle();
    }
});

/* ------------------------------------------------------------------ */
/* Export (.zip)                                                       */
/* ------------------------------------------------------------------ */

function entryText(logbook) {
    let t = `**${logbook.entryName}**\n\n`;
    if (logbook.aircraftType) t += `Aircraft Type: ${logbook.aircraftType}\n`;
    if (logbook.operator) t += `Operator: ${logbook.operator}\n`;
    if (logbook.aircraftId) t += `Aircraft ID: ${logbook.aircraftId}\n`;
    if (logbook.flightNumber) t += `Flight Number: ${logbook.flightNumber}\n`;
    if (logbook.dateSpotted) t += `Date Spotted: ${logbook.dateSpotted}\n`;
    if (logbook.location) t += `Location: ${logbook.location}\n`;
    if (logbook.origin) t += `Origin: ${logbook.origin}\n`;
    if (logbook.destination) t += `Destination: ${logbook.destination}\n`;
    if (logbook.notes) t += `Notes: ${logbook.notes}\n`;
    return t.trim();
}

function fileNameFromUrl(url, i) {
    try {
        const m = /\/o\/([^?]+)/.exec(url);
        if (m) return decodeURIComponent(m[1]).split('/').pop();
    } catch (e) { /* fall through */ }
    return `photo-${i + 1}.jpg`;
}

async function addGalleryToZip(zip, headerText, logbookId, galleryDoc, progress) {
    const folder = zip.folder(`${headerText}/${galleryDoc.data().title || 'Gallery'}`);
    const photos = await galleryDoc.ref.collection('photos').get();
    const used = new Set();
    let i = 0;
    for (const p of photos.docs) {
        const url = p.data().photoUrl;
        if (!url) continue;
        if (progress) progress();
        let name = fileNameFromUrl(url, i++);
        while (used.has(name)) name = '1-' + name;
        used.add(name);
        try {
            const blob = await (await fetch(url)).blob();
            folder.file(name, blob);
        } catch (err) { console.warn('export photo', err); }
    }
}

async function runExport(label, build, filename) {
    busy(label);
    try {
        const zip = new JSZip();
        const name = (await build(zip)) || filename;
        busyText('Packing the .zip');
        const content = await zip.generateAsync({ type: 'blob' });
        saveAs(content, name);
    } catch (err) {
        console.error('export', err);
        toast('Export failed. Check your connection and try again.', 'error');
    } finally {
        idle();
    }
}

function exportLogbooks() {
    return runExport('Exporting entries', async (zip) => {
        const snap = await userRef().collection('logbooks').get();
        snap.forEach((doc) => { const l = doc.data(); zip.file(`${l.entryName}.txt`, entryText(l)); });
    }, 'logbooks.zip');
}

function exportGalleries(withText) {
    return runExport(withText ? 'Exporting everything' : 'Exporting galleries', async (zip) => {
        const snap = await userRef().collection('logbooks').get();
        let n = 0;
        for (const l of snap.docs) {
            const data = l.data();
            if (withText) zip.file(`${data.entryName}.txt`, entryText(data));
            const gals = await l.ref.collection('galleries').get();
            for (const g of gals.docs) await addGalleryToZip(zip, data.entryName, l.id, g, () => busyText(`Downloading photo ${++n}`));
        }
    }, withText ? 'all_data.zip' : 'galleries.zip');
}

function exportSingleLogbook(logbookId) {
    return runExport('Exporting spot', async (zip) => {
        const doc = await logbookRef(logbookId).get();
        if (!doc.exists) return null;
        const l = doc.data();
        zip.file(`${l.entryName}.txt`, entryText(l));
        const gals = await doc.ref.collection('galleries').get();
        for (const g of gals.docs) await addGalleryToZip(zip, l.entryName, logbookId, g);
        return `${l.entryName}.zip`;
    }, 'entry.zip');
}

function exportSingleGallery(logbookId, galleryId) {
    return runExport('Exporting gallery', async (zip) => {
        const doc = await logbookRef(logbookId).get();
        const g = await galleryRef(logbookId, galleryId).get();
        if (doc.exists && g.exists) await addGalleryToZip(zip, doc.data().entryName, logbookId, g);
    }, 'gallery.zip');
}

$('#exportLogbookBtn').addEventListener('click', exportLogbooks);
$('#exportGalleriesBtn').addEventListener('click', () => exportGalleries(false));
$('#exportAllBtn').addEventListener('click', () => exportGalleries(true));

/* ------------------------------------------------------------------ */
/* Sign in, sign up                                                    */
/* ------------------------------------------------------------------ */

// The first version kept the password itself in this browser for "Remember me". Never again.
store.del('password');
if (store.get('email')) $('#loginEmail').value = store.get('email');

function showAuthPanel(which, notice) {
    $('#loginPanel').hidden = which !== 'login';
    $('#signupPanel').hidden = which !== 'signup';
    const n = $('#loginNotice');
    n.hidden = !notice;
    n.textContent = notice || '';
    $('#loginError').hidden = true;
    $('#signupError').hidden = true;
    window.scrollTo(0, 0);
}
$('#signupLink').addEventListener('click', () => showAuthPanel('signup'));
$('#loginLink').addEventListener('click', () => showAuthPanel('login'));

function loginError(msg) {
    const el = $('#loginError');
    el.textContent = msg;
    el.hidden = !msg;
}

function authMessage(error) {
    const code = (error && error.code) || '';
    const msg = (error && error.message) || '';
    if (msg.includes('INVALID_LOGIN_CREDENTIALS') || ['auth/wrong-password', 'auth/user-not-found', 'auth/invalid-credential', 'auth/invalid-login-credentials'].includes(code))
        return 'That email and password don’t match. Check both, or reset your password.';
    if (code === 'auth/too-many-requests') return 'Too many tries. Wait a few minutes, or reset your password.';
    if (code === 'auth/invalid-email') return 'Enter a valid email, like name@example.com.';
    if (code === 'auth/network-request-failed') return 'No connection. Check your internet and try again.';
    return 'Something went wrong. Try again in a moment.';
}

$('#loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = $('#loginEmail').value.trim();
    const password = $('#loginPassword').value;
    const remember = $('#rememberMe').checked;
    loginError('');
    if (!email) { loginError('Enter your email.'); $('#loginEmail').focus(); return; }
    if (!password) { loginError('Enter your password.'); $('#loginPassword').focus(); return; }
    const btn = $('#loginSubmit');
    btn.disabled = true;
    btn.textContent = 'Signing in';
    S.holdAuth = true;
    try {
        await auth.setPersistence(remember ? firebase.auth.Auth.Persistence.LOCAL : firebase.auth.Auth.Persistence.SESSION).catch(() => {});
        const { user } = await auth.signInWithEmailAndPassword(email, password);
        if (!user.emailVerified) {
            await auth.signOut();
            showAuthPanel('login', `Verify your email first. We sent a link to ${email}. If it's gone, use “Resend verification email” below.`);
            return;
        }
        if (remember) store.set('email', email); else store.del('email');
        // Accounts from before usernames were claimed separately claim theirs now.
        db.collection('users').doc(user.uid).get().then((d) => d.exists && claimUsername(user.uid, d.data().username)).catch(() => {});
        S.holdAuth = false;
        onSignedIn(user);
    } catch (error) {
        console.error('Error logging in: ', error);
        loginError(authMessage(error));
    } finally {
        S.holdAuth = false;
        btn.disabled = false;
        btn.textContent = 'Sign in';
    }
});

$('#forgotPasswordLink').addEventListener('click', async () => {
    const email = $('#loginEmail').value.trim();
    if (!email) { loginError('Enter your email above, then choose “Forgot password?” again.'); $('#loginEmail').focus(); return; }
    try {
        await auth.sendPasswordResetEmail(email);
        showAuthPanel('login', `If ${email} has an account, a reset link is on its way.`);
    } catch (error) {
        console.error('Error sending password reset email:', error);
        loginError(authMessage(error));
    }
});

$('#resendVerificationLink').addEventListener('click', async () => {
    const email = $('#loginEmail').value.trim();
    const password = $('#loginPassword').value;
    if (!email || !password) { loginError('Enter your email and password above, then choose “Resend verification email” again.'); return; }
    S.holdAuth = true;
    try {
        const { user } = await auth.signInWithEmailAndPassword(email, password);
        if (user.emailVerified) {
            await auth.signOut();
            showAuthPanel('login', 'That email is already verified. Sign in below.');
        } else {
            await user.sendEmailVerification();
            await auth.signOut();
            showAuthPanel('login', `Verification link sent to ${email}. Open it, then sign in.`);
        }
    } catch (error) {
        console.error('Error resending verification:', error);
        loginError(authMessage(error));
    } finally {
        S.holdAuth = false;
    }
});

$('#signupUsername').addEventListener('blur', async () => {
    const v = $('#signupUsername').value.trim();
    const hint = $('#signupUsernameHint');
    if (!v) { hint.textContent = 'Shown next to photos you publish.'; hint.className = 'hint'; return; }
    try {
        const free = await validateUsersUsername(v);
        hint.textContent = free ? `@${v} is available.` : `@${v} is taken. Try another.`;
        hint.className = 'hint ' + (free ? 'ok' : 'bad');
    } catch (e) { /* checked again on submit */ }
});

$('#signupForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const firstName = f.firstName.value.trim();
    const lastName = f.lastName.value.trim();
    const username = f.username.value.trim();
    const email = f.email.value.trim();
    const password = f.password.value;
    const err = $('#signupError');
    const fail = (msg, el) => { err.textContent = msg; err.hidden = false; if (el) el.focus(); };
    err.hidden = true;
    if (!firstName || !lastName) return fail('Enter your first and last name.', firstName ? f.lastName : f.firstName);
    if (!username) return fail('Choose a username. It is shown next to photos you publish.', f.username);
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail('Enter a valid email, like name@example.com.', f.email);
    if (password.length < 6) return fail('Use a password of at least 6 characters.', f.password);
    const btn = $('#signupSubmit');
    btn.disabled = true;
    btn.textContent = 'Creating account';
    S.holdAuth = true;
    try {
        if (!(await validateUsersUsername(username))) return fail(`@${username} is taken. Try another.`, f.username);
        const { user } = await auth.createUserWithEmailAndPassword(email, password);
        await user.sendEmailVerification().catch((e) => console.error('verification email', e));
        await db.collection('users').doc(user.uid).set({ firstName, lastName, username, email });
        await claimUsername(user.uid, username);
        await auth.signOut();
        f.reset();
        $('#loginEmail').value = email;
        $('#loginPassword').value = '';
        showAuthPanel('login', `Account created. Open the link we sent to ${email} to verify it, then sign in.`);
    } catch (error) {
        console.error('Error signing up: ', error);
        const code = error && error.code;
        fail(code === 'auth/email-already-in-use' ? 'That email already has an account. Sign in instead, or reset your password.'
            : code === 'auth/weak-password' ? 'Use a password of at least 6 characters.'
            : authMessage(error));
    } finally {
        S.holdAuth = false;
        btn.disabled = false;
        btn.textContent = 'Create account';
    }
});

/* ------------------------------------------------------------------ */
/* Who's signed in                                                     */
/* ------------------------------------------------------------------ */

function onSignedIn(user) {
    if (S.user && S.user.uid === user.uid && unsubs.length) return;
    stopAll();
    S.user = user;
    $('#splash').hidden = true;
    $('#authView').hidden = true;
    $('#appView').hidden = false;
    renderWho();
    subscribe(user.uid);
    loadPublicGallery();
    showTab(store.get('activeContainer') || 'sky');
}

function onSignedOut() {
    stopAll();
    S.user = null;
    $$('dialog[open]').forEach((d) => d.close());
    $('#splash').hidden = true;
    $('#appView').hidden = true;
    $('#authView').hidden = false;
}

auth.onAuthStateChanged((user) => {
    if (S.holdAuth) return; // sign-in or sign-up is still checking this account
    if (user) onSignedIn(user);
    else onSignedOut();
});

