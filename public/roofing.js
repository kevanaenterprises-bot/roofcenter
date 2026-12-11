// Roofing records on the job page and their own pages: supplements, mortgage checks, measurements, proposals, permits,
// dumpsters & deliveries, lien waivers, commissions, warranties, service tickets, sub insurance, and the history of
// insurance estimates read from Xactimate / Symbility. The forms are built from the descriptions in src/roofing.js.
// Uses helpers from app.js (api, esc, money, fmtDate, fmtStamp, badge, toast, fail, ME) and integrations.js (modal, uploadFile).
const Roofing = (() => {
  let META = null, LISTS = null, VENDORS = null;
  const meta = async () => META || (META = (await api('GET', '/api/roofing/meta')).kinds);
  const lists = async () => LISTS || (LISTS = (await api('GET', '/api/lists')).lists);
  const vendors = async () => VENDORS || (VENDORS = await api('GET', '/api/vendors'));
  const isAdmin = () => ME && ME.role === 'admin';
  const kindsFor = (M, scope) => Object.entries(M).filter(([, k]) => k.scope === scope && !k.hidden && (!k.admin || isAdmin()));
  let tab = null; // the job card's open tab (kept while you move between jobs)

  // ---------- show a value ----------
  const STATUS_COLOR = { Approved: 'ok', Accepted: 'ok', Issued: 'ok', Passed: 'ok', Released: 'ok', Deposited: 'ok', Received: 'ok', Done: 'ok', Paid: 'ok', 'Picked up': 'ok', Closed: 'ok', Delivered: 'ok', Sent: 'soon',
    Draft: 'missing', 'To apply': 'missing', 'To order': 'missing', Open: 'soon', Requested: 'soon', Owed: 'soon', Denied: 'overdue', Declined: 'overdue', Failed: 'overdue', Emergency: 'overdue', Canceled: 'retired', 'Not needed': 'retired' };
  function show(f, v, row) {
    if (v === null || v === undefined || v === '') return '<span class="muted">—</span>';
    if (f.type === 'money') return money(v, true);
    if (f.type === 'date') return fmtDate(v);
    if (f.type === 'yesno') return v ? 'Yes' : 'No';
    if (f.type === 'vendor_id') return esc(row.vendor_name || v);
    if (f.key === 'status' || f.key === 'priority') return badge(STATUS_COLOR[v] || 'soon', v);
    if (f.type === 'longtext') return `<span title="${esc(v)}">${esc(String(v).length > 60 ? String(v).slice(0, 58) + '…' : v)}</span>`;
    return esc(v);
  }
  const today = () => new Date().toLocaleDateString('en-CA');
  const dueBadge = (kind, k, r) => {
    if (!k.due || !r[k.due] || !isOpenRow(kind, r)) return '';
    return r[k.due] < today() ? ' ' + badge('overdue', 'Overdue') : r[k.due] === today() ? ' ' + badge('soon', 'Today') : '';
  };

  // ---------- the form for one record ----------
  async function input(f, v) {
    const name = `name="${f.key}"`, val = v ?? f.def ?? '';
    if (f.type === 'longtext') return `<textarea ${name} rows="3">${esc(val)}</textarea>`;
    if (f.type === 'date') return `<input type="date" ${name} value="${esc(val)}">`;
    if (f.type === 'money' || f.type === 'number') return `<input ${name} inputmode="decimal" value="${val === '' ? '' : esc(val)}" ${f.type === 'money' ? 'placeholder="$"' : ''}>`;
    if (f.type === 'yesno') return `<select ${name}><option value="">—</option><option value="1" ${val === 1 ? 'selected' : ''}>Yes</option><option value="0" ${val === 0 ? 'selected' : ''}>No</option></select>`;
    if (f.type === 'select') return `<select ${name}>${f.def ? '' : '<option value="">—</option>'}${f.options.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    if (f.type === 'list') {
      const L = (await lists())[f.list_key] || [];
      return `<input ${name} list="dl-${f.key}" value="${esc(val)}"><datalist id="dl-${f.key}">${L.map(o => `<option value="${esc(o.value)}">`).join('')}</datalist>`;
    }
    if (f.type === 'vendor' || f.type === 'vendor_id') {
      const V = (await vendors()).vendors.filter(x => !f.vendorTypes || f.vendorTypes.includes(x.type));
      if (f.type === 'vendor_id') return `<select ${name}><option value="">— pick —</option>${V.map(x => `<option value="${x.id}" ${x.id === v ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <span class="help">Not listed? Add them on the <a href="#/vendors">Vendors</a> page as a Subcontractor.</span>`;
      return `<input ${name} list="dl-${f.key}" value="${esc(val)}"><datalist id="dl-${f.key}">${V.map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>`;
    }
    if (f.type === 'options') {
      const opts = Array.isArray(v) && v.length ? v : [{ name: 'Good', scope: '', price: '' }, { name: 'Better', scope: '', price: '' }, { name: 'Best', scope: '', price: '' }];
      return `<div class="rf-opts">${opts.map(optRow).join('')}</div><button type="button" class="small" data-addopt>+ Add an option</button>`;
    }
    return `<input ${name} value="${esc(val)}">`;
  }
  const optRow = o => `<div class="rf-opt"><div class="row" style="margin:0"><div><label>Option<input data-o="name" value="${esc(o.name)}"></label></div><div><label>Price<input data-o="price" inputmode="decimal" value="${esc(o.price)}"></label></div></div>
    <label>What's included<textarea data-o="scope" rows="3" placeholder="Shingle line and color, underlayment, ice &amp; water, ventilation, warranty…">${esc(o.scope)}</textarea></label>
    <button type="button" class="link small danger" data-delopt>Remove this option</button></div>`;

  async function editForm(kind, row, { jobId = null, onSaved, jobPicker = false } = {}) {
    const M = await meta(), k = M[kind];
    const fields = k.fields;
    const short = fields.filter(f => !['longtext', 'options'].includes(f.type)), long = fields.filter(f => ['longtext', 'options'].includes(f.type));
    let picker = '';
    if (jobPicker) {
      const g = await api('GET', '/api/grid');
      picker = `<label>Job${k.jobOptional ? ' (optional)' : ''}<input name="__job" list="dl-jobs" placeholder="Type the job number or the customer's name" ${k.jobOptional ? '' : 'required'}>
        <datalist id="dl-jobs">${g.rows.slice(0, 1500).map(r => `<option value="${esc((r.job_no || r.id) + ' · ' + (r.customer_name || ''))}" data-id="${r.id}">`).join('')}</datalist></label>`;
      editForm._rows = g.rows;
    }
    const m = modal(`<h2>${row ? 'Edit' : 'Add'} ${esc(k.one)}</h2>
      ${k.hint ? `<p class="help" style="margin-top:-6px">${esc(k.hint)}</p>` : ''}
      <form id="rf-form">${picker}
        <div class="row">${(await Promise.all(short.map(async f => `<div><label>${esc(f.label)}${await input(f, row?.[f.key])}</label>${f.hint ? `<div class="help">${esc(f.hint)}</div>` : ''}</div>`))).join('')}</div>
        ${(await Promise.all(long.map(async f => `<label>${esc(f.label)}${await input(f, row?.[f.key])}</label>${f.hint ? `<div class="help" style="margin:-6px 0 8px">${esc(f.hint)}</div>` : ''}`))).join('')}
        <div class="actions"><button class="primary">${row ? 'Save' : 'Add'}</button>${row ? '<button type="button" class="danger" id="rf-del">Delete</button>' : ''}</div>
      </form>`, true);
    const f = m.el.querySelector('#rf-form');
    const box = f.querySelector('.rf-opts');
    f.querySelector('[data-addopt]')?.addEventListener('click', () => box.insertAdjacentHTML('beforeend', optRow({ name: '', scope: '', price: '' })));
    f.addEventListener('click', e => { if (e.target.matches('[data-delopt]')) e.target.closest('.rf-opt').remove(); });
    f.onsubmit = async e => {
      e.preventDefault();
      const data = {};
      for (const fl of fields) {
        if (fl.type === 'options') { data[fl.key] = [...f.querySelectorAll('.rf-opt')].map(o => ({ name: o.querySelector('[data-o=name]').value, price: o.querySelector('[data-o=price]').value, scope: o.querySelector('[data-o=scope]').value })); continue; }
        const el = f.elements[fl.key]; if (el) data[fl.key] = el.value;
      }
      if (jobPicker) {
        const v = f.elements.__job.value.trim();
        if (v) {
          const no = v.split(' · ')[0];
          const hit = editForm._rows.find(r => String(r.job_no || r.id) === no) || editForm._rows.find(r => (r.customer_name || '').toLowerCase() === v.toLowerCase());
          if (!hit) return toast("Couldn't find that job — pick it from the list", true);
          data.job_id = hit.id;
        }
      } else if (jobId) data.job_id = jobId;
      try {
        if (row) await api('PUT', `/api/roofing/${kind}/${row.id}`, data); else await api('POST', `/api/roofing/${kind}`, data);
        m.close(); toast(row ? 'Saved' : `${k.one[0].toUpperCase() + k.one.slice(1)} added`); onSaved && onSaved();
      } catch (err) { fail(err); }
    };
    m.el.querySelector('#rf-del')?.addEventListener('click', async () => {
      if (!confirm(`Delete this ${k.one}?`)) return;
      try { await api('DELETE', `/api/roofing/${kind}/${row.id}`); m.close(); toast('Deleted'); onSaved && onSaved(); } catch (err) { fail(err); }
    });
  }

  // ---------- a table of records ----------
  function table(kind, k, rows, { withJob = false } = {}) {
    const cols = k.fields.filter(f => f.list !== false && f.type !== 'options');
    if (!rows.length) return `<p class="muted" style="margin:6px 0 0">No ${esc(k.label.toLowerCase())} yet.</p>`;
    return `<div class="table-wrap"><table class="rf-table"><tr>${withJob ? '<th>Job</th>' : ''}${cols.map(f => `<th class="${f.type === 'money' ? 'r' : ''}">${esc(f.label)}</th>`).join('')}<th></th></tr>
      ${rows.map(r => `<tr class="click" data-rf="${kind}:${r.id}">${withJob ? `<td class="nowrap">${r.job_id ? `<a href="#/jobs/${r.job_id}" onclick="event.stopPropagation()">${esc(r.number)}</a> <span class="help">${esc(r.job_customer || '')}</span>` : r.vendor_name ? esc(r.vendor_name) : '<span class="muted">No job</span>'}</td>` : ''}
        ${cols.map(f => `<td class="${f.type === 'money' ? 'r num' : ''}">${show(f, r[f.key], r)}${f.key === k.due ? dueBadge(kind, k, r) : ''}</td>`).join('')}
        <td class="r nowrap">${kind === 'proposals' ? `<a class="btn small" href="/api/roofing/proposals/${r.id}/pdf" target="_blank" onclick="event.stopPropagation()">PDF</a> <button class="small" data-savepdf="${r.id}">Save to Documents</button>` : ''}</td></tr>`).join('')}
    </table></div>`;
  }
  function bindTable(root, rowsByKind, reload, opts = {}) {
    root.querySelectorAll('[data-rf]').forEach(tr => tr.onclick = () => {
      const [kind, id] = tr.dataset.rf.split(':');
      editForm(kind, rowsByKind[kind].find(r => r.id === Number(id)), { onSaved: reload, ...opts });
    });
    root.querySelectorAll('[data-savepdf]').forEach(b => b.onclick = async e => {
      e.stopPropagation();
      try { await api('POST', `/api/roofing/proposals/${b.dataset.savepdf}/save-pdf`); toast("Saved to the job's Documents"); reload(); } catch (err) { fail(err); }
    });
  }

  // ---------- insurance estimates read onto the job ----------
  function estimatesCard(estimates) {
    if (!estimates.length) return '';
    const last = estimates[estimates.length - 1];
    return `<div class="card" id="rf-est"><div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0;flex:1">Insurance estimates <span class="muted" style="font-weight:400;font-size:13px">· ${estimates.length} read from ${esc([...new Set(estimates.map(e => e.source))].join(' / '))}</span></h2>
      <button class="small" id="rf-est-imp">🧾 Import estimate / supplement</button></div>
      <div class="table-wrap"><table><tr><th>Estimate</th><th class="r">RCV</th><th class="r">Change</th><th class="r">Depreciation</th><th class="r">ACV</th><th class="r">Deductible</th><th class="r">Net claim</th><th class="r">Squares</th><th></th></tr>
      ${estimates.map(e => `<tr><td title="Read ${esc(fmtStamp(e.created_at))} by ${esc(e.created_by || '')}"><b>${esc(e.label)}</b>${e.checks.some(c => !c.ok) ? ` <b style="color:#9a5c00" title="The printed totals didn't add up — check the PDF">⚠</b>` : ''}<div class="help">${esc(e.estimate_name || '')} · ${fmtDate(String(e.created_at).slice(0, 10))}</div></td><td class="r num">${money(e.rcv, true)}</td>
        <td class="r num">${e.change == null ? '' : `<b style="color:${e.change > 0 ? 'var(--green)' : e.change < 0 ? 'var(--red)' : 'inherit'}">${e.change > 0 ? '+' : ''}${money(e.change, true)}</b>`}</td>
        <td class="r num nowrap">${money(e.rec_dep, true)}${e.nonrec_dep ? `<div class="help">+${money(e.nonrec_dep, true)} non-rec.</div>` : ''}</td><td class="r num">${money(e.acv, true)}</td><td class="r num">${money(e.deductible, true)}</td><td class="r num">${money(e.net_claim, true)}</td>
        <td class="r">${e.squares ?? '—'}</td>
        <td class="r nowrap"><button class="small" data-est="${e.id}">${e.change != null ? 'Changes' : 'Lines'}</button>${e.document_id ? ` <a class="btn small" href="/api/documents/${e.document_id}/file" target="_blank">PDF</a>` : ''}</td></tr>`).join('')}
      </table></div>
      ${last.rec_dep ? `<p class="help" style="margin-bottom:0">Recoverable depreciation of <b>${money(last.rec_dep, true)}</b> is released once the work is done and the certificate of completion is sent.</p>` : ''}</div>`;
  }
  async function showEstimate(id) {
    const e = await api('GET', `/api/ins-estimates/${id}`);
    const sec = {}; for (const l of e.lines) (sec[l.section || ''] ||= []).push(l);
    modal(`<h2>${esc(e.source)} ${esc(e.label.toLowerCase())}</h2>
      <p class="muted" style="margin-top:-6px">${esc(e.estimate_name || '')}${e.price_list ? ' · price list ' + esc(e.price_list) : ''} · RCV ${money(e.rcv, true)} · ACV ${money(e.acv, true)}</p>
      ${e.diff ? `<h3 style="margin:14px 0 6px">What changed from the estimate before</h3>${e.diff.length ? `<table><tr><th></th><th>Line</th><th class="r">Qty</th><th class="r">RCV</th></tr>
        ${e.diff.map(d => `<tr><td>${badge(d.change === 'added' ? 'ok' : d.change === 'removed' ? 'overdue' : 'soon', d.change)}</td><td>${esc(d.desc)}</td>
          <td class="r nowrap">${d.was_qty != null && d.was_qty !== d.qty ? `${d.was_qty} → ` : ''}${d.qty ?? ''} ${esc(d.unit || '')}</td><td class="r num nowrap">${d.was_rcv != null ? money(d.was_rcv, true) + ' → ' : ''}${money(d.rcv, true)}</td></tr>`).join('')}</table>`
        : '<p class="muted">The line items are the same — only totals changed.</p>'}` : ''}
      ${e.checks.length ? `<p class="help">${e.checks.map(c => `${c.ok ? '✓' : '⚠'} ${esc(c.label)}${c.ok ? '' : `: printed ${money(c.printed, true)}, adds to ${money(c.computed, true)}`}`).join(' · ')}</p>` : ''}
      <h3 style="margin:14px 0 6px">Line items (${e.lines.length})</h3>
      <div class="table-wrap" style="max-height:50vh;overflow:auto"><table><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Price</th><th class="r">RCV</th><th class="r">Deprec.</th><th class="r">ACV</th></tr>
      ${Object.entries(sec).map(([s, ls]) => `${s ? `<tr><td colspan="7"><b>${esc(s)}</b></td></tr>` : ''}${ls.map(l => `<tr><td class="muted">${l.n ?? ''}</td><td>${esc(l.desc)}</td><td class="r nowrap">${l.qty} ${esc(l.unit)}</td>
        <td class="r num">${l.price != null ? money(l.price, true) : ''}</td><td class="r num">${money(l.rcv, true)}</td><td class="r num">${l.dep_nonrec ? `<span title="non-recoverable">&lt;${money(l.dep_nonrec, true)}&gt;</span>` : l.dep != null ? money(l.dep, true) : ''}</td><td class="r num">${l.acv != null ? money(l.acv, true) : ''}</td></tr>`).join('')}`).join('')}</table></div>`, true);
  }

  // ---------- the job page ----------
  async function jobCards(job) {
    if (!ME || !['admin', 'office'].includes(ME.role)) return '';
    const [M, d] = await Promise.all([meta(), api('GET', `/api/jobs/${job.id}/roofing`)]);
    const kinds = kindsFor(M, 'job').filter(([kind]) => d.kinds[kind]);
    if (!tab || !kinds.some(([k]) => k === tab)) tab = (kinds.find(([kind]) => d.kinds[kind].length) || kinds[0])[0];
    const k = M[tab], rows = d.kinds[tab];
    jobCards._d = d;
    return `${estimatesCard(d.estimates)}
    <div class="card" id="rf-card"><div class="rf-tabs">${kinds.map(([kind, x]) => {
      const n = d.kinds[kind].length, open = x.open ? d.kinds[kind].filter(r => isOpenRow(kind, r)).length : 0;
      return `<button class="rf-tab ${kind === tab ? 'on' : ''}" data-tab="${kind}">${x.icon} ${esc(x.label)}${n ? ` <span class="rf-n ${open ? 'open' : ''}">${n}</span>` : ''}</button>`;
    }).join('')}</div>
      <div class="toolbar" style="margin:10px 0 6px"><p class="help" style="margin:0;flex:1">${esc(k.hint || '')}</p>
        ${tab === 'measurements' ? '<button class="small primary" id="rf-measure">📐 Upload report PDF</button>' : ''}
        ${!d.estimates.length && tab === 'supplements' ? '<button class="small" id="rf-est-imp2">🧾 Import estimate</button>' : ''}
        <button class="small ${tab === 'measurements' ? '' : 'primary'}" id="rf-add">+ Add ${esc(k.one)}</button>
        <a class="btn small" href="#/r/${tab}">All jobs →</a></div>
      ${table(tab, k, rows)}</div>`;
  }
  // which records still need something (mirrors KINDS[kind].open in src/roofing.js)
  function isOpenRow(kind, r) {
    switch (kind) {
      case 'supplements': return ['Draft', 'Sent', 'Appraisal'].includes(r.status);
      case 'mortgage_checks': return !['Released', 'Deposited'].includes(r.status);
      case 'proposals': return ['Draft', 'Sent'].includes(r.status);
      case 'permits': return !['Passed', 'Closed', 'Not needed'].includes(r.status);
      case 'logistics': return ['To order', 'Ordered', 'Scheduled'].includes(r.status) || (r.kind === 'Dumpster' && r.status === 'Delivered');
      case 'lien_waivers': return r.status === 'Requested';
      case 'commissions': return ['Owed', 'Approved'].includes(r.status);
      case 'warranties': return r.kind !== 'Workmanship' && !r.registered_on;
      case 'service_tickets': return ['Open', 'Scheduled', 'In progress'].includes(r.status);
      default: return false;
    }
  }
  function bindJob(job, rerender) {
    const c = document.getElementById('rf-card'); if (!c) return;
    const d = jobCards._d;
    c.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; rerender(); });
    c.querySelector('#rf-add').onclick = () => editForm(tab, null, { jobId: job.id, onSaved: rerender });
    bindTable(c, d.kinds, rerender);
    const imp = () => cccImport(job.id);
    document.getElementById('rf-est-imp')?.addEventListener('click', imp);
    document.getElementById('rf-est-imp2')?.addEventListener('click', imp);
    document.querySelectorAll('#rf-est [data-est]').forEach(b => b.onclick = () => showEstimate(Number(b.dataset.est)).catch(fail));
    c.querySelector('#rf-measure')?.addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/pdf,.pdf';
      inp.onchange = async () => {
        const file = inp.files[0]; if (!file) return;
        try {
          const r = await uploadFile(`/api/jobs/${job.id}/measurements/import?filename=${encodeURIComponent(file.name)}`, file);
          toast(`${r.read.source_label}: ${r.read.squares ?? '?'} squares${r.read.pitch ? ', ' + r.read.pitch + ' pitch' : ''} — saved to the job and its Documents`);
          rerender();
        } catch (e) { fail(e); }
      };
      inp.click();
    });
  }

  // ---------- a page for one kind, across all jobs ----------
  let pageOpen = true;
  async function page(el, kind) {
    const M = await meta(), k = M[kind];
    if (!k || (k.admin && !isAdmin())) { location.hash = '#/home'; return; }
    const rows = await api('GET', `/api/roofing/${kind}${pageOpen && k.open ? '?open=1' : ''}`);
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const expiring = kind === 'sub_insurance' ? rows.filter(r => (r.gl_expires && r.gl_expires <= soon) || (!r.wc_exempt && r.wc_expires && r.wc_expires <= soon)) : [];
    el.innerHTML = `<div class="page-head"><div><h1>${k.icon} ${esc(k.label)}</h1><div class="sub">${esc(k.hint || '')}</div></div>
      <div class="actions">${k.open ? `<div class="seg"><button class="${pageOpen ? 'on' : ''}" data-open="1">Still open</button><button class="${pageOpen ? '' : 'on'}" data-open="0">All</button></div>` : ''}
      <button class="primary" id="rf-new">+ Add ${esc(k.one)}</button></div></div>
      ${expiring.length ? `<div class="alert red"><b>⚠ ${expiring.length} subcontractor${expiring.length === 1 ? "'s" : "s'"} insurance has run out or runs out within 30 days:</b> ${expiring.map(r => esc(r.vendor_name || '?')).join(', ')}. Don't send them out until a new certificate is in.</div>` : ''}
      <div class="card">${table(kind, k, rows, { withJob: k.scope !== 'none' })}</div>`;
    const reload = () => page(el, kind);
    el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { pageOpen = b.dataset.open === '1'; reload(); });
    el.querySelector('#rf-new').onclick = () => editForm(kind, null, { onSaved: reload, jobPicker: k.scope === 'job' });
    bindTable(el, { [kind]: rows }, reload);
  }

  // ---------- commissions ----------
  let commShow = 'done';
  async function commissionsPage(el) {
    if (!isAdmin()) { location.hash = '#/home'; return; }
    const [M, r] = await Promise.all([meta(), api('GET', `/api/roofing/commission-report?show=${commShow}`)]);
    const reps = (await lists()).salesperson || [];
    const planOf = rep => r.plans.find(p => String(p.rep || '').toLowerCase() === String(rep).toLowerCase());
    el.innerHTML = `<div class="page-head"><div><h1>💰 Commissions</h1><div class="sub">What each rep has earned, from their plan, the checks received (or the approved amount and supplements until checks are in) and the job's costs.</div></div>
      <div class="actions"><div class="seg"><button class="${commShow === 'done' ? 'on' : ''}" data-show="done">Completed jobs</button><button class="${commShow === 'all' ? 'on' : ''}" data-show="all">Every job</button></div>
        <a class="btn" href="#/r/commissions">Commission records</a></div></div>
      <div class="card"><h2>By rep</h2>${r.reps.length ? `<table><tr><th>Rep</th><th>Plan</th><th class="r">Jobs</th><th class="r">Earned</th><th class="r">Recorded</th><th class="r">Paid</th><th class="r">Not recorded yet</th></tr>
        ${r.reps.map(x => { const p = planOf(x.rep); return `<tr><td><b>${esc(x.rep)}</b></td><td>${p ? `${esc(p.basis)} · ${p.basis === 'Flat per job' ? money(p.rate) : p.rate + '%'}` : '<span class="muted">No plan</span>'}</td>
          <td class="r">${x.jobs}</td><td class="r num">${money(x.earned, true)}</td><td class="r num">${money(x.recorded, true)}</td><td class="r num">${money(x.paid, true)}</td><td class="r num"><b>${money(x.left, true)}</b></td></tr>`; }).join('')}</table>`
        : '<p class="muted">No jobs with a SALES REP yet.</p>'}</div>
      <div class="card"><div class="toolbar"><h2 style="margin:0;flex:1">Plans</h2><button class="small primary" id="cp-new">+ Add a plan</button></div>
        <p class="help" style="margin-top:0">% of profit = (checks in − job costs) × rate. % of contract = (amount approved + supplements) × rate.${reps.length ? '' : ' Add your reps under Customers → Edit dropdown lists → Sales reps.'}</p>
        ${table('commission_plans', M.commission_plans, r.plans)}</div>
      <div class="card"><h2>Jobs</h2>${r.jobs.length ? `<div class="table-wrap"><table><tr><th>Job</th><th>Rep</th><th class="r">Contract</th><th class="r">Checks in</th><th class="r">Costs</th><th class="r">Profit</th><th class="r">Earned</th><th class="r">Recorded</th><th></th></tr>
        ${r.jobs.map(j => `<tr><td><a href="#/jobs/${j.job_id}">${esc(j.number)}</a> <span class="help">${esc(j.customer || '')}</span></td><td>${esc(j.rep)}</td>
          <td class="r num">${money(j.contract)}</td><td class="r num">${money(j.checks_in)}</td><td class="r num">${money(j.costs)}</td><td class="r num">${money(j.profit)}</td>
          <td class="r num"><b>${j.earned == null ? '—' : money(j.earned, true)}</b><div class="help">${esc(j.basis)}</div></td><td class="r num">${money(j.recorded, true)}${j.paid ? `<div class="help">${money(j.paid, true)} paid</div>` : ''}</td>
          <td class="r">${j.earned != null && j.left > 0.009 ? `<button class="small primary" data-rec="${j.job_id}">Record ${money(j.left, true)}</button>` : j.earned != null ? '✓' : ''}</td></tr>`).join('')}</table></div>`
        : `<p class="muted">${commShow === 'done' ? 'No completed jobs with a SALES REP yet.' : 'No jobs with a SALES REP yet.'}</p>`}</div>`;
    const reload = () => commissionsPage(el);
    el.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { commShow = b.dataset.show; reload(); });
    el.querySelector('#cp-new').onclick = () => editForm('commission_plans', null, { onSaved: reload });
    bindTable(el, { commission_plans: r.plans }, reload);
    el.querySelectorAll('[data-rec]').forEach(b => b.onclick = async () => {
      const j = r.jobs.find(x => x.job_id === Number(b.dataset.rec));
      try { await api('POST', '/api/roofing/commissions', { job_id: j.job_id, rep: j.rep, amount: j.left, basis: j.basis, status: 'Owed' }); toast(`Recorded ${money(j.left, true)} owed to ${j.rep}`); reload(); } catch (e) { fail(e); }
    });
  }

  return { jobCards, bindJob, page, commissionsPage, showEstimate };
})();
