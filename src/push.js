// Phone/desktop notifications that arrive even when the app is closed (the Web Push standard).
// Implements VAPID (RFC 8292) and aes128gcm message encryption (RFC 8291) with Node's built-in crypto —
// no extra packages. Keys are created once and kept in the database.
const crypto = require('node:crypto');
const { db } = require('./db');
const secure = require('./secure');

const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

db.exec(`CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_ok TEXT
)`);

// ---- VAPID keys (identify this server to Apple/Google/Mozilla push services) ----
// One key pair for the whole service (every company), kept in the platform database
function vapidKeys() {
  const { platform } = require('./tenancy');
  const row = platform.prepare("SELECT value FROM platform_settings WHERE key = 'vapid_keys'").get();
  if (row) return JSON.parse(secure.decrypt(row.value));
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const keys = { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
  platform.prepare("INSERT INTO platform_settings (key, value) VALUES ('vapid_keys', ?)").run(secure.encrypt(JSON.stringify(keys)));
  return keys;
}
const KEYS = vapidKeys();
const signingKey = (() => {
  const pub = unb64u(KEYS.publicKey);
  return crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: KEYS.privateKey }, format: 'jwk' });
})();
function vapidHeader(endpoint) {
  const aud = new URL(endpoint).origin;
  const fromEmail = (process.env.EMAIL_FROM || '').match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  const subject = process.env.VAPID_SUBJECT || (fromEmail ? 'mailto:' + fromEmail[0] : /^https:\/\//.test(process.env.APP_URL || '') ? process.env.APP_URL : 'mailto:admin@thedentcenter.com');
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), { key: signingKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${payload}.${b64u(sig)}, k=${KEYS.publicKey}`;
}

// ---- aes128gcm payload encryption (RFC 8291) ----
function encrypt(payload, p256dh, authSecret) {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, keyInfo, 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

async function sendOne(sub, message) {
  const body = encrypt(JSON.stringify(message), sub.p256dh, sub.auth);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: vapidHeader(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: message.urgent ? 'high' : 'normal' },
    body,
  });
  if (res.status === 404 || res.status === 410) { db.prepare('DELETE FROM push_subs WHERE id = ?').run(sub.id); return false; } // phone unsubscribed
  if (!res.ok) throw new Error(`push service ${res.status}: ${(await res.text()).slice(0, 200)}`);
  db.prepare("UPDATE push_subs SET last_ok = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(sub.id);
  return true;
}
// message: { title, body, url, tag, urgent }
async function notify(userIds, message) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return 0;
  const subs = db.prepare(`SELECT * FROM push_subs WHERE user_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  let sent = 0;
  await Promise.all(subs.map(s => sendOne(s, message).then(ok => { if (ok) sent++; }).catch(e => console.error('[push]', e.message))));
  return sent;
}
function subscribe(userId, sub, device) {
  if (!sub || !/^https:\/\//.test(sub.endpoint || '') || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error('Invalid notification subscription');
  db.prepare(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device`).run(userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, device || null);
}
const unsubscribe = endpoint => db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(String(endpoint || ''));
const devicesFor = userId => db.prepare('SELECT id, device, created_at, last_ok FROM push_subs WHERE user_id = ?').all(userId);

module.exports = { publicKey: KEYS.publicKey, notify, subscribe, unsubscribe, devicesFor, encrypt, _b64u: b64u, _unb64u: unb64u };
