// The Customers grid: one row per roofing job — the customer, the roof, the insurance claim, the build and the money.
// type: text | longtext | phone | email | date | yesno | select | combo | money | number | computed
// source: where dropdown choices come from — 'list:<key>' (editable lists), 'vendors:<type>', 'valets', 'fleet'

const COLUMNS = [
  { key: 'job_no',          label: 'JOB NUMBER',            type: 'text',     width: 92 },
  { key: 'first_name',      label: 'FIRST NAME',            type: 'text',     width: 120 },
  { key: 'last_name',       label: 'LAST NAME',             type: 'text',     width: 120 },
  { key: 'job_type',        label: 'JOB TYPE',              type: 'select',   source: 'list:job_type', width: 110, hint: 'Insurance claim, retail (cash), repair or service' },
  { key: 'address',         label: 'ADDRESS',               type: 'text',     width: 190 },
  { key: 'city',            label: 'CITY',                  type: 'text',     width: 110 },
  { key: 'st',              label: 'ST',                    type: 'text',     width: 52 },
  { key: 'zip',             label: 'ZIP',                   type: 'text',     width: 72 },
  { key: 'customer_phone',  label: 'PHONE',                 type: 'phone',    width: 125 },
  { key: 'customer_email',  label: 'EMAIL',                 type: 'email',    width: 190 },
  { key: 'salesperson',     label: 'SALES REP',             type: 'combo',    source: 'list:salesperson', width: 130 },
  { key: 'sheet_no',        label: 'NO',                    type: 'text',     width: 60, hint: "The sales rep's job count — filled in automatically from the SALES REP's last number" },
  { key: 'scheduled_date',  label: 'APPOINTMENT',           type: 'date',     width: 105, hint: 'Inspection or adjuster appointment (shows on the Calendar)' },
  { key: 'notes',           label: 'NOTES',                 type: 'longtext', width: 220 },
  // The roof
  { key: 'roof_type',       label: 'ROOF TYPE',             type: 'combo',    source: 'list:roof_type', width: 140 },
  { key: 'roof_layers',     label: 'LAYERS',                type: 'select',   source: 'list:roof_layers', width: 70, hint: 'Layers of roofing to tear off' },
  { key: 'roof_pitch',      label: 'PITCH',                 type: 'combo',    source: 'list:roof_pitch', width: 80 },
  { key: 'roof_squares',    label: 'SQUARES',               type: 'number',   width: 80, hint: 'Roof size in squares (1 square = 100 sq ft), from the measurement report' },
  { key: 'stories',         label: 'STORIES',               type: 'select',   source: 'list:stories', width: 75 },
  { key: 'gutters',         label: 'GUTTERS',               type: 'combo',    source: 'list:gutters', width: 110 },
  { key: 'roof_extras',     label: 'EXTRAS',                type: 'text',     width: 160, hint: 'Skylights, solar panels, chimney, satellite dish, siding, windows…' },
  // The insurance claim
  { key: 'insurance',       label: 'INSURANCE',             type: 'combo',    source: 'vendors:insurance', width: 150 },
  { key: 'policy_no',       label: 'POLICY #',              type: 'text',     width: 125 },
  { key: 'claim_number',    label: 'CLAIM #',               type: 'text',     width: 125 },
  { key: 'dol',             label: 'DOL',                   type: 'date',     width: 105, hint: 'Date of loss (the storm date)' },
  { key: 'deductible',      label: 'DEDUCTIBLE',            type: 'combo',    source: 'list:deductible', width: 105 },
  { key: 'adjuster_visit',  label: '1ST/2ND',               type: 'select',   source: 'list:adjuster_visit', width: 80, hint: 'Insurance adjuster visit' },
  { key: 'adj_name',        label: 'ADJUSTER',              type: 'text',     width: 140 },
  { key: 'adj_phone',       label: 'ADJ PHONE',             type: 'phone',    width: 125 },
  { key: 'adj_email',       label: 'ADJ EMAIL',             type: 'email',    width: 190 },
  { key: 'mortgage_company', label: 'MORTGAGE CO',          type: 'text',     width: 150, hint: 'Insurance checks over a certain amount are made out to the mortgage company too and have to be endorsed' },
  { key: 'loan_no',         label: 'LOAN #',                type: 'text',     width: 110 },
  { key: 'rcv',             label: 'RCV',                   type: 'money',    width: 100, hint: 'Replacement cost value on the insurance estimate' },
  { key: 'acv',             label: 'ACV',                   type: 'money',    width: 100, hint: 'Actual cash value: the first check (RCV minus depreciation and deductible)' },
  { key: 'depreciation',    label: 'DEPRECIATION',          type: 'money',    width: 105, hint: 'Recoverable depreciation, released once the work is done (send the certificate of completion)' },
  { key: 'op_amount',       label: 'O&P',                   type: 'money',    width: 90, hint: 'Overhead and profit on the insurance estimate' },
  { key: 'estimate_total',  label: 'OUR ESTIMATE $',        type: 'money',    width: 105 },
  { key: 'contract_signed', label: 'CONTRACT SIGNED',       type: 'date',     width: 105 },
  { key: 'scoped_by',       label: 'INSPECTED BY',          type: 'combo',    source: 'list:scoped_by', width: 120 },
  { key: 'estimate_by',     label: 'ESTIMATE WRITTEN BY',   type: 'combo',    source: 'list:estimate_by', width: 130 },
  { key: 'task_status',     label: 'JOB STATUS',            type: 'multi',    source: 'list:task_status', width: 240, hint: 'Where the job is. Tick as many as apply' },
  { key: 'paperwork_status', label: 'PAPERWORK STATUS',     type: 'multi',    source: 'list:paperwork_status', width: 260, hint: 'Insurance paperwork and accounting. Tick as many as apply; PAPERWORK COMPLETE closes it out' },
  // The build
  { key: 'parts_ordered',   label: 'MATERIALS ORDERED',     type: 'computed', width: 150, auto: 'When the material order on this job was placed, and by whom (from Materials). "(+1 more)" = more than one order' },
  { key: 'parts_eta',       label: 'DELIVERY',              type: 'computed', width: 110, auto: 'Delivery date typed on the material order; HERE + date once the materials are delivered' },
  { key: 'permit_no',       label: 'PERMIT #',              type: 'text',     width: 110 },
  { key: 'build_date',      label: 'BUILD DATE',            type: 'date',     width: 105, hint: 'Day the crew is scheduled to build' },
  { key: 'tech',            label: 'CREW',                  type: 'combo',    source: 'list:tech', width: 120 },
  { key: 'assistant',       label: 'PROJECT MANAGER',       type: 'combo',    source: 'list:assistant', width: 130 },
  { key: 'started',         label: 'BUILD STARTED',         type: 'date',     width: 105, hint: 'Click ▶ Start when the crew starts. The job then stays under "In progress" until it is closed.' },
  { key: 'inspection',      label: 'QC / PHOTOS',           type: 'computed', width: 130, auto: 'Click to open the inspection sheet: the QC checklist and the live finish photos' },
  { key: 'rtd',             label: 'FINAL INSPECTION',      type: 'date',     width: 105, hint: 'Final walk-around / city inspection passed' },
  { key: 'completed',       label: 'COMPLETED',             type: 'date',     width: 105 },
  { key: 'coc_sent',        label: 'COC SENT',              type: 'date',     width: 100, hint: 'Certificate of completion sent to the insurance company (releases the depreciation)' },
  { key: 'dnp',             label: 'DNB',                   type: 'yesno',    width: 70, hint: 'Do Not Build' },
  { key: 'come_back',       label: 'CALLBACK',              type: 'date',     width: 105, hint: 'Return visit: a leak, a punch-list item or a warranty call' },
  { key: 'delivery_notes',  label: 'COMPLETION NOTES',      type: 'longtext', width: 210 },
  { key: 'insurance_notes', label: 'INSURANCE NOTES',       type: 'longtext', width: 210 },
  { key: 'payment_status',  label: 'PAYMENT STATUS',        type: 'combo',    source: 'list:payment_status', width: 140 },
  { key: 'checks_received', label: 'CHECKS RECEIVED',       type: 'date',     width: 105 },
  { key: 'checks_total',    label: 'CHECKS $',              type: 'computed', width: 105, auto: 'ACV, depreciation and supplement checks entered on the job page (Checks received card)' },
  { key: 'gone',            label: 'JOB CLOSED',            type: 'date',     width: 105, hint: 'Paid in full and closed out' },
  // RTW (ready to work): an AMOUNT APPROVED puts the job on the RTW page for the owner to approve
  { key: 'amount_approved', label: 'AMOUNT APPROVED',       type: 'money',    width: 115, hint: "What the insurance company approved (or the retail contract price). Entering it puts the job on the Ready to build page for the owner's approval" },
  { key: 'supp1',           label: 'SUPP1',                 type: 'money',    width: 100, hint: 'First supplement amount' },
  { key: 'supp2',           label: 'SUPP2',                 type: 'money',    width: 100, hint: 'Second supplement amount' },
  { key: 'supp3',           label: 'SUPP3',                 type: 'money',    width: 100, hint: 'Third supplement amount' },
  // The rest of the sheet's RTW tab. rtw: true = shown and edited on the RTW page, not on the Customers sheet
  // The RTW tab's own copy of these (it's its own list on the sheet, apart from the month tabs)
  { key: 'rtw_customer',    label: 'CUSTOMER NAME (RTW)',   type: 'text',     width: 130, rtw: true },
  { key: 'rtw_car',         label: 'PROPERTY (RTW)',             type: 'text',     width: 190, rtw: true },
  { key: 'rtw_insurance',   label: 'INSURANCE (RTW)',       type: 'text',     width: 130, rtw: true },
  { key: 'rtw_tech',        label: 'TECH (RTW)',            type: 'text',     width: 90,  rtw: true },
  { key: 'rtw_sales',       label: 'SALESMAN (RTW)',        type: 'text',     width: 90,  rtw: true },
  { key: 'rtw_notes',       label: 'NOTES (RTW)',           type: 'longtext', width: 200, rtw: true },
  { key: 'rtw_after_ded',   label: 'AMOUNT AFTER DEDUCTIBLE TAKEN OUT', type: 'text', width: 110, rtw: true },
  { key: 'rtw_deductible',  label: 'DEDUCTIBLE (RTW)',      type: 'text',     width: 90,  rtw: true },
  { key: 'rtw_approved_at', label: 'Approval date',         type: 'text',     width: 100, rtw: true, hint: 'Filled in when the yellow is taken off (cleared to start)' },
  { key: 'rtw_completed',   label: 'DATE REPAIRS COMPLETED (RTW)', type: 'text', width: 120, rtw: true },
  { key: 'rtw_days',        label: 'DAYS IN REPAIR',        type: 'text',     width: 70,  rtw: true },
  { key: 'rtw_estimate',    label: 'OUR ESTIMATE $ (RTW)',  type: 'text',     width: 110, rtw: true },
  { key: 'est_received',    label: 'DATE/TIME EST RECEIVED', type: 'text',    width: 120, rtw: true },
  { key: 'rtw_on',          label: 'DATE/TIME PUT ON THIS LIST', type: 'text', width: 120, rtw: true, hint: 'Filled in when the AMOUNT APPROVED is entered' },
  { key: 'dispatched',      label: 'TIME DISPATCHED',       type: 'text',     width: 110, rtw: true },
  { key: 'adjuster_notes',  label: 'ADJUSTER NOTES',        type: 'longtext', width: 220, rtw: true },
  { key: 'our_amount',      label: 'OUR AMOUNT',            type: 'text',     width: 110, rtw: true, hint: 'A dollar amount, or a note like NOT IN CCC' },
  { key: 'ins_paid_pct',    label: '% INS COMPANY PAID',    type: 'text',     width: 90,  rtw: true },
  { key: 'threshold_pct',   label: '%THRESHOLD ON DC AMOUNT IN CCC', type: 'text', width: 110, rtw: true },
  { key: 'parts_count',     label: 'NUMBER OF PARTS ORDERED', type: 'text',   width: 90,  rtw: true },
  { key: 'panels_painted',  label: 'NUMBER OF PANELS PAINTED', type: 'text',  width: 90,  rtw: true },
  { key: 'rc',              label: 'R/C Y/N/?',             type: 'text',     width: 70,  rtw: true },
  { key: 'tech_notes',      label: 'TECH NOTES',            type: 'longtext', width: 200, rtw: true },
  { key: 'threshold',       label: 'THRESHOLD',             type: 'text',     width: 100, rtw: true },
  { key: 'avc',             label: 'AVC',                   type: 'text',     width: 100, rtw: true },
  { key: 'carfax',          label: 'CARFAX',                type: 'text',     width: 100, rtw: true },
];

