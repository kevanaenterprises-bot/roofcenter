// Repair orders and labor tracking.
//
// Repair order: the list of work on a job, built from the CCC estimate's line items (labor, PDR, refinish,
//   parts, sublet). Each line gets a tech, a status (to do / in progress / done) and, for parts, a part status.
//   Every estimate or supplement that's imported is kept as a version; once the repair order is open a new
//   supplement merges in: new lines are added, changed lines are updated (tech and status are kept) and lines
//   that disappeared are marked "removed by supplement". Lines can also be added by hand (jobs with no CCC file).
// Labor: techs tap Start / Stop on a job (optionally on one line) in the phone app. One timer per tech; starting
//   another job stops the first. The office can add or fix time (a reason is kept). Admins see hours per tech
//   and what they've earned under their pay plan: hourly (clocked hours), flat rate (estimate hours on the lines
//   they finished) or commission (a % of the labor $ on the lines they finished).
const crypto = require('node:crypto');
const { parseEstimateLines, LABOR_TYPES } = require('./bms');
const { readCccPdf, ESTIMATE_PDFS } = require('./cccpdf');

const KINDS = { pdr: 'PDR', body: 'R&I / body labor', refinish: 'Refinish', frame: 'Frame / structural', mechanical: 'Mechanical / diagnostic', glass: 'Glass', part: 'Part', sublet: 'Sublet', other: 'Other charge', note: 'Note', section: 'Section', adjust: 'Adjustment' };
// Lines that aren't work for a tech: headings ("HOOD"), admin notes ("Direction to Pay") and adjustments ("Deduct for Overlap")
const NON_WORK = new Set(['section', 'note', 'adjust']);
const isWork = l => !NON_WORK.has(l.kind);
// "Give all … lines to" groups
const GROUPS = { pdr: l => l.kind === 'pdr', labor: l => ['body', 'refinish', 'frame', 'mechanical', 'glass'].includes(l.kind), parts: l => ['part', 'sublet', 'other'].includes(l.kind) };
const LINE_STATUS = { todo: 'To do', doing: 'In progress', done: 'Done', skip: 'Not doing' };
const PART_STATUS = { needed: 'Needed', ordered: 'Ordered', received: 'Received', installed: 'Installed', returned: 'Returned' };
// Roofing crews are paid per square, as a job split or hourly; flat / commission are Dent Center's and only show for someone already on one
const PAY_TYPES = { per_square: 'Per square ($ per square installed, plus steep, height and extra-layer charges)', job_split: 'Job split (% of job total minus job expenses)', hourly: 'Hourly ($ per clocked hour)', flat: 'Flat rate ($ per estimate hour finished)', commission_pdr: 'PDR commission (% of PDR $ finished)', commission: 'Commission (% of all labor $ finished)' };
const EST_FIELDS = ['kind', 'description', 'operation', 'labor_type', 'labor_hours', 'labor_amt', 'paint_hours', 'paint_amt', 'part_type', 'part_num', 'part_price', 'quantity', 'other_amt', 'line_no', 'note'];
const FIELD_LABELS = { note: 'note', description: 'description', labor_hours: 'labor hours', labor_amt: 'labor $', paint_hours: 'paint hours', paint_amt: 'paint $', part_num: 'part #', part_price: 'part price', quantity: 'qty', other_amt: 'amount', kind: 'type', labor_type: 'labor type', operation: 'operation' };
const TZ = process.env.TZ || 'America/Phoenix';
const localDate = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const hrs = l => (Number(l.labor_hours) || 0) + (Number(l.paint_hours) || 0);
const laborDollars = l => (Number(l.labor_amt) || 0) + (Number(l.paint_amt) || 0);
const partsDollars = l => l.kind === 'sublet' ? 0 : (Number(l.part_price) || 0) * (Number(l.quantity) || 1);
const subletDollars = l => l.kind === 'sublet' ? (Number(l.part_price) || 0) * (Number(l.quantity) || 1) + (Number(l.other_amt) || 0) : 0;
const otherDollars = l => l.kind === 'sublet' ? 0 : Number(l.other_amt) || 0;
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const pdrDollars = l => l.kind === 'pdr' ? laborDollars(l) : 0;
// What a pay plan pays on: clocked hours, estimate hours finished, PDR $ or all labor $
function earned(pay, { clocked, flagged, dollars, pdr, net, squarePay }) {
  if (!pay) return null;
  if (pay.pay_type === 'per_square') return squarePay || 0;
  if (pay.pay_type === 'job_split') return (net || 0) * pay.rate / 100;
  if (pay.pay_type === 'hourly') return clocked * pay.rate;
  if (pay.pay_type === 'flat') return flagged * pay.rate;
  if (pay.pay_type === 'commission_pdr') return pdr * pay.rate / 100;
  return dollars * pay.rate / 100;
}

