// A stand-in for Hover's API (OAuth, webhooks, capture requests, jobs, measurements), for tests and local trials:
//   node test/fake-hover.js 4999   → then start Roof Center with HOVER_BASE_URL=http://localhost:4999 HOVER_CLIENT_ID=cid HOVER_CLIENT_SECRET=csecret
// POST /_finish on it marks the scan done and sends the webhook.
const http = require('node:http');
const crypto = require('node:crypto');

const HOVER_JSON = { roof: {
  roof_facets: { area: 3520, total: 24, length: null }, ridges_hips: { area: null, total: 9, length: 140.4 }, valleys: { area: null, total: 6, length: 44.33 },
  rakes: { area: null, total: 8, length: 120.5 }, gutters_eaves: { area: null, total: 12, length: 210.75 }, flashing: { area: null, total: 8, length: 16.92 },
  step_flashing: { area: null, total: 3, length: 9.25 },
  pitch: [{ roof_pitch: '8/12', area: 3185, percentage: 90.48 }, { roof_pitch: '6/12', area: 320, percentage: 9.09 }, { roof_pitch: '4/12', area: 15, percentage: 0.43 }],
  waste_factor: { area: { zero: 3520, plus_5_percent: 3696, plus_10_percent: 3872 } } } };

// ---------- a stand-in Hover ----------
function fakeHover(port = 0) {
  const st = { tokens: 0, captures: [], webhook: null, verified: false, calls: [] };
  const server = http.createServer(async (req, res) => {
    const body = await new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => r(b)); });
    const url = new URL(req.url, 'http://x'); st.calls.push(`${req.method} ${url.pathname}`);
    const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    const authed = () => req.headers.authorization === `Bearer access-${st.tokens}`;
    if (url.pathname === '/oauth/token') {
      const b = JSON.parse(body);
      if (b.client_id !== 'cid' || b.client_secret !== 'csecret') return json(401, { error: 'invalid_client' });
      st.tokens++; return json(200, { access_token: `access-${st.tokens}`, refresh_token: `refresh-${st.tokens}`, expires_in: 7200 });
    }
    if (url.pathname === '/oauth/authorize') { res.writeHead(302, { Location: `${url.searchParams.get('redirect_uri')}?code=CODE&state=${url.searchParams.get('state')}` }); return res.end(); }
    if (url.pathname === '/_finish') { st.done = true; json(200, { ok: true }); if (st.webhook) st.deliver({ event: 'job-state-changed-v2', job_id: 5000, state: 'completed' }).catch(() => {}); return; }
    if (!authed()) return json(401, { error: 'unauthorized' });
    if (url.pathname === '/api/v2/webhooks' && req.method === 'POST') {
      st.webhook = { id: 77, url: JSON.parse(body).webhook.url, hmac: 'secret-hmac-key' };
      json(200, { id: 77, hmac_secret: st.webhook.hmac, content_type: 'json' });
      setTimeout(() => st.deliver({ event: 'webhook-verification-code', webhook_id: 77, code: 'VERIFY-123' }), 50);
      return;
    }
    if (url.pathname === '/api/v2/webhooks/VERIFY-123/verify' && req.method === 'PUT') { st.verified = true; return json(200, { ok: true }); }
    if (url.pathname === '/api/v2/capture_requests' && req.method === 'POST') {
      const b = JSON.parse(body); st.captures.push(b);
      return json(200, { id: 900, identifier: 'abc', pending_job_id: 5000, capture_link: 'https://hover.to/capture/abc', state: 'new' });
    }
    if (url.pathname === '/api/v3/jobs/5000') return json(200, { id: 5000, reconstruction_state: st.done ? 'completed' : 'processing', models: st.done ? [{ id: 4242, name: 'Main House', state: 'complete',
      artifacts: { measurements: { json: `${st.base}/api/v3/models/4242/artifacts/measurements.json`, pdf: `${st.base}/api/v3/models/4242/artifacts/measurements.pdf` } } }] : [] });
    if (url.pathname === '/api/v3/models/4242/artifacts/measurements.json') return json(200, url.searchParams.get('version') === 'summarized_json' ? HOVER_JSON : { wrong: true });
    if (url.pathname === '/api/v3/models/4242/artifacts/measurements.pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF-1.4 fake'); }
    json(404, { error: 'not found' });
  });
  st.deliver = async (ev, { sign = true } = {}) => {
    const raw = JSON.stringify(ev);
    const sig = 'sha256=' + crypto.createHmac('sha256', st.webhook.hmac).update(raw).digest('hex');
    const r = await fetch(st.webhook.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(sign ? { 'Hover-Signature-256': sign === 'bad' ? 'sha256=' + '0'.repeat(64) : sig } : {}) }, body: raw });
    return r.status;
  };
  return new Promise(r => server.listen(port, () => { st.base = `http://localhost:${server.address().port}`; r({ st, close: () => server.close() }); }));
}


module.exports = { fakeHover, HOVER_JSON };
if (require.main === module) fakeHover(Number(process.argv[2]) || 4999).then(({ st }) => console.log('fake Hover on', st.base));
