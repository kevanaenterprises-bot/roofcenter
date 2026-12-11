// Companies page for the platform owner: add a roofing company (with its first admin login), see every company,
// pause or resume one. Only admins of the platform owner's company (PLATFORM_COMPANY_ID, default 1) can use it.
const tenancy = require('./tenancy');

const PLATFORM_CO = Number(process.env.PLATFORM_COMPANY_ID) || 1;

module.exports = function platformAdmin({ route, send, readBody, HttpError, auth }) {
  const isOwner = me => me && me.role === 'admin' && tenancy.companyId() === PLATFORM_CO;
  const ownerOnly = me => { if (!isOwner(me)) throw new HttpError(403, "You don't have access to that"); };
  const str = (v, n = 120) => (v == null ? null : String(v).trim().slice(0, n) || null);

  // Usage numbers for one company, read from its own database
  function stats(c) {
    try {
      const cdb = tenancy.companyDb(c.id);
      const n = sql => { try { return cdb.prepare(sql).get().c; } catch { return null; } };
      return {
        users: n('SELECT COUNT(*) AS c FROM users WHERE active = 1'),
        jobs: n('SELECT COUNT(*) AS c FROM jobs'),
        doors: n('SELECT COUNT(*) AS c FROM canvass_doors'),
        last_activity: (() => { try { return cdb.prepare('SELECT MAX(last_seen) AS c FROM user_activity').get().c; } catch { return null; } })(),
      };
    } catch (e) { return { error: e.message }; }
  }
  const out = c => ({ id: c.id, name: c.name, status: c.status, contact: c.contact, phone: c.phone, email: c.email, notes: c.notes, created_at: c.created_at,
    owner: c.id === PLATFORM_CO, billing_status: c.id === PLATFORM_CO ? 'comped' : c.billing_status, trial_ends_at: c.trial_ends_at,
    current_period_end: c.current_period_end, has_card: !!c.stripe_customer_id, ...stats(c) });

  route('GET', '/api/platform/me', ['admin', 'office', 'valet', 'rep', 'tech'], (req, res, p, me) => {
    const c = tenancy.companyRow(tenancy.companyId());
    send(res, 200, { company: { id: c.id, name: c.name }, platformOwner: isOwner(me) });
  });

  route('GET', '/api/platform/companies', ['admin'], (req, res, p, me) => {
    ownerOnly(me);
    send(res, 200, tenancy.companies({ all: true }).map(out));
  });

  route('POST', '/api/platform/companies', ['admin'], async (req, res, p, me) => {
    ownerOnly(me);
    const b = await readBody(req);
    const name = str(b.name, 120), adminName = str(b.admin_name, 80) || 'Administrator', username = str(b.username, 40), password = String(b.password || '');
    if (!name) throw new HttpError(400, 'Company name is required');
    if (!username) throw new HttpError(400, 'A username for their first admin is required');
    if (!/^[a-zA-Z0-9._@-]+$/.test(username)) throw new HttpError(400, 'Username can only use letters, numbers, dots, dashes and @');
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    if (tenancy.loginCompany(username) != null) throw new HttpError(400, 'That username is taken — try adding the company name, like admin.acmeroofing');
    const id = tenancy.createCompany({ name, contact: adminName, phone: str(b.phone, 30), email: str(b.email, 120) });
    tenancy.runAs(id, () => {
      auth.createAdmin({ name: adminName, username, password, email: str(b.email, 120), phone: str(b.phone, 30) });
      // Their company name shows in their console, on PDFs and in emails
      require('./db').saveSettings({ company_name: name });
    });
    console.log(`[platform] ${me.name} added company ${id} "${name}" (first admin: ${username})`);
    send(res, 201, { id });
  });

  route('PUT', '/api/platform/companies/:id', ['admin'], async (req, res, p, me) => {
    ownerOnly(me);
    const id = Number(p.id), c = tenancy.companyRow(id), b = await readBody(req);
    if (!c) throw new HttpError(404, 'Company not found');
    if (id === PLATFORM_CO && b.status && b.status !== 'active') throw new HttpError(400, "You can't pause your own company");
    const next = {
      name: b.name !== undefined ? str(b.name, 120) || c.name : c.name,
      status: ['active', 'suspended'].includes(b.status) ? b.status : c.status,
      contact: b.contact !== undefined ? str(b.contact, 80) : c.contact,
      phone: b.phone !== undefined ? str(b.phone, 30) : c.phone,
      email: b.email !== undefined ? str(b.email, 120) : c.email,
      notes: b.notes !== undefined ? str(b.notes, 2000) : c.notes,
    };
    tenancy.platform.prepare('UPDATE companies SET name = ?, status = ?, contact = ?, phone = ?, email = ?, notes = ? WHERE id = ?')
      .run(next.name, next.status, next.contact, next.phone, next.email, next.notes, id);
    if (next.status !== c.status) console.log(`[platform] ${me.name} ${next.status === 'active' ? 'resumed' : 'paused'} company ${id} "${next.name}"`);
    send(res, 200, { ok: true });
  });

  return { isOwner, PLATFORM_CO };
};
