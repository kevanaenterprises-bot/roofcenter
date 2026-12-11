// RTW (ready to work) — like the RTW tab on the Google Sheet.
// A job shows up here once the office enters its AMOUNT APPROVED. The office switches on the yellow highlight:
// "owner, look at this one, don't start yet". Switching the yellow off = cleared to start, recorded as the job's
// Approval date. Synced both ways with the RTW tab on the Google Sheet (row color = the yellow). Delivered jobs drop off.
// Uses helpers from app.js (api, esc, money, toast, fail, $app, ME) and chat.js (DCChat live events).

let RTW_VIEW = 'all', RTW_OFF = null;
const rtwMoney = x => (x === null || x === undefined ? '' : money(x, true));

// The sheet's RTW tab, column for column (A … AH; its blank columns left out).
// edit: how the cell is edited — text | note (long text) | money | date | rc (Y/N/?) | null (worked out, read-only)
const RTW_COLS = [
  { key: 'rtw_customer', label: 'CUSTOMER NAME', edit: 'text', w: 130 },
  { key: 'rtw_car', label: 'CAR', edit: 'text', w: 190 },
  { key: 'rtw_insurance', label: 'INSURANCE', edit: 'text', w: 130 },
  { key: 'est_received', label: 'DATE/TIME EST RECEIVED', edit: 'text', w: 120 },
  { key: 'rtw_on', label: 'DATE/TIME PUT ON THIS LIST', edit: 'text', w: 130, show: r => rtwWhen(r.rtw_on) },
  { key: 'dispatched', label: 'TIME DISPATCHED', edit: 'text', w: 110 },
  { key: 'rtw_tech', label: 'TECH', edit: 'text', w: 90 },
  { key: 'rtw_sales', label: 'SALESMAN', edit: 'text', w: 90 },
  { key: 'rtw_notes', label: 'NOTES', edit: 'note', w: 200 },
  { key: 'adjuster_notes', label: 'ADJUSTER NOTES', edit: 'note', w: 220 },
  { key: 'amount_approved', label: 'AMOUNT APPROVED', edit: 'money', w: 110 },
  { key: 'rtw_after_ded', label: 'AMOUNT AFTER DEDUCTIBLE TAKEN OUT', edit: 'text', w: 110, ph: r => r.calc_after_ded == null ? '' : rtwMoney(r.calc_after_ded), tip: 'Blank = worked out: amount approved minus the deductible (shown in grey)' },
  { key: 'rtw_deductible', label: 'DEDUCTIBLE', edit: 'text', w: 90 },
  { key: 'supp1', label: 'SUPP1', edit: 'money', w: 100 },
  { key: 'supp2', label: 'SUPP2', edit: 'money', w: 100 },
  { key: 'supp3', label: 'SUPP3', edit: 'money', w: 100 },
  { key: 'our_amount', label: 'OUR AMOUNT', edit: 'text', w: 110 },
  { key: 'ins_paid_pct', label: '% INS COMPANY PAID', edit: 'text', w: 80 },
  { key: 'threshold_pct', label: '%THRESHOLD ON DC AMOUNT IN CCC', edit: 'text', w: 100 },
  { key: 'rtw_approved_at', label: 'Approval date', edit: 'text', w: 100, show: r => rtwDay(r.rtw_approved_at), tip: 'Filled in when the yellow is taken off (cleared to start)' },
  { key: 'parts_count', label: 'NUMBER OF PARTS ORDERED', edit: 'text', w: 80 },
  { key: 'panels_painted', label: 'NUMBER OF PANELS PAINTED', edit: 'text', w: 80 },
  { key: 'rc', label: 'R/C Y/N/?', edit: 'rc', w: 60 },
  { key: 'tech_notes', label: 'TECH NOTES', edit: 'note', w: 200 },
  { key: 'rtw_completed', label: 'DATE REPAIRS COMPLETED', edit: 'text', w: 120 },
  { key: 'rtw_days', label: 'DAYS IN REPAIR', edit: 'text', w: 70, ph: r => r.calc_days == null ? '' : String(r.calc_days), tip: 'Blank = worked out from STARTED (or DATE IN) to done or today (shown in grey)' },
  { key: 'rtw_estimate', label: 'OUR ESTIMATE $', edit: 'text', w: 110 },
  { key: 'threshold', label: 'THRESHOLD', edit: 'text', w: 100 },
  { key: 'avc', label: 'AVC', edit: 'text', w: 100 },
  { key: 'carfax', label: 'CARFAX', edit: 'text', w: 100 },
];
// "2026-12-03" → 12/3/2026 (typed values are shown as typed)
const rtwDay = v => { const m = String(v || '').match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : (v || ''); };
// "DATE/TIME PUT ON THIS LIST": stamped by Roof Center (12/3 @ 1:44 PM) or typed / copied from the sheet as-is
const rtwWhen = v => { if (!v) return ''; const t = /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v) : null; return t ? `${t.getMonth() + 1}/${t.getDate()} @ ${t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : v; };
// for sorting: a time from either kind of value (no year on the sheet's = this year)
const rtwTime = v => { if (!v) return Infinity; if (/^\d{4}-/.test(v)) return Date.parse(v);
  const m = String(v).match(/(\d{1,2})\s*[/:]\s*(\d{1,2})(?:\s*@?\s*(\d{1,2})[:/](\d{2})\s*(AM|PM)?)?/i); if (!m) return Infinity;
  let h = Number(m[3] || 0); if (m[5] && /pm/i.test(m[5]) && h < 12) h += 12; if (m[5] && /am/i.test(m[5]) && h === 12) h = 0;
  return new Date(new Date().getFullYear(), Number(m[1]) - 1, Number(m[2]), h, Number(m[4] || 0)).getTime(); };
function rtwCell(c, r) {
  const v = r[c.key];
  if (!c.edit) return `<td class="${c.money ? 'num' : ''}" title="${esc(c.tip || '')}">${c.show ? esc(c.show(r)) : c.money ? rtwMoney(v) : esc(v ?? '')}</td>`;
  const st = c.w ? ` style="width:${c.w}px"` : '';
  if (c.edit === 'note') return `<td><textarea class="rtw-in" data-key="${c.key}" rows="1"${st}>${esc(v || '')}</textarea></td>`;
  if (c.edit === 'rc') return `<td><select class="rtw-in" data-key="${c.key}"><option value=""></option>${['Y', 'N', '?'].map(o => `<option ${v === o ? 'selected' : ''}>${o}</option>`).join('')}</select></td>`;
  if (c.edit === 'date') return `<td><input type="date" class="rtw-in" data-key="${c.key}" value="${esc(v || '')}"${st}></td>`;
  const shown = c.show ? c.show(r) : c.edit === 'money' ? rtwMoney(v) : (v ?? '');
  const ph = c.ph ? ` placeholder="${esc(c.ph(r))}"` : '';
  return `<td class="${c.edit === 'money' ? 'num' : ''}" title="${esc(c.tip || '')}"><input class="rtw-in" data-key="${c.key}" value="${esc(shown)}"${ph}${c.edit === 'money' ? ' inputmode="decimal"' : ''}${st}></td>`;
}

async function renderRtwPage() {
  const { rows } = await api('GET', '/api/rtw');
  const flagged = rows.filter(r => r.flag), cleared = rows.filter(r => !r.flag); // not yellow = go ahead
  const views = { all: ['All', rows], flagged: ['🟨 Waiting on owner', flagged], cleared: ['✓ Cleared to start', cleared] };
  if (!views[RTW_VIEW]) RTW_VIEW = 'all';
  // highlighted jobs first, then in the order they went on the list
  const list = views[RTW_VIEW][1].slice().sort((a, b) => (b.flag - a.flag) || (rtwTime(a.rtw_on) - rtwTime(b.rtw_on)));
  const total = list.reduce((s, r) => s + (Number(r.amount_approved) || 0), 0);
  const ai = RTW_COLS.findIndex(c => c.key === 'amount_approved');

  $app.innerHTML = `
  <div class="page-head"><div><h1>RTW <span class="sub" style="font-weight:400">· ready to work</span></h1>
    <div class="sub">Jobs with an <b>AMOUNT APPROVED</b>. <span class="rtw-chip">Yellow</span> = waiting on the owner — don't start. Switch the yellow <b>off</b> and the techs can start the job. Same list as the <b>RTW</b> tab on the Google Sheet. Click any cell to change it.</div></div></div>
  <div class="card">
    <div class="rtw-tools">
      <div class="rtw-tabs">${Object.entries(views).map(([k, [l, r]]) => `<button class="small ${k === RTW_VIEW ? 'primary' : ''}" data-view="${k}">${l} <b>${r.length}</b></button>`).join('')}</div>
      <form id="rtw-add" class="rtw-add" autocomplete="off" title="Put a job on the RTW list by entering what the insurance company approved">
        <input name="job_no" placeholder="Job #" style="width:90px"><input name="amount" placeholder="Amount approved" inputmode="decimal" style="width:150px">
        <button class="small">＋ Add to RTW</button></form>
    </div>
    ${list.length ? `<div class="rtw-wrap"><table class="rtw">
      <thead><tr><th class="s0" title="Yellow = waiting on the owner. Owner switches it off = go ahead and start">🖍</th><th class="s1">JOB NUMBER</th>
        ${RTW_COLS.map(c => `<th class="${c.money || c.edit === 'money' ? 'num' : ''}" title="${esc(c.tip || '')}">${esc(c.label)}</th>`).join('')}</tr></thead>
      <tbody>${list.map(r => `<tr data-id="${r.id}" class="${r.flag ? 'rtw-flag' : ''}">
        <td class="s0"><label class="rtw-switch" title="${r.flag ? 'Waiting on the owner — switch off to tell the techs to start' : 'Switch on to ask the owner to look before work starts'}"><input type="checkbox" data-flag ${r.flag ? 'checked' : ''}><span></span></label></td>
        <td class="s1"><a href="#/jobs/${r.id}"><b>${esc(r.job_no || '#' + r.id)}</b></a></td>
        ${RTW_COLS.map(c => rtwCell(c, r)).join('')}
      </tr>`).join('')}</tbody>
      <tfoot><tr><td class="s0"></td><td class="s1"><b>${list.length} job${list.length === 1 ? '' : 's'}</b></td><td colspan="${ai}" style="text-align:right">Total approved</td><td class="num"><b>${money(total, true)}</b></td><td colspan="${RTW_COLS.length - ai - 1}"></td></tr></tfoot>
    </table></div>`
    : `<div class="empty">${RTW_VIEW === 'flagged' ? 'Nothing waiting on the owner right now.' : RTW_VIEW === 'cleared' ? 'Nothing cleared to start yet.' : 'No jobs here. Enter an AMOUNT APPROVED on a job (or use ＋ Add to RTW) to put it on this list.'}</div>`}
  </div>`;
  rtwStyle();

  const rerender = () => renderRtwPage().catch(fail);
  $app.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { RTW_VIEW = b.dataset.view; rerender(); });
  const rowOf = el => Number(el.closest('tr').dataset.id);
  $app.querySelectorAll('[data-flag]').forEach(cb => cb.onchange = async () => {
    const tr = cb.closest('tr'); tr.classList.toggle('rtw-flag', cb.checked);
    try {
      await api('PUT', `/api/rtw/${rowOf(cb)}/flag`, { on: cb.checked });
      if (!cb.checked) { toast(`${tr.querySelector('.s1').innerText.trim()} cleared to start`); rerender(); }
    } catch (e) { cb.checked = !cb.checked; tr.classList.toggle('rtw-flag', cb.checked); fail(e); }
  });
  // every cell is edited right in the table, like the sheet; saved when you leave the cell
  $app.querySelectorAll('.rtw-in').forEach(inp => {
    const was = inp.value, note = inp.tagName === 'TEXTAREA';
    inp.onkeydown = e => { if (e.key === 'Enter' && !(note && e.shiftKey)) { e.preventDefault(); inp.blur(); } if (e.key === 'Escape') { inp.value = was; inp.blur(); } };
    if (note) { inp.onfocus = () => { inp.classList.add('open'); }; inp.addEventListener('blur', () => { inp.classList.remove('open'); }); }
    inp.onchange = async () => {
      const key = inp.dataset.key;
      if (key === 'amount_approved' && !inp.value.trim() && !confirm('Clear the amount approved? The job comes off the RTW list.')) { inp.value = was; return; }
      try { await api('PATCH', `/api/jobs/${rowOf(inp)}/cell`, { key, value: inp.value }); toast('Saved'); if (['amount_approved', 'rtw_deductible', 'rtw_on'].includes(key)) rerender(); }
      catch (e) { inp.value = was; fail(e); }
    };
  });
  document.getElementById('rtw-add').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, no = f.job_no.value.trim(), amt = f.amount.value.trim();
    if (!no || !amt) return toast('Enter the job number and the amount approved', true);
    try {
      const hit = await api('GET', `/api/file/lookup?job_no=${encodeURIComponent(no)}`).catch(() => null);
      if (!hit?.id) return toast(`No job ${no}`, true);
      await api('PATCH', `/api/jobs/${hit.id}/cell`, { key: 'amount_approved', value: amt });
      toast(`${hit.label || no} is on the RTW list`); rerender();
    } catch (err) { fail(err); }
  };
  // live: when someone else highlights or approves, refresh (unless someone is typing in a cell here)
  if (RTW_OFF) RTW_OFF();
  RTW_OFF = DCChat.on(ev => {
    if (location.hash !== '#/rtw') { RTW_OFF(); RTW_OFF = null; return; }
    if ((ev.type === 'rtw' || ev.type === 'job') && !document.activeElement?.closest?.('.rtw-in, #rtw-add')) rerender();
  });
}

function rtwStyle() {
  if (document.getElementById('rtw-css')) return;
  const s = document.createElement('style'); s.id = 'rtw-css';
  s.textContent = `
  .rtw-tools { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 12px; }
  .rtw-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
  .rtw-add { display: flex; gap: 6px; align-items: center; margin: 0; }
  .rtw-add input { margin: 0; padding: 6px 8px; }
  .rtw-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table.rtw { border-collapse: collapse; width: 100%; font-size: 13px; }
  table.rtw th { position: sticky; top: 0; background: #f3f4f6; font-size: 11px; text-align: left; padding: 6px; border-bottom: 2px solid #d1d5db; }
  table.rtw td { padding: 5px 6px; border-bottom: 1px solid #e5e7eb; vertical-align: middle; }
  table.rtw th.num, table.rtw td.num { text-align: right; }
  table.rtw td.nowrap { white-space: nowrap; }
  table.rtw td { background: #fff; }
  table.rtw tr.rtw-flag td { background: #fff59d; }
  table.rtw .s0, table.rtw .s1, table.rtw .s2 { position: sticky; z-index: 1; }
  table.rtw th.s0, table.rtw th.s1, table.rtw th.s2 { z-index: 3; }
  table.rtw .s0 { left: 0; min-width: 48px; } table.rtw .s1 { left: 48px; min-width: 64px; box-shadow: 2px 0 0 #e5e7eb; }
  table.rtw th { white-space: normal !important; min-width: 70px; vertical-align: bottom; line-height: 1.2; }
  table.rtw .rtw-in { height: 28px; min-height: 0 !important; margin: 0 !important; padding: 3px 5px; font: inherit; background: transparent; border: 1px solid transparent; border-radius: 4px; min-width: 70px; width: 100%; box-sizing: border-box; }
  table.rtw td.num .rtw-in { text-align: right; }
  table.rtw textarea.rtw-in { resize: none; display: block; min-width: 160px; height: 28px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  table.rtw textarea.rtw-in.open { height: 96px !important; overflow: auto; white-space: pre-wrap; position: relative; z-index: 2; box-shadow: 0 4px 12px rgba(0,0,0,.15); }
  table.rtw .rtw-in::placeholder { color: #9ca3af; }
  table.rtw .rtw-in:hover, table.rtw .rtw-in:focus { border-color: #cbd5e1; background: #fff; }
  .rtw-chip { background: #fff59d; padding: 0 6px; border-radius: 3px; }
  .rtw-switch { position: relative; display: inline-block; width: 38px; height: 22px; cursor: pointer; margin: 0; vertical-align: middle; }
  .rtw-switch input { opacity: 0; width: 0; height: 0; position: absolute; }
  .rtw-switch span { position: absolute; inset: 0; background: #cbd5e1; border-radius: 22px; transition: background .15s; }
  .rtw-switch span::before { content: ''; position: absolute; width: 16px; height: 16px; left: 3px; top: 3px; background: #fff; border-radius: 50%; transition: transform .15s; box-shadow: 0 1px 2px rgba(0,0,0,.3); }
  .rtw-switch input:checked + span { background: #eab308; }
  .rtw-switch input:checked + span::before { transform: translateX(16px); }
  .rtw-switch input:disabled + span { cursor: not-allowed; opacity: .8; }
  .rtw-switch input:focus-visible + span { outline: 2px solid #2563eb; outline-offset: 2px; }
  `;
  document.head.appendChild(s);
}
