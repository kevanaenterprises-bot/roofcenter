// Roof Center Fleet Console — front end (plain JavaScript, no build step)
const $app = document.getElementById('app');
let META = null, ME = null;
let fleetFilter = 'active', fleetSearch = '', fleetStage = '', fleetLoc = '', jobFilter = 'open', jobSearch = '';

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (x, cents = false) => x === null || x === undefined ? '—' : Number(x).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const miles = x => x === null || x === undefined || x === '' ? '—' : Number(x).toLocaleString() + ' mi';
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString(DCLang.locale, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const vname = v => [v.year, v.make, v.model].filter(Boolean).join(' ') || '—';
const catLabel = c => (META.categories[c] || {}).label || c;

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (res.status === 401 && path !== '/api/login') { renderLogin(); throw new Error('login'); }
  // the company's subscription isn't active (src/billing.js): only the Billing page works
  if (res.status === 402 && data && data.billing) { BILLING_LOCKED = true; if (!location.hash.startsWith('#/billing')) location.hash = '#/billing'; throw new Error('login'); }
  if (!res.ok) throw new Error(data.error || data || 'Request failed');
  return data;
}
let BILLING_LOCKED = false;

let toastTimer;
function toast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 6000 : 3500);
}
const fail = e => { if (e.message !== 'login') toast(e.message, true); };
const formData = form => Object.fromEntries(new FormData(form).entries());

const STATE_TEXT = { overdue: 'Overdue', soon: 'Due soon', ok: 'OK', missing: 'Not set' };
const badge = (state, text) => `<span class="badge b-${state}">${esc(text || STATE_TEXT[state] || state)}</span>`;
const statusBadge = (s, v) => v && v.sale_status ? `<span class="badge ${v.sale_status === 'sold' ? 'b-retired' : 'b-ok'}">${v.sale_status === 'sold' ? 'Sold' : v.sale_status === 'pending' ? 'Sale pending' : 'In sales fleet'}</span>` : s === 'retired' ? badge('retired', 'Retired') : '';
const STAGE_ORDER = ['detailed', 'assigned', 'at_customer', 'shop_use', 'dirty', 'oos'];
// Where the car is (from its header color on the Google Sheet's RENTAL tab)
const LOCATIONS = { AZ: 'Arizona', DAL: 'Dallas' };
const locBadge = v => v.location ? `<span class="badge loc-${esc(v.location)}" title="${v.location_at ? 'From the Google Sheet · ' + esc(fmtStamp(v.location_at)) : 'From the Google Sheet'}">${v.location === 'AZ' ? '🌵' : '🤠'} ${esc(LOCATIONS[v.location] || v.location)}</span>` : '<span class="muted">—</span>';
const stageLabel = s => (META.stages[s] || {}).label || s;
const stageBadge = s => `<span class="badge st-${esc(s)}">${esc(stageLabel(s))}</span>`;
const stageSelect = (v, extra = '') => `<select class="stage-select st-${esc(v.stage)}" data-stage-for="${v.id}" ${extra} title="${esc((META.stages[v.stage] || {}).hint || '')}">
  ${STAGE_ORDER.map(s => `<option value="${s}" ${v.stage === s ? 'selected' : ''}>${esc(stageLabel(s))}</option>`).join('')}</select>`;
const sinceText = iso => { if (!iso) return ''; const d = (Date.now() - Date.parse(iso)) / 86400000; return d < 1 / 24 ? 'just now' : d < 1 ? Math.round(d * 24) + ' hr' : Math.round(d) + ' day' + (Math.round(d) === 1 ? '' : 's'); };
// Wire up every stage dropdown on the page; OOS asks for a reason
function bindStageSelects(after) {
  $app.querySelectorAll('[data-stage-for]').forEach(sel => {
    sel.onclick = e => e.stopPropagation();
    const prev = sel.value;
    sel.onchange = async e => {
      e.stopPropagation();
      let note = null;
      if (sel.value === 'oos') {
        note = prompt('Out of service — what happened? (e.g. "Rear-ended, at ABC Collision" or "Check engine light")');
        if (note === null) { sel.value = prev; return; }
      }
      try { await api('POST', `/api/vehicles/${sel.dataset.stageFor}/stage`, { stage: sel.value, note }); toast(`Marked ${stageLabel(sel.value)}`); after(); }
      catch (err) { sel.value = prev; fail(err); }
    };
  });
}

function setNav() {
  const h = location.hash || '#/';
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active',
    a.getAttribute('href') === '#/' ? (h === '#/' || h.startsWith('#/v/') || h === '#/new')
      : a.getAttribute('href') === '#/jobs' ? (h.startsWith('#/jobs') || h.startsWith('#/inspection') || h === '#/lists' || h === '#/vendors') : (h === a.getAttribute('href') || /^[/?]/.test(h.slice(a.getAttribute('href').length)) && h.startsWith(a.getAttribute('href')))));
  if (window.Sections) Sections.mark();
  if (ME) setTimeout(refreshUnread, 400);
  if (ME) setTimeout(() => DCMail.refresh(), 450);
}
const jobStatusBadge = s => {
  const cls = { scheduled: 'b-missing', out: 'b-soon', in_shop: 'b-shop', returning: 'b-soon', completed: 'b-ok', canceled: 'b-retired' }[s] || 'b-missing';
  return `<span class="badge ${cls}">${esc(META.jobStatuses[s] || s)}</span>`;
};
const custCar = j => j.vehicle || [j.cust_year, j.cust_make, j.cust_model, j.cust_color].filter(Boolean).join(' ') || '—';
const rentalCar = j => j.rental_unit ? `${j.rental_unit} · ${[j.rental_year, j.rental_make, j.rental_model].filter(Boolean).join(' ')}` : '—';
const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const fmtStamp = s => s ? new Date(s).toLocaleString(DCLang.locale, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';

// ---------- router ----------
async function route() {
  setNav();
  const h = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  $app.classList.toggle('wide', h === '/jobs' || h === '/rtw' || h.startsWith('/mail'));
  $app.classList.toggle('roomy', h === '/' || h === '');
  let m;
  try {
    if (h === '/billing' || BILLING_LOCKED) { if (h !== '/billing') { location.hash = '#/billing'; return; } return await renderBilling($app, { locked: BILLING_LOCKED }); }
    if (!META) META = ME.role === 'rep' ? { today: new Date().toLocaleDateString('en-CA'), categories: {}, inspectionTypes: {}, jobStatuses: {}, stages: {} } : await api('GET', '/api/meta').catch(() => ({ today: new Date().toLocaleDateString('en-CA'), categories: {}, inspectionTypes: {}, jobStatuses: {}, stages: {} }));
    // techs, valets and sales reps only get their own pages
    if (isCrew()) { if ((await crewRoute(h)) === false) location.hash = crewHome(); return; }
    if (h === '/home') return await Sections.renderHome($app, ME);
    if (h === '/') { location.hash = '#/home'; return; } // no rental fleet in Roof Center: Home is the start page
    if (h === '/new') return renderVehicleForm();
    if (h === '/settings') return await renderSettings();
    if (h === '/status-split') return await renderStatusSplit();
    if (h === '/users') return await renderUsers();
    if (h === '/companies') return await renderCompanies($app);
    if (h === '/activity') return await renderActivity();
    if (h === '/visitors') return await renderVisitors();
    if (h === '/account') return renderAccount();
    if (h === '/jobs') return await renderGrid();
    if (h === '/calendar') return await renderCalendar();
    if (h === '/sales') return await renderSales();
    if (h === '/canvass') return await renderCanvassAdmin();
    if (h === '/storms') return await renderStorms();
    if (h === '/canvass-letters') return await renderLetters();
    if (h === '/sales-stats') return await renderSalesStats();
    if (h === '/receipts') return await renderReceipts();
    if (h === '/file' || h === '/file/fleet') return await renderFilePaperwork(h === '/file/fleet' ? 'fleet' : 'job');
    if (h === '/parts') return await renderPartsPage();
    if (h === '/rtw') return await renderRtwPage();
    if (h === '/returns') return await renderReturnsPage();
    if (h === '/timeclock') return await renderTimeclock();
    if (h === '/cameras') return await renderCameras();
    if (h === '/monitor') return await renderMonitor();
    if (h === '/labor') return await renderLabor();
    if (h === '/paperwork') return await DocsCheck.page();
    if (h === '/accounting' || h.startsWith('/accounting/')) return await renderAccounting(h);
    if ((m = h.match(/^\/sales\/(\d+)$/))) return await renderSaleCar(Number(m[1]));
    if (h === '/commissions') return await Roofing.commissionsPage($app);
    if (h === '/materials-setup') return await Roofing.setupPage($app);
    if ((m = h.match(/^\/r\/([a-z_]+)$/))) return await Roofing.page($app, m[1]);
    if (h === '/lists') return await renderLists();
    if (h === '/vendors') return await renderVendors();
    if (h === '/jobs/new') return await renderJobForm();
    if ((m = h.match(/^\/jobs\/(\d+)\/edit$/))) return await renderJobForm(Number(m[1]));
    if ((m = h.match(/^\/jobs\/(\d+)\/inspection$/))) return await renderQcSheet(Number(m[1]));
    if ((m = h.match(/^\/jobs\/(\d+)$/))) return await renderJob(Number(m[1]));
    if ((m = h.match(/^\/inspection\/(\d+)$/))) return await renderInspection(Number(m[1]));
    if (h === '/mail') return await DCMail.page();
    if ((m = h.match(/^\/mail\/(\d+)$/))) return await DCMail.page(Number(m[1]));
    if (h === '/messages') return await renderMessages();
    if ((m = h.match(/^\/messages\/(job:\d+|dm:\d+-\d+)(?:\/m\/(\d+))?$/))) return await renderMessages(m[1], m[2] ? Number(m[2]) : null);
    if ((m = h.match(/^\/v\/(\d+)\/edit$/))) return await renderVehicleForm(Number(m[1]));
    if ((m = h.match(/^\/v\/(\d+)$/))) return await renderVehicle(Number(m[1]));
    location.hash = '#/';
  } catch (e) { fail(e); }
}
window.addEventListener('hashchange', route);

// ---------- login ----------
function renderLogin() {
  document.getElementById('nav').classList.add('hidden');
  $app.innerHTML = `<div class="card login"><img class="login-logo" src="/logo.png" alt="The Roof Center"><p class="muted" style="text-align:center;margin-top:0">Operations Console — log in to continue.</p>
    <form id="lf"><label>Username<input name="username" autocomplete="username" autocapitalize="none" autofocus></label><br>
    <label>Password<input type="password" name="password" autocomplete="current-password"></label><br><button class="primary" style="width:100%">Log in</button></form></div>`;
  document.getElementById('lf').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/login', formData(e.target)); start(); }
    catch (err) { toast(err.message, true); }
  };
}
document.getElementById('logout').onclick = async () => { await DCPush.disable().catch(() => {}); await api('POST', '/api/logout'); ME = null; DCChat.stop(); location.reload(); };

