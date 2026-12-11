// The roofing side of the job, beyond the Customers grid: the records a roofing office keeps for each job, and the
// lists that cut across jobs (what's waiting on the insurance company, which mortgage checks are stuck, whose
// insurance is about to lapse, who's owed commission).
//
//   Supplements        each supplement sent to the carrier, what was asked and what came back (fills SUPP1–3)
//   Mortgage checks    insurance checks made out to the mortgage company too: endorsed, sent, inspected, released
//   Measurements       EagleView / Hover / GAF QuickMeasure / RoofSnap / Roofr reports (read from the PDF) or typed in
//   Proposals          good / better / best options for retail jobs, as a branded PDF; accepting one sets the price
//   Permits            applied, issued, inspections, closed (fills PERMIT #)
//   Dumpsters & deliveries   drop-offs, material deliveries and pickups by date
//   Lien waivers       conditional / unconditional, progress / final, from subs and suppliers (and ours to the owner)
//   Commissions        what each rep is owed per job, from their plan, the checks in and the job's costs
//   Warranties         manufacturer and workmanship warranties: registered, when they run out
//   Service tickets    leak calls, warranty work and repairs, with or without a job
//   Sub insurance      each subcontractor's general liability and workers' comp, with expiry warnings
//   Insurance estimates  every Xactimate / Symbility estimate and supplement read onto the job, with what changed
//
// Every kind is described once in KINDS (fields, what counts as open, what it fills on the job), and the same few
// routes and the console's forms (public/roofing.js) work from that description.

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: process.env.TZ || 'America/Phoenix' });
const addYears = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCFullYear(x.getUTCFullYear() + Number(n)); return x.toISOString().slice(0, 10); };
const r2 = n => Math.round(n * 100) / 100;

const SUB = 'body_shop'; // vendor type for subcontractors (src/grid.js VENDOR_TYPES)

