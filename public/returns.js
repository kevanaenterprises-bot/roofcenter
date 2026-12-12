// Material returns — materials going back to the supplier and the credit coming back for them (src/returns.js).
//  - Job page: a "Parts returns" card. ↩ Return parts picks lines off the job's parts receipts.
//  - Returns page (#/returns): everything to take back and everything waiting on a credit, by dealer, with days waiting.
//    Mark returned, enter the credit memo (and scan it — saved on the job as "F311 Parts Credit.pdf").
// Uses helpers from app.js (api, esc, money, fmtDate, toast, fail, $app, ME, META), integrations.js (modal, uploadFile)
// and docscan.js (openDocScanner, docScanName).

const RET_BADGE = { to_return: 'b-soon', returned: 'b-blue', credited: 'b-ok' };
retStyle(); // the badge colors are used on the job page card too
const retWhat = r => [r.part_number, r.description].filter(Boolean).join(' · ') || 'Part';
const retQty = q => (q == null ? '' : Number.isInteger(Number(q)) ? String(Number(q)) : String(q));

// ---------- the job page card ----------
async function jobReturnsCard(j) {
  if (!ME || !['admin', 'office'].includes(ME.role)) return '';
  const d = await api('GET', `/api/jobs/${j.id}/returns`);
  const canReturn = d.parts.some(p => p.left > 0);
  const open = d.returns.filter(r => r.status !== 'credited');
  return `<div class="card" id="returns-card">
    <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">Material returns${d.returns.length ? ` · ${d.returns.length}` : ''}</h2>
      ${canReturn ? '<button class="small primary" id="ret-new">↩ Return materials</button>' : ''}<a class="small" href="#/returns" style="margin-left:8px">All returns →</a></div>
    ${d.returns.length ? `<div class="table-wrap"><table><tr><th>Material</th><th class="r">Qty</th><th class="r">Credit expected</th><th>Supplier</th><th>Reason</th><th>RA #</th><th>Status</th><th class="r">Credited</th></tr>
      ${d.returns.map(r => `<tr><td>${esc(retWhat(r))}</td><td class="r">${retQty(r.qty)}</td><td class="r num">${money(r.amount, true)}</td><td>${esc(r.vendor || '')}</td>
        <td>${esc(r.reason || '')}</td><td>${esc(r.ra_number || '')}</td>
        <td><span class="badge ${RET_BADGE[r.status]}">${esc(r.status_label)}</span>${r.status !== 'credited' && r.days != null ? ` <span class="help">${r.days}d</span>` : ''}</td>
        <td class="r num">${r.status === 'credited' ? money(r.credit_amount, true) + (r.short ? ` <span class="help" style="color:#b45309" title="Less than expected (restocking fee?)">−${money(r.short, true)}</span>` : '') : ''}</td></tr>`).join('')}
      </table></div>${open.length ? '<p class="help" style="margin:8px 0 0">Mark them returned and enter the credit memo on the <a href="#/returns">Returns</a> page. The credit comes off this job\'s material cost.</p>' : ''}`
    : `<p class="muted" style="margin:0">${d.parts.length ? 'Nothing going back. If leftover material goes back to the supplier, click ↩ Return materials and pick it off the receipt.' : 'Returns are picked from the material receipts on this job — add the material receipt first.'}</p>`}
  </div>`;
}
function bindJobReturns(j, rerender) {
  const b = document.getElementById('ret-new');
  if (b) b.onclick = () => returnPartsDialog(j, rerender).catch(fail);
}
async function returnPartsDialog(j, rerender) {
  const d = await api('GET', `/api/jobs/${j.id}/returns`);
  const parts = d.parts.filter(p => p.left > 0);
  const m = modal(`<h2 style="margin-top:0">↩ Return materials · ${esc(j.job_no || j.number || '')}</h2>
    <p class="help" style="margin-top:0">Tick what's going back to the supplier. The supplier, item and price come from the receipt.</p>
    <div class="table-wrap"><table><tr><th></th><th>Material</th><th>Supplier · invoice</th><th class="r">Price</th><th class="r">Qty back</th></tr>
      ${parts.map(p => `<tr><td><input type="checkbox" data-pick="${p.id}" style="width:auto;margin:0"></td><td>${esc(retWhat(p))}</td>
        <td class="help">${esc([p.vendor, p.invoice_no && '#' + p.invoice_no].filter(Boolean).join(' · '))}</td><td class="r num">${money(p.unit_price, true)}</td>
        <td class="r"><input data-qty="${p.id}" type="number" min="0" step="any" max="${p.left}" value="${p.left}" style="width:70px;margin:0;text-align:right">${p.left < p.qty ? `<span class="help" style="display:block">${retQty(p.on_returns)} already going back</span>` : ''}</td></tr>`).join('')}
    </table></div>
    <div class="row"><div><label>Reason<select id="ret-reason">${d.reasons.map(r => `<option>${esc(r)}</option>`).join('')}</select></label></div>
      <div><label>RA # <span class="help">(if the supplier gave one)</span><input id="ret-ra"></label></div></div>
    <label>Note<input id="ret-note" placeholder="e.g. left side came instead of right"></label>
    <div class="help" id="ret-sum" style="margin:6px 0 12px"></div>
    <div class="actions"><button class="primary" id="ret-go" disabled>Add to returns</button></div>`, true);
  const el = m.el, picks = [...el.querySelectorAll('[data-pick]')];
  const sum = () => {
    const chosen = picks.filter(c => c.checked).map(c => { const p = parts.find(x => x.id === Number(c.dataset.pick)); return { p, q: Number(el.querySelector(`[data-qty="${p.id}"]`).value) || 0 }; });
    const total = chosen.reduce((t, x) => t + (x.p.unit_price || 0) * x.q, 0);
    el.querySelector('#ret-sum').innerHTML = chosen.length ? `${chosen.length} part${chosen.length > 1 ? 's' : ''} · credit expected <b>${money(total, true)}</b>` : '';
    el.querySelector('#ret-go').disabled = !chosen.length;
  };
  el.querySelectorAll('input').forEach(i => i.addEventListener('input', sum)); picks.forEach(c => c.addEventListener('change', sum));
  el.querySelector('#ret-go').onclick = async () => {
    const items = picks.filter(c => c.checked).map(c => ({ catalog_id: Number(c.dataset.pick), qty: Number(el.querySelector(`[data-qty="${c.dataset.pick}"]`).value) }));
    try {
      await api('POST', `/api/jobs/${j.id}/returns`, { items, reason: el.querySelector('#ret-reason').value, ra_number: el.querySelector('#ret-ra').value, note: el.querySelector('#ret-note').value });
      m.close(); toast(`${items.length} part${items.length > 1 ? 's' : ''} added to returns`); rerender();
    } catch (e) { fail(e); }
  };
}