// ---------- fleet dashboard ----------
async function renderFleet() {
  const list = await api('GET', '/api/vehicles');
  const active = list.filter(x => x.vehicle.status !== 'retired');
  const allDue = active.flatMap(x => x.due.filter(d => d.state === 'overdue' || d.state === 'soon').map(d => ({ ...d, v: x.vehicle })));
  const overdue = allDue.filter(d => d.state === 'overdue'), soon = allDue.filter(d => d.state === 'soon');
  const review = active.filter(x => x.cost.review);
  const spend12 = list.reduce((a, x) => a + x.cost.last12, 0);
  const totMiles = active.reduce((a, x) => a + x.cost.milesDriven, 0), totCost = active.reduce((a, x) => a + x.cost.total, 0);

  const attention = [...overdue, ...soon].sort((a, b) => (a.state === b.state ? 0 : a.state === 'overdue' ? -1 : 1));

  $app.innerHTML = `
  <div class="page-head"><div><h1>Rental fleet</h1><div class="sub">${active.length} vehicle${active.length === 1 ? '' : 's'} in service · today is ${fmtDate(META.today)}</div></div>
    <div class="actions"><a class="btn primary" href="#/new">+ Add vehicle</a></div></div>

  <div class="grid tiles">
    ${active.some(x => x.vehicle.location) ? `<div class="tile"><div class="label">Where the cars are</div><div class="value">🌵 ${active.filter(x => x.vehicle.location === 'AZ').length} <span style="font-size:.55em;color:var(--muted)">AZ</span> · 🤠 ${active.filter(x => x.vehicle.location === 'DAL').length} <span style="font-size:.55em;color:var(--muted)">DAL</span></div><div class="hint">from the Google Sheet${active.some(x => !x.vehicle.location) ? ` · ${active.filter(x => !x.vehicle.location).length} not on the sheet` : ''}</div></div>` : ''}
    <div class="tile"><div class="label">Ready to assign</div><div class="value" style="color:var(--green)">${active.filter(x => x.vehicle.stage === 'detailed').length}</div><div class="hint">of ${active.length} cars · ${active.filter(x => x.vehicle.stage === 'oos').length} out of service</div></div>
    <div class="tile ${overdue.length ? 'red' : ''}"><div class="label">Overdue</div><div class="value">${overdue.length}</div><div class="hint">oil, registration, insurance</div></div>
    <div class="tile ${soon.length ? 'amber' : ''}"><div class="label">Coming due</div><div class="value">${soon.length}</div><div class="hint">within your reminder window</div></div>
    <div class="tile ${review.length ? 'red' : ''}"><div class="label">Review to sell</div><div class="value">${review.length}</div><div class="hint">over your cost limits</div></div>
    <div class="tile"><div class="label">Spent last 12 mo</div><div class="value">${money(spend12)}</div><div class="hint">fleet cost/mi ${totMiles ? money(totCost / totMiles, true) : '—'}</div></div>
  </div>

  ${review.length ? `<div class="alert red"><b>Consider getting rid of:</b><ul>${review.map(x => `<li><a href="#/v/${x.vehicle.id}"><b>${esc(x.vehicle.unit)}</b> ${esc(vname(x.vehicle))}</a> — ${esc(x.cost.flags.join('; '))}</li>`).join('')}</ul></div>` : ''}

  <div class="card">
    <div class="stage-chips" id="stage-chips">
      <button data-st="" class="${!fleetStage ? 'on' : ''}">All stages <b>${active.length}</b></button>
      ${STAGE_ORDER.map(s => `<button data-st="${s}" class="st-${s} ${fleetStage === s ? 'on' : ''}" title="${esc(META.stages[s].hint)}">${esc(stageLabel(s))} <b>${active.filter(x => x.vehicle.stage === s).length}</b></button>`).join('')}
    </div>
    ${active.some(x => x.vehicle.location) ? `<div class="stage-chips" id="loc-chips">
      <button data-loc="" class="${!fleetLoc ? 'on' : ''}">Everywhere <b>${active.length}</b></button>
      ${Object.entries(LOCATIONS).map(([k, l]) => `<button data-loc="${k}" class="loc-${k} ${fleetLoc === k ? 'on' : ''}">${k === 'AZ' ? '🌵' : '🤠'} ${l} <b>${active.filter(x => x.vehicle.location === k).length}</b></button>`).join('')}
    </div>` : ''}
    <div class="toolbar">
      <h2 style="margin:0;flex:1">All vehicles</h2>
      <input id="search" placeholder="Search unit, make, plate, toll tag, VIN…" value="${esc(fleetSearch)}">
      <div class="seg" id="seg">${['active', 'retired', 'all'].map(f => `<button data-f="${f}" class="${fleetFilter === f ? 'on' : ''}">${f[0].toUpperCase() + f.slice(1)}</button>`).join('')}</div>
    </div>
    <div class="table-wrap" id="fleet-table"></div>
  </div>

  ${attention.length ? `<div class="card"><h2>Needs attention</h2><div class="table-wrap"><table>
    <tr><th>Vehicle</th><th>Item</th><th>Status</th><th>Details</th></tr>
    ${attention.map(d => `<tr class="click" data-id="${d.v.id}"><td><b>${esc(d.v.unit)}</b> <span class="muted">${esc(vname(d.v))}</span></td><td>${esc(d.label)}</td><td>${badge(d.state)}</td><td class="muted">${esc(d.detail)}</td></tr>`).join('')}
  </table></div></div>` : ''}`;

  const drawTable = () => {
    const q = fleetSearch.toLowerCase();
    const rows = list.filter(x => fleetFilter === 'all' || (fleetFilter === 'retired') === (x.vehicle.status === 'retired'))
      .filter(x => !fleetStage || (x.vehicle.stage === fleetStage && x.vehicle.status !== 'retired'))
      .filter(x => !fleetLoc || x.vehicle.location === fleetLoc)
      .filter(x => !q || [x.vehicle.unit, x.vehicle.make, x.vehicle.model, x.vehicle.plate, x.vehicle.toll_tag, x.vehicle.vin, x.vehicle.year].join(' ').toLowerCase().includes(q));
    const due = (x, k) => { const d = x.due.find(i => i.kind === k); return x.vehicle.status === 'retired' ? '' : badge(d.state); };
    document.getElementById('fleet-table').innerHTML = rows.length ? `<table>
      <tr><th>Unit</th><th>Location</th><th>Stage</th><th>Vehicle</th><th>Notes</th><th>Plate</th><th>Toll tag</th><th class="r">Odometer</th><th>Oil</th><th>Registration</th><th>Insurance</th><th class="r">12-mo cost</th><th class="r">Cost / mi</th><th></th></tr>
      ${rows.map(x => `<tr class="click ${x.vehicle.status === 'retired' ? 'retired' : ''}" data-id="${x.vehicle.id}">
        <td style="white-space:nowrap"><b>${esc(x.vehicle.unit)}</b></td>
        <td style="white-space:nowrap">${locBadge(x.vehicle)}</td>
        <td>${x.vehicle.status === 'retired' ? statusBadge('retired', x.vehicle) : stageSelect(x.vehicle)}<div class="help" style="margin-top:2px">${x.vehicle.stage_at ? sinceText(x.vehicle.stage_at) : ''}${x.vehicle.stage === 'oos' && x.vehicle.stage_note ? ' · ' + esc(x.vehicle.stage_note) : ''}</div></td>
        <td>${esc(vname(x.vehicle))} ${x.currentJob ? `<a class="badge b-shop" href="#/jobs/${x.currentJob.id}" onclick="event.stopPropagation()">${esc(x.currentJob.number)} · ${esc(x.currentJob.customer_name)}</a>` : ''}</td><td class="fleet-note" data-note="${x.vehicle.id}" title="Click to edit notes">${fleetNoteHtml(x.vehicle)}</td><td>${esc(x.vehicle.plate || '—')}</td><td style="white-space:nowrap">${esc(x.vehicle.toll_tag || '—')}</td>
        <td class="r num">${miles(x.vehicle.current_mileage)}</td><td>${due(x, 'oil')}</td><td>${due(x, 'registration')}</td><td>${due(x, 'insurance')}</td>
        <td class="r num">${money(x.cost.last12)}</td><td class="r num">${x.cost.costPerMile === null ? '—' : money(x.cost.costPerMile, true)}</td>
        <td>${x.cost.review ? badge('review', 'Review') : ''}</td></tr>`).join('')}
    </table>` : `<div class="empty">${list.length ? 'No vehicles match.' : 'No vehicles yet. <a href="#/new">Add your first rental car</a>.'}</div>`;
    bindRowClicks();
    bindStageSelects(() => renderFleet().catch(fail));
    document.querySelectorAll('[data-note]').forEach(td => td.onclick = e => {
      e.stopPropagation();
      const x = list.find(r => String(r.vehicle.id) === td.dataset.note);
      const m = modal(`<h2>Notes · ${esc(x.vehicle.unit)} ${esc(vname(x.vehicle))}</h2>
        <form id="nf"><textarea name="notes" rows="6" style="width:100%">${esc(x.vehicle.notes || '')}</textarea>
        ${x.vehicle.stage_note ? `<div class="help" style="margin:6px 0 0">Stage note (${esc(stageLabel(x.vehicle.stage))}): ${esc(x.vehicle.stage_note)}</div>` : ''}
        <div class="actions" style="margin-top:12px"><button class="primary">Save notes</button><button type="button" id="nx">Cancel</button></div></form>`);
      const f = m.el.querySelector('#nf'); f.notes.focus();
      m.el.querySelector('#nx').onclick = m.close;
      f.onsubmit = async ev => {
        ev.preventDefault();
        try { await api('PUT', '/api/vehicles/' + x.vehicle.id, { notes: f.notes.value }); x.vehicle.notes = f.notes.value.trim() || null; m.close(); toast('Notes saved'); drawTable(); } catch (err) { fail(err); }
      };
    });
  };
  const locChips = document.getElementById('loc-chips');
  if (locChips) locChips.onclick = e => {
    const b = e.target.closest('[data-loc]'); if (!b) return;
    fleetLoc = b.dataset.loc; if (fleetLoc) fleetFilter = 'active';
    renderFleet().catch(fail);
  };
  document.getElementById('stage-chips').onclick = e => {
    const b = e.target.closest('[data-st]'); if (!b) return;
    fleetStage = b.dataset.st; if (fleetStage) fleetFilter = 'active';
    renderFleet().catch(fail);
  };
  const bindRowClicks = () => $app.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => location.hash = '#/v/' + tr.dataset.id);
  drawTable();
  document.getElementById('search').oninput = e => { fleetSearch = e.target.value; drawTable(); };
  document.getElementById('seg').onclick = e => { if (!e.target.dataset.f) return; fleetFilter = e.target.dataset.f; if (fleetFilter !== 'active') fleetStage = ''; renderFleet().catch(fail); };
}

// Notes shown right in the fleet list (the car's notes, plus the stage note like "New arrival… needs detailing")
function fleetNoteHtml(v) {
  const parts = [];
  if (v.notes) parts.push(`<span class="fn-main">${esc(v.notes)}</span>`);
  if (v.stage_note && v.stage !== 'oos' && v.status !== 'retired') parts.push(`<span class="fn-stage">${esc(v.stage_note)}</span>`);
  return parts.join('') || '<span class="fn-add">＋ add note</span>';
}

