// Accounting — the company's books (admins only). Overview, Journal, Accounts (+ register), Reports, Setup.
// Uses helpers from app.js (api, esc, toast, fail, money, fmtDate, fmtStamp, formData, $app) and integrations.js (modal).

const AC = { accounts: null, types: null, journal: { from: '', to: '', source: '', q: '' }, report: 'pl', rFrom: '', rTo: '', asOf: '', regFrom: '', regTo: '' };
const acMoney = x => x === null || x === undefined || x === '' ? '' : money(x, true);
const acSigned = x => `<span class="${x < 0 ? 'neg' : ''}">${money(x, true)}</span>`;
const AC_TABS = [['', 'Overview'], ['expenses', 'Office expenses'], ['journal', 'Journal'], ['accounts', 'Accounts'], ['reports', 'Reports'], ['setup', 'Setup']];

async function renderAccounting(h) {
  const parts = h.split('/').filter(Boolean); // ['accounting', tab, id]
  const tab = parts[1] || '', id = Number(parts[2]) || null;
  const ov = tab === '' || tab === 'setup' || tab === 'expenses' ? await api('GET', '/api/acct/overview') : null;
  if (ov && !ov.setup) return renderAcctStart(ov);
  const head = sub => `<div class="page-head"><div><h1>Accounting</h1><div class="sub">${sub}</div></div></div>
    <div class="seg acct-tabs">${AC_TABS.map(([k, l]) => `<a class="${tab === k ? 'on' : ''}" href="#/accounting${k ? '/' + k : ''}">${l}</a>`).join('')}</div>`;
  if (tab === '') return renderAcctOverview(ov, head);
  if (tab === 'expenses') return renderAcctExpenses(head);
  if (tab === 'journal') return renderAcctJournal(head);
  if (tab === 'accounts' && id) return renderAcctRegister(id, head);
  if (tab === 'accounts') return renderAcctAccounts(head);
  if (tab === 'reports') return renderAcctReports(head);
  if (tab === 'setup') return renderAcctSetup(ov, head);
  location.hash = '#/accounting';
}

async function acctAccounts(force) {
  if (force || !AC.accounts) { const r = await api('GET', '/api/acct/accounts'); AC.accounts = r.accounts; AC.types = r.types; }
  return AC.accounts;
}
// <select> of accounts grouped by type; active ones only, plus the one already chosen
function acctSelect(name, selected, { types, blank = 'Pick an account…', attrs = '' } = {}) {
  const list = AC.accounts.filter(a => (a.active || a.id === selected) && (!types || types.includes(a.type)));
  const groups = Object.entries(AC.types).filter(([t]) => list.some(a => a.type === t));
  return `<select name="${name}" ${attrs}><option value="">${esc(blank)}</option>${groups.map(([t, label]) => `<optgroup label="${esc(label)}">${list.filter(a => a.type === t)
    .map(a => `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.code)} · ${esc(a.name)}${a.active ? '' : ' (off)'}</option>`).join('')}</optgroup>`).join('')}</select>`;
}

// ---------- first run ----------
function renderAcctStart(ov) {
  const yr = ov.today.slice(0, 4);
  $app.innerHTML = `<div class="page-head"><div><h1>Accounting</h1><div class="sub">The company's books, kept right here in Roof Center.</div></div></div>
  <div class="card" style="max-width:720px">
    <h2>Start the books</h2>
    <p>Roof Center already records a lot of the money: fleet expenses and receipts, job costs, rental payments from insurance, and cars bought and sold. Once the books are started, all of that is posted to a proper double-entry ledger automatically, and you can add anything else as a journal entry.</p>
    <ul class="muted" style="margin-top:0">
      <li>A starting chart of accounts for a dent shop with a rental fleet is set up for you. Rename, add or turn off accounts any time.</li>
      <li>Everything from the start date on is posted. Bank balances, loans and other balances from before that go in <b>Opening balances</b>.</li>
      <li><b>Office expenses</b> (rent, utilities, phone, supplies for the DC office) and their receipts are entered under Accounting → Office expenses once the books are started.</li>
      <li>Checks received on jobs (the <b>Checks received</b> card on each job) are posted as repair income on the date received.</li>
    </ul>
    <form id="ac-start"><div class="row"><div><label>Books start on<input type="date" name="start_date" value="${yr}-01-01" required></label>
      <div class="help">Usually January 1. It can be changed until a period is closed.</div></div></div>
      <div class="actions"><button class="primary">Start the books</button></div></form>
  </div>`;
  document.getElementById('ac-start').onsubmit = async e => {
    e.preventDefault();
    try { const r = await api('POST', '/api/acct/setup', formData(e.target)); toast(`Books started · ${r.sync.added} entries posted automatically`); AC.accounts = null; location.hash = '#/accounting/setup'; route(); }
    catch (err) { fail(err); }
  };
}

