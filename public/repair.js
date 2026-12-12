// Repair orders (job page card) and the Labor page.
// Uses helpers from app.js (api, esc, toast, fail, money, fmtDate, fmtStamp, formData, $app, ME, META) and integrations.js (modal).

const hrsFmt = h => h ? (Math.round(h * 10) / 10).toFixed(1) : '—';
const RO_STATUS_CLS = { todo: 'b-missing', doing: 'b-soon', done: 'b-ok', skip: 'b-retired' };
const localInput = iso => { const d = new Date(iso), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const fromLocalInput = v => v ? new Date(v).toISOString() : '';
const timeShort = iso => new Date(iso).toLocaleTimeString(DCLang.locale, { hour: 'numeric', minute: '2-digit' });
const dayShort = iso => new Date(iso).toLocaleDateString(DCLang.locale, { weekday: 'short', month: 'short', day: 'numeric' });

// ---------- job page: Repair order card ----------
async function repairOrderCard(j) {
  const ro = await api('GET', `/api/jobs/${j.id}/ro`);
  const t = ro.totals, latest = ro.estimates[ro.estimates.length - 1];
  if (!ro.opened) {
    return `<div class="card" id="ro-card"><div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0;flex:1">Work order</h2></div>
      ${latest ? `<p style="margin-top:0">The CCC ${esc(latest.label.toLowerCase())} has <b>${latest.line_count} lines</b>. Create the repair order to give each line to a tech and track it through to done. Supplements imported later are merged in automatically.</p>
        <div class="actions"><button class="primary" id="ro-open">Create repair order from ${esc(latest.label)}</button><button id="ro-blank" data-blank="1">Start a blank one instead</button></div>`
      : `<p class="muted" style="margin-top:0">No work lines yet. Start a blank work order and add the work by hand.</p>
        <div class="actions"><button id="ro-blank" data-blank="1">Start a blank work order</button></div>`}
      ${ro.sessions.length ? `<p class="help" style="margin-bottom:0">${ro.sessions.length} labor entr${ro.sessions.length === 1 ? 'y' : 'ies'} · ${hrsFmt(t.actual_hours)} h clocked on this job.</p>` : ''}</div>`;
  }
  const lineRow = l => l.kind === 'section' ? (l.removed ? '' : `<tr class="ro-sect"><td></td><td colspan="9">${esc(l.description)}</td></tr>`)
    : !l.work ? `<tr class="ro-info ${l.removed ? 'ro-removed' : ''}"><td></td><td colspan="${l.kind === 'adjust' ? 1 : 9}"><span class="ro-desc">${esc(l.description || l.kind_label)}</span>${l.note ? ` <span class="help">· ${esc(l.note)}</span>` : ''}${l.kind === 'note' ? ' <span class="help">· note</span>' : ''}</td>
        ${l.kind === 'adjust' ? `<td class="r num">${hrsFmt(l.hours) === '—' ? '' : (l.labor_hours < 0 ? '−' + hrsFmt(-l.labor_hours) : hrsFmt(l.hours))}</td><td colspan="7" class="help">adjustment</td>` : ''}</tr>`
    : `<tr class="${l.removed ? 'ro-removed' : ''} ${l.status === 'skip' ? 'retired' : ''}" data-line="${l.id}">
      <td>${l.removed ? '' : `<input type="checkbox" class="ro-pick" value="${l.id}" style="width:auto;margin:0">`}</td>
      <td><div class="ro-desc">${esc(l.description || l.kind_label)}</div>
        <div class="help"><span class="badge ro-k ro-k-${esc(l.kind)}">${esc(l.kind_label)}</span>${l.operation && l.operation !== l.kind_label ? ' ' + esc(l.operation) : ''}${l.part_num ? ' · #' + esc(l.part_num) : ''}${l.quantity > 1 ? ' · qty ' + l.quantity : ''}
          ${l.removed ? ` · <b class="neg">removed by ${esc(l.changed_in)}</b>` : l.changed_in ? ` · <b>changed in ${esc(l.changed_in)}</b>` : l.added_in && l.added_in !== ro.estimates[0]?.label ? ` · <b>${esc(l.added_in)}</b>` : ''}
          ${l.note ? `<div class="ro-note">📏 ${esc(l.note)}</div>` : ''}${l.notes ? `<div>📝 ${esc(l.notes)}</div>` : ''}</div></td>
      <td class="r num">${l.hours ? hrsFmt(l.hours) : ''}${l.paint_hours ? `<div class="help">${hrsFmt(l.paint_hours)} paint</div>` : ''}</td>
      <td class="r num">${l.labor_total ? money(l.labor_total, true) : ''}</td>
      <td class="r num">${l.parts_total + l.sublet_total + l.other_total ? money(l.parts_total + l.sublet_total + l.other_total, true) : ''}</td>
      <td>${l.removed ? esc(l.tech || '') : `<select data-f="tech" style="margin:0;min-width:120px"><option value="">—</option>${ro.techs.map(n => `<option ${n === l.tech ? 'selected' : ''}>${esc(n)}</option>`).join('')}${l.tech && !ro.techs.includes(l.tech) ? `<option selected>${esc(l.tech)}</option>` : ''}</select>`}</td>
      <td>${l.removed ? `<span class="badge ${RO_STATUS_CLS[l.status]}">${esc(l.status_label)}</span>` : `<select data-f="status" class="ro-st ro-st-${l.status}" style="margin:0">${Object.entries(ro.statuses).map(([k, v]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`}</td>
      <td>${l.has_part && !l.removed ? `<select data-f="part_status" style="margin:0"><option value="">—</option>${Object.entries(ro.part_statuses).map(([k, v]) => `<option value="${k}" ${k === l.part_status ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>` : ''}</td>
      <td class="r num">${l.actual_hours ? hrsFmt(l.actual_hours) : ''}</td>
      <td class="r nowrap"><button class="link small" data-more="${l.id}" title="Notes${l.manual ? ', edit or delete' : ''}">⋯</button></td></tr>`;
  const running = ro.sessions.filter(s => s.running);
  const lc = ro.labor_cost;
  return `<div class="card" id="ro-card">
    <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">Work order${ro.job.ro_number ? ` <span class="muted" style="font-weight:400">· CCC RO ${esc(ro.job.ro_number)}</span>` : ''}</h2>
      <button class="small" id="ro-print">🖨 Work order</button><button class="small primary" id="ro-add">＋ Add line</button></div>
    <div class="ro-chips">
      <span><b>${t.done}</b> of ${t.lines} lines done</span>
      <span><b>${hrsFmt(t.hours)}</b> est. hours · <b>${hrsFmt(t.actual_hours)}</b> clocked</span>
      <span>${t.pdr ? `PDR <b>${money(t.pdr, true)}</b> · R&amp;I labor <b>${money(t.ri_labor, true)}</b>` : `Labor <b>${money(t.labor, true)}</b>`} · parts <b>${money(t.parts, true)}</b>${t.sublet ? ` · sublet <b>${money(t.sublet, true)}</b>` : ''}${t.other ? ` · other <b>${money(t.other, true)}</b>` : ''}</span>
      ${t.parts_waiting ? `<span class="badge b-soon">${t.parts_waiting} part${t.parts_waiting === 1 ? '' : 's'} waiting</span>` : ''}
      ${running.map(s => `<span class="badge b-ok">⏱ ${esc(s.tech)} working${s.line ? ' · ' + esc(s.line) : ''}</span>`).join('')}
    </div>
    ${latest?.totals && (latest.totals.grand || latest.totals.insurance_pay) ? `<div class="ro-ccc">CCC ${esc(latest.label.toLowerCase())}: grand total <b>${money(latest.totals.grand, true)}</b>${latest.totals.deductible != null ? ` · deductible <b>${money(latest.totals.deductible, true)}</b>` : ''}${latest.totals.customer_pay != null ? ` · customer pays <b>${money(latest.totals.customer_pay, true)}</b>` : ''}${latest.totals.insurance_pay != null ? ` · insurance pays <b>${money(latest.totals.insurance_pay, true)}</b>` : ''}</div>` : ''}
    <div class="toolbar ro-type"><span class="muted">Give all</span><select id="ro-grp" style="width:auto;margin:0"><option value="pdr">PDR lines</option><option value="labor">R&amp;I / labor lines</option><option value="parts">parts &amp; sublet lines</option></select>
      <span class="muted">that aren't done to</span><select id="ro-grp-tech" style="width:auto;margin:0"><option value="">Nobody</option>${ro.techs.map(n => `<option>${esc(n)}</option>`).join('')}</select><button class="small" id="ro-grp-go">Assign</button>
      <span class="help" style="margin-left:auto">or tick lines below</span></div>
    <div class="toolbar ro-bulk" hidden><span id="ro-nsel"></span> → <select id="ro-bulk-tech" style="width:auto;margin:0"><option value="">Nobody</option>${ro.techs.map(n => `<option>${esc(n)}</option>`).join('')}</select><button class="small" id="ro-bulk-go">Assign</button></div>
    <div class="table-wrap"><table class="ro-table"><tr><th><input type="checkbox" id="ro-all" style="width:auto;margin:0" title="Select all"></th><th>Line</th><th class="r">Hours</th><th class="r">Labor</th><th class="r">Parts / other</th><th>Tech</th><th>Status</th><th>Part</th><th class="r">Clocked</th><th></th></tr>
      ${ro.lines.map(lineRow).join('') || '<tr><td colspan="10" class="muted">No lines yet — add the work with ＋ Add line.</td></tr>'}
      <tr class="acct-total"><td></td><td>Total${ro.estimates.length ? ` <span class="help">(latest: ${esc(latest.label)})</span>` : ''}</td><td class="r num">${hrsFmt(t.hours)}</td><td class="r num">${money(t.labor, true)}</td><td class="r num">${money(t.parts + t.sublet + t.other, true)}</td><td colspan="3"></td><td class="r num">${hrsFmt(t.actual_hours)}</td><td></td></tr></table></div>
    <p class="help">Lines from the CCC estimate follow the estimate: import a supplement and they update here (tech and status are kept). Lines you add by hand can be edited.</p>

    <h3 class="acct-type" style="margin-top:16px">Labor time</h3>
    ${ro.sessions.length ? `<div class="table-wrap"><table><tr><th>Tech</th><th>When</th><th>On</th><th class="r">Hours</th><th></th></tr>
      ${ro.sessions.map(s => `<tr><td>${esc(s.tech)}</td><td class="nowrap">${dayShort(s.started_at)} · ${timeShort(s.started_at)} – ${s.running ? `<b class="pos">now</b>${s.long ? ' <span class="badge b-red">over 12 h — forgot to stop?</span>' : ''}` : timeShort(s.ended_at)}
        ${s.source === 'office' || s.edited_by ? `<div class="help">✎ ${esc(s.edited_by || s.created_by)}${s.note ? ': ' + esc(s.note) : ''}</div>` : ''}</td>
        <td>${esc(s.line || 'Whole job')}</td><td class="r num">${hrsFmt(s.hours)}</td>
        <td class="r nowrap">${s.running ? `<button class="small" data-stop="${s.id}">Stop</button> ` : ''}<button class="link small" data-sess="${s.id}">Fix</button></td></tr>`).join('')}</table></div>
      ${ro.by_tech.length > 1 ? `<p class="help">${ro.by_tech.map(b => `${esc(b.tech)} ${hrsFmt(b.hours)} h`).join(' · ')}</p>` : ''}`
      : '<p class="muted" style="margin:0 0 8px">No time yet. Crews tap <b>▶ Start working</b> on the job in the crew app.</p>'}
    <button class="small" id="ro-addtime">＋ Add time a tech forgot to clock</button>
    ${lc && lc.rows.length ? `<h3 class="acct-type" style="margin-top:16px">Labor cost <span class="help">(admins only)</span></h3>
      <table>${lc.rows.map(r => `<tr><td>${esc(r.tech)}</td><td class="muted">${r.pay_type === 'job_split' ? `${r.rate}% of ${money(r.net_share, true)} (job ${money(r.job_total, true)} − expenses ${money(r.job_costs, true)}${r.net_share && r.job_total - r.job_costs > r.net_share + 0.01 ? ', split between techs' : ''})` : r.pay_type === 'hourly' ? `${hrsFmt(r.clocked)} h clocked × ${money(r.rate, true)}` : r.pay_type === 'flat' ? `${hrsFmt(r.flagged)} est. h × ${money(r.rate, true)}` : r.pay_type === 'commission_pdr' ? `${r.rate}% of ${money(r.pdr_dollars, true)} PDR` : r.pay_type === 'commission' ? `${r.rate}% of ${money(r.labor_dollars, true)} labor` : 'No pay plan set'}</td>
        <td class="r num">${r.cost === null ? `<a href="#/labor">Set up</a>` : money(r.cost, true)}</td></tr>`).join('')}
        <tr class="acct-total"><td colspan="2">Total for this job (every line counted, done or not)</td><td class="r num">${money(lc.total, true)}</td></tr></table>` : ''}
    <details style="margin-top:14px"><summary class="muted">History${ro.estimates.length ? ` · ${ro.estimates.length} estimate version${ro.estimates.length === 1 ? '' : 's'}` : ''}</summary>
      ${ro.estimates.length ? `<p class="help">${ro.estimates.map(e => `${esc(e.label)} — ${e.line_count} lines, imported ${fmtStamp(e.created_at)}${e.created_by_name ? ' by ' + esc(e.created_by_name) : ''}`).join('<br>')}</p>` : ''}
      <table>${ro.events.map(e => `<tr><td class="muted nowrap">${fmtStamp(e.at)}</td><td>${esc(e.by_name || '')}</td><td>${esc(e.text)}</td></tr>`).join('')}</table></details>
  </div>`;
}

function bindRepairOrder(j, rerender) {
  const card = document.getElementById('ro-card');
  if (!card) return;
  const reload = () => rerender();
  const open = card.querySelector('#ro-open'), blank = card.querySelector('#ro-blank');
  if (open) open.onclick = async () => { try { await api('POST', `/api/jobs/${j.id}/ro/open`, {}); toast('Repair order created'); reload(); } catch (e) { fail(e); } };
  if (blank) blank.onclick = async () => {
    if (open && !confirm("Start without the estimate's lines? Lines from supplements imported later will still be added.")) return;
    try { await api('POST', `/api/jobs/${j.id}/ro/open`, { estimate_id: -1 }); toast('Repair order created'); reload(); } catch (e) { fail(e); }
  };
  if (!card.querySelector('.ro-table')) return;
  // inline edits: tech, status, part status
  card.querySelectorAll('tr[data-line] select[data-f]').forEach(sel => sel.onchange = async () => {
    const id = sel.closest('tr').dataset.line;
    try { await api('PUT', '/api/ro-lines/' + id, { [sel.dataset.f]: sel.value }); toast('Saved'); reload(); } catch (e) { fail(e); reload(); }
  });
  // bulk assign
  const picks = () => [...card.querySelectorAll('.ro-pick:checked')].map(c => Number(c.value));
  const bulk = card.querySelector('.ro-bulk');
  const syncBulk = () => { const n = picks().length; bulk.hidden = !n; card.querySelector('#ro-nsel').textContent = `${n} line${n === 1 ? '' : 's'} selected`; };
  card.querySelectorAll('.ro-pick').forEach(c => c.onchange = syncBulk);
  card.querySelector('#ro-all').onchange = e => { card.querySelectorAll('.ro-pick').forEach(c => { c.checked = e.target.checked; }); syncBulk(); };
  card.querySelector('#ro-bulk-go').onclick = async () => {
    try { const r = await api('POST', `/api/jobs/${j.id}/ro/assign`, { tech: card.querySelector('#ro-bulk-tech').value, line_ids: picks() }); toast(`${r.updated} line${r.updated === 1 ? '' : 's'} assigned`); reload(); } catch (e) { fail(e); }
  };
  card.querySelector('#ro-grp-go').onclick = async () => {
    const g = card.querySelector('#ro-grp'), tech = card.querySelector('#ro-grp-tech').value;
    try { const r = await api('POST', `/api/jobs/${j.id}/ro/assign`, { tech, group: g.value }); toast(r.updated ? `${r.updated} ${g.selectedOptions[0].text} assigned to ${tech || 'nobody'}` : 'No open lines of that type'); reload(); } catch (e) { fail(e); }
  };
  card.querySelector('#ro-add').onclick = () => roLineForm(j, null, reload);
  card.querySelectorAll('[data-more]').forEach(b => b.onclick = async () => {
    const ro = await api('GET', `/api/jobs/${j.id}/ro`);
    roLineForm(j, ro.lines.find(l => l.id === Number(b.dataset.more)), reload, ro);
  });
  card.querySelector('#ro-print').onclick = () => printWorkOrder(j);
  card.querySelectorAll('[data-stop]').forEach(b => b.onclick = async () => { try { await api('POST', `/api/labor/${b.dataset.stop}/stop`); toast('Timer stopped'); reload(); } catch (e) { fail(e); } });
  card.querySelector('#ro-addtime').onclick = () => laborForm(j, null, reload);
  card.querySelectorAll('[data-sess]').forEach(b => b.onclick = async () => {
    const ro = await api('GET', `/api/jobs/${j.id}/ro`);
    laborForm(j, ro.sessions.find(s => s.id === Number(b.dataset.sess)), reload, ro);
  });
}

// Add a line by hand, or notes / edit for an existing one
async function roLineForm(j, l, after, ro) {
  ro = ro || await api('GET', `/api/jobs/${j.id}/ro`);
  const editable = !l || l.manual;
  const kinds = Object.entries(ro.kinds).filter(([k]) => k !== 'note');
  const m = modal(`<h2>${l ? esc(l.description) : 'Add a line'}</h2>
    <form id="rlf">
      ${editable ? `<div class="row"><div style="flex:2"><label>Work *<input name="description" value="${esc(l?.description || '')}" required placeholder='e.g. "LT fender — PDR 12 dents" or "R&amp;I tail lamp"'></label></div>
        <div><label>Type<select name="kind">${kinds.map(([k, v]) => `<option value="${k}" ${(l?.kind || 'pdr') === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label></div></div>
      <div class="row"><div><label>Labor hours<input name="labor_hours" inputmode="decimal" value="${l?.labor_hours ?? ''}"></label></div><div><label>Labor $<input name="labor_amt" inputmode="decimal" value="${l?.labor_amt ?? ''}"></label></div>
        <div><label>Part #<input name="part_num" value="${esc(l?.part_num || '')}"></label></div><div><label>Part / sublet price $<input name="part_price" inputmode="decimal" value="${l?.part_price ?? ''}"></label></div>
        <div><label>Other $<input name="other_amt" inputmode="decimal" value="${l?.other_amt ?? ''}"></label></div></div>
      ${!l ? `<label>Tech<select name="tech"><option value="">—</option>${ro.techs.map(n => `<option>${esc(n)}</option>`).join('')}</select></label>` : ''}`
      : `<p class="help" style="margin-top:-6px">${esc(l.kind_label)} · from the CCC ${esc((l.changed_in || l.added_in || 'estimate').toLowerCase())}. Its hours and prices follow the estimate.</p>`}
      <label>Notes for the tech<input name="notes" value="${esc(l?.notes || '')}" placeholder="Anything they should know"></label>
      <div class="actions"><button class="primary">Save</button>${l && l.manual ? '<button type="button" class="danger" id="rl-del" style="margin-left:auto">Delete line</button>' : ''}</div></form>`);
  const f = m.el.querySelector('#rlf');
  f.onsubmit = async e => {
    e.preventDefault();
    const data = formData(f);
    try { if (l) await api('PUT', '/api/ro-lines/' + l.id, data); else await api('POST', `/api/jobs/${j.id}/ro/lines`, data); m.close(); toast('Saved'); after(); } catch (err) { fail(err); }
  };
  const del = m.el.querySelector('#rl-del');
  if (del) del.onclick = async () => { if (!confirm('Delete this line?')) return; try { await api('DELETE', '/api/ro-lines/' + l.id); m.close(); toast('Line deleted'); after(); } catch (err) { fail(err); } };
}

// Add time for a tech, or fix / remove an entry
async function laborForm(j, s, after, ro) {
  ro = ro || await api('GET', `/api/jobs/${j.id}/ro`);
  const techs = await api('GET', '/api/users').then(us => us.filter(u => u.role === 'tech' && u.active));
  const now = new Date(), start = s ? s.started_at : new Date(now - 3600e3).toISOString();
  const m = modal(`<h2>${s ? `Fix time · ${esc(s.tech)}` : 'Add time'}</h2>
    <form id="lbf">
      ${s ? '' : `<label>Tech *<select name="user_id" required><option value="">Pick a tech…</option>${techs.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>`}
      <div class="row"><div><label>Start *<input type="datetime-local" name="started_at" value="${localInput(start)}" required></label></div>
        <div><label>End${s?.running ? ' (blank = still running)' : ' *'}<input type="datetime-local" name="ended_at" value="${s?.ended_at ? localInput(s.ended_at) : s ? '' : localInput(now.toISOString())}" ${s?.running ? '' : 'required'}></label></div></div>
      ${s ? '' : `<label>On<select name="line_id"><option value="">Whole job</option>${ro.lines.filter(l => !l.removed).map(l => `<option value="${l.id}">${esc(l.description)}</option>`).join('')}</select></label>`}
      <label>Reason *<input name="note" required placeholder='e.g. "Forgot to clock on — worked 8 to 11:30"'></label>
      <div class="actions"><button class="primary">Save</button>${s ? '<button type="button" class="danger" id="lb-del" style="margin-left:auto">Remove entry</button>' : ''}</div></form>`);
  const f = m.el.querySelector('#lbf');
  f.onsubmit = async e => {
    e.preventDefault();
    const d = formData(f); d.started_at = fromLocalInput(d.started_at); d.ended_at = fromLocalInput(d.ended_at);
    try { if (s) await api('PUT', '/api/labor/' + s.id, d); else await api('POST', `/api/jobs/${j.id}/labor`, d); m.close(); toast('Time saved'); after(); } catch (err) { fail(err); }
  };
  const del = m.el.querySelector('#lb-del');
  if (del) del.onclick = async () => {
    const reason = f.note.value.trim() || prompt('Why is this time being removed?'); if (!reason) return;
    try { await api('DELETE', `/api/labor/${s.id}?reason=${encodeURIComponent(reason)}`); m.close(); toast('Entry removed'); after(); } catch (err) { fail(err); }
  };
}

// Printable work order for the techs: the work and hours, no dollar amounts
async function printWorkOrder(j) {
  const ro = await api('GET', `/api/jobs/${j.id}/ro`);
  const lines = ro.lines.filter(l => !l.removed && l.status !== 'skip' && (l.work || l.kind === 'section'));
  let n = 0;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print the work order', true);
  w.document.write(`<!DOCTYPE html><html><head><title>Work order ${esc(ro.job.number)}</title><style>
    body{font:13px/1.4 -apple-system,Segoe UI,Roboto,Arial,sans-serif;margin:28px;color:#111}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin-top:14px}
    th,td{border-bottom:1px solid #ccc;padding:7px 6px;text-align:left;vertical-align:top}th{font-size:11px;text-transform:uppercase;color:#555}.r{text-align:right}.box{width:16px;height:16px;border:1.5px solid #333;display:inline-block}
    .meta{color:#444;margin-top:4px}.sig{margin-top:40px;display:flex;gap:40px}.sig div{flex:1;border-top:1px solid #333;padding-top:4px;color:#555}</style></head><body>
    <h1>The Roof Center · Work order ${esc(ro.job.number)}</h1>
    <div class="meta">${esc(j.customer_name || '')} · ${esc(j.vehicle || [j.cust_year, j.cust_make, j.cust_model].filter(Boolean).join(' '))}${j.cust_vin ? ' · VIN ' + esc(j.cust_vin) : ''}${j.cust_plate ? ' · Plate ' + esc(j.cust_plate) : ''}</div>
    <div class="meta">${ro.job.ro_number ? 'CCC RO ' + esc(ro.job.ro_number) + ' · ' : ''}${ro.estimates.length ? esc(ro.estimates[ro.estimates.length - 1].label) + ' · ' : ''}Printed ${new Date().toLocaleString('en-US')}</div>
    <table><tr><th></th><th>#</th><th>Work</th><th>Type</th><th class="r">Hours</th><th>Part #</th><th>Tech</th><th>Notes</th></tr>
    ${lines.map(l => l.kind === 'section' ? `<tr><td></td><td></td><td colspan="6" style="font-weight:700;padding-top:12px">${esc(l.description)}</td></tr>` : `<tr><td><span class="box"></span></td><td>${++n}</td><td>${esc(l.description)}${l.note ? `<br><small>${esc(l.note)}</small>` : ''}</td><td>${esc(l.kind_label)}${l.operation && l.operation !== l.kind_label ? ' ' + esc(l.operation) : ''}</td>
      <td class="r">${l.hours ? hrsFmt(l.hours) : ''}</td><td>${esc(l.part_num || '')}${l.has_part && l.part_status_label ? ` (${esc(l.part_status_label)})` : ''}</td><td>${esc(l.tech || '')}</td><td>${esc(l.notes || '')}</td></tr>`).join('')}
    <tr><td></td><td></td><td><b>Total</b></td><td></td><td class="r"><b>${hrsFmt(ro.totals.hours)}</b></td><td colspan="3"></td></tr></table>
    <div class="sig"><div>Tech</div><div>Quality check</div><div>Date</div></div>
    <script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

// ---------- Labor page (admins) ----------
const LB = { from: '', to: '', open: new Set(), openRep: new Set() };
async function renderLabor() {
  const t = META.today;
  if (!LB.from) LB.from = t.slice(0, 8) + '01';
  if (!LB.to) LB.to = t;
  const [now, rep, pay] = await Promise.all([api('GET', '/api/labor/now'), api('GET', `/api/labor/report?from=${LB.from}&to=${LB.to}`), api('GET', '/api/labor/pay')]);
  const payText = r => r.pay_type === 'per_square' ? `${money(r.rate, true)} a square + extras` : r.pay_type === 'job_split' ? `${r.rate}% of job total − expenses` : r.pay_type === 'hourly' ? `${money(r.rate, true)}/h` : r.pay_type === 'flat' ? `${money(r.rate, true)} per est. hour` : r.pay_type === 'commission_pdr' ? `${r.rate}% of PDR` : r.pay_type === 'commission' ? `${r.rate}% of all labor` : '<span class="muted">not set</span>';
  $app.innerHTML = `<div class="page-head"><div><h1>Labor</h1><div class="sub">Crew time from the crew phone app, and what they've earned. Click a job to see its hours.</div></div></div>
  <div class="card"><h2>Working right now</h2>
    ${now.length ? `<table>${now.map(s => `<tr><td><b>${esc(s.tech)}</b></td><td><a href="#/jobs/${s.job_id}">${esc(s.job_no || '')} · ${esc(s.customer || '')}</a> <span class="muted">${esc(s.vehicle || '')}</span>${s.line ? `<div class="help">${esc(s.line)}</div>` : ''}</td>
      <td class="nowrap">since ${timeShort(s.started_at)}${s.long ? ' <span class="badge b-red">over 12 h</span>' : ''}</td><td class="r num">${hrsFmt(s.hours)} h</td><td class="r"><button class="small" data-stop="${s.id}">Stop</button></td></tr>`).join('')}</table>`
      : '<p class="muted" style="margin:0">Nobody is clocked on a job.</p>'}</div>
  <div class="card">
    <div class="toolbar"><h2 style="margin:0;flex:1">Crew report</h2>
      <form id="lbr" class="toolbar" style="margin:0"><input type="date" name="from" value="${LB.from}" style="width:auto;margin:0"><span class="muted">to</span><input type="date" name="to" value="${LB.to}" style="width:auto;margin:0"><button class="small">Show</button></form>
      <button class="small" id="lb-csv">⬇ CSV for payroll</button></div>
    ${rep.techs.length ? `<div class="table-wrap"><table><tr><th>Crew member</th><th>Pay plan</th><th class="r">Clocked h</th><th class="r">Jobs completed</th><th class="r">Squares</th><th class="r">Earned</th></tr>
      ${rep.techs.map(r => `<tr class="click" data-tech="${r.user_id}"><td><b>${esc(r.name)}</b>${r.running ? ' <span class="badge b-ok">⏱ on now</span>' : ''}</td><td>${payText(r)}</td><td class="r num">${hrsFmt(r.clocked)}</td><td class="r num">${r.jobs_done}</td><td class="r num">${r.squares ? r.squares.toLocaleString('en-US') : '—'}</td><td class="r num"><b>${r.pay === null ? '—' : money(r.pay, true)}</b>${r.square_jobs.some(x => x.missing_squares) ? ' <span class="badge b-soon" title="A completed job has no SQUARES, so it pays nothing until they are filled in">⚠ squares missing</span>' : ''}</td></tr>
        ${LB.open.has(r.user_id) ? `<tr><td colspan="6" style="background:#f8fafc">${r.square_jobs.length ? `<table style="margin-bottom:8px"><tr><th>Job (completed)</th><th class="r">Squares</th><th>Per square</th><th class="r">Job</th><th class="r">Their share</th></tr>${r.square_jobs.map(x => `<tr><td><a href="#/jobs/${x.job_id}">${esc(x.job_no)} · ${esc(x.address || x.customer || '')}</a> <span class="muted">${esc(fmtDate(x.date))}</span></td>
          <td class="r num">${x.missing_squares ? '<span class="badge b-soon">missing</span>' : x.squares}</td><td class="nowrap">${money(r.rate, true)}${x.extras.map(e => ` + ${money(e.amt, true)} <span class="help">${esc(e.what)}</span>`).join('')} = <b>${money(x.per_square, true)}</b></td>
          <td class="r num">${money(x.total, true)}</td><td class="r num"><b>${x.crew > 1 ? `÷${x.crew} = ` : ''}${money(x.share, true)}</b></td></tr>`).join('')}</table>` : ''}${r.split_jobs.length ? `<table style="margin-bottom:8px"><tr><th>Job (completed)</th><th class="r">Job total</th><th class="r">Expenses</th><th class="r">Net</th><th class="r">Their share</th><th class="r">Pay</th></tr>${r.split_jobs.map(x => `<tr><td><a href="#/jobs/${x.job_id}">${esc(x.job_no)} · ${esc(x.customer || '')}</a> <span class="muted">${esc(fmtDate(x.date))}</span></td><td class="r num">${money(x.total, true)}</td><td class="r num">${money(x.costs, true)}</td><td class="r num">${money(x.net, true)}</td><td class="r num">${x.techs > 1 ? `÷${x.techs} = ` : ''}${money(x.share, true)}</td><td class="r num"><b>${money(x.pay, true)}</b></td></tr>`).join('')}</table>` : ''}${r.sessions.length ? `<table>${r.sessions.map(s => `<tr><td class="nowrap">${dayShort(s.started_at)} ${timeShort(s.started_at)} – ${s.running ? 'now' : timeShort(s.ended_at)}</td><td><a href="#/jobs/${s.job_id}">${esc(s.job_no || '')} · ${esc(s.customer || '')}</a>${s.line ? ` <span class="muted">${esc(s.line)}</span>` : ''}</td><td class="r num">${hrsFmt(s.hours)}</td></tr>`).join('')}</table>` : '<span class="muted">No clocked time in this period.</span>'}</td></tr>` : ''}`).join('')}
      <tr class="acct-total"><td colspan="5">Total earned</td><td class="r num">${money(rep.total_pay, true)}</td></tr></table></div>
      <p class="help"><b>Per square</b> pays on each job the crew member is named on (CREW column): the job's SQUARES × their rate, plus the steep (8/12 and up, 10/12 and up), 2- and 3-story and extra-layer tear-off charges per square from <a href="#/materials-setup">Material prices</a>, shared evenly when more than one crew member is named. <b>Job split</b> pays the % of the job total (checks received) minus the job's expenses, shared the same way. Both count on the job's COMPLETED date (GONE if that's blank); jobs with no completed date don't count yet. <b>Hourly</b> pays clocked time, counted on the day the timer started.</p>`
      : '<p class="muted">No crew time or completed jobs in this period.</p>'}
  </div>
  <div class="card"><div class="toolbar"><h2 style="margin:0;flex:1">Sales commissions</h2>
      <form id="lbs" class="toolbar" style="margin:0"><input name="pct" inputmode="decimal" value="${rep.sales_pct}" style="width:70px;margin:0"><span class="muted">% of the job total</span><button class="small">Save</button></form></div>
    ${rep.sales.length ? `<div class="table-wrap"><table><tr><th>Sales person</th><th class="r">Jobs</th><th class="r">Job totals</th><th class="r">Commission</th></tr>
      ${rep.sales.map((r, k) => `<tr class="click" data-rep="${k}"><td><b>${esc(r.name)}</b></td><td class="r num">${r.jobs.length}</td><td class="r num">${money(r.total, true)}</td><td class="r num"><b>${money(r.pay, true)}</b></td></tr>
        ${LB.openRep.has(r.name) ? `<tr><td colspan="4" style="background:#f8fafc"><table>${r.jobs.map(x => `<tr><td><a href="#/jobs/${x.job_id}">${esc(x.job_no)} · ${esc(x.customer || '')}</a> <span class="muted">${esc(fmtDate(x.date))}</span></td><td class="r num">${money(x.total, true)}</td><td class="r num">${money(x.pay, true)}</td></tr>`).join('')}</table></td></tr>` : ''}`).join('')}
      <tr class="acct-total"><td colspan="3">Total sales commission</td><td class="r num">${money(rep.sales_total_pay, true)}</td></tr></table></div>` : '<p class="muted">No jobs with a sales person completed in this period.</p>'}
    <p class="help">Each job's SALES PERSON gets this % of the job total (checks received: initial + supplement payments) — no expenses taken out — counted on the job's COMPLETED date (GONE if that's blank).</p></div>
  <div class="card"><h2>Pay plans</h2>
    <p class="help" style="margin-top:-6px">How each crew member is paid, so the report can work out what they've earned. Only admins see this.</p>
    ${pay.techs.length ? `<table>${pay.techs.map(u => `<tr data-pay="${u.user_id}"><td><b>${esc(u.name)}</b></td>
      <td><select name="pay_type" style="margin:0"><option value="">Not set</option>${Object.entries(pay.types).filter(([k]) => ['per_square', 'job_split', 'hourly'].includes(k) || u.pay_type === k).map(([k, v]) => `<option value="${k}" ${u.pay_type === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></td>
      <td style="width:140px"><input name="rate" inputmode="decimal" value="${u.rate ?? ''}" placeholder="${String(u.pay_type || '').startsWith('commission') || u.pay_type === 'job_split' ? '%' : u.pay_type === 'per_square' ? '$ per square' : '$'}" style="margin:0"></td>
      <td class="r"><button class="small" data-save="${u.user_id}">Save</button></td></tr>`).join('')}</table>`
      : '<p class="muted">No crew logins yet. Add crew members under <a href="#/users">Users</a> with the Crew role.</p>'}
  </div>`;
  $app.querySelectorAll('[data-stop]').forEach(b => b.onclick = async () => { try { await api('POST', `/api/labor/${b.dataset.stop}/stop`); toast('Timer stopped'); renderLabor().catch(fail); } catch (e) { fail(e); } });
  $app.querySelectorAll('[data-rep]').forEach(tr => tr.onclick = () => { const n = rep.sales[tr.dataset.rep].name; LB.openRep.has(n) ? LB.openRep.delete(n) : LB.openRep.add(n); renderLabor().catch(fail); });
  document.getElementById('lbs').onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/labor/sales-pct', { pct: e.target.pct.value }); toast('Sales commission saved'); renderLabor().catch(fail); } catch (err) { fail(err); } };
  document.getElementById('lbr').onsubmit = e => { e.preventDefault(); const d = formData(e.target); LB.from = d.from; LB.to = d.to; renderLabor().catch(fail); };
  $app.querySelectorAll('[data-tech]').forEach(tr => tr.onclick = () => { const id = Number(tr.dataset.tech); LB.open.has(id) ? LB.open.delete(id) : LB.open.add(id); renderLabor().catch(fail); });
  $app.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const tr = b.closest('tr');
    try { await api('PUT', '/api/labor/pay/' + b.dataset.save, { pay_type: tr.querySelector('[name=pay_type]').value, rate: tr.querySelector('[name=rate]').value }); toast('Pay plan saved'); renderLabor().catch(fail); } catch (e) { fail(e); }
  });
  document.getElementById('lb-csv').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Name', 'Pay plan', 'Rate', 'Clocked hours', 'Jobs completed', 'Squares', 'Earned'].map(q).join(',')]
      .concat(rep.techs.map(r => [r.name, r.pay_type ? pay.types[r.pay_type] : '', r.rate, r.clocked, r.jobs_done, r.squares, r.pay].map(q).join(',')))
      .concat(rep.sales.map(r => [r.name, 'Sales commission', rep.sales_pct, '', r.jobs.length, '', r.pay].map(q).join(',')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' })); a.download = `crew-pay-${LB.from}-to-${LB.to}.csv`; a.click();
  };
}
