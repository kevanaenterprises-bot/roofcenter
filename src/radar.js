// Storm replay on the canvass maps: the actual NEXRAD radar picture, frame by frame, for a storm day, so the office
// and reps can play a storm back over their territories and doors, pause it, and drag to any moment.
//
// Frames come from the Iowa Environmental Mesonet (IEM), which archives every NWS radar's Level III images since 2012
// and serves them as free map tiles. This file only works out WHICH frames exist: the radar nearest the map and the
// times it scanned during the storm day. The phone or browser then loads the tiles straight from the IEM:
//   https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::{RADAR}-{PRODUCT}-{YYYYmmddHHMM}/{z}/{x}/{y}.png
//
// Products: N0B (super-res base reflectivity, archived since 29 March 2022), else N0Q (8-bit base reflectivity, 2012 on).
// A storm day runs 5 a.m. to 5 a.m. local, the same as the hail swath (src/hail.js). Radars scan every 1–6 minutes,
// so frames are thinned to one every ~4 minutes (about 360 a day). A finished day never changes and is kept in the
// database; today's list is kept for 2 minutes.
const IEM = 'https://mesonet.agron.iastate.edu';
const TILE_URL = `${IEM}/cache/tile.py/1.0.0/ridge::{radar}-{product}-{ts}/{z}/{x}/{y}.png`;
const N0B_SINCE = '2022-03-29', ARCHIVE_SINCE = '2012-01-01';
const DAY_STARTS_AT = 5;          // local hour, same as src/hail.js
const MIN_GAP_MS = 4 * 60e3;      // thin frames to one per ~4 minutes
const CHUNK_MS = 6 * 3600e3;      // the IEM list service returns at most 500 scans a query; 6 hours stays under it
const TODAY_TTL_MS = 2 * 60e3;

const iso = d => d.toISOString().replace(/:\d{2}\.\d{3}Z$/, 'Z');          // 2026-09-01T00:02Z
const stamp = s => s.replace(/[-:TZ]/g, '').slice(0, 12);                     // 2026-09-01T00:02Z → 202609010002
function dayWindow(day) {
  const [y, m, d] = day.split('-').map(Number);
  return { start: new Date(y, m - 1, d, DAY_STARTS_AT), end: new Date(y, m - 1, d + 1, DAY_STARTS_AT) };
}
const productsFor = day => day >= N0B_SINCE ? ['N0B', 'N0Q'] : ['N0Q'];
const VELOCITY = ['N0S']; // storm-relative velocity: rotation shows as bright green right next to bright red

// Great-circle distance in km
function km(a, b) {
  const r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}
// The IEM's list of radars → NEXRAD sites (not the national composite or the airport TDWRs), nearest first
function nexradsByDistance(radars, at) {
  return (radars || []).filter(r => r.type === 'NEXRAD' && /^[A-Z0-9]{3}$/.test(r.id) && isFinite(r.lat) && isFinite(r.lon))
    .map(r => ({ id: r.id, name: r.name, lat: Number(r.lat), lng: Number(r.lon), km: Math.round(km(at, { lat: Number(r.lat), lng: Number(r.lon) })) }))
    .sort((a, b) => a.km - b.km);
}
// Scan times (ISO strings) → sorted, de-duplicated, at least MIN_GAP_MS apart
function thin(times, gap = MIN_GAP_MS) {
  const out = []; let last = -Infinity;
  for (const t of [...new Set(times)].sort()) { const ms = Date.parse(t); if (!isFinite(ms) || ms - last < gap) continue; out.push(t); last = ms; }
  return out;
}

async function iemJson(path, params) {
  const res = await fetch(`${IEM}${path}?${new URLSearchParams(params)}`, { headers: { 'User-Agent': 'DentCenter/1.0' }, signal: AbortSignal.timeout(30e3) });
  if (!res.ok) throw new Error(`Radar archive: ${res.status}`);
  return res.json();
}
async function listScans(radar, product, start, end) {
  const out = [];
  for (let t = start.getTime(); t < end.getTime(); t += CHUNK_MS) {
    const j = await iemJson('/json/radar.py', { operation: 'list', radar, product, start: iso(new Date(t)), end: iso(new Date(Math.min(t + CHUNK_MS, end.getTime()))) });
    out.push(...(j.scans || []).map(s => s.ts).filter(Boolean));
  }
  return out;
}

