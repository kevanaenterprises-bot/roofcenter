// Parts orders and body shop requests — the shop's two Google Forms, built into each job.
// Uses helpers from app.js (api, esc, toast, fail, fmtStamp, formData, $app, META) and integrations.js (modal).

let PARTS_FORM = null;
const partsForm = async () => PARTS_FORM || (PARTS_FORM = await api('GET', '/api/parts/form'));
const PR_BADGE = { requested: 'soon', ordered: 'shop', received: 'ok', done: 'ok', canceled: 'retired' };
const prStatusSelect = (r, statuses) => `<select class="pr-status st-${r.status}" data-pr="${r.id}" style="width:auto;margin:0;padding:4px 8px">${Object.entries(statuses).map(([k, l]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const prWhat = r => r.kind === 'parts'
  ? [...r.parts, r.other_part && 'Other: ' + r.other_part, r.misc_parts && 'Misc: ' + r.misc_parts].filter(Boolean).join(', ')
  : r.reason || '';

// Same colors as the sheet's PARTS tab: yellow = ordered, green = here, blue = glass
const PR_COLOR = { green: '#d9f7d9', blue: '#d6f6f6', yellow: '#fff6bf' };
const prColor = r => (r.kind !== 'parts' ? '' : ['received', 'done'].includes(r.status) ? 'green' : r.glass ? 'blue' : r.status === 'ordered' ? 'yellow' : '');
const prRowStyle = r => (PR_COLOR[prColor(r)] ? ` style="background:${PR_COLOR[prColor(r)]}"` : '');
// Photos of the needed parts (public/partphotos.js), with "＋ Photo" to add more to an order already sent
const prPhotoCell = r => r.kind !== 'parts' ? '' : `${DCPartPhotos.thumbs(r)}<button class="link small" data-prphoto="${r.id}" style="margin-top:4px">📷 ${r.photos?.length ? 'Add photo' : 'Add photos'}</button>`;
function bindPrPhotos(root, rerender) {
  root.querySelectorAll('[data-prphoto]').forEach(b => b.onclick = () => DCPartPhotos.addLater(b.dataset.prphoto, rerender));
}
// "Parts ordered" / "Parts ETA" / "Dealership" / "Parts Salesman" / "Parts Store Phone" (the same columns as the sheet's PARTS tab)
const prOrderInfo = r => r.kind !== 'parts' ? '' : `<div class="help pr-ord" data-prord="${r.id}" style="cursor:pointer" title="Click to edit">${r.glass ? '<b>🪟 Glass</b> · ' : ''}${[r.ordered_note && 'Ordered ' + esc(r.ordered_note), r.eta && 'ETA ' + esc(r.eta), r.dealership && esc(r.dealership), r.salesman && '👤 ' + esc(r.salesman), r.store_phone && '☎ ' + esc(r.store_phone)].filter(Boolean).join(' · ') || '<span class="link small">＋ ordered / ETA / dealer</span>'}${r.ordered_note || r.eta || r.dealership || r.salesman ? ' <span class="link small">✎ edit</span>' : ''}</div>`;
function bindPrOrder(root, rows, rerender) {
  root.querySelectorAll('[data-prord]').forEach(el => el.onclick = () => {
    const r = rows.find(x => x.id === Number(el.dataset.prord)); if (!r) return;
    const m = modal(`<h2>Parts ordered · Job ${esc(r.job_no || '')}</h2>
      <form id="prof" autocomplete="off">
        <label>Parts ordered<input name="ordered_note" value="${esc(r.ordered_note || '')}" placeholder="e.g. ${esc(new Date().toLocaleDateString('en-US'))} MH"></label>
        <label>Parts ETA<input name="eta" value="${esc(r.eta || '')}" placeholder="e.g. 12/5, or 12/5 RECEIVED"></label>
        <label>Dealership<input name="dealership" value="${esc(r.dealership || '')}"></label>
        <div class="row"><div><label>Parts salesman<input name="salesman" value="${esc(r.salesman || '')}" placeholder="who you ordered from"></label></div>
          <div><label>Parts store phone<input name="store_phone" type="tel" value="${esc(r.store_phone || '')}"></label></div></div>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="glass" ${r.glass ? 'checked' : ''} style="width:auto;margin:0"> Glass order <span class="help">(blue on the Google Sheet)</span></label>
        <div class="actions"><button class="primary">Save</button><button type="button" id="prox">Cancel</button></div>
      </form>`);
    m.el.querySelector('#prox').onclick = m.close;
    m.el.querySelector('#prof').onsubmit = async e => {
      e.preventDefault();
      try { await api('PATCH', '/api/part-requests/' + r.id, { ...formData(e.target), glass: e.target.glass.checked }); m.close(); toast('Saved'); rerender(); } catch (err) { fail(err); }
    };
  });
}

// ---- the dealer: orders emailed from service@ and the dealer's replies (src/dealer-orders.js) ----
const prDealer = r => {
  if (r.kind !== 'parts' || !['admin', 'office'].includes(ME.role)) return '';
  const reply = r.dealer_reply_at ? `<button class="small${r.dealer_reply_seen ? '' : ' primary'}" data-prmail="${r.id}">${r.dealer_reply_seen ? '💬 Emails' : '💬 New reply'}</button>` : '';
  if (r.dealer_sent_at) return `<div class="help" style="margin-top:4px">✉️ Emailed to <b>${esc(r.dealership || 'dealer')}</b> ${fmtStamp(r.dealer_sent_at)} ${reply || `<button class="link small" data-prmail="${r.id}">view</button>`}</div>`;
  const open = ['requested', 'ordered'].includes(r.status);
  return `${r.dealer_note ? `<div class="help" style="margin-top:4px;color:#9a6700">⚠ ${esc(r.dealer_note)}</div>` : ''}${open || reply ? `<div style="margin-top:4px">${open ? `<button class="small" data-prsend="${r.id}">✉️ Send to dealer</button> ` : ''}${reply}</div>` : ''}`;
};
function bindPrDealer(root, rows, rerender) {
  root.querySelectorAll('[data-prmail]').forEach(b => b.onclick = async () => {
    try {
      const d = await api('GET', `/api/part-requests/${b.dataset.prmail}/emails`);
      const m = modal(`<h2>Emails with the dealer</h2>
        ${d.emails.length ? d.emails.map(e => `<div class="card" style="margin:0 0 10px;${e.direction === 'in' ? 'border-left:4px solid #2f6feb' : 'background:#f7f8fa'}">
          <div class="help"><b>${e.direction === 'in' ? esc(e.from_addr) : 'Sent to ' + esc(e.to_addr)}</b> · ${fmtStamp(e.created_at)}${e.sent_by && e.direction === 'out' ? ' · by ' + esc(e.sent_by) : ''}</div>
          <div style="white-space:pre-wrap;margin-top:6px">${esc(e.body || '')}</div>
          ${e.documents.length ? `<div style="margin-top:6px">${e.documents.map(x => `<a href="/api/documents/${x.id}/file" target="_blank">📎 ${esc(x.filename)}</a>`).join(' ')}</div>` : ''}</div>`).join('') : '<p class="muted">No emails yet.</p>'}
        <p class="help">To answer the dealer, reply from the ${'service@'} mailbox (webmail) — keep the [DC-…] in the subject and the reply lands here too.</p>
        <div class="actions"><button id="pmx">Close</button></div>`);
      m.el.querySelector('#pmx').onclick = () => { m.close(); rerender(); };
    } catch (e) { fail(e); }
  });
  root.querySelectorAll('[data-prsend]').forEach(b => b.onclick = async () => {
    try {
      const d = await api('GET', `/api/part-requests/${b.dataset.prsend}/dealer`);
      if (!d.configured) return fail(new Error("The service@ mailbox isn't connected yet — an admin adds MAILBOX_USER and MAILBOX_PASS in Railway."));
      if (!d.dealers.length) { toast('Add the dealerships first: Customers → Vendors, type "Parts supplier", with their email'); location.hash = '#/vendors'; return; }
      const m = modal(`<h2>✉️ Send to dealer</h2>
        <p style="margin-top:0"><b>${esc(d.vehicle || '')}</b></p>
        <form id="psf"><label>VIN<input name="vin" value="${esc(d.vin || '')}" maxlength="20" style="text-transform:uppercase"></label>
          ${d.vin_ok ? '' : '<div class="help" style="color:#b42318;margin:-6px 0 10px">This VIN doesn\'t check out — compare it with the car before sending.</div>'}
          <label>Dealer<select name="vendor_id" required>${d.suggested ? '' : '<option value="">Pick a dealer…</option>'}${d.dealers.map(v => `<option value="${v.id}" ${v.id === d.suggested ? 'selected' : ''}>${esc(v.name)}${v.makes ? ' — ' + esc(v.makes) : ''}${v.email ? '' : ' (no email!)'}</option>`).join('')}</select></label>
          <div class="help">Emailed from the service@ mailbox. Their reply shows up on this order and in the job chat.</div>
          <div class="actions"><button class="primary">Send</button><button type="button" id="psx">Cancel</button></div></form>`);
      m.el.querySelector('#psx').onclick = m.close;
      m.el.querySelector('#psf').onsubmit = async e => {
        e.preventDefault(); const btn = e.target.querySelector('.primary'); btn.disabled = true; btn.textContent = 'Sending…';
        try { const r = await api('POST', `/api/part-requests/${b.dataset.prsend}/send-dealer`, formData(e.target)); m.close(); toast(`Sent to ${r.vendor}`); rerender(); }
        catch (err) { fail(err); btn.disabled = false; btn.textContent = 'Send'; }
      };
    } catch (e) { fail(e); }
  });
}

// ---- job page card ----
let PR_CARD_ROWS = [];
async function partsCard(j) {
  const [rows, f] = await Promise.all([api('GET', `/api/jobs/${j.id}/part-requests`), partsForm()]);
  PR_CARD_ROWS = rows.map(r => ({ ...r, job_no: j.job_no || j.number }));
  return `<div class="card" id="parts-card">
    <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">Parts &amp; body shop</h2>
      <button class="small primary" id="pr-parts">＋ Parts order</button><button class="small" id="pr-body">＋ Body shop request</button></div>
    ${rows.length ? `<div class="table-wrap"><table><tr><th>Sent</th><th>Form</th><th>Tech</th><th>What</th><th>Status</th></tr>
      ${rows.map(r => `<tr${prRowStyle(r)}><td class="muted" style="white-space:nowrap">${fmtStamp(r.created_at)}<div class="help">${esc(r.created_by_name || '')}</div></td>
        <td>${esc(r.kind_label)}${r.emailed_to ? `<div class="help">✉ ${esc(r.emailed_to)}</div>` : ''}</td><td>${esc(r.tech || '')}</td>
        <td style="max-width:420px">${esc(prWhat(r))}${r.supp_parts ? `<div class="help">Supp: ${esc(r.supp_parts)}</div>` : ''}${r.mouldings.length ? `<div class="help">Mouldings: ${esc(r.mouldings.join(', '))}</div>` : ''}${r.prior_damage ? `<div class="help">Prior damage: ${esc(r.prior_damage)}</div>` : ''}${r.ccc_photos ? `<div class="help">Photos in CCC: ${esc(r.ccc_photos)}</div>` : ''}${prPhotoCell(r)}</td>
        <td>${prStatusSelect(r, f.statuses)}${r.status_by ? `<div class="help">${esc(r.status_by)}</div>` : ''}${prOrderInfo({ ...r, job_no: j.job_no || j.number })}${prDealer(r)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted" style="margin:0">No parts orders or body shop requests yet for this job.</p>'}
  </div>`;
}
function bindPartsCard(j, rerender) {
  const a = document.getElementById('pr-parts'); if (!a) return;
  a.onclick = () => partsRequestForm(j, 'parts', rerender);
  document.getElementById('pr-body').onclick = () => partsRequestForm(j, 'bodyshop', rerender);
  bindPrStatus(document.getElementById('parts-card'), rerender);
  bindPrOrder(document.getElementById('parts-card'), PR_CARD_ROWS, rerender);
  bindPrDealer(document.getElementById('parts-card'), PR_CARD_ROWS, rerender);
  bindPrPhotos(document.getElementById('parts-card'), rerender);
}
function bindPrStatus(root, rerender) {
  root.querySelectorAll('[data-pr]').forEach(s => s.onchange = async () => {
    try { await api('PATCH', '/api/part-requests/' + s.dataset.pr, { status: s.value }); toast('Status updated'); rerender(); } catch (e) { fail(e); }
  });
}

// ---- the forms ----
async function partsRequestForm(j, kind, rerender) {
  const f = await partsForm();
  const vehicle = j.vehicle || [j.cust_year, j.cust_make, j.cust_model].filter(Boolean).join(' ');
  const tl = `<datalist id="pr-techs">${f.techs.map(t => `<option value="${esc(t)}">`).join('')}</datalist>`;
  const head = `<div class="row">
      <div style="max-width:140px"><label>Job #<input value="${esc(j.number || j.job_no || '')}" disabled></label></div>
      <div><label>Tech${kind === 'parts' ? ' *' : ''}<input name="tech" list="pr-techs" value="${esc(j.tech || '')}" ${kind === 'parts' ? 'required' : ''}></label>${tl}</div>
      <div><label>${kind === 'parts' ? 'Make / model *' : 'Vehicle'}<input name="vehicle" value="${esc(vehicle)}" ${kind === 'parts' ? 'required' : ''}></label></div>
    </div>
    <div class="row"><div><label>VIN${kind === 'parts' ? ' *' : ''}<input name="vin" value="${esc(j.cust_vin || '')}" maxlength="20" style="text-transform:uppercase" ${kind === 'parts' ? 'required' : ''}></label></div></div>`;
  const body = kind === 'parts' ? `
    <fieldset><legend>Check parts that apply</legend>
      <div class="pr-checks">${f.parts.map(p => `<label class="chk"><input type="checkbox" name="parts" value="${esc(p)}"> ${esc(p)}</label>`).join('')}</div>
      <label style="margin-top:8px">Other<input name="other_part" placeholder="Any other part"></label>
    </fieldset>
    <label>Which parts (if any) do we need to supp for?<input name="supp_parts"></label>
    <label>Misc parts<input name="misc_parts"></label>
    <label>Note prior damage<input name="prior_damage"></label>
    <fieldset><legend>Type of mouldings</legend>
      <div class="pr-checks" style="grid-template-columns:repeat(3,auto);justify-content:start;gap:6px 24px">${f.mouldings.map(m => `<label class="chk"><input type="checkbox" name="mouldings" value="${m}"> ${m}</label>`).join('')}
        <label class="chk">Other <input name="moulding_other" style="width:160px;margin:0 0 0 6px"></label></div>
    </fieldset>`
    : `<label>Reason body shop needed *<textarea name="reason" rows="3" required></textarea></label>
    <fieldset><legend>Did you upload photos to CCC?</legend>
      <label class="chk"><input type="radio" name="ccc_photos" value="Yes"> Yes</label>
      <label class="chk">Other <input name="ccc_other" style="width:220px;margin:0 0 0 6px"></label>
    </fieldset>`;
  const pf = kind === 'parts' ? DCPartPhotos.field() : null;
  const m = modal(`<h2>${kind === 'parts' ? '📦 Parts order' : '🛠 Body shop request'} · Job ${esc(j.number || j.job_no || '')}</h2>
    <form id="prf" autocomplete="off">${head}${body}${pf ? pf.html : ''}
      <label>Notes<textarea name="notes" rows="2"></textarea></label>
      <div class="actions"><button class="primary">Send</button><button type="button" id="prx">Cancel</button>
        <span class="help" id="pr-to" style="margin-left:auto"></span></div>
    </form>`, true);
  const form = m.el.querySelector('#prf');
  const photos = pf ? pf.bind(form) : null;
  if (form.vin) DCVin.attach(form.vin, { fields: kind === 'parts' ? { vehicle: 'vehicle' } : {} });
  m.el.querySelector('#prx').onclick = m.close;
  if (ME.role === 'admin') api('GET', '/api/settings').then(s => {
    const to = s[kind === 'parts' ? 'parts_email' : 'bodyshop_email'];
    m.el.querySelector('#pr-to').innerHTML = to ? `Emails to ${esc(to)}` : `<a href="#/settings">Set who gets these by email</a>`;
  }).catch(() => {});
  form.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const data = Object.fromEntries(fd.entries());
    data.kind = kind; data.parts = fd.getAll('parts'); data.mouldings = fd.getAll('mouldings');
    if (kind === 'bodyshop') data.ccc_photos = data.ccc_other ? data.ccc_other : (data.ccc_photos || '');
    const btn = form.querySelector('button.primary'); btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await api('POST', `/api/jobs/${j.id}/part-requests`, data);
      const files = photos ? photos.files() : [];
      let photoNote = '';
      if (files.length) {
        try { const n = await DCPartPhotos.upload(r.id, files, (d, t) => { btn.textContent = `Uploading photos… ${d}/${t}`; }); photoNote = ` · ${n} photo${n === 1 ? '' : 's'} added${n < files.length ? ` (${files.length - n} didn't upload — add them again from the order)` : ''}`; }
        catch (e) { photoNote = ` · photos didn't upload (${e.message}) — add them again from the order`; }
      }
      m.close();
      toast((r.dealer ? `Parts order emailed to ${r.dealer}` : `${kind === 'parts' ? 'Parts order' : 'Body shop request'} sent${r.emailed_to ? ' to ' + r.emailed_to : ''}${!r.email_set ? ' (saved to the job — no email address set up yet)' : ''}${r.dealer_note ? ' — ' + r.dealer_note : ''}`) + photoNote);
      rerender();
    } catch (err) { fail(err); btn.disabled = false; btn.textContent = 'Send'; }
  };
}

