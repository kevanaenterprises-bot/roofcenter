// The Customers grid — mirrors the company's Excel tracking sheet, column for column.
// type: text | longtext | phone | email | date | yesno | select | combo | money | number | computed
// source: where dropdown choices come from — 'list:<key>' (editable lists), 'vendors:<type>', 'valets', 'fleet'

const COLUMNS = [
  { key: 'job_no',          label: 'JOB NUMBER',            type: 'text',     width: 92 },
  { key: 'first_name',      label: 'FIRST NAME',            type: 'text',     width: 120 },
  { key: 'last_name',       label: 'LAST NAME',             type: 'text',     width: 120 },
  { key: 'vehicle',         label: 'VEHICLE',               type: 'text',     width: 180 },
  { key: 'scheduled_date',  label: 'PICKUP DATE',           type: 'date',     width: 105, hint: 'Day the valet picks up the customer car (shows on the Calendar)' },
  { key: 'pickup_window',   label: 'PICKUP WINDOW',         type: 'select',   source: 'list:pickup_window', width: 150, hint: 'Time window promised to the customer' },
  { key: 'cust_plate',      label: 'VEHICLE PLATE NUMBER',  type: 'text',     width: 120 },
  { key: 'cust_vin',        label: 'VIN',                   type: 'text',     width: 170, hint: '17-character vehicle ID number' },
  { key: 'notes',           label: 'NOTES',                 type: 'longtext', width: 220 },
  { key: 'address',         label: 'ADDRESS',               type: 'text',     width: 190 },
  { key: 'city',            label: 'CITY',                  type: 'text',     width: 110 },
  { key: 'st',              label: 'ST',                    type: 'text',     width: 52 },
  { key: 'zip',             label: 'ZIP',                   type: 'text',     width: 72 },
  { key: 'customer_phone',  label: 'PHONE',                 type: 'phone',    width: 125 },
  { key: 'customer_email',  label: 'EMAIL',                 type: 'email',    width: 190 },
  { key: 'salesperson',     label: 'SALES PERSON',          type: 'combo',    source: 'list:salesperson', width: 130 },
  { key: 'sheet_no',        label: 'NO',                    type: 'text',     width: 60, hint: "The sales person's car count — filled in automatically from the SALES PERSON's last number" },
  { key: 'deductible',      label: 'DEDUCTIBLE',            type: 'combo',    source: 'list:deductible', width: 105, hint: 'Was "PREMIUM" on the spreadsheet' },
  { key: 'insurance',       label: 'INSURANCE',             type: 'combo',    source: 'vendors:insurance', width: 150 },
  { key: 'policy_no',       label: 'POLICY #',              type: 'text',     width: 125 },
  { key: 'rental_vehicle_id', label: 'RENTAL',              type: 'select',   source: 'fleet', width: 120 },
  { key: 'claim_number',    label: 'CLAIM #',               type: 'text',     width: 125 },
  { key: 'date_in',         label: 'DATE IN',               type: 'date',     width: 105, auto: 'Filled in when the customer car pickup report is signed' },
  { key: 'started',         label: 'STARTED',               type: 'date',     width: 100, hint: 'Click ▶ Start when work on the car begins. The car then stays under "In progress" until it is delivered.' },
  { key: 'dol',             label: 'DOL',                   type: 'date',     width: 105, hint: 'Date of loss' },
  { key: 'adjuster_visit',  label: '1ST/2ND',               type: 'select',   source: 'list:adjuster_visit', width: 80, hint: 'Insurance adjuster visit' },
  { key: 'assistant',       label: 'ASSISTANT',             type: 'combo',    source: 'list:assistant', width: 120 },
  { key: 'scoped_by',       label: 'SCOPED BY',             type: 'combo',    source: 'list:scoped_by', width: 120 },
  { key: 'tech',            label: 'TECH',                  type: 'combo',    source: 'list:tech', width: 120 },
  { key: 'estimate_by',     label: 'ESTIMATE WRITTEN BY',   type: 'combo',    source: 'list:estimate_by', width: 130 },
  { key: 'task_status',     label: 'CAR STATUS',            type: 'multi',    source: 'list:task_status', width: 240, hint: 'Where the car is in the shop. Tick as many as apply' },
  { key: 'paperwork_status', label: 'PAPERWORK STATUS',     type: 'multi',    source: 'list:paperwork_status', width: 260, hint: 'Insurance paperwork and accounting. Tick as many as apply; PAPERWORK COMPLETE closes the job out' },
  { key: 'parts_ordered',   label: 'PARTS ORDERED',         type: 'computed', width: 150, auto: 'When the parts order on this job was placed, and by whom (from Parts orders). "(+1 more)" = more than one order' },
  { key: 'parts_eta',       label: 'PARTS ETA',             type: 'computed', width: 110, auto: 'ETA typed on the parts order; HERE + date once the parts are received' },
  { key: 'inspection',      label: 'QC / PHOTOS',           type: 'computed', width: 130, auto: 'Click to open the inspection sheet: the QC checklist and the live finish photos' },
  { key: 'insurance_notes', label: 'INSURANCE NOTES',       type: 'longtext', width: 210 },
  { key: 'payment_status',  label: 'PAYMENT STATUS',        type: 'combo',    source: 'list:payment_status', width: 140 },
  { key: 'rental_coverage', label: 'RENTAL COVERAGE',       type: 'yesno',    width: 95 },
  { key: 'completed',       label: 'COMPLETED',             type: 'date',     width: 105 },
  { key: 'dnp',             label: 'DNP',                   type: 'yesno',    width: 70, hint: 'Do Not Proceed' },
  { key: 'trim_out',        label: 'TRIM OUT',              type: 'date',     width: 105 },
  { key: 'bs',              label: 'B/S',                   type: 'date',     width: 105 },
  { key: 'wash_inspect',    label: 'WASH/INSPECT',          type: 'date',     width: 105 },
  { key: 'rtd',             label: 'RTD',                   type: 'date',     width: 105, hint: 'Ready to deliver' },
  { key: 'gone',            label: 'GONE',                  type: 'date',     width: 105, auto: 'Filled in when the customer car return report is signed' },
  { key: 'come_back',       label: 'COME BACK',             type: 'date',     width: 105 },
  { key: 'delivery_notes',  label: 'DELIVERY NOTES',        type: 'longtext', width: 210 },
  { key: 'checks_received', label: 'CHECKS RECEIVED',       type: 'date',     width: 105 },
  { key: 'checks_total',    label: 'CHECKS $',              type: 'computed', width: 105, auto: 'Initial + supplement checks entered on the job page (Checks received card)' },
  { key: 'rental_payment',  label: 'RENTAL PAYMENT',        type: 'date',     width: 105 },
  { key: 'rental_days',     label: 'RENTAL DAYS',           type: 'computed', width: 80, auto: 'Counted from the rental drop-off to the rental return (or today)' },
  { key: 'rental_days_billed', label: 'DAYS BILLED',         type: 'number',   width: 85, hint: 'Rental days billed to insurance. Blank = use RENTAL DAYS' },
  { key: 'rental_rate',     label: 'RENTAL RATE/DAY',       type: 'money',    width: 100, hint: 'Daily rate insurance pays. Blank = standard rate from Settings' },
  { key: 'rental_billed',   label: 'RENTAL $ BILLED',       type: 'computed', width: 105, auto: 'Days billed × daily rate' },
  { key: 'rental_paid',     label: 'RENTAL $ RECEIVED',     type: 'money',    width: 110, hint: 'What the insurance company actually paid for the rental' },
  { key: 'return_date',     label: 'RETURN DATE',           type: 'date',     width: 105, auto: 'Filled in when the rental car return report is signed' },
  // Added beyond the original spreadsheet
  { key: 'adj_name',        label: 'ADJUSTER',              type: 'text',     width: 140 },
  { key: 'adj_phone',       label: 'ADJ PHONE',             type: 'phone',    width: 125 },
  { key: 'adj_email',       label: 'ADJ EMAIL',             type: 'email',    width: 190 },
  { key: 'ro_number',       label: 'RO #',                  type: 'text',     width: 100, auto: 'Filled in from a CCC estimate import' },
  { key: 'estimate_total',  label: 'ESTIMATE $',            type: 'money',    width: 105, auto: 'Filled in from a CCC estimate import' },
  // RTW (ready to work): an AMOUNT APPROVED puts the job on the RTW page for the owner to approve
  { key: 'amount_approved', label: 'AMOUNT APPROVED',       type: 'money',    width: 115, hint: "What the insurance company approved. Entering it puts the job on the RTW page for the owner's approval" },
  { key: 'supp1',           label: 'SUPP1',                 type: 'money',    width: 100, hint: 'First supplement amount' },
  { key: 'supp2',           label: 'SUPP2',                 type: 'money',    width: 100, hint: 'Second supplement amount' },
  { key: 'supp3',           label: 'SUPP3',                 type: 'money',    width: 100, hint: 'Third supplement amount' },
  // The rest of the sheet's RTW tab. rtw: true = shown and edited on the RTW page, not on the Customers sheet
  // The RTW tab's own copy of these (it's its own list on the sheet, apart from the month tabs)
  { key: 'rtw_customer',    label: 'CUSTOMER NAME (RTW)',   type: 'text',     width: 130, rtw: true },
  { key: 'rtw_car',         label: 'CAR (RTW)',             type: 'text',     width: 190, rtw: true },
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
  'est_received', 'rtw_on', 'dispatched', 'adjuster_notes', 'our_amount', 'ins_paid_pct', 'threshold_pct', 'parts_count', 'panels_painted', 'rc', 'tech_notes', 'threshold', 'avc', 'carfax'];
