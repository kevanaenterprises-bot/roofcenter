// Many roofing companies in one console. Each company has an id and its own database file:
//   DATA_DIR/platform.db              the list of companies and which company each username belongs to
//   DATA_DIR/companies/<id>/fleet.db  everything else for that company (jobs, customers, users, books, …)
//
// The rest of the app keeps using `db` exactly as before. `db` is a stand-in that, on every call, uses the database of
// the company the current request (or background job) belongs to. A request can only reach its own company's file, so
// one roofer can never see another's customers, even if a query somewhere forgets to filter.
//
// How each company's tables are kept up to date: at startup every module creates its tables in a fresh, empty
// "template" database (DATA_DIR/template.db, rebuilt on every start). Each company database is then brought up to the
// template: missing tables, columns, indexes and triggers are added, and the template's starting rows (default
// settings, chart of accounts, lists, …) are copied into tables that are still empty. Only schema changes travel this
// way: a one-off data fix written as an UPDATE at startup would run on the template only.
//
// Background jobs (storm alerts, reminders, mailbox checks, backups): timers started while the app is starting up
// run once per company each time they fire, inside that company.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { AsyncLocalStorage } = require('node:async_hooks');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const COMPANIES_DIR = path.join(DATA_DIR, 'companies');
const TEMPLATE_PATH = path.join(DATA_DIR, 'template.db');

const als = new AsyncLocalStorage();
let booting = true;      // still starting up: timers started now run once per company
let templateReady = false; // every module has created its tables in the template

// ---------- the platform database: companies + login index ----------
const platform = new DatabaseSync(path.join(DATA_DIR, 'platform.db'));
platform.exec(`PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS companies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',   -- active | suspended
  contact     TEXT,
  phone       TEXT,
  email       TEXT,
  notes       TEXT,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- Usernames are unique across all companies, so the login page needs only a username and password.
CREATE TABLE IF NOT EXISTS logins (
  username    TEXT PRIMARY KEY COLLATE NOCASE,
  company_id  INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_settings (key TEXT PRIMARY KEY, value TEXT);
-- Keys that programs on a company's own machines use to send data in without a login (the computer-monitoring
-- agent). Only a fingerprint (SHA-256) is kept here; it says which company the data belongs to.
CREATE TABLE IF NOT EXISTS agent_keys (
  key_hash    TEXT PRIMARY KEY,
  company_id  INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL
);`);

// Billing (src/billing.js): each company's subscription, kept with the company
{
  const have = new Set(platform.prepare('PRAGMA table_info(companies)').all().map(c => c.name));
  for (const [col, def] of [['billing_status', "TEXT NOT NULL DEFAULT 'none'"], ['stripe_customer_id', 'TEXT'], ['stripe_subscription_id', 'TEXT'],
    ['trial_ends_at', 'TEXT'], ['current_period_end', 'TEXT'], ['trial_used', 'INTEGER NOT NULL DEFAULT 0'], ['billing_updated_at', 'TEXT'], ['signup_ip', 'TEXT']]) {
    if (!have.has(col)) platform.exec(`ALTER TABLE companies ADD COLUMN ${col} ${def}`);
  }
}

// ---------- the template (schema only) ----------
for (const f of [TEMPLATE_PATH, TEMPLATE_PATH + '-wal', TEMPLATE_PATH + '-shm']) { try { fs.unlinkSync(f); } catch {} }
const template = new DatabaseSync(TEMPLATE_PATH);
template.exec('PRAGMA foreign_keys = ON;');

// ---------- company databases ----------
const open = new Map(); // company id -> DatabaseSync
const companyDir = id => path.join(COMPANIES_DIR, String(Number(id)));
const companyDbPath = id => path.join(companyDir(id), 'fleet.db');

function companyRow(id) { return platform.prepare('SELECT * FROM companies WHERE id = ?').get(Number(id)); }
function companies({ all = false } = {}) {
  return platform.prepare(`SELECT * FROM companies ${all ? '' : "WHERE status = 'active'"} ORDER BY id`).all();
}

// Tables whose template rows are starting data a new company should get (copied only while the company's table is empty).
// Everything else the template holds at startup is also starting data, but these must never be copied.
const NEVER_COPY = new Set(['users', 'push_subs', 'sqlite_sequence']);

