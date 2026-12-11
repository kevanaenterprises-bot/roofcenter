// Trash for documents + delete mirroring with the Google Drive script (src/trash.js, src/gdrive.js)
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE jobs (id INTEGER PRIMARY KEY, job_no TEXT, customer_name TEXT);
    CREATE TABLE vehicles (id INTEGER PRIMARY KEY, unit TEXT, year INTEGER, make TEXT, model TEXT);
    CREATE TABLE documents (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL, storage_key TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT, size INTEGER,
      kind TEXT NOT NULL DEFAULT 'other', note TEXT, source TEXT NOT NULL DEFAULT 'upload', uploaded_by TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
    CREATE TABLE vehicle_documents (id INTEGER PRIMARY KEY AUTOINCREMENT, vehicle_id INTEGER NOT NULL, storage_key TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT, size INTEGER,
      kind TEXT NOT NULL DEFAULT 'other', note TEXT, uploaded_by TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
    CREATE TABLE pdf_reads (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL, document_id INTEGER, doc_kind TEXT, summary TEXT, created_by TEXT, created_at TEXT);
    CREATE TABLE receipt_files (id INTEGER PRIMARY KEY, record_id INTEGER, job_cost_id INTEGER, office_expense_id INTEGER, storage_key TEXT, mime TEXT, created_at TEXT);
    CREATE TABLE records (id INTEGER PRIMARY KEY, vehicle_id INTEGER, date TEXT, category TEXT, vendor TEXT, cost REAL);
    CREATE TABLE job_costs (id INTEGER PRIMARY KEY, job_id INTEGER, date TEXT, category TEXT, vendor TEXT, amount REAL);
    CREATE TABLE office_expenses (id INTEGER PRIMARY KEY, account_id INTEGER, date TEXT, vendor TEXT, amount INTEGER);
    CREATE TABLE acct_accounts (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE inspections (id INTEGER PRIMARY KEY, job_id INTEGER, type TEXT, status TEXT, pdf_key TEXT, signed_at TEXT);
    INSERT INTO settings VALUES ('gdrive_secret', 's3cret');
    INSERT INTO jobs VALUES (1, 'F325', 'SALOME RODRIGUEZ LOPEZ'), (2, 'F327', 'SAMANTHA BELTRAN');
    INSERT INTO vehicles VALUES (12, '#12', 2024, 'Kia', 'K5');`);
  const removed = [];
  const storage = { remove: async k => { removed.push(k); }, get: async () => Buffer.from('x') };
  const routes = {};
  class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
  const route = (m, p, roles, h) => { routes[m + ' ' + p] = h; };
  const call = async (m, p, body, params = {}) => {
    let out;
    const res = { body: null };
    const req = { headers: { 'x-dc-secret': 's3cret' } };
    const send = (r, code, b) => { out = { code, ...b }; };
    ctx.send = send;
    await routes[m + ' ' + p](Object.assign(req, { body }), res, params, { name: 'Admin', role: 'admin' }, new URL('http://x' + p));
    return out;
  };
  const ctx = { db, storage, route, HttpError, STAFF: ['admin', 'office'], send: null,
    readRaw: async req => Buffer.from(JSON.stringify(req.body || {})), readBody: async req => req.body || {} };
  ctx.send = () => {};
  const TRASH = require('../src/trash')({ ...ctx, send: (...a) => ctx.send(...a) });
  const GD = require('../src/gdrive')({ ...ctx, send: (...a) => ctx.send(...a), TRASH, findJobByNo: () => { throw new Error('none'); }, findVehicleByFleetNo: () => { throw new Error('none'); },
    jobNumber: id => 'F' + id, keyOf: s => String(s).toUpperCase(), CATEGORIES: {}, JOB_COST_TYPES: {}, INSPECTION_TYPES: {} });
  const doc = (job, name, kind = 'authorization') => Number(db.prepare('INSERT INTO documents (job_id, storage_key, filename, kind) VALUES (?, ?, ?, ?)').run(job, 'k/' + name, name, kind).lastInsertRowid);
  const link = (driveId, key, dir = 'out') => db.prepare("INSERT INTO gdrive_files (drive_id, item_key, direction, name, folder) VALUES (?, ?, ?, 'f', 'DIRECTION TO PAY')").run(driveId, key, dir);
  const state = id => db.prepare('SELECT state FROM gdrive_files WHERE drive_id = ?').get(id)?.state;
  return { db, TRASH, GD, call, doc, link, state, removed };
}

test('deleting a document moves it to the trash with its reads, and putting it back restores both', () => {
  const { db, TRASH, doc } = setup();
  const id = doc(1, 'DTP.pdf');
  db.prepare("INSERT INTO pdf_reads (job_id, document_id, doc_kind, summary) VALUES (1, ?, 'estimate', '{}')").run(id);
  const t = TRASH.put('doc', id, { by: 'Lauren' });
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM documents').get().n, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM pdf_reads').get().n, 0);
  const list = TRASH.list();
  assert.strictEqual(list[0].job_no, 'F325');
  assert.strictEqual(list[0].days_left, 30);
  TRASH.restore(t);
  const back = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  assert.strictEqual(back.filename, 'DTP.pdf');
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM pdf_reads WHERE document_id = ?').get(id).n, 1);
  assert.strictEqual(TRASH.list().length, 0);
});

test('the trash is emptied after 30 days, and the stored file removed then', async () => {
  const { db, TRASH, doc, removed } = setup();
  TRASH.put('doc', doc(1, 'old.pdf'));
  assert.strictEqual(await TRASH.purge(Date.now() + 29 * 864e5), 0);
  assert.deepStrictEqual(removed, []);
  assert.strictEqual(await TRASH.purge(Date.now() + 31 * 864e5), 1);
  assert.deepStrictEqual(removed, ['k/old.pdf']);
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM doc_trash').get().n, 0);
});

test('deleted in Dent Center → the script is asked to trash the Drive copy; putting it back re-sends it', async () => {
  const { TRASH, GD, call, doc, link, state } = setup();
  const id = doc(1, 'DTP.pdf'); link('drv1', 'doc:' + id);
  const t = TRASH.put('doc', id, { by: 'Lauren' });
  assert.strictEqual(state('drv1'), 'trash');
  const list = await call('GET', '/api/integrations/gdrive/trash');
  assert.deepStrictEqual(list.items.map(i => i.drive_id), ['drv1']);
  await call('POST', '/api/integrations/gdrive/trashed', { drive_id: 'drv1' });
  assert.strictEqual(state('drv1'), 'trashed');
  TRASH.restore(t);
  assert.strictEqual(state('drv1'), undefined); // link dropped …
  assert.ok(GD.outbox(10).items.some(i => i.key === 'doc:' + id)); // … so it goes to Drive again
});

test('put back before the script ran: the Drive copy is kept and stays linked', () => {
  const { TRASH, doc, link, state } = setup();
  const id = doc(1, 'DTP.pdf'); link('drv1', 'doc:' + id);
  TRASH.restore(TRASH.put('doc', id));
  assert.strictEqual(state('drv1'), null);
});

test('deleted in Drive → Dent Center trash; restored in Drive → put back here', async () => {
  const { db, call, doc, link, state, TRASH } = setup();
  const a = doc(1, 'a.pdf'), b = doc(2, 'b.pdf');
  link('drvA', 'doc:' + a, 'in'); link('drvB', 'doc:' + b);
  // first run only takes stock
  let r = await call('POST', '/api/integrations/gdrive/present', { ids: ['drvA', 'drvB'], complete: true });
  assert.strictEqual(r.baseline, 0);
  r = await call('POST', '/api/integrations/gdrive/present', { ids: ['drvB'], complete: true });
  assert.strictEqual(r.removed, 1);
  assert.strictEqual(state('drvA'), 'gone');
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM documents').get().n, 1);
  assert.strictEqual(TRASH.list()[0].reason, 'drive');
  // nothing is asked of Drive for a file that was deleted there
  assert.strictEqual((await call('GET', '/api/integrations/gdrive/trash')).items.length, 0);
  r = await call('POST', '/api/integrations/gdrive/present', { ids: ['drvA', 'drvB'], complete: true });
  assert.strictEqual(r.restored, 1);
  assert.strictEqual(state('drvA'), null);
  assert.ok(db.prepare('SELECT 1 FROM documents WHERE id = ?').get(a));
});

test('first run leaves files that were already missing from Drive alone, and they can be re-sent', async () => {
  const { db, call, doc, link, state, GD } = setup();
  const a = doc(1, 'image.jpg'); link('drvA', 'doc:' + a);
  const r = await call('POST', '/api/integrations/gdrive/present', { ids: ['other'], complete: true });
  assert.strictEqual(r.baseline, 1);
  assert.strictEqual(state('drvA'), 'missing_before');
  assert.ok(db.prepare('SELECT 1 FROM documents WHERE id = ?').get(a));
  await call('POST', '/api/integrations/gdrive/missing-before', { action: 'resend' });
  assert.ok(GD.outbox(10).items.some(i => i.key === 'doc:' + a));
});

test('many files missing at once are held for an admin, not deleted', async () => {
  const { db, call, doc, link } = setup();
  const ids = [];
  for (let i = 0; i < 30; i++) { const d = doc(1, `f${i}.pdf`); link('drv' + i, 'doc:' + d); ids.push('drv' + i); }
  await call('POST', '/api/integrations/gdrive/present', { ids, complete: true }); // baseline
  let r = await call('POST', '/api/integrations/gdrive/present', { ids: ids.slice(0, 5), complete: true });
  assert.strictEqual(r.held, 25);
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM documents').get().n, 30);
  // an empty listing never deletes anything
  r = await call('POST', '/api/integrations/gdrive/present', { ids: [], complete: true });
  assert.strictEqual(r.removed, 0);
  await call('POST', '/api/integrations/gdrive/hold', { action: 'trash' });
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM documents').get().n, 5);
});
