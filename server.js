// Roof Center — Fleet Console + Valet App
// Run:  npm start   (Node 22.13 or newer)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { db, getSettings, saveSettings } = require('./src/db');
const TENANCY = require('./src/tenancy');
const { CATEGORIES, today, addDays, dueItems, costAnalysis } = require('./src/logic');
const { runReminderCheck, startScheduler } = require('./src/reminders');
const { sendEmail, provider } = require('./src/mailer');
const auth = require('./src/auth');
const storage = require('./src/storage');
const { buildReport, buildAgreement, mergePdfs } = require('./src/pdf');
const GRID = require('./src/grid');
const AGREEMENT = require('./src/agreement');
const CAR_DIAGRAM = require('./src/car-diagram');
const SIGNUP_FORM = require('./src/signup-form');
const BRAND = require('./src/brand'); // the company's name, logo, address… (Settings → Company profile)
const secure = require('./src/secure');
const push = require('./src/push');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const TZ = process.env.TZ || 'America/Phoenix';

// ---------- helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const str = (x, max = 500) => (x === undefined || x === null || String(x).trim() === '' ? null : String(x).trim().slice(0, max));
const num = x => { if (x === undefined || x === null || String(x).trim() === '') return null; const v = Number(String(x).replace(/[$,]/g, '')); if (!isFinite(v)) throw new HttpError(400, `"${x}" is not a number`); return v; };
const int = x => { const v = num(x); return v === null ? null : Math.round(v); };
const date = x => { const s = str(x, 10); if (s === null) return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, `"${x}" is not a valid date`); return s; };
const time = x => { const s = str(x, 5); if (s === null) return null; if (!/^\d{2}:\d{2}$/.test(s)) throw new HttpError(400, `"${x}" is not a valid time`); return s; };
const email = x => { const s = str(x, 200); if (s && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw new HttpError(400, `"${x}" is not a valid email`); return s; };
const fmtWhen = d => new Date(d).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
// The company's own job numbers (e.g. 5798); falls back to 1000 + id for jobs created before numbers existed
const jobNumber = id => (db.prepare('SELECT job_no FROM jobs WHERE id = ?').get(Number(id))?.job_no) || String(1000 + Number(id));

// Browser security headers on every response: HTTPS only, no framing (clickjacking), no MIME sniffing, no referrer leaks
const SECURITY_HEADERS = { 'Strict-Transport-Security': 'max-age=31536000', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()' };
// Unit numbers in number order: S-2 before S-10
const byUnit = (a, b) => String(a.unit || '').localeCompare(String(b.unit || ''), 'en', { numeric: true, sensitivity: 'base' });
function send(res, status, body, headers = {}) {
  const isStr = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(status, { 'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers });
  res.end(isStr ? body : JSON.stringify(body));
}
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'File too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readBody(req) {
  const buf = await readRaw(req, 5e6);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString()); } catch { throw new HttpError(400, 'Invalid JSON'); }
}
const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

// ---------- routing ----------
const routes = [];
const STAFF = ['admin', 'office'], ADMIN = ['admin'], ANY = ['admin', 'office', 'valet'];
// Who can be assigned pickups: valets, plus office/admin people marked "Also a valet" on the Users page
const VALET_POOL = "active = 1 AND (role = 'valet' OR (role IN ('admin', 'office') AND also_valet = 1))";
const alsoValet = (role, v) => ['admin', 'office'].includes(role) && !!v ? 1 : 0;
// Everyone with a login, including canvassing reps (only for routes about the person themselves: password, notifications, usage)
let GSHEET = null; // Google Sheet sync, set up further down
const EVERYONE = [...ANY, 'rep', 'tech'];
// Techs (the guys who fix the cars) see only the jobs where they're the Tech: chat, photos, parts requests, task status
const WITH_TECH = [...ANY, 'tech'];
const techKeys = me => { const n = String(me.name || '').trim().toLowerCase(); return [...new Set([n, n.split(/\s+/)[0]].filter(Boolean))]; };
// A job's TECH cell can name one tech or several ("Marc / Juan", "Marc & Juan", "Marc, Juan")
const techNames = v => String(v || '').toLowerCase().split(/\s*(?:,|&|\/|\+|\band\b)\s*/).map(x => x.trim()).filter(Boolean);
const isTechOf = (job, me) => { const k = techKeys(me); return techNames(job.tech).some(t => k.includes(t)); };
const route = (method, pattern, roles, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>\\d+)') + '$'), roles, handler });

// ---------- auth ----------
route('POST', '/api/login', null, async (req, res) => {
  const { username, password } = await readBody(req);
  const key = clientIp(req) + '|' + String(username || '').toLowerCase();
  if (auth.tooManyAttempts(key)) throw new HttpError(429, 'Too many tries — wait 15 minutes.');
  // Usernames are unique across companies: the username says which company to log in to
  const co = TENANCY.loginCompany(username), company = co && TENANCY.companyRow(co);
  if (!company) { auth.noteFailure(key); throw new HttpError(401, 'Wrong username or password'); }
  if (company.status !== 'active') throw new HttpError(403, 'This company’s account is paused. Please contact support.');
  return TENANCY.runAs(co, () => {
  const u = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username || '').trim());
  if (!u || !auth.checkPassword(password || '', u.password_hash)) { auth.noteFailure(key); throw new HttpError(401, 'Wrong username or password'); }
  auth.clearFailures(key);
  send(res, 200, { ok: true, role: u.role }, { 'Set-Cookie': auth.sessionCookie(req, u) });
  });
});
route('POST', '/api/logout', null, (req, res) => send(res, 200, { ok: true }, { 'Set-Cookie': 'dc_session=; HttpOnly; Path=/; Max-Age=0' }));
route('GET', '/api/me', null, (req, res) => {
  if (TENANCY.companyId() == null) return send(res, 200, { user: null, prefs: null, statusSplit: false });
  const u = auth.currentUser(req);
  const company = TENANCY.companyRow(TENANCY.companyId());
  send(res, 200, { user: u ? { id: u.id, name: u.name, username: u.username, role: u.role } : null, prefs: u ? prefsOf(u.id) : null,
    company: u ? { id: company.id, name: company.name } : null,
    billing: u ? { status: company.billing_status, allowed: BILLING.allowed(company) } : null,
    // the platform owner's admins also get the Companies page (src/platform.js)
    platformOwner: !!u && u.role === 'admin' && company.id === (Number(process.env.PLATFORM_COMPANY_ID) || 1),
    statusSplit: getSettings().status_split_done === '1' }); // CAR STATUS + PAPERWORK STATUS in use (the menu shows Paperwork open / Money to collect)
});
route('POST', '/api/me/password', EVERYONE, async (req, res, p, me) => {
  const b = await readBody(req);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(me.id);
  if (!auth.checkPassword(b.current || '', u.password_hash)) throw new HttpError(400, 'Current password is wrong');
  if (String(b.password || '').length < 8) throw new HttpError(400, 'New password must be at least 8 characters');
  db.prepare('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?').run(auth.hashPassword(b.password), me.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(me.id);
  send(res, 200, { ok: true }, { 'Set-Cookie': auth.sessionCookie(req, fresh) });
});

// ---------- users ----------
function addToTechList(name) {
  if (!name || db.prepare("SELECT 1 FROM lists WHERE list_key = 'tech' AND lower(value) = lower(?)").get(name)) return;
  const sort = (db.prepare("SELECT MAX(sort) AS s FROM lists WHERE list_key = 'tech'").get().s ?? -1) + 1;
  db.prepare("INSERT INTO lists (list_key, value, sort) VALUES ('tech', ?, ?)").run(name, sort);
}
const publicUser = u => ({ id: u.id, name: u.name, username: u.username, role: u.role, also_valet: !!u.also_valet, phone: u.phone, email: u.email, active: !!u.active, created_at: u.created_at });
route('GET', '/api/users', STAFF, (req, res) => send(res, 200, db.prepare('SELECT * FROM users ORDER BY active DESC, role, name COLLATE NOCASE').all().map(publicUser)));
route('POST', '/api/users', ADMIN, async (req, res) => {
  const b = await readBody(req);
  const u = { name: str(b.name, 80), username: str(b.username, 40), role: auth.ROLES.includes(b.role) ? b.role : 'valet', phone: str(b.phone, 30), email: email(b.email) };
  if (!u.name || !u.username) throw new HttpError(400, 'Name and username are required');
  if (!/^[a-zA-Z0-9._@-]+$/.test(u.username)) throw new HttpError(400, 'Username can only use letters, numbers, dots, dashes and @');
  if (String(b.password || '').length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  // Usernames are unique across every company on the platform (the login page has no company box)
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(u.username) || TENANCY.usernameTaken(u.username, TENANCY.companyId()))
    throw new HttpError(400, 'That username is taken — try adding your company name, like jsmith.acmeroofing');
  if (u.role === 'tech') addToTechList(u.name);
  const r = db.prepare('INSERT INTO users (name, username, role, also_valet, phone, email, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?)').run(u.name, u.username, u.role, alsoValet(u.role, b.also_valet), u.phone, u.email, auth.hashPassword(b.password));
  TENANCY.indexLogin(u.username, TENANCY.companyId(), Number(r.lastInsertRowid));
  send(res, 201, { id: Number(r.lastInsertRowid) });
});
route('PUT', '/api/users/:id', ADMIN, async (req, res, p, me) => {
  const id = Number(p.id), b = await readBody(req);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw new HttpError(404, 'User not found');
  const next = {
    name: b.name !== undefined ? str(b.name, 80) : u.name, phone: b.phone !== undefined ? str(b.phone, 30) : u.phone,
    email: b.email !== undefined ? email(b.email) : u.email, role: auth.ROLES.includes(b.role) ? b.role : u.role,
    active: b.active !== undefined ? (b.active ? 1 : 0) : u.active,
  };
  next.also_valet = alsoValet(next.role, b.also_valet !== undefined ? b.also_valet : u.also_valet);
  if (!next.name) throw new HttpError(400, 'Name is required');
  const losingAdmin = u.role === 'admin' && u.active && (next.role !== 'admin' || !next.active);
  if (losingAdmin && db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c <= 1) throw new HttpError(400, 'You need at least one active admin');
  if (next.role === 'tech' && (u.role !== 'tech' || next.name !== u.name)) addToTechList(next.name);
  let bump = (!next.active && u.active) || next.role !== u.role;
  let hash = u.password_hash;
  if (b.password) { if (String(b.password).length < 8) throw new HttpError(400, 'Password must be at least 8 characters'); hash = auth.hashPassword(b.password); bump = true; }
  db.prepare('UPDATE users SET name = ?, phone = ?, email = ?, role = ?, also_valet = ?, active = ?, password_hash = ?, session_version = session_version + ? WHERE id = ?')
    .run(next.name, next.phone, next.email, next.role, next.also_valet, next.active, hash, bump ? 1 : 0, id);
  send(res, 200, { ok: true, loggedOut: bump && id === me.id });
});
// Remove a login for good. Their history stays: jobs, reports, messages and door knocks keep the name they were saved with.
route('DELETE', '/api/users/:id', ADMIN, (req, res, p, me) => {
  const id = Number(p.id);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw new HttpError(404, 'User not found');
  if (id === me.id) throw new HttpError(400, "You can't delete your own login");
  if (u.role === 'admin' && u.active && db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c <= 1) throw new HttpError(400, 'You need at least one active admin');
  const valetJobs = db.prepare(`SELECT COUNT(*) AS c FROM jobs WHERE valet_id = ? AND ${OPEN_JOB}`).get(id).c;
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM message_reads WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id); // linked rows are set to "nobody" or removed by the database's foreign keys
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  TENANCY.unindexLogin(u.username, TENANCY.companyId());
  for (const r of streams.get(id) || []) { try { r.end(); } catch {} }
  streams.delete(id);
  console.log(`[users] ${me.name} deleted the login "${u.username}" (${u.name}, ${u.role})`);
  send(res, 200, { ok: true, unassignedJobs: valetJobs });
});

// ---------- fleet ----------
// Where a rental car is in its cycle. Order = the normal loop: Detailed → Reserved → At Customer → Dirty → Detailed
// (the 'assigned' stage is shown as Reserved)
const STAGES = {
  detailed:    { label: 'Detailed',       hint: 'Clean and ready to assign to a customer' },
  assigned:    { label: 'Reserved',       hint: 'On the lot, reserved for a customer, waiting for delivery' },
  at_customer: { label: 'At Customer',    hint: 'Delivered — the customer has it' },
  shop_use:    { label: 'Shop Use',       hint: 'An employee is driving it — not rented, not on the lot' },
  dirty:       { label: 'Dirty',          hint: 'Back from a customer, needs cleaning' },
  oos:         { label: 'Out of Service', hint: 'OOS — wrecked or mechanical issue, sitting in the shop' },
};
function setStage(vehicleId, stage, note, who, auto = false) {
  if (!STAGES[stage]) throw new HttpError(400, 'Unknown stage');
  const now = new Date().toISOString();
  db.prepare('UPDATE vehicles SET stage = ?, stage_note = ?, stage_at = ? WHERE id = ?').run(stage, note || null, now, vehicleId);
  db.prepare('INSERT INTO vehicle_stages (vehicle_id, stage, note, user_name, auto, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(vehicleId, stage, note || null, who || null, auto ? 1 : 0, now);
  GSHEET?.carChanged(vehicleId); // → today's color for the car on the RENTAL tab of the Google Sheet
}
// Automatic moves from jobs only go forward from the expected stage, so a car someone marked OOS is never touched.
function autoStage(vehicleId, from, to, note) {
  if (!vehicleId) return;
  const v = db.prepare('SELECT stage, status FROM vehicles WHERE id = ?').get(vehicleId);
  if (v && v.status !== 'retired' && from.includes(v.stage) && v.stage !== to) setStage(vehicleId, to, note, 'Automatic', true);
}

const VEHICLE_FIELDS = {
  unit: x => str(x, 40), year: int, make: x => str(x, 60), model: x => str(x, 60), color: x => str(x, 40),
  vin: x => str(x, 40), plate: x => str(x, 20), toll_tag: x => str(x, 60), status: x => (x === 'retired' ? 'retired' : 'active'),
  acquired_date: date, acquired_price: num, acquired_mileage: int, current_mileage: int,
  oil_interval_miles: int, oil_interval_days: int, last_oil_date: date, last_oil_mileage: int,
  registration_due: date, insurance_due: date, insurance_company: x => str(x, 80), insurance_policy: x => str(x, 80),
  oil_next_date: date, oil_next_mileage: int, fuel_level: x => (AGREEMENT.FUEL_LEVELS.includes(x) ? x : null),
  retired_date: date, sold_price: num, notes: x => str(x, 4000),
  location: x => (['AZ', 'DAL'].includes(String(x || '').toUpperCase()) ? String(x).toUpperCase() : null),
};
function cleanVehicle(body, existing = {}) {
  const v = {};
  for (const [k, fn] of Object.entries(VEHICLE_FIELDS)) v[k] = body[k] !== undefined ? fn(body[k]) : (k in existing ? existing[k] : fn(undefined));
  if (!v.unit) throw new HttpError(400, 'Unit number is required');
  return v;
}
function getVehicle(id) {
  const v = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
  if (!v) throw new HttpError(404, 'Vehicle not found');
  return v;
}
const OPEN_JOB = "status NOT IN ('completed', 'canceled')";
// The job a rental car is out on: open, the customer's car not back with them yet, and no RETURN DATE for the rental.
// (A job keeps its car in its history after that; only one job "has" a car at a time.)
const HAS_CAR = "status NOT IN ('completed', 'canceled', 'returning') AND COALESCE(return_date, '') = ''";
function summarize(v, settings) {
  const records = db.prepare('SELECT * FROM records WHERE vehicle_id = ? ORDER BY date DESC, id DESC').all(v.id);
  const due = dueItems(v, settings);
  const inc = rentalIncome(v.id), since = addDays(today(), -365);
  const recent = inc.jobs.filter(j => (j.when || '') >= since);
  const cost = costAnalysis(v, records, settings, today(), { total: inc.earned, last12: recent.reduce((t, j) => t + (j.paid ?? j.billed ?? 0), 0), rentals12: recent.length });
  const attention = v.status === 'retired' ? 'retired' : due.some(d => d.state === 'overdue') ? 'overdue' : due.some(d => d.state === 'soon') ? 'soon' : 'ok';
  const job = db.prepare(`SELECT id, customer_name, status FROM jobs WHERE rental_vehicle_id = ? AND ${HAS_CAR} ORDER BY id DESC LIMIT 1`).get(v.id);
  return { vehicle: v, due, cost, attention, records, currentJob: job ? { ...job, number: jobNumber(job.id) } : null };
}
function applyRecordToVehicle(vehicleId, rec, newDueDate) {
  const v = getVehicle(vehicleId);
  if (rec.mileage !== null && rec.mileage > (v.current_mileage || 0)) db.prepare('UPDATE vehicles SET current_mileage = ? WHERE id = ?').run(rec.mileage, vehicleId);
  if (rec.category === 'oil_change') recomputeLastOil(vehicleId);
  if (rec.category === 'registration' && newDueDate) db.prepare('UPDATE vehicles SET registration_due = ? WHERE id = ?').run(newDueDate, vehicleId);
  if (rec.category === 'insurance' && newDueDate) db.prepare('UPDATE vehicles SET insurance_due = ? WHERE id = ?').run(newDueDate, vehicleId);
}
function recomputeLastOil(vehicleId) {
  const last = db.prepare("SELECT date, mileage FROM records WHERE vehicle_id = ? AND category = 'oil_change' ORDER BY date DESC, id DESC LIMIT 1").get(vehicleId);
  if (!last) return;
  const v = getVehicle(vehicleId);
  db.prepare('UPDATE vehicles SET last_oil_date = ?, last_oil_mileage = ?, oil_next_date = NULL, oil_next_mileage = NULL WHERE id = ?').run(last.date, last.mileage ?? v.current_mileage, vehicleId);
}

route('GET', '/api/meta', WITH_TECH, (req, res) => send(res, 200, {
  categories: CATEGORIES, today: today(), emailProvider: provider(), storage: storage.mode(),
  inspectionTypes: INSPECTION_TYPES, jobStatuses: JOB_STATUSES, signoffText: getSettings().signoff_text, stages: STAGES,
  agreement: { ...AGREEMENT, FUEL_TEXT: AGREEMENT.fuelPolicy(getSettings().fuel_service_fee) }, carDiagram: CAR_DIAGRAM,
  authForm: { authText: SIGNUP_FORM.authText(), dtp: SIGNUP_FORM.dtp(), facilities: SIGNUP_FORM.facilities() }, company: BRAND.profile(),
  insurers: db.prepare("SELECT name FROM vendors WHERE type = 'insurance' AND active = 1 ORDER BY name COLLATE NOCASE").all().map(v => v.name),
  pickupWindows: db.prepare("SELECT value FROM lists WHERE list_key = 'pickup_window' ORDER BY sort, id").all().map(r => r.value),
  // choices for the job form (the company's own lists, Settings → Lists)
  lists: Object.fromEntries(['job_type', 'roof_type', 'roof_layers', 'roof_pitch', 'stories', 'gutters', 'deductible', 'salesperson']
    .map(k => [k, db.prepare('SELECT value FROM lists WHERE list_key = ? ORDER BY sort, id').all(k).map(r => r.value)])),
  jobCostTypes: JOB_COST_TYPES, docKinds: GRID.DOC_KINDS, vehicleDocKinds: GRID.VEHICLE_DOC_KINDS,
}));
route('GET', '/api/vehicles', STAFF, (req, res) => {
  const s = getSettings();
  send(res, 200, db.prepare("SELECT * FROM vehicles").all().sort((a, b) => (a.status === 'retired') - (b.status === 'retired') || byUnit(a, b))
    .map(v => { const { records, ...rest } = summarize(v, s); return { ...rest, lastRecord: records[0] || null }; }));
});
route('POST', '/api/vehicles', STAFF, async (req, res, p, me) => {
  const body = await readBody(req);
  const s = getSettings(), v = cleanVehicle(body);
  unitClash(v.unit);
  if (v.oil_interval_miles === null) v.oil_interval_miles = Number(s.default_oil_miles) || 5000;
  if (v.oil_interval_days === null) v.oil_interval_days = Number(s.default_oil_days) || 180;
  if (v.current_mileage === null) v.current_mileage = v.acquired_mileage ?? 0;
  if (v.acquired_mileage === null) v.acquired_mileage = v.current_mileage;
  const cols = Object.keys(v);
  const r = db.prepare(`INSERT INTO vehicles (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => v[c]));
  setStage(Number(r.lastInsertRowid), STAGES[body.stage] ? body.stage : 'detailed', 'Added to fleet', me.name);
  GSHEET?.carChanged(Number(r.lastInsertRowid));
  send(res, 201, { id: Number(r.lastInsertRowid) });
});
route('POST', '/api/vehicles/:id/stage', STAFF, async (req, res, p, me) => {
  const id = Number(p.id); getVehicle(id);
  const b = await readBody(req);
  setStage(id, b.stage, str(b.note, 300), me.name);
  send(res, 200, { ok: true });
});
// ---------- valet app: the Cars board (stage of every rental car; valets move cars Dirty <-> Detailed, or Out of Service) ----------
const VALET_STAGES = ['dirty', 'detailed', 'oos'];
route('GET', '/api/valet/fleet', ANY, (req, res) => {
  const cars = db.prepare("SELECT id, unit, year, make, model, color, plate, stage, stage_note, stage_at, fuel_level, fuel_at, current_mileage, toll_tag FROM vehicles WHERE status != 'retired' AND sale_status IS NULL").all()
    .sort(byUnit).map(v => {
      const job = db.prepare(`SELECT id, job_no, customer_name, scheduled_date, scheduled_time, status FROM jobs WHERE rental_vehicle_id = ? AND ${HAS_CAR} ORDER BY id DESC LIMIT 1`).get(v.id);
      const by = db.prepare('SELECT user_name FROM vehicle_stages WHERE vehicle_id = ? ORDER BY id DESC LIMIT 1').get(v.id)?.user_name || null;
      return { ...v, stage_by: by, job: job ? { id: job.id, number: job.job_no || jobNumber(job.id), customer_name: job.customer_name, scheduled_date: job.scheduled_date, scheduled_time: job.scheduled_time, status: job.status } : null };
    });
  send(res, 200, { cars, stages: STAGES, valetStages: VALET_STAGES });
});
route('POST', '/api/valet/fleet/:id/stage', ANY, async (req, res, p, me) => {
  const v = getVehicle(Number(p.id)), b = await readBody(req);
  if (v.status === 'retired' || v.sale_status) throw new HttpError(400, 'That car is not in the rental fleet');
  if (!VALET_STAGES.includes(b.stage)) throw new HttpError(400, 'Valets can set Dirty, Detailed or Out of Service');
  const note = str(b.note, 300);
  if (b.stage === 'oos' && !note) throw new HttpError(400, "Say what's wrong (e.g. flat tire, check-engine light)");
  if (v.stage === b.stage && !note) return send(res, 200, { ok: true });
  setStage(v.id, b.stage, note || (b.stage === 'detailed' ? 'Cleaned / ready' : null), me.name);
  pushTo(staffIds(), 'fleet', { id: v.id, stage: b.stage });
  send(res, 200, { ok: true });
});
route('GET', '/api/vehicles/:id', STAFF, (req, res, p) => {
  const out = summarize(getVehicle(Number(p.id)), getSettings());
  out.stageLog = db.prepare('SELECT * FROM vehicle_stages WHERE vehicle_id = ? ORDER BY id DESC LIMIT 50').all(Number(p.id));
  out.oosDays = db.prepare(`SELECT stage, created_at FROM vehicle_stages WHERE vehicle_id = ? ORDER BY id`).all(Number(p.id))
    .reduce((acc, row, i, arr) => {
      if (row.stage !== 'oos') return acc;
      const end = arr[i + 1] ? Date.parse(arr[i + 1].created_at) : Date.now();
      return acc + (end - Date.parse(row.created_at)) / 86400000;
    }, 0);
  const files = db.prepare('SELECT rf.id, rf.record_id, rf.mime FROM receipt_files rf JOIN records r ON r.id = rf.record_id WHERE r.vehicle_id = ? ORDER BY rf.id').all(Number(p.id));
  out.records = out.records.map(r => ({ ...r, receipts: files.filter(f => f.record_id === r.id).map(f => ({ id: f.id, url: `/api/receipt-files/${f.id}`, pdf: f.mime === 'application/pdf' })) }));
  out.jobs = db.prepare(`SELECT j.id, j.customer_name, j.status, j.scheduled_date,
      (SELECT COUNT(*) FROM inspections i WHERE i.job_id = j.id AND i.status = 'signed') AS signed_count
    FROM jobs j WHERE j.rental_vehicle_id = ? ORDER BY j.id DESC LIMIT 50`).all(Number(p.id)).map(j => ({ ...j, number: jobNumber(j.id) }));
  send(res, 200, out);
});
// "R-08", "R08" and "r 08" count as the same unit number
function unitClash(unit, excludeId = 0) {
  const norm = u => String(u || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hit = db.prepare('SELECT id, unit, year, make, model FROM vehicles WHERE id != ?').all(excludeId).find(v => norm(v.unit) === norm(unit));
  if (hit) throw new HttpError(409, `Unit ${hit.unit} is already used by the ${[hit.year, hit.make, hit.model].filter(Boolean).join(' ')} — pick another number`);
}
route('PUT', '/api/vehicles/:id', STAFF, async (req, res, p) => {
  const id = Number(p.id), v = cleanVehicle(await readBody(req), getVehicle(id));
  if (v.unit) unitClash(v.unit, id);
  if (v.status === 'retired' && !v.retired_date) v.retired_date = today();
  const cols = Object.keys(v);
  db.prepare(`UPDATE vehicles SET ${cols.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...cols.map(c => v[c]), id);
  GSHEET?.carChanged(id);
  send(res, 200, { ok: true });
});
// ---------- VIN scan + lookup ----------
const VIN = require('./src/vin');
route('GET', '/api/vin/(?<vin>[A-Za-z0-9 -]{11,24})', EVERYONE, async (req, res, p) => send(res, 200, await VIN.decode(p.vin)));
// Fill a job's empty year/make/model/vehicle from its VIN (after any save that changes the VIN)
async function fillJobFromVin(id, { overwrite = false } = {}) {
  const j = db.prepare('SELECT id, cust_vin, cust_year, cust_make, cust_model, vehicle FROM jobs WHERE id = ?').get(id);
  if (!j || !j.cust_vin) return null;
  const d = await VIN.decode(j.cust_vin);
  if (!d.ok) return d;
  const set = {};
  if (overwrite || !j.cust_year) set.cust_year = d.year;
  if (overwrite || !j.cust_make) set.cust_make = d.make;
  if (overwrite || !j.cust_model) set.cust_model = d.model;
  if (overwrite || !j.vehicle) set.vehicle = [d.year, d.make, d.model, d.trim].filter(Boolean).join(' ').toUpperCase();
  const cols = Object.keys(set).filter(k => set[k] != null);
  if (cols.length) { db.prepare(`UPDATE jobs SET ${cols.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...cols.map(c => set[c]), id); pushGrid(id); }
  return d;
}
const vinChanged = (id, before) => { const after = db.prepare('SELECT cust_vin FROM jobs WHERE id = ?').get(id)?.cust_vin; if (after && after !== before?.cust_vin) fillJobFromVin(id).catch(() => {}); };
// The valet scanned the customer car's VIN on the phone
route('POST', '/api/jobs/:id/vin', ANY, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  const vin = VIN.clean(b.vin);
  if (!vin) throw new HttpError(400, "That doesn't look like a 17-character VIN");
  const before = job.cust_vin;
  db.prepare('UPDATE jobs SET cust_vin = ? WHERE id = ?').run(vin, job.id);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(job.id, 'cust_vin', before || null, vin, me.name + ' (scanned)');
  const d = await fillJobFromVin(job.id, { overwrite: !!b.overwrite });
  pushGrid(job.id);
  send(res, 200, { vin, decoded: d, job: loadJob(job.id, me) });
});

// ---------- parts orders & body shop requests ----------
const PARTS = require('./src/parts');
let DEALER = null; // src/dealer-orders.js (parts orders emailed to the dealer from service@), set up further down
// A note in a job's chat from the system, pushed to the office
function jobChat(jobId, body, title) {
  const mr = db.prepare('INSERT INTO messages (thread_key, job_id, sender_id, sender_name, body) VALUES (?, ?, NULL, ?, ?)').run(`job:${jobId}`, jobId, 'Parts desk', body);
  const j = db.prepare('SELECT id, customer_name FROM jobs WHERE id = ?').get(jobId);
  pushTo(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id), 'message',
    { ...msgOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(mr.lastInsertRowid))), thread_title: title || `${jobNumber(jobId)} · ${j?.customer_name || ''}` });
}
const escHtml = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Photos of the needed parts on an order (job documents of kind parts_photo), oldest first
const prPhotos = id => db.prepare('SELECT id, filename FROM documents WHERE part_request_id = ? ORDER BY id').all(id).map(d => ({ id: d.id, filename: d.filename, url: `/api/part-photos/${d.id}` }));
const prOut = r => ({ ...r, parts: JSON.parse(r.parts || '[]'), mouldings: JSON.parse(r.mouldings || '[]'), kind_label: PARTS.KINDS[r.kind], status_label: PARTS.STATUSES[r.status], photos: prPhotos(r.id) });
function prSummary(r, job) {
  const lines = [[`${PARTS.KINDS[r.kind]} — Job ${job.job_no || jobNumber(job.id)} · ${job.customer_name}`]];
  const add = (k, v) => { if (v && (!Array.isArray(v) || v.length)) lines.push([k, Array.isArray(v) ? v.join(', ') : v]); };
  add('Job #', job.job_no || jobNumber(job.id)); add('Tech', r.tech); add('Vehicle', r.vehicle); add('VIN', r.vin);
  if (r.kind === 'parts') { add('Parts', [...r.parts, r.other_part && 'Other: ' + r.other_part].filter(Boolean)); add('Supplement needed for', r.supp_parts); add('Misc parts', r.misc_parts); add('Prior damage', r.prior_damage); add('Mouldings', r.mouldings); }
  else { add('Reason body shop needed', r.reason); add('Photos uploaded to CCC', r.ccc_photos); }
  add('Notes', r.notes); add('Sent by', r.created_by_name);
  return lines;
}
route('GET', '/api/parts/form', [...STAFF, 'tech'], (req, res) => send(res, 200, { parts: PARTS.PARTS, mouldings: PARTS.MOULDINGS, statuses: PARTS.STATUSES, kinds: PARTS.KINDS,
  techs: db.prepare("SELECT value FROM lists WHERE list_key = 'tech' ORDER BY sort, id").all().map(r => r.value) }));
route('GET', '/api/jobs/:id/part-requests', [...STAFF, 'tech'], (req, res, p, me) => {
  const job = loadJob(Number(p.id), me);
  send(res, 200, db.prepare('SELECT * FROM part_requests WHERE job_id = ? ORDER BY id DESC').all(job.id).map(prOut));
});
route('POST', '/api/jobs/:id/part-requests', [...STAFF, 'tech'], async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  const kind = b.kind === 'bodyshop' ? 'bodyshop' : 'parts';
  const r = {
    job_id: job.id, kind, tech: str(b.tech, 80), vin: VIN.clean(b.vin) || str(b.vin, 40), vehicle: str(b.vehicle, 120),
    parts: JSON.stringify((Array.isArray(b.parts) ? b.parts : []).filter(x => PARTS.PARTS.includes(x))),
    other_part: str(b.other_part, 200), supp_parts: str(b.supp_parts, 1000), misc_parts: str(b.misc_parts, 1000), prior_damage: str(b.prior_damage, 1000),
    mouldings: JSON.stringify([...(Array.isArray(b.mouldings) ? b.mouldings : []).filter(x => PARTS.MOULDINGS.includes(x)), ...(b.moulding_other ? ['Other: ' + str(b.moulding_other, 80)] : [])]),
    reason: str(b.reason, 2000), ccc_photos: str(b.ccc_photos, 120), notes: str(b.notes, 2000), created_by: me.id, created_by_name: me.name,
  };
  if (kind === 'parts') {
    if (!r.tech || !r.vin || !r.vehicle) throw new HttpError(400, 'Job #, VIN, tech and make/model are required');
    if (r.parts === '[]' && !r.other_part && !r.misc_parts) throw new HttpError(400, 'Check at least one part (or fill in Other / Misc parts)');
  } else if (!r.reason) throw new HttpError(400, 'Enter the reason the body shop is needed');
  const cols = Object.keys(r);
  const id = Number(db.prepare(`INSERT INTO part_requests (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => r[c])).lastInsertRowid);
  const row = prOut(db.prepare('SELECT * FROM part_requests WHERE id = ?').get(id));
  partsTouched(id); // → the PARTS tab on the Google Sheet, and PARTS ORDERED / ETA on the job's row
  const lines = prSummary(row, job);
  // Note in the job chat so everyone on the job sees it
  const chat = lines.map(l => l.length > 1 ? `${l[0]}: ${l[1]}` : l[0]).filter(l => !/^(Job #|Sent by):/.test(l)).join('\n');
  const mr = db.prepare('INSERT INTO messages (thread_key, job_id, sender_id, sender_name, body) VALUES (?, ?, ?, ?, ?)').run(`job:${job.id}`, job.id, me.id, me.name, '📦 ' + chat);
  pushTo(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id), 'message', { ...msgOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(mr.lastInsertRowid))), thread_title: `${jobNumber(job.id)} · ${job.customer_name}` });
  // Parts orders go straight to the dealer for that make when they can (src/dealer-orders.js)
  const dealer = kind === 'parts' && DEALER ? await DEALER.onNewOrder(id).catch(e => ({ sent: false, reason: e.message })) : { sent: false };
  if (dealer.sent) {
    const sent = db.prepare('SELECT emailed_to FROM part_requests WHERE id = ?').get(id);
    jobChat(job.id, `✉️ Parts order emailed to ${dealer.vendor} (${sent.emailed_to}). Their reply will show up here.`);
    return send(res, 201, { ...prOut(db.prepare('SELECT * FROM part_requests WHERE id = ?').get(id)), dealer: dealer.vendor, email_set: true });
  }
  if (dealer.reason) lines.push(['⚠ Dealer', dealer.reason]);
  // Otherwise, email it to whoever orders the parts / handles body shop
  const to = String(getSettings()[kind === 'parts' ? 'parts_email' : 'bodyshop_email'] || '').split(/[,;\s]+/).filter(x => /@/.test(x));
  let emailed = null;
  if (to.length) {
    const htmlRows = lines.slice(1).map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#667;vertical-align:top;white-space:nowrap">${escHtml(k)}</td><td style="padding:4px 0"><b>${escHtml(v)}</b></td></tr>`).join('');
    try {
      await sendEmail({ to, subject: `${PARTS.KINDS[kind]} — Job ${job.job_no || jobNumber(job.id)} · ${row.vehicle || job.customer_name}`,
        text: lines.map(l => l.join(': ')).join('\n'), html: `<h2 style="font-family:sans-serif">${escHtml(lines[0][0])}</h2><table style="font-family:sans-serif;font-size:14px">${htmlRows}</table>` });
      emailed = to.join(', ');
      db.prepare('UPDATE part_requests SET emailed_to = ? WHERE id = ?').run(emailed, id);
    } catch (e) { console.error('[parts email]', e.message); }
  }
  send(res, 201, { ...prOut(db.prepare('SELECT * FROM part_requests WHERE id = ?').get(id)), emailed_to: emailed, email_set: to.length > 0, dealer_note: dealer.reason || null });
});
route('GET', '/api/part-requests', STAFF, (req, res, p, me, url) => {
  const status = url.searchParams.get('status') || 'open', kind = url.searchParams.get('kind') || '';
  const where = [], args = [];
  if (status === 'open') where.push("r.status IN ('requested', 'ordered')"); else if (status !== 'all') { where.push('r.status = ?'); args.push(status); }
  if (kind) { where.push('r.kind = ?'); args.push(kind); }
  send(res, 200, db.prepare(`SELECT r.*, j.job_no, j.customer_name FROM part_requests r JOIN jobs j ON j.id = r.job_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.id DESC LIMIT 500`).all(...args).map(prOut));
});
route('PATCH', '/api/part-requests/:id', STAFF, async (req, res, p, me) => {
  const b = await readBody(req), r = db.prepare('SELECT * FROM part_requests WHERE id = ?').get(Number(p.id));
  if (!r) throw new HttpError(404, 'Request not found');
  const sets = {};
  if (b.status !== undefined) {
    if (!PARTS.STATUSES[b.status]) throw new HttpError(400, 'Unknown status');
    if (b.status !== r.status) Object.assign(sets, { status: b.status, status_at: new Date().toISOString(), status_by: me.name });
    // Marked ordered with nothing in "Parts ordered" yet: fill it the way the sheet does ("11/20/2026 MH")
    if (b.status === 'ordered' && !r.ordered_note && b.ordered_note === undefined) {
      const d = new Date().toLocaleDateString('en-US', { timeZone: TZ });
      sets.ordered_note = `${d} ${String(me.name || '').split(/\s+/).map(w => w[0] || '').join('').toUpperCase()}`.trim();
    }
  }
  for (const k of ['ordered_note', 'eta', 'dealership', 'salesman', 'store_phone']) if (b[k] !== undefined) sets[k] = str(b[k], 200);
  if (b.glass !== undefined) sets.glass = b.glass === true || b.glass === 'on' || b.glass === 1 || b.glass === '1' ? 1 : 0;
  if (Object.keys(sets).length) {
    db.prepare(`UPDATE part_requests SET ${Object.keys(sets).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(sets), r.id);
    partsTouched(r.id);
  }
  send(res, 200, prOut(db.prepare('SELECT * FROM part_requests WHERE id = ?').get(r.id)));
});

// ---- photos of the needed parts ----
// The tech (or the office) adds photos to a parts order, from the camera or the phone's photos. Each is saved as a job
// document of kind "Parts photo" linked to the order, so it shows with the order on the Parts page and the job, sits in
// the job's Documents, and goes to the job's folder in Google Drive like any other document.
const PART_PHOTO_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };
function partPhotoType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buf.slice(4, 8).toString() === 'ftyp' && /heic|heix|mif1|hevc/.test(buf.slice(8, 12).toString())) return 'heic';
  return null;
}
route('POST', '/api/part-requests/:id/photos', [...STAFF, 'tech'], async (req, res, p, me) => {
  const r = db.prepare('SELECT * FROM part_requests WHERE id = ?').get(Number(p.id));
  if (!r) throw new HttpError(404, 'Parts order not found');
  const job = loadJob(r.job_id, me);
  if (db.prepare('SELECT COUNT(*) AS n FROM documents WHERE part_request_id = ?').get(r.id).n >= 20) throw new HttpError(400, 'This order already has 20 photos');
  const buf = await readRaw(req, 15e6);
  if (!buf.length) throw new HttpError(400, 'The photo is empty');
  const ext = partPhotoType(buf);
  if (!ext) throw new HttpError(400, 'Photos must be JPEG, PNG, WebP or HEIC');
  const no = job.job_no || jobNumber(job.id), n = db.prepare('SELECT COUNT(*) AS n FROM documents WHERE part_request_id = ?').get(r.id).n + 1;
  const docId = await saveDocument(job.id, buf, `${no} parts order ${r.id} photo ${n}.${ext}`,
    { kind: 'parts_photo', note: `${PARTS.KINDS[r.kind] || 'Parts order'} #${r.id}${r.tech ? ' · ' + r.tech : ''}`, source: 'upload', by: me.name });
  db.prepare('UPDATE documents SET part_request_id = ? WHERE id = ?').run(r.id, docId);
  send(res, 201, { id: docId, photos: prPhotos(r.id) });
});
// Open a parts photo: the office, and the techs on that job (techs can't open other job documents)
route('GET', '/api/part-photos/:id', [...STAFF, 'tech'], async (req, res, p, me, url) => {
  const d = db.prepare('SELECT * FROM documents WHERE id = ? AND part_request_id IS NOT NULL').get(Number(p.id));
  if (!d) throw new HttpError(404, 'Photo not found');
  loadJob(d.job_id, me);
  const disp = url.searchParams.get('download') ? 'attachment' : 'inline';
  send(res, 200, await storage.get(d.storage_key), { 'Content-Type': d.mime || PART_PHOTO_TYPES.jpg, 'Content-Disposition': `${disp}; filename="${d.filename.replace(/"/g, '')}"`, 'Cache-Control': 'private, max-age=3600' });
});

// A parts order changed: its row on the PARTS tab, and the job's PARTS ORDERED / PARTS ETA (Customers sheet + Google Sheet).
// fromSheet: the change came from the sheet's PARTS tab, so only the job's row goes out.
function partsTouched(id, { fromSheet = false } = {}) {
  const r = db.prepare('SELECT job_id, kind, status, ordered_msg_id FROM part_requests WHERE id = ?').get(Number(id));
  if (!r || r.kind !== 'parts') return;
  if (!fromSheet) GSHEET?.partReqChanged(Number(id));
  pushGrid(r.job_id);
  if (r.status === 'ordered' && !r.ordered_msg_id) partsOrderedSoon(Number(id));
}

// "Parts ordered" → the job's chat, for the techs: which parts, when, who ordered, ETA and dealer when known.
// Waits a minute after the order is marked Ordered, so an ETA or dealer typed right after makes it into the message.
// Posted once per order (ordered_msg_id); orders still waiting after a restart are posted then.
const PARTS_MSG_DELAY = Number(process.env.PARTS_MSG_DELAY_MS ?? 60000);
const partsMsgTimers = new TENANCY.CompanyMap();
function partsOrderedSoon(id) {
  if (partsMsgTimers.has(id)) return;
  partsMsgTimers.set(id, setTimeout(() => { partsMsgTimers.delete(id); try { postPartsOrdered(id); } catch (e) { console.error('[parts ordered message]', e.message); } }, PARTS_MSG_DELAY));
}
function postPartsOrdered(id) {
  const r = db.prepare("SELECT * FROM part_requests WHERE id = ? AND kind = 'parts'").get(id);
  if (!r || r.ordered_msg_id || !['ordered', 'received', 'done'].includes(r.status)) return null;
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(r.job_id);
  if (!job) return null;
  const x = prOut(r);
  const parts = [...x.parts, x.other_part && 'Other: ' + x.other_part].filter(Boolean);
  const when = r.ordered_at ? new Date(r.ordered_at).toLocaleString('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(',', '') : '';
  const lines = [`🔩 Parts ordered — ${jobNumber(job.id)}${r.vehicle ? ' · ' + r.vehicle : ''}`,
    parts.length ? parts.join(', ') : 'Parts order',
    x.misc_parts && 'Misc: ' + x.misc_parts, x.supp_parts && 'Supplement: ' + x.supp_parts, x.mouldings.length && 'Mouldings: ' + x.mouldings.join(', '),
    [when && `Ordered ${when}${r.ordered_by ? ' by ' + r.ordered_by : ''}`, r.eta && 'ETA ' + r.eta, r.dealership && 'From ' + r.dealership].filter(Boolean).join(' · '),
    r.tech && `${r.tech}: your parts are on order.`].filter(Boolean);
  const body = lines.join('\n');
  const mr = db.prepare('INSERT INTO messages (thread_key, job_id, sender_id, sender_name, body) VALUES (?, ?, NULL, ?, ?)').run(`job:${job.id}`, job.id, r.ordered_by || 'Parts desk', body);
  db.prepare('UPDATE part_requests SET ordered_msg_id = ? WHERE id = ?').run(Number(mr.lastInsertRowid), id);
  const msg = msgOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(mr.lastInsertRowid)));
  // the job's techs (TECH column) plus whoever is named as tech on the order, like "Parts arrived"
  const techs = db.prepare("SELECT id, name FROM users WHERE active = 1 AND role = 'tech'").all()
    .filter(u => isTechOf(job, u) || (r.tech && isTechOf({ tech: r.tech }, u))).map(u => u.id);
  const staff = db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id);
  pushTo([...staff, job.valet_id, ...techs].filter(Boolean), 'message', { ...msg, thread_title: `${jobNumber(job.id)} · ${job.customer_name}` });
  for (const uid of techs) push.notify([uid], { title: `Parts ordered · ${jobNumber(job.id)}`, body: lines.slice(1).join(' · ').slice(0, 180), url: `/driver#/chat/job:${job.id}`, tag: 'chat-job:' + job.id }).catch(() => {});
  return msg;
}
// after a restart: orders marked Ordered in the last two days whose message hadn't gone yet
setTimeout(() => { for (const r of db.prepare("SELECT id FROM part_requests WHERE kind = 'parts' AND status = 'ordered' AND ordered_msg_id IS NULL AND ordered_at >= ?").all(new Date(Date.now() - 2 * 86400000).toISOString())) partsOrderedSoon(r.id); }, 5000).unref?.();

