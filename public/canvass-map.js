// Map helpers shared by the canvassing phone app (/canvass) and the office console's Canvassing page.
// Uses Leaflet (loaded from /vendor/leaflet.js) with OpenStreetMap street tiles and Esri satellite imagery.
window.CVMap = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let STATUSES = {};

  function make(el, cfg, { center, zoom } = {}) {
    STATUSES = cfg.statuses;
    const map = L.map(el, { zoomControl: false, maxZoom: 21, attributionControl: true });
    // OpenStreetMap refuses tile requests that don't say which site they come from. The app's Referrer-Policy (same-origin) hides that,
    // so map tiles send just the site's address (never the page path or anything after it).
    const tileOpts = { maxZoom: 21, maxNativeZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin' };
    const street = L.tileLayer(cfg.tiles.street, { ...tileOpts, attribution: cfg.tiles.streetAttribution });
    const sat = L.tileLayer(cfg.tiles.satellite, { ...tileOpts, attribution: cfg.tiles.satelliteAttribution });
    let useSat = false; try { useSat = localStorage.getItem('cv_sat') === '1'; } catch {}
    (useSat ? sat : street).addTo(map);
    map.toggleSatellite = () => {
      useSat = !useSat;
      map.removeLayer(useSat ? street : sat); (useSat ? sat : street).addTo(map);
      try { localStorage.setItem('cv_sat', useSat ? '1' : '0'); } catch {}
      return useSat;
    };
    map.isSatellite = () => useSat;
    let saved = null; try { saved = JSON.parse(localStorage.getItem('cv_view') || 'null'); } catch {}
    map.setView(center || (saved && saved.c) || [33.4152, -111.8315], zoom || (saved && saved.z) || 15);
    map.on('moveend', () => { try { localStorage.setItem('cv_view', JSON.stringify({ c: [map.getCenter().lat, map.getCenter().lng], z: map.getZoom() })); } catch {} });
    return map;
  }

  // A colored circle with the status icon for each door (the SalesRabbit pin set: $ ☻ ↻ ? ✓ ✕ !)
  function icon(d, selected) {
    const s = STATUSES[d.status] || { color: '#999', icon: '' };
    const size = selected ? 30 : 24;
    return L.divIcon({
      className: 'cv-pin', iconSize: [size, size], iconAnchor: [size / 2, size / 2],
      html: `<span style="background:${s.color};width:${size}px;height:${size}px;font-size:${Math.round(size * (s.icon === '☻' ? 0.82 : 0.58))}px;${selected ? 'box-shadow:0 0 0 4px rgba(255,221,0,.9),0 1px 4px rgba(0,0,0,.5)' : ''}">${esc(s.icon || '')}</span>`,
    });
  }
  // The round icon on its own (status buttons, legend, guide)
  const dot = (st, size = 22) => { const s = STATUSES[st] || { color: '#999', icon: '' };
    return `<b class="cv-dot" style="background:${s.color};width:${size}px;height:${size}px;font-size:${Math.round(size * (s.icon === '☻' ? 0.82 : 0.58))}px">${esc(s.icon || '')}</b>`; };
  // What every pin means, grouped the way they sit on the door screen
  function guide(groups) {
    const g = groups || { talk: 'Talked to them', knock: 'Nobody answered', scout: 'From the street (not knocked)', dead: 'Not a sale' };
    const counts = s => s.scout ? 'counts as scouted' : s.talk ? (s.lead ? 'door knocked · talked · lead' : 'door knocked · talked') : s.knock ? 'door knocked' : 'not counted';
    return Object.entries(g).map(([k, title]) => {
      const rows = Object.entries(STATUSES).filter(([, s]) => (s.group || 'talk') === k);
      return rows.length ? `<div class="cv-guide-h">${esc(title)}</div>${rows.map(([st, s]) => `<div class="cv-guide-row">${dot(st, 30)}<div><div><b>${esc(s.label)}</b> <span class="cv-abbr">${esc(s.abbr || '')}</span></div>
        <div class="cv-guide-d">${esc(s.desc || '')}</div><div class="cv-guide-c">${esc(counts(s))}${s.followup ? ' · asks for a come-back date' : ''}</div></div></div>`).join('')}` : '';
    }).join('');
  }

  // Keeps one marker per door and updates them in place (used for live updates from other reps)
  function doorLayer(map, onClick) {
    const group = L.layerGroup().addTo(map), byId = new Map();
    let selected = null;
    return {
      set(list) {
        const keep = new Set(list.map(d => d.id));
        for (const [id, m] of byId) if (!keep.has(id)) { group.removeLayer(m); byId.delete(id); }
        list.forEach(d => this.upsert(d));
      },
      upsert(d) {
        if (d.deleted) { const m = byId.get(d.id); if (m) { group.removeLayer(m); byId.delete(d.id); } return; }
        let m = byId.get(d.id);
        if (!m) { m = L.marker([d.lat, d.lng], { icon: icon(d, d.id === selected) }).addTo(group); m.on('click', () => onClick(m.door)); byId.set(d.id, m); }
        else { m.setLatLng([d.lat, d.lng]); m.setIcon(icon(d, d.id === selected)); }
        m.door = d;
        m.bindTooltip(esc(d.address || (STATUSES[d.status] || {}).label || ''), { direction: 'top', offset: [0, -10] });
      },
      select(id) {
        const prev = byId.get(selected); selected = id;
        if (prev) prev.setIcon(icon(prev.door, false));
        const m = byId.get(id); if (m) m.setIcon(icon(m.door, true));
      },
      get: id => byId.get(id)?.door,
      all: () => [...byId.values()].map(m => m.door),
    };
  }

  function territories(map, list, { onClick, myId } = {}) {
    const g = L.layerGroup().addTo(map);
    for (const t of list) {
      const mine = myId && t.rep_id === myId;
      const poly = L.polygon(t.polygon, { color: t.color, weight: mine ? 4 : 2, fillOpacity: mine ? 0.12 : 0.06, dashArray: t.rep_id ? null : '6 6', interactive: !!onClick });
      poly.bindTooltip(`${esc(t.name)}${t.rep_name ? ' · ' + esc(t.rep_name) : ' · open to all reps'}`, { sticky: true });
      if (onClick) poly.on('click', e => { L.DomEvent.stopPropagation(e); onClick(t, poly, e); });
      poly.addTo(g);
    }
    return g;
  }

  // Click corners on the map to draw a territory. Returns a promise of [[lat, lng], ...] or null if canceled.
  function drawPolygon(map, { onChange } = {}) {
    return new Promise(resolve => {
      const pts = [], line = L.polyline([], { color: '#ffb300', weight: 3, dashArray: '6 4' }).addTo(map);
      const dots = L.layerGroup().addTo(map);
      map.getContainer().style.cursor = 'crosshair'; drawPolygon.active = true;
      map.doubleClickZoom.disable();
      const redraw = () => { line.setLatLngs(pts.length > 2 ? [...pts, pts[0]] : pts); onChange?.(pts.length); };
      const click = e => { pts.push([e.latlng.lat, e.latlng.lng]); L.circleMarker(e.latlng, { radius: 5, color: '#ffb300', fillOpacity: 1 }).addTo(dots); redraw(); };
      const done = result => {
        map.off('click', click); map.off('dblclick', dbl); map.removeLayer(line); map.removeLayer(dots);
        map.getContainer().style.cursor = ''; map.doubleClickZoom.enable(); drawPolygon.active = false;
        resolve(result);
      };
      const dbl = () => { if (pts.length >= 3) done(pts.slice()); };
      map.on('click', click); map.on('dblclick', dbl);
      drawPolygon.current = { finish: () => done(pts.length >= 3 ? pts.slice() : null), cancel: () => done(null), undo: () => { pts.pop(); dots.getLayers().slice(-1).forEach(l => dots.removeLayer(l)); redraw(); } };
    });
  }


  // Notes kept on a house: a list plus an "Add note" box, inside any popup or sheet.
  // place = { lat, lng, door_id?, parcel?, address? }; opts = { api, me, staff, onChange }
  function houseNotes(el, place, { api, me, staff, onChange } = {}) {
    let notes = [], busy = false;
    const when = s => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    const qs = () => new URLSearchParams(Object.fromEntries(Object.entries(place).filter(([, v]) => v !== null && v !== undefined && v !== ''))).toString();
    el.innerHTML = `<div class="cv-hn"><div class="cv-hn-h">📝 House notes</div><div class="cv-hn-list"><div class="muted" style="font-size:13px">Loading notes…</div></div>
      <textarea class="cv-hn-in" rows="2" placeholder="Add a note about this house (gate code, dog, owner works nights, HOA…)"></textarea>
      <button type="button" class="small primary cv-hn-add">Add note</button></div>`;
    const list = el.querySelector('.cv-hn-list'), input = el.querySelector('.cv-hn-in'), add = el.querySelector('.cv-hn-add');
    const draw = () => {
      list.innerHTML = notes.length ? notes.map(n => `<div class="cv-hn-item"><div>${esc(n.note).replace(/\n/g, '<br>')}</div>
        <div class="muted" style="font-size:12px">${esc(n.user_name || '')} · ${esc(when(n.created_at))}${staff || n.user_id === me?.id ? ` · <a href="#" data-del="${n.id}">delete</a>` : ''}</div></div>`).join('')
        : '<div class="muted" style="font-size:13px">No notes on this house yet.</div>';
      list.querySelectorAll('[data-del]').forEach(a => a.onclick = async e => {
        e.preventDefault();
        if (!confirm('Delete this note?')) return;
        try { await api('DELETE', '/api/canvass/house-notes/' + a.dataset.del); notes = notes.filter(n => n.id !== Number(a.dataset.del)); draw(); onChange?.(notes); } catch (err) { alert(err.message || err); }
      });
    };
    const load = async () => { try { notes = await api('GET', '/api/canvass/house-notes?' + qs()); draw(); } catch { list.innerHTML = '<div class="muted" style="font-size:13px">Notes could not load.</div>'; } };
    add.onclick = async () => {
      const note = input.value.trim(); if (!note || busy) return;
      busy = true; add.disabled = true;
      try { notes = await api('POST', '/api/canvass/house-notes', { ...place, note }); input.value = ''; draw(); onChange?.(notes); }
      catch (err) { alert(err.message || err); }
      finally { busy = false; add.disabled = false; }
    };
    load();
    // the owner-of-record lookup answers later with the parcel # and address: match on those too
    return { update(more) { const before = qs(); Object.assign(place, more); if (qs() !== before) load(); }, get notes() { return notes; } };
  }

  // Hail swath for a storm day (src/hail.js): NOAA radar hail-size bands under everything else, and the NWS hail
  // reports as small hailstone pins. The bands sit in their own pane above the street / satellite tiles and below
  // territories and door pins, and don't take clicks, so tapping a house works the same with the swath on.
  // onChange({ day, state: 'loading' | 'ok' | 'error' | 'zoom' | 'off', data, error })
  function hailLayer(map, { api, onChange } = {}) {
    const pane = (name, z, clicks) => { if (!map.getPane(name)) { const p = map.createPane(name); p.style.zIndex = z; if (!clicks) p.style.pointerEvents = 'none'; } };
    pane('hail', 350, false); pane('hailReports', 590, true);
    const bands = L.layerGroup().addTo(map), pins = L.layerGroup().addTo(map);
    let day = null, shown = null, seq = 0, timer = null;
    const fmt = s => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const covers = b => shown && shown.bbox[0] <= b.getSouth() && shown.bbox[1] <= b.getWest() && shown.bbox[2] >= b.getNorth() && shown.bbox[3] >= b.getEast();
    function draw(r) {
      bands.clearLayers(); pins.clearLayers();
      L.geoJSON(r.swath, { pane: 'hail', interactive: false,
        style: f => ({ color: f.properties.line, weight: 1.25, opacity: 0.8, fillColor: f.properties.color, fillOpacity: 0.4 }) }).addTo(bands);
      for (const x of r.reports || []) {
        const size = x.size ? `${x.size}"` : '?';
        L.marker([x.lat, x.lng], { pane: 'hailReports', icon: L.divIcon({ className: 'cv-hailpin', html: `<span>${esc(size)}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] }) })
          .bindPopup(`<b>${x.size ? esc(size) + ' hail' : 'Hail'} reported</b><div>${esc(x.place)}</div><div class="muted">${x.when ? esc(fmt(x.when)) : ''}${x.source ? ' · ' + esc(x.source) : ''}</div>
            ${x.remark ? `<div style="margin-top:4px"><i>${esc(x.remark)}</i></div>` : ''}<div class="muted" style="font-size:11px;margin-top:4px">National Weather Service storm report</div>`)
          .addTo(pins);
      }
    }
    async function load(force) {
      if (!day) return;
      const b = map.getBounds();
      if (!force && covers(b)) return;
      if (map.getZoom() < 8) { onChange?.({ day, state: 'zoom' }); return; }
      const my = ++seq;
      onChange?.({ day, state: 'loading' });
      let r;
      try { r = await api('GET', `/api/canvass/hail?date=${day}&bbox=${[b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map(x => x.toFixed(3)).join(',')}`); }
      catch (e) { if (my === seq) { bands.clearLayers(); pins.clearLayers(); shown = null; onChange?.({ day, state: 'error', error: e.message || String(e) }); } return; }
      if (my !== seq) return;
      shown = r; draw(r); onChange?.({ day, state: 'ok', data: r });
    }
    map.on('moveend', () => { clearTimeout(timer); timer = setTimeout(() => load(false), 400); });
    return {
      get day() { return day; }, get data() { return shown; },
      show(d) { day = d; shown = null; try { localStorage.setItem('cv_hail', d); } catch {} return load(true); },
      off() { day = null; shown = null; seq++; bands.clearLayers(); pins.clearLayers(); try { localStorage.removeItem('cv_hail'); } catch {} onChange?.({ state: 'off' }); },
      lastDay() { try { return localStorage.getItem('cv_hail'); } catch { return null; } },
    };
  }
  // Size key for the swath, plus what the bands are and the biggest hail in view
  function hailLegend(r, { compact } = {}) {
    const feats = r?.swath?.features || [], tiers = [['#FDE047', '¾–1"'], ['#FB923C', '1–1½"'], ['#EF4444', '1½–2"'], ['#A855F7', '2"+']];
    const key = tiers.map(([c, l]) => `<span class="cv-hailkey"><i style="background:${c}"></i>${l}</span>`).join('');
    if (compact) return key;
    const d = r ? new Date(r.day + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const n = (r?.reports || []).length;
    return `${key}<div class="cv-hailnote">${feats.length ? `Biggest radar estimate here: <b>${esc(r.swath.max_in)}"</b>` : 'No hail ¾" or bigger in this area'} · ${esc(d)} (5 a.m.–5 a.m.)${r?.live ? ' · <b>still updating</b>' : ''}
      · ${n ? `${n} NWS hail report${n > 1 ? 's' : ''} (white pins)` : r?.reports_error ? 'NWS reports unavailable' : 'no NWS hail reports'}.
      Radar estimates can run big — quote the NWS reports at the door.</div>`;
  }

  // ▶ Storm replay (src/radar.js): the NEXRAD radar for a storm day, frame by frame, over the map. The server says which
  // radar and which scan times; tiles load straight from the Iowa Environmental Mesonet. The current frame shows, and
  // the next few load invisibly underneath so playback doesn't flicker; playback waits for a frame that's still loading.
  // onChange({ state: 'loading' | 'ok' | 'error' | 'off', data, i, playing, speed, error })
  function radarReplay(map, { api, onChange } = {}) {
    if (!map.getPane('radar')) { const p = map.createPane('radar'); p.style.zIndex = 340; p.style.pointerEvents = 'none'; } // under the hail bands (350)
    const AHEAD = 4, OPACITY = 0.72, SPEEDS = [1, 2, 4], LIVE_EVERY = 120e3;
    let data = null, i = 0, playing = false, speed = 1, timer = null, seq = 0, state = 'off', error = null;
    let view = 'reflectivity', following = false, liveTimer = null;
    // Live (today): every 2 minutes ask for the newest scans; frames are only ever added at the end. While following,
    // jump to the newest one.
    async function refresh() {
      if (!data?.live || !document.body.contains(map.getContainer())) { clearInterval(liveTimer); return; }
      const my = seq, c = map.getCenter();
      let r; try { r = await api('GET', `/api/canvass/radar?date=${data.day}&lat=${c.lat.toFixed(4)}&lng=${c.lng.toFixed(4)}&radar=${data.radar.id}${view === 'velocity' ? '&view=velocity' : ''}`); } catch { return; }
      if (my !== seq || !data || r.frames.length <= data.frames.length) return;
      data.frames = r.frames; data.live = r.live;
      if (following && !playing) i = data.frames.length - 1;
      draw();
    }
    const layers = new Map(); // frame index → tile layer
    // Sharp close-up (src/radar.js closeUrl): zoomed in to data.closeZoom or more, a frame is drawn from the radar's own
    // Level II scan instead of the IEM tiles. A frame whose close-up fails (no scan in the archive) goes back to the IEM
    // picture; if three frames in a row fail, the close-up is off until the next storm day is loaded.
    const noClose = new Set(); let closeFails = 0, closeBroken = false;
    const closeKind = k => !!(data?.closeUrl && !closeBroken && !noClose.has(k) && map.getZoom() >= data.closeZoom);
    // Hail size at each frame (src/hail.js /hail-frames: NOAA's 2-minute hail estimate), drawn over the radar picture.
    // Frames are asked for a few at a time, for the map area snapped to ½° (the same squares the server keeps).
    if (!map.getPane('hailNow')) { const p = map.createPane('hailNow'); p.style.zIndex = 345; p.style.pointerEvents = 'none'; }
    const hailGroup = L.layerGroup().addTo(map), hailCache = new Map(), hailAsked = new Set();
    let hailOn = (() => { try { return localStorage.getItem('cv_rp_hail') !== '0'; } catch { return true; } })(), hailErr = null, hailSeq = 0;
    const tkey = ts => new Date(ts).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const snap = (x, up) => (up ? Math.ceil(x * 2) : Math.floor(x * 2)) / 2;
    const hailBox = () => { const b = map.getBounds(); return [snap(b.getSouth()), snap(b.getWest()), snap(b.getNorth(), 1), snap(b.getEast(), 1)]; };
    const hailFor = k => data && hailCache.get(hailBox().join(',') + '|' + tkey(data.frames[k].ts));
    function hailInfo() {
      if (!hailOn) return { on: false };
      if (map.getZoom() < 8) return { on: true, state: 'zoom' };
      const box = hailBox(); if (box[2] - box[0] > 3 || box[3] - box[1] > 3) return { on: true, state: 'zoom' };
      if (hailErr) return { on: true, state: 'error', error: hailErr };
      const f = data && hailFor(i);
      if (!f) return { on: true, state: 'loading' };
      if (f.error) return { on: true, state: 'none' };
      return { on: true, state: 'ok', max_in: f.max_in || 0, valid: f.valid };
    }
    const emit = () => onChange?.({ state, data, i, playing, speed, error, view, following, closeup: !!data && closeKind(i), hail: hailInfo(), cells: { on: cellsOn, n: data && cellsOn ? (cellCache.get(cellKey(i)) || []).length : 0 } });
    function drawHail() {
      hailGroup.clearLayers();
      const f = hailOn && data && hailFor(i);
      if (!f || !f.features?.length) return;
      L.geoJSON({ type: 'FeatureCollection', features: f.features }, { pane: 'hailNow', interactive: false,
        style: x => ({ color: x.properties.line, weight: 1.5, opacity: 0.95, fillColor: x.properties.color, fillOpacity: 0.55 }) }).addTo(hailGroup);
    }
    async function loadHail() {
      if (!hailOn || !data || hailInfo().state === 'zoom') return;
      const box = hailBox(), bs = box.join(',');
      const want = [];
      for (let k = Math.max(0, i - 1); k <= Math.min(i + AHEAD + 3, data.frames.length - 1) && want.length < 8; k++) {
        const at = tkey(data.frames[k].ts), ck = bs + '|' + at;
        if (!hailCache.has(ck) && !hailAsked.has(ck)) want.push(at);
      }
      if (!want.length) return;
      want.forEach(at => hailAsked.add(bs + '|' + at));
      const my = hailSeq;
      try {
        const r = await api('GET', `/api/canvass/hail-frames?at=${want.join(',')}&bbox=${bs}`);
        if (my !== hailSeq) return;
        hailErr = null;
        for (const [at, f] of Object.entries(r.frames || {})) hailCache.set(bs + '|' + at, f);
        for (const at of want) if (!hailCache.has(bs + '|' + at)) hailCache.set(bs + '|' + at, { at, error: 'no answer' }); // never ask for it again in a loop
        if (hailCache.size > 3000) hailCache.delete(hailCache.keys().next().value);
      } catch (e) {
        if (my !== hailSeq) return;
        hailErr = /HAIL_URL|503/.test(e.message || '') ? "Hail sizes aren't set up on this server" : (e.message || String(e));
      } finally { want.forEach(at => hailAsked.delete(bs + '|' + at)); }
      drawHail(); emit();
      if (!hailErr) loadHail(); // keep a few frames ahead
    }
    map.on('moveend', () => { if (data && hailOn) { drawHail(); emit(); loadHail(); } });
    // Storm cells at each frame (src/radar.js /radar-cells: the radar's own storm table): a marker per cell with its
    // biggest hail estimate and an arrow for where it's heading; tap for the chance of hail, tops and speed.
    if (!map.getPane('cells')) { const p = map.createPane('cells'); p.style.zIndex = 600; }
    const cellGroup = L.layerGroup().addTo(map), cellCache = new Map(), cellAsked = new Set();
    let cellsOn = (() => { try { return localStorage.getItem('cv_rp_cells') !== '0'; } catch { return true; } })(), cellSeq = 0;
    const cellKey = k => data.radar.id + '|' + tkey(data.frames[k].ts);
    const sizeColor = x => (x >= 2 ? '#A855F7' : x >= 1.5 ? '#EF4444' : x >= 1 ? '#FB923C' : x >= 0.75 ? '#FDE047' : '#cbd5e1');
    const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((d % 360) + 360) % 360 / 45) % 8];
    function drawCells() {
      cellGroup.clearLayers();
      const list = cellsOn && data && cellCache.get(cellKey(i));
      if (!Array.isArray(list)) return;
      for (const c of list) {
        const to = c.from == null ? null : (c.from + 180) % 360, size = c.size || 0, spin = c.tvs || c.meso;
        const html = `<div class="cv-cell" style="--c:${sizeColor(size)}">${to == null ? '' : `<i class="cv-cell-arrow" style="transform:rotate(${to - 90}deg)">➤</i>`}<b>${size >= 0.5 ? esc(size) + '"' : '•'}</b>${spin ? '<u>🌀</u>' : ''}</div>`;
        L.marker([c.lat, c.lng], { pane: 'cells', icon: L.divIcon({ className: 'cv-cellmark', html, iconSize: [46, 24], iconAnchor: [23, 12] }), keyboard: false })
          .bindPopup(`<b>Storm cell ${esc(c.id)}</b> · ${esc(data.radar.name)} radar
            <div>Biggest hail it estimates: <b>${size ? esc(size) + '"' : 'none'}</b></div>
            <div>Chance of hail ${c.poh ?? '?'}% · of severe hail (1"+) ${c.posh ?? '?'}%</div>
            <div class="muted">${c.top != null ? `Tops ${esc(Math.round(c.top))}k ft · ` : ''}${c.dbz != null ? `${esc(c.dbz)} dBZ · ` : ''}${to != null && c.kt != null ? `moving ${compass(to)} at ${Math.round(c.kt * 1.15)} mph` : ''}</div>
            ${c.tvs ? '<div><b>⚠️ Tornado vortex signature</b></div>' : c.meso ? `<div>🌀 Rotation (mesocyclone, strength ${esc(c.meso)})</div>` : ''}
            <div class="muted" style="font-size:11px;margin-top:4px">NWS radar storm table · ${c.valid ? esc(new Date(c.valid).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) : ''}</div>`)
          .addTo(cellGroup);
      }
    }
    async function loadCells() {
      if (!cellsOn || !data) return;
      const want = [];
      for (let k = Math.max(0, i - 1); k <= Math.min(i + AHEAD + 3, data.frames.length - 1) && want.length < 8; k++) {
        const ck = cellKey(k); if (!cellCache.has(ck) && !cellAsked.has(ck)) want.push(k);
      }
      if (!want.length) return;
      const keys = want.map(cellKey), radar = data.radar.id, my = cellSeq;
      keys.forEach(k => cellAsked.add(k));
      try {
        const r = await api('GET', `/api/canvass/radar-cells?radar=${radar}&at=${want.map(k => tkey(data.frames[k].ts)).join(',')}`);
        if (my !== cellSeq) return;
        for (const [at, list] of Object.entries(r.cells || {})) if (Array.isArray(list)) cellCache.set(radar + '|' + at, list);
        if (cellCache.size > 3000) cellCache.delete(cellCache.keys().next().value);
      } catch { if (my !== cellSeq) return; } finally { keys.forEach(k => cellAsked.delete(k)); }
      drawCells(); emit();
      if (want.some(k => cellCache.has(cellKey(k)))) loadCells();
    }
    const layerFor = k => {
      const close = closeKind(k);
      if (layers.has(k)) { const l = layers.get(k); if (l.close === close) return l; map.removeLayer(l); layers.delete(k); }
      const f = data.frames[k];
      const l = close
        ? L.tileLayer(data.closeUrl.replace('{ts}', f.stamp), { pane: 'radar', opacity: 0, minZoom: data.closeZoom, maxNativeZoom: 18, maxZoom: 21,
          attribution: 'Radar: NWS NEXRAD Level II (NOAA / Unidata archive)', updateWhenIdle: false, keepBuffer: 0 })
        : L.tileLayer(data.tileUrl.replace('{ts}', f.stamp), { pane: 'radar', opacity: 0, maxNativeZoom: 11, maxZoom: 21, minZoom: 3,
          attribution: data.attribution, crossOrigin: false, updateWhenIdle: false, keepBuffer: 0 });
      l.close = close; l.ready = false; l.on('load', () => { l.ready = true; }); l.on('loading', () => { l.ready = false; });
      if (close) {
        let failed = false;
        l.on('load', () => { if (!failed) closeFails = 0; });
        l.on('tileerror', () => {
          if (failed || layers.get(k) !== l) return; failed = true;
          noClose.add(k); if (++closeFails >= 3) closeBroken = true;
          setTimeout(() => { if (data && layers.get(k) === l) draw(); }); // redraw this frame from the IEM tiles
        });
      }
      l.addTo(map); layers.set(k, l); return l;
    };
    map.on('zoomend', () => { if (data && [...layers].some(([k, l]) => l.close !== closeKind(k))) draw(); });
    function draw() {
      if (!data) return;
      const keep = new Set(); for (let k = i; k <= Math.min(i + AHEAD, data.frames.length - 1); k++) keep.add(k);
      for (const [k, l] of layers) if (!keep.has(k)) { map.removeLayer(l); layers.delete(k); }
      for (const k of keep) layerFor(k).setOpacity(k === i ? OPACITY : 0);
      drawHail(); drawCells(); emit(); loadHail(); loadCells();
    }
    function tick() {
      if (!playing || !data) return;
      if (!document.body.contains(map.getContainer())) { ctrl.clear(); return; } // the page moved on
      if (i >= data.frames.length - 1) { playing = false; emit(); return; }
      const next = layers.get(i + 1), waited = Date.now() - (tick.since || 0);
      const hailWait = hailOn && !hailErr && hailInfo().state !== 'zoom' && !hailFor(i + 1);
      if (((next && !next.ready) || hailWait) && waited < 3000) { timer = setTimeout(tick, 120); return; } // let the next picture and its hail load (up to 3 s)
      i++; tick.since = Date.now(); draw();
      timer = setTimeout(tick, 650 / speed);
    }
    const ctrl = {
      get data() { return data; }, get i() { return i; }, get playing() { return playing; }, get speed() { return speed; }, get on() { return state !== 'off'; },
      // view: 'reflectivity' (default) or 'velocity'; at: show the frame nearest this time (switching views keeps the moment)
      async load(day, { radar, startAt, view: v, at } = {}) {
        ctrl.pause(); const my = ++seq; state = 'loading'; error = null; emit();
        if (v) view = v;
        const c = map.getCenter();
        let r;
        try { r = await api('GET', `/api/canvass/radar?date=${day}&lat=${c.lat.toFixed(4)}&lng=${c.lng.toFixed(4)}${radar ? '&radar=' + radar : ''}${view === 'velocity' ? '&view=velocity' : ''}`); }
        catch (e) { if (my === seq) { ctrl.clear(); state = 'error'; error = e.message || String(e); emit(); } return; }
        if (my !== seq) return;
        ctrl.clear(); data = r; state = 'ok'; noClose.clear(); closeFails = 0; closeBroken = false;
        try { localStorage.setItem('cv_radar', day); } catch {}
        if (at) { // nearest frame to that moment
          let best = 0; r.frames.forEach((f, k) => { if (Math.abs(Date.parse(f.ts) - Date.parse(at)) < Math.abs(Date.parse(r.frames[best].ts) - Date.parse(at))) best = k; });
          i = best;
        } else if (r.live && !startAt) i = r.frames.length - 1; // today: start at the newest picture
        else {
          // start half an hour before the first hail report if we know it, else at 1 p.m. local
          const want = startAt ? Date.parse(startAt) - 30 * 60e3 : new Date(new Date(r.start).getTime() + 8 * 3600e3).getTime();
          const k = r.frames.findIndex(f => Date.parse(f.ts) >= want);
          i = k < 0 ? Math.max(0, r.frames.length - 1) : k;
        }
        following = !!r.live && i === r.frames.length - 1;
        clearInterval(liveTimer); if (r.live) liveTimer = setInterval(refresh, LIVE_EVERY);
        draw();
      },
      get view() { return view; },
      toggleView() { if (!data) return; ctrl.load(data.day, { radar: data.radar.id, view: view === 'velocity' ? 'reflectivity' : 'velocity', at: data.frames[i].ts }); },
      get following() { return following; },
      follow() { if (!data?.live) return; following = true; ctrl.pause(); ctrl.seek(data.frames.length - 1); refresh(); },
      seek(k) { if (!data) return; i = Math.max(0, Math.min(data.frames.length - 1, Math.round(k))); following = !!data.live && i === data.frames.length - 1; draw(); },
      step(n) { ctrl.pause(); ctrl.seek(i + n); },
      play() { if (!data) return; if (i >= data.frames.length - 1) i = 0; playing = true; tick.since = Date.now(); draw(); clearTimeout(timer); timer = setTimeout(tick, 650 / speed); },
      pause() { playing = false; clearTimeout(timer); emit(); },
      toggle() { playing ? ctrl.pause() : ctrl.play(); },
      faster() { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; emit(); },
      get hailOn() { return hailOn; },
      toggleCells() { cellsOn = !cellsOn; try { localStorage.setItem('cv_rp_cells', cellsOn ? '1' : '0'); } catch {} drawCells(); emit(); loadCells(); },
      toggleHail() { hailOn = !hailOn; hailErr = null; try { localStorage.setItem('cv_rp_hail', hailOn ? '1' : '0'); } catch {} drawHail(); emit(); loadHail(); },
      clear() { clearTimeout(timer); clearInterval(liveTimer); following = false; playing = false; for (const l of layers.values()) map.removeLayer(l); layers.clear(); data = null; hailSeq++; hailErr = null; hailGroup.clearLayers(); cellSeq++; cellGroup.clearLayers(); },
      off() { seq++; ctrl.clear(); state = 'off'; try { localStorage.removeItem('cv_radar'); } catch {} emit(); },
      lastDay() { try { return localStorage.getItem('cv_radar'); } catch { return null; } },
    };
    return ctrl;
  }
  // The replay's controls: play/pause, back/forward a frame, speed, the time, a slider across the storm day, and the radar
  // ctrl: the radarReplay controller, or a function that returns it (it is made after the panel, which paints its changes)
  function radarPanel(el, ctrlOrFn, { onClose, onRadar } = {}) {
    const C = () => (typeof ctrlOrFn === 'function' ? ctrlOrFn() : ctrlOrFn);
    const t = s => new Date(s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const d = s => new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const tiers = [['#04e9e7', 'light'], ['#01c501', 'rain'], ['#fdf802', 'heavy'], ['#fd9500', 'very heavy'], ['#fd0000', 'hail likely'], ['#bc0000', ''], ['#f800fd', 'big hail']];
    let built = false;
    function build() {
      el.innerHTML = `<div class="cv-rp-row"><button type="button" class="cv-rp-play" aria-label="Play">▶</button><button type="button" data-step="-1" aria-label="Back one frame">⏮</button><button type="button" data-step="1" aria-label="Forward one frame">⏭</button>
          <div class="cv-rp-time"><b></b><small></small></div><button type="button" class="cv-rp-speed" aria-label="Speed">1×</button><button type="button" class="cv-rp-x" aria-label="Close replay">✕</button></div>
        <input type="range" class="cv-rp-slider" min="0" max="0" value="0" step="1" aria-label="Time">
        <div class="cv-rp-hail"><button type="button" class="cv-rp-hailbtn" aria-pressed="true">🧊 Hail size</button><button type="button" class="cv-rp-hailbtn cv-rp-cellbtn" aria-pressed="true">🎯 Storm cells</button><button type="button" class="cv-rp-hailbtn cv-rp-velbtn" aria-pressed="false">🌀 Velocity</button><button type="button" class="cv-rp-hailbtn cv-rp-livebtn hidden">● Live</button><span class="cv-rp-hailtxt"></span></div>
        <div class="cv-rp-foot"><select class="cv-rp-radar" aria-label="Radar"></select><span class="cv-rp-close hidden" title="Zoomed in: drawn from the radar's own scan, sample by sample">🔍 Sharp close-up</span><span class="cv-rp-key">${tiers.map(([c, l]) => `<i style="background:${c}" title="${l}"></i>`).join('')}<small>light → big hail</small></span></div>`;
      el.querySelector('.cv-rp-play').onclick = () => C().toggle();
      el.querySelectorAll('[data-step]').forEach(b => b.onclick = () => C().step(Number(b.dataset.step)));
      el.querySelector('.cv-rp-speed').onclick = () => C().faster();
      el.querySelector('.cv-rp-hailbtn:not(.cv-rp-cellbtn)').onclick = () => C().toggleHail();
      el.querySelector('.cv-rp-cellbtn').onclick = () => C().toggleCells();
      el.querySelector('.cv-rp-velbtn').onclick = () => C().toggleView();
      el.querySelector('.cv-rp-livebtn').onclick = () => C().follow();
      el.querySelector('.cv-rp-x').onclick = () => (onClose ? onClose() : C().off());
      const sl = el.querySelector('.cv-rp-slider');
      sl.oninput = () => { C().pause(); C().seek(Number(sl.value)); };
      el.querySelector('.cv-rp-radar').onchange = e => onRadar?.(e.target.value);
      ['pointerdown', 'touchstart', 'wheel', 'dblclick'].forEach(ev => el.addEventListener(ev, e => e.stopPropagation(), { passive: true }));
      built = true;
    }
    const hailKey = [['#FDE047', '¾"'], ['#FB923C', '1"'], ['#EF4444', '1½"'], ['#A855F7', '2"+']].map(([c, l]) => `<span class="cv-hailkey"><i style="background:${c}"></i>${l}</span>`).join('');
    function hailText(h) {
      if (!h || !h.on) return 'off';
      if (h.state === 'zoom') return 'zoom in to see hail sizes';
      if (h.state === 'loading') return '⏳ loading…';
      if (h.state === 'error') return '⚠️ ' + esc(h.error);
      if (h.state === 'none' || !h.max_in || h.max_in < 0.75) return 'no hail ¾" or bigger in view right now';
      return `biggest in view right now: <b>${esc(h.max_in)}"</b> ${hailKey}`;
    }
    const velKey = '<span class="cv-rp-velkey"><i style="background:#00e000"></i><i style="background:#007000"></i><i style="background:#777"></i><i style="background:#700000"></i><i style="background:#ff2020"></i><small>toward ← → away · bright green next to bright red = rotation</small></span>';
    return function paint({ state, data, i, playing, speed, error, hail, cells, view, following, closeup }) {
      el.classList.toggle('hidden', state === 'off'); el.classList.toggle('err', state === 'error');
      if (state === 'off') return;
      if (state !== 'ok') { built = false; el.innerHTML = `<div class="cv-rp-row"><span class="cv-rp-msg">${state === 'loading' ? '⏳ Loading the radar for that day…' : '⚠️ ' + esc(error)}</span><button type="button" class="cv-rp-x" aria-label="Close replay">✕</button></div>`;
        el.querySelector('.cv-rp-x').onclick = () => (onClose ? onClose() : C().off()); return; }
      if (!built) build();
      const f = data.frames[i];
      el.querySelector('.cv-rp-play').textContent = playing ? '⏸' : '▶';
      el.querySelector('.cv-rp-play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
      el.querySelector('.cv-rp-speed').textContent = speed + '×';
      const vb = el.querySelector('.cv-rp-velbtn'); vb.classList.toggle('on', view === 'velocity'); vb.setAttribute('aria-pressed', view === 'velocity' ? 'true' : 'false');
      const lb = el.querySelector('.cv-rp-livebtn'); lb.classList.toggle('hidden', !data.live); lb.classList.toggle('on', !!following); lb.textContent = following ? '● Live' : '● Go live';
      const key = el.querySelector('.cv-rp-key'), kv = view === 'velocity' ? 'v' : 'r';
      if (key.dataset.v !== kv) { if (!key.dataset.r) key.dataset.r = key.innerHTML; key.innerHTML = kv === 'v' ? velKey : key.dataset.r; key.dataset.v = kv; }
      el.querySelector('.cv-rp-close').classList.toggle('hidden', !closeup);
      const cb = el.querySelector('.cv-rp-cellbtn'); cb.classList.toggle('on', !!cells?.on); cb.setAttribute('aria-pressed', cells?.on ? 'true' : 'false');
      const hb = el.querySelector('.cv-rp-hailbtn:not(.cv-rp-cellbtn)'); hb.classList.toggle('on', !!hail?.on); hb.setAttribute('aria-pressed', hail?.on ? 'true' : 'false');
      const ht = hailText(hail); const hx = el.querySelector('.cv-rp-hailtxt'); if (hx.dataset.v !== ht) { hx.innerHTML = ht; hx.dataset.v = ht; }
      el.querySelector('.cv-rp-time b').textContent = t(f.ts);
      el.querySelector('.cv-rp-time small').textContent = `${d(f.ts)} · ${i + 1}/${data.frames.length}`;
      const sl = el.querySelector('.cv-rp-slider'); sl.max = data.frames.length - 1; if (Number(sl.value) !== i) sl.value = i;
      const sel = el.querySelector('.cv-rp-radar'), opts = data.radars.map(r => `<option value="${esc(r.id)}" ${r.id === data.radar.id ? 'selected' : ''}>📡 ${esc(r.name)} (${esc(r.id)}) · ${r.km} km</option>`).join('');
      if (sel.dataset.v !== opts) { sel.innerHTML = opts; sel.dataset.v = opts; }
    };
  }

  // Hail at one house (src/hail.js /hail-at): the biggest hail the radar estimated there on the storm day, and when.
  // date: the storm day open on the map, or '' for the latest storm with hail reports nearby. The first look at an area
  // takes the server a minute or two; this keeps asking (every 15 s, up to ~8 min) while the door is still open.
  function doorHail(el, { api, lat, lng, date }) {
    if (!el) return;
    const t = s => new Date(s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const d = s => new Date(s + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const set = html => { el.innerHTML = html; el.classList.remove('hidden'); };
    let tries = 0;
    async function ask() {
      if (!document.body.contains(el)) return;
      let r; try { r = await api('GET', `/api/canvass/hail-at?lat=${Number(lat).toFixed(5)}&lng=${Number(lng).toFixed(5)}${date ? '&date=' + date : ''}`); }
      catch (e) { if (/HAIL_URL|503/.test(e.message || '')) el.classList.add('hidden'); else set(`🧊 <span class="muted">Hail lookup: ${esc(e.message || e)}</span>`); return; }
      if (!r.day) { el.classList.add('hidden'); return; }
      if (r.working) { set(`🧊 <span class="muted">Working out the hail here for ${esc(d(r.day))}… (first time for this area, a minute or two)</span>`); if (++tries < 32) setTimeout(ask, 15e3); return; }
      if (r.unavailable) { el.classList.add('hidden'); return; }
      const here = r.size >= 0.75 ? `<b>${esc(r.size)}" hail here</b> around ${esc(t(r.at))}` : 'No hail ¾" or bigger right at this house';
      const near = r.near_size >= 0.75 && r.near_size > (r.size || 0) ? ` · up to <b>${esc(r.near_size)}"</b> within ½ mile${r.near_at ? ' (' + esc(t(r.near_at)) + ')' : ''}` : '';
      set(`🧊 ${here}${near}<div class="muted" style="font-size:11.5px">${esc(d(r.day))} · NOAA radar estimate — quote NWS reports at the door</div>`);
    }
    ask();
  }

  const legend = () => Object.entries(STATUSES).map(([k, s]) => `<span class="cv-leg">${dot(k, 18)}${esc(s.abbr ? s.abbr + ' ' : '')}${esc(s.label)}</span>`).join('');
  const badge = st => { const s = STATUSES[st] || { label: st, color: '#999' }; return `<span class="cv-badge" style="background:${s.color}">${s.icon ? esc(s.icon) + ' ' : ''}${esc(s.label)}</span>`; };

  return { make, setStatuses: st => { STATUSES = st || {}; }, icon, dot, guide, doorLayer, territories, drawPolygon, legend, badge, esc, houseNotes, hailLayer, hailLegend, radarReplay, radarPanel, doorHail, get statuses() { return STATUSES; } };
})();
