// File storage for inspection photos, signatures and PDFs.
// Uses Supabase Storage when SUPABASE_URL + SUPABASE_SERVICE_KEY are set (private bucket),
// otherwise saves files on the server's disk under DATA_DIR/files (fine for testing).
const fs = require('node:fs');
const path = require('node:path');

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || 'roofcenter';
const LOCAL_DIR = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'files');

// Every company's files live under their own folder: c<company id>/<key>. The keys saved in the database stay
// as they were (without the folder); the folder is added here, from the company the request belongs to.
const tenancy = require('./tenancy');
function scoped(key) {
  const co = tenancy.companyId();
  if (co == null) throw new Error('No company selected for this file');
  return `c${co}/${key}`;
}

const mode = () => (SB_URL && SB_KEY ? 'supabase' : 'local');

function sbHeaders(extra = {}) {
  const h = { apikey: SB_KEY, ...extra };
  // Legacy service_role keys are JWTs and also go in Authorization; new sb_secret_ keys go in apikey only.
  if (SB_KEY.startsWith('eyJ')) h.Authorization = `Bearer ${SB_KEY}`;
  return h;
}
const encodeKey = key => key.split('/').map(encodeURIComponent).join('/');

function safeLocalPath(key) {
  const p = path.normalize(path.join(LOCAL_DIR, key));
  if (!p.startsWith(LOCAL_DIR + path.sep)) throw new Error('Bad file key');
  return p;
}

async function init() {
  if (mode() === 'local') { fs.mkdirSync(LOCAL_DIR, { recursive: true }); return; }
  // Create the private bucket if it doesn't exist yet
  const res = await fetch(`${SB_URL}/storage/v1/bucket`, {
    method: 'POST', headers: sbHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (!/already exists|Duplicate|409/i.test(body + res.status)) console.error(`[storage] could not create bucket "${BUCKET}": ${res.status} ${body}`);
  }
}

async function put(key, buffer, contentType) {
  const given = key; key = scoped(key);
  if (mode() === 'local') {
    const p = safeLocalPath(key);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, buffer);
    return given;
  }
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}/${encodeKey(key)}`, {
        method: 'POST', headers: sbHeaders({ 'Content-Type': contentType, 'x-upsert': 'true' }), body: buffer,
      });
      if (res.ok) return given;
      lastErr = new Error(`Supabase upload failed (${res.status}): ${await res.text()}`);
      if (res.status < 500) break;
    } catch (e) { lastErr = e; }
    await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
  }
  throw lastErr;
}

async function get(key) {
  key = scoped(key);
  if (mode() === 'local') return fs.readFileSync(safeLocalPath(key));
  const res = await fetch(`${SB_URL}/storage/v1/object/authenticated/${BUCKET}/${encodeKey(key)}`, { headers: sbHeaders() });
  if (!res.ok) throw new Error(`Supabase download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

async function remove(key) {
  key = scoped(key);
  if (mode() === 'local') { try { fs.unlinkSync(safeLocalPath(key)); } catch {} return; }
  await fetch(`${SB_URL}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE', headers: sbHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: [key] }),
  }).catch(() => {});
}

module.exports = { init, put, get, remove, mode, BUCKET };
