// Pickup calendar — salespeople schedule customer-car pickups for the valets; each pickup is a job.
// Uses helpers from app.js (api, esc, toast, fail, ME, META, fmtTime) and integrations.js (modal).

const CAL = { view: window.innerWidth < 760 ? 'day' : 'week', anchor: null, valet: '', data: [], opts: null };
const VALET_COLORS = ['#4d60a5', '#1f7a3f', '#c27c0e', '#8e44ad', '#c0392b', '#138d75', '#d35400', '#2c3e50', '#a93273', '#2874a6'];
const CAL_START = 7, CAL_END = 20, HOUR_PX = 54; // 7 AM – 8 PM

const isoAdd = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dow = d => new Date(d + 'T12:00:00Z').getUTCDay();
const weekStart = d => isoAdd(d, -dow(d));
const monthStart = d => d.slice(0, 8) + '01';
const dayLabel = (d, opts) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
const toMin = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const shortClock = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'a' : 'p'}`; };
const whenLabel = e => e.pickup_window || (e.scheduled_time ? fmtTime(e.scheduled_time) : 'No time set');
const custName = e => [e.first_name, e.last_name].filter(Boolean).join(' ') || e.customer_name;
function valetColor(id) {
  if (!id) return '#8a94a6';
  const i = (CAL.opts?.valets || []).findIndex(v => v.id === id);
  return VALET_COLORS[(i < 0 ? id : i) % VALET_COLORS.length];
}
// Parse "8:00 AM - 10:00 AM" the same way the server does (for placing blocks and matching clicks to a window)
function parseWin(label) {
  const t = [...String(label || '').matchAll(/(\d{1,2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?/g)].slice(0, 2);
  if (!t.length) return null;
  const mer = t.map(m => m[3] && m[3].toLowerCase());
  const to = (m, ap) => { let h = +m[1]; const mm = +(m[2] || 0); if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0; return h * 60 + mm; };
  const s = to(t[0], mer[0] || mer[1]); let e = t[1] ? to(t[1], mer[1] || mer[0]) : s + 120;
  if (e <= s && !mer[1] && t[1]) e = to(t[1], 'p');
  if (e <= s) e = s + 120;
  return { s, e };
}
function range() {
  const a = CAL.anchor;
  if (CAL.view === 'day') return [a, a];
  if (CAL.view === 'week') return [weekStart(a), isoAdd(weekStart(a), 6)];
  const first = weekStart(monthStart(a));
  return [first, isoAdd(first, 41)];
}

async function renderCalendar() {
  if (!CAL.anchor) CAL.anchor = META.today;
  const [from, to] = range();
  [CAL.data, CAL.opts] = await Promise.all([api('GET', `/api/calendar?from=${from}&to=${to}`), api('GET', '/api/schedule/options')]);
  const ev = CAL.data.filter(e => !CAL.valet || (CAL.valet === 'none' ? !e.valet_id : String(e.valet_id || '') === CAL.valet));
  const title = CAL.view === 'month' ? dayLabel(CAL.anchor, { month: 'long', year: 'numeric' })
    : CAL.view === 'day' ? dayLabel(CAL.anchor, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : `${dayLabel(from, { month: 'short', day: 'numeric' })} – ${from.slice(5, 7) === to.slice(5, 7) ? Number(to.slice(8)) : dayLabel(to, { month: 'short', day: 'numeric' })}, ${to.slice(0, 4)}`;
  const unassigned = CAL.data.filter(e => !e.valet_id && e.scheduled_date >= META.today).length;
  $app.innerHTML = `
  <div class="page-head" style="margin-bottom:12px"><div><h1>Pickup calendar</h1>
    <div class="sub">Schedule customer-car pickups for the valets. Each pickup becomes a job on the Customers sheet, and the valet's phone is notified.</div></div>
    <div class="actions"><button class="primary big-btn" id="sched">＋ Schedule pickup</button></div></div>
  <div class="cal-bar">
    <div class="cal-nav"><button id="ctoday">Today</button><button id="cprev" aria-label="Previous">‹</button><button id="cnext" aria-label="Next">›</button>
      <b class="cal-title">${esc(title)}</b></div>
    <div class="cal-tools">
      <select id="cvalet" style="width:auto;margin:0"><option value="">All valets</option>${CAL.opts.valets.map(v => `<option value="${v.id}" ${CAL.valet === String(v.id) ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}<option value="none" ${CAL.valet === 'none' ? 'selected' : ''}>No valet yet</option></select>
      <div class="seg" id="cview">${[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) => `<button data-v="${k}" class="${CAL.view === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
  </div>
  <div class="cal-legend">${CAL.opts.valets.map(v => `<span><i style="background:${valetColor(v.id)}"></i>${esc(v.name)}</span>`).join('')}<span><i class="unas"></i>No valet yet</span>
    ${unassigned ? `<span class="cal-warn">⚠ ${unassigned} upcoming pickup${unassigned === 1 ? '' : 's'} on screen without a valet</span>` : ''}</div>
  <div id="calbody" class="card cal-card">${CAL.view === 'month' ? monthHtml(ev, from) : timeGridHtml(ev, from, CAL.view === 'day' ? 1 : 7)}</div>`;

  const move = n => { CAL.anchor = CAL.view === 'month' ? isoAdd(monthStart(CAL.anchor), n > 0 ? 32 : -1).slice(0, 8) + '01' : isoAdd(CAL.anchor, n * (CAL.view === 'day' ? 1 : 7)); renderCalendar().catch(fail); };
  document.getElementById('cprev').onclick = () => move(-1);
  document.getElementById('cnext').onclick = () => move(1);
  document.getElementById('ctoday').onclick = () => { CAL.anchor = META.today; renderCalendar().catch(fail); };
  document.getElementById('cvalet').onchange = e => { CAL.valet = e.target.value; renderCalendar().catch(fail); };
  document.querySelectorAll('#cview button').forEach(b => b.onclick = () => { CAL.view = b.dataset.v; renderCalendar().catch(fail); });
  document.getElementById('sched').onclick = () => scheduleForm({ date: CAL.anchor < META.today ? META.today : CAL.anchor });

  const body = document.getElementById('calbody');
  body.querySelectorAll('[data-ev]').forEach(el => el.onclick = e => { e.stopPropagation(); showPickup(Number(el.dataset.ev)); });
  body.querySelectorAll('[data-day-col]').forEach(col => col.onclick = e => {
    const y = e.clientY - col.getBoundingClientRect().top, min = CAL_START * 60 + Math.floor(y / HOUR_PX * 2) * 30;
    const w = CAL.opts.windows.find(x => { const p = parseWin(x); return p && min >= p.s && min < p.e; });
    scheduleForm({ date: col.dataset.dayCol, window: w });
  });
  body.querySelectorAll('[data-day-cell]').forEach(c => c.onclick = () => scheduleForm({ date: c.dataset.dayCell }));
  body.querySelectorAll('[data-more]').forEach(m => m.onclick = e => { e.stopPropagation(); CAL.view = 'day'; CAL.anchor = m.dataset.more; renderCalendar().catch(fail); });
  body.querySelectorAll('[data-goday]').forEach(m => m.onclick = e => { e.stopPropagation(); CAL.view = 'day'; CAL.anchor = m.dataset.goday; renderCalendar().catch(fail); });
  const scroller = body.querySelector('.tg-scroll');
  if (scroller) scroller.scrollTop = 0;

  if (!CAL.live) { // refresh when anyone schedules or changes a job
    CAL.live = true; let t;
    DCChat.on(e => { if (e.type === 'job' && document.getElementById('calbody')) { clearTimeout(t); t = setTimeout(() => !document.querySelector('.modal-bg') && renderCalendar().catch(() => {}), 600); } });
  }
}

const hm = min => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
const spanLabel = e => { const w = e.pickup_window && parseWin(e.pickup_window); return w ? `${shortClock(hm(w.s))}–${shortClock(hm(w.e))}` : shortClock(e.scheduled_time); };
const startLabel = e => { const w = e.pickup_window && parseWin(e.pickup_window); return w ? shortClock(hm(w.s)) : shortClock(e.scheduled_time); };
function evBlock(e, style = '') {
  const c = valetColor(e.valet_id), done = !!e.picked_up_at;
  return `<div class="cal-ev ${e.valet_id ? '' : 'unas'} ${done ? 'done' : ''}" data-ev="${e.id}" style="--c:${c};${style}" title="${esc(`${whenLabel(e)} · ${custName(e)} · ${e.valet_name || 'No valet'}`)}">
    <div class="t">${done ? '✓ ' : ''}${esc(spanLabel(e))} · #${esc(e.job_no || '')}</div>
    <div class="n">${esc(custName(e))}</div>
    <div class="s">${esc(e.valet_name || 'No valet yet')}${e.city ? ' · ' + esc(e.city) : ''}</div></div>`;
}
function timeGridHtml(ev, from, days) {
  const dates = Array.from({ length: days }, (_, i) => isoAdd(from, i));
  const hours = Array.from({ length: CAL_END - CAL_START }, (_, i) => CAL_START + i);
  const head = dates.map(d => {
    const n = ev.filter(e => e.scheduled_date === d).length;
    return `<div class="tg-dh ${d === META.today ? 'today' : ''}" ${days > 1 ? `data-goday="${d}"` : ''}><span>${dayLabel(d, { weekday: 'short' })}</span> <b>${dayLabel(d, { month: 'numeric', day: 'numeric' })}</b>${n ? `<em>${n}</em>` : ''}</div>`;
  }).join('');
  const cols = dates.map(d => {
    const list = ev.filter(e => e.scheduled_date === d);
    const timed = [], untimed = [];
    for (const e of list) {
      const w = e.pickup_window ? parseWin(e.pickup_window) : null;
      const s = w ? w.s : toMin(e.scheduled_time), en = w ? w.e : (toMin(e.scheduled_end) || (s != null ? s + 60 : null));
      (s == null ? untimed : timed).push({ e, s: Math.max(s ?? 0, CAL_START * 60), en: Math.min(Math.max(en ?? 0, (s ?? 0) + 30), CAL_END * 60) });
    }
    // side-by-side layout for overlapping pickups
    timed.sort((a, b) => a.s - b.s || b.en - a.en);
    let cluster = [], clusterEnd = -1;
    const flush = () => { const n = Math.max(...cluster.map(x => x.lane)) + 1; cluster.forEach(x => x.n = n); cluster = []; };
    for (const x of timed) {
      if (x.s >= clusterEnd && cluster.length) flush();
      const used = new Set(cluster.filter(y => y.en > x.s).map(y => y.lane));
      x.lane = 0; while (used.has(x.lane)) x.lane++;
      cluster.push(x); clusterEnd = Math.max(clusterEnd, x.en);
    }
    if (cluster.length) flush();
    const blocks = timed.map(x => evBlock(x.e, `top:${(x.s - CAL_START * 60) / 60 * HOUR_PX}px;height:${Math.max(26, (x.en - x.s) / 60 * HOUR_PX - 3)}px;left:calc(${x.lane / x.n * 100}% + 2px);width:calc(${100 / x.n}% - 4px)`)).join('');
    const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
    const nowLine = d === META.today && nowMin > CAL_START * 60 && nowMin < CAL_END * 60 ? `<div class="tg-now" style="top:${(nowMin - CAL_START * 60) / 60 * HOUR_PX}px"></div>` : '';
    return { untimed: untimed.map(x => evBlock(x.e)).join(''), col: `<div class="tg-col ${d === META.today ? 'today' : ''} ${d < META.today ? 'past' : ''}" data-day-col="${d}" title="Click to schedule a pickup">${hours.map(() => '<div class="tg-slot"></div>').join('')}${blocks}${nowLine}</div>` };
  });
  const anyUntimed = cols.some(c => c.untimed);
  return `<div class="tg" style="--days:${days}">
    <div class="tg-head"><div class="tg-gut"></div>${head}</div>
    ${anyUntimed ? `<div class="tg-allday"><div class="tg-gut">No time</div>${cols.map(c => `<div>${c.untimed}</div>`).join('')}</div>` : ''}
    <div class="tg-scroll"><div class="tg-body"><div class="tg-gut">${hours.map(h => `<div class="tg-hr">${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}</div>`).join('')}</div>${cols.map(c => c.col).join('')}</div></div>
  </div>`;
}
function monthHtml(ev, from) {
  const month = CAL.anchor.slice(0, 7);
  const cells = Array.from({ length: 42 }, (_, i) => isoAdd(from, i));
  const sorted = [...ev].sort((a, b) => (a.pickup_window ? parseWin(a.pickup_window)?.s : toMin(a.scheduled_time) ?? 9999) - (b.pickup_window ? parseWin(b.pickup_window)?.s : toMin(b.scheduled_time) ?? 9999));
  return `<div class="mo"><div class="mo-head">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div>${d}</div>`).join('')}</div>
    <div class="mo-grid">${cells.map(d => {
      const list = sorted.filter(e => e.scheduled_date === d), shown = list.slice(0, 4);
      return `<div class="mo-cell ${d.slice(0, 7) !== month ? 'other' : ''} ${d === META.today ? 'today' : ''} ${d < META.today ? 'past' : ''}" data-day-cell="${d}" title="Click to schedule a pickup">
        <div class="mo-d" data-goday="${d}">${Number(d.slice(8))}</div>
        ${shown.map(e => `<div class="mo-ev ${e.valet_id ? '' : 'unas'} ${e.picked_up_at ? 'done' : ''}" data-ev="${e.id}" style="--c:${valetColor(e.valet_id)}">${esc(startLabel(e))} ${esc(e.last_name || custName(e))}</div>`).join('')}
        ${list.length > 4 ? `<div class="mo-more" data-more="${d}">+${list.length - 4} more</div>` : ''}</div>`;
    }).join('')}</div></div>`;
}

// ---------- one pickup ----------
function showPickup(id) {
  const e = CAL.data.find(x => x.id === id);
  if (!e) return;
  const addr = [e.address, e.city, [e.st, e.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const row = (k, v) => v ? `<tr><th>${k}</th><td>${v}</td></tr>` : '';
  const m = modal(`<h2 style="margin-bottom:4px">Pickup · Job ${esc(e.job_no || '')}</h2>
    <div class="muted" style="margin-bottom:12px">${esc(dayLabel(e.scheduled_date, { weekday: 'long', month: 'long', day: 'numeric' }))}, ${esc(whenLabel(e))}${e.picked_up_at ? ' · <b style="color:var(--green)">✓ Picked up</b>' : ''}</div>
    <table class="kv">
      ${row('Customer', `<b>${esc(custName(e))}</b>`)}
      ${row('Phone', e.customer_phone ? `<a href="tel:${esc(e.customer_phone)}">${esc(e.customer_phone)}</a>` : '')}
      ${row('Address', addr ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}" target="_blank">${esc(addr)}</a>` : '')}
      ${row('Vehicle', esc([e.vehicle, e.cust_plate].filter(Boolean).join(' · ')))}
      ${row('Valet', e.valet_name ? `<span class="dot" style="background:${valetColor(e.valet_id)}"></span>${esc(e.valet_name)}` : '<span style="color:var(--amber)">⚠ No valet assigned yet</span>')}
      ${row('Rental car', esc(e.rental_unit || ''))}
      ${row('Insurance', esc([e.insurance, e.claim_number && 'Claim ' + e.claim_number].filter(Boolean).join(' · ')))}
      ${row('Sales person', esc(e.salesperson || ''))}
      ${row('Notes', e.notes ? esc(e.notes).replace(/\n/g, '<br>') : '')}
      ${row('Scheduled by', esc(e.scheduled_by || ''))}
    </table>
    <div class="actions" style="margin-top:16px;flex-wrap:wrap">
      <button class="primary" id="pe-edit">Edit / reschedule</button>
      <a class="btn" href="#/jobs/${e.id}">Open job</a>
      <a class="btn" href="#/messages/job:${e.id}">💬 Job chat</a>
      ${e.picked_up_at ? '' : '<button class="danger" id="pe-cancel" style="margin-left:auto">Cancel pickup</button>'}
    </div>`);
  m.el.querySelectorAll('a').forEach(a => a.addEventListener('click', () => m.close()));
  m.el.querySelector('#pe-edit').onclick = () => { m.close(); scheduleForm({ id }); };
  m.el.querySelector('#pe-cancel')?.addEventListener('click', async () => {
    if (!confirm(`Cancel the pickup for ${custName(e)} (job ${e.job_no})? The job is kept but marked Canceled${e.valet_id ? ', and ' + e.valet_name + ' is notified' : ''}.`)) return;
    try { await api('PUT', '/api/jobs/' + id, { status: 'canceled' }); toast('Pickup canceled'); m.close(); renderCalendar().catch(fail); } catch (err) { fail(err); }
  });
}

// ---------- Schedule pickup form (creates or edits the job) ----------
async function scheduleForm({ id, date, window: win } = {}) {
  const o = CAL.opts || await api('GET', '/api/schedule/options');
  const j = id ? await api('GET', '/api/jobs/' + id) : {
    scheduled_date: date || META.today, pickup_window: win || '', st: '', job_no: '',
    salesperson: o.salespeople.find(n => n.toLowerCase() === ME.name.toLowerCase()) || '',
  };
  const v = k => esc(j[k] ?? '');
  const f = (name, label, attrs = '') => `<div><label>${label}<input name="${name}" value="${v(name)}" ${attrs}></label></div>`;
  const windows = [...o.windows]; if (j.pickup_window && !windows.includes(j.pickup_window)) windows.unshift(j.pickup_window);
  const fleet = [...o.fleet].sort((a, b) => (a.stage === 'detailed' ? 0 : 1) - (b.stage === 'detailed' ? 0 : 1));
  const m = modal(`<h2>${id ? `Edit pickup · Job ${esc(j.job_no || j.number)}` : 'Schedule pickup'}</h2>
  <form id="sf" autocomplete="off">
    <fieldset><legend>Pickup</legend>
      <div class="row">
        <div style="max-width:150px"><label>Job number<input name="job_no" value="${id ? v('job_no') : esc(o.job_no)}" ${id ? 'required' : ''}></label>
          <div class="help">${id ? '' : o.last_job_no ? `Next after ${esc(o.last_job_no)}` : 'First job number'}</div></div>
        <div><label>Pickup date *<input type="date" name="scheduled_date" value="${v('scheduled_date')}" required></label></div>
        <div><label>Time window *<select name="pickup_window" required><option value="">— Pick a window —</option>
          ${windows.map(w => `<option ${w === j.pickup_window ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select></label>
          <div class="help">${ME.role === 'admin' ? 'Change the windows under <a href="#/lists">Edit dropdown lists</a>' : ''}</div></div>
        <div><label>Valet<select name="valet_id"><option value="">— Assign later —</option>
          ${o.valets.map(x => `<option value="${x.id}" ${x.id === j.valet_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
          <div class="help" id="sf-load"></div></div>
      </div>
    </fieldset>
    <fieldset><legend>Customer</legend>
      <div class="row">${f('first_name', 'First name *', 'required')}${f('last_name', 'Last name *', 'required')}${f('customer_phone', 'Phone', 'type="tel"')}${f('customer_email', 'Email', 'type="email"')}</div>
      <div class="row">${f('address', 'Pickup address')}${f('city', 'City')}<div style="max-width:70px">${f('st', 'ST', 'maxlength="2"')}</div><div style="max-width:100px">${f('zip', 'Zip')}</div></div>
    </fieldset>
    <fieldset><legend>Car &amp; claim</legend>
      <div class="row">${f('vehicle', 'Vehicle', 'placeholder="2021 Silver Honda Accord"')}${f('cust_plate', 'Plate')}${f('cust_vin', 'VIN', 'maxlength="17" style="text-transform:uppercase"')}
        <div><label>Insurance<input name="insurance" list="sf-ins" value="${v('insurance')}"></label><datalist id="sf-ins">${o.insurers.map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
        ${f('claim_number', 'Claim #')}</div>
      <div class="row">
        <div><label>Sales person<input name="salesperson" list="sf-sales" value="${v('salesperson')}"></label><datalist id="sf-sales">${o.salespeople.map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
        <div><label>Rental car for the customer<select name="rental_vehicle_id"><option value="">— Not needed / decide later —</option>
          ${fleet.map(x => `<option value="${x.id}" ${x.id === j.rental_vehicle_id ? 'selected' : ''}>${x.stage === 'detailed' ? '✓ ' : ''}${esc(x.unit)} · ${esc([x.year, x.make, x.model].filter(Boolean).join(' '))} — ${esc(stageLabel(x.stage))}${x.on_job && x.id !== j.rental_vehicle_id ? ` (on job ${esc(x.on_job)})` : ''}</option>`).join('')}</select></label>
          <div class="help">✓ = Detailed and ready to go</div></div>
      </div>
    </fieldset>
    <fieldset><legend>Notes for the valet</legend><textarea name="notes" rows="3" placeholder="Gate code, where the keys are, best number to call…">${v('notes')}</textarea></fieldset>
    <div class="actions"><button class="primary">${id ? 'Save changes' : 'Schedule pickup'}</button><button type="button" id="sf-x">Cancel</button>
      <span class="help" style="margin-left:auto">${o.reminder_minutes ? `The valet gets a phone reminder ${o.reminder_minutes >= 60 ? o.reminder_minutes / 60 + ' hr' : o.reminder_minutes + ' min'} before the window.` : ''}</span></div>
  </form>`, true);
  const form = m.el.querySelector('#sf');
  DCVin.attach(form.cust_vin, { fields: { vehicle: 'vehicle' } });
  m.el.querySelector('#sf-x').onclick = m.close;
  form.querySelector('[name=first_name]').focus();

  // Show how busy each valet already is that day, and warn about a double-booked window
  const load = async () => {
    const d = form.scheduled_date.value, w = form.pickup_window.value, vid = Number(form.valet_id.value) || null, out = m.el.querySelector('#sf-load');
    if (!d) { out.textContent = ''; return; }
    const day = (await api('GET', `/api/calendar?from=${d}&to=${d}`).catch(() => [])).filter(e => e.id !== id);
    const count = uid => day.filter(e => e.valet_id === uid).length;
    [...form.valet_id.options].forEach(op => { if (op.value) { const n = count(Number(op.value)); op.textContent = o.valets.find(x => String(x.id) === op.value).name + (n ? ` (${n} that day)` : ''); } });
    const clash = vid && w ? day.filter(e => e.valet_id === vid && e.pickup_window === w) : [];
    out.innerHTML = clash.length ? `<span style="color:var(--amber)">⚠ Already has ${clash.length} pickup${clash.length > 1 ? 's' : ''} in this window (${clash.map(e => esc(e.last_name || e.customer_name)).join(', ')})</span>` : '';
  };
  ['scheduled_date', 'pickup_window', 'valet_id'].forEach(n => form[n].addEventListener('change', () => load().catch(() => {})));
  load().catch(() => {});

  form.onsubmit = async e => {
    e.preventDefault();
    const data = formData(form);
    if (!id && data.job_no === o.job_no) data.job_no = ''; // let the server take the next number at save time (two people scheduling at once)
    const car = o.fleet.find(x => String(x.id) === data.rental_vehicle_id);
    if (car && car.id !== j.rental_vehicle_id && car.on_job && !confirm(`${car.unit} is already on job ${car.on_job}. Assign it anyway?`)) return;
    const btn = form.querySelector('button.primary'); btn.disabled = true;
    try {
      let jobId = id;
      if (id) await api('PUT', '/api/jobs/' + id, data);
      else jobId = (await api('POST', '/api/jobs', data)).id;
      const saved = await api('GET', '/api/jobs/' + jobId);
      m.close();
      toast(id ? `Pickup updated — job ${saved.job_no}` : `Pickup scheduled — job ${saved.job_no}${saved.valet_name ? ` — on ${saved.valet_name}'s list` : ' — no valet yet'}`);
      if (location.hash.startsWith('#/calendar')) { CAL.anchor = saved.scheduled_date || CAL.anchor; await renderCalendar(); }
      else route();
    } catch (err) { btn.disabled = false; fail(err); }
  };
}
