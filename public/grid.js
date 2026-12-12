// Customers grid — the company's tracking spreadsheet, inside the console.
// Uses helpers from app.js (api, esc, toast, fail, ME, META, fmtDate…).
let G = null;                       // grid data from the server
const GV = { search: '', show: 'active', statuses: [], sort: { key: 'job_no', dir: -1 } };
const isSheet = () => !!(G && G.prefs && G.prefs.view === 'sheet'); // slim list is the default; the full spreadsheet is one tap away
let gridLiveOn = false;

const STICKY = ['job_no', 'first_name', 'last_name', 'vehicle']; // pinned while scrolling sideways
const shortDate = d => { if (!d) return ''; const [y, m, dd] = d.split('-'); return `${Number(m)}/${Number(dd)}/${y.slice(2)}`; };
const colByKey = k => G.columns.find(c => c.key === k);
const listOf = key => (G.lists[key] || []);
const statusColor = (v, key = 'task_status') => (listOf(key).find(s => s.value === v) || {}).color || null;
// PAPERWORK STATUS choices are grouped: 'paperwork' (insurance) and 'accounting' (money); PAPERWORK COMPLETE closes it out
const PAPERWORK_COMPLETE = 'PAPERWORK COMPLETE';
const paperGroup = v => (listOf('paperwork_status').find(s => s.value === v) || {}).grp || '';
const paperOpen = r => splitStatuses(r.paperwork_status).some(v => v !== PAPERWORK_COMPLETE);
const moneyOpen = r => splitStatuses(r.paperwork_status).some(v => paperGroup(v) === 'accounting');
// CURRENT TASK STATUS can hold several statuses ("A; B")
const splitStatuses = v => [...new Set(String(v || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean))];
const DELIVERED_STATUSES = ['COMPLETE', 'DELIVERED', 'INVOICE NEEDED / DELIVERED'];
const isDelivered = r => !!r.gone || ['completed', 'canceled'].includes(r.status) || splitStatuses(r.task_status).some(s => DELIVERED_STATUSES.includes(s));
// Car's been delivered (status / COMPLETED date) but nobody has filled in GONE yet — offer the one-click "Mark gone"
const readyForGone = r => !r.gone && r.status !== 'canceled' && (!!r.completed || r.status === 'completed' || splitStatuses(r.task_status).some(s => DELIVERED_STATUSES.includes(s)));
const inProgress = r => !!r.started && !isDelivered(r);
const statusChips = (v, key = 'task_status') => splitStatuses(v).map(s => `<span class="st-chip" style="background:${esc(statusColor(s, key) || '#eef1f4')}">${esc(s)}</span>`).join('');
const listKeyOf = col => (col.source || '').startsWith('list:') ? col.source.slice(5) : col.key;