// Columns that are new on the jobs table (the rest already existed)
const NEW_JOB_COLUMNS = ['job_no', 'sheet_no', 'estimate_by', 'started', 'first_name', 'last_name', 'vehicle', 'city', 'st', 'zip', 'salesperson', 'deductible', 'insurance', 'policy_no',
  'date_in', 'dol', 'adjuster_visit', 'assistant', 'scoped_by', 'tech', 'task_status', 'task_status_2', 'paperwork_status', 'insurance_notes', 'payment_status', 'rental_coverage',
  'completed', 'dnp', 'trim_out', 'bs', 'wash_inspect', 'rtd', 'gone', 'come_back', 'delivery_notes', 'checks_received', 'rental_payment', 'return_date', 'rental_days_billed', 'rental_rate', 'rental_paid',
  'adj_name', 'adj_phone', 'adj_email', 'ro_number', 'estimate_total', 'pickup_window', 'amount_approved', 'supp1', 'supp2', 'supp3',
  'rtw_customer', 'rtw_car', 'rtw_insurance', 'rtw_tech', 'rtw_sales', 'rtw_notes', 'rtw_after_ded', 'rtw_deductible', 'rtw_approved_at', 'rtw_completed', 'rtw_days', 'rtw_estimate',
  'est_received', 'rtw_on', 'dispatched', 'adjuster_notes', 'our_amount', 'ins_paid_pct', 'threshold_pct', 'parts_count', 'panels_painted', 'rc', 'tech_notes', 'threshold', 'avc', 'carfax',
  // roofing
  'job_type', 'roof_type', 'roof_layers', 'roof_pitch', 'roof_squares', 'stories', 'gutters', 'roof_extras', 'mortgage_company', 'loan_no',
  'rcv', 'acv', 'depreciation', 'op_amount', 'contract_signed', 'permit_no', 'build_date', 'coc_sent'];