// RTW page bookkeeping (not grid columns): the yellow "needs a look" flag and the owner's approval
const RTW_JOB_COLUMNS = ['rtw_flag', 'rtw_approved_by'];

// Quick column sets people can start from, then adjust
const PRESETS = {
  sales:  { label: 'Sales',  cols: ['job_no', 'first_name', 'last_name', 'vehicle', 'customer_phone', 'customer_email', 'salesperson', 'insurance', 'claim_number', 'deductible', 'task_status', 'paperwork_status', 'date_in', 'notes'] },
  shop:   { label: 'Shop',   cols: ['job_no', 'first_name', 'last_name', 'vehicle', 'cust_plate', 'cust_vin', 'task_status', 'parts_ordered', 'parts_eta', 'started', 'scoped_by', 'tech', 'estimate_by', 'assistant', 'date_in', 'completed', 'dnp', 'trim_out', 'bs', 'wash_inspect', 'rtd', 'notes'] },
  office: { label: 'Office / billing', cols: ['job_no', 'first_name', 'last_name', 'insurance', 'adj_name', 'adj_phone', 'policy_no', 'claim_number', 'deductible', 'estimate_total', 'dol', 'adjuster_visit', 'task_status', 'paperwork_status', 'inspection', 'insurance_notes', 'payment_status', 'rental_coverage', 'rental_vehicle_id', 'rental_days', 'rental_days_billed', 'rental_rate', 'rental_billed', 'rental_paid', 'return_date', 'checks_received', 'checks_total', 'rental_payment'] },
  delivery: { label: 'Valet / delivery', cols: ['job_no', 'scheduled_date', 'pickup_window', 'first_name', 'last_name', 'vehicle', 'cust_plate', 'address', 'city', 'customer_phone', 'rental_vehicle_id', 'rtd', 'gone', 'come_back', 'delivery_notes'] },
};