// ---------- receipts ----------
let PARTS_CATALOG = null; // src/partscatalog.js, set up further down
let RETURNS = null; // src/returns.js (parts going back to the dealer), set up further down
// (keys kept from the car shop so saved costs keep their type)
const JOB_COST_TYPES = { parts: 'Materials', sublet: 'Subcontractor / crew labor', detail: 'Dumpster / haul-off', tow: 'Permit', glass: 'Gutters / siding / windows', paint_supplies: 'Supplies', fuel: 'Fuel', other: 'Other' };
async function saveReceiptFile(req, me, link) {
  const type = String(req.headers['content-type'] || '').split(';')[0];
  const buf = await readRaw(req, 15e6);
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8, isPng = buf[0] === 0x89 && buf[1] === 0x50, isPdf = buf.slice(0, 4).toString() === '%PDF';
  if (!isJpg && !isPng && !isPdf) throw new HttpError(400, 'Receipt must be a photo (JPEG/PNG) or a PDF');
  const mime = isPdf ? 'application/pdf' : isJpg ? 'image/jpeg' : 'image/png';
  const key = `receipts/${new Date().toISOString().slice(0, 7)}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${isPdf ? 'pdf' : isJpg ? 'jpg' : 'png'}`;
  await storage.put(key, buf, mime);
  const id = db.prepare('INSERT INTO receipt_files (record_id, job_cost_id, office_expense_id, storage_key, mime, uploaded_by, uploaded_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(link.record_id || null, link.job_cost_id || null, link.office_expense_id || null, key, mime, me.id, me.name).lastInsertRowid;
  return { id: Number(id), url: `/api/receipt-files/${id}`, pdf: isPdf, type };
}
const mayAddFiles = (row, me) => { if (me.role === 'valet' && row.created_by !== me.id) throw new HttpError(403, 'You can only add receipts to entries you made'); };
// Fleet expense with a receipt (valets can add these from the phone)
route('GET', '/api/receipts/cars', ANY, (req, res) => send(res, 200,
  db.prepare("SELECT id, unit, year, make, model, color, vin, current_mileage FROM vehicles WHERE status != 'retired'").all().sort(byUnit)));
route('POST', '/api/receipts/vehicle', ANY, async (req, res, p, me) => {
  const b = await readBody(req);
  const v = b.vehicle_id ? getVehicle(int(b.vehicle_id)) : findVehicleByFleetNo(b.fleet_no);
  const cost = num(b.cost);
  if (!(cost >= 0) || cost === null) throw new HttpError(400, 'Enter the amount on the receipt');
  const rec = { date: date(b.date) || today(), category: CATEGORIES[b.category] ? b.category : 'other', description: str(b.description, 1000), mileage: int(b.mileage), cost, vendor: str(b.vendor, 120) };
  send(res, 201, { id: addRecord(v.id, rec, b, me), unit: v.unit });
});
route('POST', '/api/records/:id/files', ANY, async (req, res, p, me) => {
  const rec = db.prepare('SELECT * FROM records WHERE id = ?').get(Number(p.id));
  if (!rec) throw new HttpError(404, 'Expense not found');
  mayAddFiles(rec, me);
  send(res, 201, await saveReceiptFile(req, me, { record_id: rec.id }));
});
// Checks received on a job (initial estimate payment + supplements = the job total used for tech and sales pay)
route('GET', '/api/jobs/:id/payments', STAFF, (req, res, p, me) => {
  const job = loadJob(Number(p.id), me);
  const rows = db.prepare('SELECT * FROM job_payments WHERE job_id = ? ORDER BY date, id').all(job.id);
  send(res, 200, { kinds: GRID.PAYMENT_KINDS, payments: rows, job_total: Math.round(rows.filter(r => GRID.JOB_TOTAL_KINDS.includes(r.kind)).reduce((t, r) => t + r.amount, 0) * 100) / 100 });
});
route('POST', '/api/jobs/:id/payments', STAFF, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  const amount = num(b.amount);
  if (amount === null || !(amount > 0)) throw new HttpError(400, 'Enter the check amount');
  const kind = GRID.PAYMENT_KINDS[b.kind] ? b.kind : 'initial', d = date(b.date) || today();
  const id = db.prepare('INSERT INTO job_payments (job_id, date, kind, amount, payer, ref, note, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(job.id, d, kind, amount, str(b.payer, 120), str(b.ref, 60), str(b.note, 500), me.name).lastInsertRowid;
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(job.id, 'checks', `${GRID.PAYMENT_KINDS[kind]} $${amount.toFixed(2)}`, me.name);
  if (!job.checks_received) db.prepare('UPDATE jobs SET checks_received = ? WHERE id = ?').run(d, job.id);
  pushGrid(job.id);
  send(res, 201, { id: Number(id) });
});
route('DELETE', '/api/job-payments/:id', STAFF, (req, res, p, me) => {
  const r = db.prepare('SELECT * FROM job_payments WHERE id = ?').get(Number(p.id));
  if (!r) throw new HttpError(404, 'Payment not found');
  loadJob(r.job_id, me);
  db.prepare('DELETE FROM job_payments WHERE id = ?').run(r.id);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, NULL, ?)').run(r.job_id, 'checks', `Removed ${GRID.PAYMENT_KINDS[r.kind] || r.kind} $${r.amount.toFixed(2)}`, me.name);
  pushGrid(r.job_id);
  send(res, 200, { ok: true });
});

// Parts orders on a job marked Received from a parts receipt; posts "parts arrived" in the job chat for the tech
function receivePartOrders(job, ids, costId, vendor, me, notify) {
  const orders = [...new Set(ids.map(Number))].map(x => db.prepare("SELECT * FROM part_requests WHERE id = ? AND job_id = ? AND kind = 'parts' AND status IN ('requested', 'ordered')").get(x, job.id)).filter(Boolean);
  if (!orders.length) return [];
  const at = new Date().toISOString();
  for (const r of orders) {
    db.prepare("UPDATE part_requests SET status = 'received', status_at = ?, status_by = ?, received_cost_id = ? WHERE id = ?").run(at, me.name, costId, r.id);
    partsTouched(r.id); // → turns the row green on the PARTS tab
  }
  if (notify) {
    const what = orders.map(r => { const x = prOut(r); return [...x.parts, x.other_part && 'Other: ' + x.other_part, x.misc_parts].filter(Boolean).join(', '); }).filter(Boolean).join('; ');
    const car = orders.find(r => r.vehicle)?.vehicle || '';
    const from = vendor || orders.find(r => r.dealership)?.dealership || '';
    const names = [...new Set(orders.map(r => r.tech).filter(Boolean))];
    const body = `📦 Parts arrived — ${jobNumber(job.id)}${car ? ' · ' + car : ''}\n${what || 'Parts order'}${from ? `\nFrom ${from}` : ''}${names.length ? `\n${names.join(', ')}: your parts are here.` : ''}\nThe receipt is on the job.`;
    const mr = db.prepare('INSERT INTO messages (thread_key, job_id, sender_id, sender_name, body) VALUES (?, ?, ?, ?, ?)').run(`job:${job.id}`, job.id, me.id, me.name, body);
    const msg = msgOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(mr.lastInsertRowid)));
    // the job's techs (TECH column) plus whoever is named as tech on the order
    const techs = db.prepare("SELECT id, name FROM users WHERE active = 1 AND role = 'tech'").all()
      .filter(u => isTechOf(job, u) || orders.some(r => r.tech && isTechOf({ tech: r.tech }, u))).map(u => u.id);
    const staff = db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id);
    pushTo([...staff, job.valet_id, ...techs].filter(Boolean), 'message', { ...msg, thread_title: `${jobNumber(job.id)} · ${job.customer_name}` });
    for (const uid of techs.filter(x => x !== me.id)) push.notify([uid], { title: `Parts arrived · ${jobNumber(job.id)}`, body: body.split('\n').slice(1).join(' · ').slice(0, 180), url: `/driver#/chat/job:${job.id}`, tag: 'chat-job:' + job.id }).catch(() => {});
  }
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(job.id, 'parts', `${orders.length} parts order${orders.length > 1 ? 's' : ''} received (receipt)`, me.name);
  return orders;
}
// Costs on a customer job (parts, sublet, tow…) with receipts
const jobCostOut = c => ({ ...c, type_label: JOB_COST_TYPES[c.category] || c.category || 'Other',
  receipts: db.prepare('SELECT id, mime FROM receipt_files WHERE job_cost_id = ? ORDER BY id').all(c.id).map(f => ({ id: f.id, url: `/api/receipt-files/${f.id}`, pdf: f.mime === 'application/pdf' })) });
