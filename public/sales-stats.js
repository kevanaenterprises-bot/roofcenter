// Office console: Sales stats — the sales team's daily DRS / HOME / N/N / SIGNED, laid out like the old SALES STATS sheet:
// one rep at a time, weeks down the page with Monday–Sunday across, weekly totals and a MONTHLY line after each month,
// plus a team summary with the same ratios as the sheet's SALES TEAM SUMMARY tab.
// Uses helpers from app.js (api, esc, toast, fail, $app, ME, META).
const SS = { view: 'team', months: 3, end: null, period: 'year', from: '', to: '', data: null, rep: null };
const SS_F = ['doors', 'home', 'nn', 'cars'];
const SS_L = { doors: 'DRS', home: 'HOME', nn: 'N/N', cars: 'SIGNED' };
const SS_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ssD = s => new Date(s + 'T12:00:00Z');
const ssS = d => d.toISOString().slice(0, 10);
const ssAdd = (s, n) => { const d = ssD(s); d.setUTCDate(d.getUTCDate() + n); return ssS(d); };
const ssMonday = s => ssAdd(s, -((ssD(s).getUTCDay() + 6) % 7));
const ssMonthEnd = ym => { const [y, m] = ym.split('-').map(Number); return ssS(new Date(Date.UTC(y, m, 0, 12))); };
const ssAddMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1, 12)); return ssS(d).slice(0, 7); };
const ssMonthName = ym => `${SS_MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const ssPct = (a, b) => (b ? (a / b * 100).toFixed(2) + '%' : '—');
const ssNum = n => Number(n || 0).toLocaleString('en-US');
const ssSum = (days, from, to) => { const t = { doors: 0, home: 0, nn: 0, cars: 0, days: 0 }; for (const [d, c] of Object.entries(days || {})) if (d >= from && d <= to) { SS_F.forEach(f => (t[f] += c[f] || 0)); if (SS_F.some(f => c[f])) t.days++; } return t; };

function ssPeriodRange(p) {
  const t = META.today, y = t.slice(0, 4);
  if (p === 'week') return [ssMonday(t), t];
  if (p === 'month') return [t.slice(0, 8) + '01', t];
  if (p === '30d') return [ssAdd(t, -29), t];
  if (p === 'year') return [y + '-01-01', t];
  if (p === 'lastyear') return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  if (p === 'all') return ['2000-01-01', t];
  return [SS.from || ssAdd(t, -29), SS.to || t];
}

async function renderSalesStats() {
  SS.end ??= META.today.slice(0, 7);
  const staff = ['admin', 'office'].includes(ME.role);
  let from, to;
  if (SS.view === 'team') [from, to] = ssPeriodRange(SS.period);
  else { from = ssMonday(ssAddMonths(SS.end, -(SS.months - 1)) + '-01'); to = ssAdd(ssMonday(ssMonthEnd(SS.end)), 6); }
  const q = new URLSearchParams({ from, to }); if (SS.view !== 'team') q.set('rep', SS.view);
  const d = SS.data = await api('GET', '/api/sales-stats?' + q);
  if (SS.view !== 'team' && !d.reps.some(r => r.key === SS.view)) d.reps.push({ key: SS.view, name: SS.view.slice(2) });
  const g = d.goals;
  $app.innerHTML = `
  <div class="page-head"><div><h1>Sales stats</h1><div class="sub">Doors, home, N/N and sign-ups per rep per day: the same columns as the sales stats sheet. <b>DRS</b>, <b>HOME</b> and <b>SIGNED</b> count themselves from the <a href="#/canvass">canvassing app</a>; <b>N/N</b> is tapped in by the rep on their phone. ${staff ? 'Click any number to change it; clear it to go back to the count.' : ''}</div></div>
    <div class="actions"><a class="btn" href="#/canvass">Canvassing</a></div></div>
  <div class="card" style="padding:10px 14px"><div class="seg" id="ss-reps" style="flex-wrap:wrap">
    <button data-v="team" class="${SS.view === 'team' ? 'on' : ''}">Team summary</button>
    ${d.reps.map(r => `<button data-v="${esc(r.key)}" class="${SS.view === r.key ? 'on' : ''}">${esc(r.name)}${r.key.startsWith('n:') ? ' <span class="muted" title="From the old sheet — no login yet">*</span>' : ''}</button>`).join('')}
  </div></div>
  <div id="ss-body"></div>`;
  document.querySelectorAll('#ss-reps [data-v]').forEach(b => b.onclick = () => { SS.view = b.dataset.v; renderSalesStats().catch(fail); });
  if (SS.view === 'team') ssTeam(d, from, to, staff); else ssRep(d, from, to, staff);
}

// ---------- team summary (the SALES TEAM SUMMARY tab) ----------
function ssTeam(d, from, to, staff) {
  const rows = d.reps.map(r => ({ ...r, ...ssSum(d.days[r.key], from, to) })).filter(r => SS_F.some(f => r[f]) || r.key.startsWith('u:'));
  rows.sort((a, b) => b.cars - a.cars || b.doors - a.doors || a.name.localeCompare(b.name));
  const tot = rows.reduce((t, r) => (SS_F.forEach(f => (t[f] += r[f])), t), { doors: 0, home: 0, nn: 0, cars: 0 });
  const ratios = r => `<td class="r">${ssPct(r.home, r.doors)}</td><td class="r">${ssPct(r.nn, r.home)}</td><td class="r">${ssPct(r.cars, r.nn)}</td><td class="r">${ssPct(r.cars, r.home)}</td><td class="r">${ssPct(r.cars, r.doors)}</td><td class="r">${ssPct(r.nn, r.doors)}</td>`;
  const periods = [['week', 'This week'], ['month', 'This month'], ['30d', '30 days'], ['year', 'This year'], ['lastyear', 'Last year'], ['all', 'All time'], ['custom', 'Pick dates']];
  const named = d.reps.filter(r => r.key.startsWith('n:'));
  document.getElementById('ss-body').innerHTML = `
  <div class="card">
    <div class="toolbar" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
      <h2 style="margin:0">Team summary · ${SS.period === 'all' ? 'all time' : `${fmtDate(from)} – ${fmtDate(to)}`}</h2>
      <div class="seg" id="ss-per">${periods.map(([k, l]) => `<button data-p="${k}" class="${SS.period === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    ${SS.period === 'custom' ? `<div class="row" style="max-width:420px"><div><label>From<input type="date" id="ss-from" value="${from}"></label></div><div><label>To<input type="date" id="ss-to" value="${to}"></label></div></div>` : ''}
    <div class="table-wrap"><table><tr><th>Rep</th><th class="r">DOORS</th><th class="r">HOME</th><th class="r">N/N</th><th class="r">SIGNED</th><th class="r">Days out</th>
      <th class="r">HOME/ DR</th><th class="r">NN/ HOME</th><th class="r">SIGNED/NN</th><th class="r">SIGNED/ HOME</th><th class="r">SIGNED/ DRS</th><th class="r">NN/DOOR</th></tr>
      ${rows.map(r => `<tr><td><a href="#" data-rep="${esc(r.key)}">${esc(r.name)}</a>${r.key.startsWith('n:') ? ' <span class="muted">*</span>' : ''}</td>
        <td class="r num">${ssNum(r.doors)}</td><td class="r num">${ssNum(r.home)}</td><td class="r num">${ssNum(r.nn)}</td><td class="r num"><b>${ssNum(r.cars)}</b></td><td class="r muted">${r.days}</td>${ratios(r)}</tr>`).join('')}
      <tr style="border-top:2px solid var(--line, #ddd)"><td><b>Team</b></td><td class="r num"><b>${ssNum(tot.doors)}</b></td><td class="r num"><b>${ssNum(tot.home)}</b></td><td class="r num"><b>${ssNum(tot.nn)}</b></td><td class="r num"><b>${ssNum(tot.cars)}</b></td><td></td>${ratios(tot)}</tr>
    </table></div>
    <p class="help">HOME/DR = home ÷ doors · NN/HOME = N/N ÷ home · SIGNED/NN = sign-ups ÷ N/N · SIGNED/HOME = sign-ups ÷ home · SIGNED/DRS = sign-ups ÷ doors · NN/DOOR = N/N ÷ doors.${named.length ? ' * = from the old sheet, with no login yet.' : ''}</p>
  </div>
  ${ME.role === 'admin' ? `<div class="grid two" style="align-items:start">
    <div class="card"><h2>Daily goals</h2>
      <div class="row"><div><label>DRS<input id="g-doors" type="number" min="0" value="${d.goals.doors}"></label></div><div><label>HOME<input id="g-home" type="number" min="0" value="${d.goals.home}"></label></div><div><label>N/N<input id="g-nn" type="number" min="0" value="${d.goals.nn}"></label></div></div>
      <div class="actions"><button class="primary" id="g-save">Save goals</button></div>
      <p class="help">Shown in the column headers. A day that reaches the goal is shaded green.</p></div>
    ${named.length ? `<div class="card"><h2>Old-sheet names without a login</h2>
      <p class="help">When one of these people gets a login (Users → Rep role), link them here and their history moves onto it.</p>
      ${named.map(r => `<div class="row" style="align-items:center"><div style="flex:1"><b>${esc(r.name)}</b></div><div style="flex:2"><select data-link="${esc(r.key)}" style="margin:0"><option value="">Link to login…</option>${(SS.users || []).map(u => `<option value="u:${u.id}">${esc(u.name)}</option>`).join('')}</select></div></div>`).join('')}
    </div>` : ''}
  </div>` : ''}`;
  document.querySelectorAll('#ss-per [data-p]').forEach(b => b.onclick = () => { SS.period = b.dataset.p; renderSalesStats().catch(fail); });
  document.querySelectorAll('[data-rep]').forEach(a => a.onclick = e => { e.preventDefault(); SS.view = a.dataset.rep; renderSalesStats().catch(fail); });
  const cf = document.getElementById('ss-from'), ct = document.getElementById('ss-to');
  if (cf) [cf, ct].forEach(i => i.onchange = () => { SS.from = cf.value; SS.to = ct.value; if (SS.from && SS.to) renderSalesStats().catch(fail); });
  const gs = document.getElementById('g-save');
  if (gs) gs.onclick = async () => { try { await api('PUT', '/api/sales-stats/goals', { doors: document.getElementById('g-doors').value, home: document.getElementById('g-home').value, nn: document.getElementById('g-nn').value }); toast('Goals saved'); renderSalesStats().catch(fail); } catch (e) { fail(e); } };
  if (ME.role === 'admin' && named.length && !SS.users) api('GET', '/api/users').then(u => { SS.users = (u.users || u).filter(x => x.active !== 0); renderSalesStats().catch(fail); }).catch(() => (SS.users = []));
  document.querySelectorAll('[data-link]').forEach(s => s.onchange = async () => {
    if (!s.value) return;
    const name = s.closest('.row').querySelector('b').textContent, login = s.options[s.selectedIndex].text;
    if (!confirm(`Move ${name}'s history from the old sheet onto ${login}'s login?`)) { s.value = ''; return; }
    try { const r = await api('POST', '/api/sales-stats/link', { from: s.dataset.link, to: s.value }); toast(`${r.moved} days moved${r.kept ? `, ${r.kept} kept (the login already had them)` : ''}`); renderSalesStats().catch(fail); } catch (e) { fail(e); }
  });
}

// ---------- one rep (a rep's tab on the sheet) ----------
function ssRep(d, from, to, staff) {
  const key = SS.view, days = d.days[key] || {}, g = d.goals, rep = d.reps.find(r => r.key === key);
  const hdr = f => `${SS_L[f]}${g[f] ? ` (${g[f]})` : ''}`;
  const cell = (day, f) => {
    const c = days[day] || {}, v = c[f] || 0, set = c.typed && c.typed[f], met = g[f] && v >= g[f], future = day > META.today;
    return `<td class="r num ss-c${set ? ' ss-set' : ''}${met ? ' ss-met' : ''}${future ? ' ss-future' : ''}" data-day="${day}" data-f="${f}" title="${esc(set ? 'Typed in (clear it to go back to the count)' : c.set && c.set[f] ? 'From the old sales stats sheet' : f === 'nn' ? 'Tapped in by the rep' : 'Counted from the canvassing app')}">${v ? ssNum(v) : ''}</td>`;
  };
  const tcells = (t, cls = '') => SS_F.map(f => `<td class="r num ${cls}"><b>${t[f] ? ssNum(t[f]) : '0'}</b></td>`).join('');
  let body = '', mon = from;
  const all = ssSum(days, from, to);
  while (mon <= to) {
    const sun = ssAdd(mon, 6), wk = ssSum(days, mon, sun);
    body += `<tr><td style="white-space:nowrap"><b>${Number(mon.slice(8))} ${SS_MON[Number(mon.slice(5, 7)) - 1]}</b> – ${Number(sun.slice(8))} ${SS_MON[Number(sun.slice(5, 7)) - 1]}</td>${tcells(wk, 'ss-wk')}
      ${Array.from({ length: 7 }, (_, i) => SS_F.map(f => cell(ssAdd(mon, i), f)).join('')).join('')}</tr>`;
    const next = ssAdd(mon, 7);
    if (next.slice(0, 7) !== mon.slice(0, 7) || next > to) {
      const ym = mon.slice(0, 7), mt = ssSum(days, ym + '-01', ssMonthEnd(ym));
      body += `<tr class="ss-month"><td><b>MONTHLY · ${ssMonthName(ym)}</b></td>${tcells(mt)}<td colspan="28" class="muted" style="font-size:12px">${mt.days} day${mt.days === 1 ? '' : 's'} out${mt.days ? ` · per day out: ${ssNum(Math.round(mt.doors / mt.days))} doors, ${ssNum(Math.round(mt.home / mt.days))} home, ${(mt.nn / mt.days).toFixed(1)} N/N` : ''} · HOME/DR ${ssPct(mt.home, mt.doors)} · SIGNED/DRS ${ssPct(mt.cars, mt.doors)}</td></tr>`;
    }
    mon = next;
  }
  const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
  document.getElementById('ss-body').innerHTML = `
  <style>
    .ss-tbl td, .ss-tbl th { padding: 4px 6px; font-size: 13px; border-left: 1px solid var(--line, #e5e7eb) }
    .ss-tbl th { position: sticky; top: 0; background: var(--card, #fff); z-index: 1; text-align: center }
    .ss-tbl td.ss-c { min-width: 34px; cursor: ${staff ? 'pointer' : 'default'} }
    .ss-tbl td.ss-c:hover { outline: ${staff ? '2px solid var(--navy, #1f3a5f)' : 'none'} }
    .ss-tbl td.ss-set { color: #1d4ed8; font-style: italic }
    .ss-tbl td.ss-met { background: rgba(34, 160, 80, .14) }
    .ss-tbl td.ss-future { background: rgba(0, 0, 0, .03) }
    .ss-tbl td.ss-wk { background: rgba(31, 58, 95, .06) }
    .ss-tbl tr.ss-month td { background: rgba(31, 58, 95, .12); border-top: 2px solid var(--navy, #1f3a5f) }
    .ss-tbl .ss-day1 { border-left: 2px solid #999 }
    .ss-tbl input { width: 56px; margin: 0; padding: 2px 4px; text-align: right }
  </style>
  <div class="grid tiles">
    <div class="tile"><div class="label">Doors</div><div class="value">${ssNum(all.doors)}</div><div class="hint">${all.days} days out</div></div>
    <div class="tile"><div class="label">Home</div><div class="value">${ssNum(all.home)}</div><div class="hint">HOME/DR ${ssPct(all.home, all.doors)}</div></div>
    <div class="tile"><div class="label">N/N</div><div class="value">${ssNum(all.nn)}</div><div class="hint">NN/HOME ${ssPct(all.nn, all.home)}</div></div>
    <div class="tile"><div class="label">Signed</div><div class="value">${ssNum(all.cars)}</div><div class="hint">SIGNED/DRS ${ssPct(all.cars, all.doors)} · SIGNED/NN ${ssPct(all.cars, all.nn)}</div></div>
  </div>
  <div class="card">
    <div class="toolbar" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
      <h2 style="margin:0">${esc(rep?.name || '')}${key.startsWith('n:') ? ' <span class="muted" style="font-size:13px;font-weight:400">(from the old sheet, no login yet)</span>' : ''}</h2>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <button id="ss-prev">◀</button><b>${SS.months > 1 ? `${ssMonthName(ssAddMonths(SS.end, -(SS.months - 1)))} – ` : ''}${ssMonthName(SS.end)}</b><button id="ss-next" ${SS.end >= META.today.slice(0, 7) ? 'disabled' : ''}>▶</button>
        <button id="ss-now">This month</button>
        <select id="ss-months" style="width:auto;margin:0">${[1, 3, 6, 12].map(n => `<option value="${n}" ${SS.months === n ? 'selected' : ''}>${n} month${n > 1 ? 's' : ''}</option>`).join('')}</select>
      </div></div>
    <div class="table-wrap" style="max-height:72vh;overflow:auto"><table class="ss-tbl">
      <tr><th rowspan="2">Week</th><th colspan="4">WEEKLY TOTAL</th>${DAYS.map(x => `<th colspan="4" class="ss-day1">${x}</th>`).join('')}</tr>
      <tr>${SS_F.map(f => `<th>${hdr(f)}</th>`).join('')}${DAYS.map(() => SS_F.map((f, i) => `<th class="${i ? '' : 'ss-day1'}">${hdr(f)}</th>`).join('')).join('')}</tr>
      ${body}
    </table></div>
    <p class="help">Black = counted from the canvassing app (N/N is tapped in by the rep), or brought over from the old sheet. <span style="color:#1d4ed8;font-style:italic">Blue</span> = typed in${staff ? '. Click a number to change it, or clear it to go back to the count' : ''}. Green = reached the daily goal.</p>
  </div>`;
  document.getElementById('ss-prev').onclick = () => { SS.end = ssAddMonths(SS.end, -SS.months); renderSalesStats().catch(fail); };
  document.getElementById('ss-next').onclick = () => { const n = ssAddMonths(SS.end, SS.months), max = META.today.slice(0, 7); SS.end = n > max ? max : n; renderSalesStats().catch(fail); };
  document.getElementById('ss-now').onclick = () => { SS.end = META.today.slice(0, 7); renderSalesStats().catch(fail); };
  document.getElementById('ss-months').onchange = e => { SS.months = Number(e.target.value); renderSalesStats().catch(fail); };
  // the day columns: first column of each day gets a heavier left border
  document.querySelectorAll('.ss-tbl tr').forEach(tr => [...tr.querySelectorAll('td.ss-c')].forEach((td, i) => { if (i % 4 === 0) td.classList.add('ss-day1'); }));
  if (!staff) return;
  document.querySelectorAll('.ss-tbl td.ss-c').forEach(td => td.onclick = () => {
    if (td.querySelector('input')) return;
    const { day, f } = td.dataset, c = days[day] || {}, typed = !!(c.set && c.set[f]);
    td.innerHTML = `<input inputmode="numeric" value="${c[f] || ''}" placeholder="${c[f] || 0}">`;
    const inp = td.querySelector('input'); inp.focus(); inp.select();
    let done = false;
    const save = async () => {
      if (done) return; done = true;
      const v = inp.value.trim();
      // unchanged, or cleared a number that was counted (nothing to go back to) → just redraw
      if (v === String(c[f] || '') || (v === '' && !typed)) return ssRep(d, from, to, staff);
      try { const r = await api('PUT', '/api/sales-stats/cell', { rep: key, day, field: f, value: v }); days[day] = r.day; ssRep(d, from, to, staff); }
      catch (e) { fail(e); ssRep(d, from, to, staff); }
    };
    inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { done = true; ssRep(d, from, to, staff); } };
    inp.onblur = save;
  });
}