// Starting choices for the editable lists. Colors group the task statuses by stage of the job.
const C = { intake: '#e8ecfa', ins: '#fff1d6', supp: '#ffe4cc', repair: '#e3f0ff', finish: '#efe6fb', done: '#e2f5e8', problem: '#fde3e3' };
const DEFAULT_LISTS = {
  task_status: [
    ['ASSIGN A TASK', C.intake], ['VEHICLE NOT AT SHOP', C.intake], ['NEEDS TO BE SCOPED', C.intake],
    ['SCOPE COMPLETED WAITING ON ESTIMATE TO BE TYPED IN CCC', C.ins], ['INSURANCE ESTIMATE NEEDS REVIEWED', C.ins], ['NEEDS ADJ CONTACT', C.ins],
    ['2ND LOOK WILL NEED SUPPLEMENT AND PHOTOS SENT', C.supp], ['SUPP NEEDS TO BE REVIEWED', C.supp], ['INS SUPP NEEDS REVIEW', C.supp], ['SUPPLEMENT SUBMITTED', C.supp],
    ['PARTS SUPP', C.supp], ['NEEDS PARTS SUPPLEMENT SUBMITTED ASAP', C.supp], ['NEEDS RENTAL BILL AND PARTS SUPPLEMENT SUBMITTED ASAP', C.supp],
    ['APPROVED', C.repair], ['ASSIGNED TO TECH', C.repair], ['BODY SHOP', C.repair], ['DENTS HAVE BEEN REPAIRED AND R&I IS DONE JUST WAITING ON PARTS', C.repair],
    ['TRIM-OUT', C.finish], ['WASH/INSPECT', C.finish], ['DO NOT PASS', C.problem], ['READY TO DELIVER', C.finish],
    ['DELIVERED', C.done], ['INVOICE NEEDED / DELIVERED', C.done], ['NEEDS PAYMENT STATUS', C.ins],
    ['NEEDS ATTENTION', C.problem], ['WARRANTY REPAIR', C.problem], ['REJECTED/DISQUALIFIED', C.problem],
  ],
  adjuster_visit: [['1ST'], ['2ND']],
  deductible: [['$0'], ['$100'], ['$250'], ['$500'], ['$750'], ['$1,000'], ['$1,500'], ['$2,000'], ['$2,500'], ['1% of dwelling'], ['2% of dwelling']],
  payment_status: [],
  salesperson: [], tech: [], assistant: [], scoped_by: [], estimate_by: [],
  pickup_window: [['8:00 AM - 9:00 AM'], ['9:00 AM - 10:00 AM'], ['10:00 AM - 11:00 AM'], ['11:00 AM - 12:00 PM'], ['12:00 PM - 1:00 PM'],
    ['1:00 PM - 2:00 PM'], ['2:00 PM - 3:00 PM'], ['3:00 PM - 4:00 PM'], ['4:00 PM - 5:00 PM'], ['5:00 PM - 6:00 PM']],
  // Shots the tech must take with the in-app camera when the repair is finished (the circled items on the paper QC sheet)
  finish_photo: [['Hood bolt — left'], ['Hood bolt — right'], ['Liftgate bolt — left'], ['Liftgate bolt — right'],
    ['Hood lined up'], ['Liftgate lined up'], ['Dash warning lights'], ['Backup camera screen']],
  // QC checklist the tech ticks off at the end of the job. "Section — item": the phone groups items by the part before " — ".
  qc_check: [
    'Drill holes plugged — Doors', 'Drill holes plugged — Under hood', 'Drill holes plugged — Trunk area',
    'Trim — Trim around doors in place', 'Trim — Trim around trunk in place', 'Trim — No wires hanging from liftgate',
    'Washer nozzles — Front nozzles spray correctly', 'Washer nozzles — Back nozzles spray correctly', 'Washer nozzles — Secure under hood & plugged in',
    'Interior panels — A pillar left', 'Interior panels — A pillar right', 'Interior panels — B pillar left', 'Interior panels — B pillar right',
    'Interior panels — C pillar left', 'Interior panels — C pillar right',
    'Headliner — In place', 'Headliner — Clean, no fingerprints or dirt', 'Headliner — Not wet after wash', 'Headliner — No new stains',
    'Interior lights — Console light', 'Interior lights — Left visor light', 'Interior lights — Right visor light',
    'Interior lights — Front dome light', 'Interior lights — Middle dome light', 'Interior lights — Back dome light', 'Interior lights — Mirrors work with button',
    'Glass & roof — Sunroof works', 'Glass & roof — Windows work', 'Glass & roof — Back glass works',
    'Radio — Radio works',
    'Seatbelts — Left seatbelt pulls out & retracts', 'Seatbelts — Right seatbelt pulls out & retracts',
    'Seatbelts — Left push-button slider moves up & down', 'Seatbelts — Right push-button slider moves up & down',
    'Buttons — Locks', 'Buttons — Door handles', 'Buttons — Window buttons', 'Buttons — Mirror buttons', 'Buttons — AC & vents',
    'Buttons — Gas door button', 'Buttons — Hood button', 'Buttons — Trunk button',
    'Exterior lights — Left headlight', 'Exterior lights — Right headlight', 'Exterior lights — Dim & bright', 'Exterior lights — Fog lights',
    'Exterior lights — Left taillight', 'Exterior lights — Right taillight', 'Exterior lights — Front signals', 'Exterior lights — Back signals',
    'Exterior lights — Reverse lights', 'Exterior lights — Brake lights', 'Exterior lights — 3rd brake light', 'Exterior lights — Cargo lights',
    'Exterior lights — Mirror signal lights', 'Exterior lights — All lights in place & tight',
    'Trucks — Bed cover closes completely & stays on', 'Trucks — Tow ball / hitch checked',
    'Kick plates & moldings — Kick plates wiped clean', 'Kick plates & moldings — Entry moldings clean',
    'Estimate — Every part on the estimate replaced or fixed', 'Estimate — Parts installed correctly',
    'Moldings — Moldings free of dents or replaced', 'Moldings — Belt moldings', 'Moldings — Window sashes', 'Moldings — Drip rails',
    'Moldings — Quarter moldings', 'Moldings — Rear hatch moldings',
    'Windshield & back glass — Windshield: no leaks, cracks or damage, sits straight', 'Windshield & back glass — Back glass: no leaks, cracks or damage, sits straight',
    'Windshield & back glass — Mess cleaned up around glass', 'Windshield & back glass — Rearview mirror reinstalled & secure, housing on',
    'Windshield & back glass — No dents or scratches added during install',
    'Final — No missed dents', 'Final — Prior damage checked against Drive / CCC photos',
  ].map(v => [v]),
};
const LIST_LABELS = {
  task_status: 'Car status', paperwork_status: 'Paperwork status (paperwork and accounting)', salesperson: 'Sales people', tech: 'Techs', assistant: 'Assistants', scoped_by: 'Scoped by', estimate_by: 'Estimate written by',
  payment_status: 'Payment status', pickup_window: 'Pickup time windows', deductible: 'Deductible amounts', adjuster_visit: '1st / 2nd adjuster visit',
  finish_photo: 'Tech finish photos (live camera, end of job)', qc_check: 'Tech QC checklist (Section — item)',
};

