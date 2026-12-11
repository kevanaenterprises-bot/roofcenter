// Storm Finder: the big hail storms anywhere in the lower 48, so a mobile crew can pick where to go next, plus an
// alert (phone notification and email) when a catastrophic one hits somewhere with a lot of cars.
//
//   Data:    NWS Local Storm Reports of hail, nationwide, from the Iowa Environmental Mesonet's public GeoJSON feed
//            (the same feed the hail swath's white pins come from — src/hail.js). Reports are kept in the database.
//            Spotters and NWS offices keep adding reports for a day or two after a storm, so a storm day is fetched
//            again until two days after it ended; after that it never changes.
//   Storms:  each storm day's reports are grouped into storms: reports within 25 miles of each other (chained) are
//            one storm. Each storm gets its biggest hail, how many reports were 1¾" and 2"+, the towns named in the
//            reports, and the cities of ~100k+ people (src/us-cities.js) within 15 miles of a 1"+ report.
//   Alert:   every 20 minutes the last two storm days are checked; a storm that meets the alert rule (Storm Finder →
//            Alert settings) sends one notification per storm. A storm that grows by ¾" or more sends one update.
//
// A storm day runs 5 a.m. to 5 a.m. in the shop's time zone (TZ), the same as the hail swath, so "Open the swath"
// shows the same day.
const { db } = require('./db');
const CITIES = require('./us-cities');
const { window: dayWindow } = require('./hail');

db.exec(`
CREATE TABLE IF NOT EXISTS storm_reports (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  day     TEXT NOT NULL,      -- storm day, local (YYYY-MM-DD)
  valid   TEXT NOT NULL,      -- report time, UTC ISO
  lat     REAL NOT NULL,
  lng     REAL NOT NULL,
  size    REAL,               -- hail size, inches
  city    TEXT, county TEXT, state TEXT, source TEXT, remark TEXT
);
CREATE INDEX IF NOT EXISTS storm_reports_day ON storm_reports (day);
CREATE TABLE IF NOT EXISTS storm_days (
  day        TEXT PRIMARY KEY,
  fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS storm_alerts (
  key      TEXT PRIMARY KEY,  -- storm day + storm key
  max_in   REAL,
  sent_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`);

const LSR_URL = 'https://mesonet.agron.iastate.edu/geojson/lsr.geojson';
const CONUS = { west: -125, east: -66, north: 50, south: 24 };
const DAY_MS = 86400e3, SETTLE_MS = 2 * DAY_MS, RECHECK_MS = 15 * 60e3, CHUNK_DAYS = 7, MAX_DAYS = 90;
const LINK_MI = 25, CITY_MI = 15;
const iso = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const localDay = d => d.toLocaleDateString('en-CA');
// the storm day a moment belongs to (5 a.m. → 5 a.m. local)
const stormDay = t => localDay(new Date(new Date(t).getTime() - 5 * 3600e3));
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return localDay(new Date(y, m - 1, d + n, 12)); };
const lastDays = (n, now = new Date()) => { const t = stormDay(now); return Array.from({ length: n }, (_, i) => addDays(t, -i)); };

function miles(a, b) {
  const R = 3958.8, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---------- settings (kept in the settings table, storm_*) ----------
const DEFAULTS = { storm_alert_on: '1', storm_alert_min: '2', storm_alert_pop: '100', storm_alert_miles: '25', storm_alert_users: '', storm_alert_emails: '' };
function alertSettings() {
  const out = { ...DEFAULTS };
  for (const r of db.prepare("SELECT key, value FROM settings WHERE key LIKE 'storm_alert_%'").all()) out[r.key] = r.value;
  return out;
}
function saveAlertSettings(b) {
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const k of Object.keys(DEFAULTS)) if (b[k] !== undefined && b[k] !== null) up.run(k, String(b[k]).trim());
  return alertSettings();
}
// Who gets the alert: the users picked in Alert settings; until someone picks, every active admin.
function alertUserIds(s = alertSettings()) {
  const picked = String(s.storm_alert_users || '').split(',').map(Number).filter(n => n > 0);
  if (picked.length || db.prepare("SELECT 1 FROM settings WHERE key = 'storm_alert_users'").get())
    return picked.length ? db.prepare(`SELECT id FROM users WHERE active = 1 AND id IN (${picked.map(() => '?').join(',')})`).all(...picked).map(u => u.id) : [];
  return db.prepare("SELECT id FROM users WHERE active = 1 AND role = 'admin'").all().map(u => u.id);
}

