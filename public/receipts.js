// Receipts — photos/PDFs kept with fleet expenses, customer job costs and (admins) DC office expenses.
// Uses helpers from app.js (api, esc, toast, fail, money, fmtDate, formData, $app) and sales.js (shrinkImage).

const receiptLinks = list => (list || []).map((f, k) => `<a href="${f.url}" target="_blank" class="rcpt" title="Open receipt">${f.pdf ? '📄' : '🧾'}${list.length > 1 ? k + 1 : ''}</a>`).join(' ');

// Upload chosen files (photos are shrunk first) to an expense or a job cost
async function uploadReceiptFiles(path, files) {
  let n = 0;
  for (const file of files) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (file.size > 15e6 && isPdf) { toast(`${file.name} is over 15 MB`, true); continue; }
    const body = isPdf ? file : await shrinkImage(file);
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': isPdf ? 'application/pdf' : 'image/jpeg' }, body });
    if (!r.ok) { toast((await r.json().catch(() => ({}))).error || 'Receipt upload failed', true); continue; }
    n++;
  }
  return n;
}
const receiptInput = (name = 'receipt') => `<label>Receipt (photo or PDF)<input type="file" name="${name}" accept="image/*,application/pdf" multiple></label>
  <div class="help">On a phone this opens the camera. Add more than one for multi-page receipts.</div>`;

