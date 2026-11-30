/*
 * AeroLogger's Flightradar24 proxy: aircraft near you, for one-tap logging.
 *
 * POST /functions/v1/aerologger-fr24
 *   Authorization: Bearer <Firebase ID token from aerologger-ec6a6>
 *   { "lat": 32.9, "lon": -97.0, "radiusKm": 25 }
 * → { flights: [...], airlines: { ICAO: name }, credits, cached, fetchedAt }
 *
 * The FR24 key never reaches the browser. Credits are what this costs
 * (live flight positions full: 8 credits per returned flight, 1 for an empty
 * answer), so:
 *   - a scan covers a box of at most 2 x 40 km and returns at most 30 flights
 *     (240 credits at most);
 *   - the same spot asked again within 20 seconds gets the cached answer;
 *   - one scan per person every 15 seconds;
 *   - nothing runs once the last 30 days used FR24_MONTHLY_BUDGET credits
 *     (default 24,000 of the Explorer plan's 30,000).
 * Answers are only held in memory for seconds to minutes (FR24's storage
 * rules allow 30 days at most).
 *
 * The FR24 token: the Vault secret named fr24_api_key (the shared Hive key),
 * read through the database (SUPABASE_DB_URL), or else the FR24_API_KEY
 * function secret. 503 until one of them exists.
 * Optional secret:
 *   FR24_MONTHLY_BUDGET   optional credit ceiling over 30 days
 */
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5.9.6';
import postgres from 'npm:postgres@3.4.4';

const PROJECT = 'aerologger-ec6a6';
const FR24 = 'https://fr24api.flightradar24.com/api';
const ORIGINS = ['https://aero-logger.com', 'https://www.aero-logger.com'];
const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

const MAX_RADIUS_KM = 40;
const LIMIT = 30;
const CACHE_MS = 20_000;
const COOLDOWN_MS = 15_000;

const scans = new Map<string, { at: number; body: unknown }>();
const lastScan = new Map<string, number>();
const airlineNames = new Map<string, string | null>();
let usage = { at: 0, credits: 0 };

const allowOrigin = (o: string | null) =>
    o && (ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) ? o : ORIGINS[0];

function reply(req: Request, status: number, body: unknown) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            'content-type': 'application/json',
            'access-control-allow-origin': allowOrigin(req.headers.get('origin')),
            vary: 'origin',
            'cache-control': 'no-store',
        },
    });
}

async function fr24(path: string, key: string) {
    const res = await fetch(FR24 + path, {
        headers: { accept: 'application/json', 'accept-version': 'v1', authorization: `Bearer ${key}` },
    });
    const text = await res.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    if (!res.ok) {
        const err = new Error(`FR24 ${res.status}: ${text.slice(0, 200)}`) as Error & { status?: number };
        err.status = res.status;
        throw err;
    }
    return body;
}

/** Credits used over the last 30 days, asked at most every 5 minutes. */
async function creditsUsed(key: string) {
    if (Date.now() - usage.at < 5 * 60_000) return usage.credits;
    try {
        const body = await fr24('/usage?period=30d', key);
        const rows: any[] = Array.isArray(body?.data) ? body.data : [];
        const credits = rows.reduce((n, r) => n + (Number(r.credits) || 0), 0);
        usage = { at: Date.now(), credits };
    } catch (e) {
        console.warn('[fr24] usage check failed:', (e as Error).message);
        usage.at = Date.now();
    }
    return usage.credits;
}

/** A few airline names per scan; the page knows the common ones already. */
async function names(codes: string[], key: string) {
    const out: Record<string, string> = {};
    let asked = 0;
    for (const c of codes) {
        if (!/^[A-Z0-9]{3}$/.test(c)) continue;
        if (!airlineNames.has(c) && asked < 4) {
            asked++;
            try {
                const a = await fr24(`/static/airlines/${c}/light`, key);
                airlineNames.set(c, a?.name || null);
            } catch {
                airlineNames.set(c, null);
            }
        }
        const n = airlineNames.get(c);
        if (n) out[c] = n;
    }
    return out;
}

/**
 * The FR24 token: the shared Hive key in Vault (fr24_api_key) first, kept 10
 * minutes; the FR24_API_KEY function secret only if Vault has none.
 */
