// The websites' storm radar (home page): live NWS radar over the city, or any past day since 2012, played frame by frame.
// Frame lists come from /api/public/radar (src/radar.js); the radar pictures load straight from the Iowa Environmental
// Mesonet as map tiles. The current frame shows; the next few load invisibly underneath so playback doesn't flicker.
(() => {
  const root = document.querySelector('[data-radar]');
  if (!root || !window.L) return;
  const city = document.body.dataset.city || 'phx';
  const $ = s => root.querySelector(s);
  const mapEl = $('.rd-map'), playBtn = $('.rd-play'), slider = $('.rd-slider'), timeEl = $('.rd-time'), dateIn = $('.rd-date'), liveBtn = $('.rd-live'), msg = $('.rd-msg');
  const AHEAD = 3, OPACITY = 0.75, STEP_MS = 350, LIVE_EVERY = 120e3;
  const map = L.map(mapEl, { scrollWheelZoom: false, zoomControl: true, attributionControl: true });
  // OpenStreetMap blocks map tiles asked for without the site's address (the pages send none by default), so say it here,
  // the same as the canvassing map does
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 13, attribution: '&copy; OpenStreetMap contributors', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map);
  map.createPane('radar').style.zIndex = 350;
  // a click or tap on the map turns on wheel zoom, so scrolling the page doesn't zoom by accident
  map.on('click', () => map.scrollWheelZoom.enable()); mapEl.addEventListener('mouseleave', () => map.scrollWheelZoom.disable());

  let data = null, i = 0, playing = false, timer = null, liveTimer = null, seq = 0;
  const layers = new Map();
  const fmtTime = ts => new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: city === 'okc' ? 'America/Chicago' : 'America/Phoenix' });
  const fmtDay = d => new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

  function layerFor(k) {
    if (layers.has(k)) return layers.get(k);
    const l = L.tileLayer(data.tileUrl.replace('{ts}', data.frames[k].stamp), { pane: 'radar', opacity: 0, maxNativeZoom: 11, maxZoom: 13, attribution: data.attribution });
    l.ready = false; l.on('load', () => { l.ready = true; }); l.on('loading', () => { l.ready = false; });
    l.addTo(map); layers.set(k, l); return l;
  }
  function draw() {
    if (!data) return;
    const keep = new Set(); for (let k = i; k <= Math.min(i + AHEAD, data.frames.length - 1); k++) keep.add(k);
    for (const [k, l] of layers) if (!keep.has(k)) { map.removeLayer(l); layers.delete(k); }
    for (const k of keep) layerFor(k).setOpacity(k === i ? OPACITY : 0);
    const f = data.frames[i], newest = i === data.frames.length - 1;
    timeEl.textContent = `${fmtTime(f.ts)}${data.live && newest ? ' · now' : ''}`;
    slider.max = data.frames.length - 1; slider.value = i;
    slider.setAttribute('aria-valuetext', fmtTime(f.ts));
    playBtn.textContent = playing ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(playing));
    liveBtn.hidden = !(data.day !== data.today || !newest);
  }
  function stop() { playing = false; clearTimeout(timer); draw(); }
  function tick() {
    if (!playing || !data) return;
    if (i >= data.frames.length - 1) { stop(); return; }
    const next = layers.get(i + 1);
    if (next && !next.ready && Date.now() - (tick.since || 0) < 2500) { timer = setTimeout(tick, 100); return; } // let the next picture load
    i++; tick.since = Date.now(); draw(); timer = setTimeout(tick, STEP_MS);
  }
  function play() {
    if (!data) return;
    // live: replay the last two hours; a past day: from where the slider is, or from the start once it's at the end
    if (i >= data.frames.length - 1) i = data.live ? Math.max(0, data.frames.length - 30) : 0;
    playing = true; tick.since = Date.now(); draw(); clearTimeout(timer); timer = setTimeout(tick, STEP_MS);
  }
  async function load(day) {
    const my = ++seq; stop(); msg.hidden = false; msg.textContent = 'Loading the radar…';
    let r;
    try {
      const res = await fetch(`/api/public/radar?city=${city}${day ? '&date=' + day : ''}`, { headers: { Accept: 'application/json' } });
      r = await res.json(); if (!res.ok) throw new Error(r.error || 'The radar could not be loaded');
    } catch (e) { if (my === seq) msg.textContent = `${e.message}. Try another date.`; return; }
    if (my !== seq) return;
    for (const l of layers.values()) map.removeLayer(l); layers.clear();
    data = r; msg.hidden = true;
    if (!map._loaded) map.setView([r.center.lat, r.center.lng], 8);
    dateIn.max = r.today; dateIn.value = r.day;
    $('.rd-day').textContent = r.day === r.today ? 'Today' : fmtDay(r.day);
    $('.rd-src').textContent = `${r.radar.name} radar (${r.radar.id})`;
    i = r.live ? r.frames.length - 1 : Math.max(0, r.frames.findIndex(f => new Date(f.ts).getUTCHours() >= (city === 'okc' ? 18 : 19))); // a past day opens at about 1 p.m.
    if (i < 0) i = 0;
    clearInterval(liveTimer); if (r.live) liveTimer = setInterval(refresh, LIVE_EVERY);
    draw();
  }
  // Live: every 2 minutes, add the newest scans; if the newest was showing, move to it
  async function refresh() {
    if (!data?.live || document.hidden) return;
    try {
      const r = await (await fetch(`/api/public/radar?city=${city}`)).json();
      if (r.day !== data.day || r.frames.length <= data.frames.length) return;
      const atEnd = i === data.frames.length - 1; data.frames = r.frames; if (atEnd && !playing) i = data.frames.length - 1; draw();
    } catch {}
  }

  playBtn.onclick = () => (playing ? stop() : play());
  slider.oninput = () => { stop(); i = Number(slider.value); draw(); };
  dateIn.onchange = () => { if (dateIn.value) load(dateIn.value); };
  liveBtn.onclick = () => (data && data.day === data.today ? (stop(), i = data.frames.length - 1, draw()) : load(''));
  root.addEventListener('keydown', e => {
    if (e.target === dateIn || !data) return;
    if (e.key === ' ' && e.target !== slider && e.target.tagName !== 'BUTTON') { e.preventDefault(); playing ? stop() : play(); }
  });
  // Load when the section comes into view, so the rest of the page isn't slowed down
  new IntersectionObserver((es, ob) => { if (es.some(x => x.isIntersecting)) { ob.disconnect(); load(''); } }, { rootMargin: '300px' }).observe(root);
})();