// Storm cells at a scan: the NWS radar's own storm table (each cell's position, chance of hail, chance of severe hail,
// biggest hail it estimates, tops and motion), as archived by the IEM. One request returns every radar's cells for the
// volume scan nearest the time; only the asked-for radar's cells are kept.
const CELLS_URL = `${IEM}/geojson/nexrad_attr.py`;
function cellsFrom(gj, radar) {
  return (gj.features || []).filter(f => f.properties?.nexrad === radar && f.geometry?.coordinates?.length === 2)
    .map(f => { const p = f.properties, [lng, lat] = f.geometry.coordinates;
      return { id: p.storm_id, lat: +lat.toFixed(4), lng: +lng.toFixed(4), poh: p.poh ?? null, posh: p.posh ?? null, size: p.max_size ?? null,
        dbz: p.max_dbz ?? null, top: p.top ?? null, from: p.drct ?? null, kt: p.sknt ?? null, tvs: p.tvs && p.tvs !== 'NONE' ? p.tvs : null,
        meso: p.meso && p.meso !== 'NONE' ? p.meso : null, valid: p.valid || null }; })
    // only cells worth a look: some chance of hail, or a rotation signature
    .filter(c => (c.poh || 0) >= 30 || (c.size || 0) >= 0.5 || c.tvs || c.meso);
}

// The websites' storm radar: the map center for each city (src/website.js CITIES)
const PUBLIC_CENTERS = { phx: { lat: 33.4484, lng: -112.074 }, okc: { lat: 35.4676, lng: -97.5164 } };