route('GET', '/api/jobs/:id/costs', ANY, (req, res, p, me) => {
  const job = loadJob(Number(p.id), me);
  send(res, 200, { types: JOB_COST_TYPES, costs: db.prepare('SELECT * FROM job_costs WHERE job_id = ? ORDER BY date DESC, id DESC').all(job.id).map(jobCostOut) });
});
route('POST', '/api/jobs/:id/costs', ANY, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  const amount = num(b.amount);
  if (amount === null || !(amount >= 0)) throw new HttpError(400, 'Enter the amount on the receipt');
  const category = JOB_COST_TYPES[b.category] ? b.category : 'other';
  const id = Number(db.prepare('INSERT INTO job_costs (job_id, date, category, amount, vendor, note, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(job.id, date(b.date) || today(), category, amount, str(b.vendor, 120), str(b.note, 1000), me.id, me.name).lastInsertRowid);
  // A parts receipt can close out the parts orders it paid for: they go to Received and the tech is told in the job chat
  const received = STAFF.includes(me.role) && category === 'parts' && Array.isArray(b.receive_ids)
    ? receivePartOrders(job, b.receive_ids, id, str(b.vendor, 120), me, b.notify !== false && b.notify !== 'off') : [];
  send(res, 201, { id, job_no: job.job_no || jobNumber(job.id), received: received.length });
});
route('POST', '/api/job-costs/:id/files', ANY, async (req, res, p, me) => {
  const c = db.prepare('SELECT * FROM job_costs WHERE id = ?').get(Number(p.id));
  if (!c) throw new HttpError(404, 'Job cost not found');
  loadJob(c.job_id, me); mayAddFiles(c, me);
  const f = await saveReceiptFile(req, me, { job_cost_id: c.id });
  PARTS_CATALOG?.receiptAdded(f.id); // parts receipts are read into the parts catalog in the background
  send(res, 201, f);
});
route('DELETE', '/api/job-costs/:id', STAFF, async (req, res, p) => {
  const c = db.prepare('SELECT * FROM job_costs WHERE id = ?').get(Number(p.id));
  if (!c) throw new HttpError(404, 'Job cost not found');
  const keys = db.prepare('SELECT storage_key FROM receipt_files WHERE job_cost_id = ?').all(c.id).map(r => r.storage_key);
  db.prepare('DELETE FROM job_costs WHERE id = ?').run(c.id);
  for (const k of keys) await storage.remove(k).catch(() => {});
  send(res, 200, { ok: true });
});
route('GET', '/api/receipt-files/:id', ANY, async (req, res, p, me) => {
  const f = db.prepare('SELECT * FROM receipt_files WHERE id = ?').get(Number(p.id));
  if (!f) throw new HttpError(404, 'Receipt not found');
  if (me.role === 'valet' && f.uploaded_by !== me.id) throw new HttpError(403, 'Not allowed');
  if (f.office_expense_id && me.role !== 'admin') throw new HttpError(403, 'Not allowed');
  send(res, 200, await storage.get(f.storage_key), { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': `inline; filename="receipt-${f.id}.${f.mime === 'application/pdf' ? 'pdf' : 'jpg'}"` });
});
route('DELETE', '/api/receipt-files/:id', STAFF, async (req, res, p, me) => {
  const f = db.prepare('SELECT * FROM receipt_files WHERE id = ?').get(Number(p.id));
  if (!f) throw new HttpError(404, 'Receipt not found');
  if (f.office_expense_id && me.role !== 'admin') throw new HttpError(403, 'Not allowed');
  db.prepare('DELETE FROM receipt_files WHERE id = ?').run(f.id);
  await storage.remove(f.storage_key).catch(() => {});
  send(res, 200, { ok: true });
});
// Every receipt in one list for the office / bookkeeper
route('GET', '/api/receipts', STAFF, (req, res, p, me, url) => {
  const from = date(url.searchParams.get('from')) || '0000-01-01', to = date(url.searchParams.get('to')) || '9999-12-31', kind = url.searchParams.get('kind') || 'all';
  const onlyWith = url.searchParams.get('with') === '1';
  const out = [];
  if (kind === 'all' || kind === 'fleet') for (const r of db.prepare(`SELECT r.*, v.unit, v.year, v.make, v.model FROM records r JOIN vehicles v ON v.id = r.vehicle_id WHERE r.date BETWEEN ? AND ? ORDER BY r.date DESC, r.id DESC`).all(from, to)) {
    const files = db.prepare('SELECT id, mime FROM receipt_files WHERE record_id = ? ORDER BY id').all(r.id);
    if (onlyWith && !files.length) continue;
    out.push({ kind: 'fleet', id: r.id, date: r.date, for_label: `${r.unit} · ${[r.year, r.make, r.model].filter(Boolean).join(' ')}`, link: `#/v/${r.vehicle_id}`,
      type: CATEGORIES[r.category]?.label || r.category, vendor: r.vendor, amount: r.cost, note: r.description, by: r.created_by_name,
      receipts: files.map(f => ({ id: f.id, url: `/api/receipt-files/${f.id}`, pdf: f.mime === 'application/pdf' })) });
  }
  if (kind === 'all' || kind === 'job') for (const c of db.prepare(`SELECT c.*, j.job_no, j.customer_name FROM job_costs c JOIN jobs j ON j.id = c.job_id WHERE c.date BETWEEN ? AND ? ORDER BY c.date DESC, c.id DESC`).all(from, to)) {
    const o = jobCostOut(c);
    if (onlyWith && !o.receipts.length) continue;
    out.push({ kind: 'job', id: c.id, date: c.date, for_label: `Job ${c.job_no || jobNumber(c.job_id)} · ${c.customer_name}`, link: `#/jobs/${c.job_id}`,
      type: o.type_label, vendor: c.vendor, amount: c.amount, note: c.note, by: c.created_by_name, receipts: o.receipts });
  }
  // DC office expenses (rent, utilities, supplies…) live in Accounting → Office expenses; admins only, like their receipt files
  if (me.role === 'admin' && (kind === 'all' || kind === 'office')) for (const x of db.prepare(`SELECT x.*, a.code, a.name AS account_name FROM office_expenses x JOIN acct_accounts a ON a.id = x.account_id WHERE x.date BETWEEN ? AND ? ORDER BY x.date DESC, x.id DESC`).all(from, to)) {
    const files = db.prepare('SELECT id, mime FROM receipt_files WHERE office_expense_id = ? ORDER BY id').all(x.id);
    if (onlyWith && !files.length) continue;
    out.push({ kind: 'office', id: x.id, date: x.date, for_label: 'DC office', link: '#/accounting/expenses',
      type: x.account_name, vendor: x.vendor, amount: x.amount / 100, note: x.note, by: x.created_by_name,
      receipts: files.map(f => ({ id: f.id, url: `/api/receipt-files/${f.id}`, pdf: f.mime === 'application/pdf' })) });
  }
  out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  send(res, 200, out);
});

// ---------- file paperwork by job number or fleet number ----------
// "F301", "#F301", "job f301", "F301.pdf" → the job. Fleet: "12", "#12", "DC 12", "dc-012" → the car whose unit is "DC 12".
const keyOf = s => String(s ?? '').toUpperCase().replace(/\.[A-Z0-9]{2,5}$/, '').replace(/^\s*(JOB|UNIT|FLEET|CAR)\b/, '').replace(/[^A-Z0-9]/g, '');
const fleetKey = s => keyOf(s).replace(/^(DC|R)(?=\d)/, '').replace(/^0+(?=\d)/, '');
function findJobByNo(no, me) {
  const k = keyOf(no);
  if (!k) throw new HttpError(400, 'Enter a job number');
  const rows = db.prepare('SELECT id, job_no FROM jobs').all();
  let hit = rows.find(j => keyOf(j.job_no) === k);
  if (!hit && /^\d+$/.test(k)) hit = rows.find(j => !j.job_no && String(1000 + j.id) === k);
  if (!hit) throw new HttpError(404, `No job number ${String(no).trim()}`);
  return loadJob(hit.id, me);
}
function findVehicleByFleetNo(no) {
  const k = fleetKey(no);
  if (!k) throw new HttpError(400, 'Enter a fleet number');
  const cars = db.prepare('SELECT * FROM vehicles').all().filter(v => fleetKey(v.unit) === k);
  const live = cars.filter(v => v.status !== 'retired');
  if (live.length === 1 || (cars.length === 1)) return live[0] || cars[0];
  if (!cars.length) throw new HttpError(404, `No rental car with fleet number ${String(no).trim()}`);
  throw new HttpError(400, `More than one car matches fleet number ${String(no).trim()} (${cars.map(v => v.unit).join(', ')}) — type it exactly as on the car`);
}
const vname_ = v => [v.year, v.make, v.model].filter(Boolean).join(' ');
// Preview what a number points to before uploading
route('GET', '/api/file/lookup', STAFF, (req, res, p, me, url) => {
  const q = url.searchParams;
  if (q.get('job_no') !== null) { const j = findJobByNo(q.get('job_no'), me); return send(res, 200, { kind: 'job', id: j.id, label: `Job ${j.job_no || jobNumber(j.id)} · ${j.customer_name}`, link: `#/jobs/${j.id}` }); }
  const v = findVehicleByFleetNo(q.get('fleet_no'));
  send(res, 200, { kind: 'vehicle', id: v.id, label: `${v.unit} · ${vname_(v)}${v.status === 'retired' ? ' (retired)' : ''}`, link: `#/v/${v.id}`, mileage: v.current_mileage });
});
// One file → the job's Documents
route('POST', '/api/file/job', STAFF, async (req, res, p, me, url) => {
  const q = url.searchParams, job = findJobByNo(q.get('job_no'), me);
  const buf = await readRaw(req, 30e6);
  if (!buf.length) throw new HttpError(400, 'The file is empty');
  const id = await saveDocument(job.id, buf, q.get('filename'), { kind: q.get('kind') || 'other', note: str(q.get('note'), 300), source: 'upload', by: me.name });
  send(res, 201, { id, job_id: job.id, label: `Job ${job.job_no || jobNumber(job.id)} · ${job.customer_name}` });
});
// Paperwork kept with a rental car
const vdocOut = d => ({ ...d, storage_key: undefined, kind_label: GRID.VEHICLE_DOC_KINDS[d.kind] || 'Other', url: `/api/vehicle-documents/${d.id}/file` });
async function saveVehicleDocBuf(v, buf, filename, { kind = 'other', note = null, by = null } = {}) {
  if (!buf.length) throw new HttpError(400, 'The file is empty');
  if (kind && kind !== 'other' && GRID.VEHICLE_DOC_KINDS[kind] && by !== 'Google Drive') filename = paperName(v.unit, GRID.VEHICLE_DOC_KINDS[kind], filename);
  const name = safeName(filename), ext = (name.split('.').pop() || '').toLowerCase(), mime = DOC_MIME[ext] || 'application/octet-stream';
  const key = `vehicles/${v.id}/documents/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}`;
  await storage.put(key, buf, mime);
  const r = db.prepare('INSERT INTO vehicle_documents (vehicle_id, storage_key, filename, mime, size, kind, note, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(v.id, key, name, mime, buf.length, GRID.VEHICLE_DOC_KINDS[kind] ? kind : 'other', note, by);
  return Number(r.lastInsertRowid);
}
async function saveVehicleDocument(v, req, q, me) {
  return saveVehicleDocBuf(v, await readRaw(req, 30e6), q.get('filename'), { kind: q.get('kind'), note: str(q.get('note'), 300), by: me.name });
}
route('POST', '/api/file/vehicle', STAFF, async (req, res, p, me, url) => {
  const v = findVehicleByFleetNo(url.searchParams.get('fleet_no'));
  send(res, 201, { id: await saveVehicleDocument(v, req, url.searchParams, me), vehicle_id: v.id, label: `${v.unit} · ${vname_(v)}` });
});
route('GET', '/api/vehicles/:id/documents', STAFF, (req, res, p) => {
  const v = getVehicle(Number(p.id));
  send(res, 200, { kinds: GRID.VEHICLE_DOC_KINDS, documents: db.prepare('SELECT * FROM vehicle_documents WHERE vehicle_id = ? ORDER BY id DESC').all(v.id).map(vdocOut) });
});
route('POST', '/api/vehicles/:id/documents', STAFF, async (req, res, p, me, url) => {
  const v = getVehicle(Number(p.id));
  send(res, 201, { id: await saveVehicleDocument(v, req, url.searchParams, me) });
});
const loadVdoc = id => { const d = db.prepare('SELECT * FROM vehicle_documents WHERE id = ?').get(id); if (!d) throw new HttpError(404, 'Document not found'); return d; };
route('GET', '/api/vehicle-documents/:id/file', STAFF, async (req, res, p, me, url) => {
  const d = loadVdoc(Number(p.id)), disp = url.searchParams.get('download') ? 'attachment' : 'inline';
  send(res, 200, await storage.get(d.storage_key), { 'Content-Type': d.mime || 'application/octet-stream', 'Content-Disposition': `${disp}; filename="${d.filename.replace(/"/g, '')}"`, 'Cache-Control': 'private, max-age=3600' });
});
route('DELETE', '/api/vehicle-documents/:id', STAFF, async (req, res, p, me) => {
  const d = loadVdoc(Number(p.id));
  TRASH.put('vdoc', d.id, { by: me.name }); // kept in the trash for 30 days (src/trash.js)
  send(res, 200, { ok: true, trashed: true });
});

// ---------- walk-ins and new fleet cars, from the valet app ----------
// Find a job for a car or customer that showed up at the shop (any valet or office person can look)
route('GET', '/api/walkin/find', ANY, (req, res, p, me, url) => {
  const q = String(url.searchParams.get('q') || '').trim(), vin = VIN.clean(url.searchParams.get('vin'));
  const where = [], args = [];
  if (vin) { where.push('j.cust_vin = ?'); args.push(vin); }
  if (q.length >= 2) {
    const digits = q.replace(/\D/g, '');
    const like = '%' + q.toLowerCase() + '%';
    where.push(`(LOWER(j.customer_name) LIKE ? OR LOWER(j.cust_plate) LIKE ? OR j.job_no = ? OR LOWER(j.claim_number) LIKE ?${digits.length >= 4 ? " OR REPLACE(REPLACE(REPLACE(REPLACE(j.customer_phone, '-', ''), ' ', ''), '(', ''), ')', '') LIKE ?" : ''})`);
    args.push(like, like, q, like); if (digits.length >= 4) args.push('%' + digits + '%');
  }
  if (!where.length) return send(res, 200, []);
  const rows = db.prepare(`${JOB_SELECT} WHERE j.status NOT IN ('completed', 'canceled') AND (${where.join(' OR ')}) ORDER BY j.id DESC LIMIT 15`).all(...args);
  send(res, 200, rows.map(j => ({ id: j.id, number: j.job_no || jobNumber(j.id), customer_name: j.customer_name, customer_phone: j.customer_phone, vehicle: j.vehicle,
    cust_plate: j.cust_plate, cust_vin: j.cust_vin, status: j.status, scheduled_date: j.scheduled_date, valet_name: j.valet_name, mine: j.valet_id === me.id,
    car_in: !!db.prepare("SELECT 1 FROM inspections WHERE job_id = ? AND type = 'customer_pickup' AND status = 'signed'").get(j.id) })));
});
// Take over a job at the counter: it's assigned to whoever checked the car in
function claimJob(id, me, why) {
  const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!j || ['completed', 'canceled'].includes(j.status)) throw new HttpError(404, 'That job is closed or not found');
  if (j.valet_id !== me.id) {
    db.prepare('UPDATE jobs SET valet_id = ? WHERE id = ?').run(me.id, id);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(id, 'valet_id', j.valet_id ? String(j.valet_id) : null, String(me.id), `${me.name} (${why})`);
    valetAlerts(id, j, me);
  }
  pushGrid(id);
  return j;
}
route('POST', '/api/walkin/claim/:id', ANY, async (req, res, p, me) => {
  const id = Number(p.id), b = await readBody(req);
  claimJob(id, me, 'walk-in check-in');
  const vin = VIN.clean(b.vin);
  if (vin) { const before = db.prepare('SELECT cust_vin FROM jobs WHERE id = ?').get(id); if (!before.cust_vin) { db.prepare('UPDATE jobs SET cust_vin = ? WHERE id = ?').run(vin, id); vinChanged(id, before); } }
  send(res, 200, { id });
});
// Customer drove their own car in and there's no job yet
route('POST', '/api/walkin/job', ANY, async (req, res, p, me) => {
  const b = await readBody(req);
  const first = str(b.first_name, 60), last = str(b.last_name, 60);
  if (!first || !last) throw new HttpError(400, "Enter the customer's first and last name");
  const vin = VIN.clean(b.vin);
  const j = { job_no: nextJobNo(), first_name: first, last_name: last, customer_name: `${first} ${last}`, customer_phone: str(b.customer_phone, 30), customer_email: email(b.customer_email),
    cust_plate: str(b.cust_plate, 20), cust_vin: vin, insurance: str(b.insurance, 120), policy_no: str(b.policy_no, 60), claim_number: str(b.claim_number, 60),
    valet_id: me.id, scheduled_date: today(), date_in: today(), status: 'scheduled', notes: `Walk-in: customer dropped the car off at the shop. Checked in by ${me.name}.` + (b.notes ? '\n' + str(b.notes, 2000) : '') };
  if (vin) { const d = await VIN.decode(vin); if (d.ok) Object.assign(j, { cust_year: d.year, cust_make: d.make, cust_model: d.model, vehicle: [d.year, d.make, d.model, d.trim].filter(Boolean).join(' ').toUpperCase() }); }
  const cols = Object.keys(j).filter(k => j[k] != null);
  const id = Number(db.prepare(`INSERT INTO jobs (${cols.join(',')}, created_by) VALUES (${cols.map(() => '?').join(',')}, ?)`).run(...cols.map(k => j[k]), me.id).lastInsertRowid);
  pushGrid(id);
  pushTo(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin', 'office')").all().map(u => u.id), 'lists', {});
  send(res, 201, { id, job_no: j.job_no });
});
// Valet app: insurance company, policy # and claim # on one of the valet's jobs (each change is kept in the job's history)
route('PUT', '/api/jobs/:id/insurance', ANY, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  const limits = { insurance: 120, policy_no: 60, claim_number: 60 }, sets = {};
  for (const [k, n] of Object.entries(limits)) if (b[k] !== undefined && String(str(b[k], n) ?? '') !== String(job[k] ?? '')) sets[k] = str(b[k], n);
  if (!Object.keys(sets).length) return send(res, 200, { ok: true });
  db.prepare(`UPDATE jobs SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), job.id);
  for (const [k, v] of Object.entries(sets))
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(job.id, k, job[k] == null ? null : String(job[k]), v, `${me.name} (valet app)`);
  pushGrid(job.id);
  send(res, 200, { ok: true });
});
// Rentals that are out with customers (for "customer brought the rental back")
route('GET', '/api/walkin/rentals', ANY, (req, res, p, me, url) => {
  const vin = VIN.clean(url.searchParams.get('vin'));
  const rows = db.prepare(`SELECT v.id AS vehicle_id, v.unit, v.year, v.make, v.model, v.color, v.plate, v.vin, j.id AS job_id, j.job_no, j.customer_name
    FROM vehicles v JOIN jobs j ON j.rental_vehicle_id = v.id AND j.${OPEN_JOB} AND COALESCE(j.return_date, '') = ''
    WHERE EXISTS (SELECT 1 FROM inspections i WHERE i.job_id = j.id AND i.type = 'rental_dropoff' AND i.status = 'signed')
      AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.job_id = j.id AND i.type = 'rental_return' AND i.status = 'signed')
      ${vin ? 'AND v.vin = ?' : ''}`).all(...(vin ? [vin] : [])).sort(byUnit);
  let fleetCar = null;
  if (vin && !rows.length) fleetCar = db.prepare('SELECT id, unit, year, make, model, stage, status FROM vehicles WHERE vin = ?').get(vin) || null;
  send(res, 200, { rentals: rows, fleetCar });
});
route('POST', '/api/walkin/rental-return/:id', ANY, (req, res, p, me) => {
  const id = Number(p.id);
  claimJob(id, me, 'rental brought back by customer');
  const job = loadJob(id, me);
  const draft = db.prepare("SELECT id FROM inspections WHERE job_id = ? AND type = 'rental_return' AND status = 'draft' ORDER BY id DESC LIMIT 1").get(id);
  if (draft) return send(res, 200, { inspection_id: draft.id });
  const r = db.prepare('INSERT INTO inspections (job_id, type, vehicle_desc, valet_id, valet_name, rental_vehicle_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, 'rental_return', vehicleDescFor('rental_return', job), me.id, me.name, job.rental_vehicle_id || null);
  send(res, 201, { inspection_id: Number(r.lastInsertRowid) });
});
// New fleet cars arriving on a transport truck
route('GET', '/api/intake/check', ANY, async (req, res, p, me, url) => {
  const vin = VIN.clean(url.searchParams.get('vin'));
  if (!vin) throw new HttpError(400, "That doesn't look like a 17-character VIN");
  const existing = db.prepare('SELECT id, unit, year, make, model, status, sale_status FROM vehicles WHERE vin = ?').get(vin);
  const recent = db.prepare('SELECT unit FROM vehicles ORDER BY id DESC LIMIT 6').all().map(r => r.unit);
  send(res, 200, { vin, existing: existing || null, decoded: existing ? null : await VIN.decode(vin), recent_units: recent });
});
route('POST', '/api/intake', ANY, async (req, res, p, me) => {
  const b = await readBody(req);
  const vin = VIN.clean(b.vin);
  if (!vin) throw new HttpError(400, "That doesn't look like a 17-character VIN");
  const dupe = db.prepare('SELECT unit FROM vehicles WHERE vin = ?').get(vin);
  if (dupe) throw new HttpError(409, `That car is already in the fleet as ${dupe.unit}`);
  const unit = str(b.unit, 20)?.toUpperCase();
  if (!unit) throw new HttpError(400, 'Enter the unit number');
  unitClash(unit);
  const d = await VIN.decode(vin), s = getSettings(), miles = int(b.mileage);
  const v = { unit, vin, year: d.ok ? d.year : int(b.year), make: d.ok ? d.make : str(b.make, 40), model: d.ok ? d.model : str(b.model, 40), color: str(b.color, 30), plate: str(b.plate, 20),
    registration_due: date(b.registration_due), oil_next_date: date(b.oil_next_date), oil_next_mileage: int(b.oil_next_mileage),
    fuel_level: AGREEMENT.FUEL_LEVELS.includes(b.fuel_level) ? b.fuel_level : null, fuel_at: AGREEMENT.FUEL_LEVELS.includes(b.fuel_level) ? new Date().toISOString() : null,
    status: 'active', acquired_date: today(), acquired_mileage: miles ?? 0, current_mileage: miles ?? 0,
    oil_interval_miles: Number(s.default_oil_miles) || 5000, oil_interval_days: Number(s.default_oil_days) || 180, notes: str(b.notes, 2000) };
  const cols = Object.keys(v).filter(k => v[k] != null);
  const id = Number(db.prepare(`INSERT INTO vehicles (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(k => v[k])).lastInsertRowid);
  setStage(id, 'dirty', `New arrival${b.source ? ' from ' + str(b.source, 60) : ''}. Checked in by ${me.name} — office: add purchase price, registration and insurance`, me.name);
  send(res, 201, { id, unit, car: [v.year, v.make, v.model].filter(Boolean).join(' ') });
});
route('GET', '/api/intake/today', ANY, (req, res) => send(res, 200,
  db.prepare("SELECT id, unit, year, make, model, color, vin, current_mileage, registration_due, oil_next_date, oil_next_mileage, fuel_level FROM vehicles WHERE acquired_date = ? ORDER BY id DESC").all(today())));

// ---------- rental income per car (paid by the insurance companies) ----------
const numOrNull = x => (x === null || x === undefined || x === '' || !isFinite(Number(x)) ? null : Number(x));
function defaultRentalRate() { const s = getSettings(); const n = Number(String(s.rental_daily_rate || s.qb_rental_rate || '').replace(/[$,]/g, '')); return n > 0 ? n : null; }
function rentalIncome(vehicleId) {
  // A job counts for this car if its signed drop-off was this car, or (no drop-off recorded a car) the job's rental is this car
  const rows = db.prepare(`SELECT j.id, j.job_no, j.customer_name, j.status, j.rental_days_billed, j.rental_rate, j.rental_paid, j.rental_payment, j.gone, j.date_in, j.created_at,
      (SELECT signed_at FROM inspections WHERE job_id = j.id AND type = 'rental_dropoff' AND status = 'signed' ORDER BY id LIMIT 1) AS out_at,
      (SELECT signed_at FROM inspections WHERE job_id = j.id AND type = 'rental_return' AND status = 'signed' ORDER BY id DESC LIMIT 1) AS in_at
    FROM jobs j WHERE j.status != 'canceled' AND (
      EXISTS (SELECT 1 FROM inspections i WHERE i.job_id = j.id AND i.type = 'rental_dropoff' AND i.rental_vehicle_id = ?)
      OR (j.rental_vehicle_id = ? AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.job_id = j.id AND i.type = 'rental_dropoff' AND i.rental_vehicle_id IS NOT NULL)))
    ORDER BY CAST(j.job_no AS INTEGER) DESC, j.id DESC`).all(vehicleId, vehicleId);
  const rate0 = defaultRentalRate();
  let billed = 0, received = 0, earned = 0, unknown = 0;
  const jobs = rows.map(r => {
    const counted = r.out_at ? Math.max(1, Math.ceil(((r.in_at ? Date.parse(r.in_at) : Date.now()) - Date.parse(r.out_at)) / 86400000)) : null;
    r.rental_paid = numOrNull(r.rental_paid);
    const days = numOrNull(r.rental_days_billed) ?? counted, rate = numOrNull(r.rental_rate) ?? rate0;
    const est = days != null && rate ? Math.round(days * rate * 100) / 100 : null;
    if (est != null) billed += est;
    if (r.rental_paid != null) received += r.rental_paid;
    const e = r.rental_paid ?? est;
    if (e != null) earned += e; else unknown++;
    const when = r.rental_payment || (r.in_at || r.out_at || '').slice(0, 10) || r.gone || r.date_in || (r.created_at || '').slice(0, 10) || null;
    return { id: r.id, job_no: r.job_no || jobNumber(r.id), customer_name: r.customer_name, status: r.status, days, rate, billed: est, paid: r.rental_paid, paid_on: r.rental_payment, when, out_now: !!r.out_at && !r.in_at };
  });
  const round = n => Math.round(n * 100) / 100;
  return { jobs, billed: round(billed), received: round(received), earned: round(earned), unknown, default_rate: rate0 };
}
route('GET', '/api/vehicles/:id/rental-income', STAFF, (req, res, p) => { getVehicle(Number(p.id)); send(res, 200, rentalIncome(Number(p.id))); });

// ---------- sales fleet ----------
const SALE_STATUSES = { for_sale: 'For sale', pending: 'Sale pending', sold: 'Sold' };
const costBasis = v => (v.acquired_price || 0) + (db.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM records WHERE vehicle_id = ?').get(v.id).c || 0);
const salePhotos = id => db.prepare('SELECT id FROM vehicle_photos WHERE vehicle_id = ? ORDER BY sort, id').all(id).map(r => ({ id: r.id, url: `/api/vehicle-photos/${r.id}/file` }));
function saleOut(v) {
  const basis = costBasis(v), photos = salePhotos(v.id), income = rentalIncome(v.id);
  const days = v.moved_to_sales_at ? Math.max(0, Math.floor((Date.parse(v.sold_date ? v.sold_date + 'T12:00:00' : new Date()) - Date.parse(v.moved_to_sales_at)) / 86400000)) : null;
  const price = v.sale_status === 'sold' ? v.sold_price : v.asking_price;
  const net = Math.round((basis - income.earned) * 100) / 100;
  return { ...v, photos, cover: photos[0]?.url || null, cost_basis: basis, rental_income: income.earned, rental_jobs: income.jobs.length, rental_unknown: income.unknown,
    net_cost: net, days_listed: days, profit: price != null ? Math.round((price - net) * 100) / 100 : null };
}
function salesVehicle(id) {
  const v = getVehicle(id);
  if (!v.sale_status) throw new HttpError(404, 'That car is not in the sales fleet');
  return v;
}
route('POST', '/api/vehicles/:id/to-sales', STAFF, async (req, res, p, me) => {
  const id = Number(p.id), v = getVehicle(id), b = await readBody(req);
  if (v.sale_status) throw new HttpError(400, `${v.unit} is already in the sales fleet`);
  const job = db.prepare(`SELECT id, job_no, customer_name FROM jobs WHERE rental_vehicle_id = ? AND ${HAS_CAR} LIMIT 1`).get(id);
  if (job && !b.force) throw new HttpError(409, `${v.unit} is still the rental on job ${job.job_no || jobNumber(job.id)} (${job.customer_name}). Take it off that job first.`);
  const miles = int(b.current_mileage);
  db.prepare(`UPDATE vehicles SET status = 'retired', retired_date = COALESCE(retired_date, ?), sale_status = 'for_sale', moved_to_sales_at = ?, asking_price = ?,
      sale_description = COALESCE(?, sale_description), current_mileage = COALESCE(?, current_mileage) WHERE id = ?`)
    .run(today(), new Date().toISOString(), num(b.asking_price), str(b.sale_description, 4000), miles, id);
  db.prepare('INSERT INTO vehicle_stages (vehicle_id, stage, note, user_name) VALUES (?, ?, ?, ?)').run(id, v.stage || 'detailed', 'Moved to the sales fleet', me.name);
  send(res, 200, { ok: true });
});
route('POST', '/api/vehicles/:id/back-to-fleet', STAFF, (req, res, p, me) => {
  const id = Number(p.id), v = salesVehicle(id);
  if (v.sale_status === 'sold') throw new HttpError(400, 'This car is marked sold. Change it back to For sale first if the sale fell through.');
  db.prepare("UPDATE vehicles SET status = 'active', retired_date = NULL, sale_status = NULL, listed = 0, stage = 'dirty', stage_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  db.prepare('INSERT INTO vehicle_stages (vehicle_id, stage, note, user_name) VALUES (?, ?, ?, ?)').run(id, 'dirty', 'Moved back to the rental fleet', me.name);
  send(res, 200, { ok: true });
});
route('GET', '/api/sales', STAFF, (req, res) => {
  send(res, 200, db.prepare("SELECT * FROM vehicles WHERE sale_status IS NOT NULL ORDER BY sale_status = 'sold', COALESCE(sold_date, moved_to_sales_at) DESC").all().map(saleOut));
});
route('GET', '/api/sales/:id', STAFF, (req, res, p) => {
  const v = salesVehicle(Number(p.id));
  send(res, 200, { ...saleOut(v), records: db.prepare('SELECT * FROM records WHERE vehicle_id = ? ORDER BY date DESC, id DESC').all(v.id) });
});
const SALE_FIELDS = {
  asking_price: num, sale_description: x => str(x, 4000), sale_features: x => str(x, 2000), title_status: x => str(x, 40), sale_condition: x => str(x, 40),
  current_mileage: int, color: x => str(x, 40), vin: x => str(x, 40), sale_notes: x => str(x, 4000),
  sold_price: num, sold_date: date, buyer_name: x => str(x, 120), buyer_phone: x => str(x, 40),
  sale_status: x => (SALE_STATUSES[x] ? x : undefined),
};
route('PUT', '/api/sales/:id', STAFF, async (req, res, p) => {
  const v = salesVehicle(Number(p.id)), b = await readBody(req), set = {};
  for (const [k, fn] of Object.entries(SALE_FIELDS)) if (b[k] !== undefined) { const val = fn(b[k]); if (val !== undefined) set[k] = val; }
  const status = set.sale_status || v.sale_status;
  if (status === 'sold') {
    if (!(set.sold_price ?? v.sold_price)) throw new HttpError(400, 'Enter what it sold for');
    if (!(set.sold_date ?? v.sold_date)) set.sold_date = today();
    set.listed = 0;
  } else if (set.sale_status) { set.sold_date = null; }
  const cols = Object.keys(set);
  if (cols.length) db.prepare(`UPDATE vehicles SET ${cols.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...cols.map(c => set[c]), v.id);
  send(res, 200, saleOut(getVehicle(v.id)));
});
route('POST', '/api/vehicles/:id/sale-photos', STAFF, async (req, res, p) => {
  const v = salesVehicle(Number(p.id));
  if (db.prepare('SELECT COUNT(*) AS c FROM vehicle_photos WHERE vehicle_id = ?').get(v.id).c >= 40) throw new HttpError(400, 'That is the 40-photo limit for one car');
  const buf = await readRaw(req, 15e6);
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8, isPng = buf[0] === 0x89 && buf[1] === 0x50;
  if (!isJpg && !isPng) throw new HttpError(400, 'Photo must be a JPEG or PNG');
  const key = `vehicles/${v.id}/sale-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${isJpg ? 'jpg' : 'png'}`;
  await storage.put(key, buf, isJpg ? 'image/jpeg' : 'image/png');
  const sort = (db.prepare('SELECT MAX(sort) AS m FROM vehicle_photos WHERE vehicle_id = ?').get(v.id).m ?? -1) + 1;
  const id = db.prepare('INSERT INTO vehicle_photos (vehicle_id, storage_key, sort) VALUES (?, ?, ?)').run(v.id, key, sort).lastInsertRowid;
  send(res, 201, { id: Number(id), url: `/api/vehicle-photos/${id}/file` });
});
const vPhoto = id => { const ph = db.prepare('SELECT * FROM vehicle_photos WHERE id = ?').get(id); if (!ph) throw new HttpError(404, 'Photo not found'); return ph; };
route('GET', '/api/vehicle-photos/:id/file', STAFF, async (req, res, p) => {
  const ph = vPhoto(Number(p.id));
  send(res, 200, await storage.get(ph.storage_key), { 'Content-Type': ph.storage_key.endsWith('.png') ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
});
route('DELETE', '/api/vehicle-photos/:id', STAFF, async (req, res, p) => {
  const ph = vPhoto(Number(p.id));
  db.prepare('DELETE FROM vehicle_photos WHERE id = ?').run(ph.id);
  await storage.remove(ph.storage_key).catch(() => {});
  send(res, 200, { ok: true });
});
route('POST', '/api/vehicle-photos/:id/cover', STAFF, (req, res, p) => {
  const ph = vPhoto(Number(p.id));
  db.prepare('UPDATE vehicle_photos SET sort = sort + 1 WHERE vehicle_id = ?').run(ph.vehicle_id);
  db.prepare('UPDATE vehicle_photos SET sort = 0 WHERE id = ?').run(ph.id);
  send(res, 200, { ok: true });
});

route('DELETE', '/api/vehicles/:id', STAFF, (req, res, p) => {
  getVehicle(Number(p.id));
  const keys = db.prepare('SELECT storage_key FROM vehicle_documents WHERE vehicle_id = ?').all(Number(p.id)).map(r => r.storage_key);
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(Number(p.id));
  for (const k of keys) storage.remove(k).catch(() => {});
  send(res, 200, { ok: true });
});
route('POST', '/api/vehicles/:id/mileage', STAFF, async (req, res, p) => {
  const id = Number(p.id); getVehicle(id);
  const mileage = int((await readBody(req)).mileage);
  if (mileage === null || mileage < 0) throw new HttpError(400, 'Enter the odometer reading');
  db.prepare('UPDATE vehicles SET current_mileage = ? WHERE id = ?').run(mileage, id);
  send(res, 200, { ok: true });
});
// ---------- Rental log: one line per car per day (DATE OUT / DATE IN / FUEL OUT / FUEL IN / MILEAGE / CUSTOMER / JOB #) ----------
// Same boxes as the car's day block on the RENTAL tab of the Google Sheet; edits go both ways.
const RLOG_FIELDS = ['date_out', 'date_in', 'fuel_out', 'fuel_in', 'mileage', 'customer', 'job_no'];
// vals: { field: text }. fill: only fill boxes that are empty. Returns the fields that changed.
function saveRentalDay(vehicleId, day, vals, who, { fill = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new HttpError(400, 'Pick a day');
  const cur = db.prepare('SELECT * FROM rental_log WHERE vehicle_id = ? AND day = ?').get(vehicleId, day) || {};
  const sets = {};
  for (const f of RLOG_FIELDS) {
    if (!(f in vals)) continue;
    const v = vals[f] == null ? '' : String(vals[f]).replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (fill && String(cur[f] ?? '').trim() !== '') continue;
    if (String(cur[f] ?? '') !== v) sets[f] = v;
  }
  if (!Object.keys(sets).length) return [];
  const now = new Date().toISOString();
  if (cur.id) db.prepare(`UPDATE rental_log SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`).run(...Object.values(sets), now, who || null, cur.id);
  else {
    const row = { vehicle_id: vehicleId, day, ...sets, updated_at: now, updated_by: who || null };
    db.prepare(`INSERT INTO rental_log (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
  }
  // a mileage that's higher than the odometer moves the odometer up
  const miles = Number(String(sets.mileage || '').replace(/[,\s]/g, ''));
  if (sets.mileage && Number.isInteger(miles) && miles > 0) db.prepare('UPDATE vehicles SET current_mileage = ? WHERE id = ? AND (current_mileage IS NULL OR current_mileage < ?)').run(miles, vehicleId, miles);
  const id = db.prepare('SELECT id FROM rental_log WHERE vehicle_id = ? AND day = ?').get(vehicleId, day).id;
  GSHEET?.dayChanged(id); // → the car's day block on the RENTAL tab
  return Object.keys(sets);
}
// A signed rental drop-off / return fills in that day's line for the rental car
function rentalReportToLog(insp, job) {
  if (!/^rental_(dropoff|return)$/.test(insp.type)) return;
  const vid = insp.rental_vehicle_id || job.rental_vehicle_id;
  if (!vid || !db.prepare('SELECT 1 FROM vehicles WHERE id = ?').get(vid)) return;
  const at = new Date(insp.signed_at || Date.now()), day = at.toLocaleDateString('en-CA', { timeZone: process.env.TZ || 'America/Phoenix' });
  const md = `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  const fuel = insp.fuel_level ? (insp.fuel_level === 'F' ? 'FULL' : insp.fuel_level === 'E' ? 'EMPTY' : insp.fuel_level + ' TANK') : '';
  const miles = insp.mileage != null && insp.mileage !== '' ? String(insp.mileage) : '';
  const who = `Signed ${insp.type === 'rental_dropoff' ? 'drop-off' : 'return'} report`;
  if (insp.type === 'rental_dropoff') {
    const sales = String(job.salesperson || '').trim().split(/\s+/)[0].toUpperCase();
    saveRentalDay(vid, day, { date_out: md, fuel_out: fuel, mileage: miles, customer: String(job.customer_name || '').toUpperCase(), job_no: [job.job_no || jobNumber(job.id), sales].filter(Boolean).join('  ') }, who);
  } else {
    saveRentalDay(vid, day, { date_in: md, fuel_in: fuel }, who);
    if (miles) saveRentalDay(vid, day, { mileage: miles }, who, { fill: true });
  }
}
route('GET', '/api/vehicles/:id/rental-log', STAFF, (req, res, p) => {
  const id = Number(p.id); getVehicle(id);
  const rows = db.prepare('SELECT * FROM rental_log WHERE vehicle_id = ? ORDER BY day DESC LIMIT 120').all(id)
    .filter(r => RLOG_FIELDS.some(f => String(r[f] ?? '').trim() !== ''));
  send(res, 200, { rows, fields: RLOG_FIELDS });
});
route('PUT', '/api/vehicles/:id/rental-log', STAFF, async (req, res, p, me) => {
  const id = Number(p.id); getVehicle(id);
  const b = await readBody(req), vals = {};
  for (const f of RLOG_FIELDS) if (f in b) vals[f] = b[f];
  send(res, 200, { ok: true, changed: saveRentalDay(id, String(b.day || ''), vals, me.name) });
});
route('POST', '/api/vehicles/:id/records', STAFF, async (req, res, p, me) => {
  const id = Number(p.id); getVehicle(id);
  const b = await readBody(req);
  const rec = { date: date(b.date) || today(), category: CATEGORIES[b.category] ? b.category : 'other', description: str(b.description, 1000), mileage: int(b.mileage), cost: num(b.cost) ?? 0, vendor: str(b.vendor, 120) };
  send(res, 201, { id: addRecord(id, rec, b, me) });
});
function addRecord(vehicleId, rec, b, me) {
  const r = db.prepare('INSERT INTO records (vehicle_id, date, category, description, mileage, cost, vendor, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(vehicleId, rec.date, rec.category, rec.description, rec.mileage, rec.cost, rec.vendor, me.id, me.name);
  applyRecordToVehicle(vehicleId, rec, date(b.new_due_date));
  return Number(r.lastInsertRowid);
}
route('DELETE', '/api/records/:id', STAFF, (req, res, p) => {
  const rec = db.prepare('SELECT * FROM records WHERE id = ?').get(Number(p.id));
  if (!rec) throw new HttpError(404, 'Record not found');
  const keys = db.prepare('SELECT storage_key FROM receipt_files WHERE record_id = ?').all(rec.id).map(r => r.storage_key);
  db.prepare('DELETE FROM records WHERE id = ?').run(rec.id);
  for (const k of keys) storage.remove(k).catch(() => {});
  if (rec.category === 'oil_change') recomputeLastOil(rec.vehicle_id);
  send(res, 200, { ok: true });
});

// ---------- settings / reminders / export ----------
route('GET', '/api/settings', STAFF, (req, res) => { const s = getSettings(); delete s.vapid_keys; delete s.qb_lock; delete s.unifi_api_key; delete s.mon_agent_key; /* keys stay on the server */ delete s.status_split_backup; for (const k of Object.keys(s)) if (k.startsWith('gsheet_')) delete s[k]; send(res, 200, s); });
route('PUT', '/api/settings', ADMIN, async (req, res) => { const b = await readBody(req); delete b.qb_lock; delete b.company_logo_key; delete b.unifi_api_key; delete b.mon_agent_key; delete b.website_hero_key; /* keys have their own pages */
  if ('website_domain' in b) {
    const d = String(b.website_domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (d && !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) throw new HttpError(400, 'The website domain should look like acmeroofing.com');
    if (d && /(^|\.)up\.railway\.app$/.test(d)) throw new HttpError(400, 'Use your own domain (like acmeroofing.com), not the Railway address');
    b.website_domain = d;
  }
  const s = saveSettings(b); if ('website_domain' in b) WEBSITE.refreshDomains();
  // the company name on the platform's company list follows the profile
  if (String(b.company_name || '').trim()) TENANCY.platform.prepare('UPDATE companies SET name = ? WHERE id = ?').run(String(b.company_name).trim().slice(0, 120), TENANCY.companyId()); delete s.vapid_keys; delete s.qb_lock; delete s.status_split_backup; delete s.unifi_api_key; delete s.mon_agent_key; send(res, 200, s); });
route('POST', '/api/reminders/run', STAFF, async (req, res) => send(res, 200, await runReminderCheck()));
route('POST', '/api/reminders/test', STAFF, async (req, res) => {
  if (!String(getSettings().manager_emails || '').trim()) throw new HttpError(400, 'Enter at least one fleet manager email first, then send the test.');
  const r = await sendEmail({ to: getSettings().manager_emails, subject: `${BRAND.profile().name} console — test email`,
    text: 'This is a test. Fleet reminders will arrive at this address.', html: '<p>This is a test. Fleet reminders will arrive at this address.</p>' });
  send(res, 200, { message: r.simulated ? `No email provider is set up yet — the test was written to the server log instead of sent to ${r.to.join(', ')}.` : `Test email sent to ${r.to.join(', ')}.` });
});
const csvCell = x => { const s = x === null || x === undefined ? '' : String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
route('GET', '/api/export/records.csv', STAFF, (req, res) => {
  const rows = db.prepare(`SELECT v.unit, v.year, v.make, v.model, v.vin, r.date, r.category, r.description, r.mileage, r.cost, r.vendor
    FROM records r JOIN vehicles v ON v.id = r.vehicle_id ORDER BY v.unit, r.date`).all();
  const head = ['Unit', 'Year', 'Make', 'Model', 'VIN', 'Date', 'Category', 'Description', 'Mileage', 'Cost', 'Vendor'];
  const csv = [head, ...rows.map(r => [r.unit, r.year, r.make, r.model, r.vin, r.date, (CATEGORIES[r.category] || {}).label || r.category, r.description, r.mileage, r.cost, r.vendor])]
    .map(row => row.map(csvCell).join(',')).join('\n');
  send(res, 200, csv, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="fleet-records-${today()}.csv"` });
});

// ---------- jobs ----------
const JOB_STATUSES = {
  scheduled: 'Scheduled', out: 'Rental delivered', in_shop: 'Car in shop', returning: 'Car returned to customer', completed: 'Completed', canceled: 'Canceled',
};
const INSPECTION_TYPES = {
  rental_dropoff:  { label: 'Rental drop-off',     vehicle: 'rental',   step: 1, hint: 'Walk-around + rental agreement, before handing our rental car to the customer' },
  customer_pickup: { label: 'Customer car pickup', vehicle: 'customer', step: 2, hint: "Picking up the customer's car — note anything that is NOT hail damage" },
  customer_return: { label: 'Customer car return', vehicle: 'customer', step: 3, hint: "Returning the repaired car to the customer" },
  rental_return:   { label: 'Rental car return',   vehicle: 'rental',   step: 4, hint: 'Collecting our rental car back from the customer' },
};
const STATUS_AFTER = { rental_dropoff: 'out', customer_pickup: 'in_shop', customer_return: 'returning', rental_return: 'completed' };
const STATUS_ORDER = ['scheduled', 'out', 'in_shop', 'returning', 'completed'];

// How each grid column's value is checked before saving
const CELL = {
  text: x => str(x, 300), longtext: x => str(x, 4000), phone: x => str(x, 30), email, date,
  yesno: x => (x === 'Yes' || x === 'No' ? x : (x === true ? 'Yes' : x === false ? 'No' : null)),
  select: x => str(x, 300), combo: x => str(x, 300), money: x => str(x, 40), number: x => str(x, 40),
};
const GRID_FIELDS = Object.fromEntries(GRID.COLUMNS.filter(c => GRID.NEW_JOB_COLUMNS.includes(c.key)).map(c => [c.key, CELL[c.type] || CELL.text]));
GRID_FIELDS.job_no = x => str(x, 20);
GRID_FIELDS.st = x => str(x, 2)?.toUpperCase() ?? null;
GRID_FIELDS.task_status = x => { const v = GRID.splitStatuses(Array.isArray(x) ? x.join(';') : x).join(GRID.STATUS_SEP); return v ? v.slice(0, 1500) : null; };
GRID_FIELDS.paperwork_status = GRID_FIELDS.task_status; // same "A; B" list of ticked choices
// One-time: the old "2ND TASK STATUS" column is merged into CURRENT TASK STATUS (which now holds several)
if (db.prepare("SELECT 1 FROM jobs WHERE task_status_2 IS NOT NULL AND task_status_2 != '' LIMIT 1").get()) {
  for (const j of db.prepare("SELECT id, task_status, task_status_2 FROM jobs WHERE task_status_2 IS NOT NULL AND task_status_2 != ''").all())
    db.prepare('UPDATE jobs SET task_status = ?, task_status_2 = NULL WHERE id = ?').run(GRID.splitStatuses(`${j.task_status || ''};${j.task_status_2}`).join(GRID.STATUS_SEP), j.id);
}
const moneyNum = label => x => { if (x === null || x === undefined || String(x).trim() === '') return null; const n = Number(String(x).replace(/[$,\s]/g, '')); if (!isFinite(n) || n < 0) throw new HttpError(400, `${label} must be a dollar amount`); return Math.round(n * 100) / 100; };
GRID_FIELDS.rental_rate = moneyNum('Rental rate');
GRID_FIELDS.rental_paid = moneyNum('Rental $ received');
GRID_FIELDS.amount_approved = moneyNum('Amount approved');
GRID_FIELDS.rc = x => { const v = str(x, 5); if (v && !['Y', 'N', '?'].includes(v.toUpperCase())) throw new HttpError(400, 'R/C is Y, N or ?'); return v ? v.toUpperCase() : v; };
for (const k of ['supp1', 'supp2', 'supp3']) GRID_FIELDS[k] = moneyNum(k.toUpperCase());
for (const [k, l] of [['rcv', 'RCV'], ['acv', 'ACV'], ['depreciation', 'Depreciation'], ['op_amount', 'O&P']]) GRID_FIELDS[k] = moneyNum(l);
GRID_FIELDS.roof_squares = x => { if (x === null || x === undefined || String(x).trim() === '') return null; const n = Number(String(x).replace(/[,\s]/g, '')); if (!(n > 0 && n < 10000)) throw new HttpError(400, 'Squares must be a number, like 32.5'); return String(Math.round(n * 100) / 100); };
GRID_FIELDS.rental_days_billed = x => { if (x === null || x === undefined || String(x).trim() === '') return null; const n = parseInt(x, 10); if (!(n >= 0 && n < 1000)) throw new HttpError(400, 'Days billed must be a whole number'); return n; };

const JOB_FIELDS = {
  ...GRID_FIELDS,
  customer_name: x => str(x, 120), customer_phone: x => str(x, 30), customer_email: email, address: x => str(x, 300), claim_number: x => str(x, 60),
  cust_year: int, cust_make: x => str(x, 60), cust_model: x => str(x, 60), cust_color: x => str(x, 40), cust_plate: x => str(x, 20), cust_vin: x => { const v = str(x, 40); return v ? v.replace(/\s+/g, '').toUpperCase() : v; },
  rental_vehicle_id: int, valet_id: int, scheduled_date: date, scheduled_time: time, scheduled_end: time, pickup_window: x => str(x, 60),
  status: x => (JOB_STATUSES[x] ? x : 'scheduled'), notes: x => str(x, 4000),
};
function cleanJob(body, existing = {}) {
  const j = {};
  for (const [k, fn] of Object.entries(JOB_FIELDS)) j[k] = body[k] !== undefined ? fn(body[k]) : (k in existing ? existing[k] : fn(undefined));
  // First/last name and the full name stay in step
  if (body.first_name !== undefined || body.last_name !== undefined) j.customer_name = [j.first_name, j.last_name].filter(Boolean).join(' ') || null;
  else if (body.customer_name !== undefined && body.first_name === undefined) {
    const parts = String(j.customer_name || '').trim().split(/\s+/); const last = parts.length > 1 ? parts.pop() : null;
    j.first_name = parts.join(' ') || null; j.last_name = last;
  }
  if (body.pickup_window !== undefined) { applyWindow(j); if (!j.pickup_window && body.scheduled_end === undefined) j.scheduled_end = null; }
  if (!j.customer_name) throw new HttpError(400, 'Customer name is required');
  if (j.job_no && db.prepare('SELECT 1 FROM jobs WHERE job_no = ? AND id != ?').get(j.job_no, existing.id || 0)) throw new HttpError(400, `Job number ${j.job_no} is already used`);
  if (j.rental_vehicle_id && !db.prepare('SELECT 1 FROM vehicles WHERE id = ?').get(j.rental_vehicle_id)) throw new HttpError(400, 'Unknown rental car');
  if (j.valet_id && !db.prepare("SELECT 1 FROM users WHERE id = ? AND active = 1").get(j.valet_id)) throw new HttpError(400, 'Unknown valet');
  return j;
}
// A pickup window ("8:00 AM - 10:00 AM") also sets the start/end time used by the calendar and the valet's list
function applyWindow(j) {
  if (!j.pickup_window) return j;
  const w = GRID.parseWindow(j.pickup_window);
  if (!w) throw new HttpError(400, `"${j.pickup_window}" isn't a time window — use something like 8:00 AM - 10:00 AM`);
  j.scheduled_time = w.start; j.scheduled_end = w.end;
  return j;
}
const JOB_SELECT = `SELECT j.*, u.name AS valet_name, u.phone AS valet_phone, v.unit AS rental_unit, v.year AS rental_year, v.make AS rental_make, v.model AS rental_model,
    v.color AS rental_color, v.plate AS rental_plate, v.vin AS rental_vin, v.current_mileage AS rental_mileage, v.stage AS rental_stage
  FROM jobs j LEFT JOIN users u ON u.id = j.valet_id LEFT JOIN vehicles v ON v.id = j.rental_vehicle_id`;
function jobWithInspections(j) {
  const insp = db.prepare(`SELECT i.id, i.type, i.status, i.signed_at, i.valet_name, i.customer_signer, i.pdf_key, i.emailed_to,
      (SELECT COUNT(*) FROM photos p WHERE p.inspection_id = i.id) AS photo_count,
      (SELECT COUNT(*) FROM photos p WHERE p.inspection_id = i.id AND p.is_damage = 1) AS damage_count
    FROM inspections i WHERE i.job_id = ? ORDER BY i.id`).all(j.id);
  return { ...j, number: jobNumber(j.id), inspections: insp };
}
function loadJob(id, me) {
  const j = db.prepare(JOB_SELECT + ' WHERE j.id = ?').get(id);
  if (!j) throw new HttpError(404, 'Job not found');
  if (me.role === 'valet' && j.valet_id !== me.id) throw new HttpError(403, 'This job is not assigned to you');
  if (me.role === 'tech' && !isTechOf(j, me)) throw new HttpError(403, "You're not the tech on this job");
  return j;
}

route('GET', '/api/jobs', STAFF, (req, res, p, me, url) => {
  const f = url.searchParams.get('status') || 'open';
  const where = f === 'all' ? '' : f === 'open' ? `WHERE j.${OPEN_JOB}` : 'WHERE j.status = ?';
  const rows = db.prepare(`${JOB_SELECT} ${where} ORDER BY COALESCE(j.scheduled_date, '9999') ${f === 'open' ? 'ASC' : 'DESC'}, j.scheduled_time, j.id DESC LIMIT 500`)
    .all(...(where.includes('?') ? [f] : []));
  send(res, 200, rows.map(jobWithInspections));
});
// Job numbers follow the shop's own series: after F322 comes F323 (the letters in front of the newest job's number
// are kept). With no numbered jobs yet it starts at 1001.
const JOBNO_RE = /^([A-Za-z]*)(\d+)$/;
function jobNoSeries() {
  const newest = db.prepare("SELECT job_no FROM jobs WHERE job_no IS NOT NULL AND job_no != '' ORDER BY id DESC LIMIT 50").all()
    .map(r => String(r.job_no).trim().match(JOBNO_RE)).find(Boolean);
  const prefix = newest ? newest[1].toUpperCase() : '';
  let max = null, width = 0, last = null;
  for (const r of db.prepare("SELECT job_no FROM jobs WHERE job_no IS NOT NULL AND job_no != ''").all()) {
    const m = String(r.job_no).trim().match(JOBNO_RE);
    if (!m || m[1].toUpperCase() !== prefix) continue;
    if (max === null || Number(m[2]) > max) { max = Number(m[2]); last = r.job_no; }
    width = Math.max(width, m[2].length);
  }
  return { prefix, max, width, last };
}
function nextJobNo() {
  const { prefix, max, width } = jobNoSeries();
  let n = max === null ? 1001 : max + 1;
  const fmt = k => prefix + String(k).padStart(width, '0');
  const used = db.prepare('SELECT 1 FROM jobs WHERE UPPER(job_no) = UPPER(?)');
  while (used.get(fmt(n))) n++;
  return fmt(n);
}
// Keep rental car stages in step when a job's rental car or status changes
function rentalStageSync(id, existing, j) {
  const label = `${jobNumber(id)} · ${j.customer_name}`;
  if (j.rental_vehicle_id && j.rental_vehicle_id !== existing.rental_vehicle_id) rentalHandOff(id, j.rental_vehicle_id, label);
  if (existing.rental_vehicle_id && existing.rental_vehicle_id !== j.rental_vehicle_id)
    autoStage(existing.rental_vehicle_id, ['assigned'], 'detailed', `No longer reserved for ${label}`);
  if (j.status === 'canceled' && existing.status !== 'canceled')
    autoStage(j.rental_vehicle_id, ['assigned'], 'detailed', `${label} canceled`);
  else if (j.rental_vehicle_id && j.rental_vehicle_id !== existing.rental_vehicle_id)
    autoStage(j.rental_vehicle_id, ['detailed'], 'assigned', `Reserved for ${label}`);
}
// A rental car put on this job: any other job that still had it gets its RETURN DATE (the car came back to be handed
// out again), and this job's own RETURN DATE is cleared (that was for the car it had before).
function rentalHandOff(id, vehicleId, label) {
  const unit = db.prepare('SELECT unit FROM vehicles WHERE id = ?').get(vehicleId)?.unit || 'the rental';
  for (const o of db.prepare(`SELECT id FROM jobs WHERE rental_vehicle_id = ? AND id != ? AND ${HAS_CAR}`).all(vehicleId, id)) {
    autoDate(o.id, 'return_date', `${unit} went out on ${label}`);
    pushGrid(o.id);
  }
  const mine = db.prepare('SELECT return_date FROM jobs WHERE id = ?').get(id)?.return_date;
  if (mine) {
    db.prepare("UPDATE jobs SET return_date = NULL WHERE id = ?").run(id);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, NULL, ?)').run(id, 'return_date', mine, `Automatic — ${unit} put on this job`);
  }
}
route('POST', '/api/jobs', STAFF, async (req, res, p, me) => {
  const j = cleanJob(await readBody(req));
  if (!j.job_no) j.job_no = nextJobNo();
  if (!j.task_status) j.task_status = db.prepare("SELECT value FROM lists WHERE list_key = 'task_status' ORDER BY sort LIMIT 1").get()?.value || null;
  if (!j.vehicle) j.vehicle = [j.cust_year, j.cust_color, j.cust_make, j.cust_model].filter(Boolean).join(' ').toUpperCase() || null;
  if (j.scheduled_date) j.scheduled_by = me.name;
  const cols = Object.keys(j);
  const r = db.prepare(`INSERT INTO jobs (${cols.join(',')}, created_by) VALUES (${cols.map(() => '?').join(',')}, ?)`).run(...cols.map(c => j[c]), me.id);
  const id = Number(r.lastInsertRowid);
  if (j.rental_vehicle_id) rentalHandOff(id, j.rental_vehicle_id, `${jobNumber(id)} · ${j.customer_name}`);
  autoStage(j.rental_vehicle_id, ['detailed'], 'assigned', `Reserved for ${jobNumber(id)} · ${j.customer_name}`);
  autoSheetNo(id, me.name);
  pushGrid(id);
  valetAlerts(id, {}, me);
  vinChanged(id, {});
  send(res, 201, { id });
});
// a CCC estimate imported with a different VIN than the job's, while they still differ
function vinWarning(j) {
  const w = db.prepare("SELECT old_value, new_value, user_name, created_at FROM job_changes WHERE job_id = ? AND field = 'vin_mismatch' ORDER BY id DESC LIMIT 1").get(j.id);
  const norm = v => String(v || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
  return w && j.cust_vin && norm(j.cust_vin) !== norm(w.new_value) ? { job: j.cust_vin, estimate: w.new_value, at: w.created_at } : null;
}
route('GET', '/api/jobs/:id', ANY, (req, res, p, me) => { const j = loadJob(Number(p.id), me); send(res, 200, { ...jobWithInspections(j), rental: rentalSummary(j), vin_warning: STAFF.includes(me.role) ? vinWarning(j) : null }); });
route('PUT', '/api/jobs/:id', STAFF, async (req, res, p, me) => {
  const id = Number(p.id), existing = loadJob(id, me), j = cleanJob(await readBody(req), existing);
  finishGate(existing, j);
  const cols = Object.keys(j);
  db.prepare(`UPDATE jobs SET ${cols.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...cols.map(c => j[c]), id);
  rentalStageSync(id, existing, j);
  rtwAmountChanged(id, existing.amount_approved, j.amount_approved);
  if ('salesperson' in j && String(j.salesperson ?? '') !== String(existing.salesperson ?? '')) autoSheetNo(id, me.name);
  pushGrid(id);
  valetAlerts(id, existing, me);
  vinChanged(id, existing);
  finalAuthorizationCheck(id);
  send(res, 200, { ok: true });
});
route('DELETE', '/api/jobs/:id', ADMIN, async (req, res, p, me) => {
  const id = Number(p.id); loadJob(id, me);
  const keys = db.prepare(`SELECT storage_key AS k FROM photos WHERE inspection_id IN (SELECT id FROM inspections WHERE job_id = ?)
    UNION ALL SELECT customer_sig_key FROM inspections WHERE job_id = ? UNION ALL SELECT valet_sig_key FROM inspections WHERE job_id = ?
    UNION ALL SELECT pdf_key FROM inspections WHERE job_id = ? UNION ALL SELECT initials_key FROM inspections WHERE job_id = ?
    UNION ALL SELECT auth_sig_key FROM inspections WHERE job_id = ? UNION ALL SELECT addl_sig_key FROM inspections WHERE job_id = ?
    UNION ALL SELECT storage_key FROM documents WHERE job_id = ? UNION ALL SELECT storage_key FROM finish_photos WHERE job_id = ?`).all(id, id, id, id, id, id, id, id, id).map(r => r.k).filter(Boolean);
  const gone = db.prepare('SELECT id, job_no FROM jobs WHERE id = ?').get(id);
  db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
  GSHEET?.jobDeleted(gone); // and its row in the Google Sheet
  for (const k of keys) await storage.remove(k);
  send(res, 200, { ok: true });
});
// ---------- RTW (ready to work) ----------
// A job goes on the RTW page when the office enters its AMOUNT APPROVED (what the insurance company approved).
// The office can switch on the yellow highlight ("owner, give this one a look"); the owner (admin) approves it.
// Delivered jobs (GONE filled in) drop off the page.
const RTWX = require('./src/gsheet-rtw');
function rtwAmountChanged(id, oldV, newV) {
  const had = oldV !== null && oldV !== undefined && String(oldV) !== '', has = newV !== null && newV !== undefined && String(newV) !== '';
  if (has && !had) {
    // dated, and the RTW columns that start from the job's own (customer, car, tech…) filled in where blank
    const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id), sets = {};
    if (!j.rtw_on) sets.rtw_on = RTWX.stamp();
    for (const [k, fn] of Object.entries(RTWX.PREFILL)) if (!j[k] && fn(j)) sets[k] = String(fn(j));
    if (Object.keys(sets).length) db.prepare(`UPDATE jobs SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), id);
  }
  if (!has && had) db.prepare('UPDATE jobs SET rtw_flag = NULL WHERE id = ?').run(id);
}
// One-time: jobs already on the RTW page get their RTW columns (customer, car, tech…) from the job where blank
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'rtw_prefilled'").get()) {
  for (const j of db.prepare("SELECT * FROM jobs WHERE amount_approved IS NOT NULL AND amount_approved != ''").all()) {
    const sets = {}; for (const [k, fn] of Object.entries(RTWX.PREFILL)) if (!j[k] && fn(j)) sets[k] = String(fn(j));
    if (Object.keys(sets).length) db.prepare(`UPDATE jobs SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), j.id);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('rtw_prefilled', ?)").run(new Date().toISOString());
}
const rtwNum = x => { if (x === null || x === undefined || String(x).trim() === '') return null; const n = Number(String(x).replace(/[$,\s]/g, '')); return isFinite(n) ? n : null; }; // never throws: DEDUCTIBLE can say e.g. PREMIUM
function rtwRow(j) {
  const approved = rtwNum(j.amount_approved), ded = rtwNum(j.rtw_deductible ?? j.deductible);
  // worked out, for when the sheet's cell is blank: amount after deductible, and days in repair (STARTED or DATE IN → done or today)
  const from = j.started || j.date_in, to = j.completed || new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  const days = from ? Math.max(0, Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 864e5)) : null;
  const row = { id: j.id, flag: j.rtw_flag === '1', approved_by: j.rtw_approved_by, customer_name: j.customer_name,
    calc_after_ded: approved != null && ded != null ? Math.round((approved - ded) * 100) / 100 : null, calc_days: Number.isFinite(days) ? days : null };
  for (const k of RTW_KEYS) row[k] = j[k] ?? null;
  return row;
}
const RTW_KEYS = ['job_no', ...RTWX.RTW_COLS.map(c => c[0]).filter(k => k !== 'id' && k !== 'job_no')];
route('GET', '/api/rtw', STAFF, (req, res) => {
  const rows = db.prepare("SELECT * FROM jobs WHERE amount_approved IS NOT NULL AND amount_approved != '' AND (gone IS NULL OR gone = '') ORDER BY COALESCE(rtw_on, created_at)").all().map(rtwRow);
  send(res, 200, { rows });
});
const rtwJob = id => { const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id); if (!j) throw new HttpError(404, 'Job not found'); return j; };
const rtwLog = (id, field, oldV, newV, me) => db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(id, field, oldV, newV, me.name);
// the yellow highlight: on = waiting on the owner, don't start. Off = go ahead, the techs can start: that's the
// job's Approval date. The same as the row's color on the sheet's RTW tab.
route('PUT', '/api/rtw/:id/flag', STAFF, async (req, res, p, me) => {
  const j = rtwJob(Number(p.id)), on = !!(await readBody(req)).on, was = j.rtw_flag === '1';
  if (on) db.prepare('UPDATE jobs SET rtw_flag = ?, rtw_approved_at = NULL, rtw_approved_by = NULL WHERE id = ?').run('1', j.id);
  else if (was) db.prepare('UPDATE jobs SET rtw_flag = NULL, rtw_approved_at = ?, rtw_approved_by = ? WHERE id = ?').run(RTWX.today(), me.name, j.id);
  GSHEET?.rtwChanged(j.id); // → the row's color and Approval date on the sheet's RTW tab
  rtwLog(j.id, 'rtw_flag', was ? 'on' : 'off', on ? 'on' : `off — cleared to start by ${me.name}`, me);
  pushTo(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id), 'rtw', { id: j.id });
  send(res, 200, rtwRow(rtwJob(j.id)));
});
// ---------- sample data (for showing the console before real customers are entered) ----------
const SAMPLE = require('./src/sample');
route('GET', '/api/sample', ADMIN, (req, res) => send(res, 200, { loaded: SAMPLE.loaded() }));
route('POST', '/api/sample', ADMIN, (req, res, p, me) => {
  let r; try { r = SAMPLE.load(me); } catch (e) { throw new HttpError(400, e.message); }
  pushTo(db.prepare('SELECT id FROM users WHERE active = 1').all().map(u => u.id), 'lists', {});
  send(res, 200, r);
});
route('DELETE', '/api/sample', ADMIN, async (req, res) => {
  const ids = SAMPLE.sampleJobIds();
  const keys = ids.length ? db.prepare(`SELECT storage_key AS k FROM photos WHERE inspection_id IN (SELECT id FROM inspections WHERE job_id IN (${ids.join(',')}))
    UNION ALL SELECT customer_sig_key FROM inspections WHERE job_id IN (${ids.join(',')}) UNION ALL SELECT valet_sig_key FROM inspections WHERE job_id IN (${ids.join(',')})
    UNION ALL SELECT pdf_key FROM inspections WHERE job_id IN (${ids.join(',')}) UNION ALL SELECT storage_key FROM documents WHERE job_id IN (${ids.join(',')})`).all().map(r => r.k).filter(Boolean) : [];
  const n = SAMPLE.remove();
  for (const k of keys) await storage.remove(k).catch(() => {});
  send(res, 200, { removed: n });
});

// ---------- usage log ----------
// The app pings every 30 seconds while it is on screen. A gap of 15+ minutes starts a new visit.
const pageName = h => { h = String(h || '').replace(/^#?\/?/, '').split('?')[0];
  const first = h.split('/')[0];
  const names = { '': 'Fleet', jobs: h.includes('/') ? 'Job page' : 'Customers', calendar: 'Calendar', messages: 'Messages', fleet: 'Fleet', vehicles: 'Vehicle page',
    users: 'Users', rtw: 'RTW', returns: 'Returns', settings: 'Settings', account: 'My account', lists: 'Dropdown lists', vendors: 'Vendors', inspections: 'Condition report', activity: 'Activity', job: 'Job', chat: 'Chat', capture: 'Photos', sign: 'Signing', agreement: 'Rental agreement' };
  return names[first] || first.slice(0, 30); };
route('POST', '/api/activity/ping', EVERYONE, async (req, res, p, me) => {
  const b = await readBody(req);
  const secs = Math.max(0, Math.min(60, int(b.seconds) || 0)), app = ['valet', 'canvass'].includes(b.app) ? b.app : 'console', page = pageName(b.page);
  const now = new Date().toISOString(), cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  let row = db.prepare('SELECT * FROM user_activity WHERE user_id = ? AND app = ? AND last_seen > ? ORDER BY id DESC LIMIT 1').get(me.id, app, cutoff);
  if (!row) {
    const ua = String(req.headers['user-agent'] || '');
    const device = [/iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : /Linux/.test(ua) ? 'Linux' : 'Other',
      /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : ''].filter(Boolean).join(' · ');
    const id = db.prepare('INSERT INTO user_activity (user_id, app, started_at, last_seen, ip, device) VALUES (?, ?, ?, ?, ?, ?)').run(me.id, app, now, now, clientIp(req), device).lastInsertRowid;
    row = db.prepare('SELECT * FROM user_activity WHERE id = ?').get(id);
  }
  const pages = JSON.parse(row.pages || '{}');
  if (secs) pages[page] = (pages[page] || 0) + secs; else if (!(page in pages)) pages[page] = 0;
  db.prepare('UPDATE user_activity SET last_seen = ?, active_seconds = active_seconds + ?, pages = ? WHERE id = ?').run(now, secs, JSON.stringify(pages), row.id);
  send(res, 200, { ok: true });
});
route('GET', '/api/activity', ADMIN, (req, res, p, me, url) => {
  const uid = int(url.searchParams.get('user'));
  const visits = db.prepare(`SELECT a.*, u.name, u.role FROM user_activity a JOIN users u ON u.id = a.user_id ${uid ? 'WHERE a.user_id = ?' : ''} ORDER BY a.last_seen DESC LIMIT 500`).all(...(uid ? [uid] : []))
    .map(v => ({ ...v, pages: JSON.parse(v.pages || '{}') }));
  const people = db.prepare(`SELECT u.id, u.name, u.role, COUNT(a.id) AS visits, COALESCE(SUM(a.active_seconds), 0) AS active_seconds, MAX(a.last_seen) AS last_seen
    FROM users u LEFT JOIN user_activity a ON a.user_id = u.id GROUP BY u.id ORDER BY (MAX(a.last_seen) IS NULL), MAX(a.last_seen) DESC`).all();
  send(res, 200, { visits, people });
});

route('GET', '/api/jobs/next-number', STAFF, (req, res) => send(res, 200, { job_no: nextJobNo() }));
// Everything the Schedule pickup form needs in one call
route('GET', '/api/schedule/options', STAFF, (req, res) => {
  const list = k => db.prepare('SELECT value FROM lists WHERE list_key = ? ORDER BY sort, id').all(k).map(r => r.value);
  const busy = Object.fromEntries(db.prepare(`SELECT rental_vehicle_id AS v, job_no FROM jobs WHERE rental_vehicle_id IS NOT NULL AND ${HAS_CAR}`).all().map(r => [r.v, r.job_no]));
  const last = jobNoSeries().last || null;
  send(res, 200, {
    job_no: nextJobNo(), last_job_no: last, windows: list('pickup_window'), salespeople: list('salesperson'),
    valets: db.prepare(`SELECT id, name FROM users WHERE ${VALET_POOL} ORDER BY name`).all(),
    fleet: db.prepare("SELECT id, unit, year, make, model, stage, stage_note FROM vehicles WHERE status != 'retired'").all().sort(byUnit).map(v => ({ ...v, on_job: busy[v.id] || null })),
    insurers: db.prepare("SELECT name FROM vendors WHERE type = 'insurance' AND active = 1 ORDER BY name COLLATE NOCASE").all().map(v => v.name),
    reminder_minutes: Number(getSettings().pickup_reminder_minutes) || 0,
  });
});

// ---------- calendar ----------
const fmtClock = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };
const whenText = j => [j.scheduled_date ? new Date(j.scheduled_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '',
  j.pickup_window || fmtClock(j.scheduled_time)].filter(Boolean).join(', ');
route('GET', '/api/calendar', STAFF, (req, res, p, me, url) => {
  const from = date(url.searchParams.get('from')) || today(), to = date(url.searchParams.get('to')) || from;
  const rows = db.prepare(`SELECT j.id, j.job_no, j.first_name, j.last_name, j.customer_name, j.customer_phone, j.address, j.city, j.st, j.zip, j.vehicle, j.cust_plate, j.roof_type, j.roof_squares, j.job_type,
      j.valet_id, u.name AS valet_name, j.scheduled_date, j.scheduled_time, j.scheduled_end, j.pickup_window, j.status, j.task_status, j.salesperson, j.insurance,
      j.claim_number, j.notes, j.scheduled_by, v.unit AS rental_unit,
      (SELECT signed_at FROM inspections WHERE job_id = j.id AND type = 'customer_pickup' AND status = 'signed' LIMIT 1) AS picked_up_at
    FROM jobs j LEFT JOIN users u ON u.id = j.valet_id LEFT JOIN vehicles v ON v.id = j.rental_vehicle_id
    WHERE j.scheduled_date BETWEEN ? AND ? AND j.status != 'canceled' ORDER BY j.scheduled_date, COALESCE(j.scheduled_time, '99'), j.id`).all(from, to);
  send(res, 200, rows);
});

// Valets' schedule (desktop console): their own pickups in full; other valets' only as a time slot, city and valet name
route('GET', '/api/valet/calendar', ANY, (req, res, p, me, url) => {
  const from = date(url.searchParams.get('from')) || today(), to = date(url.searchParams.get('to')) || addDays(from, 6);
  if (to < from || Date.parse(to) - Date.parse(from) > 62 * 86400000) throw new HttpError(400, 'Pick up to two months at a time');
  const rows = db.prepare(`SELECT j.id, j.job_no, j.customer_name, j.customer_phone, j.address, j.city, j.st, j.zip, j.vehicle, j.cust_plate, j.valet_id, u.name AS valet_name,
      j.scheduled_date, j.scheduled_time, j.scheduled_end, j.pickup_window, j.status, j.notes, v.unit AS rental_unit,
      (SELECT signed_at FROM inspections WHERE job_id = j.id AND type = 'customer_pickup' AND status = 'signed' LIMIT 1) AS picked_up_at
    FROM jobs j LEFT JOIN users u ON u.id = j.valet_id LEFT JOIN vehicles v ON v.id = j.rental_vehicle_id
    WHERE j.scheduled_date BETWEEN ? AND ? AND j.status != 'canceled' ORDER BY j.scheduled_date, COALESCE(j.scheduled_time, '99'), j.id`).all(from, to);
  const mine = r => me.role !== 'valet' || r.valet_id === me.id;
  send(res, 200, { from, to, events: rows.map(r => mine(r) ? { ...r, number: r.job_no || jobNumber(r.id), mine: true }
    : { scheduled_date: r.scheduled_date, scheduled_time: r.scheduled_time, scheduled_end: r.scheduled_end, pickup_window: r.pickup_window, city: r.city, valet_name: r.valet_name || 'Unassigned', status: r.status, picked_up_at: r.picked_up_at ? true : null, mine: false }) });
});

// ---------- phone notifications (work with the app closed) ----------
route('GET', '/api/push/key', EVERYONE, (req, res, p, me) => send(res, 200, { publicKey: push.publicKey, devices: push.devicesFor(me.id) }));
route('POST', '/api/push/subscribe', EVERYONE, async (req, res, p, me) => {
  const b = await readBody(req);
  try { push.subscribe(me.id, b.subscription, str(b.device, 120)); } catch (e) { throw new HttpError(400, e.message); }
  send(res, 200, { ok: true, devices: push.devicesFor(me.id) });
});
route('POST', '/api/push/unsubscribe', EVERYONE, async (req, res, p, me) => { push.unsubscribe((await readBody(req)).endpoint); send(res, 200, { ok: true }); });
route('POST', '/api/push/test', EVERYONE, async (req, res, p, me) => {
  const n = await push.notify([me.id], { title: BRAND.profile().name, body: 'Notifications are working on this device.', url: ['valet', 'tech'].includes(me.role) ? '/driver' : me.role === 'rep' ? '/canvass' : '/', tag: 'test' });
  send(res, 200, { sent: n });
});
const valetUrl = id => `/driver#/job/${id}`;
// Tell the valet's phone when a pickup is assigned to them, moved, or taken away
function valetAlerts(id, before, me) {
  const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!j) return;
  const label = `${j.job_no || jobNumber(id)} · ${j.customer_name}`;
  const where = [j.address, j.city].filter(Boolean).join(', ');
  const send = (uid, title, body, urgent) => { if (uid && uid !== me?.id) push.notify([uid], { title, body, url: valetUrl(id), tag: 'job-' + id, urgent }).catch(() => {}); };
  const live = j.status !== 'canceled' && j.status !== 'completed';
  if (j.valet_id && j.valet_id !== before.valet_id && live)
    send(j.valet_id, 'New pickup assigned', [label, whenText(j), where].filter(Boolean).join('\n'), true);
  else if (j.valet_id && live && (j.scheduled_date !== before.scheduled_date || j.pickup_window !== before.pickup_window || j.scheduled_time !== before.scheduled_time) && (j.scheduled_date || before.scheduled_date))
    send(j.valet_id, 'Pickup rescheduled', `${label}\nNow: ${whenText(j) || 'no date set'}`, true);
  else if (j.valet_id && j.status === 'canceled' && before.status !== 'canceled')
    send(j.valet_id, 'Pickup canceled', label, true);
  if (before.valet_id && before.valet_id !== j.valet_id)
    send(before.valet_id, 'Pickup reassigned', `${label} is no longer assigned to you.`, false);
}
// Reminder on the valet's phone shortly before each pickup window starts (runs every few minutes)
function pickupReminders() {
  const lead = Number(getSettings().pickup_reminder_minutes) || 0;
  if (lead <= 0) return 0;
  const now = new Date(), t = today();
  const [h, m] = now.toLocaleTimeString('en-GB', { timeZone: TZ, hour12: false }).split(':').map(Number);
  const nowMin = h * 60 + m;
  const rows = db.prepare(`SELECT * FROM jobs WHERE scheduled_date = ? AND valet_id IS NOT NULL AND scheduled_time IS NOT NULL AND status = 'scheduled'`).all(t);
  let n = 0;
  for (const j of rows) {
    const [sh, sm] = j.scheduled_time.split(':').map(Number), start = sh * 60 + sm;
    const key = `${j.scheduled_date}|${j.scheduled_time}|${j.valet_id}`;
    if (j.pickup_reminded === key || start - nowMin > lead || nowMin - start > 30) continue;
    db.prepare('UPDATE jobs SET pickup_reminded = ? WHERE id = ?').run(key, j.id);
    const mins = start - nowMin;
    push.notify([j.valet_id], { title: mins > 0 ? `Pickup in ${mins >= 60 ? Math.round(mins / 6) / 10 + ' hr' : mins + ' min'}` : 'Pickup window has started',
      body: [`${j.job_no} · ${j.customer_name}`, j.pickup_window || fmtClock(j.scheduled_time), [j.address, j.city].filter(Boolean).join(', ')].filter(Boolean).join('\n'),
      url: valetUrl(j.id), tag: 'job-' + j.id, urgent: true }).catch(() => {});
    n++;
  }
  return n;
}
route('POST', '/api/push/run-reminders', ADMIN, (req, res) => send(res, 200, { reminded: pickupReminders() }));

route('GET', '/api/my/jobs', ANY, (req, res, p, me) => {
  const rows = db.prepare(`${JOB_SELECT} WHERE j.valet_id = ? AND (j.${OPEN_JOB} OR j.scheduled_date >= ?)
    ORDER BY j.status = 'completed', COALESCE(j.scheduled_date, '9999'), j.scheduled_time, j.id LIMIT 200`).all(me.id, today());
  send(res, 200, rows.map(jobWithInspections));
});

// ---------- tech app: the jobs where this person is the Tech ----------
function myTechJobIds(me, includeDone = false) {
  const k = techKeys(me);
  return db.prepare(`SELECT id, tech FROM jobs WHERE tech IS NOT NULL AND tech != ''${includeDone ? '' : ` AND ${OPEN_JOB} AND (gone IS NULL OR gone = '')`}`).all()
    .filter(j => techNames(j.tech).some(t => k.includes(t))).map(j => j.id);
}
// Only what the crew needs for the job: the address and the roof, no customer phone, email or insurance details
function techJobOut(j) {
  const photos = db.prepare(`SELECT p.id, p.label, p.note, p.is_damage, i.type FROM photos p JOIN inspections i ON i.id = p.inspection_id
    WHERE i.job_id = ? AND i.type IN ('customer_pickup', 'customer_return') ORDER BY i.id, p.id`).all(j.id);
  return { id: j.id, number: j.job_no || jobNumber(j.id), job_no: j.job_no, customer_name: j.customer_name, vehicle: j.vehicle,
    address: j.address, city: j.city, st: j.st, zip: j.zip, roof_type: j.roof_type, roof_layers: j.roof_layers, roof_pitch: j.roof_pitch, roof_squares: j.roof_squares, stories: j.stories,
    cust_year: j.cust_year, cust_make: j.cust_make, cust_model: j.cust_model, cust_color: j.cust_color, cust_plate: j.cust_plate, cust_vin: j.cust_vin,
    notes: j.notes, task_status: j.task_status, started: j.started, tech: j.tech, scoped_by: j.scoped_by, estimate_by: j.estimate_by,
    date_in: j.date_in, completed: j.completed, trim_out: j.trim_out, bs: j.bs, wash_inspect: j.wash_inspect, rtd: j.rtd, dnp: j.dnp, status: j.status, photos };
}
route('POST', '/api/tech/jobs/:id/start', ['tech'], (req, res, p, me) => {
  const j = loadJob(Number(p.id), me);
  if (!j.started) {
    const t = today();
    db.prepare('UPDATE jobs SET started = ? WHERE id = ?').run(t, j.id);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(j.id, 'started', t, me.name + ' (tech)');
    markTechWorking(j.id, me.name + ' (tech)');
    pushGrid(j.id);
  }
  send(res, 200, { ok: true });
});
route('GET', '/api/tech/jobs', ['tech'], (req, res, p, me) => {
  const ids = myTechJobIds(me);
  const rows = ids.length ? db.prepare(`${JOB_SELECT} WHERE j.id IN (${ids.map(() => '?').join(',')}) ORDER BY COALESCE(j.date_in, '9999'), j.id`).all(...ids) : [];
  send(res, 200, rows.map(r => { const { photos, ...o } = techJobOut(r); return { ...o, photo_count: photos.length }; }));
});
route('GET', '/api/tech/jobs/:id', ['tech'], (req, res, p, me) => {
  const j = loadJob(Number(p.id), me);
  send(res, 200, { ...techJobOut(j), statuses: db.prepare("SELECT value, color FROM lists WHERE list_key = 'task_status' ORDER BY sort, id").all() });
});
route('PATCH', '/api/tech/jobs/:id/status', ['tech'], async (req, res, p, me) => {
  const j = loadJob(Number(p.id), me), b = await readBody(req);
  const field = 'task_status';
  const picked = GRID.splitStatuses(Array.isArray(b.values) ? b.values.join(';') : b.value);
  for (const v of picked) if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'task_status' AND value = ?").get(v)) throw new HttpError(400, 'Pick statuses from the list');
  const value = picked.join(GRID.STATUS_SEP) || null;
  if (String(j[field] ?? '') === String(value ?? '')) return send(res, 200, { ok: true });
  finishGate(j, { task_status: value });
  db.prepare(`UPDATE jobs SET ${field} = ? WHERE id = ?`).run(value, j.id);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(j.id, field, j[field] ?? null, value, me.name + ' (tech)');
  pushGrid(j.id);
  send(res, 200, { ok: true });
});

// ---------- tech finish photos: live in-app camera shots of set parts of the car when the repair is done ----------
// The phone app only offers a live camera viewfinder (no file picker), so these can't come from the phone's gallery.
// The server also refuses a photo the phone says was taken more than FINISH_MAX_AGE_MS ago (age is measured on the phone's
// own clock, so a wrong phone clock doesn't matter), and records its own time as when the photo was taken.
const FINISH_MAX_AGE_MS = 10 * 60e3;
// Office staff can fill in the inspection sheet when they're helping the tech; their name is marked so it's clear who did it
const whoDid = me => me.name + (me.role === 'tech' ? ' (tech)' : ' (office)');
const finishShots = () => db.prepare("SELECT value FROM lists WHERE list_key = 'finish_photo' ORDER BY sort, id").all().map(r => r.value);
function finishOut(jobId) {
  const shots = finishShots();
  const rows = db.prepare('SELECT id, shot, user_name, taken_at, lat, lng, gps_accuracy FROM finish_photos WHERE job_id = ? ORDER BY id').all(jobId);
  const latest = {}; const retakes = {};
  for (const r of rows) { if (latest[r.shot]) retakes[r.shot] = (retakes[r.shot] || 0) + 1; latest[r.shot] = r; }
  const photos = Object.values(latest).map(r => ({ ...r, url: `/api/files/finish-photo/${r.id}`, retakes: retakes[r.shot] || 0, extra: !shots.includes(r.shot) }));
  const done = shots.filter(s => latest[s]).length;
  return { shots, photos, done, total: shots.length, complete: shots.length > 0 && done === shots.length,
    missing: shots.filter(s => !latest[s]), last_at: rows.length ? rows[rows.length - 1].taken_at : null };
}
// The block: a job can't move to done / ready to deliver until every finish photo is in, unless an admin waived them.
// Covers the Customers grid, the Edit job form, the tech app's status ticks and starting the customer car return report.
function finishGate(job, next) {
  if (job.finish_waived_at || job.dnp === 'Yes' || getSettings().finish_photos_required === '0') return;
  const gatedStatus = GRID.splitStatuses(next.task_status).filter(v => GRID.FINISH_GATED_STATUSES.includes(v) && !GRID.splitStatuses(job.task_status).includes(v));
  const gatedDate = GRID.FINISH_GATED_DATES.filter(k => k in next && next[k] && !job[k]);
  if (!gatedStatus.length && !gatedDate.length && !next.returning) return;
  const f = finishOut(job.id);
  if (!f.total || f.complete) return;
  const what = next.returning ? 'The job can\'t be closed' : `Can't set ${[...gatedStatus, ...gatedDate.map(k => GRID.COLUMNS.find(c => c.key === k)?.label || k)].join(', ')}`;
  throw new HttpError(409, `${what} yet — the crew's finish photos aren't all in (${f.done} of ${f.total}). Still needed: ${f.missing.join(', ')}.`);
}
function qcOut(jobId) {
  const items = db.prepare("SELECT value FROM lists WHERE list_key = 'qc_check' ORDER BY sort, id").all().map(r => r.value);
  const ticks = Object.fromEntries(db.prepare('SELECT item, state, user_name, checked_at FROM qc_checks WHERE job_id = ?').all(jobId).map(r => [r.item, r]));
  const done = items.filter(i => ticks[i]).length;
  return { items: items.map(i => ({ item: i, ...(ticks[i] || { state: null }) })), done, total: items.length, complete: items.length > 0 && done === items.length };
}
route('GET', '/api/tech/jobs/:id/qc', ['tech'], (req, res, p, me) => send(res, 200, qcOut(loadJob(Number(p.id), me).id)));
route('GET', '/api/jobs/:id/qc', STAFF, (req, res, p, me) => send(res, 200, qcOut(loadJob(Number(p.id), me).id)));
route('PUT', '/api/tech/jobs/:id/qc', ['tech', ...STAFF], async (req, res, p, me) => {
  const j = loadJob(Number(p.id), me), b = await readBody(req);
  const item = str(b.item, 300);
  if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'qc_check' AND value = ?").get(item)) throw new HttpError(400, 'That item is not on the QC checklist');
  if (b.state === 'ok' || b.state === 'na') db.prepare(`INSERT INTO qc_checks (job_id, item, state, user_name) VALUES (?, ?, ?, ?)
    ON CONFLICT(job_id, item) DO UPDATE SET state = excluded.state, user_name = excluded.user_name, checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run(j.id, item, b.state, whoDid(me));
  else db.prepare('DELETE FROM qc_checks WHERE job_id = ? AND item = ?').run(j.id, item);
  const out = qcOut(j.id);
  if (out.complete && b.state && out.done === out.total && !db.prepare("SELECT 1 FROM job_changes WHERE job_id = ? AND field = 'qc_checklist'").get(j.id))
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(j.id, 'qc_checklist', `QC checklist complete (${out.total} items)`, whoDid(me));
  pushGrid(j.id);
  send(res, 200, out);
});
route('POST', '/api/jobs/:id/finish-waive', ADMIN, async (req, res, p, me) => {
  const j = loadJob(Number(p.id), me), b = await readBody(req);
  if (b.undo) {
    db.prepare('UPDATE jobs SET finish_waived_by = NULL, finish_waived_at = NULL, finish_waived_reason = NULL WHERE id = ?').run(j.id);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(j.id, 'finish_photos', 'Waived', 'Required again', me.name);
    return send(res, 200, { ok: true });
  }
  const reason = str(b.reason, 300);
  if (!reason) throw new HttpError(400, 'Give a reason for waiving the finish photos');
  db.prepare('UPDATE jobs SET finish_waived_by = ?, finish_waived_at = ?, finish_waived_reason = ? WHERE id = ?').run(me.name, new Date().toISOString(), reason, j.id);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(j.id, 'finish_photos', 'Waived: ' + reason, me.name);
  send(res, 200, { ok: true });
});
route('GET', '/api/tech/jobs/:id/finish', ['tech'], (req, res, p, me) => { const j = loadJob(Number(p.id), me); send(res, 200, { ...finishOut(j.id), waived: !!j.finish_waived_at, gated: GRID.FINISH_GATED_STATUSES }); });
route('GET', '/api/jobs/:id/finish-photos', STAFF, (req, res, p, me) => { const j = loadJob(Number(p.id), me); send(res, 200, { ...finishOut(j.id), waived: j.finish_waived_at ? { by: j.finish_waived_by, at: j.finish_waived_at, reason: j.finish_waived_reason } : null, can_waive: me.role === 'admin', required: getSettings().finish_photos_required !== '0' }); });
route('POST', '/api/tech/jobs/:id/finish-photos', ['tech', ...STAFF], async (req, res, p, me, url) => {
  const j = loadJob(Number(p.id), me), q = url.searchParams;
  const shot = str(q.get('shot'), 80);
  if (!shot || !finishShots().includes(shot)) throw new HttpError(400, 'Pick a shot from the list');
  if (q.get('src') !== 'live') throw new HttpError(400, 'Finish photos have to be taken with the camera in the app');
  const age = Number(q.get('age_ms'));
  if (!isFinite(age) || age < 0 || age > FINISH_MAX_AGE_MS) throw new HttpError(400, 'That photo is too old — take it again now');
  const buf = await readRaw(req, 15e6);
  if (!(buf[0] === 0xff && buf[1] === 0xd8)) throw new HttpError(400, 'Photo must be a JPEG');
  const takenAt = new Date(Date.now() - age).toISOString();
  const key = `jobs/${j.id}/finish/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  await storage.put(key, buf, 'image/jpeg');
  const n = x => { const v = Number(x); return x === null || x === '' || !isFinite(v) ? null : v; };
  const before = finishOut(j.id);
  const r = db.prepare(`INSERT INTO finish_photos (job_id, shot, storage_key, user_id, user_name, taken_at, lat, lng, gps_accuracy, width, height, device)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(j.id, shot, key, me.id, whoDid(me), takenAt, n(q.get('lat')), n(q.get('lng')), n(q.get('acc')),
      int(q.get('w')), int(q.get('h')), str(req.headers['user-agent'], 300));
  const after = finishOut(j.id);
  if (after.complete && !before.complete) {
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)')
      .run(j.id, 'finish_photos', `${before.done} of ${before.total}`, `All ${after.total} finish photos taken`, whoDid(me));
  }
  pushGrid(j.id);
  send(res, 201, { id: Number(r.lastInsertRowid), ...after });
});
route('GET', '/api/files/finish-photo/:id', [...STAFF, 'tech'], async (req, res, p, me) => {
  const ph = db.prepare('SELECT * FROM finish_photos WHERE id = ?').get(Number(p.id));
  if (!ph) throw new HttpError(404, 'Photo not found');
  loadJob(ph.job_id, me); // techs only see their own jobs
  send(res, 200, await storage.get(ph.storage_key), { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
});

// ---------- customers grid ----------
const GRID_SELECT = `${JOB_SELECT.replace('SELECT j.*,', `SELECT j.*,
    (SELECT signed_at FROM inspections WHERE job_id = j.id AND type = 'rental_dropoff' AND status = 'signed' ORDER BY id LIMIT 1) AS rental_out_at,
    (SELECT signed_at FROM inspections WHERE job_id = j.id AND type = 'rental_return' AND status = 'signed' ORDER BY id DESC LIMIT 1) AS rental_in_at,
    (SELECT ROUND(SUM(amount), 2) FROM job_payments WHERE job_id = j.id AND kind IN ('initial', 'supplement')) AS checks_total,
    (SELECT COUNT(DISTINCT shot) FROM finish_photos WHERE job_id = j.id AND shot IN (SELECT value FROM lists WHERE list_key = 'finish_photo')) AS fin_done,
    (SELECT COUNT(*) FROM qc_checks WHERE job_id = j.id AND item IN (SELECT value FROM lists WHERE list_key = 'qc_check')) AS qc_done,
    j.finish_waived_at AS fin_waived,
    (SELECT json_object('ordered_at', ordered_at, 'ordered_by', ordered_by, 'note', ordered_note, 'eta', eta, 'status', status, 'status_at', status_at,
      'n', (SELECT COUNT(*) FROM part_requests p2 WHERE p2.job_id = j.id AND p2.kind = 'parts' AND p2.status != 'canceled'))
      FROM part_requests WHERE job_id = j.id AND kind = 'parts' AND status != 'canceled' ORDER BY id DESC LIMIT 1) AS last_parts,`)}`;
// PARTS ORDERED / PARTS ETA: from the job's latest parts order (not canceled)
function partsCols(json) {
  let p; try { p = JSON.parse(json || 'null'); } catch { p = null; }
  if (!p) return { parts_ordered: null, parts_eta: null };
  const when = iso => new Date(iso).toLocaleString('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric', year: '2-digit', hour: 'numeric', minute: '2-digit' }).replace(',', '');
  const initials = n => String(n || '').replace(/\(.*\)/g, '').trim().split(/\s+/).map(w => w[0] || '').join('').toUpperCase();
  let ordered = p.status === 'requested' ? 'NOT ORDERED YET' : p.ordered_at ? `${when(p.ordered_at)} ${initials(p.ordered_by)}`.trim() : (p.note || '');
  if (ordered && p.n > 1) ordered += ` (+${p.n - 1} more)`;
  const eta = ['received', 'done'].includes(p.status) ? `HERE ${p.status_at ? new Date(p.status_at).toLocaleDateString('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric' }) : ''}`.trim() : (p.eta || '');
  return { parts_ordered: ordered || null, parts_eta: eta || null };
}
function gridRowOut(r) {
  // Rental days: drop-off to return (or to today while the customer still has the car)
  let rental_days = null;
  if (r.rental_out_at) rental_days = Math.max(1, Math.ceil(((r.rental_in_at ? Date.parse(r.rental_in_at) : Date.now()) - Date.parse(r.rental_out_at)) / 86400000));
  const days = numOrNull(r.rental_days_billed) ?? rental_days, rate = numOrNull(r.rental_rate) ?? defaultRentalRate();
  const rental_billed = days != null && rate ? Math.round(days * rate * 100) / 100 : null;
  const { last_parts, ...rest } = r; r = rest;
  return { ...r, ...partsCols(last_parts), rental_days_billed: numOrNull(r.rental_days_billed), rental_rate: numOrNull(r.rental_rate), rental_paid: numOrNull(r.rental_paid),
    number: r.job_no || String(1000 + r.id), rental_days, rental_billed, rental_out: !!r.rental_out_at && !r.rental_in_at, ...inspectionCounts() };
}
// How many finish photos and QC items each job needs (the same for every job), for the QC / PHOTOS column
const INSP = new TENANCY.CompanyMap(); // per company: { at, counts }
function inspectionCounts() {
  const c = INSP.get('c');
  if (c && Date.now() - c.at < 30e3) return c.counts;
  const n = k => db.prepare('SELECT COUNT(*) AS n FROM lists WHERE list_key = ?').get(k).n;
  const counts = { fin_total: n('finish_photo'), qc_total: n('qc_check') };
  INSP.set('c', { at: Date.now(), counts });
  return counts;
}
function gridRow(id) { const r = db.prepare(GRID_SELECT + ' WHERE j.id = ?').get(id); return r ? gridRowOut(r) : null; }
function staffIds() { return db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id); }
function pushGrid(id) { const row = gridRow(id); if (row) pushTo(staffIds(), 'job', row); GSHEET?.jobChanged(id); }
// NO column = the sales person's car count: their 1st car is 1, their 2nd is 2… Filled in when a job gets a sales person
// and NO is still empty (never overwrites a number that's there). Next number = that person's highest NO + 1.
function autoSheetNo(id, who) {
  const j = db.prepare('SELECT salesperson, sheet_no FROM jobs WHERE id = ?').get(id);
  const sp = String(j?.salesperson || '').trim();
  if (!sp || String(j.sheet_no ?? '').trim()) return null;
  const top = db.prepare(`SELECT MAX(CAST(TRIM(sheet_no) AS INTEGER)) AS m FROM jobs WHERE id != ? AND UPPER(TRIM(salesperson)) = UPPER(?) AND TRIM(sheet_no) GLOB '[0-9]*' AND TRIM(sheet_no) NOT GLOB '*[^0-9]*'`).get(id, sp).m || 0;
  const n = String(top + 1);
  db.prepare('UPDATE jobs SET sheet_no = ? WHERE id = ?').run(n, id);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(id, 'sheet_no', n, `Auto: ${sp}'s car #${n}${who ? ' (' + who + ')' : ''}`);
  return n;
}

const statusSplitDone = () => getSettings().status_split_done === '1';
function listsOut() {
  const out = Object.fromEntries(Object.keys(GRID.LIST_LABELS).map(k => [k, []]));
  for (const r of db.prepare('SELECT id, list_key, value, color, grp FROM lists ORDER BY list_key, sort, id').all()) (out[r.list_key] = out[r.list_key] || []).push({ id: r.id, value: r.value, color: r.color, grp: r.grp || null });
  return out;
}
function prefsOf(userId) { try { return JSON.parse(db.prepare('SELECT prefs FROM users WHERE id = ?').get(userId)?.prefs || '{}'); } catch { return {}; } }

route('GET', '/api/grid', STAFF, (req, res, p, me, url) => {
  const rows = db.prepare(GRID_SELECT + ' ORDER BY CAST(j.job_no AS INTEGER) DESC, j.id DESC LIMIT 5000').all().map(gridRowOut);
  send(res, 200, {
    // PAPERWORK STATUS shows once the old CURRENT TASK STATUS has been split (Settings → Split task status)
    columns: GRID.COLUMNS.filter(c => !c.rtw && (c.key !== 'paperwork_status' || statusSplitDone())), statusSplit: statusSplitDone(), presets: GRID.PRESETS, lists: listsOut(), listLabels: GRID.LIST_LABELS, rows, prefs: prefsOf(me.id).grid || null,
    valets: db.prepare(`SELECT id, name FROM users WHERE ${VALET_POOL} ORDER BY name`).all(),
    fleet: db.prepare("SELECT id, unit, year, make, model, stage FROM vehicles WHERE status != 'retired'").all().sort(byUnit),
    insurers: db.prepare("SELECT name FROM vendors WHERE type = 'insurance' AND active = 1 ORDER BY name COLLATE NOCASE").all().map(v => v.name),
  });
});

// Save one cell
route('PATCH', '/api/jobs/:id/cell', STAFF, async (req, res, p, me) => {
  const id = Number(p.id), existing = loadJob(id, me), b = await readBody(req);
  const col = GRID.COLUMNS.find(c => c.key === b.key);
  if (!col || col.type === 'computed') throw new HttpError(400, "That column can't be edited");
  let value;
  if (col.key === 'valet_id') {
    value = int(b.value);
    if (value && !db.prepare("SELECT 1 FROM users WHERE id = ? AND active = 1").get(value)) throw new HttpError(400, 'Unknown valet');
  } else if (col.key === 'rental_vehicle_id') {
    value = int(b.value);
    if (value && !db.prepare('SELECT 1 FROM vehicles WHERE id = ?').get(value)) throw new HttpError(400, 'Unknown rental car');
  } else value = (JOB_FIELDS[col.key] || CELL[col.type] || CELL.text)(b.value);
  if (col.key === 'job_no') {
    if (!value) throw new HttpError(400, 'Job number cannot be blank');
    if (db.prepare('SELECT 1 FROM jobs WHERE job_no = ? AND id != ?').get(value, id)) throw new HttpError(400, `Job number ${value} is already used`);
  }
  const old = existing[col.key];
  if (String(old ?? '') === String(value ?? '')) return send(res, 200, gridRow(id));
  finishGate(existing, { [col.key]: value });
  const sets = { [col.key]: value };
  if (col.key === 'pickup_window' && value) { const w = applyWindow({ pickup_window: value }); sets.scheduled_time = w.scheduled_time; sets.scheduled_end = w.scheduled_end; }
  if (col.key === 'first_name' || col.key === 'last_name') {
    const first = col.key === 'first_name' ? value : existing.first_name, last = col.key === 'last_name' ? value : existing.last_name;
    sets.customer_name = [first, last].filter(Boolean).join(' ') || existing.customer_name;
  }
  db.prepare(`UPDATE jobs SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), id);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(id, col.key, old == null ? null : String(old), value == null ? null : String(value), me.name);
  if (col.key === 'rental_vehicle_id') rentalStageSync(id, existing, { ...existing, rental_vehicle_id: value });
  if (col.key === 'started' && value && !old) markTechWorking(id, me.name + ' (▶ Start)');
  if (col.key === 'amount_approved') rtwAmountChanged(id, old, value);
  if (col.key === 'salesperson' && value) autoSheetNo(id, me.name);
  pushGrid(id);
  if (['valet_id', 'scheduled_date', 'pickup_window', 'status'].includes(col.key)) valetAlerts(id, existing, me);
  if (col.key === 'cust_vin') vinChanged(id, existing);
  if (['gone', 'task_status', 'amount_approved'].includes(col.key)) finalAuthorizationCheck(id);
  send(res, 200, gridRow(id));
});
route('GET', '/api/jobs/:id/changes', STAFF, (req, res, p, me) => {
  loadJob(Number(p.id), me);
  send(res, 200, db.prepare('SELECT * FROM job_changes WHERE job_id = ? ORDER BY id DESC LIMIT 200').all(Number(p.id)));
});
// Fill in a grid date automatically (only if nobody has entered one yet)
function autoDate(jobId, field, why) {
  const cur = db.prepare(`SELECT ${field} AS v FROM jobs WHERE id = ?`).get(jobId)?.v;
  if (cur) return;
  const t = today();
  db.prepare(`UPDATE jobs SET ${field} = ? WHERE id = ?`).run(t, jobId);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(jobId, field, t, 'Automatic — ' + why);
}

// When work on a car starts (▶ Start on the Customers list, the tech app, or a tech's first labor timer),
// the JOB STATUS becomes "BUILD STARTED" (added to the status list if it isn't there yet)
const TECH_WORKING = 'BUILD STARTED';
function markTechWorking(jobId, who) {
  if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'task_status' AND value = ?").get(TECH_WORKING)) {
    const sort = (db.prepare("SELECT MAX(sort) AS s FROM lists WHERE list_key = 'task_status'").get().s ?? -1) + 1;
    db.prepare("INSERT INTO lists (list_key, value, sort) VALUES ('task_status', ?, ?)").run(TECH_WORKING, sort);
  }
  const old = db.prepare('SELECT task_status FROM jobs WHERE id = ?').get(jobId)?.task_status ?? null;
  if (old === TECH_WORKING) return;
  db.prepare('UPDATE jobs SET task_status = ? WHERE id = ?').run(TECH_WORKING, jobId);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(jobId, 'task_status', old, TECH_WORKING, who);
}

// Per-person saved column choices
route('PUT', '/api/me/prefs', EVERYONE, async (req, res, p, me) => {
  const b = await readBody(req), prefs = prefsOf(me.id);
  if (b.grid !== undefined) {
    const keys = new Set(GRID.COLUMNS.map(c => c.key));
    const g = b.grid || {};
    prefs.grid = { hidden: (g.hidden || []).filter(k => keys.has(k)), preset: str(g.preset, 30), widths: Object.fromEntries(Object.entries(g.widths || {}).filter(([k, w]) => keys.has(k) && Number(w) >= 40 && Number(w) <= 600)), sort: keys.has(g.sort && g.sort.key) ? { key: g.sort.key, dir: g.sort.dir > 0 ? 1 : -1 } : undefined,
      view: g.view === 'sheet' ? 'sheet' : undefined }; // Customers page: slim list (default) or the full spreadsheet
  }
  // Screen language for this login: 'en' (default) or 'es'. Follows the person to every phone and computer.
  if (b.lang !== undefined) { if (b.lang === 'es') prefs.lang = 'es'; else delete prefs.lang; }
  db.prepare('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify(prefs), me.id);
  send(res, 200, { ok: true, prefs });
});

// Editable dropdown lists (task statuses, sales people, techs…)
route('GET', '/api/lists', STAFF, (req, res) => send(res, 200, { lists: listsOut(), labels: GRID.LIST_LABELS }));
route('PUT', '/api/lists/(?<key>[a-z_]+)', STAFF, async (req, res, p) => {
  if (!GRID.LIST_LABELS[p.key]) throw new HttpError(404, 'Unknown list');
  const items = ((await readBody(req)).items || []).map(i => ({ value: str(i.value, 300), color: /^#[0-9a-f]{6}$/i.test(i.color || '') ? i.color : null,
    grp: GRID.PAPERWORK_GROUPS[i.grp] && i.grp ? i.grp : null })).filter(i => i.value);
  const seen = new Set();
  for (const i of items) { const k = i.value.toUpperCase(); if (seen.has(k)) throw new HttpError(400, `"${i.value}" is listed twice`); seen.add(k); }
  if (p.key === 'task_status' || p.key === 'paperwork_status') for (const i of items) if (i.value.includes(';')) throw new HttpError(400, `"${i.value}": statuses can't contain a semicolon (;)`);
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM lists WHERE list_key = ?').run(p.key);
    const ins = db.prepare('INSERT INTO lists (list_key, value, color, sort, grp) VALUES (?, ?, ?, ?, ?)');
    items.forEach((i, k) => ins.run(p.key, i.value, i.color, k, i.grp));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  pushTo(staffIds(), 'lists', { key: p.key });
  send(res, 200, { ok: true, lists: listsOut() });
});

// ---------- Split the old CURRENT TASK STATUS into CAR STATUS + PAPERWORK STATUS ----------
// Admin-only, done once: the preview shows every job's old status next to what it becomes (src/grid.js STATUS_SPLIT);
// Apply converts the jobs, swaps in the new car status list, and the changes go to the Google Sheet like any edit.
// Undo puts back the jobs' old statuses and the old list (kept in settings.status_split_backup).
const SHEET_STATUS_VERSION = 12; // DentCenterSync.gs version that has the PAPERWORK STATUS column set-up
function statusSplitPreview() {
  const jobs = db.prepare('SELECT id, job_no, first_name, last_name, customer_name, vehicle, task_status, paperwork_status, gone, rtd, started, status FROM jobs ORDER BY id').all();
  return jobs.map(j => {
    const r = GRID.splitStatus(j);
    return { id: j.id, number: j.job_no || String(1000 + j.id), name: [j.first_name, j.last_name].filter(Boolean).join(' ') || j.customer_name, vehicle: j.vehicle,
      gone: j.gone, old: j.task_status || '', car: r.car, paperwork: r.paperwork, notes: r.notes,
      changed: (r.car || '') !== (j.task_status || '') || (r.paperwork || '') !== (j.paperwork_status || '') };
  });
}
route('GET', '/api/status-split', ADMIN, (req, res) => {
  const set = getSettings();
  send(res, 200, { done: statusSplitDone(), rows: statusSplitPreview(), carList: GRID.CAR_STATUSES.map(([value, color]) => ({ value, color })),
    paperworkList: listsOut().paperwork_status, groups: GRID.PAPERWORK_GROUPS, canUndo: !!set.status_split_backup,
    sheet: { connected: !!GSHEET?.enabled?.(), version: Number(set.gsheet_script_version || 0), needs: SHEET_STATUS_VERSION } });
});
route('POST', '/api/status-split/apply', ADMIN, async (req, res, p, me) => {
  if (statusSplitDone()) throw new HttpError(400, 'The statuses have already been split');
  const rows = statusSplitPreview();
  const backup = { list: db.prepare("SELECT value, color, sort FROM lists WHERE list_key = 'task_status' ORDER BY sort, id").all(),
    jobs: Object.fromEntries(rows.map(r => [r.id, [r.old, db.prepare('SELECT paperwork_status FROM jobs WHERE id = ?').get(r.id).paperwork_status]])) };
  const changed = [];
  db.exec('BEGIN');
  try {
    db.prepare("DELETE FROM lists WHERE list_key = 'task_status'").run();
    const ins = db.prepare("INSERT INTO lists (list_key, value, color, sort) VALUES ('task_status', ?, ?, ?)");
    GRID.CAR_STATUSES.forEach(([v, c], k) => ins.run(v, c, k));
    const up = db.prepare('UPDATE jobs SET task_status = ?, paperwork_status = ? WHERE id = ?');
    const log = db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)');
    for (const r of rows) {
      if (!r.changed) continue;
      const curPaper = backup.jobs[r.id][1];
      up.run(r.car || null, r.paperwork || null, r.id);
      if ((r.car || '') !== (r.old || '')) log.run(r.id, 'task_status', r.old || null, r.car || null, me.name + ' (status split)');
      if ((r.paperwork || '') !== (curPaper || '')) log.run(r.id, 'paperwork_status', curPaper || null, r.paperwork || null, me.name + ' (status split)');
      changed.push(r.id);
    }
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('status_split_backup', ?)").run(JSON.stringify(backup));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('status_split_done', '1')").run();
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  pushTo(staffIds(), 'lists', { key: 'task_status' });
  for (const id of changed) pushGrid(id); // → everyone's screen and the Google Sheet
  send(res, 200, { ok: true, changed: changed.length });
});
route('POST', '/api/status-split/undo', ADMIN, async (req, res, p, me) => {
  const set = getSettings();
  if (!statusSplitDone() || !set.status_split_backup) throw new HttpError(400, 'There is nothing to undo');
  const backup = JSON.parse(set.status_split_backup), changed = [];
  db.exec('BEGIN');
  try {
    db.prepare("DELETE FROM lists WHERE list_key = 'task_status'").run();
    const ins = db.prepare("INSERT INTO lists (list_key, value, color, sort) VALUES ('task_status', ?, ?, ?)");
    backup.list.forEach(i => ins.run(i.value, i.color, i.sort));
    const log = db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)');
    for (const [id, [oldCar, oldPaper]] of Object.entries(backup.jobs)) {
      const j = db.prepare('SELECT task_status, paperwork_status FROM jobs WHERE id = ?').get(Number(id));
      if (!j || ((j.task_status || '') === (oldCar || '') && (j.paperwork_status || '') === (oldPaper || ''))) continue;
      db.prepare('UPDATE jobs SET task_status = ?, paperwork_status = ? WHERE id = ?').run(oldCar || null, oldPaper || null, Number(id));
      log.run(Number(id), 'task_status', j.task_status, oldCar || null, me.name + ' (status split undone)');
      changed.push(Number(id));
    }
    db.prepare("DELETE FROM settings WHERE key IN ('status_split_backup', 'status_split_done')").run();
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  pushTo(staffIds(), 'lists', { key: 'task_status' });
  for (const id of changed) pushGrid(id);
  send(res, 200, { ok: true, changed: changed.length });
});

// Vendors (insurance companies, parts suppliers, body shops…)
const vendorEmails = x => { const s = str(x, 300); if (!s) return null; const l = s.split(/[,;\s]+/).filter(Boolean); for (const a of l) email(a); return l.join(', '); };
const VENDOR_FIELDS = { name: x => str(x, 120), type: x => (GRID.VENDOR_TYPES[x] ? x : 'other'), contact: x => str(x, 120), phone: x => str(x, 40), email: vendorEmails, address: x => str(x, 300), notes: x => str(x, 2000),
  makes: x => str(x, 300), account_no: x => str(x, 60) }; // makes / account_no: parts suppliers — which makes they get orders for (src/dealer-orders.js)
route('GET', '/api/vendors', STAFF, (req, res) => send(res, 200, { types: GRID.VENDOR_TYPES, vendors: db.prepare('SELECT * FROM vendors WHERE active = 1 ORDER BY type, name COLLATE NOCASE').all() }));
route('POST', '/api/vendors', STAFF, async (req, res) => {
  const b = await readBody(req), v = Object.fromEntries(Object.entries(VENDOR_FIELDS).map(([k, fn]) => [k, fn(b[k])]));
  if (!v.name) throw new HttpError(400, 'Vendor name is required');
  if (db.prepare('SELECT 1 FROM vendors WHERE name = ? COLLATE NOCASE AND type = ? AND active = 1').get(v.name, v.type)) throw new HttpError(400, `${v.name} is already in the list`);
  const r = db.prepare(`INSERT INTO vendors (${Object.keys(v).join(',')}) VALUES (${Object.keys(v).map(() => '?').join(',')})`).run(...Object.values(v));
  send(res, 201, { id: Number(r.lastInsertRowid) });
});
route('PUT', '/api/vendors/:id', STAFF, async (req, res, p) => {
  const cur = db.prepare('SELECT * FROM vendors WHERE id = ?').get(Number(p.id));
  if (!cur) throw new HttpError(404, 'Vendor not found');
  const b = await readBody(req), v = Object.fromEntries(Object.entries(VENDOR_FIELDS).map(([k, fn]) => [k, b[k] !== undefined ? fn(b[k]) : cur[k]]));
  if (!v.name) throw new HttpError(400, 'Vendor name is required');
  db.prepare(`UPDATE vendors SET ${Object.keys(v).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(v), cur.id);
  send(res, 200, { ok: true });
});
route('DELETE', '/api/vendors/:id', STAFF, (req, res, p) => { db.prepare('UPDATE vendors SET active = 0 WHERE id = ?').run(Number(p.id)); send(res, 200, { ok: true }); });

// ---------- documents on a job ----------
const DOC_MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', gif: 'image/gif', webp: 'image/webp',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain', xml: 'application/xml', eml: 'message/rfc822' };
const safeName = n => String(n || 'file').replace(/[^\w.\- ()&#]+/g, '_').slice(0, 120) || 'file';
// Names a phone, camera or scanner app makes up (IMG_1234, CamScanner 12-2-26 09.50, Scanned Document, PXL_…).
// Paperwork uploaded with one of these is saved as "<job / fleet #> <Type>.pdf" instead (e.g. "F310 Rental Agreement.pdf"),
// so it can be found on the job and in Google Drive. Same list as SCAN_MACHINE_NAME in public/scan.js.
const MACHINE_NAME = /^((img|image|photo|pxl|dsc|dcim|scan|scanned|screenshot|doc|document|untitled|new doc|file)([_\- ]?(document|doc|file))?([_\- ]?[\d(].*)?|(camscanner|cam scanner|adobe scan|genius scan|tiny ?scanner|scanner pro|microsoft lens|office lens|notes)\b.*|\d{8}[_-]\d{6}.*|\d[\d\-_. ()]*)$/i;
function paperName(no, label, filename) {
  const name = String(filename || ''), m = name.match(/^(.*?)(\.[A-Za-z0-9]{2,5})?$/), base = (m[1] || '').trim(), ext = m[2] || '';
  if (!no || !label || (base && !MACHINE_NAME.test(base))) return name;
  const type = String(label).replace(/\(.*?\)/g, '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b([a-z])/g, (x, c) => c.toUpperCase()).replace(/ (Of|To|And|For|The|A) /g, w => w.toLowerCase());
  return `${no} ${type}${ext.toLowerCase()}`;
}
async function saveDocument(jobId, buf, filename, { kind = 'other', note = null, source = 'upload', by = null } = {}) {
  if (source !== 'drive' && !['other', 'photo'].includes(kind) && GRID.DOC_KINDS[kind]) {
    const j = db.prepare('SELECT id, job_no FROM jobs WHERE id = ?').get(jobId);
    if (j) filename = paperName(j.job_no || jobNumber(j.id), GRID.DOC_KINDS[kind], filename);
  }
  const name = safeName(filename), ext = (name.split('.').pop() || '').toLowerCase();
  const key = `jobs/${jobId}/documents/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}`;
  await storage.put(key, buf, DOC_MIME[ext] || 'application/octet-stream');
  const r = db.prepare('INSERT INTO documents (job_id, storage_key, filename, mime, size, kind, note, source, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(jobId, key, name, DOC_MIME[ext] || 'application/octet-stream', buf.length, GRID.DOC_KINDS[kind] ? kind : 'other', note, source, by);
  const docId = Number(r.lastInsertRowid);
  readCountSheetDoc(docId, source, by);
  return docId;
}
// A file filed as a dent count sheet (kind scope_sheet) becomes a count sheet on the job, read in the background
// (src/countsheet.js). From Google Drive only for open jobs, so syncing old folders doesn't re-read finished jobs.
function readCountSheetDoc(docId, source, by) {
  const d = db.prepare(`SELECT d.kind, j.id AS open FROM documents d LEFT JOIN jobs j ON j.id = d.job_id AND j.${OPEN_JOB} WHERE d.id = ?`).get(docId);
  if (!d || d.kind !== 'scope_sheet' || (source === 'drive' && !d.open)) return;
  // (dent count sheets are not part of Roof Center)
}
// ---------- final authorization (src/final-authorization.js) ----------
// When a roof is finished (the job's completed date filled in, or a done task status), the signed
// authorization & direction to pay gets the FINAL AMOUNT (the AMOUNT APPROVED) stamped on it. The final copy is saved
// to the job (so it goes to Drive's DIRECTION TO PAY folder) and emailed to the customer. Sent once per amount: if
// AMOUNT APPROVED changes after the job is completed, an updated copy is made and sent.
const FINAL_AUTH = require('./src/final-authorization');
const finalAuthBusy = new TENANCY.CompanySet();
const isDelivered = j => !!j.gone || GRID.splitStatuses(j.task_status).some(s => GRID.DELIVERED_STATUSES.includes(String(s).toUpperCase()));
const usDate = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : String(d || ''); };
async function sendFinalAuthorization(jobId, { by = 'Automatic', force = false } = {}) {
  if (finalAuthBusy.has(jobId)) return { ok: false, message: 'The final authorization is already being made for this job.' };
  finalAuthBusy.add(jobId);
  try {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
    if (!job) return { ok: false, message: 'Job not found' };
    if (!force && !isDelivered(job)) return { ok: false, message: 'The job is not completed yet' };
    // Automatic sends are for jobs completed from now on: a job completed more than 30 days ago (before this
    // existed, say) is only sent from the job's button, unless it already had a final copy that now needs updating
    const sentBefore = !!db.prepare("SELECT 1 FROM job_changes WHERE job_id = ? AND field = 'final_authorization' LIMIT 1").get(jobId);
    if (!force && !sentBefore && job.gone && /^\d{4}-\d{2}-\d{2}/.test(job.gone) && job.gone.slice(0, 10) < addDays(today(), -30)) return { ok: false, message: 'Completed more than 30 days ago' };
    const amount = FINAL_AUTH.amountOf(job.amount_approved);
    if (!amount) return { ok: false, message: 'AMOUNT APPROVED is blank, so there is no final amount to put on the authorization.' };
    const amountText = FINAL_AUTH.money(amount);
    const last = db.prepare("SELECT new_value FROM job_changes WHERE job_id = ? AND field = 'final_authorization' ORDER BY id DESC LIMIT 1").get(jobId);
    if (!force && last && last.new_value === amountText) return { ok: false, message: 'Already sent with this amount' };
    const orig = db.prepare("SELECT * FROM documents WHERE job_id = ? AND kind = 'authorization' AND COALESCE(source, '') != 'final' ORDER BY id DESC LIMIT 1").get(jobId);
    if (!orig) return { ok: false, message: 'There is no signed authorization on this job (Documents → Authorization / direction to pay), so nothing was sent.' };
    let src = await storage.get(orig.storage_key);
    if (/^image\/(jpeg|png)$/i.test(orig.mime || '')) src = await FINAL_AUTH.imageToPdf(src, orig.mime);
    else if (!/pdf/i.test(orig.mime || '') && !/\.pdf$/i.test(orig.filename)) return { ok: false, message: `The signed authorization on file (${orig.filename}) isn't a PDF or photo, so the final amount couldn't be added.` };
    const no = jobNumber(job.id), deliveredText = usDate(job.gone || today());
    const pdf = await FINAL_AUTH.buildFinalAuthorization(src, { amount, deliveredText, jobNo: no, customer: job.customer_name, property: [job.address, job.city, [job.st, job.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), claim: job.claim_number, insurance: job.insurance });
    const older = db.prepare("SELECT id FROM documents WHERE job_id = ? AND source = 'final'").all(job.id).map(r => r.id);
    await saveDocument(job.id, pdf, `${no} Final Authorization.pdf`, { kind: 'authorization', source: 'final', by,
      note: `Final copy of the signed repair authorization & direction to pay, with the final amount ${amountText} (amount approved) — made when the job was completed` });
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(job.id, 'final_authorization', last ? last.new_value : null, amountText, by);
    // the copy it replaces goes to the trash (and out of Drive), so there's one final copy per job
    for (const id of older) { try { TRASH.put('doc', id, { by }); } catch (e) { console.error('[final authorization] trash old copy', e.message); } }
    let emailMsg = 'No customer email on file, so it was saved but not emailed.';
    if (job.customer_email) {
      const updatedNote = last ? ' This replaces the copy we sent earlier — the approved amount changed.' : '';
      const subject = `Your ${BRAND.profile().name} repair authorization — final amount — job ${no}`;
      const text = `Hi ${job.customer_name},\n\nThank you for choosing ${BRAND.profile().name}. Attached is the final copy of the authorization & direction to pay you signed, showing the final amount of ${amountText} approved for the work on your property${job.address ? ' at ' + job.address : ''}.${updatedNote} Please keep it for your records.\n\n${BRAND.profile().phone ? 'Questions? Call us at ' + BRAND.profile().phone + '.\n\n' : ''}${BRAND.profile().name}`;
      const h = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827"><p>Hi ${h(job.customer_name)},</p><p>Thank you for choosing ${BRAND.profile().name}. Attached is the final copy of the authorization &amp; direction to pay you signed, showing the <b>final amount of ${amountText}</b> approved for the work on your property${job.address ? ' at ' + h(job.address) : ''}.${updatedNote} Please keep it for your records.</p>${BRAND.profile().phone ? '<p>Questions? Call us at ' + h(BRAND.profile().phone) + '.</p>' : ''}<p>${BRAND.profile().name}</p></div>`;
      const filename = `${BRAND.profile().name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Roof-Center'}-final-authorization-${no}.pdf`;
      let status = 'sent', error = null;
      try { const r = await sendEmail({ to: job.customer_email, subject, text, html, attachments: [{ filename, content: pdf, type: 'application/pdf' }] }); if (r.simulated) status = 'simulated'; }
      catch (e) { status = 'failed'; error = e.message; console.error('[final authorization email]', e.message); }
      db.prepare('INSERT INTO sent_emails (job_id, to_addr, cc_addr, subject, message, attachments, status, error, user_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(job.id, job.customer_email, null, subject, text, JSON.stringify([filename]), status, error, by);
      emailMsg = status === 'sent' ? `Emailed to ${job.customer_email}.` : status === 'simulated' ? 'Email is not set up yet, so it was saved but not emailed.' : `Saved, but emailing the customer failed: ${error}`;
    }
    pushGrid(job.id);
    return { ok: true, message: `Final authorization (${amountText}) saved to the job's documents. ${emailMsg}` };
  } finally { finalAuthBusy.delete(jobId); }
}
// Called after anything that can mark a job delivered or change its amount; never holds up or fails the request
function finalAuthorizationCheck(jobId) {
  if (getSettings().final_auth_auto !== '1') return; // switched off in Settings: only the job's button sends it
  setImmediate(() => sendFinalAuthorization(jobId).then(r => { if (r.ok) console.log(`[final authorization] job ${jobId}: ${r.message}`); })
    .catch(e => console.error('[final authorization]', jobId, e)));
}
route('POST', '/api/jobs/:id/final-authorization', STAFF, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me);
  const r = await sendFinalAuthorization(job.id, { by: me.name, force: true });
  if (!r.ok) throw new HttpError(400, r.message);
  send(res, 200, r);
});

const docOut = d => ({ ...d, storage_key: undefined, url: `/api/documents/${d.id}/file` });
const isStaff = me => STAFF.includes(me.role);

route('GET', '/api/jobs/:id/documents', ANY, (req, res, p, me) => {
  const job = loadJob(Number(p.id), me);
  const reports = db.prepare("SELECT id, type, signed_at FROM inspections WHERE job_id = ? AND status = 'signed' ORDER BY id").all(job.id)
    .map(i => ({ id: i.id, label: `${INSPECTION_TYPES[i.type].label} — signed report (PDF)`, signed_at: i.signed_at }));
  send(res, 200, {
    kinds: GRID.DOC_KINDS, documents: db.prepare('SELECT * FROM documents WHERE job_id = ? ORDER BY id DESC').all(job.id).map(docOut).map(d => {
      // what the app read out of a CCC PDF (office only)
      const rd = isStaff(me) && db.prepare('SELECT summary, created_at FROM pdf_reads WHERE document_id = ? ORDER BY id DESC LIMIT 1').get(d.id);
      return rd ? { ...d, read: { ...JSON.parse(rd.summary), at: rd.created_at } } : d;
    }), reports,
    sent: me.role === 'valet' ? [] : db.prepare('SELECT * FROM sent_emails WHERE job_id = ? ORDER BY id DESC LIMIT 50').all(job.id),
  });
});
route('POST', '/api/jobs/:id/documents', ANY, async (req, res, p, me, url) => {
  const job = loadJob(Number(p.id), me);
  const buf = await readRaw(req, 30e6);
  if (!buf.length) throw new HttpError(400, 'The file is empty');
  const q = url.searchParams;
  const id = await saveDocument(job.id, buf, q.get('filename'), { kind: q.get('kind') || 'other', note: str(q.get('note'), 300), source: me.role === 'valet' ? 'valet' : 'upload', by: me.name });
  // a CCC printout (estimate, supplement, final bill, self-audit, PDR worksheet) uploaded by the office is read right away
  let read = null;
  if (isStaff(me) && isPdf(buf) && (['estimate', 'supplement', 'measurement'].includes(q.get('kind')) || /estimate|supp|final.?bill|audit|worksheet|\bins\b|\bccc\b|xact|symbility|eagle|hover|quick.?measure|roofsnap|roofr|measure/i.test(q.get('filename') || ''))) {
    try { read = await readDocumentPdf(db.prepare('SELECT * FROM documents WHERE id = ?').get(id), job, me.name); }
    catch (e) { read = { error: e.message }; }
  }
  send(res, 201, { id, read });
});
// Read a CCC PDF in Documents: estimate lines → repair order + price-chart check, blanks on the job filled in;
// a Self-Audit's rate changes and a PDR worksheet's dent counts are kept for the job's estimate check
async function readDocumentPdf(doc, job, who) {
  const buf = await storage.get(doc.storage_key);
  if (!isPdf(buf)) throw new HttpError(400, 'Only PDF files can be read');
  const xact = await readInsurancePdf(buf);
  if (xact) {
    // another claim's estimate filed on this job by mistake must not replace this job's numbers
    const normC = v => String(v || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
    if (job.claim_number && xact.fields.claim_number && normC(job.claim_number) !== normC(xact.fields.claim_number)) {
      PAPERWORK.setOutcome(doc.id, { used: false, why: `Not used: this estimate is for claim ${xact.fields.claim_number}, but the job's claim # is ${job.claim_number}. If the job's claim # is wrong, fix it and read the PDF again.` });
      return { ...xactSummary(xact), error: `Claim # ${xact.fields.claim_number} on the estimate doesn't match the job's claim # ${job.claim_number} — nothing was changed` };
    }
    const ocrBad = xact.ocr && (!xact.checks.length || xact.checks.some(c => !c.ok));
    if (!ocrBad && (xact.totals.rcv || xact.lines.length)) {
      const f = { ...xact.fields, job_type: 'INSURANCE' }; delete f.type_of_loss;
      const out = await applyImport(f, job.id, { who: `${who} (read PDF)`, pdf: buf, xact, docId: doc.id, source: xact.source });
      PAPERWORK.setOutcome(doc.id, { used: true, how: out.estimate?.duplicate ? 'Same as the estimate already on the job' : `Became the job's ${xact.doc_label.toLowerCase()}${out.estimate?.change ? ` (RCV ${out.estimate.change > 0 ? '+' : ''}$${out.estimate.change.toLocaleString('en-US')})` : ''}`, changes: out.changes.length });
      return { ...out.pdf, changes: out.changes, estimate: out.estimate };
    }
    PAPERWORK.setOutcome(doc.id, { used: false, why: ocrBad ? 'Read from a scan, but the printed totals don\'t add up — not used. Get the original PDF from the adjuster.' : 'No totals or line items could be read' });
    applyAdjuster(job.id, xact.fields, `${who} (read PDF)`);
    return xactSummary(xact);
  }
  if (doc.kind === 'measurement') {
    const m = await require('./src/measurepdf').readMeasurePdf(buf);
    if (m.found) {
      const SRC = { eagleview: 'EagleView', hover: 'Hover', gaf: 'GAF QuickMeasure', roofsnap: 'RoofSnap', roofr: 'Roofr', pictometry: 'Aerial report', other: 'Other' };
      const body = { ...m, source: SRC[m.source] || 'Other' }; for (const k of ['no_text', 'found', 'source_label']) delete body[k];
      ROOFING.add('measurements', job.id, body, `${who} (read ${m.source_label})`);
      PAPERWORK.setOutcome(doc.id, { used: true, how: `Measurements read (${m.squares ?? '?'} squares${m.pitch ? ', ' + m.pitch : ''})` });
      return { doc_kind: 'measurement', doc_label: m.source_label, total: null, lines: 0, checks: [], squares: m.squares, pitch: m.pitch };
    }
  }
  const r = await readPdf(buf);
  // only a real read replaces the estimate on the job: a printout from other estimating software (Mitchell,
  // Audatex) can come out as a stray line or two with no total, which must never wipe a good estimate
  const sum0 = CCCPDF.ESTIMATE_PDFS.includes(r.doc_kind) ? pdfSummary(r) : null;
  // a scan read through OCR is only trusted when every printed total adds up again
  const ocrBad = r.ocr ? (!r.checks || !r.checks.length ? 1 : r.checks.filter(c => !c.ok).length) : 0;
  if (sum0 && r.lines.length && (sum0.lines > 0 || sum0.total) && !ocrBad) {
    const out = await applyImport(r.fields, job.id, { who: `${who} (read PDF)`, pdf: buf, parsed: r, docId: doc.id, source: 'ccc-pdf' });
    PAPERWORK.setOutcome(doc.id, { used: true, how: out.ro?.duplicate ? 'Same as the estimate already on the job' : out.ro?.merged ? `Merged into the repair order as ${out.ro.label || 'a supplement'}` : `Became the job's estimate${out.ro?.label ? ` (${out.ro.label})` : ''}`,
      changes: (out.changes || []).length, vin_mismatch: !!out.vin_mismatch });
    return { ...out.pdf, changes: out.changes, ro: out.ro, vin_mismatch: out.vin_mismatch };
  }
  logPdfRead(job.id, doc.id, r, who);
  PAPERWORK.setOutcome(doc.id, r.no_text ? { used: false, why: r.ocr_error ? `Not used: it's a scan and OCR failed (${String(r.ocr_error).slice(0, 120)})` : process.env.OCR_URL ? "Not used: it's a scan and OCR found no text in it" : "Not used: it's a scan, so there's no text to read" }
    : ocrBad && sum0 ? { used: false, why: `Read from a scan, but ${ocrBad === 1 && !(r.checks || []).length ? 'there were no totals to check it against' : `${ocrBad} printed total${ocrBad === 1 ? " doesn't" : "s don't"} add up`} — not used, so a misread number can't get onto the job. Get the original PDF from the estimating software or the adjuster.` } : sum0 ? { used: false, why: "Not used: no estimate lines or total could be read, so the job's estimate was left as it was" }
    : r.doc_kind === 'self_audit' ? { used: true, how: 'Labor rates checked against your accepted rates' }
    : r.doc_kind === 'pdr_worksheet' ? { used: true, how: 'Dent counts kept for the estimate check' }
    : { used: false, why: ['estimate', 'supplement'].includes(doc.kind) ? 'Not a CCC estimate — only the adjuster was taken off it' : 'Nothing to take from it' });
  // not a CCC estimate (e.g. another shop's or insurer's printout) but filed as one: still take the adjuster off it
  if (['estimate', 'supplement'].includes(doc.kind)) applyAdjuster(job.id, r.fields, `${who} (read PDF)`);
  return pdfSummary(r);
}
// The insurer's adjuster from an estimate PDF ("Adjuster: LANE, JEFFERY, (808) 219-7656" / "Appraiser Information")
// fills Adjuster / Adj Phone / Adj Email only where they're blank: what the office typed in (often a later
// correction from a call) always stays. A different adjuster than the one already on the job is left alone,
// so one person's phone never lands next to another person's name.
const ADJ_FIELDS = ['adj_name', 'adj_phone', 'adj_email'];
function applyAdjuster(jobId, f, who) {
  f = f || {};
  if (!ADJ_FIELDS.some(k => f[k])) return [];
  const job = db.prepare('SELECT adj_name, adj_phone, adj_email FROM jobs WHERE id = ?').get(jobId);
  if (!job) return [];
  const norm = v => String(v || '').replace(/[^a-z]/gi, '').toLowerCase();
  if (job.adj_name && f.adj_name && norm(job.adj_name) !== norm(f.adj_name)) return [];
  if (job.adj_name && !f.adj_name) return []; // can't tell whose phone / email this is
  const changes = [];
  for (const k of ADJ_FIELDS) {
    const v = f[k];
    if (!v || (job[k] !== null && job[k] !== '')) continue;
    db.prepare(`UPDATE jobs SET ${k} = ? WHERE id = ?`).run(v, jobId);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(jobId, k, null, String(v), who);
    changes.push(k);
  }
  if (changes.length) pushGrid(jobId);
  return changes;
}
// Same, straight from a file's bytes (estimates that arrive from Google Drive). Never throws.
async function fillAdjusterFromPdf(jobId, buf, who) {
  try {
    if (!isPdf(buf)) return [];
    const x = await readInsurancePdf(buf);
    if (x) return applyAdjuster(jobId, x.fields, who);
    const r = await CCCPDF.readCccPdf(buf);
    return applyAdjuster(jobId, r.fields, who);
  } catch (e) { console.error('[adjuster from pdf]', e.message); return []; }
}
// Admin troubleshooting for scans: the OCR text rows as plain lines ("page|y|x:text|x:text…"), paged with ?from=&n=
route('GET', '/api/documents/:id/ocr-rows', ADMIN, async (req, res, p, me, url) => {
  const d = loadDoc(Number(p.id), me);
  const buf = await storage.get(d.storage_key);
  if (!isPdf(buf)) throw new HttpError(400, 'Only PDF files can be read');
  const rows = await CCCPDF.ocrRowsOf(buf);
  if (!rows) throw new HttpError(400, 'OCR is not set up (OCR_URL)');
  const r1 = n => Math.round(n * 10) / 10;
  const lines = rows.map(r => [r.page, r1(r.y), ...(r.cells || []).map(c => `${r1(c.x)}:${c.s}`)].join('|'));
  const from = Math.max(0, Number(url.searchParams.get('from')) || 0), n = Math.min(2000, Number(url.searchParams.get('n')) || 2000);
  send(res, 200, { total: lines.length, from, lines: lines.slice(from, from + n) });
});
route('POST', '/api/documents/:id/read', STAFF, async (req, res, p, me) => {
  const d = loadDoc(Number(p.id), me), job = loadJob(d.job_id, me);
  const read = await readDocumentPdf(d, job, me.name);
  pushGrid(job.id);
  send(res, 200, read);
});
function loadDoc(id, me) {
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  if (!d) throw new HttpError(404, 'Document not found');
  loadJob(d.job_id, me);
  return d;
}
route('GET', '/api/documents/:id/file', ANY, async (req, res, p, me, url) => {
  const d = loadDoc(Number(p.id), me);
  const disp = url.searchParams.get('download') ? 'attachment' : 'inline';
  send(res, 200, await storage.get(d.storage_key), { 'Content-Type': d.mime || 'application/octet-stream', 'Content-Disposition': `${disp}; filename="${d.filename.replace(/"/g, '')}"`, 'Cache-Control': 'private, max-age=3600' });
});
route('PUT', '/api/documents/:id', STAFF, async (req, res, p, me) => {
  const d = loadDoc(Number(p.id), me), b = await readBody(req);
  db.prepare('UPDATE documents SET kind = ?, note = ? WHERE id = ?').run(GRID.DOC_KINDS[b.kind] ? b.kind : d.kind, b.note !== undefined ? str(b.note, 300) : d.note, d.id);
  if (b.kind === 'scope_sheet' && d.kind !== 'scope_sheet') readCountSheetDoc(d.id, 'upload', me.name); // re-filed as a dent count sheet
  // rename: the extension stays what the file really is. Only Roof Center's name changes (a copy already in Google Drive keeps its name).
  if (b.filename !== undefined) {
    const ext = (d.filename.match(/\.[A-Za-z0-9]{2,5}$/) || [''])[0];
    let base = String(b.filename || '').trim().replace(/\.[A-Za-z0-9]{2,5}$/, '');
    if (!base) throw new HttpError(400, 'Type a file name');
    db.prepare('UPDATE documents SET filename = ? WHERE id = ?').run(safeName(base + ext), d.id);
  }
  send(res, 200, { ok: true });
});
route('DELETE', '/api/documents/:id', STAFF, async (req, res, p, me) => {
  const d = loadDoc(Number(p.id), me);
  TRASH.put('doc', d.id, { by: me.name }); // kept in the trash for 30 days with its reads (src/trash.js); its reads leave the job until it's put back
  send(res, 200, { ok: true, trashed: true });
});

// Email documents + signed reports to the adjuster (or anyone), and keep a record
route('POST', '/api/jobs/:id/send', STAFF, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  const split = s => String(s || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
  const to = split(b.to), cc = split(b.cc);
  if (!to.length) throw new HttpError(400, 'Enter who to send it to');
  for (const a of [...to, ...cc]) email(a);
  const attachments = [];
  for (const id of b.documents || []) {
    const d = db.prepare('SELECT * FROM documents WHERE id = ? AND job_id = ?').get(Number(id), job.id);
    if (d) attachments.push({ filename: d.filename, content: await storage.get(d.storage_key), type: d.mime });
  }
  for (const id of b.reports || []) {
    const i = db.prepare("SELECT * FROM inspections WHERE id = ? AND job_id = ? AND status = 'signed'").get(Number(id), job.id);
    if (i && i.pdf_key) attachments.push({ filename: `${jobNumber(job.id)}-${i.type.replace('_', '-')}-report-${i.id}.pdf`, content: await storage.get(i.pdf_key), type: 'application/pdf' });
  }
  const total = attachments.reduce((s, a) => s + a.content.length, 0);
  if (total > 35e6) throw new HttpError(400, `Attachments add up to ${(total / 1e6).toFixed(1)} MB — email providers cap around 35 MB. Send fewer files at once.`);
  const subject = str(b.subject, 200) || `Claim # ${job.claim_number || '—'} · ${job.customer_name} · Job ${jobNumber(job.id)}`;
  const message = String(b.message || '').slice(0, 8000);
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827;white-space:pre-wrap">${message.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</div>
    ${attachments.length ? `<p style="font-family:Arial,sans-serif;font-size:12px;color:#6b7280">Attached: ${attachments.map(a => a.filename.replace(/[&<>]/g, '')).join(', ')}</p>` : ''}`;
  let status = 'sent', error = null;
  try {
    const r = await sendEmail({ to: [...to, ...cc], subject, text: message, html, attachments });
    if (r.simulated) status = 'simulated';
  } catch (e) { status = 'failed'; error = e.message; }
  db.prepare('INSERT INTO sent_emails (job_id, to_addr, cc_addr, subject, message, attachments, status, error, user_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(job.id, to.join(', '), cc.join(', ') || null, subject, message, JSON.stringify(attachments.map(a => a.filename)), status, error, me.name);
  // Remember the adjuster's email for next time
  if (!job.adj_email && to.length === 1) db.prepare('UPDATE jobs SET adj_email = ? WHERE id = ?').run(to[0], job.id);
  if (status === 'failed') throw new HttpError(502, 'Email failed: ' + error);
  pushGrid(job.id);
  send(res, 200, { message: status === 'simulated' ? 'Email is not set up yet — recorded, but nothing was actually sent.' : `Sent to ${[...to, ...cc].join(', ')} with ${attachments.length} attachment(s).` });
});

// ---------- Insurance estimate import: Xactimate / Symbility PDFs (src/xactpdf.js), and the older CCC (BMS XML / PDF) ----------
const { parseEstimate } = require('./src/bms');
const XACT = require('./src/xactpdf');
const IMPORT_FIELDS = ['first_name', 'last_name', 'customer_phone', 'customer_email', 'address', 'city', 'st', 'zip', 'vehicle', 'cust_year', 'cust_make', 'cust_model',
  'cust_color', 'cust_vin', 'cust_plate', 'insurance', 'policy_no', 'claim_number', 'deductible', 'dol', 'adj_name', 'adj_phone', 'adj_email', 'ro_number', 'estimate_total',
  'rcv', 'acv', 'depreciation', 'op_amount', 'roof_squares', 'roof_pitch', 'job_type'];
// a newer estimate/supplement always wins for these
const ALWAYS_UPDATE = ['estimate_total', 'ro_number', 'rcv', 'acv', 'depreciation', 'op_amount'];
// An Xactimate / Symbility estimate (null when the PDF is something else). Never throws.
async function readInsurancePdf(buf) {
  try { const r = await XACT.readEstimatePdf(buf); return r.source ? r : null; } catch (e) { console.error('[xactimate pdf]', e.message); return null; }
}
// what was read, in the shape the console's "📖" line shows (like pdfSummary for CCC printouts)
const xactSummary = r => ({ doc_kind: r.doc_kind, doc_label: `${r.source_label} ${r.doc_label.toLowerCase()}${r.ocr ? ' · read from a scan' : ''}`, source: r.source, ocr: !!r.ocr,
  version: r.doc_label, lines: (r.lines || []).length, pdr_lines: 0, total: r.totals?.rcv ?? null, acv: r.totals?.acv ?? null, net_claim: r.totals?.net_claim ?? null,
  depreciation: r.totals?.rec_dep ?? null, squares: r.roof?.squares ?? null, checks: r.checks || [], bad: (r.checks || []).filter(c => !c.ok).length, rate_changes: [], dent_counts: [] });
const pendingImports = new TENANCY.CompanyMap(); // id -> { fields, xml | pdf+parsed, filename, at }
// CCC printouts (PDF): until CCC approves the XML export / Secure Share, the shop's own PDFs are read instead
const CCCPDF = require('./src/cccpdf');
const isPdf = buf => buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
const pdfSummary = r => ({ doc_kind: r.doc_kind, doc_label: r.ocr ? `${r.doc_label} · read from a scan` : r.doc_label, ocr: !!r.ocr, title: r.title || null, version: r.version?.label || null, no_text: !!r.no_text,
  lines: (r.lines || []).filter(l => !['section', 'note'].includes(l.kind)).length, pdr_lines: (r.lines || []).filter(l => l.kind === 'pdr').length,
  total: r.totals?.grand ?? null, checks: r.checks || [], bad: (r.checks || []).filter(c => !c.ok).length, base_prices: !!r.totals?.pdr_markup, pdr_markup: r.totals?.pdr_markup || null,
  rate_changes: r.rate_changes || [], dent_counts: r.dent_counts || [] });
async function readPdf(buf) {
  try { return await CCCPDF.readCccPdf(buf); } catch (e) { throw new HttpError(400, `Couldn't read this PDF (${e.message}).`); }
}
// lines + totals in the shape repair orders store; the totals carry the read's own checks
const pdfEstimate = r => ({ version: r.version, rates: r.rates, lines: r.lines, totals: { ...r.totals, checks: r.checks, doc_label: r.doc_label, from_pdf: true } });
function logPdfRead(jobId, docId, r, who) {
  db.prepare('INSERT INTO pdf_reads (job_id, document_id, doc_kind, summary, created_by) VALUES (?, ?, ?, ?, ?)').run(jobId, docId || null, r.doc_kind, JSON.stringify(pdfSummary(r)), who || null);
}

function findMatches(f) {
  // Compare ignoring dashes, spaces, dots and case: "SF 88231" = "SF-88231"
  const norm = v => String(v || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
  const claim = norm(f.claim_number), vin = norm(f.cust_vin), ro = norm(f.ro_number);
  // "4521 E Cactus Rd" = "4521 East Cactus Road": house number + the first letters of the street
  const addrKey = a => { const m = String(a || '').toUpperCase().replace(/\b(EAST|WEST|NORTH|SOUTH)\b/g, w => w[0]).match(/^(\d+)\s+(?:[NSEW]\.?\s+)?([A-Z0-9]+)/); return m ? m[1] + ' ' + m[2] : ''; };
  const addr = addrKey(f.address);
  const rows = db.prepare('SELECT id, job_no, customer_name, claim_number, cust_vin, ro_number, vehicle, status, address, zip FROM jobs WHERE claim_number IS NOT NULL OR cust_vin IS NOT NULL OR ro_number IS NOT NULL OR address IS NOT NULL ORDER BY id DESC').all();
  return rows.map(r => ({ ...r, number: r.job_no || String(1000 + r.id),
    matchedOn: [claim && norm(r.claim_number) === claim && 'claim #', vin && norm(r.cust_vin) === vin && 'VIN', ro && norm(r.ro_number) === ro && 'RO #',
      addr && addrKey(r.address) === addr && (!f.zip || !r.zip || String(r.zip).slice(0, 5) === String(f.zip).slice(0, 5)) && 'address'].filter(Boolean) }))
    .filter(r => r.matchedOn.length).sort((a, b) => b.matchedOn.length - a.matchedOn.length).slice(0, 10);
}
async function applyImport(f, jobId, { overwrite = false, who = 'CCC import', xml = null, pdf = null, parsed = null, xact = null, docId = null, filename = 'ccc-estimate.xml', source = 'ccc-file' } = {}) {
  let created = false;
  if (!jobId) {
    const name = [f.first_name, f.last_name].filter(Boolean).join(' ') || 'Unknown customer';
    const r = db.prepare('INSERT INTO jobs (customer_name, job_no, task_status, status) VALUES (?, ?, ?, ?)').run(name, nextJobNo(),
      db.prepare("SELECT value FROM lists WHERE list_key = 'task_status' ORDER BY sort LIMIT 1").get()?.value || null, 'scheduled');
    jobId = Number(r.lastInsertRowid); created = true;
  }
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  const changes = [];
  // The estimate's VIN doesn't match the VIN already on the job: usually the estimate went to the wrong job, or the VIN
  // was mistyped at pickup. Kept in the job's history and returned so the office sees it.
  const normVin = v => String(v || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
  const vinMismatch = job.cust_vin && f.cust_vin && normVin(job.cust_vin) !== normVin(f.cust_vin) ? { job: job.cust_vin, estimate: f.cust_vin } : null;
  if (vinMismatch) db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)')
    .run(jobId, 'vin_mismatch', vinMismatch.job, vinMismatch.estimate, `${who} — ⚠ VIN on the estimate doesn't match the job${overwrite ? ' (replaced)' : ' (job VIN kept)'}`);
  for (const k of IMPORT_FIELDS) {
    let v = f[k]; if (v === null || v === undefined || v === '') continue;
    if (k === 'cust_year') v = Number(v) || null;
    if (k === 'roof_squares' || k === 'roof_pitch') { if (job[k] !== null && job[k] !== '' && job[k] !== undefined) continue; } // a measurement report is better: only fill a blank
    const cur = job[k];
    if (cur !== null && cur !== '' && !overwrite && !ALWAYS_UPDATE.includes(k)) continue;
    if (String(cur ?? '') === String(v)) continue;
    db.prepare(`UPDATE jobs SET ${k} = ? WHERE id = ?`).run(v, jobId);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(jobId, k, cur == null ? null : String(cur), String(v), who);
    changes.push(k);
  }
  // keep the full name in step
  const j2 = db.prepare('SELECT first_name, last_name, customer_name FROM jobs WHERE id = ?').get(jobId);
  const full = [j2.first_name, j2.last_name].filter(Boolean).join(' ');
  if (full && full !== j2.customer_name) db.prepare('UPDATE jobs SET customer_name = ? WHERE id = ?').run(full, jobId);
  // new insurers join the vendor list
  if (f.insurance && !db.prepare("SELECT 1 FROM vendors WHERE type = 'insurance' AND name = ? COLLATE NOCASE AND active = 1").get(f.insurance))
    db.prepare("INSERT INTO vendors (name, type, notes) VALUES (?, 'insurance', ?)").run(f.insurance, `Added from ${xact ? 'an ' + xact.source_label : 'a CCC'} estimate`);
  const dollars = (xact ? f.rcv : f.estimate_total) ? ' — $' + Number(xact ? f.rcv : f.estimate_total).toLocaleString('en-US', { minimumFractionDigits: 2 }) + (xact ? ' RCV' : '') : '';
  // Xactimate / Symbility: the PDF goes to Documents, the estimate to the job's estimate history (src/roofing.js)
  let est = null;
  if (xact) {
    if (pdf && !docId) docId = await saveDocument(jobId, pdf, filename, { kind: xact.doc_kind === 'supplement' ? 'supplement' : 'estimate', note: `${xact.source_label} ${xact.doc_label.toLowerCase()}${dollars}`, source: xact.source, by: who });
    db.prepare('INSERT INTO pdf_reads (job_id, document_id, doc_kind, summary, created_by) VALUES (?, ?, ?, ?, ?)').run(jobId, docId || null, xact.doc_kind, JSON.stringify(xactSummary(xact)), who || null);
    try { est = ROOFING.recordEstimate(jobId, docId, xact, who); } catch (e) { console.error('[ins estimate]', e.message); }
    db.prepare('INSERT INTO import_log (source, job_id, action, summary) VALUES (?, ?, ?, ?)').run(xact.source, jobId, created ? 'created' : 'updated',
      `${xact.doc_label}: ${changes.length} field(s): ${changes.join(', ')}${est?.change ? ` — RCV ${est.change > 0 ? '+' : ''}$${est.change}` : ''}`);
    pushGrid(jobId);
    return { jobId, created, changes, ro: est, estimate: est, vin_mismatch: null, pdf: xactSummary(xact) };
  }
  if (xml) await saveDocument(jobId, Buffer.from(xml), filename, { kind: 'estimate', note: `CCC estimate${dollars}`, source: 'ccc', by: who });
  if (pdf && !docId) docId = await saveDocument(jobId, pdf, filename, { kind: parsed?.version?.num ? 'supplement' : 'estimate', note: `CCC ${(parsed?.doc_label || 'estimate').toLowerCase()} (PDF)${dollars}`, source: 'ccc', by: who });
  if (parsed) logPdfRead(jobId, docId, parsed, who);
  // estimate line items → repair order (a supplement merges into an open repair order)
  let ro = null;
  if (xml) { try { ro = REPAIR.recordEstimate(jobId, xml, { source, who }); } catch (e) { console.error('[repair order]', e.message); } }
  else if (parsed && parsed.lines?.length) { try { ro = REPAIR.recordEstimate(jobId, pdfEstimate(parsed), { source: 'ccc-pdf', who }); } catch (e) { console.error('[repair order]', e.message); } }
  db.prepare('INSERT INTO import_log (source, job_id, action, summary) VALUES (?, ?, ?, ?)').run(source, jobId, created ? 'created' : 'updated', `${changes.length} field(s): ${changes.join(', ')}${vinMismatch ? ` — ⚠ VIN mismatch: job ${vinMismatch.job}, estimate ${vinMismatch.estimate}` : ''}`);
  if (changes.includes('cust_vin')) vinChanged(jobId, job); // decode the new VIN (fills a blank year / make / model)
  pushGrid(jobId);
  return { jobId, created, changes, ro, vin_mismatch: vinMismatch, pdf: parsed ? pdfSummary(parsed) : null };
}

route('POST', '/api/import/estimate', STAFF, async (req, res, p, me, url) => {
  const buf = await readRaw(req, 30e6);
  let fields, pend;
  const xact = isPdf(buf) ? await readInsurancePdf(buf) : null;
  if (xact) {
    fields = { ...xact.fields, job_type: 'INSURANCE' }; delete fields.type_of_loss;
    if (!fields.claim_number && !fields.last_name && !fields.address) throw new HttpError(400, `Read this ${xact.source_label} estimate, but couldn't find a claim number, insured or property address in it.`);
    pend = { fields, pdf: buf, xact, filename: safeName(url.searchParams.get('filename') || 'insurance-estimate.pdf') };
  } else if (isPdf(buf)) {
    const r = await readPdf(buf);
    if (r.no_text) throw new HttpError(400, "This PDF has no text in it (it's a scan or photos), so it can't be read. Download the estimate PDF from Xactimate / XactAnalysis or Symbility (or ask the adjuster to email it) and import that file.");
    if (!CCCPDF.ESTIMATE_PDFS.includes(r.doc_kind)) throw new HttpError(400, r.doc_kind === 'unknown'
      ? "This doesn't look like an insurance estimate. Import the Xactimate or Symbility estimate PDF the adjuster sent (the one with RCV, depreciation and ACV on it)."
      : `This is the ${r.doc_label.toLowerCase()} — import the estimate itself here. (Upload this one to the job's Documents and it's read there.)`);
    fields = r.fields;
    if (!fields.claim_number && !fields.cust_vin && !fields.last_name) throw new HttpError(400, 'Could not find a claim number, VIN or owner name in this PDF.');
    pend = { fields, pdf: buf, parsed: r, filename: safeName(url.searchParams.get('filename') || 'ccc-estimate.pdf') };
  } else {
    const xml = buf.toString('utf8');
    try { fields = parseEstimate(xml); } catch (e) { throw new HttpError(400, e.message); }
    pend = { fields, xml, filename: safeName(url.searchParams.get('filename') || 'ccc-estimate.xml') };
  }
  const id = crypto.randomBytes(8).toString('hex');
  pendingImports.set(id, { ...pend, at: Date.now() });
  for (const [k, v] of pendingImports) if (Date.now() - v.at > 3600e3) pendingImports.delete(k);
  const current = jid => Object.fromEntries(IMPORT_FIELDS.map(k => [k, db.prepare(`SELECT ${k} AS v FROM jobs WHERE id = ?`).get(jid)?.v ?? null]));
  const matches = findMatches(fields).map(m => ({ ...m, current: current(m.id) }));
  // importing from a job's own page: send that job's values too, so the preview can compare (and check the VIN)
  const into = Number(url.searchParams.get('job')) || null;
  const intoJob = into && !matches.some(m => m.id === into) && db.prepare('SELECT id, job_no, customer_name FROM jobs WHERE id = ?').get(into);
  send(res, 200, { importId: id, fields, source: pend.xact ? pend.xact.source_label : 'CCC', pdf: pend.xact ? xactSummary(pend.xact) : pend.parsed ? pdfSummary(pend.parsed) : null,
    estimate: pend.xact ? { totals: pend.xact.totals, roof: pend.xact.roof, lines: pend.xact.lines.length, label: pend.xact.doc_label, coverages: pend.xact.coverages } : null, matches, into: intoJob ? { id: intoJob.id, number: intoJob.job_no || jobNumber(intoJob.id), customer_name: intoJob.customer_name, matchedOn: [], current: current(intoJob.id) } : null });
});
route('POST', '/api/import/estimate/apply', STAFF, async (req, res, p, me) => {
  const b = await readBody(req), pend = pendingImports.get(String(b.importId));
  if (!pend) throw new HttpError(400, 'That import expired — upload the file again');
  if (b.jobId) loadJob(Number(b.jobId), me);
  const r = await applyImport(pend.fields, b.jobId ? Number(b.jobId) : null, { overwrite: !!b.overwrite, who: `${me.name} (${pend.xact ? pend.xact.source_label : 'CCC'} import)`, xml: pend.xml || null, pdf: pend.pdf || null, parsed: pend.parsed || null, xact: pend.xact || null, filename: pend.filename, source: pend.xact ? pend.xact.source : pend.pdf ? 'ccc-pdf' : 'ccc-file' });
  pendingImports.delete(String(b.importId));
  send(res, 200, { ...r, number: jobNumber(r.jobId) });
});
// Receiver for CCC Secure Share (or any system that can POST BMS XML). Protected by CCC_WEBHOOK_TOKEN.
route('POST', '/api/integrations/ccc', null, async (req, res, p, me, url) => {
  const token = process.env.CCC_WEBHOOK_TOKEN;
  const given = url.searchParams.get('token') || String(req.headers['x-dentcenter-token'] || '');
  if (!token || given.length !== token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))) throw new HttpError(401, 'Not authorized');
  const xml = (await readRaw(req, 10e6)).toString('utf8');
  let fields;
  try { fields = parseEstimate(xml); }
  catch (e) { db.prepare("INSERT INTO import_log (source, action, summary) VALUES ('ccc-secure-share', 'error', ?)").run(e.message); throw new HttpError(400, e.message); }
  const matches = findMatches(fields).filter(m => m.status !== 'canceled');
  const r = await applyImport(fields, matches.length ? matches[0].id : null, { who: 'CCC Secure Share', xml, filename: `ccc-${fields.claim_number || 'estimate'}.xml`.replace(/[^\w.-]/g, '_'), source: 'ccc-secure-share' });
  send(res, 200, { ok: true, job: jobNumber(r.jobId), created: r.created, updated: r.changes });
});
route('GET', '/api/import/log', STAFF, (req, res) => send(res, 200, db.prepare('SELECT l.*, j.job_no FROM import_log l LEFT JOIN jobs j ON j.id = l.job_id ORDER BY l.id DESC LIMIT 50').all()));

// ---------- QuickBooks Online ----------
const QB = require('./src/quickbooks');
const redirect = (res, loc) => { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store' }); res.end(); };
// Optional second password in front of QuickBooks: invoicing, connecting and disconnecting need it (unlocked for 15 minutes per person)
const QB_UNLOCK_MIN = 15, qbUnlocked = new Map();
const qbLockHash = () => db.prepare("SELECT value FROM settings WHERE key = 'qb_lock'").get()?.value || null;
const qbUnlockedUntil = me => { const t = qbUnlocked.get(me.id) || 0; return t > Date.now() ? t : 0; };
function requireQbUnlock(me) { if (qbLockHash() && !qbUnlockedUntil(me)) throw new HttpError(423, 'Enter the QuickBooks password first'); }
const qbLockInfo = me => ({ locked: !!qbLockHash(), unlocked_until: qbUnlockedUntil(me) ? new Date(qbUnlockedUntil(me)).toISOString() : null });
route('POST', '/api/qb/unlock', STAFF, async (req, res, p, me) => {
  const key = 'qb:' + me.id, b = await readBody(req), hash = qbLockHash();
  if (!hash) return send(res, 200, qbLockInfo(me));
  if (auth.tooManyAttempts(key)) throw new HttpError(429, 'Too many tries — wait 15 minutes.');
  if (!auth.checkPassword(String(b.password || ''), hash)) { auth.noteFailure(key); console.warn(`[quickbooks] wrong QuickBooks password from ${me.name}`); throw new HttpError(403, 'Wrong QuickBooks password'); }
  auth.clearFailures(key);
  qbUnlocked.set(me.id, Date.now() + QB_UNLOCK_MIN * 60000);
  send(res, 200, qbLockInfo(me));
});
route('POST', '/api/qb/lock', STAFF, (req, res, p, me) => { qbUnlocked.delete(me.id); send(res, 200, qbLockInfo(me)); });
route('POST', '/api/qb/password', ADMIN, async (req, res, p, me) => {
  const b = await readBody(req), hash = qbLockHash(), key = 'qbset:' + me.id;
  if (hash) {
    if (auth.tooManyAttempts(key)) throw new HttpError(429, 'Too many tries — wait 15 minutes.');
    if (!auth.checkPassword(String(b.current || ''), hash)) { auth.noteFailure(key); throw new HttpError(403, 'The current QuickBooks password is wrong'); }
    auth.clearFailures(key);
  }
  const pw = String(b.password || '');
  if (!pw) { if (hash) db.prepare("DELETE FROM settings WHERE key = 'qb_lock'").run(); qbUnlocked.clear(); console.log(`[quickbooks] password removed by ${me.name}`); return send(res, 200, qbLockInfo(me)); }
  if (pw.length < 8) throw new HttpError(400, 'Use at least 8 characters');
  db.prepare("INSERT INTO settings (key, value) VALUES ('qb_lock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(auth.hashPassword(pw));
  qbUnlocked.clear(); console.log(`[quickbooks] password set by ${me.name}`);
  send(res, 200, qbLockInfo(me));
});
route('GET', '/api/qb/status', STAFF, (req, res, p, me) => send(res, 200, { ...QB.status(), ...qbLockInfo(me), redirectUri: QB.redirectUri(req), rentalRate: getSettings().qb_rental_rate || '' }));
route('GET', '/api/qb/connect', ADMIN, (req, res, p, me) => {
  if (qbLockHash() && !qbUnlockedUntil(me)) return redirect(res, '/#/settings?qb=' + encodeURIComponent('Enter the QuickBooks password first.'));
  try { redirect(res, QB.connectUrl(req, me.name)); }
  catch (e) { redirect(res, '/#/settings?qb=' + encodeURIComponent(e.message)); }
});
route('GET', '/api/qb/callback', ADMIN, async (req, res, p, me, url) => {
  const sp = url.searchParams;
  if (sp.get('error')) return redirect(res, '/#/settings?qb=' + encodeURIComponent('QuickBooks connection was canceled.'));
  try { await QB.finishConnect({ code: sp.get('code'), state: sp.get('state'), realmId: sp.get('realmId') }); redirect(res, '/#/settings?qb=connected'); }
  catch (e) { console.error('[quickbooks]', e.message); redirect(res, '/#/settings?qb=' + encodeURIComponent(e.message)); }
});
route('POST', '/api/qb/disconnect', ADMIN, async (req, res, p, me) => { requireQbUnlock(me); await QB.disconnect(); send(res, 200, { ok: true }); });
route('GET', '/api/jobs/:id/qb', STAFF, (req, res, p, me) => {
  const job = loadJob(Number(p.id), me);
  send(res, 200, { ...QB.status(), ...qbLockInfo(me), rentalRate: getSettings().qb_rental_rate || '',
    invoices: db.prepare("SELECT * FROM qb_links WHERE job_id = ? AND kind = 'invoice' ORDER BY id DESC").all(job.id).map(l => ({ ...l, url: QB.invoiceUrl(l.qb_id) })) });
});
route('POST', '/api/jobs/:id/qb-invoice', STAFF, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  requireQbUnlock(me);
  // A line counts only when it has both a quantity and a rate (blank = left off, same as the screen shows)
  const lines = (b.lines || []).map(l => ({ item: str(l.item, 90) || 'Services', description: str(l.description, 400), qty: num(l.qty) ?? 0, rate: num(l.rate) ?? 0 }))
    .filter(l => l.qty > 0 && l.rate > 0);
  if (!lines.length) throw new HttpError(400, 'Add at least one line with an amount');
  const toInsurer = b.bill_to === 'insurance';
  if (toInsurer && !job.insurance) throw new HttpError(400, 'This job has no insurance company — pick one in the Customers grid first');
  const customer = toInsurer ? { displayName: job.insurance, company: job.insurance, email: job.adj_email || null }
    : { displayName: `${job.customer_name}${job.job_no ? ' (' + job.job_no + ')' : ''}`, first: job.first_name, last: job.last_name, phone: job.customer_phone, email: job.customer_email, address: job.address, city: job.city, st: job.st, zip: job.zip };
  const veh = job.vehicle || [job.cust_year, job.cust_make, job.cust_model].filter(Boolean).join(' ');
  const memo = [`Claim # ${job.claim_number || '—'}`, `Owner: ${job.customer_name}`, veh && `Vehicle: ${veh}`, job.cust_vin && `VIN: ${job.cust_vin}`, job.dol && `Date of loss: ${job.dol}`].filter(Boolean).join('\n');
  let inv;
  try {
    inv = await QB.createInvoice({ customer, lines, docNumber: b.doc_number || job.job_no, txnDate: date(b.date) || today(), memo, privateNote: `Roof Center job ${jobNumber(job.id)} — created by ${me.name}`, billEmail: toInsurer ? job.adj_email : job.customer_email });
  } catch (e) { throw new HttpError(502, e.message); }
  db.prepare("INSERT INTO qb_links (job_id, kind, qb_id, doc_number, bill_to, total, user_name) VALUES (?, 'invoice', ?, ?, ?, ?, ?)").run(job.id, inv.id, inv.docNumber, inv.customer, inv.total, me.name);
  const rental = lines.find(l => /rental/i.test(l.item));
  if (rental) saveSettings({ qb_rental_rate: String(rental.rate) });
  send(res, 201, { ...inv, message: `Invoice ${inv.docNumber || ''} for $${Number(inv.total).toFixed(2)} created in QuickBooks (bill to ${inv.customer}).` });
});

// ---------- inspections ----------
function loadInspection(id, me) {
  const i = db.prepare('SELECT * FROM inspections WHERE id = ?').get(id);
  if (!i) throw new HttpError(404, 'Inspection not found');
  const job = loadJob(i.job_id, me);
  return { i, job };
}
const draftOnly = i => { if (i.status !== 'draft') throw new HttpError(409, 'This report is already signed and can no longer be changed'); };
function vehicleDescFor(type, job) {
  if (INSPECTION_TYPES[type].vehicle === 'rental') {
    if (!job.rental_vehicle_id) throw new HttpError(400, 'No rental car is assigned to this job yet — ask the office to assign one.');
    return `${job.rental_unit} - ${[job.rental_year, job.rental_make, job.rental_model, job.rental_color].filter(Boolean).join(' ')}`;
  }
  return job.vehicle || [job.cust_year, job.cust_make, job.cust_model, job.cust_color].filter(Boolean).join(' ') || 'Customer vehicle';
}
// Damage marks from the matching earlier report (drop-off → return), shown greyed out for comparison
const PRIOR_TYPE = { rental_return: 'rental_dropoff', customer_return: 'customer_pickup' };
function priorMarks(i) {
  const prevType = PRIOR_TYPE[i.type];
  if (!prevType) return [];
  const prev = db.prepare("SELECT id FROM inspections WHERE job_id = ? AND type = ? AND status = 'signed' ORDER BY id DESC LIMIT 1").get(i.job_id, prevType);
  if (!prev) return [];
  return damageList(prev.id).filter(d => d.pos_x != null);
}
// Damage photos in a fixed order, numbered 1..n (the same numbers appear on the diagram and in the PDF)
function damageList(inspectionId) {
  return db.prepare('SELECT id, label, note, pos_x, pos_y FROM photos WHERE inspection_id = ? AND is_damage = 1 ORDER BY id').all(inspectionId)
    .map((p, k) => ({ ...p, n: k + 1 }));
}
function parseAgreement(i) { try { return i.agreement ? JSON.parse(i.agreement) : {}; } catch { return {}; } }
function inspectionOut(i) {
  const photos = db.prepare('SELECT id, label, note, is_damage, taken_at, pos_x, pos_y FROM photos WHERE inspection_id = ? ORDER BY id').all(i.id)
    .map(ph => ({ ...ph, is_damage: !!ph.is_damage, url: `/api/files/photo/${ph.id}` }));
  const nums = Object.fromEntries(damageList(i.id).map(d => [d.id, d.n]));
  photos.forEach(ph => { if (nums[ph.id]) ph.n = nums[ph.id]; });
  const { customer_sig_key, valet_sig_key, pdf_key, ssn_enc, initials_key, addl_sig_key, auth_sig_key, agreement, ...rest } = i;
  const sig = (k, who) => k ? `/api/files/sig/${i.id}/${who}` : null;
  return { ...rest, typeLabel: INSPECTION_TYPES[i.type]?.label, photos, hasPdf: !!pdf_key, priorMarks: priorMarks(i),
    agreement: i.type === 'rental_dropoff' ? { ...parseAgreement(i), has_ssn: !!ssn_enc } : null,
    customerSigUrl: sig(customer_sig_key, 'customer'), valetSigUrl: sig(valet_sig_key, 'valet'),
    initialsUrl: sig(initials_key, 'initials'), addlSigUrl: sig(addl_sig_key, 'addl'), authSigUrl: sig(auth_sig_key, 'auth') };
}

// ---- Rental agreement (part of the rental drop-off) ----
const AGREEMENT_FIELDS = {
  renter_name: x => str(x, 120), phone: x => str(x, 30), address: x => str(x, 200), city: x => str(x, 80), state: x => str(x, 2)?.toUpperCase() ?? null, zip: x => str(x, 10),
  dl_number: x => str(x, 40), dl_state: x => str(x, 2)?.toUpperCase() ?? null, dl_exp: date, dob: date,
  ins_company: x => str(x, 100), ins_policy: x => str(x, 60), ins_agent: x => str(x, 100), ins_agent_phone: x => str(x, 30),
  addl_driver_name: x => str(x, 120), addl_driver_dl: x => str(x, 40),
  due_in: x => { const s = str(x, 16); if (s && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) throw new HttpError(400, 'Due-in date/time is not valid'); return s; },
  fuel_out: x => (AGREEMENT.FUEL_LEVELS.includes(x) ? x : null),
  fuel_ack: x => (x ? new Date().toISOString() : null), // renter initialed the fuel return clause
};
const ageOn = (dob, onDate) => { const b = new Date(dob + 'T12:00:00Z'), d = new Date(onDate + 'T12:00:00Z'); let a = d.getUTCFullYear() - b.getUTCFullYear(); if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) a--; return a; };

route('PUT', '/api/inspections/:id/agreement', ANY, async (req, res, p, me) => {
  const { i } = loadInspection(Number(p.id), me); draftOnly(i);
  if (i.type !== 'rental_dropoff') throw new HttpError(400, 'Only the rental drop-off has a rental agreement');
  const b = await readBody(req), a = parseAgreement(i);
  for (const [k, fn] of Object.entries(AGREEMENT_FIELDS)) if (b[k] !== undefined) a[k] = fn(b[k]);
  if (b.fuel_ack !== undefined) a.fuel_text = b.fuel_ack ? AGREEMENT.fuelPolicy(getSettings().fuel_service_fee) : null; // the exact wording they initialed
  for (const c of AGREEMENT.COVERAGES) {
    if (b[c.key] !== undefined) {
      if (!['accepted', 'declined', null, ''].includes(b[c.key])) throw new HttpError(400, 'Choose accepted or declined');
      a[c.key] = b[c.key] || null; a[c.key + '_at'] = b[c.key] ? new Date().toISOString() : null;
    }
  }
  let ssnEnc = i.ssn_enc;
  if (b.ssn !== undefined) {
    const digits = String(b.ssn || '').replace(/\D/g, '');
    if (digits && digits.length !== 9) throw new HttpError(400, 'Social Security number must be 9 digits');
    ssnEnc = digits ? secure.encrypt(digits) : null;
    a.ssn_last4 = digits ? digits.slice(-4) : null;
  }
  db.prepare('UPDATE inspections SET agreement = ?, ssn_enc = ? WHERE id = ?').run(JSON.stringify(a), ssnEnc, i.id);
  send(res, 200, { ok: true, agreement: { ...a, has_ssn: !!ssnEnc } });
});

// What's still missing before the agreement can be signed
function agreementProblems(a, hasSsn) {
  const miss = [];
  const need = { renter_name: "renter's name", address: 'home address', city: 'city', state: 'state', zip: 'zip', phone: 'phone',
    dl_number: "driver's license #", dl_state: 'license state', dl_exp: 'license expiration', dob: 'date of birth', due_in: 'date/time due in' };
  for (const [k, l] of Object.entries(need)) if (!a[k]) miss.push(l);
  if (!hasSsn) miss.push('Social Security #');
  for (const c of AGREEMENT.COVERAGES) if (!a[c.key]) miss.push(c.name.replace(/.*\((\w+)\)/, '$1') + ' accept/decline');
  if (!a.fuel_ack) miss.push('fuel return initials');
  const t = today();
  if (a.dob && ageOn(a.dob, t) < AGREEMENT.MIN_AGE) miss.unshift(`Renter is under ${AGREEMENT.MIN_AGE} — ${AGREEMENT.AGE_NOTICE.toLowerCase()}`);
  if (a.dl_exp && a.dl_exp < t) miss.unshift("Driver's license is expired");
  return miss;
}

route('GET', '/api/inspections/:id/ssn', ADMIN, (req, res, p, me) => {
  const { i } = loadInspection(Number(p.id), me);
  if (!i.ssn_enc) throw new HttpError(404, 'No SSN on file');
  db.prepare('INSERT INTO ssn_access_log (inspection_id, user_id, user_name, ip) VALUES (?, ?, ?, ?)').run(i.id, me.id, me.name, clientIp(req));
  const d = secure.decrypt(i.ssn_enc);
  send(res, 200, { ssn: `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` });
});

// Rental summary for a job: RA #, out/in readings, extensions
function rentalSummary(job) {
  const out = db.prepare("SELECT * FROM inspections WHERE job_id = ? AND type = 'rental_dropoff' ORDER BY status = 'signed' DESC, id DESC LIMIT 1").get(job.id);
  const back = db.prepare("SELECT * FROM inspections WHERE job_id = ? AND type = 'rental_return' AND status = 'signed' ORDER BY id DESC LIMIT 1").get(job.id);
  const ext = db.prepare('SELECT * FROM rental_extensions WHERE job_id = ? ORDER BY id').all(job.id);
  if (!out && !ext.length) return null;
  const a = out ? parseAgreement(out) : {};
  const outMiles = out?.mileage ?? null, inMiles = back?.mileage ?? null;
  return {
    ra: `RA-${jobNumber(job.id)}`, inspection_id: out?.id || null, signed: out?.status === 'signed',
    renter: a.renter_name || null, dl: a.dl_number ? `${a.dl_number}${a.dl_state ? ' (' + a.dl_state + ')' : ''}` : null, dl_exp: a.dl_exp || null, dob: a.dob || null,
    phone: a.phone || null, address: [a.address, a.city, a.state, a.zip].filter(Boolean).join(', ') || null,
    insurance: [a.ins_company, a.ins_policy && '#' + a.ins_policy, a.ins_agent && 'agent ' + a.ins_agent, a.ins_agent_phone].filter(Boolean).join(' · ') || null,
    addl_driver: a.addl_driver_name || null, ssn_last4: a.ssn_last4 || null, has_ssn: !!out?.ssn_enc,
    coverages: Object.fromEntries(AGREEMENT.COVERAGES.map(c => [c.key, a[c.key] || null])),
    out: { odometer: outMiles, fuel: out?.fuel_level || a.fuel_out || null, at: out?.signed_at || null },
    due_in: ext.length ? ext[ext.length - 1].due_in : a.due_in || null, original_due_in: a.due_in || null,
    extensions: ext,
    in: back ? { odometer: inMiles, fuel: back.fuel_level || null, at: back.signed_at } : null,
    miles_driven: outMiles != null && inMiles != null ? inMiles - outMiles : null,
  };
}
route('POST', '/api/jobs/:id/extensions', STAFF, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), b = await readBody(req);
  const due = AGREEMENT_FIELDS.due_in(b.due_in);
  if (!due) throw new HttpError(400, 'Pick the new date/time due in');
  db.prepare('INSERT INTO rental_extensions (job_id, due_in, note, user_name) VALUES (?, ?, ?, ?)').run(job.id, due, str(b.note, 300), me.name);
  send(res, 201, { ok: true });
});

route('POST', '/api/jobs/:id/inspections', ANY, async (req, res, p, me) => {
  const job = loadJob(Number(p.id), me), { type } = await readBody(req);
  if (!INSPECTION_TYPES[type]) throw new HttpError(400, 'Unknown inspection type');
  const draft = db.prepare("SELECT * FROM inspections WHERE job_id = ? AND type = ? AND status = 'draft' ORDER BY id DESC LIMIT 1").get(job.id, type);
  if (draft) return send(res, 200, { id: draft.id });
  if (type === 'customer_return') finishGate(job, { returning: true });
  // The rental drop-off carries the rental agreement — start it filled in from the job
  const agreement = type === 'rental_dropoff' ? JSON.stringify({ renter_name: job.customer_name, phone: job.customer_phone, address: job.address }) : null;
  const r = db.prepare('INSERT INTO inspections (job_id, type, vehicle_desc, valet_id, valet_name, agreement, rental_vehicle_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(job.id, type, vehicleDescFor(type, job), me.id, me.name, agreement, /^rental_/.test(type) ? job.rental_vehicle_id || null : null);
  send(res, 201, { id: Number(r.lastInsertRowid) });
});
// The repair authorization & direction to pay: signed at the door (canvassing app) or uploaded by the office.
// A customer pickup on a job without one has the customer sign it on the valet's phone.
const hasAuthorization = jobId => !!db.prepare("SELECT 1 FROM documents WHERE job_id = ? AND kind = 'authorization' LIMIT 1").get(jobId);
const needsAuthorization = (i, job) => i.type === 'customer_pickup' && i.status === 'draft' && !hasAuthorization(job.id);
route('GET', '/api/inspections/:id', ANY, (req, res, p, me) => {
  const { i, job } = loadInspection(Number(p.id), me);
  send(res, 200, { inspection: inspectionOut(i), job: { ...job, number: jobNumber(job.id) }, needs_authorization: needsAuthorization(i, job) });
});
route('PUT', '/api/inspections/:id', ANY, async (req, res, p, me) => {
  const { i } = loadInspection(Number(p.id), me); draftOnly(i);
  const b = await readBody(req);
  db.prepare('UPDATE inspections SET mileage = ?, fuel_level = ?, notes = ? WHERE id = ?')
    .run(b.mileage !== undefined ? int(b.mileage) : i.mileage, b.fuel_level !== undefined ? str(b.fuel_level, 20) : i.fuel_level, b.notes !== undefined ? str(b.notes, 4000) : i.notes, i.id);
  send(res, 200, { ok: true });
});
route('DELETE', '/api/inspections/:id', ANY, async (req, res, p, me) => {
  const { i } = loadInspection(Number(p.id), me);
  if (i.status !== 'draft' && me.role !== 'admin') throw new HttpError(403, 'Only an admin can delete a signed report');
  const keys = [...db.prepare('SELECT storage_key FROM photos WHERE inspection_id = ?').all(i.id).map(r => r.storage_key), i.customer_sig_key, i.valet_sig_key, i.pdf_key, i.initials_key, i.auth_sig_key, i.addl_sig_key].filter(Boolean);
  db.prepare('DELETE FROM inspections WHERE id = ?').run(i.id);
  for (const k of keys) await storage.remove(k);
  send(res, 200, { ok: true });
});

// Photo upload: raw image bytes in the body, label/note/damage in the query string
route('POST', '/api/inspections/:id/photos', ANY, async (req, res, p, me, url) => {
  const { i } = loadInspection(Number(p.id), me); draftOnly(i);
  const buf = await readRaw(req, 15e6);
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8, isPng = buf[0] === 0x89 && buf[1] === 0x50;
  if (!isJpg && !isPng) throw new HttpError(400, 'Photo must be a JPEG or PNG');
  const key = `jobs/${i.job_id}/inspection-${i.id}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${isJpg ? 'jpg' : 'png'}`;
  await storage.put(key, buf, isJpg ? 'image/jpeg' : 'image/png');
  const q = url.searchParams;
  const pos = v => { const n = Number(v); return v === null || v === '' || !isFinite(n) ? null : Math.max(0, Math.min(400, n)); };
  const r = db.prepare('INSERT INTO photos (inspection_id, storage_key, label, note, is_damage, pos_x, pos_y) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(i.id, key, str(q.get('label'), 60), str(q.get('note'), 500), q.get('damage') === '1' ? 1 : 0, pos(q.get('x')), pos(q.get('y')));
  send(res, 201, { id: Number(r.lastInsertRowid), url: `/api/files/photo/${r.lastInsertRowid}` });
});
function loadPhoto(id, me) {
  const ph = db.prepare('SELECT * FROM photos WHERE id = ?').get(id);
  if (!ph) throw new HttpError(404, 'Photo not found');
  return { ph, ...loadInspection(ph.inspection_id, me) };
}
route('PUT', '/api/photos/:id', ANY, async (req, res, p, me) => {
  const { ph, i } = loadPhoto(Number(p.id), me); draftOnly(i);
  const b = await readBody(req);
  db.prepare('UPDATE photos SET label = ?, note = ?, is_damage = ?, pos_x = ?, pos_y = ? WHERE id = ?')
    .run(b.label !== undefined ? str(b.label, 60) : ph.label, b.note !== undefined ? str(b.note, 500) : ph.note, b.is_damage !== undefined ? (b.is_damage ? 1 : 0) : ph.is_damage,
      b.pos_x !== undefined ? num(b.pos_x) : ph.pos_x, b.pos_y !== undefined ? num(b.pos_y) : ph.pos_y, ph.id);
  send(res, 200, { ok: true });
});
route('DELETE', '/api/photos/:id', ANY, async (req, res, p, me) => {
  const { ph, i } = loadPhoto(Number(p.id), me); draftOnly(i);
  db.prepare('DELETE FROM photos WHERE id = ?').run(ph.id);
  await storage.remove(ph.storage_key);
  send(res, 200, { ok: true });
});

const dataUrlPng = s => {
  const m = String(s || '').match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  return buf.length > 200 && buf.length < 2e6 ? buf : null;
};

// "Due in" is entered as local wall-clock time (e.g. 2026-11-14T17:00) — format it as-is
const fmtDue = s => s ? new Date(s + ':00Z').toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-';

async function renderPdf(i, job) {
  const photos = db.prepare('SELECT * FROM photos WHERE inspection_id = ? ORDER BY is_damage, id').all(i.id);
  const nums = Object.fromEntries(damageList(i.id).map(d => [d.id, d.n]));
  const withBufs = [];
  for (const ph of photos) withBufs.push({ ...ph, n: nums[ph.id] || null, buffer: await storage.get(ph.storage_key), takenAtText: ph.taken_at ? fmtWhen(ph.taken_at.replace(' ', 'T') + 'Z') : '' });
  const type = INSPECTION_TYPES[i.type];
  const isRental = type.vehicle === 'rental';
  return buildReport({
    typeLabel: type.label, jobNumber: jobNumber(job.id), reportId: i.id,
    vehicleDesc: i.vehicle_desc,
    plateVin: isRental ? [job.rental_plate, job.rental_vin].filter(Boolean).join(' / ') || '-' : [job.cust_plate, job.cust_vin].filter(Boolean).join(' / ') || '-',
    mileage: i.mileage, fuelLevel: i.fuel_level || '-', notes: i.notes,
    customerName: job.customer_name, customerPhone: job.customer_phone, customerEmail: i.emailed_to || job.customer_email, address: job.address, claimNumber: job.claim_number,
    valetName: i.valet_name, signedAtText: fmtWhen(i.signed_at), customerSigner: i.customer_signer,
    gpsText: i.gps_lat != null ? `${i.gps_lat.toFixed(5)}, ${i.gps_lng.toFixed(5)}${i.gps_accuracy ? ` (±${Math.round(i.gps_accuracy)} m)` : ''}` : '-',
    signoffText: getSettings().signoff_text,
    photos: withBufs,
    customerSig: i.customer_sig_key ? await storage.get(i.customer_sig_key) : null,
    valetSig: i.valet_sig_key ? await storage.get(i.valet_sig_key) : null,
    diagram: CAR_DIAGRAM, marks: damageList(i.id).filter(d => d.pos_x != null), priorMarks: priorMarks(i),
  }).then(async report => {
    if (i.type !== 'rental_dropoff') return report;
    // Rental drop-off: the signed rental agreement comes first, then the condition report with photos
    const a = parseAgreement(i), rental = job.rental_vehicle_id ? getVehicle(job.rental_vehicle_id) : {};
    const agreementPdf = await buildAgreement({
      A: AGREEMENT, diagram: CAR_DIAGRAM, a, ra: `RA-${jobNumber(job.id)}`, jobNumber: jobNumber(job.id), claimNumber: job.claim_number,
      ssnMasked: a.ssn_last4 ? `***-**-${a.ssn_last4}` : '-',
      vehicle: { unit: rental.unit, yearMake: [rental.year, rental.make].filter(Boolean).join(' '), model: rental.model, tag: rental.plate, color: rental.color, vin: rental.vin },
      odometerOut: i.mileage, fuelOut: i.fuel_level || a.fuel_out, outText: fmtWhen(i.signed_at), dueText: fmtDue(a.due_in),
      fmtTime: fmtWhen, fuelText: a.fuel_text || AGREEMENT.fuelPolicy(getSettings().fuel_service_fee), fuelAckAt: a.fuel_ack ? fmtWhen(a.fuel_ack) : null,
      marks: damageList(i.id), signedAtText: fmtWhen(i.signed_at), valetName: i.valet_name,
      renterSig: i.customer_sig_key ? await storage.get(i.customer_sig_key) : null,
      initials: i.initials_key ? await storage.get(i.initials_key) : null,
      addlSig: i.addl_sig_key ? await storage.get(i.addl_sig_key) : null,
      authSig: i.auth_sig_key ? await storage.get(i.auth_sig_key) : null,
      gpsText: i.gps_lat != null ? `${i.gps_lat.toFixed(5)}, ${i.gps_lng.toFixed(5)}` : null,
    });
    return mergePdfs([agreementPdf, report]);
  });
}

async function emailReport(i, job, to, pdf, authPdf = null) {
  const type = INSPECTION_TYPES[i.type].label;
  const subject = `${BRAND.profile().name} ${type} report — ${i.vehicle_desc}`;
  const text = `Hi ${job.customer_name},\n\nAttached is the signed ${type.toLowerCase()} condition report for ${i.vehicle_desc}, signed ${fmtWhen(i.signed_at)}.\nIt includes the photos taken during the walk-around and both signatures. Please keep it for your records.\n\nThank you,\nRoof Center`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827"><p>Hi ${job.customer_name.replace(/</g, '&lt;')},</p>
    <p>Attached is the signed <b>${type.toLowerCase()}</b> condition report for <b>${String(i.vehicle_desc).replace(/</g, '&lt;')}</b>, signed ${fmtWhen(i.signed_at)}.</p>
    <p>It includes the photos taken during the walk-around and both signatures. Please keep it for your records.</p><p>Thank you,<br>${String(BRAND.profile().name).replace(/</g, "&lt;")}</p></div>`;
  const attachments = [{ filename: `DentCenter-${jobNumber(job.id)}-${i.type}-${i.id}.pdf`, content: pdf, type: 'application/pdf' }];
  if (authPdf) attachments.push({ filename: `DentCenter-authorization-${jobNumber(job.id)}.pdf`, content: authPdf, type: 'application/pdf' });
  const more = authPdf ? '\n\nAlso attached is the repair authorization and direction to pay you signed today.' : '';
  const moreHtml = authPdf ? '<p>Also attached is the <b>repair authorization and direction to pay</b> you signed today.</p>' : '';
  return sendEmail({ to, subject, text: text.replace(/\n\nThank you,/, more + '\n\nThank you,'), html: html.replace('<p>Thank you,', moreHtml + '<p>Thank you,'), attachments });
}

route('POST', '/api/inspections/:id/sign', ANY, async (req, res, p, me) => {
  const { i, job } = loadInspection(Number(p.id), me); draftOnly(i);
  const b = await readBody(req);
  const photoCount = db.prepare('SELECT COUNT(*) AS c FROM photos WHERE inspection_id = ?').get(i.id).c;
  if (photoCount < 1) throw new HttpError(400, 'Take at least one photo before signing');
  const signer = str(b.customer_signer, 120);
  if (!signer) throw new HttpError(400, "Enter the customer's printed name");
  const custSig = dataUrlPng(b.customer_sig), valetSig = dataUrlPng(b.valet_sig);
  if (!custSig) throw new HttpError(400, 'The customer needs to sign');
  if (!valetSig) throw new HttpError(400, 'The valet needs to sign');
  // Rental drop-off: the rental agreement must be complete, initialed and signed
  let initials = null, authSig = null, addlSig = null;
  if (i.type === 'rental_dropoff') {
    const a = parseAgreement(i);
    const problems = agreementProblems(a, !!i.ssn_enc);
    if (!(b.fuel_level || i.fuel_level || a.fuel_out)) problems.unshift('fuel level (set it on the walk-around)');
    if (problems.length) throw new HttpError(400, 'Rental agreement is not complete: ' + problems.join(', '));
    initials = dataUrlPng(b.initials); authSig = dataUrlPng(b.auth_sig); addlSig = dataUrlPng(b.addl_sig);
    if (!initials) throw new HttpError(400, 'The renter needs to initial the coverage choices');
    if (!authSig) throw new HttpError(400, 'The renter needs to sign the insurance billing approval');
    if (a.addl_driver_name && !addlSig) throw new HttpError(400, 'The additional driver needs to sign');
  }
  // Customer pickup on a job with no signed authorization yet: the customer signs the repair authorization & direction to pay too
  const authNeeded = needsAuthorization(i, job);
  const authSigPng = authNeeded ? dataUrlPng(b.authorization_sig) : null;
  if (authNeeded && !authSigPng) throw new HttpError(400, 'The customer needs to sign the repair authorization & direction to pay');
  const facility = authNeeded ? (SIGNUP_FORM.facilities()[b.facility] || SIGNUP_FORM.facilities().main) : null;
  const mileage = b.mileage !== undefined ? int(b.mileage) : i.mileage;
  const gps = b.gps && isFinite(b.gps.lat) && isFinite(b.gps.lng) ? { lat: Number(b.gps.lat), lng: Number(b.gps.lng), acc: isFinite(b.gps.accuracy) ? Number(b.gps.accuracy) : null } : null;

  const base = `jobs/${job.id}/inspection-${i.id}`;
  await storage.put(`${base}/signature-customer.png`, custSig, 'image/png');
  await storage.put(`${base}/signature-valet.png`, valetSig, 'image/png');
  if (initials) await storage.put(`${base}/initials-renter.png`, initials, 'image/png');
  if (authSig) await storage.put(`${base}/signature-insurance-approval.png`, authSig, 'image/png');
  if (addlSig) await storage.put(`${base}/signature-additional-driver.png`, addlSig, 'image/png');
  const signedAt = new Date().toISOString();
  // Built before anything is saved, so a failure leaves the report unsigned and the valet can try again
  let authPdf = null;
  if (authSigPng) {
    await storage.put(`${base}/signature-authorization.png`, authSigPng, 'image/png');
    const fmtDay = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US') : '';
    authPdf = await SIGNUP_FORM.buildSignupPdf({
      jobNo: jobNumber(job.id), rep: me.name, estimateDate: fmtDay(today()),
      name: job.customer_name, address: job.address, city: job.city, st: job.st, zip: job.zip, email: job.customer_email, cellPhone: job.customer_phone,
      rentalNeeded: job.rental_vehicle_id ? 'Yes' : '', rentalCoverage: job.rental_coverage,
      color: job.cust_color, year: job.cust_year, make: job.cust_make, model: job.cust_model, plate: job.cust_plate, vin: job.cust_vin,
      insurance: job.insurance, deductible: job.deductible, claim: job.claim_number, policy: job.policy_no, dol: fmtDay(job.dol),
      facility: facility.lines, signerName: signer, signature: authSigPng, signedAtText: fmtWhen(signedAt), signedDate: fmtDay(today()), ip: clientIp(req),
      gps: gps ? { lat: gps.lat, lng: gps.lng, accuracy: gps.acc || 0 } : null,
    });
  }
  const updated = {
    ...i, mileage, fuel_level: b.fuel_level !== undefined ? str(b.fuel_level, 20) : i.fuel_level, notes: b.notes !== undefined ? str(b.notes, 4000) : i.notes,
    initials_key: initials ? `${base}/initials-renter.png` : null, auth_sig_key: authSig ? `${base}/signature-insurance-approval.png` : null,
    addl_sig_key: addlSig ? `${base}/signature-additional-driver.png` : null,
    valet_id: me.id, valet_name: me.name, customer_signer: signer, customer_sig_key: `${base}/signature-customer.png`, valet_sig_key: `${base}/signature-valet.png`,
    signed_at: signedAt, gps_lat: gps?.lat ?? null, gps_lng: gps?.lng ?? null, gps_accuracy: gps?.acc ?? null, emailed_to: job.customer_email || null,
  };
  const pdf = await renderPdf(updated, job);
  const pdfKey = `${base}/report-${i.id}.pdf`;
  await storage.put(pdfKey, pdf, 'application/pdf');
  const sha = crypto.createHash('sha256').update(pdf).digest('hex');

  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE inspections SET status = 'signed', mileage = ?, fuel_level = ?, notes = ?, valet_id = ?, valet_name = ?, customer_signer = ?,
        customer_sig_key = ?, valet_sig_key = ?, signed_at = ?, gps_lat = ?, gps_lng = ?, gps_accuracy = ?, ip = ?, user_agent = ?, pdf_key = ?, pdf_sha256 = ?, emailed_to = ?,
        initials_key = ?, auth_sig_key = ?, addl_sig_key = ?
      WHERE id = ? AND status = 'draft'`).run(updated.mileage, updated.fuel_level, updated.notes, me.id, me.name, signer, updated.customer_sig_key, updated.valet_sig_key,
      signedAt, updated.gps_lat, updated.gps_lng, updated.gps_accuracy, clientIp(req), str(req.headers['user-agent'], 300), pdfKey, sha, updated.emailed_to,
      updated.initials_key, updated.auth_sig_key, updated.addl_sig_key, i.id);
    // Keep the rental car's odometer current
    if (INSPECTION_TYPES[i.type].vehicle === 'rental' && job.rental_vehicle_id && mileage !== null)
      db.prepare('UPDATE vehicles SET current_mileage = MAX(COALESCE(current_mileage, 0), ?) WHERE id = ?').run(mileage, job.rental_vehicle_id);
    // Move the rental car's stage along
    if (i.type === 'rental_dropoff') autoStage(job.rental_vehicle_id, ['detailed', 'assigned', 'dirty'], 'at_customer', `Delivered to ${job.customer_name} (${jobNumber(job.id)})`);
    if (i.type === 'rental_return') autoStage(job.rental_vehicle_id, ['at_customer', 'assigned', 'detailed'], 'dirty', `Returned by ${job.customer_name} (${jobNumber(job.id)})`);
    // Fill in the customer spreadsheet dates
    if (i.type === 'customer_pickup') autoDate(job.id, 'date_in', 'customer car pickup signed');
    if (i.type === 'customer_return') autoDate(job.id, 'gone', 'customer car return signed');
    if (i.type === 'rental_return') autoDate(job.id, 'return_date', 'rental return signed');
    // Remember how much gas the rental has, from the drop-off / return report
    if (/^rental_/.test(i.type) && i.fuel_level && (i.rental_vehicle_id || job.rental_vehicle_id))
      db.prepare('UPDATE vehicles SET fuel_level = ?, fuel_at = ? WHERE id = ?').run(i.fuel_level, new Date().toISOString(), i.rental_vehicle_id || job.rental_vehicle_id);
    // Move the job forward
    let next = STATUS_AFTER[i.type];
    // Rental brought back early while the customer's car is still being repaired: the job isn't done yet
    if (i.type === 'rental_return' && !db.prepare("SELECT 1 FROM inspections WHERE job_id = ? AND type = 'customer_return' AND status = 'signed'").get(job.id)
      && db.prepare("SELECT 1 FROM inspections WHERE job_id = ? AND type = 'customer_pickup' AND status = 'signed'").get(job.id)) next = job.status;
    if (STATUS_ORDER.indexOf(next) > STATUS_ORDER.indexOf(job.status)) db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(next, job.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }

  let authMsg = '';
  if (authPdf) {
    try {
      await saveDocument(job.id, authPdf, `Signed-authorization-${jobNumber(job.id)}.pdf`, { kind: 'authorization', note: `Repair authorization & direction to pay, signed by ${signer} at pickup (valet ${me.name}) — repair facility: ${facility.label}`, source: 'valet', by: me.name });
      authMsg = 'Repair authorization & direction to pay saved to the job. ';
    } catch (e) { console.error('[authorization]', e); authMsg = `The repair authorization could not be saved to the job (${e.message}) — tell the office; the signature is kept with the report. `; authPdf = null; }
  }
  pushGrid(job.id);
  if (i.type === 'customer_return') finalAuthorizationCheck(job.id);
  try { rentalReportToLog({ ...updated, rental_vehicle_id: i.rental_vehicle_id || job.rental_vehicle_id }, job); } catch (e) { console.error('[rental log]', e.message); }
  GSHEET?.rentalReportSigned({ ...updated, rental_vehicle_id: i.rental_vehicle_id || job.rental_vehicle_id }, job); // older sheet scripts
  let emailMsg = 'No customer email on file — the report is saved to the job.';
  if (job.customer_email) {
    try { const r = await emailReport(updated, job, job.customer_email, pdf, authPdf); emailMsg = r.simulated ? 'Email is not set up yet — the report is saved but was not emailed.' : `A copy was emailed to ${job.customer_email}.`; }
    catch (e) { console.error('[report email]', e.message); emailMsg = `Saved, but emailing the customer failed: ${e.message}`; }
  }
  send(res, 200, { ok: true, message: `Report signed and saved. ${authMsg}${emailMsg}` });
});
route('GET', '/api/inspections/:id/pdf', ANY, async (req, res, p, me) => {
  const { i, job } = loadInspection(Number(p.id), me);
  if (!i.pdf_key) throw new HttpError(404, 'This report has not been signed yet');
  const buf = await storage.get(i.pdf_key);
  send(res, 200, buf, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="DentCenter-${jobNumber(job.id)}-${i.type}-${i.id}.pdf"` });
});
// Re-draw a signed report with the current PDF layout. Same signatures, photos and data; the original file is kept in storage.
route('POST', '/api/inspections/:id/rebuild-pdf', ADMIN, async (req, res, p, me) => {
  const { i, job } = loadInspection(Number(p.id), me);
  if (i.status !== 'signed' || !i.pdf_key) throw new HttpError(400, 'Only signed reports can be rebuilt');
  const pdf = await renderPdf(i, job);
  const key = i.pdf_key.replace(/(-v\d+)?\.pdf$/, '') + `-v${Date.now()}.pdf`;
  await storage.put(key, pdf, 'application/pdf');
  db.prepare('UPDATE inspections SET pdf_key = ?, pdf_sha256 = ? WHERE id = ?').run(key, crypto.createHash('sha256').update(pdf).digest('hex'), i.id);
  console.log(`[pdf] report ${i.id} rebuilt by ${me.name}; previous file kept at ${i.pdf_key}`);
  send(res, 200, { ok: true });
});
route('POST', '/api/inspections/:id/email', STAFF, async (req, res, p, me) => {
  const { i, job } = loadInspection(Number(p.id), me);
  if (!i.pdf_key) throw new HttpError(400, 'This report has not been signed yet');
  const to = email((await readBody(req)).to) || job.customer_email;
  if (!to) throw new HttpError(400, 'No email address');
  const r = await emailReport(i, job, to, await storage.get(i.pdf_key));
  db.prepare('UPDATE inspections SET emailed_to = ? WHERE id = ?').run(to, i.id);
  send(res, 200, { message: r.simulated ? 'Email is not set up yet — written to the server log instead.' : `Report emailed to ${to}.` });
});

// ---------- files (always go through the server, so the bucket stays private) ----------
route('GET', '/api/files/photo/:id', WITH_TECH, async (req, res, p, me) => {
  const { ph, i } = loadPhoto(Number(p.id), me);
  if (me.role === 'tech' && !['customer_pickup', 'customer_return'].includes(i.type)) throw new HttpError(403, 'Not allowed');
  const buf = await storage.get(ph.storage_key);
  send(res, 200, buf, { 'Content-Type': ph.storage_key.endsWith('.png') ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
});
route('GET', '/api/files/sig/:id/(?<who>customer|valet|initials|addl|auth)', ANY, async (req, res, p, me) => {
  const { i } = loadInspection(Number(p.id), me);
  const key = { customer: i.customer_sig_key, valet: i.valet_sig_key, initials: i.initials_key, addl: i.addl_sig_key, auth: i.auth_sig_key }[p.who];
  if (!key) throw new HttpError(404, 'No signature');
  send(res, 200, await storage.get(key), { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' });
});

// ---------- messaging ----------
// Live updates: each logged-in browser keeps one Server-Sent Events connection open.
const streams = new TENANCY.CompanyMap(); // userId -> Set(res)
function pushTo(userIds, event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const id of new Set(userIds)) for (const res of streams.get(id) || []) { try { res.write(payload); } catch {} }
}
route('GET', '/api/events', EVERYONE, (req, res, p, me) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 4000\n\n');
  if (!streams.has(me.id)) streams.set(me.id, new Set());
  streams.get(me.id).add(res);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 20000);
  req.on('close', () => { clearInterval(ping); streams.get(me.id)?.delete(res); });
});

// thread_key is "job:<id>" or "dm:<lowUserId>-<highUserId>"
function openThread(key, me) {
  let m;
  if ((m = key.match(/^job:(\d+)$/))) {
    const job = loadJob(Number(m[1]), me); // enforces: valets only see their assigned jobs
    return { key, kind: 'job', job, title: `${jobNumber(job.id)} · ${job.customer_name}`,
      subtitle: job.valet_name ? `Office staff and ${job.valet_name} (valet)` : 'Office staff — no valet assigned yet', link: `#/jobs/${job.id}`,
      recipients: () => [...db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(r => r.id), job.valet_id,
        ...db.prepare("SELECT id, name FROM users WHERE active = 1 AND role = 'tech'").all().filter(u => isTechOf(job, u)).map(u => u.id)].filter(Boolean) };
  }
  if ((m = key.match(/^dm:(\d+)-(\d+)$/))) {
    const a = Number(m[1]), b = Number(m[2]);
    if (a >= b || (me.id !== a && me.id !== b)) throw new HttpError(403, 'Not your conversation');
    const other = db.prepare('SELECT id, name, role, active FROM users WHERE id = ?').get(me.id === a ? b : a);
    if (!other) throw new HttpError(404, 'User not found');
    return { key, kind: 'dm', a, b, other, title: other.name, subtitle: other.role[0].toUpperCase() + other.role.slice(1) + (other.active ? '' : ' · deactivated'), recipients: () => [a, b] };
  }
  throw new HttpError(400, 'Bad conversation');
}
const dmKey = (x, y) => `dm:${Math.min(x, y)}-${Math.max(x, y)}`;
const THREAD = '(?<key>job:\\d+|dm:\\d+-\\d+)';
const msgOut = m => ({ id: m.id, thread_key: m.thread_key, sender_id: m.sender_id, sender_name: m.sender_name, body: m.body, created_at: m.created_at });
const unreadIn = (key, uid) => db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE thread_key = ? AND COALESCE(sender_id, 0) != ?
  AND id > COALESCE((SELECT last_read_id FROM message_reads WHERE user_id = ? AND thread_key = ?), 0)`).get(key, uid, uid, key).c;

route('GET', `/api/threads/${THREAD}/messages`, WITH_TECH, (req, res, p, me) => {
  const t = openThread(p.key, me);
  const rows = db.prepare('SELECT * FROM (SELECT * FROM messages WHERE thread_key = ? ORDER BY id DESC LIMIT 500) ORDER BY id').all(t.key);
  send(res, 200, { thread: { key: t.key, kind: t.kind, title: t.title, subtitle: t.subtitle, link: t.link || null }, messages: rows.map(msgOut) });
});
route('POST', `/api/threads/${THREAD}/messages`, WITH_TECH, async (req, res, p, me) => {
  const t = openThread(p.key, me);
  const body = String((await readBody(req)).body || '').trim().slice(0, 4000);
  if (!body) throw new HttpError(400, 'Type a message');
  if (t.kind === 'dm' && !t.other.active) throw new HttpError(400, `${t.other.name}'s account is deactivated`);
  const r = db.prepare('INSERT INTO messages (thread_key, job_id, dm_a, dm_b, sender_id, sender_name, body) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(t.key, t.kind === 'job' ? t.job.id : null, t.a ?? null, t.b ?? null, me.id, me.name, body);
  const msg = msgOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
  db.prepare('INSERT INTO message_reads (user_id, thread_key, last_read_id) VALUES (?, ?, ?) ON CONFLICT(user_id, thread_key) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)').run(me.id, t.key, msg.id);
  pushTo(t.recipients(), 'message', { ...msg, thread_title: t.kind === 'job' ? t.title : null });
  const others = t.recipients().filter(id => id !== me.id);
  if (others.length) {
    const isValet = id => ['valet', 'tech'].includes(db.prepare("SELECT role FROM users WHERE id = ?").get(id)?.role);
    for (const uid of others) push.notify([uid], { title: t.kind === 'job' ? `${me.name} · ${t.title}` : me.name, body: body.slice(0, 180),
      url: isValet(uid) ? `/driver#/chat/${t.key}` : (t.kind === 'job' ? `/#/jobs/${t.job.id}` : `/#/messages/${t.key}`), tag: 'chat-' + t.key }).catch(() => {});
  }
  send(res, 201, msg);
});
route('POST', `/api/threads/${THREAD}/read`, WITH_TECH, async (req, res, p, me) => {
  const t = openThread(p.key, me);
  const last = db.prepare('SELECT MAX(id) AS id FROM messages WHERE thread_key = ?').get(t.key).id || 0;
  db.prepare('INSERT INTO message_reads (user_id, thread_key, last_read_id) VALUES (?, ?, ?) ON CONFLICT(user_id, thread_key) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)').run(me.id, t.key, last);
  pushTo([me.id], 'read', { thread_key: t.key });
  send(res, 200, { ok: true });
});

// Conversations this person is part of, newest first, with unread counts
route('GET', '/api/inbox', WITH_TECH, (req, res, p, me) => {
  const techJobIds = me.role === 'tech' ? myTechJobIds(me, true) : [];
  const jobCond = me.role === 'valet' ? 'j.valet_id = ?' : me.role === 'tech' ? `j.id IN (${techJobIds.map(() => '?').join(',') || 'NULL'})`
    : 'j.valet_id = ? OR j.created_by = ? OR EXISTS (SELECT 1 FROM messages x WHERE x.thread_key = m.thread_key AND x.sender_id = ?)';
  const jobArgs = me.role === 'valet' ? [me.id] : me.role === 'tech' ? techJobIds : [me.id, me.id, me.id];
  const keys = [
    ...db.prepare(`SELECT m.thread_key AS k, MAX(m.id) AS last FROM messages m JOIN jobs j ON j.id = m.job_id WHERE (${jobCond}) GROUP BY m.thread_key`).all(...jobArgs),
    ...db.prepare('SELECT thread_key AS k, MAX(id) AS last FROM messages WHERE dm_a = ? OR dm_b = ? GROUP BY thread_key').all(me.id, me.id),
  ].sort((x, y) => y.last - x.last);
  const threads = [];
  for (const { k, last } of keys) {
    let t; try { t = openThread(k, me); } catch { continue; }
    const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(last);
    threads.push({ key: k, kind: t.kind, title: t.title, subtitle: t.kind === 'job' ? t.job.valet_name || 'No valet' : t.subtitle,
      last: { body: m.body.slice(0, 140), sender_name: m.sender_name, sender_id: m.sender_id, created_at: m.created_at }, unread: unreadIn(k, me.id) });
  }
  send(res, 200, { threads, unread: threads.reduce((a, t) => a + t.unread, 0) });
});
// Who you can start a direct conversation with
route('GET', '/api/people', WITH_TECH, (req, res, p, me) => send(res, 200,
  db.prepare('SELECT id, name, role FROM users WHERE active = 1 AND id != ? ORDER BY name COLLATE NOCASE').all(me.id).map(u => ({ ...u, thread_key: dmKey(me.id, u.id) }))));

// Search every message you're allowed to see
route('GET', '/api/messages/search', ANY, (req, res, p, me, url) => {
  const q = String(url.searchParams.get('q') || '').trim();
  if (q.length < 2) return send(res, 200, []);
  const like = '%' + q.replace(/[\\%_]/g, c => '\\' + c) + '%';
  const jobNum = q.match(/^j?-?(\d{3,})$/i);
  const rows = db.prepare(`SELECT m.*, j.customer_name, j.valet_id FROM messages m LEFT JOIN jobs j ON j.id = m.job_id
    WHERE (m.body LIKE ? ESCAPE '\\' OR j.customer_name LIKE ? ESCAPE '\\' ${jobNum ? 'OR j.job_no = ?' : ''})
      AND ((m.dm_a = ? OR m.dm_b = ?) OR (m.job_id IS NOT NULL AND ${me.role === 'valet' ? 'j.valet_id = ?' : '1 = ?'}))
    ORDER BY m.id DESC LIMIT 100`).all(like, like, ...(jobNum ? [jobNum[1]] : []), me.id, me.id, me.role === 'valet' ? me.id : 1);
  const names = {};
  send(res, 200, rows.map(m => {
    let title = m.job_id ? `${jobNumber(m.job_id)} · ${m.customer_name}` : null;
    if (!title) { const other = m.dm_a === me.id ? m.dm_b : m.dm_a; title = names[other] ??= (db.prepare('SELECT name FROM users WHERE id = ?').get(other)?.name || 'Unknown'); }
    return { ...msgOut(m), title };
  }));
});

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
// Barcode reader for phones without a built-in one (iPhone): served from the @zxing/library package when installed
let ZXING_FILE;
function zxingFile() {
  if (ZXING_FILE !== undefined) return ZXING_FILE;
  ZXING_FILE = null;
  for (const f of ['@zxing/library/umd/index.min.js', '@zxing/library/umd/index.js']) { try { ZXING_FILE = require.resolve(f); break; } catch {} }
  return ZXING_FILE;
}
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/vendor/zxing.js') {
    const f = zxingFile();
    if (!f) return send(res, 404, '// barcode library not installed', { 'Content-Type': TYPES['.js'] });
    return fs.readFile(f, (err, data) => err ? send(res, 404, 'Not found') : send(res, 200, data, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'public, max-age=604800' }));
  }
  // PDF library for Scan to PDF on the Upload page: the same pdf-lib package the server uses, browser build
  if (rel === '/vendor/pdf-lib.js') {
    let f = null; try { f = require.resolve('pdf-lib/dist/pdf-lib.min.js'); } catch {}
    if (!f) return send(res, 302, '', { Location: 'https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js' });
    return fs.readFile(f, (err, data) => err ? send(res, 404, 'Not found') : send(res, 200, data, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'public, max-age=604800' }));
  }
  // Map library for canvassing: served from the leaflet package (npm install), or from the public CDN if it isn't installed
  if (rel === '/vendor/leaflet.js' || rel === '/vendor/leaflet.css') {
    const name = rel.split('/').pop();
    let f = null; try { f = require.resolve('leaflet/dist/' + name); } catch {}
    if (!f) return send(res, 302, '', { Location: 'https://unpkg.com/leaflet@1.9.4/dist/' + name });
    return fs.readFile(f, (err, data) => err ? send(res, 404, 'Not found') : send(res, 200, data, { 'Content-Type': TYPES[path.extname(f)], 'Cache-Control': 'public, max-age=604800' }));
  }
  if (rel === '/') rel = '/index.html';
  if (rel === '/driver' || rel === '/driver/') rel = '/driver.html';
  if (rel === '/canvass' || rel === '/canvass/') rel = '/canvass.html';
  if (rel === '/signup' || rel === '/signup/') rel = '/signup.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => e2 ? send(res, 404, 'Not found') : send(res, 200, html, { 'Content-Type': TYPES['.html'] }));
    send(res, 200, data, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  });
}

