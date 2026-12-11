// Car stage <-> today's color on the RENTAL tab (src/gsheet.js)
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');

function setup(scriptVersion) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE vehicles (id INTEGER PRIMARY KEY, unit TEXT, year INTEGER, make TEXT, model TEXT, color TEXT, vin TEXT, plate TEXT,
      toll_tag TEXT, registration_due TEXT, status TEXT DEFAULT 'active', stage TEXT DEFAULT 'detailed', location TEXT, location_at TEXT);
    CREATE TABLE vendors (name TEXT, type TEXT);`);
  if (scriptVersion) db.prepare("INSERT INTO settings VALUES ('gsheet_script_version', ?)").run(String(scriptVersion));
  db.prepare("INSERT INTO vehicles (id, unit, year, make, model, color, stage) VALUES (1, 'DC303', 2020, 'Chevrolet', 'Malibu', 'Black', 'detailed')").run();
  db.prepare("INSERT INTO vehicles (id, unit, year, make, model, color, stage, status) VALUES (2, 'DC99', 2015, 'Ford', 'Flex', 'White', 'detailed', 'retired')").run();
  const calls = [];
  const d = {
    db, route() {}, send() {}, readBody() {}, readRaw() {}, HttpError: Error, gridRow: () => ({}), JOB_FIELDS: {},
    stages: { oos: { label: 'Out of Service' }, at_customer: { label: 'At Customer' } },
    setCarStage(id, stage, note, who) { calls.push({ id, stage, note, who }); db.prepare('UPDATE vehicles SET stage = ? WHERE id = ?').run(stage, id); },
  };
  return { db, calls, G: require('../src/gsheet')(d) };
}

test('a recolored car sets its stage, and the sheet color is remembered so it is not sent back', () => {
  const { db, calls, G } = setup(6);
  const r = G._test.applyCarColors([{ header: '#303 2020 BLACK CHEVY MALIBU', color: 'yellow', note: 'Tags out 9/26' }], 'Google Sheet');
  assert.deepStrictEqual(r[0], { updated: 1, num: '303', stage: 'oos' });
  assert.deepStrictEqual(calls[0], { id: 1, stage: 'oos', note: 'Tags out 9/26', who: 'Google Sheet' });
  assert.strictEqual(G._test.buildCarPush(1), null); // nothing to send back
});

test('unknown colors, unknown cars and retired cars are skipped', () => {
  const { calls, G } = setup(6);
  const r = G._test.applyCarColors([
    { header: '#303 X', color: 'other' }, { header: '#5000 X', color: 'red' }, { header: '#99 X', color: 'red' }, { header: 'not a car', color: 'red' },
  ], 'Google Sheet');
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(r.filter(x => x.skipped).length, 3);
});

test('a stage change in Dent Center goes to the sheet as a color', () => {
  const { db, G } = setup(6);
  G._test.applyCarColors([{ header: '#303', color: 'green' }], 'Google Sheet');
  db.prepare("UPDATE vehicles SET stage = 'at_customer' WHERE id = 1").run();
  const p = G._test.buildCarPush(1);
  assert.deepStrictEqual(p.item.fields, { stage: 'red' });
  assert.strictEqual(p.item.num, '303');
});

test('an older sheet script never gets a stage', () => {
  const { G } = setup(5);
  const p = G._test.buildCarPush(1);
  assert.ok(p && !('stage' in p.item.fields));
  p.commit();
  assert.strictEqual(G._test.buildCarPush(1), null);
});

test('every stage has its own color', () => {
  const { G } = setup(6);
  const colors = Object.values(G._test.STAGE_COLOR);
  assert.strictEqual(new Set(colors).size, 6);
});

// ---- day blocks (DATE OUT … JOB #) <-> rental log ----
function setupDays(scriptVersion) {
  const s = setup(scriptVersion);
  s.db.exec(`CREATE TABLE rental_log (id INTEGER PRIMARY KEY AUTOINCREMENT, vehicle_id INTEGER, day TEXT, date_out TEXT, date_in TEXT, fuel_out TEXT, fuel_in TEXT,
    mileage TEXT, customer TEXT, job_no TEXT, updated_at TEXT, updated_by TEXT, UNIQUE (vehicle_id, day))`);
  return s;
}
// same contract as saveRentalDay in server.js
function saver(db) {
  return (vid, day, vals) => {
    const cur = db.prepare('SELECT * FROM rental_log WHERE vehicle_id = ? AND day = ?').get(vid, day) || {};
    const sets = {};
    for (const [k, v] of Object.entries(vals)) if (String(cur[k] ?? '') !== String(v)) sets[k] = String(v);
    if (!Object.keys(sets).length) return [];
    if (cur.id) db.prepare(`UPDATE rental_log SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), cur.id);
    else db.prepare(`INSERT INTO rental_log (vehicle_id, day, ${Object.keys(sets).join(',')}) VALUES (?, ?, ${Object.keys(sets).map(() => '?').join(',')})`).run(vid, day, ...Object.values(sets));
    return Object.keys(sets);
  };
}

test('sheet row labels map to rental log fields', () => {
  const { G } = setupDays(7);
  assert.strictEqual(G._test.dayLabel('JOB # '), 'job_no');
  assert.strictEqual(G._test.dayLabel('       DATE OUT'), 'date_out');
  assert.strictEqual(G._test.dayLabel('fuel in'), 'fuel_in');
  assert.strictEqual(G._test.dayLabel('NOTES'), undefined);
});

test('typing in a day block saves the rental log line and is not sent back', () => {
  const { db } = setupDays(7);
  const calls = [];
  const d = { db, route() {}, send() {}, readBody() {}, readRaw() {}, HttpError: Error, gridRow: () => ({}), JOB_FIELDS: {},
    saveRentalDay: (...a) => { calls.push(a); return saver(db)(...a); } };
  const G = require('../src/gsheet')(d);
  const r = G._test.applyDays([{ header: '#303 2020 BLACK CHEVY MALIBU', date: '2026-12-02', cells: { 'FUEL OUT': '1/2 TANK', 'CUSTOMER': 'TENA', 'JOB # ': 'F312  ERIK', 'NOTES': 'x' } }], 'Google Sheet');
  assert.deepStrictEqual(r[0].fields.sort(), ['customer', 'fuel_out', 'job_no']);
  const row = db.prepare('SELECT * FROM rental_log').get();
  assert.strictEqual(row.job_no, 'F312  ERIK');
  const p = G._test.buildDayPush(row.id);
  assert.strictEqual(p, null); // the sheet already has these
  db.prepare("UPDATE rental_log SET fuel_in = 'FULL' WHERE id = ?").run(row.id);
  const p2 = G._test.buildDayPush(row.id);
  assert.deepStrictEqual(p2.item, { num: '303', date: '2026-12-02', tab: 'DECEMBER RENTAL 26', fields: { 'FUEL IN': 'FULL' } }); // only the box that changed
});

test('rental log lines wait for a sheet script that knows day blocks', () => {
  const { db, G } = setupDays(6);
  db.prepare("INSERT INTO rental_log (vehicle_id, day, customer) VALUES (1, '2026-12-02', 'TENA')").run();
  assert.strictEqual(G._test.buildDayPush(1), null);
});
