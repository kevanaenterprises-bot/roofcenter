// Sample data: Settings → "Load sample data" fills the company with a busy roofing business so it looks "full" for a
// demo — jobs at every stage, door knocks on the canvassing map, crews, suppliers, checks and conversations.
// Every row it creates is recorded in sample_rows, so "Remove sample data" deletes exactly those rows and nothing
// that was entered for real.
const crypto = require('node:crypto');
const { db } = require('./db');
const { today, addDays } = require('./logic');
const { hashPassword } = require('./auth');

db.exec(`CREATE TABLE IF NOT EXISTS sample_rows (tbl TEXT NOT NULL, row_id INTEGER NOT NULL)`);
const track = (tbl, id) => { db.prepare('INSERT INTO sample_rows (tbl, row_id) VALUES (?, ?)').run(tbl, Number(id)); return Number(id); };
const loaded = () => db.prepare("SELECT COUNT(*) AS c FROM sample_rows WHERE tbl = 'jobs'").get().c;

// Small repeatable random generator so the sample looks the same every time
let seed = 1;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = a => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const round = (n, to = 1) => Math.round(n / to) * to;

const FIRST = ['James', 'Maria', 'Robert', 'Jennifer', 'Michael', 'Linda', 'David', 'Patricia', 'Carlos', 'Susan', 'Daniel', 'Karen', 'Jose', 'Nancy', 'Mark', 'Lisa', 'Steven', 'Sandra',
  'Kevin', 'Ashley', 'Brian', 'Kimberly', 'Luis', 'Donna', 'Jason', 'Michelle', 'Eric', 'Amanda', 'Ryan', 'Melissa', 'Gary', 'Stephanie', 'Juan', 'Rebecca', 'Tyler', 'Laura', 'Aaron', 'Heather'];
const LAST = ['Anderson', 'Martinez', 'Thompson', 'Garcia', 'Robinson', 'Clark', 'Rodriguez', 'Lewis', 'Walker', 'Hernandez', 'Young', 'Allen', 'King', 'Wright', 'Lopez', 'Hill', 'Scott', 'Green',
  'Adams', 'Baker', 'Gonzalez', 'Nelson', 'Carter', 'Mitchell', 'Perez', 'Roberts', 'Turner', 'Phillips', 'Campbell', 'Parker', 'Evans', 'Edwards', 'Collins', 'Stewart', 'Sanchez', 'Morris'];
// A made-up storm area in the Dallas–Fort Worth suburbs (hail country). Streets run on a grid around CENTER.
const CENTER = [33.0198, -96.6989]; // Plano, TX
const STREETS_EW = ['Parker Rd', 'Park Blvd', 'Spring Creek Pkwy', 'Plano Pkwy', 'Legacy Dr', 'Hedgcoxe Rd', 'Tulip Tree Dr', 'Meadow Ridge Dr', 'Shady Brook Ln', 'Willow Bend Dr'];
const STREETS_NS = ['Independence Pkwy', 'Custer Rd', 'Alma Dr', 'Coit Rd', 'Ohio Dr', 'Preston Meadow Dr', 'Ridgeview Dr', 'Prairie Creek Dr'];
const CITIES = [['Plano', '75023'], ['Plano', '75024'], ['Plano', '75025'], ['Allen', '75002'], ['Frisco', '75034'], ['Richardson', '75082'], ['Murphy', '75094']];
const INSURERS = ['State Farm', 'Allstate', 'USAA', 'Farmers', 'Liberty Mutual', 'Travelers', 'Nationwide', 'Texas Farm Bureau'];
const MORTGAGE = ['Rocket Mortgage', 'Wells Fargo Home Mortgage', 'Chase', 'Mr. Cooper', 'U.S. Bank', 'PennyMac', null, null, null];
const ROOFS = [['Architectural shingle', 0.55], ['Impact-resistant shingle', 0.2], ['3-tab shingle', 0.1], ['Standing seam metal', 0.07], ['Concrete tile', 0.05], ['Flat — TPO', 0.03]];
const pickRoof = () => { let r = rnd(); for (const [v, w] of ROOFS) { if ((r -= w) <= 0) return v; } return ROOFS[0][0]; };
const PRICE_PER_SQ = { 'Architectural shingle': 560, 'Impact-resistant shingle': 690, '3-tab shingle': 480, 'Standing seam metal': 1150, 'Concrete tile': 980, 'Flat — TPO': 720 };