function choicesFor(col) {
  if (col.source === 'valets') return G.valets.map(v => ({ value: String(v.id), label: v.name }));
  if (col.source === 'fleet') return G.fleet.map(v => ({ value: String(v.id), label: `${v.unit} · ${[v.year, v.make, v.model].filter(Boolean).join(' ')}${v.stage !== 'detailed' ? ' — ' + stageLabel(v.stage) : ''}` }));
  if (col.source === 'vendors:insurance') return G.insurers.map(n => ({ value: n, label: n }));
  if (col.source?.startsWith('list:')) return listOf(col.source.slice(5)).map(i => ({ value: i.value, label: i.value }));
  return [];
}
function displayValue(row, col) {
  const v = row[col.key];
  switch (col.key) {
    case 'valet_id': return row.valet_name || '';
    case 'rental_vehicle_id': return row.rental_unit || '';
    case 'rental_days': return row.rental_days != null ? String(row.rental_days) + (row.rental_out ? ' ▸' : '') : '';
    case 'inspection': return `Photos ${row.fin_waived ? 'waived' : `${row.fin_done || 0}/${row.fin_total || 0}`} · QC ${row.qc_done || 0}/${row.qc_total || 0}`;
  }
  if (col.type === 'date') return shortDate(v);
  if ((col.type === 'money' || col.key === 'rental_billed') && v != null && v !== '' && isFinite(Number(v))) return '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v == null ? '' : String(v);
}
function cellHtml(row, col) {
  const text = displayValue(row, col);
  let inner = esc(text), style = '', cls = `c-${col.type}`;
  if (col.key === 'job_no') inner = `<a href="#/jobs/${row.id}" class="jobno">${esc(row.number)}</a>`;
  else if (col.type === 'multi' && text) { inner = statusChips(text, listKeyOf(col)); cls += ' status multi'; }
  else if (col.key === 'started' && !text) inner = isDelivered(row) ? '' : `<button type="button" class="startbtn" data-start="${row.id}" title="The crew has started this job — it moves to In progress until it's completed">▶ Start</button>`;
  else if (col.key === 'gone' && !text && readyForGone(row)) inner = `<button type="button" class="gonebtn" data-gone="${row.id}" title="Fill in today's date as GONE — the job moves off Active and into the Gone tab">✓ Mark gone</button>`;
  else if (col.type === 'yesno' && text) inner = `<span class="yn ${text === 'Yes' ? (col.key === 'dnp' ? 'yes-bad' : 'yes') : 'no'}">${esc(text)}</span>`;
  else if (col.key === 'customer_phone' && text) inner = `<a href="tel:${esc(text)}" onclick="event.stopPropagation()">${esc(text)}</a>`;
  else if (col.key === 'rental_days' && row.rental_out) cls += ' live';
  else if (col.key === 'inspection') {
    const fOk = row.fin_waived || (row.fin_total && row.fin_done >= row.fin_total), qOk = row.qc_total && row.qc_done >= row.qc_total;
    inner = `<a href="#/jobs/${row.id}/inspection" class="insp-link ${fOk && qOk ? 'ok' : fOk || row.fin_done || row.qc_done ? 'part' : ''}" title="Open the inspection sheet">📸 ${row.fin_waived ? 'waived' : `${row.fin_done || 0}/${row.fin_total || 0}`} · ✅ ${row.qc_done || 0}/${row.qc_total || 0}</a>`;
  }
  const sticky = STICKY.includes(col.key) ? ' sticky' : '';
  return `<td class="${cls}${sticky}" data-k="${col.key}" style="${style}" title="${esc(text)}">${inner}</td>`;
}
function rowHtml(row, cols) {
  const cls = [row.dnp === 'Yes' ? 'dnp' : '', row.gone ? 'gone' : '', row.status === 'canceled' ? 'canceled' : '', inProgress(row) ? 'inprog' : ''].join(' ');
  return `<tr data-id="${row.id}" class="${cls}">${cols.map(c => cellHtml(row, c)).join('')}</tr>`;
}
function visibleCols() {
  const hidden = new Set((G.prefs && G.prefs.hidden) || []);
  return G.columns.filter(c => !hidden.has(c.key));
}
// The views across the top: Active, Not started, In progress (started, until delivered), Gone, All
// Paperwork open: the car's delivered but its paperwork isn't complete. Money: anything under Accounting on PAPERWORK STATUS.
const SHOWS = [['active', 'Active'], ['notstarted', 'Not started'], ['progress', '🔧 In progress'], ['paperwork', '📄 Paperwork open'], ['money', '💵 Money to collect'], ['gone', 'Closed'], ['all', 'All']];
const showsHere = () => SHOWS.filter(([k]) => G.statusSplit || (k !== 'paperwork' && k !== 'money'));
function showMatch(r, show) {
  const active = !r.gone && r.status !== 'canceled';
  if (show === 'active') return active;
  if (show === 'notstarted') return active && !r.started && !isDelivered(r);
  if (show === 'progress') return inProgress(r);
  if (show === 'gone') return !!r.gone;
  if (show === 'paperwork') return isDelivered(r) && r.status !== 'canceled' && paperOpen(r);
  if (show === 'money') return r.status !== 'canceled' && moneyOpen(r);
  return true;
}
function updateShowCounts() {
  document.querySelectorAll('#gshow button').forEach(b => { const n = G.rows.filter(r => showMatch(r, b.dataset.s)).length; b.innerHTML = `${esc(SHOWS.find(x => x[0] === b.dataset.s)[1])} <span class="seg-n">${n}</span>`; });
}
function filteredRows() {
  const q = GV.search.trim().toLowerCase();
  let rows = G.rows.filter(r => {
    if (!showMatch(r, GV.show)) return false;
    if (GV.statuses.length && ![...splitStatuses(r.task_status), ...splitStatuses(r.paperwork_status)].some(s => GV.statuses.includes(s))) return false;
    if (!q) return true;
    return [r.number, r.first_name, r.last_name, r.customer_name, r.vehicle, r.cust_plate, r.customer_phone, r.customer_email, r.claim_number, r.policy_no,
      r.insurance, r.address, r.city, r.task_status, r.paperwork_status, r.valet_name, r.rental_unit, r.tech, r.salesperson, r.notes].join(' ').toLowerCase().includes(q);
  });
  const { key, dir } = GV.sort, col = colByKey(key);
  // Job numbers like F299 / F1000: compare the number part, so F1000 comes after F999
  const jobNum = r => { const m = String(r.job_no || '').match(/\d+/); return m ? Number(m[0]) : -1; };
  const val = r => key === 'job_no' ? jobNum(r) : key === 'rental_days' ? (r.rental_days ?? -1) : String(displayValue(r, col) && col.type === 'date' ? r[key] : displayValue(r, col)).toLowerCase();
  rows.sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * dir || (key === 'job_no' ? String(a.job_no || '').localeCompare(String(b.job_no || '')) * dir : 0) || (a.id - b.id) * dir; });
  return rows;
}
async function savePrefs() { try { await api('PUT', '/api/me/prefs', { grid: G.prefs }); } catch (e) { fail(e); } }