// RTW page bookkeeping (not grid columns): the yellow "needs a look" flag and the owner's approval
const RTW_JOB_COLUMNS = ['rtw_flag', 'rtw_approved_by'];

// Quick column sets people can start from, then adjust
const PRESETS = {
  sales:  { label: 'Sales',  cols: ['job_no', 'first_name', 'last_name', 'job_type', 'address', 'city', 'customer_phone', 'customer_email', 'salesperson', 'scheduled_date', 'insurance', 'claim_number', 'deductible', 'contract_signed', 'task_status', 'paperwork_status', 'notes'] },
  production: { label: 'Production', cols: ['job_no', 'first_name', 'last_name', 'address', 'city', 'roof_type', 'roof_squares', 'roof_pitch', 'stories', 'gutters', 'roof_extras', 'task_status', 'parts_ordered', 'parts_eta', 'permit_no', 'build_date', 'tech', 'assistant', 'started', 'inspection', 'rtd', 'completed', 'come_back', 'delivery_notes'] },
  office: { label: 'Office / insurance', cols: ['job_no', 'first_name', 'last_name', 'job_type', 'insurance', 'claim_number', 'policy_no', 'dol', 'deductible', 'adj_name', 'adj_phone', 'adjuster_visit', 'mortgage_company', 'rcv', 'acv', 'depreciation', 'op_amount', 'amount_approved', 'supp1', 'supp2', 'paperwork_status', 'insurance_notes'] },
  money:  { label: 'Money', cols: ['job_no', 'first_name', 'last_name', 'job_type', 'insurance', 'mortgage_company', 'rcv', 'acv', 'depreciation', 'amount_approved', 'supp1', 'supp2', 'supp3', 'completed', 'coc_sent', 'checks_received', 'checks_total', 'payment_status', 'paperwork_status', 'gone'] },
};

