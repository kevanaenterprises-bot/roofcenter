// Sales stats — the sales team's daily numbers, with the same columns as the old SALES STATS sheet:
//   DRS (doors knocked) · HOME (someone answered) · N/N · CARS (signed up), per rep per day.
// DRS, HOME and CARS count themselves from the canvassing app (the same way as the leaderboard: different doors knocked
// that day, times someone answered, sign-ups). N/N has no automatic source yet: the rep taps it in on their phone.
// Any number can be typed over by the office (or the rep, for their own recent days); clearing it goes back to the count.
// Reps are keyed 'u:<user id>' for logins, or 'n:<NAME>' for people who only exist in the old sheet's history.
const { db } = require('./db');
const { today, addDays } = require('./logic');

db.exec(`CREATE TABLE IF NOT EXISTS sales_day (
  rep_key    TEXT NOT NULL,
  rep_name   TEXT,
  day        TEXT NOT NULL,
  doors      INTEGER, home INTEGER, nn INTEGER, cars INTEGER,   -- NULL = use the automatic count
  updated_by TEXT,
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (rep_key, day)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_sales_day_day ON sales_day(day)');
// which of the day's numbers a person typed in (vs. imported from the old sheet), e.g. ",doors,nn,"
if (!db.prepare('PRAGMA table_info(sales_day)').all().some(c => c.name === 'typed')) db.exec("ALTER TABLE sales_day ADD COLUMN typed TEXT DEFAULT ''");

const FIELDS = ['doors', 'home', 'nn', 'cars'];
const LABELS = { doors: 'DRS', home: 'HOME', nn: 'N/N', cars: 'CARS' };
const DEFAULT_GOALS = { doors: 200, home: 100, nn: 20 };
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const setting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
function goals() {
  try { return { ...DEFAULT_GOALS, ...JSON.parse(setting('sales_goals') || '{}') }; } catch { return { ...DEFAULT_GOALS }; }
}

// Automatic counts from the canvassing app, per rep per day
function autoCounts(from, to, STATUSES) {
  const out = new Map(); // 'u:id|day' -> {doors, home, cars}
  const cell = (id, day) => { const k = `u:${id}|${day}`; if (!out.has(k)) out.set(k, { doors: 0, home: 0, cars: 0, _d: new Set() }); return out.get(k); };
  for (const v of db.prepare('SELECT rep_id, door_id, status, day FROM canvass_visits WHERE day >= ? AND day <= ? AND rep_id IS NOT NULL').all(from, to)) {
    const s = STATUSES[v.status] || {};
    if (s.scout) continue;
    const c = cell(v.rep_id, v.day);
    if (!c._d.has(v.door_id)) { c._d.add(v.door_id); c.doors++; }
    if (s.talk) c.home++;
  }
  for (const s of db.prepare(`SELECT j.created_by AS rep_id, d.signed_day AS day FROM canvass_doors d JOIN jobs j ON j.id = d.job_id
      WHERE d.signed_day >= ? AND d.signed_day <= ? AND j.created_by IS NOT NULL`).all(from, to)) cell(s.rep_id, s.day).cars++;
  return out;
}

function register(deps) {
  const { route, send, readBody, HttpError, STATUSES } = deps;
  const STAFF = ['admin', 'office'], ANY = ['admin', 'office', 'rep'];
  const isStaff = me => STAFF.includes(me.role);
  const userName = id => db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name;

  // Everyone who has numbers, plus every active rep
  function reps(from, to) {
    const list = new Map();
    const add = (key, name) => { if (key && !list.has(key)) list.set(key, { key, name: name || key.slice(2) }); };
    for (const u of db.prepare("SELECT id, name FROM users WHERE active = 1 AND role = 'rep' ORDER BY name").all()) add('u:' + u.id, u.name);
    for (const u of db.prepare('SELECT DISTINCT v.rep_id AS id, u.name FROM canvass_visits v JOIN users u ON u.id = v.rep_id WHERE v.day >= ? AND v.day <= ?').all(from, to)) add('u:' + u.id, u.name);
    for (const r of db.prepare('SELECT rep_key, MAX(rep_name) AS rep_name FROM sales_day GROUP BY rep_key').all())
      add(r.rep_key, r.rep_key.startsWith('u:') ? userName(Number(r.rep_key.slice(2))) || r.rep_name : r.rep_name);
    return [...list.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  // { key: { day: { doors, home, nn, cars, set: {field: true} } } } — only days with something in them
  function table(from, to, onlyKey) {
    const auto = autoCounts(from, to, STATUSES), out = {};
    const put = (key, day) => ((out[key] ??= {})[day] ??= { doors: 0, home: 0, nn: 0, cars: 0, set: {} });
    for (const [k, c] of auto) {
      const [key, day] = k.split('|');
      if (onlyKey && key !== onlyKey) continue;
      if (!c.doors && !c.home && !c.cars) continue;
      Object.assign(put(key, day), { doors: c.doors, home: c.home, cars: c.cars });
    }
    for (const r of db.prepare(`SELECT * FROM sales_day WHERE day >= ? AND day <= ?${onlyKey ? ' AND rep_key = ?' : ''}`).all(...[from, to, onlyKey].filter(Boolean))) {
      const c = put(r.rep_key, r.day);
      for (const f of FIELDS) if (r[f] !== null && r[f] !== undefined) { c[f] = r[f]; c.set[f] = true; if (String(r.typed || '').includes(',' + f + ',')) (c.typed ??= {})[f] = true; }
    }
    for (const key of Object.keys(out)) for (const [day, c] of Object.entries(out[key])) if (!FIELDS.some(f => c[f]) && !Object.keys(c.set).length) delete out[key][day];
    return out;
  }
  const keyFor = (me, wanted) => {
    if (!isStaff(me)) return 'u:' + me.id;              // reps only ever see and change their own numbers
    if (!wanted) return null;
    if (!/^(u:\d+|n:[A-Z0-9 .'-]{1,40})$/.test(wanted)) throw new HttpError(400, 'Unknown rep');
    return wanted;
  };
  const nameFor = key => key.startsWith('u:') ? userName(Number(key.slice(2))) || key : key.slice(2);
  function setCell(key, day, field, value, who, typed = true) {
    const mark = value === null || !typed ? '' : ',' + field + ',';
    db.prepare(`INSERT INTO sales_day (rep_key, rep_name, day, ${field}, typed, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ON CONFLICT(rep_key, day) DO UPDATE SET ${field} = excluded.${field}, rep_name = excluded.rep_name, updated_by = excluded.updated_by, updated_at = excluded.updated_at,
        typed = replace(COALESCE(sales_day.typed, ''), ',${field},', '') || excluded.typed`)
      .run(key, nameFor(key), day, value, mark, who);
    db.prepare('DELETE FROM sales_day WHERE rep_key = ? AND day = ? AND doors IS NULL AND home IS NULL AND nn IS NULL AND cars IS NULL').run(key, day);
  }
  const checkRepDay = (me, day) => {
    if (isStaff(me)) return;
    if (day > today()) throw new HttpError(400, "That day hasn't happened yet");
    if (day < addDays(today(), -30)) throw new HttpError(403, 'Only the office can change numbers older than 30 days');
  };

  route('GET', '/api/sales-stats', ANY, (req, res, p, me, url) => {
    const q = url.searchParams, to = isDay(q.get('to')) ? q.get('to') : today(), from = isDay(q.get('from')) ? q.get('from') : addDays(to, -6);
    if (from > to) throw new HttpError(400, 'The start date is after the end date');
    const only = keyFor(me, q.get('rep'));
    send(res, 200, { from, to, goals: goals(), labels: LABELS, reps: isStaff(me) ? reps(from, to) : [{ key: 'u:' + me.id, name: me.name }], days: table(from, to, only),
      first: db.prepare('SELECT MIN(day) AS d FROM sales_day').get().d || null });
  });
  // Change one number. A blank value goes back to the automatic count.
  route('PUT', '/api/sales-stats/cell', ANY, async (req, res, p, me) => {
    const b = await readBody(req);
    const key = keyFor(me, b.rep) || (() => { throw new HttpError(400, 'Pick a rep'); })();
    if (!isDay(b.day)) throw new HttpError(400, 'Bad date');
    if (!FIELDS.includes(b.field)) throw new HttpError(400, 'Unknown column');
    checkRepDay(me, b.day);
    let v = b.value;
    if (v === '' || v === null || v === undefined) v = null;
    else { v = Number(String(v).replace(/,/g, '')); if (!Number.isInteger(v) || v < 0 || v > 100000) throw new HttpError(400, 'Enter a whole number'); }
    setCell(key, b.day, b.field, v, me.name);
    send(res, 200, { ok: true, day: (table(b.day, b.day, key)[key] || {})[b.day] || { doors: 0, home: 0, nn: 0, cars: 0, set: {} } });
  });
  // The rep's N/N counter: + / − for today (or a recent day)
  route('POST', '/api/sales-stats/nn', ANY, async (req, res, p, me) => {
    const b = await readBody(req), day = isDay(b.day) ? b.day : today(), key = 'u:' + me.id, delta = Math.trunc(Number(b.delta) || 0);
    if (!delta || Math.abs(delta) > 50) throw new HttpError(400, 'Bad change');
    checkRepDay(me, day);
    const now = ((table(day, day, key)[key] || {})[day] || {}).nn || 0;
    setCell(key, day, 'nn', Math.max(0, now + delta), me.name, false); // tapping N/N is the normal way in, not a correction
    send(res, 200, { ok: true, nn: Math.max(0, now + delta) });
  });
  route('PUT', '/api/sales-stats/goals', ['admin'], async (req, res) => {
    const b = await readBody(req), g = goals();
    for (const f of ['doors', 'home', 'nn']) if (b[f] !== undefined) { const n = Number(b[f]); if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'Goals are whole numbers'); g[f] = n; }
    setSetting('sales_goals', JSON.stringify(g));
    send(res, 200, { ok: true, goals: g });
  });
  // Someone from the old sheet ('n:DAVID') now has a login: move their history onto it
  route('POST', '/api/sales-stats/link', ['admin'], async (req, res) => {
    const b = await readBody(req);
    if (!/^n:/.test(b.from || '') || !/^u:\d+$/.test(b.to || '')) throw new HttpError(400, 'Pick the name and the login');
    if (!userName(Number(b.to.slice(2)))) throw new HttpError(404, 'Login not found');
    const rows = db.prepare('SELECT * FROM sales_day WHERE rep_key = ?').all(b.from);
    let moved = 0, kept = 0;
    db.exec('BEGIN');
    try {
      for (const r of rows) {
        if (db.prepare('SELECT 1 FROM sales_day WHERE rep_key = ? AND day = ?').get(b.to, r.day)) { kept++; continue; } // the login already has that day
        db.prepare('UPDATE sales_day SET rep_key = ?, rep_name = ? WHERE rep_key = ? AND day = ?').run(b.to, nameFor(b.to), b.from, r.day); moved++;
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    send(res, 200, { ok: true, moved, kept });
  });
  // One-time import from the old sheet: [{ rep: 'DAVID', day, doors, home, nn, cars }]. Names are matched to logins by
  // first name or username; anyone without a login is kept under their name and can be linked later.
  route('POST', '/api/sales-stats/import', ['admin'], async (req, res, p, me) => {
    const b = await readBody(req, 5e6), rows = Array.isArray(b.rows) ? b.rows : [];
    if (!rows.length) throw new HttpError(400, 'Nothing to import');
    const users = db.prepare('SELECT id, name, username FROM users').all(), matched = {};
    const keyOfName = n => {
      const N = String(n || '').trim().toUpperCase();
      if (!N) throw new HttpError(400, 'A row has no rep name');
      if (!(N in matched)) {
        const u = users.filter(x => String(x.name || '').trim().split(/\s+/)[0].toUpperCase() === N || String(x.username || '').toUpperCase() === N);
        matched[N] = u.length === 1 ? 'u:' + u[0].id : 'n:' + N.slice(0, 40);
      }
      return matched[N];
    };
    let n = 0;
    db.exec('BEGIN');
    try {
      for (const r of rows) {
        if (!isDay(r.day)) throw new HttpError(400, `Bad date: ${r.day}`);
        const key = keyOfName(r.rep), name = key.startsWith('u:') ? nameFor(key) : key.slice(2);
        const vals = FIELDS.map(f => { const x = Number(r[f]); return Number.isInteger(x) && x >= 0 ? x : 0; });
        db.prepare(`INSERT INTO sales_day (rep_key, rep_name, day, doors, home, nn, cars, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(rep_key, day) DO UPDATE SET doors = excluded.doors, home = excluded.home, nn = excluded.nn, cars = excluded.cars, updated_by = excluded.updated_by, typed = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`)
          .run(key, name, r.day, ...vals, `Import from sheet (${me.name})`);
        n++;
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    send(res, 200, { ok: true, imported: n, reps: Object.fromEntries(Object.entries(matched).map(([k, v]) => [k, v.startsWith('u:') ? nameFor(v) + ' (login)' : 'no login yet'])) });
  });
}

module.exports = { register, autoCounts, FIELDS, LABELS };
