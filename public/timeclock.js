// Time clock — office console: the ⏱ button in the top menu (everyone) and the Time clock page (admins).
// Uses helpers from app.js (api, esc, toast, fail, ME, route) and modal() from integrations.js.

// ---------- ⏱ menu button ----------
async function refreshClockButton() {
  const b = document.getElementById('clockbtn');
  if (!b || !ME || !['admin', 'office'].includes(ME.role)) return;
  b.classList.remove('hidden');
  const s = await DCClock.badge();
  if (!s) return;
  b.textContent = s.text;
  b.classList.toggle('clock-on', s.on && !s.warn);
  b.classList.toggle('clock-warn', !!s.warn);
}
function openClockModal() {
  const m = modal('<h2>⏱ Time clock</h2><div id="clockbox"><p class="muted">Loading…</p></div>');
  DCClock.mount(m.el.querySelector('#clockbox'), { source: 'console', toast, onChange: refreshClockButton });
}
(function initClockButton() {
  const nav = document.getElementById('nav');
  // Sits right after Labor in the menu (before Users); falls back to before the account name
  const before = nav && (nav.querySelector('a[href="#/users"]') || document.getElementById('who'));
  if (!nav || document.getElementById('clockbtn')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'clockbtn'; b.className = 'link clockbtn hidden'; b.textContent = '⏱ Clock';
  b.onclick = openClockModal;
  nav.insertBefore(b, before || null);
  const wait = setInterval(() => { if (typeof ME !== 'undefined' && ME) { clearInterval(wait); refreshClockButton(); setInterval(refreshClockButton, 60000); } }, 500);
})();

// ---------- Time clock page (admins) ----------
const TC = { week: null, open: new Set() };
const hrs = m => (m == null ? '—' : (m / 60).toFixed(2));
const mapLink = p => p && p.lat != null ? `<a href="https://maps.google.com/?q=${p.lat},${p.lng}" target="_blank" title="${esc(p.accuracy ? '±' + Math.round(p.accuracy * 3.28) + ' ft' : '')}">📍</a>` : '';
const punchCell = p => !p ? '<span class="muted">—</span>'
  : `<span class="${p.flagged ? 'tc-flag' : ''}" title="${esc([p.site && (p.distance_m != null ? `${p.site}, ${Math.round(p.distance_m * 3.28)} ft away` : p.site), p.flag_reason, p.note, p.added_by && 'Added by ' + p.added_by, p.edited_by && 'Changed by ' + p.edited_by].filter(Boolean).join(' · '))}">${esc(p.time)}</span>
     ${mapLink(p)}${p.flagged ? ' <span class="tc-flag" title="' + esc(p.flag_reason || '') + '">⚑</span>' : ''}${p.added_by || p.edited_by ? ' <span class="muted" title="Fixed by the office">✎</span>' : ''}
     <button class="link small" data-edit="${p.id}" title="Fix this punch">edit</button>`;

async function renderTimeclock() {
  if (ME.role !== 'admin') { location.hash = '#/'; return; }
  const q = TC.week ? '?week=' + TC.week : '';
  const d = await api('GET', '/api/clock/timesheet' + q);
  TC.week = d.week;
  const dayName = s => new Date(s + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
  const shiftsTable = w => `<tr class="tc-detail"><td colspan="${d.days.length + 4}">
      ${w.shifts.length ? `<table class="tc-shifts"><tr><th>Day</th><th>Clock in</th><th>Lunch out</th><th>Lunch in</th><th>Clock out</th><th class="r">Lunch</th><th class="r">Hours</th><th>Notes</th></tr>
        ${w.shifts.map(s => `<tr><td>${dayName(s.date)}</td><td>${punchCell(s.in || (s.orphan?.kind === 'in' ? s.orphan : null))}</td><td>${punchCell(s.lunch_out)}</td><td>${punchCell(s.lunch_in)}</td>
          <td>${s.out ? punchCell(s.out) : s.open ? '<span class="badge b-ok">On the clock</span>' : '<span class="badge b-overdue">Missing</span>'}</td>
          <td class="r">${s.lunch_min ? s.lunch_min + 'm' : ''}</td><td class="r num">${hrs(s.worked_min)}</td>
          <td class="help" style="max-width:280px">${esc(s.flags.join(' · '))}</td></tr>`).join('')}</table>` : '<p class="muted" style="margin:6px 0">No punches this week.</p>'}
      <button class="small" data-add="${w.user.id}" data-name="${esc(w.user.name)}">＋ Add a missed punch</button></td></tr>`;
  $app.innerHTML = `
  <div class="page-head"><div><h1>Time clock</h1><div class="sub">Clock-ins from the valet app and the office console, with GPS. Overtime is anything over 40 hours Monday–Sunday.</div></div>
    <div class="actions"><a class="btn primary" href="/api/clock/export.csv?week=${d.week}">Download CSV for payroll</a></div></div>
  <div class="card">
    <div class="toolbar"><button class="small" id="tc-prev">‹ Prev</button><b style="margin:0 8px">Week of ${new Date(d.week + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</b><button class="small" id="tc-next">Next ›</button>
      <button class="small" id="tc-this" style="margin-left:6px">This week</button>
      <span style="margin-left:auto" class="muted">${d.on_clock.length ? 'On the clock now: ' + d.on_clock.map(x => `<b>${esc(x.name)}</b>${x.status === 'lunch' ? ' (lunch)' : x.stale ? ' <span class="tc-flag">(forgot to clock out?)</span>' : ''}`).join(', ') : 'Nobody is on the clock right now.'}</span></div>
    <div class="table-wrap"><table class="tc">
      <tr><th>Person</th>${d.days.map(x => `<th class="r">${dayName(x)}</th>`).join('')}<th class="r">Total</th><th class="r">Overtime</th><th></th></tr>
      ${d.people.map(w => `<tr class="click" data-person="${w.user.id}"><td><b>${esc(w.user.name)}</b> <span class="muted">${esc(w.user.role)}</span></td>
        ${d.days.map(x => `<td class="r num">${w.days[x] ? hrs(w.days[x]) : ''}</td>`).join('')}
        <td class="r num"><b>${hrs(w.total_min)}</b></td><td class="r num">${w.overtime_min ? `<b class="tc-flag">${hrs(w.overtime_min)}</b>` : ''}</td>
        <td>${w.flags ? `<span class="tc-flag">⚑ ${w.flags}</span>` : ''}</td></tr>
        ${TC.open.has(w.user.id) ? shiftsTable(w) : ''}`).join('') || `<tr><td colspan="${d.days.length + 4}" class="muted">No valets or office staff yet.</td></tr>`}
    </table></div>
    <p class="help">Click a person to see each punch. 📍 opens where the punch happened. ⚑ = flagged (far from a shop, no location, or a missed punch). Fixes need a reason and are kept in the change log.</p>
  </div>
  <div class="card"><h2>Shop locations</h2>
    <p class="muted" style="margin-top:0">Punches farther than the distance below from every shop are flagged (they still count). ${d.sites.length ? '' : '<b>No shop locations yet — add one so off-site punches get flagged.</b>'}</p>
    <div id="tc-sites">${d.sites.map((s, i) => `<div class="row tc-site" data-i="${i}" style="align-items:end">
      <div><label>Name<input data-f="name" value="${esc(s.name)}"></label></div><div><label>Latitude<input data-f="lat" value="${s.lat}"></label></div>
      <div><label>Longitude<input data-f="lng" value="${s.lng}"></label></div><div style="max-width:150px"><label>Within (feet)<input data-f="radius_ft" type="number" value="${s.radius_ft}"></label></div>
      <div style="flex:none"><a class="btn small" href="https://maps.google.com/?q=${s.lat},${s.lng}" target="_blank">📍</a> <button class="small danger" data-rm="${i}">Remove</button></div></div>`).join('')}</div>
    <div class="actions" style="margin-top:8px"><button class="small" id="tc-here">＋ Add where I am now</button><button class="small" id="tc-blank">＋ Add by coordinates</button><button class="small primary" id="tc-save">Save locations</button></div>
    <p class="help">Coordinates: in Google Maps, right-click the shop and click the numbers at the top to copy them (e.g. <code>33.4484, -112.0740</code>) — paste them into Latitude.</p>
  </div>
  <div class="card"><details id="tc-log"><summary style="cursor:pointer;font-weight:700">Change log</summary><div class="muted">Loading…</div></details></div>`;

  const go = w => { TC.week = w; renderTimeclock().catch(fail); };
  const shift = n => { const x = new Date(d.week + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  document.getElementById('tc-prev').onclick = () => go(shift(-7));
  document.getElementById('tc-next').onclick = () => go(shift(7));
  document.getElementById('tc-this').onclick = () => go(null);
  $app.querySelectorAll('[data-person]').forEach(r => r.onclick = () => { const id = Number(r.dataset.person); TC.open.has(id) ? TC.open.delete(id) : TC.open.add(id); renderTimeclock().catch(fail); });
  const all = d.people.flatMap(w => w.shifts.flatMap(s => [s.in, s.lunch_out, s.lunch_in, s.out, s.orphan].filter(Boolean).map(p => ({ ...p, person: w.user.name }))));
  $app.querySelectorAll('[data-edit]').forEach(b => b.onclick = e => { e.stopPropagation(); editPunch(all.find(p => p.id === Number(b.dataset.edit)), d.kinds); });
  $app.querySelectorAll('[data-add]').forEach(b => b.onclick = e => { e.stopPropagation(); addPunch(Number(b.dataset.add), b.dataset.name, d.kinds); });

  // shop locations
  const sitesNow = () => [...document.querySelectorAll('.tc-site')].map(r => {
    const g = f => r.querySelector(`[data-f="${f}"]`).value.trim();
    let lat = g('lat'), lng = g('lng');
    const both = lat.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/); // "33.44, -112.07" pasted into one box
    if (both) { lat = both[1]; lng = both[2]; }
    return { name: g('name'), lat: Number(lat), lng: Number(lng), radius_ft: Number(g('radius_ft')) || 500 };
  });
  const saveSites = async list => { try { await api('PUT', '/api/clock/sites', { sites: list }); toast('Shop locations saved'); renderTimeclock().catch(fail); } catch (e) { fail(e); } };
  document.getElementById('tc-save').onclick = () => saveSites(sitesNow());
  $app.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => saveSites(sitesNow().filter((_, i) => i !== Number(b.dataset.rm))));
  document.getElementById('tc-blank').onclick = () => {
    const name = prompt('Name of the shop (e.g. "Phoenix shop" or "Dallas shop")'); if (!name) return;
    const c = prompt('Paste its coordinates from Google Maps (e.g. 33.4484, -112.0740)'); if (!c) return;
    const m = c.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/); if (!m) return toast("Those don't look like coordinates — they should look like 33.4484, -112.0740", true);
    saveSites([...sitesNow(), { name, lat: Number(m[1]), lng: Number(m[2]), radius_ft: 500 }]);
  };
  document.getElementById('tc-here').onclick = async () => {
    const name = prompt('Name of this shop (e.g. "Phoenix shop")'); if (!name) return;
    toast('Getting your location…');
    const loc = await DCClock.locate();
    if (loc.error) return toast(`Couldn't get your location (${loc.error}). Use "Add by coordinates" instead.`, true);
    if (loc.accuracy > 300 && !confirm(`Your computer's location is only accurate to about ${Math.round(loc.accuracy * 3.28)} ft. Use it anyway? (A phone at the shop is more precise, or use "Add by coordinates".)`)) return;
    saveSites([...sitesNow(), { name, lat: loc.lat, lng: loc.lng, radius_ft: 500 }]);
  };
  document.getElementById('tc-log').addEventListener('toggle', async e => {
    if (!e.target.open) return;
    const rows = await api('GET', '/api/clock/changes');
    e.target.querySelector('div').outerHTML = rows.length ? `<table>${rows.map(r => `<tr><td class="muted" style="white-space:nowrap">${fmtStamp(r.at)}</td><td><b>${esc(r.user_name || '')}</b></td><td>${esc(r.change)}</td><td class="muted">${esc(r.by_name || '')}</td></tr>`).join('')}</table>` : '<p class="muted">No changes yet.</p>';
  }, { once: true });
}

function editPunch(p, kinds) {
  if (!p) return;
  const m = modal(`<h2>Fix a punch · ${esc(p.person)}</h2>
    <form id="ep">
      <div class="row"><div><label>Type<select name="kind">${Object.entries(kinds).map(([k, l]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
        <div><label>Date &amp; time <span class="muted">(${esc(p.tz)})</span><input type="datetime-local" name="local" value="${esc(p.local)}" required></label></div></div>
      ${p.lat != null ? `<p class="help">Punched ${p.site ? `${p.distance_m != null ? Math.round(p.distance_m * 3.28) + ' ft from ' : 'near '}${esc(p.site)}` : 'here'} ${mapLink(p)}${p.flag_reason ? ' · ⚑ ' + esc(p.flag_reason) : ''}. The GPS location isn't changed.</p>` : `<p class="help">${esc(p.flag_reason || 'No location on this punch.')}</p>`}
      <label>Reason for the change *<input name="note" required placeholder='e.g. "Forgot to clock out — left at 5:30"'></label>
      <div class="actions"><button class="primary">Save</button><button type="button" class="danger" id="ep-del" style="margin-left:auto">Remove punch</button></div>
    </form>`);
  const f = m.el.querySelector('#ep');
  f.onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/clock/punches/' + p.id, Object.fromEntries(new FormData(f))); m.close(); toast('Punch updated'); renderTimeclock().catch(fail); } catch (err) { fail(err); } };
  m.el.querySelector('#ep-del').onclick = async () => {
    const reason = f.note.value.trim() || prompt('Reason for removing this punch?'); if (!reason) return;
    try { await api('DELETE', `/api/clock/punches/${p.id}?reason=${encodeURIComponent(reason)}`); m.close(); toast('Punch removed'); renderTimeclock().catch(fail); } catch (err) { fail(err); }
  };
}
function addPunch(userId, name, kinds) {
  const now = new Date(), pad = n => String(n).padStart(2, '0');
  const local = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const m = modal(`<h2>Add a missed punch · ${esc(name)}</h2>
    <form id="ap"><div class="row"><div><label>Type<select name="kind">${Object.entries(kinds).map(([k, l]) => `<option value="${k}" ${k === 'out' ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
      <div><label>Date &amp; time<input type="datetime-local" name="local" value="${local}" required></label></div>
      <div><label>Time zone<select name="tz"><option value="America/Phoenix">Arizona</option><option value="America/Chicago">Texas (Central)</option></select></label></div></div>
      <label>Reason *<input name="note" required placeholder='e.g. "Forgot to clock out — left at 5:30"'></label>
      <div class="actions"><button class="primary">Add punch</button></div></form>`);
  const f = m.el.querySelector('#ap');
  f.tz.value = Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Chicago' ? 'America/Chicago' : 'America/Phoenix';
  f.onsubmit = async e => { e.preventDefault(); try { await api('POST', '/api/clock/punches', { user_id: userId, ...Object.fromEntries(new FormData(f)) }); m.close(); toast('Punch added'); renderTimeclock().catch(fail); } catch (err) { fail(err); } };
}
