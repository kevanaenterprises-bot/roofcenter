// Parts returns: parts going back to the dealer, and the credit coming back for them.
//   To return → Returned (dropped off at the dealer) → Credited (the credit memo came back)
// A return line is one part off a parts receipt on a job (the parts catalog line it came from), so the dealer, part #,
// price and job are already known. When the credit memo comes in, the credit goes on the job as a negative parts cost
// (one cost per credit memo per job), so the job's costs — and the books — come down by what was actually credited.
// Also: the "RETURNS" tab on the Google Sheet (src/gsheet-parts.js) and the driver app's drop-off list.
const STATUS = { to_return: 'To return', returned: 'Returned', credited: 'Credited' };
const REASONS = ['Wrong part', 'Not needed', 'Damaged / defective', 'Ordered twice', 'Core return', 'Other'];

module.exports = function partReturns({ db, route, send, readBody, HttpError, STAFF, jobNumber, changed = () => {}, live = () => {} }) {
  db.exec(`CREATE TABLE IF NOT EXISTS part_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
    catalog_id INTEGER REFERENCES parts_catalog(id) ON DELETE SET NULL,
    job_no TEXT, vendor TEXT, invoice_no TEXT, description TEXT, part_number TEXT,
    qty REAL NOT NULL DEFAULT 1, unit_price REAL, amount REAL,             -- amount: the credit expected (qty × price)
    reason TEXT, ra_number TEXT, note TEXT,
    status TEXT NOT NULL DEFAULT 'to_return',
    returned_at TEXT, returned_by TEXT,
    credited_at TEXT, credited_by TEXT, credit_memo TEXT, credit_amount REAL, credit_cost_id INTEGER,
    created_by_name TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_part_returns_job ON part_returns(job_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_part_returns_catalog ON part_returns(catalog_id)');

  const round = n => Math.round(Number(n) * 100) / 100;
  const str = (v, n = 200) => { const t = v === null || v === undefined ? '' : String(v).trim(); return t ? t.slice(0, n) : null; };
  const money = v => { if (v === null || v === undefined || String(v).trim() === '') return null; const n = Number(String(v).replace(/[$,\s]/g, '')); return Number.isFinite(n) ? round(n) : undefined; };
  const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: process.env.TZ || 'America/Phoenix' });
  const get = id => db.prepare('SELECT * FROM part_returns WHERE id = ?').get(Number(id));
  const days = iso => (iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 864e5)) : null);
  function out(r) {
    const since = r.status === 'to_return' ? r.created_at : r.status === 'returned' ? r.returned_at : r.credited_at;
    return { ...r, status_label: STATUS[r.status] || r.status, days: days(since),
      short: r.status === 'credited' && r.amount != null && r.credit_amount != null ? round(r.amount - r.credit_amount) : null };
  }
  const log = (jobId, what, who) => jobId && db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(jobId, 'parts_return', what, who);
  const tell = ids => { for (const id of ids) changed(id); live(); };
  const what = r => [r.part_number, r.description].filter(Boolean).join(' ') + (r.qty > 1 ? ` ×${r.qty}` : '');

  // How many of a receipt line are already on returns (so the same part can't be returned twice)
  const onReturns = catId => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM part_returns WHERE catalog_id = ?').get(catId).q;
  // A job's receipt lines that can still go back
  function returnable(jobId) {
    return db.prepare("SELECT * FROM parts_catalog WHERE job_id = ? ORDER BY date DESC, id").all(jobId).map(c => {
      const used = onReturns(c.id), qty = c.qty == null ? 1 : Number(c.qty);
      return { id: c.id, description: c.description, part_number: c.part_number, qty, unit_price: c.unit_price, total: c.total, vendor: c.vendor,
        invoice_no: c.invoice_no, date: c.date, receipt_file_id: c.receipt_file_id, on_returns: used, left: Math.max(0, round(qty - used)) };
    });
  }

  // ---- the steps (also used by the sheet's RETURNS tab and the driver app) ----
  function create(job, items, { reason, ra_number, note }, who) {
    const ids = [];
    for (const it of items || []) {
      const c = db.prepare('SELECT * FROM parts_catalog WHERE id = ? AND job_id = ?').get(Number(it.catalog_id), job.id);
      if (!c) throw new HttpError(400, "That part isn't on this job's receipts");
      const have = c.qty == null ? 1 : Number(c.qty), left = round(have - onReturns(c.id));
      const qty = it.qty == null || it.qty === '' ? left : Number(it.qty);
      if (!(qty > 0)) continue;
      if (qty > left + 1e-9) throw new HttpError(400, `Only ${left} of ${c.part_number || c.description} can still be returned`);
      const unit = c.unit_price != null ? Number(c.unit_price) : c.total != null ? round(Number(c.total) / (have || 1)) : null;
      ids.push(Number(db.prepare(`INSERT INTO part_returns (job_id, catalog_id, job_no, vendor, invoice_no, description, part_number, qty, unit_price, amount, reason, ra_number, note, created_by_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(job.id, c.id, job.job_no || jobNumber(job.id), c.vendor, c.invoice_no, c.description, c.part_number, qty, unit,
        unit == null ? null : round(unit * qty), str(reason, 60), str(ra_number, 60), str(note, 500), who).lastInsertRowid));
    }
    if (!ids.length) throw new HttpError(400, 'Pick the parts going back');
    log(job.id, `${ids.length} part${ids.length > 1 ? 's' : ''} to return: ${ids.map(i => what(get(i))).join(', ')}`, who);
    tell(ids);
    return ids;
  }
  function setReturned(ids, who, { note } = {}) {
    const at = new Date().toISOString(), done = [];
    for (const id of ids) {
      const r = get(id);
      if (!r || r.status !== 'to_return') continue;
      db.prepare("UPDATE part_returns SET status = 'returned', returned_at = ?, returned_by = ?, note = COALESCE(?, note) WHERE id = ?").run(at, who, str(note, 500), id);
      log(r.job_id, `Returned to ${r.vendor || 'the dealer'}: ${what(r)}`, who);
      done.push(id);
    }
    tell(done);
    return done;
  }
  // The credit memo came in. amount: the memo's total for these lines (blank = what was expected); a difference
  // (restocking fee…) is spread over the lines by their share. Each job gets one negative parts cost for it.
  function setCredited(ids, { memo, amount, date }, who) {
    const rows = ids.map(get).filter(r => r && r.status !== 'credited');
    if (!rows.length) return [];
    const expected = round(rows.reduce((t, r) => t + (r.amount || 0), 0));
    const total = amount == null ? expected : amount;
    if (!(total >= 0)) throw new HttpError(400, 'Enter the credit amount');
    const at = new Date().toISOString(), when = /^\d{4}-\d\d-\d\d$/.test(String(date || '')) ? date : todayStr();
    let left = total;
    rows.forEach((r, i) => {
      const share = i === rows.length - 1 ? round(left) : expected ? round(total * (r.amount || 0) / expected) : round(total / rows.length);
      left = round(left - share);
      r.credit_amount = share;
    });
    for (const [jobId, lines] of Object.entries(groupBy(rows, r => r.job_id || 0))) {
      const sum = round(lines.reduce((t, r) => t + r.credit_amount, 0));
      let costId = null;
      if (Number(jobId)) {
        const note = `Credit memo${memo ? ' #' + memo : ''} — returned ${lines.map(what).join(', ')}`.slice(0, 1000);
        costId = Number(db.prepare('INSERT INTO job_costs (job_id, date, category, amount, vendor, note, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(Number(jobId), when, 'parts', -sum, lines[0].vendor, note, who).lastInsertRowid);
        log(Number(jobId), `Credit ${memo ? '#' + memo + ' ' : ''}$${sum.toFixed(2)} from ${lines[0].vendor || 'the dealer'} for ${lines.map(what).join(', ')}`, who);
      }
      for (const r of lines) db.prepare(`UPDATE part_returns SET status = 'credited', credited_at = ?, credited_by = ?, credit_memo = ?, credit_amount = ?, credit_cost_id = ?,
        returned_at = COALESCE(returned_at, ?), returned_by = COALESCE(returned_by, ?) WHERE id = ?`).run(at, who, str(memo, 60), r.credit_amount, costId, at, who, r.id);
    }
    tell(rows.map(r => r.id));
    return rows.map(r => r.id);
  }
  // A credited line's credit changed (e.g. typed on the sheet): its job cost follows
  function fixCost(costId) {
    if (!costId) return;
    const lines = db.prepare('SELECT * FROM part_returns WHERE credit_cost_id = ?').all(costId);
    if (!lines.length) { db.prepare('DELETE FROM job_costs WHERE id = ?').run(costId); return; }
    const memo = lines.find(l => l.credit_memo)?.credit_memo;
    db.prepare('UPDATE job_costs SET amount = ?, note = ? WHERE id = ?').run(-round(lines.reduce((t, l) => t + (l.credit_amount || 0), 0)),
      `Credit memo${memo ? ' #' + memo : ''} — returned ${lines.map(what).join(', ')}`.slice(0, 1000), costId);
  }
  function setCredit(id, { memo, amount }, who) {
    const r = get(id);
    if (!r || r.status !== 'credited') return false;
    const sets = {};
    if (memo !== undefined && str(memo, 60) !== r.credit_memo) sets.credit_memo = str(memo, 60);
    if (amount !== undefined && amount !== null && amount !== r.credit_amount) sets.credit_amount = amount;
    if (!Object.keys(sets).length) return false;
    db.prepare(`UPDATE part_returns SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), id);
    fixCost(r.credit_cost_id);
    log(r.job_id, `Credit for ${what(r)} changed${sets.credit_amount !== undefined ? ` to $${Number(sets.credit_amount).toFixed(2)}` : ''}${sets.credit_memo !== undefined ? ` (memo #${sets.credit_memo || '—'})` : ''}`, who);
    tell([id]);
    return true;
  }
  // One step back: credited → returned (the credit comes off the job), returned → to return
  function undo(id, who) {
    const r = get(id);
    if (!r) throw new HttpError(404, 'Return not found');
    if (r.status === 'credited') {
      db.prepare("UPDATE part_returns SET status = 'returned', credited_at = NULL, credited_by = NULL, credit_memo = NULL, credit_amount = NULL, credit_cost_id = NULL WHERE id = ?").run(id);
      fixCost(r.credit_cost_id);
      log(r.job_id, `Credit undone for ${what(r)}`, who);
    } else if (r.status === 'returned') {
      db.prepare("UPDATE part_returns SET status = 'to_return', returned_at = NULL, returned_by = NULL WHERE id = ?").run(id);
      log(r.job_id, `Not returned after all (back to To return): ${what(r)}`, who);
    } else throw new HttpError(400, 'Nothing to undo');
    tell([id]);
  }
  function edit(id, b, who) {
    const r = get(id);
    if (!r) throw new HttpError(404, 'Return not found');
    const sets = {};
    for (const k of ['reason', 'ra_number', 'note']) if (k in b) { const v = str(b[k], k === 'note' ? 500 : 60); if (v !== r[k]) sets[k] = v; }
    if ('qty' in b && r.status === 'to_return') {
      const q = Number(b.qty), left = r.catalog_id ? round(db.prepare('SELECT qty FROM parts_catalog WHERE id = ?').get(r.catalog_id)?.qty ?? 1) - onReturns(r.catalog_id) + r.qty : q;
      if (!(q > 0) || q > left + 1e-9) throw new HttpError(400, `The quantity can be 1 to ${left}`);
      if (q !== r.qty) { sets.qty = q; sets.amount = r.unit_price == null ? null : round(r.unit_price * q); }
    }
    if (Object.keys(sets).length) { db.prepare(`UPDATE part_returns SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), id); tell([id]); }
    return Object.keys(sets);
  }
  function remove(id, who) {
    const r = get(id);
    if (!r) throw new HttpError(404, 'Return not found');
    if (r.status !== 'to_return') throw new HttpError(400, "It's already gone back to the dealer — use Undo first");
    db.prepare('DELETE FROM part_returns WHERE id = ?').run(id);
    log(r.job_id, `Return canceled: ${what(r)}`, who);
    changed(id, true); live();
  }
  function groupBy(a, f) { const o = {}; for (const x of a) (o[f(x)] ||= []).push(x); return o; }

  // ---- API ----
  const RETURNERS = [...STAFF, 'valet', 'tech']; // whoever takes them back (console or driver app)
  route('GET', '/api/returns', RETURNERS, (req, res, p, me, url) => {
    const st = url.searchParams.get('status');
    const rows = db.prepare(`SELECT * FROM part_returns ${STATUS[st] ? 'WHERE status = ?' : ''} ORDER BY vendor COLLATE NOCASE, created_at`).all(...(STATUS[st] ? [st] : [])).map(out);
    const counts = Object.fromEntries(Object.keys(STATUS).map(s => [s, db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS v FROM part_returns WHERE status = ?').get(s)]));
    send(res, 200, { rows, counts, statuses: STATUS, reasons: REASONS });
  });
  route('GET', '/api/jobs/:id/returns', STAFF, (req, res, p) => {
    const job = db.prepare('SELECT id FROM jobs WHERE id = ?').get(Number(p.id));
    if (!job) throw new HttpError(404, 'Job not found');
    send(res, 200, { returns: db.prepare('SELECT * FROM part_returns WHERE job_id = ? ORDER BY created_at DESC').all(job.id).map(out), parts: returnable(job.id), reasons: REASONS, statuses: STATUS });
  });
  route('POST', '/api/jobs/:id/returns', STAFF, async (req, res, p, me) => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(p.id));
    if (!job) throw new HttpError(404, 'Job not found');
    const b = await readBody(req);
    send(res, 201, { ids: create(job, b.items, b, me.name) });
  });
  route('PATCH', '/api/returns/:id', STAFF, async (req, res, p, me) => { edit(Number(p.id), await readBody(req), me.name); send(res, 200, out(get(p.id))); });
  route('DELETE', '/api/returns/:id', STAFF, (req, res, p, me) => { remove(Number(p.id), me.name); send(res, 200, { ok: true }); });
  route('POST', '/api/returns/returned', RETURNERS, async (req, res, p, me) => {
    const b = await readBody(req);
    send(res, 200, { ids: setReturned((b.ids || []).map(Number), me.name, b) });
  });
  route('POST', '/api/returns/credited', STAFF, async (req, res, p, me) => {
    const b = await readBody(req), amount = money(b.amount);
    if (amount === undefined) throw new HttpError(400, "The credit amount isn't a dollar amount");
    const ids = setCredited((b.ids || []).map(Number), { memo: b.memo, amount, date: b.date }, me.name);
    const jobs = [...new Set(ids.map(id => get(id).job_id).filter(Boolean))].map(id => ({ id, job_no: db.prepare('SELECT job_no FROM jobs WHERE id = ?').get(id)?.job_no || jobNumber(id) }));
    send(res, 200, { ids, jobs });
  });
  route('POST', '/api/returns/:id/undo', STAFF, (req, res, p, me) => { undo(Number(p.id), me.name); send(res, 200, out(get(p.id))); });

  return { STATUS, REASONS, get, out, setReturned, setCredited, setCredit, undo, edit, all: () => db.prepare('SELECT id FROM part_returns').all().map(r => r.id) };
};
module.exports.STATUS = STATUS;
