// Admin → Billing: the company's Roof Center subscription (src/billing.js). Start the free trial (Stripe Checkout,
// card up front), or manage the card, invoices and cancelling on Stripe's own billing page.
const BILL_LABEL = { none: 'Not started', trialing: 'Free trial', active: 'Active', past_due: 'Payment failed — Stripe is retrying',
  canceled: 'Canceled', unpaid: 'Unpaid', incomplete: 'Payment not finished', incomplete_expired: 'Payment not finished', comped: 'Free' };

async function renderBilling(app, { locked } = {}) {
  const b = await api('GET', '/api/billing');
  const money = c => '$' + (c / 100).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const day = s => (s ? new Date(s).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '');
  const done = /done=1/.test(location.hash);
  const isAdmin = typeof ME !== 'undefined' && ME && ME.role === 'admin';
  const state = b.owner || b.status === 'comped' ? `<p>Your company uses Roof Center free of charge. There's nothing to pay.</p>`
    : b.status === 'trialing' ? `<p><b>Free trial</b> until <b>${day(b.trialEndsAt)}</b>. Your card is charged ${money(b.priceCents)} then, and each month after. Cancel any time before that and you won't be charged.</p>`
    : b.status === 'active' ? `<p><b>Active</b> — ${money(b.priceCents)} a month${b.periodEnd ? `, next charge ${day(b.periodEnd)}` : ''}. Unlimited users.</p>`
    : b.status === 'past_due' ? `<p class="warn"><b>Your last payment didn't go through.</b> Stripe will try again, and the app keeps working meanwhile — update your card so it doesn't get paused.</p>`
    : b.status === 'none' ? `<p>Roof Center is <b>${money(b.priceCents)} a month</b> for your whole company, with unlimited users.${b.trialUsed ? '' : ` Start with a <b>${b.trialDays}-day free trial</b> — your card is only charged when the trial ends, and you can cancel any time before then.`}</p>`
    : `<p class="warn"><b>Your subscription is ${esc((BILL_LABEL[b.status] || b.status).toLowerCase())}.</b> Restart it to use Roof Center again — everything you entered is still here.</p>`;
  const buttons = !isAdmin || b.owner || b.status === 'comped' ? ''
    : b.hasCard && ['trialing', 'active', 'past_due'].includes(b.status) ? `<button class="primary" id="bill-portal">Manage billing (card, invoices, cancel)</button>`
    : `<button class="primary" id="bill-start">${b.trialUsed ? 'Subscribe — ' + money(b.priceCents) + '/month' : `Start the ${b.trialDays}-day free trial`}</button>
       ${b.hasCard ? '<button id="bill-portal">See past invoices</button>' : ''}`;
  app.innerHTML = `
  <div class="page-head"><div><h1>Billing</h1><div class="sub">Your company's Roof Center subscription.</div></div></div>
  ${done ? '<div class="card" style="border-left:4px solid var(--green,#2e7d32)"><b>Thank you!</b> Your subscription is set up. It can take a few seconds to show here.</div>' : ''}
  ${locked && !isAdmin ? `<div class="card"><h2>Your company's account is paused</h2><p>Roof Center isn't available for your company right now. Ask your company's admin to check Admin → Billing — everything you entered is still here.</p></div>` : `
  <div class="card"><h2>${esc(BILL_LABEL[b.owner ? 'comped' : b.status] || b.status)}</h2>${state}
    ${b.ready || b.owner || b.status === 'comped' ? `<div class="actions">${buttons}</div>` : '<p class="muted">Online billing isn’t switched on yet. Please contact us to start your subscription.</p>'}
    <p class="help">Payments are handled by Stripe. Roof Center never sees or stores your card number.</p></div>`}`;
  const go = async (path, btn) => { btn.disabled = true; try { const r = await api('POST', path); location.href = r.url; } catch (err) { fail(err); btn.disabled = false; } };
  const s = document.getElementById('bill-start'); if (s) s.onclick = () => go('/api/billing/checkout', s);
  const p = document.getElementById('bill-portal'); if (p) p.onclick = () => go('/api/billing/portal', p);
  if (done && b.status === 'none') setTimeout(() => { if (location.hash.startsWith('#/billing')) renderBilling(app, { locked }).catch(() => {}); }, 4000);
}