const VENDOR_TYPES = { insurance: 'Insurance company', parts: 'Parts supplier', body_shop: 'Body shop', detail: 'Detailer / car wash', towing: 'Towing', mechanic: 'Mechanic / repair', other: 'Other' };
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
const CAR_STATUSES = [
  ['VEHICLE NOT AT SHOP', K.notHere], ['NEEDS SCOPE', K.intake], ['NEEDS ESTIMATE WRITTEN', K.intake], ['PULLING IN FOR REVIEW', K.intake],
  ['RTW', K.ready], ['ASSIGNED TO TECH', K.work], ['REPAIR STARTED', K.work], ['WAITING ON PARTS', K.stuck], ['PDR COMPLETE', K.finish],
  ['NEEDS BODY SHOP', K.body], ['AT BODY SHOP', K.body], ['TRIM-OUT', K.finish], ['WASH/INSPECT', K.finish],
  ['READY TO DELIVER', K.go], ['DELIVERED', K.done], ['NEEDS ATTENTION', K.stop], ['DO NOT REPAIR', K.stop], ['TOTAL LOSS', K.stop], ['WARRANTY REPAIR', K.flag],
];
// [value, color, group]: group 'paperwork' = insurance paperwork, 'accounting' = money
const PAPERWORK_STATUSES = [
  ['NEEDS CLAIM FILED', K.insNeed, 'paperwork'], ['NEEDS ESTIMATE & CONTENT SENT', K.insNeed, 'paperwork'], ['ESTIMATE & CONTENT SENT', K.insWait, 'paperwork'],
  ['NEEDS MORE CONTENT / PHOTOS', K.insNeed, 'paperwork'], ['MORE CONTENT SENT', K.insWait, 'paperwork'],
  ['NEEDS INSPECTION SCHEDULED', K.insNeed, 'paperwork'], ['INSPECTION SCHEDULED', K.insWait, 'paperwork'], ['WAITING ON INS ESTIMATE', K.insWait, 'paperwork'],
  ['INS ESTIMATE NEEDS REVIEW', K.insNeed, 'paperwork'], ['NEEDS ADJUSTER CONTACT', K.insNeed, 'paperwork'],
  ['NEEDS SUPPLEMENT SENT', K.insNeed, 'paperwork'], ['NEEDS PARTS SUPPLEMENT SENT', K.insNeed, 'paperwork'], ['SUPPLEMENT SENT', K.insWait, 'paperwork'],
  ['INS SUPPLEMENT NEEDS REVIEW', K.insNeed, 'paperwork'],
  ['INS WILL NOT SUPPLEMENT', K.insNeed, 'paperwork'], ['PUSH BACK ON TOTAL LOSS', K.insNeed, 'paperwork'],
  ['APPROVED', K.done, 'paperwork'],
  ['NEEDS PAYMENT STATUS', K.monNeed, 'accounting'], ['NEEDS PROOF OF PAYMENT', K.monNeed, 'accounting'], ['NEED TO COLLECT FROM CUSTOMER', K.monNeed, 'accounting'],
  ['WAITING ON CHECK', K.monWait, 'accounting'], ['PENDING PAYMENT REISSUE', K.monWait, 'accounting'], ['NEEDS INVOICE', K.monNeed, 'accounting'], ['NEEDS RENTAL BILL SENT', K.monNeed, 'accounting'],
  ['NEEDS TOTAL LOSS FEES SENT', K.monNeed, 'accounting'], ['TOTAL LOSS FEES SENT', K.monWait, 'accounting'],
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
module.exports.DOC_KINDS = { estimate: 'Estimate', supplement: 'Supplement', scope_sheet: 'Dent count sheet', photo: 'Photo', check: 'Check / payment', pop: 'Proof of payment (POP)',
  invoice: 'Invoice', parts_invoice: 'Parts invoice', parts_photo: 'Parts photo', parts_credit: 'Parts credit', rental_bill: 'Rental bill', rental_agreement: 'Rental agreement', rental_pop: 'Rental proof of payment',
  authorization: 'Authorization / direction to pay', repair_agreement: 'Repair agreement', registration: 'Registration / ID', correspondence: 'Letter / email', other: 'Other' };
// Paperwork kept with a rental car rather than a customer job
module.exports.VEHICLE_DOC_KINDS = { title: 'Title', registration: 'Registration', insurance: 'Insurance card', purchase: 'Purchase / bill of sale',
  invoice: 'Repair / parts invoice', fuel_receipt: 'Fuel receipt (from Drive, no amount entered)', photo: 'Photo', other: 'Other' };

// CURRENT TASK STATUS can hold several statuses at once, stored as "A; B"
const STATUS_SEP = '; ';
const splitStatuses = v => [...new Set(String(v || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean))];
const DELIVERED_STATUSES = ['DELIVERED', 'INVOICE NEEDED / DELIVERED'];
module.exports.STATUS_SEP = STATUS_SEP; module.exports.splitStatuses = splitStatuses; module.exports.DELIVERED_STATUSES = DELIVERED_STATUSES;

// A car can't be marked done / ready to deliver until the tech's finish photos are all in (or an admin waives them)
module.exports.FINISH_GATED_STATUSES = ['READY TO DELIVER', 'DELIVERED', 'INVOICE NEEDED / DELIVERED'];
module.exports.FINISH_GATED_DATES = ['completed', 'rtd', 'gone'];

// Checks received on a job. Only the initial estimate payment and supplement payments make up the job total for pay.
module.exports.PAYMENT_KINDS = { initial: 'Initial estimate payment', supplement: 'Supplement payment', other: 'Other (not part of the job total)' };
module.exports.JOB_TOTAL_KINDS = ['initial', 'supplement'];

// New installs start with the split lists (existing ones get them from the conversion page, src/status-split.js)
DEFAULT_LISTS.task_status = CAR_STATUSES;
DEFAULT_LISTS.paperwork_status = PAPERWORK_STATUSES;
Object.assign(module.exports, { CAR_STATUSES, PAPERWORK_STATUSES, PAPERWORK_COMPLETE, PAPERWORK_GROUPS, STATUS_SPLIT, splitStatus });
