// Job documents, Send to adjuster, CCC estimate import, QuickBooks — office console screens.
// Uses helpers from app.js (api, esc, toast, fail, ME, META, fmtStamp, formData) and grid.js (G).

function modal(html, wide) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><button class="modal-x" aria-label="Close">✕</button>${html}</div>`;
  const close = () => bg.remove();
  bg.querySelector('.modal-x').onclick = close;
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
  document.body.appendChild(bg);
  return { el: bg.querySelector('.modal'), close };
}
const fileSize = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const fileIcon = m => /pdf/.test(m) ? '📄' : /image/.test(m) ? '🖼️' : /sheet|excel|csv/.test(m) ? '📊' : /xml/.test(m) ? '🧾' : '📎';
async function uploadFile(url, file) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

// ---------- Documents card on the job page ----------
async function documentsCard(job) {
  const d = await api('GET', `/api/jobs/${job.id}/documents`);
  return `<div class="card" id="docs-card">
    <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">Documents (${d.documents.length})</h2>
      <button class="small primary" id="doc-scan" title="Scan paperwork with the camera: the page is cropped, straightened and saved as a PDF named with the job number">📷 Scan</button>
      <button class="small" id="ccc-into-job" title="Xactimate or Symbility estimate / supplement PDF from the adjuster">🧾 Import insurance estimate</button>
      <button class="small primary" id="send-adj">✉️ Send to adjuster…</button></div>
    <label class="dropzone" id="dropzone"><input type="file" id="docfile" multiple hidden>
      <b>Drop files here</b> or click to upload — estimates, supplements, check photos, invoices, letters (up to 30 MB each)</label>
    ${d.documents.length ? `<div class="table-wrap"><table class="docs"><tr><th>File</th><th>Type</th><th>Note</th><th>Added</th><th></th></tr>
      ${d.documents.map(x => `<tr data-doc="${x.id}">
        <td><a href="${x.url}" target="_blank">${fileIcon(x.mime)} ${esc(x.filename)}</a>${isOfficeUser() ? ` <button class="small" data-rename title="Rename" style="padding:0 6px">✎</button>` : ''}<div class="help">${fileSize(x.size)}${x.source === 'ccc' ? ' · from CCC' : x.source === 'valet' ? ' · from valet app' : ''}</div>${x.read ? `<div class="help">📖 ${readLine(x.read)}</div>` : ''}</td>
        <td><select data-kind style="width:auto;margin:0">${Object.entries(d.kinds).map(([k, l]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
        <td><input data-note value="${esc(x.note || '')}" placeholder="Add a note" style="margin:0"></td>
        <td class="muted" style="font-size:13px;white-space:nowrap">${fmtStamp(x.created_at)}<div class="help">${esc(x.uploaded_by || '')}</div></td>
        <td class="r" style="white-space:nowrap">${isOfficeUser() && /pdf/.test(x.mime) ? `<button class="small" data-read title="Read this PDF: an Xactimate / Symbility estimate or supplement fills in the claim and goes to Insurance estimates; a measurement report fills in the roof">📖 ${x.read ? 'Re-read' : 'Read'}</button> ` : ''}<a class="btn small" href="${x.url}?download=1">Download</a> <button class="small danger" data-del>Delete</button></td></tr>`).join('')}
    </table></div>` : '<p class="muted" style="margin:10px 0 0">No documents yet.</p>'}
    ${d.sent.length ? `<details style="margin-top:12px"><summary class="muted" style="cursor:pointer">Sent emails (${d.sent.length})</summary>
      <div class="table-wrap"><table><tr><th>When</th><th>To</th><th>Subject</th><th>Attachments</th><th>By</th></tr>
      ${d.sent.map(s => `<tr><td style="white-space:nowrap">${fmtStamp(s.created_at)}</td><td>${esc(s.to_addr)}${s.cc_addr ? '<div class="help">cc ' + esc(s.cc_addr) + '</div>' : ''}</td><td>${esc(s.subject)}
        ${s.status !== 'sent' ? ` ${badge(s.status === 'failed' ? 'overdue' : 'soon', s.status === 'failed' ? 'Failed' : 'Not sent — email not set up')}` : ''}</td>
        <td class="help">${JSON.parse(s.attachments || '[]').map(esc).join('<br>')}</td><td class="muted">${esc(s.user_name)}</td></tr>`).join('')}</table></div></details>` : ''}
  </div>`;
}
const isOfficeUser = () => ['admin', 'office'].includes(ME.role);
// one line about what was read out of a CCC PDF
function readLine(r, noLabel) {
  if (r.error) return `<span style="color:var(--red,#c62828)">Couldn't read: ${esc(r.error)}</span>`;
  if (r.no_text) return 'No text in this PDF (scan or photos) — nothing to read';
  const bits = noLabel ? [] : [esc(r.doc_label || 'PDF')];
  if (r.lines) bits.push(`${r.version && r.version !== 'Estimate' ? esc(r.version) + ' · ' : ''}${r.lines} lines${r.pdr_lines ? ` (${r.pdr_lines} PDR)` : ''}`);
  if (r.total) bits.push('$' + Number(r.total).toLocaleString('en-US', { minimumFractionDigits: 2 }));
  if (r.checks && r.checks.length) bits.push(r.bad ? `<b style="color:#9a5c00">⚠ ${r.bad} total${r.bad === 1 ? '' : 's'} didn't add up</b>` : 'all printed totals add up ✓');
  const low = (r.rate_changes || []).filter(c => c.profile > c.estimate);
  if (low.length) bits.push(`<b style="color:#c62828">⚠ labor rate below profile: ${low.map(c => `${esc(c.category)} $${c.estimate} vs $${c.profile}`).join(', ')}</b>`);
  else if (r.doc_kind === 'self_audit') bits.push('labor rates match the profile ✓');
  if (r.dent_counts && r.dent_counts.length) bits.push(`${r.dent_counts.length} panels of dent counts`);
  return bits.join(' · ');
}
function readToast(r, name) {
  if (!r) return;
  if (r.error) return toast(`${name}: couldn't read the PDF — ${r.error}`, true);
  const warn = r.bad || (r.rate_changes || []).some(c => c.profile > c.estimate) || r.vin_mismatch;
  toast(`📖 ${name}: ${readLine(r).replace(/<[^>]+>/g, '')}${r.ro && r.ro.kept ? ` · the ${(r.ro.kept_doc || 'preliminary estimate').toLowerCase()} already read is kept for the price check (it has the add-ons and dent counts)` : r.ro && r.ro.label && !r.ro.duplicate ? ` · added to the repair order as “${r.ro.label}”` : ''}${r.vin_mismatch ? ` · ⚠ VIN doesn't match the job (${r.vin_mismatch.estimate})` : ''}`, !!warn);
}
function bindDocumentsCard(job, rerender) {
  const card = document.getElementById('docs-card'); if (!card) return;
  const up = async files => {
    let read = 0;
    for (const f of files) {
      try { const r = await uploadFile(`/api/jobs/${job.id}/documents?filename=${encodeURIComponent(f.name)}&kind=${guessKind(f.name)}`, f); if (r.read) { readToast(r.read, f.name); read++; } }
      catch (e) { fail(e); }
    }
    if (!read) toast(`${files.length} file(s) added`); rerender();
  };
  const dz = document.getElementById('dropzone'), input = document.getElementById('docfile');
  input.onchange = () => input.files.length && up([...input.files]);
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); if (e.dataTransfer.files.length) up([...e.dataTransfer.files]); });
  card.querySelectorAll('tr[data-doc]').forEach(tr => {
    const id = tr.dataset.doc;
    tr.querySelector('[data-kind]').onchange = e => api('PUT', `/api/documents/${id}`, { kind: e.target.value }).then(() => toast('Saved')).catch(fail);
    tr.querySelector('[data-note]').onchange = e => api('PUT', `/api/documents/${id}`, { note: e.target.value }).then(() => toast('Saved')).catch(fail);
    const rn = tr.querySelector('[data-rename]');
    if (rn) rn.onclick = async () => {
      const cur = tr.querySelector('a').textContent.trim().replace(/^\S+\s/, '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
      const v = prompt('New name for this file (the .pdf / .jpg ending stays):', cur);
      if (v == null || !v.trim() || v.trim() === cur) return;
      try { await api('PUT', `/api/documents/${id}`, { filename: v.trim() }); toast('Renamed'); rerender(); } catch (e) { fail(e); }
    };
    const rb = tr.querySelector('[data-read]');
    if (rb) rb.onclick = async () => { rb.disabled = true; rb.textContent = 'Reading…'; try { readToast(await api('POST', `/api/documents/${id}/read`), tr.querySelector('a').textContent.trim()); rerender(); } catch (e) { rb.disabled = false; rb.textContent = '📖 Read'; fail(e); } };
    tr.querySelector('[data-del]').onclick = async () => { if (!confirm("Delete this document?\n\nIt goes to the trash for 30 days (Paperwork → Trash), and its copy in Google Drive goes to Drive's trash.")) return; try { await api('DELETE', `/api/documents/${id}`); toast('Moved to the trash · Paperwork → Trash puts it back within 30 days'); rerender(); } catch (e) { fail(e); } };
  });
  document.getElementById('doc-scan').onclick = () => scanIntoJob(job, rerender);
  document.getElementById('send-adj').onclick = () => sendDialog(job, rerender);
  document.getElementById('ccc-into-job').onclick = () => cccImport(job.id);
}
// 📷 Scan on the job: pick what the paper is, then the camera; the PDF is saved on the job as "F310 Rental Agreement.pdf"
let lastScanKind = 'rental_agreement';
async function scanIntoJob(job, rerender) {
  const kinds = META.docKinds || {}, no = job.job_no || '';
  const m = modal(`<h2 style="margin-top:0">📷 Scan paperwork</h2>
    <label>What is it?<select id="scan-kind">${Object.entries(kinds).filter(([k]) => k !== 'photo').map(([k, l]) => `<option value="${k}" ${k === lastScanKind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <div class="help" id="scan-name" style="margin:4px 0 14px"></div>
    <div class="help" style="margin-bottom:14px">Lay the paper flat on something darker than the paper, in good light. Each page is cropped and straightened for you; add as many pages as it has, then tap Done.</div>
    <div class="actions"><button class="primary" id="scan-go">Open camera</button></div>`);
  const sel = m.el.querySelector('#scan-kind'), nm = m.el.querySelector('#scan-name');
  const show = () => { nm.innerHTML = `Saved on job ${esc(no)} as <b>${esc(docScanName(no, kinds[sel.value]))}</b>`; };
  sel.onchange = show; show();
  m.el.querySelector('#scan-go').onclick = () => {
    const kind = lastScanKind = sel.value, name = docScanName(no, kinds[kind]);
    m.close();
    openDocScanner({ title: `${no} · ${kinds[kind]}`, name, onDone: async file => {
      const r = await uploadFile(`/api/jobs/${job.id}/documents?filename=${encodeURIComponent(name)}&kind=${encodeURIComponent(kind)}`, file);
      toast(`Saved ${name}`); if (r.read) readToast(r.read, name); rerender();
    } });
  };
}
const guessKind = n => /supp/i.test(n) ? 'supplement' : /estimate|\.xml$|ccc/i.test(n) ? 'estimate' : /check|payment/i.test(n) ? 'check' : /invoice/i.test(n) ? 'invoice'
  : /rental/i.test(n) ? 'rental_bill' : /direction|authoriz/i.test(n) ? 'authorization' : /\.(jpe?g|png|heic|webp)$/i.test(n) ? 'photo' : 'other';

async function sendDialog(job, rerender) {
  const d = await api('GET', `/api/jobs/${job.id}/documents`);
  const veh = job.vehicle || [job.cust_year, job.cust_make, job.cust_model].filter(Boolean).join(' ');
  const greet = job.adj_name ? `Hi ${job.adj_name.split(' ')[0]},` : 'Hello,';
  const msg = `${greet}\n\nPlease see the attached for claim # ${job.claim_number || '—'} — ${job.customer_name}${veh ? ', ' + veh : ''}.\n\nLet us know if you need anything else.\n\nThank you,\n${ME.name}\nThe Roof Center`;
  const m = modal(`<h2>Send to adjuster</h2>
    <form id="sendf">
      <div class="row"><div><label>To<input name="to" value="${esc(job.adj_email || '')}" placeholder="adjuster@insurer.com" required></label>
        ${job.adj_name ? `<div class="help">${esc(job.adj_name)}${job.adj_phone ? ' · ' + esc(job.adj_phone) : ''}</div>` : '<div class="help">Tip: add the adjuster in the Customer file so this fills in next time.</div>'}</div>
        <div><label>CC (optional)<input name="cc" placeholder="Separate with commas"></label></div></div>
      <label>Subject<input name="subject" value="${esc(`Claim # ${job.claim_number || '—'} · ${job.customer_name} · Job ${job.number}`)}"></label><br>
      <label>Message<textarea name="message" style="min-height:150px">${esc(msg)}</textarea></label>
      <div class="cf-title" style="margin-top:12px">Attach</div>
      <div class="attach-list">
        ${d.reports.map(r => `<label><input type="checkbox" data-report="${r.id}"> 📄 ${esc(r.label)}</label>`).join('')}
        ${d.documents.map(x => `<label><input type="checkbox" data-doc="${x.id}" data-size="${x.size}"> ${fileIcon(x.mime)} ${esc(x.filename)} <span class="muted">· ${esc(d.kinds[x.kind])} · ${fileSize(x.size)}</span></label>`).join('')}
        ${!d.reports.length && !d.documents.length ? '<p class="muted">Nothing to attach yet — upload documents first, or send a message only.</p>' : ''}
      </div>
      <div class="actions" style="margin-top:14px"><button class="primary">Send</button><span class="muted" id="attsize"></span></div>
    </form>`, true);
  const f = m.el.querySelector('#sendf');
  const sz = () => { const t = [...f.querySelectorAll('[data-doc]:checked')].reduce((s, c) => s + Number(c.dataset.size), 0); f.querySelector('#attsize').textContent = t ? `Files: ${fileSize(t)} + any reports` : ''; };
  f.querySelectorAll('input[type=checkbox]').forEach(c => c.onchange = sz);
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('button.primary'); btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await api('POST', `/api/jobs/${job.id}/send`, { ...formData(f), documents: [...f.querySelectorAll('[data-doc]:checked')].map(c => c.dataset.doc), reports: [...f.querySelectorAll('[data-report]:checked')].map(c => c.dataset.report) });
      m.close(); toast(r.message); rerender();
    } catch (err) { btn.disabled = false; btn.textContent = 'Send'; fail(err); }
  };
}

// ---------- CCC estimate import ----------
const IMPORT_LABELS = { first_name: 'First name', last_name: 'Last name', customer_phone: 'Phone', customer_email: 'Email', address: 'Address', city: 'City', st: 'ST', zip: 'Zip',
  vehicle: 'Vehicle', cust_vin: 'VIN', cust_plate: 'Plate', insurance: 'Insurance', policy_no: 'Policy #', claim_number: 'Claim #', deductible: 'Deductible', dol: 'Date of loss',
  adj_name: 'Adjuster', adj_phone: 'Adjuster phone', adj_email: 'Adjuster email', ro_number: 'RO #', estimate_total: 'Estimate $',
  job_type: 'Job type', rcv: 'RCV', acv: 'ACV', depreciation: 'Recoverable depreciation', op_amount: 'O&P', roof_squares: 'Squares', roof_pitch: 'Pitch' };
const IMPORT_MONEY = ['estimate_total', 'rcv', 'acv', 'depreciation', 'op_amount'];
function cccImport(intoJobId) {
  const input = document.createElement('input'); input.type = 'file'; input.accept = '.xml,.pdf,text/xml,application/xml,application/pdf';
  input.onchange = async () => {
    const file = input.files[0]; if (!file) return;
    let r;
    try { r = await uploadFile(`/api/import/estimate?filename=${encodeURIComponent(file.name)}${intoJobId ? '&job=' + intoJobId : ''}`, file); } catch (e) { return fail(e); }
    const target = intoJobId ? r.matches.find(x => x.id === intoJobId) || r.into || { id: intoJobId, number: '', current: {}, matchedOn: [] } : r.matches[0];
    const normVin = v => String(v || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
    const vinWarn = job => job && job.current?.cust_vin && r.fields.cust_vin && normVin(job.current.cust_vin) !== normVin(r.fields.cust_vin)
      ? `<div class="alert red"><b>⚠ VIN doesn't match.</b> The estimate's VIN is <b>${esc(r.fields.cust_vin)}</b>, but job ${esc(job.number)} has <b>${esc(job.current.cust_vin)}</b>.
         Check this is the right car before importing — the estimate may belong to a different job, or the VIN was mistyped at pickup.
         The job's VIN is kept unless you tick "Replace values that are different". Either way, the mismatch is noted in the job's history.</div>` : '';
    const f = r.fields;
    const rows = Object.entries(IMPORT_LABELS).filter(([k]) => f[k]).map(([k, l]) => {
      const cur = target?.current?.[k];
      const differs = cur && String(cur) !== String(f[k]);
      const isMoney = IMPORT_MONEY.includes(k), fmt = x => isMoney ? '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2 }) : x;
      const same = cur && (isMoney ? Math.abs(Number(cur) - Number(f[k])) < 0.005 : String(cur) === String(f[k]));
      const differs2 = cur && !same;
      return `<tr><td class="muted">${l}</td><td><b>${esc(fmt(f[k]))}</b></td>
        <td class="${differs2 ? '' : 'muted'}">${cur ? esc(fmt(cur)) + (differs2 ? ' <span class="badge b-soon">different</span>' : ' ✓') : '<span class="muted">empty — will fill in</span>'}</td></tr>`;
    }).join('');
    const src = r.source || 'CCC', E = r.estimate, T = E?.totals || {};
    const m = modal(`<h2>${esc(src)} ${esc(E ? E.label.toLowerCase() : 'estimate')} — ${esc([f.first_name, f.last_name].filter(Boolean).join(' ') || 'customer')}</h2>
      <p class="muted" style="margin-top:-6px">Claim # ${esc(f.claim_number || '—')} · ${esc(E ? [f.address, f.city].filter(Boolean).join(', ') : f.vehicle || '')}</p>
      ${E ? `<div class="alert ${r.pdf.bad ? 'amber' : 'green'}" style="display:flex;flex-wrap:wrap;gap:6px 18px">
        <span>RCV <b>${money(T.rcv, true)}</b></span>${T.rec_dep != null ? `<span>Recoverable dep. <b>${money(T.rec_dep, true)}</b></span>` : ''}${T.nonrec_dep ? `<span>Non-recoverable <b>${money(T.nonrec_dep, true)}</b></span>` : ''}
        <span>ACV <b>${money(T.acv, true)}</b></span>${T.deductible != null ? `<span>Deductible <b>${money(T.deductible, true)}</b></span>` : ''}${T.net_claim != null ? `<span>Net claim <b>${money(T.net_claim, true)}</b></span>` : ''}
        ${T.op ? `<span>O&amp;P <b>${money(T.op, true)}</b></span>` : ''}<span>${E.lines} line items${E.roof?.squares ? ` · ${E.roof.squares} squares` : ''}${E.roof?.pitch ? ` · ${esc(E.roof.pitch)}` : ''}</span>
        <span style="flex-basis:100%">${r.pdf.checks.length ? (r.pdf.bad ? `<b>⚠ ${r.pdf.checks.filter(c => !c.ok).map(c => `${esc(c.label)}: printed ${money(c.printed, true)}, adds to ${money(c.computed, true)}`).join('; ')}</b> — check the PDF before relying on these numbers.` : 'All printed totals add up ✓') : ''}</span></div>` : ''}
      ${intoJobId ? '' : r.matches.length ? `<div class="alert amber">Matches existing job${r.matches.length > 1 ? 's' : ''}: ${r.matches.map(x => `<label style="display:inline-flex;gap:6px;align-items:center;margin-right:14px;font-weight:600;color:var(--text)"><input type="radio" name="target" value="${x.id}" ${x === target ? 'checked' : ''} style="width:auto;margin:0"> Job ${esc(x.number)} · ${esc(x.customer_name)} <span class="muted">(same ${x.matchedOn.join(' + ')})</span></label>`).join('')}
        <label style="display:inline-flex;gap:6px;align-items:center;font-weight:600;color:var(--text)"><input type="radio" name="target" value="" style="width:auto;margin:0"> Create a new job instead</label></div>`
        : `<div class="alert amber">No existing job has this claim #${E ? ' or property address' : ', VIN or RO #'} — a <b>new job</b> will be created.</div>`}
      ${r.pdf && !E ? `<div class="alert ${r.pdf.bad || r.pdf.base_prices ? 'amber' : 'green'}">📖 Read from the <b>${esc(r.pdf.doc_label.toLowerCase())}</b> PDF: ${readLine(r.pdf, true)}.
        ${r.pdf.bad ? `<div style="margin-top:4px">${r.pdf.checks.filter(c => !c.ok).map(c => `${esc(c.label)}: printed ${esc(String(c.printed))}, the lines add to ${esc(String(c.computed))}`).join('<br>')}</div>` : ''}
        ${r.pdf.base_prices ? '<div style="margin-top:4px">This printout lists PDR lines before the add-ons (the +25% shows only as one markup). For the panel-by-panel price-chart check, the <b>Preliminary Estimate</b> PDF is better.</div>' : ''}</div>` : ''}
      <div id="vinwarn">${vinWarn(target)}</div>
      <div class="table-wrap"><table><tr><th>Field</th><th>From ${esc(src)}</th><th>${target ? 'Currently on job ' + esc(target.number) : 'Currently'}</th></tr>${rows}</table></div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:12px;color:var(--text);font-weight:500"><input type="checkbox" id="ovw" style="width:auto;margin:0"> Replace values that are different (otherwise only empty fields are filled in; ${E ? 'RCV, ACV, depreciation and O&amp;P' : 'estimate $ and RO #'} always update)</label>
      <div class="actions" style="margin-top:14px"><button class="primary" id="doimp">Import</button><span class="help">The ${esc(src)} ${r.pdf ? 'PDF' : 'file'} is also saved to the job's Documents${E ? ', and the estimate to its Insurance estimates' : ''}.</span></div>`, true);
    // picking a different matching job re-checks the VIN
    m.el.querySelectorAll('input[name=target]').forEach(rb => rb.onchange = () => { m.el.querySelector('#vinwarn').innerHTML = vinWarn(r.matches.find(x => x.id === Number(rb.value))); });
    m.el.querySelector('#doimp').onclick = async e => {
      e.target.disabled = true;
      const sel = m.el.querySelector('input[name=target]:checked');
      const jobId = intoJobId || (sel ? Number(sel.value) || null : target ? target.id : null);
      try {
        const out = await api('POST', '/api/import/estimate/apply', { importId: r.importId, jobId, overwrite: m.el.querySelector('#ovw').checked });
        m.close(); G = null;
        const sup = out.estimate?.supplement;
        toast(`${out.created ? 'Created job' : 'Updated job'} ${out.number} — ${out.changes.length} field(s) filled in from ${src}${out.estimate?.change ? ` · RCV ${out.estimate.change > 0 ? '+' : ''}${money(out.estimate.change, true)}` : ''}${sup ? ` · supplement ${sup.number} marked ${sup.status.toLowerCase()} (${money(sup.amount, true)})` : ''}${out.estimate?.duplicate ? ' · same estimate as before' : ''}${out.vin_mismatch ? ` · ⚠ VIN didn't match (job ${out.vin_mismatch.job}, estimate ${out.vin_mismatch.estimate}) — noted in the job's history` : ''}`, !!out.vin_mismatch);
        location.hash = '#/jobs/' + out.jobId; if (intoJobId === out.jobId) route();
      } catch (err) { e.target.disabled = false; fail(err); }
    };
  };
  input.click();
}

// ---------- QuickBooks card on the job page ----------
async function quickbooksCard(job) {
  const q = await api('GET', `/api/jobs/${job.id}/qb`);
  if (!q.configured && ME.role !== 'admin') return '';
  if (!q.connected) return `<div class="card"><div class="toolbar"><h2 style="margin:0;flex:1">QuickBooks</h2>
    ${ME.role === 'admin' ? '<a class="btn small" href="#/settings">Connect QuickBooks in Settings</a>' : ''}</div>
    <p class="muted" style="margin:6px 0 0">Not connected yet${ME.role === 'admin' ? '' : ' — ask an admin to connect QuickBooks'}.</p></div>`;
  return `<div class="card" id="qb-card"><div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0;flex:1">QuickBooks <span class="muted" style="font-weight:400;font-size:13px">· ${esc(q.company || 'connected')}${q.locked ? (q.unlocked_until ? ' · 🔓 unlocked' : ' · 🔒 password protected') : ''}</span></h2>
    <button class="small primary" id="qb-new">+ Create invoice</button></div>
    ${q.invoices.length ? `<table><tr><th>Invoice</th><th>Bill to</th><th class="r">Total</th><th>Created</th><th></th></tr>
      ${q.invoices.map(i => `<tr><td><b>#${esc(i.doc_number || i.qb_id)}</b></td><td>${esc(i.bill_to)}</td><td class="r num">${money(i.total, true)}</td><td class="muted">${fmtStamp(i.created_at)} · ${esc(i.user_name)}</td>
        <td class="r"><a class="btn small" href="${i.url}" target="_blank">Open in QuickBooks ↗</a></td></tr>`).join('')}</table>` : '<p class="muted" style="margin:6px 0 0">No invoices yet for this job.</p>'}
  </div>`;
}
// QuickBooks password: ask for it (once every 15 minutes) before anything that talks to QuickBooks
async function qbUnlock() {
  const st = await api('GET', '/api/qb/status');
  if (!st.locked || st.unlocked_until) return true;
  return new Promise(resolve => {
    const m = modal(`<h2>🔒 QuickBooks password</h2>
      <p class="muted" style="margin-top:0">QuickBooks is protected with its own password. It stays unlocked for you for 15 minutes.</p>
      <form id="qbu"><label>QuickBooks password<input type="password" name="password" required autocomplete="off"></label>
      <div class="actions"><button class="primary">Unlock</button><button type="button" id="qbu-x">Cancel</button></div></form>`);
    const f = m.el.querySelector('#qbu'); f.password.focus();
    m.el.querySelector('#qbu-x').onclick = () => { m.close(); resolve(false); };
    f.onsubmit = async e => {
      e.preventDefault();
      try { await api('POST', '/api/qb/unlock', { password: f.password.value }); m.close(); resolve(true); }
      catch (err) { fail(err); f.password.select(); }
    };
  });
}
function bindQuickbooksCard(job, rerender) {
  const b = document.getElementById('qb-new'); if (!b) return;
  b.onclick = async () => {
    if (!(await qbUnlock())) return;
    const q = await api('GET', `/api/jobs/${job.id}/qb`);
    const row = (G && G.rows.find(r => r.id === job.id)) || {};
    const days = row.rental_days || '';
    const est = job.estimate_total || '';
    const m = modal(`<h2>Create QuickBooks invoice</h2>
      <form id="qbf">
        <div class="row"><div><label>Bill to<select name="bill_to">
            <option value="insurance" ${job.insurance ? 'selected' : ''} ${job.insurance ? '' : 'disabled'}>${esc(job.insurance || 'Insurance (none set on this job)')}</option>
            <option value="customer" ${job.insurance ? '' : 'selected'}>${esc(job.customer_name)} (customer)</option></select></label></div>
          <div><label>Invoice #<input name="doc_number" value="${esc(job.number + (q.invoices.length ? '-' + (q.invoices.length + 1) : ''))}"></label></div>
          <div><label>Date<input type="date" name="date" value="${META.today}"></label></div></div>
        <table class="qblines"><tr><th>Item</th><th>Description</th><th class="r">Qty</th><th class="r">Rate ($)</th><th class="r">Amount</th></tr>
          ${qbLine('Paintless Dent Repair', `PDR — ${job.vehicle || ''} · Claim # ${job.claim_number || '—'}`, 1, est)}
          ${qbLine('Rental Car', `Replacement rental${row.rental_unit ? ' ' + row.rental_unit : ''}${days ? ' — ' + days + ' days' : ''}`, days || '', q.rentalRate || '')}
          ${qbLine('', '', '', '')}
        </table>
        <div class="toolbar" style="justify-content:flex-end;margin-top:8px"><b>Total: <span id="qbtotal">$0.00</span></b></div>
        <p class="help">Customers and items are matched by name in QuickBooks, or created if they don't exist yet. The claim #, owner, vehicle, VIN and date of loss go on the invoice memo.</p>
        <div class="actions"><button class="primary">Create invoice in QuickBooks</button></div>
      </form>`, true);
    const f = m.el.querySelector('#qbf');
    const recalc = () => { let t = 0; f.querySelectorAll('tr.ql').forEach(tr => { const a = (Number(tr.querySelector('[data-q]').value) || 0) * (Number(tr.querySelector('[data-r]').value.replace(/[$,]/g, '')) || 0); tr.querySelector('.amt').textContent = a ? money(a, true) : ''; t += a; }); f.querySelector('#qbtotal').textContent = money(t, true); };
    f.addEventListener('input', recalc); recalc();
    f.onsubmit = async e => {
      e.preventDefault();
      const btn = f.querySelector('button.primary'); btn.disabled = true; btn.textContent = 'Creating…';
      const lines = [...f.querySelectorAll('tr.ql')].map(tr => ({ item: tr.querySelector('[data-i]').value, description: tr.querySelector('[data-d]').value, qty: tr.querySelector('[data-q]').value, rate: tr.querySelector('[data-r]').value }));
      try { const r = await api('POST', `/api/jobs/${job.id}/qb-invoice`, { ...formData(f), lines }); m.close(); toast(r.message); rerender(); }
      catch (err) { btn.disabled = false; btn.textContent = 'Create invoice in QuickBooks'; fail(err); }
    };
  };
}
const qbLine = (item, desc, qty, rate) => `<tr class="ql"><td><input data-i value="${esc(item)}" placeholder="Item name" list="qb-items"></td><td><input data-d value="${esc(desc)}"></td>
  <td><input data-q value="${esc(qty)}" inputmode="decimal" style="text-align:right"></td><td><input data-r value="${esc(rate)}" inputmode="decimal" style="text-align:right"></td><td class="r num amt"></td></tr>
  <datalist id="qb-items"><option value="Paintless Dent Repair"><option value="Rental Car"><option value="Glass"><option value="R&I / Parts"><option value="Deductible"></datalist>`;

// ---------- Settings → Integrations (admin) ----------
async function integrationsSettings() {
  const [q, log, gs] = await Promise.all([api('GET', '/api/qb/status'), api('GET', '/api/import/log'), api('GET', '/api/integrations/gsheet/status').catch(() => null)]);
  const gd = await api('GET', '/api/integrations/gdrive/status').catch(() => null);
  const flag = new URLSearchParams(location.hash.split('?')[1] || '').get('qb');
  return `<div class="card" id="integrations"><h2>Connections</h2>
    ${flag ? `<div class="alert ${flag === 'connected' ? 'amber' : 'red'}">${flag === 'connected' ? '✅ QuickBooks is connected.' : esc(flag)}</div>` : ''}
    ${await Roofing.hoverSettings()}
    <div class="integ"><div class="integ-head"><b>QuickBooks Online</b> ${q.connected ? badge('ok', 'Connected') : q.configured ? badge('soon', 'Not connected') : badge('missing', 'Not set up')}
        <span class="muted">${q.environment === 'sandbox' ? '· test (sandbox) mode' : '· live'}</span></div>
      ${q.connected ? `<p>Connected to <b>${esc(q.company || 'your company')}</b> by ${esc(q.connectedBy || '')} on ${fmtStamp(q.connectedAt)}. Jobs get a <b>Create invoice</b> button.</p>
        <button id="qb-disc" class="danger small">Disconnect QuickBooks</button>`
      : q.configured ? `<p>Click to sign in to QuickBooks and pick the company. You'll come right back here.</p><a class="btn qb-btn" id="qb-conn" href="/api/qb/connect">Connect to QuickBooks</a>`
      : `<p class="muted">One-time setup on the server first (see README → QuickBooks): create an app at developer.intuit.com, then add <code>QB_CLIENT_ID</code>, <code>QB_CLIENT_SECRET</code> and <code>QB_ENVIRONMENT</code> in Railway.</p>`}
      <div class="help" style="margin-top:8px">Redirect URI to enter in your Intuit app: <code>${esc(q.redirectUri)}</code></div>
      <div class="qb-lock-box"><b>🔒 QuickBooks password</b> ${q.locked ? badge('ok', 'On') : badge('soon', 'Off')}
        <p class="muted" style="margin:4px 0 8px">${q.locked ? 'Creating invoices, connecting and disconnecting QuickBooks ask for this password (separate from the login). Each person stays unlocked for 15 minutes.' : 'Add a second password that anyone must enter before creating invoices or connecting/disconnecting QuickBooks — separate from the login password.'}</p>
        <form id="qbpw" class="row" autocomplete="off">
          ${q.locked ? '<div><label>Current QuickBooks password<input type="password" name="current" required autocomplete="off"></label></div>' : ''}
          <div><label>${q.locked ? 'New password (blank = turn it off)' : 'New QuickBooks password'}<input type="password" name="password" ${q.locked ? '' : 'required'} minlength="8" autocomplete="new-password"></label></div>
          <div><label>Type it again<input type="password" name="password2" autocomplete="new-password"></label></div>
          <div style="align-self:end"><button class="${q.locked ? '' : 'primary'}">${q.locked ? 'Change / remove' : 'Turn on'}</button></div>
        </form></div></div>
${gs ? gsheetCard(gs) : ''}
${gd ? gdriveCard(gd) : ''}
    <div class="integ"><div class="integ-head"><b>Xactimate &amp; Symbility estimates</b></div>
      <p>Import the insurance company's estimate or supplement PDF (Xactimate, or Symbility / CoreLogic) to fill in the insured, property, claim, adjuster, deductible, RCV, ACV, depreciation, O&amp;P and roof squares. Each one is kept on the job with its line items, and a supplement shows what changed. You can also just drop the PDF on a job's Documents.</p>
      <p class="help">Xactimate's own .ESX export is locked by Verisk so other software can't read it — use the PDF. Measurement reports (EagleView, Hover, GAF QuickMeasure, RoofSnap, Roofr) are read on the job's Measurements tab.</p>
      <div style="margin-top:10px"><button class="small" id="ccc-imp">🧾 Import insurance estimate…</button></div>
      ${log.length ? `<details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Recent imports (${log.length})</summary><table>${log.map(l => `<tr><td class="muted" style="white-space:nowrap">${fmtStamp(l.created_at)}</td><td>${esc(l.source)}</td><td>${l.job_id ? `<a href="#/jobs/${l.job_id}">Job ${esc(l.job_no || '')}</a>` : ''}</td><td>${esc(l.action)}</td><td class="help">${esc(l.summary || '')}</td></tr>`).join('')}</table></details>` : ''}
    </div></div>`;
}
function bindIntegrations() {
  Roofing.bindHoverSettings();
  const d = document.getElementById('qb-disc');
  if (d) d.onclick = async () => { if (!confirm('Disconnect QuickBooks? Invoices already created stay in QuickBooks.')) return; if (!(await qbUnlock())) return; try { await api('POST', '/api/qb/disconnect'); toast('QuickBooks disconnected'); route(); } catch (e) { fail(e); } };
  const cn = document.getElementById('qb-conn');
  if (cn) cn.onclick = async e => { e.preventDefault(); if (await qbUnlock()) location.href = '/api/qb/connect'; };
  const pw = document.getElementById('qbpw');
  if (pw) pw.onsubmit = async e => {
    e.preventDefault();
    if (pw.password.value !== pw.password2.value) return toast("The two new passwords don't match", true);
    if (!pw.password.value && !confirm('Turn off the QuickBooks password? Anyone logged in as office staff could create invoices without it.')) return;
    try {
      const r = await api('POST', '/api/qb/password', { current: pw.current?.value, password: pw.password.value });
      toast(r.locked ? 'QuickBooks password saved' : 'QuickBooks password turned off'); route();
    } catch (err) { fail(err); }
  };
  const c = document.getElementById('ccc-imp'); if (c) c.onclick = () => cccImport(null);
  bindGsheet();
  bindGdrive();
}

// ---------- Google Sheet two-way sync ----------
function gsheetCard(gs) {
  const when = x => x ? fmtStamp(x) : 'never';
  const state = gs.enabled && gs.synced ? badge('ok', 'Syncing') : gs.enabled ? badge('soon', 'Waiting for “Sync everything”') : badge('missing', 'Not set up');
  const admin = ME.role === 'admin';
  return `<div class="integ" id="gsheet"><div class="integ-head"><b>Google Sheet (two-way)</b> ${state}</div>
    <p>Keeps the company's Google Sheet and Roof Center in step while everyone gets used to the app. Edits to a job row on the sheet's job tabs (NOV 26, DEC 26…) show up on the Customers page, and changes made here go back into the sheet. The RENTAL tabs' car info (rows 1–4) stays in step with the Fleet, and signed rental drop-off / return reports fill in that day's box for the car.</p>
    ${gs.lastError ? `<div class="alert red" style="margin:8px 0">Last problem: ${esc(gs.lastError)}</div>` : ''}
    <p class="muted" style="font-size:13px">Last edit from the sheet: <b>${when(gs.lastIn)}</b> · Last update sent to the sheet: <b>${when(gs.lastOut)}</b> · “Sync everything”: <b>${when(gs.lastFull)}</b>${gs.pending ? ` · ${gs.pending} waiting to send` : ''}</p>
    ${admin ? `<details ${gs.enabled ? '' : 'open'} style="margin-top:6px"><summary style="cursor:pointer;font-weight:700">Set up / settings</summary>
      <ol class="gs-steps">
        <li>Open the Google Sheet → <b>Extensions → Apps Script</b>. Delete what's in <code>Code.gs</code>, paste in <a href="/api/integrations/gsheet/script" target="_blank">this script</a> (open it, select all, copy), and click 💾 Save.</li>
        <li>Back in the sheet, refresh the page. A <b>Roof Center</b> menu appears. Click <b>Roof Center → 1. Set up the link…</b>, press OK for the address, and paste this sync secret:
          <div class="row" style="margin-top:6px;align-items:center"><div style="flex:3"><input id="gs-secret" value="${esc(gs.secret || '')}" readonly placeholder="Click “Make a secret”" style="margin:0;font-family:monospace"></div>
          <div style="flex:none"><button type="button" class="small" id="gs-copy">Copy</button> <button type="button" class="small" id="gs-new">${gs.secret ? 'Make a new secret' : 'Make a secret'}</button></div></div>
          ${gs.fromEnv ? '<div class="help">The secret comes from the GSHEET_SECRET setting in Railway.</div>' : ''}
          <div class="help">Google will ask you to allow the script — click your account → Advanced → Go to the project → Allow.</div></li>
        <li>In Apps Script, click <b>Deploy → New deployment</b> → ⚙ <b>Web app</b>. Execute as <b>Me</b>, Who has access <b>Anyone</b> → <b>Deploy</b>. Copy the <b>Web app URL</b> and paste it here:
          <div class="row" style="margin-top:6px;align-items:center"><div style="flex:3"><input id="gs-url" value="${esc(gs.url || '')}" placeholder="https://script.google.com/macros/s/…/exec" style="margin:0"></div>
          <div style="flex:none"><button type="button" class="small primary" id="gs-save">Save</button> <button type="button" class="small" id="gs-test" ${gs.enabled ? '' : 'disabled'}>Test</button></div></div></li>
        <li>In the sheet, click <b>Roof Center → 2. Sync everything now</b>. This lines both sides up once: where the sheet has a value it wins, Roof Center fills in what the sheet is missing, and jobs or cars that are only on one side are added to the other. After that, every edit flows both ways on its own.</li>
      </ol>
      <p class="help">Good to know: the sheet's own formulas and colors are left alone. Daily rental entries typed by hand on the RENTAL tabs stay in the sheet only. If two people change the same cell at the same moment, the last one wins.</p>
    </details>` : ''}
    ${rentalLockBox(gs.rentalLock, admin)}
  </div>`;
}
// RENTAL tabs read-only: Roof Center is where cars are assigned, stages changed and the rental log kept
function rentalLockBox(rl, admin) {
  if (!rl) return '';
  const when = x => x ? fmtStamp(x) : 'never';
  return `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line, #e5e7eb)">
    <div style="display:flex;align-items:center;gap:8px"><b>RENTAL tabs read-only</b> ${rl.on ? badge('ok', 'Locked') : badge('missing', 'Off')}</div>
    <p class="help">When this is on, nobody but Roof Center (and the sheet's owner) can type on the RENTAL tabs. They still fill in on their own: the master's RENTAL column and the Customers page assign a car, which reserves it in the Fleet, and the Fleet's stages, rental log and signed drop-off / return reports show up on the RENTAL tabs. Anything changed on a RENTAL tab anyway is put back to what Roof Center has. Change a car's stage, location or rental log in the Fleet instead.</p>
    ${rl.lastError ? `<div class="alert red" style="margin:6px 0">Last problem: ${esc(rl.lastError)}</div>` : ''}
    ${!rl.configured ? '<p class="help">Needs the Google Sheets connection (GOOGLE_SA_KEY and GSHEET_ID in Railway).</p>' : `<p class="muted" style="font-size:13px">Last checked: <b>${when(rl.last)}</b>${rl.email ? ` · edits allowed for <code>${esc(rl.email)}</code>` : ''}</p>`}
    ${admin && rl.configured ? `<button type="button" class="small ${rl.on ? '' : 'primary'}" id="gs-lock" data-on="${rl.on ? '' : '1'}">${rl.on ? 'Unlock the RENTAL tabs' : 'Lock the RENTAL tabs'}</button>` : ''}
  </div>`;
}
function bindGsheet() {
  const box = document.getElementById('gsheet'); if (!box) return;
  const reload = () => route();
  const q = id => box.querySelector('#' + id);
  if (q('gs-copy')) q('gs-copy').onclick = async () => { try { await navigator.clipboard.writeText(q('gs-secret').value); toast('Secret copied'); } catch { q('gs-secret').select(); } };
  if (q('gs-new')) q('gs-new').onclick = async () => {
    if (q('gs-secret').value && !confirm('Make a new secret? The sheet will stop syncing until you paste the new one into Roof Center → Set up the link… in the sheet.')) return;
    try { await api('POST', '/api/integrations/gsheet/setup', { newSecret: true }); reload(); } catch (e) { fail(e); }
  };
  if (q('gs-save')) q('gs-save').onclick = async () => { try { await api('POST', '/api/integrations/gsheet/setup', { url: q('gs-url').value }); toast('Saved'); reload(); } catch (e) { fail(e); } };
  if (q('gs-lock')) q('gs-lock').onclick = async () => {
    const on = !!q('gs-lock').dataset.on;
    if (on && !confirm('Lock the RENTAL tabs? Only Roof Center (and the sheet owner) will be able to change them. Stages, locations and the rental log are then changed in the Fleet.')) return;
    try { const r = await api('POST', '/api/integrations/gsheet/rental-lock', { on }); toast(on ? `Locked${r.locked?.length ? ': ' + r.locked.join(', ') : ''}` : 'Unlocked'); reload(); } catch (e) { fail(e); }
  };
  if (q('gs-test')) q('gs-test').onclick = async () => { try { const r = await api('POST', '/api/integrations/gsheet/test'); toast(r.message); } catch (e) { fail(e); } };
}

// ---------- Google Drive two-way files ----------
function gdriveCard(gd) {
  const when = x => x ? fmtStamp(x) : 'never';
  const live = gd.lastRun && Date.now() - Date.parse(gd.lastRun) < 20 * 60e3;
  const state = live ? badge('ok', 'Syncing') : gd.lastRun ? badge('soon', 'Not heard from in a while') : badge('missing', 'Not set up');
  const admin = ME.role === 'admin';
  const dirLabel = r => r.direction === 'in' ? '⬅ from Drive' : '➡ to Drive';
  return `<div class="integ" id="gdrive"><div class="integ-head"><b>Google Drive folders (two-way files)</b> ${state}</div>
    <p>Files go back and forth with the Drive folder${gd.folder ? ` <b>${esc(gd.folder)}</b>` : ''}. A file added to a Drive folder is filed in Roof Center under the job or fleet number in its name (<code>F301.pdf</code>, <code>F301 - scope.pdf</code>, <code>12.jpg</code>) or the name of the subfolder it's in, and the folder says what it is. Documents, receipts and signed reports added in Roof Center are saved into the matching Drive folder, named with the job or fleet number.</p>
    <p>Deletes go both ways for job documents and car paperwork: delete one in Roof Center and its Drive copy goes to Drive's trash; delete one in Drive (or move it out of these folders) and Roof Center's copy goes to <a href="#/paperwork">Paperwork → Trash</a>. Both trashes keep files for 30 days. Receipts and signed reports are never deleted.</p>
    ${gd.lastRun && gd.scriptVersion < gd.latestScript ? `<div class="alert" style="margin:8px 0;background:#fff7e0;border:1px solid #f0c36d;padding:8px 10px;border-radius:8px">⚠ <b>Update the Drive script to turn on delete syncing.</b> Open the Apps Script project, replace everything with <a href="/api/integrations/gdrive/script" target="_blank">the new script</a>, put your SECRET and FOLDER back at the top, and click 💾 Save. It picks up on the next 5-minute run.</div>` : ''}
    ${gd.lastError ? `<div class="alert red" style="margin:8px 0">Last problem: ${esc(gd.lastError)}</div>` : ''}
    ${gd.deleteHold ? `<div class="alert red" style="margin:8px 0"><b>${gd.deleteHold.count} files went missing from Drive at once</b> (${fmtStamp(gd.deleteHold.at)}). That usually means a folder was renamed or moved, so nothing was deleted in Roof Center.
      <details style="margin:6px 0"><summary style="cursor:pointer">Which files</summary><ul style="margin:4px 0">${gd.deleteHold.files.slice(0, 100).map(f => `<li>${esc(f.folder || '')} / ${esc(f.name || '')}</li>`).join('')}</ul></details>
      ${admin ? `<button type="button" class="small" id="gd-hold-resend">Put them back in Drive</button> <button type="button" class="small danger" id="gd-hold-trash">They were deleted on purpose — move them to the trash here too</button>` : '<div class="help">An admin needs to decide what to do.</div>'}</div>` : ''}
    ${gd.missingBefore && gd.missingBefore.length ? `<details style="margin:8px 0"><summary style="cursor:pointer;font-weight:700">${gd.missingBefore.length} file${gd.missingBefore.length > 1 ? 's were' : ' was'} already missing from Drive when delete syncing started</summary>
      <p class="help">These are still in Roof Center. They were taken out of Drive before deletes were synced, so they were left alone.</p>
      <div class="table-wrap"><table><tr><th>File</th><th>Folder</th><th>Job / car</th></tr>${gd.missingBefore.map(f => `<tr><td>${esc(f.name || '')}</td><td>${esc(f.folder || '')}</td><td>${esc(f.label || '')}</td></tr>`).join('')}</table></div>
      ${admin ? `<div class="actions" style="margin-top:6px"><button type="button" class="small primary" id="gd-mb-resend">Send them to Drive again</button> <button type="button" class="small" id="gd-mb-dismiss">Leave them out of Drive</button></div>` : ''}</details>` : ''}
    ${gd.trashFailed && gd.trashFailed.length ? `<details open style="margin:8px 0"><summary style="cursor:pointer;font-weight:700;color:var(--red, #c0392b)">${gd.trashFailed.length} Drive file${gd.trashFailed.length > 1 ? 's' : ''} couldn't be moved to Drive's trash</summary>
      <p class="help">Usually the file belongs to someone else's Google account. Delete it in Drive by hand.</p>
      <div class="table-wrap"><table><tr><th>File</th><th>Folder</th><th>Why</th></tr>${gd.trashFailed.map(f => `<tr><td>${esc(f.name || '')}</td><td>${esc(f.folder || '')}</td><td class="muted" style="font-size:13px">${esc(f.note || '')}</td></tr>`).join('')}</table></div></details>` : ''}
    <p class="muted" style="font-size:13px">Last run: <b>${when(gd.lastRun)}</b> · Filed from Drive: <b>${gd.filedIn}</b> · Saved to Drive: <b>${gd.sentOut}</b>${gd.waiting ? ` · ${gd.waiting} waiting to go to Drive` : ''}${gd.trashWaiting ? ` · ${gd.trashWaiting} waiting to go to Drive's trash` : ''}</p>
    ${gd.unmatched.length ? `<details open style="margin:8px 0"><summary style="cursor:pointer;font-weight:700;color:var(--red, #c0392b)">${gd.unmatched.length} Drive file${gd.unmatched.length > 1 ? 's' : ''} not filed yet</summary>
      <p class="help">Rename the file in Drive so it starts with the job or fleet number (or move it into a subfolder named with the number). It's tried again every 5 minutes. A job that doesn't exist yet in Roof Center is matched as soon as it's added.</p>
      <div class="table-wrap"><table><tr><th>Folder</th><th>File</th><th>Why</th></tr>
      ${gd.unmatched.map(u => `<tr><td>${esc(u.folder)}${u.sub ? ' / ' + esc(u.sub) : ''}</td><td>${u.url ? `<a href="${esc(u.url)}" target="_blank">${esc(u.name)}</a>` : esc(u.name)}</td><td class="muted" style="font-size:13px">${esc(u.reason)}</td></tr>`).join('')}
      </table></div></details>` : ''}
    ${gd.recent.length ? `<details style="margin:8px 0"><summary style="cursor:pointer;font-weight:700">Recent files</summary><div class="table-wrap"><table><tr><th>When</th><th></th><th>File</th><th>Folder</th><th>Filed to</th></tr>
      ${gd.recent.map(r => `<tr><td class="muted">${fmtStamp(r.at)}</td><td>${dirLabel(r)}</td><td>${esc(r.name || '')}</td><td>${esc(r.folder || '')}</td><td>${esc(r.label || '')}</td></tr>`).join('')}</table></div></details>` : ''}
    <details style="margin:8px 0"><summary style="cursor:pointer;font-weight:700">Which folder goes where</summary>
      <ul style="margin:6px 0 0">${gd.folders.map(f => `<li><b>${esc(f.name)}</b> → ${f.to === 'job' ? `the job's Documents (${esc((META.docKinds || {})[f.kind] || f.kind)})` : f.to === 'vehicle' ? `the car's Paperwork (${esc((META.vehicleDocKinds || {})[f.kind] || f.kind)})` : 'only from Roof Center: office-expense receipts (enter office expenses in Accounting → Office expenses)'}</li>`).join('')}</ul>
      <p class="help">Roof Center → Drive: fuel receipts go to FUEL RECEIPTS, other car receipts to RENTAL INVOICES &amp; PARTS, parts receipts to PARTS INVOICES, signed rental drop-offs (the rental agreement) to RENTAL AGREEMENTS, and anything else for a job to JOBS/&lt;job #&gt;.</p></details>
    ${admin ? `<details ${gd.lastRun ? '' : 'open'} style="margin-top:6px"><summary style="cursor:pointer;font-weight:700">Set up / settings</summary>
      <ol class="gs-steps">
        <li>Go to <a href="https://script.google.com/home/projects/create" target="_blank">script.google.com → New project</a>, signed in as the Google account that owns the Drive folder. Delete what's there, paste in <a href="/api/integrations/gdrive/script" target="_blank">this script</a> (open it, select all, copy), and click 💾 Save.</li>
        <li>At the top of the script, paste this sync secret into <code>SECRET</code>:
          <div class="row" style="margin-top:6px;align-items:center"><div style="flex:3"><input id="gd-secret" value="${esc(gd.secret || '')}" readonly placeholder="Click “Make a secret”" style="margin:0;font-family:monospace"></div>
          <div style="flex:none"><button type="button" class="small" id="gd-copy">Copy</button> <button type="button" class="small" id="gd-new">${gd.secret ? 'Make a new secret' : 'Make a secret'}</button></div></div>
          ${gd.fromEnv ? '<div class="help">The secret comes from the GDRIVE_SECRET setting in Railway.</div>' : ''}
          and paste the link to the Drive folder (e.g. ARIZONA DC 2026 FOLDER) into <code>FOLDER</code>. Save.</li>
        <li>Pick <b>setup</b> in the function list at the top and click <b>▶ Run</b>. Google asks you to allow it: your account → Advanced → Go to the project → Allow. The first sync runs right away and the log shows what moved. After that it runs every 5 minutes on its own.</li>
      </ol>
      <p class="help">The first run sends Roof Center's existing documents to Drive too. To send only what's added from now on, click <button type="button" class="small" id="gd-onlynew">Only new from now on</button> before step 3 (or <button type="button" class="small" id="gd-all">Send everything</button> to undo that).</p>
    </details>` : ''}
  </div>`;
}
function bindGdrive() {
  const box = document.getElementById('gdrive'); if (!box) return;
  const q = id => box.querySelector('#' + id), reload = () => route();
  if (q('gd-copy')) q('gd-copy').onclick = async () => { try { await navigator.clipboard.writeText(q('gd-secret').value); toast('Secret copied'); } catch { q('gd-secret').select(); } };
  if (q('gd-new')) q('gd-new').onclick = async () => {
    if (q('gd-secret').value && !confirm('Make a new secret? Drive stops syncing until you paste the new one into SECRET in the Drive script.')) return;
    try { await api('POST', '/api/integrations/gdrive/setup', { newSecret: true }); reload(); } catch (e) { fail(e); }
  };
  if (q('gd-onlynew')) q('gd-onlynew').onclick = async () => { try { await api('POST', '/api/integrations/gdrive/setup', { onlyNew: true }); toast('Only files added from now on will go to Drive'); reload(); } catch (e) { fail(e); } };
  const act = (id, path, body, msg, ask) => { if (q(id)) q(id).onclick = async () => { if (ask && !confirm(ask)) return; try { const r = await api('POST', path, body); toast(msg(r)); reload(); } catch (e) { fail(e); } }; };
  act('gd-hold-resend', '/api/integrations/gdrive/hold', { action: 'resend' }, r => `${r.done} file(s) will go back to Drive on the next run`);
  act('gd-hold-trash', '/api/integrations/gdrive/hold', { action: 'trash' }, r => `${r.done} file(s) moved to the trash (Paperwork → Trash)`, 'Move all of these to the trash in Roof Center too? They can be put back from Paperwork → Trash for 30 days.');
  act('gd-mb-resend', '/api/integrations/gdrive/missing-before', { action: 'resend' }, r => `${r.done} file(s) will go to Drive on the next run`);
  act('gd-mb-dismiss', '/api/integrations/gdrive/missing-before', { action: 'dismiss' }, () => 'Left out of Drive');
  if (q('gd-all')) q('gd-all').onclick = async () => { try { await api('POST', '/api/integrations/gdrive/setup', { sendAll: true }); toast('Everything will go to Drive'); reload(); } catch (e) { fail(e); } };
}