// Starting choices for the editable lists. Colors group the task statuses by stage of the job.
const C = { intake: '#e8ecfa', ins: '#fff1d6', supp: '#ffe4cc', repair: '#e3f0ff', finish: '#efe6fb', done: '#e2f5e8', problem: '#fde3e3' };
const DEFAULT_LISTS = {
  task_status: [], // set below to JOB_STATUSES
  job_type: [['INSURANCE'], ['RETAIL'], ['REPAIR'], ['SERVICE / WARRANTY']],
  roof_type: [['Architectural shingle'], ['3-tab shingle'], ['Impact-resistant shingle'], ['Concrete tile'], ['Clay tile'], ['Standing seam metal'],
    ['Metal panel'], ['Stone-coated steel'], ['Wood shake'], ['Slate'], ['Flat — TPO'], ['Flat — modified bitumen'], ['Flat — built-up'], ['Foam']],
  roof_layers: [['1'], ['2'], ['3']],
  roof_pitch: [['Flat'], ['2/12'], ['3/12'], ['4/12'], ['5/12'], ['6/12'], ['7/12'], ['8/12'], ['9/12'], ['10/12'], ['11/12'], ['12/12'], ['Steeper than 12/12']],
  stories: [['1'], ['1.5'], ['2'], ['3']],
  gutters: [['None'], ['Keep'], ['Repair'], ['Replace'], ['Add new'], ['Gutter guards']],
  adjuster_visit: [['1ST'], ['2ND'], ['RE-INSPECTION'], ['APPRAISAL']],
  deductible: [['$500'], ['$1,000'], ['$1,500'], ['$2,000'], ['$2,500'], ['$5,000'], ['1% of dwelling'], ['2% of dwelling'], ['3% of dwelling']],
  payment_status: [],
  salesperson: [], tech: [], assistant: [], scoped_by: [], estimate_by: [],
  pickup_window: [['8:00 AM - 10:00 AM'], ['10:00 AM - 12:00 PM'], ['12:00 PM - 2:00 PM'], ['2:00 PM - 4:00 PM'], ['4:00 PM - 6:00 PM']],
  // Shots the crew lead must take with the in-app camera when the job is finished
  finish_photo: [['Front of the house — finished roof'], ['Back of the house — finished roof'], ['Drip edge and starter'], ['Valleys'],
    ['Ridge cap and ridge vent'], ['Pipe boots and vents'], ['Flashing — walls and chimney'], ['Gutters and downspouts'], ['Yard and driveway cleaned up'], ['Dumpster gone / magnet sweep done']],
  // QC checklist the crew lead ticks off at the end of the job. "Section — item": the phone groups items by the part before " — ".
  qc_check: [
    'Tear-off — Old roofing removed down to the deck', 'Tear-off — Bad decking replaced and noted for the supplement', 'Tear-off — Deck nailed off',
    'Underlayment — Ice & water shield at eaves and valleys', 'Underlayment — Synthetic underlayment, laps correct', 'Underlayment — Drip edge at eaves and rakes',
    'Shingles — Starter strip at eaves and rakes', 'Shingles — Nailing pattern per manufacturer', 'Shingles — Exposure and offsets straight', 'Shingles — Valleys cut clean',
    'Shingles — Ridge cap installed', 'Flashing — Step flashing at walls', 'Flashing — Counter flashing sealed', 'Flashing — Chimney flashing / cricket',
    'Penetrations — Pipe boots replaced', 'Penetrations — Vents / turtle vents replaced', 'Penetrations — Ridge vent or exhaust installed',
    'Penetrations — Skylights sealed', 'Penetrations — Satellite dish reset and sealed',
    'Gutters — Gutters cleaned or replaced', 'Gutters — Downspouts attached and draining',
    'Cleanup — Magnet sweep of yard, driveway and beds', 'Cleanup — No debris in gutters', 'Cleanup — Dumpster removed', 'Cleanup — Landscaping undamaged',
    'Final — Walked the roof with the homeowner or project manager', 'Final — Every item on the estimate done', 'Final — Manufacturer warranty info left with the homeowner',
  ].map(v => [v]),
};
const LIST_LABELS = {
  task_status: 'Job status (stages of a job)', paperwork_status: 'Paperwork status (insurance and accounting)', job_type: 'Job types',
  salesperson: 'Sales reps', tech: 'Crews', assistant: 'Project managers', scoped_by: 'Inspected by', estimate_by: 'Estimate written by',
  payment_status: 'Payment status', pickup_window: 'Appointment time windows', deductible: 'Deductible amounts', adjuster_visit: 'Adjuster visits',
  roof_type: 'Roof types', roof_layers: 'Layers', roof_pitch: 'Pitches', stories: 'Stories', gutters: 'Gutters',
  finish_photo: 'Crew finish photos (live camera, end of job)', qc_check: 'Crew QC checklist (Section — item)',
};