// ---- customer job: costs + receipts ----
// Checks received: the initial estimate payment + supplement payments make the job total used for tech and sales pay
async function paymentsCard(j) {
  const r = await api('GET', `/api/jobs/${j.id}/payments`).catch(() => null);
  if (!r) return '';
  return `<div class="card" id="pay-card">
    <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">Checks received · job total ${money(r.job_total, true)}</h2>
      <button class="small primary" id="pay-add">＋ Add check</button></div>
    <form id="pay-form" hidden style="margin-bottom:12px">
      <div class="row"><div><label>Date received<input type="date" name="date" value="${META.today}" required></label></div>
        <div><label>For<select name="kind">${Object.entries(r.kinds).map(([k, l]) => `<option value="${k}" ${k === (r.payments.some(x => x.kind === 'initial') ? 'supplement' : 'initial') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
        <div><label>Amount ($) *<input name="amount" inputmode="decimal" required placeholder="0.00"></label></div>
        <div><label>From<input name="payer" value="${esc(j.insurance || '')}" placeholder="Insurance company"></label></div></div>
      <div class="row"><div><label>Check # / EFT<input name="ref"></label></div><div style="flex:2"><label>Note<input name="note"></label></div></div>
      <div class="actions"><button class="primary">Save</button><button type="button" id="pay-x">Cancel</button></div>
    </form>
    ${r.payments.length ? `<div class="table-wrap"><table><tr><th>Date</th><th>For</th><th>From</th><th>Check # / EFT</th><th>Note</th><th class="r">Amount</th><th>Added by</th><th></th></tr>
      ${r.payments.map(x => `<tr${x.kind === 'other' ? ' class="muted"' : ''}><td>${fmtDate(x.date)}</td><td>${esc(r.kinds[x.kind] || x.kind)}</td><td>${esc(x.payer || '')}</td><td>${esc(x.ref || '')}</td><td>${esc(x.note || '')}</td>
        <td class="r num">${money(x.amount, true)}</td><td class="muted">${esc(x.created_by_name || '')}</td><td class="r"><button class="link danger small" data-delpay="${x.id}">Delete</button></td></tr>`).join('')}</table></div>`
      : '<p class="muted" style="margin:0">No checks entered yet.</p>'}
    <p class="help" style="margin-bottom:0">The ACV payment plus every supplement and depreciation payment is the <b>job total</b>: crews on a job split plan get their % of it minus the job costs below, and the sales rep gets their % of it.</p>
  </div>`;
}
function bindPayments(j, rerender) {
  const form = document.getElementById('pay-form'); if (!form) return;
  document.getElementById('pay-add').onclick = () => { form.hidden = false; form.amount.focus(); };
  document.getElementById('pay-x').onclick = () => { form.hidden = true; };
  form.onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', `/api/jobs/${j.id}/payments`, formData(form)); toast('Check saved'); rerender(); } catch (err) { fail(err); }
  };
  document.querySelectorAll('#pay-card [data-delpay]').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this check?')) return;
    try { await api('DELETE', '/api/job-payments/' + b.dataset.delpay); toast('Deleted'); rerender(); } catch (err) { fail(err); }
  });
}

// On a Parts receipt: which of the job's open parts orders it covers (they go to Received) and whether to tell the tech
const rcvWhat = r => [...(r.parts || []), r.other_part && 'Other: ' + r.other_part, r.misc_parts].filter(Boolean).join(', ') || 'Parts order';
const receiveBox = open => !open.length ? '' : `<div id="rcv-box" style="margin:4px 0 10px;padding:10px 12px;border:1px solid #d6dde8;border-radius:8px;background:#f8fafc">
  <b>Parts orders this receipt covers</b> <span class="help">— ticked orders change to <b>Received</b></span>
  ${open.map(r => `<label style="display:flex;gap:8px;align-items:flex-start;font-weight:normal;margin:6px 0"><input type="checkbox" name="rcv" value="${r.id}" data-dealer="${esc((r.dealership || '').toLowerCase())}" ${open.length === 1 ? 'checked' : ''} style="width:auto;margin-top:3px">
    <span>${esc(rcvWhat(r))}<span class="help" style="display:block;margin:0">${[r.status === 'ordered' ? 'Ordered' + (r.ordered_note ? ' ' + esc(r.ordered_note) : '') : 'Requested', r.dealership && esc(r.dealership), r.tech && 'Tech: ' + esc(r.tech)].filter(Boolean).join(' · ')}</span></span></label>`).join('')}
  <label style="display:flex;gap:8px;align-items:center;font-weight:normal;margin:8px 0 0"><input type="checkbox" name="rcv_notify" checked style="width:auto;margin:0"> Message the tech in the job chat that the parts arrived</label>
  <div class="help" style="margin:4px 0 0">Only part of the order came in? Leave it unticked and change it when the rest arrives.</div></div>`;
async function jobCostsCard(j) {
  const { types, costs } = await api('GET', `/api/jobs/${j.id}/costs`);
  const open = ['admin', 'office'].includes(ME.role) ? (await api('GET', `/api/jobs/${j.id}/part-requests`).catch(() => [])).filter(r => r.kind === 'parts' && ['requested', 'ordered'].includes(r.status)) : [];
  const total = costs.reduce((t, c) => t + (c.amount || 0), 0);
  return `<div class="card" id="costs-card">
    <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">Job costs &amp; receipts${costs.length ? ` · ${money(total, true)}` : ''}</h2>
      <button class="small primary" id="cost-add">＋ Add receipt</button></div>
    <form id="cost-form" hidden style="margin-bottom:12px">
      <div class="row"><div><label>Date<input type="date" name="date" value="${META.today}" required></label></div>
        <div><label>Type<select name="category">${Object.entries(types).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label></div>
        <div><label>Amount ($) *<input name="amount" inputmode="decimal" required placeholder="0.00"></label></div>
        <div><label>Vendor<input name="vendor" placeholder="e.g. LKQ, Safelite"></label></div></div>
      <div class="row"><div><label>Note<input name="note" placeholder="What it was for"></label></div><div>${receiptInput()}</div></div>
      ${receiveBox(open)}
      <div class="actions"><button class="primary">Save</button><button type="button" id="cost-x">Cancel</button></div>
    </form>
    ${costs.length ? `<div class="table-wrap"><table><tr><th>Date</th><th>Type</th><th>Vendor</th><th>Note</th><th class="r">Amount</th><th>Receipt</th><th>Added by</th><th></th></tr>
      ${costs.map(c => `<tr><td>${fmtDate(c.date)}</td><td>${esc(c.type_label)}</td><td>${esc(c.vendor || '')}</td><td>${esc(c.note || '')}</td><td class="r num">${money(c.amount, true)}</td>
        <td>${receiptLinks(c.receipts) || `<label class="link small" style="cursor:pointer">＋ attach<input type="file" hidden accept="image/*,application/pdf" multiple data-attach="${c.id}"></label>`}</td>
        <td class="muted">${esc(c.created_by_name || '')}</td><td class="r"><button class="link danger small" data-delcost="${c.id}">Delete</button></td></tr>`).join('')}
      </table></div>` : '<p class="muted" style="margin:0">No costs yet. Add material, labor, dumpster, permit or other receipts for this job — your people can add them from their phones too.</p>'}
  </div>`;
}
function bindJobCosts(j, rerender) {
  const form = document.getElementById('cost-form');
  if (!form) return;
  document.getElementById('cost-add').onclick = () => { form.hidden = false; form.amount.focus(); };
  document.getElementById('cost-x').onclick = () => { form.hidden = true; };
  // the "parts orders" box only applies to Parts receipts; with several open orders, tick the ones from the vendor typed in
  const box = document.getElementById('rcv-box'), touched = new Set();
  if (box) {
    const sync = () => { box.hidden = form.category.value !== 'parts'; };
    form.category.onchange = sync; sync();
    box.querySelectorAll('[name=rcv]').forEach(c => c.addEventListener('change', () => touched.add(c.value)));
    const boxes = [...box.querySelectorAll('[name=rcv]')];
    if (boxes.length > 1) form.vendor.addEventListener('input', () => {
      const v = form.vendor.value.trim().toLowerCase(), word = v.split(/\s+/)[0] || '';
      boxes.forEach(c => { if (!touched.has(c.value)) c.checked = word.length > 2 && !!c.dataset.dealer && (c.dataset.dealer.includes(v) || v.includes(c.dataset.dealer) || c.dataset.dealer.split(/\s+/)[0] === word); });
    });
  }
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector('button.primary'); btn.disabled = true;
    try {
      const data = formData(form); delete data.receipt; delete data.rcv; delete data.rcv_notify;
      if (box && data.category === 'parts') { data.receive_ids = [...box.querySelectorAll('[name=rcv]:checked')].map(c => Number(c.value)); data.notify = box.querySelector('[name=rcv_notify]').checked; }
      const r = await api('POST', `/api/jobs/${j.id}/costs`, data);
      const n = await uploadReceiptFiles(`/api/job-costs/${r.id}/files`, form.receipt.files);
      toast(`Saved${n ? ` with ${n} receipt file${n > 1 ? 's' : ''}` : ''}${r.received ? ` · ${r.received} parts order${r.received > 1 ? 's' : ''} received${data.notify ? ', tech messaged' : ''}` : ''}`); rerender();
    } catch (err) { fail(err); btn.disabled = false; }
  };
  document.querySelectorAll('#costs-card [data-attach]').forEach(inp => inp.onchange = async () => {
    const n = await uploadReceiptFiles(`/api/job-costs/${inp.dataset.attach}/files`, inp.files); if (n) { toast('Receipt attached'); rerender(); }
  });
  document.querySelectorAll('#costs-card [data-delcost]').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this cost and its receipt?')) return;
    try { await api('DELETE', '/api/job-costs/' + b.dataset.delcost); toast('Deleted'); rerender(); } catch (err) { fail(err); }
  });
}

// ---- all receipts (bookkeeping) ----
const RF = { kind: 'all', month: null, with: true };
async function renderReceipts() {
  const isAdmin = ME.role === 'admin';
  if (!isAdmin && RF.kind === 'office') RF.kind = 'all';
  if (!RF.month) RF.month = META.today.slice(0, 7);
  const [y, m] = RF.month.split('-').map(Number);
  const from = RF.month === 'all' ? '' : `${RF.month}-01`, to = RF.month === 'all' ? '' : new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const rows = await api('GET', `/api/receipts?${new URLSearchParams({ kind: RF.kind, from, to, with: RF.with ? '1' : '0' })}`);
  const total = rows.reduce((t, r) => t + (r.amount || 0), 0);
  const months = Array.from({ length: 18 }, (_, i) => { const d = new Date(Date.UTC(Number(META.today.slice(0, 4)), Number(META.today.slice(5, 7)) - 1 - i, 1)); return d.toISOString().slice(0, 7); });
  $app.innerHTML = `
  <div class="page-head"><div><h1>Receipts</h1><div class="sub">Every receipt kept with a fleet expense, a customer job${isAdmin ? ' or the DC office' : ''}. Add them from a car's page, a job's page, the valet app (⋯ → Add a receipt)${isAdmin ? ', or Accounting → Office expenses' : ''}.</div></div>
    <div class="actions"><a class="btn primary" href="#/file/fleet">＋ Upload a fleet receipt</a>${isAdmin ? '<a class="btn primary" href="#/accounting/expenses">＋ Add an office receipt</a>' : ''}<button id="rc-csv">⬇ Download list (CSV)</button></div></div>
  <div class="card">
    <div class="toolbar">
      <select id="rc-month" style="width:auto;margin:0"><option value="all" ${RF.month === 'all' ? 'selected' : ''}>All dates</option>${months.map(mm => `<option value="${mm}" ${RF.month === mm ? 'selected' : ''}>${new Date(mm + '-15').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</option>`).join('')}</select>
      <div class="seg" id="rc-kind">${[['all', 'All'], ['fleet', 'Rental fleet'], ['job', 'Customer jobs']].concat(isAdmin ? [['office', 'DC office']] : []).map(([k, l]) => `<button data-k="${k}" class="${RF.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <label style="margin:0;display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" id="rc-with" ${RF.with ? 'checked' : ''} style="width:auto;margin:0"> Only entries with a receipt</label>
      <b style="margin-left:auto">${rows.length} · ${money(total, true)}</b>
    </div>
    ${rows.length ? `<div class="table-wrap"><table><tr><th>Date</th><th>For</th><th>Type</th><th>Vendor</th><th>Note</th><th class="r">Amount</th><th>Receipt</th><th>Added by</th></tr>
      ${rows.map(r => `<tr><td>${fmtDate(r.date)}</td><td><a href="${r.link}">${esc(r.for_label)}</a></td><td>${esc(r.type)}</td><td>${esc(r.vendor || '')}</td><td>${esc(r.note || '')}</td>
        <td class="r num">${money(r.amount, true)}</td><td>${receiptLinks(r.receipts) || '<span class="muted">—</span>'}</td><td class="muted">${esc(r.by || '')}</td></tr>`).join('')}
    </table></div>` : '<p class="muted">No receipts for this period.</p>'}
  </div>`;
  document.getElementById('rc-month').onchange = e => { RF.month = e.target.value; renderReceipts().catch(fail); };
  document.getElementById('rc-with').onchange = e => { RF.with = e.target.checked; renderReceipts().catch(fail); };
  document.querySelectorAll('#rc-kind button').forEach(b => b.onclick = () => { RF.kind = b.dataset.k; renderReceipts().catch(fail); });
  document.getElementById('rc-csv').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Date', 'For', 'Fleet, job or office', 'Type', 'Vendor', 'Note', 'Amount', 'Receipt links', 'Added by'].map(q).join(',')]
      .concat(rows.map(r => [r.date, r.for_label, ({ fleet: 'Rental fleet', job: 'Customer job', office: 'DC office' })[r.kind] || r.kind, r.type, r.vendor, r.note, r.amount, r.receipts.map(f => location.origin + f.url).join(' '), r.by].map(q).join(',')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    a.download = `receipts-${RF.month}.csv`; a.click();
  };
}
