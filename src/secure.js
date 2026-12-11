// Encryption for sensitive fields (Social Security numbers).
// Key: DATA_ENCRYPTION_KEY env var (64 hex chars), or else a random key generated once and kept in DATA_DIR/.encryption-key.
// IMPORTANT: if the key is lost or changed, stored SSNs can no longer be read.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function loadKey() {
  const env = process.env.DATA_ENCRYPTION_KEY;
  if (env) {
    const b = Buffer.from(env.trim(), /^[0-9a-f]{64}$/i.test(env.trim()) ? 'hex' : 'base64');
    if (b.length === 32) return b;
    console.error('DATA_ENCRYPTION_KEY must be 32 bytes (64 hex characters) — falling back to the key file.');
  }
  const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '.encryption-key');
  if (fs.existsSync(file)) return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
  const key = crypto.randomBytes(32);
  fs.writeFileSync(file, key.toString('hex'), { mode: 0o600 });
  console.log(`Created a new encryption key in ${file}. Back it up — without it, stored SSNs can't be read.`);
  return key;
}
const KEY = loadKey();

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}
function decrypt(blob) {
  const [v, iv, tag, ct] = String(blob).split(':');
  if (v !== 'v1') throw new Error('Unknown encryption format');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt };
