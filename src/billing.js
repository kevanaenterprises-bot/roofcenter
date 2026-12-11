// Billing: each roofing company pays a flat monthly subscription through Stripe.
//   $799/month (ROOFCENTER_PRICE_CENTS), unlimited users, 30-day free trial with the card taken up front
//   (ROOFCENTER_TRIAL_DAYS). Stripe charges on its own when the trial ends.
//
// The subscription lives with the company in platform.db (companies.billing_status, stripe_* ids, trial and period
// dates), and Stripe keeps it current through the webhook below. A company that isn't paid up stays in its data —
// nothing is deleted — but its people can't use the app until it is: its admins see Settings → Billing to start or
// fix the subscription, everyone else sees "account paused".
//
// Statuses: none (never subscribed) · trialing · active · past_due (card failed, Stripe is retrying — still allowed)
// · canceled · unpaid · incomplete · comped (free: the platform owner's company, and any the owner marks free).
//
// Railway variables: STRIPE_SECRET_KEY (sk_test_… or sk_live_…), STRIPE_WEBHOOK_SECRET (whsec_…, from the webhook
// endpoint https://<your domain>/api/stripe/webhook with the events listed in README), optional PUBLIC_URL.
const crypto = require('node:crypto');
const tenancy = require('./tenancy');

const PRICE_CENTS = Number(process.env.ROOFCENTER_PRICE_CENTS) || 79900;
const TRIAL_DAYS = Number(process.env.ROOFCENTER_TRIAL_DAYS) || 30;
const PRODUCT = process.env.ROOFCENTER_PRODUCT_NAME || 'Roof Center';
const ALLOWED = new Set(['trialing', 'active', 'past_due', 'comped']);
const key = () => String(process.env.STRIPE_SECRET_KEY || '').trim();

const isOwner = id => Number(id) === tenancy.ownerCompanyId();
// Can this company use the app right now?
function allowed(c) {
  if (!c) return false;
  if (isOwner(c.id)) return true;
  return ALLOWED.has(c.billing_status);
}

// ---- Stripe API (form-encoded, like Stripe's own libraries) ----
function form(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, name, out);
    else out.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(v))}`);
  }
  return out.join('&');
}
async function stripe(method, path, body) {
  if (!key()) throw Object.assign(new Error('Billing isn’t set up yet (no Stripe key on the server). Please contact support.'), { status: 503 });
  const r = await fetch('https://api.stripe.com/v1' + path, {
    method, headers: { Authorization: 'Bearer ' + key(), 'Content-Type': 'application/x-www-form-urlencoded', 'Stripe-Version': '2024-06-20' },
    body: body ? form(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error('Stripe: ' + (j.error?.message || r.status)), { status: 502 });
  return j;
}

const iso = secs => (secs ? new Date(secs * 1000).toISOString() : null);
function setBilling(companyId, fields) {
  const c = tenancy.companyRow(companyId); if (!c) return;
  const next = { ...c, ...fields };
  tenancy.platform.prepare(`UPDATE companies SET billing_status = ?, stripe_customer_id = ?, stripe_subscription_id = ?, trial_ends_at = ?, current_period_end = ?,
    trial_used = ?, billing_updated_at = ? WHERE id = ?`).run(next.billing_status, next.stripe_customer_id, next.stripe_subscription_id, next.trial_ends_at,
    next.current_period_end, next.trial_used ? 1 : 0, new Date().toISOString(), companyId);
  if (fields.billing_status && fields.billing_status !== c.billing_status) console.log(`[billing] company ${companyId} "${c.name}": ${c.billing_status} → ${fields.billing_status}`);
}
// A Stripe subscription → the company's billing fields
function fromSubscription(sub) {
  return {
    billing_status: sub.status === 'paused' ? 'unpaid' : sub.status,
    stripe_subscription_id: sub.id,
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
    trial_ends_at: iso(sub.trial_end),
    current_period_end: iso(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end),
  };
}
const companyForCustomer = cust => tenancy.platform.prepare('SELECT id FROM companies WHERE stripe_customer_id = ?').get(String(cust))?.id ?? null;

// Stripe Checkout for a company: card up front, the free trial if it has never had one
async function checkoutUrl(companyId, { email, origin }) {
  const c = tenancy.companyRow(companyId);
  const base = (process.env.PUBLIC_URL || origin).replace(/\/+$/, '');
  const trial = !c.trial_used && TRIAL_DAYS > 0;
  const session = await stripe('POST', '/checkout/sessions', {
    mode: 'subscription',
    client_reference_id: String(c.id),
    ...(c.stripe_customer_id ? { customer: c.stripe_customer_id } : { customer_email: email || c.email || undefined }),
    line_items: { 0: { quantity: 1, price_data: { currency: 'usd', unit_amount: PRICE_CENTS, recurring: { interval: 'month' },
      product_data: { name: `${PRODUCT} — monthly`, description: 'Unlimited users. Jobs, canvassing, storm finder, insurance paperwork and accounting.' } } } },
    subscription_data: { ...(trial ? { trial_period_days: TRIAL_DAYS } : {}), metadata: { company_id: String(c.id), company_name: c.name } },
    metadata: { company_id: String(c.id) },
    payment_method_collection: 'always',
    allow_promotion_codes: 'true',
    success_url: `${base}/#/billing?done=1`,
    cancel_url: `${base}/#/billing`,
  });
  return session.url;
}

