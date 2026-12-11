// Sample data so a new owner can see the console "full". Every row it creates is recorded in sample_rows,
// so "Remove sample data" deletes exactly those rows and nothing that was entered for real.
const crypto = require('node:crypto');
const { db } = require('./db');
const { today, addDays } = require('./logic');
const { hashPassword } = require('./auth');

db.exec(`CREATE TABLE IF NOT EXISTS sample_rows (tbl TEXT NOT NULL, row_id INTEGER NOT NULL)`);
const track = (tbl, id) => { db.prepare('INSERT INTO sample_rows (tbl, row_id) VALUES (?, ?)').run(tbl, Number(id)); return Number(id); };
const loaded = () => db.prepare("SELECT COUNT(*) AS c FROM sample_rows WHERE tbl = 'jobs'").get().c;

// Small repeatable random generator so the sample looks the same every time
let seed = 20261111;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = a => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const FIRST = ['James', 'Maria', 'Robert', 'Jennifer', 'Michael', 'Linda', 'David', 'Patricia', 'Carlos', 'Susan', 'Daniel', 'Karen', 'Jose', 'Nancy', 'Mark', 'Lisa', 'Steven', 'Sandra',
  'Kevin', 'Ashley', 'Brian', 'Kimberly', 'Luis', 'Donna', 'Jason', 'Michelle', 'Eric', 'Amanda', 'Ryan', 'Melissa', 'Gary', 'Stephanie', 'Juan', 'Rebecca', 'Tyler', 'Laura', 'Aaron', 'Heather', 'Victor', 'Angela'];
const LAST = ['Anderson', 'Martinez', 'Thompson', 'Garcia', 'Robinson', 'Clark', 'Rodriguez', 'Lewis', 'Walker', 'Hernandez', 'Young', 'Allen', 'King', 'Wright', 'Lopez', 'Hill', 'Scott', 'Green',
  'Adams', 'Baker', 'Gonzalez', 'Nelson', 'Carter', 'Mitchell', 'Perez', 'Roberts', 'Turner', 'Phillips', 'Campbell', 'Parker', 'Evans', 'Edwards', 'Collins', 'Stewart', 'Sanchez', 'Morris', 'Rogers', 'Reed', 'Cook', 'Morgan'];
const STREETS = ['E Baseline Rd', 'W Elliot Rd', 'S Gilbert Rd', 'N Power Rd', 'E Guadalupe Rd', 'W Ray Rd', 'S Val Vista Dr', 'E Warner Rd', 'N Higley Rd', 'E Southern Ave', 'S Alma School Rd', 'E Queen Creek Rd', 'W Chandler Blvd', 'N Ellsworth Rd'];
const CITIES = [['Mesa', '85204'], ['Mesa', '85212'], ['Gilbert', '85234'], ['Gilbert', '85296'], ['Chandler', '85224'], ['Chandler', '85249'], ['Tempe', '85283'], ['Queen Creek', '85142'], ['Scottsdale', '85257'], ['Phoenix', '85044']];
const CARS = [['2021', 'Toyota', 'Camry', 'White'], ['2019', 'Honda', 'Accord', 'Silver'], ['2022', 'Ford', 'F-150', 'Black'], ['2020', 'Chevrolet', 'Silverado', 'Gray'], ['2023', 'Tesla', 'Model Y', 'White'],
  ['2018', 'Nissan', 'Rogue', 'Blue'], ['2022', 'Jeep', 'Grand Cherokee', 'Black'], ['2021', 'Hyundai', 'Tucson', 'Red'], ['2020', 'Toyota', 'Tacoma', 'Silver'], ['2019', 'Subaru', 'Outback', 'Green'],
  ['2023', 'Kia', 'Telluride', 'Gray'], ['2017', 'Honda', 'CR-V', 'White'], ['2022', 'Ram', '1500', 'Red'], ['2021', 'Lexus', 'RX 350', 'Black'], ['2020', 'Mazda', 'CX-5', 'Blue'], ['2024', 'Toyota', 'RAV4', 'Silver']];
const VIN_CH = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
const vin = () => Array.from({ length: 17 }, () => VIN_CH[Math.floor(rnd() * VIN_CH.length)]).join('');
const plate = () => Array.from({ length: 3 }, () => 'ABCDEFGHJKLMNPRSTUVWXYZ'[between(0, 22)]).join('') + between(1000, 9999);

