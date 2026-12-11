// Xactimate / Symbility estimate reader, measurement report reader, and the roofing records end to end on a real server.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('./estimate-fixtures');
const XACT = require('../src/xactpdf');
const MEASURE = require('../src/measurepdf');

test('Xactimate estimate: insured, claim, adjuster, totals, lines, roof', async () => {
  const r = await XACT.readEstimatePdf(await F.makePdf(F.xactimateRows()), { ocr: false });
  assert.equal(r.source, 'xactimate');
  assert.equal(r.doc_kind, 'estimate');
  assert.deepEqual([r.fields.first_name, r.fields.last_name], ['John', 'Smith']); // middle initial dropped
  assert.deepEqual([r.fields.address, r.fields.city, r.fields.st, r.fields.zip], ['4521 E Cactus Rd', 'Phoenix', 'AZ', '85032']);
  assert.equal(r.fields.customer_phone, '602-555-1212');
  assert.equal(r.fields.customer_email, 'jsmith@example.com');
  assert.equal(r.fields.claim_number, '03-4K88-219');
  assert.equal(r.fields.policy_no, '03-BX-7731-2');
  assert.equal(r.fields.dol, '2026-05-14');
  assert.equal(r.fields.insurance, 'State Farm');
  assert.deepEqual([r.fields.adj_name, r.fields.adj_phone, r.fields.adj_email], ['Dana Whitaker', '480-555-7788', 'dana.whitaker@statefarm.com']);
  assert.equal(r.totals.rcv, 14380.66);
  assert.equal(r.totals.rec_dep, 3454.06);
  assert.equal(r.totals.nonrec_dep, 291.8);
  assert.equal(r.totals.acv, 10634.8);
  assert.equal(r.totals.deductible, 2500);
  assert.equal(r.totals.net_claim, 8134.8);
  assert.equal(r.totals.op, 2396.74);
  assert.equal(r.lines.length, 6);
  // a description that ran into the quantity column ("w/out felt25.33 SQ") still splits
  assert.deepEqual([r.lines[0].qty, r.lines[0].unit, r.lines[0].rcv], [25.33, 'SQ', 1894.58]);
  // <angle brackets> = non-recoverable depreciation
  assert.deepEqual([r.lines[4].dep, r.lines[4].dep_nonrec], [0, 291.8]);
  assert.deepEqual([r.roof.squares, r.roof.pitch], [25.33, '6/12']);
  assert.ok(r.checks.length === 3 && r.checks.every(c => c.ok), JSON.stringify(r.checks));
});

test('Xactimate supplement is labelled as one', async () => {
  const r = await XACT.readEstimatePdf(await F.makePdf(F.xactimateRows({ supplement: true })), { ocr: false });
  assert.equal(r.doc_kind, 'supplement');
  assert.equal(r.doc_label, 'Supplement 1');
});

test('Symbility estimate: "Last, First", street and city on one line, adjuster on one line', async () => {
  const r = await XACT.readEstimatePdf(await F.makePdf(F.symbilityRows()), { ocr: false });
  assert.equal(r.source, 'symbility');
  assert.deepEqual([r.fields.first_name, r.fields.last_name], ['Maria', 'Garcia']);
  assert.deepEqual([r.fields.address, r.fields.city, r.fields.zip], ['1180 W Elm St', 'Mesa', '85201']);
  assert.equal(r.fields.insurance, 'Travelers');
  assert.deepEqual([r.fields.adj_name, r.fields.adj_phone, r.fields.adj_email], ['Kevin Ortiz', '602-555-4410', 'kortiz@travelers.com']);
  assert.deepEqual([r.totals.rcv, r.totals.rec_dep, r.totals.acv, r.totals.deductible, r.totals.net_claim], [7021.2, 1786.2, 5235, 1000, 4235]);
  assert.equal(r.lines.length, 3);
  assert.equal(r.roof.squares, 18.4); // from the tear-off line
});

test('a PDF that is not an insurance estimate is not taken for one', async () => {
  const r = await XACT.readEstimatePdf(await F.makePdf([[[40, 'Invoice']], [[40, 'Total due'], [400, '$120.00']]]), { ocr: false });
  assert.equal(r.source, null);
});

