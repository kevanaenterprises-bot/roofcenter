// Crew pay per square: squares × rate, plus the steep, height and extra-layer charges from Material prices, shared by the
// crew named on the job, counted on the completed date.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-pay-'));
  const port = 5300 + Math.floor(Math.random() * 400);
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, DATA_DIR: dir, APP_PASSWORD: 'testpass123', PORT: String(port), DISABLE_SCHEDULER: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/running on/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  if (!/running on/.test(log)) { proc.kill(); throw new Error('server did not start:\n' + log); }
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(`http://localhost:${port}${url}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  await call('POST', '/api/login', { username: 'admin', password: 'testpass123' });
  return { call, stop: () => { proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('per-square crew pay', async () => {
  const s = await startServer();
  try {
    const { call } = s;
    await call('PUT', '/api/settings', { finish_photos_required: '0' });
    await call('PUT', '/api/materials/settings', { labor: { steep_8_per_sq: 15, steep_10_per_sq: 35, story_2_per_sq: 10, tearoff_per_sq_layer: 35 } });
    const joe = await call('POST', '/api/users', { name: 'Joe Crew', username: 'joe.crew', role: 'tech', password: 'password123' });
    await call('POST', '/api/users', { name: 'Sam Crew', username: 'sam.crew', role: 'tech', password: 'password123' });
    await call('PUT', `/api/labor/pay/${joe.id}`, { pay_type: 'per_square', rate: 80 });
    await assert.rejects(call('PUT', `/api/labor/pay/${joe.id}`, { pay_type: 'per_square', rate: 5000 }), /dollars per square/);

    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });
    const job = async (cells) => {
      const j = await call('POST', '/api/jobs', { customer_name: 'Test', address: cells.address });
      for (const [key, value] of Object.entries(cells)) if (key !== 'address') await call('PATCH', `/api/jobs/${j.id}/cell`, { key, value });
      return j.id;
    };
    // steep 8/12, 2 stories, 2 layers, two crew members: (80 + 15 + 10 + 35) × 30 = 4,200 ÷ 2 = 2,100
    const a = await job({ address: '1 Oak St', tech: 'Joe Crew & Sam Crew', roof_squares: '30', roof_pitch: '8/12', roof_layers: '2', stories: '2', completed: today });
    // a plain roof, Joe alone: 80 × 20 = 1,600
    await job({ address: '2 Oak St', tech: 'Joe Crew', roof_squares: '20', roof_pitch: '5/12', roof_layers: '1', stories: '1', completed: today });
    // not completed yet: doesn't count
    await job({ address: '3 Oak St', tech: 'Joe Crew', roof_squares: '40', roof_pitch: '6/12' });
    // completed with no squares: counts, pays nothing, is flagged
    await job({ address: '4 Oak St', tech: 'Joe Crew', completed: today });

    const rep = await call('GET', `/api/labor/report?from=${today}&to=${today}`);
    const r = rep.techs.find(t => t.name === 'Joe Crew');
    assert.equal(r.pay_type, 'per_square');
    assert.equal(r.jobs_done, 3);
    assert.equal(r.squares, 35); // 15 (half of 30) + 20
    assert.equal(r.pay, 3700);   // 2,100 + 1,600
    const big = r.square_jobs.find(x => x.job_id === a);
    assert.equal(big.per_square, 140);
    assert.deepEqual(big.extras.map(e => e.what), ['steep 8/12', '2-story', '1 extra layer']);
    assert.equal(big.crew, 2);
    assert.ok(r.square_jobs.some(x => x.missing_squares));
    // Sam has no pay plan: his squares show, no pay
    const sam = rep.techs.find(t => t.name === 'Sam Crew');
    assert.equal(sam.squares, 15);
    assert.equal(sam.pay, null);
  } finally { s.stop(); }
});
