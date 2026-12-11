// Cameras page (admins): live snapshots from the shop's UniFi Protect cameras, refreshed every few seconds.
// Uses helpers from app.js (api, esc, toast, fail, ME, $app) and modal() from integrations.js.
// Pictures come through our own server (/api/cameras/snapshot), never straight from UniFi.
const CAM = { gen: 0, every: 5, paused: false, data: null };
try { const s = Number(localStorage.getItem('dc_cam_every')); if ([2, 5, 10, 30].includes(s)) CAM.every = s; } catch {}

const camTime = tz => new Date().toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });

// Load one picture as a blob so a failed load shows a message instead of a broken image
async function loadSnap(img, id, hq) {
  const r = await fetch(`/api/cameras/snapshot?id=${encodeURIComponent(id)}${hq ? '&hq=1' : ''}&t=${Date.now()}`);
  if (r.status === 401) { renderLogin(); throw new Error('login'); }
  if (!r.ok) { let m = 'No picture'; try { m = (await r.json()).error || m; } catch {} throw new Error(m); }
  const url = URL.createObjectURL(await r.blob());
  const old = img.dataset.blob;
  img.src = url; img.dataset.blob = url;
  if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
}

function camSetupCard() {
  return `<div class="card"><h2>Set up the cameras</h2>
    <p>This page shows the shop's UniFi Protect cameras. It needs two settings in Railway (Variables), then a redeploy:</p>
    <ol class="cam-steps">
      <li>Sign in at <a href="https://unifi.ui.com" target="_blank" rel="noopener">unifi.ui.com</a> with the account that owns the shop's recorder.</li>
      <li>Go to <b>API</b> (Site Manager → API) and click <b>Create API Key</b>. Copy it. It's shown only once, and it has full access, so treat it like a password.</li>
      <li>In Railway, add <code>UNIFI_API_KEY</code> with that key.</li>
      <li>Add <code>UNIFI_CONSOLE_ID</code> with the recorder's console ID (from the console's page on unifi.ui.com, or the <code>/v1/hosts</code> list in the Site Manager API).</li>
      <li>Optional: <code>UNIFI_TZ</code> (defaults to <code>America/Chicago</code>, Dallas time) and <code>UNIFI_SITE_NAME</code> (defaults to "Dallas shop").</li>
    </ol>
    <p class="help">Running Dent Center on the shop's own network instead? Use <code>UNIFI_HOST</code> (e.g. <code>https://192.168.1.1</code>) instead of <code>UNIFI_CONSOLE_ID</code>, with a key from the console's Settings → Control Plane → Integrations. Only admins can see this page.</p></div>`;
}

