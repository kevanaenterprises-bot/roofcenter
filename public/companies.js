// Companies page (platform owner only): every roofing company using the app, add one, pause or resume one.
// API: src/platform.js
function billBadge(c) {
  const d = s => (s ? new Date(s).toLocaleDateString() : '');
  const m = { comped: ['ok', 'Free'], active: ['ok', 'Paying'], trialing: ['soon', 'Trial' + (c.trial_ends_at ? ' to ' + d(c.trial_ends_at) : '')], past_due: ['overdue', 'Card failed'],
    none: ['retired', 'Not started'], canceled: ['overdue', 'Canceled'], unpaid: ['overdue', 'Unpaid'], incomplete: ['missing', 'Not finished'], incomplete_expired: ['missing', 'Not finished'] }[c.billing_status] || ['retired', c.billing_status];
  return badge(m[0], m[1]);
}
async function renderCompanies(app) {
  const list = await api('GET', '/api/platform/companies');
  const when = s => (s ? new Date(s).toLocaleDateString() : '—');
  app.innerHTML = `
  <div class="page-head"><div><h1>Companies</h1><div class="sub">Every roofing company using the app. Each one has its own data: jobs, customers, logins, photos and books. No company can see another's.</div></div></div>
  <div class="card"><div class="table-wrap"><table>
    <tr><th>ID</th><th>Company</th><th>Contact</th><th class="r">Users</th><th class="r">Jobs</th><th class="r">Doors</th><th>Last active</th><th>Added</th><th>Billing</th><th>Status</th><th></th></tr>
    ${list.map(c => `<tr class="${c.status === 'active' ? '' : 'retired'}">
      <td>${c.id}</td><td><b>${esc(c.name)}</b>${c.owner ? ' <span class="muted">(you)</span>' : ''}</td>
      <td>${esc(c.contact || '')}${c.phone ? `<div class="muted">${esc(c.phone)}</div>` : ''}${c.email ? `<div class="muted">${esc(c.email)}</div>` : ''}</td>
      <td class="r">${c.users ?? '—'}</td><td class="r">${c.jobs ?? '—'}</td><td class="r">${c.doors ?? '—'}</td>
      <td>${when(c.last_activity)}</td><td>${when(c.created_at)}</td>
      <td>${billBadge(c)}${c.owner ? '' : `<div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
        ${['trialing', 'active', 'past_due', 'comped'].includes(c.billing_status) ? '' : `<button class="small" data-link="${c.id}" data-name="${esc(c.name)}">Payment link</button>`}
        <button class="small" data-comp="${c.id}" data-on="${c.billing_status === 'comped' ? '0' : '1'}">${c.billing_status === 'comped' ? 'Charge them' : 'Make free'}</button></div>`}</td>
      <td>${c.status === 'active' ? badge('ok', 'Active') : badge('retired', 'Paused')}</td>
      <td class="r">${c.owner ? '' : `<button class="small ${c.status === 'active' ? 'danger' : ''}" data-status="${c.id}" data-to="${c.status === 'active' ? 'suspended' : 'active'}" data-name="${esc(c.name)}">${c.status === 'active' ? 'Pause' : 'Resume'}</button>`}</td></tr>`).join('')}
  </table></div></div>
  <div class="card"><h2>Add a company</h2>
    <p class="muted">Creates their own empty workspace and their first admin login. Send them the username and password; they add the rest of their people on their Users page. They can't use it until they start their subscription (the 30-day trial, card up front) under Admin → Billing — or send them a <b>Payment link</b> from the list above, or <b>Make free</b>. Roofers can also sign themselves up at <b>${esc(location.origin)}/signup</b>.</p>
    <form id="cf"><div class="row">
      <div><label>Company name *<input name="name" required placeholder="e.g. Acme Roofing"></label></div>
      <div><label>Contact person<input name="admin_name" placeholder="Their admin's full name"></label></div>
    </div><div class="row">
      <div><label>Phone<input name="phone" type="tel"></label></div>
      <div><label>Email<input name="email" type="email"></label></div>
    </div><div class="row">
      <div><label>Username for their admin *<input name="username" required autocapitalize="none" placeholder="e.g. john.acmeroofing"></label><div class="help">Usernames are shared by every company, so add something of theirs to make it unique.</div></div>
      <div><label>Temporary password *<input name="password" required minlength="8"></label><div class="help">At least 8 characters. They can change it after logging in.</div></div>
    </div><button class="primary">Add company</button></form>
  </div>`;
  document.getElementById('cf').onsubmit = async e => {
    e.preventDefault();
    try {
      const f = formData(e.target);
      await api('POST', '/api/platform/companies', f);
      toast(`${f.name} added. Their login: ${f.username}`);
      renderCompanies(app);
    } catch (err) { fail(err); }
  };
  app.querySelectorAll('[data-link]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      const r = await api('POST', `/api/platform/companies/${b.dataset.link}/payment-link`);
      try { await navigator.clipboard.writeText(r.url); toast(`Payment link for ${b.dataset.name} copied — send it to them (it works for 24 hours)`); }
      catch { prompt('Payment link — copy it and send it to them (it works for 24 hours):', r.url); }
    } catch (err) { fail(err); }
    b.disabled = false;
  });
  app.querySelectorAll('[data-comp]').forEach(b => b.onclick = async () => {
    try { await api('PUT', `/api/platform/companies/${b.dataset.comp}/billing`, { comped: b.dataset.on === '1' }); renderCompanies(app); } catch (err) { fail(err); }
  });
  app.querySelectorAll('[data-status]').forEach(b => b.onclick = async () => {
    const pausing = b.dataset.to === 'suspended';
    if (pausing && !confirm(`Pause ${b.dataset.name}? Their people can't log in until you resume it. Nothing is deleted.`)) return;
    try { await api('PUT', '/api/platform/companies/' + b.dataset.status, { status: b.dataset.to }); toast(pausing ? 'Paused' : 'Resumed'); renderCompanies(app); } catch (err) { fail(err); }
  });
}
