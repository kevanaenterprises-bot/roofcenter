// Roof Center Valet — phone app for walk-around photos and customer sign-off.
const $app = document.getElementById('app');
const $title = document.getElementById('title');
const $back = document.getElementById('back');
const $menu = document.getElementById('menu');
let META = null, ME = null;
const pending = {}; // inspectionId -> [{ tmp, label, note, damage, url, blob, state }]

const CHECKLIST = ['Front', 'Driver side', 'Rear', 'Passenger side', 'Windshield', 'Odometer / dash', 'Interior front', 'Interior rear'];
const DAMAGE_AREAS = ['Front bumper', 'Hood', 'Roof', 'Windshield', 'Rear window', 'Trunk / tailgate', 'Rear bumper', 'Driver front door', 'Driver rear door', 'Passenger front door', 'Passenger rear door', 'Driver fender', 'Passenger fender', 'Driver quarter panel', 'Passenger quarter panel', 'Wheel / tire', 'Mirror', 'Interior', 'Other'];
const FUEL = ['E', '1/4', '1/2', '3/4', 'F'];

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString(DCLang.locale, { weekday: 'short', month: 'short', day: 'numeric' }) : '';
const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const custCar = j => j.vehicle || [j.cust_year, j.cust_make, j.cust_model, j.cust_color].filter(Boolean).join(' ') || t('Customer car');
const rentalCar = j => j.rental_unit ? `${j.rental_unit} · ${[j.rental_year, j.rental_make, j.rental_model, j.rental_color].filter(Boolean).join(' ')}` : null;