async function renderCameras(force) {
  if (ME.role !== 'admin') { location.hash = '#/'; return; }
  const gen = ++CAM.gen;
  const d = CAM.data = await api('GET', '/api/cameras' + (force ? '?refresh=1' : ''));
  if (gen !== CAM.gen) return;
  const head = `<div class="page-head"><div><h1>Cameras</h1><div class="sub">${esc(d.site)} · live pictures from UniFi Protect, refreshed every few seconds. Click a camera to see it bigger.</div></div>
    ${d.configured ? `<div class="actions"><label class="cam-every">Refresh every <select id="cam-every" style="width:auto;margin:0 0 0 6px">${[2, 5, 10, 30].map(s => `<option value="${s}" ${s === CAM.every ? 'selected' : ''}>${s} sec</option>`).join('')}</select></label>
      <button id="cam-pause">${CAM.paused ? '▶ Resume' : '⏸ Pause'}</button>
      <a class="btn" href="https://unifi.ui.com" target="_blank" rel="noopener" title="Recordings and playback are in UniFi Protect">Open UniFi Protect ↗</a></div>` : ''}</div>`;
  if (!d.configured) { $app.innerHTML = head + camSetupCard(); return; }
  const online = d.cameras.filter(c => c.online).length;
  $app.innerHTML = head + `
    ${d.error ? `<div class="alert red"><b>Can't reach the cameras.</b> ${esc(d.error)} <button class="small" id="cam-retry" style="margin-left:8px">Try again</button></div>` : ''}
    <div class="toolbar"><span class="muted">${d.cameras.length} camera${d.cameras.length === 1 ? '' : 's'} · ${online} online</span>
      <span class="muted" style="margin-left:auto" id="cam-stamp"></span></div>
    ${d.cameras.length ? `<div class="cam-grid" id="cam-grid">${d.cameras.map(c => `
      <figure class="cam-tile ${c.online ? '' : 'off'}" data-cam="${esc(c.id)}" title="${esc(c.name)}">
        <div class="cam-frame"><img alt="${esc(c.name)}"><div class="cam-msg">${c.online ? 'Loading…' : 'Offline'}</div></div>
        <figcaption><span class="cam-dot"></span>${esc(c.name)}</figcaption></figure>`).join('')}</div>`
      : !d.error ? '<div class="card muted">UniFi Protect has no cameras yet. Once they\'re adopted in Protect, they show up here.</div>' : ''}`;

  document.getElementById('cam-retry')?.addEventListener('click', () => renderCameras(true).catch(fail));
  document.getElementById('cam-every').onchange = e => { CAM.every = Number(e.target.value); try { localStorage.setItem('dc_cam_every', CAM.every); } catch {} };
  document.getElementById('cam-pause').onclick = e => { CAM.paused = !CAM.paused; e.target.textContent = CAM.paused ? '▶ Resume' : '⏸ Pause'; };
  $app.querySelectorAll('.cam-tile').forEach(t => t.onclick = () => openCamera(d.cameras.find(c => c.id === t.dataset.cam)));

  const tiles = [...$app.querySelectorAll('.cam-tile:not(.off)')];
  const alive = () => gen === CAM.gen && document.getElementById('cam-grid') && location.hash.startsWith('#/cameras');
  async function refreshAll() {
    // Staggered a little so 12 pictures don't all ask the recorder at the same instant
    await Promise.all(tiles.map((t, i) => new Promise(r => setTimeout(r, i * 80)).then(async () => {
      const img = t.querySelector('img'), msg = t.querySelector('.cam-msg');
      try { await loadSnap(img, t.dataset.cam); t.classList.remove('err'); msg.textContent = ''; }
      catch (e) { if (e.message === 'login') throw e; t.classList.add('err'); msg.textContent = e.message; }
    })));
    const s = document.getElementById('cam-stamp'); if (s) s.textContent = 'Updated ' + camTime(d.tz);
  }
  (async function loop() {
    let last = 0;
    while (alive()) {
      if (!CAM.paused && !document.hidden && Date.now() - last >= CAM.every * 1000) {
        last = Date.now();
        try { await refreshAll(); } catch (e) { if (e.message === 'login') return; }
      }
      await new Promise(r => setTimeout(r, 500));
    }
  })();
}

// Bigger view of one camera, full resolution, every 2 seconds while it's open
function openCamera(c) {
  if (!c) return;
  const m = modal(`<h2>${esc(c.name)}</h2>
    <div class="cam-big"><img alt="${esc(c.name)}"><div class="cam-msg">${c.online ? 'Loading…' : 'This camera is offline.'}</div></div>
    <div class="toolbar" style="margin:10px 0 0"><span class="muted" id="cam-big-stamp"></span>
      <a class="btn small" style="margin-left:auto" id="cam-save" download="${esc(c.name.replace(/[^\w -]+/g, ''))}.jpg">⬇ Save this picture</a></div>`, true);
  if (!c.online) return;
  const img = m.el.querySelector('img'), msg = m.el.querySelector('.cam-msg');
  (async function loop() {
    while (document.body.contains(m.el)) {
      if (!document.hidden) {
        try {
          await loadSnap(img, c.id, true); msg.textContent = '';
          m.el.querySelector('#cam-save').href = img.src;
          m.el.querySelector('#cam-big-stamp').textContent = 'Updated ' + camTime(CAM.data?.tz || 'America/Chicago');
        } catch (e) { if (e.message === 'login') return; msg.textContent = e.message; }
      }
      await new Promise(r => setTimeout(r, 2000));
    }
    if (img.dataset.blob) URL.revokeObjectURL(img.dataset.blob);
  })();
}
