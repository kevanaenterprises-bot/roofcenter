// Logins: each person has their own username + password and a role.
//   admin  — everything, including managing users and settings
//   office — fleet console and jobs
//   valet  — the driver app only (their assigned jobs)
//   rep    — the canvassing app only (door knocking, their own leads)
const crypto = require('node:crypto');
const { db } = require('./db');
const tenancy = require('./tenancy');

const ROLES = ['admin', 'office', 'valet', 'rep', 'tech'];
const SESSION_DAYS = 30;
const SECRET = process.env.SESSION_SECRET || process.env.APP_PASSWORD || crypto.randomBytes(32).toString('hex');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
function checkPassword(pw, stored) {
  const [, salt, hash] = String(stored).split('$');
  if (!salt || !hash) return false;
  const a = crypto.scryptSync(String(pw), salt, 64), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
// Session token: company.user.version.expiry.signature — the company comes first so each request can be run
// inside its own company before the user is looked up.
function makeToken(user) {
  const payload = `${tenancy.companyId()}.${user.id}.${user.session_version}.${Date.now() + SESSION_DAYS * 86400000}`;
  return `${payload}.${sign(payload)}`;
}
function checkToken(token) {
  if (!token) return null;
  const parts = String(token).split('.');
  if (parts.length !== 5) return null;
  const [co, id, ver, exp, sig] = parts;
  const expected = sign(`${co}.${id}.${ver}.${exp}`);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  if (Number(exp) < Date.now()) return null;
  return { co: Number(co), id, ver };
}
// Which company a request's login belongs to (null = not logged in, or that company is suspended)
function companyOf(req) {
  const t = checkToken(cookie(req, 'dc_session'));
  if (!t) return null;
  const c = tenancy.companyRow(t.co);
  return c && c.status === 'active' ? c.id : null;
}
function userFromToken(token) {
  const t = checkToken(token);
  if (!t || t.co !== tenancy.companyId()) return null;
  const { id, ver } = t;
  const u = db.prepare('SELECT id, name, username, role, phone, email, session_version, active FROM users WHERE id = ?').get(Number(id));
  if (!u || !u.active || String(u.session_version) !== ver) return null;
  return u;
}

function cookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}
const currentUser = req => userFromToken(cookie(req, 'dc_session'));

function sessionCookie(req, user) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `dc_session=${makeToken(user)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

// First run: with no companies yet, create company 1 and its "admin" login using APP_PASSWORD, so the owner can get in.
// Company 1 is the platform owner's company: its admins also get the Companies page (adding roofing companies).
function bootstrapAdmin() {
  if (tenancy.companies({ all: true }).length) return;
  const pw = process.env.APP_PASSWORD;
  if (!pw) { console.log('WARNING: no companies exist and APP_PASSWORD is not set — set APP_PASSWORD to create the first admin login.'); return; }
  const co = tenancy.createCompany({ name: process.env.FIRST_COMPANY_NAME || 'Roof Center' });
  tenancy.runAs(co, () => createAdmin({ name: 'Administrator', username: 'admin', password: pw }));
  console.log(`Created company ${co} and its first login: username "admin", password = your APP_PASSWORD.`);
}
// The first admin of a company (run inside that company)
function createAdmin({ name, username, password, email = null, phone = null }) {
  const r = db.prepare("INSERT INTO users (name, username, role, password_hash, email, phone) VALUES (?, ?, 'admin', ?, ?, ?)").run(name, username, hashPassword(password), email, phone);
  tenancy.indexLogin(username, tenancy.companyId(), Number(r.lastInsertRowid));
  return Number(r.lastInsertRowid);
}

// Small in-memory brake on password guessing
const attempts = new Map();
function tooManyAttempts(key) {
  const now = Date.now(), rec = attempts.get(key) || { n: 0, t: now };
  if (now - rec.t > 15 * 60000) { rec.n = 0; rec.t = now; }
  return rec.n >= 10;
}
function noteFailure(key) {
  const now = Date.now(), rec = attempts.get(key) || { n: 0, t: now };
  rec.n++; attempts.set(key, rec);
}
const clearFailures = key => attempts.delete(key);

module.exports = { ROLES, hashPassword, checkPassword, currentUser, sessionCookie, bootstrapAdmin, createAdmin, companyOf, tooManyAttempts, noteFailure, clearFailures };
