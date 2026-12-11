// Two-way link with the company's Google Drive folder (ARIZONA DC 2026 FOLDER and its subfolders), through a small
// Apps Script (gsheet/DentCenterDrive.gs) that runs every 5 minutes in Google. The script and Dent Center share a secret.
//
//  Drive → Dent Center: the script lists the files in each known subfolder and asks /check which are new. Dent Center works
//    out where each one goes from the folder (what it is) and the job / fleet number in the file name or in the name of the
//    subfolder it's in (F301.pdf, "F301 - scope.pdf", JOBS/F301/…). New ones are uploaded and filed:
//      job folders → the job's Documents · DC RENTAL CARS / RENTAL INVOICES & PARTS / FUEL RECEIPTS → the car's Paperwork.
//    Files whose number doesn't match anything yet are listed under Settings → Connections and retried on every run.
//  Dent Center → Drive: /outbox lists what Dent Center has that Drive doesn't (job documents, car paperwork, receipts,
//    office-expense receipts, signed condition reports and rental agreements). The script downloads each one, saves it in the
//    matching folder named with the job / fleet number, and confirms with /sent.
//  Every file that has gone either way is remembered (gdrive_files), so nothing is copied back the way it came.
//  Deletes (job documents and car paperwork):
//    Dent Center → Drive: a file deleted in Dent Center goes to Dent Center's trash (src/trash.js, 30 days) and /trash
//      asks the script to move its Drive copy to Drive's trash (also 30 days); /trashed confirms.
//    Drive → Dent Center: every run the script sends /present, the ids of every file in the folders. A file Dent Center
//      linked that isn't there any more (deleted, or moved out of the folders) goes to Dent Center's trash.
//      If a lot go missing at once (a folder renamed or moved, say), nothing is deleted: it's held for an admin to decide.
//    Putting a file back from Dent Center's trash sends it to Drive again if its Drive copy was trashed.
//    Receipts and signed reports aren't deleted either way. Edits aren't synced.
const crypto = require('node:crypto');

// Drive folder → where its files go. Matched on the folder name, ignoring case, spaces and punctuation.
const FOLDERS = [
  { name: 'JOBS', to: 'job', kind: 'other' },
  { name: 'DIRECTION TO PAY', to: 'job', kind: 'authorization' },
  { name: 'ESTIMATES', to: 'job', kind: 'estimate' },
  { name: 'SCOPE SHEETS', to: 'job', kind: 'scope_sheet' },
  { name: 'REPAIR AGREEMENTS', to: 'job', kind: 'repair_agreement' },
  { name: 'PARTS INVOICES', to: 'job', kind: 'parts_invoice' },
  { name: 'PARTS CREDIT', to: 'job', kind: 'parts_credit' },
  { name: 'PAYMENTS- CK COPIES', to: 'job', kind: 'check' },
  { name: 'POP', to: 'job', kind: 'pop' },
  { name: 'RENTAL AGREEMENTS', to: 'job', kind: 'rental_agreement' },
  { name: 'RENTAL POP', to: 'job', kind: 'rental_pop' },
  { name: 'DC RENTAL CARS', to: 'vehicle', kind: 'other' },
  { name: 'RENTAL INVOICES & PARTS', to: 'vehicle', kind: 'invoice' },
  { name: 'FUEL RECEIPTS', to: 'vehicle', kind: 'fuel_receipt' },
  { name: 'OFFICE EXPENSES', to: 'office' }, // Dent Center → Drive only: an office expense needs an amount and an account
];
const fkey = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9&]/g, '');
const FOLDER_BY_KEY = new Map(FOLDERS.map(f => [fkey(f.name), f]));
// Dent Center document type → Drive folder (anything not listed goes to JOBS/<job #>)
const JOB_KIND_FOLDER = { authorization: 'DIRECTION TO PAY', estimate: 'ESTIMATES', supplement: 'ESTIMATES', scope_sheet: 'SCOPE SHEETS',
  repair_agreement: 'REPAIR AGREEMENTS', parts_invoice: 'PARTS INVOICES', parts_credit: 'PARTS CREDIT', check: 'PAYMENTS- CK COPIES', pop: 'POP',
  rental_agreement: 'RENTAL AGREEMENTS', rental_pop: 'RENTAL POP' };