// ---------- overview ----------
function attentionCard(list) {
  if (!list.length) return '';
  return `<div class="card acct-attn"><h2>Needs attention · ${list.length}</h2>
    <p class="help" style="margin-top:-6px">These changed in the app after the books were closed for that period, so the books weren't touched. Either reopen the period under Setup so they post, or add a correcting journal entry dated after the close and click <b>Handled</b>.</p>
    <div class="table-wrap"><table><tr><th>Date</th><th>What</th><th>Why</th><th></th></tr>
    ${list.map((a, i) => `<tr><td>${fmtDate(a.date)}</td><td>${a.link ? `<a href="${a.link}">${esc(a.memo || a.source_label)}</a>` : esc(a.memo || a.source_label)}<div class="help">${esc(a.source_label)}</div></td><td>${esc(a.why)}</td>
      <td class="r"><button class="small" data-dismiss="${i}">Handled</button></td></tr>`).join('')}</table></div></div>`;
}
function bindAttention(list, rerender) {
  $app.querySelectorAll('[data-dismiss]').forEach(b => b.onclick = async () => {
    const a = list[Number(b.dataset.dismiss)];
    const note = prompt('How was it handled? (optional, kept in the activity log)', ''); if (note === null) return;
    try { await api('POST', '/api/acct/attention/dismiss', { source: a.source, source_id: a.source_id, hash: a.hash, note }); toast('Marked as handled'); rerender(); } catch (err) { fail(err); }
  });
}
function renderAcctOverview(ov, head) {
  const yr = ov.year_from.slice(0, 4), max = Math.max(1, ...ov.months.map(m => Math.max(m.income, m.costs)));
  const mName = m => new Date(m + '-15').toLocaleDateString('en-US', { month: 'short' });
  const auto = ['job_payment', 'fleet_expense', 'job_cost', 'rental_income', 'vehicle_purchase', 'vehicle_sale'];
  $app.innerHTML = head(`Books started ${fmtDate(ov.start_date)}${ov.closed_through ? ` · closed through ${fmtDate(ov.closed_through)}` : ''}`) + `
  ${!ov.opening_done ? `<div class="card acct-note"><b>Next step:</b> enter what the bank accounts, loans and other balances were on ${fmtDate(ov.start_date)} under <a href="#/accounting/setup">Setup → Opening balances</a>, so the balances here match the bank.</div>` : ''}
  ${attentionCard(ov.sync.attention)}
  <div class="grid tiles">
    ${ov.bank.filter(b => b.balance || b.code === '1000').map(b => `<a class="tile acct-tile" href="#/accounting/accounts/${b.id}"><div class="label">${esc(b.name)}</div><div class="value ${b.balance < 0 ? 'neg' : ''}">${money(b.balance, true)}</div><div class="hint">per the books today</div></a>`).join('')}
    <div class="tile"><div class="label">Income ${yr}</div><div class="value">${money(ov.income)}</div><div class="hint">since ${fmtDate(ov.year_from)}</div></div>
    <div class="tile"><div class="label">Costs ${yr}</div><div class="value">${money(ov.costs)}</div><div class="hint">${money(ov.cost_of_jobs)} jobs · ${money(ov.expenses)} expenses</div></div>
    <div class="tile"><div class="label">Net ${yr}</div><div class="value ${ov.net < 0 ? 'neg' : 'pos'}">${money(ov.net)}</div><div class="hint">income − costs</div></div>
  </div>
  <div class="grid two">
    <div class="card"><h2>Month by month</h2>
      ${ov.months.length ? `<table class="acct-months"><tr><th>Month</th><th></th><th class="r">Income</th><th class="r">Costs</th><th class="r">Net</th></tr>
      ${ov.months.map(m => `<tr><td>${mName(m.month)}</td><td style="width:40%"><div class="acct-bar in" style="width:${Math.max(0, m.income / max * 100).toFixed(1)}%"></div><div class="acct-bar out" style="width:${Math.max(0, m.costs / max * 100).toFixed(1)}%"></div></td>
        <td class="r num">${money(m.income)}</td><td class="r num">${money(m.costs)}</td><td class="r num"><span class="${m.net < 0 ? 'neg' : ''}">${money(m.net)}</span></td></tr>`).join('')}</table>
      <div class="help"><span class="acct-key in"></span> income <span class="acct-key out"></span> costs</div>` : '<p class="muted">Nothing posted this year yet.</p>'}
    </div>
    <div class="card"><h2>Posted automatically</h2>
      <p class="help" style="margin-top:-6px">Kept in step with the rest of Roof Center. Fix an amount where it was entered (a car's expense, a job cost or check on the job, the Customers sheet) and the books follow.</p>
      <table>${auto.map(k => `<tr><td>${esc(ov.sources[k])}</td><td class="r"><a href="#/accounting/journal" data-src="${k}">${ov.counts[k] || 0} entr${ov.counts[k] === 1 ? 'y' : 'ies'}</a></td></tr>`).join('')}
        <tr><td>Journal entries (entered by hand)</td><td class="r"><a href="#/accounting/journal" data-src="manual">${ov.counts.manual || 0} entr${ov.counts.manual === 1 ? 'y' : 'ies'}</a></td></tr></table>
      <div class="actions" style="margin-top:12px"><button class="primary" id="ac-new">＋ Journal entry</button><a class="btn" href="#/accounting/reports">Reports</a></div>
    </div>
  </div>`;
  $app.querySelectorAll('[data-src]').forEach(a => a.onclick = () => { AC.journal = { from: '', to: '', source: a.dataset.src, q: '' }; });
  document.getElementById('ac-new').onclick = async () => { await acctAccounts(); entryForm(null, () => route()); };
  bindAttention(ov.sync.attention, () => route());
}