const STAFF = { valets: [['Marcus Reed', '602-555-0141'], ['Tony Alvarez', '480-555-0177'], ['Brian Cole', '480-555-0123'], ['Jesse Nguyen', '602-555-0168']],
  office: [['Derek Hall', 'office'], ['Rachel Kim', 'office']] };
const LISTS = {
  salesperson: ['Derek Hall', 'Rachel Kim', 'Chris Long'],
  tech: ['Vlad Petrov', 'Sergio Marquez', 'Andy Kowalski'],
  assistant: ['Kyle Brooks', 'Omar Sayed'],
  scoped_by: ['Derek Hall', 'Chris Long'],
  payment_status: ['Waiting on insurance', 'Deductible owed', 'Partial payment', 'Paid in full'],
};

function load(me) {
  if (loaded()) throw new Error('Sample data is already loaded.');
  const t = today(), d = n => addDays(t, n);
  db.exec('BEGIN');
  try {
    // ---- people (they can't log in: random passwords) ----
    const users = {};
    const addUser = (name, role, phone) => {
      let base = 'sample.' + name.split(' ')[0].toLowerCase(), u = base, k = 1;
      while (db.prepare('SELECT 1 FROM users WHERE username = ?').get(u)) u = base + ++k;
      users[name] = track('users', db.prepare('INSERT INTO users (name, username, phone, role, password_hash) VALUES (?, ?, ?, ?, ?)')
        .run(name, u, phone || null, role, hashPassword(crypto.randomBytes(18).toString('hex'))).lastInsertRowid);
    };
    STAFF.valets.forEach(([n, p]) => addUser(n, 'valet', p));
    STAFF.office.forEach(([n]) => addUser(n, 'office'));
    const valetIds = STAFF.valets.map(([n]) => users[n]);

    // ---- dropdown list entries ----
    for (const [key, vals] of Object.entries(LISTS)) {
      const have = new Set(db.prepare('SELECT value FROM lists WHERE list_key = ?').all(key).map(r => r.value.toLowerCase()));
      let sort = (db.prepare('SELECT MAX(sort) AS m FROM lists WHERE list_key = ?').get(key).m ?? -1) + 1;
      for (const v of vals) if (!have.has(v.toLowerCase())) track('lists', db.prepare('INSERT INTO lists (list_key, value, sort) VALUES (?, ?, ?)').run(key, v, sort++).lastInsertRowid);
    }

    // ---- rental fleet ----
    const fleet = [
      ['S-101', 2022, 'Toyota', 'Camry', 'White', 'at_customer', 41200, 4200], ['S-102', 2021, 'Nissan', 'Altima', 'Silver', 'at_customer', 63800, 5800],
      ['S-103', 2023, 'Chevrolet', 'Malibu', 'Black', 'at_customer', 22100, 1900], ['S-104', 2020, 'Hyundai', 'Sonata', 'Blue', 'detailed', 71500, 9100],
      ['S-105', 2022, 'Kia', 'K5', 'Gray', 'assigned', 33900, 2600], ['S-106', 2019, 'Ford', 'Fusion', 'White', 'dirty', 98400, 12900],
      ['S-107', 2021, 'Toyota', 'Corolla', 'Red', 'at_customer', 52700, 3700], ['S-108', 2018, 'Chevrolet', 'Impala', 'Silver', 'oos', 121300, 16800],
    ];
    const vCols = ['unit', 'year', 'make', 'model', 'color', 'plate', 'vin', 'status', 'acquired_date', 'acquired_price', 'acquired_mileage', 'current_mileage', 'oil_interval_miles', 'oil_interval_days',
      'last_oil_date', 'last_oil_mileage', 'registration_due', 'insurance_due', 'insurance_company', 'insurance_policy', 'stage', 'stage_note', 'stage_at'];
    const insV = db.prepare(`INSERT INTO vehicles (${vCols.join(',')}) VALUES (${vCols.map(() => '?').join(',')})`);
    const insR = db.prepare('INSERT INTO records (vehicle_id, date, category, description, mileage, cost, vendor) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const cars = {};
    fleet.forEach(([unit, year, make, model, color, stage, miles, spent], k) => {
      const oilMiles = miles - between(800, 5600);
      const row = { unit, year, make, model, color, plate: plate(), vin: vin(), status: 'active', acquired_date: d(-between(200, 1100)), acquired_price: between(14, 26) * 1000,
        acquired_mileage: Math.max(5000, miles - between(20000, 60000)), current_mileage: miles, oil_interval_miles: 5000, oil_interval_days: 180,
        last_oil_date: d(-between(20, 170)), last_oil_mileage: oilMiles, registration_due: d([12, 45, -4, 160, 90, 200, 30, 75][k]), insurance_due: d([140, 25, 140, 140, 60, 140, 140, 8][k]),
        insurance_company: 'Progressive Commercial', insurance_policy: 'PC-' + between(50000, 59999), stage,
        stage_note: stage === 'oos' ? 'Transmission slipping - at Precision Auto' : null, stage_at: new Date(Date.now() - between(1, 5) * 86400000).toISOString() };
      const id = cars[unit] = track('vehicles', insV.run(...vCols.map(c => row[c] ?? null)).lastInsertRowid);
      track('vehicle_stages', db.prepare('INSERT INTO vehicle_stages (vehicle_id, stage, note, user_name, created_at) VALUES (?, ?, ?, ?, ?)').run(id, stage, row.stage_note, 'Sample data', row.stage_at).lastInsertRowid);
      let left = spent;
      const recs = [['oil_change', 'Synthetic oil + filter', 75, 'Jiffy Lube'], ['tires', 'Set of 4', 680, 'Discount Tire'], ['brakes', 'Front pads & rotors', 520, 'Precision Auto'],
        ['repair', 'Mechanical repair', 1400, 'Precision Auto'], ['cleaning', 'Full detail', 120, null], ['damage', 'Bumper / body work', 950, null], ['registration', 'Annual registration', 290, 'AZ MVD']];
      for (let i = 0; left > 60 && i < 9; i++) {
        const [cat, desc, base] = recs[i % recs.length], cost = Math.min(left, Math.round(base * (0.8 + rnd() * 0.5)));
        track('records', insR.run(id, d(-between(10, 600)), cat, desc, Math.max(row.acquired_mileage, miles - between(0, 30000)), cost, recs[i % recs.length][3]).lastInsertRowid);
        left -= cost;
      }
    });

    // ---- a few cars already moved to the sales fleet ----
    [['S-090', 2019, 'Toyota', 'Camry', 'Silver', 84200, 15500, 'for_sale', 13900, 9, null, null, 'One owner fleet car, every oil change on record. Cold A/C, new tires last spring.'],
      ['S-091', 2020, 'Honda', 'Civic', 'Blue', 61300, 14200, 'pending', 14500, 16, null, null, 'Clean title, non-smoker, backup camera, Apple CarPlay.'],
      ['S-088', 2018, 'Ford', 'Escape', 'White', 97600, 12800, 'sold', 9800, 40, 11500, 'Mike Delgado', 'All-wheel drive, roof rails, clean title.']]
      .forEach(([unit, year, make, model, color, miles, paid, status, asking, daysIn, sold, buyer, desc]) => {
        const moved = new Date(Date.now() - daysIn * 86400000).toISOString();
        const id = cars[unit] = track('vehicles', db.prepare(`INSERT INTO vehicles (unit, year, make, model, color, plate, vin, status, acquired_date, acquired_price, acquired_mileage, current_mileage,
            retired_date, stage, stage_at, sale_status, asking_price, sale_description, title_status, sale_condition, moved_to_sales_at, sold_price, sold_date, buyer_name)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'retired', ?, ?, ?, ?, ?, 'detailed', ?, ?, ?, ?, 'Clean', 'Good', ?, ?, ?, ?)`)
          .run(unit, year, make, model, color, plate(), vin(), d(-between(700, 1000)), paid, miles - 50000, miles, moved.slice(0, 10), moved, status, asking, desc, moved,
            sold || null, sold ? d(-between(3, 10)) : null, buyer).lastInsertRowid);
        for (const [cat, desc2, cost] of [['oil_change', 'Synthetic oil + filter', 79], ['tires', 'Set of 4', 640], ['brakes', 'Front pads & rotors', 480]])
          track('records', insR.run(id, d(-between(60, 500)), cat, desc2, miles - between(2000, 20000), cost, null).lastInsertRowid);
      });

    // ---- customer jobs ----
    const insurers = db.prepare("SELECT name FROM vendors WHERE type = 'insurance' AND active = 1").all().map(r => r.name);
    const ins = insurers.length ? insurers : ['State Farm', 'Allstate', 'USAA', 'Farmers', 'Progressive', 'GEICO'];
    const windows = db.prepare("SELECT value FROM lists WHERE list_key = 'pickup_window' ORDER BY sort").all().map(r => r.value);
    const deductibles = ['$500', '$1,000', '$500', '$250', '$1,000', '$1,500', '$0', '$2,500'];
    const startNo = Math.max(5781, (db.prepare("SELECT MAX(CAST(job_no AS INTEGER)) AS m FROM jobs WHERE job_no GLOB '[0-9]*'").get().m || 0) + 1);
    const inShopTasks = ['NEEDS TO BE SCOPED', 'SCOPE COMPLETED WAITING ON ESTIMATE TO BE TYPED IN CCC', 'INSURANCE ESTIMATE NEEDS REVIEWED', 'NEEDS ADJ CONTACT',
      'SUPPLEMENT SUBMITTED', 'PARTS SUPP', 'APPROVED', 'ASSIGNED TO TECH', 'ASSIGNED TO TECH', 'BODY SHOP', 'DENTS HAVE BEEN REPAIRED AND R&I IS DONE JUST WAITING ON PARTS', 'TRIM-OUT', 'WASH/INSPECT'];
    const atCustomer = ['S-101', 'S-102', 'S-103', 'S-107'];
    const plan = [];
    for (let i = 0; i < 9; i++) plan.push('pickup');       // scheduled pickups this week and next
    for (let i = 0; i < 24; i++) plan.push('shop');        // cars being worked on
    for (let i = 0; i < 6; i++) plan.push('rtd');          // ready to deliver
    for (let i = 0; i < 8; i++) plan.push('done');         // delivered / paid
    for (let i = 0; i < 45; i++) plan.push('history');     // older finished jobs (rental income history)
    plan.push('dnp', 'dnp', 'canceled');
    // job numbers go up with time: oldest finished jobs get the lowest numbers, this week's pickups the highest
    const ORDER = ['history', 'dnp', 'canceled', 'done', 'rtd', 'shop', 'pickup'];
    const rank = plan.map((k, i) => i).sort((a, b) => ORDER.indexOf(plan[a]) - ORDER.indexOf(plan[b]) || a - b);
    const jobNo = {}; rank.forEach((i, r) => { jobNo[i] = startNo + r; });
    const usedNames = new Set();
    let histN = 0;
    const jobIds = [];
    plan.forEach((kind, i) => {
      let first, last; do { first = pick(FIRST); last = pick(LAST); } while (usedNames.has(first + last)); usedNames.add(first + last);
      const [city, zip] = pick(CITIES), [yr, make, model, color] = pick(CARS), insurer = pick(ins);
      const storm = i % 3 === 0 ? d(-52) : d(-19);
      const j = {
        job_no: String(jobNo[i]), first_name: first, last_name: last, customer_name: `${first} ${last}`,
        customer_phone: `${pick(['480', '602', '623'])}-555-${String(between(100, 9999)).padStart(4, '0')}`, customer_email: `${first}.${last}${between(1, 99)}@example.com`.toLowerCase(),
        address: `${between(100, 9899)} ${pick(STREETS)}`, city, st: 'AZ', zip,
        vehicle: `${yr} ${color} ${make} ${model}`.toUpperCase(), cust_year: Number(yr), cust_make: make, cust_model: model, cust_color: color, cust_plate: plate(), cust_vin: vin(),
        salesperson: pick(LISTS.salesperson), deductible: pick(deductibles), insurance: insurer, policy_no: `${insurer.replace(/[^A-Z]/g, '').slice(0, 2) || 'PL'}-${between(1000000, 9999999)}`,
        claim_number: `${between(10, 99)}-${between(1000, 9999)}-${pick(['A', 'B', 'K', 'R'])}${between(10, 99)}`, dol: storm, rental_coverage: rnd() < 0.7 ? 'Yes' : 'No',
        adj_name: `${pick(FIRST)} ${pick(LAST)}`, adj_phone: `800-555-${String(between(1000, 9999))}`, status: 'scheduled', task_status: 'VEHICLE NOT AT SHOP',
      };
      j.adj_email = `${j.adj_name.split(' ')[0].toLowerCase()}.claims@example.com`;
      if (kind === 'pickup') {
        const day = [0, 0, 1, 1, 2, 3, 3, 5, 7][i];
        Object.assign(j, { scheduled_date: d(day), pickup_window: windows[(i * 3 + 1) % windows.length] || null, valet_id: i === 7 ? null : valetIds[i % valetIds.length],
          notes: pick(['Gate code 2468', 'Customer works from home - call when 10 min out', 'Keys with neighbor at #' + between(100, 999), 'Dog in backyard', '', '']) || null });
        if (i < 2) j.rental_vehicle_id = cars[i === 0 ? 'S-105' : 'S-104'];
      } else {
        const inDays = kind === 'shop' ? between(2, 30) : between(25, 50);
        Object.assign(j, { date_in: d(-inDays), status: 'in_shop', valet_id: pick(valetIds), adjuster_visit: rnd() < 0.6 ? '1ST' : '2ND', scoped_by: pick(LISTS.scoped_by),
          estimate_total: between(28, 140) * 100 + between(0, 99), ro_number: 'RO-' + (31000 + i), scheduled_date: d(-inDays), pickup_window: windows[between(0, windows.length - 1)] || null });
        if (kind === 'shop') {
          j.task_status = inShopTasks[i % inShopTasks.length];
          if (/TECH|BODY|DENTS|TRIM|WASH|APPROVED|PARTS/.test(j.task_status)) { j.tech = pick(LISTS.tech); j.assistant = pick(LISTS.assistant); }
          if (j.task_status === 'TRIM-OUT' || j.task_status === 'WASH/INSPECT') j.trim_out = d(-1);
          j.payment_status = 'Waiting on insurance';
          const car = atCustomer[(i - 9) % 8];
          if (car && (i - 9) < 4) { j.rental_vehicle_id = cars[car]; j.status = 'out'; j.return_date = d(between(3, 12)); j.rental_rate = 45; j.rental_days_billed = inDays; }
          j.insurance_notes = pick(['Adjuster approved R&I on headliner', 'Waiting on supplement approval', 'Desk review - photos sent', null, null]);
        } else if (kind === 'rtd') {
          Object.assign(j, { task_status: 'READY TO DELIVER', tech: pick(LISTS.tech), assistant: pick(LISTS.assistant), completed: d(-between(1, 4)), trim_out: d(-between(2, 5)),
            wash_inspect: d(-1), rtd: d(0), payment_status: pick(['Deductible owed', 'Partial payment']), delivery_notes: pick(['Customer prefers afternoon', 'Deliver to work address', null]) });
          if (i === 33) { j.rental_vehicle_id = cars['S-107']; j.status = 'out'; }
        } else if (kind === 'done' || kind === 'history') {
          const h = kind === 'history' ? histN++ : -1;
          const gone = kind === 'history' ? 40 + (44 - h) * 14 + between(0, 9) : between(1, 18);
          j.date_in = d(-gone - between(14, 30)); j.scheduled_date = j.date_in;
          const histCars = ['S-090', 'S-091', 'S-088', 'S-101', 'S-102', 'S-103', 'S-104', 'S-105', 'S-106', 'S-107', 'S-108'];
          const days = between(9, 30), rate = pick([40, 45, 45, 50]);
          const carUnit = h >= 0 && h < 30 ? histCars[h % 3] : histCars[3 + (i % 8)]; // the 3 sales cars get most of the history
          Object.assign(j, { rental_vehicle_id: cars[carUnit], rental_days_billed: days, rental_rate: rate });
          if (kind === 'history' || rnd() < 0.6) { j.rental_paid = days * rate; j.rental_payment_date = true; }
          Object.assign(j, { task_status: pick(['DELIVERED', 'DELIVERED', 'INVOICE NEEDED / DELIVERED']), status: 'completed', tech: pick(LISTS.tech), assistant: pick(LISTS.assistant),
            completed: d(-gone - 4), trim_out: d(-gone - 5), wash_inspect: d(-gone - 2), rtd: d(-gone - 1), gone: d(-gone), checks_received: rnd() < 0.7 ? d(-gone + 2) : null,
            payment_status: 'Paid in full', rental_payment: j.rental_payment_date ? d(-gone + 3) : null });
          delete j.rental_payment_date;
          if (gone < 0) j.checks_received = null;
        } else if (kind === 'dnp') {
          Object.assign(j, { task_status: 'DO NOT PASS', dnp: 'Yes', status: 'completed', insurance_notes: 'Total loss - customer declined repair' });
        } else if (kind === 'canceled') {
          Object.assign(j, { status: 'canceled', task_status: 'REJECTED/DISQUALIFIED', date_in: null, scheduled_date: null, pickup_window: null, insurance_notes: 'Claim denied - prior damage' });
        }
      }
      // demo statuses are written the old way; once CAR STATUS + PAPERWORK STATUS are split, convert them
      if (db.prepare("SELECT value FROM settings WHERE key = 'status_split_done'").get()?.value === '1') {
        const r = require('./grid').splitStatus(j); j.task_status = r.car || null; j.paperwork_status = r.paperwork || null;
      }
      const cols = Object.keys(j).filter(k => j[k] !== undefined);
      const id = track('jobs', db.prepare(`INSERT INTO jobs (${cols.join(',')}, created_by) VALUES (${cols.map(() => '?').join(',')}, ?)`).run(...cols.map(k => j[k] ?? null), me.id).lastInsertRowid);
      jobIds.push({ id, kind, j });
    });

    // ---- a few conversations ----
    const [marcus, tony] = valetIds, derek = users['Derek Hall'], rachel = users['Rachel Kim'];
    const addMsg = (key, jobId, a, b, from, name, body, minsAgo) => track('messages', db.prepare(
      'INSERT INTO messages (thread_key, job_id, dm_a, dm_b, sender_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(key, jobId, a, b, from, name, body, new Date(Date.now() - minsAgo * 60000).toISOString()).lastInsertRowid);
    const p0 = jobIds[0], p2 = jobIds[2], s1 = jobIds[12];
    [[derek, 'Derek Hall', `Customer ${p0.j.first_name} asked if you can come closer to the start of the window. She leaves at 11.`, 95],
      [marcus, 'Marcus Reed', 'Got it, I will be there first thing.', 90], [derek, 'Derek Hall', 'Thanks! Rental is S-105, it is detailed and ready.', 88]]
      .forEach(([u, n, b, m]) => addMsg('job:' + p0.id, p0.id, null, null, u, n, b, m));
    [[rachel, 'Rachel Kim', 'Heads up, customer said the side gate is locked. Code is 2468.', 300], [tony, 'Tony Alvarez', 'Thanks Rachel 👍', 290]]
      .forEach(([u, n, b, m]) => addMsg('job:' + p2.id, p2.id, null, null, u, n, b, m));
    [[derek, 'Derek Hall', `Adjuster for ${s1.j.last_name} wants new photos of the roof rails before approving the supplement.`, 1440], [rachel, 'Rachel Kim', 'Sent them over this morning.', 1300]]
      .forEach(([u, n, b, m]) => addMsg('job:' + s1.id, s1.id, null, null, u, n, b, m));
    const dk = `dm:${Math.min(derek, rachel)}-${Math.max(derek, rachel)}`;
    [[derek, 'Derek Hall', 'Do we have a rental for the Thursday pickups yet?', 60], [rachel, 'Rachel Kim', 'S-104 is detailed. S-106 needs a wash first.', 55]]
      .forEach(([u, n, b, m]) => addMsg(dk, null, Math.min(derek, rachel), Math.max(derek, rachel), u, n, b, m));
    db.exec('COMMIT');
    return { jobs: jobIds.length, vehicles: fleet.length, people: Object.keys(users).length, firstJob: startNo, lastJob: startNo + plan.length - 1 };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function remove() {
  const order = ['messages', 'records', 'vehicle_stages', 'jobs', 'vehicles', 'lists', 'users'];
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const tbl of order) {
      const ids = db.prepare('SELECT row_id FROM sample_rows WHERE tbl = ?').all(tbl).map(r => r.row_id);
      for (const id of ids) {
        if (tbl === 'users') { db.prepare('UPDATE jobs SET valet_id = NULL WHERE valet_id = ?').run(id); db.prepare('DELETE FROM message_reads WHERE user_id = ?').run(id); }
        if (tbl === 'vehicles') db.prepare('UPDATE jobs SET rental_vehicle_id = NULL WHERE rental_vehicle_id = ?').run(id);
        db.exec('SAVEPOINT one');
        try { n += db.prepare(`DELETE FROM ${tbl} WHERE id = ?`).run(id).changes; db.exec('RELEASE one'); }
        catch { // still referenced by something real: hide it instead
          db.exec('ROLLBACK TO one'); db.exec('RELEASE one');
          if (tbl === 'users') db.prepare("UPDATE users SET active = 0, username = username || '.removed' || id WHERE id = ?").run(id);
          if (tbl === 'vehicles') db.prepare("UPDATE vehicles SET status = 'retired' WHERE id = ?").run(id);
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
