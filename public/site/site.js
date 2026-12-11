// Visitor log (admin page: Website visitors). Counts a page view once it has been on screen for 1 second,
// then reports the time on screen every 15 seconds and when the visitor leaves. Automated browsers, the /site/
// preview and browsers without sendBeacon don't report. No cookies: the visit id lives in sessionStorage.
(() => {
  try {
    if (navigator.webdriver || location.pathname.startsWith('/site/') || !navigator.sendBeacon || !window.sessionStorage) return;
    const rid = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    let s = sessionStorage.getItem('dc_vs');
    if (!s) { s = rid(); sessionStorage.setItem('dc_vs', s); }
    const car = new URLSearchParams(location.search).get('car');
    const base = { v: rid(), s, p: location.pathname + (car ? '?car=' + encodeURIComponent(car) : ''), r: document.referrer || '', title: document.title };
    let shown = 0, since = document.visibilityState === 'visible' ? Date.now() : 0, started = false, timer = null;
    const secs = () => Math.round((shown + (since ? Date.now() - since : 0)) / 1000);
    const report = () => navigator.sendBeacon('/api/public/visit', new Blob([JSON.stringify({ ...base, t: secs() })], { type: 'application/json' }));
    const tick = () => { started = true; report(); };
    const resume = () => {
      if (since) return;
      since = Date.now();
      if (!started) setTimeout(() => { if (since && !started && secs() >= 1) tick(); }, 1100);
      timer = setInterval(() => { if (started) report(); }, 15000);
    };
    const pause = () => {
      if (!since) return;
      shown += Date.now() - since; since = 0;
      clearInterval(timer);
      if (started) report();
    };
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' ? resume() : pause());
    addEventListener('pagehide', pause);
    addEventListener('pageshow', e => { if (e.persisted && document.visibilityState === 'visible') resume(); });
    if (since) { since = 0; resume(); }
  } catch {}
})();