const VEH_KIND_FOLDER = { fuel_receipt: 'FUEL RECEIPTS', invoice: 'RENTAL INVOICES & PARTS' };
const MIME_EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/gif': 'gif', 'image/webp': 'webp' };

module.exports = function gdrive(d) {
  const { db } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS gdrive_files (
    drive_id TEXT PRIMARY KEY, item_key TEXT, direction TEXT NOT NULL, name TEXT, folder TEXT, label TEXT,
    at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_gdrive_item ON gdrive_files(item_key)');
  // state: NULL = linked · 'trash' = deleted in Dent Center, Drive copy waiting to be trashed · 'trashed' = done
  //        'trash_failed' = Drive wouldn't trash it (see note) · 'gone' = deleted in Drive, moved to Dent Center's trash
  if (!db.prepare('PRAGMA table_info(gdrive_files)').all().some(c => c.name === 'state')) {
    db.exec('ALTER TABLE gdrive_files ADD COLUMN state TEXT');
    db.exec('ALTER TABLE gdrive_files ADD COLUMN note TEXT');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS gdrive_unmatched (drive_id TEXT PRIMARY KEY, name TEXT, folder TEXT, sub TEXT, reason TEXT, url TEXT,
    at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`);
  const setting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
  const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v == null ? '' : String(v));
  const secret = () => process.env.GDRIVE_SECRET || setting('gdrive_secret');
  const SYSTEM = { id: null, name: 'Google Drive', role: 'admin' };

  const checkSecret = req => {
    const s = secret();
    if (!s) throw new d.HttpError(503, 'The Google Drive link is not set up in Dent Center yet');
    const a = Buffer.from(String(req.headers['x-dc-secret'] || '')), b = Buffer.from(s);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new d.HttpError(401, 'Wrong sync secret');
    setSetting('gdrive_last_in', new Date().toISOString());
  };
  const readJson = async req => { try { return JSON.parse((await d.readRaw(req, 5e6)).toString() || '{}'); } catch { throw new d.HttpError(400, 'Invalid JSON'); } };

  // ---- Drive → Dent Center: where does this file go? ----
  const stripExt = n => String(n || '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
  function resolve(f) {
    const folder = FOLDER_BY_KEY.get(fkey(f.folder));
    if (!folder) return { action: 'skip' };
    if (folder.to === 'office') return { action: 'skip' };
    const base = stripExt(f.name), tokens = base.split(/[\s_,;()[\]]+|\s-\s|–/).map(t => t.trim()).filter(Boolean);
    const tries = [f.sub, base, ...tokens].filter(Boolean);
    if (folder.to === 'job') {
      for (const t of tries) { try { const j = d.findJobByNo(t, SYSTEM); return { action: 'send', folder, job: j, label: `Job ${j.job_no || d.jobNumber(j.id)} · ${j.customer_name}` }; } catch {} }
      return { action: 'unmatched', reason: 'No job number in the file name matches a job in Dent Center. Rename it to start with the job number (e.g. F301.pdf), or put it in a subfolder named with the job number.' };
    }
    // cars: only the subfolder, the whole name, the first word, or a word like #12 / DC12 — so dates and amounts aren't taken for fleet numbers
    const carTries = [f.sub, base, tokens[0], ...tokens.filter(t => /^(#|DC)\s*\d+$/i.test(t))].filter(Boolean);
    let ambiguous = null;
    for (const t of carTries) {
      try { const v = d.findVehicleByFleetNo(t); return { action: 'send', folder, vehicle: v, label: `${v.unit} · ${[v.year, v.make, v.model].filter(Boolean).join(' ')}` }; }
      catch (e) { if (/More than one car/.test(e.message)) ambiguous = e.message; }
    }
    return { action: 'unmatched', reason: ambiguous || 'No fleet number in the file name matches a car. Rename it to start with the fleet number (e.g. 12.pdf or DC 12 - title.pdf), or put it in a subfolder named with the fleet number.' };
  }
  const known = id => db.prepare('SELECT 1 FROM gdrive_files WHERE drive_id = ?').get(String(id));
  const unmatch = (f, reason) => db.prepare(`INSERT INTO gdrive_unmatched (drive_id, name, folder, sub, reason, url) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(drive_id) DO UPDATE SET name = excluded.name, folder = excluded.folder, sub = excluded.sub, reason = excluded.reason, url = excluded.url`)
    .run(String(f.id), String(f.name || '').slice(0, 200), String(f.folder || '').slice(0, 80), f.sub ? String(f.sub).slice(0, 80) : null, reason, f.url ? String(f.url).slice(0, 300) : null);

  d.route('POST', '/api/integrations/gdrive/check', null, async (req, res) => {
    checkSecret(req);
    const b = await readJson(req), out = [], seen = new Set();
    for (const f of (b.files || []).slice(0, 1000)) {
      if (!f || !f.id) continue;
      seen.add(String(f.id));
      if (known(f.id)) { out.push({ id: f.id, action: 'skip' }); continue; }
      const r = resolve(f);
      if (r.action === 'unmatched') unmatch(f, r.reason);
      else db.prepare('DELETE FROM gdrive_unmatched WHERE drive_id = ?').run(String(f.id));
      out.push({ id: f.id, action: r.action, reason: r.reason, to: r.label });
    }
    // files that left the folders (deleted, moved away) drop off the "couldn't file" list
    if (b.complete) for (const u of db.prepare('SELECT drive_id FROM gdrive_unmatched').all()) if (!seen.has(u.drive_id)) db.prepare('DELETE FROM gdrive_unmatched WHERE drive_id = ?').run(u.drive_id);
    d.send(res, 200, { ok: true, results: out });
  });
  d.route('POST', '/api/integrations/gdrive/upload', null, async (req, res, p, me, url) => {
    checkSecret(req);
    const q = url.searchParams, f = { id: q.get('id'), name: q.get('name'), folder: q.get('folder'), sub: q.get('sub') };
    if (!f.id) throw new d.HttpError(400, 'Missing file id');
    if (known(f.id)) return d.send(res, 200, { ok: true, skipped: true });
    const r = resolve(f);
    if (r.action !== 'send') throw new d.HttpError(400, r.reason || 'This folder is not filed into Dent Center');
    const buf = await d.readRaw(req, 30e6);
    let name = d.safeName(f.name);
    if (!/\.[A-Za-z0-9]{2,5}$/.test(name)) name += '.' + (MIME_EXT[String(req.headers['content-type'] || '').split(';')[0]] || 'pdf');
    let key;
    if (r.job) {
      const docId = await d.saveDocument(r.job.id, buf, name, { kind: r.folder.kind, note: 'From Google Drive · ' + r.folder.name, source: 'drive', by: 'Google Drive' });
      key = 'doc:' + docId;
      if (r.folder.kind === 'estimate') {
        // a CCC estimate PDF from ESTIMATES is read like one uploaded in Documents: the estimate's lines go to the repair
        // order and the price-chart / count-sheet checks, and the job's blanks (claim #, VIN, Estimate $…) fill in
        if (d.readDocumentPdf && d.isPdf && d.isPdf(buf)) {
          try { await d.readDocumentPdf(db.prepare('SELECT * FROM documents WHERE id = ?').get(docId), r.job, 'Google Drive'); }
          catch (e) { console.warn(`[gdrive] couldn't read ${name} as an estimate: ${e.message}`); }
        }
        // its adjuster fills the job's blank Adjuster / Adj Phone / Adj Email (also for printouts that aren't CCC's)
        if (d.fillAdjusterFromPdf) await d.fillAdjusterFromPdf(r.job.id, buf, 'Google Drive (adjuster from estimate)');
      }
    } else key = 'vdoc:' + await d.saveVehicleDocBuf(r.vehicle, buf, name, { kind: r.folder.kind, note: 'From Google Drive · ' + r.folder.name, by: 'Google Drive' });
    db.prepare('INSERT OR IGNORE INTO gdrive_files (drive_id, item_key, direction, name, folder, label) VALUES (?, ?, ?, ?, ?, ?)').run(String(f.id), key, 'in', name, r.folder.name, r.label);
    db.prepare('DELETE FROM gdrive_unmatched WHERE drive_id = ?').run(String(f.id));
    d.send(res, 201, { ok: true, to: r.label });
  });

  // ---- Dent Center → Drive ----
  const sent = key => db.prepare('SELECT 1 FROM gdrive_files WHERE item_key = ?').get(key);
  const ext = (name, mime) => (/\.[A-Za-z0-9]{2,5}$/.test(name || '') ? '' : '.' + (MIME_EXT[mime] || 'pdf'));
  const jobNo = j => j.job_no || d.jobNumber(j.id);
  const startsWithNo = (name, no) => d.keyOf(String(name).split(/[\s_\-–]+/)[0]) === d.keyOf(no);
  const named = (no, name) => (startsWithNo(name, no) ? name : `${no} - ${name}`);
  const clean = s => String(s ?? '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const money = c => (c == null ? '' : '$' + Number(c).toFixed(2));
  // Everything Dent Center has that isn't in Drive yet, oldest first
  function outbox(limit) {
    const items = [], since = setting('gdrive_out_since') || '0000';
    const push = it => { if (!sent(it.key)) items.push(it); };
    for (const x of db.prepare(`SELECT d.id, d.filename, d.kind, d.mime, d.created_at, j.id AS jid, j.job_no FROM documents d JOIN jobs j ON j.id = d.job_id WHERE d.created_at >= ? ORDER BY d.id`).all(since)) {
      const no = jobNo({ id: x.jid, job_no: x.job_no }), folder = JOB_KIND_FOLDER[x.kind];
      push({ key: 'doc:' + x.id, at: x.created_at, folder: folder || 'JOBS', sub: folder ? '' : no, name: clean(named(no, x.filename)), label: `Job ${no}` });
    }
    for (const x of db.prepare(`SELECT d.id, d.filename, d.kind, d.created_at, v.unit FROM vehicle_documents d JOIN vehicles v ON v.id = d.vehicle_id WHERE d.created_at >= ? ORDER BY d.id`).all(since)) {
      const folder = VEH_KIND_FOLDER[x.kind];
      push({ key: 'vdoc:' + x.id, at: x.created_at, folder: folder || 'DC RENTAL CARS', sub: folder ? '' : clean(x.unit), name: clean(named(x.unit, x.filename)), label: x.unit });
    }
    for (const x of db.prepare(`SELECT f.id, f.mime, f.created_at, r.date, r.category, r.vendor, r.cost, v.unit FROM receipt_files f JOIN records r ON r.id = f.record_id JOIN vehicles v ON v.id = r.vehicle_id WHERE f.created_at >= ? ORDER BY f.id`).all(since)) {
      const label = d.CATEGORIES[x.category]?.label || x.category;
      push({ key: 'rf:' + x.id, at: x.created_at, folder: x.category === 'fuel' ? 'FUEL RECEIPTS' : 'RENTAL INVOICES & PARTS', sub: '',
        name: clean([x.unit, x.date, label, x.vendor, money(x.cost)].filter(Boolean).join(' - ')) + ext('', x.mime), label: x.unit });
    }
    for (const x of db.prepare(`SELECT f.id, f.mime, f.created_at, c.date, c.category, c.vendor, c.amount, j.id AS jid, j.job_no FROM receipt_files f JOIN job_costs c ON c.id = f.job_cost_id JOIN jobs j ON j.id = c.job_id WHERE f.created_at >= ? ORDER BY f.id`).all(since)) {
      const no = jobNo({ id: x.jid, job_no: x.job_no });
      push({ key: 'rf:' + x.id, at: x.created_at, folder: x.category === 'parts' ? 'PARTS INVOICES' : 'JOBS', sub: x.category === 'parts' ? '' : no,
        name: clean([no, x.date, d.JOB_COST_TYPES[x.category] || x.category, x.vendor, money(x.amount)].filter(Boolean).join(' - ')) + ext('', x.mime), label: `Job ${no}` });
    }
    for (const x of db.prepare(`SELECT f.id, f.mime, f.created_at, o.date, o.vendor, o.amount, a.name AS acct FROM receipt_files f JOIN office_expenses o ON o.id = f.office_expense_id JOIN acct_accounts a ON a.id = o.account_id WHERE f.created_at >= ? ORDER BY f.id`).all(since)) {
      push({ key: 'rf:' + x.id, at: x.created_at, folder: 'OFFICE EXPENSES', sub: '', name: clean([x.date, x.acct, x.vendor, money(x.amount / 100)].filter(Boolean).join(' - ')) + ext('', x.mime), label: 'Office expense' });
    }
    for (const x of db.prepare(`SELECT i.id, i.type, i.signed_at, j.id AS jid, j.job_no FROM inspections i JOIN jobs j ON j.id = i.job_id WHERE i.status = 'signed' AND i.pdf_key IS NOT NULL AND i.signed_at >= ? ORDER BY i.id`).all(since)) {
      const no = jobNo({ id: x.jid, job_no: x.job_no }), drop = x.type === 'rental_dropoff';
      push({ key: 'insp:' + x.id, at: x.signed_at, folder: drop ? 'RENTAL AGREEMENTS' : 'JOBS', sub: drop ? '' : no,
        name: `${no} - ${drop ? 'Rental agreement & drop-off report' : (d.INSPECTION_TYPES[x.type]?.label || x.type) + ' report'} (signed ${String(x.signed_at).slice(0, 10)}).pdf`, label: `Job ${no}` });
    }
    items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return { total: items.length, items: items.slice(0, limit).map(({ at, ...it }) => it) };
  }
  async function fileFor(key) {
    const [kind, idS] = String(key).split(':'), id = Number(idS);
    const row = kind === 'doc' ? db.prepare('SELECT storage_key AS k, mime FROM documents WHERE id = ?').get(id)
      : kind === 'vdoc' ? db.prepare('SELECT storage_key AS k, mime FROM vehicle_documents WHERE id = ?').get(id)
      : kind === 'rf' ? db.prepare('SELECT storage_key AS k, mime FROM receipt_files WHERE id = ?').get(id)
      : kind === 'insp' ? db.prepare("SELECT pdf_key AS k, 'application/pdf' AS mime FROM inspections WHERE id = ?").get(id) : null;
    if (!row || !row.k) throw new d.HttpError(404, 'That file is no longer in Dent Center');
    return { buf: await d.storage.get(row.k), mime: row.mime || 'application/octet-stream' };
  }
  d.route('GET', '/api/integrations/gdrive/outbox', null, (req, res, p, me, url) => {
    checkSecret(req);
    d.send(res, 200, { ok: true, ...outbox(Math.min(Number(url.searchParams.get('limit')) || 20, 50)) });
  });
  d.route('GET', '/api/integrations/gdrive/file', null, async (req, res, p, me, url) => {
    checkSecret(req);
    const f = await fileFor(url.searchParams.get('key'));
    d.send(res, 200, f.buf, { 'Content-Type': f.mime });
  });
  d.route('POST', '/api/integrations/gdrive/sent', null, async (req, res) => {
    checkSecret(req);
    const b = await readJson(req);
    if (!b.key || !b.drive_id) throw new d.HttpError(400, 'Missing key or drive_id');
    db.prepare('INSERT OR IGNORE INTO gdrive_files (drive_id, item_key, direction, name, folder, label) VALUES (?, ?, ?, ?, ?, ?)')
      .run(String(b.drive_id), String(b.key), 'out', String(b.name || '').slice(0, 200), String(b.folder || '').slice(0, 80), String(b.label || '').slice(0, 120));
    setSetting('gdrive_last_out', new Date().toISOString());
    d.send(res, 200, { ok: true });
  });
  d.route('POST', '/api/integrations/gdrive/ping', null, async (req, res) => {
    checkSecret(req);
    const b = await readJson(req);
    if (b.folder) setSetting('gdrive_folder', String(b.folder).slice(0, 200));
    if (b.error !== undefined) setSetting('gdrive_last_error', b.error ? `${new Date().toISOString()} ${String(b.error).slice(0, 500)}` : '');
    if (b.done) setSetting('gdrive_last_run', new Date().toISOString());
    if (b.version !== undefined) setSetting('gdrive_script_version', String(Number(b.version) || 0));
    d.send(res, 200, { ok: true, app: 'Dent Center', folders: FOLDERS.map(f => f.name), deletes: true });
  });

  // ---- Deletes ----
  const SCRIPT_VERSION = 2;
  const MIRRORED = "(item_key LIKE 'doc:%' OR item_key LIKE 'vdoc:%')";
  const hold = () => { try { return JSON.parse(setting('gdrive_delete_hold') || 'null'); } catch { return null; } };
  // deleted in Dent Center → its Drive copy goes to Drive's trash on the next run
  if (d.TRASH) {
    d.TRASH.onTrash((key, { reason }) => {
      if (reason === 'drive') return; // it came from Drive's side; nothing to do there
      db.prepare(`UPDATE gdrive_files SET state = 'trash', note = NULL WHERE item_key = ? AND state IS NULL AND drive_id NOT LIKE 'missing:%'`).run(key);
    });
    // put back from Dent Center's trash: if the Drive copy wasn't trashed yet, keep the link; if it was, send the file again
    d.TRASH.onRestore(key => {
      db.prepare(`UPDATE gdrive_files SET state = NULL, note = NULL WHERE item_key = ? AND state = 'trash'`).run(key);
      db.prepare(`DELETE FROM gdrive_files WHERE item_key = ? AND state IN ('trashed', 'trash_failed', 'gone')`).run(key);
    });
  }
  d.route('GET', '/api/integrations/gdrive/trash', null, (req, res) => {
    checkSecret(req);
    d.send(res, 200, { ok: true, items: db.prepare("SELECT drive_id, item_key AS key, name, folder FROM gdrive_files WHERE state = 'trash' ORDER BY at LIMIT 100").all() });
  });
  d.route('POST', '/api/integrations/gdrive/trashed', null, async (req, res) => {
    checkSecret(req);
    const b = await readJson(req);
    if (!b.drive_id) throw new d.HttpError(400, 'Missing drive_id');
    const row = db.prepare('SELECT * FROM gdrive_files WHERE drive_id = ?').get(String(b.drive_id));
    if (!row) return d.send(res, 200, { ok: true });
    if (row.state === 'trash') {
      if (b.error) db.prepare("UPDATE gdrive_files SET state = 'trash_failed', note = ? WHERE drive_id = ?").run(String(b.error).slice(0, 300), row.drive_id);
      else db.prepare("UPDATE gdrive_files SET state = 'trashed', note = NULL WHERE drive_id = ?").run(row.drive_id);
    } else if (row.state == null && !b.error) {
      // it was put back in Dent Center while Drive was trashing it: send it to Drive again
      db.prepare('DELETE FROM gdrive_files WHERE drive_id = ?').run(row.drive_id);
    }
    d.send(res, 200, { ok: true });
  });
  // deleted in Drive → Dent Center's trash. ids = every file in the folders right now (only sent when the listing is complete).
  function present(ids, { allow = false } = {}) {
    const seen = new Set(ids.map(String));
    // back in Drive (put back from Drive's trash): put Dent Center's copy back too, if it's still in the trash
    let restored = 0;
    for (const r of db.prepare(`SELECT drive_id, item_key FROM gdrive_files WHERE state = 'gone' AND ${MIRRORED}`).all()) {
      if (!seen.has(r.drive_id)) continue;
      const [kind, id] = r.item_key.split(':');
      const t = db.prepare("SELECT id FROM doc_trash WHERE kind = ? AND orig_id = ? AND reason = 'drive'").get(kind, Number(id));
      if (!t) continue;
      db.prepare('UPDATE gdrive_files SET state = NULL WHERE drive_id = ?').run(r.drive_id); // first, so the restore keeps this link
      try { d.TRASH.restore(t.id); restored++; } catch (e) { db.prepare("UPDATE gdrive_files SET state = 'gone' WHERE drive_id = ?").run(r.drive_id); }
    }
    const linked = db.prepare(`SELECT drive_id, item_key, name, folder FROM gdrive_files WHERE state IS NULL AND drive_id NOT LIKE 'missing:%' AND ${MIRRORED}`).all();
    const missing = linked.filter(r => !seen.has(r.drive_id));
    // the first run with deletes on only takes stock: files already missing from Drive before then were removed back when
    // deletes weren't synced, so they're left alone in Dent Center
    if (!setting('gdrive_deletes_since')) {
      for (const r of missing) db.prepare("UPDATE gdrive_files SET state = 'missing_before', note = 'Already missing from Drive when delete syncing started' WHERE drive_id = ?").run(r.drive_id);
      setSetting('gdrive_deletes_since', new Date().toISOString());
      return { removed: 0, held: 0, restored, baseline: missing.length };
    }
    const gone = [];
    for (const r of missing) {
      const [kind, id] = r.item_key.split(':');
      const live = db.prepare(`SELECT 1 FROM ${kind === 'doc' ? 'documents' : 'vehicle_documents'} WHERE id = ?`).get(Number(id));
      if (live) gone.push(r);
      else db.prepare("UPDATE gdrive_files SET state = 'gone' WHERE drive_id = ?").run(r.drive_id); // already gone here too
    }
    // a lot missing at once looks like a renamed or moved folder, not deletes: hold it for an admin
    const limit = Math.max(10, Math.ceil(linked.length * 0.1));
    if (gone.length > limit && !allow) {
      setSetting('gdrive_delete_hold', JSON.stringify({ at: new Date().toISOString(), count: gone.length,
        files: gone.slice(0, 500).map(r => ({ drive_id: r.drive_id, name: r.name, folder: r.folder })) }));
      return { removed: 0, held: gone.length, restored };
    }
    for (const r of gone) {
      const [kind, id] = r.item_key.split(':');
      d.TRASH.put(kind, Number(id), { by: 'Google Drive', reason: 'drive' });
      db.prepare("UPDATE gdrive_files SET state = 'gone' WHERE drive_id = ?").run(r.drive_id);
    }
    if (!allow) setSetting('gdrive_delete_hold', '');
    return { removed: gone.length, held: 0, restored };
  }
  d.route('POST', '/api/integrations/gdrive/present', null, async (req, res) => {
    checkSecret(req);
    const b = await readJson(req);
    if (!d.TRASH || !b.complete || !Array.isArray(b.ids)) return d.send(res, 200, { ok: true, removed: 0 });
    // an empty listing means the folder couldn't be read, not that everything was deleted
    if (!b.ids.length) return d.send(res, 200, { ok: true, removed: 0, skipped: 'empty listing' });
    d.send(res, 200, { ok: true, ...present(b.ids) });
  });
  // an admin decides about a held batch: move them to the trash, or put them back in Drive
  d.route('POST', '/api/integrations/gdrive/hold', ['admin'], async (req, res) => {
    const b = await d.readBody(req), h = hold();
    if (!h) return d.send(res, 200, { ok: true, done: 0 });
    let done = 0;
    for (const f of h.files) {
      const r = db.prepare(`SELECT * FROM gdrive_files WHERE drive_id = ? AND state IS NULL AND ${MIRRORED}`).get(f.drive_id);
      if (!r) continue;
      if (b.action === 'trash') {
        const [kind, id] = r.item_key.split(':');
        if (d.TRASH.put(kind, Number(id), { by: 'Google Drive', reason: 'drive' }) != null) done++;
        db.prepare("UPDATE gdrive_files SET state = 'gone' WHERE drive_id = ?").run(r.drive_id);
      } else if (b.action === 'resend') {
        db.prepare('DELETE FROM gdrive_files WHERE drive_id = ?').run(r.drive_id); // it goes to Drive again on the next run
        done++;
      } else throw new d.HttpError(400, 'Choose trash or resend');
    }
    setSetting('gdrive_delete_hold', '');
    d.send(res, 200, { ok: true, done });
  });

  // files already missing from Drive when delete syncing started: send them to Drive again, or leave them out of Drive
  d.route('POST', '/api/integrations/gdrive/missing-before', ['admin'], async (req, res) => {
    const b = await d.readBody(req);
    let n;
    if (b.action === 'resend') n = db.prepare("DELETE FROM gdrive_files WHERE state = 'missing_before'").run().changes;
    else if (b.action === 'dismiss') n = db.prepare("UPDATE gdrive_files SET state = 'gone', note = 'Left out of Drive' WHERE state = 'missing_before'").run().changes;
    else throw new d.HttpError(400, 'Choose resend or dismiss');
    d.send(res, 200, { ok: true, done: Number(n) });
  });

  // ---- for the office: status, setup, the script ----
  d.route('GET', '/api/integrations/gdrive/status', ['admin', 'office'], (req, res, p, me) => {
    const c = dir => db.prepare('SELECT COUNT(*) AS n FROM gdrive_files WHERE direction = ?').get(dir).n;
    d.send(res, 200, {
      hasSecret: !!secret(), fromEnv: !!process.env.GDRIVE_SECRET, secret: me.role === 'admin' ? secret() : undefined,
      folder: setting('gdrive_folder'), lastIn: setting('gdrive_last_in'), lastRun: setting('gdrive_last_run'), lastOut: setting('gdrive_last_out'), lastError: setting('gdrive_last_error'),
      filedIn: c('in'), sentOut: c('out'), waiting: secret() ? outbox(0).total : 0,
      recent: db.prepare('SELECT name, folder, label, direction, at FROM gdrive_files ORDER BY at DESC LIMIT 15').all(),
      unmatched: db.prepare('SELECT name, folder, sub, reason, url, at FROM gdrive_unmatched ORDER BY folder, name LIMIT 300').all(),
      folders: FOLDERS.map(f => ({ name: f.name, to: f.to, kind: f.kind })),
      scriptVersion: Number(setting('gdrive_script_version')) || 1, latestScript: SCRIPT_VERSION,
      trashWaiting: db.prepare("SELECT COUNT(*) AS n FROM gdrive_files WHERE state = 'trash'").get().n,
      trashFailed: db.prepare("SELECT name, folder, note, at FROM gdrive_files WHERE state = 'trash_failed' ORDER BY at DESC LIMIT 50").all(),
      deleteHold: hold(), deletesSince: setting('gdrive_deletes_since'),
      missingBefore: db.prepare("SELECT name, folder, label FROM gdrive_files WHERE state = 'missing_before' ORDER BY label, name LIMIT 300").all(),
    });
  });
  d.route('POST', '/api/integrations/gdrive/setup', ['admin'], async (req, res) => {
    const b = await d.readBody(req);
    if (b.newSecret || !setting('gdrive_secret')) setSetting('gdrive_secret', crypto.randomBytes(24).toString('base64url'));
    if (b.onlyNew) setSetting('gdrive_out_since', new Date().toISOString());
    if (b.sendAll) setSetting('gdrive_out_since', '');
    d.send(res, 200, { ok: true });
  });
  d.route('GET', '/api/integrations/gdrive/script', ['admin'], (req, res) => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'gsheet', 'DentCenterDrive.gs'), 'utf8')
      .replace("var SERVER = 'https://dentcenter-production.up.railway.app';", `var SERVER = '${(process.env.APP_URL || 'https://' + (process.env.RAILWAY_PUBLIC_DOMAIN || 'dentcenter-production.up.railway.app')).replace(/'/g, '')}';`);
    d.send(res, 200, src, { 'Content-Type': 'text/plain; charset=utf-8' });
  });
  return { resolve, outbox, present };
};
module.exports.FOLDERS = FOLDERS;