// ---- Stripe webhook signature (Stripe-Signature: t=…,v1=…) ----
function verify(raw, header) {
  const secret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!secret) throw Object.assign(new Error('STRIPE_WEBHOOK_SECRET is not set'), { status: 503 });
  const parts = Object.fromEntries(String(header || '').split(',').map(kv => kv.split('=')).filter(p => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const sigs = String(header || '').split(',').filter(p => p.trim().startsWith('v1=')).map(p => p.trim().slice(3));
  if (!parts.t || !sigs.length) throw Object.assign(new Error('bad signature'), { status: 400 });
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 600) throw Object.assign(new Error('signature too old'), { status: 400 });
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${raw.toString('utf8')}`).digest('hex');
  const ok = sigs.some(s => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) throw Object.assign(new Error('bad signature'), { status: 400 });
}

async function handleEvent(ev) {
  const o = ev.data?.object || {};
  switch (ev.type) {
    case 'checkout.session.completed': {
      const co = Number(o.client_reference_id || o.metadata?.company_id);
      if (!tenancy.companyRow(co)) return;
      setBilling(co, { stripe_customer_id: o.customer, stripe_subscription_id: o.subscription, trial_used: 1 });
      if (o.subscription) setBilling(co, fromSubscription(await stripe('GET', '/subscriptions/' + o.subscription)));
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': {
      const co = Number(o.metadata?.company_id) || companyForCustomer(o.customer);
      if (!tenancy.companyRow(co)) return;
      const c = tenancy.companyRow(co);
      // only the company's current subscription moves its status (an old canceled one doesn't)
      if (c.stripe_subscription_id && c.stripe_subscription_id !== o.id && ev.type === 'customer.subscription.deleted') return;
      setBilling(co, { ...fromSubscription(o), trial_used: 1 });
      return;
    }
    case 'invoice.payment_failed': {
      const co = companyForCustomer(o.customer);
      if (co && o.subscription) setBilling(co, fromSubscription(await stripe('GET', '/subscriptions/' + o.subscription)));
      return;
    }
  }
}

function register({ route, send, readBody, readRaw, HttpError, ADMIN, EVERYONE, auth, push }) {
  const out = c => ({
    status: isOwner(c.id) ? 'comped' : c.billing_status, allowed: allowed(c), trialEndsAt: c.trial_ends_at, periodEnd: c.current_period_end,
    hasCard: !!c.stripe_customer_id, trialUsed: !!c.trial_used, priceCents: PRICE_CENTS, trialDays: TRIAL_DAYS, ready: !!key(), owner: isOwner(c.id),
  });
  route('GET', '/api/billing', EVERYONE, (req, res) => send(res, 200, out(tenancy.companyRow(tenancy.companyId()))));

  // Start the subscription (or the free trial): sends the admin to Stripe Checkout
  route('POST', '/api/billing/checkout', ADMIN, async (req, res, p, me) => {
    const c = tenancy.companyRow(tenancy.companyId());
    if (isOwner(c.id) || c.billing_status === 'comped') throw new HttpError(400, 'Your company doesn’t need a subscription');
    if (['trialing', 'active', 'past_due'].includes(c.billing_status) && c.stripe_subscription_id) throw new HttpError(400, 'You already have a subscription — use Manage billing');
    try { send(res, 200, { url: await checkoutUrl(c.id, { email: me.email, origin: `https://${req.headers.host}` }) }); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
  });
  // Stripe's own billing page: change the card, see invoices, cancel
  route('POST', '/api/billing/portal', ADMIN, async (req, res) => {
    const c = tenancy.companyRow(tenancy.companyId());
    if (!c.stripe_customer_id) throw new HttpError(400, 'There’s no subscription to manage yet');
    try {
      const base = (process.env.PUBLIC_URL || `https://${req.headers.host}`).replace(/\/+$/, '');
      const s = await stripe('POST', '/billing_portal/sessions', { customer: c.stripe_customer_id, return_url: `${base}/#/billing` });
      send(res, 200, { url: s.url });
    } catch (e) { throw new HttpError(e.status || 500, e.message); }
  });

  // Stripe → us. No login: the signature proves it's Stripe.
  route('POST', '/api/stripe/webhook', null, async (req, res) => {
    const raw = await readRaw(req, 1e6);
    try { verify(raw, req.headers['stripe-signature']); } catch (e) { throw new HttpError(e.status || 400, e.message); }
    let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'bad json'); }
    try { await handleEvent(ev); } catch (e) { console.error('[billing] webhook', ev.type, e.message); throw new HttpError(500, e.message); }
    send(res, 200, { received: true });
  });

  // ---- for the platform owner (Companies page) ----
  const ownerOnly = me => { if (!(me && me.role === 'admin' && tenancy.isOwnerCompany())) throw new HttpError(403, "You don't have access to that"); };
  // A payment link to send a company you added yourself
  route('POST', '/api/platform/companies/:id/payment-link', ['admin'], async (req, res, p, me) => {
    ownerOnly(me);
    const c = tenancy.companyRow(Number(p.id)); if (!c) throw new HttpError(404, 'Company not found');
    try { send(res, 200, { url: await checkoutUrl(c.id, { email: c.email, origin: `https://${req.headers.host}` }) }); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
  });
  // Free / not free
  route('PUT', '/api/platform/companies/:id/billing', ['admin'], async (req, res, p, me) => {
    ownerOnly(me);
    const c = tenancy.companyRow(Number(p.id)), b = await readBody(req); if (!c) throw new HttpError(404, 'Company not found');
    if (b.comped === true) setBilling(c.id, { billing_status: 'comped' });
    else if (b.comped === false) setBilling(c.id, { billing_status: c.stripe_subscription_id ? 'canceled' : 'none' });
    // if they still have a Stripe subscription, the next Stripe update puts the real status back
    send(res, 200, { ok: true });
  });

  // ---- self sign-up: a roofing company makes its own account, then goes to Stripe for the trial ----
  const tries = new Map(); // ip -> [times]
  route('POST', '/api/signup', null, async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const recent = (tries.get(ip) || []).filter(t => Date.now() - t < 3600e3);
    if (recent.length >= 5) throw new HttpError(429, 'Too many sign-ups from here — try again in an hour, or call us.');
    tries.set(ip, [...recent, Date.now()]);
    const b = await readBody(req);
    const str = (v, n) => String(v ?? '').trim().slice(0, n);
    const name = str(b.company, 120), person = str(b.name, 80), email = str(b.email, 120).toLowerCase(), phone = str(b.phone, 30);
    const username = str(b.username, 40), password = String(b.password || '');
    if (b.website) throw new HttpError(400, 'Something went wrong'); // a hidden field only robots fill in
    if (!name || !person) throw new HttpError(400, 'Your company name and your name are required');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email');
    if (!/^[a-zA-Z0-9._@-]{3,40}$/.test(username)) throw new HttpError(400, 'Username: 3 to 40 letters, numbers, dots, dashes or @');
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    if (tenancy.loginCompany(username) != null) throw new HttpError(400, 'That username is taken — try adding your company name, like john.acmeroofing');
    const id = tenancy.createCompany({ name, contact: person, phone, email });
    tenancy.platform.prepare('UPDATE companies SET signup_ip = ? WHERE id = ?').run(ip, id);
    let cookie;
    tenancy.runAs(id, () => {
      const uid = auth.createAdmin({ name: person, username, password, email, phone });
      require('./db').saveSettings({ company_name: name, company_phone: phone, company_email: email });
      const u = require('./db').db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
      cookie = auth.sessionCookie(req, u);
    });
    console.log(`[billing] self sign-up: company ${id} "${name}" (${email})`);
    let url = null;
    try { url = await checkoutUrl(id, { email, origin: `https://${req.headers.host}` }); } catch (e) { console.error('[billing] checkout after sign-up', e.message); }
    send(res, 201, { id, url }, { 'Set-Cookie': cookie });
  });
}

module.exports = { allowed, register, PRICE_CENTS, TRIAL_DAYS, handleEvent, verify, setBilling };