async function renderGrid() {
  G = await api('GET', '/api/grid');
  if (!G.prefs) G.prefs = { hidden: [], preset: null, widths: {} };
  if (G.prefs.sort && colByKey(G.prefs.sort.key)) GV.sort = { ...G.prefs.sort }; // each person's own order (oldest on top or at the bottom)
  $app.innerHTML = `
  <div class="page-head" style="margin-bottom:12px"><div><h1>Customers</h1><div class="sub" id="gsub"></div></div>
    <div class="actions"><button id="gccc" title="Xactimate or Symbility estimate PDF">🧾 Import insurance estimate</button><a class="btn" href="#/lists">Edit dropdown lists</a><a class="btn" href="#/vendors">Vendors</a><a class="btn primary" href="#/jobs/new">+ New customer</a></div></div>
  ${!G.statusSplit && typeof ME !== 'undefined' && ME?.role === 'admin' ? `<div class="alert" style="margin:0 0 10px;background:#eef4ff;border:1px solid #b9cdf5;padding:8px 12px;border-radius:8px">New: CURRENT TASK STATUS can be split into <b>JOB STATUS</b> and <b>PAPERWORK STATUS</b>. <a href="#/status-split">See what each job becomes →</a></div>` : ''}
  <div class="grid-toolbar">
    <input id="gsearch" type="search" placeholder="Search name, job #, address, claim, phone…" value="${esc(GV.search)}">
    <div class="seg" id="gshow">${showsHere().map(([k, l]) => `<button data-s="${k}" class="${GV.show === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div style="position:relative"><button id="gstatus" class="gfilter" style="max-width:320px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></button><div id="gstatuspanel" class="colpanel hidden" style="left:0;right:auto;width:380px"></div></div>
    <span class="muted" id="gcount" style="font-size:13px"></span>
    <div style="margin-left:auto;display:flex;gap:8px;position:relative">
      <div class="seg" id="gview" title="List: the key fields — tap a job to see and change everything. Spreadsheet: every column, edit right in the cells."><button data-v="list">☷ List</button><button data-v="sheet">▦ Spreadsheet</button></div>
      <button id="gcols">☰ Columns <span class="muted" id="gcolcount"></span></button>
      <button id="gcsv">Export CSV</button>
      <div id="gcolpanel" class="colpanel hidden"></div>
    </div>
  </div>
  <div id="gbody"></div>`;
  drawView();
  document.getElementById('gview').onclick = e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const v = b.dataset.v === 'sheet' ? 'sheet' : undefined;
    if (G.prefs.view === v) return;
    G.prefs.view = v; savePrefs(); drawView();
  };
  let t;
  document.getElementById('gsearch').oninput = e => { GV.search = e.target.value; clearTimeout(t); t = setTimeout(drawBody, 150); };
  document.getElementById('gshow').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; GV.show = b.dataset.s; document.querySelectorAll('#gshow button').forEach(x => x.classList.toggle('on', x === b)); drawBody(); };
  updateStatusButton();
  document.getElementById('gstatus').onclick = e => { e.stopPropagation(); toggleStatusPanel(); };
  document.getElementById('gcols').onclick = e => { e.stopPropagation(); toggleColPanel(); };
  document.getElementById('gcsv').onclick = exportCsv;
  document.getElementById('gccc').onclick = () => cccImport(null);
  startGridLive();
}

// Switch between the slim list and the full spreadsheet
function drawView() {
  const sheet = isSheet();
  document.querySelectorAll('#gview button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'sheet') === sheet));
  document.getElementById('gcols').style.display = sheet ? '' : 'none';
  document.getElementById('gcolpanel').classList.add('hidden');
  document.getElementById('gsub').textContent = sheet
    ? 'Every job, like the spreadsheet — click any cell to change it. Changes save instantly and show up for everyone.'
    : 'Tap a job to see and change all of its details. Switch to Spreadsheet to edit many jobs at once.';
  document.getElementById('gbody').innerHTML = sheet
    ? '<div class="grid-wrap" id="gwrap"><table class="xgrid" id="xgrid"></table></div>'
    : '<div class="jlist" id="jlist"></div>';
  sheet ? drawGrid() : drawBody();
}

// ---------- slim list: job #, owner, vehicle, status, notes, insurance notes ----------
const ownerOf = r => [r.first_name, r.last_name].filter(Boolean).join(' ') || r.customer_name || '';
function listRowHtml(r) {
  const cls = ['jrow', r.dnp === 'Yes' ? 'dnp' : '', r.gone ? 'gone' : '', r.status === 'canceled' ? 'canceled' : '', inProgress(r) ? 'inprog' : ''].join(' ');
  const note = (k, label) => r[k] ? `<div class="jl-note" data-l="${label}">${esc(r[k])}</div>` : `<div class="jl-note jl-blank" data-l="${label}"></div>`;
  return `<a class="${cls}" data-id="${r.id}" href="#/jobs/${r.id}">
    <div class="jl-job">${esc(r.number)}${r.dnp === 'Yes' ? ' <span class="jl-dnp">DNB</span>' : ''}</div>
    <div class="jl-owner">${esc(ownerOf(r)) || '<span class="muted">—</span>'}</div>
    <div class="jl-veh">${esc([r.address, r.city].filter(Boolean).join(', ')) || '<span class="muted">—</span>'}${r.job_type ? `<div class="muted" style="font-size:12px">${esc(r.job_type)}${r.roof_squares ? ' · ' + esc(r.roof_squares) + ' sq' : ''}</div>` : ''}</div>
    <div class="jl-status">${statusChips(r.task_status) || '<span class="muted">No status</span>'}${r.paperwork_status ? `<div class="jl-paper">${statusChips(r.paperwork_status, 'paperwork_status')}</div>` : ''}</div>
    ${note('notes', 'Notes')}${note('insurance_notes', 'Insurance notes')}</a>`;
}
function drawListBody() {
  const box = document.getElementById('jlist'); if (!box) return;
  const rows = filteredRows();
  const head = [['job_no', 'Job #'], ['first_name', 'Homeowner'], ['address', 'Property'], ['task_status', G.statusSplit ? 'Job / paperwork status' : 'Job status'], ['notes', 'Notes'], ['insurance_notes', 'Insurance notes']];
  box.innerHTML = `<div class="jl-head">${head.map(([k, l]) => `<button type="button" data-k="${k}">${l}${GV.sort.key === k ? (GV.sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button>`).join('')}</div>
    ${rows.length ? rows.map(listRowHtml).join('') : '<div class="empty">No customers match.</div>'}`;
  box.querySelectorAll('.jl-head [data-k]').forEach(b => b.onclick = () => {
    const k = b.dataset.k; GV.sort = { key: k, dir: GV.sort.key === k ? -GV.sort.dir : 1 };
    G.prefs.sort = { ...GV.sort }; savePrefs(); drawListBody();
  });
  document.getElementById('gcount').textContent = `${rows.length} of ${G.rows.length}`;
  updateShowCounts();
}

function drawGrid() {
  const cols = visibleCols();
  const widths = (G.prefs && G.prefs.widths) || {};
  const tbl = document.getElementById('xgrid');
  tbl.innerHTML = `<colgroup>${cols.map(c => `<col style="width:${widths[c.key] || c.width}px">`).join('')}</colgroup>
    <thead><tr>${cols.map(c => `<th data-k="${c.key}" class="${STICKY.includes(c.key) ? 'sticky' : ''}" title="${esc([c.hint, c.auto && '⚡ ' + c.auto, 'Click to sort (click again to flip)'].filter(Boolean).join(' — '))}">
      ${esc(c.label)}${c.auto ? ' <span class="auto">⚡</span>' : ''}${GV.sort.key === c.key ? (GV.sort.dir > 0 ? ' ▲' : ' ▼') : ''}<span class="resize" data-r="${c.key}"></span></th>`).join('')}</tr></thead><tbody></tbody>`;
  tbl.style.width = cols.reduce((s, c) => s + (widths[c.key] || c.width), 0) + 'px';
  document.getElementById('gcolcount').textContent = `${cols.length}/${G.columns.length}`;
  tbl.querySelectorAll('th').forEach(th => th.onclick = e => {
    if (e.target.classList.contains('resize')) return;
    const k = th.dataset.k; GV.sort = { key: k, dir: GV.sort.key === k ? -GV.sort.dir : 1 }; drawGrid();
    G.prefs.sort = { ...GV.sort }; savePrefs();
  });
  // drag a column edge to resize; saved per person
  tbl.querySelectorAll('.resize').forEach(h => h.onmousedown = e => {
    e.preventDefault(); e.stopPropagation();
    const key = h.dataset.r, idx = cols.findIndex(c => c.key === key), colEl = tbl.querySelectorAll('col')[idx];
    const startX = e.clientX, startW = colEl.getBoundingClientRect().width;
    const move = ev => { const w = Math.max(40, Math.min(600, startW + ev.clientX - startX)); colEl.style.width = w + 'px'; G.prefs.widths = { ...(G.prefs.widths || {}), [key]: Math.round(w) }; };
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); drawGrid(); savePrefs(); };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  });
  drawBody();
}
function stickyOffsets() {
  const tbl = document.getElementById('xgrid'); if (!tbl) return;
  let left = 0;
  const cols = visibleCols(), widths = (G.prefs && G.prefs.widths) || {};
  for (const c of cols) {
    if (!STICKY.includes(c.key)) break;
    tbl.querySelectorAll(`[data-k="${c.key}"]`).forEach(el => { el.style.left = left + 'px'; });
    left += widths[c.key] || c.width;
  }
  // only leading sticky columns stay pinned
  let leading = true;
  for (const c of cols) { if (!STICKY.includes(c.key)) leading = false; if (!leading && STICKY.includes(c.key)) tbl.querySelectorAll(`[data-k="${c.key}"]`).forEach(el => el.classList.remove('sticky')); }
}
function drawBody() {
  if (document.getElementById('jlist')) return drawListBody();
  const tbody = document.querySelector('#xgrid tbody'); if (!tbody) return;
  const cols = visibleCols(), rows = filteredRows();
  tbody.innerHTML = rows.length ? rows.map(r => rowHtml(r, cols)).join('') : `<tr><td colspan="${cols.length}" class="empty">No customers match.</td></tr>`;
  document.getElementById('gcount').textContent = `${rows.length} of ${G.rows.length}`;
  updateShowCounts();
  tbody.onclick = onCellClick;
  stickyOffsets();
}
function redrawRow(id, flash) {
  const li = document.querySelector(`#jlist .jrow[data-id="${id}"]`);
  if (document.getElementById('jlist')) {
    const row = G.rows.find(r => r.id === id);
    if (!li || !row) { drawListBody(); return; }
    const tmp = document.createElement('div'); tmp.innerHTML = listRowHtml(row);
    const nu = tmp.firstElementChild; li.replaceWith(nu);
    if (flash) { nu.classList.add('flash'); setTimeout(() => nu.classList.remove('flash'), 1600); }
    return;
  }
  const tr = document.querySelector(`#xgrid tr[data-id="${id}"]`), row = G.rows.find(r => r.id === id);
  if (!row) return;
  if (!tr) { drawBody(); return; }
  if (tr.querySelector('.editing')) return; // don't yank a cell out from under someone typing
  const tmp = document.createElement('tbody'); tmp.innerHTML = rowHtml(row, visibleCols());
  const nu = tmp.firstElementChild; tr.replaceWith(nu);
  if (flash) { nu.classList.add('flash'); setTimeout(() => nu.classList.remove('flash'), 1600); }
  stickyOffsets();
}

