// Material calculator, Hover measurement mapping, and the whole Hover loop (connect → send scan → webhook → measurements
// on the job → priced proposal) against a stand-in Hover server.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const MAT = require('../src/materials');
const { fromHoverJson } = require('../src/hover');

const EAGLE = { squares: 25.33, waste_pct: 12, pitch: '6/12', ridges_hips: 96, valleys: 38, rakes: 84, eaves: 104, step_flashing: 22, penetrations: 4, stories: 1 };

test('calculator: quantities follow the roofing rules', () => {
  const r = MAT.calc(EAGLE, { roof_layers: '1' });
  const q = k => r.tiers[1].materials.find(i => i.key === k)?.qty;
  assert.equal(r.inputs.squares_with_waste, 28.37);
  assert.equal(q('shingles'), 86);        // 28.37 sq × 3 bundles, rounded up
  assert.equal(q('starter'), 2);          // 188 ft ÷ 120
  assert.equal(q('ridge_cap'), 4);        // 96 ft ÷ 25
  assert.equal(q('drip_edge'), 20);       // 188 × 1.05 ÷ 10
  assert.equal(q('ice_water'), 3);        // (104 + 38) ÷ 66
  assert.equal(q('underlayment'), 3);
  assert.equal(q('pipe_boot'), 4);
  assert.equal(q('step_flashing'), 1);
  assert.equal(r.dumpster.label, '30-yard dumpster');
  assert.deepEqual(r.tiers.map(t => t.name), ['Good', 'Better', 'Best']);
  assert.ok(r.tiers[0].price < r.tiers[1].price && r.tiers[1].price < r.tiers[2].price);
  // price = cost ÷ (1 − 35%), rounded up to $10
  for (const t of r.tiers) { assert.equal(t.price % 10, 0); assert.ok(t.price >= t.cost / 0.65 && t.price < t.cost / 0.65 + 10); }
});

test('calculator: hip roof waste, steep, 2-story and 2-layer charges, no-ice-and-water climates', () => {
  const r = MAT.calc({ squares: 30, pitch: '10/12', ridges: 40, hips: 60, valleys: 0, rakes: 0, eaves: 220, stories: 2 }, { roof_layers: '2' },
    { rules: { iw_eave_courses: 0 }, labor: { steep_10_per_sq: 40 } });
  assert.equal(r.inputs.waste_pct, 15);
  assert.equal(r.inputs.waste_from, 'hip roof');
  assert.ok(r.labor.some(l => l.key === 'steep' && l.unit_cost === 40));
  assert.ok(r.labor.some(l => l.key === 'height'));
  assert.equal(r.labor.find(l => l.key === 'tearoff').qty, 60);
  assert.equal(r.tiers[0].materials.find(i => i.key === 'ice_water'), undefined); // no valleys, no eave courses
  assert.equal(r.tiers[0].materials.find(i => i.key === 'ridge_vent').qty, 10); // ridges only, not hips
  assert.equal(r.dumpster.label, '40-yd + 20-yd dumpsters');                     // 60 yards
});

test('calculator: warns about low pitch and missing edges; refuses no size', () => {
  const r = MAT.calc({ squares: 20, pitch: '2/12' }, {});
  assert.ok(r.warnings.some(w => /too low for shingles/.test(w)));
  assert.ok(r.warnings.some(w => /No eave or rake/.test(w)));
  assert.ok(MAT.calc({ pitch: '6/12' }, {}).error);
});

const { fakeHover, HOVER_JSON } = require('./fake-hover');

test('Hover summarized JSON → measurement', () => {
  const m = fromHoverJson(HOVER_JSON);
  assert.deepEqual([m.total_area, m.squares, m.facets, m.pitch], [3520, 35.2, 24, '8/12']);
  assert.deepEqual([m.ridges_hips, m.valleys, m.rakes, m.eaves, m.flashing, m.step_flashing], [140.4, 44.33, 120.5, 210.75, 16.92, 9.25]);
});

