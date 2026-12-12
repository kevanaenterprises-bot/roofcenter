// The websites: Roof Center's own (/site/ and ROOFCENTER_SITE_HOSTS) and each company's (/w/<id>/ and its own domain),
// the free-inspection form (a LEAD on the Customers list) and the demo request form.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-web-'));
  const port = 5700 + Math.floor(Math.random() * 400);
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, DATA_DIR: dir, APP_PASSWORD: 'testpass123', PORT: String(port), DISABLE_SCHEDULER: '1', ROOFCENTER_SITE_HOSTS: 'roofcenter.test' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  if (!/running on/.test(log)) { proc.kill(); throw new Error('server did not start:\n' + log); }
  let cookie = '';
  const raw = (url, { method = 'GET', body, host, ip } = {}) => fetch(`http://localhost:${port}${url}`, { method, redirect: 'manual',
    headers: { cookie, ...(host ? { 'x-forwarded-host': host } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const call = async (method, url, body) => {
    const res = await raw(url, { method, body });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  await call('POST', '/api/login', { username: 'admin', password: 'testpass123' });
  return { call, raw, log: () => log, stop: () => { proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('Roof Center site, company sites, inspection and demo forms', async () => {
  const s = await startServer();
  try {
    const { call, raw } = s;
    const html = async (url, opt) => { const r = await raw(url, opt); return { status: r.status, text: await r.text() }; };

    // Roof Center's own site: preview at /site/ (noindex) and the real thing on its domain
    let p = await html('/site/');
    assert.equal(p.status, 200); assert.match(p.text, /roofing CRM/i); assert.match(p.text, /\$799/); assert.match(p.text, /noindex/);
    p = await html('/', { host: 'roofcenter.test' });
    assert.equal(p.status, 200); assert.match(p.text, /Get a demo/); assert.doesNotMatch(p.text, /noindex/);
    assert.equal((await html('/', {})).text.includes('Get a demo'), false, 'the console stays at / on its own address');
    assert.doesNotMatch(p.text, /dent|vehicle|paintless/i);

    // A company's site, filled from its profile and Settings → Website
    await call('PUT', '/api/settings', { company_name: 'Acme Roofing', company_phone: '(214) 555-0100', website_area: 'Dallas and Plano', website_headline: 'Hail hit? Call Acme.' });
    p = await html('/w/1/');
    assert.equal(p.status, 200);
    assert.match(p.text, /Acme Roofing/); assert.match(p.text, /Hail hit\? Call Acme\./); assert.match(p.text, /Serving Dallas and Plano/); assert.match(p.text, /tel:\+12145550100/);
    for (const u of ['/w/1/insurance', '/w/1/blog', '/w/1/blog/what-to-do-after-a-hail-storm']) assert.equal((await html(u)).status, 200, u);
    p = await html('/w/1/blog/choosing-shingles');
    assert.match(p.text, /Acme Roofing brings samples/); assert.doesNotMatch(p.text, /\{\{/);
    assert.equal((await html('/w/1/nope')).status, 404);
    assert.equal((await html('/w/999/')).status, 404);
    assert.equal((await html('/site-assets/site.css')).status, 200);
    assert.equal((await html('/site-assets/..%2f..%2fserver.js')).status, 404);

    // its own domain
    await assert.rejects(call('PUT', '/api/settings', { website_domain: 'not a domain' }), /look like/);
    await call('PUT', '/api/settings', { website_domain: 'https://www.AcmeRoofing.test/' });
    p = await html('/', { host: 'acmeroofing.test' });
    assert.match(p.text, /<title>Acme Roofing/); assert.match(p.text, /rel="canonical" href="https:\/\/acmeroofing\.test\/"/);
    assert.equal((await html('/canvass', { host: 'acmeroofing.test' })).status, 200, 'the apps still open on the company domain');

    // free inspection request → a LEAD job
    const ins = r => raw('/api/public/w/1/inspection', { method: 'POST', body: r, ip: '10.0.0.' + Math.floor(Math.random() * 250) });
    let r = await ins({ name: 'Jane Homeowner', phone: '972-555-0101', email: 'jane@example.com', address: '55 Elm St', city: 'Plano', zip: '75023', message: 'hail', t: 20 });
    assert.equal(r.status, 200); assert.match((await r.json()).message, /Thanks, Jane/);
    assert.equal((await ins({ name: 'Jane', t: 20 })).status, 400);
    await ins({ name: 'Bot', phone: '1', address: 'x', website: 'spam', t: 20 }); // honeypot: thanked, not saved
    const jobs = await call('GET', '/api/jobs');
    const leads = jobs.filter(j => /From the website/.test(j.notes || ''));
    assert.equal(leads.length, 1);
    assert.equal(leads[0].customer_name, 'Jane Homeowner'); assert.equal(leads[0].city, 'Plano'); assert.equal(leads[0].zip, '75023');
    assert.equal((await call('GET', '/api/website/status')).leads, 1);

    // turned off → not found
    await call('PUT', '/api/settings', { website_enabled: '0' });
    assert.equal((await html('/w/1/')).status, 404);
    assert.equal((await ins({ name: 'X Y', phone: '1', address: 'z', t: 20 })).status, 404);

    // demo request
    r = await raw('/api/public/demo', { method: 'POST', body: { name: 'Bob Roofer', company: 'Bob Roofing', phone: '555', email: 'bob@example.com', t: 30 }, ip: '10.1.1.1' });
    assert.equal(r.status, 200);
    assert.equal((await raw('/api/public/demo', { method: 'POST', body: { name: 'Bob', t: 30 }, ip: '10.1.1.2' })).status, 400);
    const demos = await call('GET', '/api/website/demo-requests');
    assert.equal(demos.length, 1); assert.equal(demos[0].company, 'Bob Roofing');
  } finally { s.stop(); }
});
