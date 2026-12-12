// Office console: Canvassing page — the reps' map, territories and leaderboard.
// Uses helpers from app.js (api, esc, toast, fail, fmtDate, money) and integrations.js (modal).
const CVA = { cfg: null, map: null, doors: null, terr: null, terrs: [], filters: { rep: '', status: '', since: '', trail: (() => { try { return localStorage.getItem('cv_trail') ?? '0'; } catch { return '0'; } })() }, period: 'week', hist: { rep: 'all', period: '30d' }, compTimer: null };

async function renderCanvassAdmin() {
  CVA.cfg ??= await api('GET', '/api/canvass/config');
  CVMap.setStatuses(CVA.cfg.statuses);
  if (CVA.map) { CVA.radar?.clear(); CVA.map.remove(); CVA.map = null; }
  const [today, week] = await Promise.all([api('GET', '/api/canvass/leaderboard?period=today'), api('GET', '/api/canvass/leaderboard?period=week')]);
  const sum = (r, k) => r.rows.reduce((a, x) => a + x[k], 0);
  const reps = CVA.cfg.reps;
  $app.innerHTML = `
  <div class="page-head"><div><h1>Canvassing</h1><div class="sub">Door knocking by your sales reps. Reps use the phone app at <b>${esc(location.origin)}/canvass</b>; add them under <a href="#/users">Users</a> with the <b>Rep</b> role.</div></div>
    <div class="actions"><a class="btn" href="#/sales-stats">📊 Sales stats</a><a class="btn" href="/canvass" target="_blank">Open the rep app ↗</a></div></div>
  <div class="grid tiles">
    <div class="tile"><div class="label">Doors knocked today</div><div class="value">${sum(today, 'knocks')}</div><div class="hint">${sum(today, 'scouts')} scouted · ${sum(today, 'talks')} talked to someone</div></div>
    <div class="tile"><div class="label">Leads today</div><div class="value">${sum(today, 'leads')}</div><div class="hint">${sum(today, 'signed')} signed up</div></div>
    <div class="tile"><div class="label">Sign-ups, 7 days</div><div class="value">${sum(week, 'signed')}</div><div class="hint">${sum(week, 'knocks')} doors knocked · ${week.rows.filter(r => r.knocks || r.scouts).length} reps out</div></div>
    <div class="tile"><div class="label">Of those, completed</div><div class="value">${sum(week, 'delivered')}</div><div class="hint">${sum(week, 'paid')} paid · ${money(sum(week, 'estimate'))} in estimates</div></div>
  </div>
  <div class="card">
    <div class="cv-toolbar">
      <select id="f-rep"><option value="">All reps</option>${reps.map(r => `<option value="${r.id}" ${String(r.id) === CVA.filters.rep ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
      <select id="f-status"><option value="">Every door</option>${(() => { const S = CVA.cfg.statuses, keys = f => Object.keys(S).filter(k => f(S[k])).join(',');
        const opts = [['From the street (scouted, damage)', keys(s => s.scout)], ['Leads & follow-ups', keys(s => (s.lead || s.followup) && !s.scout && s !== S.signed)],
          ['Customers (signed up)', 'signed'], ['No answer', keys(s => s.group === 'knock')], ['Not a sale', keys(s => s.dead)]];
        return opts.map(([l, v]) => `<option value="${v}" ${CVA.filters.status === v ? 'selected' : ''}>${esc(l)}</option>`).join('')
          + `<optgroup label="One status">${Object.entries(S).map(([k, x]) => `<option value="${k}" ${CVA.filters.status === k ? 'selected' : ''}>${esc((x.abbr ? x.abbr + ' · ' : '') + x.label)}</option>`).join('')}</optgroup>`; })()}</select>
      <select id="f-since"><option value="">Any time</option><option value="0">Today</option><option value="6">Last 7 days</option><option value="29">Last 30 days</option></select>
      <select id="f-trail" title="Where each rep walked (reps turn this on with 📍 Start shift on their phone)"><option value="">No rep trails</option><option value="0">👣 Trails: today</option><option value="1">👣 Trails: yesterday</option><option value="6">👣 Trails: last 7 days</option></select>
      <span style="flex:1"></span>
      <button id="sat">🛰️ Satellite</button>
      ${CVA.cfg.hail ? '<button id="hailbtn" title="Show where it hailed on a storm day (NOAA radar estimate + NWS hail reports)">🌩️ Hail swath</button><input type="date" id="haildate" class="hidden" title="Storm day">' : ''}
      ${CVA.cfg.radar ? '<button id="radarbtn" title="Play back the weather radar for a storm day over the map">🎞️ Storm replay</button><input type="date" id="radardate" class="hidden" title="Storm day to replay">' : ''}
      <a class="btn" href="#/storms" title="The biggest hail anywhere in the lower 48">🔎 Storm finder</a>
      <a class="btn" href="#/canvass-letters" id="lettersbtn">✉️ Letters to mail</a>
      <button class="primary" id="draw">✏️ Draw a territory</button>
    </div>
    <div id="drawbar" class="cv-drawbar hidden"><b>Drawing:</b> click each corner of the territory on the map, then press Finish (or double-click). <span id="dcount" class="muted"></span>
      <span style="flex:1"></span><button id="d-undo">Undo corner</button><button id="d-cancel">Cancel</button><button class="primary" id="d-finish">Finish</button></div>
    <div id="cvmap" class="cv-admin-map"></div>
    <div id="hailinfo" class="cv-hailbar hidden"></div>
    <div id="radarinfo" class="cv-radar cv-radar-bar hidden"></div>
    <div id="trailkey" class="cv-trailkey"></div><div style="margin-top:8px" id="legend"></div><button class="small" id="cv-guide" style="margin-top:4px">ⓘ Pin guide</button>
    <div class="help" id="terrlist"></div>
  </div>
  <div class="card">
    <div class="toolbar" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap"><div><h2 style="margin:0">Competitions</h2>
      <div class="help" style="margin:2px 0 0">Reps see the live standings on their phones. When the time runs out, the results lock in and each rep gets a notification with the final standings and the prize.</div></div>
      <button class="primary" id="newcomp">🏆 New competition</button></div>
    <div id="comps"><p class="muted">Loading…</p></div>
  </div>
  <div class="card">
    <div class="toolbar" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0">Leaderboard</h2>
      <div class="seg" id="pseg">${[['today', 'Today'], ['week', '7 days'], ['30d', '30 days'], ['month', 'This month'], ['6mo', '6 months'], ['all', 'All time']].map(([k, l]) => `<button data-p="${k}" class="${CVA.period === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="table-wrap" id="board"></div>
    <p class="help">Knocked = different doors knocked (the same door twice counts once). Scouted = doors marked from the street (Scouted, Light/Good/Heavy damage), to knock later. Talks = someone answered. Leads = different doors that became a Hot lead, Hot lead multi, Appointment or Customer. Click ⓘ Pin guide for every status. Delivered and paid follow each sign-up through the Customers grid (task status DELIVERED or a Gone date; Checks Received).</p>
  </div>
  <div class="card">
    <div class="toolbar" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap"><h2 style="margin:0">Rep history</h2>
      <div style="display:flex;gap:8px;align-items:center"><select id="h-rep" style="width:auto;margin:0"><option value="all">Whole team</option>${reps.map(r => `<option value="${r.id}" ${String(r.id) === CVA.hist.rep ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
      <div class="seg" id="hseg">${[['7d', '7 days'], ['30d', '30 days'], ['6mo', '6 months']].map(([k, l]) => `<button data-h="${k}" class="${CVA.hist.period === k ? 'on' : ''}">${l}</button>`).join('')}</div></div></div>
    <div id="hist"></div>
    <p class="help">The same numbers each rep sees under <b>Me</b> on their phone — kept for good, so you can look back any time.</p>
  </div>`;
  document.getElementById('f-status').value = CVA.filters.status;
  document.getElementById('f-since').value = CVA.filters.since;
  document.getElementById('f-trail').value = CVA.filters.trail;

  document.getElementById('newcomp').onclick = () => compForm({});
  document.getElementById('h-rep').onchange = e => { CVA.hist.rep = e.target.value; drawHistory(); };
  document.querySelectorAll('#hseg button').forEach(b => b.onclick = () => { CVA.hist.period = b.dataset.h; document.querySelectorAll('#hseg button').forEach(x => x.classList.toggle('on', x === b)); drawHistory(); });
  drawComps(); drawHistory();
  clearInterval(CVA.compTimer);
  CVA.compTimer = setInterval(() => { if (document.getElementById('comps')) drawComps(); else clearInterval(CVA.compTimer); }, 30000);
  if (typeof L === 'undefined') { document.getElementById('cvmap').innerHTML = '<p class="muted" style="padding:20px">The map could not load. Refresh the page; if it keeps happening, check that the server ran npm install (the leaflet package).</p>'; drawBoard(); return; }
  const map = CVA.map = CVMap.make(document.getElementById('cvmap'), CVA.cfg);
  L.control.zoom({ position: 'topright' }).addTo(map);
  document.getElementById('legend').innerHTML = CVMap.legend();
  api('GET', '/api/canvass/letters?status=queued').then(r => { const n = r.counts.queued || 0, b = document.getElementById('lettersbtn'); if (b && n) { b.textContent = `✉️ Letters to mail (${n})`; b.classList.add('primary'); } }).catch(() => {});
  document.getElementById('cv-guide').onclick = () => { const m = modal(`<h2 style="margin-top:0">Pin guide</h2>${CVMap.guide(CVA.cfg.statusGroups)}<div style="text-align:right;margin-top:12px"><button class="primary" data-close>Close</button></div>`); m.el.querySelector('[data-close]').onclick = () => m.close(); };
  CVA.doors = CVMap.doorLayer(map, d => doorPopup(d));
  map.on('click', e => { if (!CVMap.drawPolygon.active) housePopup(e.latlng); }); // any house → owner of record
  const sat = document.getElementById('sat');
  sat.classList.toggle('primary', map.isSatellite());
  sat.onclick = () => sat.classList.toggle('primary', map.toggleSatellite());
  if (CVA.cfg.hail) setupHail(map);
  if (CVA.cfg.radar) setupRadar(map);
  let t = null;
  map.on('moveend', () => { clearTimeout(t); t = setTimeout(() => { loadDoors(); loadNoteMarks(); }, 250); });
  for (const [id, key] of [['f-rep', 'rep'], ['f-status', 'status'], ['f-since', 'since']])
    document.getElementById(id).onchange = e => { CVA.filters[key] = e.target.value; loadDoors(); if (key === 'rep') loadTrails(); };
  document.getElementById('f-trail').onchange = e => { CVA.filters.trail = e.target.value; try { localStorage.setItem('cv_trail', e.target.value); } catch {} loadTrails(); };
  document.getElementById('draw').onclick = startDraw;
  document.querySelectorAll('#pseg button').forEach(b => b.onclick = () => { CVA.period = b.dataset.p; document.querySelectorAll('#pseg button').forEach(x => x.classList.toggle('on', x === b)); drawBoard(); });
  await loadTerritories(true);
  await loadDoors();
  loadNoteMarks();
  drawBoard();
  setupTrails(map);
  openFromLink(map);
}

// #/canvass?hail=2026-10-21&at=32.75,-97.33 (the Storm finder's "Open the swath"): fly there and show that day's swath
function openFromLink(map) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const at = (q.get('at') || '').split(',').map(Number), day = q.get('hail');
  if (at.length !== 2 || !at.every(isFinite)) return;
  map.setView(at, 10);
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day) && CVA.cfg.hail) {
    const input = document.getElementById('haildate'), btn = document.getElementById('hailbtn');
    input.value = day; input.classList.remove('hidden'); btn.classList.add('primary'); CVA.hail.show(day);
  } else if (day) toast("The hail swath isn't set up on this server, so the map just moved to the storm");
  document.getElementById('cvmap').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// 👣 Rep trails: where each rep walked, one color per rep, and a dot where they are now (src/canvass-track.js)
const TRAIL_GAP_MS = 5 * 60e3, TRAIL_JUMP_M = 400, TRAIL_LIVE_MS = 10 * 60e3;
function setupTrails(map) {
  if (!map.getPane('trails')) { map.createPane('trails').style.zIndex = 450; } // above territories, under door pins
  CVA.trailLayer = L.layerGroup().addTo(map);
  CVA.trailData = [];
  CVA.trailOff?.();
  let t = null;
  CVA.trailOff = DCChat.on(ev => {
    if (ev.type !== 'track') return;
    if (!document.getElementById('cvmap') || CVA.map !== map) { CVA.trailOff?.(); CVA.trailOff = null; return; }
    const f = CVA.filters;
    if (f.trail === '' || f.trail === '1' || (f.rep && Number(f.rep) !== ev.data.rep_id)) return; // yesterday never changes
    const d = ev.data;
    let r = CVA.trailData.find(x => x.rep_id === d.rep_id);
    if (!r) { r = { rep_id: d.rep_id, name: d.name, color: d.color, points: [], last: null }; CVA.trailData.push(r); }
    r.sharing = d.sharing; r.color = d.color;
    if (d.points.length) { r.points.push(...d.points); r.points.sort((a, b) => a[2].localeCompare(b[2])); const l = r.points[r.points.length - 1]; r.last = { lat: l[0], lng: l[1], at: l[2] }; }
    clearTimeout(t); t = setTimeout(drawTrails, 600);
  });
  clearInterval(CVA.trailTimer);
  CVA.trailTimer = setInterval(() => { if (CVA.map === map && document.getElementById('cvmap')) drawTrails(); else clearInterval(CVA.trailTimer); }, 60e3); // keeps "2 min ago" fresh
  loadTrails();
}
async function loadTrails() {
  if (!CVA.trailLayer) return;
  const f = CVA.filters;
  if (f.trail === '') { CVA.trailData = []; return drawTrails(); }
  const q = new URLSearchParams({ days: f.trail }); if (f.rep) q.set('rep', f.rep);
  try { CVA.trailData = (await api('GET', '/api/canvass/trails?' + q)).reps; } catch (e) { fail(e); CVA.trailData = []; }
  drawTrails();
}
// Break the line where the phone stopped sending (screen locked, no signal) or jumped (drove to the next street)
function trailSegments(points) {
  const segs = []; let cur = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], prev = points[i - 1];
    if (prev && (Date.parse(p[2]) - Date.parse(prev[2]) > TRAIL_GAP_MS || L.latLng(prev[0], prev[1]).distanceTo([p[0], p[1]]) > TRAIL_JUMP_M)) { if (cur.length) segs.push(cur); cur = []; }
    cur.push([p[0], p[1]]);
  }
  if (cur.length) segs.push(cur);
  return segs;
}
function drawTrails() {
  const g = CVA.trailLayer; if (!g) return;
  g.clearLayers();
  const key = document.getElementById('trailkey');
  const f = CVA.filters, includesToday = f.trail === '0' || f.trail === '6';
  const fmtT = s => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const ago = s => { const m = Math.round((Date.now() - Date.parse(s)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : fmtT(s); };
  const reps = CVA.trailData.slice().sort((a, b) => a.name.localeCompare(b.name));
  for (const r of reps) {
    const tip = `<b>${esc(r.name)}</b>${r.points.length ? `<br>${esc(fmtT(r.points[0][2]))} – ${esc(fmtT(r.points[r.points.length - 1][2]))}` : ''}`;
    for (const seg of trailSegments(r.points)) {
      if (seg.length < 2) continue;
      L.polyline(seg, { pane: 'trails', color: '#fff', weight: 8, opacity: 0.55, interactive: false }).addTo(g); // white edge so it shows on satellite
      L.polyline(seg, { pane: 'trails', color: r.color, weight: 4, opacity: 0.9, lineJoin: 'round' }).bindTooltip(tip, { sticky: true }).addTo(g);
    }
    if (r.points.length) L.circleMarker(r.points[0], { pane: 'trails', radius: 5, color: r.color, weight: 3, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(`${esc(r.name)} started here · ${esc(fmtT(r.points[0][2]))}`).addTo(g);
    if (includesToday && r.last) {
      const live = r.sharing && Date.now() - Date.parse(r.last.at) < TRAIL_LIVE_MS;
      L.marker([r.last.lat, r.last.lng], { zIndexOffset: 800, icon: L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8],
        html: `<div class="cv-repdot ${live ? '' : 'stale'}" style="background:${esc(r.color)}"></div>` }) })
        .bindTooltip(`<b>${esc(r.name)}</b><br>${live ? 'Here ' + esc(ago(r.last.at)) : (r.sharing ? 'No GPS since ' : 'Stopped sharing · last seen ') + esc(ago(r.last.at))}`, { permanent: live, direction: 'right', offset: [10, 0], className: live ? 'cv-replabel' : '' })
        .addTo(g);
    }
  }
  if (!key) return;
  if (f.trail === '') { key.innerHTML = ''; return; }
  key.innerHTML = reps.length
    ? `<b>👣 Trails:</b>` + reps.map(r => {
        const live = r.sharing && r.last && Date.now() - Date.parse(r.last.at) < TRAIL_LIVE_MS;
        return `<label class="cv-tk" title="Click to change ${esc(r.name)}'s color"><i style="background:${esc(r.color)}"></i>${esc(r.name)} <small>${live ? '● live' : r.sharing ? 'sharing, no GPS yet' : ''}</small><input type="color" value="${esc(r.color)}" data-rep="${r.rep_id}"></label>`;
      }).join('') + `<button class="small" id="tk-fit">Show all trails</button>`
    : `<span class="muted">👣 No rep trails ${f.trail === '1' ? 'yesterday' : f.trail === '6' ? 'in the last 7 days' : 'today yet'}. Reps tap 📍 / 👣 <b>Start shift</b> in the phone app to share where they're walking (only while the app is open on their screen).</span>`;
  key.querySelectorAll('input[type=color]').forEach(inp => inp.onchange = async () => {
    try { await api('PUT', `/api/canvass/trails/${inp.dataset.rep}/color`, { color: inp.value }); const r = CVA.trailData.find(x => x.rep_id === Number(inp.dataset.rep)); if (r) r.color = inp.value; drawTrails(); }
    catch (e) { fail(e); }
  });
  const fit = document.getElementById('tk-fit');
  if (fit) fit.onclick = () => { const pts = reps.flatMap(r => r.points.map(p => [p[0], p[1]])); if (pts.length) CVA.map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 18 }); };
}

// 🌩️ Hail swath: pick a storm day and the radar's hail-size bands go under the pins (src/hail.js)
function setupHail(map) {
  const btn = document.getElementById('hailbtn'), input = document.getElementById('haildate'), info = document.getElementById('hailinfo');
  const today = new Date().toLocaleDateString('en-CA');
  input.max = today; input.min = '2020-10-15';
  const hail = CVA.hail = CVMap.hailLayer(map, { api, onChange: ({ state, data, error }) => {
    info.classList.toggle('hidden', state === 'off'); info.classList.toggle('err', state === 'error');
    info.innerHTML = state === 'loading' ? 'Loading the hail swath… (the first look at a storm day can take up to a minute)'
      : state === 'zoom' ? 'Zoom in to see the hail swath.'
      : state === 'error' ? '🌩️ ' + esc(error)
      : state === 'ok' ? CVMap.hailLegend(data) : '';
  } });
  const on = d => { input.value = d; input.classList.remove('hidden'); btn.classList.add('primary'); hail.show(d); };
  btn.onclick = () => { if (hail.day) { hail.off(); input.classList.add('hidden'); btn.classList.remove('primary'); } else on(input.value || hail.lastDay() || today); };
  input.onchange = () => { if (input.value) on(input.value); };
  if (hail.lastDay()) on(hail.lastDay());
}

// 🎞️ Storm replay: the radar for a storm day, played back over the map with pause, a time slider and frame steps (src/radar.js)
function setupRadar(map) {
  const btn = document.getElementById('radarbtn'), input = document.getElementById('radardate'), panel = document.getElementById('radarinfo');
  const today = new Date().toLocaleDateString('en-CA');
  input.max = today; input.min = '2012-01-01';
  // start just before the first NWS hail report when the hail swath for that day is showing
  const firstHail = day => { const r = CVA.hail?.data; return r && r.day === day ? (r.reports || []).map(x => x.when).filter(Boolean).sort()[0] || null : null; };
  const onRadar = id => { const f = r.data?.frames[r.i]; r.load(r.data.day, { radar: id, startAt: f && new Date(Date.parse(f.ts) + 30 * 60e3).toISOString() }); };
  const close = () => { r.off(); input.classList.add('hidden'); btn.classList.remove('primary'); };
  const paint = CVMap.radarPanel(panel, () => r, { onRadar, onClose: close });
  const r = CVA.radar = CVMap.radarReplay(map, { api, onChange: paint });
  const on = d => { input.value = d; input.classList.remove('hidden'); btn.classList.add('primary'); r.load(d, { startAt: firstHail(d) }); };
  btn.onclick = () => { if (r.on) close(); else on(input.value || CVA.hail?.day || r.lastDay() || today); };
  input.onchange = () => { if (input.value) on(input.value); };
}

async function loadTerritories(fit) {
  CVA.terrs = await api('GET', '/api/canvass/territories');
  if (!CVA.map) return;
  if (CVA.terr) CVA.map.removeLayer(CVA.terr);
  CVA.terr = CVMap.territories(CVA.map, CVA.terrs, { onClick: (t, poly, e) => housePopup(e.latlng, t) });
  document.getElementById('terrlist').innerHTML = CVA.terrs.length
    ? 'Territories: ' + CVA.terrs.map(t => `<a href="#" data-fit="${t.id}" style="color:${esc(t.color)};font-weight:700">${esc(t.name)}</a> (${t.rep_name ? esc(t.rep_name) : 'open'} · ${t.doors} doors)`).join(' · ') + ' — click inside one on the map to look up a house or edit the territory.'
    : 'No territories yet. Use <b>Draw a territory</b> to outline the hail swath and assign it to a rep.';
  document.querySelectorAll('[data-fit]').forEach(a => a.onclick = e => { e.preventDefault(); const x = CVA.terrs.find(t => t.id === Number(a.dataset.fit)); if (x) CVA.map.fitBounds(L.polygon(x.polygon).getBounds(), { padding: [20, 20] }); });
  if (fit && CVA.terrs.length && !localStorage.getItem('cv_view')) CVA.map.fitBounds(L.featureGroup(CVA.terrs.map(t => L.polygon(t.polygon))).getBounds(), { padding: [20, 20] });
}

async function loadDoors() {
  const map = CVA.map; if (!map) return;
  const f = CVA.filters, q = new URLSearchParams();
  if (map.getZoom() >= 11) { const b = map.getBounds().pad(0.3); q.set('bbox', [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].join(',')); }
  if (f.rep) q.set('rep', f.rep);
  if (f.status) q.set('status', f.status);
  if (f.since !== '') { const d = new Date(Date.now() - Number(f.since) * 86400000); q.set('since', d.toLocaleDateString('en-CA')); }
  try { CVA.doors.set(await api('GET', '/api/canvass/doors?' + q)); } catch (e) { fail(e); }
}

// Owner of record from public property records (Texas statewide, Maricopa County AZ, Oklahoma County OK) — see src/canvass-owner.js
function ownerHtml(o) {
  if (!o.covered) return '🏠 Owner lookup isn\'t set up for this area yet';
  if (o.error) return '🏠 ' + esc(o.error);
  if (!o.found) return '🏠 No owner on record for this spot — click right on the house';
  return `🏠 <b style="color:var(--text, #222)">${esc(o.owner)}</b>${o.care_of ? ` <span>(c/o ${esc(o.care_of)})</span>` : ''}
    ${o.address ? `<div>${esc(o.address)}</div>` : ''}
    ${o.mail && o.address && !o.mail.toUpperCase().startsWith(o.address.toUpperCase().split(' ').slice(0, 2).join(' ')) ? `<div>Mails to: ${esc(o.mail)} <i>(may not live here)</i></div>` : ''}
    <div style="font-size:11px">Owner of record · ${esc(o.source)}${o.parcel ? ' · parcel ' + esc(o.parcel) : ''}</div>`;
}
// box = the popup's own content element (Leaflet re-renders string content, which would wipe the answer)
async function fillOwner(box, lat, lng, notes) {
  let o; try { o = await api('GET', `/api/canvass/owner?lat=${lat}&lng=${lng}`); } catch (e) { o = { covered: true, error: 'Owner lookup failed' }; }
  const el = box.querySelector('.cv-owner'); if (el) el.innerHTML = ownerHtml(o);
  if (notes && o.found) notes.update(notes.address ? { parcel: o.parcel || '' } : { parcel: o.parcel || '', address: o.address || '' });
}
// House notes on the office map (📝 on every house that has some)
const notesOpts = () => ({ api, me: ME, staff: ['admin', 'office'].includes(ME?.role), onChange: () => loadNoteMarks() });
function mountNotes(box, place) {
  const el = document.createElement('div'); el.style.cssText = 'margin-top:8px;border-top:1px solid #eee;padding-top:6px';
  box.appendChild(el);
  const w = CVMap.houseNotes(el, place, notesOpts()); w.address = place.address;
  return w;
}
async function loadNoteMarks() {
  const map = CVA.map; if (!map) return;
  if (!CVA.noteLayer) CVA.noteLayer = L.layerGroup().addTo(map);
  if (map.getZoom() < 14) { CVA.noteLayer.clearLayers(); return; }
  const b = map.getBounds().pad(0.2);
  let rows; try { rows = await api('GET', '/api/canvass/house-notes?bbox=' + [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].join(',')); } catch { return; }
  CVA.noteLayer.clearLayers();
  for (const r of rows) {
    L.marker([r.lat, r.lng], { icon: L.divIcon({ className: 'cv-notemark', html: '📝', iconSize: [18, 18], iconAnchor: [-2, 20] }), title: `${r.count} note${r.count > 1 ? 's' : ''}`, zIndexOffset: -100 })
      .on('click', () => { const pin = CVA.doors.all?.().find(d => CVA.map.distance([d.lat, d.lng], [r.lat, r.lng]) < 12); pin ? doorPopup(pin) : housePopup(L.latLng(r.lat, r.lng)); })
      .addTo(CVA.noteLayer);
  }
}
const popupBox = html => { const box = document.createElement('div'); box.innerHTML = html; return box; };
function housePopup(latlng, terr) {
  const box = popupBox(`<div class="cv-owner" style="font-size:13px">🏠 Looking up owner of record…</div>
    <div class="cv-doorhail hidden"></div>
    ${terr ? `<div style="margin-top:8px;border-top:1px solid #eee;padding-top:6px;font-size:13px">In <b style="color:${esc(terr.color)}">${esc(terr.name)}</b> <button class="small" id="cv-edit-terr" style="margin-left:6px">Edit territory</button></div>` : ''}`);
  L.popup({ maxWidth: 300, minWidth: 220 }).setLatLng(latlng).setContent(box).openOn(CVA.map);
  const b = box.querySelector('#cv-edit-terr'); if (b) b.onclick = () => { CVA.map.closePopup(); editTerritory(terr); };
  const notes = mountNotes(box, { lat: latlng.lat, lng: latlng.lng });
  pinPicker(box, { lat: latlng.lat, lng: latlng.lng });
  CVMap.doorHail(box.querySelector('.cv-doorhail'), { api, lat: latlng.lat, lng: latlng.lng, date: CVA.radar?.data?.day || CVA.hail?.day || '' });
  fillOwner(box, latlng.lat, latlng.lng, notes);
}

// Colored pin buttons in a house popup: tap one to drop that pin on the house (or change the pin that's there)
function pinPicker(box, { lat, lng, door }) {
  const S = CVA.cfg.statuses, cur = door?.status;
  const el = document.createElement('div'); el.className = 'cv-pinpick';
  el.innerHTML = `<div class="cv-pinpick-h">${door ? 'Change the pin' : 'Drop a pin'}</div><div class="cv-pinpick-row">${Object.entries(S).filter(([k]) => k !== 'signed')
    .map(([k, s]) => `<button type="button" class="small${k === cur ? ' on' : ''}" data-pin="${k}" title="${esc(s.label)}" style="--c:${s.color}">${CVMap.dot(k, 16)}<span>${esc(s.abbr || s.label)}</span></button>`).join('')}</div>`;
  box.appendChild(el);
  el.querySelectorAll('[data-pin]').forEach(b => b.onclick = async () => {
    const st = b.dataset.pin; if (st === cur) return;
    el.querySelectorAll('button').forEach(x => x.disabled = true);
    try {
      let saved;
      if (door) saved = await api('PUT', '/api/canvass/doors/' + door.id, { status: st });
      else {
        const g = await api('GET', `/api/canvass/geocode?lat=${lat}&lng=${lng}`).catch(() => ({}));
        saved = await api('POST', '/api/canvass/doors', { lat, lng, status: st, address: g.address || '', city: g.city || '', st: g.st || '', zip: g.zip || '' });
      }
      CVA.doors.upsert(saved); CVA.map.closePopup();
      toast(`${S[st].label} pin ${door ? 'set' : 'dropped'}`);
    } catch (e) { el.querySelectorAll('button').forEach(x => x.disabled = false); fail(e); }
  });
}

async function doorPopup(pin) {
  try {
    const d = await api('GET', '/api/canvass/doors/' + pin.id);
    CVA.doors.select(d.id);
    const html = `<div class="cv-pop-h">${esc(d.address || 'No address')}</div>
      <div class="muted" style="font-size:13px">${esc([d.city, d.st].filter(Boolean).join(', '))}${d.territory_name ? ' · ' + esc(d.territory_name) : ''}</div>
      <div style="margin:6px 0">${CVMap.badge(d.status)} · knocked ${d.knocks}×</div>
      ${d.homeowner_name || d.homeowner_phone ? `<div>👤 ${esc(d.homeowner_name || '')} ${esc(d.homeowner_phone || '')}</div>` : ''}
      <div class="cv-owner muted" style="font-size:13px">🏠 Looking up owner of record…</div>
      <div class="cv-doorhail hidden"></div>
      ${d.follow_up_date ? `<div>📅 Come back ${esc(fmtDate(d.follow_up_date))}</div>` : ''}
      ${d.job_id ? `<div style="margin:6px 0">✅ <a href="#/jobs/${d.job_id}"><b>Job ${esc(d.job_no || '')}</b></a> · ${esc(d.task_status || '')}${d.task_status_2 ? ' + ' + esc(d.task_status_2) : ''}</div>` : ''}
      ${d.photos.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin:6px 0">${d.photos.map(p => `<a href="${p.url}" target="_blank"><img src="${p.url}" style="width:56px;height:56px;object-fit:cover;border-radius:6px"></a>`).join('')}</div>` : ''}
      <div style="max-height:150px;overflow:auto;margin-top:6px;font-size:13px">${d.visits.map(v => `<div style="border-top:1px solid #eee;padding:4px 0">${CVMap.badge(v.status)} <b>${esc(v.rep_name || '')}</b> <span class="muted">${esc(new Date(v.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</span>${v.note ? `<div>${esc(v.note)}</div>` : ''}</div>`).join('')}</div>
      <div style="margin-top:8px;text-align:right"><button class="small danger" id="cv-del">Delete pin</button></div>`;
    const box = popupBox(html);
    const notes = mountNotes(box, { lat: d.lat, lng: d.lng, door_id: d.id, address: d.address || '' });
    if (!d.job_id) pinPicker(box, { lat: d.lat, lng: d.lng, door: d });
    box.appendChild(box.querySelector('#cv-del').parentNode); // keep Delete pin at the bottom
    const pop = L.popup({ maxWidth: 320, minWidth: 260 }).setLatLng([d.lat, d.lng]).setContent(box).openOn(CVA.map);
    pop.on('remove', () => CVA.doors?.select(null));
    fillOwner(box, d.lat, d.lng, notes);
    CVMap.doorHail(box.querySelector('.cv-doorhail'), { api, lat: d.lat, lng: d.lng, date: CVA.radar?.data?.day || CVA.hail?.day || '' });
    setTimeout(() => {
      const b = document.getElementById('cv-del'); if (!b) return;
      b.onclick = async () => {
        if (!confirm(`Delete this pin and its ${d.visits.length} knock(s)${d.job_id ? '? The job stays on the Customers grid.' : '?'}`)) return;
        try { await api('DELETE', '/api/canvass/doors/' + d.id); CVA.map.closePopup(); CVA.doors.upsert({ id: d.id, deleted: true }); toast('Pin deleted'); } catch (e) { fail(e); }
      };
    });
  } catch (e) { fail(e); }
}

const TERR_COLORS = ['#4d60a5', '#e53935', '#43a047', '#fb8c00', '#8e24aa', '#00897b', '#d81b60', '#6d4c41'];
function territoryForm(t, onSave, extra = '') {
  const reps = CVA.cfg.reps;
  const m = modal(`<h2>${t.id ? 'Edit territory' : 'New territory'}</h2>
    <form id="tf"><div class="row"><div><label>Name *<input name="name" required value="${esc(t.name || '')}" placeholder="e.g. Gilbert north of Baseline"></label></div>
      <div><label>Assigned rep<select name="rep_id"><option value="">Open to every rep</option>${reps.map(r => `<option value="${r.id}" ${r.id === t.rep_id ? 'selected' : ''}>${esc(r.name)}${r.role !== 'rep' ? ` (${esc(r.role)})` : ''}</option>`).join('')}</select></label></div></div>
    <div class="row"><div><label>Storm date<input type="date" name="storm_date" value="${esc(t.storm_date || '')}"></label></div>
      <div><label>Color<select name="color">${TERR_COLORS.map(c => `<option value="${c}" ${c === t.color ? 'selected' : ''} style="background:${c};color:#fff">${c}</option>`).join('')}</select></label></div></div>
    <label>Notes<textarea name="notes" placeholder="Hail size, which streets got hit, HOA rules…">${esc(t.notes || '')}</textarea></label>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="primary">Save</button>${extra}</div></form>`);
  m.el.querySelector('#tf').onsubmit = async e => { e.preventDefault(); try { await onSave(Object.fromEntries(new FormData(e.target))); m.close(); } catch (err) { fail(err); } };
  return m;
}
async function startDraw(existing) {
  const bar = document.getElementById('drawbar'), btn = document.getElementById('draw');
  bar.classList.remove('hidden'); btn.disabled = true;
  CVA.map.closePopup();
  if (CVA.terr) CVA.map.removeLayer(CVA.terr); // so corners can be clicked inside other territories
  const p = CVMap.drawPolygon(CVA.map, { onChange: n => { document.getElementById('dcount').textContent = n ? `${n} corner${n === 1 ? '' : 's'}` : ''; } });
  document.getElementById('d-undo').onclick = () => CVMap.drawPolygon.current.undo();
  document.getElementById('d-cancel').onclick = () => CVMap.drawPolygon.current.cancel();
  document.getElementById('d-finish').onclick = () => { CVMap.drawPolygon.current.finish(); };
  const pts = await p;
  bar.classList.add('hidden'); btn.disabled = false;
  if (CVA.terr) CVA.terr.addTo(CVA.map);
  if (!pts) { if (existing?.id) toast('Kept the old outline'); return; }
  if (existing?.id) {
    try { await api('PUT', '/api/canvass/territories/' + existing.id, { polygon: pts }); toast('Territory redrawn'); await loadTerritories(); loadDoors(); } catch (e) { fail(e); }
    return;
  }
  territoryForm({ color: TERR_COLORS[CVA.terrs.length % TERR_COLORS.length] }, async b => {
    await api('POST', '/api/canvass/territories', { ...b, polygon: pts });
    toast(b.rep_id ? 'Territory saved — the rep gets a notification' : 'Territory saved');
    await loadTerritories();
  });
}
function editTerritory(t) {
  const m = territoryForm(t, async b => { await api('PUT', '/api/canvass/territories/' + t.id, b); toast('Territory saved'); await loadTerritories(); },
    '<button type="button" id="t-redraw">Redraw outline</button><span style="flex:1"></span><button type="button" class="danger" id="t-del">Delete</button>');
  m.el.querySelector('#t-redraw').onclick = () => { m.close(); startDraw(t); };
  m.el.querySelector('#t-del').onclick = async () => {
    if (!confirm(`Delete the territory "${t.name}"? The ${t.doors} door pins in it stay on the map.`)) return;
    try { await api('DELETE', '/api/canvass/territories/' + t.id); m.close(); toast('Territory deleted'); await loadTerritories(); } catch (e) { fail(e); }
  };
}

async function drawBoard() {
  const r = await api('GET', '/api/canvass/leaderboard?period=' + CVA.period);
  const el = document.getElementById('board'); if (!el) return;
  el.innerHTML = r.rows.length ? `<table><tr><th>#</th><th>Rep</th><th class="r">Knocked</th><th class="r">Scouted</th><th class="r">Talks</th><th class="r">Leads</th><th class="r">Signed</th><th class="r">Close rate</th><th class="r">In repair</th><th class="r">Delivered</th><th class="r">Paid</th><th class="r">Estimates</th></tr>
    ${r.rows.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td><td class="r">${x.knocks}</td><td class="r">${x.scouts}</td><td class="r">${x.talks}</td><td class="r">${x.leads}</td>
      <td class="r"><b>${x.signed}</b></td><td class="r">${x.close_rate}%</td><td class="r">${x.in_repair}</td><td class="r">${x.delivered}</td><td class="r">${x.paid}</td><td class="r">${x.estimate ? money(x.estimate) : '—'}</td></tr>`).join('')}</table>`
    : '<p class="muted">No reps yet. Add your sales people under <a href="#/users">Users</a> with the <b>Rep</b> role.</p>';
}

// ---------- competitions ----------
const cvWhen = s => new Date(s).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const cvLeft = c => {
  if (c.state === 'ended') return 'Ended ' + cvWhen(c.ends_at);
  if (c.state === 'upcoming') return 'Starts ' + cvWhen(c.starts_at);
  const m = Math.max(0, Math.round((Date.parse(c.ends_at) - Date.now()) / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return (d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m} min`) + ' left';
};
async function drawComps() {
  const el = document.getElementById('comps'); if (!el) return;
  let r; try { r = await api('GET', '/api/canvass/comps?ended=12'); } catch (e) { el.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  CVA.metrics = r.metrics;
  if (!r.comps.length) { el.innerHTML = '<p class="muted">No competitions yet. Press <b>New competition</b> to set one up — for example, most doors knocked today, with a prize for the winner.</p>'; return; }
  const repName = id => (CVA.cfg.reps.find(x => x.id === id) || {}).name || 'Former rep';
  el.innerHTML = `<div class="cva-comps">${r.comps.map(c => `<div class="cv-comp ${c.state}">
    <div class="cv-comp-top"><span class="cv-comp-tag">${c.state === 'live' ? '● LIVE' : c.state === 'upcoming' ? 'COMING UP' : 'FINAL'}</span><span class="muted">${esc(cvLeft(c))}</span></div>
    <div class="cv-comp-name">🏆 ${esc(c.name)}</div>
    <div class="muted" style="font-size:13px">${esc(c.metric_label)} · ${esc(cvWhen(c.starts_at))} – ${esc(cvWhen(c.ends_at))}<br>${c.all_reps ? 'Every rep' : c.rep_ids.map(repName).map(esc).join(', ')}</div>
    ${c.prize || c.photo_url ? `<div class="cv-prize">${c.photo_url ? `<img src="${esc(c.photo_url)}" alt="">` : '<span class="gift">🎁</span>'}<div><small>PRIZE</small><b>${esc(c.prize || 'See photo')}</b></div></div>` : ''}
    ${c.state === 'ended' ? `<div class="cv-winner">${c.winner ? `🥇 <b>${esc(c.winner.name)}</b> won with ${c.winner.score} ${esc(c.unit)}` : 'No one scored.'}</div>` : ''}
    ${c.state === 'upcoming' ? '' : `<div class="cv-comp-list">${c.standings.slice(0, 6).map(x => `<div class="cv-comp-row"><span class="rk">${x.rank <= 3 ? ['🥇', '🥈', '🥉'][x.rank - 1] : x.rank}</span><span class="nm">${esc(x.name)}</span><b>${x.score}</b></div>`).join('')}
      ${c.standings.length > 6 ? `<a href="#" class="help" data-all="${c.id}">+ ${c.standings.length - 6} more</a>` : ''}</div>`}
    <div class="cva-comp-actions">${c.state !== 'ended' ? `<button class="small" data-edit="${c.id}">Edit</button><button class="small" data-end="${c.id}">End now</button>` : ''}<span style="flex:1"></span><button class="small danger" data-del="${c.id}">Delete</button></div>
  </div>`).join('')}</div>`;
  const byId = id => r.comps.find(c => c.id === Number(id));
  el.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => compForm(byId(b.dataset.edit)));
  el.querySelectorAll('[data-all]').forEach(a => a.onclick = e => { e.preventDefault(); const c = byId(a.dataset.all);
    modal(`<h2>🏆 ${esc(c.name)}</h2><div class="cv-comp-list">${c.standings.map(x => `<div class="cv-comp-row"><span class="rk">${x.rank}</span><span class="nm">${esc(x.name)}</span><b>${x.score}</b></div>`).join('')}</div>`); });
  el.querySelectorAll('[data-end]').forEach(b => b.onclick = async () => {
    const c = byId(b.dataset.end);
    if (!confirm(`End "${c.name}" now? The results lock in and every rep in it gets a notification with the final standings${c.prize ? ' and the prize' : ''}.`)) return;
    try { await api('POST', `/api/canvass/comps/${c.id}/end`); toast('Competition ended — the reps have been notified'); drawComps(); } catch (e) { fail(e); }
  });
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const c = byId(b.dataset.del);
    if (!confirm(`Delete "${c.name}"${c.state === 'ended' ? ' and its results' : ''}? This can't be undone.`)) return;
    try { await api('DELETE', '/api/canvass/comps/' + c.id); toast('Competition deleted'); drawComps(); } catch (e) { fail(e); }
  });
}
const toLocalInput = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
function compForm(c) {
  const M = CVA.metrics || { knocks: { label: 'Most doors knocked' }, scouts: { label: 'Most doors scouted' }, talks: { label: 'Most conversations' }, leads: { label: 'Most leads' }, signed: { label: 'Most sign-ups' } };
  const reps = CVA.cfg.reps.filter(r => r.role === 'rep');
  const now = new Date(), tonight = new Date(now); tonight.setHours(20, 0, 0, 0); if (tonight <= now) tonight.setDate(tonight.getDate() + 1);
  const picked = new Set(c.rep_ids || []);
  const live = c.state === 'live';
  const m = modal(`<h2>${c.id ? 'Edit competition' : 'New competition'}</h2>
    <form id="cf">
      <label>Name *<input name="name" required maxlength="80" value="${esc(c.name || '')}" placeholder="e.g. Saturday knock-off"></label>
      <label>Who wins? *<select name="metric" ${live ? 'disabled title="Can’t change what counts once it has started"' : ''}>${Object.entries(M).map(([k, v]) => `<option value="${k}" ${k === (c.metric || 'knocks') ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
      <div class="help" style="margin:-4px 0 8px">Knocking the same door twice counts once. Scouted = doors marked <b>Scouted</b> in the rep app while driving an area. A tie goes to whoever got there first.</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px"><span class="help" style="margin:0;align-self:center">Quick:</span>
        <button type="button" class="small" data-q="today">Today until 8 PM</button><button type="button" class="small" data-q="1">24 hours</button><button type="button" class="small" data-q="3">3 days</button><button type="button" class="small" data-q="7">1 week</button></div>
      <div class="row"><div><label>Starts *<input type="datetime-local" name="starts_at" required value="${esc(toLocalInput(c.starts_at || now))}" ${live ? 'readonly' : ''}></label></div>
        <div><label>Ends *<input type="datetime-local" name="ends_at" required value="${esc(toLocalInput(c.ends_at || tonight))}"></label></div></div>
      <label>Prize<input name="prize" maxlength="200" value="${esc(c.prize || '')}" placeholder="e.g. $100 gift card + Friday off"></label>
      <label>Prize photo<input type="file" name="photo" accept="image/*"></label>
      ${c.photo_url ? `<div style="display:flex;gap:8px;align-items:center;margin:-4px 0 8px"><img src="${esc(c.photo_url)}" style="width:56px;height:56px;object-fit:cover;border-radius:8px"><label style="font-weight:500;display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" name="nophoto" style="width:auto;margin:0"> Remove photo</label></div>` : ''}
      <label>Who's in it?</label>
      <label style="font-weight:500;display:flex;gap:6px;align-items:center"><input type="checkbox" id="allreps" style="width:auto;margin:0" ${picked.size ? '' : 'checked'}> Every rep</label>
      <div class="cva-reps ${picked.size ? '' : 'hidden'}" id="replist">${reps.map(r => `<label><input type="checkbox" data-rep="${r.id}" ${picked.has(r.id) ? 'checked' : ''}> ${esc(r.name)}</label>`).join('') || '<span class="muted">No reps yet.</span>'}</div>
      <label style="margin-top:8px">Rules or notes for the reps<textarea name="notes" maxlength="1000" placeholder="Optional">${esc(c.notes || '')}</textarea></label>
      <div style="display:flex;gap:8px;margin-top:12px"><button class="primary" id="cf-save">${c.id ? 'Save' : 'Start the competition'}</button></div>
      ${c.id ? '' : '<p class="help">Every rep in it gets a notification when you save.</p>'}
    </form>`);
  const f = m.el.querySelector('#cf');
  m.el.querySelector('#allreps').onchange = e => m.el.querySelector('#replist').classList.toggle('hidden', e.target.checked);
  m.el.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
    const s = new Date(), e = new Date(s);
    if (b.dataset.q === 'today') { e.setHours(20, 0, 0, 0); if (e <= s) e.setDate(e.getDate() + 1); } else e.setDate(e.getDate() + Number(b.dataset.q));
    if (!live) f.starts_at.value = toLocalInput(s);
    f.ends_at.value = toLocalInput(e);
  });
  f.onsubmit = async ev => {
    ev.preventDefault();
    const all = m.el.querySelector('#allreps').checked;
    const rep_ids = all ? [] : [...m.el.querySelectorAll('[data-rep]:checked')].map(x => Number(x.dataset.rep));
    if (!all && !rep_ids.length) return toast('Tick at least one rep, or choose Every rep', true);
    const body = { name: f.name.value, metric: f.metric.value, ends_at: new Date(f.ends_at.value).toISOString(), prize: f.prize.value, notes: f.notes.value, rep_ids };
    if (!live) body.starts_at = new Date(f.starts_at.value).toISOString();
    const btn = m.el.querySelector('#cf-save'); btn.disabled = true;
    try {
      const saved = await api(c.id ? 'PUT' : 'POST', '/api/canvass/comps' + (c.id ? '/' + c.id : ''), body);
      const file = f.photo.files[0];
      if (file) {
        const res = await fetch(`/api/canvass/comps/${saved.id}/photo`, { method: 'POST', headers: { 'Content-Type': file.type || 'image/jpeg' }, body: await cvShrink(file) });
        if (!res.ok) toast('Saved, but the prize photo did not upload: ' + ((await res.json().catch(() => ({}))).error || res.status), true);
      } else if (f.nophoto?.checked) await api('DELETE', `/api/canvass/comps/${saved.id}/photo`);
      m.close(); toast(c.id ? 'Competition saved' : 'Competition started — the reps have been notified'); drawComps();
    } catch (e) { btn.disabled = false; fail(e); }
  };
}
async function cvShrink(file) {
  try {
    const src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 1400 / Math.max(src.width, src.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.85));
  } catch { return file; }
}

// ---------- rep history ----------
async function drawHistory() {
  const el = document.getElementById('hist'); if (!el) return;
  try {
    const h = await api('GET', `/api/canvass/history?period=${CVA.hist.period}&rep=${CVA.hist.rep}`);
    const by = { day: 'Day', week: 'Week', month: 'Month' }[h.unit];
    const cols = [['knocks', 'Knocked'], ['scouts', 'Scouted'], ['talks', 'Talks'], ['leads', 'Leads'], ['signed', 'Signed'], ['delivered', 'Delivered'], ['paid', 'Paid'], ['estimate', 'Estimates']];
    const cell = (o, k) => k === 'estimate' ? (o[k] ? money(o[k]) : '—') : k === 'signed' ? `<b>${o[k]}</b>` : o[k];
    el.innerHTML = `<div class="table-wrap"><table><tr><th>${by}</th>${cols.map(([, l]) => `<th class="r">${l}</th>`).join('')}</tr>
      ${h.buckets.map(b => `<tr><td>${esc(b.label)}</td>${cols.map(([k]) => `<td class="r">${cell(b, k)}</td>`).join('')}</tr>`).join('')}
      <tr style="border-top:2px solid var(--line)"><td><b>Total</b></td>${cols.map(([k]) => `<td class="r"><b>${k === 'estimate' ? (h.totals[k] ? money(h.totals[k]) : '—') : h.totals[k]}</b></td>`).join('')}</tr></table></div>
      ${h.reps && h.reps.length ? `<h3 style="margin:16px 0 6px">By rep</h3><div class="table-wrap"><table><tr><th>Rep</th>${cols.map(([, l]) => `<th class="r">${l}</th>`).join('')}</tr>
        ${h.reps.map(r => `<tr><td><a href="#" data-hrep="${r.rep_id ?? ''}"><b>${esc(r.name)}</b></a></td>${cols.map(([k]) => `<td class="r">${cell(r, k)}</td>`).join('')}</tr>`).join('')}</table></div>` : ''}`;
    el.querySelectorAll('[data-hrep]').forEach(a => a.onclick = e => { e.preventDefault(); if (!a.dataset.hrep) return; CVA.hist.rep = a.dataset.hrep; document.getElementById('h-rep').value = a.dataset.hrep; drawHistory(); });
  } catch (e) { el.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}


// ---------- Letters to mail (reps send them from the door screen while scouting; src/canvass-letters.js) ----------
const LET = { status: 'queued', picked: new Set() };
async function renderLetters() {
  const data = await api('GET', '/api/canvass/letters?status=' + LET.status);
  const { rows, counts, template: T, statusLabels: SL } = data;
  LET.data = data; LET.picked = new Set([...LET.picked].filter(id => rows.some(r => r.id === id)));
  const tab = (k, l) => `<button class="${LET.status === k ? 'primary' : ''}" data-tab="${k}">${esc(l)}${k !== 'all' && counts[k] ? ` (${counts[k]})` : ''}</button>`;
  $app.innerHTML = `
  <div class="page-head"><div><div class="muted"><a href="#/canvass">← Canvassing</a></div><h1>✉️ Letters to mail</h1>
    <div class="sub">Reps send these while scouting: a house with storm damage where nobody was home. The name is the house's owner of record from public property records. Print them, fold them into #10 window envelopes, and mark them mailed.</div></div></div>
  <div class="card">
    <div class="cv-toolbar">${tab('queued', 'To print')}${tab('printed', 'Printed')}${tab('mailed', 'Mailed')}${tab('canceled', 'Canceled')}${tab('all', 'All')}
      <span style="flex:1"></span>
      <button id="l-print" class="primary">🖨️ Print selected</button><button id="l-mailed">✓ Mark mailed</button><button id="l-cancel" class="danger">Cancel letter</button></div>
    ${rows.length ? `<div class="table-wrap"><table><tr><th><input type="checkbox" id="l-all"></th><th>Sent</th><th>To</th><th>Address</th><th>What they saw</th><th>Damage</th><th>Rep</th><th>Status</th><th>Note</th></tr>
      ${rows.map(r => `<tr><td><input type="checkbox" data-pick="${r.id}" ${LET.picked.has(r.id) ? 'checked' : ''}></td>
        <td style="white-space:nowrap">${esc(new Date(r.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</td>
        <td><b>${esc(r.owner_name || 'Current Resident')}</b></td>
        <td>${esc(r.address)}<div class="muted" style="font-size:12.5px">${esc([r.city, r.st].filter(Boolean).join(', '))} ${esc(r.zip || '')}</div></td>
        <td>${esc(r.car || '')}</td><td>${r.damage ? esc(data.damage[r.damage] || r.damage) : ''}</td><td>${esc(r.rep_name || '')}</td>
        <td>${esc(SL[r.status] || r.status)}${r.mailed_at ? `<div class="muted" style="font-size:12px">${esc(new Date(r.mailed_at).toLocaleDateString())} · ${esc(r.mailed_by || '')}</div>` : ''}</td>
        <td class="muted" style="font-size:13px">${esc(r.note || '')}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">No letters here.</p>'}
  </div>
  <details class="card" id="l-tpl"><summary style="font-weight:800;cursor:pointer">✏️ The letter (wording, return address)</summary>
    <form id="l-tf" style="margin-top:10px">
      <div class="row"><div><label>From (company)<input name="from_name" value="${esc(T.from_name)}"></label></div><div><label>Phone<input name="phone" value="${esc(T.phone)}"></label></div><div><label>Website<input name="web" value="${esc(T.web)}"></label></div></div>
      <input type="hidden" name="from_lines" value="${esc(T.from_lines)}">
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="l-win" ${T.window !== 'no' ? 'checked' : ''} style="width:auto"> Print the homeowner's name and address on the letter (for #10 window envelopes)</label>
      <input type="hidden" name="window" value="${T.window === 'no' ? 'no' : 'yes'}">
      <label>Letter<textarea name="body" rows="22" style="font-family:ui-monospace,Menlo,monospace;font-size:13px">${esc(T.body)}</textarea></label>
      <p class="help"><b>Filled in for each letter:</b> {first} (first names, e.g. "John &amp; Mary", or "Neighbor"), {name}, {car}, {address}, {date}, and the signature block of the rep who sent it: {signature} (drawn on their phone), {rep}, {rep_title}, {rep_phone}, {rep_email}. Also {phone}, {web}.<br>
      <b>Formatting:</b> **bold** · *italic* · ***bold italic*** · __bold italic underlined__ · ==highlighted== · a line starting with "# " is a bullet heading · "- " is a bullet. A blank line starts a new paragraph. Reps set their title, phone, email and signature in the phone app under <b>Me → My letter signature</b>.</p>
      <button class="primary">Save the letter</button> <button type="button" id="l-preview">Preview</button> <button type="button" id="l-reset">Back to the original wording</button>
    </form></details>`;
  $app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { LET.status = b.dataset.tab; LET.picked.clear(); renderLetters(); });
  $app.querySelectorAll('[data-pick]').forEach(c => c.onchange = () => { c.checked ? LET.picked.add(Number(c.dataset.pick)) : LET.picked.delete(Number(c.dataset.pick)); });
  const all = document.getElementById('l-all');
  if (all) all.onchange = () => { $app.querySelectorAll('[data-pick]').forEach(c => { c.checked = all.checked; c.onchange(); }); };
  const picked = () => { const ids = [...LET.picked]; if (!ids.length) toast('Tick the letters first', true); return ids; };
  const mark = async (ids, status) => { await api('POST', '/api/canvass/letters/mark', { ids, status }); LET.picked.clear(); renderLetters(); };
  document.getElementById('l-print').onclick = async () => {
    const ids = picked(); if (!ids.length) return;
    printLetters(rows.filter(r => ids.includes(r.id)), T);
    if (LET.status === 'queued' && confirm(`Did all ${ids.length} letter${ids.length > 1 ? 's' : ''} print? They'll move to Printed.`)) await mark(ids, 'printed').catch(fail);
  };
  document.getElementById('l-mailed').onclick = async () => { const ids = picked(); if (ids.length) await mark(ids, 'mailed').catch(fail); };
  document.getElementById('l-cancel').onclick = async () => { const ids = picked(); if (ids.length && confirm(`Cancel ${ids.length} letter(s)? They won't be printed.`)) await mark(ids, 'canceled').catch(fail); };
  const tf = document.getElementById('l-tf');
  tf.onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/canvass/letters/template', Object.fromEntries(new FormData(tf))); toast('Letter saved'); } catch (err) { fail(err); } };
  document.getElementById('l-win').onchange = e => { tf.elements.window.value = e.target.checked ? 'yes' : 'no'; };
  document.getElementById('l-preview').onclick = () => printLetters([rows[0] || { owner_name: 'John & Mary Sample', address: '1234 E Main St', city: 'Mesa', st: 'AZ', zip: '85201', car: 'Burgundy Toyota RAV4', rep_name: 'Michael Faught', rep_title: 'Regional Sales Manager', rep_phone: '(817) 437 8286', rep_email: 'michaelf@thedentcenter.com' }], Object.fromEntries(new FormData(tf)), true);
  document.getElementById('l-reset').onclick = async () => { if (!confirm('Go back to the original letter wording?')) return; try { await api('DELETE', '/api/canvass/letters/template'); toast('Back to the original'); renderLetters(); } catch (err) { fail(err); } };
}
// The form letter, one per page: logo, the homeowner's address (placed for a #10 window envelope), date, then the letter
// filled in with the homeowner, the car and the signature block of the rep who sent it.
const titleCase = s => s.toLowerCase().replace(/(^|[\s&/-])([a-z])/g, (m, a, c) => a + c.toUpperCase()).replace(/\b(Llc|Lp|Ii|Iii|Iv)\b/g, w => w.toUpperCase());
function letterFields(r, T) {
  const raw = String(r.owner_name || '').trim(), name = raw ? (raw === raw.toUpperCase() ? titleCase(raw) : raw) : '';
  const words = name.split(' '), first = name ? (words.length > 1 ? words.slice(0, -1).join(' ') : name) : 'Neighbor'; // "John & Mary Smith" → "John & Mary"
  return { name: name || 'Neighbor', first, car: r.car || '', address: r.address || '', rep: r.rep_name || '', rep_title: r.rep_title || '', rep_phone: r.rep_phone || '',
    rep_email: r.rep_email || '', phone: T.phone || '', web: T.web || '', date: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) };
}
// **bold** *italic* ***both*** __bold italic underline__ ==highlight== · "# Heading" bullet heading · "- item" bullet
function letterMarkup(text, f, sigUrl) {
  const inline = t => esc(t)
    .replace(/==(.+?)==/g, '<mark>$1</mark>')
    .replace(/__(.+?)__/g, '<b><i><u>$1</u></i></b>')
    .replace(/\*\*\*(.+?)\*\*\*/g, '<b><i>$1</i></b>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>');
  const filled = String(text || '').replace(/\{(\w+)\}/g, (m, k) => k === 'signature' ? '\u0000SIG\u0000' : (f[k] ?? m));
  const out = [];
  for (const para of filled.split(/\n\s*\n/)) {
    const lines = para.split('\n').filter(l => l.trim() !== '' && !/^\s*\**\s*-?\s*-?\s*\**\s*$/.test(l)); // drop lines left empty (e.g. no title / email)
    let list = null;
    const flush = () => { if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; } };
    let buf = [];
    const flushP = () => { if (buf.length) { out.push(`<p>${buf.join('<br>')}</p>`); buf = []; } };
    for (const l of lines) {
      if (l.includes('\u0000SIG\u0000')) { flushP(); flush(); out.push(sigUrl ? `<img class="sig" src="${sigUrl}">` : '<div class="sig-space"></div>'); continue; }
      const h = l.match(/^#\s+(.*)$/), li = l.match(/^\s*[-•]\s+(.*)$/);
      if (h) { flushP(); flush(); out.push(`<div class="bh">${inline(h[1])}</div>`); }
      else if (li) { flushP(); (list ??= []).push(`<li>${inline(li[1])}</li>`); }
      else { flush(); buf.push(inline(l)); }
    }
    flushP(); flush();
  }
  return out.join('');
}
function letterHtml(r, T) {
  const f = letterFields(r, T);
  const sig = r.rep_has_sig && r.rep_id ? `${location.origin}/api/canvass/letters/signature/${r.rep_id}` : (r.sig_url || '');
  const win = T.window !== 'no';
  return `<section class="pg ${win ? 'win' : ''}">
    <img class="logo" src="${location.origin}/api/brand/logo" alt="">
    ${win ? `<div class="to">${esc(r.owner_name ? f.name : 'Current Resident')}<br>${esc(r.address || '')}<br>${esc([r.city, r.st].filter(Boolean).join(', '))} ${esc(r.zip || '')}</div>` : ''}
    <div class="main"><div class="date">${esc(f.date)}</div><div class="body">${letterMarkup(T.body, f, sig)}</div></div></section>`;
}
function printLetters(rows, T, preview) {
  const css = `@page { size: letter; margin: 0; } * { box-sizing: border-box; }
    body { margin: 0; font-family: Calibri, Carlito, 'Segoe UI', Arial, sans-serif; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .pg { position: relative; width: 8.5in; height: 11in; page-break-after: always; overflow: hidden; }
    .pg:last-child { page-break-after: auto; }
    .logo { position: absolute; top: .4in; left: .85in; height: .75in; }
    .to { position: absolute; top: 1.95in; left: 1in; width: 3.6in; font-size: 11.5pt; line-height: 1.3; }
    .main { position: absolute; top: 1.4in; left: .95in; right: .9in; bottom: .45in; font-size: 10.5pt; line-height: 1.28; }
    .pg.win .main { top: 2.8in; } .pg.win .main > .date { position: absolute; top: -.75in; right: 0; margin: 0; }
    .date { margin-bottom: .14in; }
    .body p { margin: 0 0 .1in; } .body ul { margin: 0 0 .1in; padding-left: .45in; } .body li { margin: 0 0 1px; }
    .body .bh { font-weight: 700; font-style: italic; font-size: 1.12em; margin: .08in 0 .03in .25in; } .body .bh::before { content: '\\2022'; font-style: normal; margin-right: .2in; }
    .body mark { background: #ffef2e; }
    .sig { display: block; height: .5in; max-width: 2.6in; margin: -.06in 0 -.04in; object-fit: contain; object-position: left; } .sig-space { height: .4in; }
    @media screen { body { background: #888; } .pg { background: #fff; margin: 16px auto; box-shadow: 0 2px 10px rgba(0,0,0,.4); } }`;
  // shrink the type on any letter that would run past the bottom of the page
  const fit = `<script>window.fitLetters=()=>document.querySelectorAll('.main').forEach(m=>{let fs=10.5;while(m.scrollHeight>m.clientHeight+1&&fs>8){fs-=.25;m.style.fontSize=fs+'pt';}});window.addEventListener('load',()=>{fitLetters();window.fitDone=true;});<\/script>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Letters</title><style>${css}</style></head><body>${rows.map(r => letterHtml(r, T)).join('')}${fit}</body></html>`;
  if (preview) { const w = window.open('', '_blank'); if (w) { w.document.write(html); w.document.close(); } else toast('Allow pop-ups to see the preview', true); return html; }
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:8.5in;height:11in;border:0;visibility:hidden';
  document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
  const go = () => { if (!f.contentWindow.fitDone) return setTimeout(go, 150); f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); };
  setTimeout(go, 300);
  return html;
}