async function api(method, path, body, raw) {
  const opts = { method, headers: {} };
  if (raw) { opts.body = raw; opts.headers['Content-Type'] = raw.type || 'image/jpeg'; }
  else if (body) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, opts);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (res.status === 401 && path !== '/api/login') { renderLogin(); throw new Error('login'); }
  if (!res.ok) throw new Error(data.error || data || t('Request failed'));
  return data;
}
let toastTimer;
function toast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 6000 : 3500);
}
const fail = e => { if (e.message !== 'login') toast(e.message === 'Failed to fetch' ? t('No connection — check your signal and try again.') : e.message, true); };
function header(title, backTo) {
  $title.textContent = title;
  $back.classList.toggle('hidden', !backTo);
  // Logo on home screens, title + back arrow on inner screens
  document.getElementById('hlogo').classList.toggle('hidden', !!backTo);
  $title.style.display = backTo ? '' : 'none';
  $back.onclick = () => { location.hash = backTo; };
  $menu.classList.toggle('hidden', !ME);
  document.getElementById('msgs').classList.toggle('hidden', !ME);
  document.body.classList.remove('chatting');
}
document.getElementById('msgs').onclick = () => { location.hash = '#/inbox'; };
let UNREAD = { total: 0, byKey: {} };
async function refreshUnread() {
  try {
    const r = await api('GET', '/api/inbox');
    UNREAD = { total: r.unread, byKey: Object.fromEntries(r.threads.map(t => [t.key, t.unread])), threads: r.threads };
    const b = document.getElementById('unread');
    b.textContent = r.unread; b.classList.toggle('hidden', !r.unread);
    document.querySelectorAll('[data-unread-for]').forEach(el => { const n = UNREAD.byKey[el.dataset.unreadFor] || 0; el.textContent = n; el.classList.toggle('hidden', !n); });
  } catch {}
}
const currentChat = () => (location.hash.match(/^#\/chat\/(job:\d+|dm:\d+-\d+)/) || [])[1];
let liveStarted = false;
function startLive() {
  if (liveStarted) return; liveStarted = true;
  DCChat.on(ev => {
    if (ev.type === 'read') return refreshUnread();
    if (ev.type !== 'message') return;
    const d = ev.data;
    if (d.sender_id === ME.id) return;
    if (currentChat() === d.thread_key && document.visibilityState === 'visible') return;
    refreshUnread();
    if (navigator.vibrate) navigator.vibrate(150);
    toast(`💬 ${d.sender_name}: ${d.body.slice(0, 70)}`);
    if (location.hash === '#/inbox') renderInbox().catch(fail);
  });
  refreshUnread();
}
function sheet(html) {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet">${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });
  document.body.appendChild(bg);
  return bg;
}
// The English / Español switch: for techs (their screens are translated), and for anyone already on Spanish so they can switch back
const langToggleShown = () => ME && (ME.role === 'tech' || DCLang.es());
$menu.onclick = () => {
  const s = sheet(`<div style="font-weight:700;margin-bottom:4px">${esc(ME.name)}</div><div class="muted" style="margin-bottom:14px">${esc(ME.username)}</div>
    ${ME.role === 'tech' ? '' : '<button class="big" id="m-receipt" style="margin-bottom:8px">🧾 Add a receipt</button>'}
    ${langToggleShown() ? `<button class="big" id="m-lang" style="margin-bottom:8px">${DCLang.toggleLabel()}</button>` : ''}
    <button class="big" id="m-push" style="margin-bottom:8px">${t('🔔 Notifications…')}</button>
    <button class="big" id="m-refresh" style="margin-bottom:8px">${t('Refresh')}</button>
    <a class="btn big" href="/?desktop" style="margin-bottom:8px">${t(['valet', 'tech'].includes(ME.role) ? 'Desktop view' : 'Office console')}</a>
    <button class="big danger" id="m-out">${t('Log out')}</button>`);
  s.querySelector('#m-lang')?.addEventListener('click', () => DCLang.toggle());
  s.querySelector('#m-refresh').onclick = () => location.reload();
  s.querySelector('#m-push').onclick = () => { s.remove(); pushSheet(); };
  if (s.querySelector('#m-receipt')) s.querySelector('#m-receipt').onclick = () => { s.remove(); location.hash = '#/receipt'; };
  s.querySelector('#m-out').onclick = async () => { await DCPush.disable().catch(() => {}); await api('POST', '/api/logout'); DCChat.stop(); location.reload(); };
};

// ---------- walk-ins at the shop + new fleet cars ----------
function renderWalkinMenu() {
  header('Check a car in', '#/');
  $app.innerHTML = `
    <p class="muted" style="margin:4px 4px 14px">For cars that show up at the shop instead of being picked up.</p>
    <a class="card choice" href="#/walkin/car"><div class="ic">🚗</div><div><div class="name">Customer dropped off their car</div><div class="sub">Scan the VIN, find or start their job, then do the condition report</div></div></a>
    <a class="card choice" href="#/walkin/rental"><div class="ic">🔑</div><div><div class="name">Customer brought a rental back</div><div class="sub">Scan the rental's VIN and do the rental return report</div></div></a>
    <a class="card choice" href="#/intake"><div class="ic">🚚</div><div><div class="name">New fleet cars from a truck</div><div class="sub">Scan each car's VIN to add it to the rental fleet</div></div></a>
    <a class="card choice" href="#/receipt"><div class="ic">🧾</div><div><div class="name">Add a receipt</div><div class="sub">Gas, oil change or parts — photo the receipt for a rental car or a customer job</div></div></a>`;
}
async function startReport(jobId, type) {
  const job = await api('GET', '/api/jobs/' + jobId);
  const done = job.inspections?.find(i => i.type === type && i.status === 'signed');
  if (done) { toast('That report was already signed for this job.'); location.hash = '#/job/' + jobId; return; }
  const r = await api('POST', `/api/jobs/${jobId}/inspections`, { type });
  location.hash = '#/insp/' + r.id;
}
async function renderWalkinCar() {
  header('Customer dropped off a car', '#/walkin');
  let vin = null, decoded = null;
  $app.innerHTML = `
    <button class="big primary" id="wc-scan">📷 Scan the car's VIN</button>
    <div id="wc-car" style="margin-top:10px"></div>
    <label style="margin-top:14px">Or search by last name, phone, plate or job #<input id="wc-q" type="search" placeholder="e.g. Garcia or 480-555…" autocomplete="off"></label>
    <div id="wc-res"></div>
    <button class="big" id="wc-new" style="margin-top:8px">＋ New customer — no job yet</button>`;
  const res = document.getElementById('wc-res');
  const show = rows => {
    res.innerHTML = rows.length ? `<h2>Matching jobs</h2>` + rows.map(j => `<button class="card pick" data-id="${j.id}" data-in="${j.car_in ? 1 : ''}">
      <div class="top"><div class="name">${esc(j.customer_name)}</div><span class="badge b-gray">${esc(j.number)}</span></div>
      <div class="sub">${esc(j.vehicle || '')}${j.cust_plate ? ' · ' + esc(j.cust_plate) : ''}</div>
      <div class="sub">${j.car_in ? 'Car already checked in' : j.scheduled_date ? 'Pickup was set for ' + fmtDate(j.scheduled_date) : 'Not scheduled'}${j.valet_name && !j.mine ? ' · ' + esc(j.valet_name) : ''}${j.cust_vin && vin && j.cust_vin === vin ? ' · <b style="color:var(--green)">VIN matches</b>' : ''}</div></button>`).join('')
      : (vin || document.getElementById('wc-q').value.trim().length > 1 ? '<div class="card muted">No open job found. Use “New customer” below.</div>' : '');
    res.querySelectorAll('.pick').forEach(b => b.onclick = async () => {
      if (b.dataset.in) { location.hash = '#/job/' + b.dataset.id; return; }
      b.disabled = true;
      try { await api('POST', '/api/walkin/claim/' + b.dataset.id, { vin }); await startReport(b.dataset.id, 'customer_pickup'); } catch (e) { fail(e); b.disabled = false; }
    });
  };
  const search = async () => {
    const q = document.getElementById('wc-q').value.trim();
    if (!vin && q.length < 2) { res.innerHTML = ''; return; }
    show(await api('GET', `/api/walkin/find?${new URLSearchParams({ q, vin: vin || '' })}`));
  };
  let t; document.getElementById('wc-q').oninput = () => { clearTimeout(t); t = setTimeout(() => search().catch(fail), 300); };
  document.getElementById('wc-scan').onclick = async () => {
    const v = await DCVin.scan({ title: 'Scan the customer car VIN' }); if (!v) return;
    vin = v; document.getElementById('wc-car').innerHTML = `<div class="card"><div class="sub">Scanned VIN</div><div style="font-weight:700;letter-spacing:.5px">${esc(v)}</div><div class="sub" id="wc-dec">Looking it up…</div></div>`;
    decoded = await DCVin.lookup(v);
    document.getElementById('wc-dec').innerHTML = decoded.ok ? `<b>${esc(DCVin.carText(decoded))}</b>` : esc(decoded.error || '');
    search().catch(fail);
  };
  document.getElementById('wc-new').onclick = () => {
    const s = sheet(`<div style="font-weight:700;font-size:18px;margin-bottom:10px">New walk-in customer</div>
      <form id="wn">
        <label>First name *<input name="first_name" required autocomplete="off"></label>
        <label>Last name *<input name="last_name" required autocomplete="off"></label>
        <label>Phone<input name="customer_phone" type="tel"></label>
        <label>Email (for their copy of the report)<input name="customer_email" type="email"></label>
        <label>VIN<input name="vin" value="${esc(vin || '')}" maxlength="20" style="text-transform:uppercase"></label>
        <label>Plate<input name="cust_plate" style="text-transform:uppercase"></label>
        ${insuranceFields()}
        <label>Notes for the office<textarea name="notes" rows="2"></textarea></label>
        <button class="big primary">Create job &amp; start condition report</button></form>`);
    const f = s.querySelector('#wn');
    DCVin.attach(f.vin);
    const readIns = wireInsurance(f);
    f.onsubmit = async e => {
      e.preventDefault();
      const data = { ...Object.fromEntries(new FormData(f)), ...readIns() };
      delete data.insurance_other;
      f.querySelector('button.primary').disabled = true;
      try { const r = await api('POST', '/api/walkin/job', data); s.remove(); toast(`Job ${r.job_no} created`); await startReport(r.id, 'customer_pickup'); }
      catch (err) { fail(err); f.querySelector('button.primary').disabled = false; }
    };
  };
}
async function renderWalkinRental() {
  header('Rental brought back', '#/walkin');
  const { rentals } = await api('GET', '/api/walkin/rentals');
  $app.innerHTML = `
    <button class="big primary" id="wr-scan">📷 Scan the rental's VIN</button>
    <h2>Rentals out with customers (${rentals.length})</h2>
    ${rentals.map(r => `<button class="card pick" data-job="${r.job_id}"><div class="top"><div class="name">${esc(r.unit)} · ${esc([r.year, r.make, r.model].filter(Boolean).join(' '))}</div></div>
      <div class="sub">${esc(r.color || '')}${r.plate ? ' · ' + esc(r.plate) : ''} — with ${esc(r.customer_name)} (job ${esc(r.job_no || '')})</div></button>`).join('') || '<div class="card muted">No rentals are out right now.</div>'}`;
  const start = async jobId => {
    try { const r = await api('POST', '/api/walkin/rental-return/' + jobId); location.hash = '#/insp/' + r.inspection_id; } catch (e) { fail(e); }
  };
  $app.querySelectorAll('.pick').forEach(b => b.onclick = () => { b.disabled = true; start(b.dataset.job).finally(() => { b.disabled = false; }); });
  document.getElementById('wr-scan').onclick = async () => {
    const v = await DCVin.scan({ title: "Scan the rental car's VIN" }); if (!v) return;
    const r = await api('GET', '/api/walkin/rentals?vin=' + v);
    if (r.rentals.length) {
      const x = r.rentals[0];
      const s = sheet(`<div class="vin-result good">✓ ${esc(x.unit)} · ${esc([x.year, x.make, x.model].filter(Boolean).join(' '))}</div>
        <p>Out with <b>${esc(x.customer_name)}</b> on job ${esc(x.job_no || '')}.</p>
        <button class="big primary" id="wr-go" style="margin-bottom:8px">Start the rental return report</button><button class="big" id="wr-x">Cancel</button>`);
      s.querySelector('#wr-x').onclick = () => s.remove();
      s.querySelector('#wr-go').onclick = () => { s.remove(); start(x.job_id); };
    } else {
      const c = r.fleetCar;
      const s = sheet(`<div class="vin-result bad">⚠ No rental out with that VIN</div>
        <p>${c ? `That's <b>${esc(c.unit)}</b> (${esc([c.year, c.make, c.model].filter(Boolean).join(' '))}), but it isn't out on a job — no drop-off report was signed for it.` : "That VIN isn't in the rental fleet."}</p>
        <p class="muted">Pick the car from the list instead, or message the office.</p><button class="big" id="wr-x">OK</button>`);
      s.querySelector('#wr-x').onclick = () => s.remove();
    }
  };
}
async function renderIntake() {
  header('New fleet cars', '#/walkin');
  const today = await api('GET', '/api/intake/today');
  let source = sessionStorage.getItem('dc_intake_source') || '';
  $app.innerHTML = `
    <p class="muted" style="margin:4px 4px 12px">Scan each car off the truck. It's added to the rental fleet as <b>Dirty</b> so it gets detailed first. The office adds the price, registration and insurance.</p>
    <label>Where are they from? (optional)<input id="in-src" value="${esc(source)}" placeholder="e.g. Manheim Phoenix auction"></label>
    <button class="big primary" id="in-scan">📷 Scan a car's VIN</button>
    <h2>Added today (${today.length})</h2>
    <div id="in-list">${today.map(v => `<div class="card"><div class="name">${esc(v.unit)} · ${esc([v.year, v.make, v.model].filter(Boolean).join(' '))}</div>
      <div class="sub">${esc(v.color || '')}${v.current_mileage ? ' · ' + Number(v.current_mileage).toLocaleString() + ' mi' : ''}${v.fuel_level ? ' · Fuel ' + esc(v.fuel_level) : ''} · VIN …${esc((v.vin || '').slice(-6))}</div>
      <div class="sub">${v.registration_due ? 'Tag exp. ' + fmtDate(v.registration_due) : '<span style="color:#b42318">No tag date</span>'} · Oil due ${v.oil_next_mileage ? Number(v.oil_next_mileage).toLocaleString() + ' mi' : '—'}</div></div>`).join('') || '<div class="card muted">None yet.</div>'}</div>`;
  document.getElementById('in-src').onchange = e => { source = e.target.value.trim(); sessionStorage.setItem('dc_intake_source', source); };
  document.getElementById('in-scan').onclick = async () => {
    const v = await DCVin.scan({ title: 'Scan the new car VIN' }); if (!v) return;
    let c; try { c = await api('GET', '/api/intake/check?vin=' + v); } catch (e) { return fail(e); }
    if (c.existing) {
      const s = sheet(`<div class="vin-result bad">Already in the fleet</div><p>That's <b>${esc(c.existing.unit)}</b> · ${esc([c.existing.year, c.existing.make, c.existing.model].filter(Boolean).join(' '))}.</p><button class="big" id="x">OK</button>`);
      s.querySelector('#x').onclick = () => s.remove(); return;
    }
    const d = c.decoded || {};
    const s = sheet(`<div style="font-weight:700;font-size:18px">${d.ok ? esc(DCVin.carText(d)) : 'New car'}</div>
      <div class="sub" style="margin-bottom:12px">VIN ${esc(v)}${d.ok ? (d.engine ? ' · ' + esc(d.engine) : '') : ' — couldn\'t look it up, enter the details'}</div>
      <form id="inf">
        ${d.ok ? '' : `<label>Year<input name="year" type="number" inputmode="numeric"></label><label>Make<input name="make"></label><label>Model<input name="model"></label>`}
        <label>Unit number *<input name="unit" required autocomplete="off" placeholder="Type the unit #" style="text-transform:uppercase"></label>
        ${c.recent_units?.length ? `<div class="sub" style="margin:-6px 0 12px">Already used: ${c.recent_units.map(esc).join(', ')}</div>` : ''}
        <label>Odometer (miles)<input name="mileage" type="number" inputmode="numeric" placeholder="From the dash"></label>
        <label>Fuel level<div class="fuel-pick">${META.agreement.FUEL_LEVELS.map(x => `<label><input type="radio" name="fuel_level" value="${x}"><span>${x}</span></label>`).join('')}</div></label>
        <label>Color<input name="color"></label>
        <label>Plate (if it has one)<input name="plate" style="text-transform:uppercase"></label>
        <label>Tag (registration) expires<input name="registration_due" type="date"></label>
        <label>Next oil service — miles (from the sticker)<input name="oil_next_mileage" type="number" inputmode="numeric"></label>
        <label>Notes (damage, missing key, etc.)<textarea name="notes" rows="2"></textarea></label>
        <button class="big primary">Add to the fleet</button></form>`);
    const f = s.querySelector('#inf');
    f.onsubmit = async e => {
      e.preventDefault();
      const data = { ...Object.fromEntries(new FormData(f)), vin: v, source };
      f.querySelector('button.primary').disabled = true;
      try { const r = await api('POST', '/api/intake', data); s.remove(); toast(`${r.unit} added — ${r.car}`); renderIntake(); }
      catch (err) { fail(err); f.querySelector('button.primary').disabled = false; }
    };
  };
}

// ---------- receipts (rental car expense or customer job cost) ----------
async function renderReceipt() {
  header('Add a receipt', '#/');
  const [cars, jobs] = await Promise.all([api('GET', '/api/receipts/cars'), api('GET', '/api/my/jobs')]);
  const open = jobs.filter(j => !['completed', 'canceled'].includes(j.status));
  let target = 'car', photos = [];
  const carName = c => `${c.unit} · ${[c.year, c.make, c.model].filter(Boolean).join(' ')}`;
  $app.innerHTML = `
    <div class="seg2" id="rc-for"><button data-t="car" class="on">🚗 Rental car</button><button data-t="job">🔧 Customer job</button></div>
    <form id="rcf" autocomplete="off">
      <div id="rc-car">
        <button type="button" class="big" id="rc-scan" style="margin-bottom:10px">📷 Scan the car's VIN</button>
        <label>Rental car *<select name="vehicle_id"><option value="">— Pick the car —</option>${cars.map(c => `<option value="${c.id}">${esc(carName(c))}</option>`).join('')}</select></label>
      </div>
      <div id="rc-job" hidden>
        <label>Customer job *<select name="job_id"><option value="">— Pick the job —</option>${open.map(j => `<option value="${j.id}">${esc(j.number)} · ${esc(j.customer_name)}</option>`).join('')}</select></label>
        ${open.length ? '' : '<div class="sub" style="margin:-6px 0 12px">You have no open jobs. Ask the office to assign the job to you.</div>'}
      </div>
      <div class="sub" style="font-weight:600;margin-bottom:6px">Receipt photo</div>
      <div id="rc-photos" class="rc-photos"></div>
      <label class="btn big" style="margin-bottom:12px">📷 <span id="rc-photo-lbl">Take a photo of the receipt</span><input type="file" accept="image/*" capture="environment" hidden id="rc-file"></label>
      <label>Amount ($) *<input name="amount" inputmode="decimal" required placeholder="0.00"></label>
      <label>Type<select name="category"></select></label>
      <label>Store / vendor<input name="vendor" placeholder="e.g. Circle K, Jiffy Lube, AutoZone"></label>
      <label id="rc-odo">Odometer<input name="mileage" type="number" inputmode="numeric"></label>
      <label>Date<input name="date" type="date" value="${META.today}"></label>
      <label>Note<input name="note" placeholder="Optional"></label>
      <button class="big primary">Save receipt</button>
    </form>`;
  const f = document.getElementById('rcf');
  const fillTypes = () => {
    const opts = target === 'car' ? Object.entries(META.categories).map(([k, c]) => [k, c.label]) : Object.entries(META.jobCostTypes);
    f.category.innerHTML = opts.map(([k, l]) => `<option value="${k}" ${k === (target === 'car' ? 'fuel' : 'parts') ? 'selected' : ''}>${esc(l)}</option>`).join('');
  };
  fillTypes();
  document.querySelectorAll('#rc-for button').forEach(b => b.onclick = () => {
    target = b.dataset.t;
    document.querySelectorAll('#rc-for button').forEach(x => x.classList.toggle('on', x === b));
    document.getElementById('rc-car').hidden = target !== 'car'; document.getElementById('rc-job').hidden = target !== 'job';
    document.getElementById('rc-odo').hidden = target !== 'car';
    fillTypes();
  });
  document.getElementById('rc-scan').onclick = async () => {
    const v = await DCVin.scan({ title: "Scan the rental car's VIN" }); if (!v) return;
    const c = cars.find(x => x.vin === v);
    if (c) { f.vehicle_id.value = c.id; toast(`Found ${carName(c)}`); } else toast("That VIN isn't a car in the rental fleet.", true);
  };
  const drawPhotos = () => {
    document.getElementById('rc-photos').innerHTML = photos.map((p, k) => `<div class="rc-ph"><img src="${p.url}" alt=""><button type="button" data-rm="${k}">✕</button></div>`).join('');
    document.getElementById('rc-photo-lbl').textContent = photos.length ? 'Add another page' : 'Take a photo of the receipt';
    document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { photos.splice(Number(b.dataset.rm), 1); drawPhotos(); });
  };
  document.getElementById('rc-file').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    const blob = await shrink(file);
    photos.push({ blob, url: URL.createObjectURL(blob) }); drawPhotos();
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    if (target === 'car' && !d.vehicle_id) return toast('Pick the rental car', true);
    if (target === 'job' && !d.job_id) return toast('Pick the customer job', true);
    if (!photos.length && !confirm('Save without a photo of the receipt?')) return;
    const btn = f.querySelector('button.primary'); btn.disabled = true;
    try {
      let path, label;
      if (target === 'car') {
        const r = await api('POST', '/api/receipts/vehicle', { vehicle_id: d.vehicle_id, cost: d.amount, category: d.category, vendor: d.vendor, mileage: d.mileage, date: d.date, description: d.note });
        path = `/api/records/${r.id}/files`; label = r.unit;
      } else {
        const r = await api('POST', `/api/jobs/${d.job_id}/costs`, { amount: d.amount, category: d.category, vendor: d.vendor, date: d.date, note: d.note });
        path = `/api/job-costs/${r.id}/files`; label = 'job ' + r.job_no;
      }
      for (const p of photos) await api('POST', path, null, p.blob);
      toast(`Receipt saved to ${label}`);
      location.hash = '#/';
    } catch (err) { fail(err); btn.disabled = false; }
  };
}

