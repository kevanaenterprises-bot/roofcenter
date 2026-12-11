// Security cameras: live snapshots from a company's UniFi Protect recorder, shown on the Cameras page (admins).
// Each company connects its own recorder on the Cameras page (saved in its own settings, the API key encrypted).
// Talks to UniFi Protect's official Integration API with an API key. Two ways to reach the recorder:
//   Cloud: console ID -> https://api.ui.com/v1/connector/consoles/<id>, key from unifi.ui.com → API
//   Local (the app runs on the company's network): recorder address, e.g. https://192.168.1.1, key from its Integrations page
// The older server-wide UNIFI_* variables still work for the platform owner's company when it hasn't connected one.
// The browser never talks to UniFi: every image goes through this server, which checks the login first,
// and the API key stays on the server.
const https = require('node:https');

const CLOUD_BASE = 'https://api.ui.com/v1/connector/consoles/';
const LIST_TTL = 60 * 1000;   // camera list cache
const SNAP_TTL = 1500;        // one snapshot per camera every 1.5 s at most, however many people are watching
const TIMEOUT = 12 * 1000;
const MAX_IMAGE = 8e6;

// The current company's recorder connection
function saved() {
  const tenancy = require('./tenancy');
  if (tenancy.companyId() == null) return null;
  const { getSettings } = require('./db');
  const st = getSettings();
  let key = '';
  try { key = st.unifi_api_key ? require('./secure').decrypt(st.unifi_api_key) : ''; } catch {}
  const c = { key, consoleId: st.unifi_console_id || '', host: st.unifi_host || '', selfSigned: st.unifi_self_signed === '1', tz: st.unifi_tz || '', site: st.unifi_site_name || '' };
  if (c.key || c.consoleId || c.host) return c;
  if (!tenancy.isOwnerCompany()) return c; // nothing set up yet
  return null; // the owner company falls back to the server-wide variables
}
function config() {
  const sv = saved();
  const env = k => String(process.env[k] || '').trim();
  const key = sv ? sv.key : env('UNIFI_API_KEY');
  const consoleId = sv ? sv.consoleId.trim() : env('UNIFI_CONSOLE_ID');
  const host = (sv ? sv.host.trim() : env('UNIFI_HOST')).replace(/\/+$/, '');
  const mode = consoleId ? 'cloud' : host ? 'local' : null;
  const base = consoleId ? (/^[A-Za-z0-9:_-]+$/.test(consoleId) ? CLOUD_BASE + consoleId : null) : host ? (/^https?:\/\//i.test(host) ? host : 'https://' + host) : null;
  return {
    key, mode, configured: !!(key && base),
    base: base && base + '/proxy/protect/integration/v1',
    // Only for a local recorder with its factory self-signed certificate. Never applies to the cloud route.
    selfSigned: mode === 'local' && (sv ? sv.selfSigned : process.env.UNIFI_ALLOW_SELF_SIGNED === '1'),
    tz: (sv && sv.tz) || process.env.UNIFI_TZ || 'America/Chicago',
    site: (sv && sv.site) || process.env.UNIFI_SITE_NAME || 'Shop',
    consoleId, host,
  };
}

function unifiGet(cfg, pathname, { binary = false, query = '' } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(cfg.base + pathname + query);
    const req = https.request(u, {
      method: 'GET', timeout: TIMEOUT,
      headers: { 'X-API-KEY': cfg.key, Accept: binary ? 'image/jpeg' : 'application/json' },
      ...(cfg.selfSigned ? { rejectUnauthorized: false } : {}),
    }, res => {
      let size = 0; const chunks = [];
      res.on('data', c => { size += c.length; if (size > MAX_IMAGE) req.destroy(new Error('Response too large')); else chunks.push(c); });
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.statusCode >= 400) {
          const err = new Error(friendlyError(res.statusCode, buf));
          err.status = res.statusCode; return reject(err);
        }
        if (binary) return resolve({ buf, type: res.headers['content-type'] || 'image/jpeg' });
        try { resolve(JSON.parse(buf.toString() || 'null')); } catch { reject(new Error('UniFi sent back something that is not JSON')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('The camera recorder did not answer in time')));
    req.on('error', e => reject(new Error(/self[- ]signed|unable to verify/i.test(e.message) ? 'The recorder uses a self-signed certificate. Tick “The recorder uses its factory certificate” under ⚙ Connection (local recorder only).' : /ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT/.test(e.code || e.message) ? `Can't reach the camera recorder (${e.code || e.message})` : e.message)));
    req.end();
  });
}
function friendlyError(status, buf) {
  let detail = ''; try { const j = JSON.parse(buf.toString()); detail = j.message || j.error || ''; } catch {}
  if (status === 401 || status === 403) return 'UniFi turned down the API key. Check the key and console ID under ⚙ Connection.';
  if (status === 404) return 'UniFi could not find that console or camera. Check the console ID under ⚙ Connection, and that Protect is running on it.';
  if (status === 429) return 'UniFi says too many requests. Try a slower refresh.';
  if (status >= 500) return `The camera recorder had a problem (${status})${detail ? ': ' + detail : ''}. Is it online?`;
  return `UniFi error ${status}${detail ? ': ' + detail : ''}`;
}

