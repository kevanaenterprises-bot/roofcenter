// Direct line to the company's Google Sheet through the Google Sheets API, as a Google Cloud service account.
// Dent Center reads and writes the sheet itself, so this logic lives here (and ships with a git push) instead of
// in the Apps Script that has to be pasted into the sheet by hand.
//
// Set up (once): Google Cloud → a service account with the Sheets API on → a JSON key. Share the sheet with the
// service account's email as an Editor. Then on Railway:
//   GOOGLE_SA_KEY = the whole JSON key file (or the same JSON, base64-encoded)
//   GSHEET_ID     = the long id in the sheet's link: docs.google.com/spreadsheets/d/<GSHEET_ID>/edit
// No npm packages: the sign-in is a JWT signed with node:crypto.
const crypto = require('node:crypto');

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const API = 'https://sheets.googleapis.com/v4/spreadsheets/';

function readKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let k;
  try { k = JSON.parse(s.startsWith('{') ? s : Buffer.from(s, 'base64').toString('utf8')); } catch { throw new Error('GOOGLE_SA_KEY is not the JSON key file (or that JSON in base64)'); }
  if (!k.client_email || !k.private_key) throw new Error('GOOGLE_SA_KEY is missing client_email or private_key');
  return { email: k.client_email, key: k.private_key.replace(/\\n/g, '\n'), tokenUri: k.token_uri || 'https://oauth2.googleapis.com/token' };
}
const b64url = x => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');

// A1 notation for a tab name: 'NOV 26'!A1:Z9 (quotes doubled inside)
const q = tab => `'${String(tab).replace(/'/g, "''")}'`;
function colLetter(n) { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }

/**
 * @param {object} o
 * @param {string} [o.key]     service account JSON (defaults to process.env.GOOGLE_SA_KEY)
 * @param {string} [o.sheetId] spreadsheet id (defaults to process.env.GSHEET_ID)
 * @param {Function} [o.fetch] for tests
 */
// A sheet date serial number (UNFORMATTED_VALUE) -> 'YYYY-MM-DD'
const serialDate = n => (typeof n === 'number' && n > 20000 && n < 80000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10) : null);

module.exports = function sheetsApi(o = {}) {
  const fetchFn = o.fetch || fetch;
  const keyRaw = () => (o.key !== undefined ? o.key : process.env.GOOGLE_SA_KEY);
  const sheetId = () => (o.sheetId !== undefined ? o.sheetId : process.env.GSHEET_ID) || '';
  const configured = () => !!(keyRaw() && sheetId());
  let token = null, tokenUntil = 0, tabCache = null, tabCacheAt = 0;

  async function accessToken() {
    if (token && Date.now() < tokenUntil - 60000) return token;
    const k = readKey(keyRaw());
    if (!k) throw new Error('GOOGLE_SA_KEY is not set');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = b64url({ alg: 'RS256', typ: 'JWT' }) + '.' + b64url({ iss: k.email, scope: SCOPE, aud: k.tokenUri, iat: now, exp: now + 3600 });
    const jwt = unsigned + '.' + crypto.sign('RSA-SHA256', Buffer.from(unsigned), k.key).toString('base64url');
    const res = await fetchFn(k.tokenUri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString(), signal: AbortSignal.timeout(30000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(`Google sign-in failed (${res.status}): ${data.error_description || data.error || 'no token'}`);
    token = data.access_token; tokenUntil = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    return token;
  }

  async function call(method, path, body) {
    const res = await fetchFn(API + encodeURIComponent(sheetId()) + path, { method, signal: AbortSignal.timeout(60000),
      headers: { Authorization: 'Bearer ' + await accessToken(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error?.message || `HTTP ${res.status}`;
      if (res.status === 403) throw new Error(`Google Sheets refused (${msg}). Is the sheet shared with the service account's email as an Editor?`);
      throw new Error(`Google Sheets: ${msg}`);
    }
    return data;
  }

  // Tabs: [{ id, title }] (cached for a minute; the move code refreshes it when a tab isn't found)
  async function tabs(fresh) {
    if (!fresh && tabCache && Date.now() - tabCacheAt < 60000) return tabCache;
    const d = await call('GET', '?fields=sheets.properties(sheetId,title)');
    tabCache = (d.sheets || []).map(s => ({ id: s.properties.sheetId, title: s.properties.title })); tabCacheAt = Date.now();
    return tabCache;
  }
  // Every cell of a tab as shown (render 'FORMATTED_VALUE') or with formulas ('FORMULA'). Rows are ragged.
  // render 'UNFORMATTED_VALUE' gives dates as serial day numbers (days since 1899-12-30), see serialDate()
  async function values(tab, render = 'FORMATTED_VALUE') {
    const dt = render === 'UNFORMATTED_VALUE' ? '&dateTimeRenderOption=SERIAL_NUMBER' : '';
    const d = await call('GET', `/values/${encodeURIComponent(q(tab))}?valueRenderOption=${render}${dt}&majorDimension=ROWS`);
    return d.values || [];
  }
  // Many single cells at once: [{ tab, row, col (1-based), value }]. input 'RAW' keeps text as typed ("1/2" stays 1/2);
  // 'USER_ENTERED' reads it the way a person typing would (12/8 becomes a date).
  async function writeCells(cells, input = 'USER_ENTERED') {
    if (!cells.length) return;
    const data = cells.map(c => ({ range: `${q(c.tab)}!${colLetter(c.col)}${c.row}`, values: [[c.value == null ? '' : c.value]] }));
    await call('POST', '/values:batchUpdate', { valueInputOption: input, data });
  }
  // One row, starting at column A, typed in as if by a person (dates and numbers are understood, formulas work)
  async function writeRow(tab, row, cells) {
    const range = `${q(tab)}!A${row}:${colLetter(Math.max(1, cells.length))}${row}`;
    await call('PUT', `/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, { range, majorDimension: 'ROWS', values: [cells] });
  }
  async function deleteRow(tab, row) {
    const t = (await tabs()).find(x => x.title === tab) || (await tabs(true)).find(x => x.title === tab);
    if (!t) throw new Error(`No tab called ${tab}`);
    await call('POST', ':batchUpdate', { requests: [{ deleteDimension: { range: { sheetId: t.id, dimension: 'ROWS', startIndex: row - 1, endIndex: row } } }] });
  }

  // Spreadsheet metadata (fields like 'sheets(properties(sheetId,title),protectedRanges)') and raw batchUpdate requests
  const meta = fields => call('GET', '?fields=' + encodeURIComponent(fields));
  const batch = requests => (requests.length ? call('POST', ':batchUpdate', { requests }) : null);
  const email = () => readKey(keyRaw())?.email || '';

  return { configured, accessToken, tabs, values, writeRow, writeCells, deleteRow, meta, batch, email, _test: { readKey, colLetter, q } };
};
module.exports.serialDate = serialDate;
module.exports.colLetter = colLetter;