// ---------- VIN scan on the customer car ----------
async function scanCustomerVin(j) {
  const vin = await DCVin.scan({ title: 'Scan the customer car VIN' });
  if (!vin) return;
  const save = async overwrite => {
    try {
      const r = await api('POST', `/api/jobs/${j.id}/vin`, { vin, overwrite });
      toast(r.decoded?.ok ? `VIN saved — ${DCVin.carText(r.decoded)}` : 'VIN saved' + (r.decoded?.error ? ` (${r.decoded.error})` : ''));
      route();
    } catch (e) { fail(e); }
  };
  if (!j.cust_vin) return save(false);
  if (j.cust_vin === vin) {
    const s = sheet(`<div class="vin-result good">✓ Right car</div><p>The VIN matches job ${esc(j.number)}: <b>${esc(custCar(j))}</b>.</p><button class="big primary" data-x>OK</button>`);
    s.querySelector('[data-x]').onclick = () => s.remove(); return;
  }
  const d = await DCVin.lookup(vin);
  const s = sheet(`<div class="vin-result bad">⚠ VIN doesn't match the job</div>
    <p>Job ${esc(j.number)} has <b>${esc(custCar(j))}</b>, VIN ending <b>${esc(j.cust_vin.slice(-6))}</b>.</p>
    <p>You scanned ${d.ok ? '<b>' + esc(DCVin.carText(d)) + '</b>, ' : ''}VIN ending <b>${esc(vin.slice(-6))}</b>.</p>
    <button class="big" id="vr-again" style="margin-bottom:8px">Scan again</button>
    <button class="big primary" id="vr-use" style="margin-bottom:8px">This is the right car — update the job</button>
    <button class="big" id="vr-x">Cancel</button>`);
  s.querySelector('#vr-x').onclick = () => s.remove();
  s.querySelector('#vr-again').onclick = () => { s.remove(); scanCustomerVin(j); };
  s.querySelector('#vr-use').onclick = () => { s.remove(); save(true); };
}

