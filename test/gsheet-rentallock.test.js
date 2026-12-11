// Read-only RENTAL tabs (src/gsheet-rentallock.js + the guards in src/gsheet.js)
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');

// the sync's own sends (the revert) go to a stubbed script URL
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, results: [] }), text: async () => '' });

function setup({ locked, api } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE vehicles (id INTEGER PRIMARY KEY, unit TEXT, year INTEGER, make TEXT, model TEXT, color TEXT, vin TEXT, plate TEXT,
      toll_tag TEXT, registration_due TEXT, status TEXT DEFAULT 'active', stage TEXT DEFAULT 'detailed', location TEXT, location_at TEXT);
    CREATE TABLE rental_log (id INTEGER PRIMARY KEY, vehicle_id INTEGER, day TEXT, date_out TEXT, date_in TEXT, fuel_out TEXT, fuel_in TEXT, mileage TEXT, customer TEXT, job_no TEXT);
    CREATE TABLE vendors (name TEXT, type TEXT);`);
  const set = (k, v) => db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(k, v);
  set('gsheet_script_version', '12'); set('gsheet_secret', 's3cret'); set('gsheet_url', 'https://script.example/exec'); set('gsheet_last_full', '2026-12-01');
  if (locked) set('gsheet_rental_lock', '1');
  db.prepare("INSERT INTO vehicles (id, unit, year, make, model, color, stage, location) VALUES (1, 'DC303', 2020, 'Chevrolet', 'Malibu', 'Black', 'detailed', 'AZ')").run();
  db.prepare("INSERT INTO rental_log (id, vehicle_id, day, customer) VALUES (7, 1, '2026-12-08', 'CRUZ')").run();
  const calls = [], routes = {};
  const d = {
    db, noTimers: true, sheetsApi: api || { configured: () => false, email: () => '' },
    route(m, p, roles, fn) { routes[m + ' ' + p] = fn; }, send(res, code, body) { res.body = body; }, readBody() {}, HttpError: Error, gridRow: () => ({}), JOB_FIELDS: {},
    readRaw: async req => Buffer.from(JSON.stringify(req.json)),
    stages: { oos: { label: 'Out of Service' } },
    setCarStage(id, stage) { calls.push({ id, stage }); db.prepare('UPDATE vehicles SET stage = ? WHERE id = ?').run(stage, id); },
    saveRentalDay(vid, day, vals, who, o = {}) { calls.push(o.fill ? { day, vals, fill: true } : { day, vals }); return Object.keys(vals); },
    updateVehicle(id, w) { calls.push({ id, w }); }, createVehicle() { throw new Error('should not create'); },
  };
  const G = require('../src/gsheet')(d);
  const post = async json => { const res = {}; await routes['POST /api/integrations/gsheet']({ json: { secret: 's3cret', ...json } }, res); return res.body; };
  return { db, calls, G, post };
}

test('locked: a recolored car keeps its Dent Center stage and gets its color sent back', async () => {
  const { db, calls, G, post } = setup({ locked: true });
  const r = await post({ type: 'carColors', cars: [{ header: 'DC303 2020 BLACK CHEVY MALIBU', color: 'yellow' }] });
  assert.strictEqual(r.locked, true);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(db.prepare('SELECT stage FROM vehicles WHERE id = 1').get().stage, 'detailed');
  assert.ok(G._test.queue.cars.has(1));
});

test('locked: day blocks, car rows and header colors typed on a RENTAL tab are ignored and put back', async () => {
  const { db, calls, G, post } = setup({ locked: true });
  const r = await post({ type: 'edit', cars: [{ header: 'DC303 2020 BLACK CHEVY MALIBU', tag: 'XYZ123', rows: [2], location: 'DAL' }],
    days: [{ header: 'DC303', date: '2026-12-08', cells: { CUSTOMER: 'SMITH' } }] });
  assert.match(r.results[0].error, /read-only/);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(db.prepare('SELECT location FROM vehicles WHERE id = 1').get().location, 'AZ');
  assert.ok(G._test.queue.cars.has(1));
  assert.ok(G._test.queue.days.has(7));
  assert.strictEqual((await post({ type: 'locations', cars: [{ header: 'DC303', location: 'DAL' }] })).changed, 0);
});

test('locked: names the script copies into a red car only fill empty boxes, and nothing is sent back over them', async () => {
  const { calls, G, post } = setup({ locked: true });
  await post({ type: 'days', days: [{ header: 'DC303', date: '2026-12-08', cells: { CUSTOMER: 'SMITH', 'JOB#': 'F303  BRYAN' } }] });
  assert.deepStrictEqual(calls[0], { day: '2026-12-08', vals: { customer: 'SMITH', job_no: 'F303  BRYAN' }, fill: true });
  assert.ok(!G._test.queue.days.has(7));
});

test('unlocked: the RENTAL tabs still change Dent Center as before', async () => {
  const { calls, post } = setup({ locked: false });
  await post({ type: 'carColors', cars: [{ header: 'DC303 2020 BLACK CHEVY MALIBU', color: 'yellow' }] });
  assert.deepStrictEqual(calls[0], { id: 1, stage: 'oos' });
});

test('locking protects every RENTAL tab once; unlocking removes only those protections', async () => {
  const sent = [];
  const LOCKDESC = require('../src/gsheet-rentallock')({ api: {}, setting: () => '', setSetting() {} }).DESC;
  let sheets = [
    { properties: { sheetId: 1, title: 'MASTER' } },
    { properties: { sheetId: 2, title: 'RENTALS26' } },
    { properties: { sheetId: 3, title: 'DECEMBER RENTAL 26' }, protectedRanges: [{ protectedRangeId: 9, description: LOCKDESC }] },
    { properties: { sheetId: 4, title: 'NOVEMBER RENTAL 26' }, protectedRanges: [{ protectedRangeId: 5, description: 'someone else’s' }] },
  ];
  const api = { configured: () => true, email: () => 'sync@proj.iam.gserviceaccount.com', meta: async () => ({ sheets }), batch: async rq => { sent.push(...rq); } };
  const settings = {};
  const L = require('../src/gsheet-rentallock')({ api, setting: k => settings[k] || '', setSetting: (k, v) => { settings[k] = v; } });
  settings.gsheet_rental_lock = '1';
  const r = await L.apply();
  assert.deepStrictEqual(r.locked, ['RENTALS26', 'NOVEMBER RENTAL 26']);
  assert.deepStrictEqual(sent.map(x => x.addProtectedRange.protectedRange.range.sheetId), [2, 4]);
  assert.deepStrictEqual(sent[0].addProtectedRange.protectedRange.editors.users, ['sync@proj.iam.gserviceaccount.com']);
  sent.length = 0; settings.gsheet_rental_lock = '';
  const u = await L.apply();
  assert.deepStrictEqual(u.unlocked, ['DECEMBER RENTAL 26']);
  assert.deepStrictEqual(sent, [{ deleteProtectedRange: { protectedRangeId: 9 } }]);
});

// the sync's send timer (it retries a send that the stub can't fully answer) would keep the test running
test.after(() => setImmediate(() => process.exit(0)));
