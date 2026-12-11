// Time clock: clock in / lunch / clock out, each punch stamped with the phone's (or computer's) GPS location.
// Punches far from a shop location are allowed but flagged. Admins see weekly timesheets (overtime over
// 40 hours), fix missed punches (every fix is logged) and download a CSV for payroll.
const CLOCK_ROLES = ['admin', 'office', 'valet'];
const KINDS = { in: 'Clock in', lunch_start: 'Start lunch', lunch_end: 'End lunch', out: 'Clock out' };
const STALE_HOURS = 16; // a clock-in older than this with no clock-out counts as a missed clock-out
const TZ = process.env.TZ || 'America/Phoenix';

// ---- time zones (punches keep the time zone of the device that made them, e.g. Phoenix or Dallas) ----
const validTz = tz => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return TZ; } };
function partsIn(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return p;
}
const localDate = (iso, tz) => { const p = partsIn(Date.parse(iso), tz); return `${p.year}-${p.month}-${p.day}`; };
const localTime = (iso, tz) => { const p = partsIn(Date.parse(iso), tz); const h = Number(p.hour); return `${((h + 11) % 12) + 1}:${p.minute} ${h < 12 ? 'AM' : 'PM'}`; };
const localInput = (iso, tz) => { const p = partsIn(Date.parse(iso), tz); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
// "2026-11-16T08:05" in a time zone -> UTC ISO
function zonedToUtc(local, tz) {
  const m = String(local || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = partsIn(guess, tz);
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += want - shown;
  }
  return new Date(guess).toISOString();
}
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const mondayOf = d => { const x = new Date(d + 'T12:00:00Z'); const dow = (x.getUTCDay() + 6) % 7; return addDays(d, -dow); };
const metersBetween = (a, b) => {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const FT = 0.3048;

module.exports = function timeclock({ db, route, send, readBody, HttpError }) {
  db.exec(`CREATE TABLE IF NOT EXISTS time_punches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                 -- in | lunch_start | lunch_end | out
    at TEXT NOT NULL,                   -- UTC ISO time of the punch
    tz TEXT,                            -- time zone of the device that punched
    lat REAL, lng REAL, accuracy REAL,  -- GPS (meters)
    site TEXT, distance_m REAL,         -- nearest shop location and how far away
    flagged INTEGER NOT NULL DEFAULT 0, flag_reason TEXT,
    source TEXT,                        -- phone | console | office (added by an admin)
    note TEXT, ip TEXT, user_agent TEXT,
    added_by TEXT, edited_by TEXT, edited_at TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_punches_user ON time_punches(user_id, at);
  CREATE TABLE IF NOT EXISTS time_punch_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, punch_id INTEGER, user_id INTEGER, change TEXT NOT NULL, by_name TEXT,
    at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );`);
  const setting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
  const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  const sites = () => { try { return JSON.parse(setting('clock_sites') || '[]'); } catch { return []; } };
  const logChange = (punchId, userId, change, by) => db.prepare('INSERT INTO time_punch_changes (punch_id, user_id, change, by_name) VALUES (?, ?, ?, ?)').run(punchId, userId, change, by);
  const punchesOf = (userId, fromIso, toIso) => db.prepare('SELECT * FROM time_punches WHERE user_id = ? AND deleted = 0 AND at >= ? AND at < ? ORDER BY at, id').all(userId, fromIso, toIso);
  const lastPunch = userId => db.prepare('SELECT * FROM time_punches WHERE user_id = ? AND deleted = 0 ORDER BY at DESC, id DESC LIMIT 1').get(userId);

  function stateOf(userId) {
    const p = lastPunch(userId);
    if (!p || p.kind === 'out') return { status: 'out', last: p || null };
    const since = db.prepare("SELECT at FROM time_punches WHERE user_id = ? AND deleted = 0 AND kind = 'in' AND at <= ? ORDER BY at DESC LIMIT 1").get(userId, p.at)?.at || p.at;
    const stale = Date.now() - Date.parse(since) > STALE_HOURS * 3600e3;
    return { status: p.kind === 'lunch_start' ? 'lunch' : 'in', since, last: p, stale };
  }
  const allowed = st => st.status === 'out' || st.stale ? ['in'] : st.status === 'lunch' ? ['lunch_end', 'out'] : ['lunch_start', 'out'];

  // Where was this punch? Nearest shop location, and whether it's too far away
  function placeOf(lat, lng, acc) {
    if (lat == null || lng == null) return { flagged: 1, flag_reason: 'No location (location was off or blocked)' };
    const list = sites();
    if (!list.length) return { flagged: 0 };
    let best = null;
    for (const s of list) { const d = metersBetween({ lat, lng }, s); if (!best || d < best.d) best = { s, d }; }
    const slack = Math.min(Number(acc) || 0, 300); // allow for a fuzzy GPS fix
    const far = best.d - slack > (Number(best.s.radius_ft) || 500) * FT;
    return { site: best.s.name, distance_m: Math.round(best.d), flagged: far ? 1 : 0,
      flag_reason: far ? `${best.d > 1609 ? (best.d / 1609.34).toFixed(1) + ' mi' : Math.round(best.d / FT) + ' ft'} from ${best.s.name}` : null };
  }

  // Turn punches into shifts: in -> (lunch) -> out, with worked minutes
  function shiftsFrom(punches, now = Date.now()) {
    const out = []; let cur = null;
    const close = (end, endPunch) => {
      if (cur.lunchStart) { cur.lunch_min += Math.max(0, (Date.parse(end) - Date.parse(cur.lunchStart.at)) / 60000); cur.lunchStart = null; }
      cur.out = endPunch; cur.worked_min = Math.max(0, (Date.parse(end) - Date.parse(cur.in.at)) / 60000 - cur.lunch_min);
      out.push(cur); cur = null;
    };
    for (const p of punches) {
      if (p.kind === 'in') {
        if (cur) { cur.flags.push('Missed clock-out'); cur.worked_min = null; out.push(cur); }
        cur = { in: p, out: null, lunch_out: null, lunch_in: null, lunchStart: null, lunch_min: 0, worked_min: null, flags: [] };
      } else if (!cur) {
        out.push({ in: null, out: p.kind === 'out' ? p : null, lunch_out: null, lunch_in: null, lunch_min: 0, worked_min: null, flags: ['Missed clock-in'], orphan: p });
      } else if (p.kind === 'lunch_start') { if (!cur.lunchStart) { cur.lunchStart = p; cur.lunch_out = cur.lunch_out || p; } }
      else if (p.kind === 'lunch_end') { if (cur.lunchStart) { cur.lunch_min += (Date.parse(p.at) - Date.parse(cur.lunchStart.at)) / 60000; cur.lunchStart = null; cur.lunch_in = p; } }
      else if (p.kind === 'out') close(p.at, p);
    }
    if (cur) {
      if (now - Date.parse(cur.in.at) > STALE_HOURS * 3600e3) { cur.flags.push('Missed clock-out'); cur.worked_min = null; }
      else { cur.open = true; const lunchNow = cur.lunchStart ? (now - Date.parse(cur.lunchStart.at)) / 60000 : 0; cur.worked_min = Math.max(0, (now - Date.parse(cur.in.at)) / 60000 - cur.lunch_min - lunchNow); }
      out.push(cur);
    }
    for (const s of out) for (const p of [s.in, s.lunch_out, s.lunch_in, s.out]) if (p?.flagged && p.flag_reason) s.flags.push(`${KINDS[p.kind]}: ${p.flag_reason}`);
    return out;
  }
  const punchOut = p => p && { id: p.id, kind: p.kind, label: KINDS[p.kind], at: p.at, tz: p.tz || TZ, time: localTime(p.at, p.tz || TZ), date: localDate(p.at, p.tz || TZ), local: localInput(p.at, p.tz || TZ),
    lat: p.lat, lng: p.lng, accuracy: p.accuracy, site: p.site, distance_m: p.distance_m, flagged: !!p.flagged, flag_reason: p.flag_reason,
    source: p.source, note: p.note, added_by: p.added_by, edited_by: p.edited_by, edited_at: p.edited_at };
  const shiftOut = s => ({ date: localDate((s.in || s.orphan || s.out).at, (s.in || s.orphan || s.out).tz || TZ), in: punchOut(s.in), lunch_out: punchOut(s.lunch_out), lunch_in: punchOut(s.lunch_in),
    out: punchOut(s.out), orphan: punchOut(s.orphan), lunch_min: Math.round(s.lunch_min || 0), worked_min: s.worked_min == null ? null : Math.round(s.worked_min), open: !!s.open, flags: s.flags });

  // A week (Mon–Sun) of shifts for one person, with regular / overtime hours
  function weekFor(user, weekStart) {
    const from = new Date(Date.parse(weekStart + 'T00:00:00Z') - 36 * 3600e3).toISOString(); // a little slack for time zones
    const to = new Date(Date.parse(addDays(weekStart, 7) + 'T00:00:00Z') + 36 * 3600e3).toISOString();
    const shifts = shiftsFrom(punchesOf(user.id, from, to)).map(shiftOut).filter(s => s.date >= weekStart && s.date < addDays(weekStart, 7));
    const total = shifts.reduce((a, s) => a + (s.worked_min || 0), 0);
    const days = {};
    for (const s of shifts) days[s.date] = (days[s.date] || 0) + (s.worked_min || 0);
    return { user: { id: user.id, name: user.name, role: user.role }, shifts, days, total_min: total,
      regular_min: Math.min(total, 2400), overtime_min: Math.max(0, total - 2400), flags: shifts.reduce((a, s) => a + s.flags.length, 0) };
  }
  const clockUsers = () => db.prepare(`SELECT id, name, role FROM users WHERE role IN (${CLOCK_ROLES.map(() => '?').join(',')}) ORDER BY active DESC, name COLLATE NOCASE`).all(...CLOCK_ROLES)
    .filter(u => db.prepare('SELECT active FROM users WHERE id = ?').get(u.id).active || db.prepare('SELECT 1 FROM time_punches WHERE user_id = ? AND deleted = 0 LIMIT 1').get(u.id));
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

  // ---------- my clock ----------
  route('GET', '/api/clock/me', CLOCK_ROLES, (req, res, p, me) => {
    const st = stateOf(me.id), wk = weekFor(me, mondayOf(today()));
    send(res, 200, { status: st.status, since: st.since || null, stale: !!st.stale, allowed: allowed(st), kinds: KINDS,
      today: wk.shifts.filter(s => s.date === today()), week_min: wk.total_min, sites: sites().length });
  });
  route('POST', '/api/clock/punch', CLOCK_ROLES, async (req, res, p, me) => {
    const b = await readBody(req);
    const st = stateOf(me.id);
    if (!KINDS[b.kind]) throw new HttpError(400, 'Unknown punch');
    if (!allowed(st).includes(b.kind)) throw new HttpError(409, st.status === 'out' ? "You're not clocked in" : st.status === 'lunch' ? "You're on lunch — end lunch or clock out" : "You're already clocked in");
    const num = x => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
    const lat = num(b.lat), lng = num(b.lng), acc = num(b.accuracy);
    if ((lat !== null && Math.abs(lat) > 90) || (lng !== null && Math.abs(lng) > 180)) throw new HttpError(400, 'Bad location');
    const place = placeOf(lat, lng, acc);
    if (lat === null && b.geo_error) place.flag_reason = `No location (${String(b.geo_error).slice(0, 80)})`;
    if (st.stale && b.kind === 'in') logChange(null, me.id, `Clocked in again without clocking out since ${st.since}`, me.name);
    const at = new Date().toISOString();
    const r = db.prepare(`INSERT INTO time_punches (user_id, kind, at, tz, lat, lng, accuracy, site, distance_m, flagged, flag_reason, source, note, ip, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(me.id, b.kind, at, validTz(b.tz || TZ), lat, lng, acc, place.site || null, place.distance_m ?? null,
      place.flagged ? 1 : 0, place.flag_reason || null, ['phone', 'console'].includes(b.source) ? b.source : 'phone', String(b.note || '').slice(0, 300) || null,
      String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().slice(0, 60), String(req.headers['user-agent'] || '').slice(0, 300));
    const punch = db.prepare('SELECT * FROM time_punches WHERE id = ?').get(Number(r.lastInsertRowid));
    send(res, 201, { punch: punchOut(punch), message: `${KINDS[b.kind]} at ${localTime(at, punch.tz)}${place.flagged ? ' — flagged: ' + place.flag_reason : place.site ? ' · ' + place.site : ''}` });
  });

  // ---------- admin: timesheets, fixes, payroll CSV, shop locations ----------
  const weekParam = url => { const s = url.searchParams.get('week'); return /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? mondayOf(s) : mondayOf(today()); };
  route('GET', '/api/clock/timesheet', ['admin'], (req, res, p, me, url) => {
    const week = weekParam(url);
    const people = clockUsers().map(u => weekFor(u, week));
    send(res, 200, { week, days: Array.from({ length: 7 }, (_, i) => addDays(week, i)), people, sites: sites(), kinds: KINDS,
      on_clock: clockUsers().map(u => ({ id: u.id, name: u.name, ...(({ status, since, stale }) => ({ status, since, stale }))(stateOf(u.id)) })).filter(x => x.status !== 'out') });
  });
  route('GET', '/api/clock/changes', ['admin'], (req, res, p, me, url) => {
    const uid = Number(url.searchParams.get('user')) || 0;
    send(res, 200, db.prepare(`SELECT c.*, u.name AS user_name FROM time_punch_changes c LEFT JOIN users u ON u.id = c.user_id ${uid ? 'WHERE c.user_id = ?' : ''} ORDER BY c.id DESC LIMIT 200`).all(...(uid ? [uid] : [])));
  });
  route('POST', '/api/clock/punches', ['admin'], async (req, res, p, me) => {
    const b = await readBody(req);
    const u = db.prepare('SELECT id, name FROM users WHERE id = ?').get(Number(b.user_id));
    if (!u) throw new HttpError(400, 'Pick a person');
    if (!KINDS[b.kind]) throw new HttpError(400, 'Pick in, lunch or out');
    const tz = validTz(b.tz || TZ), at = zonedToUtc(b.local, tz);
    if (!at) throw new HttpError(400, 'Enter the date and time');
    if (Date.parse(at) > Date.now() + 5 * 60e3) throw new HttpError(400, "That time hasn't happened yet");
    const note = String(b.note || '').trim().slice(0, 300);
    if (!note) throw new HttpError(400, 'Add a reason (e.g. "Forgot to clock out — left at 5:30")');
    const r = db.prepare("INSERT INTO time_punches (user_id, kind, at, tz, source, note, added_by, flagged, flag_reason) VALUES (?, ?, ?, ?, 'office', ?, ?, 0, NULL)")
      .run(u.id, b.kind, at, tz, note, me.name);
    logChange(Number(r.lastInsertRowid), u.id, `Added ${KINDS[b.kind]} at ${localTime(at, tz)} on ${localDate(at, tz)} — ${note}`, me.name);
    send(res, 201, { id: Number(r.lastInsertRowid) });
  });
  route('PUT', '/api/clock/punches/:id', ['admin'], async (req, res, p, me) => {
    const pu = db.prepare('SELECT * FROM time_punches WHERE id = ? AND deleted = 0').get(Number(p.id));
    if (!pu) throw new HttpError(404, 'Punch not found');
    const b = await readBody(req);
    const tz = pu.tz || TZ, at = b.local ? zonedToUtc(b.local, tz) : pu.at;
    if (!at) throw new HttpError(400, 'Enter the date and time');
    if (Date.parse(at) > Date.now() + 5 * 60e3) throw new HttpError(400, "That time hasn't happened yet");
    const kind = KINDS[b.kind] ? b.kind : pu.kind;
    const note = String(b.note || '').trim().slice(0, 300);
    if (!note) throw new HttpError(400, 'Add a reason for the change');
    db.prepare('UPDATE time_punches SET at = ?, kind = ?, note = ?, edited_by = ?, edited_at = ? WHERE id = ?').run(at, kind, note, me.name, new Date().toISOString(), pu.id);
    logChange(pu.id, pu.user_id, `Changed ${KINDS[pu.kind]} ${localTime(pu.at, tz)} ${localDate(pu.at, tz)} → ${KINDS[kind]} ${localTime(at, tz)} ${localDate(at, tz)} — ${note}`, me.name);
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/clock/punches/:id', ['admin'], async (req, res, p, me, url) => {
    const pu = db.prepare('SELECT * FROM time_punches WHERE id = ? AND deleted = 0').get(Number(p.id));
    if (!pu) throw new HttpError(404, 'Punch not found');
    const note = String(url.searchParams.get('reason') || '').trim().slice(0, 300);
    if (!note) throw new HttpError(400, 'Add a reason');
    db.prepare('UPDATE time_punches SET deleted = 1, edited_by = ?, edited_at = ? WHERE id = ?').run(me.name, new Date().toISOString(), pu.id);
    logChange(pu.id, pu.user_id, `Removed ${KINDS[pu.kind]} ${localTime(pu.at, pu.tz || TZ)} ${localDate(pu.at, pu.tz || TZ)} — ${note}`, me.name);
    send(res, 200, { ok: true });
  });
  route('GET', '/api/clock/sites', ['admin'], (req, res) => send(res, 200, sites()));
  route('PUT', '/api/clock/sites', ['admin'], async (req, res) => {
    const b = await readBody(req);
    const list = (Array.isArray(b.sites) ? b.sites : []).map(s => ({ name: String(s.name || '').trim().slice(0, 60), lat: Number(s.lat), lng: Number(s.lng), radius_ft: Math.max(100, Math.min(10000, Number(s.radius_ft) || 500)) }))
      .filter(s => s.name && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180 && (s.lat || s.lng));
    setSetting('clock_sites', JSON.stringify(list));
    send(res, 200, list);
  });
  route('GET', '/api/clock/export.csv', ['admin'], (req, res, p, me, url) => {
    const week = weekParam(url);
    const csv = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const hrs = m => (m == null ? '' : (m / 60).toFixed(2));
    const lines = [['Employee', 'Role', 'Date', 'Clock in', 'Lunch out', 'Lunch in', 'Clock out', 'Lunch (min)', 'Hours', 'Flags / notes'].join(',')];
    for (const w of clockUsers().map(u => weekFor(u, week))) {
      if (!w.shifts.length) continue;
      for (const s of w.shifts) {
        const notes = [...s.flags, ...[s.in, s.lunch_out, s.lunch_in, s.out].filter(x => x?.note).map(x => `${x.label}: ${x.note}${x.added_by ? ' (added by ' + x.added_by + ')' : x.edited_by ? ' (changed by ' + x.edited_by + ')' : ''}`)];
        lines.push([w.user.name, w.user.role, s.date, s.in?.time, s.lunch_out?.time, s.lunch_in?.time, s.out?.time || (s.open ? 'still clocked in' : ''), s.lunch_min || '', hrs(s.worked_min), notes.join('; ')].map(csv).join(','));
      }
      lines.push([w.user.name, '', `Week of ${week}`, '', '', '', '', '', '', `Total ${hrs(w.total_min)} h · Regular ${hrs(w.regular_min)} h · Overtime ${hrs(w.overtime_min)} h`].map(csv).join(','));
    }
    send(res, 200, lines.join('\r\n') + '\r\n', { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="timesheet-week-of-${week}.csv"` });
  });

  return { _test: { shiftsFrom, zonedToUtc, placeOf, weekFor, mondayOf, localTime } };
};
module.exports.CLOCK_ROLES = CLOCK_ROLES;