// ---------- notifications (arrive with the app closed) ----------
const whenOf = j => j.pickup_window || fmtTime(j.scheduled_time);
async function pushSheet() {
  const st = await DCPush.state();
  const s = sheet(`<div style="font-weight:700;margin-bottom:6px">${t('🔔 Notifications on this phone')}</div>
    <p class="muted" style="margin:0 0 14px">${esc(t(DCPush.help(st)))}</p>
    ${st === 'off' ? `<button class="big primary" id="p-on" style="margin-bottom:8px">${t('Turn on notifications')}</button>` : ''}
    ${st === 'on' ? `<button class="big" id="p-test" style="margin-bottom:8px">${t('Send me a test')}</button><button class="big" id="p-off" style="margin-bottom:8px">${t('Turn off on this phone')}</button>` : ''}
    <button class="big" id="p-close">${t('Close')}</button>`);
  const close = () => s.remove();
  s.querySelector('#p-close').onclick = close;
  s.querySelector('#p-on')?.addEventListener('click', async e => { e.target.disabled = true; try { await DCPush.enable(); toast(t('Notifications are on.')); close(); renderPushCard(); } catch (err) { fail(err); e.target.disabled = false; } });
  s.querySelector('#p-test')?.addEventListener('click', async () => { try { const r = await DCPush.test(); toast(t(r.sent ? 'Test sent — it should pop up in a few seconds.' : 'No device is signed up yet.'), !r.sent); } catch (err) { fail(err); } });
  s.querySelector('#p-off')?.addEventListener('click', async () => { await DCPush.disable(); toast(t('Notifications are off on this phone.')); close(); renderPushCard(); });
}
async function renderPushCard() {
  const el = document.getElementById('pushcard');
  if (!el) return;
  const st = await DCPush.state().catch(() => 'unsupported');
  if (st === 'on' || st === 'unsupported' || localStorage.getItem('dc_push_later') === new Date().toDateString()) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="card pushcard"><div style="font-weight:700">${ME.role === 'tech' ? t('🔔 Get alerts on this phone') : '🔔 Get pickup alerts on this phone'}</div>
    <div class="sub" style="margin:4px 0 10px">${esc(t(DCPush.help(st)))}</div>
    ${st === 'off' ? `<button class="big primary" id="pc-on">${t('Turn on notifications')}</button>` : ''}
    <button class="linkbtn" id="pc-later" style="margin-top:8px">${t('Not now')}</button></div>`;
  el.querySelector('#pc-on')?.addEventListener('click', async e => { e.target.disabled = true; try { await DCPush.enable(); toast(t('Notifications are on.')); el.innerHTML = ''; } catch (err) { fail(err); e.target.disabled = false; } });
  el.querySelector('#pc-later').onclick = () => { try { localStorage.setItem('dc_push_later', new Date().toDateString()); } catch {} el.innerHTML = ''; };
}

// Take a photo with the phone camera, shrink it to a sensible size, and return a JPEG blob
function takePhoto() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.capture = 'environment';
    input.onchange = async () => { const f = input.files[0]; resolve(f ? await shrink(f) : null); };
    input.click();
  });
}
async function shrink(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); }); }
  const w = src.width, h = src.height, s = Math.min(1, 1600 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
}

async function uploadPending(inspId, item, rerender) {
  item.state = 'uploading'; rerender();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const q = new URLSearchParams({ label: item.label || '', note: item.note || '', damage: item.damage ? '1' : '0', ...(item.pos ? { x: item.pos.x, y: item.pos.y } : {}) });
      await api('POST', `/api/inspections/${inspId}/photos?${q}`, null, item.blob);
      const arr = pending[inspId] || [], ix = arr.indexOf(item);
      if (ix >= 0) arr.splice(ix, 1);
      URL.revokeObjectURL(item.url);
      return rerender();
    } catch (e) {
      if (e.message === 'login') return;
      if (!/Failed to fetch|network|5\d\d/i.test(e.message) || attempt === 2) { item.state = 'failed'; item.error = e.message; return rerender(); }
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}

// ---------- router ----------
async function route() {
  window.scrollTo(0, 0);
  document.querySelectorAll('.sheet-bg').forEach(s => s.remove());
  const h = location.hash.replace(/^#/, '') || '/';
  let m;
  try {
    if (!META) META = await api('GET', '/api/meta');
    if (ME?.role === 'tech' && h !== '/returns') { const r = await techRoute(h); if (r !== false) return r; }
    if ((m = h.match(/^\/job\/(\d+)$/))) return await renderJob(Number(m[1]));
    if ((m = h.match(/^\/insp\/(\d+)\/sign$/))) return await renderSign(Number(m[1]));
    if ((m = h.match(/^\/insp\/(\d+)\/agreement$/))) return await renderAgreement(Number(m[1]));
    if ((m = h.match(/^\/insp\/(\d+)\/coverage$/))) return await renderCoverage(Number(m[1]));
    if ((m = h.match(/^\/insp\/(\d+)$/))) return await renderCapture(Number(m[1]));
    if (h === '/inbox') return await renderInbox();
    if (h === '/walkin') return renderWalkinMenu();
    if (h === '/walkin/car') return await renderWalkinCar();
    if (h === '/walkin/rental') return await renderWalkinRental();
    if (h === '/intake') return await renderIntake();
    if (h === '/receipt') return await renderReceipt();
    if (h === '/cars') return await renderCars();
    if (h === '/returns') return await renderDriverReturns();
    if ((m = h.match(/^\/chat\/(job:\d+|dm:\d+-\d+)$/))) return await renderChat(m[1]);
    return await renderJobs();
  } catch (e) { fail(e); }
}
window.addEventListener('hashchange', route);

// ---------- login ----------
function renderLogin() {
  header('Roof Center');
  $menu.classList.add('hidden');
  $app.innerHTML = `<div class="card" style="margin-top:24px;border-top:4px solid var(--gold)"><img class="login-logo" src="/logo.png" alt="The Roof Center"><div style="font-size:21px;font-weight:800;margin-bottom:4px;text-align:center">${esc(t('Valet & tech log in'))}</div><p class="muted" style="margin-top:0;text-align:center">${t('Use the username and password the office gave you.')}</p>
    <form id="lf"><label>${t('Username')}<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off"></label>
    <label>${t('Password')}<input type="password" name="password" autocomplete="current-password"></label>
    <button class="primary big">${t('Log in')}</button></form>
    <div style="text-align:center;margin-top:12px"><button type="button" class="linkbtn" id="lf-lang">${DCLang.toggleLabel()}</button></div></div>`;
  // Before logging in, the choice is kept on this phone only; logging in then saves it to the person's login
  document.getElementById('lf-lang').onclick = () => { DCLang.set(DCLang.es() ? 'en' : 'es'); };
  document.getElementById('lf').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/login', Object.fromEntries(new FormData(e.target))); start(true); } catch (err) { fail(err); }
  };
}

// ---------- my jobs ----------
async function renderJobs() {
  header('My jobs');
  const jobs = await api('GET', '/api/my/jobs');
  const today = META.today;
  const nextStep = j => {
    const done = new Set(j.inspections.filter(i => i.status === 'signed').map(i => i.type));
    const next = Object.entries(META.inspectionTypes).find(([k]) => !done.has(k));
    return j.status === 'completed' ? 'All done' : next ? 'Next: ' + next[1].label : 'All reports signed';
  };
  const card = j => `<a class="card" href="#/job/${j.id}">
    <div class="top"><div class="name">${esc(j.customer_name)}</div><span class="badge ${j.status === 'completed' ? 'b-ok' : j.status === 'scheduled' ? 'b-gray' : 'b-soon'}">${esc(META.jobStatuses[j.status])}</span></div>
    <div class="sub">${j.scheduled_date ? (j.scheduled_date === today ? 'Today' : fmtDate(j.scheduled_date)) : ''} ${esc(whenOf(j))} · ${esc(j.number)}</div>
    ${j.address ? `<div class="sub">${esc(j.address)}</div>` : ''}
    <div class="sub" style="color:var(--navy);font-weight:600;margin-top:6px">${esc(nextStep(j))}</div></a>`;
  const open = jobs.filter(j => !['completed', 'canceled'].includes(j.status));
  const todays = open.filter(j => !j.scheduled_date || j.scheduled_date <= today);
  const later = open.filter(j => j.scheduled_date && j.scheduled_date > today);
  const done = jobs.filter(j => j.status === 'completed');
  $app.innerHTML = `
    <div id="pushcard"></div>
    <div class="muted" style="margin:4px 4px 0">Hi ${esc(ME.name.split(' ')[0])} 👋</div>
    <div class="card" id="clockcard"></div>
    <a class="btn big walkin-btn" href="#/walkin">＋ Walk-in / check a car in</a>
    <a class="btn big" href="#/cars" style="margin-bottom:10px">🚗 Cars board — what's ready, dirty or out</a>
    <div id="returns-btn"></div>
    <h2>Today${todays.length ? ` (${todays.length})` : ''}</h2>${todays.map(card).join('') || '<div class="card muted">No jobs for today.</div>'}
    ${later.length ? `<h2>Coming up</h2>${later.map(card).join('')}` : ''}
    ${done.length ? `<h2>Finished</h2>${done.map(card).join('')}` : ''}
    <button class="big" style="margin-top:12px" onclick="location.reload()">↻ Refresh</button>`;
  renderPushCard();
  returnsButton();
  const cc = document.getElementById('clockcard');
  if (['admin', 'office', 'valet'].includes(ME.role)) DCClock.mount(cc, { source: 'phone', toast, big: true }); else cc.remove();
}

// ---------- Parts going back to the dealer: whoever's headed there takes them and marks them dropped off ----------
async function returnsButton() {
  const box = document.getElementById('returns-btn');
  if (!box) return;
  const d = await api('GET', '/api/returns?status=to_return').catch(() => null);
  if (!d || !d.rows.length) { box.remove(); return; }
  const dealers = [...new Set(d.rows.map(r => r.vendor || 'dealer'))];
  box.innerHTML = `<a class="btn big" href="#/returns" style="margin-bottom:10px">↩ Parts to take back (${d.rows.length}) — ${esc(dealers.slice(0, 2).join(', '))}${dealers.length > 2 ? '…' : ''}</a>`;
}
async function renderDriverReturns() {
  header('Parts to take back', '#/');
  const d = await api('GET', '/api/returns?status=to_return');
  const by = {}; for (const r of d.rows) (by[r.vendor || 'Dealer not known'] ||= []).push(r);
  const what = r => [r.part_number, r.description].filter(Boolean).join(' · ') || 'Part';
  $app.innerHTML = d.rows.length ? `<p class="muted" style="margin:4px 4px 10px">Going to a dealer? Take these with you, then tick what you dropped off and tap the button.</p>
    ${Object.entries(by).map(([dealer, rows]) => `<div class="card" data-dealer="${esc(dealer)}">
      <div class="top"><div class="name">${esc(dealer)}</div><span class="muted" style="font-size:13px">${rows.length} part${rows.length > 1 ? 's' : ''}</span></div>
      ${rows.map(r => `<label style="display:flex;gap:10px;align-items:flex-start;margin:10px 0;font-weight:normal"><input type="checkbox" data-id="${r.id}" checked style="width:22px;height:22px;margin:2px 0 0;flex:none">
        <span><b>${esc(r.job_no || '')}</b> · ${esc(what(r))}${r.qty > 1 ? ` <b>×${r.qty}</b>` : ''}<span class="sub" style="display:block">${[r.reason, r.ra_number && 'RA #' + r.ra_number, r.invoice_no && 'Invoice ' + r.invoice_no].filter(Boolean).map(esc).join(' · ')}</span></span></label>`).join('')}
      <button class="big primary" data-drop>📦 Dropped off at ${esc(dealer)}</button></div>`).join('')}`
    : '<div class="card muted">Nothing to take back right now.</div>';
  $app.querySelectorAll('[data-drop]').forEach(b => b.onclick = async () => {
    const card = b.closest('[data-dealer]'), ids = [...card.querySelectorAll('[data-id]:checked')].map(x => Number(x.dataset.id));
    if (!ids.length) return toast('Tick the parts you dropped off', true);
    b.disabled = true;
    try { await api('POST', '/api/returns/returned', { ids }); toast(`${ids.length} part${ids.length > 1 ? 's' : ''} marked returned — the office will watch for the credit`); renderDriverReturns().catch(fail); }
    catch (e) { b.disabled = false; fail(e); }
  });
}

// ---------- Cars board: every rental car by stage; valets move cars Dirty <-> Detailed or Out of Service ----------
let CAR_FILTER = 'dirty', CAR_SEARCH = '';
const STAGE_ICON = { detailed: '✨', assigned: '📌', at_customer: '🚙', shop_use: '🧑‍🔧', dirty: '🧽', oos: '🔧' };
const STAGE_BADGE = { detailed: 'b-ok', assigned: 'b-soon', at_customer: 'b-gray', shop_use: 'b-gray', dirty: 'b-soon', oos: 'b-red' };
async function renderCars() {
  header('Cars', '#/');
  const d = await api('GET', '/api/valet/fleet');
  const order = ['dirty', 'detailed', 'assigned', 'at_customer', 'shop_use', 'oos'];
  const count = k => d.cars.filter(c => c.stage === k).length;
  const ago = t => { if (!t) return ''; const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
  const q = CAR_SEARCH.toLowerCase();
  const list = d.cars.filter(c => q ? [c.unit, c.year, c.make, c.model, c.color, c.plate, c.job?.customer_name, c.job?.number].join(' ').toLowerCase().includes(q) : c.stage === CAR_FILTER);
  const name = c => [c.year, c.color, c.make, c.model].filter(Boolean).join(' ');
  $app.innerHTML = `
    <input id="carq" placeholder="Search unit, model, plate, customer…" value="${esc(CAR_SEARCH)}" style="margin:4px 0 10px">
    <div class="car-tabs">${order.map(k => `<button data-st="${k}" class="${!q && CAR_FILTER === k ? 'on' : ''}">${STAGE_ICON[k]} ${esc(d.stages[k].label)}<b>${count(k)}</b></button>`).join('')}</div>
    ${q ? `<div class="sub" style="margin:0 4px 8px">${list.length} match${list.length === 1 ? '' : 'es'}</div>` : `<div class="sub" style="margin:0 4px 8px">${esc(d.stages[CAR_FILTER].hint)}</div>`}
    ${list.map(c => `<button class="card car-card" data-car="${c.id}">
      <div class="top"><div class="name">${esc(c.unit)} <span style="font-weight:600">${esc(name(c))}</span></div><span class="badge ${STAGE_BADGE[c.stage] || 'b-gray'}">${STAGE_ICON[c.stage] || ''} ${esc(d.stages[c.stage]?.label || c.stage)}</span></div>
      <div class="sub">${[c.plate && 'Plate ' + c.plate, c.fuel_level && '⛽ ' + c.fuel_level, c.current_mileage && Number(c.current_mileage).toLocaleString() + ' mi'].filter(Boolean).map(esc).join(' · ')}</div>
      ${c.job ? `<div class="sub" style="color:var(--navy);font-weight:600">${esc(c.job.number)} · ${esc(c.job.customer_name)}${c.job.scheduled_date ? ' · ' + esc(fmtDate(c.job.scheduled_date)) : ''}</div>` : ''}
      ${c.stage_note ? `<div class="sub">“${esc(c.stage_note)}”</div>` : ''}
      <div class="sub" style="font-size:12.5px">${esc([ago(c.stage_at), c.stage_by].filter(Boolean).join(' · '))}</div>
    </button>`).join('') || '<div class="card muted">No cars here.</div>'}
    <button class="big" style="margin-top:8px" onclick="location.reload()">↻ Refresh</button>`;
  document.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { CAR_FILTER = b.dataset.st; CAR_SEARCH = ''; renderCars().catch(fail); });
  const qi = document.getElementById('carq');
  let t; qi.oninput = () => { clearTimeout(t); t = setTimeout(() => { CAR_SEARCH = qi.value.trim(); renderCars().then(() => { const x = document.getElementById('carq'); x.focus(); x.setSelectionRange(x.value.length, x.value.length); }).catch(fail); }, 300); };
  document.querySelectorAll('[data-car]').forEach(b => b.onclick = () => carSheet(d.cars.find(c => c.id === Number(b.dataset.car)), d));
}
function carSheet(c, d) {
  const name = [c.year, c.color, c.make, c.model].filter(Boolean).join(' ');
  const auto = ['assigned', 'at_customer'].includes(c.stage);
  const s = sheet(`<div style="font-weight:800;font-size:18px">${esc(c.unit)} · ${esc(name)}</div>
    <div class="muted" style="margin-bottom:10px">Now: <b>${esc(d.stages[c.stage]?.label || c.stage)}</b>${c.stage_note ? ' — “' + esc(c.stage_note) + '”' : ''}</div>
    ${auto ? `<div class="hint">${c.stage === 'assigned' ? `Reserved for ${esc(c.job?.customer_name || 'a customer')}${c.job ? ' (' + esc(c.job.number) + ')' : ''}. It moves to At Customer when the rental drop-off is signed.` : `With ${esc(c.job?.customer_name || 'a customer')}${c.job ? ' (' + esc(c.job.number) + ')' : ''}. It moves to Dirty when the rental return is signed.`} Only change it here if that didn't happen in the app.</div>` : ''}
    ${c.stage !== 'detailed' ? '<button class="big primary" data-to="detailed" style="margin-bottom:8px">✨ Cleaned — mark Detailed (ready)</button>' : ''}
    ${c.stage !== 'dirty' ? '<button class="big" data-to="dirty" style="margin-bottom:8px">🧽 Mark Dirty (needs cleaning)</button>' : ''}
    <button class="big danger" data-to="oos" style="margin-bottom:8px">🔧 ${c.stage === 'oos' ? 'Update the Out of Service note' : 'Out of Service…'}</button>
    <button class="big" data-x>Cancel</button>`);
  s.querySelector('[data-x]').onclick = () => s.remove();
  s.querySelectorAll('[data-to]').forEach(b => b.onclick = async () => {
    let note = '';
    if (b.dataset.to === 'oos') { note = prompt("What's wrong with it? (e.g. flat tire, check-engine light, wreck)", c.stage === 'oos' ? c.stage_note || '' : ''); if (!note) return; }
    else if (auto && !confirm(`${c.unit} is ${d.stages[c.stage].label} for a customer. Change it anyway?`)) return;
    try { b.disabled = true; await api('POST', `/api/valet/fleet/${c.id}/stage`, { stage: b.dataset.to, note }); s.remove(); toast(`${c.unit} is now ${d.stages[b.dataset.to].label}`); if (!CAR_SEARCH) CAR_FILTER = c.stage; renderCars().catch(fail); }
    catch (e) { b.disabled = false; fail(e); }
  });
}

// ---------- one job ----------
async function renderJob(id) {
  const j = await api('GET', '/api/jobs/' + id);
  header(j.customer_name, '#/');
  const maps = j.address ? 'https://maps.google.com/?q=' + encodeURIComponent(j.address) : null;
  const steps = Object.entries(META.inspectionTypes).map(([type, def]) => {
    const list = j.inspections.filter(i => i.type === type);
    const signed = list.find(i => i.status === 'signed'), draft = list.find(i => i.status === 'draft');
    const needsRental = def.vehicle === 'rental' && !j.rental_vehicle_id;
    const car = def.vehicle === 'rental' ? (rentalCar(j) || 'No rental car assigned yet') : custCar(j);
    return `<button class="step ${signed ? 'done' : draft ? 'draft' : ''}" data-type="${type}" ${needsRental && !signed ? 'disabled' : ''} ${signed ? `data-pdf="${signed.id}"` : draft ? `data-draft="${draft.id}"` : ''}>
      <div class="num">${signed ? '✓' : def.step}</div>
      <div class="txt">${esc(def.label)}<small>${esc(car)}</small>
        <small>${signed ? 'Signed — tap to view report' : draft ? `In progress · ${draft.photo_count} photo(s) — tap to continue` : esc(def.hint)}</small></div>
      <div style="font-size:22px;color:var(--muted)">›</div></button>`;
  }).join('');
  $app.innerHTML = `
    <div class="card">
      <div class="name" style="font-size:19px">${esc(j.customer_name)}</div>
      <div class="sub">${esc(j.number)}${j.scheduled_date ? ' · ' + fmtDate(j.scheduled_date) + ' ' + esc(whenOf(j)) : ''}</div>
      ${j.address ? `<div style="margin-top:8px">${esc(j.address)}</div>` : ''}
      <div class="btn-row" style="margin-top:12px">
        ${j.customer_phone ? `<a class="btn" href="tel:${esc(j.customer_phone)}">📞 Call</a><a class="btn" href="sms:${esc(j.customer_phone)}">💬 Text</a>` : ''}
        ${maps ? `<a class="btn" href="${maps}" target="_blank">🗺 Directions</a>` : ''}
      </div>
    </div>
    ${j.notes ? `<div class="hint"><b>Office notes:</b> ${esc(j.notes)}</div>` : ''}
    <button class="btn big" id="docphoto" style="margin-bottom:10px">📄 Snap a document (check, registration, paperwork)</button>
    <a class="btn big" href="#/chat/job:${j.id}" style="justify-content:space-between">💬 Message the office about this job <span class="count hidden" data-unread-for="job:${j.id}"></span></a>
    <h2>Condition reports</h2>${steps}
    <div class="card"><div class="sub">Customer car</div><div style="font-weight:600">${esc(custCar(j))}${j.cust_plate ? ' · ' + esc(j.cust_plate) : ''}</div>${j.cust_vin ? `<div class="sub">VIN ${esc(j.cust_vin)}</div>` : ''}
      <button class="btn big" id="scancust" style="margin:8px 0 4px">📷 ${j.cust_vin ? 'Scan VIN to check it’s the right car' : 'Scan the customer car’s VIN'}</button>
      <div class="sub" style="margin-top:8px">Rental car</div><div style="font-weight:600">${esc(rentalCar(j) || '—')}${j.rental_plate ? ' · ' + esc(j.rental_plate) : ''}</div>
      ${j.rental_vin ? `<button class="btn big" id="scanrental" style="margin:8px 0 4px">📷 Scan rental VIN to check it’s the right car</button>` : ''}
      ${j.claim_number ? `<div class="sub" style="margin-top:8px">Claim # ${esc(j.claim_number)}</div>` : ''}</div>`;
  refreshUnread();
  document.getElementById('scancust').onclick = () => scanCustomerVin(j);
  document.getElementById('scanrental')?.addEventListener('click', async () => {
    const vin = await DCVin.scan({ title: 'Scan the rental car VIN' }); if (!vin) return;
    if (vin === j.rental_vin) sheet(`<div class="vin-result good">✓ Right car</div><p>This is <b>${esc(rentalCar(j))}</b>, the rental assigned to this job.</p><button class="big primary" data-x>OK</button>`).querySelector('[data-x]').onclick = e => e.target.closest('.sheet-bg, .sheet')?.remove();
    else {
      const d = await DCVin.lookup(vin);
      const s = sheet(`<div class="vin-result bad">⚠ Wrong rental car?</div><p>This job's rental is <b>${esc(rentalCar(j))}</b> (VIN ending ${esc(j.rental_vin.slice(-6))}).</p>
        <p>You scanned ${d.ok ? '<b>' + esc(DCVin.carText(d)) + '</b>, ' : ''}VIN ending <b>${esc(vin.slice(-6))}</b>.</p><p class="muted">Check with the office before handing over the keys.</p>
        <a class="btn big" href="#/chat/job:${j.id}" style="margin-bottom:8px">💬 Message the office</a><button class="big" data-x>Close</button>`);
      s.querySelector('[data-x]').onclick = () => s.remove();
    }
  });
  document.getElementById('docphoto').onclick = async () => {
    const blob = await takePhoto(); if (!blob) return;
    const note = prompt('What is it? (e.g. "Insurance check #4411", "Registration")') || '';
    try {
      const res = await fetch(`/api/jobs/${id}/documents?filename=${encodeURIComponent('valet-photo-' + Date.now() + '.jpg')}&kind=${/check/i.test(note) ? 'check' : /regist|id/i.test(note) ? 'registration' : 'photo'}&note=${encodeURIComponent(note)}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Upload failed');
      toast('Saved to the job — the office can see it.');
    } catch (e) { fail(e); }
  };
  $app.querySelectorAll('.step').forEach(b => b.onclick = async () => {
    if (b.dataset.pdf) { window.open(`/api/inspections/${b.dataset.pdf}/pdf`, '_blank'); return; }
    if (b.dataset.draft) { location.hash = '#/insp/' + b.dataset.draft; return; }
    try { b.disabled = true; const r = await api('POST', `/api/jobs/${id}/inspections`, { type: b.dataset.type }); location.hash = '#/insp/' + r.id; }
    catch (e) { b.disabled = false; fail(e); }
  });
}

