// Paperwork at a glance: which documents each job has and which are missing, and a log of what the app read out
// of every PDF (what kind of printout, lines and total, what it did with it, and anything that went wrong).
//
// What a job needs is set under Settings → Paperwork: each item is "to start" (needed while the car is being
// repaired), "to close" (needed once the car has gone back — a GONE date, or the job is returned / completed) or
// not needed. Items are document types from the job's Documents, plus three the app works out itself:
//   insurance_estimate  an Estimate or Supplement on the job's Documents
//   estimate_read       that estimate was read: its lines are on the job (price-chart and count-sheet checks work)
//   count_sheet         a dent count sheet
const ESTIMATE_PDFS = ['estimate', 'preliminary', 'final_bill', 'estimate_of_record', 'supplement'];
const { cleanChart, DEFAULT_CHART } = require('./pricechart');

module.exports = function paperwork({ db, route, send, readBody, HttpError, loadJob, DOC_KINDS, OPEN_JOB, getSetting, setSetting }) {
  try { db.exec('ALTER TABLE pdf_reads ADD COLUMN outcome TEXT'); } catch { /* already there */ }
  const STAFF = ['admin', 'office'];

  // ---- what each read did ----
  // Called right after a read is logged: what the app did with it (the read itself is in pdf_reads.summary)
  function setOutcome(docId, outcome) {
    if (!docId) return;
    const row = db.prepare('SELECT id FROM pdf_reads WHERE document_id = ? ORDER BY id DESC LIMIT 1').get(docId);
    if (row) db.prepare('UPDATE pdf_reads SET outcome = ? WHERE id = ?').run(JSON.stringify(outcome), row.id);
  }
  // A Self-Audit's labor rates against what the shop accepts: the price chart's body / paint rate (e.g. $65),
  // otherwise the CCC profile rate on the report
  function chartRates() { try { const v = getSetting('pdr_chart'); return v ? cleanChart(JSON.parse(v)) : DEFAULT_CHART; } catch { return DEFAULT_CHART; } }
  function rateLines(s) {
    const ch = chartRates();
    return (s.rate_changes || []).map(c => {
      const chartRate = /paint|refinish/i.test(c.category) ? Number(ch.paint_rate) || null : /body/i.test(c.category) ? Number(ch.body_rate) || null : null;
      const expected = chartRate ?? c.profile;
      return { category: String(c.category || '').replace(/\s*labor$/i, ''), estimate: c.estimate, expected, from_chart: chartRate !== null, low: expected != null && c.estimate != null && c.estimate < expected };
    });
  }
  // Plain-words problems with a read
  function problems(s, o) {
    const out = [];
    for (const r of rateLines(s)) if (r.low) out.push(`${r.category} labor is $${r.estimate}/hr on the estimate, below your $${r.expected}/hr`);
    if (s.no_text) out.push(process.env.OCR_URL ? 'A scan, and OCR couldn\'t find text in it — print the PDF from the estimating software instead' : 'A scan with no text in it — print the PDF from the estimating software instead');
    if (s.ocr && s.bad) out.push(`Read from a scan and ${s.bad} total${s.bad === 1 ? " doesn't" : "s don't"} add up — not used`);
    else if (ESTIMATE_PDFS.includes(s.doc_kind) && !s.lines && !s.total) out.push("Couldn't read the estimate lines (printed from other estimating software?)");
    if (s.bad) out.push(`The totals don't add up (${s.bad} of ${(s.checks || []).length} checks)`);
    if (o && o.vin_mismatch) out.push("The VIN on it doesn't match the job");
    if (!s.no_text && (s.doc_kind === 'other' || s.doc_kind === 'unknown')) out.push("Not a printout the app knows how to read");
    return out;
  }
  const readRow = r => {
    const s = JSON.parse(r.summary || '{}'), o = r.outcome ? JSON.parse(r.outcome) : null;
    // reads from before outcomes were kept: an estimate with lines was used
    const used = o ? o.used : (ESTIMATE_PDFS.includes(s.doc_kind) && s.lines > 0) || ['self_audit', 'pdr_worksheet'].includes(s.doc_kind) ? true : null;
    const oldHow = s.doc_kind === 'self_audit' ? 'Labor rates checked against your accepted rates' : s.doc_kind === 'pdr_worksheet' ? 'Dent counts kept for the estimate check' : 'Read into the job';
    return { id: r.id, at: r.created_at, by: r.created_by, document_id: r.document_id, filename: r.filename || null, job_id: r.job_id, job_no: r.job_no, customer: r.customer_name,
      kind: s.doc_label || s.doc_kind, doc_kind: s.doc_kind, title: s.title, lines: s.lines || 0, pdr_lines: s.pdr_lines || 0, total: s.total,
      checks: (s.checks || []).length, bad: s.bad || 0, rate_changes: (s.rate_changes || []).length, rates: rateLines(s), dent_counts: (s.dent_counts || []).length,
      used, how: o ? (o.how || o.why || null) : (used ? oldHow : null), changes: o?.changes ?? null, problems: problems(s, o) };
  };
  // A document read again: only its newest read counts. Older reads of the same file are kept in the log, marked as
  // replaced, and their problems no longer count (rows must be newest first).
  const supersede = list => {
    const newest = new Map();
    for (const r of list) {
      if (!r.document_id) continue;
      const n = newest.get(r.document_id);
      if (!n) { newest.set(r.document_id, r); continue; }
      r.replaced = true; r.replaced_by = n.at; r.old_problems = r.problems; r.problems = [];
      r.how = 'Replaced by a newer read of this file';
    }
    return list;
  };
  const READ_SQL = `SELECT r.*, d.filename, j.job_no, j.customer_name FROM pdf_reads r LEFT JOIN documents d ON d.id = r.document_id LEFT JOIN jobs j ON j.id = r.job_id`;

  // ---- what a job needs ----
  const SPECIAL = {
    insurance_estimate: 'Insurance estimate',
    estimate_read: 'Estimate read by the app',
    count_sheet: 'Dent count sheet',
  };
  const DEFAULTS = { authorization: 'start', insurance_estimate: 'start', estimate_read: 'start', count_sheet: 'start', repair_agreement: 'start', check: 'close' };
  const catalog = () => ({ ...SPECIAL, ...Object.fromEntries(Object.entries(DOC_KINDS).filter(([k]) => !['other', 'estimate', 'supplement'].includes(k))) });
  function required() {
    let saved = null; try { saved = JSON.parse(getSetting('paperwork_required') || 'null'); } catch { saved = null; }
    const cfg = saved && typeof saved === 'object' ? saved : DEFAULTS;
    return Object.entries(catalog()).map(([key, label]) => ({ key, label, when: ['start', 'close'].includes(cfg[key]) ? cfg[key] : 'off' }));
  }
  const closing = j => !!j.gone || ['returning', 'completed'].includes(j.status);

  function check(j, items = required()) {
    const docs = db.prepare('SELECT id, kind, filename, created_at FROM documents WHERE job_id = ? ORDER BY id DESC').all(j.id);
    const reads = supersede(db.prepare('SELECT summary, outcome, document_id, created_at FROM pdf_reads WHERE job_id = ? ORDER BY id DESC').all(j.id).map(r => readRow(r)));
    const stage = closing(j) ? 'close' : 'start';
    const out = [];
    for (const it of items) {
      if (it.when === 'off') continue;
      const needed = it.when === 'start' || stage === 'close';
      let have = false, detail = '', warn = '';
      if (it.key === 'insurance_estimate') {
        const e = docs.filter(d => ['estimate', 'supplement'].includes(d.kind));
        have = e.length > 0; detail = have ? `${e.length} on file · ${e[0].filename}` : '';
      } else if (it.key === 'estimate_read') {
        const ok = reads.find(r => ESTIMATE_PDFS.includes(r.doc_kind) && r.used);
        have = !!ok; detail = ok ? `${ok.kind} · ${ok.lines} lines${ok.total ? ` · $${Number(ok.total).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : ''}` : '';
        if (!have) { const bad = reads.find(r => ESTIMATE_PDFS.includes(r.doc_kind) || r.problems.length); if (bad && bad.problems.length) warn = bad.problems[0]; else if (docs.some(d => ['estimate', 'supplement'].includes(d.kind))) warn = 'An estimate is on file but hasn\'t been read — use 📖 Read on it'; }
      } else if (it.key === 'count_sheet') {
        const n = db.prepare('SELECT COUNT(*) AS n FROM count_sheets WHERE job_id = ?').get(j.id).n;
        have = n > 0; detail = have ? `${n} sheet${n === 1 ? '' : 's'}` : '';
      } else {
        const e = docs.filter(d => d.kind === it.key);
        have = e.length > 0; detail = have ? `${e.length} · ${e[0].filename}` : '';
      }
      out.push({ key: it.key, label: it.label, when: it.when, needed, have, detail, warn });
    }
    return { stage, items: out, missing: out.filter(i => i.needed && !i.have) };
  }

  // reads of files that were deleted before deleting a file took its reads with it
  db.prepare('DELETE FROM pdf_reads WHERE document_id IS NOT NULL AND document_id NOT IN (SELECT id FROM documents)').run();

  // ---- routes ----
  route('GET', '/api/jobs/:id/paperwork', STAFF, (req, res, p, me) => {
    const j = loadJob(Number(p.id), me);
    const reads = supersede(db.prepare(`${READ_SQL} WHERE r.job_id = ? ORDER BY r.id DESC LIMIT 100`).all(j.id).map(readRow));
    send(res, 200, { ...check(j), reads });
  });
  // Every open job and what it's missing
  route('GET', '/api/paperwork', STAFF, (req, res, p, me, url) => {
    const items = required();
    const jobs = db.prepare(`SELECT j.* FROM jobs j WHERE j.${OPEN_JOB} ORDER BY j.id DESC LIMIT 500`).all();
    const rows = jobs.map(j => { const c = check(j, items); return { id: j.id, job_no: j.job_no, customer: j.customer_name, insurance: j.insurance, status: j.status, gone: j.gone, stage: c.stage, items: c.items, missing: c.missing.map(m => m.key) }; });
    send(res, 200, { items: items.filter(i => i.when !== 'off'), rows });
  });
  // What the app read, across all jobs (newest first); ?problems=1 for only the ones that went wrong
  route('GET', '/api/pdf-reads', STAFF, (req, res, p, me, url) => {
    let rows = supersede(db.prepare(`${READ_SQL} ORDER BY r.id DESC LIMIT 400`).all().map(readRow));
    if (url.searchParams.get('problems') === '1') rows = rows.filter(r => r.problems.length);
    send(res, 200, rows.slice(0, 200));
  });
  // Delete a read from the log (e.g. a read of a file that was since deleted, or a test)
  route('DELETE', '/api/pdf-reads/:id', STAFF, (req, res, p, me) => {
    const r = db.prepare('SELECT job_id FROM pdf_reads WHERE id = ?').get(Number(p.id));
    if (!r) throw new HttpError(404, 'Read not found');
    if (r.job_id) loadJob(r.job_id, me);
    db.prepare('DELETE FROM pdf_reads WHERE id = ?').run(Number(p.id));
    send(res, 200, { ok: true });
  });
  route('GET', '/api/paperwork/settings', STAFF, (req, res) => send(res, 200, { items: required() }));
  route('PUT', '/api/paperwork/settings', ['admin'], async (req, res) => {
    const b = await readBody(req), cat = catalog(), cfg = {};
    for (const [k, v] of Object.entries(b.items || {})) if (cat[k] && ['start', 'close', 'off'].includes(v)) cfg[k] = v;
    setSetting('paperwork_required', JSON.stringify(cfg));
    send(res, 200, { items: required() });
  });

  return { setOutcome };
};
