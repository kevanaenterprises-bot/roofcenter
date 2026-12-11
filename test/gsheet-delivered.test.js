// GONE ⇄ DELIVERED tab (src/gsheet-delivered.js) and the Sheets API client (src/gsheet-api.js)
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { normHeader } = require('../src/gsheet');

// A pretend spreadsheet: { TAB: [[row1], [row2], …] }
function fakeApi(book) {
  const calls = [];
  return {
    book, calls,
    configured: () => true,
    async tabs() { return Object.keys(book).map((title, id) => ({ id, title })); },
    async values(tab) { return book[tab].map(r => r.map(v => String(v ?? ''))); },
    async writeRow(tab, row, cells) { calls.push(['write', tab, row]); while (book[tab].length < row) book[tab].push([]); book[tab][row - 1] = cells.map(v => String(v).replace(/^'/, '')); },
    async deleteRow(tab, row) { calls.push(['delete', tab, row]); book[tab].splice(row - 1, 1); },
  };
}
function setup(book, env = {}) {
  Object.assign(process.env, { GSHEET_MOVE_DELIVERED: '1', ...env });
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE gsheet_sync (kind TEXT NOT NULL, ref_id INTEGER NOT NULL, snapshot TEXT, PRIMARY KEY (kind, ref_id));
    CREATE TABLE jobs (id INTEGER PRIMARY KEY, job_no TEXT, gone TEXT);`);
  db.prepare("INSERT INTO jobs VALUES (1, 'F301', NULL), (2, 'F302', NULL), (3, 'F303', '2026-11-30')").run();
  const api = fakeApi(book);
  const D = require('../src/gsheet-delivered')({ db, api, normHeader, log: { error() {} } });
  D._test.seed();
  return { db, api, D, setting: k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '' };
}
const HEAD = ['JOB NUMBER', 'FIRST NAME', 'ZIP', 'GONE'];
const book = () => ({
  MASTER: [HEAD, ['F301', 'Ann', '08540', ''], ['F302', 'Bob', '85001', ''], ['F303', 'Cy', '85002', '11/30/2026']],
  DELIVERED: [['JOB NUMBER', 'GONE', 'FIRST NAME', 'ZIP', 'NOTES'], ['F100', '10/1/2026', 'Old', '85000', '']],
});

test('GONE filled in: the row moves to the bottom of DELIVERED, matched by header, and leaves MASTER', async () => {
  const { db, api, D } = setup(book());
  db.prepare("UPDATE jobs SET gone = '2026-12-08' WHERE id = 1").run();
  D.check(1); await D.flush();
  assert.deepStrictEqual(api.book.MASTER.map(r => r[0]), ['JOB NUMBER', 'F302', 'F303']);
  assert.deepStrictEqual(api.book.DELIVERED[2], ['F301', '', 'Ann', '08540', '']); // leading zero kept
});

test('GONE cleared: the row comes back to MASTER', async () => {
  const b = book(); b.DELIVERED.push(['F303', '11/30/2026', 'Cy', '85002', 'came back']);
  b.MASTER.pop(); b.MASTER[0] = [...HEAD, 'NOTES'];
  const { db, api, D } = setup(b);
  db.prepare('UPDATE jobs SET gone = NULL WHERE id = 3').run();
  D.check(3); await D.flush();
  assert.deepStrictEqual(api.book.DELIVERED.map(r => r[0]), ['JOB NUMBER', 'F100']);
  assert.deepStrictEqual(api.book.MASTER.at(-1), ['F303', 'Cy', '85002', '11/30/2026', 'came back']);
});

test('switching it on moves nothing that was already gone', async () => {
  const { api, D } = setup(book());
  D.check(3); await D.flush();
  assert.strictEqual(api.calls.length, 0);
});

test('a column DELIVERED does not have: nothing moves, and the error names it', async () => {
  const b = book(); b.DELIVERED[0] = ['JOB NUMBER', 'GONE', 'FIRST NAME']; // no ZIP
  const { db, api, D, setting } = setup(b);
  db.prepare("UPDATE jobs SET gone = '2026-12-08' WHERE id = 1").run();
  D.check(1); await D.flush();
  assert.strictEqual(api.calls.length, 0);
  assert.match(setting('gsheet_delivered_error'), /no column for ZIP/);
  assert.strictEqual(D._test.queue.size, 1); // tried again later
});

test('DELIVERED must be a job tab (A1 = JOB NUMBER) so later updates still find the row', async () => {
  const b = book(); b.DELIVERED[0] = ['GONE', 'JOB NUMBER', 'FIRST NAME', 'ZIP'];
  const { db, api, D, setting } = setup(b);
  db.prepare("UPDATE jobs SET gone = '2026-12-08' WHERE id = 1").run();
  D.check(1); await D.flush();
  assert.strictEqual(api.calls.length, 0);
  assert.match(setting('gsheet_delivered_error'), /A1 of DELIVERED/);
});

test('already on DELIVERED (a retry after a half-finished move): just removed from MASTER, not added twice', async () => {
  const b = book(); b.DELIVERED.push(['F301', '', 'Ann', '08540', '']);
  const { db, api, D } = setup(b);
  db.prepare("UPDATE jobs SET gone = '2026-12-08' WHERE id = 1").run();
  D.check(1); await D.flush();
  assert.deepStrictEqual(api.calls, [['delete', 'MASTER', 2]]);
  assert.strictEqual(api.book.DELIVERED.filter(r => r[0] === 'F301').length, 1);
});

test('off unless GSHEET_MOVE_DELIVERED is set', async () => {
  const { db, api, D } = setup(book(), { GSHEET_MOVE_DELIVERED: '' });
  db.prepare("UPDATE jobs SET gone = '2026-12-08' WHERE id = 1").run();
  D.check(1); await D.flush();
  assert.strictEqual(api.calls.length, 0);
  process.env.GSHEET_MOVE_DELIVERED = '1';
});

test('Sheets API client: signs in as the service account and calls the sheet with its token', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = JSON.stringify({ client_email: 'dc@x.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://token.test/' });
  const seen = [];
  const fetch = async (url, o) => {
    seen.push(url);
    if (url === 'https://token.test/') {
      const jwt = new URLSearchParams(o.body).get('assertion').split('.');
      assert.ok(crypto.verify('RSA-SHA256', Buffer.from(jwt[0] + '.' + jwt[1]), publicKey, Buffer.from(jwt[2], 'base64url')));
      assert.strictEqual(JSON.parse(Buffer.from(jwt[1], 'base64url')).iss, 'dc@x.iam.gserviceaccount.com');
      return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
    }
    assert.strictEqual(o.headers.Authorization, 'Bearer tok');
    return { ok: true, status: 200, json: async () => ({ values: [['JOB NUMBER'], ['F1']] }) };
  };
  const api = require('../src/gsheet-api')({ key: Buffer.from(key).toString('base64'), sheetId: 'SHEET1', fetch });
  assert.deepStrictEqual(await api.values("NOV '26"), [['JOB NUMBER'], ['F1']]);
  await api.values('MASTER');
  assert.strictEqual(seen.filter(u => u === 'https://token.test/').length, 1); // token reused
  assert.ok(seen[1].includes('SHEET1/values/') && seen[1].includes(encodeURIComponent("'NOV ''26'")));
  assert.strictEqual(api._test.colLetter(28), 'AB');
});

test('after a restart, a move that was waiting is picked up again', async () => {
  const { db, api, D } = setup(book());
  db.prepare("UPDATE jobs SET gone = '2026-12-08' WHERE id = 1").run(); // GONE set, then the server restarted before the move
  D._test.catchUp();
  assert.ok(D._test.queue.has(1));
  await D.flush();
  assert.ok(api.book.DELIVERED.some(r => r[0] === 'F301'));
  assert.ok(!api.book.MASTER.some(r => r[0] === 'F301'));
});