let keyCache = { at: 0, key: '' };
async function fr24Key() {
    if (keyCache.key && Date.now() - keyCache.at < 10 * 60_000) return keyCache.key;
    const url = Deno.env.get('SUPABASE_DB_URL');
    if (url) {
        const sql = postgres(url, { max: 1, prepare: false, idle_timeout: 5 });
        try {
            const rows = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'fr24_api_key' limit 1`;
            if (rows[0]?.decrypted_secret) keyCache = { at: Date.now(), key: rows[0].decrypted_secret.trim() };
        } catch (e) {
            console.error('[fr24] vault read failed:', (e as Error).message);
        } finally {
            await sql.end({ timeout: 2 });
        }
    }
    return keyCache.key || (Deno.env.get('FR24_API_KEY') || '').trim();
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: {
                'access-control-allow-origin': allowOrigin(req.headers.get('origin')),
                'access-control-allow-methods': 'POST',
                'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info',
                'access-control-max-age': '86400',
                vary: 'origin',
            },
        });
    }
    if (req.method !== 'POST') return reply(req, 405, { error: 'POST only' });

    // Who's asking: a signed-in AeroLogger account.
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    let uid = '';
    try {
        const { payload } = await jwtVerify(token, JWKS, {
            issuer: `https://securetoken.google.com/${PROJECT}`,
            audience: PROJECT,
        });
        uid = String(payload.sub || '');
    } catch {
        return reply(req, 401, { error: 'Sign in to AeroLogger first.', code: 'auth' });
    }
    if (!uid) return reply(req, 401, { error: 'Sign in to AeroLogger first.', code: 'auth' });

    const key = await fr24Key();
    if (!key) return reply(req, 503, { error: 'Live aircraft are not switched on yet.', code: 'not-configured' });

    let input: any = {};
    try { input = await req.json(); } catch { /* empty */ }
    const lat = Number(input.lat), lon = Number(input.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) {
        return reply(req, 400, { error: 'Missing a location.', code: 'location' });
    }
    const radiusKm = Math.min(MAX_RADIUS_KM, Math.max(5, Number(input.radiusKm) || 25));

    // Same place, moments ago: the cached answer costs nothing.
    const cacheKey = `${round(lat, 2)},${round(lon, 2)},${radiusKm}`;
    const hit = scans.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_MS) return reply(req, 200, { ...(hit.body as object), cached: true, credits: 0 });

    const last = lastScan.get(uid) || 0;
    const wait = COOLDOWN_MS - (Date.now() - last);
    if (wait > 0) return reply(req, 429, { error: `Scan again in ${Math.ceil(wait / 1000)} s.`, code: 'cooldown', retryIn: Math.ceil(wait / 1000) });

    const budget = Number(Deno.env.get('FR24_MONTHLY_BUDGET')) || 24_000;
    if (await creditsUsed(key) >= budget) {
        return reply(req, 429, { error: 'This month’s live-aircraft allowance is used up.', code: 'budget' });
    }
    lastScan.set(uid, Date.now());

    const dLat = radiusKm / 111.32;
    const dLon = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    const bounds = [lat + dLat, lat - dLat, lon - dLon, lon + dLon].map((n) => n.toFixed(3)).join(',');

    let rows: any[] = [];
    try {
        const body = await fr24(`/live/flight-positions/full?bounds=${bounds}&limit=${LIMIT}`, key);
        rows = Array.isArray(body?.data) ? body.data : [];
    } catch (e) {
        const status = (e as { status?: number }).status;
        console.error('[fr24] live positions failed:', (e as Error).message);
        if (status === 402) return reply(req, 429, { error: 'The FR24 plan is out of credits.', code: 'budget' });
        if (status === 429) return reply(req, 429, { error: 'FR24 is busy. Try again in a minute.', code: 'rate' });
        return reply(req, 502, { error: 'Could not reach Flightradar24 right now.', code: 'upstream' });
    }
    const credits = rows.length ? rows.length * 8 : 1;
    usage.credits += credits;

    const flights = rows.map((f) => ({
        id: f.fr24_id,
        flight: f.flight || null,
        callsign: f.callsign || null,
        lat: f.lat,
        lon: f.lon,
        track: f.track,
        alt: f.alt,
        gspeed: f.gspeed,
        vspeed: f.vspeed,
        type: f.type || null,
        reg: f.reg || null,
        airline: f.painted_as || f.operating_as || null,
        operatingAs: f.operating_as || null,
        orig: f.orig_iata || f.orig_icao || null,
        dest: f.dest_iata || f.dest_icao || null,
        eta: f.eta || null,
        ts: f.timestamp,
    }));
    const airlines = await names([...new Set(flights.flatMap((f) => [f.airline, f.operatingAs]).filter(Boolean) as string[])], key);

    const body = { flights, airlines, fetchedAt: new Date().toISOString(), radiusKm };
    scans.set(cacheKey, { at: Date.now(), body });
    for (const [k, v] of scans) if (Date.now() - v.at > 10 * 60_000) scans.delete(k);
    return reply(req, 200, { ...body, cached: false, credits });
});
