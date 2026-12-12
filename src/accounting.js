// Accounting — double-entry books kept inside Roof Center (Admin → Accounting).
//
// The ledger: a chart of accounts, journal entries and their lines. Every entry balances (debits = credits),
// amounts are kept in whole cents, and nothing on or before the "books closed through" date can change.
//
// Automatic entries: money the app already records is posted for you, cash basis, from the books' start date on:
//   fleet expenses (a car's expense history)      Dr fleet expense account      Cr paid-from account
//   job costs (parts, sublet, glass, tow …)       Dr job cost account           Cr paid-from account
//   rental $ received from insurance              Dr deposit-to account         Cr rental income
//   checks received on a job (Checks received)    Dr deposit-to account         Cr repair income (initial + supplement) or other income
//   rental fleet car bought                       Dr fleet vehicles (asset)     Cr paid-from account
//   rental/sales car sold                         Dr deposit-to (sale price)    Cr fleet vehicles (cost), gain or loss
// They're rebuilt from their source whenever the books are opened, so fixing a receipt amount fixes the books.
// A change to something in a closed period is not posted; it's listed under "Needs attention" instead.
// Repair income is posted from the checks entered on each job (cash basis); invoices / receivables are a later step.
const crypto = require('node:crypto');

const TYPES = {
  asset: { label: 'Asset', debit: true }, liability: { label: 'Liability', debit: false }, equity: { label: 'Equity', debit: false },
  income: { label: 'Income', debit: false }, cogs: { label: 'Cost of jobs', debit: true }, expense: { label: 'Expense', debit: true },
};
const TYPE_ORDER = Object.keys(TYPES);

// Starting chart of accounts for a roofing company (account numbers kept from Dent Center so existing books still line up). Admins can rename, add and turn off accounts.
const DEFAULT_ACCOUNTS = [
  ['1000', 'Business checking', 'asset', 'Bank'], ['1010', 'Savings', 'asset', 'Bank'], ['1050', 'Undeposited funds', 'asset', 'Checks received, not yet deposited'],
  ['1100', 'Accounts receivable – insurance', 'asset', 'Owed by insurance companies'], ['1110', 'Accounts receivable – customers', 'asset', 'Deductibles and customer-pay owed'],
  ['1500', 'Trucks & trailers', 'asset', 'What the company trucks and trailers cost'], ['1510', 'Accumulated depreciation – trucks', 'asset', 'Entered by your CPA (shown as a negative)'],
  ['1600', 'Equipment & tools', 'asset', 'Ladders, nail guns, roof jacks, safety gear'],
  ['2000', 'Accounts payable', 'liability', 'Bills owed to vendors'], ['2100', 'Credit card', 'liability', ''], ['2200', 'Sales tax payable', 'liability', ''],
  ['2300', 'Payroll liabilities', 'liability', 'Withholding and payroll taxes owed'], ['2500', 'Truck & equipment loans', 'liability', ''],
  ['3000', 'Opening balance equity', 'equity', 'Balances brought in when the books started'], ['3100', 'Owner contributions', 'equity', ''],
  ['3200', 'Owner draws', 'equity', 'Money the owner takes out (shown as a negative)'],
  ['4000', 'Roofing income – insurance', 'income', ''], ['4010', 'Roofing income – customer pay & deductibles', 'income', ''],
  ['4100', 'Equipment rental income', 'income', ''], ['4200', 'Gain / loss on truck & equipment sales', 'income', 'Sale price minus what it cost'],
  ['4900', 'Other income', 'income', ''],
  ['5000', 'Roofing materials', 'cogs', ''], ['5010', 'Supplies', 'cogs', ''], ['5020', 'Subcontractors & crew labor', 'cogs', ''], ['5030', 'Gutters / siding / windows', 'cogs', ''],
  ['5040', 'Permits', 'cogs', ''], ['5050', 'Dumpsters & haul-off', 'cogs', ''], ['5060', 'Fuel (jobs)', 'cogs', ''], ['5090', 'Other job costs', 'cogs', ''],
  ['6000', 'Trucks – oil & maintenance', 'expense', ''], ['6010', 'Trucks – tires', 'expense', ''], ['6020', 'Trucks – brakes', 'expense', ''],
  ['6030', 'Trucks – repairs', 'expense', ''], ['6040', 'Trucks – body damage', 'expense', ''], ['6050', 'Trucks – registration', 'expense', ''],
  ['6060', 'Trucks – insurance', 'expense', ''], ['6070', 'Trucks – fuel', 'expense', ''], ['6080', 'Trucks – cleaning', 'expense', ''],
  ['6090', 'Trucks – tolls / tickets', 'expense', ''], ['6099', 'Trucks – other', 'expense', ''],
  ['6100', 'Wages', 'expense', ''], ['6110', 'Payroll taxes', 'expense', ''], ['6200', 'Rent', 'expense', ''], ['6210', 'Utilities', 'expense', ''],
  ['6220', 'Phone & internet', 'expense', ''], ['6230', 'Software & subscriptions', 'expense', ''], ['6240', 'Advertising & marketing', 'expense', ''],
  ['6250', 'Office supplies', 'expense', ''], ['6260', 'Bank & card fees', 'expense', ''], ['6270', 'Business insurance', 'expense', ''],
  ['6280', 'Accounting & legal', 'expense', ''], ['6290', 'Depreciation', 'expense', 'Entered by your CPA'], ['6900', 'Miscellaneous', 'expense', ''],
];
// Which account each kind of automatic entry uses (changeable under Accounting → Setup)
const DEFAULT_MAP = {
  paid_from: '1000', deposit_to: '1000', rental_income: '4100', fleet_asset: '1500', vehicle_gain: '4200', opening_equity: '3000',
  check_repair_income: '4000', check_other_income: '4900',
  'job_cost:parts': '5000', 'job_cost:paint_supplies': '5010', 'job_cost:sublet': '5020', 'job_cost:glass': '5030', 'job_cost:tow': '5040',
  'job_cost:detail': '5050', 'job_cost:fuel': '5060', 'job_cost:other': '5090',
  'fleet:oil_change': '6000', 'fleet:maintenance': '6000', 'fleet:tires': '6010', 'fleet:brakes': '6020', 'fleet:repair': '6030', 'fleet:damage': '6040',
  'fleet:registration': '6050', 'fleet:insurance': '6060', 'fleet:fuel': '6070', 'fleet:cleaning': '6080', 'fleet:tolls_fines': '6090', 'fleet:other': '6099',
};
const MAP_LABELS = {
  paid_from: 'Expenses and truck purchases are paid from', deposit_to: 'Job checks and other money in are deposited to',
  check_repair_income: 'Job checks — initial estimate and supplement payments', check_other_income: 'Job checks — "Other" (not part of the job total)', rental_income: 'Equipment rental income',
  fleet_asset: 'Trucks & trailers (what they cost)', vehicle_gain: 'Gain or loss when a truck is sold', opening_equity: 'Opening balances offset to',
};
const SOURCES = {
  manual: 'Journal entry', opening: 'Opening balances', fleet_expense: 'Fleet expense', job_cost: 'Job cost', rental_income: 'Rental payment', job_payment: 'Check received',
  vehicle_purchase: 'Car bought', vehicle_sale: 'Car sold', office_expense: 'Office expense',
};

