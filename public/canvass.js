// Roof Center Canvassing — phone app for door-to-door reps (like SalesRabbit).
// Map of every door knocked, a status on each knock, damage photos, follow-ups, a leaderboard,
// and a sign-up form that puts the homeowner straight onto the office's Customers list.
const $app = document.getElementById('app');
const $title = document.getElementById('title');
const $back = document.getElementById('back');
let ME = null, CFG = null, MY = null;
let map = null, hail = null, radar = null, doors = null, terrLayer = null, meMarker = null, watchId = null, lastPos = null, follow = false, pendingOpen = null, pendingFit = null;
const photoQueue = []; // photos taken on a door that hasn't been saved yet

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const fmtStamp = s => s ? new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const ago = s => { if (!s) return ''; const m = (Date.now() - Date.parse(s)) / 60000; return m < 1 ? 'just now' : m < 60 ? Math.round(m) + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : Math.round(m / 1440) + ' days ago'; };
const place = d => [d.city, d.st].filter(Boolean).join(', ') + (d.zip ? ' ' + d.zip : '');
const tel = p => 'tel:' + String(p || '').replace(/[^\d+]/g, '');
const directions = d => `https://www.google.com/maps/dir/?api=1&destination=${d.lat},${d.lng}`;
const timeLeft = (end, start) => {
  const now = Date.now();
  if (start && Date.parse(start) > now) return 'starts ' + new Date(start).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const m = Math.max(0, Math.round((Date.parse(end) - now) / 60000));
  if (m <= 0) return 'ending now';
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return (d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm} min`) + ' left';
};
let tickTimer = null; // refreshes countdowns while a competition is on screen

async function api(method, path, body, raw) {
  const opts = { method, headers: {} };
  if (raw) { opts.body = raw; opts.headers['Content-Type'] = raw.type || 'image/jpeg'; }
  else if (body) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, opts);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (res.status === 401 && path !== '/api/login') { renderLogin(); throw new Error('login'); }
  if (!res.ok) { const e = new Error(data.error || data || 'Request failed'); e.status = res.status; e.data = data; throw e; }
  return data;
}
let toastTimer;
function toast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 6000 : 3000);
}
const fail = e => { if (e.message !== 'login') toast(e.message === 'Failed to fetch' ? 'No signal — try again in a moment.' : e.message, true); };
function header(title, backTo) {
  $title.textContent = title || '';
  $back.classList.toggle('hidden', !backTo);
  document.getElementById('hlogo').classList.toggle('hidden', !!backTo);
  $title.style.display = backTo ? '' : 'none';
  $back.onclick = () => { location.hash = backTo; };
}
function tabs(on) {
  const t = document.getElementById('tabs');
  t.classList.toggle('hidden', !ME || !on);
  t.querySelectorAll('a').forEach(a => a.classList.toggle('on', a.dataset.tab === on));
}
function sheet(html) {
  document.querySelectorAll('.sheet-bg').forEach(s => s.remove());
  const bg = document.createElement('div');
  bg.className = 'sheet-bg'; bg.style.zIndex = 1000;
  bg.innerHTML = `<div class="sheet">${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
  document.body.appendChild(bg);
  return bg;
}
function closeSheet() { document.querySelectorAll('.sheet-bg').forEach(s => s.remove()); doors?.select(null); photoQueue.length = 0; }

async function shrinkImage(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); }); }
  const s = Math.min(1, 1800 / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
}
function pickPhoto() {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment';
    inp.onchange = async () => resolve(inp.files[0] ? await shrinkImage(inp.files[0]) : null);
    inp.click();
  });
}
async function refreshMy() {
  try {
    MY = await api('GET', '/api/canvass/my');
    const due = MY.followUps.filter(f => f.follow_up_date && f.follow_up_date <= CFG.today).length;
    const b = document.getElementById('fcount'); b.textContent = due; b.classList.toggle('hidden', !due);
    const chip = document.getElementById('chip');
    if (chip) chip.innerHTML = `Today: <b>${MY.today.knocks}</b> knocked · <b>${MY.today.scouts}</b> scouted · <b>${MY.today.signed}</b> signed`
      + (MY.comps || []).map(c => `<a class="cv-chip-comp" href="#/comp/${c.id}">🏆 ${esc(c.name)}: you're <b>#${c.me?.rank ?? '–'}</b> with ${c.me?.score ?? 0} · ${esc(timeLeft(c.ends_at))}</a>`).join('');
  } catch {}
}