async function startJob(id) {
  try {
    const updated = await api('PATCH', `/api/jobs/${id}/cell`, { key: 'started', value: META.today });
    const i = G.rows.findIndex(r => r.id === id); if (i >= 0) G.rows[i] = updated;
    toast(`Job ${updated.number} started — job status set to BUILD STARTED; it's under 🔧 In progress until it's complete`);
    drawBody();
  } catch (err) { fail(err); }
}
async function markGone(id) {
  const row = G.rows.find(r => r.id === id);
  if (!confirm(`Mark job ${row ? row.number : ''} as GONE (delivered back to the customer) with today's date?\n\nIt moves off the Active list into the Gone tab. You can undo it by clearing the GONE date.`)) return null;
  try {
    const updated = await api('PATCH', `/api/jobs/${id}/cell`, { key: 'gone', value: META.today });
    const i = G.rows.findIndex(r => r.id === id); if (i >= 0) G.rows[i] = updated;
    toast(`Job ${updated.number} marked gone — it's now under the Gone tab`);
    return updated;
  } catch (err) { fail(err); return null; }
}
function onCellClick(e) {
  const sb = e.target.closest('[data-start]'); if (sb) { e.stopPropagation(); startJob(Number(sb.dataset.start)); return; }
  const gb = e.target.closest('[data-gone]'); if (gb) { e.stopPropagation(); markGone(Number(gb.dataset.gone)).then(u => u && drawBody()); return; }
  const td = e.target.closest('td[data-k]'); if (!td || td.classList.contains('editing')) return;
  if (e.target.closest('a')) return;
  const id = Number(td.parentElement.dataset.id), row = G.rows.find(r => r.id === id), col = colByKey(td.dataset.k);
  if (!row || !col || col.type === 'computed' || col.key === 'job_no') { if (col && col.auto) toast('⚡ ' + col.auto); return; }
  openEditor(td, row, col, async value => {
    const updated = await api('PATCH', `/api/jobs/${id}/cell`, { key: col.key, value });
    const i = G.rows.findIndex(r => r.id === id); G.rows[i] = updated;
    return updated;
  }, () => redrawRow(id));
}