// ---- money: whole cents everywhere ----
function toCents(x) {
  if (x === null || x === undefined) return 0;
  if (typeof x === 'number') return Math.round(x * 100);
  let s = String(x).trim();
  if (!s) return 0;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[$,\s]/g, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return NaN;
  const c = Math.round(Number(s) * 100);
  return neg ? -c : c;
}
const dollars = c => Math.round(c) / 100;
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T12:00:00Z'));
const dayBefore = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };

module.exports = function accounting({ db, route, send, readBody, HttpError, ADMIN, today, fleetCategories, jobCostTypes, paymentKinds = {}, saveReceiptFile, storage }) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS acct_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    type TEXT NOT NULL,            -- asset | liability | equity | income | cogs | expense
    description TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS acct_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    memo TEXT,
    ref TEXT,                      -- job number, unit number, check number …
    source TEXT NOT NULL,          -- manual | opening | fleet_expense | job_cost | rental_income | job_payment | vehicle_purchase | vehicle_sale
    source_id INTEGER,             -- the record it came from (NULL for manual entries)
    hash TEXT,                     -- fingerprint of an automatic entry, to spot when its source changed
    created_by_name TEXT, updated_by_name TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT,
    UNIQUE (source, source_id)
  );
  CREATE INDEX IF NOT EXISTS idx_acct_entries_date ON acct_entries(date);
  CREATE TABLE IF NOT EXISTS acct_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id INTEGER NOT NULL REFERENCES acct_entries(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES acct_accounts(id),
    debit INTEGER NOT NULL DEFAULT 0,    -- cents
    credit INTEGER NOT NULL DEFAULT 0,   -- cents
    memo TEXT,
    job_id INTEGER, vehicle_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_acct_lines_entry ON acct_lines(entry_id);
  CREATE INDEX IF NOT EXISTS idx_acct_lines_account ON acct_lines(account_id);
  CREATE TABLE IF NOT EXISTS acct_ack (source TEXT NOT NULL, source_id INTEGER NOT NULL, hash TEXT NOT NULL, by_name TEXT, at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), PRIMARY KEY (source, source_id));
  CREATE TABLE IF NOT EXISTS acct_map (key TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES acct_accounts(id));
  CREATE TABLE IF NOT EXISTS acct_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    by_name TEXT, action TEXT NOT NULL, entry_id INTEGER, detail TEXT
  );
  CREATE TABLE IF NOT EXISTS office_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    account_id INTEGER NOT NULL REFERENCES acct_accounts(id),   -- what it was for (an expense account)
    paid_from_id INTEGER REFERENCES acct_accounts(id),          -- bank or credit card; NULL = the default "paid from"
    amount INTEGER NOT NULL,                                     -- cents
    vendor TEXT, note TEXT, created_by_name TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_office_exp_date ON office_expenses(date);`);
  if (!db.prepare('PRAGMA table_info(receipt_files)').all().some(c => c.name === 'office_expense_id')) db.exec('ALTER TABLE receipt_files ADD COLUMN office_expense_id INTEGER');

  const getS = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
  const setS = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v == null ? '' : String(v));
  const startDate = () => getS('acct_start_date');
  const closedThrough = () => getS('acct_closed_through');
  const isClosed = d => !!closedThrough() && d <= closedThrough();
  const log = (by, action, entryId, detail) => db.prepare('INSERT INTO acct_log (by_name, action, entry_id, detail) VALUES (?, ?, ?, ?)').run(by || null, action, entryId || null, detail ? String(detail).slice(0, 2000) : null);

  function tx(fn) {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  // ---------- chart of accounts ----------
  const accountById = id => db.prepare('SELECT * FROM acct_accounts WHERE id = ?').get(Number(id));
  const accountByCode = code => db.prepare('SELECT * FROM acct_accounts WHERE code = ?').get(String(code));
  function seedAccounts() {
    const ins = db.prepare('INSERT OR IGNORE INTO acct_accounts (code, name, type, description) VALUES (?, ?, ?, ?)');
    for (const [code, name, type, desc] of DEFAULT_ACCOUNTS) ins.run(code, name, type, desc || null);
    const setMap = db.prepare('INSERT OR IGNORE INTO acct_map (key, account_id) VALUES (?, ?)');
    for (const [k, code] of Object.entries(DEFAULT_MAP)) { const a = accountByCode(code); if (a) setMap.run(k, a.id); }
  }
  function mapping() {
    const m = {};
    for (const r of db.prepare('SELECT key, account_id FROM acct_map').all()) m[r.key] = r.account_id;
    // fall back to the default account when a key is missing (e.g. a new expense category)
    for (const [k, code] of Object.entries(DEFAULT_MAP)) if (!m[k]) { const a = accountByCode(code); if (a) m[k] = a.id; }
    return m;
  }

  // ---------- writing entries ----------
  // lines: [{ account_id, debit, credit, memo, job_id, vehicle_id }] in cents
  function checkLines(lines) {
    if (!Array.isArray(lines)) throw new HttpError(400, 'An entry needs lines');
    const clean = [];
    for (const l of lines) {
      const debit = Math.round(Number(l.debit) || 0), credit = Math.round(Number(l.credit) || 0);
      if (!debit && !credit) continue;
      if (debit < 0 || credit < 0) throw new HttpError(400, 'Amounts must be positive — put them in the other column instead');
      if (debit && credit) throw new HttpError(400, 'A line can have a debit or a credit, not both');
      const a = accountById(l.account_id);
      if (!a) throw new HttpError(400, 'Pick an account for every line');
      clean.push({ account_id: a.id, debit, credit, memo: l.memo ? String(l.memo).trim().slice(0, 300) || null : null, job_id: l.job_id || null, vehicle_id: l.vehicle_id || null, _active: !!a.active, _name: a.name });
    }
    if (clean.length < 2) throw new HttpError(400, 'An entry needs at least two lines with amounts');
    const dr = clean.reduce((t, l) => t + l.debit, 0), cr = clean.reduce((t, l) => t + l.credit, 0);
    if (dr !== cr) throw new HttpError(400, `Debits (${(dr / 100).toFixed(2)}) and credits (${(cr / 100).toFixed(2)}) don't match — off by ${(Math.abs(dr - cr) / 100).toFixed(2)}`);
    return clean;
  }
  function writeLines(entryId, lines) {
    db.prepare('DELETE FROM acct_lines WHERE entry_id = ?').run(entryId);
    const ins = db.prepare('INSERT INTO acct_lines (entry_id, account_id, debit, credit, memo, job_id, vehicle_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const l of lines) ins.run(entryId, l.account_id, l.debit, l.credit, l.memo, l.job_id, l.vehicle_id);
  }

  // ---------- automatic entries from what the app already records ----------
  const amt = v => { const c = toCents(v); return isNaN(c) ? 0 : c; };
  // Two-line entry; a negative amount (a refund) flips the sides
  const pair = (drAcct, crAcct, cents, extra = {}) => cents >= 0
    ? [{ account_id: drAcct, debit: cents, credit: 0, ...extra }, { account_id: crAcct, debit: 0, credit: cents, ...extra }]
    : [{ account_id: crAcct, debit: -cents, credit: 0, ...extra }, { account_id: drAcct, debit: 0, credit: -cents, ...extra }];

  function desiredEntries() {
    const start = startDate();
    if (!start) return [];
    const m = mapping(), out = [];
    const jobNo = j => j.job_no || String(1000 + j.id);
    const tidy = parts => parts.filter(Boolean).join(' · ').slice(0, 300);

    for (const r of db.prepare(`SELECT r.id, r.date, r.category, r.description, r.cost, r.vendor, v.id AS vid, v.unit FROM records r JOIN vehicles v ON v.id = r.vehicle_id WHERE r.date >= ? AND r.cost IS NOT NULL AND r.cost != 0`).all(start)) {
      const c = amt(r.cost); if (!c) continue;
      const acct = m['fleet:' + r.category] || m['fleet:other'];
      out.push({ source: 'fleet_expense', source_id: r.id, date: r.date, ref: r.unit, memo: tidy([r.unit, fleetCategories[r.category]?.label || r.category, r.vendor, r.description]),
        lines: pair(acct, m.paid_from, c, { vehicle_id: r.vid }) });
    }
    for (const r of db.prepare(`SELECT c.id, c.date, c.category, c.amount, c.vendor, c.note, j.id AS jid, j.job_no, j.customer_name FROM job_costs c JOIN jobs j ON j.id = c.job_id WHERE c.date >= ? AND c.amount != 0`).all(start)) {
      const c = amt(r.amount); if (!c) continue;
      const acct = m['job_cost:' + r.category] || m['job_cost:other'];
      out.push({ source: 'job_cost', source_id: r.id, date: r.date, ref: jobNo({ id: r.jid, job_no: r.job_no }), memo: tidy([`Job ${jobNo({ id: r.jid, job_no: r.job_no })}`, r.customer_name, jobCostTypes[r.category] || r.category, r.vendor, r.note]),
        lines: pair(acct, m.paid_from, c, { job_id: r.jid }) });
    }
    for (const j of db.prepare(`SELECT id, job_no, customer_name, insurance, rental_paid, rental_payment, return_date, gone, date_in, rental_vehicle_id FROM jobs WHERE rental_paid IS NOT NULL AND trim(rental_paid) != ''`).all()) {
      const c = amt(j.rental_paid); if (!c) continue;
      const when = [j.rental_payment, j.return_date, j.gone, j.date_in].find(isDate);
      if (!when || when < start) continue;
      out.push({ source: 'rental_income', source_id: j.id, date: when, ref: jobNo(j), memo: tidy([`Job ${jobNo(j)}`, j.customer_name, 'Rental paid', j.insurance]),
        lines: pair(m.deposit_to, m.rental_income, c, { job_id: j.id, vehicle_id: j.rental_vehicle_id || null }) });
    }
    // checks received on a job (the job page's "Checks received" card)
    for (const r of db.prepare(`SELECT p.id, p.date, p.kind, p.amount, p.payer, p.ref, p.note, j.id AS jid, j.job_no, j.customer_name FROM job_payments p JOIN jobs j ON j.id = p.job_id WHERE p.date >= ? AND p.amount != 0`).all(start)) {
      const c = amt(r.amount); if (!c || !isDate(r.date)) continue;
      const no = jobNo({ id: r.jid, job_no: r.job_no });
      out.push({ source: 'job_payment', source_id: r.id, date: r.date, ref: r.ref ? String(r.ref).slice(0, 40) : no,
        memo: tidy([`Job ${no}`, r.customer_name, paymentKinds[r.kind] || r.kind, r.payer, r.ref && `#${r.ref}`, r.note]),
        lines: pair(m.deposit_to, r.kind === 'other' ? m.check_other_income : m.check_repair_income, c, { job_id: r.jid }) });
    }
    for (const v of db.prepare(`SELECT id, unit, year, make, model, acquired_date, acquired_price, sold_price, sold_date, retired_date, sale_status FROM vehicles`).all()) {
      const name = tidy([v.unit, [v.year, v.make, v.model].filter(Boolean).join(' ')]);
      const cost = amt(v.acquired_price);
      if (cost > 0 && isDate(v.acquired_date) && v.acquired_date >= start)
        out.push({ source: 'vehicle_purchase', source_id: v.id, date: v.acquired_date, ref: v.unit, memo: `Bought ${name}`, lines: pair(m.fleet_asset, m.paid_from, cost, { vehicle_id: v.id }) });
      const price = amt(v.sold_price), when = [v.sold_date, v.retired_date].find(isDate);
      const sold = price > 0 && when && (v.sale_status === 'sold' || (!v.sale_status && v.retired_date));
      if (sold && when >= start) {
        const lines = [{ account_id: m.deposit_to, debit: price, credit: 0, vehicle_id: v.id }];
        if (cost > 0) lines.push({ account_id: m.fleet_asset, debit: 0, credit: cost, vehicle_id: v.id, memo: 'What the car cost' });
        const gain = price - Math.max(cost, 0);
        if (gain > 0) lines.push({ account_id: m.vehicle_gain, debit: 0, credit: gain, vehicle_id: v.id });
        if (gain < 0) lines.push({ account_id: m.vehicle_gain, debit: -gain, credit: 0, vehicle_id: v.id });
        out.push({ source: 'vehicle_sale', source_id: v.id, date: when, ref: v.unit, memo: `Sold ${name}`, lines });
      }
    }
    for (const x of db.prepare(`SELECT x.*, a.name AS account_name FROM office_expenses x JOIN acct_accounts a ON a.id = x.account_id WHERE x.date >= ? AND x.amount != 0`).all(start))
      out.push({ source: 'office_expense', source_id: x.id, date: x.date, ref: x.vendor ? x.vendor.slice(0, 40) : null, memo: tidy([x.account_name, x.vendor, x.note]),
        lines: pair(x.account_id, x.paid_from_id || m.paid_from, x.amount) });
    return out;
  }
  const fingerprint = e => crypto.createHash('sha1').update(JSON.stringify([e.date, e.memo, e.ref, e.lines.map(l => [l.account_id, l.debit, l.credit, l.memo || null, l.job_id || null, l.vehicle_id || null])])).digest('hex');

  let lastSync = { at: 0, result: null };
  function sync(force) {
    if (!startDate()) return { added: 0, updated: 0, removed: 0, attention: [] };
    if (!force && Date.now() - lastSync.at < 3000 && lastSync.result) return lastSync.result;
    const want = desiredEntries();
    const have = new Map(db.prepare(`SELECT id, source, source_id, date, hash FROM acct_entries WHERE source NOT IN ('manual', 'opening')`).all().map(e => [e.source + ':' + e.source_id, e]));
    const result = { added: 0, updated: 0, removed: 0, attention: [] };
    const acks = new Map(db.prepare('SELECT source, source_id, hash FROM acct_ack').all().map(a => [a.source + ':' + a.source_id, a.hash]));
    // hash = what the source looks like now ('gone' if it was removed); a dismissed flag stays hidden until the source changes again
    const flag = (e, why, h) => { if (acks.get(e.source + ':' + e.source_id) === h) return; result.attention.push({ source: e.source, source_label: SOURCES[e.source], source_id: e.source_id, date: e.date, memo: e.memo || '', why, entry_id: e.entry_id || null, hash: h, link: sourceLink(e) }); };
    tx(() => {
      const insert = db.prepare('INSERT INTO acct_entries (date, memo, ref, source, source_id, hash, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const update = db.prepare("UPDATE acct_entries SET date = ?, memo = ?, ref = ?, hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_by_name = 'Automatic' WHERE id = ?");
      for (const e of want) {
        const key = e.source + ':' + e.source_id, old = have.get(key);
        have.delete(key);
        let lines;
        const h = fingerprint(e);
        try { lines = checkLines(e.lines); } catch (err) { flag(e, err.message, h); continue; }
        if (!old) {
          if (isClosed(e.date)) { flag(e, 'Dated in a closed period, so it was not posted', h); continue; }
          const id = Number(insert.run(e.date, e.memo, e.ref || null, e.source, e.source_id, h, 'Automatic').lastInsertRowid);
          writeLines(id, lines); result.added++;
        } else if (old.hash !== h) {
          if (isClosed(old.date) || isClosed(e.date)) { flag({ ...e, entry_id: old.id }, 'Changed after the books were closed — the posted entry was kept', h); continue; }
          update.run(e.date, e.memo, e.ref || null, h, old.id); writeLines(old.id, lines); result.updated++;
        }
      }
      // sources that were deleted (or no longer qualify, e.g. a sale that fell through)
      for (const old of have.values()) {
        if (isClosed(old.date)) {
          const memo = db.prepare('SELECT memo FROM acct_entries WHERE id = ?').get(old.id)?.memo;
          flag({ source: old.source, source_id: old.source_id, date: old.date, memo, entry_id: old.id }, 'Its source was removed after the books were closed — the posted entry was kept', 'gone');
          continue;
        }
        db.prepare('DELETE FROM acct_entries WHERE id = ?').run(old.id); result.removed++;
      }
    });
    if (result.added || result.updated || result.removed) log('Automatic', 'sync', null, `${result.added} added, ${result.updated} updated, ${result.removed} removed`);
    lastSync = { at: Date.now(), result };
    return result;
  }

  // ---------- reading ----------
  const normalSign = type => TYPES[type]?.debit ? 1 : -1; // balance = (debits − credits) × sign
  function balances({ from, to } = {}) {
    const where = [], args = [];
    if (from) { where.push('e.date >= ?'); args.push(from); }
    if (to) { where.push('e.date <= ?'); args.push(to); }
    const rows = db.prepare(`SELECT l.account_id, SUM(l.debit) AS dr, SUM(l.credit) AS cr FROM acct_lines l JOIN acct_entries e ON e.id = l.entry_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} GROUP BY l.account_id`).all(...args);
    const by = new Map(rows.map(r => [r.account_id, r]));
    return db.prepare('SELECT * FROM acct_accounts ORDER BY code').all().map(a => {
      const r = by.get(a.id) || { dr: 0, cr: 0 };
      return { ...a, active: !!a.active, type_label: TYPES[a.type]?.label || a.type, debits: r.dr || 0, credits: r.cr || 0, balance: ((r.dr || 0) - (r.cr || 0)) * normalSign(a.type), used: by.has(a.id) };
    });
  }
  const accountOut = a => ({ id: a.id, code: a.code, name: a.name, type: a.type, type_label: a.type_label, description: a.description, active: a.active, used: a.used,
    debits: dollars(a.debits), credits: dollars(a.credits), balance: dollars(a.balance) });
  function entryOut(e) {
    const lines = db.prepare('SELECT l.*, a.code, a.name AS account_name, a.type FROM acct_lines l JOIN acct_accounts a ON a.id = l.account_id WHERE l.entry_id = ? ORDER BY l.credit > 0, l.id').all(e.id);
    return { id: e.id, date: e.date, memo: e.memo, ref: e.ref, source: e.source, source_label: SOURCES[e.source] || e.source, source_id: e.source_id,
      editable: e.source === 'manual' && !isClosed(e.date), closed: isClosed(e.date), created_by: e.created_by_name, created_at: e.created_at, updated_by: e.updated_by_name, updated_at: e.updated_at,
      link: sourceLink(e),
      total: dollars(lines.reduce((t, l) => t + l.debit, 0)),
      lines: lines.map(l => ({ account_id: l.account_id, code: l.code, account: l.account_name, debit: dollars(l.debit), credit: dollars(l.credit), memo: l.memo, job_id: l.job_id, vehicle_id: l.vehicle_id })) };
  }
  function sourceLink(e) {
    if (e.source === 'job_cost') { const j = db.prepare('SELECT job_id FROM job_costs WHERE id = ?').get(e.source_id); return j ? `#/jobs/${j.job_id}` : null; }
    if (e.source === 'rental_income') return `#/jobs/${e.source_id}`;
    if (e.source === 'job_payment') { const p = db.prepare('SELECT job_id FROM job_payments WHERE id = ?').get(e.source_id); return p ? `#/jobs/${p.job_id}` : null; }
    if (e.source === 'fleet_expense') { const r = db.prepare('SELECT vehicle_id FROM records WHERE id = ?').get(e.source_id); return r ? `#/v/${r.vehicle_id}` : null; }
    if (e.source === 'vehicle_purchase') return `#/v/${e.source_id}`;
    if (e.source === 'office_expense') return '#/accounting/expenses';
    if (e.source === 'vehicle_sale') { const v = db.prepare('SELECT sale_status FROM vehicles WHERE id = ?').get(e.source_id); return v?.sale_status ? `#/sales/${e.source_id}` : `#/v/${e.source_id}`; }
    return null;
  }
  const qDate = (url, k) => { const v = url.searchParams.get(k); if (!v) return null; if (!isDate(v)) throw new HttpError(400, `"${v}" is not a valid date`); return v; };
  const requireSetup = () => { if (!startDate()) throw new HttpError(400, 'Set up the books first (Accounting → Setup).'); };
  const yearStart = d => d.slice(0, 4) + '-01-01';

  // ---------- routes (admins only) ----------
  route('GET', '/api/acct/overview', ADMIN, (req, res) => {
    const start = startDate();
    if (!start) return send(res, 200, { setup: false, today: today() });
    const s = sync(true);
    const t = today(), ys = yearStart(t) < start ? start : yearStart(t);
    const all = balances({ to: t }), ytd = balances({ from: ys, to: t });
    const sum = (list, types) => list.filter(a => types.includes(a.type)).reduce((x, a) => x + a.balance, 0);
    const income = sum(ytd, ['income']), cogs = sum(ytd, ['cogs']), expense = sum(ytd, ['expense']);
    const bank = all.filter(a => a.type === 'asset' && /^10[0-4]\d$/.test(a.code) && (a.used || a.active)).map(a => ({ id: a.id, code: a.code, name: a.name, balance: dollars(a.balance) }));
    // month by month for this year
    const months = db.prepare(`SELECT substr(e.date, 1, 7) AS m, a.type, SUM(l.debit - l.credit) AS net FROM acct_lines l JOIN acct_entries e ON e.id = l.entry_id JOIN acct_accounts a ON a.id = l.account_id
      WHERE e.date >= ? AND e.date <= ? AND a.type IN ('income', 'cogs', 'expense') GROUP BY m, a.type ORDER BY m`).all(ys, t);
    const byMonth = {};
    for (const r of months) { const o = byMonth[r.m] ||= { month: r.m, income: 0, costs: 0 }; if (r.type === 'income') o.income -= r.net; else o.costs += r.net; }
    const counts = db.prepare('SELECT source, COUNT(*) AS n FROM acct_entries GROUP BY source').all();
    send(res, 200, {
      setup: true, today: t, start_date: start, closed_through: closedThrough() || null, year_from: ys,
      sync: s, bank, income: dollars(income), costs: dollars(cogs + expense), cost_of_jobs: dollars(cogs), expenses: dollars(expense), net: dollars(income - cogs - expense),
      months: Object.values(byMonth).map(o => ({ month: o.month, income: dollars(o.income), costs: dollars(o.costs), net: dollars(o.income - o.costs) })),
      counts: Object.fromEntries(counts.map(c => [c.source, c.n])), sources: SOURCES,
      opening_done: !!db.prepare("SELECT 1 FROM acct_entries WHERE source = 'opening'").get(),
    });
  });

  route('POST', '/api/acct/setup', ADMIN, async (req, res, p, me) => {
    const b = await readBody(req);
    if (!isDate(b.start_date)) throw new HttpError(400, 'Pick the date the books start');
    const old = startDate();
    if (old && b.start_date !== old) {
      if (closedThrough()) throw new HttpError(400, "The start date can't change once books have been closed");
      const early = db.prepare("SELECT COUNT(*) AS n FROM acct_entries WHERE source = 'manual' AND date < ?").get(b.start_date).n;
      if (early) throw new HttpError(400, `${early} journal entr${early === 1 ? 'y is' : 'ies are'} dated before ${b.start_date}. Move or delete ${early === 1 ? 'it' : 'them'} first.`);
    }
    tx(() => {
      seedAccounts();
      setS('acct_start_date', b.start_date);
      db.prepare("UPDATE acct_entries SET date = ? WHERE source = 'opening'").run(b.start_date);
      log(me.name, old ? 'start_date' : 'setup', null, old ? `Start date ${old} → ${b.start_date}` : `Books started ${b.start_date}`);
    });
    lastSync.at = 0;
    send(res, 200, { ok: true, sync: sync(true) });
  });

  // ---------- office expenses (rent, utilities, supplies … — the OFFICE EXPENSES folder) ----------
  const oxFiles = id => db.prepare('SELECT id, mime FROM receipt_files WHERE office_expense_id = ? ORDER BY id').all(id).map(f => ({ id: f.id, url: `/api/receipt-files/${f.id}`, pdf: f.mime === 'application/pdf' }));
  const loadOx = id => { const x = db.prepare('SELECT * FROM office_expenses WHERE id = ?').get(Number(id)); if (!x) throw new HttpError(404, 'Expense not found'); return x; };
  route('GET', '/api/acct/office-expenses', ADMIN, (req, res, p, me, url) => {
    requireSetup();
    const from = qDate(url, 'from') || '0000-01-01', to = qDate(url, 'to') || '9999-12-31';
    const rows = db.prepare(`SELECT x.*, a.code, a.name AS account_name, pf.name AS paid_from_name FROM office_expenses x JOIN acct_accounts a ON a.id = x.account_id
      LEFT JOIN acct_accounts pf ON pf.id = x.paid_from_id WHERE x.date BETWEEN ? AND ? ORDER BY x.date DESC, x.id DESC`).all(from, to);
    const dflt = accountById(mapping().paid_from);
    send(res, 200, { default_paid_from: dflt?.id || null, closed_through: closedThrough() || null, start_date: startDate(),
      rows: rows.map(x => ({ id: x.id, date: x.date, account_id: x.account_id, account: `${x.code} · ${x.account_name}`, paid_from: x.paid_from_name || dflt?.name || '',
        amount: dollars(x.amount), vendor: x.vendor, note: x.note, by: x.created_by_name, closed: isClosed(x.date), receipts: oxFiles(x.id) })) });
  });
  route('POST', '/api/acct/office-expenses', ADMIN, async (req, res, p, me) => {
    requireSetup();
    const b = await readBody(req);
    if (!isDate(b.date)) throw new HttpError(400, 'Enter the date on the receipt');
    if (isClosed(b.date)) throw new HttpError(400, `The books are closed through ${closedThrough()} — use a later date`);
    if (b.date < startDate()) throw new HttpError(400, `The books start on ${startDate()} — earlier expenses go in Opening balances`);
    const a = accountById(b.account_id);
    if (!a || !['expense', 'cogs'].includes(a.type)) throw new HttpError(400, 'Pick what the expense was for');
    let pf = null;
    if (b.paid_from_id) { const x = accountById(b.paid_from_id); if (!x || !['asset', 'liability'].includes(x.type)) throw new HttpError(400, 'Paid from must be a bank, cash or credit card account'); pf = x.id; }
    const cents = toCents(b.amount);
    if (isNaN(cents) || !cents) throw new HttpError(400, 'Enter the amount on the receipt');
    const clip = (s, n) => (s == null || String(s).trim() === '' ? null : String(s).trim().slice(0, n));
    const id = Number(db.prepare('INSERT INTO office_expenses (date, account_id, paid_from_id, amount, vendor, note, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(b.date, a.id, pf, cents, clip(b.vendor, 120), clip(b.note, 500), me.name).lastInsertRowid);
    sync(true);
    send(res, 201, { id });
  });
  route('POST', '/api/acct/office-expenses/:id/files', ADMIN, async (req, res, p, me) => {
    const x = loadOx(p.id);
    send(res, 201, await saveReceiptFile(req, me, { office_expense_id: x.id }));
  });
  route('DELETE', '/api/acct/office-expenses/:id', ADMIN, async (req, res, p, me) => {
    const x = loadOx(p.id);
    if (isClosed(x.date)) throw new HttpError(400, `The books are closed through ${closedThrough()} — this expense can't be deleted`);
    const keys = db.prepare('SELECT storage_key FROM receipt_files WHERE office_expense_id = ?').all(x.id).map(r => r.storage_key);
    db.prepare('DELETE FROM receipt_files WHERE office_expense_id = ?').run(x.id);
    db.prepare('DELETE FROM office_expenses WHERE id = ?').run(x.id);
    for (const k of keys) await storage.remove(k).catch(() => {});
    log(me.name, 'office_expense_deleted', null, `${x.date} ${dollars(x.amount)} ${x.vendor || ''}`);
    sync(true);
    send(res, 200, { ok: true });
  });

  route('GET', '/api/acct/accounts', ADMIN, (req, res, p, me, url) => {
    requireSetup(); sync();
    const to = qDate(url, 'as_of') || today();
    send(res, 200, { types: Object.fromEntries(TYPE_ORDER.map(k => [k, TYPES[k].label])), as_of: to, accounts: balances({ to }).map(accountOut) });
  });
  const cleanAccount = (b, existing) => {
    const code = String(b.code ?? existing?.code ?? '').trim(), name = String(b.name ?? existing?.name ?? '').trim();
    const type = b.type ?? existing?.type;
    if (!/^[0-9A-Za-z.-]{1,10}$/.test(code)) throw new HttpError(400, 'Account number: up to 10 letters or numbers (e.g. 6215)');
    if (!name) throw new HttpError(400, 'Give the account a name');
    if (!TYPES[type]) throw new HttpError(400, 'Pick an account type');
    const clash = accountByCode(code);
    if (clash && clash.id !== existing?.id) throw new HttpError(400, `Account ${code} already exists (${clash.name})`);
    return { code, name: name.slice(0, 100), type, description: b.description !== undefined ? (String(b.description || '').trim().slice(0, 300) || null) : existing?.description ?? null,
      active: b.active !== undefined ? (b.active ? 1 : 0) : existing ? existing.active : 1 };
  };
  route('POST', '/api/acct/accounts', ADMIN, async (req, res, p, me) => {
    requireSetup();
    const a = cleanAccount(await readBody(req));
    const id = Number(db.prepare('INSERT INTO acct_accounts (code, name, type, description, active) VALUES (?, ?, ?, ?, ?)').run(a.code, a.name, a.type, a.description, a.active).lastInsertRowid);
    log(me.name, 'account_add', null, `${a.code} ${a.name} (${TYPES[a.type].label})`);
    send(res, 201, { id });
  });
  route('PUT', '/api/acct/accounts/:id', ADMIN, async (req, res, p, me) => {
    const old = accountById(p.id);
    if (!old) throw new HttpError(404, 'Account not found');
    const a = cleanAccount(await readBody(req), old);
    const used = !!db.prepare('SELECT 1 FROM acct_lines WHERE account_id = ? LIMIT 1').get(old.id);
    if (a.type !== old.type && used) throw new HttpError(400, "This account already has entries, so its type can't change. Make a new account instead.");
    if (!a.active && old.active) {
      const inMap = db.prepare('SELECT key FROM acct_map WHERE account_id = ?').all(old.id).map(r => MAP_LABELS[r.key] || r.key);
      if (inMap.length) throw new HttpError(400, `Automatic entries use this account (${inMap.slice(0, 3).join('; ')}). Change that under Setup first.`);
    }
    db.prepare('UPDATE acct_accounts SET code = ?, name = ?, type = ?, description = ?, active = ? WHERE id = ?').run(a.code, a.name, a.type, a.description, a.active, old.id);
    const changes = ['code', 'name', 'type', 'active'].filter(k => String(a[k]) !== String(old[k])).map(k => `${k}: ${old[k]} → ${a[k]}`);
    if (changes.length) log(me.name, 'account_edit', null, `${old.code} ${old.name}: ${changes.join(', ')}`);
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/acct/accounts/:id', ADMIN, (req, res, p, me) => {
    const a = accountById(p.id);
    if (!a) throw new HttpError(404, 'Account not found');
    if (db.prepare('SELECT 1 FROM acct_lines WHERE account_id = ? LIMIT 1').get(a.id)) throw new HttpError(400, 'This account has entries, so it can only be turned off, not deleted');
    if (db.prepare('SELECT 1 FROM acct_map WHERE account_id = ? LIMIT 1').get(a.id)) throw new HttpError(400, 'Automatic entries use this account. Change that under Setup first.');
    db.prepare('DELETE FROM acct_accounts WHERE id = ?').run(a.id);
    log(me.name, 'account_delete', null, `${a.code} ${a.name}`);
    send(res, 200, { ok: true });
  });

  // Which account each automatic entry uses
  route('GET', '/api/acct/mapping', ADMIN, (req, res) => {
    requireSetup();
    const m = mapping();
    const rows = [
      ...Object.keys(MAP_LABELS).map(k => ({ key: k, group: 'General', label: MAP_LABELS[k], account_id: m[k] || null })),
      ...Object.entries(jobCostTypes).map(([k, l]) => ({ key: 'job_cost:' + k, group: 'Job costs', label: l, account_id: m['job_cost:' + k] || m['job_cost:other'] || null })),
      ...Object.entries(fleetCategories).map(([k, c]) => ({ key: 'fleet:' + k, group: 'Fleet expenses', label: c.label, account_id: m['fleet:' + k] || m['fleet:other'] || null })),
    ];
    send(res, 200, rows);
  });
  route('PUT', '/api/acct/mapping', ADMIN, async (req, res, p, me) => {
    requireSetup();
    const b = await readBody(req), m = mapping(), changed = [];
    tx(() => {
      for (const [k, id] of Object.entries(b || {})) {
        const known = MAP_LABELS[k] || (k.startsWith('job_cost:') && jobCostTypes[k.slice(9)]) || (k.startsWith('fleet:') && fleetCategories[k.slice(6)]);
        if (!known) continue;
        const a = accountById(id);
        if (!a || !a.active) throw new HttpError(400, 'Pick an active account for every row');
        if (m[k] === a.id) continue;
        db.prepare('INSERT INTO acct_map (key, account_id) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET account_id = excluded.account_id').run(k, a.id);
        changed.push(`${k} → ${a.code} ${a.name}`);
      }
    });
    if (changed.length) log(me.name, 'mapping', null, changed.join('; '));
    lastSync.at = 0;
    send(res, 200, { ok: true, changed: changed.length, sync: sync(true) });
  });

  // Journal
  route('GET', '/api/acct/entries', ADMIN, (req, res, p, me, url) => {
    requireSetup(); sync();
    const where = [], args = [];
    const from = qDate(url, 'from'), to = qDate(url, 'to'), source = url.searchParams.get('source'), account = Number(url.searchParams.get('account')) || null, q = (url.searchParams.get('q') || '').trim();
    if (from) { where.push('e.date >= ?'); args.push(from); }
    if (to) { where.push('e.date <= ?'); args.push(to); }
    if (source && SOURCES[source]) { where.push('e.source = ?'); args.push(source); }
    if (account) { where.push('EXISTS (SELECT 1 FROM acct_lines x WHERE x.entry_id = e.id AND x.account_id = ?)'); args.push(account); }
    if (q) {
      const cents = toCents(q);
      where.push(`(e.memo LIKE ? OR e.ref LIKE ? OR EXISTS (SELECT 1 FROM acct_lines x WHERE x.entry_id = e.id AND (x.memo LIKE ?${!isNaN(cents) && cents ? ' OR x.debit = ? OR x.credit = ?' : ''})))`);
      args.push(`%${q}%`, `%${q}%`, `%${q}%`); if (!isNaN(cents) && cents) args.push(Math.abs(cents), Math.abs(cents));
    }
    const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 2000);
    const rows = db.prepare(`SELECT e.* FROM acct_entries e ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.date DESC, e.id DESC LIMIT ?`).all(...args, limit + 1);
    send(res, 200, { more: rows.length > limit, entries: rows.slice(0, limit).map(entryOut), sources: SOURCES });
  });
  route('GET', '/api/acct/entries/:id', ADMIN, (req, res, p) => {
    const e = db.prepare('SELECT * FROM acct_entries WHERE id = ?').get(Number(p.id));
    if (!e) throw new HttpError(404, 'Entry not found');
    send(res, 200, entryOut(e));
  });
  function cleanManual(b) {
    if (!isDate(b.date)) throw new HttpError(400, 'Pick a date');
    if (b.date < startDate()) throw new HttpError(400, `The books start ${startDate()} — use Opening balances for anything before that`);
    if (isClosed(b.date)) throw new HttpError(400, `The books are closed through ${closedThrough()}. Pick a later date.`);
    const lines = checkLines((b.lines || []).map(l => {
      const dr = toCents(l.debit), cr = toCents(l.credit);
      if (isNaN(dr) || isNaN(cr)) throw new HttpError(400, `"${isNaN(dr) ? l.debit : l.credit}" is not an amount`);
      return { account_id: l.account_id, debit: dr, credit: cr, memo: l.memo };
    }));
    const inactive = lines.find(l => !l._active);
    if (inactive) throw new HttpError(400, `${inactive._name} is turned off. Turn it back on to use it.`);
    return { date: b.date, memo: String(b.memo || '').trim().slice(0, 300) || null, ref: String(b.ref || '').trim().slice(0, 40) || null, lines };
  }
  const describe = e => `${e.date} ${e.memo || ''} — ${e.lines.map(l => `${accountById(l.account_id)?.code} ${l.debit ? 'Dr ' + (l.debit / 100).toFixed(2) : 'Cr ' + (l.credit / 100).toFixed(2)}`).join(', ')}`;
  route('POST', '/api/acct/entries', ADMIN, async (req, res, p, me) => {
    requireSetup();
    const e = cleanManual(await readBody(req));
    const id = tx(() => {
      const id = Number(db.prepare("INSERT INTO acct_entries (date, memo, ref, source, created_by_name) VALUES (?, ?, ?, 'manual', ?)").run(e.date, e.memo, e.ref, me.name).lastInsertRowid);
      writeLines(id, e.lines); log(me.name, 'entry_add', id, describe(e)); return id;
    });
    send(res, 201, { id });
  });
  route('PUT', '/api/acct/entries/:id', ADMIN, async (req, res, p, me) => {
    const old = db.prepare('SELECT * FROM acct_entries WHERE id = ?').get(Number(p.id));
    if (!old) throw new HttpError(404, 'Entry not found');
    if (old.source !== 'manual') throw new HttpError(400, `This entry comes from a ${SOURCES[old.source]?.toLowerCase() || old.source}. Change it where it came from and the books follow.`);
    if (isClosed(old.date)) throw new HttpError(400, `This entry is in a closed period (through ${closedThrough()}). Add a correcting entry dated after that instead.`);
    const e = cleanManual(await readBody(req));
    tx(() => {
      db.prepare("UPDATE acct_entries SET date = ?, memo = ?, ref = ?, updated_by_name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(e.date, e.memo, e.ref, me.name, old.id);
      writeLines(old.id, e.lines); log(me.name, 'entry_edit', old.id, describe(e));
    });
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/acct/entries/:id', ADMIN, (req, res, p, me) => {
    const old = db.prepare('SELECT * FROM acct_entries WHERE id = ?').get(Number(p.id));
    if (!old) throw new HttpError(404, 'Entry not found');
    if (old.source !== 'manual') throw new HttpError(400, `This entry comes from a ${SOURCES[old.source]?.toLowerCase() || old.source}. Delete or change it there.`);
    if (isClosed(old.date)) throw new HttpError(400, `This entry is in a closed period (through ${closedThrough()}). Add a correcting entry instead.`);
    const before = entryOut(old);
    db.prepare('DELETE FROM acct_entries WHERE id = ?').run(old.id);
    log(me.name, 'entry_delete', old.id, `${before.date} ${before.memo || ''} — ${before.lines.map(l => `${l.code} ${l.debit ? 'Dr ' + l.debit.toFixed(2) : 'Cr ' + l.credit.toFixed(2)}`).join(', ')}`);
    send(res, 200, { ok: true });
  });

  // Opening balances: what each balance-sheet account held the day the books start
  route('GET', '/api/acct/opening', ADMIN, (req, res) => {
    requireSetup();
    const e = db.prepare("SELECT * FROM acct_entries WHERE source = 'opening'").get();
    const lines = e ? db.prepare('SELECT * FROM acct_lines WHERE entry_id = ?').all(e.id) : [];
    const eq = mapping().opening_equity;
    const amounts = {};
    for (const l of lines) { if (l.account_id === eq && !l.memo) continue; const a = accountById(l.account_id); amounts[l.account_id] = (amounts[l.account_id] || 0) + (l.debit - l.credit) * normalSign(a.type); }
    const accounts = db.prepare("SELECT * FROM acct_accounts WHERE type IN ('asset', 'liability', 'equity') ORDER BY code").all()
      .filter(a => a.active || amounts[a.id]).map(a => ({ id: a.id, code: a.code, name: a.name, type: a.type, type_label: TYPES[a.type].label, description: a.description, amount: amounts[a.id] ? dollars(amounts[a.id]) : null, is_equity_offset: a.id === eq }));
    send(res, 200, { date: startDate(), as_of: dayBefore(startDate()), closed: isClosed(startDate()), saved: !!e, saved_by: e?.updated_by_name || e?.created_by_name || null, saved_at: e?.updated_at || e?.created_at || null, accounts });
  });
  route('PUT', '/api/acct/opening', ADMIN, async (req, res, p, me) => {
    requireSetup();
    if (isClosed(startDate())) throw new HttpError(400, 'The opening balances are in a closed period');
    const b = await readBody(req), eq = mapping().opening_equity;
    const lines = [];
    let net = 0;
    for (const [id, v] of Object.entries(b.amounts || {})) {
      const a = accountById(id);
      if (!a || !['asset', 'liability', 'equity'].includes(a.type)) continue;
      const c = toCents(v);
      if (isNaN(c)) throw new HttpError(400, `"${v}" is not an amount (${a.name})`);
      if (!c) continue;
      const signed = c * normalSign(a.type); // + = debit
      lines.push(signed > 0 ? { account_id: a.id, debit: signed, credit: 0, memo: 'Opening balance' } : { account_id: a.id, debit: 0, credit: -signed, memo: 'Opening balance' });
      net += signed;
    }
    // whatever doesn't balance goes to Opening balance equity
    if (net) lines.push(net > 0 ? { account_id: eq, debit: 0, credit: net, memo: null } : { account_id: eq, debit: -net, credit: 0, memo: null });
    tx(() => {
      const old = db.prepare("SELECT id FROM acct_entries WHERE source = 'opening'").get();
      if (!lines.length) { if (old) db.prepare('DELETE FROM acct_entries WHERE id = ?').run(old.id); log(me.name, 'opening', null, 'Cleared opening balances'); return; }
      const clean = checkLines(lines);
      let id = old?.id;
      if (id) db.prepare("UPDATE acct_entries SET date = ?, updated_by_name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(startDate(), me.name, id);
      else id = Number(db.prepare("INSERT INTO acct_entries (date, memo, source, source_id, created_by_name) VALUES (?, 'Opening balances', 'opening', 0, ?)").run(startDate(), me.name).lastInsertRowid);
      writeLines(id, clean);
      log(me.name, 'opening', id, `${clean.length} lines, offset to opening balance equity ${(net / 100).toFixed(2)}`);
    });
    send(res, 200, { ok: true, offset: dollars(net) });
  });

  // Account register: every line in one account with a running balance
  route('GET', '/api/acct/register/:id', ADMIN, (req, res, p, me, url) => {
    requireSetup(); sync();
    const a = accountById(p.id);
    if (!a) throw new HttpError(404, 'Account not found');
    const from = qDate(url, 'from'), to = qDate(url, 'to') || today(), sign = normalSign(a.type);
    const before = from ? db.prepare('SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM acct_lines l JOIN acct_entries e ON e.id = l.entry_id WHERE l.account_id = ? AND e.date < ?').get(a.id, from).n * sign : 0;
    const rows = db.prepare(`SELECT l.*, e.date, e.memo AS entry_memo, e.ref, e.source, e.source_id, e.id AS eid,
        (SELECT group_concat(a2.name, ', ') FROM acct_lines l2 JOIN acct_accounts a2 ON a2.id = l2.account_id WHERE l2.entry_id = e.id AND l2.account_id != l.account_id) AS other
      FROM acct_lines l JOIN acct_entries e ON e.id = l.entry_id WHERE l.account_id = ? ${from ? 'AND e.date >= ?' : ''} AND e.date <= ? ORDER BY e.date, e.id, l.id`).all(...[a.id, from, to].filter(x => x !== null));
    let run = before;
    const lines = rows.map(r => { run += (r.debit - r.credit) * sign; return { entry_id: r.eid, date: r.date, ref: r.ref, memo: r.memo || r.entry_memo, source: r.source, source_label: SOURCES[r.source], other: r.other, debit: dollars(r.debit), credit: dollars(r.credit), balance: dollars(run) }; });
    send(res, 200, { account: { id: a.id, code: a.code, name: a.name, type: a.type, type_label: TYPES[a.type].label, active: !!a.active, description: a.description }, from, to, opening: dollars(before), closing: dollars(run), lines });
  });

  // ---------- reports ----------
  route('GET', '/api/acct/reports/trial', ADMIN, (req, res, p, me, url) => {
    requireSetup(); sync();
    const as_of = qDate(url, 'as_of') || today();
    const rows = balances({ to: as_of }).filter(a => a.debits || a.credits).map(a => { const net = a.debits - a.credits; return { id: a.id, code: a.code, name: a.name, type_label: a.type_label, debit: net > 0 ? dollars(net) : 0, credit: net < 0 ? dollars(-net) : 0 }; });
    const dr = rows.reduce((t, r) => t + Math.round(r.debit * 100), 0), cr = rows.reduce((t, r) => t + Math.round(r.credit * 100), 0);
    send(res, 200, { as_of, rows, debit: dollars(dr), credit: dollars(cr), balanced: dr === cr });
  });
  route('GET', '/api/acct/reports/pl', ADMIN, (req, res, p, me, url) => {
    requireSetup(); sync();
    const to = qDate(url, 'to') || today(), from = qDate(url, 'from') || yearStart(to);
    const list = balances({ from, to });
    const section = type => { const rows = list.filter(a => a.type === type && a.balance).map(a => ({ id: a.id, code: a.code, name: a.name, amount: dollars(a.balance) })); return { rows, total: dollars(list.filter(a => a.type === type).reduce((t, a) => t + a.balance, 0)) }; };
    const income = section('income'), cogs = section('cogs'), expense = section('expense');
    const gross = Math.round(income.total * 100) - Math.round(cogs.total * 100);
    send(res, 200, { from, to, income, cogs, expense, gross_profit: dollars(gross), net_income: dollars(gross - Math.round(expense.total * 100)) });
  });
  route('GET', '/api/acct/reports/bs', ADMIN, (req, res, p, me, url) => {
    requireSetup(); sync();
    const as_of = qDate(url, 'as_of') || today();
    const list = balances({ to: as_of });
    const ys = yearStart(as_of);
    const prior = balances({ to: dayBefore(ys) }), pnl = l => l.filter(a => ['income'].includes(a.type)).reduce((t, a) => t + a.balance, 0) - l.filter(a => ['cogs', 'expense'].includes(a.type)).reduce((t, a) => t + a.balance, 0);
    const retained = pnl(prior), thisYear = pnl(list) - retained;
    const section = type => { const rows = list.filter(a => a.type === type && a.balance).map(a => ({ id: a.id, code: a.code, name: a.name, amount: dollars(a.balance) })); return { rows, total: list.filter(a => a.type === type).reduce((t, a) => t + a.balance, 0) }; };
    const assets = section('asset'), liabilities = section('liability'), equity = section('equity');
    if (retained) equity.rows.push({ id: null, code: '', name: 'Retained earnings (earlier years)', amount: dollars(retained) });
    if (thisYear) equity.rows.push({ id: null, code: '', name: `Net income ${as_of.slice(0, 4)} so far`, amount: dollars(thisYear) });
    equity.total += retained + thisYear;
    const out = s => ({ rows: s.rows, total: dollars(s.total) });
    send(res, 200, { as_of, assets: out(assets), liabilities: out(liabilities), equity: out(equity), liabilities_and_equity: dollars(liabilities.total + equity.total), balanced: assets.total === liabilities.total + equity.total });
  });

  // General ledger CSV for the CPA (opens in Excel or Google Sheets)
  route('GET', '/api/acct/export', ADMIN, (req, res, p, me, url) => {
    requireSetup(); sync();
    const to = qDate(url, 'to') || today(), from = qDate(url, 'from') || startDate();
    const rows = db.prepare(`SELECT e.id, e.date, e.ref, e.memo AS entry_memo, e.source, l.memo, l.debit, l.credit, a.code, a.name, a.type FROM acct_lines l JOIN acct_entries e ON e.id = l.entry_id JOIN acct_accounts a ON a.id = l.account_id
      WHERE e.date >= ? AND e.date <= ? ORDER BY e.date, e.id, l.credit > 0, l.id`).all(from, to);
    const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
    const lines = [['Date', 'Entry #', 'Ref', 'Source', 'Description', 'Account #', 'Account', 'Account type', 'Debit', 'Credit'].join(',')]
      .concat(rows.map(r => [r.date, r.id, r.ref, SOURCES[r.source] || r.source, r.memo || r.entry_memo, r.code, r.name, TYPES[r.type]?.label, r.debit ? (r.debit / 100).toFixed(2) : '', r.credit ? (r.credit / 100).toFixed(2) : ''].map(q).join(',')));
    log(me.name, 'export', null, `General ledger ${from} to ${to} (${rows.length} lines)`);
    send(res, 200, '﻿' + lines.join('\r\n') + '\r\n', { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="general-ledger-${from}-to-${to}.csv"` });
  });

  // Closing the books: nothing on or before this date can be added, changed or deleted
  route('PUT', '/api/acct/close', ADMIN, async (req, res, p, me) => {
    requireSetup();
    const b = await readBody(req), d = b.closed_through || null;
    if (d && !isDate(d)) throw new HttpError(400, 'Pick a valid date');
    if (d && d < startDate()) throw new HttpError(400, `The books start ${startDate()}`);
    if (d && d > today()) throw new HttpError(400, "You can't close a period that hasn't ended yet");
    const old = closedThrough();
    if (old && (!d || d < old) && !b.reopen) throw new HttpError(400, 'Reopening a closed period needs confirming');
    sync(true); // post everything up to now before locking
    setS('acct_closed_through', d || '');
    log(me.name, d ? (old && d < old ? 'reopen' : 'close') : 'reopen', null, `Closed through: ${old || 'none'} → ${d || 'none'}`);
    lastSync.at = 0;
    send(res, 200, { ok: true, closed_through: d });
  });

  // "I've handled it" on a Needs attention item (e.g. after adding a correcting entry)
  route('POST', '/api/acct/attention/dismiss', ADMIN, async (req, res, p, me) => {
    const b = await readBody(req);
    if (!SOURCES[b.source] || !Number.isInteger(Number(b.source_id)) || !b.hash) throw new HttpError(400, 'Nothing to dismiss');
    db.prepare("INSERT INTO acct_ack (source, source_id, hash, by_name) VALUES (?, ?, ?, ?) ON CONFLICT(source, source_id) DO UPDATE SET hash = excluded.hash, by_name = excluded.by_name, at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").run(b.source, Number(b.source_id), String(b.hash).slice(0, 64), me.name);
    log(me.name, 'dismiss', null, `${SOURCES[b.source]} #${b.source_id}${b.note ? ': ' + String(b.note).slice(0, 300) : ''}`);
    lastSync.at = 0;
    send(res, 200, { ok: true });
  });

  route('GET', '/api/acct/log', ADMIN, (req, res) => send(res, 200, db.prepare('SELECT * FROM acct_log ORDER BY id DESC LIMIT 300').all()));

  return { sync, toCents };
};
module.exports.toCents = toCents;
module.exports.DEFAULT_ACCOUNTS = DEFAULT_ACCOUNTS;