module.exports = function cameras({ route, send, HttpError, ADMIN, readBody }) {
  // Camera list cache, per company: { list, at, listing }
  const lists = new (require('./tenancy').CompanyMap)();
  const st = () => { let v = lists.get('c'); if (!v) lists.set('c', (v = { list: null, at: 0, listing: null })); return v; };
  const snaps = new (require('./tenancy').CompanyMap)(); // camera id -> { at, data | promise }

  async function cameraList(force = false) {
    const cfg = config();
    if (!cfg.configured) return [];
    const S = st();
    if (!force && S.list && Date.now() - S.at < LIST_TTL) return S.list;
    if (S.listing) return S.listing;
    S.listing = unifiGet(cfg, '/cameras').then(rows => {
      S.list = (Array.isArray(rows) ? rows : []).map(c => ({
        id: String(c.id), name: c.name || 'Camera', state: c.state || 'UNKNOWN',
        online: String(c.state || '').toUpperCase() === 'CONNECTED',
        model: c.modelKey === 'camera' ? null : c.modelKey || null,
      })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
      S.at = Date.now();
      return S.list;
    }).finally(() => { S.listing = null; });
    return S.listing;
  }

  // Cameras on the page, plus whether it's set up
  route('GET', '/api/cameras', ADMIN, async (req, res, p, me, url) => {
    const cfg = config();
    const out = { configured: cfg.configured, mode: cfg.mode, tz: cfg.tz, site: cfg.site, cameras: [], error: null };
    if (cfg.configured) {
      try { out.cameras = await cameraList(url.searchParams.get('refresh') === '1'); }
      catch (e) { out.error = e.message; out.cameras = st().list || []; }
    }
    send(res, 200, out);
  });

  // One camera's current picture (JPEG). ?id=<camera id>&hq=1 for full resolution.
  route('GET', '/api/cameras/snapshot', ADMIN, async (req, res, p, me, url) => {
    const cfg = config();
    if (!cfg.configured) throw new HttpError(400, 'Cameras are not set up yet');
    const id = String(url.searchParams.get('id') || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(400, 'Bad camera id');
    const cams = await cameraList().catch(() => st().list || []);
    if (!cams.some(c => c.id === id)) throw new HttpError(404, 'No camera with that id');
    const hq = url.searchParams.get('hq') === '1';
    const k = id + (hq ? ':hq' : '');
    let s = snaps.get(k);
    if (!s || Date.now() - s.at > SNAP_TTL) {
      s = { at: Date.now(), data: unifiGet(cfg, `/cameras/${encodeURIComponent(id)}/snapshot`, { binary: true, query: hq ? '?highQuality=true' : '' }) };
      snaps.set(k, s);
      s.data.catch(() => snaps.delete(k));
    }
    let img;
    try { img = await s.data; } catch (e) { throw new HttpError(502, e.message); }
    send(res, 200, img.buf, { 'Content-Type': /^image\//.test(img.type) ? img.type : 'image/jpeg' });
  });

  // This company's recorder connection (the API key is never sent back, only whether one is saved)
  route('GET', '/api/cameras/setup', ADMIN, (req, res) => {
    const sv = saved(), cfg = config();
    send(res, 200, { consoleId: cfg.consoleId || '', host: cfg.host || '', site: sv?.site || '', tz: sv?.tz || '', selfSigned: !!sv?.selfSigned,
      hasKey: !!cfg.key, fromServer: !sv && cfg.configured });
  });
  route('PUT', '/api/cameras/setup', ADMIN, async (req, res) => {
    const b = await readBody(req);
    const clean = (v, n) => String(v ?? '').trim().slice(0, n);
    const consoleId = clean(b.consoleId, 120), host = clean(b.host, 200);
    if (consoleId && !/^[A-Za-z0-9:_-]+$/.test(consoleId)) throw new HttpError(400, 'That console ID has characters a UniFi console ID never has');
    if (host && !/^(https?:\/\/)?[A-Za-z0-9.-]+(:\d+)?\/?$/.test(host)) throw new HttpError(400, 'Recorder address should look like https://192.168.1.1');
    const { saveSettings } = require('./db');
    const out = { unifi_console_id: consoleId, unifi_host: host, unifi_site_name: clean(b.site, 60), unifi_tz: clean(b.tz, 60), unifi_self_signed: b.selfSigned ? '1' : '' };
    if (b.apiKey !== undefined && String(b.apiKey).trim()) out.unifi_api_key = require('./secure').encrypt(String(b.apiKey).trim());
    if (b.clearKey) out.unifi_api_key = '';
    saveSettings(out);
    lists.delete('c');
    send(res, 200, { ok: true });
  });

  return { config, cameraList };
};
module.exports.config = config;
