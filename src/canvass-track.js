// Rep location trails ("snail trails") on the canvassing maps.
//   A rep taps 📍 Start shift in the phone app. While the app is open on screen, the phone sends a GPS point every ~15 m walked
//   (or once a minute standing still). The office map draws each rep's path in that rep's own color, with a dot where they are now.
//   Phones stop sending GPS when the screen locks or the rep switches apps (web apps can't track in the background), so a trail
//   has gaps then. Points older than TRACK_KEEP_DAYS (default 90) are deleted.
const { db } = require('./db');
const { today, addDays } = require('./logic');

const TZ = process.env.TZ || 'America/Phoenix';
const KEEP_DAYS = Math.max(7, Number(process.env.TRACK_KEEP_DAYS) || 90);
const MAX_ACCURACY_M = 60;      // fixes worse than this are dropped (they make the line zigzag)
const MAX_POINTS_PER_REP = 4000; // per map request; longer trails are thinned evenly
// Easy to tell apart on street and satellite maps, and none of them are the door-pin colors' exact shades
const PALETTE = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#00b8c4', '#f032e6', '#9a6324', '#2f4f4f', '#808000', '#ff7f7f', '#0b7a75', '#c71585', '#1e90ff', '#b8860b', '#6a5acd'];

db.exec(`
CREATE TABLE IF NOT EXISTS canvass_track_points (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  rep_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lat       REAL NOT NULL,
  lng       REAL NOT NULL,
  accuracy  REAL,
  at        TEXT NOT NULL,            -- ISO time the phone took the fix
  day       TEXT NOT NULL             -- local date (YYYY-MM-DD)
);
CREATE INDEX IF NOT EXISTS idx_ctrack_rep_day ON canvass_track_points(rep_id, day, at);
CREATE INDEX IF NOT EXISTS idx_ctrack_day ON canvass_track_points(day);
-- One row per rep: their trail color, and whether they're sharing location right now
CREATE TABLE IF NOT EXISTS canvass_track_reps (
  rep_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  color     TEXT,
  sharing   INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  last_at   TEXT,
  last_lat  REAL,
  last_lng  REAL
);
`);

const localDay = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const colorFor = id => db.prepare('SELECT color FROM canvass_track_reps WHERE rep_id = ?').get(id)?.color || PALETTE[(Number(id) - 1 + PALETTE.length) % PALETTE.length];
const ensureRep = id => db.prepare('INSERT OR IGNORE INTO canvass_track_reps (rep_id) VALUES (?)').run(id);

const lastPrune = new (require('./tenancy').CompanyMap)(); // per company
function prune() {
  if (Date.now() - (lastPrune.get('t') || 0) < 6 * 3600e3) return;
  lastPrune.set('t', Date.now());
  db.prepare('DELETE FROM canvass_track_points WHERE day < ?').run(addDays(today(), -KEEP_DAYS));
}

// Keep every Nth point so a long trail stays light, always keeping the last one
function thin(points, max) {
  if (points.length <= max) return points;
  const step = points.length / max, out = [];
  for (let i = 0; i < max; i++) out.push(points[Math.floor(i * step)]);
  out[out.length - 1] = points[points.length - 1];
  return out;
}