// ---------- insurance company (dropdown from the office's insurer list), policy # and claim # ----------
function insuranceFields(j = {}) {
  const list = META.insurers || [], cur = j.insurance || '', other = cur && !list.includes(cur);
  return `<label>Insurance company<select name="insurance" data-ins>
      <option value="">— Pick one —</option>${list.map(n => `<option${n === cur ? ' selected' : ''}>${esc(n)}</option>`).join('')}
      <option value="__other"${other ? ' selected' : ''}>Other (type it in)</option></select></label>
    <label data-ins-other style="${other ? '' : 'display:none'}">Insurance company name<input name="insurance_other" value="${other ? esc(cur) : ''}" autocomplete="off"></label>
    <label>Policy #<input name="policy_no" value="${esc(j.policy_no || '')}" autocomplete="off" style="text-transform:uppercase"></label>
    <label>Claim #<input name="claim_number" value="${esc(j.claim_number || '')}" autocomplete="off" style="text-transform:uppercase"></label>`;
}
// Shows the "type it in" box for Other, and reads the three values back out
function wireInsurance(root, onChange) {
  const sel = root.querySelector('[data-ins]'), box = root.querySelector('[data-ins-other]');
  sel.addEventListener('change', () => { box.style.display = sel.value === '__other' ? '' : 'none'; if (sel.value === '__other') box.querySelector('input').focus(); });
  const read = () => ({ insurance: sel.value === '__other' ? box.querySelector('input').value.trim() : sel.value,
    policy_no: root.querySelector('[name=policy_no]').value.trim(), claim_number: root.querySelector('[name=claim_number]').value.trim() });
  if (onChange) root.querySelectorAll('[data-ins], [name=insurance_other], [name=policy_no], [name=claim_number]').forEach(el => el.addEventListener('change', () => {
    if (el === sel && sel.value === '__other') return; onChange(read());
  }));
  return read;
}