// Each request runs inside the company its login belongs to (or no company: login page, static files)
// A company that isn't paid up (src/billing.js) can still log in and reach its billing screen; everything else answers
// 402 and the console shows Settings → Billing to admins and "account paused" to everyone else.
const BILLING_OPEN = new Set(['/api/me', '/api/logout', '/api/billing', '/api/billing/checkout', '/api/billing/portal', '/api/meta', '/api/brand', '/api/brand/logo', '/api/prefs']);
const server = http.createServer((req, res) => {
  const co = auth.companyOf(req);
  if (co == null) return handle(req, res);
  return TENANCY.runAs(co, () => {
    const path = req.url.split('?')[0];
    if (path.startsWith('/api/') && !BILLING_OPEN.has(path) && !BILLING.allowed(TENANCY.companyRow(co)))
      return send(res, 402, { error: 'Your company’s Roof Center subscription isn’t active. An admin can fix it under Admin → Billing.', billing: true });
    return handle(req, res);
  });
});
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (WEBSITE.serve(req, res, url)) return; // public websites: Roof Center's own (/site/) and each company's (/w/<id>/ or its domain)
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      let me = null;
      if (r.roles) {
        me = auth.currentUser(req);
        if (!me) throw new HttpError(401, 'Please log in');
        if (!r.roles.includes(me.role)) throw new HttpError(403, "You don't have access to that");
      }
      return await r.handler(req, res, m.groups || {}, me, url);
    }
    throw new HttpError(404, 'Not found');
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong: ' + e.message });
  }
}