const KINDS = {
  supplements: {
    label: 'Supplements', one: 'supplement', icon: '📑', scope: 'job', section: 'jobs',
    hint: 'Each supplement sent to the insurance company: what was asked for, and what they approved. The first three approved amounts fill SUPP1–SUPP3.',
    fields: [
      { key: 'number', label: 'Supp #', type: 'number', width: 60 },
      { key: 'status', label: 'Status', type: 'select', options: ['Draft', 'Sent', 'Approved', 'Partly approved', 'Denied', 'Appraisal'], def: 'Draft' },
      { key: 'items', label: 'What was asked for', type: 'longtext', hint: 'Line items: decking, drip edge, starter, steep / high charges, code items, O&P…' },
      { key: 'sent_on', label: 'Sent', type: 'date' },
      { key: 'amount_requested', label: 'Asked for', type: 'money' },
      { key: 'amount_approved', label: 'Approved', type: 'money' },
      { key: 'decided_on', label: 'Answer received', type: 'date' },
      { key: 'follow_up', label: 'Follow up on', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    open: "status IN ('Draft', 'Sent', 'Appraisal')", due: 'follow_up', order: 'number, id',
  },
  mortgage_checks: {
    label: 'Mortgage checks', one: 'mortgage check', icon: '🏦', scope: 'job', section: 'accounting',
    hint: 'Insurance checks made out to the homeowner and the mortgage company: endorsed, sent off, inspected and released.',
    fields: [
      { key: 'check_no', label: 'Check #', type: 'text', width: 90 },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'kind', label: 'Which check', type: 'select', options: ['ACV', 'Depreciation', 'Supplement', 'Other'], def: 'ACV' },
      { key: 'mortgage_company', label: 'Mortgage company', type: 'text', fromJob: 'mortgage_company' },
      { key: 'loan_no', label: 'Loan #', type: 'text', fromJob: 'loan_no', list: false },
      { key: 'status', label: 'Status', type: 'select', options: ['Received', 'Endorsed by homeowner', 'Sent to mortgage co', 'Waiting on inspection', 'Released', 'Deposited'], def: 'Received' },
      { key: 'received_on', label: 'Received', type: 'date' },
      { key: 'sent_on', label: 'Sent to mortgage co', type: 'date' },
      { key: 'inspection_needed', label: 'Inspection needed', type: 'yesno', list: false },
      { key: 'inspection_on', label: 'Inspection', type: 'date', list: false },
      { key: 'released_on', label: 'Funds released', type: 'date' },
      { key: 'follow_up', label: 'Follow up on', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false, hint: 'Who you spoke to at the loss draft department, what they still need…' },
    ],
    open: "status NOT IN ('Released', 'Deposited')", due: 'follow_up', order: 'received_on, id',
  },
  measurements: {
    label: 'Measurements', one: 'measurement', icon: '📐', scope: 'job', section: 'jobs',
    hint: 'Roof measurement reports. Upload the EagleView, Hover, GAF QuickMeasure, RoofSnap or Roofr PDF and it is read for you. Fills SQUARES, PITCH and STORIES where they are blank.',
    fields: [
      { key: 'source', label: 'From', type: 'select', options: ['EagleView', 'Hover', 'GAF QuickMeasure', 'RoofSnap', 'Roofr', 'Aerial report', 'Hand measured', 'Other'] },
      { key: 'report_no', label: 'Report #', type: 'text', list: false },
      { key: 'total_area', label: 'Area (sq ft)', type: 'number' },
      { key: 'squares', label: 'Squares', type: 'number' },
      { key: 'waste_pct', label: 'Waste %', type: 'number', list: false },
      { key: 'squares_with_waste', label: 'Squares w/ waste', type: 'number' },
      { key: 'pitch', label: 'Pitch', type: 'text', width: 60 },
      { key: 'stories', label: 'Stories', type: 'number', list: false },
      { key: 'facets', label: 'Facets', type: 'number', list: false },
      { key: 'ridges_hips', label: 'Ridges/hips (ft)', type: 'number' },
      { key: 'ridges', label: 'Ridges only (ft)', type: 'number', list: false, hint: 'Leave blank if the report only gives ridges + hips together' },
      { key: 'hips', label: 'Hips only (ft)', type: 'number', list: false },
      { key: 'valleys', label: 'Valleys (ft)', type: 'number' },
      { key: 'rakes', label: 'Rakes (ft)', type: 'number' },
      { key: 'eaves', label: 'Eaves (ft)', type: 'number' },
      { key: 'step_flashing', label: 'Step flashing (ft)', type: 'number', list: false },
      { key: 'flashing', label: 'Flashing (ft)', type: 'number', list: false },
      { key: 'penetrations', label: 'Penetrations', type: 'number', list: false, hint: 'Pipes and vents coming through the roof' },
      { key: 'hover_url', label: 'Hover 3D model', type: 'text', list: false },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    order: 'id',
  },
  proposals: {
    label: 'Proposals', one: 'proposal', icon: '📝', scope: 'job', section: 'sales',
    hint: 'Good / better / best options for the homeowner, as a PDF with your company profile. Marking one accepted sets OUR ESTIMATE $ (and AMOUNT APPROVED on retail jobs) and the CONTRACT SIGNED date.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'Roof replacement proposal' },
      { key: 'status', label: 'Status', type: 'select', options: ['Draft', 'Sent', 'Accepted', 'Declined'], def: 'Draft' },
      { key: 'options', label: 'Options', type: 'options', list: false },
      { key: 'terms', label: 'Terms', type: 'longtext', list: false, def: '50% due at material delivery, balance due at completion. Price good for 30 days. Any rotten decking replaced at $85 per sheet.' },
      { key: 'sent_on', label: 'Sent', type: 'date' },
      { key: 'valid_until', label: 'Good until', type: 'date', list: false },
      { key: 'accepted_option', label: 'Option chosen', type: 'text' },
      { key: 'accepted_on', label: 'Accepted', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    open: "status IN ('Draft', 'Sent')", order: 'id',
  },
  permits: {
    label: 'Permits', one: 'permit', icon: '🏛️', scope: 'job', section: 'jobs',
    hint: 'Building permits: applied, issued, inspections, closed. The permit number fills PERMIT #.',
    fields: [
      { key: 'jurisdiction', label: 'City / county', type: 'text' },
      { key: 'permit_no', label: 'Permit #', type: 'text' },
      { key: 'status', label: 'Status', type: 'select', options: ['To apply', 'Applied', 'Issued', 'Inspection scheduled', 'Passed', 'Failed', 'Closed', 'Not needed'], def: 'To apply' },
      { key: 'applied_on', label: 'Applied', type: 'date' },
      { key: 'issued_on', label: 'Issued', type: 'date' },
      { key: 'fee', label: 'Fee', type: 'money' },
      { key: 'expires_on', label: 'Expires', type: 'date', list: false },
      { key: 'inspection_on', label: 'Inspection', type: 'date' },
      { key: 'inspector', label: 'Inspector', type: 'text', list: false },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    open: "status NOT IN ('Passed', 'Closed', 'Not needed')", due: 'inspection_on', order: 'id',
  },
  logistics: {
    label: 'Dumpsters & deliveries', one: 'dumpster or delivery', icon: '🚛', scope: 'job', section: 'techs',
    hint: 'Dumpster drop-offs and pickups, material deliveries and haul-offs, by date.',
    fields: [
      { key: 'kind', label: 'What', type: 'select', options: ['Dumpster', 'Material delivery', 'Haul-off / pickup', 'Porta-john', 'Other'], def: 'Dumpster' },
      { key: 'vendor', label: 'Company', type: 'vendor', vendorTypes: ['detail', 'parts', 'other'] },
      { key: 'details', label: 'Size / what', type: 'text', hint: '20-yard dumpster, 30 sq of Duration Driftwood, rooftop load…' },
      { key: 'status', label: 'Status', type: 'select', options: ['To order', 'Ordered', 'Scheduled', 'Delivered', 'Picked up', 'Canceled'], def: 'To order' },
      { key: 'scheduled_for', label: 'Scheduled for', type: 'date' },
      { key: 'delivered_on', label: 'Dropped / delivered', type: 'date' },
      { key: 'picked_up_on', label: 'Picked up', type: 'date' },
      { key: 'cost', label: 'Cost', type: 'money' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false, hint: 'Where to put it (driveway, street), gate codes…' },
    ],
    open: "status IN ('To order', 'Ordered', 'Scheduled') OR (kind = 'Dumpster' AND status = 'Delivered')", due: 'scheduled_for', order: 'scheduled_for, id',
  },
  lien_waivers: {
    label: 'Lien waivers', one: 'lien waiver', icon: '🧾', scope: 'job', section: 'accounting',
    hint: 'Waivers from subcontractors and suppliers before they are paid, and ours to the homeowner when we are paid.',
    fields: [
      { key: 'party', label: 'From', type: 'vendor', vendorTypes: [SUB, 'parts', 'mechanic', 'other'], allowText: true },
      { key: 'party_type', label: 'Who', type: 'select', options: ['Subcontractor', 'Material supplier', 'Our company (to the homeowner)'], def: 'Subcontractor' },
      { key: 'waiver_type', label: 'Type', type: 'select', options: ['Conditional progress', 'Unconditional progress', 'Conditional final', 'Unconditional final'], def: 'Conditional final' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'through_date', label: 'Through', type: 'date' },
      { key: 'status', label: 'Status', type: 'select', options: ['Requested', 'Received', 'Sent', 'Not needed'], def: 'Requested' },
      { key: 'requested_on', label: 'Requested', type: 'date' },
      { key: 'received_on', label: 'Received / sent', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    open: "status = 'Requested'", order: 'id',
  },
  commissions: {
    label: 'Commissions', one: 'commission', icon: '💰', scope: 'job', section: 'accounting', admin: true,
    hint: "What each rep is owed on this job. The Commissions page works out the amount from the rep's plan.",
    fields: [
      { key: 'rep', label: 'Rep', type: 'list', list_key: 'salesperson', fromJob: 'salesperson' },
      { key: 'basis', label: 'Worked out from', type: 'text', hint: 'e.g. 50% of $8,200 profit' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'status', label: 'Status', type: 'select', options: ['Owed', 'Approved', 'Paid', 'Draw'], def: 'Owed' },
      { key: 'paid_on', label: 'Paid', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    open: "status IN ('Owed', 'Approved')", order: 'id',
  },
  warranties: {
    label: 'Warranties', one: 'warranty', icon: '🛡️', scope: 'job', section: 'jobs',
    hint: 'Manufacturer and workmanship warranties. The end date is worked out from the start and the years when left blank.',
    fields: [
      { key: 'kind', label: 'Kind', type: 'select', options: ['Manufacturer', 'Manufacturer system (enhanced)', 'Workmanship'], def: 'Manufacturer' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', hint: 'GAF, Owens Corning, CertainTeed, Malarkey, IKO, Atlas, Tamko…' },
      { key: 'product', label: 'System / product', type: 'text', hint: 'Golden Pledge, Platinum Protection, SureStart PLUS…' },
      { key: 'registration_no', label: 'Registration #', type: 'text' },
      { key: 'starts_on', label: 'Starts', type: 'date' },
      { key: 'years', label: 'Years', type: 'number', width: 60 },
      { key: 'expires_on', label: 'Ends', type: 'date' },
      { key: 'registered_on', label: 'Registered', type: 'date' },
      { key: 'transferable', label: 'Transferable', type: 'yesno', list: false },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    open: "kind != 'Workmanship' AND (registered_on IS NULL OR registered_on = '')", order: 'id',
  },
  service_tickets: {
    label: 'Service tickets', one: 'service ticket', icon: '🔧', scope: 'job', jobOptional: true, section: 'techs',
    hint: 'Leak calls, warranty work and small repairs. A ticket can belong to a job or stand on its own.',
    fields: [
      { key: 'customer', label: 'Customer', type: 'text', fromJob: 'customer_name' },
      { key: 'phone', label: 'Phone', type: 'text', fromJob: 'customer_phone', list: false },
      { key: 'address', label: 'Address', type: 'text', fromJob: 'address' },
      { key: 'category', label: 'Type', type: 'select', options: ['Leak', 'Warranty', 'Repair', 'Maintenance', 'Gutters', 'Inspection', 'Other'], def: 'Leak' },
      { key: 'priority', label: 'Priority', type: 'select', options: ['Emergency', 'High', 'Normal', 'Low'], def: 'Normal' },
      { key: 'issue', label: 'What is wrong', type: 'longtext' },
      { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Scheduled', 'In progress', 'Done', 'Canceled'], def: 'Open' },
      { key: 'scheduled_for', label: 'Scheduled for', type: 'date' },
      { key: 'assigned_to', label: 'Crew', type: 'list', list_key: 'tech' },
      { key: 'covered', label: 'Covered by warranty', type: 'yesno', list: false },
      { key: 'charge', label: 'Charge', type: 'money', list: false },
      { key: 'resolution', label: 'What was done', type: 'longtext', list: false },
      { key: 'closed_on', label: 'Closed', type: 'date' },
    ],
    open: "status IN ('Open', 'Scheduled', 'In progress')", due: 'scheduled_for', order: 'id',
  },
  sub_insurance: {
    label: 'Sub insurance', one: 'insurance certificate', icon: '📋', scope: 'vendor', section: 'jobs',
    hint: "Each subcontractor's certificate of insurance. Anything that runs out within 30 days is flagged.",
    fields: [
      { key: 'vendor_id', label: 'Subcontractor', type: 'vendor_id', vendorTypes: [SUB, 'mechanic', 'other'] },
      { key: 'carrier', label: 'Insurance company', type: 'text' },
      { key: 'gl_policy', label: 'GL policy #', type: 'text', list: false },
      { key: 'gl_limit', label: 'GL limit', type: 'money', list: false },
      { key: 'gl_expires', label: 'GL expires', type: 'date' },
      { key: 'wc_policy', label: 'Workers comp #', type: 'text', list: false },
      { key: 'wc_exempt', label: 'Workers comp exempt', type: 'yesno', list: false },
      { key: 'wc_expires', label: 'Workers comp expires', type: 'date' },
      { key: 'auto_expires', label: 'Auto expires', type: 'date', list: false },
      { key: 'additional_insured', label: 'We are additional insured', type: 'yesno' },
      { key: 'w9_on_file', label: 'W-9 on file', type: 'yesno' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    order: 'id',
  },
  commission_plans: {
    label: 'Commission plans', one: 'commission plan', icon: '📊', scope: 'none', admin: true, hidden: true,
    hint: 'How each rep is paid. % of profit = (checks in − job costs) × rate.',
    fields: [
      { key: 'rep', label: 'Rep', type: 'list', list_key: 'salesperson' },
      { key: 'basis', label: 'Paid on', type: 'select', options: ['% of profit', '% of contract', 'Flat per job'], def: '% of profit' },
      { key: 'rate', label: 'Rate (% or $)', type: 'number' },
      { key: 'notes', label: 'Notes', type: 'longtext', list: false },
    ],
    order: 'rep',
  },
};

const SQL_TYPE = { money: 'REAL', number: 'REAL', yesno: 'INTEGER', vendor_id: 'INTEGER' };
const tableOf = kind => 'rf_' + kind;

module.exports = function roofing({ db, route, send, readBody, readRaw, HttpError, STAFF, ADMIN, loadJob, pushGrid, jobNumber, saveDocument, storage, BRAND, getSettings }) {
  // ---- tables (created in the startup template; every company database is brought up to them)
  for (const [kind, k] of Object.entries(KINDS)) {
    const cols = k.fields.map(f => `${f.key} ${SQL_TYPE[f.type] || 'TEXT'}`).join(', ');
    const scope = k.scope === 'job' ? `job_id INTEGER ${k.jobOptional ? '' : 'NOT NULL'} REFERENCES jobs(id) ON DELETE CASCADE,` : '';
    db.exec(`CREATE TABLE IF NOT EXISTS ${tableOf(kind)} (id INTEGER PRIMARY KEY AUTOINCREMENT, ${scope} ${cols},
      created_by TEXT, updated_by TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), updated_at TEXT)`);
    const have = db.prepare(`PRAGMA table_info(${tableOf(kind)})`).all().map(c => c.name);
    for (const f of k.fields) if (!have.includes(f.key)) db.exec(`ALTER TABLE ${tableOf(kind)} ADD COLUMN ${f.key} ${SQL_TYPE[f.type] || 'TEXT'}`);
    if (k.scope === 'job') db.exec(`CREATE INDEX IF NOT EXISTS idx_${tableOf(kind)}_job ON ${tableOf(kind)}(job_id)`);
  }
  // every insurance estimate and supplement read onto a job (Xactimate / Symbility), newest last
  db.exec(`CREATE TABLE IF NOT EXISTS ins_estimates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, document_id INTEGER,
    source TEXT, label TEXT, estimate_name TEXT, price_list TEXT,
    rcv REAL, acv REAL, rec_dep REAL, nonrec_dep REAL, deductible REAL, net_claim REAL, op REAL, tax REAL, squares REAL,
    lines TEXT, totals TEXT, checks TEXT, created_by TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  CREATE INDEX IF NOT EXISTS idx_ins_estimates_job ON ins_estimates(job_id);`);

  const fieldsOf = kind => KINDS[kind].fields;
  function clean(kind, body, { partial = false } = {}) {
    const out = {};
    for (const f of fieldsOf(kind)) {
      if (!(f.key in body)) { if (!partial && f.def !== undefined) out[f.key] = f.def; continue; }
      let v = body[f.key];
      if (v === '' || v === undefined) v = null;
      if (v !== null) {
        if (f.type === 'money' || f.type === 'number') { v = Number(String(v).replace(/[$,\s]/g, '')); if (!Number.isFinite(v)) throw new HttpError(400, `${f.label} has to be a number`); }
        else if (f.type === 'yesno') v = v === true || v === 1 || /^(1|yes|true|on)$/i.test(String(v)) ? 1 : 0;
        else if (f.type === 'vendor_id') v = Number(v) || null;
        else if (f.type === 'date') { v = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, `${f.label} has to be a date`); }
        else if (f.type === 'options') v = JSON.stringify(cleanOptions(v));
        else if (f.type === 'select' && f.options && !f.options.includes(String(v))) throw new HttpError(400, `${f.label}: "${v}" isn't one of the choices`);
        else v = String(v).slice(0, 5000).trim() || null;
      }
      out[f.key] = v;
    }
    return out;
  }
  function cleanOptions(v) {
    const arr = typeof v === 'string' ? JSON.parse(v || '[]') : v;
    if (!Array.isArray(arr)) throw new HttpError(400, 'Options must be a list');
    return arr.slice(0, 6).map(o => ({ name: String(o.name || '').slice(0, 80), scope: String(o.scope || '').slice(0, 4000), price: Number(String(o.price ?? '').replace(/[$,\s]/g, '')) || 0 }))
      .filter(o => o.name || o.price);
  }
  const outRow = (kind, r) => {
    if (!r) return r;
    const o = { ...r };
    for (const f of fieldsOf(kind)) if (f.type === 'options') { try { o[f.key] = JSON.parse(r[f.key] || '[]'); } catch { o[f.key] = []; } }
    return o;
  };
  const logJob = (jobId, field, oldV, newV, who) => db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)')
    .run(jobId, field, oldV == null ? null : String(oldV), newV == null ? null : String(newV), who);
  function setJob(jobId, field, value, who, { onlyBlank = false } = {}) {
    const cur = db.prepare(`SELECT ${field} AS v FROM jobs WHERE id = ?`).get(jobId)?.v;
    if (onlyBlank && cur !== null && cur !== undefined && cur !== '') return false;
    if (typeof value === 'number') value = String(value); // the jobs table keeps its cells as text ("13900", not "13900.0")
    if (String(cur ?? '') === String(value ?? '')) return false;
    db.prepare(`UPDATE jobs SET ${field} = ? WHERE id = ?`).run(value, jobId);
    logJob(jobId, field, cur, value, who);
    return true;
  }

  // ---- what a record fills in on its job, after every change
  const SYNC = {
    supplements(jobId, who) {
      const approved = db.prepare(`SELECT amount_approved FROM rf_supplements WHERE job_id = ? AND amount_approved IS NOT NULL AND status IN ('Approved', 'Partly approved') ORDER BY number, id`).all(jobId);
      ['supp1', 'supp2', 'supp3'].forEach((k, i) => { if (approved[i]) setJob(jobId, k, approved[i].amount_approved, who); });
    },
    measurements(jobId, who) {
      const m = db.prepare('SELECT * FROM rf_measurements WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(jobId);
      if (!m) return;
      if (m.squares) setJob(jobId, 'roof_squares', m.squares, who, { onlyBlank: true });
      if (m.pitch) setJob(jobId, 'roof_pitch', m.pitch, who, { onlyBlank: true });
      if (m.stories) setJob(jobId, 'stories', String(m.stories), who, { onlyBlank: true });
    },
    permits(jobId, who) {
      const p = db.prepare("SELECT permit_no FROM rf_permits WHERE job_id = ? AND permit_no IS NOT NULL AND permit_no != '' ORDER BY id DESC LIMIT 1").get(jobId);
      if (p) setJob(jobId, 'permit_no', p.permit_no, who);
    },
    proposals(jobId, who) {
      const p = db.prepare("SELECT * FROM rf_proposals WHERE job_id = ? AND status = 'Accepted' ORDER BY id DESC LIMIT 1").get(jobId);
      if (!p) return;
      const opts = JSON.parse(p.options || '[]');
      const chosen = opts.find(o => o.name && o.name === p.accepted_option) || (opts.length === 1 ? opts[0] : null);
      if (!chosen) return;
      setJob(jobId, 'estimate_total', chosen.price, who);
      const job = db.prepare('SELECT job_type, claim_number FROM jobs WHERE id = ?').get(jobId);
      if (/retail/i.test(job.job_type || '') || (!job.claim_number && !/insurance/i.test(job.job_type || ''))) setJob(jobId, 'amount_approved', chosen.price, who);
      setJob(jobId, 'contract_signed', p.accepted_on || today(), who, { onlyBlank: true });
    },
  };
  // fill the record's own blanks before saving
  function prepare(kind, row, jobId, existing) {
    const k = KINDS[kind];
    if (jobId && !existing) {
      const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
      for (const f of k.fields) if (f.fromJob && (row[f.key] === null || row[f.key] === undefined) && job?.[f.fromJob] != null) row[f.key] = job[f.fromJob];
    }
    const merged = { ...(existing || {}), ...row };
    if (kind === 'warranties' && !merged.expires_on && merged.starts_on && merged.years) row.expires_on = addYears(merged.starts_on, merged.years);
    if (kind === 'service_tickets' && merged.status === 'Done' && !merged.closed_on) row.closed_on = today();
    if (kind === 'supplements' && !existing && row.number == null && jobId) row.number = (db.prepare('SELECT MAX(number) AS n FROM rf_supplements WHERE job_id = ?').get(jobId).n || 0) + 1;
    if (kind === 'supplements' && merged.status === 'Sent' && !merged.sent_on) row.sent_on = today();
    if (kind === 'supplements' && ['Approved', 'Partly approved', 'Denied'].includes(merged.status) && !merged.decided_on) row.decided_on = today();
    if (kind === 'mortgage_checks' && merged.status === 'Sent to mortgage co' && !merged.sent_on) row.sent_on = today();
    if (kind === 'mortgage_checks' && merged.status === 'Released' && !merged.released_on) row.released_on = today();
    if (kind === 'proposals' && merged.status === 'Accepted' && !merged.accepted_on) row.accepted_on = today();
    if (kind === 'proposals' && merged.status === 'Sent' && !merged.sent_on) row.sent_on = today();
    if (kind === 'lien_waivers' && ['Received', 'Sent'].includes(merged.status) && !merged.received_on) row.received_on = today();
    if (kind === 'commissions' && merged.status === 'Paid' && !merged.paid_on) row.paid_on = today();
    return row;
  }
  const rolesOf = kind => KINDS[kind].admin ? ADMIN : STAFF;

  function insert(kind, jobId, body, who) {
    const k = KINDS[kind];
    if (k.scope === 'job' && !jobId && !k.jobOptional) throw new HttpError(400, 'Pick the job');
    const row = prepare(kind, clean(kind, body), jobId, null);
    const keys = Object.keys(row);
    const cols = [...(k.scope === 'job' ? ['job_id'] : []), ...keys, 'created_by'];
    const vals = [...(k.scope === 'job' ? [jobId || null] : []), ...keys.map(x => row[x]), who];
    const r = db.prepare(`INSERT INTO ${tableOf(kind)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals);
    if (jobId) { SYNC[kind]?.(jobId, `${who} (${k.label.toLowerCase()})`); pushGrid(jobId); }
    return Number(r.lastInsertRowid);
  }

  // ---- routes, the same for every kind
  route('GET', '/api/roofing/meta', STAFF, (req, res) => send(res, 200, { kinds: KINDS }));
  route('GET', '/api/jobs/:id/roofing', STAFF, (req, res, p, me) => {
    const job = loadJob(Number(p.id), me), out = {};
    for (const [kind, k] of Object.entries(KINDS)) {
      if (k.scope !== 'job' || (k.admin && me.role !== 'admin')) continue;
      out[kind] = db.prepare(`SELECT * FROM ${tableOf(kind)} WHERE job_id = ? ORDER BY ${k.order || 'id'}`).all(job.id).map(r => outRow(kind, r));
    }
    const estimates = db.prepare('SELECT id, document_id, source, label, estimate_name, rcv, acv, rec_dep, nonrec_dep, deductible, net_claim, op, squares, checks, created_by, created_at, json_array_length(lines) AS line_count FROM ins_estimates WHERE job_id = ? ORDER BY id').all(job.id)
      .map((e, i, all) => ({ ...e, checks: JSON.parse(e.checks || '[]'), change: i ? r2((e.rcv || 0) - (all[i - 1].rcv || 0)) : null }));
    send(res, 200, { kinds: out, estimates });
  });
  for (const [kind, k] of Object.entries(KINDS)) {
    const T = tableOf(kind);
    // across all jobs: ?open=1 for what still needs doing
    route('GET', `/api/roofing/${kind}`, rolesOf(kind), (req, res, p, me, url) => {
      const open = url.searchParams.get('open') === '1' && k.open;
      const join = k.scope === 'job' ? 'LEFT JOIN jobs j ON j.id = t.job_id' : k.scope === 'vendor' ? 'LEFT JOIN vendors v ON v.id = t.vendor_id' : '';
      const extra = k.scope === 'job' ? ', j.job_no, j.customer_name AS job_customer, j.address AS job_address, j.salesperson AS job_rep' : k.scope === 'vendor' ? ', v.name AS vendor_name' : '';
      const order = k.due ? `CASE WHEN t.${k.due} IS NULL OR t.${k.due} = '' THEN 1 ELSE 0 END, t.${k.due}, t.id DESC` : 't.id DESC';
      const rows = db.prepare(`SELECT t.*${extra} FROM ${T} t ${join} ${open ? `WHERE (${k.open.replace(/\b(status|kind|registered_on)\b/g, 't.$1')})` : ''} ORDER BY ${order} LIMIT 1000`).all()
        .map(r => ({ ...outRow(kind, r), number: r.job_id ? (r.job_no || jobNumber(r.job_id)) : null }));
      send(res, 200, rows);
    });
    route('POST', `/api/roofing/${kind}`, rolesOf(kind), async (req, res, p, me) => {
      const b = await readBody(req);
      const jobId = k.scope === 'job' && b.job_id ? Number(b.job_id) : null;
      if (jobId) loadJob(jobId, me);
      const id = insert(kind, jobId, b, me.name);
      send(res, 201, { id });
    });
    route('PUT', `/api/roofing/${kind}/:id`, rolesOf(kind), async (req, res, p, me) => {
      const cur = db.prepare(`SELECT * FROM ${T} WHERE id = ?`).get(Number(p.id));
      if (!cur) throw new HttpError(404, 'Not found');
      if (cur.job_id) loadJob(cur.job_id, me);
      const b = await readBody(req);
      const row = prepare(kind, clean(kind, b, { partial: true }), cur.job_id, cur);
      // a service ticket can be moved onto a job
      if (k.jobOptional && 'job_id' in b) { const j = Number(b.job_id) || null; if (j) loadJob(j, me); row.job_id = j; }
      const keys = Object.keys(row);
      if (keys.length) db.prepare(`UPDATE ${T} SET ${keys.map(x => x + ' = ?').join(', ')}, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(...keys.map(x => row[x]), me.name, cur.id);
      const jobId = row.job_id ?? cur.job_id;
      if (jobId) { SYNC[kind]?.(jobId, `${me.name} (${k.label.toLowerCase()})`); pushGrid(jobId); }
      send(res, 200, outRow(kind, db.prepare(`SELECT * FROM ${T} WHERE id = ?`).get(cur.id)));
    });
    route('DELETE', `/api/roofing/${kind}/:id`, rolesOf(kind), (req, res, p, me) => {
      const cur = db.prepare(`SELECT * FROM ${T} WHERE id = ?`).get(Number(p.id));
      if (!cur) throw new HttpError(404, 'Not found');
      if (cur.job_id) loadJob(cur.job_id, me);
      db.prepare(`DELETE FROM ${T} WHERE id = ?`).run(cur.id);
      if (cur.job_id) pushGrid(cur.job_id);
      send(res, 200, { ok: true });
    });
  }

  // ---- open counts for the home page / menu badges
  route('GET', '/api/roofing/summary', STAFF, (req, res, p, me) => {
    const out = {};
    for (const [kind, k] of Object.entries(KINDS)) {
      if (!k.open || (k.admin && me.role !== 'admin')) continue;
      const t = today();
      out[kind] = { open: db.prepare(`SELECT COUNT(*) AS n FROM ${tableOf(kind)} WHERE ${k.open}`).get().n,
        due: k.due ? db.prepare(`SELECT COUNT(*) AS n FROM ${tableOf(kind)} WHERE (${k.open}) AND ${k.due} IS NOT NULL AND ${k.due} != '' AND ${k.due} <= ?`).get(t).n : 0 };
    }
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    out.sub_insurance = { open: db.prepare("SELECT COUNT(*) AS n FROM rf_sub_insurance WHERE (gl_expires IS NOT NULL AND gl_expires <= ?) OR (COALESCE(wc_exempt, 0) = 0 AND wc_expires IS NOT NULL AND wc_expires <= ?)").get(soon, soon).n, due: 0 };
    send(res, 200, out);
  });

  // ---- measurement report PDF → a measurement on the job (and the PDF in its Documents)
  const MEASURE = require('./measurepdf');
  route('POST', '/api/jobs/:id/measurements/import', STAFF, async (req, res, p, me, url) => {
    const job = loadJob(Number(p.id), me);
    const buf = await readRaw(req, 40e6);
    if (!(buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-')) throw new HttpError(400, 'Upload the measurement report as a PDF');
    const m = await MEASURE.readMeasurePdf(buf);
    if (m.no_text) throw new HttpError(400, "This PDF has no text in it (it's a scan), so it can't be read. Download the report PDF from the measurement company's site, or type the numbers in.");
    if (!m.found) throw new HttpError(400, "Couldn't find roof measurements in this PDF. Is it the measurement report (EagleView, Hover, GAF QuickMeasure, RoofSnap, Roofr)?");
    const filename = String(url.searchParams.get('filename') || 'measurement-report.pdf');
    const docId = await saveDocument(job.id, buf, filename, { kind: 'measurement', note: `${m.source_label} — ${m.squares ?? '?'} squares${m.pitch ? ', ' + m.pitch : ''}`, source: 'upload', by: me.name });
    const SRC = { eagleview: 'EagleView', hover: 'Hover', gaf: 'GAF QuickMeasure', roofsnap: 'RoofSnap', roofr: 'Roofr', pictometry: 'Aerial report', other: 'Other' };
    const body = { ...m, source: SRC[m.source] || 'Other' };
    for (const k of ['no_text', 'found', 'source_label']) delete body[k];
    const id = insert('measurements', job.id, body, `${me.name} (read ${m.source_label})`);
    send(res, 201, { id, document_id: docId, read: m });
  });

  // ---- an insurance estimate read from Xactimate / Symbility (called by the estimate import in server.js)
  function recordEstimate(jobId, docId, r, who) {
    const t = r.totals || {};
    const prev = db.prepare('SELECT * FROM ins_estimates WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(jobId);
    // the same estimate read twice is kept once
    if (prev && prev.rcv === (t.rcv ?? null) && prev.acv === (t.acv ?? null) && prev.label === r.doc_label) return { duplicate: true, id: prev.id, label: r.doc_label };
    const res = db.prepare(`INSERT INTO ins_estimates (job_id, document_id, source, label, estimate_name, price_list, rcv, acv, rec_dep, nonrec_dep, deductible, net_claim, op, tax, squares, lines, totals, checks, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(jobId, docId || null, r.source_label || r.source, r.doc_label, r.estimate_name || null, r.price_list || null,
      t.rcv ?? null, t.acv ?? null, t.rec_dep ?? null, t.nonrec_dep ?? null, t.deductible ?? null, t.net_claim ?? null, t.op ?? null, t.tax ?? null, r.roof?.squares ?? null,
      JSON.stringify(r.lines || []), JSON.stringify(t), JSON.stringify(r.checks || []), who);
    const change = prev && t.rcv != null && prev.rcv != null ? r2(t.rcv - prev.rcv) : null;
    // a newer estimate that pays more answers the oldest supplement still waiting on the carrier
    let supplement = null;
    if (change && change > 0) {
      const waiting = db.prepare("SELECT * FROM rf_supplements WHERE job_id = ? AND status IN ('Sent', 'Appraisal') ORDER BY number, id LIMIT 1").get(jobId);
      if (waiting) {
        const status = waiting.amount_requested && change < waiting.amount_requested - 1 ? 'Partly approved' : 'Approved';
        db.prepare("UPDATE rf_supplements SET status = ?, amount_approved = ?, decided_on = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
          .run(status, change, today(), who, waiting.id);
        supplement = { number: waiting.number, status, amount: change };
        SYNC.supplements(jobId, who);
      }
    }
    return { id: Number(res.lastInsertRowid), label: r.doc_label, change, supplement };
  }
  route('GET', '/api/ins-estimates/:id', STAFF, (req, res, p, me) => {
    const e = db.prepare('SELECT * FROM ins_estimates WHERE id = ?').get(Number(p.id));
    if (!e) throw new HttpError(404, 'Not found');
    loadJob(e.job_id, me);
    const prev = db.prepare('SELECT lines FROM ins_estimates WHERE job_id = ? AND id < ? ORDER BY id DESC LIMIT 1').get(e.job_id, e.id);
    const lines = JSON.parse(e.lines || '[]'), before = prev ? JSON.parse(prev.lines || '[]') : null;
    // what changed since the estimate before it, line by line (matched on the description)
    let diff = null;
    if (before) {
      const key = l => String(l.desc || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const old = new Map(before.map(l => [key(l), l]));
      diff = [];
      for (const l of lines) {
        const o = old.get(key(l)); old.delete(key(l));
        if (!o) diff.push({ change: 'added', desc: l.desc, qty: l.qty, unit: l.unit, rcv: l.rcv });
        else if (Math.abs((o.rcv || 0) - (l.rcv || 0)) > 0.5 || o.qty !== l.qty) diff.push({ change: 'changed', desc: l.desc, qty: l.qty, was_qty: o.qty, unit: l.unit, rcv: l.rcv, was_rcv: o.rcv });
      }
      for (const o of old.values()) diff.push({ change: 'removed', desc: o.desc, qty: o.qty, unit: o.unit, rcv: 0, was_rcv: o.rcv });
    }
    send(res, 200, { ...e, lines, totals: JSON.parse(e.totals || '{}'), checks: JSON.parse(e.checks || '[]'), diff });
  });

  // ---- proposal PDF
  route('GET', '/api/roofing/proposals/:id/pdf', STAFF, async (req, res, p, me) => {
    const pr = db.prepare('SELECT * FROM rf_proposals WHERE id = ?').get(Number(p.id));
    if (!pr) throw new HttpError(404, 'Not found');
    const job = loadJob(pr.job_id, me);
    const pdf = await proposalPdf(pr, job);
    send(res, 200, pdf, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Proposal ${(job.job_no || jobNumber(job.id))}.pdf"` });
  });
  route('POST', '/api/roofing/proposals/:id/save-pdf', STAFF, async (req, res, p, me) => {
    const pr = db.prepare('SELECT * FROM rf_proposals WHERE id = ?').get(Number(p.id));
    if (!pr) throw new HttpError(404, 'Not found');
    const job = loadJob(pr.job_id, me);
    const docId = await saveDocument(job.id, await proposalPdf(pr, job), `Proposal ${job.job_no || jobNumber(job.id)}.pdf`, { kind: 'contract', note: pr.title, by: me.name });
    send(res, 200, { document_id: docId });
  });
  async function proposalPdf(pr, job) {
    const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
    const b = BRAND.profile();
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const logo = await BRAND.embedLogo(doc);
    const W = 612, M = 50, ink = rgb(0.12, 0.14, 0.18), gray = rgb(0.42, 0.45, 0.5), line = rgb(0.85, 0.87, 0.9), accent = rgb(0.11, 0.33, 0.62);
    let page = doc.addPage([W, 792]), y = 742;
    const newPage = () => { page = doc.addPage([W, 792]); y = 742; };
    const wrap = (text, size, f, width) => {
      const out = [];
      for (const para of String(text || '').split(/\r?\n/)) {
        let cur = '';
        for (const w of para.split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (f.widthOfTextAtSize(t, size) > width && cur) { out.push(cur); cur = w; } else cur = t; }
        out.push(cur);
      }
      return out;
    };
    const text = (s, x, size = 10, f = font, color = ink) => page.drawText(String(s ?? ''), { x, y, size, font: f, color });
    if (logo) { const s = Math.min(150 / logo.width, 50 / logo.height); page.drawImage(logo, { x: M, y: y - logo.height * s + 12, width: logo.width * s, height: logo.height * s }); }
    const right = [b.name, ...b.address, b.phone, b.email, b.license && 'License ' + b.license].filter(Boolean);
    right.forEach((l, i) => page.drawText(l, { x: W - M - (i ? font : bold).widthOfTextAtSize(l, i ? 9 : 11), y: y - i * 12, size: i ? 9 : 11, font: i ? font : bold, color: i ? gray : ink }));
    y -= Math.max(60, right.length * 12 + 14);
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: line }); y -= 26;
    text(pr.title || 'Proposal', M, 18, bold); y -= 20;
    const fmtD = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
    text(`Prepared for ${job.customer_name || ''}`, M, 11); text(`Job ${job.job_no || jobNumber(job.id)} · ${fmtD(pr.sent_on || today())}`, W - M - 170, 9, font, gray); y -= 14;
    text([job.address, [job.city, job.st].filter(Boolean).join(', '), job.zip].filter(Boolean).join(' '), M, 10, font, gray); y -= 14;
    const roof = [job.roof_squares && `${job.roof_squares} squares`, job.roof_pitch && `${job.roof_pitch} pitch`, job.stories && `${job.stories} story`, job.roof_type].filter(Boolean).join(' · ');
    if (roof) { text(roof, M, 10, font, gray); y -= 14; }
    y -= 12;
    const opts = JSON.parse(pr.options || '[]');
    for (const o of opts) {
      const lines = wrap(o.scope, 9.5, font, W - 2 * M - 24);
      const h = 38 + lines.length * 12.5;
      if (y - h < 120) newPage();
      const chosen = pr.accepted_option && pr.accepted_option === o.name;
      page.drawRectangle({ x: M, y: y - h + 16, width: W - 2 * M, height: h, borderColor: chosen ? accent : line, borderWidth: chosen ? 2 : 1, color: chosen ? rgb(0.94, 0.96, 1) : undefined });
      text(o.name || 'Option', M + 12, 12.5, bold); const price = '$' + Number(o.price || 0).toLocaleString('en-US', { minimumFractionDigits: 2 });
      page.drawText(price, { x: W - M - 12 - bold.widthOfTextAtSize(price, 13), y, size: 13, font: bold, color: accent });
      if (chosen) text('CHOSEN', M + 18 + bold.widthOfTextAtSize(o.name || 'Option', 12.5), 8.5, bold, accent);
      y -= 18;
      for (const l of lines) { text(l, M + 12, 9.5, font, ink); y -= 12.5; }
      y -= 30;
    }
    if (pr.terms) {
      const lines = wrap(pr.terms, 9, font, W - 2 * M);
      if (y - 20 - lines.length * 12 < 120) newPage();
      text('Terms', M, 10.5, bold); y -= 14;
      for (const l of lines) { text(l, M, 9, font, gray); y -= 12; }
      y -= 10;
    }
    if (y < 150) newPage();
    y -= 30;
    text('Option chosen: ________________________', M, 10); y -= 34;
    page.drawLine({ start: { x: M, y }, end: { x: M + 230, y }, thickness: 0.8, color: ink });
    page.drawLine({ start: { x: W - M - 160, y }, end: { x: W - M, y }, thickness: 0.8, color: ink }); y -= 12;
    text('Homeowner signature', M, 8.5, font, gray); text('Date', W - M - 160, 8.5, font, gray); y -= 30;
    page.drawLine({ start: { x: M, y }, end: { x: M + 230, y }, thickness: 0.8, color: ink });
    page.drawLine({ start: { x: W - M - 160, y }, end: { x: W - M, y }, thickness: 0.8, color: ink }); y -= 12;
    text(`${b.name} representative${job.salesperson ? ' (' + job.salesperson + ')' : ''}`, M, 8.5, font, gray); text('Date', W - M - 160, 8.5, font, gray);
    return Buffer.from(await doc.save());
  }

  // ---- commissions: what each rep has earned per job, from their plan
  route('GET', '/api/roofing/commission-report', ADMIN, (req, res, p, me, url) => {
    const plans = Object.fromEntries(db.prepare('SELECT * FROM rf_commission_plans').all().map(x => [String(x.rep || '').toLowerCase(), x]));
    const only = url.searchParams.get('show') || 'done'; // done = completed or closed jobs; all = every job with a rep
    const rows = db.prepare(`SELECT j.id, j.job_no, j.customer_name, j.salesperson, j.job_type, j.amount_approved, j.supp1, j.supp2, j.supp3, j.estimate_total, j.completed, j.gone, j.task_status,
        (SELECT COALESCE(SUM(amount), 0) FROM job_payments WHERE job_id = j.id AND kind IN ('initial', 'supplement')) AS checks_in,
        (SELECT COALESCE(SUM(amount), 0) FROM job_costs WHERE job_id = j.id) AS costs,
        (SELECT COALESCE(SUM(amount), 0) FROM rf_commissions WHERE job_id = j.id AND status != 'Draw') AS recorded,
        (SELECT COALESCE(SUM(amount), 0) FROM rf_commissions WHERE job_id = j.id AND status = 'Paid') AS paid
      FROM jobs j WHERE j.salesperson IS NOT NULL AND j.salesperson != '' ${only === 'all' ? '' : "AND (j.completed IS NOT NULL AND j.completed != '' OR j.gone IS NOT NULL AND j.gone != '')"}
      ORDER BY COALESCE(j.gone, j.completed) DESC, j.id DESC LIMIT 1000`).all();
    const out = rows.map(j => {
      const n = v => Number(String(v ?? '').replace(/[$,\s]/g, '')) || 0; // the jobs table keeps money as text
      const contract = r2((n(j.amount_approved) || n(j.estimate_total)) + n(j.supp1) + n(j.supp2) + n(j.supp3));
      const revenue = j.checks_in || contract;
      const profit = r2(revenue - j.costs);
      const plan = plans[String(j.salesperson).toLowerCase()];
      let earned = null, basis = 'No plan for this rep';
      if (plan && plan.rate != null) {
        if (plan.basis === '% of contract') { earned = r2(contract * plan.rate / 100); basis = `${plan.rate}% of $${contract.toLocaleString('en-US')} contract`; }
        else if (plan.basis === 'Flat per job') { earned = r2(plan.rate); basis = 'Flat per job'; }
        else { earned = r2(Math.max(0, profit) * plan.rate / 100); basis = `${plan.rate}% of $${profit.toLocaleString('en-US')} profit`; }
      }
      return { job_id: j.id, number: j.job_no || jobNumber(j.id), customer: j.customer_name, rep: j.salesperson, contract, checks_in: j.checks_in, costs: j.costs, profit,
        earned, basis, recorded: j.recorded, paid: j.paid, left: earned == null ? null : r2(earned - j.recorded), done: j.gone || j.completed || null };
    });
    const byRep = {};
    for (const r of out) { const b = byRep[r.rep] ||= { rep: r.rep, jobs: 0, earned: 0, recorded: 0, paid: 0, left: 0 }; b.jobs++; b.earned = r2(b.earned + (r.earned || 0)); b.recorded = r2(b.recorded + r.recorded); b.paid = r2(b.paid + r.paid); b.left = r2(b.left + Math.max(0, r.left || 0)); }
    send(res, 200, { jobs: out, reps: Object.values(byRep).sort((a, b) => b.left - a.left), plans: Object.values(plans) });
  });

  // ---- material calculator (src/materials.js): measurements → order list and good / better / best prices
  const MAT = require('./materials');
  const savedCalc = () => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'material_calc'").get()?.value || 'null'); } catch { return null; } };
  route('GET', '/api/materials/settings', STAFF, (req, res) => send(res, 200, { settings: MAT.withDefaults(savedCalc()), defaults: MAT.DEFAULTS, customized: !!savedCalc() }));
  route('PUT', '/api/materials/settings', ADMIN, async (req, res) => {
    const b = await readBody(req);
    if (b.reset) { db.prepare("DELETE FROM settings WHERE key = 'material_calc'").run(); return send(res, 200, { settings: MAT.withDefaults(null), customized: false }); }
    const num = (v, what, { min = 0, max = 1e6 } = {}) => { const x = Number(String(v ?? '').replace(/[$,%\s]/g, '')); if (!Number.isFinite(x) || x < min || x > max) throw new HttpError(400, `${what}: "${v}" has to be a number${max < 1e6 ? ` from ${min} to ${max}` : ''}`); return x; };
    const cur = MAT.withDefaults(savedCalc()), D = MAT.DEFAULTS, out = { waste: {}, rules: {}, prices: {}, labor: {} };
    for (const grp of ['rules', 'prices', 'labor']) for (const k of Object.keys(D[grp])) {
      const v = b[grp]?.[k] ?? cur[grp][k];
      out[grp][k] = typeof D[grp][k] === 'boolean' ? !!v : num(v, k.replace(/_/g, ' '), k === 'iw_eave_courses' ? { max: 3 } : {});
    }
    out.waste = { use_report: !!(b.waste?.use_report ?? cur.waste.use_report), gable_pct: num(b.waste?.gable_pct ?? cur.waste.gable_pct, 'Gable waste %', { max: 50 }), hip_pct: num(b.waste?.hip_pct ?? cur.waste.hip_pct, 'Hip waste %', { max: 50 }) };
    const tiers = Array.isArray(b.tiers) ? b.tiers : cur.tiers;
    out.tiers = tiers.slice(0, 4).map(t => ({ name: String(t.name || '').slice(0, 40) || 'Option', product: String(t.product || '').slice(0, 200), warranty: String(t.warranty || '').slice(0, 300),
      bundle_price: num(t.bundle_price, `${t.name} bundle price`), bundles_per_sq: num(t.bundles_per_sq ?? 3, `${t.name} bundles per square`, { min: 1, max: 6 }) }));
    if (!out.tiers.length) throw new HttpError(400, 'Keep at least one shingle option');
    out.margin_pct = num(b.margin_pct ?? cur.margin_pct, 'Margin', { max: 80 });
    out.material_tax_pct = num(b.material_tax_pct ?? cur.material_tax_pct, 'Sales tax', { max: 20 });
    out.round_to = num(b.round_to ?? cur.round_to, 'Round to', { min: 1, max: 1000 });
    db.prepare("INSERT INTO settings (key, value) VALUES ('material_calc', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(out));
    send(res, 200, { settings: MAT.withDefaults(out), customized: true });
  });
  const measureFor = (id, me) => {
    const m = db.prepare('SELECT * FROM rf_measurements WHERE id = ?').get(Number(id));
    if (!m) throw new HttpError(404, 'Measurement not found');
    return { m, job: loadJob(m.job_id, me) };
  };
  route('GET', '/api/roofing/measurements/:id/materials', STAFF, (req, res, p, me) => {
    const { m, job } = measureFor(p.id, me);
    const r = MAT.calc(m, job, savedCalc());
    if (r.error) throw new HttpError(400, r.error);
    send(res, 200, { ...r, measurement: { id: m.id, source: m.source }, job: { id: job.id, number: job.job_no || jobNumber(job.id), customer: job.customer_name }, customized: !!savedCalc(),
      tiers: r.tiers.map(t => ({ ...t, scope: MAT.scopeText(t, r) })) });
  });
  route('POST', '/api/roofing/measurements/:id/proposal', STAFF, async (req, res, p, me) => {
    const { m, job } = measureFor(p.id, me);
    const r = MAT.calc(m, job, savedCalc());
    if (r.error) throw new HttpError(400, r.error);
    const terms = KINDS.proposals.fields.find(f => f.key === 'terms').def;
    const id = insert('proposals', job.id, { title: 'Roof replacement proposal', status: 'Draft', terms,
      options: r.tiers.map(t => ({ name: t.name, price: t.price, scope: MAT.scopeText(t, r) })),
      notes: `Priced from the ${m.source || ''} measurement: ${r.inputs.squares} squares, ${r.inputs.waste_pct}% waste, ${r.inputs.pitch || 'no pitch'}, ${r.inputs.layers} layer(s).` }, `${me.name} (material calculator)`);
    send(res, 201, { id });
  });

  return { KINDS, recordEstimate, add: insert };
};
module.exports.KINDS = KINDS;