function addColumnSql(table, c) {
  // SQLite's ADD COLUMN can't take PRIMARY KEY/UNIQUE, a non-constant default, or NOT NULL without a default.
  let dflt = c.dflt_value;
  if (dflt != null && /^\(?\s*(CURRENT_|strftime|datetime|date\(|time\(|julianday|random)/i.test(dflt)) dflt = null;
  const notNull = c.notnull && dflt != null ? ' NOT NULL' : '';
  return `ALTER TABLE "${table}" ADD COLUMN "${c.name}" ${c.type || ''}${notNull}${dflt != null ? ' DEFAULT ' + dflt : ''}`;
}

// Bring one company database up to the template.
function migrate(cdb, { fresh = false } = {}) {
  const objs = template.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
  const have = new Map(cdb.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all().map(o => [o.name, o.type]));
  cdb.exec('PRAGMA foreign_keys = OFF');
  const order = { table: 0, view: 1, index: 2, trigger: 3 };
  for (const o of [...objs].sort((a, b) => order[a.type] - order[b.type])) {
    if (!have.has(o.name)) {
      try { cdb.exec(o.sql); } catch (e) { console.error(`[tenancy] could not create ${o.type} ${o.name}: ${e.message}`); }
      continue;
    }
    if (o.type !== 'table') continue;
    const cols = new Set(cdb.prepare(`PRAGMA table_info("${o.name}")`).all().map(c => c.name));
    for (const c of template.prepare(`PRAGMA table_info("${o.name}")`).all()) {
      if (cols.has(c.name)) continue;
      try { cdb.exec(addColumnSql(o.name, c)); } catch (e) { console.error(`[tenancy] could not add ${o.name}.${c.name}: ${e.message}`); }
    }
  }
  // Starting rows
  for (const o of objs) {
    if (o.type !== 'table' || NEVER_COPY.has(o.name)) continue;
    const rows = template.prepare(`SELECT * FROM "${o.name}"`).all();
    if (!rows.length) continue;
    const isSettings = o.name === 'settings';
    if (!isSettings && !fresh && cdb.prepare(`SELECT 1 FROM "${o.name}" LIMIT 1`).get()) continue;
    const keys = Object.keys(rows[0]);
    const ins = cdb.prepare(`INSERT OR IGNORE INTO "${o.name}" (${keys.map(k => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`);
    for (const r of rows) {
      if (isSettings && r.key === 'vapid_keys') continue;
      try { ins.run(...keys.map(k => r[k])); } catch (e) { console.error(`[tenancy] starting row for ${o.name}: ${e.message}`); }
    }
  }
  cdb.exec('PRAGMA foreign_keys = ON');
}

// ---------- one-time upgrade steps, per company ----------
// For a change to a company's data that a new table or column can't carry (swapping a starting list, filling a new
// column from an old one): upgrade('name', () => { …uses db… }). Each step runs once in every company database — the
// ones there now and every one added later — inside that company, and is recorded in its own upgrades table.
// Steps must be safe to run on a brand-new company too.
const upgrades = [];
const upgrade = (name, fn) => { upgrades.push({ name, fn }); };
function runUpgrades(id, cdb) {
  cdb.exec("CREATE TABLE IF NOT EXISTS upgrades (name TEXT PRIMARY KEY, at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
  for (const u of upgrades) {
    if (cdb.prepare('SELECT 1 FROM upgrades WHERE name = ?').get(u.name)) continue;
    try {
      runAs(id, () => u.fn());
      cdb.prepare('INSERT INTO upgrades (name) VALUES (?)').run(u.name);
      console.log(`[company ${id}] upgrade ${u.name} done`);
    } catch (e) { console.error(`[company ${id}] upgrade ${u.name} failed: ${e.message}`); }
  }
}

function companyDb(id) {
  id = Number(id);
  if (open.has(id)) return open.get(id);
  if (!companyRow(id)) throw new Error(`No company ${id}`);
  fs.mkdirSync(companyDir(id), { recursive: true });
  const fresh = !fs.existsSync(companyDbPath(id));
  const cdb = new DatabaseSync(companyDbPath(id));
  cdb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  open.set(id, cdb);
  if (templateReady) { migrate(cdb, { fresh }); runUpgrades(id, cdb); } // before that, prepareCompanies() does it
  return cdb;
}

// ---------- which company are we in? ----------
const companyId = () => als.getStore()?.companyId ?? null;
function current() {
  const id = companyId();
  if (id != null) return companyDb(id);
  if (booting) return template;
  throw new Error('No company selected for this database call');
}
// Run fn as company `id` (a request, a background job, a script)
const runAs = (id, fn) => als.run({ companyId: Number(id) }, fn);
async function forEachCompany(fn) {
  for (const c of companies()) {
    try { await runAs(c.id, () => fn(c)); } catch (e) { console.error(`[company ${c.id}] ${e.message}`); }
  }
}

// ---------- the `db` stand-in ----------
// Statements are prepared lazily per company, so a statement a module prepares once at startup still runs
// against the right company each time.
const stmtCache = new WeakMap(); // DatabaseSync -> Map(sql -> StatementSync)
function stmtFor(real, sql) {
  let m = stmtCache.get(real);
  if (!m) stmtCache.set(real, (m = new Map()));
  let s = m.get(sql);
  if (!s) { s = real.prepare(sql); m.set(sql, s); if (m.size > 3000) m.delete(m.keys().next().value); }
  return s;
}
function lazyStatement(sql) {
  // Check the SQL now (against the current database) so mistakes still throw where they're written
  stmtFor(current(), sql);
  return new Proxy({}, {
    get(_, k) {
      const s = stmtFor(current(), sql);
      const v = s[k];
      return typeof v === 'function' ? v.bind(s) : v;
    },
  });
}
const db = new Proxy({}, {
  get(_, k) {
    if (k === 'prepare') return sql => lazyStatement(sql);
    const real = current();
    const v = real[k];
    return typeof v === 'function' ? v.bind(real) : v;
  },
});

// ---------- background timers started during startup: run once per company ----------
const realSetInterval = global.setInterval, realSetTimeout = global.setTimeout;
function perCompany(cb) {
  return function (...args) {
    if (booting || companyId() != null) return cb(...args);
    const list = companies();
    if (!list.length) { try { return cb(...args); } catch (e) { return; } } // e.g. a plain wait inside startup code
    for (const c of list) {
      try {
        runAs(c.id, () => {
          const r = cb(...args);
          if (r && typeof r.catch === 'function') r.catch(e => console.error(`[company ${c.id}] ${e.message}`));
        });
      } catch (e) { console.error(`[company ${c.id}] ${e.message}`); }
    }
  };
}
global.setInterval = function (cb, ms, ...a) {
  if (typeof cb === 'function' && booting && companyId() == null) cb = perCompany(cb);
  return realSetInterval(cb, ms, ...a);
};
global.setTimeout = function (cb, ms, ...a) {
  if (typeof cb === 'function' && booting && companyId() == null) cb = perCompany(cb);
  return realSetTimeout(cb, ms, ...a);
};
// keep util.promisify(setTimeout) and friends working
for (const k of Object.getOwnPropertyNames(realSetTimeout)) if (!(k in global.setTimeout)) { try { global.setTimeout[k] = realSetTimeout[k]; } catch {} }

// ---------- companies: create, move old single-company data in ----------
function createCompany({ name, contact = null, phone = null, email = null }) {
  const r = platform.prepare('INSERT INTO companies (name, contact, phone, email) VALUES (?, ?, ?, ?)').run(String(name).trim(), contact, phone, email);
  const id = Number(r.lastInsertRowid);
  companyDb(id);
  return id;
}

// Before multi-company, the database was DATA_DIR/fleet.db and files were under DATA_DIR/files. Make that company 1.
function adoptSingleCompanyData() {
  const old = path.join(DATA_DIR, 'fleet.db');
  if (!fs.existsSync(old) || platform.prepare('SELECT 1 FROM companies LIMIT 1').get()) return;
  let name = 'Roof Center';
  try {
    const t = new DatabaseSync(old);
    name = t.prepare("SELECT value FROM settings WHERE key = 'company_name'").get()?.value || name;
    t.close();
  } catch {}
  platform.prepare('INSERT INTO companies (id, name) VALUES (1, ?)').run(name);
  fs.mkdirSync(companyDir(1), { recursive: true });
  for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(old + ext)) fs.renameSync(old + ext, companyDbPath(1) + ext);
  const files = path.join(DATA_DIR, 'files');
  if (fs.existsSync(files)) {
    const dest = path.join(files, 'c1');
    fs.mkdirSync(dest, { recursive: true });
    for (const f of fs.readdirSync(files)) if (f !== 'c1' && !/^c\d+$/.test(f)) fs.renameSync(path.join(files, f), path.join(dest, f));
  }
  const backups = path.join(DATA_DIR, 'backups');
  if (fs.existsSync(backups)) fs.renameSync(backups, path.join(companyDir(1), 'backups'));
  console.log(`[tenancy] moved the existing data in as company 1 "${name}"`);
}

// ---------- logins ----------
function indexLogin(username, companyId, userId) {
  platform.prepare('INSERT INTO logins (username, company_id, user_id) VALUES (?, ?, ?) ON CONFLICT(username) DO UPDATE SET company_id = excluded.company_id, user_id = excluded.user_id')
    .run(String(username), Number(companyId), Number(userId));
}
const unindexLogin = (username, companyId) => platform.prepare('DELETE FROM logins WHERE username = ? AND company_id = ?').run(String(username), Number(companyId));
const loginCompany = username => platform.prepare('SELECT company_id FROM logins WHERE username = ?').get(String(username || '').trim())?.company_id ?? null;
// Taken by anyone other than this company's user `userId`?
function usernameTaken(username, companyId) {
  const row = platform.prepare('SELECT company_id FROM logins WHERE username = ?').get(String(username));
  return !!row && row.company_id !== Number(companyId);
}
function rebuildLoginIndex() {
  for (const c of companies({ all: true })) {
    const cdb = companyDb(c.id);
    for (const u of cdb.prepare('SELECT id, username FROM users').all()) {
      const owner = loginCompany(u.username);
      if (owner != null && owner !== c.id) { console.error(`[tenancy] username "${u.username}" is in company ${owner} and company ${c.id}; company ${c.id}'s can't log in until it's renamed`); continue; }
      indexLogin(u.username, c.id, u.id);
    }
  }
}

// Called once every module has created its tables: bring every company database up to date
function prepareCompanies() {
  templateReady = true;
  adoptSingleCompanyData();
  for (const c of companies({ all: true })) companyDb(c.id); // opening migrates it
  rebuildLoginIndex();
}
// Called once the background jobs are started: from now on every database call needs a company
function endBoot() { booting = false; }

// In-memory lists keyed by user or job id (live-update streams, timers, caches) would mix up companies, since every
// company has a user 1 and a job 1. These keep each company's entries apart: keys are scoped to the current company,
// and iterating gives only the current company's entries.
const scopeKey = k => `${companyId() ?? '-'}\u0000${typeof k}\u0000${k}`;
const unscope = sk => { const [, t, v] = sk.split('\u0000'); return t === 'number' ? Number(v) : v; };
const inScope = sk => sk.startsWith(`${companyId() ?? '-'}\u0000`);
class CompanyMap {
  constructor() { this.m = new Map(); }
  get(k) { return this.m.get(scopeKey(k)); }
  set(k, v) { this.m.set(scopeKey(k), v); return this; }
  has(k) { return this.m.has(scopeKey(k)); }
  delete(k) { return this.m.delete(scopeKey(k)); }
  *[Symbol.iterator]() { for (const [k, v] of [...this.m]) if (inScope(k)) yield [unscope(k), v]; }
  *keys() { for (const [k] of this) yield k; }
  *values() { for (const [, v] of this) yield v; }
  entries() { return this[Symbol.iterator](); }
  forEach(fn) { for (const [k, v] of this) fn(v, k, this); }
  get size() { let n = 0; for (const k of this.m.keys()) if (inScope(k)) n++; return n; }
}
class CompanySet {
  constructor() { this.m = new CompanyMap(); }
  add(k) { this.m.set(k, true); return this; }
  has(k) { return this.m.has(k); }
  delete(k) { return this.m.delete(k); }
  *[Symbol.iterator]() { yield* this.m.keys(); }
  get size() { return this.m.size; }
}

// ---------- agent keys ----------
const keyHash = k => require('node:crypto').createHash('sha256').update(String(k)).digest('hex');
// Give the current company a new key of this kind (the old one stops working)
function setAgentKey(kind, key) {
  const co = companyId(); if (co == null) throw new Error('No company selected');
  platform.prepare('DELETE FROM agent_keys WHERE company_id = ? AND kind = ?').run(co, kind);
  platform.prepare('INSERT INTO agent_keys (key_hash, company_id, kind) VALUES (?, ?, ?)').run(keyHash(key), co, kind);
}
// Which active company a key belongs to (null if none)
function companyForAgentKey(kind, key) {
  if (!key) return null;
  const row = platform.prepare('SELECT company_id FROM agent_keys WHERE key_hash = ? AND kind = ?').get(keyHash(key), kind);
  const c = row && companyRow(row.company_id);
  return c && c.status === 'active' ? c.id : null;
}

// The platform owner's company (PLATFORM_COMPANY_ID, default 1): server-wide connections (shop cameras, computer
// monitoring, the service@ mailboxes) belong to it alone
const ownerCompanyId = () => Number(process.env.PLATFORM_COMPANY_ID) || 1;
const isOwnerCompany = () => companyId() === ownerCompanyId();

module.exports = {
  upgrade, CompanyMap, CompanySet, ownerCompanyId, isOwnerCompany, setAgentKey, companyForAgentKey,
  db, platform, template, DATA_DIR, als, companyId, runAs, forEachCompany, companies, companyRow, companyDb, companyDir, companyDbPath,
  createCompany, prepareCompanies, endBoot, indexLogin, unindexLogin, loginCompany, usernameTaken, isBooting: () => booting, migrate,
};