// Sharp close-up (hail-service/closeup.py): from this zoom in, the replay draws the radar's own Level II scan instead of
// the IEM tiles, which stop getting sharper at zoom 11 (about 12 miles across).
const CLOSEUP_ZOOM = 10;
const CLOSE_URL = '/api/canvass/radar-closeup?radar={radar}&t={ts}&z={z}&x={x}&y={y}';
const closeupBase = () => String(process.env.HAIL_URL || '').trim().replace(/\/+$/, '');
// The hail service's query for one close-up tile, or null if anything is off (3-letter radar, a UTC minute, a real tile)
function closeupQuery(params) {
  const radar = String(params.get('radar') || '').toUpperCase(), t = String(params.get('t') || '');
  const [z, x, y] = ['z', 'x', 'y'].map(k => Number(params.get(k)));
  if (!/^[A-Z0-9]{3}$/.test(radar) || !/^\d{12}$/.test(t) || isNaN(Date.parse(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10)}:${t.slice(10, 12)}:00Z`))) return null;
  if (![z, x, y].every(Number.isInteger) || z < 8 || z > 18 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return null;
  return new URLSearchParams({ radar, t, z, x, y }).toString();
}

function register({ route, send, HttpError }) {
  const { db } = require('./db');
  db.exec(`
  CREATE TABLE IF NOT EXISTS radar_frames (
    day         TEXT NOT NULL,              -- storm day, local (YYYY-MM-DD)
    radar       TEXT NOT NULL,              -- NEXRAD site id, e.g. IWA
    data        TEXT NOT NULL,              -- {product, frames} as JSON
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (day, radar)
  );
  CREATE TABLE IF NOT EXISTS radar_cells (
    radar       TEXT NOT NULL,
    at          TEXT NOT NULL,              -- frame time asked for (UTC, ISO)
    data        TEXT NOT NULL,              -- [cells] as JSON
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (radar, at)
  );`);
  const cellsFlight = new Map();
  async function cellsAt(radar, at) {
    const saved = db.prepare('SELECT data FROM radar_cells WHERE radar = ? AND at = ?').get(radar, at);
    if (saved) return JSON.parse(saved.data);
    const key = radar + '|' + at;
    if (!cellsFlight.has(key)) cellsFlight.set(key, (async () => {
      const res = await fetch(`${CELLS_URL}?valid=${at}`, { headers: { 'User-Agent': 'DentCenter/1.0' }, signal: AbortSignal.timeout(30e3) });
      if (!res.ok) throw new Error(`Storm cells: ${res.status}`);
      const cells = cellsFrom(await res.json(), radar);
      if (Date.now() - Date.parse(at) > 20 * 60e3) db.prepare('INSERT OR REPLACE INTO radar_cells (radar, at, data) VALUES (?, ?, ?)').run(radar, at, JSON.stringify(cells));
      return cells;
    })().finally(() => cellsFlight.delete(key)));
    return cellsFlight.get(key);
  }
  const CANVASS = ['admin', 'office', 'rep'];
  const radarCache = new Map(), todayCache = new Map(), inFlight = new Map();

  // The NEXRAD sites that were running on the day, nearest the point first (cached per day and ~50 km area)
  async function radarsNear(day, at, start) {
    const key = `${day}|${at.lat.toFixed(1)}|${at.lng.toFixed(1)}`;
    if (!radarCache.has(key)) {
      const j = await iemJson('/json/radar.py', { operation: 'available', lat: at.lat.toFixed(3), lon: at.lng.toFixed(3), start: iso(new Date(start.getTime() + 9 * 3600e3)) });
      radarCache.set(key, nexradsByDistance(j.radars, at)); if (radarCache.size > 500) radarCache.delete(radarCache.keys().next().value);
    }
    return radarCache.get(key);
  }
  // view 'velocity': storm-relative velocity (N0S, about every 5 minutes) instead of reflectivity; kept as "<radar>:V"
  async function framesFor(day, radar, start, end, live, view) {
    const vel = view === 'velocity', id = vel ? radar + ':V' : radar, key = `${day}|${id}`;
    if (!live) { const saved = db.prepare('SELECT data FROM radar_frames WHERE day = ? AND radar = ?').get(day, id); if (saved) return JSON.parse(saved.data); }
    else { const c = todayCache.get(key); if (c && Date.now() - c.at < TODAY_TTL_MS) return c.data; }
    if (!inFlight.has(key)) inFlight.set(key, (async () => {
      let out = { product: null, frames: [] };
      for (const product of vel ? VELOCITY : productsFor(day)) {
        const frames = thin(await listScans(radar, product, start, end));
        if (frames.length) { out = { product, frames }; break; }
      }
      if (live) todayCache.set(key, { at: Date.now(), data: out });
      else if (out.frames.length) db.prepare('INSERT OR REPLACE INTO radar_frames (day, radar, data) VALUES (?, ?, ?)').run(day, id, JSON.stringify(out));
      return out;
    })().finally(() => inFlight.delete(key)));
    return inFlight.get(key);
  }

  // GET /api/canvass/radar-cells?radar=IWA&at=2026-10-21T22:30:00Z,…(up to 8) → { cells: { "<at>": [cell] | { error } } }
  route('GET', '/api/canvass/radar-cells', CANVASS, async (req, res, p, me, url) => {
    const radar = String(url.searchParams.get('radar') || '').toUpperCase();
    if (!/^[A-Z0-9]{3}$/.test(radar)) throw new HttpError(400, 'Which radar?');
    const times = [...new Set(String(url.searchParams.get('at') || '').split(',').map(t => { const ms = Date.parse(t); return isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z') : null; }).filter(Boolean))];
    if (!times.length || times.length > 8) throw new HttpError(400, 'Ask for 1 to 8 frame times');
    const out = {};
    await Promise.all(times.map(async at => { try { out[at] = await cellsAt(radar, at); } catch (e) { out[at] = { error: e.name === 'TimeoutError' ? 'took too long' : e.message }; } }));
    send(res, 200, { radar, cells: out });
  });

  // GET /api/public/radar?city=okc[&date=2026-05-23] → the same answer as /api/canvass/radar, for the websites' storm radar
  // (public/site/radar.js). No login, so it only takes a city (its center is fixed here) and a date, and the frame lists are
  // the cached ones: a finished day is saved, today's is kept for 2 minutes. Reflectivity only, IEM tiles only.
  route('GET', '/api/public/radar', null, async (req, res, p, me, url) => {
    const at = PUBLIC_CENTERS[url.searchParams.get('city')] || PUBLIC_CENTERS.phx;
    const today = new Date(Date.now() - DAY_STARTS_AT * 3600e3).toLocaleDateString('en-CA');
    const day = url.searchParams.get('date') || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(new Date(day))) throw new HttpError(400, 'Pick a date');
    if (day < ARCHIVE_SINCE) throw new HttpError(400, 'The radar archive starts in 2012');
    const { start, end } = dayWindow(day), now = new Date();
    if (start > now) throw new HttpError(400, "That day hasn't happened yet");
    const live = end > new Date(now.getTime() - 30 * 60e3);
    try {
      const radars = await radarsNear(day, at, start);
      if (!radars.length) throw new HttpError(404, 'No weather radar covers this area for that day');
      const { product, frames } = await framesFor(day, radars[0].id, start, end > now ? now : end, live, 'reflectivity');
      if (!frames.length) throw new HttpError(404, 'The radar has no pictures saved for that day');
      send(res, 200, { day, today, live, radar: { id: radars[0].id, name: radars[0].name }, center: at, product,
        tileUrl: TILE_URL.replace('{radar}', radars[0].id).replace('{product}', product),
        attribution: 'Radar: NWS NEXRAD via <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">Iowa Environmental Mesonet</a>',
        frames: frames.map(ts => ({ ts, stamp: stamp(ts) })) }, { 'Cache-Control': live ? 'public, max-age=60' : 'public, max-age=86400' });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, e.name === 'TimeoutError' ? 'The radar archive took too long. Try again in a minute.' : 'The radar archive could not be reached');
    }
  });

  // GET /api/canvass/radar-closeup?radar=IWA&t=202610212230&z=14&x=3088&y=6556 → PNG map tile
  // The sharp close-up: drawn by the hail service (hail-service/closeup.py) from the radar's own Level II scan, gate by
  // gate, for when the map is zoomed in past what the IEM tiles show. A finished frame never changes, so the phone keeps
  // its tiles for a week; a 404 means the archive has no scan for that frame and the map goes back to the IEM picture.
  route('GET', '/api/canvass/radar-closeup', CANVASS, async (req, res, p, me, url) => {
    const base = closeupBase();
    if (!base) throw new HttpError(503, "Close-up radar isn't set up on this server (HAIL_URL)");
    const q = closeupQuery(url.searchParams);
    if (!q) throw new HttpError(400, 'Ask for a radar, a frame time and a tile');
    let r;
    try {
      r = await fetch(`${base}/radar-tile?${q}`, { headers: process.env.HAIL_TOKEN ? { Authorization: `Bearer ${process.env.HAIL_TOKEN}` } : {}, signal: AbortSignal.timeout(60e3) });
    } catch (e) { throw new HttpError(502, e.name === 'TimeoutError' ? 'The close-up radar took too long' : 'The close-up radar could not be reached'); }
    if (!r.ok) { const b = await r.json().catch(() => ({})); throw new HttpError(r.status === 404 || r.status === 400 ? r.status : 502, b.error || `Close-up radar: ${r.status}`); }
    const png = Buffer.from(await r.arrayBuffer()), t = url.searchParams.get('t');
    const finished = Date.now() - Date.parse(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10)}:${t.slice(10, 12)}:00Z`) > 30 * 60e3;
    send(res, 200, png, { 'Content-Type': 'image/png', 'Cache-Control': finished ? 'private, max-age=604800, immutable' : 'no-store' });
  });

  // GET /api/canvass/radar?date=2026-10-21&lat=33.4&lng=-111.9[&radar=IWA][&view=velocity]
  // → { day, start, end, live, radar: {id, name, km}, radars: [nearby choices], product, tileUrl, closeUrl, frames: [{ts, stamp}] }
  // closeUrl (reflectivity only, when the hail service is set up): the sharp close-up tiles, for zoom CLOSEUP_ZOOM and in
  route('GET', '/api/canvass/radar', CANVASS, async (req, res, p, me, url) => {
    const day = url.searchParams.get('date') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(new Date(day))) throw new HttpError(400, 'Pick a storm date');
    if (day < ARCHIVE_SINCE) throw new HttpError(400, 'The radar archive starts in 2012');
    const { start, end } = dayWindow(day), now = new Date();
    if (start > now) throw new HttpError(400, "That day hasn't happened yet");
    const at = { lat: Number(url.searchParams.get('lat')), lng: Number(url.searchParams.get('lng')) };
    if (!isFinite(at.lat) || !isFinite(at.lng) || Math.abs(at.lat) > 90 || Math.abs(at.lng) > 180) throw new HttpError(400, 'Missing the map area');
    const live = end > new Date(now.getTime() - 30 * 60e3);
    try {
      const radars = await radarsNear(day, at, start);
      if (!radars.length) throw new HttpError(404, 'No weather radar covers this area for that day');
      const asked = String(url.searchParams.get('radar') || '').toUpperCase();
      const radar = radars.find(r => r.id === asked) || radars[0];
      const view = url.searchParams.get('view') === 'velocity' ? 'velocity' : 'reflectivity';
      const { product, frames } = await framesFor(day, radar.id, start, end > now ? now : end, live, view);
      if (!frames.length) throw new HttpError(404, `The ${radar.name} radar has no ${view === 'velocity' ? 'velocity ' : ''}pictures saved for that day — try the next radar over`);
      send(res, 200, { day, start: start.toISOString(), end: end.toISOString(), live, view, radar, radars: radars.slice(0, 4), product,
        tileUrl: TILE_URL.replace('{radar}', radar.id).replace('{product}', product),
        closeUrl: view === 'reflectivity' && closeupBase() ? CLOSE_URL.replace('{radar}', radar.id) : null, closeZoom: CLOSEUP_ZOOM,
        attribution: 'Radar: NWS NEXRAD via <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">Iowa Environmental Mesonet</a>',
        frames: frames.map(ts => ({ ts, stamp: stamp(ts) })) });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, e.name === 'TimeoutError' ? 'The radar archive took too long. Try again in a minute.' : (e.message || 'The radar archive could not be reached'));
    }
  });
}

module.exports = { register, thin, nexradsByDistance, productsFor, stamp, dayWindow, km, cellsFrom, VELOCITY, closeupQuery, CLOSEUP_ZOOM, CLOSE_URL };