// ---------- journal ----------
async function renderAcctJournal(head) {
  await acctAccounts(true);
  const J = AC.journal;
  const q = new URLSearchParams(Object.entries({ from: J.from, to: J.to, source: J.source, q: J.q }).filter(([, v]) => v));
  const r = await api('GET', '/api/acct/entries?' + q);
  $app.innerHTML = head('Every entry in the books. Automatic entries open the record they came from; journal entries can be edited until their period is closed.') + `
  <div class="card">
    <form class="toolbar" id="jf">
      <input type="date" name="from" value="${esc(J.from)}" title="From" style="width:auto;margin:0"><span class="muted">to</span><input type="date" name="to" value="${esc(J.to)}" title="To" style="width:auto;margin:0">
      <select name="source" style="width:auto;margin:0"><option value="">All entries</option>${Object.entries(r.sources).map(([k, l]) => `<option value="${k}" ${J.source === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <input name="q" value="${esc(J.q)}" placeholder="Search memo, ref or amount" style="width:220px;margin:0">
      <button class="small">Filter</button>${J.from || J.to || J.source || J.q ? '<button type="button" class="link small" id="jclear">Clear</button>' : ''}
      <button type="button" class="primary" id="jnew" style="margin-left:auto">＋ Journal entry</button>
    </form>
    ${r.entries.length ? `<div class="table-wrap"><table class="acct-journal"><tr><th>Date</th><th>Entry</th><th>Account</th><th class="r">Debit</th><th class="r">Credit</th><th></th></tr>
      ${r.entries.map(e => e.lines.map((l, i) => `<tr class="${i === 0 ? 'first' : ''}">
        ${i === 0 ? `<td rowspan="${e.lines.length}" class="nowrap">${fmtDate(e.date)}${e.closed ? ' <span title="In a closed period">🔒</span>' : ''}</td>
          <td rowspan="${e.lines.length}"><b>${esc(e.memo || e.source_label)}</b>${e.ref && !String(e.memo || '').includes(e.ref) ? ` <span class="muted">#${esc(e.ref)}</span>` : ''}<div class="help">${esc(e.source_label)}${e.created_by && e.source === 'manual' ? ' · ' + esc(e.created_by) : ''}</div></td>` : ''}
        <td class="acct ${l.credit ? 'cr' : ''}"><a href="#/accounting/accounts/${l.account_id}">${esc(l.code)} · ${esc(l.account)}</a>${l.memo && l.memo !== e.memo ? `<div class="help">${esc(l.memo)}</div>` : ''}</td>
        <td class="r num">${l.debit ? acMoney(l.debit) : ''}</td><td class="r num">${l.credit ? acMoney(l.credit) : ''}</td>
        ${i === 0 ? `<td rowspan="${e.lines.length}" class="r nowrap">${e.editable ? `<button class="link small" data-edit="${e.id}">Edit</button>` : e.link ? `<a class="small" href="${e.link}">Open</a>` : ''}</td>` : ''}
      </tr>`).join('')).join('')}</table></div>
      ${r.more ? '<p class="help">Showing the newest 200. Narrow the dates to see older entries.</p>' : ''}` : '<p class="muted">No entries match.</p>'}
  </div>`;
  const f = document.getElementById('jf');
  f.onsubmit = e => { e.preventDefault(); AC.journal = formData(f); renderAcctJournal(head).catch(fail); };
  const clr = document.getElementById('jclear'); if (clr) clr.onclick = () => { AC.journal = { from: '', to: '', source: '', q: '' }; renderAcctJournal(head).catch(fail); };
  document.getElementById('jnew').onclick = () => entryForm(null, () => renderAcctJournal(head).catch(fail));
  $app.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => entryForm(r.entries.find(e => e.id === Number(b.dataset.edit)), () => renderAcctJournal(head).catch(fail)));
}

// New / edit journal entry
function entryForm(e, after) {
  const lines = e ? e.lines.map(l => ({ ...l })) : [{}, {}];
  const m = modal(`<h2>${e ? 'Edit journal entry' : 'New journal entry'}</h2>
    <form id="ef">
      <div class="row"><div><label>Date<input type="date" name="date" value="${esc(e?.date || META.today)}" required></label></div>
        <div style="flex:2"><label>Description<input name="memo" value="${esc(e?.memo || '')}" placeholder='e.g. "State Farm check · job 5790"' required></label></div>
        <div><label>Ref / check #<input name="ref" value="${esc(e?.ref || '')}"></label></div></div>
      <div class="table-wrap"><table class="acct-lines"><thead><tr><th>Account</th><th>Line note</th><th class="r">Debit</th><th class="r">Credit</th><th></th></tr></thead><tbody></tbody>
        <tfoot><tr><td><button type="button" class="link small" id="ef-add">＋ Add a line</button></td><td class="r muted">Totals</td><td class="r num" id="ef-dr"></td><td class="r num" id="ef-cr"></td><td></td></tr>
        <tr><td colspan="5" class="r" id="ef-diff"></td></tr></tfoot></table></div>
      <p class="help">Debits on the left, credits on the right; they must be equal. Money in to the bank is a <b>debit</b> to the bank account; income is a <b>credit</b>. Example — an insurance check: Debit 1000 Business checking, Credit 4000 Repair income – insurance.</p>
      <div class="actions"><button class="primary">${e ? 'Save changes' : 'Save entry'}</button>${e ? '<button type="button" class="danger" id="ef-del" style="margin-left:auto">Delete entry</button>' : ''}</div>
    </form>`, true);
  const f = m.el.querySelector('#ef'), body = f.querySelector('tbody');
  const cents = v => { const s = String(v || '').replace(/[$,\s]/g, ''); const n = Number(s); return s && isFinite(n) ? Math.round(n * 100) : 0; };
  const draw = () => {
    body.innerHTML = lines.map((l, i) => `<tr data-i="${i}"><td style="min-width:240px">${acctSelect('account_id', l.account_id || null)}</td>
      <td><input name="memo" value="${esc(l.memo || '')}"></td>
      <td><input name="debit" class="r" inputmode="decimal" value="${l.debit ? Number(l.debit).toFixed(2) : ''}" style="width:110px"></td>
      <td><input name="credit" class="r" inputmode="decimal" value="${l.credit ? Number(l.credit).toFixed(2) : ''}" style="width:110px"></td>
      <td>${lines.length > 2 ? `<button type="button" class="link danger small" data-rm="${i}" title="Remove line">✕</button>` : ''}</td></tr>`).join('');
    body.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { read(); lines.splice(Number(b.dataset.rm), 1); draw(); });
    total();
  };
  const read = () => body.querySelectorAll('tr').forEach(tr => { const l = lines[Number(tr.dataset.i)]; l.account_id = Number(tr.querySelector('[name=account_id]').value) || null; l.memo = tr.querySelector('[name=memo]').value; l.debit = tr.querySelector('[name=debit]').value; l.credit = tr.querySelector('[name=credit]').value; });
  const total = () => {
    read();
    const dr = lines.reduce((t, l) => t + cents(l.debit), 0), cr = lines.reduce((t, l) => t + cents(l.credit), 0);
    f.querySelector('#ef-dr').textContent = money(dr / 100, true); f.querySelector('#ef-cr').textContent = money(cr / 100, true);
    const d = f.querySelector('#ef-diff');
    d.innerHTML = dr === cr ? (dr ? '<span class="pos">✓ Balanced</span>' : '') : `<span class="neg">Off by ${money(Math.abs(dr - cr) / 100, true)}</span>`;
  };
  body.addEventListener('input', ev => {
    const tr = ev.target.closest('tr'); if (!tr) return;
    // typing a debit clears that line's credit and the other way round
    if (ev.target.name === 'debit' && ev.target.value) tr.querySelector('[name=credit]').value = '';
    if (ev.target.name === 'credit' && ev.target.value) tr.querySelector('[name=debit]').value = '';
    total();
  });
  body.addEventListener('change', total);
  // fill the last line with whatever balances the entry
  body.addEventListener('focusin', ev => {
    const tr = ev.target.closest('tr'); if (!tr || !['debit', 'credit'].includes(ev.target.name)) return;
    read();
    const l = lines[Number(tr.dataset.i)];
    if (cents(l.debit) || cents(l.credit)) return;
    const others = lines.filter(x => x !== l), diff = others.reduce((t, x) => t + cents(x.debit) - cents(x.credit), 0);
    if (ev.target.name === 'credit' && diff > 0) { ev.target.value = (diff / 100).toFixed(2); total(); ev.target.select(); }
    if (ev.target.name === 'debit' && diff < 0) { ev.target.value = (-diff / 100).toFixed(2); total(); ev.target.select(); }
  });
  f.querySelector('#ef-add').onclick = () => { read(); lines.push({}); draw(); };
  f.onsubmit = async ev => {
    ev.preventDefault(); read();
    const data = { date: f.date.value, memo: f.memo.value, ref: f.ref.value, lines: lines.filter(l => l.account_id || l.debit || l.credit) };
    try { if (e) await api('PUT', '/api/acct/entries/' + e.id, data); else await api('POST', '/api/acct/entries', data); m.close(); toast(e ? 'Entry updated' : 'Entry saved'); after(); }
    catch (err) { fail(err); }
  };
  const del = f.querySelector('#ef-del');
  if (del) del.onclick = async () => { if (!confirm('Delete this journal entry? It is kept in the activity log.')) return; try { await api('DELETE', '/api/acct/entries/' + e.id); m.close(); toast('Entry deleted'); after(); } catch (err) { fail(err); } };
  draw();
}

// ---------- chart of accounts ----------
async function renderAcctAccounts(head) {
  const list = await acctAccounts(true);
  const show = AC.showOff ? list : list.filter(a => a.active || a.balance);
  $app.innerHTML = head('The chart of accounts with today\'s balances. Click an account to see every entry in it.') + `
  <div class="card"><div class="toolbar">
    <label style="margin:0;display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" id="ac-off" ${AC.showOff ? 'checked' : ''} style="width:auto;margin:0"> Show accounts that are turned off</label>
    <button class="primary" id="ac-add" style="margin-left:auto">＋ New account</button></div>
  ${Object.entries(AC.types).map(([t, label]) => { const rows = show.filter(a => a.type === t); if (!rows.length) return '';
    return `<h3 class="acct-type">${esc(label)}${t === 'cogs' ? ' <span class="help">(parts, sublet and other costs of doing the repairs)</span>' : ''}</h3>
    <table class="acct-coa">${rows.map(a => `<tr class="click ${a.active ? '' : 'retired'}" data-id="${a.id}"><td class="num" style="width:70px">${esc(a.code)}</td>
      <td>${esc(a.name)}${a.active ? '' : ' <span class="badge b-retired">Off</span>'}${a.description ? `<div class="help">${esc(a.description)}</div>` : ''}</td>
      <td class="r num" style="width:150px">${a.used ? acSigned(a.balance) : '<span class="muted">—</span>'}</td>
      <td class="r" style="width:60px"><button class="link small" data-edit="${a.id}">Edit</button></td></tr>`).join('')}</table>`; }).join('')}
  </div>`;
  document.getElementById('ac-off').onchange = e => { AC.showOff = e.target.checked; renderAcctAccounts(head).catch(fail); };
  document.getElementById('ac-add').onclick = () => accountForm(null, () => renderAcctAccounts(head).catch(fail));
  $app.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = ev => { if (ev.target.closest('[data-edit]')) return; location.hash = '#/accounting/accounts/' + tr.dataset.id; });
  $app.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => accountForm(list.find(a => a.id === Number(b.dataset.edit)), () => renderAcctAccounts(head).catch(fail)));
}
function accountForm(a, after) {
  const m = modal(`<h2>${a ? 'Edit account' : 'New account'}</h2>
    <form id="af"><div class="row"><div><label>Account number<input name="code" value="${esc(a?.code || '')}" required placeholder="e.g. 6215"></label></div>
      <div style="flex:2"><label>Name<input name="name" value="${esc(a?.name || '')}" required></label></div></div>
      <div class="row"><div><label>Type<select name="type" ${a?.used ? 'disabled' : ''}>${Object.entries(AC.types).map(([t, l]) => `<option value="${t}" ${a?.type === t ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        ${a?.used ? '<div class="help">Has entries, so the type is fixed.</div>' : '<div class="help">Assets 1000s · liabilities 2000s · equity 3000s · income 4000s · job costs 5000s · expenses 6000s</div>'}</div></div>
      <label>Note<input name="description" value="${esc(a?.description || '')}" placeholder="What goes in this account (optional)"></label>
      ${a ? `<label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" name="active" ${a.active ? 'checked' : ''} style="width:auto;margin:0"> Turned on (shows in account lists)</label>` : ''}
      <div class="actions"><button class="primary">Save</button>${a && !a.used ? '<button type="button" class="danger" id="af-del" style="margin-left:auto">Delete account</button>' : ''}</div></form>`);
  const f = m.el.querySelector('#af');
  f.onsubmit = async ev => {
    ev.preventDefault();
    const data = formData(f); if (a) { data.active = f.active.checked; if (a.used) data.type = a.type; }
    try { if (a) await api('PUT', '/api/acct/accounts/' + a.id, data); else await api('POST', '/api/acct/accounts', data); m.close(); toast('Account saved'); AC.accounts = null; after(); } catch (err) { fail(err); }
  };
  const del = m.el.querySelector('#af-del');
  if (del) del.onclick = async () => { if (!confirm(`Delete account ${a.code} ${a.name}?`)) return; try { await api('DELETE', '/api/acct/accounts/' + a.id); m.close(); toast('Account deleted'); AC.accounts = null; after(); } catch (err) { fail(err); } };
}

async function renderAcctRegister(id, head) {
  await acctAccounts();
  const q = new URLSearchParams(Object.entries({ from: AC.regFrom, to: AC.regTo }).filter(([, v]) => v));
  const r = await api('GET', `/api/acct/register/${id}?${q}`);
  const a = r.account;
  $app.innerHTML = head(`<a href="#/accounting/accounts">← Accounts</a>`) + `
  <div class="card">
    <div class="toolbar"><h2 style="margin:0;flex:1">${esc(a.code)} · ${esc(a.name)} <span class="muted" style="font-weight:400">${esc(a.type_label)}</span></h2>
      <form id="rf" class="toolbar" style="margin:0"><input type="date" name="from" value="${esc(AC.regFrom)}" style="width:auto;margin:0"><span class="muted">to</span><input type="date" name="to" value="${esc(AC.regTo)}" style="width:auto;margin:0"><button class="small">Show</button></form></div>
    ${r.lines.length || r.opening ? `<div class="table-wrap"><table><tr><th>Date</th><th>Description</th><th>Other side</th><th class="r">Debit</th><th class="r">Credit</th><th class="r">Balance</th></tr>
      ${r.from ? `<tr><td>${fmtDate(r.from)}</td><td colspan="4" class="muted">Balance before this date</td><td class="r num">${acSigned(r.opening)}</td></tr>` : ''}
      ${r.lines.map(l => `<tr><td class="nowrap">${fmtDate(l.date)}</td><td>${esc(l.memo || '')}${l.ref && !String(l.memo || '').includes(l.ref) ? ` <span class="muted">#${esc(l.ref)}</span>` : ''}<div class="help">${esc(l.source_label)}</div></td><td class="muted">${esc(l.other || '')}</td>
        <td class="r num">${l.debit ? acMoney(l.debit) : ''}</td><td class="r num">${l.credit ? acMoney(l.credit) : ''}</td><td class="r num">${acSigned(l.balance)}</td></tr>`).join('')}
      <tr class="acct-total"><td colspan="5">Balance ${fmtDate(r.to)}</td><td class="r num">${acSigned(r.closing)}</td></tr></table></div>`
      : '<p class="muted">No entries in this account yet.</p>'}
  </div>`;
  document.getElementById('rf').onsubmit = e => { e.preventDefault(); AC.regFrom = e.target.from.value; AC.regTo = e.target.to.value; renderAcctRegister(id, head).catch(fail); };
}

// ---------- reports ----------
async function renderAcctReports(head) {
  const t = META.today;
  if (!AC.rFrom) AC.rFrom = t.slice(0, 4) + '-01-01';
  if (!AC.rTo) AC.rTo = t;
  if (!AC.asOf) AC.asOf = t;
  const R = AC.report;
  const data = R === 'pl' ? await api('GET', `/api/acct/reports/pl?from=${AC.rFrom}&to=${AC.rTo}`)
    : R === 'bs' ? await api('GET', `/api/acct/reports/bs?as_of=${AC.asOf}`) : await api('GET', `/api/acct/reports/trial?as_of=${AC.asOf}`);
  const rowsOf = list => list.map(r => `<tr><td>${r.id ? `<a href="#/accounting/accounts/${r.id}">${esc(r.code)} · ${esc(r.name)}</a>` : esc(r.name)}</td><td class="r num">${acSigned(r.amount)}</td></tr>`).join('');
  const sect = (title, s, empty) => `<tr class="acct-sect"><td colspan="2">${title}</td></tr>${s.rows.length ? rowsOf(s.rows) : `<tr><td colspan="2" class="muted">${empty}</td></tr>`}<tr class="acct-total"><td>Total ${title.toLowerCase()}</td><td class="r num">${acSigned(s.total)}</td></tr>`;
  let body = '', title = '';
  if (R === 'pl') {
    title = `Profit &amp; loss · ${fmtDate(data.from)} – ${fmtDate(data.to)}`;
    body = `<table class="acct-report">${sect('Income', data.income, 'No income in this period')}${sect('Cost of jobs', data.cogs, 'No job costs')}
      <tr class="acct-grand"><td>Gross profit</td><td class="r num">${acSigned(data.gross_profit)}</td></tr>${sect('Expenses', data.expense, 'No expenses')}
      <tr class="acct-grand"><td>Net income</td><td class="r num">${acSigned(data.net_income)}</td></tr></table>`;
  } else if (R === 'bs') {
    title = `Balance sheet · ${fmtDate(data.as_of)}`;
    body = `<table class="acct-report">${sect('Assets', data.assets, 'No assets')}${sect('Liabilities', data.liabilities, 'No liabilities')}${sect('Equity', data.equity, 'No equity')}
      <tr class="acct-grand"><td>Total liabilities &amp; equity</td><td class="r num">${acSigned(data.liabilities_and_equity)}</td></tr></table>
      ${data.balanced ? '' : '<p class="neg">This doesn\'t balance — please tell whoever looks after Roof Center.</p>'}`;
  } else {
    title = `Trial balance · ${fmtDate(data.as_of)}`;
    body = `<table class="acct-report"><tr><th>Account</th><th class="r">Debit</th><th class="r">Credit</th></tr>
      ${data.rows.map(r => `<tr><td><a href="#/accounting/accounts/${r.id}">${esc(r.code)} · ${esc(r.name)}</a> <span class="help">${esc(r.type_label)}</span></td><td class="r num">${r.debit ? acMoney(r.debit) : ''}</td><td class="r num">${r.credit ? acMoney(r.credit) : ''}</td></tr>`).join('')}
      <tr class="acct-grand"><td>Totals ${data.balanced ? '<span class="pos">✓ balanced</span>' : '<span class="neg">✗ out of balance</span>'}</td><td class="r num">${acMoney(data.debit)}</td><td class="r num">${acMoney(data.credit)}</td></tr></table>`;
  }
  $app.innerHTML = head('Reports from the books. Print them, or download the general ledger for your CPA.') + `
  <div class="card">
    <div class="toolbar noprint">
      <div class="seg" id="rseg">${[['pl', 'Profit & loss'], ['bs', 'Balance sheet'], ['trial', 'Trial balance']].map(([k, l]) => `<button data-r="${k}" class="${R === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <form id="rdates" class="toolbar" style="margin:0">${R === 'pl'
        ? `<input type="date" name="from" value="${AC.rFrom}" style="width:auto;margin:0"><span class="muted">to</span><input type="date" name="to" value="${AC.rTo}" style="width:auto;margin:0">
           <select id="rquick" style="width:auto;margin:0"><option value="">Quick pick…</option><option value="ytd">This year</option><option value="month">This month</option><option value="lastmonth">Last month</option><option value="lastyear">Last year</option></select>`
        : `<span class="muted">As of</span><input type="date" name="as_of" value="${AC.asOf}" style="width:auto;margin:0">`}<button class="small">Show</button></form>
      <span style="margin-left:auto" class="actions"><button class="small" id="rprint">🖨 Print</button><a class="btn small" href="/api/acct/export?from=${R === 'pl' ? AC.rFrom : ''}&to=${R === 'pl' ? AC.rTo : AC.asOf}">⬇ General ledger (CSV)</a></span>
    </div>
    <div class="acct-print"><h2 class="acct-rtitle">The Roof Center · ${title}</h2>${body}<p class="help">Cash basis: money is counted when it's paid or received. Printed ${fmtStamp(new Date().toISOString())}.</p></div>
  </div>`;
  document.querySelectorAll('#rseg button').forEach(b => b.onclick = () => { AC.report = b.dataset.r; renderAcctReports(head).catch(fail); });
  document.getElementById('rdates').onsubmit = e => { e.preventDefault(); const d = formData(e.target); if (R === 'pl') { AC.rFrom = d.from; AC.rTo = d.to; } else AC.asOf = d.as_of; renderAcctReports(head).catch(fail); };
  const qp = document.getElementById('rquick');
  if (qp) qp.onchange = () => {
    const y = Number(t.slice(0, 4)), mo = Number(t.slice(5, 7)), iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
    const pick = { ytd: [iso(y, 1, 1), t], month: [iso(y, mo, 1), t], lastmonth: [iso(y, mo - 1, 1), iso(y, mo, 0)], lastyear: [iso(y - 1, 1, 1), iso(y - 1, 12, 31)] }[qp.value];
    if (pick) { [AC.rFrom, AC.rTo] = pick; renderAcctReports(head).catch(fail); }
  };
  document.getElementById('rprint').onclick = () => window.print();
}

// ---------- setup ----------
async function renderAcctSetup(ov, head) {
  await acctAccounts(true);
  const [op, map, bk] = await Promise.all([api('GET', '/api/acct/opening'), api('GET', '/api/acct/mapping'), api('GET', '/api/admin/backup/status')]);
  const groups = [...new Set(map.map(r => r.group))];
  const opTypes = { asset: 'Assets — what the business has', liability: 'Liabilities — what it owes', equity: 'Equity' };
  $app.innerHTML = head('How the books are set up.') + `
  <div class="card" id="op-card"><h2>Opening balances</h2>
    <p class="help" style="margin-top:-6px">What each account held at the end of ${fmtDate(op.as_of)}, the day before the books start: bank balances from the statement, money owed to you and by you, what the fleet cars cost, loan balances. Leave blank what doesn't apply. Whatever doesn't add up goes to <b>Opening balance equity</b> — your CPA can tidy that up.</p>
    ${op.closed ? '<p class="muted">🔒 These are in a closed period.</p>' : ''}
    <form id="opf">${Object.entries(opTypes).map(([t, l]) => `<h3 class="acct-type">${l}</h3><table>${op.accounts.filter(a => a.type === t && !a.is_equity_offset).map(a => `<tr><td>${esc(a.code)} · ${esc(a.name)}${a.description ? `<div class="help">${esc(a.description)}</div>` : ''}</td>
      <td class="r" style="width:170px"><input name="${a.id}" class="r" inputmode="decimal" value="${a.amount !== null ? a.amount.toFixed(2) : ''}" placeholder="0.00" ${op.closed ? 'disabled' : ''}></td></tr>`).join('')}</table>`).join('')}
      <p class="help">Enter amounts as positive numbers. Use a minus sign only for something that reduces its group, like accumulated depreciation or owner draws.${op.saved_by ? ` Last saved by ${esc(op.saved_by)} ${fmtStamp(op.saved_at)}.` : ''}</p>
      ${op.closed ? '' : '<div class="actions"><button class="primary">Save opening balances</button></div>'}</form></div>

  <div class="card"><h2>Where automatic entries go</h2>
    <p class="help" style="margin-top:-6px">Which account each kind of money lands in. Changing one re-posts everything that isn't in a closed period.</p>
    <form id="mapf">${groups.map(g => `<h3 class="acct-type">${esc(g)}</h3><table>${map.filter(r => r.group === g).map(r => `<tr><td>${esc(r.label)}</td><td style="width:340px">${acctSelect(r.key, r.account_id, { blank: '—' })}</td></tr>`).join('')}</table>`).join('')}
      <div class="actions" style="margin-top:12px"><button class="primary">Save</button></div></form></div>

  <div class="grid two">
    <div class="card"><h2>Books start</h2>
      <form id="sdf"><label>Start date<input type="date" name="start_date" value="${ov.start_date}" ${ov.closed_through ? 'disabled' : ''}></label>
      <div class="help">${ov.closed_through ? 'Fixed now that a period has been closed.' : 'Moving it re-posts the automatic entries from the new date.'}</div>
      ${ov.closed_through ? '' : '<div class="actions" style="margin-top:10px"><button>Change start date</button></div>'}</form></div>
    <div class="card"><h2>Close the books</h2>
      <p class="help" style="margin-top:-6px">Once a month or year is done (and checked with the bank), close it. Nothing on or before that date can then be added, changed or deleted — including by edits elsewhere in Roof Center, which show up under <b>Needs attention</b> instead.</p>
      <form id="clf"><label>Closed through<input type="date" name="closed_through" value="${ov.closed_through || ''}" max="${META.today}"></label>
        <div class="actions" style="margin-top:10px"><button class="primary">Save</button>${ov.closed_through ? '<button type="button" id="cl-open">Reopen all</button>' : ''}</div></form></div>
  </div>

  <div class="card"><h2>Backups</h2>
    <p class="help" style="margin-top:-6px">A copy of the whole Roof Center database is saved automatically once a day (the last ${bk.keep} days are kept${bk.last ? `; latest ${fmtDate(bk.last)}` : ''}). Those copies sit on the same server disk, so also <b>download a backup</b> now and then — e.g. at each month end — and keep it somewhere safe like Google Drive. It contains everything, including customer details, so treat it like the books themselves.</p>
    <a class="btn" href="/api/admin/backup">⬇ Download a backup</a></div>

  <details class="card" id="ac-log"><summary><b>Activity log</b> <span class="muted">— every change to the books, who made it and when</span></summary><div class="muted">Loading…</div></details>`;

  document.getElementById('opf').onsubmit = async e => {
    e.preventDefault();
    try { const r = await api('PUT', '/api/acct/opening', { amounts: formData(e.target) }); toast(r.offset ? `Saved · ${money(Math.abs(r.offset), true)} offset to opening balance equity` : 'Opening balances saved'); renderAcctSetup(await api('GET', '/api/acct/overview'), head); } catch (err) { fail(err); }
  };
  document.getElementById('mapf').onsubmit = async e => {
    e.preventDefault();
    try { const r = await api('PUT', '/api/acct/mapping', formData(e.target)); toast(r.changed ? `Saved · ${r.sync.updated} entries re-posted` : 'No changes'); } catch (err) { fail(err); }
  };
  document.getElementById('sdf').onsubmit = async e => {
    e.preventDefault();
    if (!confirm('Change the start date? Automatic entries before the new date are removed and any after it are added.')) return;
    try { await api('POST', '/api/acct/setup', formData(e.target)); toast('Start date changed'); route(); } catch (err) { fail(err); }
  };
  const close = async (d, reopen) => { try { await api('PUT', '/api/acct/close', { closed_through: d || null, reopen }); toast(d ? `Books closed through ${fmtDate(d)}` : 'Books reopened'); route(); } catch (err) { fail(err); } };
  document.getElementById('clf').onsubmit = e => {
    e.preventDefault(); const d = e.target.closed_through.value;
    const reopening = ov.closed_through && (!d || d < ov.closed_through);
    if (reopening && !confirm(`This reopens ${d ? 'everything after ' + fmtDate(d) : 'all periods'}. Only do this if your CPA hasn't already used those numbers. Continue?`)) return;
    if (!reopening && d && !confirm(`Close the books through ${fmtDate(d)}? Entries on or before that date will be locked.`)) return;
    close(d, reopening);
  };
  const ro = document.getElementById('cl-open');
  if (ro) ro.onclick = () => { if (confirm('Reopen all periods? Only do this if your CPA hasn\'t already used those numbers.')) close(null, true); };
  document.getElementById('ac-log').addEventListener('toggle', async e => {
    if (!e.target.open) return;
    const rows = await api('GET', '/api/acct/log');
    e.target.querySelector('div').outerHTML = rows.length ? `<div class="table-wrap"><table>${rows.map(r => `<tr><td class="muted nowrap">${fmtStamp(r.at)}</td><td><b>${esc(r.by_name || '')}</b></td><td>${esc(r.action.replace(/_/g, ' '))}</td><td>${esc(r.detail || '')}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nothing yet.</p>';
  }, { once: true });
}

// ---------- office expenses (rent, utilities, phone, supplies … — what used to go in the OFFICE EXPENSES folder) ----------
async function renderAcctExpenses(head) {
  await acctAccounts();
  if (!AC.oxMonth) AC.oxMonth = META.today.slice(0, 7);
  const [y, m] = AC.oxMonth === 'all' ? [0, 0] : AC.oxMonth.split('-').map(Number);
  const q = AC.oxMonth === 'all' ? '' : `?from=${AC.oxMonth}-01&to=${new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)}`;
  const d = await api('GET', '/api/acct/office-expenses' + q);
  const total = d.rows.reduce((t, r) => t + r.amount, 0);
  const byAcct = Object.entries(d.rows.reduce((o, r) => ((o[r.account] = (o[r.account] || 0) + r.amount), o), {})).sort((a, b) => b[1] - a[1]);
  const months = Array.from({ length: 24 }, (_, i) => { const x = new Date(Date.UTC(Number(META.today.slice(0, 4)), Number(META.today.slice(5, 7)) - 1 - i, 1)); return x.toISOString().slice(0, 7); });
  const office = AC.accounts.find(a => a.code === '6250');
  // what it was for: expense accounts, without the Fleet ones (those are logged on the car)
  const forSelect = acctSelect('account_id', office?.id, { types: ['expense'], blank: 'What was it for?', attrs: 'required' })
    .replace(/<option value="\d+"[^>]*>\d+ · Fleet –[^<]*<\/option>/g, '');
  $app.innerHTML = `${head('Rent, utilities, phone, supplies and other office costs, each with its receipt. Every one is posted to the books automatically.')}
  <div class="grid two" style="align-items:start">
    <div class="card">
      <h2>Add an office expense</h2>
      <form id="ox-form">
        <div class="row"><div><label>Date<input type="date" name="date" value="${META.today}" required></label></div>
          <div><label>Amount ($) *<input name="amount" inputmode="decimal" required placeholder="0.00"></label></div></div>
        <div class="row"><div><label>For${forSelect}</label></div></div>
        <div class="row"><div><label>Vendor<input name="vendor" placeholder="e.g. APS, Cox, Staples"></label></div>
          <div><label>Paid from${acctSelect('paid_from_id', d.default_paid_from, { types: ['asset', 'liability'], blank: 'Default account' })}</label></div></div>
        <div class="row"><div><label>Note<input name="note" placeholder="Optional"></label></div></div>
        <div class="row"><div>${receiptInput()}</div></div>
        <div class="actions"><button class="primary">Save expense</button></div>
      </form>
      <div class="help">Car costs (fuel, repairs, registration) go on the car: <a href="#/file/fleet">Upload → Rental car</a>.</div>
    </div>
    <div class="card">
      <h2>${AC.oxMonth === 'all' ? 'All dates' : new Date(AC.oxMonth + '-15').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })} · ${money(total, true)}</h2>
      ${byAcct.length ? byAcct.map(([a, amt]) => `<div class="toolbar" style="margin:0 0 4px"><span style="flex:1">${esc(a)}</span><b class="num">${money(amt, true)}</b></div>`).join('') : '<p class="muted">No office expenses for this period.</p>'}
    </div>
  </div>
  <div class="card">
    <div class="toolbar">
      <select id="ox-month" style="width:auto;margin:0"><option value="all" ${AC.oxMonth === 'all' ? 'selected' : ''}>All dates</option>${months.map(mm => `<option value="${mm}" ${AC.oxMonth === mm ? 'selected' : ''}>${new Date(mm + '-15').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</option>`).join('')}</select>
      <b style="margin-left:auto">${d.rows.length} · ${money(total, true)}</b>
    </div>
    ${d.rows.length ? `<div class="table-wrap"><table><tr><th>Date</th><th>For</th><th>Vendor</th><th>Note</th><th>Paid from</th><th class="r">Amount</th><th>Receipt</th><th>Added by</th><th></th></tr>
      ${d.rows.map(r => `<tr><td>${fmtDate(r.date)}</td><td>${esc(r.account)}</td><td>${esc(r.vendor || '')}</td><td>${esc(r.note || '')}</td><td class="muted">${esc(r.paid_from)}</td>
        <td class="r num">${money(r.amount, true)}</td>
        <td>${receiptLinks(r.receipts) || `<label class="link small" style="cursor:pointer">＋ attach<input type="file" hidden accept="image/*,application/pdf" multiple data-oxattach="${r.id}"></label>`}</td>
        <td class="muted">${esc(r.by || '')}</td><td class="r">${r.closed ? '<span class="muted" title="The books are closed for this date">🔒</span>' : `<button class="link danger small" data-oxdel="${r.id}">Delete</button>`}</td></tr>`).join('')}
    </table></div>` : '<p class="muted">Nothing yet for this period.</p>'}
  </div>`;
  const again = () => renderAcctExpenses(head).catch(fail);
  const form = document.getElementById('ox-form');
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector('button.primary'); btn.disabled = true;
    try {
      const data = formData(form); delete data.receipt;
      const r = await api('POST', '/api/acct/office-expenses', data);
      const n = await uploadReceiptFiles(`/api/acct/office-expenses/${r.id}/files`, form.receipt.files);
      toast(`Saved${n ? ` with ${n} receipt file${n > 1 ? 's' : ''}` : ''}`);
      if (AC.oxMonth !== 'all' && data.date.slice(0, 7) !== AC.oxMonth) AC.oxMonth = data.date.slice(0, 7);
      again();
    } catch (err) { fail(err); btn.disabled = false; }
  };
  document.getElementById('ox-month').onchange = e => { AC.oxMonth = e.target.value; again(); };
  document.querySelectorAll('[data-oxattach]').forEach(inp => inp.onchange = async () => {
    const n = await uploadReceiptFiles(`/api/acct/office-expenses/${inp.dataset.oxattach}/files`, inp.files); if (n) { toast('Receipt attached'); again(); }
  });
  document.querySelectorAll('[data-oxdel]').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this expense and its receipt? It comes out of the books too.')) return;
    try { await api('DELETE', '/api/acct/office-expenses/' + b.dataset.oxdel); toast('Deleted'); again(); } catch (err) { fail(err); }
  });
}
