// Computer monitoring (admins): activity, screenshots and live screen view for the
// company computers, shown on the Monitoring page. Agents on each machine POST their
// data here with their company's agent key (X-API-Key); admins view it through the console login.
// Every company has its own key (Monitoring page → Set up the agent); the key says which company's
// database the data goes into, so one company never sees another's computers.
//
// Transparency by design: the agent is visible on each machine (login notice + the OS
// screen-recording indicator) and never logs keystrokes or passwords.
//
// Config (environment):
//   MON_API_KEY          optional older server-wide key: data sent with it goes to the platform
//                        owner's company (PLATFORM_COMPANY_ID, default 1)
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

  const tenancy = require('./tenancy');
  const secure = require('./secure');
  const crypto = require('node:crypto');
  // Which company an agent's key belongs to
  const companyForKey = req => {
    const k = String(req.headers['x-api-key'] || '').trim();
    if (!k) return null;
    const co = tenancy.companyForAgentKey('monitor', k);
    if (co != null) return co;
    const old = String(process.env.MON_API_KEY || '').trim();
    if (old && k.length === old.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(old))) return tenancy.ownerCompanyId();
    return null;
  };
  // Agent routes: no login; the key picks the company and the handler runs inside it
  const agentRoute = (method, pattern, handler) => route(method, pattern, null, (req, res, ...a) => {
    const co = companyForKey(req);
    if (co == null) throw new HttpError(401, 'bad api key');
    return tenancy.runAs(co, () => handler(req, res, ...a));
  });
  const s = (v, n = 300) => (v == null ? null : String(v).slice(0, n));
  const today = () => new Date().toISOString().slice(0, 10);
  const nowSec = () => Date.now() / 1000;

  // ---- Agent ingest (no login; authenticated by the shared key) ----
  agentRoute('POST', '/api/monitor/ingest/activity', async (req, res) => {
    const d = await readBody(req);
    db.prepare(`INSERT INTO mon_activity (ts, host, user, os, app, window_title, idle_seconds, state)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(s(d.ts, 40), s(d.host, 120), s(d.user, 120), s(d.os, 40), s(d.app, 200),
           s(d.window_title, 1000), d.idle_seconds == null ? null : Number(d.idle_seconds), s(d.state, 20));
    send(res, 200, { ok: true });
  });

  agentRoute('POST', '/api/monitor/ingest/screenshot', async (req, res) => {
    const d = await readBody(req);
    const buf = Buffer.from(String(d.image_b64 || ''), 'base64');
    db.prepare('INSERT INTO mon_screenshot (ts, host, user, img) VALUES (?, ?, ?, ?)')
      .run(s(d.ts, 40), s(d.host, 120), s(d.user, 120), buf);
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 864e5).toISOString();
    db.prepare('DELETE FROM mon_screenshot WHERE ts < ?').run(cutoff);
    send(res, 200, { ok: true });
  });

  agentRoute('POST', '/api/monitor/ingest/liveframe', async (req, res) => {
    const d = await readBody(req);
    const buf = Buffer.from(String(d.image_b64 || ''), 'base64');
    db.prepare(`INSERT INTO mon_live_frame (user, ts, host, img) VALUES (?, ?, ?, ?)
                ON CONFLICT(user) DO UPDATE SET ts = excluded.ts, host = excluded.host, img = excluded.img`)
      .run(s(d.user, 120), s(d.ts, 40), s(d.host, 120), buf);
    send(res, 200, { ok: true });
  });

  agentRoute('GET', '/api/monitor/agent/poll', (req, res, p, me, url) => {
    const user = s(url.searchParams.get('user'), 120) || '';
    const row = db.prepare('SELECT until FROM mon_live_request WHERE user = ?').get(user);
    send(res, 200, { live: !!(row && row.until > nowSec()) });
  });

  // ---- This company's agent key (Monitoring page → Set up the agent) ----
  const savedKey = () => { const v = db.prepare("SELECT value FROM settings WHERE key = 'mon_agent_key'").get()?.value; try { return v ? secure.decrypt(v) : null; } catch { return null; } };
  route('GET', '/api/monitor/agent-key', ADMIN, (req, res) => send(res, 200, { key: savedKey() }));
  // Make a new key (the old one stops working; every agent needs the new one)
  route('POST', '/api/monitor/agent-key', ADMIN, (req, res) => {
    const k = 'mon_' + crypto.randomBytes(24).toString('base64url');
    db.prepare("INSERT INTO settings (key, value) VALUES ('mon_agent_key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(secure.encrypt(k));
    tenancy.setAgentKey('monitor', k);
    send(res, 200, { key: k });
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