// ---------- the Returns page ----------
let RET_VIEW = 'open', RET_OFF = null;
async function renderReturnsPage() {
  const d = await api('GET', '/api/returns');
  const staff = !!ME && ['admin', 'office'].includes(ME.role);
  const c = d.counts, views = {
    open: ['Not credited yet', r => r.status !== 'credited'], to_return: ['To return', r => r.status === 'to_return'],
    returned: ['Returned · waiting on credit', r => r.status === 'returned'], credited: ['Credited', r => r.status === 'credited'], all: ['All', () => true] };
  if (!views[RET_VIEW]) RET_VIEW = 'open';
  const list = d.rows.filter(views[RET_VIEW][1]);
  const byDealer = {}; for (const r of list) (byDealer[r.vendor || 'Supplier not known'] ||= []).push(r);
  const waiting = d.rows.filter(r => r.status !== 'credited').reduce((t, r) => t + (r.amount || 0), 0);
  const late = r => r.status === 'returned' && r.days >= 14;
  $app.innerHTML = `
  <div class="page-head"><div><h1>Material returns</h1>
    <div class="sub">Materials going back to the supplier and the credit coming back. <b>${money(waiting, true)}</b> not credited yet${d.rows.some(late) ? ` · <span style="color:#b45309">${d.rows.filter(late).length} waiting 14+ days on a credit</span>` : ''}. To start a return, open the job and click <b>↩ Return parts</b> on its Parts returns card.</div></div></div>
  <div class="card">
    <div class="rtw-tabs" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px">${Object.entries(views).map(([k, [l, f]]) => `<button class="small ${k === RET_VIEW ? 'primary' : ''}" data-view="${k}">${l} <b>${d.rows.filter(f).length}</b></button>`).join('')}</div>
    ${list.length ? Object.entries(byDealer).map(([dealer, rows]) => `
      <div class="ret-dealer" data-dealer="${esc(dealer)}">
        <div class="toolbar" style="margin:14px 0 6px"><h3 style="margin:0;flex:1"><label style="display:inline-flex;gap:8px;align-items:center;margin:0;font-weight:700"><input type="checkbox" data-all style="width:auto;margin:0"> ${esc(dealer)}</label>
          <span class="help" style="font-weight:400">· ${rows.length} part${rows.length > 1 ? 's' : ''} · ${money(rows.reduce((t, r) => t + (r.amount || 0), 0), true)}</span></h3></div>
        <div class="table-wrap"><table><tr><th></th><th>Job</th><th>Part</th><th class="r">Qty</th><th class="r">Credit expected</th><th>Invoice</th><th>Reason</th><th>RA #</th><th>Status</th><th class="r">Credit</th><th></th></tr>
        ${rows.map(r => `<tr data-id="${r.id}" ${late(r) ? 'style="background:#fff7ed"' : ''}>
          <td>${r.status !== 'credited' ? `<input type="checkbox" data-sel="${r.id}" data-status="${r.status}" style="width:auto;margin:0">` : ''}</td>
          <td><a href="#/jobs/${r.job_id}"><b>${esc(r.job_no || '')}</b></a></td><td>${esc(retWhat(r))}</td><td class="r">${retQty(r.qty)}</td><td class="r num">${money(r.amount, true)}</td>
          <td class="help">${esc(r.invoice_no || '')}</td><td>${esc(r.reason || '')}</td><td>${esc(r.ra_number || '')}</td>
          <td class="nowrap"><span class="badge ${RET_BADGE[r.status]}">${esc(r.status_label)}</span> <span class="help" title="${r.status === 'returned' ? 'Days since it went back' : r.status === 'credited' ? 'Days since credited' : 'Days since it was put on returns'}">${r.days ?? ''}d</span>
            ${r.status !== 'to_return' && r.returned_by ? `<span class="help" style="display:block">back ${esc(fmtDate((r.returned_at || '').slice(0, 10)))} · ${esc(r.returned_by)}</span>` : ''}</td>
          <td class="r num">${r.status === 'credited' ? `${money(r.credit_amount, true)}${r.credit_memo ? `<span class="help" style="display:block">memo #${esc(r.credit_memo)}</span>` : ''}${r.short ? `<span class="help" style="display:block;color:#b45309">${money(r.short, true)} less than expected</span>` : ''}` : ''}</td>
          <td class="r nowrap">${staff ? (r.status === 'to_return' ? '<button class="link small" data-cancel>Cancel</button>' : '<button class="link small" data-undo>Undo</button>') : ''}</td></tr>`).join('')}
        </table></div></div>`).join('')
      : `<div class="empty">${RET_VIEW === 'credited' ? 'No credits yet.' : 'Nothing here. Returns start from a job: open it and click ↩ Return materials on its Material returns card.'}</div>`}
    <div id="ret-bar" class="ret-bar" hidden>
      <span id="ret-bar-n"></span>
      <button class="primary" id="ret-mark">📦 Mark returned</button>
      ${staff ? '<button class="primary" id="ret-credit">💳 Enter credit memo</button>' : ''}
    </div>
  </div>`;
  retStyle();
  const rerender = () => renderReturnsPage().catch(fail);
  $app.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { RET_VIEW = b.dataset.view; rerender(); });
  const sel = () => [...$app.querySelectorAll('[data-sel]:checked')];
  const bar = document.getElementById('ret-bar');
  const update = () => {
    const s = sel(), toReturn = s.filter(x => x.dataset.status === 'to_return');
    bar.hidden = !s.length;
    document.getElementById('ret-bar-n').textContent = `${s.length} selected · ${money(s.reduce((t, x) => t + (d.rows.find(r => r.id === Number(x.dataset.sel))?.amount || 0), 0), true)}`;
    document.getElementById('ret-mark').hidden = !toReturn.length;
  };
  $app.querySelectorAll('[data-sel]').forEach(x => x.onchange = update);
  $app.querySelectorAll('[data-all]').forEach(a => a.onchange = () => { a.closest('.ret-dealer').querySelectorAll('[data-sel]').forEach(x => { x.checked = a.checked; }); update(); });
  document.getElementById('ret-mark').onclick = async () => {
    const ids = sel().filter(x => x.dataset.status === 'to_return').map(x => Number(x.dataset.sel));
    try { await api('POST', '/api/returns/returned', { ids }); toast(`${ids.length} marked returned`); rerender(); } catch (e) { fail(e); }
  };
  const cb = document.getElementById('ret-credit');
  if (cb) cb.onclick = () => creditDialog(sel().map(x => d.rows.find(r => r.id === Number(x.dataset.sel))), rerender);
  $app.querySelectorAll('[data-undo]').forEach(b => b.onclick = async () => {
    const r = d.rows.find(x => x.id === Number(b.closest('tr').dataset.id));
    if (r.status === 'credited' && !confirm(`Undo the credit for ${retWhat(r)}? The ${money(r.credit_amount, true)} comes back off the job's costs.`)) return;
    try { await api('POST', `/api/returns/${r.id}/undo`); toast('Undone'); rerender(); } catch (e) { fail(e); }
  });
  $app.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
    const r = d.rows.find(x => x.id === Number(b.closest('tr').dataset.id));
    if (!confirm(`Take ${retWhat(r)} off returns? (It isn't going back after all.)`)) return;
    try { await api('DELETE', `/api/returns/${r.id}`); toast('Canceled'); rerender(); } catch (e) { fail(e); }
  });
  if (RET_OFF) RET_OFF();
  RET_OFF = DCChat.on(ev => {
    if (location.hash !== '#/returns') { RET_OFF(); RET_OFF = null; return; }
    if (ev.type === 'returns' && !document.querySelector('.modal-bg') && !sel().length) rerender();
  });
}
function creditDialog(rows, rerender) {
  const dealers = [...new Set(rows.map(r => r.vendor || ''))];
  const expected = rows.reduce((t, r) => t + (r.amount || 0), 0);
  const m = modal(`<h2 style="margin-top:0">💳 Credit memo${dealers.length === 1 && dealers[0] ? ' · ' + esc(dealers[0]) : ''}</h2>
    ${dealers.length > 1 ? '<p class="help" style="color:#b45309;margin-top:0">These are from more than one supplier — a credit memo usually covers one supplier.</p>' : ''}
    <div class="help" style="margin:0 0 10px">${rows.map(r => `${esc(r.job_no || '')} · ${esc(retWhat(r))} · ${money(r.amount, true)}`).join('<br>')}</div>
    <div class="row"><div><label>Credit memo #<input id="cr-memo"></label></div>
      <div><label>Credit amount ($)<input id="cr-amt" inputmode="decimal" value="${expected.toFixed(2)}"></label><div class="help">Expected ${money(expected, true)}. Less if they kept a restocking fee.</div></div>
      <div><label>Date<input type="date" id="cr-date" value="${META.today}"></label></div></div>
    <label style="display:flex;gap:8px;align-items:center;font-weight:normal;margin:8px 0 14px"><input type="checkbox" id="cr-scan" checked style="width:auto;margin:0"> Scan the credit memo next (saved on the job as a Parts credit)</label>
    <div class="actions"><button class="primary" id="cr-go">Save credit</button></div>`);
  m.el.querySelector('#cr-go').onclick = async () => {
    const b = m.el.querySelector('#cr-go'); b.disabled = true;
    try {
      const memo = m.el.querySelector('#cr-memo').value.trim(), amount = m.el.querySelector('#cr-amt').value;
      const r = await api('POST', '/api/returns/credited', { ids: rows.map(x => x.id), memo, amount, date: m.el.querySelector('#cr-date').value });
      const scan = m.el.querySelector('#cr-scan').checked;
      m.close(); toast(`Credit saved${r.jobs.length ? ` · off ${r.jobs.map(j => j.job_no).join(', ')}'s parts cost` : ''}`);
      if (scan && r.jobs.length) {
        const label = (META.docKinds || {}).parts_credit || 'Parts credit';
        const name = docScanName(r.jobs[0].job_no, label);
        openDocScanner({ title: `Credit memo${memo ? ' #' + memo : ''}`, name, onDone: async file => {
          // the same memo goes on each job it covers, named with that job's number
          for (const j of r.jobs) await uploadFile(`/api/jobs/${j.id}/documents?filename=${encodeURIComponent(docScanName(j.job_no, label))}&kind=parts_credit${memo ? '&note=' + encodeURIComponent('Credit memo #' + memo) : ''}`, file);
          toast('Credit memo saved on the job' + (r.jobs.length > 1 ? 's' : ''));
        } });
      }
      rerender();
    } catch (e) { b.disabled = false; fail(e); }
  };
}
function retStyle() {
  if (document.getElementById('ret-css')) return;
  const s = document.createElement('style'); s.id = 'ret-css';
  s.textContent = `
  .ret-bar { position: sticky; bottom: 0; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 10px 12px; margin: 12px -12px -12px; background: #1f2a44; color: #fff; border-radius: 0 0 10px 10px; }
  .ret-bar[hidden] { display: none; }
  .ret-bar span { flex: 1; font-weight: 600; }
  .badge.b-blue { background: #e6eefc; color: #2449a8; }
  .ret-dealer h3 { font-size: 15px; }`;
  document.head.appendChild(s);
}
