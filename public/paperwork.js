// Upload — file paperwork by job number (into the job's Documents) or by fleet number (a car expense with its
// receipt, or paperwork kept with the car). Replaces the shared Drive folders (DIRECTION TO PAY, ESTIMATES, FUEL RECEIPTS…).
// Uses helpers from app.js (api, esc, toast, fail, money, fmtDate, formData, $app, META) and receipts.js (uploadReceiptFiles, receiptInput).

// Which Drive folder goes where — shown as a hint and used to preselect the type
const FILE_FOLDERS = [
  ['job', 'authorization', 'Direction to pay'], ['job', 'estimate', 'Estimates'], ['job', 'scope_sheet', 'Scope sheets'],
  ['job', 'repair_agreement', 'Repair agreements'], ['job', 'parts_invoice', 'Parts invoices'], ['job', 'parts_credit', 'Parts credit'],
  ['job', 'check', 'Payments / check copies'], ['job', 'pop', 'POP'], ['job', 'rental_agreement', 'Rental agreements'], ['job', 'rental_pop', 'Rental POP'],
  ['fleet', 'exp:fuel', 'Fuel receipts'], ['fleet', 'doc:invoice', 'Rental invoices & parts'], ['fleet', 'doc:other', 'DC rental cars'],
];

async function renderFilePaperwork(mode = 'job') {
  const docKinds = META.docKinds || {}, vKinds = META.vehicleDocKinds || {};
  const isJob = mode === 'job';
  const typeSelect = isJob
    ? `<select name="kind">${Object.entries(docKinds).map(([k, l]) => `<option value="${k}" ${k === 'authorization' ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
    : `<select name="kind">
        <optgroup label="Expense — has an amount">${Object.entries(META.categories).map(([k, c]) => `<option value="exp:${k}" ${k === 'fuel' ? 'selected' : ''}>${esc(c.label)} receipt</option>`).join('')}</optgroup>
        <optgroup label="Paperwork — no amount">${Object.entries(vKinds).filter(([k]) => k !== 'fuel_receipt').map(([k, l]) => `<option value="doc:${k}">${esc(l)}</option>`).join('')}</optgroup>
      </select>`;
  $app.innerHTML = `
  <div class="page-head"><div><h1>Upload</h1><div class="sub">Upload paperwork, type the job or fleet number, and it's saved there.</div></div></div>
  <div class="card" style="max-width:760px">
    <div class="seg" style="margin-bottom:14px"><a href="#/file" class="${isJob ? 'on' : ''}" style="${isJob ? 'background:var(--navy);color:#fff' : ''}">Customer job (Job #)</a><a href="#/file/fleet" class="${isJob ? '' : 'on'}" style="${isJob ? '' : 'background:var(--navy);color:#fff'}">Rental car (Fleet #)</a>${ME.role === 'admin' ? '<a href="#/accounting/expenses" title="Rent, utilities, supplies and other office costs">DC office</a>' : ''}</div>
    <form id="fp">
      <div class="row">
        <div><label>Type${typeSelect}</label>
          <div class="help">${FILE_FOLDERS.filter(f => f[0] === mode).map(f => `<a href="#" class="link" data-folder="${f[1]}">${esc(f[2])}</a>`).join(' · ')}</div></div>
        <div id="fp-no-wrap"><label>${isJob ? 'Job #' : 'Fleet #'} *<input name="no" id="fp-no" autocomplete="off" placeholder="${isJob ? 'e.g. F301' : 'e.g. 12'}"></label>
          <div class="help" id="fp-match">&nbsp;</div></div>
      </div>
      <div id="fp-exp" hidden>
        <div class="row"><div><label>Date<input type="date" name="date" value="${META.today}"></label></div>
          <div><label>Amount ($) *<input name="amount" inputmode="decimal" placeholder="0.00"></label></div>
          <div><label>Odometer<input name="mileage" type="number" min="0" id="fp-miles"></label></div></div>
        <div class="row"><div><label>Vendor<input name="vendor" placeholder="e.g. Circle K, QuikTrip"></label></div></div>
      </div>
      <div class="row"><div><label>Note<input name="note" placeholder="Optional"></label></div></div>
      <div class="row"><div><button type="button" class="primary" id="fp-camscan" style="width:100%;padding:14px;font-size:16px">📷 Scan with camera</button>
        <div class="help">Crops, straightens and cleans up each page and saves one PDF named with the number and type (e.g. <code>${isJob ? 'F310 Rental Agreement.pdf' : '12 Invoice.pdf'}</code>).</div></div></div>
      <div class="row"><div><label><span id="fp-file-lbl">Or upload file(s)</span><input type="file" name="files" multiple id="fp-files"></label>
        <div class="help" id="fp-file-help"></div></div></div>
      <label id="fp-scan-wrap" style="display:flex;gap:8px;align-items:center;font-weight:400;margin:4px 0 4px"><input type="checkbox" id="fp-scan" style="width:auto;margin:0">
        <span>Scan photos into one clean PDF <span class="muted">— sharper, white paper, black text; several photos become the pages of one PDF</span></span></label>
      <label id="fp-byname-wrap" style="display:flex;gap:8px;align-items:center;font-weight:400;margin:4px 0 12px"><input type="checkbox" id="fp-byname" style="width:auto;margin:0">
        <span>Each file is named with its ${isJob ? 'job' : 'fleet'} number (e.g. <code>${isJob ? 'F301.pdf' : '12.pdf'}</code>) — file them all at once</span></label>
      <div class="actions"><button class="primary" id="fp-go">Upload</button></div>
    </form>
    <div id="fp-out" style="margin-top:14px"></div>
  </div>`;

  const form = document.getElementById('fp'), noIn = document.getElementById('fp-no'), match = document.getElementById('fp-match');
  const byName = document.getElementById('fp-byname'), out = document.getElementById('fp-out'), scan = document.getElementById('fp-scan');
  const isExp = () => !isJob && form.kind.value.startsWith('exp:');
  let matched = null, seq = 0, blurOk = false, scanKind = null;

  const sync = () => {
    const exp = isExp();
    if (form.kind.value !== scanKind) { scanKind = form.kind.value; scan.checked = SCAN_KINDS.includes(scanKind); } // the type sets the default; a tick by hand stays until the type changes
    document.getElementById('fp-exp').hidden = !exp;
    document.getElementById('fp-scan-wrap').style.display = exp ? 'none' : 'flex';
    document.getElementById('fp-byname-wrap').style.display = exp ? 'none' : 'flex';
    if (exp) byName.checked = false;
    document.getElementById('fp-no-wrap').style.opacity = byName.checked ? .45 : 1;
    noIn.disabled = byName.checked;
    document.getElementById('fp-file-lbl').textContent = exp ? 'Receipt (photo or PDF)' : 'Or upload file(s)';
    document.getElementById('fp-camscan').parentElement.parentElement.style.display = exp ? 'none' : '';
    document.getElementById('fp-files').accept = exp ? 'image/*,application/pdf' : '';
    document.getElementById('fp-file-help').textContent = exp ? 'On a phone this opens the camera. Add more than one for multi-page receipts.'
      : byName.checked ? 'Choose any number of files; each goes to the number in its name.' : 'PDFs, photos, Word or Excel files, up to 30 MB each.';
  };
  form.kind.onchange = sync; byName.onchange = sync; sync();
  form.files.onchange = () => { blurOk = false; };
  scan.onchange = () => { blurOk = false; };
  document.querySelectorAll('[data-folder]').forEach(a => a.onclick = e => { e.preventDefault(); form.kind.value = a.dataset.folder; sync(); });

  const lookup = async () => {
    const v = noIn.value.trim(), mine = ++seq; matched = null;
    if (!v) { match.innerHTML = '&nbsp;'; return; }
    try {
      const r = await api('GET', `/api/file/lookup?${isJob ? 'job_no' : 'fleet_no'}=${encodeURIComponent(v)}`);
      if (mine !== seq) return;
      matched = r; match.innerHTML = `✓ <a href="${r.link}" target="_blank">${esc(r.label)}</a>`; match.style.color = '';
      if (r.mileage != null) document.getElementById('fp-miles').placeholder = r.mileage;
    } catch (err) { if (mine === seq) { match.textContent = '✗ ' + err.message; match.style.color = 'var(--red, #c0392b)'; } }
  };
  let t; noIn.oninput = () => { clearTimeout(t); t = setTimeout(lookup, 300); };

  const sendFile = (path, file) => fetch(path, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file })
    .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Upload failed'); return j; });
  const line = (ok, name, msg, link) => `<div style="padding:4px 0">${ok ? '✓' : '✗'} <b>${esc(name)}</b> → ${link ? `<a href="${link}" target="_blank">${esc(msg)}</a>` : `<span style="color:var(--red, #c0392b)">${esc(msg)}</span>`}</div>`;

  // 📷 Scan with camera: one PDF straight onto the job / car, named "F310 Rental Agreement.pdf"
  document.getElementById('fp-camscan').onclick = async () => {
    if (byName.checked) { byName.checked = false; sync(); }
    const no = noIn.value.trim();
    if (!no) { noIn.focus(); return toast(`Enter the ${isJob ? 'job' : 'fleet'} number first`, true); }
    if (!matched) { await lookup(); if (!matched) { noIn.focus(); return toast(`No ${isJob ? 'job' : 'car'} with that number`, true); } }
    const kind = isJob ? form.kind.value : form.kind.value.slice(4), label = (isJob ? META.docKinds : META.vehicleDocKinds)?.[kind] || '';
    const name = docScanName(isJob ? no.toUpperCase() : no, label), note = form.note.value || '';
    openDocScanner({ title: `${matched.label} · ${label}`, name, onDone: async file => {
      const q = new URLSearchParams({ [isJob ? 'job_no' : 'fleet_no']: no, kind, note, filename: name });
      const r = await sendFile(`/api/file/${isJob ? 'job' : 'vehicle'}?${q}`, file);
      out.insertAdjacentHTML('beforeend', line(true, name, r.label, isJob ? `#/jobs/${r.job_id}` : `#/v/${r.vehicle_id}`));
      toast(`Saved ${name}`);
    } });
  };

  form.onsubmit = async e => {
    e.preventDefault();
    const files = [...form.files.files], d = formData(form), btn = document.getElementById('fp-go');
    if (!files.length && !isExp()) return toast('Choose a file to upload', true);
    if (!byName.checked && !noIn.value.trim()) return toast(`Enter the ${isJob ? 'job' : 'fleet'} number`, true);
    btn.disabled = true; out.innerHTML = '';
    try {
      if (isExp()) { // a fleet expense with its receipt
        if (!d.amount) throw new Error('Enter the amount on the receipt');
        const r = await api('POST', '/api/receipts/vehicle', { fleet_no: noIn.value, category: d.kind.slice(4), cost: d.amount, date: d.date, mileage: d.mileage, vendor: d.vendor, description: d.note });
        const n = await uploadReceiptFiles(`/api/records/${r.id}/files`, files);
        out.innerHTML = line(true, `${META.categories[d.kind.slice(4)]?.label || 'Expense'} ${money(Number(d.amount), true)}`, `${matched?.label || r.unit}${n ? ` · ${n} receipt file${n > 1 ? 's' : ''}` : ''}`, matched?.link);
        toast('Receipt saved'); form.amount.value = ''; form.vendor.value = ''; form.note.value = ''; form.mileage.value = ''; form.files.value = '';
      } else {
        const kind = isJob ? d.kind : d.kind.slice(4);
        let items = files.map(f => ({ f, name: f.name }));
        const photos = scan.checked ? files.filter(isScanImage) : [];
        if (photos.length) {
          // blurry photos are stopped here, before anything is saved, so they can be taken again
          if (!blurOk) {
            btn.textContent = 'Checking photos…';
            const blurry = (await scanCheck(photos)).filter(r => r.blurry);
            if (blurry.length) {
              out.innerHTML = `<div style="padding:10px 12px;border:1px solid var(--red, #c0392b);border-radius:8px">
                <b>⚠ ${blurry.length === 1 ? 'This photo looks' : `${blurry.length} photos look`} blurry:</b> ${blurry.map(r => esc(r.file.name)).join(', ')}
                <div class="help" style="margin:6px 0 8px">Take ${blurry.length === 1 ? 'it' : 'them'} again: lay the paper flat in good light, hold the phone steady, and tap the screen on the text to focus before taking the picture. Nothing was uploaded.</div>
                <button type="button" id="fp-blur-ok" class="small">Upload anyway</button></div>`;
              document.getElementById('fp-blur-ok').onclick = () => { blurOk = true; form.requestSubmit(); };
              throw null;
            }
          }
          btn.textContent = 'Making PDF…';
          const others = files.filter(f => !photos.includes(f)), label = (isJob ? META.docKinds : META.vehicleDocKinds)?.[kind] || '';
          const scanned = [];
          if (byName.checked) { // each photo has its own number in its name, so each becomes its own PDF
            for (const f of photos) scanned.push({ f: await scanToPdf([f], scanPdfName(f, null)), name: f.name });
          } else {
            const pdf = await scanToPdf(photos, scanPdfName(photos[0], noIn.value.trim(), label));
            scanned.push({ f: pdf, name: photos.length > 1 ? `${photos.length} photos` : photos[0].name });
          }
          items = [...scanned, ...others.map(f => ({ f, name: f.name }))];
        }
        btn.textContent = 'Uploading…';
        let ok = 0;
        for (const { f, name } of items) {
          const no = byName.checked ? name : noIn.value;
          const q = new URLSearchParams({ [isJob ? 'job_no' : 'fleet_no']: no, kind, note: d.note || '', filename: f.name });
          try {
            const r = await sendFile(`/api/file/${isJob ? 'job' : 'vehicle'}?${q}`, f);
            const shown = f.name === name ? name : `${name} → ${f.name}`;
            out.insertAdjacentHTML('beforeend', line(true, shown, r.label, isJob ? `#/jobs/${r.job_id}` : `#/v/${r.vehicle_id}`)); ok++;
          } catch (err) { out.insertAdjacentHTML('beforeend', line(false, name, err.message)); }
        }
        toast(`${ok} of ${items.length} file${items.length > 1 ? 's' : ''} saved`, ok < items.length);
        if (ok === items.length) { form.files.value = ''; blurOk = false; }
      }
    } catch (err) { if (err) fail(err); }
    btn.disabled = false; btn.textContent = 'Upload';
  };
}