// ---------- fetching reports ----------
function parseFeed(gj) {
  return (gj.features || []).map(f => ({ p: f.properties || {}, c: f.geometry?.coordinates || [] }))
    .filter(({ p }) => p.type === 'H' || /hail/i.test(p.typetext || ''))
    .map(({ p, c }) => {
      const valid = p.valid ? String(p.valid).replace(' ', 'T').replace(/(T\d\d:\d\d)$/, '$1:00').replace(/Z?$/, 'Z') : null;
      return { valid, lat: Number(p.lat ?? c[1]), lng: Number(p.lon ?? c[0]), size: Number(p.magnitude) || null,
        city: p.city || '', county: p.county || '', state: p.state || p.st || '', source: p.source || '', remark: String(p.remark || '').slice(0, 300) };
    })
    .filter(r => r.valid && !isNaN(new Date(r.valid)) && isFinite(r.lat) && isFinite(r.lng));
}
async function fetchRange(start, end, fetcher = fetch) {
  const q = new URLSearchParams({ sts: iso(start), ets: iso(end), ...CONUS });
  const res = await fetcher(`${LSR_URL}?${q}`, { headers: { 'User-Agent': 'DentCenter/1.0' }, signal: AbortSignal.timeout(90e3) });
  if (!res.ok) throw new Error(`NWS storm reports: ${res.status}`);
  return parseFeed(await res.json());
}

// Storm days that still need fetching: never fetched, fetched while still changing, or not checked in 15 minutes
function staleDays(days, now = new Date()) {
  const got = new Map(db.prepare(`SELECT day, fetched_at FROM storm_days WHERE day IN (${days.map(() => '?').join(',')})`).all(...days).map(r => [r.day, new Date(r.fetched_at)]));
  return days.filter(d => {
    const f = got.get(d);
    if (!f) return true;
    const settledAt = new Date(dayWindow(d).end.getTime() + SETTLE_MS);
    if (f >= settledAt) return false;               // fetched after it stopped changing
    return now - f > RECHECK_MS;
  });
}

let inFlight = null, lastError = null;
// Brings the last `n` storm days up to date. Returns { error } (the old reports are still used if NOAA's feed is down).
function refresh(n, { fetcher = fetch, now = new Date() } = {}) {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const stale = staleDays(lastDays(Math.min(n, MAX_DAYS), now), now).sort();
    if (!stale.length) return { error: null };
    // fetch the stale days as a few contiguous ranges of up to a week each
    const ranges = [];
    for (const d of stale) { const r = ranges[ranges.length - 1]; if (r && addDays(r[r.length - 1], 1) === d && r.length < CHUNK_DAYS) r.push(d); else ranges.push([d]); }
    try {
      for (const r of ranges) {
        const start = dayWindow(r[0]).start, endRaw = dayWindow(r[r.length - 1]).end, end = endRaw > now ? now : endRaw;
        const reports = await fetchRange(start, end, fetcher);
        const keep = new Set(r);
        const ins = db.prepare('INSERT INTO storm_reports (day, valid, lat, lng, size, city, county, state, source, remark) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        db.exec('BEGIN');
        try {
          db.prepare(`DELETE FROM storm_reports WHERE day IN (${r.map(() => '?').join(',')})`).run(...r);
          for (const x of reports) { const d = stormDay(x.valid); if (keep.has(d)) ins.run(d, x.valid, x.lat, x.lng, x.size, x.city, x.county, x.state, x.source, x.remark); }
          const mark = db.prepare('INSERT INTO storm_days (day, fetched_at) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET fetched_at = excluded.fetched_at');
          for (const d of r) mark.run(d, now.toISOString());
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
      }
      // old storms aren't needed past what the page can show
      db.prepare('DELETE FROM storm_reports WHERE day < ?').run(addDays(stormDay(now), -MAX_DAYS - 5));
      lastError = null;
      return { error: null };
    } catch (e) {
      lastError = e.name === 'TimeoutError' ? 'The National Weather Service feed took too long to answer' : e.message;
      console.error('[storms]', lastError);
      return { error: lastError };
    }
  })().finally(() => { inFlight = null; });
  return inFlight;
}

// ---------- grouping reports into storms ----------
const TOWN = r => [r.city, r.state].filter(Boolean).join(', ');
function tierOf(max, n175, n2) {
  if (max >= 2.75 || n2 >= 8) return 'catastrophic';
  if (max >= 2 || n175 >= 3) return 'major';
  if (max >= 1.5) return 'significant';
  return 'minor';
}
const TIER_RANK = { catastrophic: 3, major: 2, significant: 1, minor: 0 };

