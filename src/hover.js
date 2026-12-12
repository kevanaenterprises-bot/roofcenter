// Hover: the sales rep (or the homeowner) takes about 8 photos of the house with the Hover phone app, Hover builds a 3D
// model, and the roof measurements land on the job's Measurements tab by themselves — squares, pitch, ridges, hips,
// valleys, rakes, eaves, flashing — with the measurement PDF in Documents. From there the material calculator
// (src/materials.js) prices the job.
//
// How it fits together (Hover REST API, developers.hover.to):
//   Connect      each company signs in to its own Hover account (OAuth 2.0: hover.to/oauth/authorize → /oauth/token;
//                access tokens last 2 hours and are refreshed; every refresh returns a new refresh token).
//                The integration's client ID / secret come from the server (HOVER_CLIENT_ID / HOVER_CLIENT_SECRET)
//                or from the company's own Hover integration, typed in on Settings.
//   Send scan    POST /api/v2/capture_requests — Hover texts / emails the rep (or homeowner) a link to scan the house.
//   Webhook      POST /api/v2/webhooks registers <APP_URL>/api/integrations/hover/<company id>?t=<token>. Hover first
//                POSTs a verification code, which is confirmed with PUT /api/v2/webhooks/<code>/verify. Deliveries
//                are signed: Hover-Signature-256 = sha256=HMAC-SHA256(hmac_secret, raw body).
//   Results      job-state-changed-v2 with state "completed" → GET /api/v3/jobs/<id> → each finished model's
//                measurements.json?version=summarized_json and measurements.pdf.
//   Polling      every 10 minutes, scans still waiting are checked too, so nothing is missed if the webhook can't
//                reach the server (testing on a laptop, or Hover retries running out).
const crypto = require('node:crypto');
const secure = require('./secure');
const TENANCY = require('./tenancy');

const BASE = () => (process.env.HOVER_BASE_URL || 'https://hover.to').replace(/\/+$/, '');
const DELIVERABLES = { 2: 'Roof only', 3: 'Complete (roof + siding)', 7: 'Photos only (upgrade later)' };
const DONE = ['completed', 'failed', 'canceled'];

