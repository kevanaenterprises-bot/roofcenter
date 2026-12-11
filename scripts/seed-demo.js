// Loads a few sample rental cars so you can try the console.  Run:  npm run demo
// Safe to skip in production. It refuses to run if vehicles already exist.
const { db } = require('../src/db');
const { today, addDays } = require('../src/logic');

if (db.prepare('SELECT COUNT(*) AS c FROM vehicles').get().c > 0) {
  console.log('Vehicles already exist — demo data not loaded.');
  process.exit(0);
}
const t = today();
const d = n => addDays(t, n);

const cars = [
  { unit: 'R-01', year: 2022, make: 'Toyota', model: 'Camry', color: 'White', plate: 'DC1001', acquired_date: d(-700), acquired_price: 21500, acquired_mileage: 18000, current_mileage: 52400,
    last_oil_date: d(-160), last_oil_mileage: 47600, registration_due: d(12), insurance_due: d(140), insurance_company: 'Progressive Commercial', insurance_policy: 'PC-55821',
    records: [[-600, 'oil_change', 22800, 69], [-420, 'tires', 31000, 640], [-330, 'oil_change', 37100, 72], [-160, 'oil_change', 47600, 74], [-90, 'cleaning', 50100, 120], [-345, 'registration', null, 285]] },
  { unit: 'R-02', year: 2019, make: 'Nissan', model: 'Altima', color: 'Silver', plate: 'DC1002', stage: 'dirty', acquired_date: d(-1100), acquired_price: 14900, acquired_mileage: 61000, current_mileage: 118300,
    last_oil_date: d(-40), last_oil_mileage: 113800, registration_due: d(-5), insurance_due: d(140), insurance_company: 'Progressive Commercial', insurance_policy: 'PC-55822',
    records: [[-900, 'repair', 72000, 1850], [-500, 'brakes', 90200, 780], [-260, 'repair', 104500, 2400], [-150, 'damage', 109900, 1650], [-40, 'oil_change', 113800, 79], [-30, 'repair', 114900, 1320], [-200, 'tires', 106000, 720]] },
  { unit: 'R-03', year: 2024, make: 'Chevrolet', model: 'Malibu', color: 'Black', plate: 'DC1003', acquired_date: d(-200), acquired_price: 24800, acquired_mileage: 6000, current_mileage: 19600,
    last_oil_date: d(-75), last_oil_mileage: 14800, registration_due: d(165), insurance_due: d(25), insurance_company: 'Progressive Commercial', insurance_policy: 'PC-55823',
    records: [[-75, 'oil_change', 14800, 68], [-20, 'cleaning', 18900, 95]] },
  { unit: 'R-04', year: 2021, make: 'Hyundai', model: 'Sonata', color: 'Blue', plate: 'DC1004', stage: 'oos', stage_note: 'Check engine light - at Precision Auto', acquired_date: d(-500), acquired_price: 18200, acquired_mileage: 30500, current_mileage: 58900,
    last_oil_date: d(-30), last_oil_mileage: 56100, registration_due: d(220), insurance_due: d(140), insurance_company: 'Progressive Commercial', insurance_policy: 'PC-55824',
    records: [[-30, 'oil_change', 56100, 72], [-5, 'repair', 58900, 940]] },
];

const cols = ['unit', 'year', 'make', 'model', 'color', 'plate', 'status', 'acquired_date', 'acquired_price', 'acquired_mileage', 'current_mileage',
  'oil_interval_miles', 'oil_interval_days', 'last_oil_date', 'last_oil_mileage', 'registration_due', 'insurance_due', 'insurance_company', 'insurance_policy', 'stage', 'stage_note', 'stage_at'];
const insV = db.prepare(`INSERT INTO vehicles (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
const insR = db.prepare('INSERT INTO records (vehicle_id, date, category, description, mileage, cost, vendor) VALUES (?, ?, ?, ?, ?, ?, ?)');
const desc = { oil_change: 'Synthetic oil + filter', tires: 'Set of 4', brakes: 'Front pads & rotors', repair: 'Mechanical repair', damage: 'Bumper / body work', cleaning: 'Full detail', registration: 'Annual registration' };

for (const c of cars) {
  const row = { status: 'active', stage: 'detailed', oil_interval_miles: 5000, oil_interval_days: 180, stage_at: new Date(Date.now() - 2 * 86400000).toISOString(), ...c };
  const id = insV.run(...cols.map(k => row[k] ?? null)).lastInsertRowid;
  db.prepare('INSERT INTO vehicle_stages (vehicle_id, stage, note, user_name, created_at) VALUES (?, ?, ?, ?, ?)').run(id, row.stage, row.stage_note || null, 'Demo', row.stage_at);
  for (const [day, cat, mi, cost] of c.records) insR.run(id, d(day), cat, desc[cat] || null, mi, cost, cat === 'oil_change' ? 'Jiffy Lube' : null);
}
console.log(`Loaded ${cars.length} demo vehicles.`);