// ---------- Public website + Fleet Sales (src/website.js, pages in public/site/) ----------
// A homeowner asked for a free inspection on the company's website: a LEAD on the Customers list, and the office told
function createWebsiteLead(d) {
  const j = cleanJob({ customer_name: d.name, customer_phone: d.phone, customer_email: d.email || null, address: d.address, city: d.city || null, zip: d.zip || null,
    notes: `From the website: free inspection request${d.message ? `\n"${d.message}"` : ''}` });
  j.job_no = nextJobNo();
  j.task_status = db.prepare("SELECT value FROM lists WHERE list_key = 'task_status' ORDER BY sort LIMIT 1").get()?.value || null;
  const cols = Object.keys(j);
  const id = Number(db.prepare(`INSERT INTO jobs (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => j[c])).lastInsertRowid);
  db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(id, 'created', 'Website request: free inspection', 'Website');
  pushGrid(id);
  const office = db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id);
  push.notify(office, { title: 'New inspection request', body: `${d.name} · ${d.address}${d.city ? ', ' + d.city : ''}`, url: `/#/jobs/${id}`, tag: 'lead-' + id }).catch(() => {});
  return { id, number: j.job_no || jobNumber(id) };
}
const WEBSITE = require('./src/website')({ db, route, send, readBody, readRaw, HttpError, ADMIN, TENANCY, BRAND, getSettings, storage, sendEmail, createLead: createWebsiteLead, push });


// ---------- Website visitor log: page views, time on page, IPs, bots kept out (src/visitors.js, public/site/site.js) ----------
require('./src/visitors')({ db, route, send, readBody, readRaw, ADMIN, clientIp });

// ---------- Parts catalog: parts read off the parts receipts on jobs (src/partscatalog.js, public/parts.js) ----------
PARTS_CATALOG = require('./src/partscatalog')({ db, route, send, readBody, HttpError, storage, STAFF,
  changed: id => GSHEET?.catChanged(id), deleted: id => GSHEET?.catDeleted(id) }); // → the PARTS CATALOG tab on the Google Sheet
RETURNS = require('./src/returns')({ db, route, send, readBody, HttpError, STAFF, jobNumber,
  changed: (id, gone) => GSHEET?.returnChanged(id, gone), // → the RETURNS tab on the Google Sheet
  live: () => pushTo(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office','valet','tech')").all().map(u => u.id), 'returns', {}) });

// ---------- Parts orders emailed to the dealer from service@ (src/dealer-orders.js) ----------
DEALER = require('./src/dealer-orders')({ db, route, send, readBody, HttpError, STAFF, jobNumber, getSettings, VIN, prOut, PARTS, TZ,
  saveDocument: (...a) => saveDocument(...a), jobChat, changed: id => partsTouched(id) });

// ---------- Email inbox in the console: the service@ mailboxes, header count, replies, link to a job (src/mail-inbox.js) ----------
const MAIL = require('./src/mail-inbox')({ db, route, send, readBody, HttpError, STAFF, storage, push, pushTo: (...a) => pushTo(...a), jobNumber,
  saveDocument: (...a) => saveDocument(...a) });

// ---------- Ask Penny (in-app help assistant, src/kristy.js) ----------
require('./src/kristy').register({ route, send, readBody, HttpError, ANY: EVERYONE });

// Google Sheet two-way sync: not used in Roof Center (GSHEET stays null, so every GSHEET?.… call does nothing)
// ---------- Time clock with GPS (src/timeclock.js) ----------
require('./src/timeclock')({ db, route, send, readBody, HttpError });

// ---------- Security cameras: UniFi Protect snapshots (src/cameras.js, public/cameras.js) ----------
require('./src/cameras')({ route, send, HttpError, ADMIN, readBody }); // each company connects its own UniFi recorder

// ---------- Computer monitoring: agent activity/screenshots/live view (src/monitor.js, public/monitor.js) ----------
require('./src/monitor')({ route, send, HttpError, ADMIN, db, readBody }); // each company's office computers, by its agent key

// ---------- Site health check: nightly GitHub click test + "Run tests now" (src/e2e.js, e2e/crawl.js) ----------
require('./src/e2e')({ route, send, readBody, HttpError, ADMIN });


// ---------- Repair orders from estimates + labor tracking (src/repair.js, public/repair.js, public/tech.js) ----------
const REPAIR = require('./src/repair')({ db, route, send, readBody, HttpError, STAFF, ADMIN, loadJob, pushGrid, jobNumber, techNames, isTechOf, storage, today, markTechWorking });


// ---------- Trash for job documents and car paperwork: 30 days to put a deleted file back (src/trash.js) ----------
const TRASH = require('./src/trash')({ db, route, send, HttpError, STAFF, storage, pushGrid, schedule: process.env.DISABLE_SCHEDULER !== '1' });

// ---------- Paperwork checklist (src/paperwork.js) ----------
const PAPERWORK = require('./src/paperwork')({ db, route, send, readBody, HttpError, loadJob, DOC_KINDS: GRID.DOC_KINDS, OPEN_JOB,
  getSetting: k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null,
  setSetting: (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v) });

// ---------- Accounting: chart of accounts, journal, automatic entries, reports (src/accounting.js, public/accounting.js) ----------
require('./src/accounting')({ db, route, send, readBody, HttpError, ADMIN, today, fleetCategories: CATEGORIES, jobCostTypes: JOB_COST_TYPES, paymentKinds: GRID.PAYMENT_KINDS, saveReceiptFile, storage });
// ---------- Database backups: daily copy + admin download (src/backup.js) ----------
require('./src/backup')({ db, route, send, HttpError, ADMIN,
  onDownload: me => db.prepare('INSERT INTO acct_log (by_name, action, detail) VALUES (?, ?, ?)').run(me.name, 'backup_download', 'Downloaded a database backup') });

// ---------- Canvassing: door knocking, territories, leads → jobs (src/canvass.js) ----------
require('./src/canvass').register({ route, send, readBody, readRaw, HttpError, storage, push, str, email, date, time, cleanJob, nextJobNo, pushGrid, autoSheetNo, pushTo, jobNumber, vinChanged, saveDocument, sendEmail, fmtWhen, clientIp });

// Hail swaths on the canvass maps (src/hail.js + hail-service/)
require('./src/hail').register({ route, send, HttpError });
// Storm replay on the canvass maps: past NEXRAD radar, frame by frame (src/radar.js)
require('./src/radar').register({ route, send, HttpError });
// Storm Finder: big hail anywhere in the lower 48, and the catastrophic-storm alert (src/storms.js)
const STORMS = require('./src/storms');
STORMS.register({ route, send, readBody, HttpError, push, sendEmail });
require('./src/sales-stats').register({ route, send, readBody, HttpError, STATUSES: require('./src/canvass').STATUSES });

// ---------- Company profile: name, logo, address… (src/brand.js) ----------
BRAND.register({ route, send, readRaw, HttpError, ADMIN, EVERYONE });

// ---------- Billing: Stripe subscriptions, self sign-up (src/billing.js, public/billing.js, public/signup.html) ----------
const BILLING = require('./src/billing');
BILLING.register({ route, send, readBody, readRaw, HttpError, ADMIN, EVERYONE, auth });

// ---------- Companies page for the platform owner (src/platform.js, public/companies.js) ----------
require('./src/platform')({ route, send, readBody, HttpError, auth });

// ---------- Roofing records: supplements, mortgage checks, measurements, proposals, permits, dumpsters, lien waivers,
// commissions, warranties, service tickets, sub insurance, insurance estimate history (src/roofing.js, public/roofing.js) ----------
const ROOFING = require('./src/roofing')({ db, route, send, readBody, readRaw, HttpError, STAFF, ADMIN, loadJob, pushGrid, jobNumber, saveDocument, storage, BRAND, getSettings });
// Hover: send a phone scan from a job; the measurements come back to the job on their own (src/hover.js)
const HOVER = require('./src/hover')({ db, route, send, readBody, readRaw, HttpError, STAFF, ADMIN, loadJob, pushGrid, jobNumber, saveDocument, ROOFING, redirect, push });

// ---------- One-time upgrades for each company (src/tenancy.js upgrade) ----------
// Roofing lists: add any starting list a company doesn't have yet, and swap the car-shop starting lists (job status,
// paperwork status, finish photos, QC checklist) for the roofing ones — only where they're still the car defaults.
TENANCY.upgrade('roofing-lists-1', () => {
  const CAR_MARKERS = { task_status: 'VEHICLE NOT AT SHOP', paperwork_status: 'NEEDS RENTAL BILL SENT', finish_photo: 'Hood bolt — left', qc_check: 'Drill holes plugged — Doors' };
  const ins = db.prepare('INSERT INTO lists (list_key, value, color, sort, grp) VALUES (?, ?, ?, ?, ?)');
  for (const [key, items] of Object.entries(GRID.DEFAULT_LISTS)) {
    const has = db.prepare('SELECT COUNT(*) AS n FROM lists WHERE list_key = ?').get(key).n;
    const car = CAR_MARKERS[key] && db.prepare('SELECT 1 FROM lists WHERE list_key = ? AND value = ?').get(key, CAR_MARKERS[key]);
    if (has && !car) continue;
    if (car) db.prepare('DELETE FROM lists WHERE list_key = ?').run(key);
    items.forEach(([v, c, g], k) => ins.run(key, v, c || null, k, g || null));
  }
  // Car-shop job types that no longer fit: give existing jobs a job type of INSURANCE when they have a claim
  db.prepare("UPDATE jobs SET job_type = 'INSURANCE' WHERE job_type IS NULL AND claim_number IS NOT NULL AND claim_number != ''").run();
});

TENANCY.prepareCompanies(); // every company database brought up to the tables created above
auth.bootstrapAdmin();
storage.init().catch(e => console.error('[storage] init failed:', e.message));
server.listen(PORT, () => {
  console.log(`Roof Center running on http://localhost:${PORT}  (valet app: /driver, canvassing app: /canvass)`);
  console.log(`Email provider: ${provider()}${provider() === 'console' ? ' (emails are printed here, not sent — set RESEND_API_KEY or SENDGRID_API_KEY)' : ''}`);
  console.log(`File storage: ${storage.mode()}${storage.mode() === 'local' ? ' (set SUPABASE_URL and SUPABASE_SERVICE_KEY to store photos in Supabase)' : ` (bucket "${storage.BUCKET}")`}`);
  if (process.env.DISABLE_SCHEDULER !== '1') { STORMS.start({ push, sendEmail }); startScheduler(); HOVER.start(); DEALER?.start(); MAIL.start(); setInterval(() => { try { pickupReminders(); } catch (e) { console.error('[reminders]', e.message); } }, 5 * 60 * 1000); }
  TENANCY.endBoot(); // background jobs above run once per company; from here on every database call has a company
});