module.exports = function repair(d) {
  const { db, route, send, readBody, HttpError, STAFF, ADMIN, loadJob, pushGrid, jobNumber, techNames, isTechOf, storage, today, markTechWorking } = d;
  db.exec(`
  CREATE TABLE IF NOT EXISTS ro_estimates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    label TEXT, ver_code TEXT, ver_num INTEGER, source TEXT, hash TEXT, line_count INTEGER, total REAL,
    rates TEXT, lines TEXT, created_by_name TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_ro_estimates_job ON ro_estimates(job_id);
  CREATE TABLE IF NOT EXISTS ro_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    est_key TEXT, line_no INTEGER, sort INTEGER,
    kind TEXT, description TEXT, operation TEXT, labor_type TEXT,
    labor_hours REAL, labor_amt REAL, paint_hours REAL, paint_amt REAL,
    part_type TEXT, part_num TEXT, part_price REAL, quantity REAL, other_amt REAL,
    manual INTEGER NOT NULL DEFAULT 0,      -- added by hand in Roof Center (not from the estimate)
    removed INTEGER NOT NULL DEFAULT 0,     -- dropped by a later supplement
    added_in TEXT, changed_in TEXT,
    tech TEXT, status TEXT NOT NULL DEFAULT 'todo', part_status TEXT,
    done_at TEXT, done_by TEXT, notes TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_ro_lines_job ON ro_lines(job_id);
  CREATE TABLE IF NOT EXISTS labor_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    line_id INTEGER, user_id INTEGER, tech_name TEXT NOT NULL,
    started_at TEXT NOT NULL, ended_at TEXT, minutes REAL,
    source TEXT, note TEXT, created_by_name TEXT, edited_by TEXT, edited_at TEXT, deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_labor_job ON labor_sessions(job_id);
  CREATE INDEX IF NOT EXISTS idx_labor_user ON labor_sessions(user_id, started_at);
  CREATE TABLE IF NOT EXISTS tech_pay (user_id INTEGER PRIMARY KEY, pay_type TEXT, rate REAL, updated_by TEXT, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS ro_events (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL, at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), by_name TEXT, text TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_ro_events_job ON ro_events(job_id);`);
  const jobCols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  for (const c of ['ro_opened_at', 'ro_opened_by']) if (!jobCols.includes(c)) db.exec(`ALTER TABLE jobs ADD COLUMN ${c} TEXT`);
  if (!db.prepare('PRAGMA table_info(ro_lines)').all().some(c => c.name === 'note')) db.exec('ALTER TABLE ro_lines ADD COLUMN note TEXT');
  if (!db.prepare('PRAGMA table_info(ro_estimates)').all().some(c => c.name === 'totals')) db.exec('ALTER TABLE ro_estimates ADD COLUMN totals TEXT');

  const event = (jobId, by, text) => db.prepare('INSERT INTO ro_events (job_id, by_name, text) VALUES (?, ?, ?)').run(jobId, by || null, String(text).slice(0, 1000));
  const nowIso = () => new Date().toISOString();
  const minutesBetween = (a, b) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 60000);
  const lineById = id => db.prepare('SELECT * FROM ro_lines WHERE id = ?').get(Number(id));
  const jobRow = id => db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(id));
  const techUsers = () => db.prepare("SELECT id, name FROM users WHERE active = 1 AND role = 'tech' ORDER BY name COLLATE NOCASE").all();
  // which tech logins a TECH value ("Marc", "Marc / Juan") refers to
  const usersFor = techValue => techUsers().filter(u => isTechOf({ tech: techValue }, u));

  // A tech given a line must be able to see the job: add them to the job's TECH column ("Marc" → "Marc / Juan")
  function ensureJobTech(jobId, techValue, who) {
    if (!techValue) return;
    const job = jobRow(jobId);
    const have = techNames(job.tech);
    const missing = techNames(techValue).filter(n => !have.includes(n) && !have.some(h => n.split(/\s+/)[0] === h || h.split(/\s+/)[0] === n));
    if (!missing.length) return;
    const names = techValue.split(/\s*(?:,|&|\/|\+|\band\b)\s*/i).map(x => x.trim()).filter(x => missing.includes(x.toLowerCase()));
    const value = [job.tech, ...names].filter(Boolean).join(' / ');
    db.prepare('UPDATE jobs SET tech = ? WHERE id = ?').run(value, jobId);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(jobId, 'tech', job.tech || null, value, (who || 'Repair order') + ' (repair order)');
    pushGrid(jobId);
  }

  // ---------- estimates ----------
  // xml: BMS XML text, or lines already read out of a CCC PDF ({ version, rates, lines, totals } from src/cccpdf.js)
  function recordEstimate(jobId, xml, { source = 'ccc-file', who = null } = {}) {
    let parsed;
    if (xml && typeof xml === 'object') parsed = xml;
    else try { parsed = parseEstimateLines(xml); } catch (e) { return { lines: 0, error: e.message }; }
    if (!parsed.lines.length) return { lines: 0 };
    const hash = crypto.createHash('sha1').update(JSON.stringify([parsed.version, parsed.lines.map(({ ver, price_flags, included, ext, ...l }) => l)])).digest('hex');
    const dup = db.prepare('SELECT id, label FROM ro_estimates WHERE job_id = ? AND hash = ?').get(jobId, hash);
    if (dup) return { lines: parsed.lines.length, duplicate: true, label: dup.label };
    // the same estimate printed again (the Estimate and the Preliminary Estimate PDFs of one version): before the repair
    // order is opened, the newer read replaces the older one instead of becoming "Version 2"
    if (source === 'ccc-pdf' && !jobRow(jobId)?.ro_opened_at) {
      const same = db.prepare("SELECT id, totals FROM ro_estimates WHERE job_id = ? AND source = 'ccc-pdf' AND label = ? ORDER BY id DESC LIMIT 1").get(jobId, parsed.version.label);
      if (same) {
        // the shop's Estimate / Final Bill print PDR before the add-ons and without the dent counts: they never replace a
        // Preliminary Estimate (or insurer estimate) of the same version, which has both
        const old = same.totals ? JSON.parse(same.totals) : null;
        if (parsed.totals?.pdr_markup && old && !old.pdr_markup) return { lines: parsed.lines.length, kept: true, label: parsed.version.label, kept_doc: old.doc_label || null };
        db.prepare('DELETE FROM ro_estimates WHERE id = ?').run(same.id);
      }
    }
    const count = db.prepare('SELECT COUNT(*) AS n FROM ro_estimates WHERE job_id = ?').get(jobId).n;
    let label = parsed.version.label;
    // no version info in the file: the first one is the estimate, later ones are numbered
    if (!parsed.version.code && !parsed.version.num && count) label = `Version ${count + 1}`;
    if (db.prepare('SELECT 1 FROM ro_estimates WHERE job_id = ? AND label = ?').get(jobId, label)) label += ` (${count + 1})`;
    const total = parsed.totals?.grand ?? parsed.lines.reduce((t, l) => t + laborDollars(l) + partsDollars(l) + subletDollars(l) + otherDollars(l), 0);
    const id = Number(db.prepare('INSERT INTO ro_estimates (job_id, label, ver_code, ver_num, source, hash, line_count, total, rates, lines, totals, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(jobId, label, parsed.version.code, parsed.version.num, source, hash, parsed.lines.filter(isWork).length, r2(total), JSON.stringify(parsed.rates), JSON.stringify(parsed.lines), JSON.stringify(parsed.totals || null), who).lastInsertRowid);
    event(jobId, who, `${label} imported (${parsed.lines.length} lines)`);
    let merged = null;
    if (jobRow(jobId)?.ro_opened_at) merged = merge(jobId, id, who);
    return { lines: parsed.lines.length, label, estimate_id: id, merged };
  }
  // Jobs whose estimate was imported before repair orders existed: read the saved XML from Documents
  async function backfill(jobId, who) {
    if (db.prepare('SELECT 1 FROM ro_estimates WHERE job_id = ?').get(jobId)) return 0;
    const docs = db.prepare("SELECT * FROM documents WHERE job_id = ? AND kind IN ('estimate', 'supplement') AND (lower(filename) LIKE '%.xml' OR lower(filename) LIKE '%.pdf') ORDER BY id").all(jobId);
    // XML first (it's exact); PDF printouts only if there's no XML
    const xml = docs.filter(d => /\.xml$/i.test(d.filename)), pdf = docs.filter(d => /\.pdf$/i.test(d.filename));
    let n = 0;
    for (const doc of xml) {
      try { const r = recordEstimate(jobId, (await storage.get(doc.storage_key)).toString('utf8'), { source: 'saved-document', who }); if (r.estimate_id) n++; } catch { /* unreadable file */ }
    }
    if (!n) for (const doc of pdf) {
      try {
        const p = await readCccPdf(await storage.get(doc.storage_key));
        if (!ESTIMATE_PDFS.includes(p.doc_kind) || !p.lines.length) continue;
        const r = recordEstimate(jobId, { ...p, totals: { ...p.totals, checks: p.checks, doc_label: p.doc_label } }, { source: 'ccc-pdf', who }); if (r.estimate_id) n++;
      } catch { /* not a CCC printout */ }
    }
    return n;
  }

  // Bring a repair order up to date with an estimate version
  function merge(jobId, estimateId, who) {
    const est = db.prepare('SELECT * FROM ro_estimates WHERE id = ? AND job_id = ?').get(estimateId, jobId);
    if (!est) throw new HttpError(404, 'Estimate not found');
    const lines = JSON.parse(est.lines || '[]');
    const have = new Map(db.prepare('SELECT * FROM ro_lines WHERE job_id = ? AND manual = 0').all(jobId).map(l => [l.est_key, l]));
    const job = jobRow(jobId);
    const oneTech = techNames(job.tech).length === 1 ? job.tech : null;
    const out = { added: 0, changed: 0, removed: 0 };
    const fresh = !db.prepare('SELECT 1 FROM ro_lines WHERE job_id = ? LIMIT 1').get(jobId); // first fill: no per-line history needed
    let sort = (db.prepare('SELECT MAX(sort) AS s FROM ro_lines WHERE job_id = ?').get(jobId).s || 0);
    db.exec('BEGIN');
    try {
      for (const l of lines) {
        const old = have.get(l.key); have.delete(l.key);
        if (!old) {
          db.prepare(`INSERT INTO ro_lines (job_id, est_key, sort, ${EST_FIELDS.join(', ')}, added_in, tech, part_status) VALUES (?, ?, ?, ${EST_FIELDS.map(() => '?').join(', ')}, ?, ?, ?)`)
            .run(jobId, l.key, ++sort, ...EST_FIELDS.map(k => l[k] ?? null), est.label, isWork(l) ? oneTech : null, (l.part_price || l.part_num) && ['part', 'body', 'glass', 'mechanical', 'frame'].includes(l.kind) ? 'needed' : null);
          out.added++;
          if (!fresh && isWork(l)) event(jobId, who, `${est.label} added: ${l.description || KINDS[l.kind]}`);
          continue;
        }
        const diffs = EST_FIELDS.filter(k => k !== 'line_no' && String(old[k] ?? '') !== String(l[k] ?? ''));
        if (diffs.length || old.removed) {
          db.prepare(`UPDATE ro_lines SET ${EST_FIELDS.map(k => k + ' = ?').join(', ')}, removed = 0, changed_in = ? WHERE id = ?`).run(...EST_FIELDS.map(k => l[k] ?? null), est.label, old.id);
          out.changed++;
          event(jobId, who, `${est.label} ${old.removed ? 'put back' : 'changed'}: ${l.description || old.description}${diffs.length ? ' (' + diffs.map(k => `${FIELD_LABELS[k] || k} ${old[k] ?? '—'} → ${l[k] ?? '—'}`).join(', ') + ')' : ''}`);
        }
      }
      for (const old of have.values()) {
        if (old.removed) continue;
        if (!isWork(old)) { db.prepare('UPDATE ro_lines SET removed = 1, changed_in = ? WHERE id = ?').run(est.label, old.id); continue; }
        db.prepare('UPDATE ro_lines SET removed = 1, changed_in = ? WHERE id = ?').run(est.label, old.id);
        out.removed++;
        event(jobId, who, `${est.label} removed: ${old.description}${old.status === 'done' ? ' (it was already marked done)' : ''}`);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return out;
  }

  // ---------- reading ----------
  function lineOut(l, actual) {
    return { ...l, removed: !!l.removed, manual: !!l.manual, kind_label: KINDS[l.kind] || l.kind, labor_type_label: LABOR_TYPES[l.labor_type] || l.labor_type || null,
      status_label: LINE_STATUS[l.status] || l.status, part_status_label: PART_STATUS[l.part_status] || null,
      hours: r2(hrs(l)), labor_total: r2(laborDollars(l)), parts_total: r2(partsDollars(l)), sublet_total: r2(subletDollars(l)), other_total: r2(otherDollars(l)),
      actual_hours: r2((actual.get(l.id) || 0) / 60), has_part: !!(l.part_price || l.part_num) && !['sublet', 'other'].includes(l.kind) && isWork(l), work: isWork(l) };
  }
  function sessionOut(s) {
    const mins = s.ended_at ? s.minutes : minutesBetween(s.started_at, nowIso());
    return { id: s.id, job_id: s.job_id, line_id: s.line_id, user_id: s.user_id, tech: s.tech_name, started_at: s.started_at, ended_at: s.ended_at, running: !s.ended_at,
      hours: r2(mins / 60), source: s.source, note: s.note, edited_by: s.edited_by, edited_at: s.edited_at, created_by: s.created_by_name, line: s.line_desc || null,
      job_no: s.job_no || null, customer: s.customer_name || null, vehicle: s.vehicle || null, long: !s.ended_at && mins > 12 * 60 };
  }
  const sessionsFor = jobId => db.prepare(`SELECT s.*, l.description AS line_desc FROM labor_sessions s LEFT JOIN ro_lines l ON l.id = s.line_id WHERE s.job_id = ? AND s.deleted = 0 ORDER BY s.started_at DESC`).all(jobId);
  function payFor(userId) { return db.prepare('SELECT * FROM tech_pay WHERE user_id = ?').get(userId) || null; }
  // Job split pay: the job total (checks received: initial estimate payment + supplement payments) minus the job's expenses
  // (the Job costs card), shared equally by the techs named in the job's TECH column. Counts on the job's COMPLETED date (or GONE if blank).
  const checksTotal = jobId => db.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM job_payments WHERE job_id = ? AND kind IN ('initial', 'supplement')").get(jobId).s;
  function jobNet(j) {
    const total = checksTotal(j.id), costs = db.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM job_costs WHERE job_id = ?').get(j.id).s;
    return { total: r2(total), costs: r2(costs), net: r2(Math.max(0, total - costs)) };
  }
  const doneDate = j => j.completed || j.gone || null;
  // Per square: each completed job the crew member is named on pays its squares × their rate, plus the steep, 2-/3-story and
  // extra-layer tear-off charges per square from the material calculator's labor rates (Material prices). Shared evenly
  // when more than one crew member is named. Counts on the job's COMPLETED date (GONE if that's blank), like job split.
  function squareJobsFor(u, from, to, rate) {
    const MAT = require('./materials');
    let saved = null; try { saved = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'material_calc'").get()?.value || 'null'); } catch { /* defaults */ }
    const L = MAT.withDefaults(saved).labor;
    const num = v => Number(String(v ?? '').replace(/[^\d.]/g, '')) || 0;
    return db.prepare("SELECT id, job_no, customer_name, address, tech, roof_squares, roof_pitch, roof_layers, stories, completed, gone FROM jobs WHERE tech IS NOT NULL AND tech != '' AND COALESCE(completed, gone) BETWEEN ? AND ?").all(from, to)
      .filter(j => isTechOf(j, u)).map(j => {
        const sq = num(j.roof_squares), rise = MAT.pitchRise(j.roof_pitch), layers = Math.max(1, Math.round(num(j.roof_layers)) || 1), stories = num(j.stories) || 1;
        const extras = [];
        if (rise !== null && rise >= 10) extras.push([`steep ${rise}/12`, num(L.steep_10_per_sq)]); else if (rise !== null && rise >= 8) extras.push([`steep ${rise}/12`, num(L.steep_8_per_sq)]);
        if (stories >= 3) extras.push([`${stories}-story`, num(L.story_3_per_sq)]); else if (stories >= 2) extras.push(['2-story', num(L.story_2_per_sq)]);
        if (layers > 1) extras.push([`${layers - 1} extra layer${layers > 2 ? 's' : ''}`, num(L.tearoff_per_sq_layer) * (layers - 1)]);
        const perSq = r2((rate || 0) + extras.reduce((t, e) => t + e[1], 0));
        const crew = Math.max(1, usersFor(j.tech).length);
        const total = r2(sq * perSq);
        return { job_id: j.id, job_no: j.job_no || jobNumber(j.id), customer: j.customer_name, address: j.address, date: doneDate(j), squares: sq, per_square: perSq,
          extras: extras.filter(e => e[1]).map(([what, amt]) => ({ what, amt: r2(amt) })), crew, total, share: r2(total / crew), share_squares: r2(sq / crew), missing_squares: !sq };
      });
  }
  function splitJobsFor(u, from, to) {
    return db.prepare("SELECT id, job_no, customer_name, vehicle, tech, estimate_total, completed, gone FROM jobs WHERE tech IS NOT NULL AND tech != '' AND COALESCE(completed, gone) BETWEEN ? AND ?").all(from, to)
      .filter(j => isTechOf(j, u)).map(j => { const n = jobNet(j), techs = Math.max(1, usersFor(j.tech).length);
        return { job_id: j.id, job_no: j.job_no || jobNumber(j.id), customer: j.customer_name, date: doneDate(j), ...n, techs, share: r2(n.net / techs) }; });
  }

  function roOut(jobId, me) {
    const job = jobRow(jobId);
    const sessions = sessionsFor(jobId).map(sessionOut);
    const actual = new Map();
    for (const s of sessions) if (s.line_id) actual.set(s.line_id, (actual.get(s.line_id) || 0) + s.hours * 60);
    const lines = db.prepare('SELECT * FROM ro_lines WHERE job_id = ? ORDER BY sort, id').all(jobId).map(l => lineOut(l, actual));
    const counted = lines.filter(l => !l.removed && l.status !== 'skip'); // money and hours (adjustments included)
    const live = counted.filter(l => l.work);                              // work for the techs
    const sum = f => r2(counted.reduce((t, l) => t + f(l), 0));
    const byTech = {};
    for (const s of sessions) byTech[s.tech] = r2((byTech[s.tech] || 0) + s.hours);
    const out = {
      job: { id: job.id, number: job.job_no || jobNumber(job.id), tech: job.tech, ro_number: job.ro_number, estimate_total: job.estimate_total, started: job.started },
      opened: !!job.ro_opened_at, opened_at: job.ro_opened_at, opened_by: job.ro_opened_by,
      estimates: db.prepare('SELECT id, label, source, line_count, total, totals, created_by_name, created_at FROM ro_estimates WHERE job_id = ? ORDER BY id').all(jobId).map(e => ({ ...e, totals: e.totals ? JSON.parse(e.totals) : null })),
      groups: Object.keys(GROUPS),
      lines, sessions, kinds: KINDS, statuses: LINE_STATUS, part_statuses: PART_STATUS, labor_types: LABOR_TYPES,
      techs: [...new Set([...techUsers().map(u => u.name), ...techNames(job.tech).length ? [job.tech] : []])],
      totals: { hours: sum(hrs), labor: sum(laborDollars), pdr: sum(pdrDollars), ri_labor: r2(sum(laborDollars) - sum(pdrDollars)), parts: sum(partsDollars), sublet: sum(subletDollars), other: sum(otherDollars),
        actual_hours: r2(sessions.reduce((t, s) => t + s.hours, 0)), lines: live.length, done: live.filter(l => l.status === 'done').length,
        parts_waiting: live.filter(l => l.has_part && ['needed', 'ordered'].includes(l.part_status)).length },
      by_tech: Object.entries(byTech).map(([tech, hours]) => ({ tech, hours })),
      events: db.prepare('SELECT at, by_name, text FROM ro_events WHERE job_id = ? ORDER BY id DESC LIMIT 100').all(jobId),
    };
    out.totals.grand = r2(out.totals.labor + out.totals.parts + out.totals.sublet + out.totals.other);
    if (me.role === 'admin') out.labor_cost = laborCost(jobId, live, sessions);
    return out;
  }
  // What the techs on this job earn for it under their pay plans (admins only)
  function laborCost(jobId, live, sessions) {
    const rows = [];
    for (const u of techUsers()) {
      const pay = payFor(u.id);
      const mine = live.filter(l => l.tech && usersFor(l.tech).some(x => x.id === u.id));
      const share = l => 1 / Math.max(1, usersFor(l.tech).length);
      const clocked = sessions.filter(s => s.user_id === u.id).reduce((t, s) => t + s.hours, 0);
      if (!mine.length && !clocked && !(payFor(u.id)?.pay_type === 'job_split' && isTechOf(jobRow(jobId), u))) continue;
      const flagged = mine.reduce((t, l) => t + l.hours * share(l), 0), dollars = mine.reduce((t, l) => t + l.labor_total * share(l), 0);
      const pdr = mine.reduce((t, l) => t + pdrDollars(l) * share(l), 0);
      const job = jobRow(jobId), named = isTechOf(job, u), jn = jobNet(job);
      const net = named ? jn.net / Math.max(1, usersFor(job.tech).length) : 0;
      const cost = earned(pay, { clocked, flagged, dollars, pdr, net });
      rows.push({ net_share: r2(net), job_total: jn.total, job_costs: jn.costs, tech: u.name, pay_type: pay?.pay_type || null, rate: pay?.rate ?? null, clocked: r2(clocked), flagged: r2(flagged), labor_dollars: r2(dollars), pdr_dollars: r2(pdr), cost: cost === null ? null : r2(cost) });
    }
    return { rows, total: r2(rows.reduce((t, r) => t + (r.cost || 0), 0)), missing_pay: rows.some(r => r.cost === null) };
  }

  // ---------- office routes ----------
  route('GET', '/api/jobs/:id/ro', STAFF, async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me);
    await backfill(j.id, 'Saved estimate');
    send(res, 200, roOut(j.id, me));
  });
  route('POST', '/api/jobs/:id/ro/open', STAFF, async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me), b = await readBody(req);
    if (j.ro_opened_at) throw new HttpError(400, 'This job already has a repair order');
    await backfill(j.id, 'Saved estimate');
    const est = b.estimate_id ? db.prepare('SELECT id, label FROM ro_estimates WHERE id = ? AND job_id = ?').get(Number(b.estimate_id), j.id)
      : db.prepare('SELECT id, label FROM ro_estimates WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(j.id);
    db.prepare('UPDATE jobs SET ro_opened_at = ?, ro_opened_by = ? WHERE id = ?').run(nowIso(), me.name, j.id);
    const r = est ? merge(j.id, est.id, me.name) : null;
    event(j.id, me.name, est ? `Repair order created from ${est.label} (${r.added} lines)` : 'Repair order created (no estimate — lines added by hand)');
    send(res, 200, roOut(j.id, me));
  });
  route('POST', '/api/jobs/:id/ro/merge', STAFF, async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me), b = await readBody(req);
    if (!j.ro_opened_at) throw new HttpError(400, 'Create the repair order first');
    const r = merge(j.id, Number(b.estimate_id), me.name);
    send(res, 200, { ...r, ro: roOut(j.id, me) });
  });
  const numOrNull = (x, label) => { if (x === undefined || x === null || String(x).trim() === '') return null; const n = Number(String(x).replace(/[$,]/g, '')); if (!isFinite(n) || n < 0) throw new HttpError(400, `${label}: "${x}" is not a number`); return n; };
  function cleanLine(b, old = {}) {
    const o = {};
    if (b.description !== undefined) { o.description = String(b.description || '').trim().slice(0, 300); if (!o.description) throw new HttpError(400, 'Describe the work'); }
    if (b.kind !== undefined) { if (!KINDS[b.kind]) throw new HttpError(400, 'Pick a type'); o.kind = b.kind; }
    for (const [k, label] of [['labor_hours', 'Labor hours'], ['labor_amt', 'Labor $'], ['paint_hours', 'Paint hours'], ['paint_amt', 'Paint $'], ['part_price', 'Part price'], ['quantity', 'Qty'], ['other_amt', 'Amount']])
      if (b[k] !== undefined) o[k] = numOrNull(b[k], label);
    if (b.part_num !== undefined) o.part_num = String(b.part_num || '').trim().slice(0, 60) || null;
    if (b.tech !== undefined) o.tech = String(b.tech || '').trim().slice(0, 80) || null;
    if (b.notes !== undefined) o.notes = String(b.notes || '').trim().slice(0, 1000) || null;
    if (b.status !== undefined) { if (!LINE_STATUS[b.status]) throw new HttpError(400, 'Pick a status'); o.status = b.status; }
    if (b.part_status !== undefined) { if (b.part_status && !PART_STATUS[b.part_status]) throw new HttpError(400, 'Pick a part status'); o.part_status = b.part_status || null; }
    return o;
  }
  function applyLine(old, set, who) {
    if (!Object.keys(set).length) return;
    if (set.status && set.status !== old.status) {
      if (set.status === 'done') { set.done_at = nowIso(); set.done_by = who; } else { set.done_at = null; set.done_by = null; }
    }
    // only hand-added lines can have their estimate figures changed; estimate lines follow CCC
    if (!old.manual) for (const k of EST_FIELDS) delete set[k];
    if (!Object.keys(set).length) throw new HttpError(400, 'Estimate lines follow the CCC estimate — change them with a supplement');
    db.prepare(`UPDATE ro_lines SET ${Object.keys(set).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(set), old.id);
    if (set.tech) ensureJobTech(old.job_id, set.tech, who);
    const parts = [];
    if ('tech' in set && (set.tech || '') !== (old.tech || '')) parts.push(`tech ${old.tech || '—'} → ${set.tech || '—'}`);
    if ('status' in set && set.status !== old.status) parts.push(`${LINE_STATUS[old.status]} → ${LINE_STATUS[set.status]}`);
    if ('part_status' in set && (set.part_status || '') !== (old.part_status || '')) parts.push(`part ${PART_STATUS[old.part_status] || '—'} → ${PART_STATUS[set.part_status] || '—'}`);
    if (old.manual) for (const k of EST_FIELDS) if (k in set && String(set[k] ?? '') !== String(old[k] ?? '')) parts.push(`${FIELD_LABELS[k] || k} ${old[k] ?? '—'} → ${set[k] ?? '—'}`);
    if (parts.length) event(old.job_id, who, `${set.description || old.description}: ${parts.join(', ')}`);
  }
  route('POST', '/api/jobs/:id/ro/lines', STAFF, async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me);
    if (!j.ro_opened_at) throw new HttpError(400, 'Create the repair order first');
    const o = cleanLine({ kind: 'body', ...(await readBody(req)) });
    if (!o.description) throw new HttpError(400, 'Describe the work');
    const sort = (db.prepare('SELECT MAX(sort) AS s FROM ro_lines WHERE job_id = ?').get(j.id).s || 0) + 1;
    if ((o.part_price || o.part_num) && o.kind !== 'sublet' && o.part_status === undefined) o.part_status = 'needed';
    const cols = Object.keys(o);
    const id = Number(db.prepare(`INSERT INTO ro_lines (job_id, sort, manual, added_in, ${cols.join(', ')}) VALUES (?, ?, 1, 'Added in Roof Center', ${cols.map(() => '?').join(', ')})`).run(j.id, sort, ...cols.map(k => o[k])).lastInsertRowid);
    if (o.tech) ensureJobTech(j.id, o.tech, me.name);
    event(j.id, me.name, `Line added: ${o.description}`);
    send(res, 201, { id });
  });
  route('PUT', '/api/ro-lines/:id', STAFF, async (req, res, p, me) => {
    const l = lineById(p.id); if (!l) throw new HttpError(404, 'Line not found');
    loadJob(l.job_id, me);
    applyLine(l, cleanLine(await readBody(req), l), me.name);
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/ro-lines/:id', STAFF, (req, res, p, me) => {
    const l = lineById(p.id); if (!l) throw new HttpError(404, 'Line not found');
    loadJob(l.job_id, me);
    if (!l.manual) throw new HttpError(400, 'Lines from the estimate can\'t be deleted — set them to "Not doing" instead');
    db.prepare('UPDATE labor_sessions SET line_id = NULL WHERE line_id = ?').run(l.id);
    db.prepare('DELETE FROM ro_lines WHERE id = ?').run(l.id);
    event(l.job_id, me.name, `Line deleted: ${l.description}`);
    send(res, 200, { ok: true });
  });
  // Give several lines to one tech at once
  route('POST', '/api/jobs/:id/ro/assign', STAFF, async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me), b = await readBody(req);
    const tech = String(b.tech || '').trim().slice(0, 80) || null;
    const ids = (Array.isArray(b.line_ids) ? b.line_ids : []).map(Number);
    // either picked lines, or every line of one type that isn't done yet ("all PDR lines")
    const lines = b.group ? (GROUPS[b.group] ? db.prepare("SELECT * FROM ro_lines WHERE job_id = ? AND removed = 0 AND status NOT IN ('done', 'skip')").all(j.id).filter(GROUPS[b.group]) : [])
      : ids.length ? db.prepare(`SELECT * FROM ro_lines WHERE job_id = ? AND id IN (${ids.map(() => '?').join(',')})`).all(j.id, ...ids).filter(isWork) : [];
    for (const l of lines) db.prepare('UPDATE ro_lines SET tech = ? WHERE id = ?').run(tech, l.id);
    if (lines.length && tech) ensureJobTech(j.id, tech, me.name);
    if (lines.length) event(j.id, me.name, `${lines.length} line${lines.length === 1 ? '' : 's'} assigned to ${tech || 'nobody'}`);
    send(res, 200, { updated: lines.length });
  });

  // ---------- labor sessions ----------
  function stopSession(s, endIso, who) {
    const end = endIso || nowIso();
    if (Date.parse(end) < Date.parse(s.started_at)) throw new HttpError(400, 'The stop time is before the start time');
    db.prepare('UPDATE labor_sessions SET ended_at = ?, minutes = ?, edited_by = COALESCE(?, edited_by) WHERE id = ?').run(end, minutesBetween(s.started_at, end), who || null, s.id);
  }
  function startSession(job, user, lineId, source) {
    let line = null;
    if (lineId) { line = lineById(lineId); if (!line || line.job_id !== job.id) throw new HttpError(400, 'That line is not on this job'); }
    const open = db.prepare('SELECT * FROM labor_sessions WHERE user_id = ? AND ended_at IS NULL AND deleted = 0').all(user.id);
    for (const s of open) stopSession(s);
    const id = Number(db.prepare('INSERT INTO labor_sessions (job_id, line_id, user_id, tech_name, started_at, source, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(job.id, line?.id || null, user.id, user.name, nowIso(), source, user.name).lastInsertRowid);
    if (line && line.status === 'todo') applyLine(line, { status: 'doing', ...(line.tech ? {} : { tech: user.name }) }, user.name + ' (tech)');
    // the first clock-on also marks the job started on the Customers sheet
    if (!job.started) {
      db.prepare('UPDATE jobs SET started = ? WHERE id = ?').run(today(), job.id);
      db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(job.id, 'started', today(), user.name + ' (tech)');
      if (markTechWorking) markTechWorking(job.id, user.name + ' (tech)');
      pushGrid(job.id);
    }
    return { id, stopped: open.map(s => s.job_id) };
  }
  const toIso = (s, label) => { const t = Date.parse(s); if (!s || isNaN(t)) throw new HttpError(400, `${label}: pick a date and time`); return new Date(t).toISOString(); };
  // Office adds time a tech forgot to clock (date/time given in the browser's time zone as ISO)
  route('POST', '/api/jobs/:id/labor', STAFF, async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me), b = await readBody(req);
    const u = db.prepare("SELECT id, name FROM users WHERE id = ? AND role = 'tech'").get(Number(b.user_id));
    if (!u) throw new HttpError(400, 'Pick a tech');
    const start = toIso(b.started_at, 'Start'), end = toIso(b.ended_at, 'End');
    if (Date.parse(end) <= Date.parse(start)) throw new HttpError(400, 'The end has to be after the start');
    if (Date.parse(end) - Date.parse(start) > 16 * 3600e3) throw new HttpError(400, 'One entry can be at most 16 hours — add separate days separately');
    const note = String(b.note || '').trim(); if (!note) throw new HttpError(400, 'Say why the time is being added');
    const lineId = b.line_id ? Number(b.line_id) : null;
    if (lineId && lineById(lineId)?.job_id !== j.id) throw new HttpError(400, 'That line is not on this job');
    db.prepare('INSERT INTO labor_sessions (job_id, line_id, user_id, tech_name, started_at, ended_at, minutes, source, note, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(j.id, lineId, u.id, u.name, start, end, minutesBetween(start, end), 'office', note.slice(0, 300), me.name);
    event(j.id, me.name, `Added ${r2(minutesBetween(start, end) / 60)} h for ${u.name}: ${note}`);
    send(res, 201, { ok: true });
  });
  route('PUT', '/api/labor/:id', STAFF, async (req, res, p, me) => {
    const s = db.prepare('SELECT * FROM labor_sessions WHERE id = ? AND deleted = 0').get(Number(p.id)); if (!s) throw new HttpError(404, 'Time entry not found');
    loadJob(s.job_id, me);
    const b = await readBody(req), note = String(b.note || '').trim();
    if (!note) throw new HttpError(400, 'Say why the time is being changed');
    const start = toIso(b.started_at, 'Start'), end = b.ended_at ? toIso(b.ended_at, 'End') : null;
    if (end && Date.parse(end) <= Date.parse(start)) throw new HttpError(400, 'The end has to be after the start');
    if (end && Date.parse(end) - Date.parse(start) > 16 * 3600e3) throw new HttpError(400, 'One entry can be at most 16 hours');
    db.prepare("UPDATE labor_sessions SET started_at = ?, ended_at = ?, minutes = ?, edited_by = ?, edited_at = ?, note = ? WHERE id = ?")
      .run(start, end, end ? minutesBetween(start, end) : null, me.name, nowIso(), [s.note, note].filter(Boolean).join(' · ').slice(0, 500), s.id);
    event(s.job_id, me.name, `Changed ${s.tech_name}'s time (${r2((s.minutes ?? minutesBetween(s.started_at, nowIso())) / 60)} h → ${end ? r2(minutesBetween(start, end) / 60) + ' h' : 'still running'}): ${note}`);
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/labor/:id', STAFF, (req, res, p, me, url) => {
    const s = db.prepare('SELECT * FROM labor_sessions WHERE id = ? AND deleted = 0').get(Number(p.id)); if (!s) throw new HttpError(404, 'Time entry not found');
    loadJob(s.job_id, me);
    const note = (url.searchParams.get('reason') || '').trim(); if (!note) throw new HttpError(400, 'Say why the time is being removed');
    db.prepare('UPDATE labor_sessions SET deleted = 1, edited_by = ?, edited_at = ? WHERE id = ?').run(me.name, nowIso(), s.id);
    event(s.job_id, me.name, `Removed ${s.tech_name}'s time entry (${r2((s.minutes ?? 0) / 60)} h): ${note}`);
    send(res, 200, { ok: true });
  });
  route('POST', '/api/labor/:id/stop', [...STAFF, 'tech'], (req, res, p, me) => {
    const s = db.prepare('SELECT * FROM labor_sessions WHERE id = ? AND deleted = 0').get(Number(p.id)); if (!s) throw new HttpError(404, 'Time entry not found');
    if (me.role === 'tech' && s.user_id !== me.id) throw new HttpError(403, "That's not your timer");
    if (!s.ended_at) { stopSession(s, null, me.role === 'tech' ? null : me.name); if (me.role !== 'tech') event(s.job_id, me.name, `Stopped ${s.tech_name}'s timer`); }
    send(res, 200, { ok: true });
  });
  // Who's working on what right now
  route('GET', '/api/labor/now', STAFF, (req, res) => {
    send(res, 200, db.prepare(`SELECT s.*, l.description AS line_desc, j.job_no, j.customer_name, j.vehicle FROM labor_sessions s JOIN jobs j ON j.id = s.job_id LEFT JOIN ro_lines l ON l.id = s.line_id
      WHERE s.ended_at IS NULL AND s.deleted = 0 ORDER BY s.started_at`).all().map(sessionOut));
  });

  // ---------- tech phone app ----------
  route('GET', '/api/tech/jobs/:id/ro', ['tech'], (req, res, p, me) => {
    const j = loadJob(Number(p.id), me);
    const actual = new Map();
    for (const s of sessionsFor(j.id)) if (s.line_id) actual.set(s.line_id, (actual.get(s.line_id) || 0) + (s.ended_at ? s.minutes : minutesBetween(s.started_at, nowIso())));
    const mineFirst = l => l.tech && usersFor(l.tech).some(u => u.id === me.id) ? 0 : l.tech ? 2 : 1;
    // techs see the work and the hours, not the insurance dollars
    const all = db.prepare("SELECT * FROM ro_lines WHERE job_id = ? AND removed = 0 AND status != 'skip' AND kind NOT IN ('note', 'adjust') ORDER BY sort, id").all(j.id).map(l => lineOut(l, actual))
      .map(l => ({ id: l.id, description: l.description, kind: l.kind, kind_label: l.kind_label, operation: l.operation, hours: l.hours, labor_hours: l.labor_hours, paint_hours: l.paint_hours,
        part_num: l.part_num, has_part: l.has_part, part_status_label: l.part_status_label, quantity: l.quantity, tech: l.tech, status: l.status, notes: l.notes, note: l.note, actual_hours: l.actual_hours, mine: mineFirst(l) === 0, work: l.work }));
    // estimate order; a heading only if work follows it
    const lines = all.filter((l, i) => {
      if (l.work) return true;
      for (let k = i + 1; k < all.length; k++) { if (all[k].work) return true; if (all[k].kind === 'section') return false; }
      return false;
    });
    const running = db.prepare('SELECT s.*, l.description AS line_desc, j.job_no FROM labor_sessions s JOIN jobs j ON j.id = s.job_id LEFT JOIN ro_lines l ON l.id = s.line_id WHERE s.user_id = ? AND s.ended_at IS NULL AND s.deleted = 0').get(me.id);
    const myMins = db.prepare('SELECT started_at, ended_at, minutes FROM labor_sessions WHERE job_id = ? AND user_id = ? AND deleted = 0').all(j.id, me.id).reduce((t, s) => t + (s.ended_at ? s.minutes : minutesBetween(s.started_at, nowIso())), 0);
    send(res, 200, { opened: !!j.ro_opened_at, lines, statuses: LINE_STATUS, running: running ? sessionOut(running) : null, my_hours: r2(myMins / 60) });
  });
  route('GET', '/api/tech/labor/current', ['tech'], (req, res, p, me) => {
    const s = db.prepare('SELECT s.*, l.description AS line_desc, j.job_no, j.customer_name, j.vehicle FROM labor_sessions s JOIN jobs j ON j.id = s.job_id LEFT JOIN ro_lines l ON l.id = s.line_id WHERE s.user_id = ? AND s.ended_at IS NULL AND s.deleted = 0').get(me.id);
    send(res, 200, s ? sessionOut(s) : null);
  });
  route('POST', '/api/tech/jobs/:id/labor/start', ['tech'], async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me), b = await readBody(req);
    if (j.dnp === 'Yes') throw new HttpError(400, 'This car is marked DNP — Do Not Proceed. Check with the office first.');
    send(res, 200, startSession(j, me, b.line_id ? Number(b.line_id) : null, 'phone'));
  });
  route('PATCH', '/api/tech/ro-lines/:id', ['tech'], async (req, res, p, me) => {
    const l = lineById(p.id); if (!l || l.removed || !isWork(l)) throw new HttpError(404, 'Line not found');
    loadJob(l.job_id, me);
    if (l.tech && !usersFor(l.tech).some(u => u.id === me.id)) throw new HttpError(403, `This line is ${l.tech}'s. Ask the office to move it to you.`);
    const b = await readBody(req);
    if (!LINE_STATUS[b.status] || b.status === 'skip') throw new HttpError(400, 'Pick a status');
    const set = { status: b.status };
    if (!l.tech) set.tech = me.name; // working an unassigned line claims it
    if (b.notes !== undefined) set.notes = String(b.notes || '').trim().slice(0, 1000) || null;
    applyLine(l, set, me.name + ' (tech)');
    send(res, 200, { ok: true });
  });

  // ---------- pay plans and the labor report (admins) ----------
  route('GET', '/api/labor/pay', ADMIN, (req, res) => {
    send(res, 200, { types: PAY_TYPES, techs: techUsers().map(u => ({ ...u, ...(payFor(u.id) || {}), user_id: u.id })) });
  });
  route('PUT', '/api/labor/pay/:id', ADMIN, async (req, res, p, me) => {
    const u = db.prepare("SELECT id, name FROM users WHERE id = ? AND role = 'tech'").get(Number(p.id)); if (!u) throw new HttpError(404, 'Tech not found');
    const b = await readBody(req);
    if (!b.pay_type) { db.prepare('DELETE FROM tech_pay WHERE user_id = ?').run(u.id); return send(res, 200, { ok: true }); }
    if (!PAY_TYPES[b.pay_type]) throw new HttpError(400, 'Pick how this crew member is paid');
    const rate = numOrNull(b.rate, 'Rate');
    if (rate === null) throw new HttpError(400, 'Enter the rate');
    if ((b.pay_type.startsWith('commission') || b.pay_type === 'job_split') && rate > 100) throw new HttpError(400, 'That is a percent (e.g. 40)');
    if (b.pay_type === 'per_square' && rate > 1000) throw new HttpError(400, 'That is dollars per square (e.g. 75)');
    db.prepare('INSERT INTO tech_pay (user_id, pay_type, rate, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET pay_type = excluded.pay_type, rate = excluded.rate, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
      .run(u.id, b.pay_type, rate, me.name, nowIso());
    send(res, 200, { ok: true });
  });
  // Hours and pay per tech for a period. Clocked hours count on the day the timer started; finished work counts on the day the line was marked done.
  route('GET', '/api/labor/report', ADMIN, (req, res, p, me, url) => {
    const to = isDate(url.searchParams.get('to')) ? url.searchParams.get('to') : today();
    const from = isDate(url.searchParams.get('from')) ? url.searchParams.get('from') : to.slice(0, 8) + '01';
    const inRange = iso => { const dd = localDate(iso); return dd >= from && dd <= to; };
    const sessions = db.prepare(`SELECT s.*, l.description AS line_desc, j.job_no, j.customer_name, j.vehicle FROM labor_sessions s JOIN jobs j ON j.id = s.job_id LEFT JOIN ro_lines l ON l.id = s.line_id
      WHERE s.deleted = 0 AND s.started_at >= ? ORDER BY s.started_at`).all(new Date(Date.parse(from + 'T00:00:00Z') - 2 * 86400e3).toISOString()).filter(s => inRange(s.started_at));
    const done = db.prepare(`SELECT l.*, j.job_no FROM ro_lines l JOIN jobs j ON j.id = l.job_id WHERE l.status = 'done' AND l.removed = 0 AND l.done_at IS NOT NULL AND l.tech IS NOT NULL`).all().filter(l => isWork(l) && inRange(l.done_at));
    const techs = techUsers().map(u => {
      const pay = payFor(u.id);
      const mine = sessions.filter(s => s.user_id === u.id).map(sessionOut);
      const lines = done.filter(l => usersFor(l.tech).some(x => x.id === u.id)).map(l => ({ l, share: 1 / Math.max(1, usersFor(l.tech).length) }));
      const clocked = mine.reduce((t, s) => t + s.hours, 0);
      const flagged = lines.reduce((t, x) => t + hrs(x.l) * x.share, 0), dollars = lines.reduce((t, x) => t + laborDollars(x.l) * x.share, 0);
      const pdr = lines.reduce((t, x) => t + pdrDollars(x.l) * x.share, 0);
      const split = pay?.pay_type === 'job_split' ? splitJobsFor(u, from, to) : [];
      const net = split.reduce((t, x) => t + x.share, 0);
      const sqJobs = squareJobsFor(u, from, to, pay?.pay_type === 'per_square' ? pay.rate : 0);
      const squarePay = sqJobs.reduce((t, x) => t + x.share, 0);
      const pay_amount = earned(pay, { clocked, flagged, dollars, pdr, net, squarePay });
      const jobs = [...new Set([...mine.map(s => s.job_no || s.job_id), ...lines.map(x => x.l.job_no || x.l.job_id), ...split.map(x => x.job_no), ...sqJobs.map(x => x.job_no)])];
      return { user_id: u.id, name: u.name, pay_type: pay?.pay_type || null, rate: pay?.rate ?? null, clocked: r2(clocked), flagged: r2(flagged), labor_dollars: r2(dollars), pdr_dollars: r2(pdr),
        efficiency: clocked && flagged ? Math.round(flagged / clocked * 100) : null, lines_done: lines.length, jobs: jobs.length, pay: pay_amount === null ? null : r2(pay_amount),
        running: mine.some(s => s.running), sessions: mine, split_jobs: split.map(x => ({ ...x, pay: r2(x.share * pay.rate / 100) })), net_dollars: r2(net),
        squares: r2(sqJobs.reduce((t, x) => t + x.share_squares, 0)), square_jobs: pay?.pay_type === 'per_square' ? sqJobs : [], jobs_done: sqJobs.length };
    }).filter(t => t.clocked || t.lines_done || t.pay_type || t.jobs_done);
    // Sales commission: a % of the job total (checks received; no expenses taken out) for the job's SALES PERSON, counted on the job's COMPLETED date (or GONE)
    const salesPct = Number(db.prepare("SELECT value FROM settings WHERE key = 'sales_commission_pct'").get()?.value ?? 20);
    const reps = {};
    for (const j of db.prepare("SELECT id, job_no, customer_name, salesperson, estimate_total, completed, gone FROM jobs WHERE salesperson IS NOT NULL AND salesperson != '' AND COALESCE(completed, gone) BETWEEN ? AND ?").all(from, to)) {
      const name = String(j.salesperson).trim(), k = name.toUpperCase(), total = checksTotal(j.id);
      const r = reps[k] || (reps[k] = { name, jobs: [], total: 0 });
      r.jobs.push({ job_id: j.id, job_no: j.job_no || jobNumber(j.id), customer: j.customer_name, date: doneDate(j), total: r2(total), pay: r2(total * salesPct / 100) });
      r.total += total;
    }
    const sales = Object.values(reps).map(r => ({ ...r, total: r2(r.total), pay: r2(r.total * salesPct / 100) })).sort((a, b) => b.pay - a.pay);
    send(res, 200, { from, to, techs, pay_types: PAY_TYPES, total_pay: r2(techs.reduce((t, x) => t + (x.pay || 0), 0)),
      sales, sales_pct: salesPct, sales_total_pay: r2(sales.reduce((t, x) => t + x.pay, 0)) });
  });
  route('PUT', '/api/labor/sales-pct', ADMIN, async (req, res) => {
    const v = numOrNull((await readBody(req)).pct, 'Sales commission');
    if (v === null || v > 100) throw new HttpError(400, 'Enter a percent between 0 and 100');
    db.prepare("INSERT INTO settings (key, value) VALUES ('sales_commission_pct', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(v));
    send(res, 200, { ok: true });
  });

  return { recordEstimate };
};
