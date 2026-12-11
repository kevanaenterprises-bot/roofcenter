// Trash for job documents and car paperwork. Deleting one moves it here instead of removing it: the file stays in storage
// and the row (with what the app read out of it) is kept, so it can be put back exactly as it was for 30 days.
// After that it's removed for good. Paperwork → Trash lists it.
//
// Other modules can listen (onTrash / onRestore) — the Google Drive link uses this to mirror deletes.
const DAYS = 30;
const TABLE = { doc: 'documents', vdoc: 'vehicle_documents' };
const PARENT = { doc: ['job_id', 'jobs'], vdoc: ['vehicle_id', 'vehicles'] };

module.exports = function trash(d) {
  const { db, storage } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS doc_trash (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, orig_id INTEGER NOT NULL, parent_id INTEGER NOT NULL,
    filename TEXT, doc_kind TEXT, storage_key TEXT NOT NULL, row_json TEXT NOT NULL, reads_json TEXT,
    deleted_by TEXT, reason TEXT, deleted_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`);
  const listeners = { trash: [], restore: [] };
  const fire = (ev, ...a) => { for (const f of listeners[ev]) { try { f(...a); } catch (e) { console.error(`[trash] ${ev} listener:`, e.message); } } };

  // Move a document (kind 'doc') or car paperwork (kind 'vdoc') to the trash. reason 'drive' = it was deleted in Google Drive.
  function put(kind, id, { by = null, reason = null } = {}) {
    if (!TABLE[kind]) throw new Error('Unknown kind ' + kind);
    const row = db.prepare(`SELECT * FROM ${TABLE[kind]} WHERE id = ?`).get(id);
    if (!row) return null;
    const reads = kind === 'doc' ? db.prepare('SELECT * FROM pdf_reads WHERE document_id = ?').all(id) : [];
    let trashId;
    db.exec('BEGIN');
    try {
      trashId = Number(db.prepare(`INSERT INTO doc_trash (kind, orig_id, parent_id, filename, doc_kind, storage_key, row_json, reads_json, deleted_by, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(kind, row.id, row[PARENT[kind][0]], row.filename, row.kind, row.storage_key,
        JSON.stringify(row), reads.length ? JSON.stringify(reads) : null, by, reason).lastInsertRowid);
      db.prepare(`DELETE FROM ${TABLE[kind]} WHERE id = ?`).run(row.id);
      // its reads leave with it, so a deleted file can't leave a problem on the job; they come back if it's put back
      if (kind === 'doc') db.prepare('DELETE FROM pdf_reads WHERE document_id = ?').run(row.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    fire('trash', `${kind}:${row.id}`, { reason });
    return trashId;
  }

  const insertRow = (table, obj) => {
    const cols = Object.keys(obj);
    db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map(c => obj[c]));
  };
  // Put it back where it was, with the same id, so links to it keep working
  function restore(trashId) {
    const t = db.prepare('SELECT * FROM doc_trash WHERE id = ?').get(trashId);
    if (!t) throw new d.HttpError(404, 'That file is no longer in the trash');
    const [col, parent] = PARENT[t.kind];
    if (!db.prepare(`SELECT 1 FROM ${parent} WHERE id = ?`).get(t.parent_id))
      throw new d.HttpError(409, `The ${t.kind === 'doc' ? 'job' : 'car'} this file belonged to has been deleted, so it can't be put back`);
    const row = JSON.parse(t.row_json);
    if (row[col] !== t.parent_id) row[col] = t.parent_id;
    db.exec('BEGIN');
    try {
      insertRow(TABLE[t.kind], row);
      for (const r of JSON.parse(t.reads_json || '[]')) insertRow('pdf_reads', r);
      db.prepare('DELETE FROM doc_trash WHERE id = ?').run(t.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    fire('restore', `${t.kind}:${t.orig_id}`);
    return { kind: t.kind, id: t.orig_id, parent_id: t.parent_id };
  }

  // Remove for good what has been in the trash longer than 30 days
  async function purge(now = Date.now()) {
    const cutoff = new Date(now - DAYS * 864e5).toISOString();
    const old = db.prepare('SELECT id, storage_key FROM doc_trash WHERE deleted_at < ?').all(cutoff);
    for (const t of old) {
      // a file still used by a live row (shouldn't happen) is left in storage
      const used = db.prepare('SELECT 1 FROM documents WHERE storage_key = ? UNION SELECT 1 FROM vehicle_documents WHERE storage_key = ?').get(t.storage_key, t.storage_key);
      if (!used && storage) await storage.remove(t.storage_key).catch(() => {});
      db.prepare('DELETE FROM doc_trash WHERE id = ?').run(t.id);
    }
    return old.length;
  }

  function list() {
    return db.prepare(`SELECT t.id, t.kind, t.orig_id, t.parent_id, t.filename, t.doc_kind, t.deleted_by, t.reason, t.deleted_at,
        j.job_no, j.customer_name, v.unit
      FROM doc_trash t LEFT JOIN jobs j ON t.kind = 'doc' AND j.id = t.parent_id LEFT JOIN vehicles v ON t.kind = 'vdoc' AND v.id = t.parent_id
      ORDER BY t.deleted_at DESC LIMIT 500`).all().map(t => ({
      ...t, days_left: Math.max(0, Math.ceil((Date.parse(t.deleted_at) + DAYS * 864e5 - Date.now()) / 864e5)),
    }));
  }

  if (d.route) {
    d.route('GET', '/api/trash', d.STAFF, (req, res) => d.send(res, 200, { days: DAYS, items: list() }));
    d.route('POST', '/api/trash/:id/restore', d.STAFF, (req, res, p) => {
      const r = restore(Number(p.id));
      if (r.kind === 'doc' && d.pushGrid) { try { d.pushGrid(r.parent_id); } catch {} }
      d.send(res, 200, { ok: true, ...r });
    });
  }
  if (d.schedule) {
    const run = () => purge().then(n => { if (n) console.log(`[trash] removed ${n} file(s) older than ${DAYS} days`); }).catch(e => console.error('[trash] purge:', e.message));
    setTimeout(run, 60e3).unref?.();
    setInterval(run, 6 * 3600e3).unref?.();
  }

  return { put, restore, purge, list, DAYS, onTrash: f => listeners.trash.push(f), onRestore: f => listeners.restore.push(f) };
};
module.exports.DAYS = DAYS;