// Shared cell editor (grid + job page). save(value) → Promise; done() is called after save or cancel.
function openEditor(host, row, col, save, done) {
  const cur = col.key === 'valet_id' || col.key === 'rental_vehicle_id' ? (row[col.key] != null ? String(row[col.key]) : '') : (row[col.key] ?? '');
  host.classList.add('editing');
  let el;
  const opts = choicesFor(col);
  if (col.type === 'multi') return openMultiEditor(host, col, cur, opts, save, done);
  if (col.type === 'select' || col.type === 'yesno') {
    const list = col.type === 'yesno' ? [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }] : opts;
    const extra = cur && !list.some(o => o.value === String(cur)) ? `<option value="${esc(cur)}">${esc(cur)} (not on list)</option>` : '';
    host.innerHTML = `<select class="ed">${`<option value="">—</option>`}${extra}${list.map(o => `<option value="${esc(o.value)}" ${String(cur) === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  } else if (col.type === 'longtext') {
    host.innerHTML = `<div class="ed-pop"><textarea class="ed">${esc(cur)}</textarea><div class="help">Ctrl+Enter to save · Esc to cancel</div></div>`;
  } else if (col.type === 'date') {
    host.innerHTML = `<input class="ed" type="date" value="${esc(cur)}">`;
  } else {
    const dl = col.type === 'combo' ? `<datalist id="dl-${col.key}">${opts.map(o => `<option value="${esc(o.value)}">`).join('')}</datalist>` : '';
    host.innerHTML = `${dl}<input class="ed" ${col.type === 'combo' ? `list="dl-${col.key}"` : ''} type="${col.type === 'email' ? 'email' : col.type === 'phone' ? 'tel' : 'text'}" value="${esc(cur)}">`;
  }
  el = host.querySelector('.ed');
  el.focus();
  if (col.type === 'date' && el.showPicker) { try { el.showPicker(); } catch {} }
  if (el.select && col.type !== 'date' && el.tagName !== 'SELECT') el.select();
  let finished = false;
  const finish = async commit => {
    if (finished) return; finished = true;
    const v = el.value.trim();
    if (commit && v !== String(cur)) {
      host.classList.add('saving');
      try { await save(v); } catch (err) { fail(err); }
    }
    host.classList.remove('editing', 'saving');
    done();
  };
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    else if (e.key === 'Enter' && (col.type !== 'longtext' || e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true); }
    else if (e.key === 'Tab' && host.tagName === 'TD') {
      e.preventDefault();
      const next = e.shiftKey ? host.previousElementSibling : host.nextElementSibling;
      finish(true).then(() => { const id = host.parentElement?.dataset.id; const n = next && document.querySelector(`#xgrid tr[data-id="${id}"] td[data-k="${next.dataset.k}"]`); if (n) n.click(); });
    }
  });
  if (el.tagName === 'SELECT' || col.type === 'date') el.addEventListener('change', () => finish(true));
  el.addEventListener('blur', () => setTimeout(() => finish(true), 120));
}

// Task status filter — tick as many statuses as you like; none ticked = all.
function updateStatusButton() {
  const b = document.getElementById('gstatus'); if (!b) return;
  const n = GV.statuses.length;
  b.textContent = '🔍 ' + (n === 0 ? 'Filter list by status' : n === 1 ? `Showing only: ${GV.statuses[0]}` : `Showing ${n} statuses`) + ' ▾';
  b.title = 'Only changes which jobs you see in the list — it does not change any job. To change a job\'s status, click its CURRENT TASK STATUS cell.' + (n ? '\n\nShowing: ' + GV.statuses.join(', ') : '');
  b.classList.toggle('primary', n > 0);
}
function toggleStatusPanel() {
  const panel = document.getElementById('gstatuspanel');
  if (!panel.classList.contains('hidden')) { panel.classList.add('hidden'); return; }
  const picked = new Set(GV.statuses);
  panel.innerHTML = `<div class="chips-row" style="margin-bottom:8px"><button data-a="all" class="small">Select all</button><button data-a="none" class="small">Clear filter (show all)</button></div>
    <div class="gfilter-note"><b>This only filters the list.</b> It doesn't change any job. Tick the statuses you want to <i>see</i>. To change a job's status, click its <b>${G.statusSplit ? 'JOB STATUS or PAPERWORK STATUS' : 'CURRENT TASK STATUS'}</b> cell.</div>
    ${[['task_status', G.statusSplit ? '🏠 Job status' : ''], ...(G.statusSplit ? [['paperwork_status', '📄 Paperwork status']] : [])].map(([lk, title]) => `${title ? `<div class="ms-group">${title}</div>` : ''}
    <div class="colchecks" style="grid-template-columns:1fr">${listOf(lk).map(s => `<label><input type="checkbox" data-v="${esc(s.value)}" ${picked.has(s.value) ? 'checked' : ''}>${s.color ? `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${s.color}"></span>` : ''} ${esc(s.value)}</label>`).join('')}</div>`).join('')}`;
  panel.classList.remove('hidden');
  panel.onclick = e => e.stopPropagation();
  const apply = () => {
    GV.statuses = [...panel.querySelectorAll('[data-v]')].filter(cb => cb.checked).map(cb => cb.dataset.v);
    updateStatusButton(); drawBody();
  };
  panel.querySelectorAll('[data-v]').forEach(cb => cb.onchange = apply);
  panel.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    panel.querySelectorAll('[data-v]').forEach(cb => cb.checked = b.dataset.a === 'all');
    apply();
  });
  setTimeout(() => document.addEventListener('click', function close() { panel.classList.add('hidden'); document.removeEventListener('click', close); }), 0);
}

function toggleColPanel() {
  const panel = document.getElementById('gcolpanel');
  if (!panel.classList.contains('hidden')) { panel.classList.add('hidden'); return; }
  const hidden = new Set(G.prefs.hidden || []);
  panel.innerHTML = `<div class="help" style="margin:0 0 6px">Quick views</div>
    <div class="chips-row">${Object.entries(G.presets).map(([k, p]) => `<button data-p="${k}" class="small ${G.prefs.preset === k ? 'primary' : ''}">${esc(p.label)}</button>`).join('')}<button data-p="all" class="small">Show all</button></div>
    <div class="help" style="margin:10px 0 6px">Tick the columns you want to see — saved to your login.</div>
    <div class="colchecks">${G.columns.map(c => `<label><input type="checkbox" data-c="${c.key}" ${hidden.has(c.key) ? '' : 'checked'}> ${esc(c.label)}</label>`).join('')}</div>`;
  panel.classList.remove('hidden');
  panel.onclick = e => e.stopPropagation();
  panel.querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
    const p = b.dataset.p;
    G.prefs.hidden = p === 'all' ? [] : G.columns.map(c => c.key).filter(k => !G.presets[p].cols.includes(k));
    G.prefs.preset = p === 'all' ? null : p;
    savePrefs(); drawGrid(); panel.classList.add('hidden'); toggleColPanel();
  });
  panel.querySelectorAll('[data-c]').forEach(cb => cb.onchange = () => {
    const h = new Set(G.prefs.hidden || []);
    cb.checked ? h.delete(cb.dataset.c) : h.add(cb.dataset.c);
    if (h.size === G.columns.length) { cb.checked = true; return toast('Keep at least one column.'); }
    G.prefs.hidden = [...h]; G.prefs.preset = null; savePrefs(); drawGrid();
  });
  setTimeout(() => document.addEventListener('click', function close() { panel.classList.add('hidden'); document.removeEventListener('click', close); }), 0);
}