// The Roof Center websites: Fleet Sales (cars the office lists from the console with one click) and small page helpers.
(() => {
  // The city's phone, from the page (src/website.js sets these on <body>)
  const PHONE = document.body.dataset.tel || '+16029051566', PHONE_TEXT = document.body.dataset.phone || '(602) 905-1566';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => n == null ? 'Call for price' : '$' + Math.round(n).toLocaleString('en-US');
  const miles = n => n ? Math.round(n).toLocaleString('en-US') + ' mi' : null;
  const name = c => [c.year, c.make, c.model].filter(Boolean).join(' ');
  const getJSON = url => fetch(url, { headers: { Accept: 'application/json' } }).then(r => r.ok ? r.json() : r.json().catch(() => ({})).then(b => Promise.reject(new Error(b.error || 'Could not load'))));

  document.querySelectorAll('[data-year]').forEach(el => { el.textContent = new Date().getFullYear(); });

  const card = c => `
    <a class="car" href="fleet-sales?car=${c.id}">
      <div class="car-img">${c.cover ? `<img src="${esc(c.cover)}" alt="${esc(name(c))}" loading="lazy">` : '<span>Photos coming soon</span>'}
        ${c.status === 'Sale pending' ? '<span class="tag pending">Sale pending</span>' : ''}</div>
      <div class="car-body">
        <div class="car-title">${esc(name(c))}</div>
        <div class="car-meta">${[miles(c.mileage), c.color, c.location].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="car-price">${money(c.price)}</div>
      </div>
    </a>`;

  // Home page: the newest few
  const preview = document.querySelector('[data-fleet-preview]');
  if (preview) {
    getJSON('/api/public/fleet-sales').then(cars => {
      const n = Number(preview.dataset.fleetPreview) || 3;
      if (!cars.length) { preview.closest('section').hidden = true; return; }
      preview.innerHTML = cars.slice(0, n).map(card).join('');
    }).catch(() => { preview.closest('section').hidden = true; });
  }

  const root = document.getElementById('fleet');
  if (!root) return;
  const params = new URLSearchParams(location.search);
  const carId = params.get('car');

  const contact = c => {
    const msg = encodeURIComponent(`Hi, I'm interested in the ${name(c)} on your Fleet Sales page${c.price ? ` (${money(c.price)})` : ''}.`);
    return `<div class="row-btns"><a class="btn btn-primary" href="tel:${PHONE}">Call ${PHONE_TEXT}</a><a class="btn btn-line" href="sms:${PHONE}?&body=${msg}">Text about this car</a></div>`;
  };

  async function showList() {
    let cars;
    try { cars = await getJSON('/api/public/fleet-sales'); }
    catch { root.innerHTML = `<div class="empty"><h2 class="h3">We couldn't load the cars right now.</h2><p class="muted">Please try again in a minute, or call ${PHONE_TEXT}.</p></div>`; return; }
    if (!cars.length) {
      root.innerHTML = `<div class="empty"><h2 class="h3">No cars listed right now.</h2><p class="muted">New cars retire from our fleet regularly. Call or text and we'll tell you what's coming up.</p>${contact({})}</div>`;
      return;
    }
    const makes = [...new Set(cars.map(c => c.make).filter(Boolean))].sort();
    const locs = [...new Set(cars.map(c => c.location).filter(Boolean))];
    const state = { make: '', loc: '', sort: 'new' };
    root.innerHTML = `
      <div class="toolbar">
        <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center">
          ${locs.length > 1 ? `<div class="seg" role="group" aria-label="Location"><button type="button" data-loc="" aria-pressed="true">All locations</button>${locs.map(l => `<button type="button" data-loc="${esc(l)}" aria-pressed="false">${esc(l)}</button>`).join('')}</div>` : ''}
          ${makes.length > 1 ? `<label><span class="skip">Make</span><select class="select" id="f-make"><option value="">All makes</option>${makes.map(m => `<option>${esc(m)}</option>`).join('')}</select></label>` : ''}
        </div>
        <label style="display:flex;gap:10px;align-items:center;font-size:15px">Sort<select class="select" id="f-sort"><option value="new">Newest listed</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option><option value="miles">Lowest miles</option></select></label>
      </div>
      <p class="muted" id="f-count" style="margin-bottom:16px"></p>
      <div class="cars" id="f-cars"></div>`;
    const draw = () => {
      let rows = cars.filter(c => (!state.make || c.make === state.make) && (!state.loc || c.location === state.loc));
      const by = { low: (a, b) => (a.price ?? 1e12) - (b.price ?? 1e12), high: (a, b) => (b.price ?? -1) - (a.price ?? -1), miles: (a, b) => (a.mileage ?? 1e12) - (b.mileage ?? 1e12) }[state.sort];
      if (by) rows = [...rows].sort(by);
      document.getElementById('f-count').textContent = `${rows.length} car${rows.length === 1 ? '' : 's'} for sale`;
      document.getElementById('f-cars').innerHTML = rows.map(card).join('') || '<p class="muted">No cars match. Try another filter.</p>';
    };
    root.querySelectorAll('[data-loc]').forEach(b => b.onclick = () => { state.loc = b.dataset.loc; root.querySelectorAll('[data-loc]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw(); });
    document.getElementById('f-make')?.addEventListener('change', e => { state.make = e.target.value; draw(); });
    document.getElementById('f-sort').onchange = e => { state.sort = e.target.value; draw(); };
    draw();
  }

  async function showCar(id) {
    let c;
    try { c = await getJSON('/api/public/fleet-sales/' + encodeURIComponent(id)); }
    catch {
      root.innerHTML = `<a class="back" href="fleet-sales">← All cars for sale</a><div class="empty"><h2 class="h3">This car has been sold or is no longer listed.</h2><p class="muted">See what else is available.</p><a class="btn btn-primary" href="fleet-sales">See all cars</a></div>`;
      return;
    }
    document.title = `${name(c)} · Fleet Sales · The Roof Center`;
    const spec = (k, v) => v ? `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>` : '';
    root.innerHTML = `
      <a class="back" href="fleet-sales">← All cars for sale</a>
      <div class="detail">
        <div class="gallery">
          <div class="main">${c.photos.length ? `<img id="g-main" src="${esc(c.photos[0])}" alt="${esc(name(c))}, photo 1 of ${c.photos.length}">` : ''}</div>
          ${c.photos.length > 1 ? `<div class="thumbs">${c.photos.map((p, k) => `<button type="button" data-k="${k}" aria-label="Show photo ${k + 1}" aria-current="${k === 0}"><img src="${esc(p)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
        </div>
        <div class="info">
          ${c.status === 'Sale pending' ? '<span class="tag pending" style="position:static;align-self:flex-start">Sale pending</span>' : ''}
          <h1 class="h2">${esc(name(c))}</h1>
          <div class="car-price" style="font-size:40px;margin:0">${money(c.price)}</div>
          ${contact(c)}
          <dl class="specs">
            ${spec('Mileage', miles(c.mileage))}${spec('Color', c.color)}${spec('Title', c.title)}${spec('Condition', c.condition)}${spec('Location', c.location)}${spec('VIN', c.vin)}
          </dl>
          ${c.features.length ? `<div><h2 class="h3" style="font-size:20px;margin-bottom:10px">Features</h2><ul class="feat">${c.features.map(f => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
          ${c.description ? `<div><h2 class="h3" style="font-size:20px;margin-bottom:10px">About this car</h2><p class="desc">${esc(c.description)}</p></div>` : ''}
          <p class="muted" style="font-size:14px">Retired from The Roof Center rental fleet. Maintained by our fleet team with every service logged — ask us for its history.</p>
        </div>
      </div>`;
    const main = document.getElementById('g-main');
    root.querySelectorAll('.thumbs button').forEach(b => b.onclick = () => {
      const k = Number(b.dataset.k);
      main.src = c.photos[k]; main.alt = `${name(c)}, photo ${k + 1} of ${c.photos.length}`;
      root.querySelectorAll('.thumbs button').forEach(x => x.setAttribute('aria-current', String(x === b)));
    });
  }

  if (carId) showCar(carId); else showList();
})();