// ---------- single vehicle ----------
async function renderVehicle(id) {
  const [{ vehicle: v, due, cost, records, jobs, currentJob, stageLog, oosDays }, income, rlog] = await Promise.all([api('GET', '/api/vehicles/' + id), api('GET', `/api/vehicles/${id}/rental-income`), api('GET', `/api/vehicles/${id}/rental-log`)]);
  const cats = Object.entries(cost.byCategory).sort((a, b) => b[1] - a[1]);
  const maxCat = cats.length ? cats[0][1] : 0;

  $app.innerHTML = `
  <div class="page-head">
    <div><div class="muted"><a href="#/">← Fleet</a></div><h1>${esc(v.unit)} · ${esc(vname(v))} ${statusBadge(v.status, v)}</h1>
      <div class="sub">${[v.color, v.plate && 'Plate ' + v.plate, v.toll_tag && 'Toll tag ' + v.toll_tag, v.vin && 'VIN ' + v.vin].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div></div>
    <div class="actions">
      ${v.location ? `<div><label style="margin:0">Location</label><div style="margin-top:4px">${locBadge(v)}</div><div class="help">set by the car's color on the Google Sheet</div></div>` : ''}
      ${v.status !== 'retired' ? `<div><label style="margin:0">Stage ${stageSelect(v, 'style="width:auto;margin:2px 0 0"')}</label><div class="help">${sinceText(v.stage_at) === 'just now' ? 'changed just now' : 'for ' + sinceText(v.stage_at)}${v.stage_note ? ' · ' + esc(v.stage_note) : ''}</div></div>` : ''}
      <form id="mf" style="display:flex;gap:6px;align-self:flex-start"><input name="mileage" type="number" min="0" placeholder="Odometer" style="width:130px;margin:0" value="${v.current_mileage ?? ''}"><button class="small">Update mileage</button></form>
      <a class="btn" href="#/v/${v.id}/edit">Edit</a>
      ${v.status !== 'retired' && !v.sale_status ? '<button id="tosales">Move to sales fleet</button>' : ''}
    </div>
  </div>
  ${v.sale_status ? `<div class="alert amber">This car is in the <b>sales fleet</b> (${v.sale_status === 'sold' ? 'sold' : v.sale_status === 'pending' ? 'sale pending' : 'for sale'}). <a href="#/sales/${v.id}"><b>Open its sales page →</b></a></div>` : ''}

  ${currentJob ? `<div class="alert amber">Currently out on <a href="#/jobs/${currentJob.id}"><b>job ${esc(currentJob.number)}</b> — ${esc(currentJob.customer_name)}</a> (${esc(META.jobStatuses[currentJob.status])})</div>` : ''}
  ${cost.review ? `<div class="alert red"><b>Review this vehicle — it may be costing too much to keep.</b><ul>${cost.flags.map(f => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}

  ${v.status === 'retired' && v.sale_status ? '' : v.status === 'retired' ? `<div class="alert amber">Retired ${fmtDate(v.retired_date)}${v.sold_price ? ' · sold for ' + money(v.sold_price) : ''}. No reminders are sent for retired vehicles.</div>` : `
  <div class="grid three" style="margin-bottom:18px">
    ${due.map(d => `<div class="card due-card ${d.state}" style="margin:0"><div class="title">${esc(d.label)} ${badge(d.state)}</div><div class="muted" style="font-size:14px">${esc(d.detail)}</div>
      ${d.kind === 'oil' && v.last_oil_date ? `<div class="help">Last: ${fmtDate(v.last_oil_date)} at ${miles(v.last_oil_mileage)} · every ${miles(v.oil_interval_miles)} / ${v.oil_interval_days} days</div>` : ''}
      ${d.kind === 'insurance' && v.insurance_company ? `<div class="help">${esc(v.insurance_company)}${v.insurance_policy ? ' · #' + esc(v.insurance_policy) : ''}</div>` : ''}
    </div>`).join('')}
  </div>`}

  <div class="grid tiles">
    <div class="tile"><div class="label">Operating cost</div><div class="value">${money(cost.total)}</div><div class="hint">all logged expenses</div></div>
    <div class="tile"><div class="label">Last 12 months</div><div class="value">${money(cost.last12)}</div><div class="hint">${money(cost.repair12)} repairs/damage</div></div>
    <div class="tile ${cost.cpmOver ? 'red' : ''}"><div class="label">Cost per mile</div><div class="value">${cost.costPerMile === null ? '—' : money(cost.costPerMile, true)}</div><div class="hint">${miles(cost.milesDriven)} driven</div></div>
    <div class="tile"><div class="label">Per month</div><div class="value">${cost.perMonth === null ? '—' : money(cost.perMonth)}</div><div class="hint">${cost.monthsOwned ? Math.round(cost.monthsOwned) + ' months owned' : 'set purchase date'}</div></div>
    <div class="tile"><div class="label">Total cost to own</div><div class="value">${money(cost.ownership)}</div><div class="hint">purchase + expenses${v.sold_price ? ' − sale' : ''}</div></div>
    <div class="tile"><div class="label">Rental income</div><div class="value" style="color:var(--green)">${money(income.earned)}</div><div class="hint">${income.jobs.length} rental${income.jobs.length === 1 ? '' : 's'} · ${cost.ownership - income.earned <= 0 ? '<b style="color:var(--green)">paid for itself</b>' : `net cost <b>${money(cost.ownership - income.earned)}</b>`}</div></div>
  </div>
  <div class="card"><h2>Rental income <span class="muted" style="font-size:13px;font-weight:400">· what insurance companies paid for this car</span></h2>
    ${income.jobs.length ? `<div class="table-wrap"><table><tr><th>Job</th><th>Customer</th><th>Days</th><th>Rate/day</th><th>Billed</th><th>Received</th></tr>
      ${income.jobs.map(r => `<tr><td><a href="#/jobs/${r.id}">${esc(r.job_no)}</a>${r.out_now ? ' <span class="badge b-soon">out now</span>' : ''}</td><td>${esc(r.customer_name)}</td><td>${r.days ?? '—'}</td>
        <td>${r.rate ? money(r.rate, true) : '—'}</td><td>${r.billed != null ? money(r.billed, true) : '—'}</td>
        <td>${r.paid != null ? `<b>${money(r.paid, true)}</b>${r.paid_on ? ` <span class="muted">${fmtDate(r.paid_on)}</span>` : ''}` : '<span class="muted">not yet</span>'}</td></tr>`).join('')}
      <tr><th colspan="4" style="text-align:right">Totals</th><th>${money(income.billed, true)}</th><th>${money(income.received, true)}</th></tr></table></div>
      <div class="help">Income counts what was received when it's entered, otherwise days × rate. Enter days billed, rate and amount received on the Customers sheet (RENTAL columns).${income.default_rate ? ` Standard rate: ${money(income.default_rate, true)}/day.` : ' <a href="#/settings">Set a standard daily rate in Settings</a> so unpaid rentals can be estimated.'}</div>`
      : `<p class="muted" style="margin:0">No rentals recorded for this car yet. Income shows up here once it goes out on a job.</p>`}
  </div>

  ${rentalLogCard(rlog)}

  <div class="grid two">
    <div class="card">
      <h2>Log maintenance or an expense</h2>
      <form id="rf">
        <div class="row">
          <div><label>Date<input type="date" name="date" value="${META.today}" required></label></div>
          <div><label>Type<select name="category">${Object.entries(META.categories).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('')}</select></label></div>
        </div>
        <div class="row">
          <div><label>Cost ($)<input name="cost" inputmode="decimal" placeholder="0.00"></label></div>
          <div><label>Odometer<input name="mileage" type="number" min="0" placeholder="${v.current_mileage ?? ''}"></label></div>
        </div>
        <div class="row" id="due-row" style="display:none"><div><label><span id="due-label">New due date</span><input type="date" name="new_due_date"></label><div class="help">The next expiration date — reminders will reset to this.</div></div></div>
        <div class="row"><div><label>Vendor / shop<input name="vendor" placeholder="e.g. Jiffy Lube, Discount Tire"></label></div></div>
        <div class="row"><div><label>Notes<textarea name="description" placeholder="What was done"></textarea></label></div></div>
        <div class="row"><div>${receiptInput()}</div></div>
        <button class="primary">Save entry</button>
      </form>
    </div>
    <div class="card">
      <h2>Where the money goes</h2>
      ${cats.length ? cats.map(([c, amt]) => `<div class="bar-row"><div>${esc(catLabel(c))}</div><div class="bar ${(META.categories[c] || {}).routine ? '' : 'repair'}"><span style="width:${maxCat ? (amt / maxCat * 100).toFixed(1) : 0}%"></span></div><div class="r num">${money(amt)}</div></div>`).join('')
        + `<div class="help" style="margin-top:10px">Red bars are repairs, damage, tires and brakes — the costs that count toward your 12-month repair limit.</div>`
        : '<p class="muted">No expenses logged yet.</p>'}
      <h2 style="margin-top:22px">Details</h2>
      <dl class="facts">
        <dt>Acquired</dt><dd>${fmtDate(v.acquired_date)}${v.acquired_price ? ' for ' + money(v.acquired_price) : ''}${v.acquired_mileage ? ' at ' + miles(v.acquired_mileage) : ''}</dd>
        <dt>Odometer</dt><dd>${miles(v.current_mileage)}</dd>
        <dt>Fuel</dt><dd>${v.fuel_level ? `${esc(v.fuel_level === 'F' ? 'Full' : v.fuel_level === 'E' ? 'Empty' : v.fuel_level + ' tank')}${v.fuel_at ? ` <span class="muted">(as of ${fmtDate(v.fuel_at.slice(0, 10))})</span>` : ''}` : '—'}</dd>
        <dt>Insurance</dt><dd>${esc(v.insurance_company || '—')}${v.insurance_policy ? ' · #' + esc(v.insurance_policy) : ''}</dd>
        ${v.notes ? `<dt>Notes</dt><dd style="white-space:pre-wrap">${esc(v.notes)}</dd>` : ''}
      </dl>
    </div>
  </div>

  <div class="card"><h2>Service & expense history</h2>
    ${records.length ? `<div class="table-wrap"><table><tr><th>Date</th><th>Type</th><th>Notes</th><th>Vendor</th><th class="r">Odometer</th><th class="r">Cost</th><th>Receipt</th><th></th></tr>
      ${records.map(r => `<tr><td>${fmtDate(r.date)}</td><td>${esc(catLabel(r.category))}</td><td>${esc(r.description || '')}</td><td>${esc(r.vendor || '')}</td><td class="r num">${miles(r.mileage)}</td><td class="r num">${money(r.cost, true)}</td>
      <td>${receiptLinks(r.receipts) || `<label class="link small" style="cursor:pointer" title="Attach a receipt">＋ receipt<input type="file" hidden accept="image/*,application/pdf" multiple data-recattach="${r.id}"></label>`}</td>
      <td class="r"><button class="link danger small" data-del="${r.id}">Delete</button></td></tr>`).join('')}
    </table></div>` : '<p class="muted">Nothing logged yet. Use the form above to record oil changes, repairs, registration, insurance and other costs.</p>'}
  </div>
  ${await vehicleDocsCard(v)}
  <div class="card"><h2>Customer jobs with this car</h2>
    ${jobs.length ? `<div class="table-wrap"><table><tr><th>Job</th><th>Date</th><th>Customer</th><th>Status</th><th>Signed reports</th></tr>
      ${jobs.map(j => `<tr class="click" data-job="${j.id}"><td><b>${esc(j.number)}</b></td><td>${fmtDate(j.scheduled_date)}</td><td>${esc(j.customer_name)}</td><td>${jobStatusBadge(j.status)}</td><td>${j.signed_count}</td></tr>`).join('')}
    </table></div>` : '<p class="muted">This car hasn\'t been assigned to a job yet.</p>'}
  </div>
  <div class="card"><h2>Stage history</h2>
    <p class="muted" style="margin-top:-6px;font-size:13.5px">Out of service a total of <b>${oosDays < 1 ? Math.round(oosDays * 24) + ' hours' : Math.round(oosDays) + ' days'}</b>.</p>
    ${stageLog.length ? `<div class="table-wrap"><table><tr><th>When</th><th>Stage</th><th>Note</th><th>By</th></tr>
      ${stageLog.map(s => `<tr><td>${fmtStamp(s.created_at)}</td><td>${stageBadge(s.stage)}</td><td>${esc(s.note || '')}</td><td class="muted">${s.auto ? 'Automatic' : esc(s.user_name || '')}</td></tr>`).join('')}
    </table></div>` : '<p class="muted">No stage changes recorded yet.</p>'}
  </div>`;
  $app.querySelectorAll('[data-job]').forEach(tr => tr.onclick = () => location.hash = '#/jobs/' + tr.dataset.job);
  bindStageSelects(() => renderVehicle(id).catch(fail));
  bindVehicleDocs(v, () => renderVehicle(id).catch(fail));
  bindRentalLog(id, rlog, () => renderVehicle(id).catch(fail));

  const rf = document.getElementById('rf');
  const syncDue = () => {
    const c = rf.category.value, show = c === 'registration' || c === 'insurance';
    document.getElementById('due-row').style.display = show ? '' : 'none';
    document.getElementById('due-label').textContent = c === 'registration' ? 'New registration expiration' : 'New insurance expiration';
  };
  rf.category.onchange = syncDue;
  rf.onsubmit = async e => {
    e.preventDefault();
    const btn = rf.querySelector('button.primary'); btn.disabled = true;
    try {
      const data = formData(rf); delete data.receipt;
      const r = await api('POST', `/api/vehicles/${id}/records`, data);
      const n = await uploadReceiptFiles(`/api/records/${r.id}/files`, rf.receipt.files);
      toast(`Saved${n ? ` with ${n} receipt file${n > 1 ? 's' : ''}` : ''}`); renderVehicle(id);
    } catch (err) { fail(err); btn.disabled = false; }
  };
  document.getElementById('tosales')?.addEventListener('click', () => moveToSales(v, currentJob));
  document.getElementById('mf').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', `/api/vehicles/${id}/mileage`, formData(e.target)); toast('Mileage updated'); renderVehicle(id); } catch (err) { fail(err); }
  };
  $app.querySelectorAll('[data-recattach]').forEach(inp => inp.onchange = async () => {
    const n = await uploadReceiptFiles(`/api/records/${inp.dataset.recattach}/files`, inp.files); if (n) { toast('Receipt attached'); renderVehicle(id); }
  });
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this entry? This cannot be undone.')) return;
    try { await api('DELETE', '/api/records/' + b.dataset.del); toast('Deleted'); renderVehicle(id); } catch (err) { fail(err); }
  });
}

// ---------- Rental log: one line per day, the same boxes as the car's day block on the Google Sheet ----------
const RLOG_COLS = [['date_out', 'Date out', '12/2'], ['fuel_out', 'Fuel out', '1/2 TANK'], ['date_in', 'Date in', '12/9'], ['fuel_in', 'Fuel in', '3/4 TANK'],
  ['mileage', 'Mileage', '52762'], ['customer', 'Customer', 'TENA'], ['job_no', 'Job #', 'F312  ERIK']];
function rentalLogCard(rlog) {
  return `<div class="card"><h2>Rental log <span class="muted" style="font-size:13px;font-weight:400">· same as this car's day blocks on the Google Sheet's RENTAL tab — changes go both ways</span></h2>
    <form id="rlf"><div class="row" style="align-items:flex-end;flex-wrap:wrap">
      <div style="flex:0 0 150px"><label>Day<input type="date" name="day" value="${META.today}" required></label></div>
      ${RLOG_COLS.map(([k, label, ph]) => `<div style="flex:1 1 110px"><label>${esc(label)}<input name="${k}" placeholder="${esc(ph)}" autocomplete="off"></label></div>`).join('')}
      <div style="flex:0 0 auto"><button class="primary">Save day</button></div>
    </div><div class="help">Pick a day to see or change what's in that day's block. Clearing a box clears it on the sheet too. A signed rental drop-off or return fills these in by itself.</div></form>
    ${rlog.rows.length ? `<div class="table-wrap" style="margin-top:10px"><table><tr><th>Day</th>${RLOG_COLS.map(c => `<th>${esc(c[1])}</th>`).join('')}<th class="muted">Last change</th></tr>
      ${rlog.rows.map(r => `<tr class="click" data-rlday="${esc(r.day)}"><td><b>${fmtDate(r.day)}</b></td>${RLOG_COLS.map(([k]) => `<td>${esc(r[k] || '')}</td>`).join('')}<td class="muted help">${esc(r.updated_by || '')}</td></tr>`).join('')}
    </table></div>` : '<p class="muted" style="margin:10px 0 0">Nothing logged yet.</p>'}
  </div>`;
}
function bindRentalLog(id, rlog, after) {
  const f = document.getElementById('rlf');
  if (!f) return;
  const load = () => { const r = rlog.rows.find(x => x.day === f.day.value) || {}; for (const [k] of RLOG_COLS) f[k].value = r[k] || ''; };
  f.day.onchange = load; load();
  $app.querySelectorAll('[data-rlday]').forEach(tr => tr.onclick = () => { f.day.value = tr.dataset.rlday; load(); f.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  f.onsubmit = async e => {
    e.preventDefault();
    const data = { day: f.day.value }; for (const [k] of RLOG_COLS) data[k] = f[k].value;
    try { const r = await api('PUT', `/api/vehicles/${id}/rental-log`, data); toast(r.changed.length ? 'Saved — the Google Sheet updates in a few seconds' : 'Nothing changed'); after(); } catch (err) { fail(err); }
  };
}

// ---------- add / edit vehicle ----------
async function renderVehicleForm(id) {
  const v = id ? (await api('GET', '/api/vehicles/' + id)).vehicle : {};
  const s = id ? null : await api('GET', '/api/settings');
  const f = (name, label, attrs = '', help = '') =>
    `<div><label>${label}<input name="${name}" value="${esc(v[name] ?? '')}" ${attrs}></label>${help ? `<div class="help">${help}</div>` : ''}</div>`;

  $app.innerHTML = `
  <div class="page-head"><div><div class="muted"><a href="${id ? '#/v/' + id : '#/'}">← Back</a></div><h1>${id ? 'Edit ' + esc(v.unit) : 'Add a rental car'}</h1></div></div>
  <form id="vf" class="card">
    <fieldset><legend>Vehicle</legend>
      <div class="row">${f('unit', 'Unit # *', 'required placeholder="e.g. R-12"')}${f('year', 'Year', 'type="number" min="1980" max="2100"')}${f('make', 'Make', 'placeholder="Toyota"')}${f('model', 'Model', 'placeholder="Camry"')}</div>
      <div class="row">${f('color', 'Color')}${f('plate', 'License plate')}${f('toll_tag', 'Toll tag')}${f('vin', 'VIN')}
        ${v.sale_status ? `<input type="hidden" name="status" value="retired"><div><label>Status</label><div class="help" style="margin-top:8px">In the sales fleet — manage it on its <a href="#/sales/${v.id}">sales page</a></div></div>` : ''}<div ${v.sale_status ? 'hidden' : ''}><label>Status<select ${v.sale_status ? '' : 'name="status"'}>${[['active', 'In the fleet'], ['retired', 'Retired / sold']].map(([k, l]) => `<option value="${k}" ${v.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          ${id ? '<div class="help">Change the stage (Detailed, Dirty, OOS…) from the car\'s page or the fleet list.</div>' : ''}</div>
        <div><label>Location<select name="location"><option value="">—</option>${Object.entries(LOCATIONS).map(([k, l]) => `<option value="${k}" ${v.location === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
        ${id ? '' : `<div><label>Stage right now<select name="stage">${STAGE_ORDER.map(s => `<option value="${s}">${esc(stageLabel(s))}</option>`).join('')}</select></label></div>`}</div>
    </fieldset>
    <fieldset><legend>Purchase & mileage</legend>
      <div class="row">${f('acquired_date', 'Date acquired', 'type="date"')}${f('acquired_price', 'Purchase price ($)', 'inputmode="decimal"')}
        ${f('acquired_mileage', 'Odometer when acquired', 'type="number" min="0"', 'Used to work out miles driven and cost per mile.')}${f('current_mileage', 'Current odometer', 'type="number" min="0"')}</div>
    </fieldset>
    <fieldset><legend>Oil change schedule</legend>
      <div class="row">${f('oil_interval_miles', 'Every (miles)', `type="number" min="0" placeholder="${s ? s.default_oil_miles : ''}"`)}${f('oil_interval_days', 'Or every (days)', `type="number" min="0" placeholder="${s ? s.default_oil_days : ''}"`, 'Whichever comes first.')}
        ${f('last_oil_date', 'Last oil change date', 'type="date"')}${f('last_oil_mileage', 'Last oil change odometer', 'type="number" min="0"')}</div>
      <div class="row">${f('oil_next_date', 'Next service due (sticker date)', 'type="date"', 'From the oil change sticker. Cleared automatically when the next oil change is logged.')}${f('oil_next_mileage', 'Next service due (sticker miles)', 'type="number" min="0"')}
        <div><label>Fuel level<select name="fuel_level"><option value="">—</option>${META.agreement.FUEL_LEVELS.map(x => `<option ${v.fuel_level === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div></div>
    </fieldset>
    <fieldset><legend>Registration & insurance</legend>
      <div class="row">${f('registration_due', 'Registration expires', 'type="date"')}${f('insurance_due', 'Insurance expires', 'type="date"')}${f('insurance_company', 'Insurance company')}${f('insurance_policy', 'Policy #')}</div>
    </fieldset>
    <fieldset id="retire-fs"><legend>Retired / sold</legend>
      <div class="row">${f('retired_date', 'Date retired', 'type="date"')}${f('sold_price', 'Sold for ($)', 'inputmode="decimal"')}</div>
    </fieldset>
    <fieldset><legend>Notes</legend><textarea name="notes">${esc(v.notes ?? '')}</textarea></fieldset>
    <div class="actions"><button class="primary">${id ? 'Save changes' : 'Add vehicle'}</button>
      ${id ? '<button type="button" id="delv" class="danger" style="margin-left:auto">Delete vehicle</button>' : ''}</div>
  </form>`;

  const vf = document.getElementById('vf');
  DCVin.attach(vf.vin, { fields: { year: 'year', make: 'make', model: 'model' } });
  const syncRetire = () => document.getElementById('retire-fs').style.display = vf.status.value === 'retired' ? '' : 'none';
  vf.status.onchange = syncRetire; syncRetire();
  vf.onsubmit = async e => {
    e.preventDefault();
    try {
      if (id) { await api('PUT', '/api/vehicles/' + id, formData(vf)); toast('Saved'); location.hash = '#/v/' + id; }
      else { const r = await api('POST', '/api/vehicles', formData(vf)); toast('Vehicle added'); location.hash = '#/v/' + r.id; }
    } catch (err) { fail(err); }
  };
  if (id) document.getElementById('delv').onclick = async () => {
    if (!confirm(`Permanently delete ${v.unit} and its entire service history? This cannot be undone.\n\nTip: set the status to "Retired / sold" instead to keep the history.`)) return;
    try { await api('DELETE', '/api/vehicles/' + id); toast('Vehicle deleted'); location.hash = '#/'; } catch (err) { fail(err); }
  };
}

// ---------- settings ----------
async function renderSettings() {
  const s = await api('GET', '/api/settings');
  // the standard sign-up form wording, shown as the placeholder under Company profile
  const BRAND_DEFAULTS = await api('GET', '/api/brand').then(p => ({ auth: s.authorization_text ? '' : p.authText, dtp: s.dtp_text ? '' : p.dtpText })).catch(() => ({ auth: '', dtp: '' }));
  const f = (name, label, attrs = '', help = '') =>
    `<div><label>${label}<input name="${name}" value="${esc(s[name] ?? '')}" ${attrs}></label>${help ? `<div class="help">${help}</div>` : ''}</div>`;
  const prov = META.emailProvider;
  const integ = await integrationsSettings();
  const dm = await api('GET', '/api/dealer-mail/status').catch(() => null);
  $app.innerHTML = `
  <div class="page-head"><div><h1>Settings</h1><div class="sub">Who gets reminders, when, and when a car costs too much to keep.</div></div>
    <div class="actions"><a class="btn" href="/api/export/records.csv">Download all records (CSV)</a></div></div>
  ${META.storage === 'local' ? `<div class="alert amber"><b>Photo storage:</b> Supabase isn't connected, so inspection photos and PDFs are being saved on the server's disk. Set <code>SUPABASE_URL</code> and <code>SUPABASE_SERVICE_KEY</code> in Railway to store them in Supabase.</div>`
    : `<p class="muted">Inspection photos and PDFs are stored in Supabase.</p>`}
  ${integ}
  <form id="sf">
    <div class="card" id="company-profile"><h2>Company profile</h2>
      <p class="muted">Your company's name and details as customers see them: on the console, sign-up forms, PDFs, scouting letters and emails.</p>
      <div class="row" style="align-items:center">
        <div><img id="cp-logo" src="/api/brand/logo?t=${Date.now()}" alt="Logo" style="max-height:64px;max-width:260px;background:#fff;border:1px solid var(--line,#ddd);border-radius:6px;padding:6px"></div>
        <div><label>Logo<input type="file" id="cp-logo-file" accept="image/png,image/jpeg"></label><div class="help">A PNG or JPG, ideally wide (about 3 times wider than tall) on a white or clear background. ${s.company_logo_key ? '<a href="#" id="cp-logo-del">Remove the logo</a>' : 'Until you add one, the standard Roof Center logo is used.'}</div></div>
      </div>
      <div class="row">${f('company_name', 'Company name', 'placeholder="e.g. Acme Roofing"')}${f('company_legal_name', 'Legal name', 'placeholder="e.g. Acme Roofing LLC"', 'On contracts. Blank = company name.')}</div>
      <div class="row">${f('company_phone', 'Phone', 'type="tel"')}${f('company_email', 'Email', 'type="email"')}${f('company_website', 'Website', 'placeholder="www.acmeroofing.com"')}</div>
      <div class="row">${f('company_license', 'Contractor license #')}${f('company_tax_id', 'Tax ID (EIN)', '', 'Printed on the direction to pay.')}${f('company_tagline', 'Tagline', 'placeholder="Roofing · Gutters · Storm Restoration"', 'Under the logo on forms.')}</div>
      <div class="row">
        <div><label>Office address<textarea name="company_address" rows="3" placeholder="123 Main St&#10;Dallas, TX 75201">${esc(s.company_address || '')}</textarea></label><div class="help">One line per line, as it goes on an envelope.</div></div>
        <div><label>Mail insurance checks to<textarea name="payment_mail_to" rows="3" placeholder="Blank = your legal name and office address">${esc(s.payment_mail_to || '')}</textarea></label><div class="help">The address on the direction to pay.</div></div>
      </div>
      <details style="margin-top:8px"><summary><b>Sign-up form wording</b> <span class="muted">— the homeowner's authorization and direction to pay</span></summary>
        <p class="help">Have your attorney check this wording for your state. Leave a box blank to use the standard wording shown in grey.</p>
        <label>Authorization<textarea name="authorization_text" rows="4" placeholder="${esc(BRAND_DEFAULTS.auth)}">${esc(s.authorization_text || '')}</textarea></label>
        <label>Direction to pay<textarea name="dtp_text" rows="3" placeholder="${esc(BRAND_DEFAULTS.dtp)}">${esc(s.dtp_text || '')}</textarea></label>
      </details>
      <div style="margin-top:10px"><button class="primary">Save</button></div>
    </div>
    <div class="card"><h2>Reminder emails</h2>
      ${prov === 'console' ? `<div class="alert amber">Email sending isn't set up on the server yet, so reminders are written to the server log instead of emailed. See the README ("Email setup") — it takes about 5 minutes with a free Resend account.</div>` : `<p class="muted">Sending through <b>${esc(prov)}</b>.</p>`}
      <div class="row">${f('manager_emails', 'Fleet manager email(s)', 'placeholder="fleet@dentcenter.com, owner@dentcenter.com"', 'Separate multiple addresses with commas.')}</div>
      <div class="row">${f('oil_lead_days', 'Oil change: warn days ahead', 'type="number" min="0"')}${f('oil_lead_miles', 'Oil change: warn miles ahead', 'type="number" min="0"')}
        ${f('doc_lead_days', 'Registration & insurance: warn days ahead', 'type="number" min="0"')}${f('overdue_repeat_days', 'Repeat overdue reminders every (days)', 'type="number" min="1"')}</div>
      <div class="actions"><button type="button" id="test">Send test email</button><button type="button" id="run">Check for reminders now</button></div>
      <div class="help" style="margin-top:8px">The server checks automatically every hour. Each item is emailed once when it comes due, once when it goes overdue, then on the repeat schedule until it's logged.</div>
    </div>
    <div class="card"><h2>When to get rid of a car</h2>
      <p class="muted" style="margin-top:0">A vehicle is flagged "Review" when it crosses any of these.</p>
      <div class="row">${f('cpm_limit', 'Max cost per mile ($)', 'inputmode="decimal"', 'Lifetime expenses ÷ miles driven. Checked after 1,000 miles.')}
        ${f('repair_12mo_limit', 'Max repairs/damage in 12 months ($)', 'inputmode="decimal"', 'Repairs, damage, tires and brakes.')}
        ${f('max_mileage', 'Max odometer (miles)', 'type="number" min="0"')}</div>
    </div>
    <div class="card"><h2>Parts &amp; body shop forms</h2>
      <p class="muted" style="margin-top:0">When someone sends a parts order or body shop request from a job, it's saved to the job, posted in the job chat, and emailed here. Separate several addresses with commas.</p>
      <div class="row">${f('parts_email', 'Send parts orders to', 'type="text" placeholder="parts@thedentcenter.com"', 'Parts orders come here only when they can\'t go straight to a dealer (below).')}${f('bodyshop_email', 'Send body shop requests to', 'type="text" placeholder="bodyshop@thedentcenter.com"')}</div>
    </div>
    ${dm ? `<div class="card" id="dm-card"><h2>Parts orders to dealers</h2>
      ${dm.configured ? `<p class="muted" style="margin-top:0">Sent from <b>${esc(dm.mailbox)}</b>. Dealer replies are read from its inbox every 2 minutes and put on the order and in the job chat${dm.last_check ? ` (last checked ${fmtStamp(dm.last_check)})` : ''}.</p>
        ${dm.last_error ? `<div class="alert amber">Couldn't read the inbox: ${esc(dm.last_error)}</div>` : ''}`
        : `<div class="alert amber">The service@ mailbox isn't connected. An admin adds <code>MAILBOX_USER</code> (service@dentcenterphoenix.com) and <code>MAILBOX_PASS</code> (its password) in Railway. Hostinger's servers are used by default.</div>`}
      <div class="row"><div><label>When a tech sends a parts order<select name="parts_dealer_mode">
        <option value="auto" ${s.parts_dealer_mode !== 'review' && s.parts_dealer_mode !== 'off' ? 'selected' : ''}>Email it straight to the dealer for that make</option>
        <option value="review" ${s.parts_dealer_mode === 'review' ? 'selected' : ''}>Send it to the office first — someone clicks "Send to dealer"</option>
        <option value="off" ${s.parts_dealer_mode === 'off' ? 'selected' : ''}>Off — only email the office, like before</option></select></label>
        <div class="help">An order also goes to the office instead when the VIN doesn't check out or no dealer is set up for the make.</div></div></div>
      <div class="help" style="margin-bottom:8px"><b>Dealers</b> (<a href="#/vendors">edit in Vendors</a>): ${dm.dealers.length ? dm.dealers.map(v => `${esc(v.name)} ${v.ready ? '✓' : '<span style="color:#9a6700">(needs ' + [!v.makes && 'makes', !v.email && 'email'].filter(Boolean).join(' & ') + ')</span>'}`).join(' · ') : 'none yet — add each dealership as a Parts supplier with its makes and parts counter email.'}</div>
      ${dm.configured ? `<div class="actions"><input id="dm-to" type="email" placeholder="Send a test to…" style="max-width:240px;margin:0"><button type="button" id="dm-test">Send test</button><button type="button" id="dm-check">Check for replies now</button></div>` : ''}
    </div>` : ''}
    <div class="card"><h2>Rental billing</h2>
      <div class="row">${f('rental_daily_rate', 'Standard daily rental rate ($)', 'inputmode="decimal" placeholder="e.g. 40"', 'What insurance companies usually pay per rental day. Used to estimate rental income for each car until the actual payment is entered.')}
        ${f('fuel_service_fee', 'Refueling service fee ($)', 'inputmode="decimal" placeholder="e.g. 25"', 'Printed in the rental agreement\'s fuel clause the renter initials: if the car comes back with less fuel, they pay for the fuel plus this fee. Leave blank to just say “a refueling service fee”.')}</div>
    </div>
    <div class="card"><h2>Valet phone notifications</h2>
      <p class="muted" style="margin-top:0">Valets get a phone alert when a pickup is assigned, moved or canceled, when someone messages them, and a reminder before each pickup window. Each valet turns notifications on once from the valet app (iPhone: add it to the Home Screen first).</p>
      <div class="row">${f('pickup_reminder_minutes', 'Remind the valet this many minutes before a pickup window', 'type="number" min="0" step="5"', '0 turns the reminder off.')}</div>
    </div>
    <div class="card"><h2>Car status &amp; paperwork status</h2>
      <p class="help" style="margin-top:0">${s.status_split_done === '1' ? '✓ CURRENT TASK STATUS has been split into CAR STATUS and PAPERWORK STATUS.' : 'Split CURRENT TASK STATUS into CAR STATUS (where the car is) and PAPERWORK STATUS (insurance paperwork and accounting). You see every job before and after, then apply it.'}</p>
      <a class="btn" href="#/status-split">${s.status_split_done === '1' ? 'View or undo the split' : 'Split task status…'}</a>
    </div>
    <div class="card"><h2>Finish photos &amp; final authorization</h2>
      <div class="row">
        <div><label>Require the tech's finish photos<select name="finish_photos_required">
          <option value="1" ${s.finish_photos_required !== '0' ? 'selected' : ''}>On — a car can't be marked done, ready to deliver, delivered or gone until they're in</option>
          <option value="0" ${s.finish_photos_required === '0' ? 'selected' : ''}>Off — dates and statuses can be filled in without them</option></select></label>
          <div class="help">Turn off while catching up on dates or before the team is trained. You can still waive them for one car on its job page.</div></div>
        <div><label>Email the final repair authorization when a car is delivered<select name="final_auth_auto">
          <option value="1" ${s.final_auth_auto === '1' ? 'selected' : ''}>On — automatically, when GONE or DELIVERED is filled in</option>
          <option value="0" ${s.final_auth_auto !== '1' ? 'selected' : ''}>Off — only when someone clicks "Send final authorization" on the job</option></select></label>
          <div class="help">Stamps the AMOUNT APPROVED on the signed authorization, saves it to the job (DIRECTION TO PAY folder) and emails the customer. Keep this off while back-filling delivered dates, or customers get emailed.</div></div>
      </div>
    </div>
    <div class="card"><h2>Condition report sign-off statement</h2>
      <p class="muted" style="margin-top:0">The customer and valet agree to this when they sign a drop-off or pickup report. It's printed on every PDF. Have your attorney review the wording.</p>
      <textarea name="signoff_text" style="min-height:90px">${esc(s.signoff_text)}</textarea>
    </div>
    <div class="card"><h2>Defaults for new vehicles</h2>
      <div class="row">${f('default_oil_miles', 'Oil change every (miles)', 'type="number" min="0"')}${f('default_oil_days', 'Oil change every (days)', 'type="number" min="0"')}</div>
    </div>
    <button class="primary">Save settings</button>
  </form>`;
  bindIntegrations();
  const sf = document.getElementById('sf');
  sf.onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/settings', formData(sf)); toast('Settings saved'); } catch (err) { fail(err); } };
  // Company logo: upload / remove (src/brand.js)
  document.getElementById('cp-logo-file').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 5e6) return toast('That picture is too big — keep it under 5 MB.', true);
    try {
      const r = await fetch('/api/brand/logo', { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Upload failed');
      toast('Logo saved'); const t = Date.now();
      document.getElementById('cp-logo').src = '/api/brand/logo?t=' + t;
      const hb = document.querySelector('header .brand img'); if (hb) hb.src = '/api/brand/logo?t=' + t;
    } catch (err) { fail(err); }
  };
  const del = document.getElementById('cp-logo-del');
  if (del) del.onclick = async e => { e.preventDefault(); try { await api('DELETE', '/api/brand/logo'); toast('Logo removed'); renderSettings(); } catch (err) { fail(err); } };
  const saveThen = async (path) => { try { await api('PUT', '/api/settings', formData(sf)); const r = await api('POST', path); toast(r.message); } catch (err) { fail(err); } };
  document.getElementById('test').onclick = () => saveThen('/api/reminders/test');
  document.getElementById('run').onclick = () => saveThen('/api/reminders/run');
  const dmt = document.getElementById('dm-test'); if (dmt) dmt.onclick = async () => { try { await api('POST', '/api/dealer-mail/test', { to: document.getElementById('dm-to').value }); toast('Test sent'); } catch (err) { fail(err); } };
  const dmc = document.getElementById('dm-check'); if (dmc) dmc.onclick = async () => { try { const r = await api('POST', '/api/dealer-mail/check'); toast(r.error ? 'Error: ' + r.error : `Checked ${r.checked || 0} new email${r.checked === 1 ? '' : 's'}, ${r.matched || 0} dealer repl${r.matched === 1 ? 'y' : 'ies'}`); } catch (err) { fail(err); } };
  sampleCard().then(e2eCard).catch(fail);
}
// Site health check: the nightly GitHub click test (e2e/crawl.js) and a button to run it now
async function e2eCard() {
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'e2e-card';
  $app.appendChild(card);
  let timer;
  const paint = async () => {
    if (!document.body.contains(card)) return clearTimeout(timer);
    const d = await api('GET', '/api/admin/e2e');
    const runBadge = r => r.status !== 'completed' ? `<span class="badge b-soon">${r.status === 'queued' ? 'Queued' : 'Running…'}</span>`
      : r.conclusion === 'success' ? '<span class="badge b-ok">Passed</span>'
      : r.conclusion === 'cancelled' ? '<span class="badge b-missing">Canceled</span>' : '<span class="badge b-overdue">Failed</span>';
    const busy = d.runs.some(r => r.status !== 'completed');
    card.innerHTML = `<h2>Site health check (E2E tests)</h2>
      <p class="muted" style="margin-top:0">Every night at 2:17 AM a robot opens every page of the console, the valet app and the canvassing app and clicks every button, looking for buttons that can't be clicked, JavaScript errors and server errors. It runs on GitHub against a fresh test copy with sample data, so it never touches real customers. Delete and log-out buttons are skipped.</p>
      ${!d.configured ? `<div class="alert amber">To start the test from here and see results, set <code>GITHUB_TOKEN</code> in Railway: a fine-grained GitHub token for <b>${esc(d.repo)}</b> with <b>Actions: Read and write</b>. The nightly run works without it — see results on <a href="${esc(d.actionsUrl)}" target="_blank" rel="noopener">GitHub</a>.</div>` : ''}
      ${d.error ? `<div class="alert amber">${esc(d.error)}</div>` : ''}
      ${d.runs.length ? `<div class="table-wrap"><table><tr><th>Result</th><th>Started</th><th>How</th><th></th></tr>
        ${d.runs.map(r => `<tr><td>${runBadge(r)}</td><td>${esc(fmtStamp(r.started))}</td><td class="muted">${r.event === 'schedule' ? 'Nightly' : r.event === 'workflow_dispatch' ? 'Started by hand' : esc(r.event)}</td>
          <td><a href="${esc(r.url)}" target="_blank" rel="noopener">Details</a></td></tr>`).join('')}</table></div>`
        : d.configured ? '<p class="muted">No runs yet.</p>' : ''}
      <div class="actions" style="margin-top:10px">
        <button id="e2e-run" class="primary" data-e2e-skip ${!d.configured || busy ? 'disabled' : ''}>${busy ? 'Test running…' : '▶ Run tests now'}</button>
        <a class="btn" href="${esc(d.actionsUrl)}" target="_blank" rel="noopener">Open on GitHub</a></div>`;
    card.querySelector('#e2e-run').onclick = async e => {
      e.target.disabled = true;
      try { const r = await api('POST', '/api/admin/e2e/run'); toast(r.message); setTimeout(() => paint().catch(fail), 4000); }
      catch (err) { fail(err); e.target.disabled = false; }
    };
    clearTimeout(timer);
    if (busy) timer = setTimeout(() => paint().catch(() => {}), 30000);
  };
  await paint();
}
async function sampleCard() {
  const { loaded } = await api('GET', '/api/sample');
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `<h2>Sample data</h2>
    <p class="muted" style="margin-top:0">${loaded
      ? 'A made-up roofing business is loaded so you can see how the console looks when it is busy. Remove it before entering real customers — only the sample rows are deleted, never anything entered by hand.'
      : 'Fill the console with a made-up roofing business: about 100 jobs at every stage (inspections this week, claims with the insurance company, builds, depreciation to collect), a storm area with door knocks on the canvassing map, sales reps, crews, suppliers, checks and a few chats. It all comes out again with one click.'}</p>
    <button id="smp" class="${loaded ? 'danger' : 'primary'}">${loaded ? 'Remove sample data' : 'Load sample data'}</button>`;
  $app.appendChild(card);
  card.querySelector('#smp').onclick = async e => {
    if (loaded && !confirm('Remove all the sample jobs, door knocks, people and messages? Anything you entered yourself stays.')) return;
    e.target.disabled = true;
    try {
      if (loaded) { const r = await api('DELETE', '/api/sample'); toast(`Sample data removed (${r.removed} rows)`); }
      else { const r = await api('POST', '/api/sample'); toast(`Loaded ${r.jobs} sample jobs (${r.firstJob}–${r.lastJob}), ${r.doors} door knocks and ${r.people} people`); }
      META = await api('GET', '/api/meta').catch(() => META);
      route();
    } catch (err) { fail(err); e.target.disabled = false; }
  };
}

// ---------- jobs ----------
async function renderJobs() {
  const status = jobFilter === 'open' || jobFilter === 'all' ? jobFilter : jobFilter;
  const list = await api('GET', '/api/jobs?status=' + status);
  const t = META.today;
  $app.innerHTML = `
  <div class="page-head"><div><h1>Jobs</h1><div class="sub">Customer pickups, rental drop-offs and signed condition reports</div></div>
    <div class="actions"><a class="btn primary" href="#/jobs/new">+ New job</a></div></div>
  <div class="card">
    <div class="toolbar">
      <input id="jsearch" placeholder="Search customer, phone, plate, claim #…" value="${esc(jobSearch)}" style="flex:1;max-width:340px">
      <div class="seg" id="jseg">${[['open', 'Open'], ['completed', 'Completed'], ['canceled', 'Canceled'], ['all', 'All']].map(([k, l]) => `<button data-f="${k}" class="${jobFilter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
    <div class="table-wrap" id="jtable"></div>
  </div>`;
  const draw = () => {
    const q = jobSearch.toLowerCase();
    const rows = list.filter(j => !q || [j.number, j.customer_name, j.customer_phone, j.customer_email, j.cust_plate, j.claim_number, j.address, j.rental_unit, j.valet_name].join(' ').toLowerCase().includes(q));
    document.getElementById('jtable').innerHTML = rows.length ? `<table>
      <tr><th>Job</th><th>When</th><th>Customer</th><th>Customer car</th><th>Rental</th><th>Valet</th><th>Status</th><th>Reports</th></tr>
      ${rows.map(j => {
        const signed = j.inspections.filter(i => i.status === 'signed').length;
        const late = j.status === 'scheduled' && j.scheduled_date && j.scheduled_date < t;
        return `<tr class="click" data-id="${j.id}"><td><b>${esc(j.number)}</b></td>
        <td>${j.scheduled_date ? (j.scheduled_date === t ? '<b>Today</b>' : fmtDate(j.scheduled_date)) : '—'} <span class="muted">${esc(j.pickup_window || fmtTime(j.scheduled_time))}</span>${late ? ' ' + badge('overdue', 'Late') : ''}</td>
        <td>${esc(j.customer_name)}<div class="muted" style="font-size:13px">${esc(j.customer_phone || '')}</div></td>
        <td>${esc(custCar(j))}</td><td>${esc(j.rental_unit || '—')}</td>
        <td>${j.valet_name ? esc(j.valet_name) : badge('soon', 'Unassigned')}</td><td>${jobStatusBadge(j.status)}</td>
        <td>${signed ? `${signed} signed` : '<span class="muted">—</span>'}</td></tr>`;
      }).join('')}</table>`
      : `<div class="empty">${list.length ? 'No jobs match.' : 'No jobs here. <a href="#/jobs/new">Create a job</a>.'}</div>`;
    $app.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => location.hash = '#/jobs/' + tr.dataset.id);
  };
  draw();
  document.getElementById('jsearch').oninput = e => { jobSearch = e.target.value; draw(); };
  document.getElementById('jseg').onclick = e => { if (e.target.dataset.f) { jobFilter = e.target.dataset.f; renderJobs().catch(fail); } };
}

async function renderJobForm(id) {
  const [j, users] = await Promise.all([
    id ? api('GET', '/api/jobs/' + id) : Promise.resolve({ status: 'scheduled', job_type: 'INSURANCE' }),
    api('GET', '/api/users'),
  ]);
  const L = META.lists || {};
  const f = (name, label, attrs = '') => `<div><label>${label}<input name="${name}" value="${esc(j[name] ?? '')}" ${attrs}></label></div>`;
  // a dropdown of the company's list (Settings → Lists), keeping a value that's no longer on it
  const sel = (name, label, opts = []) => `<div><label>${label}<select name="${name}"><option value=""></option>${[...new Set([...(j[name] ? [j[name]] : []), ...opts])]
    .map(o => `<option ${o === j[name] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label></div>`;
  // free typing with suggestions from the list
  const dl = (name, label, opts = []) => `<div><label>${label}<input name="${name}" value="${esc(j[name] ?? '')}" list="dl-${name}" autocomplete="off"></label><datalist id="dl-${name}">${opts.map(o => `<option value="${esc(o)}">`).join('')}</datalist></div>`;
  const valets = users.filter(u => u.active && ['rep', 'admin', 'office', 'valet'].includes(u.role)).sort((a, b) => (a.role === 'rep' ? 0 : 1) - (b.role === 'rep' ? 0 : 1));
  $app.innerHTML = `
  <div class="page-head"><div><div class="muted"><a href="${id ? '#/jobs/' + id : '#/jobs'}">← Back</a></div><h1>${id ? 'Edit job ' + esc(j.number) : 'New job'}</h1></div></div>
  <form id="jf" class="card">
    <fieldset><legend>Customer</legend>
      <div class="row">${f('first_name', 'First name *', 'required')}${f('last_name', 'Last name')}${f('job_no', 'Job number', `placeholder="${id ? '' : 'Next number automatically'}"`)}${sel('job_type', 'Job type', L.job_type)}</div>
      <div class="row">${f('customer_phone', 'Phone', 'type="tel"')}${f('customer_email', 'Email', 'type="email" placeholder="Signed forms are emailed here"')}${dl('salesperson', 'Sales rep', L.salesperson)}</div>
      <div class="row">${f('address', 'Property address')}${f('city', 'City')}<div style="max-width:80px">${f('st', 'ST', 'maxlength="2"')}</div><div style="max-width:110px">${f('zip', 'Zip')}</div></div>
    </fieldset>
    <fieldset><legend>The roof</legend>
      <div class="row">${dl('roof_type', 'Roof type', L.roof_type)}${sel('roof_layers', 'Layers', L.roof_layers)}${dl('roof_pitch', 'Pitch', L.roof_pitch)}${f('roof_squares', 'Squares', 'inputmode="decimal" placeholder="e.g. 32.5"')}</div>
      <div class="row">${sel('stories', 'Stories', L.stories)}${dl('gutters', 'Gutters', L.gutters)}${f('roof_extras', 'Extras', 'placeholder="Skylights, solar, chimney, satellite dish…"')}</div>
    </fieldset>
    <fieldset><legend>Insurance claim</legend>
      <div class="row">${dl('insurance', 'Insurance company', META.insurers)}${f('claim_number', 'Claim #')}${f('policy_no', 'Policy #')}${f('dol', 'Date of loss', 'type="date"')}</div>
      <div class="row">${dl('deductible', 'Deductible', L.deductible)}${f('mortgage_company', 'Mortgage company')}${f('loan_no', 'Loan #')}</div>
      <div class="help">Leave this blank for retail (cash) and repair jobs.</div>
    </fieldset>
    <fieldset><legend>Appointment</legend>
      <div class="row">
        <div><label>Inspector / rep going out<select name="valet_id"><option value="">— Not assigned yet —</option>
          ${valets.map(u => `<option value="${u.id}" ${u.id === j.valet_id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label></div>
        ${f('scheduled_date', 'Date', 'type="date"')}
        <div><label>Time window<select name="pickup_window"><option value="">— None / exact time —</option>
          ${[...new Set([...(j.pickup_window ? [j.pickup_window] : []), ...META.pickupWindows])].map(w => `<option ${w === j.pickup_window ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select></label></div>
        <div style="max-width:140px">${f('scheduled_time', 'Exact time', 'type="time"')}<div class="help">Only if no window</div></div>
      </div>
      ${id ? `<div class="row"><div><label>Status<select name="status">${Object.entries(META.jobStatuses).map(([k, l]) => `<option value="${k}" ${j.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div></div>` : ''}
    </fieldset>
    <fieldset><legend>Notes</legend><textarea name="notes" placeholder="Gate code, dogs, best time to call, what the homeowner told you…">${esc(j.notes ?? '')}</textarea></fieldset>
    <div class="actions"><button class="primary">${id ? 'Save changes' : 'Create job'}</button>
      ${id && ME.role === 'admin' ? '<button type="button" id="delj" class="danger" style="margin-left:auto">Delete job</button>' : ''}</div>
  </form>`;
  const jf = document.getElementById('jf');
  jf.onsubmit = async e => {
    e.preventDefault();
    const data = formData(jf);
    try {
      if (id) { await api('PUT', '/api/jobs/' + id, data); toast('Saved'); location.hash = '#/jobs/' + id; }
      else { const r = await api('POST', '/api/jobs', data); toast('Job created'); location.hash = '#/jobs/' + r.id; }
    } catch (err) { fail(err); }
  };
  if (id && ME.role === 'admin') document.getElementById('delj').onclick = async () => {
    if (!confirm(`Permanently delete job ${j.number}, including all signed reports and photos? This cannot be undone.\n\nTip: set the status to Canceled instead to keep the records.`)) return;
    try { await api('DELETE', '/api/jobs/' + id); toast('Job deleted'); location.hash = '#/jobs'; } catch (err) { fail(err); }
  };
}

async function renderJob(id) {
  const j = await api('GET', '/api/jobs/' + id);
  const mapUrl = j.address ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(j.address) : null;
  const cards = Object.entries(META.inspectionTypes).map(([type, def]) => {
    const list = j.inspections.filter(i => i.type === type);
    const signed = list.filter(i => i.status === 'signed'), draft = list.find(i => i.status === 'draft');
    return `<div class="card due-card ${signed.length ? 'ok' : draft ? 'soon' : ''}" style="margin:0">
      <div class="title">${def.step}. ${esc(def.label)} ${signed.length ? badge('ok', 'Signed') : draft ? badge('soon', 'In progress') : badge('missing', 'Not started')}</div>
      <div class="help" style="margin-bottom:8px">${esc(def.hint)}</div>
      ${signed.map(i => `<div style="font-size:14px;margin-bottom:6px">Signed ${fmtStamp(i.signed_at)} by ${esc(i.customer_signer)} &amp; ${esc(i.valet_name)} · ${i.photo_count} photos${i.damage_count ? `, <b style="color:var(--red)">${i.damage_count} damage</b>` : ''}
        <div class="actions" style="margin-top:6px"><a class="btn small" href="#/inspection/${i.id}">View photos</a><a class="btn small" href="/api/inspections/${i.id}/pdf" target="_blank">PDF</a></div></div>`).join('')}
      ${draft ? `<div class="muted" style="font-size:14px">${draft.photo_count} photo(s) taken so far by ${esc(draft.valet_name || 'valet')}</div>` : ''}
    </div>`;
  }).join('');
  $app.innerHTML = `
  <div class="page-head">
    <div><div class="muted"><a href="#/jobs">← Customers</a></div><h1>${esc(j.number)} · ${esc(j.customer_name)} ${jobStatusBadge(j.status)}</h1>
      <div class="sub">${j.scheduled_date ? 'Appointment ' + fmtDate(j.scheduled_date) + ' · ' + esc(j.pickup_window || fmtTime(j.scheduled_time)) + ` <a href="#/calendar" onclick="CAL.anchor='${j.scheduled_date}'">(calendar)</a>` : 'Not scheduled'}${j.valet_name ? ' · Inspector: ' + esc(j.valet_name) : ' · No one assigned'}</div></div>
    <div class="actions"><a class="btn" href="#/jobs/${j.id}/edit">Edit job</a></div>
  </div>
  <div class="grid three" style="margin-bottom:18px">
    <div class="card" style="margin:0"><h2>Customer</h2><dl class="facts">
      <dt>Name</dt><dd>${esc(j.customer_name)}</dd>
      <dt>Phone</dt><dd>${j.customer_phone ? `<a href="tel:${esc(j.customer_phone)}">${esc(j.customer_phone)}</a>` : '—'}</dd>
      <dt>Email</dt><dd>${esc(j.customer_email || '—')}</dd>
      <dt>Address</dt><dd>${mapUrl ? `<a href="${mapUrl}" target="_blank">${esc(j.address)}</a>` : '—'}</dd>
      <dt>Claim #</dt><dd>${esc(j.claim_number || '—')}</dd></dl></div>
    <div class="card" style="margin:0"><h2>The roof</h2><dl class="facts">
      <dt>Job type</dt><dd>${esc(j.job_type || '—')}</dd>
      <dt>Roof</dt><dd>${esc([j.roof_type, j.roof_layers && j.roof_layers + ' layer' + (j.roof_layers === '1' ? '' : 's'), j.roof_pitch].filter(Boolean).join(' · ') || '—')}</dd>
      <dt>Size</dt><dd>${esc([j.roof_squares && j.roof_squares + ' squares', j.stories && j.stories + ' story'].filter(Boolean).join(' · ') || '—')}</dd>
      <dt>Gutters</dt><dd>${esc(j.gutters || '—')}</dd>
      ${j.roof_extras ? `<dt>Extras</dt><dd>${esc(j.roof_extras)}</dd>` : ''}</dl></div>
    <div class="card" style="margin:0"><h2>Insurance claim</h2><dl class="facts">
      <dt>Insurance</dt><dd>${esc(j.insurance || '—')}${j.dol ? ` <span class="muted">· loss ${fmtDate(j.dol)}</span>` : ''}</dd>
      <dt>Adjuster</dt><dd>${esc(j.adj_name || '—')}${j.adj_phone ? ` · <a href="tel:${esc(j.adj_phone)}">${esc(j.adj_phone)}</a>` : ''}</dd>
      <dt>RCV / ACV</dt><dd>${j.rcv || j.acv ? `${money(j.rcv)} / ${money(j.acv)}` : '—'}</dd>
      <dt>Depreciation</dt><dd>${j.depreciation ? money(j.depreciation) + (j.coc_sent ? ` <span class="muted">· COC sent ${fmtDate(j.coc_sent)}</span>` : '') : '—'}</dd>
      <dt>Deductible</dt><dd>${esc(j.deductible || '—')}</dd>
      ${j.mortgage_company ? `<dt>Mortgage</dt><dd>${esc(j.mortgage_company)}${j.loan_no ? ' · #' + esc(j.loan_no) : ''}</dd>` : ''}</dl></div>
  </div>
  ${j.vin_warning ? `<div class="alert red"><b>⚠ VIN doesn't match the CCC estimate.</b> This job has <b>${esc(j.vin_warning.job)}</b>, but the estimate imported ${j.vin_warning.at ? fmtStamp(j.vin_warning.at) : ''} has <b>${esc(j.vin_warning.estimate)}</b>. Check the VIN on the car: if the job's is wrong, fix it on the Customers sheet; if the estimate belongs to another car, it was imported into the wrong job. This goes away once they match.</div>` : ''}
  ${j.notes ? `<div class="alert amber"><b>Notes:</b> <span style="white-space:pre-wrap">${esc(j.notes)}</span></div>` : ''}
  ${await customerFileCard(j.id)}
  ${ME && ['admin', 'office'].includes(ME.role) ? await DocsCheck.card(j) : ''}
  ${await documentsCard(j)}
  ${await Roofing.jobCards(j)}
  ${await DCMail.jobCard(j)}
  ${await repairOrderCard(j)}
  ${await finishPhotosCard(j)}
  ${await partsCard(j)}
  ${ME && ['admin', 'office'].includes(ME.role) ? await paymentsCard(j) : ''}
  ${await jobCostsCard(j)}
  ${await jobReturnsCard(j)}
  ${await quickbooksCard(j)}
  <div class="card"><h2 style="margin-bottom:4px">Job conversation</h2>
    <p class="muted" style="margin:0 0 12px;font-size:13.5px">Saved with job ${esc(j.number)}. Seen by office staff${j.valet_name ? ' and ' + esc(j.valet_name) : ''}${j.valet_name ? ', who gets it instantly in the app' : ''}.</p>
    <div class="job-chat" id="job-chat"></div></div>`;
  bindRentalCard(j);
  bindCustomerFile(j.id);
  bindDocumentsCard(j, () => renderJob(j.id));
  Roofing.bindJob(j, () => renderJob(j.id));
  bindRepairOrder(j, () => renderJob(j.id));
  bindFinishCard(j, () => renderJob(j.id));
  bindPayments(j, () => renderJob(j.id));
  bindJobCosts(j, () => renderJob(j.id));
  bindJobReturns(j, () => renderJob(j.id));
  bindPartsCard(j, () => renderJob(j.id));
  bindQuickbooksCard(j, () => renderJob(j.id));
  DCChat.mount(document.getElementById('job-chat'), { key: 'job:' + j.id, meId: ME.id, placeholder: j.valet_name ? `Message ${j.valet_name.split(' ')[0]} and the office about this job…` : 'Leave a note about this job…', emptyText: 'No messages on this job yet.', onError: m => toast(m, true) });
}

// ---------- tech finish photos (taken live in the phone app's camera when the repair is done) ----------
async function finishPhotosCard(j) {
  const [f, qc] = await Promise.all([api('GET', `/api/jobs/${j.id}/finish-photos`).catch(() => null), api('GET', `/api/jobs/${j.id}/qc`).catch(() => null)]);
  if (!f || (!f.total && !f.photos.length)) return '';
  const gps = p => p.lat != null ? ` · <a href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}" target="_blank" onclick="event.stopPropagation()">📍 map</a>` : '';
  const qcOpen = qc && qc.items.filter(i => !i.state);
  return `<div class="card" id="fin-card"><div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0;flex:1">Crew finish photos &amp; QC</h2><a class="btn small primary" href="#/jobs/${j.id}/inspection">Open inspection sheet</a>
      ${f.waived ? badge('retired', 'Photos waived') : badge(f.complete ? 'ok' : f.done ? 'soon' : 'missing', `${f.done} of ${f.total} photos`)}
      ${qc && qc.total ? badge(qc.complete ? 'ok' : qc.done ? 'soon' : 'missing', `QC ${qc.done} of ${qc.total}`) : ''}</div>
    <p class="help" style="margin-top:0">Taken by the crew lead with the phone app's live camera when the job is done — they can't be picked from the phone's gallery. Each is stamped with the job, the part, the time and the tech.
      ${f.complete || f.waived ? '' : f.required === false ? `<b>The finish-photo rule is switched off in Settings, so this job can be marked complete without them.</b>` : `<b>Until they're all in, this job can't be set to COMPLETE or have its FINAL INSPECTION, COMPLETED or JOB CLOSED date filled in.</b>`}</p>
    ${f.waived ? `<p style="margin:0 0 10px">Waived by <b>${esc(f.waived.by)}</b> ${fmtStamp(f.waived.at)} — ${esc(f.waived.reason)}${f.can_waive ? ' <button class="link small" id="fin-unwaive">Require again</button>' : ''}</p>` : ''}
    ${f.missing.length && !f.waived ? `<p style="margin:0 0 10px"><b>Still needed:</b> ${f.missing.map(esc).join(', ')}${f.can_waive ? ' <button class="link small" id="fin-waive">Waive for this job…</button>' : ''}</p>` : ''}
    ${f.photos.length ? `<div class="photo-grid">${f.photos.map(p => `<a href="${p.url}" target="_blank" class="photo"><img src="${p.url}" loading="lazy"><div><b>${esc(p.shot)}</b>${p.extra ? ' <span class="help">(no longer on the list)</span>' : ''}<br><span class="help">${fmtStamp(p.taken_at)} · ${esc(p.user_name || '')}${p.retakes ? ` · retaken ${p.retakes}×` : ''}</span>${gps(p)}</div></a>`).join('')}</div>`
      : '<p class="muted" style="margin:0">No photos taken yet.</p>'}
    ${qc && qc.total ? `<details style="margin-top:12px"><summary><b>QC checklist</b> — ${qc.done} of ${qc.total} checked${qcOpen.length ? `, ${qcOpen.length} open` : ' ✓'}</summary>
      <table style="margin-top:6px">${qc.items.map(i => `<tr><td>${i.state === 'ok' ? '✅' : i.state === 'na' ? '<span class="help">N/A</span>' : '⬜'}</td><td>${esc(i.item)}</td><td class="help nowrap">${i.state ? `${esc(i.user_name || '')} · ${fmtStamp(i.checked_at)}` : ''}</td></tr>`).join('')}</table></details>` : ''}
    <p class="help" style="margin-bottom:0">Change the required photos or checklist items under Customers → <b>Edit dropdown lists</b>.</p></div>`;
}
function bindFinishCard(j, rerender) {
  const c = document.getElementById('fin-card'); if (!c) return;
  c.querySelector('#fin-waive')?.addEventListener('click', async () => {
    const reason = prompt('Why waive the finish photos for this car? (e.g. "Finished before photos were required")'); if (!reason) return;
    try { await api('POST', `/api/jobs/${j.id}/finish-waive`, { reason }); toast('Finish photos waived for this car'); rerender(); } catch (e) { fail(e); }
  });
  c.querySelector('#fin-unwaive')?.addEventListener('click', async () => { try { await api('POST', `/api/jobs/${j.id}/finish-waive`, { undo: true }); toast('Finish photos required again'); rerender(); } catch (e) { fail(e); } });
}

// ---------- rental agreement card (job page) ----------
const fmtLocal = s => s ? new Date(s + ':00').toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
function rentalCard(j) {
  const r = j.rental;
  if (!r) return '';
  const cov = META.agreement.COVERAGES.map(c => { const v = r.coverages[c.key], code = c.name.match(/\((\w+)\)/)[1];
    return `<span class="badge ${v === 'accepted' ? 'b-ok' : v === 'declined' ? 'b-missing' : 'b-soon'}" title="${esc(c.name)}">${code}: ${v ? esc(v) : '—'}</span>`; }).join(' ');
  const overdue = r.due_in && !r.in && new Date(r.due_in + ':00') < new Date();
  return `<div class="card" style="border-top:4px solid var(--gold)">
    <div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0;flex:1">Rental agreement ${esc(r.ra)} ${r.signed ? badge('ok', 'Signed') : badge('soon', 'Being filled out')} ${overdue ? badge('overdue', 'Past due') : ''}</h2>
      ${r.signed && r.inspection_id ? `<a class="btn small primary" href="/api/inspections/${r.inspection_id}/pdf" target="_blank">Open signed agreement (PDF)</a>` : ''}</div>
    <div class="grid three">
      <dl class="facts"><dt>Renter</dt><dd>${esc(r.renter || '—')}</dd><dt>Phone</dt><dd>${esc(r.phone || '—')}</dd><dt>Address</dt><dd>${esc(r.address || '—')}</dd>
        <dt>SSN</dt><dd>${r.has_ssn ? `<span id="ssn-val">***-**-${esc(r.ssn_last4)}</span>${ME.role === 'admin' ? ' <button class="link small" id="ssn-reveal">Reveal</button>' : ''}` : '—'}</dd></dl>
      <dl class="facts"><dt>License</dt><dd>${esc(r.dl || '—')}${r.dl_exp ? ' · exp ' + esc(r.dl_exp) : ''}</dd><dt>Born</dt><dd>${esc(r.dob || '—')}</dd>
        <dt>Insurance</dt><dd>${esc(r.insurance || '—')}</dd>${r.addl_driver ? `<dt>Add'l driver</dt><dd>${esc(r.addl_driver)}</dd>` : ''}<dt>Coverage</dt><dd>${cov}</dd></dl>
      <dl class="facts"><dt>Out</dt><dd>${r.out.at ? fmtStamp(r.out.at) : '—'} · ${miles(r.out.odometer)} · fuel ${esc(r.out.fuel || '—')}</dd>
        <dt>Due in</dt><dd><b>${fmtLocal(r.due_in)}</b>${r.extensions.length ? ` <span class="muted">(extended ${r.extensions.length}×, originally ${fmtLocal(r.original_due_in)})</span>` : ''}</dd>
        <dt>In</dt><dd>${r.in ? `${fmtStamp(r.in.at)} · ${miles(r.in.odometer)} · fuel ${esc(r.in.fuel || '—')}` : '<span class="muted">Not returned yet</span>'}</dd>
        <dt>Miles driven</dt><dd>${r.miles_driven != null ? Number(r.miles_driven).toLocaleString() : '—'}</dd></dl>
    </div>
    ${!r.in ? `<form id="extf" class="toolbar" style="margin:12px 0 0;border-top:1px solid var(--line);padding-top:12px">
      <b style="font-size:14px">Extend rental:</b><input type="datetime-local" name="due_in" required style="width:auto;margin:0"><input name="note" placeholder="Reason (e.g. parts delayed)" style="width:240px;margin:0"><button class="small">Save extension</button></form>` : ''}
    ${r.extensions.length ? `<div class="help" style="margin-top:8px">${r.extensions.map(x => `Extended to ${fmtLocal(x.due_in)} by ${esc(x.user_name)}${x.note ? ' — ' + esc(x.note) : ''}`).join('<br>')}</div>` : ''}
  </div>`;
}
function bindRentalCard(j) {
  const rv = document.getElementById('ssn-reveal');
  if (rv) rv.onclick = async () => {
    if (!confirm('Show the full Social Security number? This view is recorded with your name and the time.')) return;
    try { const r = await api('GET', `/api/inspections/${j.rental.inspection_id}/ssn`); document.getElementById('ssn-val').textContent = r.ssn; rv.remove();
      setTimeout(() => { const el = document.getElementById('ssn-val'); if (el) el.textContent = '***-**-' + j.rental.ssn_last4; }, 30000); } catch (e) { fail(e); }
  };
  const ef = document.getElementById('extf');
  if (ef) ef.onsubmit = async e => { e.preventDefault(); try { await api('POST', `/api/jobs/${j.id}/extensions`, formData(ef)); toast('Rental extended'); renderJob(j.id); } catch (err) { fail(err); } };
}
// Read-only damage diagram (same drawing as the valet app and PDF)
function diagramSvg(marks, prior) {
  const D = META.carDiagram;
  const lbl = l => l.rotate ? `<text x="${l.x}" y="${l.y}" transform="rotate(${l.rotate} ${l.x} ${l.y})" text-anchor="middle" class="dlabel">${l.text}</text>` : `<text x="${l.x}" y="${l.y + 4}" text-anchor="middle" class="dlabel">${l.text}</text>`;
  const dot = (m, cls) => `<g class="mark ${cls}"><circle cx="${m.x}" cy="${m.y}" r="11"/><text x="${m.x}" y="${m.y + 4}" text-anchor="middle">${esc(m.n)}</text></g>`;
  return `<svg class="car" viewBox="-34 -22 268 448">${D.paths.map(d => `<path d="${d}"/>`).join('')}${D.labels.map(lbl).join('')}${prior.map(m => dot(m, 'prior')).join('')}${marks.map(m => dot(m, '')).join('')}</svg>`;
}

// ---------- messages ----------
let msgSearch = '';
async function renderMessages(key, highlightId) {
  const [inbox, people] = await Promise.all([api('GET', '/api/inbox'), api('GET', '/api/people')]);
  const ago = s => { const d = new Date(s), m = (Date.now() - d) / 60000; return m < 1 ? 'now' : m < 60 ? Math.round(m) + 'm' : m < 1440 && d.getDate() === new Date().getDate() ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
  $app.innerHTML = `
  <div class="page-head" style="margin-bottom:14px"><div><h1>Messages</h1><div class="sub">Job conversations and direct messages. Everything is saved and searchable.</div></div></div>
  <div class="msg-layout">
    <div class="msg-side">
      <div class="tools">
        <select id="newdm"><option value="">✉️ New message to…</option>${people.map(p => `<option value="${p.thread_key}">${esc(p.name)} (${esc(p.role)})</option>`).join('')}</select>
        <input id="msearch" type="search" placeholder="Search all messages — words, customer, job #" value="${esc(msgSearch)}">
      </div>
      <div class="msg-list" id="mlist"></div>
    </div>
    <div class="msg-pane" id="mpane">${key ? '' : `<div class="card empty" style="margin:0;height:100%;display:flex;align-items:center;justify-content:center">Pick a conversation, or start one with “New message to…”.<br>Job conversations live on each job's page too.</div>`}</div>
  </div>`;

  const drawList = async () => {
    const list = document.getElementById('mlist');
    if (msgSearch.trim().length >= 2) {
      const hits = await api('GET', '/api/messages/search?q=' + encodeURIComponent(msgSearch.trim()));
      const re = new RegExp('(' + msgSearch.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
      list.innerHTML = hits.length ? `<div class="help" style="padding:8px 14px">${hits.length}${hits.length === 100 ? '+' : ''} result(s)</div>` + hits.map(m => `<a class="msg-item" href="#/messages/${m.thread_key}/m/${m.id}">
          <div class="t"><span>${esc(m.title)}</span><span class="muted" style="font-weight:400;font-size:12px">${fmtDate(m.created_at.slice(0, 10))}</span></div>
          <div class="s" style="white-space:normal"><b>${esc(m.sender_name)}:</b> ${esc(m.body).replace(re, '<mark>$1</mark>')}</div></a>`).join('')
        : '<div class="empty">No messages match.</div>';
      return;
    }
    list.innerHTML = inbox.threads.length ? inbox.threads.map(t => `<a class="msg-item ${t.key === key ? 'on' : ''} ${t.unread ? 'unread' : ''}" href="#/messages/${t.key}">
        <div class="t"><span>${t.kind === 'job' ? '📋 ' : ''}${esc(t.title)}</span><span>${t.unread ? `<span class="count">${t.unread}</span>` : `<span class="muted" style="font-weight:400;font-size:12px">${ago(t.last.created_at)}</span>`}</span></div>
        <div class="s">${t.last.sender_id === ME.id ? 'You' : esc(t.last.sender_name)}: ${esc(t.last.body)}</div></a>`).join('')
      : '<div class="empty">No conversations yet.</div>';
  };
  await drawList();
  let timer;
  document.getElementById('msearch').oninput = e => { msgSearch = e.target.value; clearTimeout(timer); timer = setTimeout(() => drawList().catch(fail), 250); };
  document.getElementById('newdm').onchange = e => { if (e.target.value) location.hash = '#/messages/' + e.target.value; };

  if (key) {
    const pane = document.getElementById('mpane');
    pane.innerHTML = `<div class="head"><h2 id="mtitle">…</h2><div class="muted" id="msub" style="font-size:13.5px"></div></div><div class="chat-box" id="mchat"></div>`;
    await DCChat.mount(document.getElementById('mchat'), { key, meId: ME.id, highlightId, onError: m => toast(m, true),
      emptyText: key.startsWith('dm:') ? 'Say hello 👋' : 'No messages on this job yet.',
      onLoad: t => {
        document.getElementById('mtitle').innerHTML = t.link ? `<a href="${t.link}">${esc(t.title)}</a>` : esc(t.title);
        document.getElementById('msub').textContent = t.subtitle;
        setTimeout(refreshUnread, 300);
      } });
  }
  // Keep the list fresh while this page is open
  const off = DCChat.on(async ev => {
    if (!document.getElementById('mlist')) { off(); return; }
    if (ev.type === 'message' && !msgSearch.trim()) {
      Object.assign(inbox, await api('GET', '/api/inbox'));
      drawList();
    }
  });
}

async function refreshUnread() {
  if (ME?.role === 'rep') return; // reps don't have messages
  try {
    const { unread } = await api('GET', '/api/inbox');
    const b = document.getElementById('unread');
    b.textContent = unread; b.classList.toggle('hidden', !unread);
    document.title = (unread ? `(${unread}) ` : '') + 'The Roof Center · Operations Console';
  } catch {}
}
function currentThreadKey() {
  const h = location.hash;
  let m = h.match(/^#\/messages\/(job:\d+|dm:\d+-\d+)/); if (m) return m[1];
  m = h.match(/^#\/jobs\/(\d+)$/); if (m) return 'job:' + m[1];
  return null;
}
let liveStarted = false;
function startLive() {
  if (liveStarted) return; liveStarted = true;
  DCChat.on(ev => {
    if (ev.type === 'mail') return DCMail.onLive(ev.data);
    if (ev.type === 'read') return refreshUnread();
    if (ev.type !== 'message') return;
    const d = ev.data;
    if (d.sender_id === ME.id) return;
    if (currentThreadKey() === d.thread_key && document.visibilityState === 'visible') return;
    refreshUnread();
    toast(`💬 ${d.sender_name}${d.thread_title ? ' · ' + d.thread_title : ''}: ${d.body.slice(0, 80)}`);
  });
  refreshUnread();
}

async function renderInspection(id) {
  const { inspection: i, job } = await api('GET', '/api/inspections/' + id);
  const gps = i.gps_lat != null ? `https://www.google.com/maps/search/?api=1&query=${i.gps_lat},${i.gps_lng}` : null;
  $app.innerHTML = `
  <div class="page-head">
    <div><div class="muted"><a href="#/jobs/${job.id}">← ${esc(job.number)} · ${esc(job.customer_name)}</a></div><h1>${esc(i.typeLabel)} ${i.status === 'signed' ? badge('ok', 'Signed') : badge('soon', 'Not signed yet')}</h1>
      <div class="sub">${esc(i.vehicle_desc)}</div></div>
    <div class="actions">${i.hasPdf ? `<a class="btn primary" href="/api/inspections/${i.id}/pdf" target="_blank">Open PDF</a><button id="em">Email report…</button>${ME.role === 'admin' ? '<button id="rb" title="Re-draw this signed report with the newest PDF layout (same signatures and photos)">Rebuild PDF</button>' : ''}` : ''}
      ${ME.role === 'admin' ? '<button id="deli" class="danger">Delete report</button>' : ''}</div>
  </div>
  <div class="grid two">
    <div class="card"><h2>Details</h2><dl class="facts">
      <dt>Signed</dt><dd>${fmtStamp(i.signed_at)}</dd><dt>Customer</dt><dd>${esc(i.customer_signer || '—')}</dd><dt>Valet</dt><dd>${esc(i.valet_name || '—')}</dd>
      <dt>Odometer</dt><dd>${miles(i.mileage)}</dd><dt>Fuel</dt><dd>${esc(i.fuel_level || '—')}</dd>
      <dt>Location</dt><dd>${gps ? `<a href="${gps}" target="_blank">${i.gps_lat.toFixed(5)}, ${i.gps_lng.toFixed(5)}</a>` : '—'}</dd>
      <dt>Emailed to</dt><dd>${esc(i.emailed_to || '—')}</dd>
      ${i.notes ? `<dt>Notes</dt><dd style="white-space:pre-wrap">${esc(i.notes)}</dd>` : ''}
      ${i.pdf_sha256 ? `<dt>PDF fingerprint</dt><dd style="font-size:11px;word-break:break-all" class="muted">SHA-256 ${esc(i.pdf_sha256)}</dd>` : ''}</dl></div>
    <div class="card"><h2>Signatures</h2>
      <div class="grid two">${[['Customer', i.customerSigUrl, i.customer_signer], ['Valet', i.valetSigUrl, i.valet_name]].map(([l, u, n]) =>
        `<div><div style="border:1px solid var(--line);border-radius:8px;height:110px;display:flex;align-items:center;justify-content:center;background:#fff">${u ? `<img src="${u}" style="max-width:100%;max-height:100px">` : '<span class="muted">—</span>'}</div><div class="help">${l}: ${esc(n || '—')}</div></div>`).join('')}</div></div>
  </div>
  ${i.photos.some(p => p.is_damage && p.pos_x != null) || i.priorMarks.length ? `<div class="card"><h2>Damage diagram</h2><div style="display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap">
    <div style="width:220px">${diagramSvg(i.photos.filter(p => p.is_damage && p.pos_x != null).map(p => ({ n: p.n, x: p.pos_x, y: p.pos_y })), i.priorMarks.map(m => ({ n: m.n, x: m.pos_x, y: m.pos_y })))}</div>
    <div style="flex:1;min-width:240px">${i.photos.filter(p => p.is_damage).map(p => `<div style="margin:4px 0"><b>${p.n}.</b> ${esc(p.label || 'Damage')}${p.note ? ' — ' + esc(p.note) : ''}</div>`).join('') || '<p class="muted">No new damage noted.</p>'}
      ${i.priorMarks.length ? '<p class="help">Grey circles = damage already recorded on the earlier report.</p>' : ''}</div></div></div>` : ''}
  <div class="card"><h2>Photos (${i.photos.length})</h2>
    <div class="photo-grid">${i.photos.map(p => `<a href="${p.url}" target="_blank" class="photo ${p.is_damage ? 'damage' : ''}"><img src="${p.url}" loading="lazy"><div><b>${p.n ? '#' + p.n + ' ' : ''}${esc(p.label || 'Photo')}</b>${p.note ? ' — ' + esc(p.note) : ''}</div></a>`).join('') || '<p class="muted">No photos.</p>'}</div>
  </div>`;
  const em = document.getElementById('em');
  if (em) em.onclick = async () => {
    const to = prompt('Email the signed report to:', job.customer_email || '');
    if (!to) return;
    try { toast((await api('POST', `/api/inspections/${id}/email`, { to })).message); } catch (err) { fail(err); }
  };
  const rb = document.getElementById('rb');
  if (rb) rb.onclick = async () => {
    rb.disabled = true;
    try { await api('POST', `/api/inspections/${id}/rebuild-pdf`); toast('PDF rebuilt with the new layout'); window.open(`/api/inspections/${id}/pdf`, '_blank'); } catch (err) { fail(err); }
    rb.disabled = false;
  };
  const del = document.getElementById('deli');
  if (del) del.onclick = async () => {
    if (!confirm('Permanently delete this condition report, its photos and signatures? This cannot be undone.')) return;
    try { await api('DELETE', '/api/inspections/' + id); toast('Report deleted'); location.hash = '#/jobs/' + job.id; } catch (err) { fail(err); }
  };
}

// ---------- users ----------
const dur = s => { s = Math.round(s || 0); if (s < 60) return s + ' sec'; const m = Math.round(s / 60); return m < 60 ? m + ' min' : `${Math.floor(m / 60)} hr ${m % 60} min`; };
const ago = iso => { if (!iso) return 'never'; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : Math.round(m / 1440) + ' days ago'; };
const when = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
async function renderActivity() {
  if (ME.role !== 'admin') { location.hash = '#/'; return; }
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const uid = q.get('user') || '';
  const { visits, people } = await api('GET', '/api/activity' + (uid ? '?user=' + uid : ''));
  $app.innerHTML = `
  <div class="page-head"><div><h1>Activity log</h1><div class="sub">When each person used Roof Center and for how long. "Active time" only counts while the app is on screen and being used (2 minutes without a click, scroll or keypress counts as idle). Only admins can see this page.</div></div>
    <div class="actions"><a class="btn" href="#/visitors">🌐 Website visitors</a> <a class="btn" href="#/users">← Users</a></div></div>
  <div class="card"><h2>By person</h2><div class="table-wrap"><table>
    <tr><th>Name</th><th>Role</th><th>Visits</th><th>Total active time</th><th>Last seen</th><th></th></tr>
    ${people.map(p => `<tr ${String(p.id) === uid ? 'style="background:#fff8cc"' : ''}><td><b>${esc(p.name)}</b></td><td>${esc(p.role)}</td><td>${p.visits}</td><td>${dur(p.active_seconds)}</td>
      <td>${p.last_seen ? `${esc(when(p.last_seen))} <span class="muted">(${ago(p.last_seen)})</span>` : '<span class="muted">Never</span>'}</td>
      <td>${p.visits ? `<a href="#/activity?user=${p.id}">See visits</a>` : ''}</td></tr>`).join('')}
  </table></div></div>
  <div class="card"><h2>Visits${uid ? ' · ' + esc(people.find(p => String(p.id) === uid)?.name || '') + ' <a href="#/activity" style="font-size:13px;font-weight:400">show everyone</a>' : ''}</h2>
    <div class="table-wrap"><table>
    <tr><th>Who</th><th>Started</th><th>Last activity</th><th>Active time</th><th>Pages (time on each)</th><th>Device</th></tr>
    ${visits.map(v => `<tr><td><b>${esc(v.name)}</b>${v.app === 'valet' ? ' <span class="muted">(valet app)</span>' : ''}</td><td>${esc(when(v.started_at))}</td><td>${esc(when(v.last_seen))}</td>
      <td><b>${dur(v.active_seconds)}</b></td>
      <td style="font-size:13px">${Object.entries(v.pages).sort((a, b) => b[1] - a[1]).map(([k, s]) => `${esc(k)} <span class="muted">${s ? dur(s) : '&lt;30 sec'}</span>`).join(' · ')}</td>
      <td class="muted" style="font-size:13px">${esc(v.device || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No visits recorded yet.</td></tr>'}
  </table></div></div>`;
}
// ---------- website visitors (dentcenterphoenix.com) ----------
async function renderVisitors() {
  if (ME.role !== 'admin') { location.hash = '#/'; return; }
  const d = await api('GET', '/api/site-visitors');
  const pageName = (p, t) => p === '/' ? 'Home' : esc(p.replace(/^\//, ''));
  const tile = (label, t) => `<div class="card" style="flex:1;min-width:150px;margin:0"><div class="muted" style="font-size:13px">${label}</div>
    <div style="font-size:28px;font-weight:700">${t.visitors.toLocaleString()}</div><div class="muted" style="font-size:13px">visitors · ${t.views.toLocaleString()} page views</div></div>`;
  const excluded = d.excluded_ips.includes(d.your_ip);
  $app.innerHTML = `
  <div class="page-head"><div><h1>Website visitors</h1><div class="sub">People who opened dentcenterphoenix.com. A visitor is one browser session; each page they open counts as a page view. Time on page only counts while the page is on screen. Search engines, crawlers, link previews and automated browsers aren't counted. Arizona time. Only admins can see this page.</div></div>
    <div class="actions"><a class="btn" href="#/activity">📊 Staff activity log</a> <button id="vrefresh">Refresh</button></div></div>
  <div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:16px">${tile('Today', d.totals.today)}${tile('Last 7 days', d.totals.week)}${tile('Last 30 days', d.totals.month)}${tile('Last 12 months', d.totals.year)}</div>
  <div class="card"><h2>Last 30 visitors</h2><div class="table-wrap"><table>
    <tr><th>When</th><th>IP address</th><th>Pages (time on each)</th><th>Total time</th><th>Came from</th><th>Device</th></tr>
    ${d.recent.map(v => `<tr><td style="white-space:nowrap">${esc(when(v.started_at))}<div class="muted" style="font-size:12px">${ago(v.last_seen)}</div></td>
      <td style="white-space:nowrap"><code>${esc(v.ip || '')}</code>${d.excluded_ips.includes(v.ip) ? ' <span class="muted">(excluded)</span>' : ''}</td>
      <td style="font-size:13px">${v.pages.map(p => `${pageName(p.path)} <span class="muted">${p.seconds ? dur(p.seconds) : '&lt;15 sec'}</span>`).join(' → ')}</td>
      <td><b>${v.seconds ? dur(v.seconds) : '&lt;15 sec'}</b></td>
      <td class="muted" style="font-size:13px">${esc(v.referrer || 'Direct / typed in')}</td>
      <td class="muted" style="font-size:13px">${esc(v.device || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No visitors recorded yet. They appear here a few seconds after someone opens the website.</td></tr>'}
  </table></div></div>
  <div style="display:flex;flex-wrap:wrap;gap:16px">
    <div class="card" style="flex:2;min-width:320px"><h2>Pages · last 30 days</h2><div class="table-wrap"><table>
      <tr><th>Page</th><th class="r">Views</th><th class="r">Visitors</th><th class="r">Avg. time</th></tr>
      ${d.pages.map(p => `<tr><td>${pageName(p.path)}</td><td class="r">${p.views}</td><td class="r">${p.visitors}</td><td class="r">${dur(p.avg_seconds)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>'}
    </table></div></div>
    <div class="card" style="flex:1;min-width:240px"><h2>Where they came from · last 30 days</h2><div class="table-wrap"><table>
      <tr><th>Source</th><th class="r">Visitors</th></tr>
      ${d.sources.map(s => `<tr><td>${esc(s.source || 'Direct / typed in')}</td><td class="r">${s.visitors}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">Nothing yet.</td></tr>'}
    </table></div></div>
  </div>
  <div class="card"><h2>Don't count these IP addresses</h2>
    <p class="muted" style="margin-top:0">Visits from these addresses aren't recorded, so the office's own browsing doesn't fill the log. Your address right now is <code>${esc(d.your_ip)}</code>${excluded ? ' (already excluded)' : ''}. Separate addresses with commas.</p>
    <textarea id="vips" rows="2" style="width:100%">${esc(d.excluded_ips.join(', '))}</textarea>
    <label style="display:flex;gap:6px;align-items:center;font-weight:normal;margin:8px 0"><input type="checkbox" id="vdel" style="width:auto;margin:0"> Also delete visits already recorded from these addresses</label>
    <div class="actions" style="justify-content:flex-start">${excluded ? '' : '<button id="vme">Add my address</button>'} <button class="primary" id="vsave">Save</button></div></div>`;
  document.getElementById('vrefresh').onclick = () => renderVisitors();
  const box = document.getElementById('vips');
  const me = document.getElementById('vme');
  if (me) me.onclick = () => { box.value = [box.value.trim(), d.your_ip].filter(Boolean).join(', '); };
  document.getElementById('vsave').onclick = async () => {
    try { await api('POST', '/api/site-visitors/exclude', { ips: box.value, delete_existing: document.getElementById('vdel').checked }); toast('Saved'); renderVisitors(); } catch (err) { fail(err); }
  };
}
async function renderUsers() {
  const users = await api('GET', '/api/users');
  const roleLabel = { admin: 'Admin', office: 'Office', valet: 'Valet', tech: 'Tech', rep: 'Rep' };
  $app.innerHTML = `
  <div class="page-head"><div><h1>Users</h1><div class="sub">Everyone who logs in. Valets and techs use the phone app at <b>${esc(location.origin)}/driver</b> (techs only see cars where their name is in the TECH column); sales reps use <b>${esc(location.origin)}/canvass</b>.</div></div>
    <div class="actions"><a class="btn" href="#/activity">📊 Activity log</a> <a class="btn" href="#/visitors">🌐 Website visitors</a></div></div>
  <div class="card"><div class="table-wrap"><table>
    <tr><th>Name</th><th>Username</th><th>Role</th><th>Phone</th><th>Status</th><th></th></tr>
    ${users.map(u => `<tr class="${u.active ? '' : 'retired'}"><td><b>${esc(u.name)}</b></td><td>${esc(u.username)}</td>
      <td><select data-role-for="${u.id}" style="width:auto;margin:0">${Object.entries(roleLabel).map(([k, l]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${['admin', 'office'].includes(u.role) ? `<label style="display:inline-flex;align-items:center;gap:4px;margin:0 0 0 8px;font-weight:normal;white-space:nowrap" title="Shows them in the valet list on the pickup calendar and Customers sheet. They keep their ${roleLabel[u.role]} access and see their pickups in the phone app at /driver."><input type="checkbox" data-valet-for="${u.id}" ${u.also_valet ? 'checked' : ''} style="width:auto;margin:0"> Also a valet</label>` : ''}</td>
      <td>${esc(u.phone || '—')}</td><td>${u.active ? badge('ok', 'Active') : badge('retired', 'Deactivated')}</td>
      <td class="r"><button class="small" data-pw="${u.id}">Reset password</button> <button class="small ${u.active ? 'danger' : ''}" data-toggle="${u.id}" data-active="${u.active ? 1 : 0}">${u.active ? 'Deactivate' : 'Reactivate'}</button>${u.id !== ME.id ? ` <button class="small danger" data-del="${u.id}" data-name="${esc(u.name)}">Delete</button>` : ''}</td></tr>`).join('')}
  </table></div></div>
  <div class="card"><h2>Add a person</h2>
    <form id="uf"><div class="row">
      <div><label>Full name *<input name="name" required></label></div>
      <div><label>Username *<input name="username" required autocapitalize="none" placeholder="e.g. mike"></label></div>
      <div><label>Role<select name="role"><option value="valet">Valet — phone app only</option><option value="tech">Tech — repairs, phone app, only their own jobs</option><option value="rep">Rep — door-knocking app only</option><option value="office">Office — jobs &amp; fleet</option><option value="admin">Admin — everything</option></select></label>
        <label id="uf-valet" class="hidden" style="display:flex;align-items:center;gap:6px;font-weight:normal"><input type="checkbox" name="also_valet" value="1" style="width:auto;margin:0"> Also a valet (can be assigned pickups)</label></div>
    </div><div class="row">
      <div><label>Phone<input name="phone" type="tel"></label></div>
      <div><label>Email<input name="email" type="email"></label></div>
      <div><label>Temporary password *<input name="password" required minlength="8"></label><div class="help">At least 8 characters. They can change it under their name in the menu.</div></div>
    </div><button class="primary">Add user</button></form>
  </div>`;
  const uf = document.getElementById('uf'), ufValet = document.getElementById('uf-valet');
  uf.role.onchange = () => ufValet.classList.toggle('hidden', !['admin', 'office'].includes(uf.role.value));
  uf.onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/users', { ...formData(e.target), also_valet: uf.also_valet.checked }); toast('User added'); renderUsers(); } catch (err) { fail(err); }
  };
  $app.querySelectorAll('[data-valet-for]').forEach(c => c.onchange = async () => {
    try { await api('PUT', '/api/users/' + c.dataset.valetFor, { also_valet: c.checked }); toast(c.checked ? 'Can now be assigned pickups' : 'Removed from the valet list'); } catch (err) { fail(err); renderUsers(); }
  });
  $app.querySelectorAll('[data-role-for]').forEach(s => s.onchange = async () => {
    try { await api('PUT', '/api/users/' + s.dataset.roleFor, { role: s.value }); toast('Role updated'); renderUsers(); } catch (err) { fail(err); renderUsers(); }
  });
  $app.querySelectorAll('[data-pw]').forEach(b => b.onclick = async () => {
    const pw = prompt('New password (at least 8 characters). They will be logged out everywhere:');
    if (!pw) return;
    try { await api('PUT', '/api/users/' + b.dataset.pw, { password: pw }); toast('Password changed'); } catch (err) { fail(err); }
  });
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(`Delete ${b.dataset.name} for good?\n\nThey can't log in again and their login can't be brought back. Jobs, reports, messages and door knocks they made stay, under their name. Any open jobs assigned to them as valet become unassigned.\n\n(To just stop them logging in, use Deactivate instead.)`)) return;
    try { const r = await api('DELETE', '/api/users/' + b.dataset.del); toast(`${b.dataset.name} deleted` + (r.unassignedJobs ? ` · ${r.unassignedJobs} open job(s) now have no valet` : '')); renderUsers(); } catch (err) { fail(err); }
  });
  $app.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
    const on = b.dataset.active === '1';
    if (on && !confirm('Deactivate this person? They will be logged out and unable to log in.')) return;
    try { await api('PUT', '/api/users/' + b.dataset.toggle, { active: !on }); toast(on ? 'Deactivated' : 'Reactivated'); renderUsers(); } catch (err) { fail(err); }
  });
}

function renderAccount() {
  $app.innerHTML = `
  <div class="page-head"><div><h1>My account</h1><div class="sub">${esc(ME.name)} · ${esc(ME.username)} · ${esc(ME.role)}</div></div></div>
  <form id="pf" class="card" style="max-width:460px"><h2>Change password</h2>
    <label>Current password<input type="password" name="current" required autocomplete="current-password"></label><br>
    <label>New password<input type="password" name="password" required minlength="8" autocomplete="new-password"></label><br>
    <button class="primary">Change password</button></form>
  <div class="card" style="max-width:460px"><h2>🔔 Notifications on this computer</h2><div id="pushbox" class="muted">Checking…</div></div>`;
  const drawPush = async () => {
    const box = document.getElementById('pushbox'); if (!box) return;
    const st = await DCPush.state().catch(() => 'unsupported');
    box.innerHTML = `<p style="margin:0 0 10px">${st === 'off' ? 'Get a pop-up on this computer or phone for new messages, even when this tab is closed.' : esc(DCPush.help(st))}</p>
      ${st === 'off' ? '<button class="primary" id="pu-on">Turn on notifications</button>' : ''}
      ${st === 'on' ? '<button id="pu-test">Send me a test</button> <button id="pu-off">Turn off here</button>' : ''}`;
    box.querySelector('#pu-on')?.addEventListener('click', async () => { try { await DCPush.enable(); toast('Notifications are on'); drawPush(); } catch (err) { fail(err); } });
    box.querySelector('#pu-off')?.addEventListener('click', async () => { await DCPush.disable(); toast('Notifications are off on this device'); drawPush(); });
    box.querySelector('#pu-test')?.addEventListener('click', async () => { try { const r = await DCPush.test(); toast(r.sent ? 'Test sent' : 'No device signed up', !r.sent); } catch (err) { fail(err); } });
  };
  drawPush();
  document.getElementById('pf').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/me/password', formData(e.target)); toast('Password changed'); e.target.reset(); } catch (err) { fail(err); }
  };
}

// ---------- start ----------
async function start() {
  try {
    const me = await (await fetch('/api/me')).json();
    ME = me.user;
    if (!ME) return renderLogin();
    BILLING_LOCKED = !!(me.billing && !me.billing.allowed);
    const was = DCLang.lang; DCLang.init(me.prefs);
    if (DCLang.lang !== was) { location.reload(); return; }
    // Techs, valets and reps get their own desktop console; on a phone they go to their phone app as before
    const crew = ['valet', 'tech', 'rep'].includes(ME.role);
    const onPhone = matchMedia('(max-width: 760px)').matches && !/[?&]desktop\b/.test(location.search);
    if (crew && onPhone) { location.href = ME.role === 'rep' ? '/canvass' : '/driver'; return; }
    META = null;
    const nav = document.getElementById('nav');
    nav.classList.remove('hidden');
    // data-role="admin": admins only · data-crew="tech valet": only those roles · data-also="tech": staff plus those · no attribute: admin + office
    nav.querySelectorAll('a').forEach(a => {
      if (a.id === 'who') return;
      const show = a.dataset.crew ? a.dataset.crew.split(' ').includes(ME.role) : a.dataset.role ? a.dataset.role === ME.role
        : ['admin', 'office'].includes(ME.role) || (a.dataset.also || '').split(' ').includes(ME.role);
      a.classList.toggle('hidden', !show);
    });
    if (crew && (!location.hash || location.hash === '#/')) location.hash = '#/my';
    // office & admin: the menu is split into sections (public/sections.js), and they start on Home
    if (!crew) { if (!document.getElementById('secnav')) Sections.mount(nav, ME.role, me.statusSplit, me.platformOwner); if (!location.hash) history.replaceState(null, '', '#/home'); }
    document.getElementById('who').textContent = ME.name;
    if (me.company) {
      document.getElementById('who').title = me.company.name; document.title = me.company.name + ' · Operations Console';
      // the company's own logo (Settings → Company profile)
      const bimg = document.querySelector('header .brand img'); if (bimg) { bimg.src = '/api/brand/logo'; bimg.alt = me.company.name; }
    }
    // English / Español switch: techs (their pages are translated), and anyone already on Spanish so they can switch back
    const lt = document.getElementById('langtoggle');
    if (ME.role === 'tech' || DCLang.es()) { lt.textContent = DCLang.toggleLabel(); lt.classList.remove('hidden'); lt.onclick = () => DCLang.toggle(); }
    // nav labels a tech sees
    nav.querySelectorAll('a[data-crew="tech"]').forEach(a => { a.textContent = t(a.textContent); });
    const msgLink = nav.querySelector('a[href="#/messages"]'); if (msgLink?.firstChild) msgLink.firstChild.textContent = t('Messages') + ' ';
    document.getElementById('logout').textContent = t('Log out');
    startLive();
    route();
  } catch (e) { $app.innerHTML = '<p>Could not reach the server.</p>'; }
}
start();