function exportCsv() {
  const cols = isSheet() ? visibleCols() : ['job_no', 'first_name', 'last_name', 'vehicle', 'task_status', 'notes', 'insurance_notes'].map(colByKey), rows = filteredRows();
  const cell = x => { const s = x == null ? '' : String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [cols.map(c => c.label), ...rows.map(r => cols.map(c => c.key === 'job_no' ? r.number : displayValue(r, c)))].map(l => l.map(cell).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `customers-${META.today}.csv`; a.click();
}

function startGridLive() {
  if (gridLiveOn) return; gridLiveOn = true;
  DCChat.on(ev => {
    if (!G || !(document.getElementById('xgrid') || document.getElementById('jlist'))) return;
    if (ev.type === 'job') {
      const row = ev.data, i = G.rows.findIndex(r => r.id === row.id);
      if (i >= 0) G.rows[i] = row; else G.rows.unshift(row);
      i >= 0 ? redrawRow(row.id, true) : drawBody();
    }
    if (ev.type === 'lists') api('GET', '/api/lists').then(r => { G.lists = r.lists; drawBody(); }).catch(() => {});
  });
}

// ---------- the customer's full file on the job page ----------
async function customerFileCard(jobId) {
  if (!G) G = await api('GET', '/api/grid');
  const row = G.rows.find(r => r.id === jobId) || (await api('GET', '/api/grid')).rows.find(r => r.id === jobId);
  if (!row) return '';
  const groups = [
    ['Customer', ['first_name', 'last_name', 'job_type', 'customer_phone', 'customer_email', 'address', 'city', 'st', 'zip', 'salesperson', 'sheet_no', 'scheduled_date', 'notes']],
    ['The roof', ['roof_type', 'roof_layers', 'roof_pitch', 'roof_squares', 'stories', 'gutters', 'roof_extras']],
    ['Insurance claim', ['insurance', 'policy_no', 'claim_number', 'dol', 'deductible', 'adjuster_visit', 'adj_name', 'adj_phone', 'adj_email', 'mortgage_company', 'loan_no', 'insurance_notes']],
    ['Numbers', ['rcv', 'acv', 'depreciation', 'op_amount', 'estimate_total', 'amount_approved', 'supp1', 'supp2', 'supp3']],
    ['Build', ['task_status', 'contract_signed', 'scoped_by', 'estimate_by', 'permit_no', 'build_date', 'tech', 'assistant', 'started', 'rtd', 'completed', 'dnp', 'come_back', 'delivery_notes']],
    ['Paperwork & payment', ['paperwork_status', 'coc_sent', 'payment_status', 'checks_received', 'checks_total', 'gone']],
  ];
  return `<div class="card" id="cfile"><div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0;flex:1">Customer file · Job ${esc(row.number)}</h2>
    <span class="help">Click any value to change it — same as the Customers grid.</span>
    ${row.gone ? `<span class="gone-chip" title="This job is off the Active list. To undo, click the JOB CLOSED date below and clear it.">✓ Closed ${esc(shortDate(row.gone))}</span>`
      : row.status === 'canceled' ? '' : `<button type="button" class="gonebtn big" data-gone="${row.id}" title="Fill in today's date as JOB CLOSED — the job moves off Active and into the Closed tab">✓ Paid — close the job</button>`}
    ${row.status !== 'canceled' && isDelivered(row) ? `<button type="button" class="small" data-finalauth title="Stamp the AMOUNT APPROVED on the signed repair authorization as the final amount, save it to Documents (and the DIRECTION TO PAY folder) and email it to the customer. Happens on its own when the car is delivered; use this to send it again.">📧 Send final authorization</button>` : ''}</div>
    <div class="grid two">${groups.map(([title, keys]) => `<div><div class="cf-title">${title}</div><dl class="facts cf">${keys.filter(k => colByKey(k)).map(k => { const c = colByKey(k);
      return `<dt>${esc(c.label)}${c.auto ? ' ⚡' : ''}</dt><dd data-k="${k}" class="${c.type === 'computed' ? '' : 'cf-edit'}">${c.type === 'multi' && row[k] ? statusChips(row[k], listKeyOf(c)) : k === 'started' && !row[k] && !isDelivered(row) ? `<button type="button" class="startbtn" data-start="${row.id}">▶ Start job</button>` : esc(displayValue(row, c)) || '<span class="muted">—</span>'}</dd>`; }).join('')}</dl></div>`).join('')}</div></div>`;
}
function bindCustomerFile(jobId) {
  const card = document.getElementById('cfile'); if (!card) return;
  card.querySelector('.toolbar [data-gone]')?.addEventListener('click', async () => { if (await markGone(jobId)) renderJob(jobId); });
  card.querySelector('.toolbar [data-finalauth]')?.addEventListener('click', async e => {
    const row = G.rows.find(r => r.id === jobId);
    if (!confirm(`Send the final repair authorization for job ${row ? row.number : ''}?\n\nThe AMOUNT APPROVED goes on the signed sheet as the final amount. It's saved to the job's documents and emailed to ${row && row.customer_email ? row.customer_email : 'the customer (no email on file — it will only be saved)'}.`)) return;
    e.target.disabled = true;
    try { const r = await api('POST', `/api/jobs/${jobId}/final-authorization`, {}); toast(r.message); renderJob(jobId); } catch (err) { fail(err); } finally { e.target.disabled = false; }
  });
  card.querySelectorAll('dd.cf-edit').forEach(dd => dd.onclick = async e => {
    if (dd.classList.contains('editing')) return;
    if (e.target.closest('[data-start]')) { await startJob(jobId); renderJob(jobId); return; }
    if (e.target.closest('[data-gone]')) { if (await markGone(jobId)) renderJob(jobId); return; }
    const row = G.rows.find(r => r.id === jobId), col = colByKey(dd.dataset.k);
    openEditor(dd, row, col, async value => {
      const updated = await api('PATCH', `/api/jobs/${jobId}/cell`, { key: col.key, value });
      G.rows[G.rows.findIndex(r => r.id === jobId)] = updated; return updated;
    }, () => renderJob(jobId));
  });
}

// ---------- dropdown lists ----------
async function renderLists() {
  const { lists, labels } = await api('GET', '/api/lists');
  $app.innerHTML = `
  <div class="page-head"><div><div class="muted"><a href="#/jobs">← Customers</a></div><h1>Dropdown lists</h1><div class="sub">The choices in the Customers grid. Changes show up for everyone right away.</div></div></div>
  ${Object.entries(labels).map(([key, label]) => `<div class="card list-card" data-list="${key}">
    <div class="toolbar"><h2 style="margin:0;flex:1">${esc(label)}</h2><button class="small" data-add>+ Add</button><button class="small primary" data-save>Save</button></div>
    <div class="list-items">${(lists[key] || []).map(i => listItemHtml(key, i)).join('') || '<p class="muted none">Nothing yet — click + Add.</p>'}</div></div>`).join('')}`;
  $app.querySelectorAll('.list-card').forEach(card => {
    const key = card.dataset.list, box = card.querySelector('.list-items');
    card.querySelector('[data-add]').onclick = () => { box.querySelector('.none')?.remove(); box.insertAdjacentHTML('beforeend', listItemHtml(key, { value: '', color: STATUS_LISTS.includes(key) ? '#e8ecfa' : null, grp: key === 'paperwork_status' ? 'paperwork' : null })); box.lastElementChild.querySelector('input').focus(); };
    box.onclick = e => {
      const it = e.target.closest('.list-item'); if (!it) return;
      if (e.target.dataset.act === 'del') it.remove();
      if (e.target.dataset.act === 'up' && it.previousElementSibling) it.parentNode.insertBefore(it, it.previousElementSibling);
      if (e.target.dataset.act === 'down' && it.nextElementSibling) it.parentNode.insertBefore(it.nextElementSibling, it);
    };
    card.querySelector('[data-save]').onclick = async () => {
      const items = [...box.querySelectorAll('.list-item')].map(it => ({ value: it.querySelector('input[type=text]').value.trim(), color: it.querySelector('input[type=color]')?.value || null, grp: it.querySelector('select[data-grp]')?.value || null }));
      try { await api('PUT', `/api/lists/${key}`, { items }); toast(`${labels[key]} saved`); G = null; } catch (err) { fail(err); }
    };
  });
}
const STATUS_LISTS = ['task_status', 'paperwork_status'];
const listItemHtml = (key, i) => `<div class="list-item">${STATUS_LISTS.includes(key) ? `<input type="color" value="${esc(i.color || '#e8ecfa')}" title="Color">` : ''}${key === 'paperwork_status'
  ? `<select data-grp title="Which heading it's under in the dropdown"><option value="paperwork" ${i.grp === 'paperwork' ? 'selected' : ''}>Paperwork</option><option value="accounting" ${i.grp === 'accounting' ? 'selected' : ''}>Accounting</option><option value="complete" ${i.grp === 'complete' ? 'selected' : ''}>Done</option><option value="" ${!i.grp ? 'selected' : ''}>Other</option></select>` : ''}
  <input type="text" value="${esc(i.value)}" placeholder="Choice text"><button class="small" data-act="up" title="Move up">▲</button><button class="small" data-act="down" title="Move down">▼</button><button class="small danger" data-act="del" title="Remove">✕</button></div>`;

// ---------- vendors ----------
// opts.only: just these vendor types (the Parts page shows parts suppliers and body shops); opts.head: that page's
// heading and tabs; opts.after(): called after each render (to bind the page's tabs)
async function renderVendors(opts = {}) {
  const { types: allTypes, vendors } = await api('GET', '/api/vendors');
  const types = opts.only ? Object.fromEntries(Object.entries(allTypes).filter(([k]) => opts.only.includes(k))) : allTypes;
  const again = () => renderVendors(opts);
  const form = (v = {}) => `<div class="row">
      <div><label>Name *<input name="name" value="${esc(v.name || '')}" required></label></div>
      <div><label>Type<select name="type">${Object.entries(types).map(([k, l]) => `<option value="${k}" ${v.type === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
      <div><label>Contact person<input name="contact" value="${esc(v.contact || '')}"></label></div>
      <div><label>Phone<input name="phone" value="${esc(v.phone || '')}"></label></div>
      <div><label>Email<input name="email" type="email" multiple value="${esc(v.email || '')}"></label></div></div>
    <div class="row"><div><label>Address<input name="address" value="${esc(v.address || '')}"></label></div><div><label>Notes<input name="notes" value="${esc(v.notes || '')}"></label></div></div>
    <div class="row vf-parts"><div><label>Makes they get our parts orders for<input name="makes" value="${esc(v.makes || '')}" placeholder="e.g. Toyota, Scion  ·  Chrysler, Dodge, Jeep, Ram"></label>
      <div class="help">Parts suppliers only. A tech's parts order for one of these makes is emailed to this dealer's Email from service@. Separate makes with commas. Put several emails in Email with commas.</div></div>
      <div style="max-width:220px"><label>Our account #<input name="account_no" value="${esc(v.account_no || '')}"></label><div class="help">Printed on the order.</div></div></div>`;
  $app.innerHTML = `
  ${opts.head || `<div class="page-head"><div><div class="muted"><a href="#/jobs">← Customers</a></div><h1>Vendors</h1><div class="sub">Insurance companies here feed the INSURANCE dropdown in the Customers grid. Parts suppliers with makes and an email get the techs' parts orders by email.</div></div></div>`}
  ${opts.only && !vendors.some(v => opts.only.includes(v.type)) ? '<div class="card muted">No parts suppliers or body shops yet — add them below.</div>' : ''}
  ${opts.only ? '' : `<form class="card" id="vf"><h2>Add a vendor</h2>${form({ type: 'insurance' })}<button class="primary">Add vendor</button></form>`}
  ${Object.entries(types).map(([t, label]) => { const list = vendors.filter(v => v.type === t); return list.length ? `<div class="card"><h2>${esc(label)} (${list.length})</h2><div class="table-wrap"><table>
    <tr><th>Name</th><th>Contact</th><th>Phone</th><th>Email</th><th>Notes</th><th></th></tr>
    ${list.map(v => `<tr><td><b>${esc(v.name)}</b>${t === 'parts' ? `<div class="help">${v.makes ? '🚗 ' + esc(v.makes) : '<span style="color:#9a6700">No makes set</span>'}${v.account_no ? ' · Acct ' + esc(v.account_no) : ''}${v.makes && !v.email ? ' · <span style="color:#9a6700">needs an email</span>' : ''}</div>` : ''}</td><td>${esc(v.contact || '')}</td><td>${v.phone ? `<a href="tel:${esc(v.phone)}">${esc(v.phone)}</a>` : ''}</td><td>${esc(v.email || '')}</td><td class="muted">${esc(v.notes || '')}</td>
      <td class="r" style="white-space:nowrap"><button class="small" data-edit="${v.id}">Edit</button> <button class="small danger" data-del="${v.id}">Remove</button></td></tr>`).join('')}
  </table></div></div>` : ''; }).join('')}
  ${opts.only ? `<form class="card" id="vf"><h2>Add a ${esc(Object.values(types).join(' or ').toLowerCase())}</h2>${form({ type: opts.only[0] })}<button class="primary">Add vendor</button></form>` : ''}`;
  document.getElementById('vf').onsubmit = async e => { e.preventDefault(); try { await api('POST', '/api/vendors', formData(e.target)); toast('Vendor added'); G = null; again(); } catch (err) { fail(err); } };
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (!confirm('Remove this vendor from the lists?')) return; try { await api('DELETE', '/api/vendors/' + b.dataset.del); G = null; again(); } catch (err) { fail(err); } });
  $app.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const v = vendors.find(x => x.id === Number(b.dataset.edit)), tr = b.closest('tr');
    tr.outerHTML = `<tr><td colspan="6"><form class="vedit" data-id="${v.id}">${form(v)}<button class="primary small">Save</button> <button type="button" class="small" data-cancel>Cancel</button></form></td></tr>`;
    const f = $app.querySelector(`form.vedit[data-id="${v.id}"]`);
    f.querySelector('[data-cancel]').onclick = () => again();
    f.onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/vendors/' + v.id, formData(f)); toast('Saved'); G = null; again(); } catch (err) { fail(err); } };
  });
  opts.after?.();
}

// Tick-several editor (CURRENT TASK STATUS)
function openMultiEditor(host, col, cur, opts, save, done) {
  const picked = new Set(splitStatuses(cur));
  const extra = [...picked].filter(v => !opts.some(o => o.value === v)).map(v => ({ value: v, label: v + ' (not on list)' }));
  const pop = document.createElement('div');
  pop.className = 'ms-pop';
  const lk = listKeyOf(col), grouped = lk === 'paperwork_status';
  const item = o => `<label class="ms-item" style="--c:${esc(statusColor(o.value, lk) || '#eef1f4')}"><input type="checkbox" value="${esc(o.value)}" ${picked.has(o.value) ? 'checked' : ''}><span>${esc(o.label)}</span></label>`;
  // PAPERWORK STATUS: the choices under their headings (Paperwork, Accounting), PAPERWORK COMPLETE last
  const HEADS = [['paperwork', '📄 Paperwork (insurance)'], ['accounting', '💵 Accounting'], ['', 'Other'], ['complete', '']];
  const body = !grouped ? [...opts, ...extra].map(item).join('') : HEADS.map(([g, title]) => {
    const its = [...opts, ...extra].filter(o => (paperGroup(o.value) || '') === g);
    return its.length ? `${title ? `<div class="ms-group">${title}</div>` : '<div class="ms-group ms-sep"></div>'}${its.map(item).join('')}` : '';
  }).join('');
  pop.innerHTML = `<div class="ms-head"><b>${esc(col.label)}</b><span class="help">Tick as many as apply</span></div>
    <div class="ms-list">${body}</div>
    <div class="ms-foot"><button type="button" class="small" data-x>Cancel</button><button type="button" class="small" data-clear>Clear</button><button type="button" class="small primary" data-ok>Save</button></div>`;
  document.body.appendChild(pop);
  const r = host.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 20 - Math.min(pop.offsetHeight, window.innerHeight - 40), r.bottom + 4);
  pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.left)) + 'px';
  pop.style.top = Math.max(8, top) + 'px';
  let finished = false;
  const close = async commit => {
    if (finished) return; finished = true;
    document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', key, true);
    const vals = [...pop.querySelectorAll('input:checked')].map(i => i.value);
    pop.remove();
    // keep the list's order
    const order = [...opts.map(o => o.value), ...extra.map(o => o.value)];
    vals.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const v = vals.join('; ');
    if (commit && v !== splitStatuses(cur).join('; ')) { host.classList.add('saving'); try { await save(vals); } catch (err) { fail(err); } }
    host.classList.remove('editing', 'saving');
    done();
  };
  const outside = e => { if (!pop.contains(e.target)) close(true); };
  const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(false); } else if (e.key === 'Enter') { e.preventDefault(); close(true); } };
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', key, true); }, 0);
  pop.querySelector('[data-ok]').onclick = () => close(true);
  pop.querySelector('[data-x]').onclick = () => close(false);
  pop.querySelector('[data-clear]').onclick = () => pop.querySelectorAll('input').forEach(i => { i.checked = false; });
  // PAPERWORK COMPLETE and open items don't go together: ticking one side clears the other
  if (grouped) pop.querySelector('.ms-list').addEventListener('change', e => {
    if (!e.target.checked) return;
    const done = e.target.value === PAPERWORK_COMPLETE;
    pop.querySelectorAll('.ms-list input').forEach(i => { if (i !== e.target && (done || i.value === PAPERWORK_COMPLETE)) i.checked = false; });
  });
}
