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
        <td class="r nowrap">${kind === 'proposals' ? `<a class="btn small" href="/api/roofing/proposals/${r.id}/pdf" target="_blank" onclick="event.stopPropagation()">PDF</a> <button class="small" data-savepdf="${r.id}">Save to Documents</button>` : ''}${kind === 'measurements' ? `${r.hover_url ? `<a class="btn small" href="${esc(r.hover_url)}" target="_blank" onclick="event.stopPropagation()">3D</a> ` : ''}<button class="small primary" data-calc="${r.id}">📦 Materials &amp; price</button>` : ''}</td></tr>`).join('')}
    </table></div>`;
  }
  function bindTable(root, rowsByKind, reload, opts = {}) {
    root.querySelectorAll('[data-rf]').forEach(tr => tr.onclick = () => {
      const [kind, id] = tr.dataset.rf.split(':');
      editForm(kind, rowsByKind[kind].find(r => r.id === Number(id)), { onSaved: reload, ...opts });
    });
    root.querySelectorAll('[data-calc]').forEach(b => b.onclick = e => { e.stopPropagation(); materialsModal(Number(b.dataset.calc), opts.afterProposal || reload).catch(fail); });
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
    const hv = tab === 'measurements' ? await api('GET', `/api/jobs/${job.id}/hover`).catch(() => null) : null;
    jobCards._hv = hv;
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
      ${hv ? hoverPanel(job, hv) : ''}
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
    bindTable(c, d.kinds, rerender, { afterProposal: () => { tab = 'proposals'; rerender(); } });
    bindHoverPanel(c, job, jobCards._hv, rerender);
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

  // ---------- Hover: send a phone scan, see where it is ----------
  const SCAN_STATE = { sent: ['soon', 'Link sent — waiting for photos'], scanning: ['soon', 'Taking photos'], processing: ['soon', 'Photos in — Hover is measuring'],
    completed: ['ok', 'Measured'], failed: ['overdue', 'Failed'], error: ['overdue', "Couldn't send"], canceled: ['retired', 'Canceled'] };
  function hoverPanel(job, hv) {
    const head = hv.connected
      ? `<button class="small primary" id="hv-send">📱 Send Hover scan</button>`
      : `<span class="help">${hv.configured || isAdmin() ? `Hover isn't connected. ${isAdmin() ? '<a href="#/settings">Connect it in Settings</a>' : 'Ask an admin to connect it in Settings'} so reps can measure a roof with their phone.` : ''}</span>`;
    if (!hv.connected && !hv.scans.length && !isAdmin()) return '';
    return `<div class="rf-hover"><div class="toolbar" style="margin:0 0 6px"><b style="flex:1">📱 Hover phone scans</b>${head}</div>
      ${hv.connected && !hv.scans.length ? '<p class="help" style="margin:0">The rep (or the homeowner) gets a text with a link, walks around the house taking about 8 photos in the Hover app, and the roof measurements show up here — usually within a few hours.</p>' : ''}
      ${hv.scans.length ? `<table>${hv.scans.map(s => { const [st, txt] = SCAN_STATE[s.state] || ['soon', s.state]; return `<tr><td>${badge(st, txt)}</td>
        <td>${esc(s.capturing_name || '')} <span class="help">${esc(s.capturing_email || '')}${s.capturing_phone ? ' · ' + esc(s.capturing_phone) : ''}</span></td>
        <td class="help">${esc((hv.deliverables || {})[s.deliverable] || '')}</td><td class="help nowrap">sent ${fmtStamp(s.created_at)}${s.completed_at ? '<br>done ' + fmtStamp(s.completed_at) : ''}</td>
        <td class="r nowrap">${s.link ? `<button class="small" data-copylink="${esc(s.link)}">Copy link</button> ` : ''}${!['completed', 'failed', 'error', 'canceled'].includes(s.state) ? `<button class="small" data-check="${s.id}">Check now</button>` : ''}</td></tr>
        ${s.error ? `<tr><td></td><td colspan="4" class="help" style="color:var(--red)">${esc(s.error)}</td></tr>` : ''}`; }).join('')}</table>` : ''}</div>`;
  }
  function bindHoverPanel(c, job, hv, rerender) {
    if (!hv) return;
    c.querySelectorAll('[data-copylink]').forEach(b => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copylink).then(() => toast('Link copied'), () => prompt('Copy the link:', b.dataset.copylink)); });
    c.querySelectorAll('[data-check]').forEach(b => b.onclick = async () => { b.disabled = true; try { const s = await api('POST', `/api/hover/scans/${b.dataset.check}/check`); toast(s.state === 'completed' ? 'Measurements are in' : 'Not finished yet — Hover is still working on it'); rerender(); } catch (e) { b.disabled = false; fail(e); } });
    c.querySelector('#hv-send')?.addEventListener('click', async () => {
      const users = await api('GET', '/api/users').catch(() => []);
      const people = (Array.isArray(users) ? users : users.users || []).filter(u => u.active && u.email);
      const m = modal(`<h2>📱 Send a Hover scan</h2>
        <p class="help" style="margin-top:-6px">Hover texts and emails a link. Whoever gets it opens the Hover app and walks around ${esc(job.address || 'the house')} taking about 8 photos. When Hover finishes the 3D model, the measurements come back to this job by themselves.</p>
        <form id="hv-form">
          ${people.length ? `<label>Send it to<select id="hv-who"><option value="">— someone on the team —</option>${people.map(u => `<option data-name="${esc(u.name)}" data-email="${esc(u.email)}" data-phone="${esc(u.phone || '')}">${esc(u.name)} (${esc(u.role)})</option>`).join('')}
            <option data-name="${esc(job.customer_name || '')}" data-email="${esc(job.customer_email || '')}" data-phone="${esc(job.customer_phone || '')}">The homeowner — ${esc(job.customer_name || '')}</option></select></label>` : ''}
          <div class="row"><div><label>Name<input name="name" required></label></div><div><label>Email<input name="email" type="email" required></label></div><div><label>Mobile (for the text)<input name="phone" inputmode="tel"></label></div></div>
          <label>What to measure<select name="deliverable">${Object.entries(hv.deliverables).map(([v, l]) => `<option value="${v}" ${Number(v) === hv.deliverable ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <div class="help" style="margin:-6px 0 10px">Roof only is cheapest and has everything the material calculator needs. Hover bills your Hover account for each one.</div>
          <div class="actions"><button class="primary">Send scan link</button></div></form>`);
      const f = m.el.querySelector('#hv-form');
      m.el.querySelector('#hv-who')?.addEventListener('change', e => { const o = e.target.selectedOptions[0]; if (!o.dataset.name && !o.dataset.email) return; f.name.value = o.dataset.name; f.email.value = o.dataset.email; f.phone.value = o.dataset.phone; });
      f.onsubmit = async e => {
        e.preventDefault(); const btn = f.querySelector('button.primary'); btn.disabled = true;
        try { await api('POST', `/api/jobs/${job.id}/hover`, formData(f)); m.close(); toast(`Scan link sent to ${f.name.value}`); rerender(); }
        catch (err) { btn.disabled = false; fail(err); }
      };
    });
  }

  // ---------- material calculator ----------
  let calcTier = 1;
  async function materialsModal(measurementId, afterProposal) {
    const r = await api('GET', `/api/roofing/measurements/${measurementId}/materials`);
    const I = r.inputs;
    if (calcTier >= r.tiers.length) calcTier = r.tiers.length - 1;
    const m = modal(`<div id="mc"></div>`, true);
    const draw = () => {
      const t = r.tiers[calcTier];
      const row = i => `<tr><td>${esc(i.label)}${i.why ? `<div class="help">${esc(i.why)}</div>` : ''}</td><td class="r nowrap"><b>${i.qty}</b> ${esc(i.unit)}</td>
        <td class="r num">${i.unit_cost != null ? money(i.unit_cost, true) : ''}</td><td class="r num">${money(i.cost, true)}</td></tr>`;
      m.el.querySelector('#mc').innerHTML = `<h2>📦 Materials &amp; price — job ${esc(r.job.number)}</h2>
        <p class="muted" style="margin-top:-6px">${esc(r.measurement.source || 'Measurement')}: <b>${I.squares}</b> squares · ${I.pitch ? `<b>${esc(I.pitch)}</b> pitch` : 'no pitch'} · ${I.layers} layer${I.layers > 1 ? 's' : ''} to tear off · ${I.stories} stor${I.stories > 1 ? 'ies' : 'y'} · <b>${I.waste_pct}%</b> waste (${esc(I.waste_from)})</p>
        ${r.warnings.map(w => `<div class="alert amber" style="margin:6px 0">⚠ ${esc(w)}</div>`).join('')}
        ${!r.customized ? `<div class="alert amber" style="margin:6px 0">These use Roof Center's <b>starting prices</b>, not yours. ${isAdmin() ? '<a href="#/materials-setup">Put in your supplier prices and labor rates</a> before quoting.' : 'Ask an admin to put in your supplier prices and labor rates before quoting.'}</div>` : ''}
        <div class="mc-tiers">${r.tiers.map((x, i) => `<button class="mc-tier ${i === calcTier ? 'on' : ''}" data-tier="${i}"><div class="mc-name">${esc(x.name)}</div><div class="mc-price">${money(x.price)}</div>
          <div class="help">${money(x.per_square)} a square</div><div class="help">cost ${money(x.cost)} · profit ${money(x.profit)}</div></button>`).join('')}</div>
        <p class="help" style="margin:4px 0 10px">${esc(t.product)}. Price = cost ÷ (1 − ${r.margin_pct}% margin), rounded up.</p>
        <h3 style="margin:10px 0 4px">What to order</h3>
        <div class="table-wrap"><table><tr><th>Item</th><th class="r">Qty</th><th class="r">Each</th><th class="r">Cost</th></tr>${t.materials.map(row).join('')}
          ${t.material_tax ? `<tr><td>Sales tax on materials</td><td></td><td></td><td class="r num">${money(t.material_tax, true)}</td></tr>` : ''}
          <tr><td colspan="3"><b>Materials</b></td><td class="r num"><b>${money(t.material_cost + t.material_tax, true)}</b></td></tr></table></div>
        <h3 style="margin:14px 0 4px">Dumpster &amp; labor</h3>
        <div class="table-wrap"><table>${row(r.dumpster)}${r.labor.map(row).join('')}<tr><td colspan="3"><b>Dumpster + labor</b></td><td class="r num"><b>${money(t.dumpster_cost + t.labor_cost, true)}</b></td></tr></table></div>
        <div class="actions" style="margin-top:14px"><button class="primary" id="mc-prop">📝 Make a good / better / best proposal</button><button id="mc-copy">Copy order list</button><button id="mc-print">Print order list</button>
          ${isAdmin() ? '<a class="btn" href="#/materials-setup">Prices &amp; rules</a>' : ''}</div>
        <p class="help">Quantities are rounded up to whole bundles, rolls and pieces. Always check the order against the roof before it goes to the supplier.</p>`;
      m.el.querySelectorAll('[data-tier]').forEach(b => b.onclick = () => { calcTier = Number(b.dataset.tier); draw(); });
      const listText = () => `Job ${r.job.number} — ${r.job.customer || ''}\n${t.product}\n\n` + t.materials.map(i => `${i.qty} ${i.unit}  ${i.label}`).join('\n') + `\n${r.dumpster.qty} × ${r.dumpster.label}`;
      m.el.querySelector('#mc-copy').onclick = () => navigator.clipboard?.writeText(listText()).then(() => toast('Order list copied'), () => prompt('Copy:', listText()));
      m.el.querySelector('#mc-print').onclick = () => {
        const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print', true);
        w.document.write(`<title>Order list ${esc(r.job.number)}</title><style>body{font:14px system-ui;margin:30px}td{padding:4px 10px;border-bottom:1px solid #ddd}</style><h2>Order list — job ${esc(r.job.number)} ${esc(r.job.customer || '')}</h2><p>${esc(t.product)} · ${I.squares} squares + ${I.waste_pct}% waste</p><table>${t.materials.map(i => `<tr><td><b>${i.qty}</b> ${esc(i.unit)}</td><td>${esc(i.label)}</td></tr>`).join('')}<tr><td><b>${r.dumpster.qty}</b></td><td>${esc(r.dumpster.label)}</td></tr></table>`);
        w.document.close(); w.print();
      };
      m.el.querySelector('#mc-prop').onclick = async e => {
        e.target.disabled = true;
        try { await api('POST', `/api/roofing/measurements/${measurementId}/proposal`); m.close(); toast('Proposal made with all three options — open it to check the wording, then send the PDF'); afterProposal && afterProposal(); }
        catch (err) { e.target.disabled = false; fail(err); }
      };
    };
    draw();
  }

  // ---------- prices & rules (admin) ----------
  const RULE_TEXT = {
    starter_lf_per_bundle: ['Starter strip: feet per bundle', 'Starter goes along every eave and rake. GAF Pro-Start is about 120 ft a bundle.'],
    ridge_lf_per_bundle: ['Hip & ridge cap: feet per bundle', 'Covers the ridges and hips. Most bundles cover 20–33 ft.'],
    drip_edge_piece_ft: ['Drip edge: feet per piece', 'Metal edge along eaves and rakes, usually sold in 10 ft pieces.'],
    iw_roll_lf: ['Ice & water shield: feet per roll', 'A waterproof membrane for valleys and eaves. A 2-square roll is about 66 ft long, 3 ft wide.'],
    iw_eave_courses: ['Ice & water rows along the eaves', '0 where code doesn\'t require it (most of Arizona, Texas), 1 in most places, 2 in cold-winter states.'],
    underlay_sq_per_roll: ['Underlayment: squares per roll', 'Synthetic underlayment rolls usually cover 10 squares (1,000 sq ft).'],
    ridge_vent: ['Include ridge vent', 'Vent along the ridge for attic airflow. Turn off if your crews use box vents instead.'],
    ridge_vent_piece_ft: ['Ridge vent: feet per piece', 'Usually 4 ft pieces.'],
    step_lf_per_bundle: ['Step flashing: feet per bundle', 'Where the roof runs into a wall. A bundle of 100 pieces does about 40 ft.'],
    pipe_boots_if_unknown: ['Pipe boots if the report doesn\'t count them', 'Rubber collars around plumbing vents. Most houses have 2–4.'],
    nails_sq_per_box: ['Squares per box of coil nails', 'A box of 7,200 nails does about 15 squares.'],
    cap_nails_sq_per_box: ['Squares per box of cap nails', 'Plastic-cap nails hold the underlayment down.'],
    sealant_sq_per_tube: ['Squares per tube of sealant', ''],
    dumpster_yd_per_sq_layer: ['Dumpster yards per square per layer', 'Old shingles fill about 1 cubic yard per square for each layer torn off.'],
  };
  const PRICE_TEXT = { starter: 'Starter strip (bundle)', ridge_cap: 'Hip & ridge cap (bundle)', drip_edge: 'Drip edge (piece)', ice_water: 'Ice & water shield (roll)', underlayment: 'Synthetic underlayment (roll)',
    ridge_vent: 'Ridge vent (piece)', pipe_boot: 'Pipe boot (each)', step_flashing: 'Step flashing (bundle)', coil_nails: 'Coil nails (box)', cap_nails: 'Cap nails (box)', sealant: 'Sealant (tube)',
    dumpster_20: '20-yard dumpster', dumpster_30: '30-yard dumpster', dumpster_40: '40-yard dumpster' };
  const LABOR_TEXT = { install_per_sq: ['Install, per square', 'What you pay the crew to install a square (100 sq ft).'], tearoff_per_sq_layer: ['Tear-off, per square per layer', 'Removing old roofing, for each layer.'],
    steep_8_per_sq: ['Steep charge 8/12–9/12, per square', 'Extra for roofs too steep to walk easily.'], steep_10_per_sq: ['Steep charge 10/12 and up, per square', 'Needs roof jacks and harnesses.'],
    story_2_per_sq: ['2-story charge, per square', ''], story_3_per_sq: ['3-story charge, per square', ''], permit: ['Permit, per job', '0 if you add permits by hand.'] };
  async function setupPage(el) {
    if (!isAdmin()) { location.hash = '#/home'; return; }
    const { settings: S, customized } = await api('GET', '/api/materials/settings');
    const num = (grp, k, label, help, step = 'any') => `<div><label>${esc(label)}<input data-g="${grp}" data-k="${k}" inputmode="decimal" value="${esc(S[grp][k])}"></label>${help ? `<div class="help">${esc(help)}</div>` : ''}</div>`;
    el.innerHTML = `<div class="page-head"><div><h1>📦 Material calculator — prices &amp; rules</h1><div class="sub">Turns a roof measurement into an order list and good / better / best prices. Put in what your supplier and crews charge you; the rules are standard and rarely need changing.</div></div>
      <div class="actions">${customized ? '<button id="ms-reset">Back to starting values</button>' : ''}<button class="primary" id="ms-save">Save</button></div></div>
      ${customized ? '' : '<div class="alert amber">These are Roof Center\'s <b>starting values</b>, not your prices. Change them to your supplier\'s and crews\' prices and click Save.</div>'}
      <form id="ms-form" onsubmit="return false"><div class="card"><h2>Margin</h2><div class="row">
        <div><label>Gross margin %<input id="ms-margin" inputmode="decimal" value="${esc(S.margin_pct)}"></label><div class="help">Price = cost ÷ (1 − margin). Roofing companies usually aim for 30–40% on retail jobs.</div></div>
        <div><label>Sales tax on materials %<input id="ms-tax" inputmode="decimal" value="${esc(S.material_tax_pct)}"></label><div class="help">If your supplier charges you tax.</div></div>
        <div><label>Round prices up to the next $<input id="ms-round" inputmode="decimal" value="${esc(S.round_to)}"></label></div></div></div>
      <div class="card"><div class="toolbar"><h2 style="margin:0;flex:1">Shingle options (good / better / best)</h2><button class="small" id="ms-addtier">+ Add an option</button></div>
        <p class="help" style="margin-top:0">Everything else on the roof is the same for each option; only the shingle and its warranty change. Shingles come 3 bundles to a square.</p>
        <div id="ms-tiers">${S.tiers.map(tierRow).join('')}</div></div>
      <div class="card"><h2>What materials cost you</h2><div class="row">${Object.entries(PRICE_TEXT).map(([k, l]) => num('prices', k, l)).join('')}</div></div>
      <div class="card"><h2>What labor costs you</h2><div class="row">${Object.entries(LABOR_TEXT).map(([k, [l, h]]) => num('labor', k, l, h)).join('')}</div></div>
      <div class="card"><h2>Waste</h2><p class="help" style="margin-top:0">Extra shingles for cutting. Hip roofs (sloped on all four sides) waste more than gable roofs (two slopes meeting at a ridge).</p><div class="row">
        <div><label>Use the measurement report's suggested waste<select id="ms-usereport"><option value="1" ${S.waste.use_report ? 'selected' : ''}>Yes, when it has one</option><option value="0" ${S.waste.use_report ? '' : 'selected'}>No, always use mine</option></select></label></div>
        ${num('waste', 'gable_pct', 'Gable roof waste %', 'Usually 10%.')}${num('waste', 'hip_pct', 'Hip roof waste %', 'Usually 15%.')}</div></div>
      <div class="card"><h2>Rules</h2><div class="row">${Object.entries(RULE_TEXT).map(([k, [l, h]]) => typeof S.rules[k] === 'boolean'
        ? `<div><label>${esc(l)}<select data-g="rules" data-k="${k}" data-bool="1"><option value="1" ${S.rules[k] ? 'selected' : ''}>Yes</option><option value="0" ${S.rules[k] ? '' : 'selected'}>No</option></select></label>${h ? `<div class="help">${esc(h)}</div>` : ''}</div>`
        : num('rules', k, l, h)).join('')}</div></div></form>`;
    el.querySelector('#ms-addtier').onclick = () => el.querySelector('#ms-tiers').insertAdjacentHTML('beforeend', tierRow({ name: '', product: '', bundle_price: '', warranty: '', bundles_per_sq: 3 }));
    el.addEventListener('click', e => { if (e.target.matches('[data-deltier]')) e.target.closest('.rf-opt').remove(); });
    el.querySelector('#ms-reset')?.addEventListener('click', async () => { if (!confirm('Throw away your prices and go back to the starting values?')) return; try { await api('PUT', '/api/materials/settings', { reset: true }); toast('Back to starting values'); setupPage(el); } catch (e) { fail(e); } });
    el.querySelector('#ms-save').onclick = async () => {
      const body = { prices: {}, labor: {}, rules: {}, waste: { use_report: el.querySelector('#ms-usereport').value === '1' }, margin_pct: el.querySelector('#ms-margin').value, material_tax_pct: el.querySelector('#ms-tax').value, round_to: el.querySelector('#ms-round').value };
      el.querySelectorAll('[data-g]').forEach(i => { body[i.dataset.g][i.dataset.k] = i.dataset.bool ? i.value === '1' : i.value; });
      body.tiers = [...el.querySelectorAll('#ms-tiers .rf-opt')].map(o => Object.fromEntries([...o.querySelectorAll('[data-t]')].map(i => [i.dataset.t, i.value])));
      try { await api('PUT', '/api/materials/settings', body); toast('Prices and rules saved'); setupPage(el); } catch (e) { fail(e); }
    };
  }
  const tierRow = t => `<div class="rf-opt"><div class="row" style="margin:0"><div><label>Option<input data-t="name" value="${esc(t.name)}" placeholder="Good"></label></div>
    <div style="grid-column:span 2"><label>Shingle<input data-t="product" value="${esc(t.product)}" placeholder="Brand and line"></label></div>
    <div><label>Your cost per bundle<input data-t="bundle_price" inputmode="decimal" value="${esc(t.bundle_price)}"></label></div><div><label>Bundles per square<input data-t="bundles_per_sq" inputmode="decimal" value="${esc(t.bundles_per_sq ?? 3)}"></label></div></div>
    <label>Warranty (printed on the proposal)<input data-t="warranty" value="${esc(t.warranty || '')}"></label><button type="button" class="link small danger" data-deltier>Remove this option</button></div>`;

  // ---------- Hover connection (Settings) ----------
  async function hoverSettings() {
    const h = await api('GET', '/api/hover/status').catch(() => null);
    if (!h) return '';
    const flag = new URLSearchParams(location.hash.split('?')[1] || '').get('hover');
    return `<div class="integ" id="hv-set"><div class="integ-head"><b>Hover (phone roof measurements)</b> ${h.connected ? badge('ok', 'Connected') : h.configured ? badge('soon', 'Not connected') : badge('missing', 'Not set up')}</div>
      ${flag ? `<div class="alert ${flag === 'connected' ? 'amber' : 'red'}">${flag === 'connected' ? '✅ Hover is connected.' : esc(flag)}</div>` : ''}
      <p>Reps measure a roof with about 8 phone photos in the Hover app. Send a scan from a job's Measurements tab; the measurements and PDF come back to the job by themselves, ready for the material calculator. Needs a Hover account (hover.to); Hover bills each measurement to it.</p>
      ${h.connected ? `<p class="help">Connected as <b>${esc(h.user_email || '')}</b>${h.connected_by ? ` by ${esc(h.connected_by)}` : ''}${h.connected_at ? ' · ' + fmtStamp(h.connected_at) : ''}.
          Updates: ${h.webhook.verified ? 'instant ✓' : h.webhook.registered ? 'waiting for Hover to confirm the address' : esc(h.webhook.error || 'checked every 10 minutes')}.</p>` : ''}
      <form id="hv-cfg" class="row" autocomplete="off">
        <div><label>Email you log in to Hover with<input name="user_email" type="email" value="${esc(h.user_email || '')}" required></label></div>
        <div><label>Default scan<select name="deliverable">${Object.entries(h.deliverables).map(([v, l]) => `<option value="${v}" ${Number(v) === h.deliverable ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
        ${h.configured && !h.own_client ? '' : `<div><label>Hover integration client ID<input name="client_id" placeholder="${h.own_client ? '(saved)' : ''}"></label></div>
        <div><label>Client secret<input name="client_secret" type="password" placeholder="${h.own_client ? '(saved)' : ''}"></label></div>`}
        <div style="align-self:end"><button>Save</button></div></form>
      ${h.configured && !h.own_client ? '' : `<p class="help">Make an integration in Hover (Settings → Integrations → API) and paste its client ID and secret. Its redirect URL is <code>${esc(h.redirect_uri)}</code>.</p>`}
      <div class="actions" style="margin-top:8px">${h.connected ? '<a class="btn small" href="/api/hover/connect">Reconnect</a> <button class="small danger" id="hv-disc">Disconnect</button>' : h.configured ? '<a class="btn small primary" href="/api/hover/connect">Connect to Hover</a>' : ''}</div></div>`;
  }
  function bindHoverSettings() {
    const f = document.getElementById('hv-cfg'); if (!f) return;
    f.onsubmit = async e => {
      e.preventDefault(); const d = formData(f);
      if (!d.client_id && !d.client_secret) { delete d.client_id; delete d.client_secret; }
      try { await api('POST', '/api/hover/settings', d); toast('Hover settings saved'); route(); } catch (err) { fail(err); }
    };
    document.getElementById('hv-disc')?.addEventListener('click', async () => { if (!confirm('Disconnect Hover? Scans already in stay on their jobs.')) return; try { await api('POST', '/api/hover/disconnect'); toast('Hover disconnected'); route(); } catch (e) { fail(e); } });
  }

  return { jobCards, bindJob, page, commissionsPage, showEstimate, setupPage, materialsModal, hoverSettings, bindHoverSettings };
})();