// ---- the Parts page: orders & requests · parts catalog · by vehicle ----
const PRF = { status: 'open', kind: '', tab: 'orders', q: '', make: '', year: '' };
const PARTS_TABS = [['orders', 'Orders & requests'], ['catalog', 'Parts catalog'], ['vehicles', 'By vehicle'], ['vendors', 'Vendors']];
async function renderPartsPage() {
  const tabs = `<div class="seg" id="pp-tab" style="margin-bottom:14px">${PARTS_TABS.map(([k, l]) => `<button data-k="${k}" class="${PRF.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const bindTabs = () => document.querySelectorAll('#pp-tab button').forEach(b => b.onclick = () => { PRF.tab = b.dataset.k; renderPartsPage().catch(fail); });
  if (PRF.tab === 'catalog' || PRF.tab === 'vehicles') { await renderPartsCatalog(tabs); bindTabs(); return; }
  // parts suppliers and body shops (the same list as Jobs → Vendors), with their contact, phone and email
  if (PRF.tab === 'vendors') {
    await renderVendors({ only: ['parts', 'body_shop'], after: bindTabs,
      head: `<div class="page-head"><div><h1>Parts &amp; body shop</h1><div class="sub">Parts suppliers and body shops — the same list as <a href="#/vendors">Jobs → Vendors</a>. A parts supplier with its makes and an email gets the techs' parts orders for those makes by email.</div></div></div>${tabs}` });
    return;
  }
  const [rows, f] = await Promise.all([api('GET', `/api/part-requests?${new URLSearchParams({ status: PRF.status, kind: PRF.kind })}`), partsForm()]);
  $app.innerHTML = `
  <div class="page-head"><div><h1>Parts &amp; body shop</h1><div class="sub">Every parts order and body shop request sent from a job. Send new ones from the job's page. Colors match the Google Sheet: <span style="background:#fff6bf;padding:0 4px">ordered</span> <span style="background:#d9f7d9;padding:0 4px">here</span> <span style="background:#d6f6f6;padding:0 4px">glass</span>.</div></div></div>
  ${tabs}
  <div class="card">
    <div class="toolbar">
      <div class="seg" id="pr-st">${[['open', 'Open'], ['requested', 'Requested'], ['ordered', 'Ordered'], ['received', 'Received'], ['all', 'All']].map(([k, l]) => `<button data-k="${k}" class="${PRF.status === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="seg" id="pr-kind">${[['', 'Both'], ['parts', 'Parts'], ['bodyshop', 'Body shop']].map(([k, l]) => `<button data-k="${k}" class="${PRF.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <b style="margin-left:auto">${rows.length}</b>
    </div>
    ${rows.length ? `<div class="table-wrap"><table><tr><th>Sent</th><th>Job</th><th>Form</th><th>Vehicle / VIN</th><th>Tech</th><th>What</th><th>Status</th></tr>
      ${rows.map(r => `<tr${prRowStyle(r)}><td class="muted" style="white-space:nowrap">${fmtStamp(r.created_at)}<div class="help">${esc(r.created_by_name || '')}</div></td>
        <td><a href="#/jobs/${r.job_id}"><b>${esc(r.job_no || '')}</b></a><div class="help">${esc(r.customer_name)}</div></td>
        <td>${esc(r.kind_label)}</td><td>${esc(r.vehicle || '')}<div class="help">${esc(r.vin || '')}</div></td><td>${esc(r.tech || '')}</td>
        <td style="max-width:380px">${esc(prWhat(r))}${r.supp_parts ? `<div class="help">Supp: ${esc(r.supp_parts)}</div>` : ''}${r.mouldings.length ? `<div class="help">Mouldings: ${esc(r.mouldings.join(', '))}</div>` : ''}${r.prior_damage ? `<div class="help">Prior damage: ${esc(r.prior_damage)}</div>` : ''}${r.notes ? `<div class="help">Notes: ${esc(r.notes)}</div>` : ''}${prPhotoCell(r)}</td>
        <td>${prStatusSelect(r, f.statuses)}${r.status_by ? `<div class="help">${esc(r.status_by)}</div>` : ''}${prOrderInfo(r)}${prDealer(r)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">Nothing here.</p>'}
  </div>`;
  bindTabs();
  document.querySelectorAll('#pr-st button').forEach(b => b.onclick = () => { PRF.status = b.dataset.k; renderPartsPage().catch(fail); });
  document.querySelectorAll('#pr-kind button').forEach(b => b.onclick = () => { PRF.kind = b.dataset.k; renderPartsPage().catch(fail); });
  bindPrStatus($app, () => renderPartsPage().catch(fail));
  bindPrOrder($app, rows, () => renderPartsPage().catch(fail));
  bindPrDealer($app, rows, () => renderPartsPage().catch(fail));
  bindPrPhotos($app, () => renderPartsPage().catch(fail));
}

// ---- parts catalog: every part read off the parts receipts on jobs ----
const pcCar = r => [r.year, r.make, r.model].filter(Boolean).join(' ');
const pcPrice = r => r.unit_price ?? (r.total !== null && r.qty ? r.total / r.qty : r.total);
const pcKey = r => (r.part_number || '').toUpperCase() || String(r.description || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
async function renderPartsCatalog(tabs) {
  const d = await api('GET', `/api/parts-catalog?${new URLSearchParams({ q: PRF.q, make: PRF.make, year: PRF.year })}`);
  const rows = d.rows, byVehicle = PRF.tab === 'vehicles';
  const total = rows.reduce((t, r) => t + (r.total || 0), 0);
  const readBtn = d.ai ? `<button class="primary" id="pc-read" ${d.unread ? '' : 'disabled'}>🧾 Read parts receipts${d.unread ? ` (${d.unread} new)` : ' — all read'}</button>` : '';
  $app.innerHTML = `
  <div class="page-head"><div><h1>Parts &amp; body shop</h1><div class="sub">The parts catalog is built from the receipts on each job: add a receipt under <b>Job costs &amp; receipts</b> with type <b>Parts</b> and its parts show up here with the job #, the car and the price.</div></div>
    <div class="actions">${readBtn}<button id="pc-add">＋ Add a part by hand</button></div></div>
  ${tabs}
  ${!d.ai ? `<div class="alert amber">Reading receipts needs the AI service that Ask Penny uses — an admin adds <b>OMNI_API_KEY</b> (OmniRoute) in Railway. Parts can still be added by hand.</div>` : ''}
  ${d.errors.length ? `<div class="alert amber"><b>${d.errors.length} receipt${d.errors.length > 1 ? 's' : ''} couldn't be read.</b> <button class="link small" id="pc-retry">Try again</button>
    <ul style="margin:6px 0 0">${d.errors.slice(0, 5).map(e => `<li><a href="#/jobs/${e.job_id}">Job ${esc(e.job_no || '')}</a> — <a href="/api/receipt-files/${e.receipt_file_id}" target="_blank">receipt</a>: ${esc(e.error || '')}</li>`).join('')}</ul></div>` : ''}
  <div class="card">
    <div class="toolbar">
      <input id="pc-q" placeholder="Search part, part #, car, vendor, job #…" value="${esc(PRF.q)}" style="flex:1;min-width:200px;margin:0">
      <select id="pc-make" style="width:auto;margin:0"><option value="">All makes</option>${d.makes.map(m => `<option ${PRF.make === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>
      <input id="pc-year" placeholder="Year" inputmode="numeric" value="${esc(PRF.year)}" style="width:80px;margin:0">
      <b style="margin-left:auto">${rows.length} part line${rows.length === 1 ? '' : 's'} · ${money(total, true)}</b>
    </div>
    ${!rows.length ? `<p class="muted">${PRF.q || PRF.make || PRF.year ? 'No parts match.' : 'No parts yet. Parts receipts on jobs are read in here' + (d.unread ? ' — press <b>Read parts receipts</b> to read the ones already added.' : '.')}</p>`
      : byVehicle ? pcVehicles(rows) : pcTable(rows)}
  </div>`;
  const reload = () => renderPartsCatalog(tabs).then(() => document.querySelectorAll('#pp-tab button').forEach(b => b.onclick = () => { PRF.tab = b.dataset.k; renderPartsPage().catch(fail); })).catch(fail);
  let t; document.getElementById('pc-q').oninput = e => { clearTimeout(t); t = setTimeout(() => { PRF.q = e.target.value; reload().then(() => { const i = document.getElementById('pc-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
  document.getElementById('pc-make').onchange = e => { PRF.make = e.target.value; reload(); };
  document.getElementById('pc-year').onchange = e => { PRF.year = e.target.value.trim(); reload(); };
  document.getElementById('pc-add').onclick = () => pcForm(null, reload);
  const read = async (retry) => {
    const b = document.getElementById('pc-read'); if (b) b.disabled = true;
    let items = 0, read = 0, failed = 0;
    try {
      for (let i = 0; i < 200; i++) {
        const r = await api('POST', '/api/parts-catalog/read', { retry_errors: retry });
        items += r.items; read += r.read; failed += r.failed;
        if (b) b.textContent = `Reading… ${read + failed} done, ${r.left} left`;
        if (!r.left || (!r.read && !r.failed)) break;
      }
      toast(`Read ${read} receipt${read === 1 ? '' : 's'} — ${items} part line${items === 1 ? '' : 's'} added${failed ? ` · ${failed} couldn't be read` : ''}`, failed && !read);
    } catch (e) { fail(e); }
    reload();
  };
  const rb = document.getElementById('pc-read'); if (rb) rb.onclick = () => read(false);
  const rt = document.getElementById('pc-retry'); if (rt) rt.onclick = () => read(true);
  $app.querySelectorAll('[data-pcedit]').forEach(b => b.onclick = () => pcForm(rows.find(r => r.id === Number(b.dataset.pcedit)), reload));
  $app.querySelectorAll('[data-pcdel]').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this part from the catalog? (The receipt stays on the job.)')) return;
    try { await api('DELETE', '/api/parts-catalog/' + b.dataset.pcdel); toast('Deleted'); reload(); } catch (e) { fail(e); }
  });
  $app.querySelectorAll('[data-pcrow]').forEach(tr => tr.onclick = () => { PRF.tab = 'catalog'; PRF.q = tr.dataset.pcrow; renderPartsPage().catch(fail); });
}
function pcTable(rows) {
  return `<div class="table-wrap"><table><tr><th>Date</th><th>Job #</th><th>Vehicle</th><th>Part</th><th>Part #</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Total</th><th>Vendor</th><th>Receipt</th><th></th></tr>
    ${rows.map(r => `<tr><td style="white-space:nowrap">${r.date ? fmtDate(r.date) : '—'}</td>
      <td>${r.job_id ? `<a href="#/jobs/${r.job_id}"><b>${esc(r.job_no || '')}</b></a>` : esc(r.job_no || '—')}</td>
      <td>${esc(pcCar(r) || '—')}${r.vin ? `<div class="help">${esc(r.vin)}</div>` : ''}</td>
      <td>${esc(r.description || '')}${r.source === 'manual' ? ' <span class="help">(by hand)</span>' : ''}${r.edited_by ? `<div class="help">edited by ${esc(r.edited_by)}</div>` : ''}</td>
      <td style="white-space:nowrap">${esc(r.part_number || '')}</td><td class="r num">${r.qty ?? ''}</td>
      <td class="r num">${pcPrice(r) !== null && pcPrice(r) !== undefined ? money(pcPrice(r), true) : ''}</td><td class="r num">${r.total !== null ? money(r.total, true) : ''}</td>
      <td>${esc(r.vendor || '')}${r.invoice_no ? `<div class="help">#${esc(r.invoice_no)}</div>` : ''}</td>
      <td>${r.receipt_url ? `<a href="${r.receipt_url}" target="_blank" class="rcpt">${r.receipt_pdf ? '📄' : '🧾'}</a>` : ''}</td>
      <td style="white-space:nowrap"><button class="link small" data-pcedit="${r.id}">Edit</button> <button class="link danger small" data-pcdel="${r.id}">Delete</button></td></tr>`).join('')}
  </table></div>`;
}
// Grouped by make, then year + model: each part bought for that car, how often, and what it cost
function pcVehicles(rows) {
  const makes = new Map();
  for (const r of rows) {
    const mk = r.make || 'Unknown make', car = [r.year || '', r.model || ''].join(' ').trim() || 'Year / model unknown';
    if (!makes.has(mk)) makes.set(mk, new Map());
    const cars = makes.get(mk); if (!cars.has(car)) cars.set(car, { year: r.year || 0, model: r.model || '', parts: new Map() });
    const parts = cars.get(car).parts, k = pcKey(r) || '?';
    if (!parts.has(k)) parts.set(k, { description: r.description, part_number: r.part_number, n: 0, prices: [], last: null, jobs: new Set() });
    const p = parts.get(k); p.n += r.qty || 1; if (pcPrice(r) !== null && pcPrice(r) !== undefined) p.prices.push(pcPrice(r));
    if (!p.last || (r.date || '') > (p.last.date || '')) p.last = r;
    if (r.job_no) p.jobs.add(r.job_no);
    if (!p.part_number && r.part_number) p.part_number = r.part_number;
  }
  return [...makes.entries()].sort(([a], [b]) => (a === 'Unknown make') - (b === 'Unknown make') || a.localeCompare(b)).map(([mk, cars]) => `
    <h2 style="margin:18px 0 6px">${esc(mk)} <span class="muted" style="font-weight:400;font-size:.8em">${[...cars.values()].reduce((t, c) => t + c.parts.size, 0)} parts</span></h2>
    ${[...cars.entries()].sort(([, a], [, b]) => b.year - a.year || a.model.localeCompare(b.model)).map(([car, c]) => `
      <div style="margin:0 0 14px 0"><div style="font-weight:600;margin:8px 0 4px">${c.year || c.model ? esc([c.year || '', mk === 'Unknown make' ? '' : mk, c.model].filter(Boolean).join(' ')) : esc(car)}</div>
      <div class="table-wrap"><table><tr><th>Part</th><th>Part #</th><th class="r">Times bought</th><th class="r">Last price</th><th class="r">Low – high</th><th>Last bought</th><th>Jobs</th></tr>
        ${[...c.parts.values()].sort((a, b) => String(a.description).localeCompare(String(b.description))).map(p => {
          const lo = Math.min(...p.prices), hi = Math.max(...p.prices), lp = p.last && pcPrice(p.last);
          return `<tr class="click" data-pcrow="${esc(p.part_number || p.description || '')}" title="Show every purchase of this part"><td>${esc(p.description || '')}</td><td style="white-space:nowrap">${esc(p.part_number || '')}</td><td class="r num">${p.n}</td>
          <td class="r num">${lp !== null && lp !== undefined ? money(lp, true) : '—'}</td><td class="r num">${p.prices.length > 1 && lo !== hi ? `${money(lo, true)} – ${money(hi, true)}` : ''}</td>
          <td style="white-space:nowrap">${p.last?.date ? fmtDate(p.last.date) : ''}${p.last?.vendor ? `<div class="help">${esc(p.last.vendor)}</div>` : ''}</td><td>${esc([...p.jobs].join(', '))}</td></tr>`;
        }).join('')}</table></div></div>`).join('')}`).join('');
}
function pcForm(r, done) {
  const v = k => esc(r?.[k] ?? '');
  const m = modal(`<h2>${r ? 'Edit part' : 'Add a part by hand'}</h2>
    <form id="pcf" autocomplete="off">
      <div class="row"><div style="flex:2"><label>Part *<input name="description" value="${v('description')}" required></label></div><div><label>Part #<input name="part_number" value="${v('part_number')}"></label></div></div>
      <div class="row"><div><label>Qty<input name="qty" inputmode="decimal" value="${v('qty')}"></label></div><div><label>Price each ($)<input name="unit_price" inputmode="decimal" value="${v('unit_price')}"></label></div>
        <div><label>Line total ($)<input name="total" inputmode="decimal" value="${v('total')}" placeholder="qty × price"></label></div></div>
      <div class="row"><div><label>Vendor<input name="vendor" value="${v('vendor')}"></label></div><div><label>Invoice #<input name="invoice_no" value="${v('invoice_no')}"></label></div><div><label>Date<input type="date" name="date" value="${v('date') || (r ? '' : META.today)}"></label></div></div>
      <div class="row"><div><label>Job #<input name="job_no" value="${v('job_no')}" placeholder="fills in the car"></label></div><div><label>Year<input name="year" inputmode="numeric" value="${v('year')}"></label></div>
        <div><label>Make<input name="make" value="${v('make')}"></label></div><div><label>Model<input name="model" value="${v('model')}"></label></div></div>
      <div class="actions"><button class="primary">Save</button><button type="button" id="pcx">Cancel</button></div>
    </form>`, true);
  const form = m.el.querySelector('#pcf');
  m.el.querySelector('#pcx').onclick = m.close;
  form.onsubmit = async e => {
    e.preventDefault();
    try { await api(r ? 'PATCH' : 'POST', '/api/parts-catalog' + (r ? '/' + r.id : ''), formData(form)); m.close(); toast(r ? 'Saved' : 'Part added'); done(); } catch (err) { fail(err); }
  };
}