// ---- Paperwork card on a rental car's page ----
async function vehicleDocsCard(v) {
  const { kinds, documents } = await api('GET', `/api/vehicles/${v.id}/documents`);
  return `<div class="card" id="vdocs-card">
    <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">Paperwork</h2>
      <select id="vd-kind" style="width:auto;margin:0">${Object.entries(kinds).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
      <label class="btn small primary" style="cursor:pointer;margin:0">＋ Upload<input type="file" hidden multiple id="vd-file"></label></div>
    ${documents.length ? `<div class="table-wrap"><table><tr><th>File</th><th>Type</th><th>Note</th><th>Added</th><th></th></tr>
      ${documents.map(d => `<tr><td><a href="${d.url}" target="_blank">${esc(d.filename)}</a></td><td>${esc(d.kind_label)}</td><td>${esc(d.note || '')}</td>
        <td class="muted">${fmtDate(new Date(d.created_at).toLocaleDateString('en-CA'))}${d.uploaded_by ? ' · ' + esc(d.uploaded_by) : ''}</td><td class="r"><button class="link danger small" data-vddel="${d.id}">Delete</button></td></tr>`).join('')}
    </table></div>` : '<p class="muted" style="margin:0">No paperwork yet — title, registration, insurance card, repair or parts invoices. You can also file it from <a href="#/file/fleet">Upload</a> by fleet number.</p>'}
  </div>`;
}
function bindVehicleDocs(v, rerender) {
  const inp = document.getElementById('vd-file');
  if (!inp) return;
  inp.onchange = async () => {
    let n = 0;
    for (const f of inp.files) {
      const q = new URLSearchParams({ kind: document.getElementById('vd-kind').value, filename: f.name });
      const r = await fetch(`/api/vehicles/${v.id}/documents?${q}`, { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream' }, body: f });
      if (r.ok) n++; else toast((await r.json().catch(() => ({}))).error || `${f.name} failed`, true);
    }
    if (n) { toast(`${n} file${n > 1 ? 's' : ''} saved`); rerender(); }
  };
  document.querySelectorAll('[data-vddel]').forEach(b => b.onclick = async () => {
    if (!confirm("Delete this file?\n\nIt goes to the trash for 30 days (Paperwork → Trash), and its copy in Google Drive goes to Drive's trash.")) return;
    try { await api('DELETE', '/api/vehicle-documents/' + b.dataset.vddel); toast('Moved to the trash · Paperwork → Trash puts it back within 30 days'); rerender(); } catch (err) { fail(err); }
  });
}
