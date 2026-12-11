// Security cameras: live snapshots from the shop's UniFi Protect recorder, shown on the Cameras page (admins).
// Talks to UniFi Protect's official Integration API with an API key. Two ways to reach the recorder:
//   Cloud (for Railway): UNIFI_CONSOLE_ID -> https://api.ui.com/v1/connector/consoles/<id>, key from unifi.ui.com → API
//   Local (app runs on the shop network): UNIFI_HOST, e.g. https://192.168.1.1, key from the console's Integrations page
// The browser never talks to UniFi: every image goes through this server, which checks the login first,
// and the API key stays on the server.
const https = require('node:https');

const CLOUD_BASE = 'https://api.ui.com/v1/connector/consoles/';
const LIST_TTL = 60 * 1000;   // camera list cache
const SNAP_TTL = 1500;        // one snapshot per camera every 1.5 s at most, however many people are watching
const TIMEOUT = 12 * 1000;
const MAX_IMAGE = 8e6;

function config() {
  const key = String(process.env.UNIFI_API_KEY || '').trim();
  const consoleId = String(process.env.UNIFI_CONSOLE_ID || '').trim();
  const host = String(process.env.UNIFI_HOST || '').trim().replace(/\/+$/, '');
  const mode = consoleId ? 'cloud' : host ? 'local' : null;
  const base = consoleId ? (/^[A-Za-z0-9:_-]+$/.test(consoleId) ? CLOUD_BASE + consoleId : null) : host ? (/^https?:\/\//i.test(host) ? host : 'https://' + host) : null;
  return {
    key, mode, configured: !!(key && base),
    base: base && base + '/proxy/protect/integration/v1',
    // Only for a local recorder with its factory self-signed certificate. Never applies to the cloud route.
    selfSigned: mode === 'local' && process.env.UNIFI_ALLOW_SELF_SIGNED === '1',
    tz: process.env.UNIFI_TZ || 'America/Chicago',
    site: process.env.UNIFI_SITE_NAME || 'Dallas shop',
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
    req.on('error', e => reject(new Error(/self[- ]signed|unable to verify/i.test(e.message) ? 'The recorder uses a self-signed certificate. Set UNIFI_ALLOW_SELF_SIGNED=1 (local recorder only).' : /ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT/.test(e.code || e.message) ? `Can't reach the camera recorder (${e.code || e.message})` : e.message)));
    req.end();
  });
}
function friendlyError(status, buf) {
  let detail = ''; try { const j = JSON.parse(buf.toString()); detail = j.message || j.error || ''; } catch {}
  if (status === 401 || status === 403) return 'UniFi turned down the API key. Check UNIFI_API_KEY (and UNIFI_CONSOLE_ID for the cloud route).';
  if (status === 404) return 'UniFi could not find that console or camera. Check UNIFI_CONSOLE_ID, and that Protect is running on it.';
  if (status === 429) return 'UniFi says too many requests. Try a slower refresh.';
  if (status >= 500) return `The camera recorder had a problem (${status})${detail ? ': ' + detail : ''}. Is it online?`;
  return `UniFi error ${status}${detail ? ': ' + detail : ''}`;
}

module.exports = function cameras({ route, send, HttpError, ADMIN }) {
  let list = null, listAt = 0, listErr = null, listing = null;
  const snaps = new (require('./tenancy').CompanyMap)(); // camera id -> { at, data | promise }

  async function cameraList(force = false) {
    const cfg = config();
    if (!cfg.configured) return [];
    if (!force && list && Date.now() - listAt < LIST_TTL) return list;
    if (listing) return listing;
    listing = unifiGet(cfg, '/cameras').then(rows => {
      list = (Array.isArray(rows) ? rows : []).map(c => ({
        id: String(c.id), name: c.name || 'Camera', state: c.state || 'UNKNOWN',
        online: String(c.state || '').toUpperCase() === 'CONNECTED',
        model: c.modelKey === 'camera' ? null : c.modelKey || null,
      })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
      listAt = Date.now(); listErr = null;
      return list;
    }).catch(e => { listErr = e.message; throw e; }).finally(() => { listing = null; });
    return listing;
  }

  // Cameras on the page, plus whether it's set up
  route('GET', '/api/cameras', ADMIN, async (req, res, p, me, url) => {
    const cfg = config();
    const out = { configured: cfg.configured, mode: cfg.mode, tz: cfg.tz, site: cfg.site, cameras: [], error: null };
    if (cfg.configured) {
      try { out.cameras = await cameraList(url.searchParams.get('refresh') === '1'); }
      catch (e) { out.error = e.message; out.cameras = list || []; }
    }
    send(res, 200, out);
  });

  // One camera's current picture (JPEG). ?id=<camera id>&hq=1 for full resolution.
  route('GET', '/api/cameras/snapshot', ADMIN, async (req, res, p, me, url) => {
    const cfg = config();
    if (!cfg.configured) throw new HttpError(400, 'Cameras are not set up yet');
    const id = String(url.searchParams.get('id') || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(400, 'Bad camera id');
    const cams = await cameraList().catch(() => list || []);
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

  return { config, cameraList };
};
module.exports.config = config;