// ---------- photo walk-around ----------
const TYPED = {}; // inspectionId -> { mileage, notes } typed but maybe not saved yet (survives screen refreshes)
async function renderCapture(id, keepScroll) {
  const { inspection: i, job } = await api('GET', '/api/inspections/' + id);
  if (i.status === 'signed') { location.hash = '#/job/' + job.id; return; }
  // Anything typed is kept even if a photo upload refreshes the screen mid-typing
  const live = { mileage: document.getElementById('mileage')?.value, notes: document.getElementById('notes')?.value };
  // Insurance typed but not saved yet (still in the box) survives the refresh too
  const oldIns = keepScroll && document.getElementById('ins-card');
  if (oldIns) { const sel = oldIns.querySelector('[data-ins]'), v = k => oldIns.querySelector(`[name=${k}]`).value;
    Object.assign(job, { insurance: sel.value === '__other' ? v('insurance_other') || ' ' : sel.value, policy_no: v('policy_no'), claim_number: v('claim_number') }); }
  const t = TYPED[id] = { ...(TYPED[id] || {}), ...(keepScroll ? Object.fromEntries(Object.entries(live).filter(([, v]) => v !== undefined)) : {}) };
  if (t.mileage !== undefined) i.mileage = t.mileage === '' ? null : t.mileage;
  if (t.notes !== undefined) i.notes = t.notes;
  const def = META.inspectionTypes[i.type];
  header(def.label, '#/job/' + job.id);
  const y = keepScroll ? window.scrollY : 0;
  const pend = (pending[id] = pending[id] || []);
  const rerender = () => { if (location.hash === '#/insp/' + id) renderCapture(id, true).catch(fail); };
  let fuel = i.fuel_level || '';

  const draw = () => {
    const photos = i.photos;
    const byLabel = l => photos.find(p => !p.is_damage && p.label === l);
    const pendLabel = l => pend.find(p => !p.damage && p.label === l);
    const damage = photos.filter(p => p.is_damage), pendDamage = pend.filter(p => p.damage);
    const missing = CHECKLIST.filter(l => !byLabel(l) && !pendLabel(l));
    const shot = (l) => {
      const p = byLabel(l), q = pendLabel(l);
      if (q) return `<button class="shot has" data-pend="${q.tmp}"><img src="${q.url}"><div class="lbl">${esc(l)}</div><span class="state badge ${q.state === 'failed' ? 'b-red' : 'b-soon'}">${q.state === 'failed' ? 'Failed · tap' : 'Uploading…'}</span></button>`;
      if (p) return `<button class="shot has" data-photo="${p.id}"><img src="${p.url}"><div class="lbl">✓ ${esc(l)}</div></button>`;
      return `<button class="shot" data-take="${esc(l)}"><span class="cam">📷</span>${esc(l)}</button>`;
    };
    $app.innerHTML = `
      <div class="card"><div class="name">${esc(i.vehicle_desc)}</div><div class="sub">${esc(job.customer_name)} · ${esc(job.number)}</div></div>
      <div class="hint">${def.vehicle === 'customer' && i.type === 'customer_pickup'
        ? "<b>Customer's car:</b> photograph every side, then add a close-up of anything that is <b>not hail damage</b> — cracked windshield, scratches, door dings, curb rash, interior damage."
        : '<b>Walk around the car with the customer.</b> Take each photo below, then add a close-up of any existing damage you find.'}</div>
      <h2>Walk-around (${CHECKLIST.length - missing.length}/${CHECKLIST.length})</h2>
      <div class="shots">${CHECKLIST.map(shot).join('')}</div>
      <h2>Existing damage (${damage.length + pendDamage.length})</h2>
      <div class="card diagram-card">
        <div class="muted" style="font-size:14px;margin-bottom:6px">Tap the car where the damage is, then take a close-up.${i.priorMarks.length ? ' <b style="color:#66727f">Grey</b> = already noted at drop-off/pickup.' : ''}</div>
        ${diagramSvg([...damage.filter(p => p.pos_x != null).map(p => ({ n: p.n, x: p.pos_x, y: p.pos_y })), ...pendDamage.filter(q => q.pos).map((q, k) => ({ n: '…', x: q.pos.x, y: q.pos.y }))], i.priorMarks.map(m => ({ n: m.n, x: m.pos_x, y: m.pos_y })))}
      </div>
      <div class="shots">
        ${damage.map(p => `<button class="shot damage" data-photo="${p.id}"><img src="${p.url}"><div class="lbl">${p.n ? '#' + p.n + ' ' : ''}${esc(p.label || 'Damage')}${p.note ? ': ' + esc(p.note) : ''}</div></button>`).join('')}
        ${pendDamage.map(q => `<button class="shot damage" data-pend="${q.tmp}"><img src="${q.url}"><div class="lbl">${esc(q.label)}</div><span class="state badge ${q.state === 'failed' ? 'b-red' : 'b-soon'}">${q.state === 'failed' ? 'Failed · tap' : 'Uploading…'}</span></button>`).join('')}
        <button class="shot add" id="add-damage"><span class="cam">＋</span>Add damage photo</button>
      </div>
      ${photos.filter(p => !p.is_damage && !CHECKLIST.includes(p.label)).length ? `<h2>Other photos</h2><div class="shots">${photos.filter(p => !p.is_damage && !CHECKLIST.includes(p.label)).map(p => `<button class="shot has" data-photo="${p.id}"><img src="${p.url}"><div class="lbl">${esc(p.label || 'Photo')}</div></button>`).join('')}</div>` : ''}
      <h2>Details</h2>
      <div class="card">
        <label>Odometer (miles)<input id="mileage" type="number" inputmode="numeric" value="${i.mileage ?? ''}" placeholder="${def.vehicle === 'rental' && job.rental_mileage ? 'Last known ' + Number(job.rental_mileage).toLocaleString() : ''}"></label>
        <label style="margin-bottom:14px">Fuel level<div class="fuel">${FUEL.map(f => `<button type="button" data-fuel="${f}" class="${fuel === f ? 'on' : ''}">${f}</button>`).join('')}</div></label>
        <label style="margin:0">Notes (optional)<textarea id="notes" placeholder="Anything else worth recording">${esc(i.notes || '')}</textarea></label>
      </div>
      ${i.type === 'customer_pickup' ? `<h2>Insurance</h2><div class="card" id="ins-card">${insuranceFields(job)}</div>` : ''}
      <button class="big danger" id="discard" style="background:none;border:none;margin-top:4px">Discard this report</button>
      <div class="sticky"><div><button class="primary big" id="next">${i.type === 'rental_dropoff' ? 'Continue to rental agreement ›' : 'Continue to signatures ›'}</button></div></div>`;
    window.scrollTo(0, y);

    $app.querySelectorAll('[data-take]').forEach(b => b.onclick = async () => {
      const blob = await takePhoto(); if (!blob) return;
      addPending({ label: b.dataset.take, blob });
    });
    $app.querySelectorAll('[data-photo]').forEach(b => b.onclick = () => photoSheet(i.photos.find(p => p.id === Number(b.dataset.photo))));
    $app.querySelectorAll('[data-pend]').forEach(b => b.onclick = () => {
      const q = pend.find(x => x.tmp === b.dataset.pend);
      if (q && q.state === 'failed') { toast(q.error || 'Retrying…'); uploadPending(id, q, rerender); }
    });
    document.getElementById('add-damage').onclick = async () => { const blob = await takePhoto(); if (blob) damageSheet(blob); };
    const svg = $app.querySelector('svg.car');
    if (svg) svg.onclick = async e => {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      if (p.x < 0 || p.x > 200 || p.y < 0 || p.y > 400) return;
      const pos = { x: Math.round(p.x), y: Math.round(p.y) };
      // show where they tapped while the camera opens
      const tmp = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      tmp.setAttribute('cx', pos.x); tmp.setAttribute('cy', pos.y); tmp.setAttribute('r', 11); tmp.setAttribute('class', 'mark pending');
      svg.appendChild(tmp);
      const blob = await takePhoto();
      if (!blob) { tmp.remove(); return; }
      damageSheet(blob, null, pos);
    };
    $app.querySelectorAll('[data-fuel]').forEach(b => b.onclick = () => { fuel = b.dataset.fuel; $app.querySelectorAll('[data-fuel]').forEach(x => x.classList.toggle('on', x === b)); save(); });
    document.getElementById('mileage').onchange = save;
    document.getElementById('notes').onchange = save;
    document.getElementById('mileage').oninput = e => { (TYPED[id] = TYPED[id] || {}).mileage = e.target.value; };
    document.getElementById('notes').oninput = e => { (TYPED[id] = TYPED[id] || {}).notes = e.target.value; };
    const insCard = document.getElementById('ins-card');
    if (insCard) wireInsurance(insCard, async v => {
      try { await api('PUT', `/api/jobs/${job.id}/insurance`, v); Object.assign(job, v); toast('Insurance saved'); } catch (e) { fail(e); }
    });
    document.getElementById('discard').onclick = async () => {
      if (!confirm('Discard this report and delete its photos?')) return;
      try { await api('DELETE', '/api/inspections/' + id); delete pending[id]; location.hash = '#/job/' + job.id; } catch (e) { fail(e); }
    };
    document.getElementById('next').onclick = async () => {
      if (pend.some(p => p.state === 'uploading')) return toast('Wait for photos to finish uploading…');
      if (pend.some(p => p.state === 'failed')) return toast('Some photos failed to upload — tap them to retry.', true);
      if (!document.getElementById('mileage').value) return toast('Enter the odometer reading first.', true);
      if (missing.length && !confirm(`Missing ${missing.length} walk-around photo(s): ${missing.join(', ')}.\n\nContinue anyway?`)) return;
      await save(); location.hash = i.type === 'rental_dropoff' ? `#/insp/${id}/agreement` : `#/insp/${id}/sign`;
    };
  };

  async function save() {
    try { await api('PUT', '/api/inspections/' + id, { mileage: document.getElementById('mileage').value, fuel_level: fuel, notes: document.getElementById('notes').value }); }
    catch (e) { fail(e); }
  }
  function addPending({ label, note, damage, blob, pos }) {
    const item = { tmp: Math.random().toString(36).slice(2), label, note, damage, blob, pos, url: URL.createObjectURL(blob), state: 'uploading' };
    pend.push(item);
    uploadPending(id, item, rerender);
  }
  function damageSheet(blob, existing, pos) {
    const url = existing ? existing.url : URL.createObjectURL(blob);
    let area = existing?.label || (pos ? guessArea(pos.x, pos.y) : '');
    const s = sheet(`<img src="${url}"><div style="font-weight:700;margin:12px 0 2px">Where is the damage?</div>
      <div class="chips">${DAMAGE_AREAS.map(a => `<button type="button" data-a="${esc(a)}" class="${a === area ? 'primary' : ''}">${esc(a)}</button>`).join('')}</div>
      <label>Describe it<textarea id="dnote" placeholder="e.g. 3-inch scratch, cracked windshield on passenger side">${esc(existing?.note || '')}</textarea></label>
      <div class="btn-row"><button id="dcancel">Cancel</button><button class="primary" id="dsave">Save</button></div>`);
    s.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { area = b.dataset.a; s.querySelectorAll('[data-a]').forEach(x => x.classList.toggle('primary', x === b)); });
    s.querySelector('#dcancel').onclick = () => { s.remove(); if (pos) rerender(); };
    s.querySelector('#dsave').onclick = async () => {
      const note = s.querySelector('#dnote').value.trim();
      if (!area) return toast('Pick where the damage is.', true);
      if (!note) return toast('Add a short description.', true);
      s.remove();
      if (existing) { try { await api('PUT', '/api/photos/' + existing.id, { label: area, note }); rerender(); } catch (e) { fail(e); } }
      else addPending({ label: area, note, damage: true, blob, pos });
    };
  }
  function photoSheet(p) {
    const s = sheet(`<img src="${p.url}"><div style="font-weight:700;margin-top:10px">${esc(p.label || 'Photo')}</div>${p.note ? `<div class="muted">${esc(p.note)}</div>` : ''}
      <div class="btn-row" style="margin-top:14px">${p.is_damage ? '<button id="pedit">Edit</button>' : '<button id="pretake">Retake</button>'}<button class="danger" id="pdel">Delete</button></div>
      <button class="big" id="pclose" style="margin-top:8px">Close</button>`);
    s.querySelector('#pclose').onclick = () => s.remove();
    s.querySelector('#pdel').onclick = async () => {
      if (!confirm('Delete this photo?')) return;
      try { await api('DELETE', '/api/photos/' + p.id); s.remove(); rerender(); } catch (e) { fail(e); }
    };
    const edit = s.querySelector('#pedit'); if (edit) edit.onclick = () => { s.remove(); damageSheet(null, p); };
    const retake = s.querySelector('#pretake');
    if (retake) retake.onclick = async () => {
      const blob = await takePhoto(); if (!blob) return;
      s.remove();
      try { await api('DELETE', '/api/photos/' + p.id); i.photos = i.photos.filter(x => x.id !== p.id); } catch (e) { return fail(e); }
      addPending({ label: p.label, blob });
    };
  }
  draw();
}