async function startServer(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-hover-'));
  const port = 4800 + Math.floor(Math.random() * 400);
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, DATA_DIR: dir, APP_PASSWORD: 'testpass123', PORT: String(port), DISABLE_SCHEDULER: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  if (!/running on/.test(log)) { proc.kill(); throw new Error('server did not start:\n' + log); }
  let cookie = '';
  const call = async (method, url, body, { raw = false } = {}) => {
    const res = await fetch(`http://localhost:${port}${url}`, { method, redirect: 'manual', headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    if (raw) return res;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  await call('POST', '/api/login', { username: 'admin', password: 'testpass123' });
  return { call, port, dir, log: () => log, stop: () => { proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('Hover end to end: connect, send scan, webhook, measurements, materials, proposal', async () => {
  const H = await fakeHover();
  const s = await startServer({ HOVER_BASE_URL: H.st.base, HOVER_CLIENT_ID: 'cid', HOVER_CLIENT_SECRET: 'csecret' });
  try {
    const { call } = s;
    // connect
    await call('POST', '/api/hover/settings', { user_email: 'owner@roofco.com', deliverable: 2 });
    const go = await call('GET', '/api/hover/connect', null, { raw: true });
    assert.equal(go.status, 302);
    const auth = new URL(go.headers.get('location'));
    assert.equal(auth.pathname, '/oauth/authorize');
    const back = await call('GET', `/api/hover/callback?code=CODE&state=${auth.searchParams.get('state')}`, null, { raw: true });
    assert.match(back.headers.get('location'), /hover=connected/);
    for (let i = 0; i < 30 && !H.st.verified; i++) await new Promise(r => setTimeout(r, 50));
    assert.ok(H.st.verified, 'webhook verified');
    const st = await call('GET', '/api/hover/status');
    assert.ok(st.connected && st.webhook.verified);

    // a job, and a scan sent to the rep
    const job = await call('POST', '/api/jobs', { customer_name: 'Ann Lee', address: '12 Oak St', city: 'Mesa', st: 'AZ', zip: '85201' });
    await assert.rejects(call('POST', `/api/jobs/${job.id}/hover`, { name: 'Rep', email: 'nope' }), /name and email/);
    const scan = await call('POST', `/api/jobs/${job.id}/hover`, { name: 'Mike Rep', email: 'mike@roofco.com', phone: '(602) 555-0100' });
    assert.equal(scan.capture_request_id, '900');
    assert.equal(scan.hover_job_id, '5000');
    const sent = H.st.captures[0];
    assert.equal(sent.current_user_email, 'owner@roofco.com');
    assert.equal(sent.capture_request.capturing_user_phone, '6025550100');
    assert.equal(sent.capture_request.job_attributes.location_line_1, '12 Oak St');
    assert.equal(sent.capture_request.job_attributes.deliverable_id, 2);

    // webhooks must be signed with the secret
    assert.equal(await H.st.deliver({ event: 'job-state-changed-v2', job_id: 5000, state: 'completed' }, { sign: 'bad' }), 401);
    // not done yet → "Check now" leaves it waiting
    let chk = await call('POST', `/api/hover/scans/${scan.id}/check`);
    assert.equal(chk.state, 'processing');
    // Hover finishes → webhook → measurements on the job
    H.st.done = true;
    assert.equal(await H.st.deliver({ event: 'job-state-changed-v2', job_id: 5000, job_external_identifier: scan.external_id, state: 'completed' }), 200);
    const rf = await call('GET', `/api/jobs/${job.id}/roofing`);
    const m = rf.kinds.measurements[0];
    assert.equal(m.source, 'Hover');
    assert.deepEqual([m.squares, m.pitch, m.eaves, m.valleys], [35.2, '8/12', 210.75, 44.33]);
    const hv = await call('GET', `/api/jobs/${job.id}/hover`);
    assert.equal(hv.scans[0].state, 'completed');
    const j = await call('GET', `/api/jobs/${job.id}`);
    assert.deepEqual([j.roof_squares, j.roof_pitch], ['35.2', '8/12']);
    // a repeated webhook doesn't add it twice
    await H.st.deliver({ event: 'job-state-changed-v2', job_id: 5000, state: 'completed' });
    assert.equal((await call('GET', `/api/jobs/${job.id}/roofing`)).kinds.measurements.length, 1);

    // materials & price, with the company's own prices
    await call('PUT', '/api/materials/settings', { margin_pct: 40, prices: { starter: 50 } });
    const calc = await call('GET', `/api/roofing/measurements/${m.id}/materials`);
    assert.ok(calc.customized);
    assert.equal(calc.margin_pct, 40);
    assert.equal(calc.inputs.waste_from, 'hip roof');
    assert.ok(calc.tiers[1].scope.includes('squares'));
    // → proposal with three priced options
    const pr = await call('POST', `/api/roofing/measurements/${m.id}/proposal`);
    const props = (await call('GET', `/api/jobs/${job.id}/roofing`)).kinds.proposals;
    const p = props.find(x => x.id === pr.id);
    assert.deepEqual(p.options.map(o => [o.name, o.price]), calc.tiers.map(t => [t.name, t.price]));
    await assert.rejects(call('PUT', '/api/materials/settings', { margin_pct: 95 }), /Margin/);
  } finally { s.stop(); H.close(); }
});

test('canvassing app: the rep who signed up a door measures it with Hover', async () => {
  const H = await fakeHover();
  const s = await startServer({ HOVER_BASE_URL: H.st.base, HOVER_CLIENT_ID: 'cid', HOVER_CLIENT_SECRET: 'csecret' });
  try {
    const { call } = s;
    await call('POST', '/api/hover/settings', { user_email: 'owner@roofco.com' });
    const go = await call('GET', '/api/hover/connect', null, { raw: true });
    await call('GET', `/api/hover/callback?code=C&state=${new URL(go.headers.get('location')).searchParams.get('state')}`, null, { raw: true });
    // two reps; Mike signs up the door
    const mike = await call('POST', '/api/users', { name: 'Mike Rep', username: 'mike.rep', role: 'rep', password: 'password123', email: 'mike@roofco.com', phone: '602-555-0100' });
    await call('POST', '/api/users', { name: 'Other Rep', username: 'other.rep', role: 'rep', password: 'password123', email: 'o@roofco.com' });
    const job = await call('POST', '/api/jobs', { customer_name: 'Ann Lee', address: '12 Oak St', city: 'Mesa', st: 'AZ', zip: '85201' });
    const { DatabaseSync } = require('node:sqlite');
    const dbf = new DatabaseSync(path.join(s.dir, 'companies', '1', 'fleet.db'));
    dbf.exec('PRAGMA busy_timeout = 10000'); // the running server has the file open too: wait for it rather than fail
    dbf.prepare('UPDATE jobs SET created_by = ? WHERE id = ?').run(mike.id, job.id);
    const door = Number(dbf.prepare("INSERT INTO canvass_doors (lat, lng, address, status, job_id) VALUES (33.4, -111.8, '12 Oak St', 'signed', ?)").run(job.id).lastInsertRowid);
    const unsigned = Number(dbf.prepare("INSERT INTO canvass_doors (lat, lng, address, status) VALUES (33.4, -111.81, '14 Oak St', 'interested')").run().lastInsertRowid);
    dbf.close();

    await call('POST', '/api/login', { username: 'other.rep', password: 'password123' });
    await assert.rejects(call('GET', `/api/canvass/doors/${door}/hover`), /Only the rep who signed them up/);
    await call('POST', '/api/login', { username: 'mike.rep', password: 'password123' });
    await assert.rejects(call('GET', `/api/canvass/doors/${unsigned}/hover`), /Sign them up first/);
    const box = await call('GET', `/api/canvass/doors/${door}/hover`);
    assert.ok(box.connected);
    assert.equal(box.my_email, 'mike@roofco.com');
    // no homeowner email → can't send it to them
    await assert.rejects(call('POST', `/api/canvass/doors/${door}/hover`, { who: 'homeowner' }), /no email/);
    const scan = await call('POST', `/api/canvass/doors/${door}/hover`, { who: 'me' });
    assert.equal(scan.link, 'https://hover.to/capture/abc');
    assert.equal(H.st.captures[0].capture_request.capturing_user_email, 'mike@roofco.com');
    assert.equal(H.st.captures[0].capture_request.capturing_user_phone, '6025550100');
    assert.equal(scan.state, 'sent');
    // the rep's "Check if it's done"
    H.st.done = true;
    const chk = await call('POST', `/api/canvass/hover/${scan.id}/check`);
    assert.equal(chk.state, 'completed');
    const after = await call('GET', `/api/canvass/doors/${door}/hover`);
    assert.deepEqual([after.measurement.squares, after.measurement.pitch], [35.2, '8/12']);
    // reps never see the money side
    await assert.rejects(call('GET', `/api/jobs/${job.id}/roofing`), /403|40/);
  } finally { s.stop(); H.close(); }
});