const PEOPLE = {
  reps: [['Derek Hall', '972-555-0141'], ['Rachel Kim', '469-555-0177'], ['Chris Long', '214-555-0123'], ['Jasmine Ortiz', '972-555-0168']],
  office: [['Megan Price', 'office'], ['Tom Becker', 'office']],
};
const LISTS = {
  salesperson: PEOPLE.reps.map(([n]) => n),
  tech: ['Martinez Crew', 'Lopez Crew', 'Nguyen Crew'],
  assistant: ['Kyle Brooks', 'Omar Sayed'],
  scoped_by: PEOPLE.reps.map(([n]) => n),
  estimate_by: ['Megan Price', 'Tom Becker'],
  payment_status: ['Waiting on ACV', 'Deductible owed', 'Waiting on depreciation', 'Paid in full'],
};
const VENDORS = [
  ['ABC Supply Co.', 'parts', '972-555-0300', 'orders@example.com'], ['SRS Distribution', 'parts', '214-555-0310', 'plano@example.com'],
  ['Beacon Roofing Supply', 'parts', '469-555-0320', null], ['Lone Star Dumpsters', 'detail', '972-555-0330', null],
  ['City of Plano Building Inspections', 'towing', '972-555-0340', 'permits@example.com'], ['DFW Seamless Gutters', 'mechanic', '214-555-0350', null],
];

