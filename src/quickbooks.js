// QuickBooks Online connection (OAuth 2.0) and invoice creation.
// Setup: create an app at developer.intuit.com, then set QB_CLIENT_ID, QB_CLIENT_SECRET and
// QB_ENVIRONMENT (sandbox | production) in Railway, and add <APP_URL>/api/qb/callback as a Redirect URI.
const crypto = require('node:crypto');
const { db } = require('./db');
const secure = require('./secure');

const ENV = () => (process.env.QB_ENVIRONMENT || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox';
const AUTH_URL = () => process.env.QB_AUTH_URL || 'https://appcenter.intuit.com/connect/oauth2';
const TOKEN_URL = () => process.env.QB_TOKEN_URL || 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const REVOKE_URL = () => process.env.QB_REVOKE_URL || 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
const API_BASE = () => process.env.QB_API_BASE || (ENV() === 'production' ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com');
const APP_BASE = () => ENV() === 'production' ? 'https://app.qbo.intuit.com' : 'https://app.sandbox.qbo.intuit.com';
const MINOR = 75; // Intuit's minimum supported API version since Aug 2025
const configured = () => !!(process.env.QB_CLIENT_ID && process.env.QB_CLIENT_SECRET);

const getS = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || null;
const setS = (k, v) => v === null ? db.prepare('DELETE FROM settings WHERE key = ?').run(k)
  : db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);

function tokens() { const enc = getS('qb_tokens'); if (!enc) return null; try { return JSON.parse(secure.decrypt(enc)); } catch { return null; } }
function saveTokens(t) { setS('qb_tokens', t ? secure.encrypt(JSON.stringify(t)) : null); }

function redirectUri(req) {
  const base = (process.env.APP_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`).replace(/\/+$/, '');
  return `${base}/api/qb/callback`;
}
function status() {
  const t = tokens();
  return { configured: configured(), environment: ENV(), connected: !!(t && getS('qb_realm')), company: getS('qb_company'), connectedAt: getS('qb_connected_at'), connectedBy: getS('qb_connected_by') };
}

// One-time state values protect the connect flow
const states = new (require('./tenancy').CompanyMap)();
function connectUrl(req, userName) {
  if (!configured()) throw new Error('QuickBooks is not set up on the server yet (QB_CLIENT_ID / QB_CLIENT_SECRET).');
  const state = crypto.randomBytes(16).toString('hex');
  states.set(state, { at: Date.now(), userName, redirect: redirectUri(req) });
  for (const [k, v] of states) if (Date.now() - v.at > 15 * 60e3) states.delete(k);
  const q = new URLSearchParams({ client_id: process.env.QB_CLIENT_ID, response_type: 'code', scope: 'com.intuit.quickbooks.accounting', redirect_uri: redirectUri(req), state });
  return `${AUTH_URL()}?${q}`;
}
const basicAuth = () => 'Basic ' + Buffer.from(`${process.env.QB_CLIENT_ID}:${process.env.QB_CLIENT_SECRET}`).toString('base64');
async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL(), { method: 'POST', headers: { Authorization: basicAuth(), Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`QuickBooks sign-in failed (${res.status}): ${data.error_description || data.error || 'unknown error'}`);
  return { access: data.access_token, refresh: data.refresh_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
}
async function finishConnect({ code, state, realmId }) {
  const st = states.get(state);
  if (!st) throw new Error('This QuickBooks sign-in link expired. Click Connect to QuickBooks again.');
  states.delete(state);
  if (!code || !realmId) throw new Error('QuickBooks did not send back a company. Please try again.');
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: st.redirect });
  saveTokens(t); setS('qb_realm', realmId); setS('qb_connected_at', new Date().toISOString()); setS('qb_connected_by', st.userName);
  try { const info = await api('GET', `/companyinfo/${realmId}`); setS('qb_company', info.CompanyInfo?.CompanyName || null); } catch { setS('qb_company', null); }
  return status();
}
async function disconnect() {
  const t = tokens();
  if (t && configured()) await fetch(REVOKE_URL(), { method: 'POST', headers: { Authorization: basicAuth(), Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t.refresh }) }).catch(() => {});
  saveTokens(null); for (const k of ['qb_realm', 'qb_company', 'qb_connected_at', 'qb_connected_by']) setS(k, null);
}

const refreshing = new (require('./tenancy').CompanyMap)(); // one token refresh at a time, per company
async function accessToken() {
  const t = tokens();
  if (!t) throw new Error('QuickBooks is not connected.');
  if (Date.now() < t.expiresAt - 60e3) return t.access;
  // refresh tokens rotate — always keep the newest one
  if (!refreshing.get('r')) refreshing.set('r', tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }).then(n => { saveTokens(n); return n; }).finally(() => { refreshing.delete('r'); }));
  try { return (await refreshing.get('r')).access; }
  catch (e) { throw new Error('QuickBooks connection expired — an admin needs to click Connect to QuickBooks again. (' + e.message + ')'); }
}
async function api(method, path, body) {
  const realm = getS('qb_realm');
  if (!realm) throw new Error('QuickBooks is not connected.');
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API_BASE()}/v3/company/${realm}${path}${sep}minorversion=${MINOR}`;
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${await accessToken()}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = data.Fault?.Error?.[0];
    throw new Error(`QuickBooks: ${err ? `${err.Message}${err.Detail ? ' — ' + err.Detail : ''}` : `error ${res.status}`}`);
  }
  return data;
}
const q = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function query(sql) { return (await api('GET', `/query?query=${encodeURIComponent(sql)}`)).QueryResponse || {}; }

async function findOrCreateCustomer(c) {
  const name = c.displayName.slice(0, 100);
  const found = (await query(`select * from Customer where DisplayName = '${q(name)}'`)).Customer;
  if (found && found.length) return found[0];
  const body = { DisplayName: name };
  if (c.company) body.CompanyName = c.company.slice(0, 100);
  if (c.first) body.GivenName = c.first.slice(0, 100);
  if (c.last) body.FamilyName = c.last.slice(0, 100);
  if (c.phone) body.PrimaryPhone = { FreeFormNumber: c.phone };
  if (c.email) body.PrimaryEmailAddr = { Address: c.email };
  if (c.address) body.BillAddr = { Line1: c.address, City: c.city || undefined, CountrySubDivisionCode: c.st || undefined, PostalCode: c.zip || undefined };
  return (await api('POST', '/customer', body)).Customer;
}
const incomeAccounts = new (require('./tenancy').CompanyMap)(); // QuickBooks income account id, per company
async function findOrCreateItem(name) {
  const found = (await query(`select * from Item where Name = '${q(name)}'`)).Item;
  if (found && found.length) return found[0];
  if (!incomeAccounts.get('id')) {
    const accts = (await query("select * from Account where AccountType = 'Income' and Active = true")).Account || [];
    const pick = accts.find(a => /service|sales/i.test(a.Name)) || accts[0];
    if (!pick) throw new Error('QuickBooks has no income account to put this item under. Add one in QuickBooks first.');
    incomeAccounts.set('id', pick.Id);
  }
  return (await api('POST', '/item', { Name: name, Type: 'Service', IncomeAccountRef: { value: incomeAccounts.get('id') } })).Item;
}
async function createInvoice({ customer, lines, docNumber, txnDate, memo, privateNote, billEmail }) {
  const cust = await findOrCreateCustomer(customer);
  const Line = [];
  for (const l of lines) {
    const item = await findOrCreateItem(l.item);
    const amount = Math.round(l.qty * l.rate * 100) / 100;
    Line.push({ DetailType: 'SalesItemLineDetail', Amount: amount, Description: l.description || undefined, SalesItemLineDetail: { ItemRef: { value: item.Id, name: item.Name }, Qty: l.qty, UnitPrice: l.rate } });
  }
  const body = { CustomerRef: { value: cust.Id }, Line, TxnDate: txnDate || undefined, PrivateNote: privateNote ? privateNote.slice(0, 4000) : undefined, CustomerMemo: memo ? { value: memo.slice(0, 1000) } : undefined };
  if (docNumber) body.DocNumber = String(docNumber).slice(0, 21);
  if (billEmail) body.BillEmail = { Address: billEmail };
  const inv = (await api('POST', '/invoice', body)).Invoice;
  return { id: inv.Id, docNumber: inv.DocNumber, total: inv.TotalAmt, customer: cust.DisplayName, url: `${APP_BASE()}/app/invoice?txnId=${inv.Id}` };
}
const invoiceUrl = id => `${APP_BASE()}/app/invoice?txnId=${id}`;

module.exports = { status, connectUrl, finishConnect, disconnect, createInvoice, invoiceUrl, redirectUri, configured };
