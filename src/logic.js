// Business rules: what's due, what a car costs to run, and when to consider getting rid of it.

const CATEGORIES = {
  oil_change:   { label: 'Oil change',        routine: true },
  tires:        { label: 'Tires',             routine: false },
  brakes:       { label: 'Brakes',            routine: false },
  maintenance:  { label: 'Other maintenance', routine: true },
  repair:       { label: 'Repair',            routine: false },
  damage:       { label: 'Damage / body',     routine: false },
  registration: { label: 'Registration',      routine: true },
  insurance:    { label: 'Insurance',         routine: true },
  fuel:         { label: 'Fuel',              routine: true },
  cleaning:     { label: 'Cleaning / detail', routine: true },
  tolls_fines:  { label: 'Tolls / tickets',   routine: true },
  other:        { label: 'Other',             routine: true },
};

const TZ = process.env.TZ || 'America/Phoenix';

function today() {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysUntil(fromStr, toStr) {
  return Math.round((Date.parse(toStr + 'T00:00:00Z') - Date.parse(fromStr + 'T00:00:00Z')) / 86400000);
}
const n = (x, d = 0) => (x === null || x === undefined || x === '' || isNaN(Number(x)) ? d : Number(x));

// ---- What's due -------------------------------------------------------------

function dueItems(v, s, todayStr = today()) {
  const items = [];
  const oilLeadDays = n(s.oil_lead_days, 7);
  const oilLeadMiles = n(s.oil_lead_miles, 500);
  const docLeadDays = n(s.doc_lead_days, 30);

  // Oil change: due by miles OR by time, whichever comes first.
  const baseMiles = v.last_oil_mileage ?? (v.acquired_mileage ?? null);
  const baseDate = v.last_oil_date || v.acquired_date || null;
  const oil = { kind: 'oil', label: 'Oil change' };
  if (baseMiles === null && !baseDate && v.oil_next_mileage == null && !v.oil_next_date) {
    Object.assign(oil, { state: 'missing', detail: 'No oil change on record', due_key: 'none' });
  } else {
    // The windshield sticker's "next service" wins until the next oil change is logged
    const nextMiles = v.oil_next_mileage != null ? n(v.oil_next_mileage) : baseMiles !== null ? baseMiles + n(v.oil_interval_miles, 5000) : null;
    const nextDate = v.oil_next_date || (baseDate ? addDays(baseDate, n(v.oil_interval_days, 180)) : null);
    const milesLeft = nextMiles !== null ? nextMiles - n(v.current_mileage) : null;
    const daysLeft = nextDate ? daysUntil(todayStr, nextDate) : null;
    const overdue = (milesLeft !== null && milesLeft <= 0) || (daysLeft !== null && daysLeft < 0);
    const soon = !overdue && ((milesLeft !== null && milesLeft <= oilLeadMiles) || (daysLeft !== null && daysLeft <= oilLeadDays));
    const parts = [];
    if (nextMiles !== null) parts.push(milesLeft <= 0 ? `${Math.abs(milesLeft).toLocaleString()} mi over` : `${milesLeft.toLocaleString()} mi left`);
    if (nextDate) parts.push(daysLeft < 0 ? `${Math.abs(daysLeft)} days late` : `${daysLeft} days left`);
    Object.assign(oil, {
      state: overdue ? 'overdue' : soon ? 'soon' : 'ok',
      due_date: nextDate, due_miles: nextMiles, miles_left: milesLeft, days_left: daysLeft,
      detail: `Due at ${nextMiles !== null ? nextMiles.toLocaleString() + ' mi' : '—'} or ${nextDate || '—'} (${parts.join(', ')})`,
      due_key: `${baseDate || ''}|${baseMiles ?? ''}|${v.oil_next_date || ''}|${v.oil_next_mileage ?? ''}`,
    });
  }
  items.push(oil);

  for (const [kind, label, field] of [['registration', 'Registration', 'registration_due'], ['insurance', 'Insurance', 'insurance_due']]) {
    const due = v[field];
    if (!due) { items.push({ kind, label, state: 'missing', detail: 'No due date entered', due_key: 'none' }); continue; }
    const daysLeft = daysUntil(todayStr, due);
    items.push({
      kind, label, due_date: due, days_left: daysLeft,
      state: daysLeft < 0 ? 'overdue' : daysLeft <= docLeadDays ? 'soon' : 'ok',
      detail: daysLeft < 0 ? `Expired ${due} (${Math.abs(daysLeft)} days ago)` : `Due ${due} (${daysLeft} days)`,
      due_key: due,
    });
  }
  return items;
}

// ---- What it costs ----------------------------------------------------------

// income: { total, last12, rentals12 } rental income paid by insurance (optional)
function costAnalysis(v, records, s, todayStr = today(), income = null) {
  const since12 = addDays(todayStr, -365);
  const byCategory = {};
  let total = 0, last12 = 0, repair12 = 0, repairTotal = 0;
  for (const r of records) {
    const c = n(r.cost);
    total += c;
    byCategory[r.category] = (byCategory[r.category] || 0) + c;
    const nonRoutine = !(CATEGORIES[r.category] || {}).routine;
    if (nonRoutine) repairTotal += c;
    if (r.date >= since12) { last12 += c; if (nonRoutine) repair12 += c; }
  }
  const milesDriven = Math.max(0, n(v.current_mileage) - n(v.acquired_mileage));
  const costPerMile = milesDriven > 0 ? total / milesDriven : null;

  let monthsOwned = null, perMonth = null;
  if (v.acquired_date) {
    monthsOwned = Math.max(1, daysUntil(v.acquired_date, v.retired_date || todayStr) / 30.44);
    perMonth = total / monthsOwned;
  }
  // Total cost of ownership including what we paid for it (and got back if sold)
  const ownership = total + n(v.acquired_price) - n(v.sold_price);

  const flags = [];
  const cpmLimit = n(s.cpm_limit, 0.2);
  const cpmOver = costPerMile !== null && milesDriven >= 1000 && costPerMile > cpmLimit;
  if (cpmOver)
    flags.push(`Cost per mile $${costPerMile.toFixed(2)} is above your $${cpmLimit.toFixed(2)} limit`);
  const repLimit = n(s.repair_12mo_limit, 3000);
  const inc12 = income ? n(income.last12) : 0, $ = x => '$' + Math.round(x).toLocaleString();
  // Repairs over the limit only count against a car that isn't earning well above them in rentals
  // Losing money: spent more on it this year than insurance paid for its rentals
  const losing = !!(income && income.rentals12 > 0 && last12 > inc12);
  if (repair12 > repLimit && !(inc12 >= repair12 * 2))
    flags.push(`${$(repair12)} in repairs/damage in the last 12 months (limit ${$(repLimit)})${income && !losing ? ` and only ${$(inc12)} in rental income over the same time` : ''}`);
  if (losing)
    flags.push(`Cost more to keep than it earned in the last 12 months: ${$(last12)} in expenses vs. ${$(inc12)} in rental income`);
  const maxMiles = n(s.max_mileage, 150000);
  if (n(v.current_mileage) > maxMiles)
    flags.push(`Odometer ${n(v.current_mileage).toLocaleString()} mi is past your ${maxMiles.toLocaleString()} mi limit`);

  return {
    total, last12, repair12, repairTotal, byCategory, milesDriven, costPerMile,
    monthsOwned, perMonth, ownership, flags, cpmOver, income12: income ? inc12 : null, review: flags.length > 0 && v.status !== 'retired',
  };
}

module.exports = { CATEGORIES, today, addDays, daysUntil, dueItems, costAnalysis };