function register(deps, { isStaff, STAFF, CANVASS }) {
  const { route, send, readBody, HttpError, pushTo } = deps;
  const staffIds = () => db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id);
  const status = id => {
    const r = db.prepare('SELECT * FROM canvass_track_reps WHERE rep_id = ?').get(id) || {};
    return { sharing: !!r.sharing, started_at: r.started_at || null, last_at: r.last_at || null, color: colorFor(id) };
  };

  // The rep's own sharing state (the phone app shows it on load)
  route('GET', '/api/canvass/track/me', CANVASS, (req, res, p, me) => send(res, 200, status(me.id)));

  route('POST', '/api/canvass/track/start', CANVASS, (req, res, p, me) => {
    ensureRep(me.id);
    db.prepare("UPDATE canvass_track_reps SET sharing = 1, started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rep_id = ?").run(me.id);
    pushTo(staffIds(), 'track', { rep_id: me.id, name: me.name, color: colorFor(me.id), sharing: true, points: [] });
    send(res, 200, status(me.id));
  });
  route('POST', '/api/canvass/track/stop', CANVASS, (req, res, p, me) => {
    ensureRep(me.id);
    db.prepare('UPDATE canvass_track_reps SET sharing = 0 WHERE rep_id = ?').run(me.id);
    pushTo(staffIds(), 'track', { rep_id: me.id, name: me.name, color: colorFor(me.id), sharing: false, points: [] });
    send(res, 200, status(me.id));
  });

  // A batch of GPS points from the phone: { points: [{ lat, lng, acc, t }] } (t = ms since 1970, when the fix was taken)
  route('POST', '/api/canvass/track', CANVASS, async (req, res, p, me) => {
    const b = await readBody(req);
    const list = Array.isArray(b.points) ? b.points.slice(0, 2000) : [];
    const now = Date.now(), keep = [];
    for (const x of list) {
      const lat = Number(x.lat), lng = Number(x.lng), acc = Number(x.acc), t = Number(x.t);
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
      if (isFinite(acc) && acc > MAX_ACCURACY_M) continue;
      if (!isFinite(t) || t > now + 120e3 || t < now - 36 * 3600e3) continue; // phone clock way off, or a stale queue from days ago
      const at = new Date(t).toISOString();
      keep.push({ lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, acc: isFinite(acc) ? Math.round(acc) : null, at, day: localDay(at) });
    }
    keep.sort((a, c) => a.at.localeCompare(c.at));
    ensureRep(me.id);
    const sharing = !!db.prepare('SELECT sharing FROM canvass_track_reps WHERE rep_id = ?').get(me.id)?.sharing;
    if (keep.length && sharing) {
      const ins = db.prepare('INSERT INTO canvass_track_points (rep_id, lat, lng, accuracy, at, day) VALUES (?, ?, ?, ?, ?, ?)');
      db.exec('BEGIN');
      try { for (const k of keep) ins.run(me.id, k.lat, k.lng, k.acc, k.at, k.day); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      const last = keep[keep.length - 1];
      db.prepare('UPDATE canvass_track_reps SET last_at = ?, last_lat = ?, last_lng = ? WHERE rep_id = ? AND (last_at IS NULL OR last_at <= ?)').run(last.at, last.lat, last.lng, me.id, last.at);
      pushTo(staffIds(), 'track', { rep_id: me.id, name: me.name, color: colorFor(me.id), sharing: true, points: keep.map(k => [k.lat, k.lng, k.at]) });
      prune();
    }
    send(res, 200, { saved: sharing ? keep.length : 0, sharing });
  });

  // Trails for the office map. ?days=0 today, 1 = yesterday only, 6 = last 7 days; ?rep=<id> for one rep
  route('GET', '/api/canvass/trails', STAFF, (req, res, p, me, url) => {
    const q = url.searchParams, t = today();
    const back = Math.min(30, Math.max(0, Number(q.get('days')) || 0));
    const [from, to] = back === 1 ? [addDays(t, -1), addDays(t, -1)] : [addDays(t, -back), t];
    const rep = Number(q.get('rep')) || null;
    const rows = db.prepare(`SELECT rep_id, lat, lng, at FROM canvass_track_points WHERE day >= ? AND day <= ? ${rep ? 'AND rep_id = ?' : ''} ORDER BY rep_id, at`)
      .all(...[from, to, ...(rep ? [rep] : [])]);
    const by = new Map();
    for (const r of rows) { if (!by.has(r.rep_id)) by.set(r.rep_id, []); by.get(r.rep_id).push([r.lat, r.lng, r.at]); }
    const reps = db.prepare("SELECT u.id, u.name, t.sharing, t.last_at, t.last_lat, t.last_lng FROM users u LEFT JOIN canvass_track_reps t ON t.rep_id = u.id WHERE u.active = 1 AND u.role IN ('rep','admin','office')").all();
    const withToday = to === t; // someone sharing with no points yet only shows when the range includes today
    const out = reps.filter(u => by.has(u.id) || (withToday && u.sharing && (!rep || u.id === rep))).map(u => ({
      rep_id: u.id, name: u.name, color: colorFor(u.id), sharing: withToday && !!u.sharing,
      last: withToday && u.last_at ? { lat: u.last_lat, lng: u.last_lng, at: u.last_at } : null,
      points: thin(by.get(u.id) || [], MAX_POINTS_PER_REP),
    }));
    send(res, 200, { from, to, reps: out, palette: PALETTE });
  });

  // The office picks a rep's trail color
  route('PUT', '/api/canvass/trails/:id/color', STAFF, async (req, res, p) => {
    const id = Number(p.id), b = await readBody(req);
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) throw new HttpError(404, 'User not found');
    const color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color.toLowerCase() : null;
    if (!color) throw new HttpError(400, 'Pick a color');
    ensureRep(id);
    db.prepare('UPDATE canvass_track_reps SET color = ? WHERE rep_id = ?').run(color, id);
    send(res, 200, { rep_id: id, color });
  });
}

module.exports = { register, PALETTE };