module.exports = function hover({ db, route, send, readBody, readRaw, HttpError, STAFF, ADMIN, loadJob, pushGrid, jobNumber, saveDocument, ROOFING, redirect, push }) {
  db.exec(`CREATE TABLE IF NOT EXISTS hover_scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    capture_request_id TEXT, hover_job_id TEXT, external_id TEXT, deliverable INTEGER,
    state TEXT NOT NULL DEFAULT 'sent',        -- sent | scanning | processing | completed | failed | canceled | error
    capturing_name TEXT, capturing_email TEXT, capturing_phone TEXT, link TEXT,
    imported_models TEXT, measurement_ids TEXT, error TEXT, last_checked TEXT,
    created_by TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), completed_at TEXT);
  CREATE INDEX IF NOT EXISTS idx_hover_scans_job ON hover_scans(job_id);`);
  if (!db.prepare('PRAGMA table_info(hover_scans)').all().some(c => c.name === 'created_by_id')) db.exec('ALTER TABLE hover_scans ADD COLUMN created_by_id INTEGER');

  // ---- per-company settings (tokens and secrets encrypted)
  const getS = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || null;
  const setS = (k, v) => v === null || v === undefined ? db.prepare('DELETE FROM settings WHERE key = ?').run(k)
    : db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  const getSecret = k => { const v = getS(k); if (!v) return null; try { return JSON.parse(secure.decrypt(v)); } catch { return null; } };
  const setSecret = (k, v) => setS(k, v == null ? null : secure.encrypt(JSON.stringify(v)));
  const client = () => {
    const own = getSecret('hover_client');
    if (own?.id && own?.secret) return { id: own.id, secret: own.secret, own: true };
    if (process.env.HOVER_CLIENT_ID && process.env.HOVER_CLIENT_SECRET) return { id: process.env.HOVER_CLIENT_ID, secret: process.env.HOVER_CLIENT_SECRET, own: false };
    return null;
  };
  const appUrl = req => (process.env.APP_URL || process.env.PUBLIC_URL || (req ? `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}` : '')).replace(/\/+$/, '');
  const redirectUri = req => `${appUrl(req)}/api/hover/callback`;
  const userEmail = () => getS('hover_user_email');
  function status() {
    const t = getSecret('hover_tokens'), wh = getSecret('hover_webhook') || {};
    return { configured: !!client(), own_client: !!client()?.own, connected: !!t, user_email: userEmail(), connected_at: getS('hover_connected_at'), connected_by: getS('hover_connected_by'),
      deliverable: Number(getS('hover_deliverable')) || 2, deliverables: DELIVERABLES, webhook: { registered: !!wh.id, verified: !!wh.verified, error: wh.error || null } };
  }

  // ---- OAuth
  async function tokenRequest(params) {
    const c = client(); if (!c) throw new HttpError(400, 'Hover is not set up yet: add the Hover integration\'s client ID and secret.');
    const res = await fetch(`${BASE()}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ client_id: c.id, client_secret: c.secret, ...params }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new HttpError(502, `Hover sign-in failed (${res.status}): ${data.error_description || data.error || 'no token returned'}`);
    const t = { access: data.access_token, refresh: data.refresh_token, expiresAt: Date.now() + (Number(data.expires_in) || 7200) * 1000 };
    setSecret('hover_tokens', t);
    return t;
  }
  const refreshing = new TENANCY.CompanyMap();
  async function accessToken() {
    let t = getSecret('hover_tokens');
    if (!t) throw new HttpError(400, 'Hover is not connected. An admin connects it under Settings → Hover.');
    if (Date.now() < t.expiresAt - 10 * 60e3) return t.access;
    // one refresh at a time: a refresh token works once
    if (!refreshing.get('t')) refreshing.set('t', tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }).finally(() => refreshing.delete('t')));
    try { t = await refreshing.get('t') || getSecret('hover_tokens'); }
    catch (e) { setS('hover_last_error', e.message); throw e; }
    return (t || getSecret('hover_tokens')).access;
  }
  async function api(method, path, body, { raw = false } = {}) {
    const url = /^https?:/.test(path) ? path : `${BASE()}${path}`;
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${await accessToken()}`, Accept: raw ? '*/*' : 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (raw) { if (!res.ok) throw new Error(`Hover ${res.status}`); return Buffer.from(await res.arrayBuffer()); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new HttpError(502, `Hover said ${res.status}: ${data.error || data.errors?.join?.(', ') || data.message || JSON.stringify(data).slice(0, 200)}`);
    return data;
  }
  const withUser = path => `${path}${path.includes('?') ? '&' : '?'}current_user_email=${encodeURIComponent(userEmail() || '')}`;

  const states = new TENANCY.CompanyMap();
  route('GET', '/api/hover/status', STAFF, (req, res) => send(res, 200, { ...status(), redirect_uri: redirectUri(req), webhook_url_base: appUrl(req) }));
  route('POST', '/api/hover/settings', ADMIN, async (req, res) => {
    const b = await readBody(req);
    if ('user_email' in b) { const e = String(b.user_email || '').trim(); if (e && !/^\S+@\S+\.\S+$/.test(e)) throw new HttpError(400, 'That email doesn\'t look right'); setS('hover_user_email', e || null); }
    if ('deliverable' in b) { if (!DELIVERABLES[Number(b.deliverable)]) throw new HttpError(400, 'Pick a scan type'); setS('hover_deliverable', Number(b.deliverable)); }
    if ('client_id' in b || 'client_secret' in b) {
      const id = String(b.client_id || '').trim(), sec = String(b.client_secret || '').trim();
      setSecret('hover_client', id && sec ? { id, secret: sec } : null);
    }
    send(res, 200, status());
  });
  route('GET', '/api/hover/connect', ADMIN, (req, res, p, me) => {
    const c = client();
    if (!c) return redirect(res, '/#/settings?hover=' + encodeURIComponent('Add the Hover client ID and secret first.'));
    if (!userEmail()) return redirect(res, '/#/settings?hover=' + encodeURIComponent('Type the email you log in to Hover with first.'));
    const state = crypto.randomBytes(16).toString('hex');
    states.set(state, { at: Date.now(), by: me.name, redirect: redirectUri(req), base: appUrl(req) });
    for (const [k, v] of states) if (Date.now() - v.at > 15 * 60e3) states.delete(k);
    redirect(res, `${BASE()}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: c.id, redirect_uri: redirectUri(req), state })}`);
  });
  route('GET', '/api/hover/callback', ADMIN, async (req, res, p, me, url) => {
    const sp = url.searchParams, st = states.get(sp.get('state') || '');
    if (sp.get('error')) return redirect(res, '/#/settings?hover=' + encodeURIComponent('Hover connection was canceled.'));
    if (!st) return redirect(res, '/#/settings?hover=' + encodeURIComponent('This Hover sign-in link expired. Click Connect again.'));
    states.delete(sp.get('state'));
    try {
      await tokenRequest({ grant_type: 'authorization_code', code: sp.get('code'), redirect_uri: st.redirect });
      setS('hover_connected_at', new Date().toISOString()); setS('hover_connected_by', st.by);
      await registerWebhook(st.base).catch(e => console.error('[hover webhook]', e.message));
      redirect(res, '/#/settings?hover=connected');
    } catch (e) { redirect(res, '/#/settings?hover=' + encodeURIComponent(e.message)); }
  });
  route('POST', '/api/hover/disconnect', ADMIN, async (req, res) => {
    const wh = getSecret('hover_webhook');
    if (wh?.id) { try { await api('DELETE', withUser(`/api/v2/webhooks/${wh.id}`)); } catch { /* gone already */ } }
    for (const k of ['hover_tokens', 'hover_webhook', 'hover_connected_at', 'hover_connected_by']) setS(k, null);
    send(res, 200, status());
  });

  // ---- webhook
  async function registerWebhook(base) {
    if (!/^https:\/\//.test(base || '') && !process.env.HOVER_BASE_URL) { setSecret('hover_webhook', { error: 'Hover can only send updates to a public https address — scans are checked every 10 minutes instead.' }); return; }
    const token = crypto.randomBytes(18).toString('hex');
    const url = `${base}/api/integrations/hover/${TENANCY.companyId()}?t=${token}`;
    const w = await api('POST', withUser('/api/v2/webhooks'), { webhook: { url, content_type: 'json' } });
    setSecret('hover_webhook', { id: w.id, hmac: w.hmac_secret || null, token, url, verified: false });
  }
  route('POST', '/api/hover/webhook/register', ADMIN, async (req, res) => { await registerWebhook(appUrl(req)); send(res, 200, status()); });
  route('POST', '/api/integrations/hover/:id', null, async (req, res, p, me, url) => {
    const companyId = Number(p.id);
    if (!TENANCY.companyRow(companyId)) throw new HttpError(404, 'Not found');
    const raw = await readRaw(req, 2e6);
    await TENANCY.runAs(companyId, async () => {
      const wh = getSecret('hover_webhook');
      const t = String(url.searchParams.get('t') || '');
      if (!wh?.token || t.length !== wh.token.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(wh.token))) throw new HttpError(401, 'Not authorized');
      const sig = String(req.headers['hover-signature-256'] || '');
      if (wh.hmac && sig) {
        const want = 'sha256=' + crypto.createHmac('sha256', wh.hmac).update(raw).digest('hex');
        if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw new HttpError(401, 'Bad signature');
      }
      let ev; try { ev = JSON.parse(raw.toString('utf8') || '{}'); } catch { throw new HttpError(400, 'Not JSON'); }
      await handleEvent(ev);
    });
    send(res, 200, { ok: true });
  });
  async function handleEvent(ev) {
    const e = ev.event;
    if (e === 'webhook-verification-code') {
      await api('PUT', withUser(`/api/v2/webhooks/${encodeURIComponent(ev.code)}/verify`));
      const wh = getSecret('hover_webhook') || {}; setSecret('hover_webhook', { ...wh, verified: true, error: null });
      return;
    }
    const scan = findScan(ev);
    if (!scan) return; // a scan started in the Hover app, not from Roof Center
    if (ev.job_id && !scan.hover_job_id) db.prepare('UPDATE hover_scans SET hover_job_id = ? WHERE id = ?').run(String(ev.job_id), scan.id);
    const state = String(ev.state || '').toLowerCase();
    if (e === 'capture-request-state-changed') setState(scan.id, /complete|captured|uploaded/.test(state) ? 'processing' : /claim|open|start/.test(state) ? 'scanning' : scan.state);
    if (/^job-state-changed/.test(e) || e === 'model-state-changed') {
      if (state === 'completed' || state === 'complete') await importScan(db.prepare('SELECT * FROM hover_scans WHERE id = ?').get(scan.id));
      else if (state === 'failed') setState(scan.id, 'failed', 'Hover could not build the 3D model from the photos. Send the scan again.');
      else if (['processing', 'uploading', 'working', 'retrieving', 'processing_upload'].includes(state)) setState(scan.id, 'processing');
    }
  }
  function findScan(ev) {
    const q = (col, v) => v != null && v !== '' ? db.prepare(`SELECT * FROM hover_scans WHERE ${col} = ? ORDER BY id DESC LIMIT 1`).get(String(v)) : null;
    return q('capture_request_id', ev.capture_request_id) || q('hover_job_id', ev.job_id) || q('external_id', ev.job_external_identifier);
  }
  function setState(id, state, error = null) {
    db.prepare(`UPDATE hover_scans SET state = ?, error = ?, completed_at = CASE WHEN ? IN ('completed', 'failed') THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE completed_at END WHERE id = ?`).run(state, error, state, id);
    const s = db.prepare('SELECT job_id FROM hover_scans WHERE id = ?').get(id); if (s) pushGrid(s.job_id);
  }

  // ---- send a scan
  route('GET', '/api/jobs/:id/hover', STAFF, (req, res, p, me) => {
    const job = loadJob(Number(p.id), me);
    send(res, 200, { ...status(), scans: db.prepare('SELECT * FROM hover_scans WHERE job_id = ? ORDER BY id DESC').all(job.id) });
  });
  route('POST', '/api/jobs/:id/hover', STAFF, async (req, res, p, me) => {
    const job = loadJob(Number(p.id), me), b = await readBody(req);
    send(res, 201, await sendScan(job, b, me));
  });
  async function sendScan(job, b, me) {
    if (!userEmail() || !getSecret('hover_tokens')) throw new HttpError(400, 'Hover is not set up: an admin connects it under Settings → Hover.');
    const name = String(b.name || '').trim(), email = String(b.email || '').trim(), phone = String(b.phone || '').replace(/[^\d+]/g, '');
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Enter the name and email of whoever will take the photos');
    if (!job.address) throw new HttpError(400, 'The job needs an address first');
    const deliverable = DELIVERABLES[Number(b.deliverable)] ? Number(b.deliverable) : Number(getS('hover_deliverable')) || 2;
    const r = db.prepare('INSERT INTO hover_scans (job_id, deliverable, capturing_name, capturing_email, capturing_phone, created_by, created_by_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(job.id, deliverable, name, email, phone || null, me.name, me.id || null);
    const id = Number(r.lastInsertRowid), ext = `rc-${TENANCY.companyId()}-${job.id}-${id}`;
    try {
      const cr = await api('POST', '/api/v2/capture_requests', {
        current_user_email: userEmail(),
        capture_request: { capturing_user_name: name, capturing_user_email: email, ...(phone ? { capturing_user_phone: phone } : {}),
          job_attributes: { name: `${job.job_no || jobNumber(job.id)} ${job.customer_name || ''}`.trim(), location_line_1: job.address, location_city: job.city || undefined,
            location_region: job.st || undefined, location_postal_code: job.zip || undefined, location_country: 'USA', external_identifier: ext, deliverable_id: deliverable } },
      });
      const c = cr.capture_request || cr;
      db.prepare('UPDATE hover_scans SET capture_request_id = ?, hover_job_id = ?, external_id = ?, link = ? WHERE id = ?')
        .run(c.id != null ? String(c.id) : null, (v => v == null ? null : String(v))(c.pending_job_id ?? c.job_id ?? c.job?.id), ext, c.capture_link || c.link || c.url || null, id);
    } catch (e) {
      db.prepare("UPDATE hover_scans SET state = 'error', error = ?, external_id = ? WHERE id = ?").run(e.message, ext, id);
      throw e;
    }
    pushGrid(job.id);
    return db.prepare('SELECT * FROM hover_scans WHERE id = ?').get(id);
  }

  // ---- the canvassing app: a rep measures the roof of a door they signed up
  const CANVASS = [...STAFF, 'rep'];
  function doorJob(doorId, me) {
    const d = db.prepare('SELECT d.id, d.job_id, j.created_by AS rep_id FROM canvass_doors d LEFT JOIN jobs j ON j.id = d.job_id WHERE d.id = ?').get(Number(doorId));
    if (!d) throw new HttpError(404, 'Door not found');
    if (!d.job_id) throw new HttpError(400, 'Sign them up first — the scan goes on their job');
    if (!STAFF.includes(me.role) && d.rep_id !== me.id) throw new HttpError(403, 'Only the rep who signed them up can measure this roof');
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(d.job_id);
    if (!job) throw new HttpError(404, 'Job not found');
    return job;
  }
  const PUBLIC_SCAN = s => ({ id: s.id, state: s.state, capturing_name: s.capturing_name, link: s.link, created_at: s.created_at, completed_at: s.completed_at, error: s.error });
  route('GET', '/api/canvass/doors/:id/hover', CANVASS, (req, res, p, me) => {
    const job = doorJob(p.id, me), u = db.prepare('SELECT email, phone FROM users WHERE id = ?').get(me.id) || {};
    const m = db.prepare('SELECT source, squares, squares_with_waste, pitch, stories, created_at FROM rf_measurements WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(job.id);
    send(res, 200, { connected: !!(userEmail() && getSecret('hover_tokens')), my_email: u.email || null, my_phone: u.phone || null,
      homeowner: { name: job.customer_name, email: job.customer_email, phone: job.customer_phone }, address: job.address,
      scans: db.prepare('SELECT * FROM hover_scans WHERE job_id = ? ORDER BY id DESC LIMIT 5').all(job.id).map(PUBLIC_SCAN), measurement: m || null });
  });
  route('POST', '/api/canvass/doors/:id/hover', CANVASS, async (req, res, p, me) => {
    const job = doorJob(p.id, me), b = await readBody(req);
    let who;
    if (b.who === 'homeowner') {
      if (!job.customer_email) throw new HttpError(400, "The homeowner has no email on the job, so Hover can't send them the link. Scan it yourself, or ask the office to add their email.");
      who = { name: job.customer_name, email: job.customer_email, phone: job.customer_phone };
    } else {
      const u = db.prepare('SELECT name, email, phone FROM users WHERE id = ?').get(me.id) || {};
      if (!u.email) throw new HttpError(400, 'Your login has no email, and Hover needs one to send you the link. Ask the office to add your email on the Users page.');
      who = { name: u.name || me.name, email: u.email, phone: b.phone || u.phone };
    }
    send(res, 201, PUBLIC_SCAN(await sendScan(job, who, me)));
  });
  route('POST', '/api/canvass/hover/:id/check', CANVASS, async (req, res, p, me) => {
    const s = db.prepare('SELECT * FROM hover_scans WHERE id = ?').get(Number(p.id));
    if (!s) throw new HttpError(404, 'Not found');
    const d = db.prepare('SELECT id FROM canvass_doors WHERE job_id = ? LIMIT 1').get(s.job_id);
    if (!d) throw new HttpError(404, 'Not found');
    doorJob(d.id, me);
    await checkScan(s);
    send(res, 200, PUBLIC_SCAN(db.prepare('SELECT * FROM hover_scans WHERE id = ?').get(s.id)));
  });

  route('POST', '/api/hover/scans/:id/check', STAFF, async (req, res, p, me) => {
    const s = db.prepare('SELECT * FROM hover_scans WHERE id = ?').get(Number(p.id));
    if (!s) throw new HttpError(404, 'Not found');
    loadJob(s.job_id, me);
    await checkScan(s);
    send(res, 200, db.prepare('SELECT * FROM hover_scans WHERE id = ?').get(s.id));
  });

  // ---- pull a finished scan in
  async function checkScan(s) {
    db.prepare("UPDATE hover_scans SET last_checked = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(s.id);
    if (!s.hover_job_id && s.capture_request_id) {
      const cr = await api('GET', withUser(`/api/v2/capture_requests/${s.capture_request_id}`)).catch(() => null);
      const c = cr?.capture_request || cr || {};
      const jid = c.pending_job_id ?? c.job_id ?? c.job?.id;
      if (jid) { db.prepare('UPDATE hover_scans SET hover_job_id = ? WHERE id = ?').run(String(jid), s.id); s.hover_job_id = String(jid); }
      if (c.state && /complete|captured|uploaded/i.test(c.state) && s.state === 'sent') setState(s.id, 'processing');
    }
    if (!s.hover_job_id) return;
    const j = await api('GET', withUser(`/api/v3/jobs/${s.hover_job_id}`));
    const job = j.job || j;
    const st = String(job.reconstruction_state || job.state || '').toLowerCase();
    if (st === 'completed' || (job.models || []).some(m => /^complete/.test(String(m.state)))) await importScan(s, job);
    else if (st === 'failed') setState(s.id, 'failed', 'Hover could not build the 3D model from the photos. Send the scan again.');
    else if (st && s.state === 'sent') setState(s.id, 'processing');
  }
  async function importScan(s, job) {
    if (!job) { const j = await api('GET', withUser(`/api/v3/jobs/${s.hover_job_id}`)); job = j.job || j; }
    const done = JSON.parse(s.imported_models || '[]'), mids = JSON.parse(s.measurement_ids || '[]');
    const models = (job.models || []).filter(m => /^complete/.test(String(m.state)) && !done.includes(m.id));
    for (const m of models) {
      const art = m.artifacts?.measurements || {};
      const jsonUrl = art.summarized_json || (art.json ? art.json + (art.json.includes('?') ? '&' : '?') + 'version=summarized_json' : `/api/v3/models/${m.id}/artifacts/measurements.json?version=summarized_json`);
      const data = await api('GET', withUser(jsonUrl));
      const meas = fromHoverJson(data);
      const body = { ...meas, source: 'Hover', report_no: String(job.id || s.hover_job_id), notes: (job.models.length > 1 ? `Structure: ${m.name || m.id}. ` : '') + `Hover job ${job.id || s.hover_job_id}`,
        hover_url: job.web_url || job.url || null };
      const mid = ROOFING.add('measurements', s.job_id, body, `Hover (${s.capturing_name || 'scan'})`);
      mids.push(mid); done.push(m.id);
      if (art.pdf) {
        try { const pdf = await api('GET', withUser(art.pdf), null, { raw: true }); await saveDocument(s.job_id, pdf, `Hover measurements ${m.name || m.id}.pdf`, { kind: 'measurement', note: `Hover — ${meas.squares ?? '?'} squares${meas.pitch ? ', ' + meas.pitch : ''}`, source: 'hover', by: 'Hover' }); }
        catch (e) { console.error('[hover pdf]', e.message); }
      }
    }
    db.prepare('UPDATE hover_scans SET imported_models = ?, measurement_ids = ? WHERE id = ?').run(JSON.stringify(done), JSON.stringify(mids), s.id);
    if (done.length && s.state !== 'completed') {
      setState(s.id, 'completed');
      // tell whoever sent it (the rep, from the canvassing app) that the roof is measured
      const m = mids.length ? db.prepare('SELECT squares, pitch FROM rf_measurements WHERE id = ?').get(mids[mids.length - 1]) : null;
      const j = db.prepare('SELECT job_no, address, customer_name FROM jobs WHERE id = ?').get(s.job_id);
      const sender = s.created_by_id && db.prepare('SELECT id, role FROM users WHERE id = ? AND active = 1').get(s.created_by_id);
      if (push && sender && j) push.notify([sender.id], { title: `Roof measured: ${j.address || j.customer_name}`,
        body: `${m?.squares ?? '?'} squares${m?.pitch ? ', ' + m.pitch + ' pitch' : ''} — job ${j.job_no || jobNumber(s.job_id)}`,
        url: sender.role === 'rep' ? '/canvass#/me' : `/#/jobs/${s.job_id}`, tag: 'hover-' + s.id }).catch(() => {});
    }
    pushGrid(s.job_id);
  }

  // ---- background check (scans from the last 30 days still waiting)
  async function pollAll() {
    await TENANCY.forEachCompany(async () => {
      if (!getSecret('hover_tokens')) return;
      const open = db.prepare(`SELECT * FROM hover_scans WHERE state NOT IN ('completed', 'failed', 'canceled', 'error') AND created_at > ? ORDER BY id LIMIT 50`).all(new Date(Date.now() - 30 * 864e5).toISOString());
      for (const s of open) { try { await checkScan(s); } catch (e) { db.prepare('UPDATE hover_scans SET error = ? WHERE id = ?').run(String(e.message).slice(0, 300), s.id); } }
    });
  }
  function start() { setInterval(() => pollAll().catch(e => console.error('[hover poll]', e.message)), 10 * 60e3); }

  return { status, start, pollAll, handleEvent };
};

// Hover's summarized measurements JSON → a Roof Center measurement. Written to tolerate the field shapes Hover uses
// ({ area, total, length } objects, plain numbers, "ridges_hips" or separate ridges / hips, "gutters_eaves" or eaves).
function fromHoverJson(j) {
  const roof = j?.roof || j?.measurements?.roof || j || {};
  const val = (o, k = 'length') => o == null ? null : typeof o === 'number' ? o : typeof o === 'string' ? Number(o) || null : o[k] ?? null;
  const pick = (...keys) => { for (const k of keys) { const v = val(roof[k]); if (v != null) return Math.round(v * 100) / 100; } return null; };
  const pitches = Array.isArray(roof.pitch) ? roof.pitch : [];
  const top = pitches.slice().sort((a, b) => (b.area || 0) - (a.area || 0))[0];
  const pitchArea = pitches.reduce((s, x) => s + (Number(x.area) || 0), 0);
  const area = val(roof.roof_facets, 'area') ?? roof.area ?? roof.total_area ?? roof.waste_factor?.area?.zero ?? (pitchArea || null);
  const out = {
    total_area: area != null ? Math.round(area) : null,
    squares: area != null ? Math.round(area) / 100 : null,
    facets: val(roof.roof_facets, 'total') ?? roof.facets ?? null,
    pitch: top?.roof_pitch ? String(top.roof_pitch).replace(/\s/g, '') : (typeof roof.pitch === 'string' ? roof.pitch : null),
    ridges: pick('ridges'), hips: pick('hips'),
    ridges_hips: pick('ridges_hips', 'hips_ridges'),
    valleys: pick('valleys'), rakes: pick('rakes'), eaves: pick('gutters_eaves', 'eaves', 'eaves_starter'),
    flashing: pick('flashing'), step_flashing: pick('step_flashing'),
    penetrations: val(roof.penetrations, 'total') ?? (typeof roof.penetrations === 'number' ? roof.penetrations : null),
  };
  if (out.ridges_hips == null && (out.ridges != null || out.hips != null)) out.ridges_hips = Math.round(((out.ridges || 0) + (out.hips || 0)) * 100) / 100;
  return out;
}
module.exports.fromHoverJson = fromHoverJson;
module.exports.DELIVERABLES = DELIVERABLES;