// ---------- live updates from other reps ----------
let es = null;
function startLive() {
  if (es) return;
  es = new EventSource('/api/events');
  es.addEventListener('canvass', e => { try { const d = JSON.parse(e.data); doors?.upsert(d); } catch {} });
  es.addEventListener('territories', () => { if (map) loadTerritories(); refreshMy(); });
  // competitions: keep the live standings fresh, and pop the results up the moment one ends
  let compTimer = null;
  const compRefresh = () => { clearTimeout(compTimer); compTimer = setTimeout(() => { const h = location.hash; if (h === '#/board') renderBoard(true).catch(() => {}); else if (/^#\/comp\/\d+$/.test(h)) route(); refreshMy(); }, 2500); };
  es.addEventListener('canvass', compRefresh);
  es.addEventListener('comp', e => { compRefresh(); try { if (JSON.parse(e.data).ended) setTimeout(checkResults, 1500); } catch {} });
}

// ---------- 📍 shift tracking: the office sees a trail of where the rep walked ----------
// Runs on every tab of the app (not only the map) while the shift is on. Phones only give a web app GPS while it is open
// on screen, so we also keep the screen awake. Points are queued on the phone and sent in batches; a dropped signal
// just means they go up later.
const Track = (() => {
  const KEY = 'cv_track_q', MIN_MOVE_M = 15, MIN_GAP_MS = 60e3, MAX_ACC_M = 60, FLUSH_MS = 20e3, MAX_SHIFT_MS = 14 * 3600e3;
  let on = false, startedAt = null, watch = null, last = null, timer = null, lock = null, gpsErr = '', sending = false;
  let queue = []; try { queue = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(queue.slice(-3000))); } catch {} };
  const meters = (a, b) => { const R = 6371000, r = x => x * Math.PI / 180, dLat = r(b[0] - a[0]), dLng = r(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

  function onFix(p) {
    gpsErr = ''; paint();
    const c = p.coords, pt = [c.latitude, c.longitude], t = p.timestamp || Date.now();
    if (c.accuracy > MAX_ACC_M) return;
    if (last && meters(last.pt, pt) < MIN_MOVE_M && t - last.t < MIN_GAP_MS) return;
    last = { pt, t };
    queue.push({ lat: +pt[0].toFixed(6), lng: +pt[1].toFixed(6), acc: Math.round(c.accuracy), t });
    save();
    if (queue.length >= 20) flush();
  }
  async function flush(beacon) {
    if (!queue.length || sending) return;
    const batch = queue.slice(0, 500);
    if (beacon && navigator.sendBeacon) {
      if (navigator.sendBeacon('/api/canvass/track', new Blob([JSON.stringify({ points: batch })], { type: 'application/json' }))) { queue = queue.slice(batch.length); save(); }
      return;
    }
    sending = true;
    try { await api('POST', '/api/canvass/track', { points: batch }); queue = queue.slice(batch.length); save(); }
    catch (e) { if (e.status && e.status < 500 && e.status !== 401) { queue = queue.slice(batch.length); save(); } } // a 4xx won't succeed later; no signal = keep and retry
    finally { sending = false; }
  }
  async function wake() {
    if (!on || lock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch {}
  }
  function run() {
    if (!navigator.geolocation) { gpsErr = "This phone's browser doesn't share GPS."; paint(); return; }
    if (watch === null) watch = navigator.geolocation.watchPosition(onFix, e => {
      gpsErr = e.code === 1 ? 'Location is blocked for this app. Allow it in your phone settings.' : 'Waiting for GPS…'; paint();
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    clearInterval(timer); timer = setInterval(() => {
      if (startedAt && Date.now() - Date.parse(startedAt) > MAX_SHIFT_MS) { stop(true); toast('Location sharing turned off after 14 hours.'); return; }
      flush();
    }, FLUSH_MS);
    wake();
  }
  function halt() {
    if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; }
    clearInterval(timer); timer = null; lock?.release().catch(() => {}); lock = null; last = null;
  }
  async function start() {
    const s = await api('POST', '/api/canvass/track/start');
    on = true; startedAt = s.started_at; run(); paint();
  }
  async function stop(quiet) {
    await flush().catch(() => {});
    halt(); on = false; startedAt = null; paint();
    try { await api('POST', '/api/canvass/track/stop'); } catch (e) { if (!quiet) fail(e); }
  }
  async function init() {
    try {
      const s = await api('GET', '/api/canvass/track/me');
      on = s.sharing; startedAt = s.started_at;
      if (on && startedAt && Date.now() - Date.parse(startedAt) > MAX_SHIFT_MS) { await stop(true); return; }
      if (on) run();
    } catch {}
    paint(); flush();
  }
  // Phones pause the page when it's hidden: send what we have, and pick the screen lock back up when it comes back
  document.addEventListener('visibilitychange', () => { if (!on) return; if (document.visibilityState === 'hidden') flush(true); else { wake(); flush(); } });
  window.addEventListener('pagehide', () => { if (on) flush(true); });
  window.addEventListener('online', () => { if (on) flush(); });

  function paint() {
    const pill = document.getElementById('trackpill');
    if (pill) {
      pill.classList.toggle('hidden', !on);
      pill.classList.toggle('warn', on && !!gpsErr);
      pill.textContent = on ? (gpsErr ? '● Location: check GPS' : '● Sharing location') : '';
      pill.onclick = sheetUI;
    }
    const fab = document.getElementById('f-track'); if (fab) fab.classList.toggle('on', on);
    const me = document.getElementById('m-track'); if (me) me.textContent = on ? '📍 Sharing my location — stop…' : '📍 Start shift (share my location)…';
  }
  function sheetUI() {
    const since = startedAt ? new Date(startedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
    const bg = on
      ? sheet(`<div style="font-weight:800;font-size:18px;margin-bottom:4px">📍 You're sharing your location</div>
          <p class="muted" style="font-size:14px;margin:0 0 10px">Since ${esc(since)}. The office sees a trail of where you've walked today.${gpsErr ? `<br><b style="color:#b45309">${esc(gpsErr)}</b>` : ''}</p>
          <p style="font-size:14px;margin:0 0 12px">Keep this app open on screen: the trail stops while your phone is locked or you're in another app. ${queue.length ? `<br><span class="muted">${queue.length} point${queue.length > 1 ? 's' : ''} waiting for signal.</span>` : ''}</p>
          <button class="big danger" id="t-stop">End shift (stop sharing)</button><button class="linkbtn" onclick="closeSheet()">Close</button>`)
      : sheet(`<div style="font-weight:800;font-size:18px;margin-bottom:4px">📍 Start your shift?</div>
          <p style="font-size:14px;margin:0 0 10px">While your shift is on, the office sees where you are and a trail of where you've walked, on the canvassing map. It only records while this app is open on your screen, and stops when you end your shift (or after 14 hours).</p>
          <p class="muted" style="font-size:13px;margin:0 0 12px">Tip: GPS with the screen on uses a lot of battery. Bring a charger or battery pack.</p>
          <button class="primary big" id="t-start">Start shift and share my location</button><button class="linkbtn" onclick="closeSheet()">Not now</button>`);
    bg.querySelector('#t-start')?.addEventListener('click', async () => { try { await start(); closeSheet(); toast('Location sharing is on'); } catch (e) { fail(e); } });
    bg.querySelector('#t-stop')?.addEventListener('click', async () => { closeSheet(); await stop(); toast('Shift ended — location sharing is off'); });
  }
  return { init, paint, stop, sheet: sheetUI, get on() { return on; } };
})();

// ---------- router ----------
async function route() {
  document.querySelectorAll('.sheet-bg').forEach(s => s.remove());
  const h = location.hash.replace(/^#/, '') || '/';
  let m;
  const onMap = h === '/' || h.startsWith('/door/') || !/^\/(signup|signed|follow|board|me|comp)/.test(h);
  clearInterval(tickTimer);
  if (onMap) document.body.classList.add('mapping'); else { document.body.classList.remove('mapping'); stopMap(); window.scrollTo(0, 0); }
  try {
    if ((m = h.match(/^\/door\/(\d+)$/))) { pendingOpen = Number(m[1]); return await renderMap(); }
    if ((m = h.match(/^\/signup\/(\d+)$/))) return await renderSignup(Number(m[1]));
    if ((m = h.match(/^\/signed\/(\d+)\/(\w+)$/))) return renderSigned(Number(m[1]), m[2]);
    if (h === '/follow') return await renderFollow();
    if (h === '/board') return await renderBoard();
    if ((m = h.match(/^\/comp\/(\d+)$/))) return await renderComp(Number(m[1]));
    if (h === '/me') return await renderMe();
    return await renderMap();
  } catch (e) { fail(e); }
}
window.addEventListener('hashchange', route);

// ---------- login ----------
function renderLogin() {
  header(''); tabs(null); stopMap(); document.body.classList.remove('mapping');
  $app.innerHTML = `<div class="card" style="margin:24px 12px;border-top:4px solid var(--gold)"><img class="login-logo" src="/logo.png" alt="The Roof Center">
    <div style="font-size:21px;font-weight:800;margin-bottom:4px;text-align:center">Canvassing log in</div>
    <p class="muted" style="margin-top:0;text-align:center">Use the username and password the office gave you.</p>
    <form id="lf"><label>Username<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off"></label>
    <label>Password<input type="password" name="password" autocomplete="current-password"></label>
    <button class="primary big">Log in</button></form></div>`;
  document.getElementById('lf').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/login', Object.fromEntries(new FormData(e.target))); start(); } catch (err) { fail(err); }
  };
}

// ---------- map ----------
function stopMap() {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  if (map) { radar?.clear?.(); map.remove(); map = null; hail = null; radar = null; doors = null; terrLayer = null; meMarker = null; }
}
let TERRS = [];
async function loadTerritories() {
  TERRS = await api('GET', '/api/canvass/territories');
  if (!map) return;
  if (terrLayer) map.removeLayer(terrLayer);
  terrLayer = CVMap.territories(map, TERRS, { myId: ME.id });
  if (pendingFit) { const t = TERRS.find(x => x.id === pendingFit); pendingFit = null; if (t) { follow = false; map.fitBounds(L.polygon(t.polygon).getBounds(), { padding: [20, 20] }); } }
}
let loadTimer = null;
// 📝 on houses with notes (the same marks as the office map), so notes left without a pin still show
let noteLayer = null;
async function loadNoteMarks() {
  if (!map) return;
  noteLayer ??= L.layerGroup().addTo(map);
  if (map.getZoom() < 15) { noteLayer.clearLayers(); return; }
  const b = map.getBounds().pad(0.2);
  let rows; try { rows = await api('GET', '/api/canvass/house-notes?bbox=' + [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].join(',')); } catch { return; }
  noteLayer.clearLayers();
  for (const r of rows) L.marker([r.lat, r.lng], { icon: L.divIcon({ className: 'cv-notemark', html: '📝', iconSize: [18, 18], iconAnchor: [-2, 20] }), title: `${r.count} note${r.count > 1 ? 's' : ''}`, zIndexOffset: -100 })
    .on('click', async () => {
      const pin = doors?.all?.().find(x => map.distance([x.lat, x.lng], [r.lat, r.lng]) < 12);
      if (pin) return openDoorById(pin.id);
      openDoor({ lat: r.lat, lng: r.lng, address: r.address || '', isNew: true, visits: [], photos: [] });
    })
    .addTo(noteLayer);
}

async function loadDoors() {
  if (!map) return;
  if (map.getZoom() < 13) { doors.set([]); return; }
  const b = map.getBounds().pad(0.3);
  const list = await api('GET', `/api/canvass/doors?bbox=${b.getSouth()},${b.getWest()},${b.getNorth()},${b.getEast()}`).catch(() => null);
  if (list && doors) doors.set(list);
}
async function renderMap() {
  header(''); tabs('map');
  if (typeof L === 'undefined') { $app.innerHTML = '<p class="pad">The map could not load. Check your signal and refresh.</p>'; return; }
  if (map) { // already on the map: just open a door if asked
    if (pendingOpen) { const id = pendingOpen; pendingOpen = null; openDoorById(id); }
    return;
  }
  $app.innerHTML = `<div class="cv-mapwrap"><div id="map"></div><div class="cv-cross"></div><div class="cv-chip" id="chip">Loading…</div>
    <div class="cv-fab"><button id="f-loc" aria-label="My location">◎</button><button id="f-sat" aria-label="Satellite">🛰️</button><button id="f-leg" aria-label="Colors">ⓘ</button><button id="f-track" aria-label="Share my location">👣</button>${CFG.hail ? '<button id="f-hail" aria-label="Hail swath">🌩️</button>' : ''}${CFG.radar ? '<button id="f-radar" aria-label="Storm replay">🎞️</button>' : ''}</div>
    <div class="cv-hailmini hidden" id="hailmini"></div>
    <div class="cv-radar hidden" id="radarpanel"></div>
    <div class="cv-knock"><button class="primary big" id="knock">＋ Knock this door</button></div></div>`;
  map = CVMap.make(document.getElementById('map'), CFG);
  doors = CVMap.doorLayer(map, d => openDoorById(d.id));
  const satBtn = document.getElementById('f-sat');
  satBtn.classList.toggle('on', map.isSatellite());
  satBtn.onclick = () => satBtn.classList.toggle('on', map.toggleSatellite());
  document.getElementById('f-leg').onclick = showGuide;
  document.getElementById('f-track').onclick = Track.sheet; Track.paint();
  if (CFG.hail) setupHail();
  if (CFG.radar) setupRadar();
  document.getElementById('f-loc').onclick = () => {
    follow = true;
    if (lastPos) map.setView(lastPos, Math.max(map.getZoom(), 18)); else toast('Waiting for GPS…');
    document.getElementById('f-loc').classList.add('on');
  };
  map.on('dragstart', () => { follow = false; document.getElementById('f-loc')?.classList.remove('on'); });
  map.on('moveend', () => { clearTimeout(loadTimer); loadTimer = setTimeout(() => { loadDoors(); loadNoteMarks(); }, 250); });
  document.getElementById('knock').onclick = () => knockHere();
  // Tap a rooftop: open that house (owner of record, house notes and the pin buttons), same as Knock this door
  // (waits a moment so a double-tap to zoom doesn't open a house)
  let tapTimer = null;
  map.on('click', e => { clearTimeout(tapTimer); if (map.getZoom() >= 16) tapTimer = setTimeout(() => knockHere(e.latlng), 300); });
  map.on('dblclick zoomstart movestart', () => clearTimeout(tapTimer));
  // GPS: blue dot; the first fix centers the map when there's no door to open
  let firstFix = !pendingOpen && !pendingFit;
  if (navigator.geolocation) {
    watchId = navigator.geolocation.watchPosition(p => {
      lastPos = [p.coords.latitude, p.coords.longitude];
      if (!map) return;
      if (!meMarker) meMarker = L.marker(lastPos, { icon: L.divIcon({ className: '', html: '<div class="cv-me"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
      else meMarker.setLatLng(lastPos);
      if (firstFix || follow) { const z = firstFix ? 18 : Math.max(map.getZoom(), 17); firstFix = false; map.setView(lastPos, z); }
    }, () => { if (firstFix) toast('Turn on Location for this app to see where you are.', true); firstFix = false; }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }
  await loadTerritories();
  await loadDoors(); loadNoteMarks();
  refreshMy();
  if (pendingOpen) { const id = pendingOpen; pendingOpen = null; openDoorById(id); }
}

// 🌩️ Hail swath under the pins for a storm day (src/hail.js). The small key bottom-left says what's showing.
function setupHail() {
  const btn = document.getElementById('f-hail'), mini = document.getElementById('hailmini');
  const day = d => new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  hail = CVMap.hailLayer(map, { api, onChange: ({ state, data, error }) => {
    btn.classList.toggle('on', state !== 'off');
    mini.classList.toggle('hidden', state === 'off');
    mini.innerHTML = state === 'loading' ? '<b>🌩️ Loading hail map…</b>' : state === 'zoom' ? '<b>🌩️ Zoom in to see the hail</b>'
      : state === 'error' ? `<b>🌩️ ${CVMap.esc(error)}</b>`
      : state === 'ok' ? `<b>🌩️ ${day(data.day)}${data.swath.features.length ? ` · up to ${CVMap.esc(data.swath.max_in)}"` : ' · no hail here'}</b><div>${CVMap.hailLegend(data, { compact: true })}</div>` : '';
  } });
  mini.onclick = btn.onclick = hailSheet;
  if (hail.lastDay()) hail.show(hail.lastDay());
}
function hailSheet() {
  const today = localDay(), d = hail.day || hail.lastDay() || today;
  const bg = sheet(`<div style="font-weight:800;font-size:18px;margin-bottom:4px">🌩️ Hail swath</div>
    <p class="muted" style="font-size:14px;margin:0 0 10px">Pick the storm day. Colors show the biggest hail the radar estimated; white pins are hail the National Weather Service had reported. Quote the reports at the door — radar estimates can run big.</p>
    <input type="date" id="h-day" value="${d}" max="${today}" min="2020-10-15" style="font-size:17px">
    ${hail.data ? `<div style="margin:8px 0">${CVMap.hailLegend(hail.data)}</div>` : ''}
    <button class="primary big" id="h-show" style="margin-top:10px">Show this storm</button>
    ${hail.day ? '<button class="big" id="h-off" style="margin-top:8px">Turn off</button>' : ''}`);
  bg.querySelector('#h-show').onclick = () => { const v = bg.querySelector('#h-day').value; if (!v) return; closeSheet(); hail.show(v); };
  const off = bg.querySelector('#h-off'); if (off) off.onclick = () => { closeSheet(); hail.off(); };
}

// 🎞️ Storm replay (src/radar.js): play a storm day's radar back over the map. Controls float above the Knock button.
function setupRadar() {
  const btn = document.getElementById('f-radar'), panel = document.getElementById('radarpanel'), wrap = panel.parentElement;
  // switching radars keeps the moment on screen
  const onRadar = id => { const f = radar.data?.frames[radar.i]; radar.load(radar.data.day, { radar: id, startAt: f && new Date(Date.parse(f.ts) + 30 * 60e3).toISOString() }); };
  const paint = CVMap.radarPanel(panel, () => radar, { onRadar });
  radar = CVMap.radarReplay(map, { api, onChange: st => { btn.classList.toggle('on', st.state !== 'off'); wrap.classList.toggle('cv-replaying', st.state !== 'off'); paint(st); } });
  btn.onclick = radarSheet;
}
// When the first hail report of the day came in, so the replay starts just before it
function firstHailTime(day) {
  const r = hail?.data; if (!r || r.day !== day) return null;
  const t = (r.reports || []).map(x => x.when).filter(Boolean).sort()[0]; return t || null;
}
function radarSheet() {
  const today = localDay(), d = radar.data?.day || hail?.day || radar.lastDay() || today;
  const bg = sheet(`<div style="font-weight:800;font-size:18px;margin-bottom:4px">🎞️ Storm replay</div>
    <p class="muted" style="font-size:14px;margin:0 0 10px">Play back the weather radar for a storm day over your map. Pause it, drag the slider to any moment, or step frame by frame. Yellow → red → pink is where the storm was strongest (pink is often hail).</p>
    <input type="date" id="r-day" value="${d}" max="${today}" min="2012-01-01" style="font-size:17px">
    <button class="primary big" id="r-go" style="margin-top:10px">▶ Replay this storm</button>
    ${radar.on ? '<button class="big" id="r-off" style="margin-top:8px">Turn off</button>' : ''}`);
  bg.querySelector('#r-go').onclick = () => { const v = bg.querySelector('#r-day').value; if (!v) return; closeSheet(); radar.load(v, { startAt: firstHailTime(v) }); };
  const off = bg.querySelector('#r-off'); if (off) off.onclick = () => { closeSheet(); radar.off(); };
}

// The door under the red cross: an existing pin within ~12 m, or a new one
function knockHere(at) {
  const c = at || map.getCenter();
  const near = doors.all().map(d => ({ d, m: map.distance(c, [d.lat, d.lng]) })).filter(x => x.m < 12).sort((a, b) => a.m - b.m)[0];
  if (near) return openDoorById(near.d.id);
  openDoor({ lat: c.lat, lng: c.lng, isNew: true, visits: [], photos: [] });
}
async function openDoorById(id) {
  try {
    const d = await api('GET', '/api/canvass/doors/' + id);
    if (map) { map.panTo([d.lat, d.lng]); doors.upsert(d); }
    openDoor(d);
  } catch (e) { fail(e); }
}

// The signature block printed at the bottom of the letters this rep sends
async function letterSignature() {
  let me; try { me = await api('GET', '/api/canvass/letters/me'); } catch (e) { return fail(e); }
  const bg = sheet(`<div style="font-weight:800;font-size:18px">✉️ My letter signature</div>
    <p class="muted" style="font-size:14px;margin:4px 0 10px">Printed at the bottom of every letter you send from a door.</p>
    <label>Title<input id="ls-title" value="${esc(me.title)}" placeholder="e.g. Regional Sales Manager"></label>
    <label>Phone<input id="ls-phone" type="tel" value="${esc(me.phone)}"></label>
    <label>Email<input id="ls-email" type="email" autocapitalize="none" value="${esc(me.email)}"></label>
    <div style="font-weight:700;font-size:14px;color:var(--muted);margin-top:4px">Signature</div>
    ${me.signature_url ? `<div id="ls-cur" style="margin:6px 0"><img src="${me.signature_url}" style="max-height:70px;max-width:100%;background:#fff;border:1px solid var(--line);border-radius:8px;padding:4px"><div><button type="button" class="linkbtn" id="ls-redo" style="width:auto;margin:0">Draw a new one</button></div></div>` : ''}
    <div class="sig-wrap ${me.signature_url ? 'hidden' : ''}" id="ls-sig"><canvas></canvas><div class="line"></div><div class="x">✕</div><button class="clear" type="button">Clear</button></div>
    <button class="primary big" id="ls-save" style="margin:10px 0 8px">Save</button><button class="linkbtn" onclick="closeSheet()">Cancel</button>`);
  const q = id => bg.querySelector('#' + id);
  let pad = me.signature_url ? null : new SigPad(q('ls-sig'));
  q('ls-redo')?.addEventListener('click', () => { q('ls-cur').remove(); q('ls-sig').classList.remove('hidden'); pad = new SigPad(q('ls-sig')); });
  q('ls-save').onclick = async e => {
    e.target.disabled = true;
    try {
      await api('PUT', '/api/canvass/letters/me', { title: q('ls-title').value, phone: q('ls-phone').value, email: q('ls-email').value, ...(pad && pad.ink ? { signature: pad.data() } : {}) });
      toast('Signature saved'); closeSheet();
    } catch (err) { e.target.disabled = false; fail(err); }
  };
}

// What every pin means
function showGuide() {
  sheet(`<div style="font-weight:800;font-size:18px;margin-bottom:4px">Pin guide</div>
    <p class="muted" style="font-size:14px;margin:0 0 6px">Move the map so the red cross is on the house, then tap <b>Knock this door</b> and pick what happened. Tap any pin to update it. Dashed outlines are territories open to every rep; thick outlines are yours.</p>
    ${CVMap.guide(CFG.statusGroups)}
    <button class="big" style="margin-top:12px" onclick="closeSheet()">Got it</button>`);
}

function openDoor(d) {
  const S = CFG.statuses;
  doors?.select(d.id || null);
  photoQueue.length = 0;
  let status = d.isNew ? null : (d.status === 'signed' ? null : d.status);
  const signed = !!d.job_id;
  // status buttons in groups (Talked to them / Nobody answered / From the street / Not a sale), each with its pin icon
  const statusBtns = Object.entries(CFG.statusGroups || { talk: '' }).map(([g, title]) => {
    const btns = Object.entries(S).filter(([k, s]) => k !== 'signed' && (s.group || 'talk') === g)
      .map(([k, s]) => `<button type="button" data-st="${k}" style="--c:${s.color}">${CVMap.dot(k, 24)}<span>${esc(s.label)}<small>${esc(s.abbr || '')}</small></span></button>`).join('');
    return btns ? `<div class="cv-status-h">${esc(title)}</div><div class="cv-status">${btns}</div>` : '';
  }).join('');
  const bg = sheet(`
    <div class="cv-addr" id="d-addr">${esc(d.address || (d.isNew ? 'Finding the address…' : 'No address'))}</div>
    <div id="d-owner" class="muted" style="font-size:13px;margin:2px 0 6px"></div>
    <div class="muted" style="font-size:14px;margin-bottom:10px" id="d-sub">${d.isNew ? 'New door' : `${esc(place(d))}${d.territory_name ? ' · ' + esc(d.territory_name) : ''} · knocked ${d.knocks}× · last ${esc(d.rep_name || '')} ${esc(ago(d.updated_at))}`}</div>
    <div id="d-hail" class="cv-doorhail hidden"></div>
    ${signed ? `<div class="hint" style="background:#e7f5ec;color:#14532d">✅ <b>Signed up</b>${d.other_rep_signup ? ` by ${esc(d.job_rep_name || 'another rep')}` : ` — job ${esc(d.job_no || '')}${d.task_status ? ' · ' + esc(String(d.task_status).split(/\s*;\s*/).join(' + ')) : ''}${d.task_status_2 ? ' + ' + esc(d.task_status_2) : ''}`}</div>` : ''}
    ${signed && !d.other_rep_signup ? '<div id="d-hover"></div>' : ''}
    <details ${d.isNew ? 'open' : ''} style="margin-bottom:10px"><summary class="muted" style="font-weight:700;font-size:14px">Address</summary>
      <label style="margin-top:8px">Street address<input id="d-street" value="${esc(d.address || '')}" placeholder="1234 E Main St" autocomplete="off"></label>
      <div class="cv-row"><label>City<input id="d-city" value="${esc(d.city || '')}"></label><label style="max-width:70px">ST<input id="d-st" maxlength="2" value="${esc(d.st || '')}"></label><label style="max-width:100px">Zip<input id="d-zip" inputmode="numeric" value="${esc(d.zip || '')}"></label></div>
    </details>
    ${signed ? '' : `<div style="display:flex;align-items:baseline;justify-content:space-between"><div style="font-weight:800;margin-bottom:2px">What happened at this door?</div><button type="button" class="linkbtn" id="d-guide" style="margin:0;width:auto">ⓘ What do these mean?</button></div><div id="d-status">${statusBtns}</div>`}
    <div id="d-fu" class="hidden"><div class="cv-row"><label>Come back on<input type="date" id="d-fdate" value="${esc(d.follow_up_date || '')}"></label><label>Time<input type="time" id="d-ftime" value="${esc(d.follow_up_time || '')}"></label></div></div>
    <div id="d-ho" class="${d.homeowner_name || d.homeowner_phone ? '' : 'hidden'}"><div class="cv-row"><label>Homeowner<input id="d-hname" value="${esc(d.homeowner_name || '')}" autocomplete="off"></label><label>Phone<input id="d-hphone" type="tel" value="${esc(d.homeowner_phone || '')}"></label></div></div>
    <div id="d-hnotes" style="margin:4px 0 12px;padding:10px;border:1px solid var(--line);border-radius:10px;background:#fffdf3"></div>
    <label>Note for this knock<textarea id="d-note" placeholder="e.g. Hail hits on the back slope, gutters dented, home after 5"></textarea></label>
    <div style="font-weight:700;font-size:14px;color:var(--muted)">Damage photos</div>
    <div class="cv-photos" id="d-photos">${(d.photos || []).map(p => `<a href="${p.url}" target="_blank"><img src="${p.url}" alt=""></a>`).join('')}<button type="button" class="add" id="d-addph">📷</button></div>
    ${signed ? '' : '<button class="primary big" id="d-save" style="margin-bottom:8px">Save</button>'}
    ${signed ? '' : '<button class="big" id="d-sign" style="margin-bottom:8px;border-color:#1f7a3f;color:#1f7a3f">📝 Sign them up</button>'}
    ${signed || d.status === 'do_not_knock' ? '' : '<button class="big" id="d-letter" style="margin-bottom:8px;border-color:#4d60a5;color:#4d60a5">✉️ Send a letter (nobody home)</button>'}
    <div id="d-letters"></div>
    ${d.homeowner_phone || !d.isNew ? `<div class="btn-row" style="margin-bottom:8px">${d.homeowner_phone ? `<a class="btn" href="${tel(d.homeowner_phone)}">📞 Call</a>` : ''}<a class="btn" href="${directions(d)}" target="_blank">🧭 Directions</a></div>` : ''}
    ${(d.visits || []).length ? `<div style="font-weight:700;font-size:14px;color:var(--muted);margin-top:8px">History</div>${d.visits.map(v => `<div class="cv-hist">${CVMap.badge(v.status)} <b>${esc(v.rep_name || '')}</b> <span class="muted">${esc(fmtStamp(v.created_at))}</span>${v.note ? `<div>${esc(v.note)}</div>` : ''}</div>`).join('')}` : ''}
    <button class="linkbtn" id="d-close">Close</button>`);
  const $ = id => bg.querySelector('#' + id);
  $('d-close').onclick = closeSheet;
  if ($('d-hover')) hoverBox($('d-hover'), d.id);
  CVMap.doorHail($('d-hail'), { api, lat: d.lat, lng: d.lng, date: radar?.data?.day || hail?.day || '' });
  // the guide opens over the door screen and closes back to it
  $('d-guide')?.addEventListener('click', () => {
    const g = document.createElement('div'); g.className = 'sheet-bg'; g.style.zIndex = 1100;
    g.innerHTML = `<div class="sheet"><div style="font-weight:800;font-size:18px;margin-bottom:4px">Pin guide</div>${CVMap.guide(CFG.statusGroups)}<button class="big" style="margin-top:12px" data-x>Back to the door</button></div>`;
    g.addEventListener('click', e => { if (e.target === g || e.target.dataset.x !== undefined) g.remove(); });
    document.body.appendChild(g);
  });
  const showFields = () => {
    $('d-fu').classList.toggle('hidden', !S[status]?.followup);
    if (S[status]?.talk && !S[status]?.dead) $('d-ho').classList.remove('hidden');
  };
  bg.querySelectorAll('[data-st]').forEach(b => {
    const paint = () => { const on = b.dataset.st === status; b.classList.toggle('on', on); b.style.background = on ? S[b.dataset.st].color : ''; };
    paint();
    b.onclick = () => { status = b.dataset.st; bg.querySelectorAll('[data-st]').forEach(x => { const on = x.dataset.st === status; x.classList.toggle('on', on); x.style.background = on ? S[x.dataset.st].color : ''; }); showFields(); };
  });
  showFields();
  // New door: look up the street address for the spot under the cross
  if (d.isNew) api('GET', `/api/canvass/geocode?lat=${d.lat}&lng=${d.lng}`).then(g => {
    if (!document.body.contains(bg)) return;
    if (g.address && !$('d-street').value) $('d-street').value = g.address;
    if (g.city && !$('d-city').value) $('d-city').value = g.city;
    if (g.st && !$('d-st').value) $('d-st').value = g.st;
    if (g.zip && !$('d-zip').value) $('d-zip').value = g.zip;
    $('d-addr').textContent = g.address || 'Type the address below';
  }).catch(() => { $('d-addr').textContent = 'Type the address below'; });
  // House notes: stay on the house (not on one knock), so everyone sees them the next time the house is tapped
  // A note on a house with no pin yet drops a Scouted pin there, so the house shows on the map (Save with a status still updates it)
  let noteCount = null;
  const hnotes = CVMap.houseNotes($('d-hnotes'), { lat: d.lat, lng: d.lng, door_id: d.id || '', address: d.address || '' }, { api, me: ME, staff: ['admin', 'office'].includes(ME?.role), onChange: async notes => {
    const added = noteCount !== null ? notes.length > noteCount : notes.length > 0; noteCount = notes.length;
    loadNoteMarks();
    if (!added || d.id) return;
    try {
      const saved = await save('scouted');
      Object.assign(d, { id: saved.id, isNew: false, status: saved.status });
      hnotes.update({ door_id: saved.id });
      toast('📝 Note saved · Scouted pin dropped');
      refreshMy();
    } catch (err) { fail(err); }
  } });
  // Owner of record from public property records (Texas, Maricopa County AZ, Oklahoma County OK)
  let owner = null;
  api('GET', `/api/canvass/owner?lat=${d.lat}&lng=${d.lng}`).then(o => {
    if (o.found) owner = o;
    if (o.found && document.body.contains(bg)) hnotes.update(d.address ? { parcel: o.parcel || '' } : { parcel: o.parcel || '', address: o.address || '' });
    const el = $('d-owner'); if (!el || !document.body.contains(bg) || !o.found) return;
    el.innerHTML = `🏠 Owner of record: <b>${esc(o.owner)}</b>${o.care_of ? ` (c/o ${esc(o.care_of)})` : ''} <button type="button" class="small" id="d-useowner">Use name</button>`;
    $('d-useowner').onclick = () => { $('d-ho').classList.remove('hidden'); if (!$('d-hname').value) $('d-hname').value = o.owner; $('d-useowner').remove(); };
  }).catch(() => {});
  $('d-street').oninput = () => { $('d-addr').textContent = $('d-street').value || 'New door'; };

  $('d-addph').onclick = async () => {
    const blob = await pickPhoto(); if (!blob) return;
    const url = URL.createObjectURL(blob);
    const img = document.createElement('img'); img.src = url; img.style.opacity = '.6';
    $('d-photos').insertBefore(img, $('d-addph'));
    if (d.id) {
      try { await api('POST', `/api/canvass/doors/${d.id}/photos`, null, blob); img.style.opacity = '1'; toast('Photo saved'); }
      catch (e) { img.remove(); fail(e); }
    } else { photoQueue.push(blob); }
  };
  const payload = () => ({
    address: $('d-street').value, city: $('d-city').value, st: $('d-st').value, zip: $('d-zip').value,
    homeowner_name: $('d-hname').value, homeowner_phone: $('d-hphone').value,
    follow_up_date: S[status]?.followup ? $('d-fdate').value : d.follow_up_date || '',
    follow_up_time: S[status]?.followup ? $('d-ftime').value : d.follow_up_time || '',
    note: $('d-note').value,
  });
  const save = async (st) => {
    const body = { ...payload(), status: st };
    let saved;
    if (d.id) saved = await api('PUT', '/api/canvass/doors/' + d.id, { ...body, my_lat: lastPos?.[0], my_lng: lastPos?.[1] });
    else saved = await api('POST', '/api/canvass/doors', { ...body, lat: d.lat, lng: d.lng });
    for (const blob of photoQueue.splice(0)) await api('POST', `/api/canvass/doors/${saved.id}/photos`, null, blob).catch(fail);
    doors?.upsert(saved);
    return saved;
  };
  $('d-save')?.addEventListener('click', async e => {
    if (!status) return toast('Tap what happened at this door first', true);
    e.target.disabled = true;
    try {
      const saved = await save(status);
      closeSheet();
      toast(`${saved.merged ? 'Updated the existing pin · ' : 'Saved · '}${S[status].label}`);
      if (navigator.vibrate) navigator.vibrate(40);
      refreshMy();
    } catch (err) { e.target.disabled = false; fail(err); }
  });
  // Letters already sent to this house
  const drawLetters = async () => {
    if (!d.id) return;
    try {
      const ls = await api('GET', `/api/canvass/doors/${d.id}/letters`);
      $('d-letters').innerHTML = ls.filter(l => l.status !== 'canceled').map(l => `<div class="hint" style="margin-bottom:8px">✉️ Letter about the ${esc(l.car || 'roof')} sent by ${esc(l.rep_name || '')} ${esc(fmtStamp(l.created_at))} · <b>${l.status === 'mailed' ? 'mailed' : l.status === 'printed' ? 'printed' : 'waiting to print'}</b></div>`).join('');
    } catch {}
  };
  drawLetters();
  // Property records list owners as "SMITH JOHN & MARY". For the letter: "John & Mary Smith". Trusts and companies → blank (Current Resident).
  const letterName = raw => {
    const n = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!n || /\b(LLC|L\.L\.C|INC|CORP|TRUST|TRUSTEE|TR|LP|LLP|ESTATE|BANK|HOMES|PROPERTIES|HOLDINGS|PARTNERS|ASSOCIATION|COMPANY|CO)\b/i.test(n)) return '';
    const cap = w => w.toLowerCase().replace(/(^|[-'])([a-z])/g, (m, a, c) => a + c.toUpperCase());
    if (n !== n.toUpperCase() || n.includes(',') ) return n.includes(',') ? n.split(',').map(x => x.trim()).reverse().join(' ').split(' ').map(cap).join(' ') : n;
    const [first, ...more] = n.split(/\s*(?:&|\/| AND )\s*/);
    const parts = first.split(' '); if (parts.length < 2) return cap(n);
    const last = parts[0], given = parts.slice(1).filter(w => w.length > 1 || more.length === 0).slice(0, 1).join(' ') || parts[1];
    const others = more.map(m => m.split(' ').filter(w => w.length > 1)[0] || m).filter(Boolean);
    return [[cap(given), ...others.map(cap)].join(' & '), cap(last)].join(' ');
  };
  // ✉️ Send a letter: the office prints and mails it to the owner of record at this house
  $('d-letter')?.addEventListener('click', () => {
    const DMG = { light: ['Light', '#f2c200'], good: ['Good', '#5cc700'], heavy: ['Heavy', '#e00000'] };
    let damage = { light_damage: 'light', good_damage: 'good', heavy_damage: 'heavy' }[status] || null;
    const g = document.createElement('div'); g.className = 'sheet-bg'; g.style.zIndex = 1100;
    g.innerHTML = `<div class="sheet"><div style="font-weight:800;font-size:18px">✉️ Letter to this house</div>
      <p class="muted" style="font-size:14px;margin:4px 0 10px">The office prints it and mails it here. Check the name and address.</p>
      <label>Name on the letter<input id="l-name" value="${esc($('d-hname').value || (owner ? letterName(owner.owner) : ''))}" placeholder="Blank = Current Resident"></label>
      <div class="muted" style="font-size:12.5px;margin:-6px 0 8px">${owner ? `Owner of record: ${esc(owner.owner)}. Fix the name if it reads wrong.` : 'No owner of record found here.'} Leave blank to send to "Current Resident".</div>
      <label>Street address<input id="l-addr" value="${esc($('d-street').value)}"></label>
      <div class="cv-row"><label>City<input id="l-city" value="${esc($('d-city').value)}"></label><label style="max-width:70px">ST<input id="l-st" maxlength="2" value="${esc($('d-st').value)}"></label><label style="max-width:100px">Zip<input id="l-zip" inputmode="numeric" value="${esc($('d-zip').value)}"></label></div>
      <label>What you saw (optional)<input id="l-car" placeholder="e.g. missing shingles on the front slope" autocapitalize="sentences"></label>
      <div style="font-weight:700;font-size:14px;color:var(--muted);margin-top:2px">Storm damage</div>
      <div class="cv-status" id="l-dmg" style="grid-template-columns:repeat(3,1fr)">${Object.entries(DMG).map(([k, [l, c]]) => `<button type="button" data-dmg="${k}" style="--c:${c}">${CVMap.dot(k + '_damage', 22)}<span>${l}</span></button>`).join('')}</div>
      <label>Note to the office (not printed)<textarea id="l-note" rows="2" placeholder="e.g. neighbors on both sides had roofs done"></textarea></label>
      <div class="muted" id="l-sighint" style="font-size:13px;margin-bottom:8px"></div>
      <button class="primary big" id="l-send" style="margin-bottom:8px">Send to the office</button><button class="linkbtn" data-x>Cancel</button></div>`;
    document.body.appendChild(g);
    const q = id => g.querySelector('#' + id);
    api('GET', '/api/canvass/letters/me').then(m => { if (!m.has_signature || !m.title) q('l-sighint').innerHTML = `The letter is signed with your name. <a href="#" id="l-setsig">Add your ${m.has_signature ? 'title' : 'signature'}</a> under Me → My letter signature.`; const a = q('l-setsig'); if (a) a.onclick = ev => { ev.preventDefault(); g.remove(); letterSignature(); }; }).catch(() => {});
    const paint = () => g.querySelectorAll('[data-dmg]').forEach(b => { const on = b.dataset.dmg === damage; b.classList.toggle('on', on); b.style.background = on ? DMG[b.dataset.dmg][1] : ''; });
    g.querySelectorAll('[data-dmg]').forEach(b => b.onclick = () => { damage = b.dataset.dmg; paint(); }); paint();
    g.addEventListener('click', e => { if (e.target === g || e.target.dataset.x !== undefined) g.remove(); });
    q('l-send').onclick = async e => {
      e.target.disabled = true;
      try {
        // the house gets a pin too: the damage level seen from the street (or keep what's already there)
        ['street', 'city', 'st', 'zip'].forEach(k => { const v = q('l-' + (k === 'street' ? 'addr' : k)).value; if (v && !$('d-' + k).value) $('d-' + k).value = v; });
        let door = d;
        if (!d.id || (damage && (!d.status || CFG.statuses[d.status]?.scout))) door = await save(damage ? damage + '_damage' : (status || 'scouted'));
        const body = { door_id: door.id, owner_name: q('l-name').value, address: q('l-addr').value, city: q('l-city').value, st: q('l-st').value, zip: q('l-zip').value, car: q('l-car').value, damage, note: q('l-note').value };
        try { await api('POST', '/api/canvass/letters', body); }
        catch (err) { if (err.status !== 409 || !confirm(err.message + '\n\nSend another one anyway?')) throw err; await api('POST', '/api/canvass/letters', { ...body, again: true }); }
        g.remove(); closeSheet(); toast('✉️ Letter sent to the office'); refreshMy();
      } catch (err) { e.target.disabled = false; fail(err); }
    };
  });
  $('d-sign')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      // Save the knock first so the lead form has a door to attach to
      const st = status && S[status]?.talk && !S[status]?.dead ? status : 'interested'; // signing up = they answered and want it
      const saved = d.id && (!status || status === d.status) ? d : await save(st); // don't count an extra knock when nothing changed
      sessionStorage.setItem('cv_signup_' + saved.id, JSON.stringify({ name: $('d-hname').value, phone: $('d-hphone').value }));
      closeSheet();
      location.hash = '#/signup/' + saved.id;
    } catch (err) { e.target.disabled = false; fail(err); }
  });
}

// ---------- sign-up: becomes a job on the Customers list ----------
// The Roof Center sign-up form, same sections as the paper form. The customer signs on the phone at the end.
class SigPad {
  constructor(wrap) {
    this.canvas = wrap.querySelector('canvas'); this.ink = false;
    const r = this.canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = r.width * dpr; this.canvas.height = r.height * dpr;
    this.ctx = this.canvas.getContext('2d'); this.ctx.scale(dpr, dpr);
    Object.assign(this.ctx, { lineWidth: 2.6, lineCap: 'round', lineJoin: 'round', strokeStyle: '#0b1a2b', fillStyle: '#0b1a2b' });
    let last = null;
    const pos = e => { const b = this.canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    this.canvas.addEventListener('pointerdown', e => { e.preventDefault(); this.canvas.setPointerCapture(e.pointerId); last = pos(e); this.ctx.beginPath(); this.ctx.arc(last.x, last.y, 1.2, 0, 7); this.ctx.fill(); this.ink = true; });
    this.canvas.addEventListener('pointermove', e => { if (!last) return; e.preventDefault(); const p = pos(e); this.ctx.beginPath(); this.ctx.moveTo(last.x, last.y); this.ctx.lineTo(p.x, p.y); this.ctx.stroke(); last = p; });
    const end = () => { last = null; };
    this.canvas.addEventListener('pointerup', end); this.canvas.addEventListener('pointercancel', end);
    wrap.querySelector('.clear').onclick = () => { this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); this.ink = false; };
  }
  data() { return this.canvas.toDataURL('image/png'); }
}
function carSvg(marks) {
  const D = CFG.form.carDiagram;
  const lbl = l => l.rotate ? `<text x="${l.x}" y="${l.y}" transform="rotate(${l.rotate} ${l.x} ${l.y})" text-anchor="middle" class="dlabel">${l.text}</text>`
    : `<text x="${l.x}" y="${l.y + 4}" text-anchor="middle" class="dlabel">${l.text}</text>`;
  return `<svg class="car" id="pd-car" viewBox="-34 -22 268 448" xmlns="http://www.w3.org/2000/svg"><rect x="-34" y="-22" width="268" height="448" fill="transparent"/>
    ${D.paths.map(d => `<path d="${d}"/>`).join('')}${D.labels.map(lbl).join('')}
    ${marks.map((m, k) => `<g class="mark prior"><circle cx="${m.x}" cy="${m.y}" r="11"/><text x="${m.x}" y="${m.y + 4}" text-anchor="middle">${k + 1}</text></g>`).join('')}</svg>`;
}

async function renderSignup(id) {
  header('Sign-up form', '#/door/' + id); tabs(null);
  const d = await api('GET', '/api/canvass/doors/' + id);
  if (d.job_id) { $app.innerHTML = `<div class="card">Already signed up as job <b>${esc(d.job_no)}</b>.</div><a class="btn big" href="#/">Back to the map</a>`; return; }
  let pre = {}; try { pre = JSON.parse(sessionStorage.getItem('cv_signup_' + id) || '{}'); } catch {}
  const name = (pre.name || d.homeowner_name || '').trim().split(/\s+/);
  const last = name.length > 1 ? name.pop() : '';
  const F = CFG.form;
  const f = (n, l, attrs = '', v = '') => `<label>${l}<input name="${n}" value="${esc(v)}" ${attrs}></label>`;
  const yn = (n, l) => `<label>${l}<div class="seg2" style="margin:6px 0 0" data-yn="${n}"><button type="button" data-v="Yes">Yes</button><button type="button" data-v="No">No</button></div><input type="hidden" name="${n}"></label>`;
  const sec = t => `<div class="cv-sec">${t}</div>`;
  const RL = F.roofLists || {};
  const dl = (n, l, opts = []) => `<label>${l}<input name="${n}" list="dl-${n}" autocomplete="off"><datalist id="dl-${n}">${opts.map(o => `<option value="${esc(o)}">`).join('')}</datalist></label>`;
  const pick = (n, l, opts = []) => `<label>${l}<select name="${n}"><option value=""></option>${opts.map(o => `<option>${esc(o)}</option>`).join('')}</select></label>`;
  $app.innerHTML = `
  <form id="sf" autocomplete="off">
    <div class="card" style="display:flex;justify-content:space-between;gap:10px;font-size:14px"><div><span class="muted">Representative</span><br><b>${esc(ME.name)}</b></div><div style="text-align:right"><span class="muted">Estimate date</span><br><b>${esc(new Date(CFG.today + 'T12:00:00').toLocaleDateString('en-US'))}</b></div></div>
    ${sec('Customer information')}<div class="card">
      <div class="cv-row">${f('first_name', 'First name *', 'required', name.join(' '))}${f('last_name', 'Last name *', 'required', last)}</div>
      ${f('address', 'Address', '', d.address || '')}
      <div class="cv-row">${f('city', 'City', '', d.city || '')}<div style="max-width:70px">${f('st', 'ST', 'maxlength="2"', d.st || '')}</div><div style="max-width:100px">${f('zip', 'Zip', 'inputmode="numeric"', d.zip || '')}</div></div>
      ${f('customer_email', 'Email address', 'type="email" autocapitalize="none"', d.homeowner_email || '')}
      ${f('cell_phone', 'Cell phone *', 'type="tel"', pre.phone || d.homeowner_phone || '')}
      <div class="cv-row">${f('home_phone', 'Home phone', 'type="tel"')}${f('work_phone', 'Work phone', 'type="tel"')}</div>
    </div>
    ${sec('Property & roof')}<div class="card">
      <label>Job type<select name="job_type">${(RL.job_type || ['INSURANCE', 'RETAIL', 'REPAIR']).map(v => `<option>${esc(v)}</option>`).join('')}</select></label>
      <div class="cv-row">${dl('roof_type', 'Roof type', RL.roof_type)}${pick('roof_layers', 'Layers', RL.roof_layers)}</div>
      <div class="cv-row">${dl('roof_pitch', 'Pitch', RL.roof_pitch)}${pick('stories', 'Stories', RL.stories)}</div>
      <div class="cv-row">${f('roof_squares', 'Squares', 'inputmode="decimal" placeholder="if you know it"')}${dl('gutters', 'Gutters', RL.gutters)}</div>
      ${f('roof_extras', 'Extras', 'placeholder="Skylights, solar, chimney, satellite dish…"')}
      <div class="cv-row">${f('mortgage_company', 'Mortgage company')}${f('loan_no', 'Loan #')}</div>
    </div>
    ${sec('Insurance information')}<div class="card">
      <label>Insurance company<input name="insurance" list="ins-list"></label><datalist id="ins-list">${CFG.insurers.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="cv-row"><label>Deductible amount<select name="deductible"><option value="">—</option>${CFG.deductibles.map(v => `<option>${esc(v)}</option>`).join('')}</select></label>${f('dol', 'Date of loss', 'type="date"')}</div>
      <div class="cv-row">${f('claim_number', 'Claim #')}${f('policy_no', 'Policy #')}</div>
      ${f('adj_name', "Adjuster's name")}
      <div class="cv-row">${f('adj_phone', "Adjuster's phone #", 'type="tel"')}<div style="max-width:90px">${f('adj_ext', 'Ext.', 'inputmode="numeric"')}</div></div>
      ${f('adj_fax', "Adjuster's fax #", 'type="tel"')}
    </div>
    ${sec('Estimate')}<div class="card">
      <label>Estimated total ($)<input name="estimate_total" inputmode="decimal" placeholder="e.g. 4,850"></label>
      <div class="muted" style="font-size:13.5px;margin-top:-6px">Take photos of the damage — roof, gutters, vents, siding, windows. They're saved to the job.</div>
    </div>
    ${sec('Authorization')}<div class="card">
      <p style="margin:0 0 8px;font-weight:800">Hand the phone to the customer to read and sign</p>
      <div class="statement" style="font-size:13.5px;max-height:260px;overflow:auto"><b>Authorization.</b> ${esc(F.authText)}</div>
      <div class="statement" style="font-size:13.5px;margin-top:8px"><b>Direction to pay.</b> ${esc(F.dtp.text)} ${esc(F.dtp.payable)}<br><b>${F.dtp.mailTo.map(esc).join('<br>')}</b>
        <div class="muted" style="font-size:12.5px;margin-top:6px">Contractor: ${F.dtp.facility.map(esc).join(', ')}${F.dtp.taxId ? ' · Tax ID #' + esc(F.dtp.taxId) : ''}</div></div>
      <div class="muted" style="font-size:13px;margin-top:8px">One signature covers both the authorization and the direction to pay.</div>
      <div style="font-weight:700;margin:12px 0 6px">Customer signature</div>
      <div class="sig-wrap" id="sig"><canvas></canvas><div class="line"></div><div class="x">✕</div><button class="clear" type="button">Clear</button></div>
      <label style="margin-top:10px">Printed name *<input name="signer_name" required></label>
    </div>
    <button class="primary big" id="sbtn">Sign up and create the job</button>
    <p class="muted" style="font-size:13.5px;text-align:center">Creates the job on the office's Customers list with you as the sales person, saves the signed form to the job, and emails the customer a copy.</p>
  </form>`;
  const form = document.getElementById('sf');
  form.signer_name.value = [name.join(' '), last].filter(Boolean).join(' ');
  form.first_name.oninput = form.last_name.oninput = () => { form.signer_name.value = [form.first_name.value, form.last_name.value].filter(Boolean).join(' '); };
  // Yes / No buttons
  form.querySelectorAll('[data-yn]').forEach(g => g.querySelectorAll('button').forEach(b => b.onclick = () => {
    g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); form[g.dataset.yn].value = b.dataset.v;
  }));
  const pad = new SigPad(document.getElementById('sig'));
  // GPS at signing, for the signing record on the PDF
  let gps = null;
  navigator.geolocation?.getCurrentPosition(p => { gps = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }; }, () => {}, { enableHighAccuracy: true, timeout: 15000 });
  form.onsubmit = async e => {
    e.preventDefault();
    if (!form.cell_phone.value && !form.home_phone.value && !form.work_phone.value) { form.cell_phone.focus(); return toast('Enter at least one phone number', true); }
    if (!pad.ink) { document.getElementById('sig').scrollIntoView({ block: 'center' }); return toast('The customer needs to sign', true); }
    const btn = document.getElementById('sbtn'); btn.disabled = true; btn.textContent = 'Saving…';
    const body = Object.fromEntries(new FormData(form));
    body.customer_sig = pad.data(); body.gps = gps;
    try {
      let r;
      try { r = await api('POST', `/api/canvass/doors/${id}/signup`, body); }
      catch (err) {
        if (err.status !== 409) throw err;
        if (!confirm(err.message)) { btn.disabled = false; btn.textContent = 'Sign up and create the job'; return; }
        r = await api('POST', `/api/canvass/doors/${id}/signup`, { ...body, force: true });
      }
      sessionStorage.removeItem('cv_signup_' + id);
      sessionStorage.setItem('cv_signed_msg', r.message || '');
      location.hash = `#/signed/${id}/${r.job_no}`;
    } catch (err) { btn.disabled = false; btn.textContent = 'Sign up and create the job'; fail(err); }
  };
}

function renderSigned(doorId, jobNo) {
  header('Signed up', '#/'); tabs(null);
  $app.innerHTML = `<div class="done-mark">✓</div><div style="text-align:center;font-size:22px;font-weight:800">Job ${esc(jobNo)} created</div>
    <p class="muted" style="text-align:center">It's on the office's Customers list with you as the sales person, with the signed form attached. ${esc(sessionStorage.getItem('cv_signed_msg') || '')} You'll see its progress under <b>Me</b>.</p>
    <div id="sg-hover"></div>
    <button class="big" id="ph" style="margin-bottom:8px">📷 Add damage photos</button>
    <a class="btn primary big" href="#/">Back to the map</a>`;
  hoverBox(document.getElementById('sg-hover'), doorId);
  document.getElementById('ph').onclick = async () => {
    const blob = await pickPhoto(); if (!blob) return;
    try { await api('POST', `/api/canvass/doors/${doorId}/photos`, null, blob); toast('Photo added to the job'); } catch (e) { fail(e); }
  };
  refreshMy();
}

// ---------- measure the roof with Hover (src/hover.js) ----------
// On a door the rep signed up: send a Hover scan to their own phone (and open Hover right away) or text the homeowner the
// link. Hover builds the 3D model; the squares and pitch show here and on the office's job, and the rep gets a notification.
const HOVER_STATE = { sent: '⏳ Link sent — take the photos in the Hover app', scanning: '📷 Taking photos…', processing: '⚙️ Photos are in — Hover is measuring (usually a few hours)',
  completed: '✅ Measured', failed: '❌ Hover couldn\'t measure it from those photos — send it again', error: '❌ Couldn\'t send', canceled: 'Canceled' };
async function hoverBox(el, doorId) {
  if (!el) return;
  let h;
  try { h = await api('GET', `/api/canvass/doors/${doorId}/hover`); } catch { el.innerHTML = ''; return; }
  if (!h.connected && !h.scans.length && !h.measurement) { el.innerHTML = ''; return; }
  const last = h.scans[0], open = last && !['completed', 'failed', 'error', 'canceled'].includes(last.state);
  const m = h.measurement;
  el.innerHTML = `<div class="cv-hover">
    <div style="font-weight:800;margin-bottom:4px">📐 Measure the roof</div>
    ${m ? `<div class="cv-hover-m"><b>${m.squares ?? '?'}</b> squares${m.pitch ? ` · <b>${esc(m.pitch)}</b> pitch` : ''}${m.stories ? ` · ${m.stories} story` : ''} <span class="muted">· ${esc(m.source || '')}</span></div>` : ''}
    ${last ? `<div style="font-size:14px;margin:4px 0">${HOVER_STATE[last.state] || esc(last.state)}<span class="muted"> · ${esc(last.capturing_name || '')} · ${esc(ago(last.created_at))}</span></div>
      ${last.error && last.state === 'error' ? `<div class="muted" style="font-size:13px;color:#b91c1c">${esc(last.error)}</div>` : ''}
      ${open && last.link ? `<a class="btn primary big" href="${esc(last.link)}" style="margin:6px 0">📱 Open Hover and take the photos</a>` : ''}
      ${open ? `<button class="linkbtn" id="hv-check" style="margin:0">Check if it's done</button>` : ''}` : ''}
    ${!h.connected ? '<div class="muted" style="font-size:13px">Hover isn\'t connected — ask the office.</div>'
      : open ? '' : `<p class="muted" style="font-size:13px;margin:4px 0 8px">${m ? 'Measure again with' : 'Walk around the house and take about 8 photos with'} the Hover app (free in the App Store / Google Play). The squares and pitch come back here and to the office's job.</p>
      <button class="big" id="hv-me" style="margin-bottom:6px;border-color:#1f3f8a;color:#1f3f8a">📱 Scan it myself now</button>
      ${h.homeowner.email ? `<button class="big" id="hv-ho" style="margin-bottom:6px">✉️ Send the link to ${esc((h.homeowner.name || 'the homeowner').split(' ')[0])}</button>` : ''}`}
  </div>`;
  const go = async (who, btn) => {
    btn.disabled = true; const t = btn.textContent; btn.textContent = 'Sending…';
    try {
      const s = await api('POST', `/api/canvass/doors/${doorId}/hover`, { who });
      if (who === 'me' && s.link) { toast('Opening Hover…'); location.href = s.link; }
      else toast(who === 'me' ? `Hover sent the link to ${h.my_email}` : `Link sent to ${h.homeowner.email}`);
      hoverBox(el, doorId);
    } catch (e) { btn.disabled = false; btn.textContent = t; fail(e); }
  };
  el.querySelector('#hv-me')?.addEventListener('click', e => go('me', e.currentTarget));
  el.querySelector('#hv-ho')?.addEventListener('click', e => { if (confirm(`Hover will email${h.homeowner.phone ? ' and text' : ''} ${h.homeowner.name || 'the homeowner'} a link to take the photos themselves. Send it?`)) go('homeowner', e.currentTarget); });
  el.querySelector('#hv-check')?.addEventListener('click', async e => {
    e.currentTarget.disabled = true;
    try { const s = await api('POST', `/api/canvass/hover/${last.id}/check`); toast(s.state === 'completed' ? 'Measured!' : 'Not done yet — you\'ll get a notification when it is'); hoverBox(el, doorId); } catch (err) { fail(err); }
  });
}

// ---------- follow-ups ----------
async function renderFollow() {
  header(''); tabs('follow');
  await refreshMy();
  const t = CFG.today, list = MY.followUps.filter(f => !CFG.statuses[f.status]?.scout), scouted = MY.followUps.filter(f => CFG.statuses[f.status]?.scout);
  const groups = [
    ['Overdue', list.filter(f => f.follow_up_date && f.follow_up_date < t)],
    ['Today', list.filter(f => f.follow_up_date === t)],
    ['Coming up', list.filter(f => f.follow_up_date && f.follow_up_date > t)],
    ['No date set', list.filter(f => !f.follow_up_date)],
    ['Scouted — still to knock', scouted],
  ].filter(g => g[1].length);
  $app.innerHTML = `<h2>Doors to go back to</h2>
    ${groups.length ? groups.map(([label, rows]) => `<h2 style="margin-top:14px">${label}</h2>${rows.map(f => `
      <div class="card">
        <div class="top"><div><div class="name">${esc(f.address || 'No address')}</div><div class="sub">${esc(f.homeowner_name || '')}${f.homeowner_name && f.city ? ' · ' : ''}${esc(f.city || '')}</div></div>${CVMap.badge(f.status)}</div>
        ${f.follow_up_date ? `<div style="margin:6px 0 8px;font-weight:700">${esc(fmtDate(f.follow_up_date))}${f.follow_up_time ? ' · ' + esc(fmtTime(f.follow_up_time)) : ''}</div>` : '<div style="height:8px"></div>'}
        <div class="btn-row">${f.homeowner_phone ? `<a class="btn" href="${tel(f.homeowner_phone)}">📞</a>` : ''}<a class="btn" href="${directions(f)}" target="_blank">🧭</a><a class="btn primary" href="#/door/${f.id}">Open</a></div>
      </div>`).join('')}`).join('') : '<div class="card muted">Nothing to follow up on. Doors you mark <b>Come back</b>, <b>Interested</b>, <b>Appointment</b> or <b>Scouted</b> show up here.</div>'}`;
}

// ---------- competitions ----------
const medal = n => n === 1 ? '🥇' : n === 2 ? '🥈' : n === 3 ? '🥉' : n;
function standingsHtml(c, limit) {
  const rows = limit ? c.standings.slice(0, limit) : c.standings;
  const meRow = limit && c.me && c.me.rank > limit ? c.standings.find(r => r.rep_id === ME.id) : null;
  const row = x => `<div class="cv-comp-row ${x.rep_id === ME.id ? 'me' : ''}"><span class="rk">${medal(x.rank)}</span><span class="nm">${esc(x.name)}${x.rep_id === ME.id ? ' (you)' : ''}</span><b>${x.score}</b></div>`;
  return rows.map(row).join('') + (meRow ? '<div class="cv-comp-row gap">⋯</div>' + row(meRow) : '');
}
function compCard(c, full) {
  const live = c.state === 'live', up = c.state === 'upcoming';
  return `<${full ? 'div' : 'a'} class="card cv-comp ${c.state}" ${full ? '' : `href="#/comp/${c.id}"`}>
    <div class="cv-comp-top"><span class="cv-comp-tag">${live ? '● LIVE' : up ? 'COMING UP' : 'FINAL'}</span><span class="muted" data-left="${esc(c.ends_at)}" data-start="${up ? esc(c.starts_at) : ''}">${c.state === 'ended' ? 'Ended ' + esc(fmtStamp(c.ends_at)) : esc(timeLeft(c.ends_at, up ? c.starts_at : null))}</span></div>
    <div class="cv-comp-name">🏆 ${esc(c.name)}</div>
    <div class="muted" style="font-size:14px">${esc(c.metric_label)} · ${esc(fmtStamp(c.starts_at))} – ${esc(fmtStamp(c.ends_at))}</div>
    ${c.prize || c.photo_url ? `<div class="cv-prize">${c.photo_url ? `<img src="${esc(c.photo_url)}" alt="">` : '<span class="gift">🎁</span>'}<div><small>PRIZE</small><b>${esc(c.prize || 'See photo')}</b></div></div>` : ''}
    ${c.state === 'ended' ? (c.winner ? `<div class="cv-winner">🥇 <b>${esc(c.winner.name)}</b> won with ${c.winner.score} ${esc(c.unit)}${c.winner.rep_id === ME.id ? ' — that’s you! 🎉' : ''}</div>` : '<div class="cv-winner">No one scored.</div>') : ''}
    ${up ? '' : `<div class="cv-comp-list">${standingsHtml(c, full ? 0 : 5)}</div>`}
    ${full && c.notes ? `<p class="muted" style="font-size:14px;margin:10px 0 0">${esc(c.notes)}</p>` : ''}
    ${!full ? '<div class="cv-comp-more">See all standings ›</div>' : ''}
  </${full ? 'div' : 'a'}>`;
}
function startTicks() {
  clearInterval(tickTimer);
  tickTimer = setInterval(() => document.querySelectorAll('[data-left]').forEach(el => { if (!el.textContent.startsWith('Ended')) el.textContent = timeLeft(el.dataset.left, el.dataset.start || null); }), 30000);
}
async function renderComp(id) {
  header('Competition', '#/board'); tabs('board');
  const c = await api('GET', '/api/canvass/comps/' + id);
  $app.innerHTML = compCard(c, true) + (c.state === 'live' ? '<p class="muted" style="font-size:13px;margin:6px 4px">Standings update live. Knocking the same door twice counts once. A tie goes to whoever got there first.</p>' : '');
  startTicks();
}
// When a competition ends: show the final standings and the prize (once per competition on this phone)
async function checkResults() {
  try {
    const r = await api('GET', '/api/canvass/comps');
    const seen = JSON.parse(localStorage.getItem('cv_comps_seen') || '[]');
    const c = r.comps.find(x => x.state === 'ended' && x.me && !seen.includes(x.id) && Date.now() - Date.parse(x.finished_at || x.ends_at) < 7 * 864e5);
    if (!c || document.querySelector('.sheet-bg')) return;
    const won = c.winner && c.winner.rep_id === ME.id;
    const bg = sheet(`<div class="cv-results-h">${won ? '🎉 You won!' : '🏁 Competition over'}</div>${compCard(c, true)}
      <div class="muted" style="text-align:center;margin:6px 0 10px">You finished <b>#${c.me.rank}</b> of ${c.me.of} with <b>${c.me.score}</b> ${esc(c.unit)}.</div>
      <button class="primary big" id="res-ok">${won ? 'Claim bragging rights 🏆' : 'Got it'}</button>`);
    const done = () => { localStorage.setItem('cv_comps_seen', JSON.stringify([...seen, c.id].slice(-100))); };
    done();
    bg.querySelector('#res-ok').onclick = () => { closeSheet(); setTimeout(checkResults, 400); };
  } catch {}
}

// ---------- leaderboard ----------
let boardPeriod = 'week';
async function renderBoard(quiet) {
  if (!quiet) { header(''); tabs('board'); }
  const [r, cr] = await Promise.all([api('GET', '/api/canvass/leaderboard?period=' + boardPeriod), api('GET', '/api/canvass/comps').catch(() => ({ comps: [] }))]);
  if (quiet && location.hash !== '#/board') return;
  const open = cr.comps.filter(c => c.state !== 'ended'), past = cr.comps.filter(c => c.state === 'ended');
  const P = [['today', 'Today'], ['week', '7 days'], ['30d', '30 days'], ['6mo', '6 months'], ['all', 'All']];
  const y = window.scrollY;
  $app.innerHTML = `${open.length ? `<h2>Competitions</h2>${open.map(c => compCard(c)).join('')}` : ''}
    <h2>Leaderboard</h2>
    <div class="seg2">${P.map(([k, l]) => `<button data-p="${k}" class="${k === boardPeriod ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${r.rows.length ? r.rows.map((x, i) => `<div class="card cv-rank ${x.rep_id === ME.id ? 'me' : ''}">
      <div class="n ${i < 3 ? 'g' + (i + 1) : ''}">${i + 1}</div>
      <div style="min-width:0"><div class="name">${esc(x.name)}${x.rep_id === ME.id ? ' (you)' : ''}</div>
        <div class="nums">${x.knocks} knocked · ${x.scouts} scouted · ${x.talks} talks · ${x.leads} leads${x.delivered ? ` · ${x.delivered} delivered` : ''}${x.paid ? ` · ${x.paid} paid` : ''}</div></div>
      <div class="big-n">${x.signed}<small>SIGNED</small></div></div>`).join('') : '<div class="card muted">No knocks yet for this period.</div>'}
    <p class="muted" style="font-size:13px;margin:6px 4px">Ranked by sign-ups, then leads, then doors knocked. Knocking the same door twice counts once. Delivered and paid follow each sign-up through the shop.</p>
    ${past.length ? `<details class="cv-past"><summary><h2 style="display:inline">Past competitions (${past.length})</h2></summary>${past.map(c => compCard(c)).join('')}</details>` : ''}`;
  if (quiet) window.scrollTo(0, y);
  $app.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { boardPeriod = b.dataset.p; renderBoard().catch(fail); });
  startTicks();
}

// ---------- me ----------
let histPeriod = '7d';
async function drawHistory() {
  const el = document.getElementById('hist'); if (!el) return;
  try {
    const h = await api('GET', '/api/canvass/history?period=' + histPeriod);
    if (!document.getElementById('hist')) return;
    const t = h.totals, s = (k, l) => `<div><b>${t[k]}</b><small>${l}</small></div>`;
    const by = { day: 'Day', week: 'Week', month: 'Month' }[h.unit];
    el.innerHTML = `<div class="cv-stats">${s('knocks', 'Knocked')}${s('scouts', 'Scouted')}${s('talks', 'Talks')}</div>
      <div class="cv-stats" style="margin-top:8px">${s('leads', 'Leads')}${s('signed', 'Signed')}${s('delivered', 'Delivered')}</div>
      <div class="card cv-hist-tbl"><table><tr><th>${by}</th><th>Knocked</th><th>Scouted</th><th>Leads</th><th>Signed</th></tr>
        ${h.buckets.map(b => `<tr class="${b.knocks || b.scouts || b.signed ? '' : 'zero'}"><td>${esc(b.label)}</td><td>${b.knocks}</td><td>${b.scouts}</td><td>${b.leads}</td><td><b>${b.signed}</b></td></tr>`).join('')}</table></div>`;
  } catch (e) { el.innerHTML = '<div class="card muted">Could not load your numbers.</div>'; }
}
// ---- Sales stats (DRS / HOME / N/N / SIGNED — the old sales stats sheet) ----
// DRS, HOME and SIGNED count themselves from the doors you knock; N/N you tap in. Any day in the last 30 can be corrected.
const SSL = { doors: 'DRS', home: 'HOME', nn: 'N/N', cars: 'SIGNED' };
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
async function drawSalesMe() {
  const el = document.getElementById('ss-me'); if (!el) return;
  const t = localDay(), dt = new Date(t + 'T12:00:00'), monday = localDay(new Date(dt.getTime() - ((dt.getDay() + 6) % 7) * 864e5));
  try {
    const r = await api('GET', `/api/sales-stats?from=${monday}&to=${t}`), key = 'u:' + ME.id, days = r.days[key] || {}, g = r.goals, c = days[t] || {};
    const box = (f, extra = '') => `<div${g[f] && (c[f] || 0) >= g[f] ? ' style="border-color:#1f7a3f;background:#eef8f1"' : ''}><b>${c[f] || 0}</b><small>${SSL[f]}${g[f] ? ` / ${g[f]}` : ''}</small>${extra}</div>`;
    const wk = { doors: 0, home: 0, nn: 0, cars: 0 };
    const list = Array.from({ length: Math.round((new Date(t + 'T12:00:00') - new Date(monday + 'T12:00:00')) / 864e5) + 1 }, (_, i) => localDay(new Date(new Date(monday + 'T12:00:00').getTime() + i * 864e5)));
    list.forEach(d => Object.keys(wk).forEach(f => (wk[f] += (days[d] || {})[f] || 0)));
    el.innerHTML = `
      <div class="cv-stats" style="grid-template-columns:repeat(4,1fr)">${box('doors')}${box('home')}
        ${box('nn', `<div style="display:flex;gap:6px;justify-content:center;margin-top:6px"><button class="small" id="nn-minus" style="min-width:38px">−</button><button class="small primary" id="nn-plus" style="min-width:38px">＋</button></div>`)}${box('cars')}</div>
      <div class="card cv-hist-tbl"><table><tr><th>This week</th><th>DRS</th><th>HOME</th><th>N/N</th><th>SIGNED</th></tr>
        ${list.slice().reverse().map(d => { const x = days[d] || {}; return `<tr data-ssday="${d}" style="cursor:pointer"><td>${esc(fmtDate(d))}</td>${['doors', 'home', 'nn', 'cars'].map(f => `<td${x.typed && x.typed[f] ? ' style="color:#1d4ed8;font-style:italic"' : ''}>${x[f] || 0}</td>`).join('')}</tr>`; }).join('')}
        <tr><td><b>Week</b></td><td><b>${wk.doors}</b></td><td><b>${wk.home}</b></td><td><b>${wk.nn}</b></td><td><b>${wk.cars}</b></td></tr></table>
        <div class="muted" style="font-size:12px;margin-top:6px">DRS, HOME and SIGNED count themselves from the doors you knock. Tap ＋ for each N/N. Tap a day to fix its numbers.</div></div>`;
    const bump = async delta => { try { await api('POST', '/api/sales-stats/nn', { delta, day: t }); drawSalesMe(); } catch (e) { fail(e); } };
    document.getElementById('nn-plus').onclick = () => bump(1);
    document.getElementById('nn-minus').onclick = () => { if ((c.nn || 0) > 0) bump(-1); };
    el.querySelectorAll('[data-ssday]').forEach(tr => tr.onclick = () => {
      const d = tr.dataset.ssday, x = days[d] || {};
      const bg = sheet(`<form id="ssf"><div style="font-weight:800;margin-bottom:4px">${esc(fmtDate(d))}</div>
        <p class="muted" style="margin:0 0 8px;font-size:13px">Change a number if the app missed some doors. Leave it blank to use the count from the app.</p>
        ${['doors', 'home', 'nn', 'cars'].map(f => `<label>${SSL[f]}<input name="${f}" inputmode="numeric" value="${x.set && x.set[f] ? x[f] : ''}" placeholder="${x[f] || 0}${x.set && x.set[f] ? '' : f === 'nn' ? '' : ' (from the app)'}"></label>`).join('')}
        <button class="primary big">Save</button></form><button class="linkbtn" onclick="closeSheet()">Cancel</button>`);
      bg.querySelector('#ssf').onsubmit = async e => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(e.target));
        try {
          for (const f of Object.keys(SSL)) {
            const was = x.set && x.set[f] ? String(x[f]) : '';
            if (fd[f].trim() !== was) await api('PUT', '/api/sales-stats/cell', { day: d, field: f, value: fd[f].trim() });
          }
          toast('Saved'); closeSheet(); drawSalesMe();
        } catch (err) { fail(err); }
      };
    });
  } catch (e) { el.innerHTML = '<div class="card muted">Could not load your sales stats.</div>'; }
}
async function renderMe() {
  header(''); tabs('me');
  await refreshMy();
  const s = (o, k, l) => `<div><b>${o[k]}</b><small>${l}</small></div>`;
  const stageBadge = st => `<span class="badge ${st === 'Paid' ? 'b-ok' : st === 'Delivered' ? 'b-ok' : 'b-soon'}">${esc(st)}</span>`;
  $app.innerHTML = `
    <div class="card"><div class="name">${esc(ME.name)}</div><div class="sub">${esc(ME.username)}</div></div>
    <button class="big" id="m-track" style="margin-bottom:8px"></button>
    <h2>Sales stats · today</h2><div id="ss-me"><div class="card muted">Loading…</div></div>
    <h2>My numbers</h2>
    <div class="seg2" id="h-seg">${[['7d', '7 days'], ['30d', '30 days'], ['6mo', '6 months']].map(([k, l]) => `<button data-h="${k}" class="${k === histPeriod ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="hist"><div class="card muted">Loading…</div></div>
    ${MY.territories.length ? `<h2>My territories</h2>${MY.territories.map(t => `<button class="card step" data-terr="${t.id}" style="display:flex;flex-direction:row;border-left:6px solid ${esc(t.color)}"><span class="txt"><b>${esc(t.name)}</b>${t.storm_date ? `<small>Storm ${esc(fmtDate(t.storm_date))}</small>` : ''}</span><span>Show on map ›</span></button>`).join('')}` : ''}
    <h2>My sign-ups</h2>
    ${MY.jobs.length ? MY.jobs.map(j => `<div class="card"><div class="top"><div><div class="name">${esc(j.customer_name)}</div><div class="sub">Job ${esc(j.job_no)}${j.vehicle ? ' · ' + esc(j.vehicle) : ''} · ${esc(fmtDate(j.signed_day))}</div></div>${stageBadge(j.stage)}</div>
      ${j.task_status ? `<div class="muted" style="font-size:13px;margin-top:6px">${esc(String(j.task_status).split(/\s*;\s*/).join(' + '))}${j.task_status_2 ? ' + ' + esc(j.task_status_2) : ''}</div>` : ''}</div>`).join('') : '<div class="card muted">No sign-ups yet. Go get one! 💪</div>'}
    <h2>Account</h2>
    <button class="big" id="m-letter" style="margin-bottom:8px">✉️ My letter signature…</button>
    <button class="big" id="m-push" style="margin-bottom:8px">🔔 Notifications…</button>
    <button class="big" id="m-pw" style="margin-bottom:8px">Change password</button>
    ${['admin', 'office'].includes(ME.role) ? '<a class="btn big" href="/#/canvass" style="margin-bottom:8px">Open the office console</a>' : '<a class="btn big" href="/?desktop" style="margin-bottom:8px">Desktop view</a>'}
    <button class="big danger" id="m-out">Log out</button>`;
  $app.querySelectorAll('[data-terr]').forEach(b => b.onclick = () => { pendingFit = Number(b.dataset.terr); location.hash = '#/'; });
  $app.querySelectorAll('[data-h]').forEach(b => b.onclick = () => { histPeriod = b.dataset.h; $app.querySelectorAll('[data-h]').forEach(x => x.classList.toggle('on', x === b)); drawHistory(); });
  drawHistory();
  drawSalesMe();
  document.getElementById('m-letter').onclick = letterSignature;
  document.getElementById('m-track').onclick = Track.sheet; Track.paint();
  document.getElementById('m-out').onclick = async () => { if (Track.on && !confirm('Log out and stop sharing your location?')) return; if (Track.on) await Track.stop?.(); await DCPush.disable().catch(() => {}); await api('POST', '/api/logout'); location.reload(); };
  document.getElementById('m-push').onclick = async () => {
    const st = await DCPush.state().catch(() => 'unsupported');
    const bg = sheet(`<div style="font-weight:800;margin-bottom:8px">Notifications</div><p>${st === 'off' ? 'Get an alert when the office assigns you a territory.' : esc(DCPush.help(st))}</p>
      ${st === 'off' ? '<button class="primary big" id="pon">Turn on</button>' : ''}${st === 'on' ? '<button class="big" id="ptest" style="margin-bottom:8px">Send a test</button><button class="big" id="poff">Turn off</button>' : ''}<button class="linkbtn" onclick="closeSheet()">Close</button>`);
    bg.querySelector('#pon')?.addEventListener('click', async () => { try { await DCPush.enable(); toast('Notifications are on'); closeSheet(); } catch (e) { fail(e); } });
    bg.querySelector('#poff')?.addEventListener('click', async () => { await DCPush.disable(); toast('Notifications are off'); closeSheet(); });
    bg.querySelector('#ptest')?.addEventListener('click', async () => { try { const r = await DCPush.test(); toast(r.sent ? 'Test sent' : 'No device signed up', !r.sent); } catch (e) { fail(e); } });
  };
  document.getElementById('m-pw').onclick = () => {
    const bg = sheet(`<form id="pf"><div style="font-weight:800;margin-bottom:8px">Change password</div>
      <label>Current password<input type="password" name="current" required autocomplete="current-password"></label>
      <label>New password<input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
      <button class="primary big">Change password</button></form><button class="linkbtn" onclick="closeSheet()">Cancel</button>`);
    bg.querySelector('#pf').onsubmit = async e => {
      e.preventDefault();
      try { await api('POST', '/api/me/password', Object.fromEntries(new FormData(e.target))); toast('Password changed'); closeSheet(); } catch (err) { fail(err); }
    };
  };
}

// ---------- start ----------
async function start() {
  try {
    ME = (await (await fetch('/api/me')).json()).user;
    if (ME) { const hl = document.getElementById('hlogo'); if (hl) hl.src = '/api/brand/logo'; } // the company's own logo
    if (!ME) return renderLogin();
    if (ME.role === 'valet' || ME.role === 'tech') { location.href = '/driver'; return; }
    CFG = await api('GET', '/api/canvass/config');
    CVMap.setStatuses(CFG.statuses);
    startLive(); route(); DCPush.refresh?.(); Track.init();
    setTimeout(checkResults, 1200);
  } catch { $app.innerHTML = '<p class="pad">Could not reach the server. Check your signal and refresh.</p>'; }
}
start();
