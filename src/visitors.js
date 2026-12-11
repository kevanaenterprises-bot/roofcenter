// Website visitor log for dentcenterphoenix.com (admin page: Users → Activity log → Website visitors, #/visitors).
//
// public/site/site.js sends one small message when a page has been on screen for a second, then a
// heartbeat every 15 seconds while it stays on screen, and a last one when the visitor leaves. Each
// page view is one row; page views from the same browser tab session share a session id, so the admin
// page can show "this visitor saw these pages, this long on each".
//
// Bots are kept out three ways:
//   1. Only browsers that run JavaScript and keep the page on screen for a second report anything.
//   2. Automated browsers that say so (navigator.webdriver) don't report (site.js checks).
//   3. Anything whose browser name looks like a crawler, monitor, preview fetcher or script is ignored here.
// Admins can also exclude IP addresses (e.g. the office) on the admin page.
// Rows older than 12 months are deleted.

const BOT_UA = new RegExp([
  'bot', 'crawl', 'spider', 'slurp', 'scrap', 'fetch', 'preview', 'monitor', 'checker', 'validator', 'lighthouse', 'pagespeed',
  'headless', 'phantom', 'puppeteer', 'playwright', 'selenium', 'webdriver', 'cypress',
  'curl', 'wget', 'python', 'java/', 'okhttp', 'go-http', 'node-fetch', 'axios', 'undici', 'httpclient', 'libwww', 'perl', 'ruby',
  'facebookexternalhit', 'mediapartners', 'adsbot', 'google-inspectiontool', 'googleother', 'chrome-lighthouse', 'gtmetrix',
  'pingdom', 'uptime', 'statuscake', 'site24x7', 'datadog', 'newrelic', 'ahrefs', 'semrush', 'mj12', 'dotbot', 'petalbot',
  'yandex', 'baidu', 'bytespider', 'gptbot', 'chatgpt', 'oai-searchbot', 'claude', 'anthropic', 'perplexity', 'ccbot', 'cohere',
  'amazonbot', 'applebot', 'duckduckbot', 'bingpreview', 'skypeuripreview', 'whatsapp', 'telegram', 'discord', 'slack', 'linkedin', 'twitter',
].map(s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|'), 'i');
const isBot = ua => !ua || ua.length < 20 || !/mozilla\//i.test(ua) || BOT_UA.test(ua);

const deviceOf = ua => [
  /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Other',
  /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '',
].filter(Boolean).join(' · ');

const ID = /^[a-z0-9]{8,40}$/i;
const MAX_SECONDS = 4 * 60 * 60; // one page view never counts more than 4 hours
const EXCLUDE_KEY = 'site_visitor_exclude_ips';

// Arizona doesn't change clocks: always UTC−7
const AZ_OFFSET_MS = 7 * 60 * 60 * 1000;
const azMidnightUtc = (daysAgo = 0) => {
  const az = new Date(Date.now() - AZ_OFFSET_MS);
  return new Date(Date.UTC(az.getUTCFullYear(), az.getUTCMonth(), az.getUTCDate() - daysAgo) + AZ_OFFSET_MS).toISOString();
};

// Where they came from, shortened: "google.com", "facebook.com", or blank for typed-in / bookmarks / our own pages
function refHost(ref, ownHost) {
  try {
    const h = new URL(ref).hostname.toLowerCase().replace(/^www\./, '');
    return h && h !== String(ownHost || '').replace(/^www\./, '') ? h.slice(0, 100) : null;
  } catch { return null; }
}
const cleanPath = p => {
  let s = String(p || '/').split('#')[0].slice(0, 300);
  if (!s.startsWith('/')) s = '/' + s;
  return s.replace(/[\u0000-\u001f]/g, '');
};

module.exports = function visitors({ db, route, send, readBody, readRaw, ADMIN, clientIp }) {
  // The website's messages are tiny; anything bigger is thrown away
  const smallBody = req => readRaw(req, 4000).then(buf => JSON.parse(buf.toString() || '{}'));
  db.exec(`CREATE TABLE IF NOT EXISTS site_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    view_id TEXT NOT NULL UNIQUE,     -- random id made by the browser for this one page view
    session_id TEXT NOT NULL,         -- shared by every page view in the same browser tab session
    ip TEXT, device TEXT, user_agent TEXT,
    path TEXT NOT NULL, title TEXT, referrer TEXT,
    started_at TEXT NOT NULL, last_seen TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_site_views_started ON site_views(started_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_site_views_session ON site_views(session_id, started_at)');

  const getSetting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
  const excludedIps = () => String(getSetting(EXCLUDE_KEY) || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean);

  // A simple per-address limit so nobody can fill the table
  const hits = new Map();
  const tooMany = ip => {
    const now = Date.now(), h = hits.get(ip);
    if (!h || now - h.t > 60_000) { hits.set(ip, { t: now, n: 1 }); if (hits.size > 5000) hits.clear(); return false; }
    return ++h.n > 60;
  };

  let lastPrune = 0;
  const prune = () => {
    if (Date.now() - lastPrune < 6 * 60 * 60 * 1000) return;
    lastPrune = Date.now();
    db.prepare('DELETE FROM site_views WHERE started_at < ?').run(new Date(Date.now() - 365 * 86400_000).toISOString());
  };

  // ---------- public: the website reports a page view (no login) ----------
  route('POST', '/api/public/visit', null, async (req, res) => {
    const done = () => send(res, 204, '');
    const ua = String(req.headers['user-agent'] || '').slice(0, 400), ip = clientIp(req);
    let b;
    try { b = await smallBody(req); } catch { return done(); }
    if (isBot(ua) || tooMany(ip) || excludedIps().includes(ip) || !b || typeof b !== 'object') return done();
    if (!ID.test(String(b.v || '')) || !ID.test(String(b.s || ''))) return done();
    const now = new Date().toISOString();
    const secs = Math.max(0, Math.min(MAX_SECONDS, Math.round(Number(b.t) || 0)));
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    const existing = db.prepare('SELECT id, ip FROM site_views WHERE view_id = ?').get(b.v);
    if (existing) {
      if (existing.ip === ip) db.prepare('UPDATE site_views SET seconds = MAX(seconds, ?), last_seen = ? WHERE id = ?').run(secs, now, existing.id);
    } else {
      db.prepare(`INSERT INTO site_views (view_id, session_id, ip, device, user_agent, path, title, referrer, started_at, last_seen, seconds)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(b.v, b.s, ip, deviceOf(ua), ua, cleanPath(b.p), String(b.title || '').slice(0, 200) || null, refHost(b.r, host), now, now, secs);
      prune();
    }
    done();
  });

  // ---------- admin page ----------
  route('GET', '/api/site-visitors', ADMIN, (req, res) => {
    const count = since => db.prepare('SELECT COUNT(*) AS views, COUNT(DISTINCT session_id) AS visitors FROM site_views WHERE started_at >= ?').get(since);
    const totals = {
      today: count(azMidnightUtc(0)),
      week: count(azMidnightUtc(6)),
      month: count(azMidnightUtc(29)),
      year: count(new Date(Date.now() - 365 * 86400_000).toISOString()),
    };
    const pages = db.prepare(`SELECT path, COUNT(*) AS views, COUNT(DISTINCT session_id) AS visitors, CAST(AVG(seconds) AS INTEGER) AS avg_seconds
      FROM site_views WHERE started_at >= ? GROUP BY path ORDER BY views DESC LIMIT 25`).all(azMidnightUtc(29));
    // Each visitor counts once, by where their first page came from (SQLite takes referrer from the MIN(started_at) row)
    const sources = db.prepare(`SELECT source, COUNT(*) AS visitors FROM (
        SELECT COALESCE(referrer, '') AS source, MIN(started_at) FROM site_views WHERE started_at >= ? GROUP BY session_id)
      GROUP BY source ORDER BY visitors DESC LIMIT 10`).all(azMidnightUtc(29));
    // The last 30 visitors (one row per session), newest first, with every page they saw
    const sessions = db.prepare(`SELECT session_id, MAX(last_seen) AS last_seen FROM site_views GROUP BY session_id ORDER BY MAX(last_seen) DESC LIMIT 30`).all();
    const viewsOf = db.prepare('SELECT path, title, referrer, ip, device, started_at, last_seen, seconds FROM site_views WHERE session_id = ? ORDER BY started_at, id');
    const recent = sessions.map(s => {
      const views = viewsOf.all(s.session_id);
      const first = views[0];
      return {
        ip: first.ip, device: first.device, referrer: views.find(v => v.referrer)?.referrer || null,
        started_at: first.started_at, last_seen: s.last_seen,
        seconds: views.reduce((n, v) => n + v.seconds, 0),
        pages: views.map(v => ({ path: v.path, title: v.title, seconds: v.seconds, at: v.started_at })),
      };
    });
    send(res, 200, { totals, pages, sources, recent, excluded_ips: excludedIps(), your_ip: clientIp(req) });
  });

  route('POST', '/api/site-visitors/exclude', ADMIN, async (req, res) => {
    const b = await readBody(req);
    const ips = [...new Set(String(b.ips || '').split(/[\s,]+/).map(s => s.trim()).filter(s => /^[0-9a-f.:]{3,45}$/i.test(s)))].slice(0, 50);
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(EXCLUDE_KEY, ips.join(', '));
    if (b.delete_existing && ips.length) db.prepare(`DELETE FROM site_views WHERE ip IN (${ips.map(() => '?').join(',')})`).run(...ips);
    send(res, 200, { excluded_ips: ips });
  });

  return { isBot };
};
