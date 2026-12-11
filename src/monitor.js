// Computer monitoring (admins): activity, screenshots and live screen view for the
// company computers, shown on the Monitoring page. Agents on each machine POST their
// data here with a shared key (MON_API_KEY); admins view it through the console login.
//
// Transparency by design: the agent is visible on each machine (login notice + the OS
// screen-recording indicator) and never logs keystrokes or passwords.
//
// Config (environment):
//   MON_API_KEY          shared secret the agents send as the X-API-Key header (required
//                        to accept any agent data; if unset, ingest is refused)
//   MON_RETENTION_DAYS   how long screenshots are kept (default 7)

const RETENTION_DAYS = Math.max(1, Number(process.env.MON_RETENTION_DAYS) || 7);
const LIVE_TTL = 20;            // a live-view request lasts this many seconds unless refreshed
const SAMPLE_SECONDS = 30;      // the agent's activity sample interval, for minute math

module.exports = function monitor({ route, send, HttpError, ADMIN, db, readBody }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mon_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT, host TEXT, user TEXT, os TEXT,
      app TEXT, window_title TEXT, idle_seconds REAL, state TEXT
    );
    CREATE TABLE IF NOT EXISTS mon_screenshot (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT, host TEXT, user TEXT, img BLOB
    );
    CREATE TABLE IF NOT EXISTS mon_live_frame (
      user TEXT PRIMARY KEY, ts TEXT, host TEXT, img BLOB
    );
    CREATE TABLE IF NOT EXISTS mon_live_request (
      user TEXT PRIMARY KEY, until REAL
    );
    CREATE INDEX IF NOT EXISTS idx_mon_act_user_ts ON mon_activity(user, ts);
    CREATE INDEX IF NOT EXISTS idx_mon_shot_user_ts ON mon_screenshot(user, ts);
  `);

  const key = () => String(process.env.MON_API_KEY || '').trim();
  const checkKey = req => {
    const k = key();
    if (!k || req.headers['x-api-key'] !== k) throw new HttpError(401, 'bad api key');
  };
  const s = (v, n = 300) => (v == null ? null : String(v).slice(0, n));
  const today = () => new Date().toISOString().slice(0, 10);
  const nowSec = () => Date.now() / 1000;

  // ---- Agent ingest (no login; authenticated by the shared key) ----
  route('POST', '/api/monitor/ingest/activity', null, async (req, res) => {
    checkKey(req);
    const d = await readBody(req);
    db.prepare(`INSERT INTO mon_activity (ts, host, user, os, app, window_title, idle_seconds, state)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(s(d.ts, 40), s(d.host, 120), s(d.user, 120), s(d.os, 40), s(d.app, 200),
           s(d.window_title, 1000), d.idle_seconds == null ? null : Number(d.idle_seconds), s(d.state, 20));
    send(res, 200, { ok: true });
  });

  route('POST', '/api/monitor/ingest/screenshot', null, async (req, res) => {
    checkKey(req);
    const d = await readBody(req);
    const buf = Buffer.from(String(d.image_b64 || ''), 'base64');
    db.prepare('INSERT INTO mon_screenshot (ts, host, user, img) VALUES (?, ?, ?, ?)')
      .run(s(d.ts, 40), s(d.host, 120), s(d.user, 120), buf);
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 864e5).toISOString();
    db.prepare('DELETE FROM mon_screenshot WHERE ts < ?').run(cutoff);
    send(res, 200, { ok: true });
  });

  route('POST', '/api/monitor/ingest/liveframe', null, async (req, res) => {
    checkKey(req);
    const d = await readBody(req);
    const buf = Buffer.from(String(d.image_b64 || ''), 'base64');
    db.prepare(`INSERT INTO mon_live_frame (user, ts, host, img) VALUES (?, ?, ?, ?)
                ON CONFLICT(user) DO UPDATE SET ts = excluded.ts, host = excluded.host, img = excluded.img`)
      .run(s(d.user, 120), s(d.ts, 40), s(d.host, 120), buf);
    send(res, 200, { ok: true });
  });

  route('GET', '/api/monitor/agent/poll', null, (req, res, p, me, url) => {
    checkKey(req);
    const user = s(url.searchParams.get('user'), 120) || '';
    const row = db.prepare('SELECT until FROM mon_live_request WHERE user = ?').get(user);
    send(res, 200, { live: !!(row && row.until > nowSec()) });
  });

  // ---- Admin dashboard ----
  route('GET', '/api/monitor/overview', ADMIN, (req, res, p, me, url) => {
    const day = s(url.searchParams.get('day'), 10) || today();
    const rows = db.prepare(`
      SELECT user, MAX(host) AS host, MAX(os) AS os,
             SUM(CASE WHEN state = 'active' THEN 1 ELSE 0 END) AS a,
             SUM(CASE WHEN state = 'idle'   THEN 1 ELSE 0 END) AS idle,
             MAX(ts) AS last_seen
      FROM mon_activity WHERE substr(ts, 1, 10) = ? GROUP BY user ORDER BY user`).all(day);
    const users = rows.map(r => ({
      user: r.user, host: r.host, os: r.os,
      active_min: Math.round(r.a * SAMPLE_SECONDS / 60),
      idle_min: Math.round(r.idle * SAMPLE_SECONDS / 60),
      last_seen: r.last_seen,
    }));
    send(res, 200, { day, users });
  });

  route('GET', '/api/monitor/user', ADMIN, (req, res, p, me, url) => {
    const user = s(url.searchParams.get('user'), 120) || '';
    const day = s(url.searchParams.get('day'), 10) || today();
    const apps = db.prepare(`SELECT app, COUNT(*) c FROM mon_activity
      WHERE user = ? AND substr(ts, 1, 10) = ? AND state = 'active'
      GROUP BY app ORDER BY c DESC LIMIT 15`).all(user, day)
      .map(a => ({ app: a.app, minutes: Math.round(a.c * SAMPLE_SECONDS / 60) }));
    const timeline = db.prepare(`SELECT ts, app, window_title, state FROM mon_activity
      WHERE user = ? AND substr(ts, 1, 10) = ? ORDER BY ts DESC LIMIT 200`).all(user, day);
    const shots = db.prepare(`SELECT id, ts FROM mon_screenshot
      WHERE user = ? AND substr(ts, 1, 10) = ? ORDER BY ts DESC LIMIT 60`).all(user, day);
    send(res, 200, { user, day, apps, timeline, shots });
  });

  route('GET', '/api/monitor/screenshot', ADMIN, (req, res, p, me, url) => {
    const id = Number(url.searchParams.get('id'));
    const row = id ? db.prepare('SELECT img FROM mon_screenshot WHERE id = ?').get(id) : null;
    if (!row || !row.img) throw new HttpError(404, 'not found');
    send(res, 200, Buffer.from(row.img), { 'Content-Type': 'image/jpeg' });
  });

  route('POST', '/api/monitor/live/start', ADMIN, (req, res, p, me, url) => {
    const user = s(url.searchParams.get('user'), 120) || '';
    db.prepare(`INSERT INTO mon_live_request (user, until) VALUES (?, ?)
                ON CONFLICT(user) DO UPDATE SET until = excluded.until`).run(user, nowSec() + LIVE_TTL);
    send(res, 200, { ok: true });
  });

  route('POST', '/api/monitor/live/stop', ADMIN, (req, res, p, me, url) => {
    const user = s(url.searchParams.get('user'), 120) || '';
    db.prepare('DELETE FROM mon_live_request WHERE user = ?').run(user);
    send(res, 200, { ok: true });
  });

  route('GET', '/api/monitor/live/frame.jpg', ADMIN, (req, res, p, me, url) => {
    const user = s(url.searchParams.get('user'), 120) || '';
    const row = db.prepare('SELECT img FROM mon_live_frame WHERE user = ?').get(user);
    if (!row || !row.img) throw new HttpError(404, 'no frame');
    send(res, 200, Buffer.from(row.img), { 'Content-Type': 'image/jpeg' });
  });
};