// (the keys are the old ones so saved vendors keep their type; the labels are what people see)
const VENDOR_TYPES = { insurance: 'Insurance company', parts: 'Material supplier', body_shop: 'Subcontractor / crew', detail: 'Dumpster / haul-off', towing: 'Permit office / city', mechanic: 'Gutters / siding / windows', other: 'Other' };
const DEFAULT_INSURERS = ['State Farm', 'Allstate', 'Progressive', 'GEICO', 'USAA', 'Farmers', 'Liberty Mutual', 'Nationwide', 'Travelers', 'American Family', 'Erie Insurance', 'Auto-Owners', 'The Hartford', 'Safeco', 'Mercury', 'Kemper', 'Root', 'Elephant'];

// "8:00 AM - 10:00 AM" -> { start: '08:00', end: '10:00' }. Also accepts 24-hour "08:00-10:00" and "8-10am".
function parseWindow(label) {
  const t = [...String(label || '').matchAll(/(\d{1,2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?/g)].slice(0, 2);
  if (!t.length) return null;
  const mer = t.map(m => m[3] && m[3].toLowerCase());
  const to24 = (m, ap) => { let h = Number(m[1]); const mm = Number(m[2] || 0); if (h > 23 || mm > 59) return null;
    if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0; return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0'); };
  const start = to24(t[0], mer[0] || mer[1]);
  let end = t[1] ? to24(t[1], mer[1] || mer[0]) : null;
  if (!start) return null;
  if (end && end <= start && !mer[1]) end = to24(t[1], 'p'); // "11-1" -> 11:00-13:00
  if (!end || end <= start) end = String(Math.min(23, Number(start.slice(0, 2)) + 2)).padStart(2, '0') + start.slice(2);
  return { start, end };
}

// ---------- Car status and paperwork status (the two halves of the old CURRENT TASK STATUS) ----------
// Colors mean something: gray = not here yet, light blue = intake, yellow = ready to start, blue = being worked on,
// orange = stuck waiting, purple = body shop, teal = finishing, green = ready / done, red = stop, pink = flag.
// Paperwork: purple = insurance, gold = accounting (money). The darker shade of each = something WE need to do,
// the lighter shade = sent / waiting on someone else. Green = complete.
const K = { notHere: '#e4e6eb', intake: '#dce6fb', ready: '#fff0a8', work: '#c9ddfb', stuck: '#ffd2a6', body: '#e3d4fa', finish: '#cdeee7',
  go: '#9fe0b0', done: '#d9eedd', stop: '#f8b9b9', flag: '#fbd0e6',
  insNeed: '#d9cdf9', insWait: '#efeafd', monNeed: '#ffd77a', monWait: '#fff1c9', complete: '#9fe0b0' };
// The stages of a roofing job (the JOB STATUS list). Each company can change the list under Settings → Lists; the app
// itself only looks for BUILD STARTED (crew started), COMPLETE (done) and FINAL INSPECTION (the home page's count).
const CAR_STATUSES = [
  ['LEAD', K.notHere], ['INSPECTION SCHEDULED', K.intake], ['INSPECTED', K.intake], ['CONTRACT SIGNED', K.intake],
  ['WAITING ON INSURANCE', K.stuck], ['ADJUSTER MEETING', K.intake], ['READY TO BUILD', K.ready],
  ['MATERIALS ORDERED', K.work], ['BUILD SCHEDULED', K.work], ['BUILD STARTED', K.work], ['WAITING ON MATERIALS', K.stuck],
  ['GUTTERS / EXTRAS', K.body], ['FINAL INSPECTION', K.finish], ['COMPLETE', K.done],
  ['NEEDS ATTENTION', K.stop], ['DO NOT BUILD', K.stop], ['CLAIM DENIED', K.stop], ['WARRANTY / LEAK CALL', K.flag],
];
const JOB_STATUSES = CAR_STATUSES;
// [value, color, group]: group 'paperwork' = insurance paperwork, 'accounting' = money
const PAPERWORK_STATUSES = [
  ['NEEDS CLAIM FILED', K.insNeed, 'paperwork'], ['NEEDS ADJUSTER MEETING SCHEDULED', K.insNeed, 'paperwork'], ['ADJUSTER MEETING SCHEDULED', K.insWait, 'paperwork'],
  ['WAITING ON INS ESTIMATE', K.insWait, 'paperwork'], ['INS ESTIMATE NEEDS REVIEW', K.insNeed, 'paperwork'], ['NEEDS ADJUSTER CONTACT', K.insNeed, 'paperwork'],
  ['NEEDS SUPPLEMENT SENT', K.insNeed, 'paperwork'], ['SUPPLEMENT SENT', K.insWait, 'paperwork'], ['INS SUPPLEMENT NEEDS REVIEW', K.insNeed, 'paperwork'],
  ['INS WILL NOT SUPPLEMENT', K.insNeed, 'paperwork'], ['NEEDS RE-INSPECTION / APPRAISAL', K.insNeed, 'paperwork'],
  ['APPROVED', K.done, 'paperwork'],
  ['NEEDS ACV CHECK', K.monWait, 'accounting'], ['MORTGAGE CHECK NEEDS ENDORSED', K.monNeed, 'accounting'],
  ['NEEDS COC SENT', K.monNeed, 'accounting'], ['WAITING ON DEPRECIATION CHECK', K.monWait, 'accounting'],
  ['NEED TO COLLECT FROM CUSTOMER', K.monNeed, 'accounting'], ['NEEDS INVOICE', K.monNeed, 'accounting'], ['WAITING ON CHECK', K.monWait, 'accounting'],
  ['PENDING PAYMENT REISSUE', K.monWait, 'accounting'], ['NEEDS PROOF OF PAYMENT', K.monNeed, 'accounting'],
  ['PAPERWORK COMPLETE', K.complete, 'complete'],
];
const PAPERWORK_COMPLETE = 'PAPERWORK COMPLETE';
const PAPERWORK_GROUPS = { paperwork: 'Paperwork (insurance)', accounting: 'Accounting', complete: 'Done', '': 'Other' };
// Each old CURRENT TASK STATUS → [car statuses, paperwork statuses]. Anything not here stays a car status, as it was.
const STATUS_SPLIT = {
  'ASSIGN A TASK': [[], []], 'VEHICLE NOT AT SHOP': [['VEHICLE NOT AT SHOP'], []], 'NEEDS TO BE SCOPED': [['NEEDS SCOPE'], []],
  'SCOPE COMPLETED WAITING ON ESTIMATE TO BE TYPED IN CCC': [['NEEDS ESTIMATE WRITTEN'], []],
  'NEEDS CLAIM FILED': [[], ['NEEDS CLAIM FILED']], 'NEEDS ESTIMATE AND CONTENT SUBMITTED': [[], ['NEEDS ESTIMATE & CONTENT SENT']],
  'NEEDS ONSITE INSPECTION SCHEDULED': [[], ['NEEDS INSPECTION SCHEDULED']], 'ONSITE INSPECTION SCHEDULED': [[], ['INSPECTION SCHEDULED']],
  'INSPECTED/WAITING ON INSURANCE ESTIMATE': [[], ['WAITING ON INS ESTIMATE']], 'ESTIMATE AND CONTENT SUBMITTED': [[], ['ESTIMATE & CONTENT SENT']],
  'INSURANCE ESTIMATE NEEDS REVIEWED': [[], ['INS ESTIMATE NEEDS REVIEW']], 'NEEDS ADJ CONTACT': [[], ['NEEDS ADJUSTER CONTACT']],
  '2ND LOOK WILL NEED SUPPLEMENT AND PHOTOS SENT': [[], ['NEEDS SUPPLEMENT SENT']], 'SUPP NEEDS TO BE REVIEWED': [[], ['INS SUPPLEMENT NEEDS REVIEW']],
  'INS SUPP NEEDS REVIEW': [[], ['INS SUPPLEMENT NEEDS REVIEW']], 'SUPPLEMENT SUBMITTED': [[], ['SUPPLEMENT SENT']],
  'PARTS SUPP': [[], ['NEEDS PARTS SUPPLEMENT SENT']], 'NEEDS PARTS SUPPLEMENT SUBMITTED ASAP': [[], ['NEEDS PARTS SUPPLEMENT SENT']],
  'NEEDS RENTAL BILL AND PARTS SUPPLEMENT SUBMITTED ASAP': [[], ['NEEDS PARTS SUPPLEMENT SENT', 'NEEDS RENTAL BILL SENT']],
  'APPROVED': [['RTW'], []], 'RTW': [['RTW'], []], 'ASSIGNED TO TECH': [['ASSIGNED TO TECH'], []], 'BODY SHOP': [['AT BODY SHOP'], []],
  'DENTS HAVE BEEN REPAIRED AND R&I IS DONE JUST WAITING ON PARTS': [['PDR COMPLETE', 'WAITING ON PARTS'], []],
  'TRIM-OUT': [['TRIM-OUT'], []], 'WASH/INSPECT': [['WASH/INSPECT'], []], 'DO NOT PASS': [['DO NOT REPAIR'], []],
  'READY TO DELIVER': [['READY TO DELIVER'], []], 'DELIVERED': [['DELIVERED'], []], 'INVOICE NEEDED / DELIVERED': [['DELIVERED'], ['NEEDS INVOICE']],
  'NEEDS PAYMENT STATUS': [[], ['NEEDS PAYMENT STATUS']], 'WAITING ON PAYMENT STATUS': [[], ['NEEDS PAYMENT STATUS']],
  'NEEDS ATTENTION': [['NEEDS ATTENTION'], []], 'WARRANTY REPAIR': [['WARRANTY REPAIR'], []], 'REJECTED/DISQUALIFIED': [['DO NOT REPAIR'], []],
  'NO COVERAGE ON POLICY, DO NOT REPAIR': [['DO NOT REPAIR'], []],
  'NEEDS ADDITIONAL CONTENT SUBMITTED': [[], ['NEEDS MORE CONTENT / PHOTOS']], 'ADDITIONAL CONTENT SUBMITTED': [[], ['MORE CONTENT SENT']],
  'NEEDS PHOTOS': [[], ['NEEDS MORE CONTENT / PHOTOS']], 'NEEDS SUPPLEMENT SUBMITTED': [[], ['NEEDS SUPPLEMENT SENT']],
  'READY TO GO TO BODY SHOP': [['NEEDS BODY SHOP'], []],
  'TECH IS CURRENTLY WORKING, VEHICLE WILL NEED BODYSHOP WHEN PDR COMPLETE': [['REPAIR STARTED', 'NEEDS BODY SHOP'], []],
  'PULLING IN FOR REVIEW': [['PULLING IN FOR REVIEW'], []],
  'NEEDS TOTAL LOSS FEES SENT': [['TOTAL LOSS'], ['NEEDS TOTAL LOSS FEES SENT']], 'TOTAL LOSS FEES SENT': [['TOTAL LOSS'], ['TOTAL LOSS FEES SENT']],
  'DELIVERED-NEEDS RENTAL BILL SENT': [['DELIVERED'], ['NEEDS RENTAL BILL SENT']], 'ESTIMATE COMPLETED, WOC': [[], []],
  'REPAIR STARTED': [['REPAIR STARTED'], []], 'WASH/DETAIL COMPLETED': [['READY TO DELIVER'], []], 'WAITING ON PARTS': [['WAITING ON PARTS'], []],
};
// Split one job's old status (and any paperwork it already has) into the new car + paperwork statuses.
// job: { task_status, paperwork_status, gone, rtd, started }. Returns { car, paperwork, notes[] }.
function splitStatus(job, carList = CAR_STATUSES.map(x => x[0]), { guess = true } = {}) {
  const car = [], paper = splitStatuses(job.paperwork_status), notes = [];
  for (const s of splitStatuses(job.task_status)) {
    const m = STATUS_SPLIT[s.toUpperCase()];
    if (m) { car.push(...m[0]); paper.push(...m[1]); if (!m[0].length && !m[1].length) notes.push(`"${s}" dropped`); }
    else if (carList.includes(s)) car.push(s);
    else if (PAPERWORK_STATUSES.some(p => p[0] === s)) paper.push(s);
    else { car.push(s); notes.push(`"${s}" isn't on the new list, kept as it is`); }
  }
  // no car status left: work it out from the job's dates
  if (!car.length && guess) {
    const guess = job.gone ? 'DELIVERED' : job.rtd ? 'READY TO DELIVER' : job.started ? 'REPAIR STARTED' : null;
    if (guess) { car.push(guess); notes.push(`car status ${guess} from the ${job.gone ? 'GONE' : job.rtd ? 'RTD' : 'STARTED'} date`); }
  }
  // The old status often kept earlier stages ticked. Keep only the furthest stage the car has reached; "waiting" stages
  // (parts, body shop) stay unless the car is ready to deliver or delivered. Flags (total loss, warranty…) always stay.
  const LINE = ['VEHICLE NOT AT SHOP', 'NEEDS SCOPE', 'NEEDS ESTIMATE WRITTEN', 'PULLING IN FOR REVIEW', 'RTW', 'ASSIGNED TO TECH', 'REPAIR STARTED',
    'PDR COMPLETE', 'TRIM-OUT', 'WASH/INSPECT', 'READY TO DELIVER', 'DELIVERED'];
  const WAITS = ['WAITING ON PARTS', 'NEEDS BODY SHOP', 'AT BODY SHOP'];
  const far = Math.max(...car.map(c => LINE.indexOf(c)));
  if (far >= 0) {
    const done = far >= LINE.indexOf('READY TO DELIVER');
    const drop = [...new Set(car.filter(c => (LINE.includes(c) && LINE.indexOf(c) < far) || (done && WAITS.includes(c))))];
    if (drop.length) { notes.push(`${LINE[far]}, so the earlier ${drop.join(', ')} dropped`); car.splice(0, car.length, ...car.filter(c => !drop.includes(c))); }
  }
  const uniq = a => [...new Set(a)];
  const order = list => (a, b) => { const i = list.indexOf(a), j = list.indexOf(b); return (i < 0 ? 999 : i) - (j < 0 ? 999 : j); };
  return { car: uniq(car).sort(order(carList)).join(STATUS_SEP), paperwork: uniq(paper).sort(order(PAPERWORK_STATUSES.map(p => p[0]))).join(STATUS_SEP), notes };
}

module.exports = { parseWindow, COLUMNS, NEW_JOB_COLUMNS, RTW_JOB_COLUMNS, PRESETS, DEFAULT_LISTS, LIST_LABELS, VENDOR_TYPES, DEFAULT_INSURERS };

// Kinds of documents kept on a job
module.exports.DOC_KINDS = { contract: 'Signed contract', authorization: 'Authorization / direction to pay', estimate: 'Insurance estimate', supplement: 'Supplement',
  measurement: 'Measurement report', scope_sheet: 'Inspection report', photo: 'Photo', permit: 'Permit', check: 'Check / payment', pop: 'Proof of payment (POP)',
  invoice: 'Invoice', coc: 'Certificate of completion', lien_waiver: 'Lien waiver', warranty: 'Warranty', parts_invoice: 'Material invoice', parts_photo: 'Material delivery photo',
  parts_credit: 'Material credit', repair_agreement: 'Repair agreement', registration: 'ID / proof of ownership', correspondence: 'Letter / email', other: 'Other' };
// Paperwork kept with a rental car rather than a customer job
module.exports.VEHICLE_DOC_KINDS = { title: 'Title', registration: 'Registration', insurance: 'Insurance card', purchase: 'Purchase / bill of sale',
  invoice: 'Repair / parts invoice', fuel_receipt: 'Fuel receipt (from Drive, no amount entered)', photo: 'Photo', other: 'Other' };

// CURRENT TASK STATUS can hold several statuses at once, stored as "A; B"
const STATUS_SEP = '; ';
const splitStatuses = v => [...new Set(String(v || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean))];
const DELIVERED_STATUSES = ['COMPLETE', 'DELIVERED', 'INVOICE NEEDED / DELIVERED']; // done (the last two from older car lists)
module.exports.STATUS_SEP = STATUS_SEP; module.exports.splitStatuses = splitStatuses; module.exports.DELIVERED_STATUSES = DELIVERED_STATUSES;

// A job can't be marked complete until the crew's finish photos are all in (or an admin waives them)
module.exports.FINISH_GATED_STATUSES = ['COMPLETE', 'READY TO DELIVER', 'DELIVERED', 'INVOICE NEEDED / DELIVERED'];
module.exports.FINISH_GATED_DATES = ['completed', 'rtd', 'gone'];

// Checks received on a job. Only the initial estimate payment and supplement payments make up the job total for pay.
module.exports.PAYMENT_KINDS = { initial: 'ACV / first payment', supplement: 'Supplement or depreciation payment', other: 'Other (not part of the job total)' };
module.exports.JOB_TOTAL_KINDS = ['initial', 'supplement'];

// New installs start with the split lists (existing ones get them from the conversion page, src/status-split.js)
DEFAULT_LISTS.task_status = CAR_STATUSES;
DEFAULT_LISTS.paperwork_status = PAPERWORK_STATUSES;
Object.assign(module.exports, { CAR_STATUSES, JOB_STATUSES, PAPERWORK_STATUSES, PAPERWORK_COMPLETE, PAPERWORK_GROUPS, STATUS_SPLIT, splitStatus });
