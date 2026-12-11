// Hail swaths on the canvass maps: where the radar says it hailed on a storm day, in four colored size bands, plus the
// hail reports spotters and the public sent the National Weather Service that day (the "ground truth" pins).
//
//   Swath:   the hail service (hail-service/ — runs next to the app on Railway, reached at HAIL_URL) turns NOAA's free
//            MRMS radar hail estimate (MESH, biggest hail over 24 hours) into GeoJSON bands.
//   Reports: NWS Local Storm Reports of hail, from the Iowa Environmental Mesonet's public GeoJSON feed.
//
// A storm day runs 5 a.m. to 5 a.m. local time, so an afternoon or evening storm is all inside one day. Areas are
// snapped to a half-degree grid so nearby map views share a result, and a finished day is kept in the database —
// NOAA's file for it never changes — so it is only worked out once.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS hail_swaths (
  day         TEXT NOT NULL,              -- storm day, local (YYYY-MM-DD)
  bbox        TEXT NOT NULL,              -- "south,west,north,east", snapped to 0.5°
  data        TEXT NOT NULL,              -- {swath, reports} as JSON
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (day, bbox)
);
CREATE TABLE IF NOT EXISTS hail_frames (
  at          TEXT NOT NULL,              -- radar frame time (UTC, ISO)
  bbox        TEXT NOT NULL,              -- "south,west,north,east", snapped to 0.5°
  data        TEXT NOT NULL,              -- {at, valid, max_in, features} or {at, error} as JSON
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (at, bbox)
);
CREATE TABLE IF NOT EXISTS hail_timelines (
  day         TEXT NOT NULL,              -- storm day, local (YYYY-MM-DD)
  cell        TEXT NOT NULL,              -- "south,west" of the ½° square
  data        TEXT NOT NULL,              -- hail service /timeline answer as JSON
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (day, cell)
);
`);

const SNAP = 0.5, MAX_SPAN = 3;          // degrees
const DAY_STARTS_AT = 5;                  // local hour
const SERVICE_TIMEOUT_MS = 3 * 60e3;
const LSR_URL = 'https://mesonet.agron.iastate.edu/geojson/lsr.geojson';
const inFlight = new Map();

const iso = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
// 5 a.m. local on the day → 5 a.m. local the next morning (the server runs in the shop's time zone, TZ)
function window(day) {
  const [y, m, d] = day.split('-').map(Number);
  return { start: new Date(y, m - 1, d, DAY_STARTS_AT), end: new Date(y, m - 1, d + 1, DAY_STARTS_AT) };
}
function snapBox(raw) {
  const n = String(raw || '').split(',').map(Number);
  if (n.length !== 4 || n.some(x => !isFinite(x))) return null;
  const [s, w, nn, e] = n;
  const box = [Math.floor(s / SNAP) * SNAP, Math.floor(w / SNAP) * SNAP, Math.ceil(nn / SNAP) * SNAP, Math.ceil(e / SNAP) * SNAP];
  if (box[0] >= box[2]) box[2] = box[0] + SNAP;
  if (box[1] >= box[3]) box[3] = box[1] + SNAP;
  return box;
}

async function fetchSwath(end, box) {
  const url = String(process.env.HAIL_URL || '').trim().replace(/\/+$/, '');
  const headers = process.env.HAIL_TOKEN ? { Authorization: `Bearer ${process.env.HAIL_TOKEN}` } : {};
  const res = await fetch(`${url}/swath?end=${iso(end)}&bbox=${box.join(',')}`, { headers, signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(body.error || `Hail service: ${res.status}`); e.status = res.status; throw e; }
  return body;
}

// NWS hail reports in the box for the storm day → [{lat, lng, size, when, place, source, remark}]
async function fetchReports(start, end, box) {
  const [s, w, n, e] = box;
  const q = new URLSearchParams({ sts: iso(start), ets: iso(end), west: w, east: e, north: n, south: s });
  const res = await fetch(`${LSR_URL}?${q}`, { headers: { 'User-Agent': 'DentCenter/1.0' }, signal: AbortSignal.timeout(30e3) });
  if (!res.ok) throw new Error(`Storm reports: ${res.status}`);
  const gj = await res.json();
  return (gj.features || []).map(f => ({ p: f.properties || {}, c: f.geometry?.coordinates || [] }))
    .filter(({ p }) => p.type === 'H' || /hail/i.test(p.typetext || ''))
    .map(({ p, c }) => ({
      lat: Number(p.lat ?? c[1]), lng: Number(p.lon ?? c[0]), size: Number(p.magnitude) || null,
      when: p.valid ? String(p.valid).replace(' ', 'T').replace(/Z?$/, 'Z') : null,
      place: [p.city, p.county && `${p.county} County`, p.state].filter(Boolean).join(', '),
      source: p.source || '', remark: String(p.remark || '').slice(0, 300),
    }))
    .filter(r => isFinite(r.lat) && isFinite(r.lng))
    .sort((a, b) => (b.size || 0) - (a.size || 0));
}

async function build(day, box) {
  const { start, end } = window(day);
  const now = new Date(), live = end > new Date(now.getTime() - 90 * 60e3); // NOAA's last file of the day lands a few minutes late
  const [sw, rp] = await Promise.allSettled([fetchSwath(end > now ? now : end, box), fetchReports(start, end > now ? now : end, box)]);
  if (sw.status === 'rejected') throw sw.reason;
  const out = { day, bbox: box, start: iso(start), end: iso(end), live, swath: sw.value,
    reports: rp.status === 'fulfilled' ? rp.value : [], reports_error: rp.status === 'rejected' ? String(rp.reason?.message || rp.reason) : null };
  if (!live && !out.reports_error) db.prepare('INSERT OR REPLACE INTO hail_swaths (day, bbox, data) VALUES (?, ?, ?)').run(day, box.join(','), JSON.stringify(out));
  return out;
}

// Hail at the moment of each storm-replay frame (hail service /mesh: NOAA's 2-minute hail estimate), for up to 8 frame
// times at once. A frame older than FINAL_AFTER never changes, so it is kept; newer ones are asked for again.
const FINAL_AFTER = 20 * 60e3, MAX_FRAMES = 8;
async function fetchFrames(times, box) {
  const url = String(process.env.HAIL_URL || '').trim().replace(/\/+$/, '');
  const headers = process.env.HAIL_TOKEN ? { Authorization: `Bearer ${process.env.HAIL_TOKEN}` } : {};
  const res = await fetch(`${url}/mesh?at=${times.join(',')}&bbox=${box.join(',')}`, { headers, signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(body.error || `Hail service: ${res.status}`); e.status = res.status; throw e; }
  return body.frames || [];
}
const frameKey = t => { const ms = Date.parse(t); return isFinite(ms) ? iso(new Date(Math.floor(ms / 1000) * 1000)) : null; };
async function hailFrames(times, box, now = Date.now()) {
  const bbox = box.join(','), out = {}, missing = [];
  for (const at of times) {
    const saved = db.prepare('SELECT data FROM hail_frames WHERE at = ? AND bbox = ?').get(at, bbox);
    if (saved) out[at] = JSON.parse(saved.data); else missing.push(at);
  }
  if (missing.length) {
    const got = await fetchFrames(missing, box);
    for (const f of got) {
      const at = frameKey(f.at); if (!at || !missing.includes(at)) continue;
      const v = f.error ? { at, error: f.error } : { at, valid: f.valid, max_in: f.max_in, features: f.features || [] };
      out[at] = v;
      if (now - Date.parse(at) > FINAL_AFTER) db.prepare('INSERT OR REPLACE INTO hail_frames (at, bbox, data) VALUES (?, ?, ?)').run(at, bbox, JSON.stringify(v));
    }
  }
  return out;
}

// Hail at one house (tap a door): the biggest hail the radar estimated at that spot over the storm day, when it hit,
// and the biggest within about half a mile (radar spots are ~1 km and can be off by a street or two). Worked out once
// per storm day and ½° square by the hail service (/timeline) and kept; the first look at a square takes a minute or two.
const NEAR_KM = 0.8, TIMELINE_TIMEOUT_MS = 12 * 60e3;
async function fetchTimeline(start, end, box) {
  const url = String(process.env.HAIL_URL || '').trim().replace(/\/+$/, '');
  const headers = process.env.HAIL_TOKEN ? { Authorization: `Bearer ${process.env.HAIL_TOKEN}` } : {};
  const res = await fetch(`${url}/timeline?start=${iso(start)}&end=${iso(end)}&bbox=${box.join(',')}`, { headers, signal: AbortSignal.timeout(TIMELINE_TIMEOUT_MS) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(body.error || `Hail service: ${res.status}`); e.status = res.status; throw e; }
  return body;
}
const cellOf = (lat, lng) => [Math.floor(lat * 2) / 2, Math.floor(lng * 2) / 2];
function timelineFor(day, cell, now = Date.now()) {
  const key = `t|${day}|${cell.join(',')}`;
  const saved = db.prepare('SELECT data FROM hail_timelines WHERE day = ? AND cell = ?').get(day, cell.join(','));
  if (saved) return Promise.resolve(JSON.parse(saved.data));
  if (!inFlight.has(key)) inFlight.set(key, (async () => {
    const { start, end } = window(day);
    const live = end.getTime() > now - 90 * 60e3;
    const t = await fetchTimeline(start, end.getTime() > now ? new Date(now) : end, [cell[0], cell[1], cell[0] + 0.5, cell[1] + 0.5]);
    if (!live) db.prepare('INSERT OR REPLACE INTO hail_timelines (day, cell, data) VALUES (?, ?, ?)').run(day, cell.join(','), JSON.stringify(t));
    return t;
  })().finally(() => inFlight.delete(key)));
  return inFlight.get(key);
}
// One spot in a timeline grid → { size, at } (inches, ISO time) plus the biggest within NEAR_KM
function pointIn(t, lat, lng) {
  const r = Math.floor((t.top - lat) / t.dlat), c = Math.floor((lng - t.left) / t.dlon);
  const when = m => (m >= 0 ? new Date(Date.parse(t.start) + m * 60e3).toISOString().replace(/\.\d{3}Z$/, 'Z') : null);
  const cell = (rr, cc) => (rr >= 0 && rr < t.rows && cc >= 0 && cc < t.cols ? rr * t.cols + cc : -1);
  const k = cell(r, c);
  const here = k < 0 ? { size: 0, at: null } : { size: t.size[k] / 100, at: when(t.at[k]) };
  const dr = Math.ceil(NEAR_KM / (111 * t.dlat)), dc = Math.ceil(NEAR_KM / (111 * Math.cos(lat * Math.PI / 180) * t.dlon));
  let near = { size: here.size, at: here.at };
  for (let i = r - dr; i <= r + dr; i++) for (let j = c - dc; j <= c + dc; j++) {
    const q = cell(i, j); if (q >= 0 && t.size[q] / 100 > near.size) near = { size: t.size[q] / 100, at: when(t.at[q]) };
  }
  return { size: here.size, at: here.at, near_size: near.size, near_at: near.at };
}
// The storm day to show at a house when none is picked: the latest day with an NWS hail report ¾"+ within 25 miles
function latestStormNear(lat, lng, today) {
  try {
    const d = 0.37, row = db.prepare(`SELECT day FROM storm_reports WHERE size >= 0.75 AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? AND day <= ?
      ORDER BY day DESC LIMIT 1`).get(lat - d, lat + d, lng - d / Math.cos(lat * Math.PI / 180), lng + d / Math.cos(lat * Math.PI / 180), today);
    return row?.day || null;
  } catch { return null; } // Storm Finder's table isn't there yet
}

function register({ route, send, HttpError }) {
  const CANVASS = ['admin', 'office', 'rep'];

  // GET /api/canvass/hail?date=2026-10-21&bbox=south,west,north,east (the map's view)
  route('GET', '/api/canvass/hail', CANVASS, async (req, res, p, me, url) => {
    if (!String(process.env.HAIL_URL || '').trim()) throw new HttpError(503, "Hail maps aren't set up yet (HAIL_URL)");
    const day = url.searchParams.get('date') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(new Date(day))) throw new HttpError(400, 'Pick a storm date');
    if (window(day).start > new Date()) throw new HttpError(400, "That day hasn't happened yet");
    if (day < '2020-10-15') throw new HttpError(400, "NOAA's radar hail archive starts in October 2020");
    const box = snapBox(url.searchParams.get('bbox'));
    if (!box) throw new HttpError(400, 'Missing the map area');
    if (box[2] - box[0] > MAX_SPAN || box[3] - box[1] > MAX_SPAN) throw new HttpError(400, 'Zoom in a little to see the hail swath');
    const key = `${day}|${box.join(',')}`;
    const saved = db.prepare('SELECT data FROM hail_swaths WHERE day = ? AND bbox = ?').get(day, box.join(','));
    if (saved) return send(res, 200, JSON.parse(saved.data));
    if (!inFlight.has(key)) inFlight.set(key, build(day, box).finally(() => inFlight.delete(key)));
    try { send(res, 200, await inFlight.get(key)); }
    catch (e) { throw new HttpError(e.status === 404 ? 404 : 502, e.name === 'TimeoutError' ? 'The hail map took too long. Try again in a minute.' : e.message); }
  });

  // GET /api/canvass/hail-at?lat=33.5&lng=-112.1[&date=2026-10-21]   (no date: the latest storm with ¾"+ reports nearby)
  // → { day, size, at, near_size, near_at, max_in }  or { day: null } (no storm)  or { day, working: true } (try again shortly)
  route('GET', '/api/canvass/hail-at', CANVASS, async (req, res, p, me, url) => {
    if (!String(process.env.HAIL_URL || '').trim()) throw new HttpError(503, "Hail maps aren't set up yet (HAIL_URL)");
    const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 60 || Math.abs(lng) > 180) throw new HttpError(400, 'Missing the spot');
    const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    let day = url.searchParams.get('date') || '';
    if (day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(new Date(day)))) throw new HttpError(400, 'Pick a storm date');
    if (!day) day = latestStormNear(lat, lng, today);
    if (!day) return send(res, 200, { day: null });
    if (day < '2020-10-15' || window(day).start > now) return send(res, 200, { day, size: 0, unavailable: true });
    const job = timelineFor(day, cellOf(lat, lng));
    const t = await Promise.race([job, new Promise(r => setTimeout(r, 25e3, null))]).catch(e => { throw new HttpError(502, e.name === 'TimeoutError' ? 'The hail lookup took too long. Try again in a minute.' : e.message); });
    if (!t) { job.catch(() => {}); return send(res, 200, { day, working: true }); }
    send(res, 200, { day, ...pointIn(t, lat, lng), max_in: t.max_in });
  });

  // GET /api/canvass/hail-frames?at=2026-10-21T22:30:00Z,…(up to 8)&bbox=south,west,north,east
  // → { bbox, frames: { "<at>": {at, valid, max_in, features} | {at, error} } }   (the storm replay's hail-size layer)
  route('GET', '/api/canvass/hail-frames', CANVASS, async (req, res, p, me, url) => {
    if (!String(process.env.HAIL_URL || '').trim()) throw new HttpError(503, "Hail maps aren't set up yet (HAIL_URL)");
    const times = [...new Set(String(url.searchParams.get('at') || '').split(',').map(frameKey).filter(Boolean))];
    if (!times.length || times.length > MAX_FRAMES) throw new HttpError(400, `Ask for 1 to ${MAX_FRAMES} frame times`);
    if (times.some(t => t < '2020-10-15')) throw new HttpError(400, "NOAA's radar hail archive starts in October 2020");
    const box = snapBox(url.searchParams.get('bbox'));
    if (!box) throw new HttpError(400, 'Missing the map area');
    if (box[2] - box[0] > MAX_SPAN || box[3] - box[1] > MAX_SPAN) throw new HttpError(400, 'Zoom in a little to see hail sizes');
    const key = `f|${times.join(',')}|${box.join(',')}`;
    if (!inFlight.has(key)) inFlight.set(key, hailFrames(times, box).finally(() => inFlight.delete(key)));
    try { send(res, 200, { bbox: box, frames: await inFlight.get(key) }); }
    catch (e) { throw new HttpError(502, e.name === 'TimeoutError' ? 'The hail sizes took too long. Try again in a minute.' : e.message); }
  });
}

module.exports = { register, snapBox, window, hailFrames, frameKey, pointIn, cellOf, timelineFor, latestStormNear };