test('EagleView measurement report', async () => {
  const m = await MEASURE.readMeasurePdf(await F.makePdf(F.eagleviewRows()));
  assert.equal(m.source, 'eagleview');
  assert.equal(m.total_area, 2533);
  assert.equal(m.squares, 25.33);
  assert.equal(m.waste_pct, 12);
  assert.equal(m.squares_with_waste, 28.37);
  assert.equal(m.pitch, '6/12');
  assert.deepEqual([m.ridges_hips, m.valleys, m.rakes, m.eaves, m.step_flashing, m.flashing], [96, 38, 84, 104, 22, 14]);
  assert.deepEqual([m.facets, m.stories], [12, 1]);
});

// ---------- the server ----------
async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-test-'));
  const port = 4300 + Math.floor(Math.random() * 500);
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, DATA_DIR: dir, APP_PASSWORD: 'testpass123', PORT: String(port), DISABLE_SCHEDULER: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  if (!/running on/.test(log)) { proc.kill(); throw new Error('server did not start:\n' + log); }
  let cookie = '';
  const call = async (method, url, body, type) => {
    const res = await fetch(`http://localhost:${port}${url}`, { method, headers: { cookie, ...(body ? { 'content-type': type || 'application/json' } : {}) }, body: body && !type ? JSON.stringify(body) : body });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  await call('POST', '/api/login', { username: 'admin', password: 'testpass123' });
  return { call, stop: () => { proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('server: estimate import, supplement answered by the next estimate, measurements, proposals, records, commissions', async () => {
  const s = await startServer();
  try {
    const { call } = s;
    // 1. the first estimate creates the job
    const prev = await call('POST', '/api/import/estimate?filename=SMITH.pdf', await F.makePdf(F.xactimateRows()), 'application/pdf');
    assert.equal(prev.source, 'Xactimate');
    assert.equal(prev.estimate.totals.rcv, 14380.66);
    const out = await call('POST', '/api/import/estimate/apply', { importId: prev.importId });
    assert.ok(out.created);
    const jobId = out.jobId;
    let job = await call('GET', `/api/jobs/${jobId}`);
    assert.deepEqual([job.customer_name, job.claim_number, Number(job.rcv), Number(job.acv), Number(job.depreciation), Number(job.roof_squares)], ['John Smith', '03-4K88-219', 14380.66, 10634.8, 3454.06, 25.33]);

    // 2. a supplement goes out; the carrier's revised estimate pays $26.40 more
    await call('POST', '/api/roofing/supplements', { job_id: jobId, status: 'Sent', items: 'Decking', amount_requested: 26.40 });
    const rows = F.xactimateRows({ supplement: true });
    const at = rows.findIndex(r => Array.isArray(r) && r[0] && String(r[0][1]).startsWith('6. '));
    rows.splice(at + 1, 0, [[40, '7. Sheathing - plywood - 1/2" CDX'], [250, '10.00 SF'], [300, '2.10'], [345, '1.00'], [385, '4.40'], [430, '26.40'], [485, '(0.00)'], [540, '26.40']]);
    for (const r of rows) if (Array.isArray(r) && r[0]?.[1] === 'Replacement Cost Value') r[1][1] = '$14,407.06';
    for (const r of rows) if (Array.isArray(r) && r[0]?.[1] === 'Actual Cash Value') r[1][1] = '$10,661.20';
    for (const r of rows) if (Array.isArray(r) && r[0]?.[1] === 'Net Claim') r[1][1] = '$8,161.20';
    const p2 = await call('POST', '/api/import/estimate?filename=SMITH_SUPP1.pdf', await F.makePdf(rows), 'application/pdf');
    assert.ok(p2.matches.some(m => m.id === jobId && m.matchedOn.includes('claim #')));
    const o2 = await call('POST', '/api/import/estimate/apply', { importId: p2.importId, jobId });
    assert.equal(o2.estimate.change, 26.4);
    assert.deepEqual(o2.estimate.supplement, { number: 1, status: 'Approved', amount: 26.4 });
    const rf = await call('GET', `/api/jobs/${jobId}/roofing`);
    assert.equal(rf.estimates.length, 2);
    assert.equal(rf.kinds.supplements[0].status, 'Approved');
    const diff = (await call('GET', `/api/ins-estimates/${rf.estimates[1].id}`)).diff;
    assert.deepEqual(diff.map(d => [d.change, d.desc]), [['added', 'Sheathing - plywood - 1/2" CDX']]);
    job = await call('GET', `/api/jobs/${jobId}`);
    assert.equal(Number(job.supp1), 26.4);
    assert.equal(Number(job.rcv), 14407.06);

    // 3. another claim's estimate dropped on this job's Documents changes nothing
    const wrong = await call('POST', `/api/jobs/${jobId}/documents?filename=other.pdf&kind=estimate`, await F.makePdf(F.symbilityRows()), 'application/pdf');
    assert.match(wrong.read.error, /doesn't match/);
    assert.equal(Number((await call('GET', `/api/jobs/${jobId}`)).rcv), 14407.06);

    // 4. measurement report
    const m = await call('POST', `/api/jobs/${jobId}/measurements/import?filename=EagleView.pdf`, await F.makePdf(F.eagleviewRows()), 'application/pdf');
    assert.equal(m.read.squares_with_waste, 28.37);
    assert.equal((await call('GET', `/api/jobs/${jobId}`)).stories, '1');

    // 5. a retail job: proposal accepted sets the price
    const retail = await call('POST', '/api/jobs', { customer_name: 'Pat Lee' });
    await call('PATCH', `/api/jobs/${retail.id}/cell`, { key: 'job_type', value: 'RETAIL' });
    const pr = await call('POST', '/api/roofing/proposals', { job_id: retail.id, options: [{ name: 'Good', price: 11200, scope: '3-tab' }, { name: 'Better', price: 13900, scope: 'HDZ' }] });
    const pdf = await call('GET', `/api/roofing/proposals/${pr.id}/pdf`);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    await call('PUT', `/api/roofing/proposals/${pr.id}`, { status: 'Accepted', accepted_option: 'Better' });
    const rj = await call('GET', `/api/jobs/${retail.id}`);
    assert.equal(rj.estimate_total, '13900');
    assert.equal(rj.amount_approved, '13900');
    assert.ok(rj.contract_signed);

    // 6. records: bad choices refused, warranty end date worked out, permit # copied to the job, open lists
    await assert.rejects(call('POST', '/api/roofing/permits', { job_id: jobId, status: 'Bogus' }), /isn't one of the choices/);
    await call('POST', '/api/roofing/permits', { job_id: jobId, permit_no: 'R-1', status: 'Issued' });
    assert.equal((await call('GET', `/api/jobs/${jobId}`)).permit_no, 'R-1');
    const w = await call('POST', '/api/roofing/warranties', { job_id: jobId, manufacturer: 'GAF', starts_on: '2026-12-20', years: 50 });
    assert.equal((await call('GET', '/api/roofing/warranties')).find(x => x.id === w.id).expires_on, '2076-12-20');
    await call('POST', '/api/roofing/service_tickets', { customer: 'Walk-in', issue: 'Leak' }); // no job
    assert.equal((await call('GET', '/api/roofing/service_tickets?open=1')).length, 1);
    const sum = await call('GET', '/api/roofing/summary');
    assert.equal(sum.permits.open, 1);

    // 7. commissions: 40% of profit; with no checks in yet, the approved amount + supplements count
    await call('POST', '/api/roofing/commission_plans', { rep: 'Mike', basis: '% of profit', rate: 40 });
    await call('PATCH', `/api/jobs/${jobId}/cell`, { key: 'salesperson', value: 'Mike' });
    await call('PATCH', `/api/jobs/${jobId}/cell`, { key: 'amount_approved', value: '14380.66' });
    const rep = await call('GET', '/api/roofing/commission-report?show=all');
    const line = rep.jobs.find(j => j.job_id === jobId);
    assert.equal(line.contract, 14407.06);
    assert.equal(line.earned, 5762.82);
    await call('POST', '/api/roofing/commissions', { job_id: jobId, rep: 'Mike', amount: 5000, status: 'Paid' });
    const rep2 = await call('GET', '/api/roofing/commission-report?show=all');
    assert.equal(rep2.jobs.find(j => j.job_id === jobId).left, 762.82);
  } finally { s.stop(); }
});