// ---------- messages ----------
async function renderInbox() {
  header(t('Messages'), '#/');
  const [inbox, people] = await Promise.all([api('GET', '/api/inbox'), api('GET', '/api/people')]);
  const when = s => { const d = new Date(s); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(DCLang.locale, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(DCLang.locale, { month: 'short', day: 'numeric' }); };
  $app.innerHTML = `
    <label style="margin-top:4px">${t('Start a conversation with')}<select id="newdm"><option value="">${t('Choose a person…')}</option>${people.map(p => `<option value="${p.thread_key}">${esc(p.name)} (${esc(p.role)})</option>`).join('')}</select></label>
    <h2>${t('Conversations')}</h2>
    ${inbox.threads.map(t => `<a class="card" href="#/chat/${t.key}">
      <div class="top"><div class="name" style="font-size:16px">${t.kind === 'job' ? '📋 ' : ''}${esc(t.title)}</div>${t.unread ? `<span class="count">${t.unread}</span>` : `<span class="muted" style="font-size:12.5px">${when(t.last.created_at)}</span>`}</div>
      <div class="sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${t.unread ? 'color:var(--text);font-weight:600' : ''}">${t.last.sender_id === ME.id ? window.t('You') : esc(t.last.sender_name)}: ${esc(t.last.body)}</div></a>`).join('')
      || `<div class="card muted">${t('No messages yet. Job conversations also start from each job\'s screen.')}</div>`}`;
  document.getElementById('newdm').onchange = e => { if (e.target.value) location.hash = '#/chat/' + e.target.value; };
}

async function renderChat(key) {
  header(t('Messages'), key.startsWith('job:') ? '#/job/' + key.slice(4) : '#/inbox');
  document.body.classList.add('chatting');
  $app.innerHTML = `<div class="chat-screen"><div class="who" id="who"></div><div id="chat" style="flex:1;display:flex;min-height:0"></div></div>`;
  await DCChat.mount(document.getElementById('chat'), {
    key, meId: ME.id, onError: m => toast(m, true),
    placeholder: t(key.startsWith('job:') ? 'Message the office…' : 'Type a message…'),
    emptyText: t(key.startsWith('job:') ? 'Questions about this job? Message the office here — it stays saved with the job.' : 'Say hello 👋'),
    onLoad: t => { $title.textContent = t.title; document.getElementById('who').textContent = t.subtitle; setTimeout(refreshUnread, 300); },
  });
}

// ---------- signatures ----------
class SigPad {
  constructor(wrap) {
    this.canvas = wrap.querySelector('canvas'); this.ink = false;
    const r = this.canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = r.width * dpr; this.canvas.height = r.height * dpr;
    this.ctx = this.canvas.getContext('2d'); this.ctx.scale(dpr, dpr);
    Object.assign(this.ctx, { lineWidth: 2.6, lineCap: 'round', lineJoin: 'round', strokeStyle: '#0b1a2b' });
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

async function renderSign(id) {
  const { inspection: i, job, needs_authorization: needAuth } = await api('GET', '/api/inspections/' + id);
  if (i.status === 'signed') { location.hash = '#/job/' + job.id; return; }
  const def = META.inspectionTypes[i.type];
  const AF = META.authForm;
  const rental = i.type === 'rental_dropoff', a = i.agreement || {}, A = META.agreement;
  if (rental && !INITIALS[id]) { location.hash = `#/insp/${id}/coverage`; toast('Have the renter initial the coverage choices first.'); return; }
  header('Sign-off', rental ? `#/insp/${id}/coverage` : '#/insp/' + id);
  const damage = i.photos.filter(p => p.is_damage);
  let gps = null, gpsMsg = 'Getting location…';
  $app.innerHTML = `
    <div class="card"><div class="name">${esc(def.label)}</div><div class="sub">${esc(i.vehicle_desc)}</div>
      <div class="sub">${i.photos.length} photos · ${i.mileage != null ? Number(i.mileage).toLocaleString() + ' mi' : 'no odometer'} · fuel ${esc(i.fuel_level || '—')}</div></div>
    <div class="card"><div style="font-weight:700;margin-bottom:6px">Existing damage noted (${damage.length})</div>
      ${damage.length ? damage.map(p => `<div style="margin:4px 0">• <b>${esc(p.label)}</b>${p.note ? ' — ' + esc(p.note) : ''}</div>`).join('') : '<div class="muted">None noted.</div>'}</div>
    <p style="margin:14px 4px 6px;font-weight:700">Hand the phone to the ${rental ? 'renter' : 'customer'}</p>
    <div class="statement">${esc(META.signoffText)}${rental ? '<br><br>' + esc(A.SIGN_STATEMENT) : ''}</div>
    <h2>${rental ? "Renter's signature" : 'Customer'}</h2>
    <label>${rental ? "Renter's" : "Customer's"} printed name<input id="signer" value="${esc(rental ? a.renter_name || job.customer_name : job.customer_name)}" autocomplete="off"></label>
    <div class="sig-wrap" id="sig-c"><canvas></canvas><div class="line"></div><div class="x">✕</div><button class="clear" type="button">Clear</button></div>
    <div class="muted" style="font-size:13px;margin:4px 4px 0">Sign above with a finger</div>
    ${rental && a.addl_driver_name ? `<h2>Additional driver — ${esc(a.addl_driver_name)}</h2>
      <div class="sig-wrap" id="sig-a"><canvas></canvas><div class="line"></div><div class="x">✕</div><button class="clear" type="button">Clear</button></div>` : ''}
    ${rental ? `<h2>Insurance billing approval</h2><div class="statement" style="font-weight:700">${esc(A.INSURANCE_AUTH)}</div>
      <div class="sig-wrap" id="sig-i" style="margin-top:8px"><canvas></canvas><div class="line"></div><div class="x">✕</div><button class="clear" type="button">Clear</button></div>
      <div class="muted" style="font-size:13px;margin:4px 4px 0">Renter signs again here</div>` : ''}
    ${needAuth ? `<h2>Repair authorization &amp; direction to pay</h2>
      <div class="statement" style="max-height:230px;overflow-y:auto"><b>Repair authorization.</b> ${esc(AF.authText)}</div>
      <div class="statement" style="margin-top:8px"><b>Direction to pay.</b> ${esc(AF.dtp.text)} ${esc(AF.dtp.payable)}<br><b>${AF.dtp.mailTo.map(esc).join('<br>')}</b>
        <div class="muted" style="font-size:12.5px;margin-top:6px">Tax ID #${esc(AF.dtp.taxId)}</div></div>
      <div style="font-weight:700;margin:12px 4px 6px">Where is the car going to be repaired?</div>
      <div class="chips" id="facility">${Object.entries(AF.facilities).map(([k, f]) => `<button type="button" data-fac="${k}" style="text-align:left;line-height:1.3;border-radius:12px;flex:1;min-width:140px;display:block"><b style="display:block;font-size:15px">${esc(f.label)}</b><span style="display:block;font-size:12.5px;margin-top:2px">${f.lines.slice(1).map(esc).join(', ')}</span></button>`).join('')}</div>
      <div class="sig-wrap" id="sig-auth" style="margin-top:8px"><canvas></canvas><div class="line"></div><div class="x">✕</div><button class="clear" type="button">Clear</button></div>
      <div class="muted" style="font-size:13px;margin:4px 4px 0">Customer signs again here — authorizes the repair and the direction to pay</div>` : ''}
    <h2>Valet — ${esc(ME.name)}</h2>
    <div class="sig-wrap" id="sig-v"><canvas></canvas><div class="line"></div><div class="x">✕</div><button class="clear" type="button">Clear</button></div>
    <div class="muted" id="gps" style="font-size:13px;margin:10px 4px">${gpsMsg}</div>
    <div class="sticky"><div><button class="primary big" id="submit">Sign &amp; submit report</button></div></div>`;
  const padC = new SigPad(document.getElementById('sig-c')), padV = new SigPad(document.getElementById('sig-v'));
  const padA = document.getElementById('sig-a') ? new SigPad(document.getElementById('sig-a')) : null;
  const padI = document.getElementById('sig-i') ? new SigPad(document.getElementById('sig-i')) : null;
  const padAuth = document.getElementById('sig-auth') ? new SigPad(document.getElementById('sig-auth')) : null;
  let facility = null;
  $app.querySelectorAll('[data-fac]').forEach(b => b.onclick = () => { facility = b.dataset.fac; $app.querySelectorAll('[data-fac]').forEach(x => x.classList.toggle('primary', x === b)); });
  const gpsEl = document.getElementById('gps');
  if (navigator.geolocation) navigator.geolocation.getCurrentPosition(
    p => { gps = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }; gpsEl.textContent = `📍 Location captured (±${Math.round(p.coords.accuracy)} m)`; },
    () => { gpsEl.textContent = '📍 Location not available — allow location access for this site to include it on the report.'; },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  else gpsEl.textContent = 'Location not supported on this phone.';

  document.getElementById('submit').onclick = async e => {
    const signer = document.getElementById('signer').value.trim();
    if (!signer) return toast("Enter the customer's name.", true);
    if (!padC.ink) return toast('The customer needs to sign.', true);
    if (padA && !padA.ink) return toast('The additional driver needs to sign.', true);
    if (padI && !padI.ink) return toast('The renter needs to sign the insurance billing approval.', true);
    if (padAuth && !facility) return toast('Pick the shop the car is going to — Addison or Phoenix.', true);
    if (padAuth && !padAuth.ink) return toast('The customer needs to sign the repair authorization & direction to pay.', true);
    if (!padV.ink) return toast('You need to sign as the valet.', true);
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Creating report…';
    try {
      const body = { customer_signer: signer, customer_sig: padC.data(), valet_sig: padV.data(), gps };
      if (padAuth) Object.assign(body, { authorization_sig: padAuth.data(), facility });
      if (rental) Object.assign(body, { initials: INITIALS[id], auth_sig: padI.data(), addl_sig: padA ? padA.data() : null });
      const r = await api('POST', `/api/inspections/${id}/sign`, body);
      delete INITIALS[id];
      header('Report signed', null);
      $app.innerHTML = `<div class="done-mark">✓</div><div style="text-align:center;font-size:20px;font-weight:800">${esc(def.label)} signed</div>
        <p class="muted" style="text-align:center;padding:0 10px">${esc(r.message)}</p>
        <a class="btn big" href="/api/inspections/${id}/pdf" target="_blank" style="margin-bottom:10px">View PDF</a>
        <a class="btn primary big" href="#/job/${job.id}">Back to job</a>`;
    } catch (err) { btn.disabled = false; btn.textContent = 'Sign & submit report'; fail(err); }
  };
}

// ---------- damage diagram ----------
function diagramSvg(marks, prior) {
  const D = META.carDiagram;
  const lbl = l => l.rotate ? `<text x="${l.x}" y="${l.y}" transform="rotate(${l.rotate} ${l.x} ${l.y})" text-anchor="middle" class="dlabel">${l.text}</text>`
    : `<text x="${l.x}" y="${l.y + 4}" text-anchor="middle" class="dlabel">${l.text}</text>`;
  const dot = (m, cls) => `<g class="mark ${cls}"><circle cx="${m.x}" cy="${m.y}" r="11"/><text x="${m.x}" y="${m.y + 4}" text-anchor="middle">${esc(m.n)}</text></g>`;
  return `<svg class="car" viewBox="-34 -22 268 448" xmlns="http://www.w3.org/2000/svg">
    <rect x="-34" y="-22" width="268" height="448" fill="transparent"/>
    ${D.paths.map(d => `<path d="${d}"/>`).join('')}${D.labels.map(lbl).join('')}
    ${prior.map(m => dot(m, 'prior')).join('')}${marks.map(m => dot(m, '')).join('')}</svg>`;
}
// Best guess at which panel was tapped, to preselect the damage location
function guessArea(x, y) {
  const left = x < 100, side = left ? 'Driver' : 'Passenger';
  if ((x < 30 || x > 170) && ((y > 74 && y < 130) || (y > 270 && y < 326))) return 'Wheel / tire';
  if ((x < 32 || x > 168) && y > 114 && y < 142) return 'Mirror';
  if (y < 40) return 'Front bumper';
  if (y > 368) return 'Rear bumper';
  if (x < 44 || x > 156) {
    if (y < 160) return `${side} fender`;
    if (y > 254) return `${side} quarter panel`;
    return `${side} ${y < 208 ? 'front' : 'rear'} door`;
  }
  if (y < 112) return 'Hood';
  if (y < 162) return 'Windshield';
  if (y < 258) return 'Roof';
  if (y < 308) return 'Rear window';
  return 'Trunk / tailgate';
}

// ---------- rental agreement (rental drop-off only) ----------
const INITIALS = {}; // inspectionId -> renter's initials (PNG data URL), kept only until signed
const addDaysLocal = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T17:00`; };
const yearsOld = dob => { const b = new Date(dob + 'T12:00'), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--; return a; };

async function renderAgreement(id) {
  const { inspection: i, job } = await api('GET', '/api/inspections/' + id);
  if (i.status === 'signed') { location.hash = '#/job/' + job.id; return; }
  header('Rental agreement', '#/insp/' + id);
  const a = { ...(i.agreement || {}) }, A = META.agreement;
  // The renter is usually the customer: fill in what the job already has (the valet can still change it)
  const fromJob = { renter_name: job.customer_name, phone: job.customer_phone, address: job.address, city: job.city, state: job.st, zip: job.zip, ins_company: job.insurance, ins_policy: job.policy_no };
  let prefilled = false;
  for (const [k, v] of Object.entries(fromJob)) if (!a[k] && v) { a[k] = v; prefilled = true; }
  const f = (k, label, attrs = '') => `<label>${label}<input name="${k}" value="${esc(a[k] ?? '')}" ${attrs}></label>`;
  $app.innerHTML = `
    <div class="card" style="border-top:4px solid var(--gold)"><div class="name">RA-${esc(job.number)} · Claim # ${esc(job.claim_number || '—')}</div>
      <div class="sub">${esc(i.vehicle_desc)}</div></div>
    <div class="hint" style="font-weight:800;text-align:center">${esc(A.AGE_NOTICE)}</div>
    <form id="af">
      <h2>Renter</h2>
      ${prefilled ? '<div class="muted" style="font-size:13px;margin:-4px 4px 8px">Filled in from the customer\'s job — check it with the renter.</div>' : ''}
      <div class="card">
        ${f('renter_name', 'Renter (print) *', 'autocomplete="off"')}
        ${f('phone', 'Phone *', 'type="tel"')}
        ${f('address', 'Home address *')}
        <div class="btn-row" style="gap:8px">${f('city', 'City *')}<div style="flex:0 0 70px">${f('state', 'State *', 'maxlength="2" autocapitalize="characters"')}</div><div style="flex:0 0 100px">${f('zip', 'Zip *', 'inputmode="numeric"')}</div></div>
        <label>Social Security # *
          ${a.has_ssn ? `<div class="ssn-on-file" id="ssn-on">On file: ***-**-${esc(a.ssn_last4)} <button type="button" id="ssn-change" style="padding:6px 10px;margin-left:6px">Change</button></div>` : ''}
          <input name="ssn" id="ssn" inputmode="numeric" autocomplete="off" placeholder="123-45-6789" maxlength="11" class="${a.has_ssn ? 'hidden' : ''}" style="-webkit-text-security:disc"></label>
        <div class="muted" style="font-size:12.5px;margin:-6px 0 12px">Encrypted when saved. Only the last 4 digits are shown afterward.</div>
      </div>
      <h2>Driver's license</h2>
      <div class="card">
        ${f('dl_number', "Driver's license # *", 'autocapitalize="characters"')}
        <div class="btn-row" style="gap:8px"><div style="flex:0 0 80px">${f('dl_state', 'State *', 'maxlength="2" autocapitalize="characters"')}</div>${f('dl_exp', 'Expires *', 'type="date"')}</div>
        ${f('dob', 'Date of birth *', 'type="date"')}
        <div id="age-warn"></div>
      </div>
      <h2>Renter's auto insurance</h2>
      <div class="card">
        ${f('ins_company', 'Insurance company')}${f('ins_policy', 'Policy #')}
      </div>
      <h2>Rental period</h2>
      <div class="card">
        <label style="margin-bottom:8px">Date/time due in *<input name="due_in" type="datetime-local" value="${esc(a.due_in || '')}"></label>
        <div class="btn-row" style="gap:6px">${[3, 7, 14].map(n => `<button type="button" data-due="${n}" style="padding:9px 0">+${n} days</button>`).join('')}</div>
        <div class="muted" style="font-size:12.5px;margin-top:8px">Odometer out (${i.mileage != null ? Number(i.mileage).toLocaleString() : '—'}) and fuel out (${esc(i.fuel_level || '—')}) come from the walk-around.</div>
      </div>
    </form>
    <div class="sticky"><div><button class="primary big" id="next">Continue to coverage choices ›</button></div></div>`;
  const form = document.getElementById('af');
  const ssn = document.getElementById('ssn');
  const ch = document.getElementById('ssn-change');
  if (ch) ch.onclick = () => { document.getElementById('ssn-on').remove(); ssn.classList.remove('hidden'); ssn.focus(); };
  ssn.oninput = () => { const d = ssn.value.replace(/\D/g, '').slice(0, 9); ssn.value = d.length > 5 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : d.length > 3 ? `${d.slice(0, 3)}-${d.slice(3)}` : d; };
  $app.querySelectorAll('[data-due]').forEach(b => b.onclick = () => { form.due_in.value = addDaysLocal(Number(b.dataset.due)); });
  const checkAge = () => {
    const w = document.getElementById('age-warn'); const msgs = [];
    if (form.dob.value && yearsOld(form.dob.value) < A.MIN_AGE) msgs.push(`Renter is ${yearsOld(form.dob.value)} — ${A.AGE_NOTICE.toLowerCase()}. Do not hand over the car.`);
    if (form.dl_exp.value && form.dl_exp.value < META.today) msgs.push("This driver's license is expired.");
    w.innerHTML = msgs.map(m => `<div class="hint" style="background:var(--red-bg);color:var(--red);font-weight:700">${esc(m)}</div>`).join('');
  };
  form.dob.onchange = checkAge; form.dl_exp.onchange = checkAge; checkAge();
  document.getElementById('next').onclick = async e => {
    const data = Object.fromEntries(new FormData(form));
    if (ssn.classList.contains('hidden')) delete data.ssn;
    else if (data.ssn.replace(/\D/g, '').length !== 9) return toast('Enter the full 9-digit Social Security number.', true);
    const req = { renter_name: "renter's name", phone: 'phone', address: 'address', city: 'city', state: 'state', zip: 'zip', dl_number: "driver's license #", dl_state: 'license state', dl_exp: 'license expiration', dob: 'date of birth', due_in: 'date/time due in' };
    const miss = Object.entries(req).filter(([k]) => !String(data[k] || '').trim()).map(([, l]) => l);
    if (miss.length) return toast('Still needed: ' + miss.join(', '), true);
    if (yearsOld(data.dob) < A.MIN_AGE) return toast(A.AGE_NOTICE, true);
    if (data.dl_exp < META.today) return toast("The driver's license is expired.", true);
    const btn = e.currentTarget; btn.disabled = true;
    try { await api('PUT', `/api/inspections/${id}/agreement`, data); location.hash = `#/insp/${id}/coverage`; }
    catch (err) { btn.disabled = false; fail(err); }
  };
}

async function renderCoverage(id) {
  const { inspection: i, job } = await api('GET', '/api/inspections/' + id);
  if (i.status === 'signed') { location.hash = '#/job/' + job.id; return; }
  header('Coverage choices', `#/insp/${id}/agreement`);
  const a = i.agreement || {}, A = META.agreement;
  // PAI, PEC and SLI start out DECLINED (the renter can change them); CDW is the renter's choice
  const choice = {}; A.COVERAGES.forEach(c => { choice[c.key] = a[c.key] || ((A.DEFAULT_DECLINED || []).includes(c.key) ? 'declined' : null); });
  let fuelAck = !!a.fuel_ack;
  const fuel = i.fuel_level || a.fuel_out || null, FL = A.FUEL_LEVELS, fi = FL.indexOf(fuel);
  $app.innerHTML = `
    <p style="margin:6px 4px 10px;font-weight:700">Hand the phone to the renter</p>
    <details class="card terms"><summary><b>Rental agreement terms</b> — tap to read</summary>
      ${A.TERMS.map(t => `<p><b>${esc(t.heading)}</b> ${esc(t.text)}${t.bold ? ' <b>' + esc(t.bold) + '</b>' : ''}</p>`).join('')}</details>
    <h2>Your initials</h2>
    <div class="sig-wrap initials" id="ini"><canvas></canvas><button class="clear" type="button">Clear</button></div>
    <div class="muted" style="font-size:13px;margin:4px 4px 0">Write your initials once — they're applied to each choice you make below.</div>
    ${A.COVERAGES.map(c => `<div class="card cov" data-cov="${c.key}">
      <div style="font-weight:800;margin-bottom:4px">${esc(c.name)}</div>
      ${c.intro ? `<div class="muted" style="font-size:13.5px;margin-bottom:8px">${esc(c.intro)}</div>` : ''}
      <div class="btn-row"><button type="button" data-v="accepted">Accept</button><button type="button" data-v="declined">Decline</button></div>
      <div class="cov-stmt"></div></div>`).join('')}
    <div class="card cov" id="fuelcard">
      <div style="font-weight:800;margin-bottom:6px">Fuel</div>
      ${fuel ? `<div class="fuel-gauge">${FL.map((l, k) => `<span class="${k <= fi ? 'on' : ''} ${k === fi ? 'at' : ''}">${l}</span>`).join('')}</div>
        <div style="font-weight:700;margin:6px 0 8px">Going out with ${fuel === 'F' ? 'a full tank' : fuel === 'E' ? 'an empty tank' : fuel + ' tank'}</div>`
      : '<div class="hint" style="background:var(--red-bg);color:var(--red)">No fuel level yet — go back to the walk-around and set the fuel gauge.</div>'}
      <div class="statement" style="font-size:14px">${esc(A.FUEL_TEXT || '')}</div>
      <button type="button" class="big" id="fuelok" style="margin-top:10px" ${fuel ? '' : 'disabled'}></button>
    </div>
    <div class="sticky"><div><button class="primary big" id="next">Continue to signatures ›</button></div></div>`;
  const pad = new SigPad(document.getElementById('ini'));
  const draw = () => A.COVERAGES.forEach(c => {
    const el = $app.querySelector(`[data-cov="${c.key}"]`), v = choice[c.key];
    el.querySelectorAll('[data-v]').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    el.classList.toggle('chosen', !!v);
    el.querySelector('.cov-stmt').innerHTML = v ? `<div class="statement" style="margin-top:10px;font-size:14px">${INITIALS[id] || pad.ink ? '<b>Initialed:</b> ' : ''}${esc(v === 'accepted' ? c.accept : c.decline)}</div>` : '';
  });
  $app.querySelectorAll('[data-cov] [data-v]').forEach(b => b.onclick = async () => {
    if (!pad.ink) { toast('Write your initials in the box first.', true); document.getElementById('ini').scrollIntoView({ block: 'center' }); return; }
    const key = b.closest('[data-cov]').dataset.cov;
    choice[key] = b.dataset.v; draw();
    try { await api('PUT', `/api/inspections/${id}/agreement`, { [key]: b.dataset.v }); } catch (e) { fail(e); }
  });
  draw();
  const fuelBtn = document.getElementById('fuelok');
  const drawFuel = () => { fuelBtn.textContent = fuelAck ? '✓ Initialed — I\'ll return it with the same fuel' : '✍️ Initial: I agree to the fuel policy'; fuelBtn.classList.toggle('on', fuelAck); document.getElementById('fuelcard').classList.toggle('chosen', fuelAck); };
  fuelBtn.onclick = () => {
    if (!pad.ink) { toast('Write your initials in the box first.', true); document.getElementById('ini').scrollIntoView({ block: 'center' }); return; }
    fuelAck = !fuelAck; drawFuel();
  };
  drawFuel();
  document.getElementById('next').onclick = async e => {
    if (!pad.ink) return toast('The renter needs to write their initials.', true);
    const missing = A.COVERAGES.filter(c => !choice[c.key]).map(c => c.name.match(/\((\w+)\)/)[1]);
    if (missing.length) return toast('Accept or decline: ' + missing.join(', '), true);
    if (!fuel) return toast('Set the fuel level on the walk-around first.', true);
    if (!fuelAck) { document.getElementById('fuelcard').scrollIntoView({ block: 'center' }); return toast('The renter needs to initial the fuel policy.', true); }
    const btn = e.currentTarget; btn.disabled = true;
    try { await api('PUT', `/api/inspections/${id}/agreement`, { ...Object.fromEntries(A.COVERAGES.map(c => [c.key, choice[c.key]])), fuel_ack: true }); }
    catch (err) { btn.disabled = false; return fail(err); }
    INITIALS[id] = pad.data();
    location.hash = `#/insp/${id}/sign`;
  };
}

// ---------- start ----------
async function start(justLoggedIn) {
  try {
    const me = await (await fetch('/api/me')).json();
    if (me.user) { const hl = document.getElementById('hlogo'); if (hl) hl.src = '/api/brand/logo'; } // the company's own logo
    ME = me.user;
    if (!ME) return renderLogin();
    // Language: picked on the login screen just now → save it to this login; otherwise use what the login has saved
    if (justLoggedIn && DCLang.es() && me.prefs?.lang !== 'es') { await api('PUT', '/api/me/prefs', { lang: 'es' }).catch(() => {}); me.prefs = { ...me.prefs, lang: 'es' }; }
    const was = DCLang.lang; DCLang.init(me.prefs);
    if (DCLang.lang !== was) { location.reload(); return; }
    if (ME.role === 'rep') { location.href = '/canvass'; return; }
    META = null; startLive(); route(); DCPush.refresh();
  } catch { $app.innerHTML = `<p class="pad">${t('Could not reach the server. Check your connection and refresh.')}</p>`; }
}
start();