function load(me) {
  if (loaded()) throw new Error('Sample data is already loaded.');
  seed = 20261211;
  const t = today(), d = n => addDays(t, n);
  db.exec('BEGIN');
  try {
    // ---- people (they can't log in: random passwords) ----
    const users = {};
    const addUser = (name, role, phone) => {
      const base = 'sample.' + name.toLowerCase().replace(/[^a-z]+/g, '.') + '.' + crypto.randomBytes(3).toString('hex');
      users[name] = track('users', db.prepare('INSERT INTO users (name, username, phone, role, password_hash) VALUES (?, ?, ?, ?, ?)')
        .run(name, base, phone || null, role, hashPassword(crypto.randomBytes(18).toString('hex'))).lastInsertRowid);
    };
    PEOPLE.reps.forEach(([n, p]) => addUser(n, 'rep', p));
    PEOPLE.office.forEach(([n]) => addUser(n, 'office'));
    const repIds = PEOPLE.reps.map(([n]) => users[n]);

    // ---- dropdown list entries ----
    for (const [key, vals] of Object.entries(LISTS)) {
      const have = new Set(db.prepare('SELECT value FROM lists WHERE list_key = ?').all(key).map(r => r.value.toLowerCase()));
      let sort = (db.prepare('SELECT MAX(sort) AS m FROM lists WHERE list_key = ?').get(key).m ?? -1) + 1;
      for (const v of vals) if (!have.has(v.toLowerCase())) track('lists', db.prepare('INSERT INTO lists (list_key, value, sort) VALUES (?, ?, ?)').run(key, v, sort++).lastInsertRowid);
    }

    // ---- suppliers, dumpsters, the city, gutters ----
    for (const [name, type, phone, email] of VENDORS) {
      if (db.prepare('SELECT 1 FROM vendors WHERE name = ?').get(name)) continue;
      track('vendors', db.prepare('INSERT INTO vendors (name, type, phone, email, active) VALUES (?, ?, ?, ?, 1)').run(name, type, phone, email).lastInsertRowid);
    }

    // ---- the storm territory on the canvassing map ----
    const [cl, cg] = CENTER;
    const storm = d(-24), oldStorm = d(-140);
    const poly = [[cl + 0.032, cg - 0.045], [cl + 0.035, cg + 0.04], [cl - 0.03, cg + 0.046], [cl - 0.034, cg - 0.04]];
    const terr = track('canvass_territories', db.prepare('INSERT INTO canvass_territories (name, color, polygon, storm_date, notes, active, created_by) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run('Plano hail — ' + storm, '#e53935', JSON.stringify(poly), storm, '1.75" hail, 60 mph wind. Shingle and gutter damage on most streets.', me.id).lastInsertRowid);

    // ---- jobs at every stage ----
    const startNo = Math.max(2401, (db.prepare("SELECT MAX(CAST(job_no AS INTEGER)) AS m FROM jobs WHERE job_no GLOB '[0-9]*'").get().m || 0) + 1);
    // [how many, stage key]; oldest first so job numbers go up with time
    const PLAN = [['history', 40], ['denied', 2], ['complete_paid', 6], ['complete_dep', 5], ['final', 3], ['building', 3], ['build_sched', 4], ['materials', 3], ['ready', 4],
      ['adjuster', 5], ['waiting_ins', 6], ['contract', 4], ['inspected', 4], ['retail', 3], ['repair', 3], ['insp_sched', 7], ['lead', 5]];
    const stageList = []; PLAN.forEach(([k, n]) => { for (let i = 0; i < n; i++) stageList.push(k); });
    const usedNames = new Set(), jobs = [];
    stageList.forEach((stage, i) => {
      let first, last; do { first = pick(FIRST); last = pick(LAST); } while (usedNames.has(first + last)); usedNames.add(first + last);
      const [city, zip] = pick(CITIES), insurer = pick(INSURERS), rep = pick(PEOPLE.reps)[0];
      const roof = pickRoof(), squares = between(18, 52) + (rnd() < 0.5 ? 0.5 : 0);
      const old = stage === 'history';
      const lossDate = old ? oldStorm : storm;
      const rcv = round(squares * PRICE_PER_SQ[roof] * (0.95 + rnd() * 0.2) + between(0, 1) * 1400, 1);
      const dep = round(rcv * (0.18 + rnd() * 0.12), 1), deductible = pick([1000, 1500, 2000, 2500, 5000]);
      const acv = rcv - dep - deductible, op = rnd() < 0.6 ? round(rcv * 0.2 / 1.2, 1) : null;
      const ago = old ? between(60, 300) : 0;
      const j = {
        job_no: String(startNo + i), first_name: first, last_name: last, customer_name: `${first} ${last}`,
        customer_phone: `${pick(['972', '469', '214'])}-555-${String(between(100, 9999)).padStart(4, '0')}`, customer_email: `${first}.${last}${between(1, 99)}@example.com`.toLowerCase(),
        address: `${between(1, 89) * 100 + between(0, 99)} ${pick(rnd() < 0.5 ? STREETS_EW : STREETS_NS)}`, city, st: 'TX', zip,
        job_type: 'INSURANCE', salesperson: rep, roof_type: roof, roof_layers: rnd() < 0.85 ? '1' : '2', roof_pitch: pick(['5/12', '6/12', '6/12', '7/12', '8/12', '10/12']),
        roof_squares: String(squares), stories: pick(['1', '1', '2', '2', '1.5']), gutters: pick(['Keep', 'Replace', 'Replace', 'Repair', 'None']),
        roof_extras: pick([null, null, 'Skylight', '2 skylights', 'Satellite dish', 'Chimney', 'Solar panels (10)', null]),
        insurance: insurer, policy_no: `${insurer.replace(/[^A-Z]/g, '').slice(0, 2) || 'PL'}${between(1000000, 9999999)}`,
        claim_number: `${between(10, 99)}-${between(1000, 9999)}-${pick(['A', 'H', 'W'])}${between(10, 99)}`, dol: lossDate, deductible: '$' + deductible.toLocaleString('en-US'),
        mortgage_company: pick(MORTGAGE), status: 'scheduled', task_status: 'LEAD', scoped_by: rep,
      };
      if (j.mortgage_company) j.loan_no = String(between(100000000, 999999999));
      const insured = { rcv: String(rcv), acv: String(acv), depreciation: String(dep), op_amount: op ? String(op) : null, amount_approved: String(rcv), estimate_total: String(round(rcv * (1.02 + rnd() * 0.12), 1)) };
      const adj = () => ({ adj_name: `${pick(FIRST)} ${pick(LAST)}`, adj_phone: `800-555-${String(between(1000, 9999))}`, adjuster_visit: rnd() < 0.8 ? '1ST' : '2ND' });
      const built = (doneAgo) => ({ tech: pick(LISTS.tech), assistant: pick(LISTS.assistant), contract_signed: d(-doneAgo - between(20, 40)), permit_no: 'BP' + between(240000, 249999),
        build_date: d(-doneAgo - 2), started: d(-doneAgo - 2), rtd: d(-doneAgo), completed: d(-doneAgo), estimate_by: pick(LISTS.estimate_by) });
      switch (stage) {
        case 'lead': Object.assign(j, { notes: pick(['Met at the door — saw hail hits on the vents', 'Neighbor of a customer', 'Called in from a door hanger']) }); break;
        case 'insp_sched': Object.assign(j, { task_status: 'INSPECTION SCHEDULED', scheduled_date: d([0, 0, 1, 1, 2, 3, 5][i % 7]), pickup_window: pick(['8:00 AM - 10:00 AM', '10:00 AM - 12:00 PM', '2:00 PM - 4:00 PM', '4:00 PM - 6:00 PM']),
          valet_id: pick(repIds), notes: pick(['Gate code 2468', 'Homeowner home after 4', 'Dog in backyard', 'Ladder access on the side', null]) }); break;
        case 'inspected': Object.assign(j, { task_status: 'INSPECTED', paperwork_status: 'NEEDS CLAIM FILED', notes: 'Hail hits on every slope, 3 creased shingles on the west side. Gutters dented.' }); break;
        case 'contract': Object.assign(j, { task_status: 'CONTRACT SIGNED', contract_signed: d(-between(1, 6)), paperwork_status: 'NEEDS ADJUSTER MEETING SCHEDULED' }); break;
        case 'adjuster': Object.assign(j, adj(), { task_status: 'ADJUSTER MEETING', contract_signed: d(-between(8, 14)), scheduled_date: d(between(1, 6)), paperwork_status: 'ADJUSTER MEETING SCHEDULED',
          valet_id: pick(repIds) }); break;
        case 'waiting_ins': Object.assign(j, adj(), { task_status: 'WAITING ON INSURANCE', contract_signed: d(-between(10, 18)),
          paperwork_status: pick(['WAITING ON INS ESTIMATE', 'INS ESTIMATE NEEDS REVIEW', 'NEEDS SUPPLEMENT SENT', 'SUPPLEMENT SENT']),
          insurance_notes: pick(['Adjuster approved full roof, gutters not included yet', 'Desk review — photos sent', 'Supplement for drip edge and ice & water sent', null]) }); break;
        case 'ready': Object.assign(j, adj(), insured, { task_status: 'READY TO BUILD', contract_signed: d(-between(14, 20)), paperwork_status: 'NEEDS ACV CHECK', status: 'in_shop' }); break;
        case 'materials': Object.assign(j, adj(), insured, { task_status: 'MATERIALS ORDERED', contract_signed: d(-20), paperwork_status: 'MORTGAGE CHECK NEEDS ENDORSED', status: 'in_shop',
          tech: pick(LISTS.tech), build_date: d(between(3, 8)), permit_no: 'BP' + between(240000, 249999) }); break;
        case 'build_sched': Object.assign(j, adj(), insured, { task_status: 'BUILD SCHEDULED', contract_signed: d(-22), status: 'in_shop', tech: pick(LISTS.tech), assistant: pick(LISTS.assistant),
          build_date: d(between(1, 5)), permit_no: 'BP' + between(240000, 249999) }); break;
        case 'building': Object.assign(j, adj(), insured, { task_status: 'BUILD STARTED', contract_signed: d(-25), status: 'in_shop', tech: pick(LISTS.tech), assistant: pick(LISTS.assistant),
          build_date: d(0), started: d(0), permit_no: 'BP' + between(240000, 249999) }); break;
        case 'final': Object.assign(j, adj(), insured, built(1), { task_status: 'FINAL INSPECTION', status: 'in_shop', completed: null, rtd: null }); break;
        case 'complete_dep': Object.assign(j, adj(), insured, built(between(2, 9)), { task_status: 'COMPLETE', status: 'completed',
          paperwork_status: pick(['NEEDS COC SENT', 'WAITING ON DEPRECIATION CHECK']), payment_status: 'Waiting on depreciation' }); break;
        case 'complete_paid': Object.assign(j, adj(), insured, built(between(10, 20)), { task_status: 'COMPLETE', status: 'completed', paperwork_status: 'PAPERWORK COMPLETE',
          payment_status: 'Paid in full', coc_sent: d(-between(8, 15)), checks_received: d(-between(1, 7)) }); break;
        case 'history': Object.assign(j, adj(), insured, built(ago), { task_status: 'COMPLETE', status: 'completed', paperwork_status: 'PAPERWORK COMPLETE', payment_status: 'Paid in full',
          coc_sent: d(-ago + 3), checks_received: d(-ago + 12), gone: d(-ago + 14) }); break;
        case 'denied': Object.assign(j, adj(), { task_status: 'CLAIM DENIED', status: 'canceled', dnp: 'Yes', insurance_notes: 'Adjuster found wear and tear, no hail. Homeowner declined appraisal.' }); break;
        case 'retail': Object.assign(j, { job_type: 'RETAIL', insurance: null, claim_number: null, policy_no: null, dol: null, deductible: null, task_status: pick(['CONTRACT SIGNED', 'BUILD SCHEDULED', 'COMPLETE']),
          amount_approved: String(round(squares * PRICE_PER_SQ[roof], 50)), estimate_total: String(round(squares * PRICE_PER_SQ[roof], 50)), contract_signed: d(-between(3, 20)),
          notes: 'Cash job — 50% deposit, balance on completion', status: 'in_shop' }); break;
        case 'repair': Object.assign(j, { job_type: 'REPAIR', insurance: null, claim_number: null, policy_no: null, dol: null, deductible: null, roof_squares: null, task_status: pick(['INSPECTED', 'BUILD SCHEDULED', 'COMPLETE']),
          amount_approved: String(between(4, 18) * 50), notes: pick(['Leak around the chimney flashing', 'Replace 6 missing shingles after wind', 'Pipe boot leaking over the kitchen']), status: 'in_shop' }); break;
      }
      const cols = Object.keys(j).filter(k => j[k] !== undefined);
      const id = track('jobs', db.prepare(`INSERT INTO jobs (${cols.join(',')}, created_by) VALUES (${cols.map(() => '?').join(',')}, ?)`).run(...cols.map(k => j[k] ?? null), me.id).lastInsertRowid);
      jobs.push({ id, stage, j, rep });

      // checks received (ACV, depreciation) and job costs on built jobs
      const pay = (date, kind, amount, payer, note) => track('job_payments', db.prepare('INSERT INTO job_payments (job_id, date, kind, amount, payer, ref, note, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, date, kind, amount, payer, 'CK ' + between(10000, 99999), note, 'Sample data').lastInsertRowid);
      const cost = (date, category, amount, vendor, note) => track('job_costs', db.prepare('INSERT INTO job_costs (job_id, date, category, amount, vendor, note, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, date, category, amount, vendor, note, me.id, 'Sample data').lastInsertRowid);
      if (['materials', 'build_sched', 'building', 'final', 'complete_dep', 'complete_paid', 'history'].includes(stage)) pay(d(-(ago || 10)), 'initial', acv, insurer + (j.mortgage_company ? ' / ' + j.mortgage_company : ''), 'ACV check');
      if (['complete_paid', 'history'].includes(stage)) pay(d(-(ago ? ago - 12 : between(1, 7))), 'supplement', dep, insurer, 'Depreciation released');
      if (['building', 'final', 'complete_dep', 'complete_paid', 'history'].includes(stage)) {
        const when = d(-(ago || 3));
        cost(when, 'parts', round(Number(squares) * between(150, 190), 1), pick(['ABC Supply Co.', 'SRS Distribution', 'Beacon Roofing Supply']), `${squares} sq ${roof}, underlayment, drip edge, vents`);
        cost(when, 'sublet', round(Number(squares) * between(70, 95), 1), j.tech || pick(LISTS.tech), 'Tear-off and install');
        cost(when, 'detail', 425, 'Lone Star Dumpsters', '20-yard dumpster');
        if (rnd() < 0.7) cost(when, 'tow', 185, 'City of Plano Building Inspections', 'Re-roof permit');
      }
    });

    // ---- door knocks on the canvassing map ----
    const STATUS_MIX = [['not_home', 0.3], ['scouted', 0.12], ['good_damage', 0.1], ['heavy_damage', 0.05], ['come_back', 0.1], ['interested', 0.06], ['appointment', 0.04],
      ['not_interested', 0.11], ['repaired', 0.04], ['too_old', 0.03], ['knocked_multi', 0.03], ['do_not_knock', 0.02]];
    const pickStatus = () => { let r = rnd(); for (const [v, w] of STATUS_MIX) { if ((r -= w) <= 0) return v; } return 'not_home'; };
    const insDoor = db.prepare(`INSERT INTO canvass_doors (lat, lng, address, city, st, zip, status, homeowner_name, homeowner_phone, follow_up_date, notes, rep_id, rep_name, first_rep_id,
      territory_id, job_id, signed_at, signed_day, knocks, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insVisit = db.prepare('INSERT INTO canvass_visits (door_id, rep_id, rep_name, status, note, lat, lng, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const door = (lat, lng, status, extra = {}) => {
      const repName = extra.rep || pick(PEOPLE.reps)[0], repId = users[repName], daysAgo = extra.daysAgo ?? between(0, 20);
      const at = new Date(Date.now() - daysAgo * 86400000 - between(0, 8) * 3600000).toISOString();
      const id = track('canvass_doors', insDoor.run(lat, lng, extra.address || `${between(1, 89) * 100 + between(0, 99)} ${pick(STREETS_EW)}`, extra.city || 'Plano', 'TX', extra.zip || '75024', status,
        extra.name || null, extra.phone || null, ['come_back', 'interested', 'appointment', 'knocked_multi'].includes(status) ? d(between(1, 7)) : null,
        extra.note || null, repId, repName, repId, terr, extra.jobId || null, status === 'signed' ? at : null, status === 'signed' ? at.slice(0, 10) : null,
        /scouted|damage/.test(status) ? 0 : between(1, 3), at, at).lastInsertRowid);
      track('canvass_visits', insVisit.run(id, repId, repName, status, extra.note || null, lat, lng, at.slice(0, 10), at).lastInsertRowid);
    };
    // houses along the streets: rows of doors about 30 m apart
    for (let s = 0; s < 14; s++) {
      const lat0 = cl - 0.026 + s * 0.004, lng0 = cg - 0.034 + (s % 3) * 0.002;
      for (let k = 0; k < 18; k++) {
        if (rnd() < 0.25) continue;
        const lat = lat0 + (k % 2 ? 0.00018 : -0.00018), lng = lng0 + k * 0.0032 + rnd() * 0.0004;
        const st = pickStatus();
        door(lat, lng, st, { address: `${4100 + s * 100 + k * 4} ${STREETS_EW[s % STREETS_EW.length]}`,
          name: ['come_back', 'interested', 'appointment', 'not_interested'].includes(st) ? `${pick(FIRST)} ${pick(LAST)}` : null,
          note: st === 'interested' ? pick(['Saw shingles in the yard after the storm', 'Wants an inspection Saturday', 'Has a leak in the garage']) : st === 'come_back' ? 'Talk to the husband after 5' : null });
      }
    }
    // the signed-up customers are doors too (green $ on the map)
    jobs.filter(x => x.stage !== 'history' && x.stage !== 'lead' && x.j.job_type === 'INSURANCE').forEach((x, k) => {
      const lat = cl - 0.024 + (k % 9) * 0.0055 + rnd() * 0.001, lng = cg - 0.03 + Math.floor(k / 9) * 0.0105 + rnd() * 0.002;
      door(lat, lng, 'signed', { rep: x.rep, jobId: x.id, address: x.j.address, city: x.j.city, zip: x.j.zip, name: x.j.customer_name, phone: x.j.customer_phone, daysAgo: between(1, 22) });
    });

    // ---- a few conversations ----
    const [derek, rachel] = repIds, megan = users['Megan Price'], tom = users['Tom Becker'];
    const addMsg = (key, jobId, a, b, from, name, body, minsAgo) => track('messages', db.prepare(
      'INSERT INTO messages (thread_key, job_id, dm_a, dm_b, sender_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(key, jobId, a, b, from, name, body, new Date(Date.now() - minsAgo * 60000).toISOString()).lastInsertRowid);
    const byStage = s => jobs.find(x => x.stage === s);
    const a1 = byStage('adjuster'), w1 = byStage('waiting_ins'), b1 = byStage('building');
    [[megan, 'Megan Price', `${a1.j.first_name}'s adjuster meeting is set. Can you be there with the ladder and the photos?`, 180],
      [derek, 'Derek Hall', 'Yes, I will meet them there 15 min early.', 170]].forEach(([u, n, b, m]) => addMsg('job:' + a1.id, a1.id, null, null, u, n, b, m));
    [[tom, 'Tom Becker', `Insurance estimate for ${w1.j.last_name} came in — no drip edge, no ice & water, no O&P. Sending a supplement today.`, 1500],
      [megan, 'Megan Price', 'Add the 2nd layer tear-off too, Rachel noted it on the inspection.', 1420]].forEach(([u, n, b, m]) => addMsg('job:' + w1.id, w1.id, null, null, u, n, b, m));
    [[megan, 'Megan Price', `${b1.j.tech} started ${b1.j.last_name} this morning. Dumpster dropped at 7.`, 240]].forEach(([u, n, b, m]) => addMsg('job:' + b1.id, b1.id, null, null, u, n, b, m));
    const dk = `dm:${Math.min(derek, rachel)}-${Math.max(derek, rachel)}`;
    [[derek, 'Derek Hall', 'I hit Spring Creek this morning — lots of tarps on the north side.', 60], [rachel, 'Rachel Kim', 'Nice. I will take Shady Brook after lunch.', 55]]
      .forEach(([u, n, b, m]) => addMsg(dk, null, Math.min(derek, rachel), Math.max(derek, rachel), u, n, b, m));

    db.exec('COMMIT');
    const doors = db.prepare("SELECT COUNT(*) AS c FROM sample_rows WHERE tbl = 'canvass_doors'").get().c;
    return { jobs: jobs.length, doors, people: Object.keys(users).length, firstJob: startNo, lastJob: startNo + jobs.length - 1 };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function remove() {
  const order = ['messages', 'canvass_visits', 'canvass_doors', 'canvass_territories', 'job_payments', 'job_costs', 'records', 'vehicle_stages', 'jobs', 'vehicles', 'vendors', 'lists', 'users'];
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const tbl of order) {
      const ids = db.prepare('SELECT row_id FROM sample_rows WHERE tbl = ?').all(tbl).map(r => r.row_id);
      for (const id of ids) {
        if (tbl === 'users') { db.prepare('UPDATE jobs SET valet_id = NULL WHERE valet_id = ?').run(id); db.prepare('DELETE FROM message_reads WHERE user_id = ?').run(id); }
        if (tbl === 'vehicles') db.prepare('UPDATE jobs SET rental_vehicle_id = NULL WHERE rental_vehicle_id = ?').run(id);
        if (tbl === 'canvass_territories') db.prepare('UPDATE canvass_doors SET territory_id = NULL WHERE territory_id = ?').run(id);
        db.exec('SAVEPOINT one');
        try { n += db.prepare(`DELETE FROM ${tbl} WHERE id = ?`).run(id).changes; db.exec('RELEASE one'); }
        catch { // still referenced by something real: hide it instead
          db.exec('ROLLBACK TO one'); db.exec('RELEASE one');
          if (tbl === 'users') db.prepare("UPDATE users SET active = 0, username = username || '.removed' || id WHERE id = ?").run(id);
          if (tbl === 'vehicles') db.prepare("UPDATE vehicles SET status = 'retired' WHERE id = ?").run(id);
          if (tbl === 'vendors') db.prepare('UPDATE vendors SET active = 0 WHERE id = ?').run(id);
          if (tbl === 'canvass_territories') db.prepare('UPDATE canvass_territories SET active = 0 WHERE id = ?').run(id);
        }
      }
    }
    db.exec("DELETE FROM sample_rows");
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}

const sampleJobIds = () => db.prepare("SELECT row_id FROM sample_rows WHERE tbl = 'jobs'").all().map(r => r.row_id);
module.exports = { load, remove, loaded: () => loaded() > 0, sampleJobIds };