// reports of one storm day → storms (single-link: any two reports within LINK_MI are in the same storm)
function groupDay(day, reports) {
  const n = reports.length, parent = reports.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  // bucket on a ~half-degree grid so only nearby reports are compared
  const cell = 0.5, grid = new Map(), keyOf = (a, b) => `${a},${b}`;
  reports.forEach((r, i) => { const k = keyOf(Math.floor(r.lat / cell), Math.floor(r.lng / cell)); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
  reports.forEach((r, i) => {
    const gy = Math.floor(r.lat / cell), gx = Math.floor(r.lng / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      for (const j of grid.get(keyOf(gy + dy, gx + dx)) || []) if (j > i && miles([r.lat, r.lng], [reports[j].lat, reports[j].lng]) <= LINK_MI) parent[find(i)] = find(j);
  });
  const groups = new Map();
  for (let i = 0; i < n; i++) (groups.get(find(i)) || groups.set(find(i), []).get(find(i))).push(reports[i]);
  return [...groups.values()].map(g => summarize(day, g));
}

function summarize(day, g) {
  g.sort((a, b) => (b.size || 0) - (a.size || 0) || a.valid.localeCompare(b.valid));
  const top = g[0], max = top.size || 0;
  const n175 = g.filter(r => r.size >= 1.75).length, n2 = g.filter(r => r.size >= 2).length;
  const lat = g.reduce((a, r) => a + r.lat, 0) / g.length, lng = g.reduce((a, r) => a + r.lng, 0) / g.length;
  const bbox = [Math.min(...g.map(r => r.lat)), Math.min(...g.map(r => r.lng)), Math.max(...g.map(r => r.lat)), Math.max(...g.map(r => r.lng))];
  // towns named in the reports, biggest hail first
  const towns = [];
  for (const r of g) { const t = TOWN(r); if (t && !towns.some(x => x.name === t)) towns.push({ name: t, size: r.size }); }
  // cities within CITY_MI of a 1"+ report, with the biggest hail reported near each
  const damaging = g.filter(r => r.size >= 1);
  const cities = [];
  for (const [name, st, clat, clng, pop] of CITIES) {
    let best = null;
    for (const r of damaging) { const d = miles([clat, clng], [r.lat, r.lng]); if (d <= CITY_MI && (!best || r.size > best.size || (r.size === best.size && d < best.mi))) best = { size: r.size, mi: d }; }
    if (best) cities.push({ name: `${name}, ${st}`, pop: pop * 1000, mi: Math.round(best.mi), size: best.size });
  }
  cities.sort((a, b) => b.pop - a.pop);
  let nearest = null;
  for (const [name, st, clat, clng, pop] of CITIES) { const d = miles([clat, clng], [top.lat, top.lng]); if (!nearest || d < nearest.mi) nearest = { name: `${name}, ${st}`, pop: pop * 1000, mi: d }; }
  if (nearest) nearest.mi = Math.round(nearest.mi);
  const states = [...new Set(g.map(r => r.state).filter(Boolean))];
  const tier = tierOf(max, n175, n2);
  const bigCity = cities[0]?.pop || 0;
  const out = {
    key: `${day}|${top.lat.toFixed(2)},${top.lng.toFixed(2)}`, day, tier, max_in: max, count: g.length, n175, n2,
    label: cities[0]?.name || TOWN(top) || states.join(', ') || 'Unknown', states, towns: towns.slice(0, 8), cities: cities.slice(0, 6),
    nearest, center: [Number(lat.toFixed(4)), Number(lng.toFixed(4))], biggest_at: [top.lat, top.lng], bbox,
    first: g.reduce((a, r) => (r.valid < a ? r.valid : a), g[0].valid), last: g.reduce((a, r) => (r.valid > a ? r.valid : a), g[0].valid),
    reports: g.slice(0, 6).map(r => ({ size: r.size, place: [r.city, r.county && `${r.county} County`, r.state].filter(Boolean).join(', '), when: r.valid, source: r.source, remark: r.remark })),
    score: TIER_RANK[tier] * 1000 + (bigCity >= 100e3 ? 300 : bigCity ? 150 : 0) + max * 50 + Math.min(n2, 30) * 5 + Math.min(g.length, 50),
  };
  Object.defineProperty(out, '_raw', { value: g, enumerable: false }); // every report, for the alert's distance check (not sent to the page)
  return out;
}

function storms(days) {
  const list = lastDays(days);
  const rows = db.prepare(`SELECT * FROM storm_reports WHERE day IN (${list.map(() => '?').join(',')})`).all(...list);
  const byDay = new Map();
  for (const r of rows) (byDay.get(r.day) || byDay.set(r.day, []).get(r.day)).push(r);
  return [...byDay.entries()].flatMap(([d, rs]) => groupDay(d, rs));
}

// ---------- the alert ----------
function meetsRule(s, st) {
  if (st.max_in < Number(s.storm_alert_min || 2)) return false;
  const pop = Number(s.storm_alert_pop || 0) * 1000, mi = Number(s.storm_alert_miles || 25);
  if (!pop) return true;
  return CITIES.some(([, , clat, clng, p]) => p * 1000 >= pop && (st._raw || []).some(r => (r.size || 0) >= 1 && miles([clat, clng], [r.lat, r.lng]) <= mi));
}
const fmtSize = n => `${Number(n).toFixed(2).replace(/0$/, '').replace(/\.0$/, '')}"`;
function alertText(st, update) {
  const dayName = st.day === stormDay(new Date()) ? 'Today' : new Date(st.day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const near = st.cities[0] ? st.cities.map(c => c.name).slice(0, 3).join(', ') : st.nearest ? `${st.nearest.mi} mi from ${st.nearest.name}` : st.states.join(', ');
  const title = `${update ? 'Bigger now: ' : ''}🌩️ ${fmtSize(st.max_in)} hail near ${st.label}`;
  const body = `${dayName} · ${st.count} hail report${st.count === 1 ? '' : 's'}${st.n2 ? `, ${st.n2} of 2"+` : ''} · ${near}. Open the Storm Finder to see the swath.`;
  return { title, body };
}

async function checkAlerts({ push, sendEmail, appUrl = '', now = new Date(), fetcher } = {}) {
  const s = alertSettings();
  if (s.storm_alert_on === '0') return { sent: 0 };
  await refresh(3, { fetcher, now });
  const days = lastDays(2, now);
  const rows = db.prepare(`SELECT * FROM storm_reports WHERE day IN (${days.map(() => '?').join(',')})`).all(...days);
  const byDay = new Map();
  for (const r of rows) (byDay.get(r.day) || byDay.set(r.day, []).get(r.day)).push(r);
  let sent = 0;
  for (const [d, rs] of byDay) {
    for (const st of groupDay(d, rs)) {
      if (!meetsRule(s, st)) continue;
      const prev = db.prepare('SELECT max_in FROM storm_alerts WHERE key = ?').get(alertKey(st));
      if (prev && st.max_in < (prev.max_in || 0) + 0.75) continue;
      db.prepare('INSERT INTO storm_alerts (key, max_in) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET max_in = excluded.max_in, sent_at = excluded.sent_at').run(alertKey(st), st.max_in);
      await deliver(st, !!prev, { s, push, sendEmail, appUrl });
      sent++;
    }
  }
  return { sent };
}
// a storm's alert key: its day and where its biggest hail fell, to a ~40-mile grid, so the same storm
// (whose biggest report can move a few miles as reports come in) isn't announced twice
const alertKey = st => `${st.day}|${Math.round(st.biggest_at[0] / 0.6)},${Math.round(st.biggest_at[1] / 0.6)}`;
async function deliver(st, update, { s = alertSettings(), push, sendEmail, appUrl = '' }) {
  const { title, body } = alertText(st, update);
  const url = '/#/storms';
  const ids = alertUserIds(s);
  let devices = 0;
  if (push && ids.length) devices = await push.notify(ids, { title, body, url, tag: 'storm-' + alertKey(st), urgent: true }).catch(e => { console.error('[storms] push', e.message); return 0; }) || 0;
  const to = String(s.storm_alert_emails || '').split(/[,;\s]+/).filter(x => /@/.test(x));
  if (sendEmail && to.length) {
    const link = (appUrl || '').replace(/\/+$/, '') + url;
    const lines = [body, '', ...st.reports.map(r => `• ${r.size ? fmtSize(r.size) : '?'} — ${r.place}`), '', st.cities.length ? 'Cities hit: ' + st.cities.map(c => `${c.name} (${Math.round(c.pop / 1000)}k people, ${fmtSize(c.size)})`).join('; ') : '', link ? 'Storm Finder: ' + link : ''];
    const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    await sendEmail({ to, subject: title, text: lines.filter(x => x !== undefined).join('\n'),
      html: `<p><b>${esc(body)}</b></p><ul>${st.reports.map(r => `<li>${r.size ? esc(fmtSize(r.size)) : '?'} — ${esc(r.place)}</li>`).join('')}</ul>${st.cities.length ? `<p>Cities hit: ${esc(st.cities.map(c => `${c.name} (${Math.round(c.pop / 1000)}k people, ${fmtSize(c.size)})`).join('; '))}</p>` : ''}${link ? `<p><a href="${esc(link)}">Open the Storm Finder</a></p>` : ''}<p style="color:#777;font-size:12px">From the National Weather Service's hail reports. Change who gets these under Storm Finder → Alert settings.</p>` })
      .catch(e => console.error('[storms] email', e.message));
  }
  return { users: ids.length, devices, emails: to.length };
}

function register({ route, send, readBody, HttpError, push, sendEmail }) {
  const STAFF = ['admin', 'office'], ADMIN = ['admin'];

  // GET /api/storms?days=30 → every storm in the lower 48 for the last N storm days, worst first
  route('GET', '/api/storms', STAFF, async (req, res, p, me, url) => {
    const days = Math.min(MAX_DAYS, Math.max(1, Number(url.searchParams.get('days')) || 30));
    const { error } = await refresh(days);
    const fetched = db.prepare('SELECT MAX(fetched_at) AS t FROM storm_days').get()?.t || null;
    const list = storms(days).sort((a, b) => b.score - a.score);
    send(res, 200, { days, updated_at: fetched, fetch_error: error, storms: list });
  });

  route('GET', '/api/storms/alerts', STAFF, (req, res) => {
    const s = alertSettings();
    send(res, 200, { ...s, recipients: alertUserIds(s),
      users: db.prepare("SELECT id, name, role FROM users WHERE active = 1 AND role IN ('admin', 'office') ORDER BY name").all(),
      devices: Object.fromEntries(db.prepare('SELECT user_id, COUNT(*) AS n FROM push_subs GROUP BY user_id').all().map(r => [r.user_id, r.n])) });
  });
  route('PUT', '/api/storms/alerts', ADMIN, async (req, res) => {
    const b = await readBody(req), clean = {};
    if (b.storm_alert_on !== undefined) clean.storm_alert_on = b.storm_alert_on ? '1' : '0';
    for (const k of ['storm_alert_min', 'storm_alert_pop', 'storm_alert_miles']) if (b[k] !== undefined) {
      const n = Number(b[k]); if (!isFinite(n) || n < 0 || n > 1000) throw new HttpError(400, 'Check the alert numbers'); clean[k] = String(n);
    }
    if (b.storm_alert_users !== undefined) clean.storm_alert_users = (Array.isArray(b.storm_alert_users) ? b.storm_alert_users : String(b.storm_alert_users).split(',')).map(Number).filter(n => n > 0).join(',');
    if (b.storm_alert_emails !== undefined) {
      const list = String(b.storm_alert_emails).split(/[,;\s]+/).filter(Boolean);
      const bad = list.find(x => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
      if (bad) throw new HttpError(400, `"${bad}" isn't an email address`);
      clean.storm_alert_emails = list.join(', ');
    }
    saveAlertSettings(clean);
    const s = alertSettings();
    send(res, 200, { ...s, recipients: alertUserIds(s) });
  });
  // a sample alert to everyone on the list, so they can see it arrives
  route('POST', '/api/storms/alerts/test', ADMIN, async (req, res) => {
    const sample = { day: stormDay(new Date()), max_in: 2.75, count: 14, n2: 6, label: 'Sample City, TX', states: ['TX'], nearest: null,
      cities: [{ name: 'Sample City, TX', pop: 250000, mi: 3, size: 2.75 }], biggest_at: [0, 0], reports: [{ size: 2.75, place: 'Sample City, Sample County, TX' }] };
    const { title, body } = alertText(sample, false);
    const r = await deliver({ ...sample, reports: sample.reports }, false, { push: { notify: (ids, m) => push.notify(ids, { ...m, title: 'TEST · ' + title, body: 'This is a test. ' + body }) },
      sendEmail: o => sendEmail({ ...o, subject: 'TEST · ' + o.subject }), appUrl: process.env.APP_URL || `https://${req.headers.host}` });
    send(res, 200, r);
  });
}

// every 20 minutes: refresh the last few days and send any new alerts
function start({ push, sendEmail }) {
  const run = () => checkAlerts({ push, sendEmail, appUrl: process.env.APP_URL || '' }).catch(e => console.error('[storms] alert check', e.message));
  setTimeout(run, 60e3);
  return setInterval(run, 20 * 60e3);
}

module.exports = { register, start, groupDay, parseFeed, refresh, storms, checkAlerts, meetsRule, alertSettings, saveAlertSettings, stormDay, tierOf, miles, _db: db };
