// PARTS ORDERED / PARTS ETA go from the Customers sheet row to the Google Sheet's job tabs, and are read-only there
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');

test('PARTS ORDERED / PARTS ETA are sent to the sheet from the grid row, and edits to them on the sheet are ignored', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE vehicles (id INTEGER PRIMARY KEY, unit TEXT, year INTEGER, make TEXT, model TEXT);
    CREATE TABLE vendors (name TEXT, type TEXT);
    CREATE TABLE jobs (id INTEGER PRIMARY KEY, job_no TEXT, gone TEXT, notes TEXT, rental_vehicle_id INTEGER, created_at TEXT, date_in TEXT);`);
  db.prepare("INSERT INTO jobs (id, job_no) VALUES (1, 'F301')").run();
  const grid = { parts_ordered: '12/8/26 9:47 AM MH', parts_eta: '12/12' };
  const G = require('../src/gsheet')({ db, route() {}, send() {}, readBody() {}, readRaw() {}, HttpError: Error, JOB_FIELDS: {}, gridRow: () => grid });
  const cells = G._test.jobCells(db.prepare('SELECT * FROM jobs WHERE id = 1').get());
  assert.deepStrictEqual([cells.parts_ordered.v, cells.parts_eta.v], ['12/8/26 9:47 AM MH', '12/12']);
  assert.strictEqual(G._test.readCell('parts_eta', '1/1', {}), undefined); // typed on the sheet: not taken
  assert.strictEqual(require('../src/gsheet').JOB_HEADERS['PARTS ORDERED'], 'parts_ordered');
});
