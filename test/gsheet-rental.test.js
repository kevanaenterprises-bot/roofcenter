// Rental log → day blocks on the RENTAL tab through the Sheets API (src/gsheet-rental.js, wired in src/gsheet.js)
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');

const serial = iso => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
const LABELS = ['DATE OUT', 'DATE IN', 'FUEL OUT', 'DATE IN', 'FUEL IN', 'MILEAGE', 'CUSTOMER', 'JOB #'];
// Laid out like the real RENTAL26: car info rows 1–4, then an 8-row block per day (date in A, labels in B)
function rental26(days) {
  const rows = [['COLOR KEY', '', 'DC3 2023 Black Nissan ROGUE', 'DC4 2018 Black CHEVY Equinox', 'DC15 2018 GREY TOYOTA TUNDRA***'],
    ['Detailed', 'Reserved', 'AR TAG# X'], ['At Customer', 'Shop Use', 'VIN'], ['Dirty', 'Out of Service', 'toll']];
  for (const d of days) LABELS.forEach((l, i) => rows.push([i === 0 ? serial(d) : '', l]));
  return rows;
}
function fakeApi(book) {
  const writes = [];
  return { writes, book, configured: () => true,
    async tabs() { return Object.keys(book).map((title, id) => ({ id, title })); },
    async values(tab) { return book[tab]; },
    async writeCells(cells, input) { for (const c of cells) writes.push({ ...c, input }); } };
}

test('a drop-off is written into the car\'s column in that day\'s block; fuel stays text, dates are typed', async () => {
  process.env.GSHEET_RENTAL = '1';
  const api = fakeApi({ RENTAL26: rental26(['2026-12-07', '2026-12-08']), MASTER: [['JOB NUMBER']] });
  const R = require('../src/gsheet-rental')({ api });
  const r = await R.writeDays([{ num: '4', date: '2026-12-08', fields: { 'DATE OUT': '12/8', 'FUEL OUT': '1/2', MILEAGE: '45120', CUSTOMER: 'JANE DOE', 'JOB#': 'F301  BRYAN' } }]);
  assert.deepStrictEqual(r, [{ ok: true, tab: 'RENTAL26', skipped: [] }]);
  const at = l => api.writes.find(w => w.row === 4 + 8 + 1 + LABELS.indexOf(l)); // 2nd block starts at row 13
  assert.deepStrictEqual([at('DATE OUT').col, at('DATE OUT').row, at('DATE OUT').input], [4, 13, 'USER_ENTERED']);
  assert.deepStrictEqual([at('FUEL OUT').value, at('FUEL OUT').input], ['1/2', 'RAW']);
  assert.strictEqual(at('JOB #').value, 'F301  BRYAN');
  assert.ok(api.writes.every(w => w.tab === 'RENTAL26' && w.col === 4));
});

test('DATE IN goes in the first DATE IN row of the block', async () => {
  const api = fakeApi({ RENTAL26: rental26(['2026-12-08']) });
  await require('../src/gsheet-rental')({ api }).writeDays([{ num: '3', date: '2026-12-08', fields: { 'DATE IN': '12/8', 'FUEL IN': 'FULL' } }]);
  assert.deepStrictEqual(api.writes.map(w => [w.row, w.value]), [[6, '12/8'], [9, 'FULL']]);
});

test('a car or a day that is not on the sheet is reported, and nothing is written for it', async () => {
  const api = fakeApi({ RENTAL26: rental26(['2026-12-08']) });
  const r = await require('../src/gsheet-rental')({ api }).writeDays([
    { num: '99', date: '2026-12-08', fields: { CUSTOMER: 'X' } }, { num: '3', date: '2026-10-01', fields: { CUSTOMER: 'X' } }]);
  assert.match(r[0].missing, /car 99/); assert.match(r[1].missing, /no day block for 2026-10-01/);
  assert.strictEqual(api.writes.length, 0);
});

test('Dent Center: a rental log line goes to the sheet through the API, once', async () => {
  process.env.GSHEET_RENTAL = '1';
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE vehicles (id INTEGER PRIMARY KEY, unit TEXT, year INTEGER, make TEXT, model TEXT, color TEXT, vin TEXT, plate TEXT,
      toll_tag TEXT, registration_due TEXT, status TEXT DEFAULT 'active', stage TEXT DEFAULT 'detailed', location TEXT, location_at TEXT);
    CREATE TABLE vendors (name TEXT, type TEXT);
    CREATE TABLE jobs (id INTEGER PRIMARY KEY, job_no TEXT, gone TEXT);
    CREATE TABLE rental_log (id INTEGER PRIMARY KEY, vehicle_id INTEGER, day TEXT, date_out TEXT, date_in TEXT, fuel_out TEXT, fuel_in TEXT,
      mileage TEXT, customer TEXT, job_no TEXT, updated_at TEXT, updated_by TEXT);`);
  for (const [k, v] of [['gsheet_secret', 's'], ['gsheet_url', 'https://script.google.com/macros/s/x/exec'], ['gsheet_last_full', '2026-01-01'], ['gsheet_script_version', '12']])
    db.prepare('INSERT INTO settings VALUES (?, ?)').run(k, v);
  db.prepare("INSERT INTO vehicles (id, unit) VALUES (1, 'DC15')").run();
  db.prepare("INSERT INTO rental_log (id, vehicle_id, day, date_out, fuel_out, customer, job_no) VALUES (7, 1, '2026-12-08', '12/8', '3/4', 'BOB', 'F302')").run();
  const api = fakeApi({ RENTAL26: rental26(['2026-12-08']) });
  const d = { db, route() {}, send() {}, readBody() {}, readRaw() {}, HttpError: Error, gridRow: () => ({}), JOB_FIELDS: {}, sheetsApi: api };
  const G = require('../src/gsheet')(d);
  const realFetch = global.fetch; let scriptCalls = 0; global.fetch = async () => { scriptCalls++; throw new Error('should not call the sheet script'); };
  try {
    G.dayChanged(7); await G._test.flush();
    assert.deepStrictEqual(api.writes.map(w => [w.row, w.col, w.value]).sort(), [[11, 5, 'BOB'], [12, 5, 'F302'], [5, 5, '12/8'], [7, 5, '3/4']].sort());
    assert.strictEqual(scriptCalls, 0);
    G.dayChanged(7); await G._test.flush(); // nothing changed: nothing written again
    assert.strictEqual(api.writes.length, 4);
    assert.match(db.prepare("SELECT value FROM settings WHERE key = 'gsheet_rental_last'").get().value, /1 of 1/);
  } finally { global.fetch = realFetch; }
});
