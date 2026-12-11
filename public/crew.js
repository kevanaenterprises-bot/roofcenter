// Desktop console for techs, valets and sales reps — each sees only their own part of Dent Center.
//   Techs:  their cars (repair order lines, labor timer, task status, photos, parts / body shop requests, chat)
//   Valets: their jobs, the pickup schedule (other valets' pickups shown only as a time and city), the Cars board, chat
//   Reps:   their sales numbers, follow-ups, sign-ups and where each car is, the leaderboard, and a link to the map
// Taking condition-report photos and signatures stays in the phone app (it needs the camera and a finger to sign).
// Uses helpers from app.js (api, esc, toast, fail, fmtDate, fmtStamp, fmtTime, custCar, formData, $app, ME, META, badge),
// integrations.js (modal) and repair.js (hrsFmt, timeShort, dayShort).

const CREW_ROLES = ['tech', 'valet', 'rep'];
const isCrew = () => ME && CREW_ROLES.includes(ME.role);
const crewHome = () => '#/my';

// Routes a tech, valet or rep may open on the desktop. Returns false when the page isn't theirs.
async function crewRoute(h) {
  let m;
  if (h === '/my' || h === '/' || h === '') return ME.role === 'tech' ? renderDeskTechCars() : ME.role === 'valet' ? renderDeskValetJobs() : renderDeskRep();
  if (h === '/account') return renderAccount();
  if (ME.role !== 'rep' && h === '/messages') return renderMessages();
  if (ME.role !== 'rep' && (m = h.match(/^\/messages\/(job:\d+|dm:\d+-\d+)(?:\/m\/(\d+))?$/))) return renderMessages(m[1], m[2] ? Number(m[2]) : null);
  if ((m = h.match(/^\/jobs\/(\d+)$/))) {
    if (ME.role === 'tech') return renderDeskTechCar(Number(m[1]));
    if (ME.role === 'valet') return renderDeskValetJob(Number(m[1]));
  }
  if (ME.role === 'tech' && (m = h.match(/^\/count\/(\d+)$/))) return renderCountSheet(Number(m[1]));
  if (ME.role === 'valet' && h === '/schedule') return renderDeskSchedule();
  if (ME.role === 'valet' && h === '/cars') return renderDeskCars();
  return false;
}
const phoneNote = what => `<p class="help">${what} <a href="${ME.role === 'rep' ? '/canvass' : '/driver'}">Open the phone app</a> on your phone for that.</p>`;

// ================= TECHS =================
async function renderDeskTechCars() {
  const [jobs, running] = await Promise.all([api('GET', '/api/tech/jobs'), api('GET', '/api/tech/labor/current')]);
  $app.innerHTML = `<div class="page-head"><div><h1>${t('My cars')}</h1><div class="sub">${t('The cars where your name ({name}) is in the TECH column. The office assigns them.', { name: esc(ME.name) })}</div></div></div>
    ${running ? deskTimerCard(running, true) : ''}
    <div class="card">${jobs.length ? `<div class="table-wrap"><table><tr><th>${t('Job')}</th><th>${t('Car')}</th><th>${t('Customer')}</th><th>${t('In')}</th><th>${t('Status')}</th><th class="r">${t('Photos')}</th></tr>
      ${jobs.map(j => `<tr class="click" data-go="#/jobs/${j.id}"><td><b>${esc(j.number)}</b></td><td>${esc(custCar(j))}${j.cust_plate ? `<div class="help">${esc(j.cust_plate)}</div>` : ''}</td><td>${esc(j.customer_name || '')}</td>
        <td class="nowrap">${j.date_in ? fmtDate(j.date_in) : '—'}</td>
        <td>${j.started ? `<span class="badge b-ok">${t('🔧 In progress')}</span> ` : ''}${j.dnp === 'Yes' ? '<span class="badge b-overdue">DNP</span> ' : ''}${deskStatusBadges(j.task_status)}</td><td class="r">${j.photo_count || ''}</td></tr>`).join('')}</table></div>`
      : `<p class="muted" style="margin:0">${t('No cars assigned to you right now.')}</p>`}</div>`;
  bindGo(); bindDeskTimer(running, () => renderDeskTechCars().catch(fail));
}
const deskStatusBadges = s => String(s || '').split(/\s*;\s*/).filter(Boolean).map(v => `<span class="badge b-missing" style="margin:0 4px 4px 0;white-space:normal">${esc(tv(v))}</span>`).join('');
const bindGo = () => $app.querySelectorAll('[data-go]').forEach(tr => tr.onclick = e => { if (e.target.closest('a,button,select,input')) return; location.hash = tr.dataset.go; });

let deskTick = null;
const deskClock = h => { const mm = Math.max(0, Math.round(h * 60)); return `${Math.floor(mm / 60)}:${String(mm % 60).padStart(2, '0')}`; };
function deskTimerCard(s, showJob) {
  return `<div class="card desk-timer"><div class="toolbar" style="margin:0">
    <div style="flex:1"><b>${showJob ? `${t('⏱ You\'re working on')} <a href="#/jobs/${s.job_id}">${esc(s.job_no || '')} ${esc(s.vehicle || '')}</a>` : t('⏱ You\'re working on this car')}</b>
      <div class="help">${s.line ? esc(s.line) : t('Whole job')} · ${t('since {time}', { time: timeShort(s.started_at) })}${s.long ? ` · <b class="neg">${t('over 12 hours — forgot to stop?')}</b>` : ''}</div></div>
    <div class="desk-clock" data-clock>${deskClock(s.hours)}</div><button class="danger" data-timer-stop="${s.id}">${t('■ Stop')}</button></div></div>`;
}
function bindDeskTimer(running, after) {
  clearInterval(deskTick);
  const el = $app.querySelector('.desk-timer [data-clock]');
  if (el && running) deskTick = setInterval(() => { if (!document.body.contains(el)) return clearInterval(deskTick); el.textContent = deskClock((Date.now() - Date.parse(running.started_at)) / 3600e3); }, 20000);
  $app.querySelectorAll('[data-timer-stop]').forEach(b => b.onclick = async () => { b.disabled = true; try { await api('POST', `/api/labor/${b.dataset.timerStop}/stop`); toast(t('Timer stopped')); after(); } catch (e) { b.disabled = false; fail(e); } });
}

async function renderDeskTechCar(id) {
  const [j, ro, prs] = await Promise.all([api('GET', '/api/tech/jobs/' + id), api('GET', `/api/tech/jobs/${id}/ro`), api('GET', `/api/jobs/${id}/part-requests`).catch(() => [])]);
  const picked = new Set(String(j.task_status || '').split(/\s*;\s*/).filter(Boolean));
  const dates = [['Date in', j.date_in], ['Started', j.started], ['Trim out', j.trim_out], ['B/S', j.bs], ['Wash / inspect', j.wash_inspect], ['Completed', j.completed], ['Ready to deliver', j.rtd]].filter(([, v]) => v).map(([k, v]) => [t(k), v]);
  const r = ro.running, here = r && r.job_id === j.id;
  const left = ro.lines.filter(l => l.work && l.status !== 'done').length;
  const lineRow = l => l.kind === 'section' ? `<tr class="ro-sect"><td colspan="6">${esc(l.description)}</td></tr>` : `<tr><td><b>${esc(l.description)}</b><div class="help">${esc(tv(l.kind_label))}${l.operation && l.operation !== l.kind_label ? ' · ' + esc(l.operation) : ''}${l.part_num ? ` · ${t('part #{num}', { num: esc(l.part_num) })}` : ''}${l.has_part && l.part_status_label ? ` · <b>${esc(tv(l.part_status_label))}</b>` : ''}${l.note ? `<br><span class="ro-note">📏 ${esc(l.note)}</span>` : ''}${l.notes ? `<br>📝 ${esc(l.notes)}` : ''}</div></td>
      <td class="r num">${l.hours ? hrsFmt(l.hours) : ''}</td><td>${l.tech ? (l.mine ? `<b>${t('You')}</b>` : esc(l.tech)) : `<span class="muted">${t('Not assigned')}</span>`}</td>
      <td><span class="badge ${l.status === 'done' ? 'b-ok' : l.status === 'doing' ? 'b-soon' : 'b-missing'}">${esc(tv(ro.statuses[l.status] || l.status))}</span></td>
      <td class="r num">${l.actual_hours ? deskClock(l.actual_hours) : ''}</td>
      <td class="r nowrap">${!l.tech || l.mine ? `${l.status !== 'done' && !(r && r.line_id === l.id) ? `<button class="small" data-work="${l.id}">${t('▶ Work on this')}</button> ` : ''}${l.status !== 'done' ? `<button class="small primary" data-done="${l.id}">${t('✓ Done')}</button>` : `<button class="small" data-undo="${l.id}">${t('Not done yet')}</button>`}` : ''}</td></tr>`;
  $app.innerHTML = `<div class="page-head"><div><div class="muted"><a href="#/my">${t('← My cars')}</a></div><h1>${esc(j.number)} · ${esc(custCar(j))}</h1>
      <div class="sub">${esc(j.customer_name || '')}${j.cust_plate ? ' · ' + t('Plate {plate}', { plate: esc(j.cust_plate) }) : ''}${j.cust_vin ? ' · ' + t('VIN {vin}', { vin: esc(j.cust_vin) }) : ''}</div>
      ${dates.length ? `<div class="sub">${dates.map(([k, v]) => `${k}: <b>${fmtDate(v)}</b>`).join(' · ')}</div>` : ''}</div></div>
    ${j.dnp === 'Yes' ? `<div class="alert red">${t('<b>DNP — Do Not Proceed.</b> Check with the office before working on this car.')}</div>` : ''}
    ${j.notes ? `<div class="alert amber">${t('<b>Office notes:</b>')} <span style="white-space:pre-wrap">${esc(j.notes)}</span></div>` : ''}
    ${here ? deskTimerCard(r, false) : `<div class="card"><div class="toolbar" style="margin:0"><div style="flex:1">${r ? t('Your timer is running on {job}. Starting here stops that one.', { job: `<a href="#/jobs/${r.job_id}">${esc(r.job_no || t('another car'))}</a>` }) : t('Not clocked on this car.')}${ro.my_hours ? ` <span class="muted">${t('You\'ve clocked {time} here so far.', { time: deskClock(ro.my_hours) })}</span>` : ''}</div>
      <button class="primary" id="dk-start">${t('▶ Start working on this car')}</button></div></div>`}
    <div class="grid two-one">
      <div>
        <div class="card"><h2>${t('Repair order')}${ro.lines.length ? ` · ${left ? t('{n} to go', { n: left }) : t('all done ✓')}` : ''}</h2>
          ${ro.lines.length ? `<div class="table-wrap"><table><tr><th>${t('Work')}</th><th class="r">${t('Hours')}</th><th>${t('Tech')}</th><th>${t('Status')}</th><th class="r">${t('Clocked')}</th><th></th></tr>${ro.lines.map(lineRow).join('')}</table></div>`
            : `<p class="muted" style="margin:0">${t('No repair order lines yet. The office creates them from the CCC estimate.')}</p>`}</div>
        ${await DCCount.card(id, sid => '#/count/' + sid)}
        <div class="card"><h2>${t('Check-in photos')}</h2>
          ${j.photos.length ? `<div class="desk-photos">${j.photos.map(p => `<a href="/api/files/photo/${p.id}" target="_blank" class="${p.is_damage ? 'dmg' : ''}"><img loading="lazy" src="/api/files/photo/${p.id}" alt=""><span>${esc(tv(p.label || ''))}${p.is_damage ? ' · ' + t('damage') : ''}</span></a>`).join('')}</div>`
            : `<p class="muted" style="margin:0">${t('No check-in photos yet. They appear once the valet signs the customer car pickup report.')}</p>`}</div>
        <div class="card"><h2>${t('Messages about this car')}</h2><div class="job-chat" id="job-chat"></div></div>
      </div>
      <div>
        <div class="card"><h2>${t('Current task status')}</h2>
          <div id="dk-ts">${j.statuses.map(s => `<label class="desk-chk" style="border-left:5px solid ${esc(s.color || '#eef1f4')}"><input type="checkbox" value="${esc(s.value)}" ${picked.has(s.value) ? 'checked' : ''}> ${esc(tv(s.value))}</label>`).join('')}</div>
          <button class="primary" id="dk-ts-save" style="margin-top:8px">${t('Save status')}</button></div>
        <div class="card"><h2>${esc(t('Parts & body shop'))}</h2>
          <div class="actions" style="margin-bottom:10px"><button id="dk-parts">${t('📦 Order parts')}</button><button id="dk-body">${t('🛠 Body shop request')}</button></div>
          ${prs.map(p => `<div class="desk-pr"><b>${esc(tv(p.kind_label))}</b> <span class="badge ${['received', 'done'].includes(p.status) ? 'b-ok' : p.status === 'canceled' ? 'b-missing' : 'b-soon'}">${esc(tv(p.status_label || p.status))}</span>
            <div class="help">${esc(p.kind === 'parts' ? [...(p.parts || []).map(tv), p.other_part, p.misc_parts].filter(Boolean).join(', ') : p.reason || '')} · ${fmtStamp(p.created_at)}</div>${DCPartPhotos.thumbs(p)}${p.kind === 'parts' ? `<button class="link small" data-prphoto="${p.id}">${t('📷 Add photos')}</button>` : ''}</div>`).join('') || `<p class="muted" style="margin:0">${t('None yet.')}</p>`}</div>
      </div>
    </div>`;
  const again = () => renderDeskTechCar(id).catch(fail);
  DCCount.bindCard($app, sid => '#/count/' + sid);
  bindDeskTimer(here ? r : null, again);
  const start = async lineId => { try { const x = await api('POST', `/api/tech/jobs/${id}/labor/start`, lineId ? { line_id: lineId } : {}); toast(t(x.stopped?.length ? 'Timer moved to this car' : 'Timer started')); again(); } catch (e) { fail(e); } };
  document.getElementById('dk-start')?.addEventListener('click', e => { e.currentTarget.disabled = true; start(null); });
  $app.querySelectorAll('[data-work]').forEach(b => b.onclick = () => { b.disabled = true; start(Number(b.dataset.work)); });
  const setStatus = async (lid, status) => { try { await api('PATCH', `/api/tech/ro-lines/${lid}`, { status }); toast(t(status === 'done' ? 'Marked done ✓' : 'Saved')); again(); } catch (e) { fail(e); } };
  $app.querySelectorAll('[data-done]').forEach(b => b.onclick = () => setStatus(Number(b.dataset.done), 'done'));
  $app.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => setStatus(Number(b.dataset.undo), 'doing'));
  document.getElementById('dk-ts-save').onclick = async e => {
    e.currentTarget.disabled = true;
    try { await api('PATCH', `/api/tech/jobs/${id}/status`, { values: [...$app.querySelectorAll('#dk-ts input:checked')].map(i => i.value) }); toast(t('Status saved')); } catch (err) { fail(err); }
    e.currentTarget.disabled = false;
  };
  document.getElementById('dk-parts').onclick = () => deskPartRequest(j, 'parts', again);
  $app.querySelectorAll('[data-prphoto]').forEach(b => b.onclick = () => DCPartPhotos.addLater(b.dataset.prphoto, again));
  document.getElementById('dk-body').onclick = () => deskPartRequest(j, 'bodyshop', again);
  DCChat.mount(document.getElementById('job-chat'), { key: 'job:' + id, meId: ME.id, placeholder: t('Message the office about this car…'), emptyText: t('No messages on this car yet.'), onError: m => toast(m, true) });
}

// Parts order / body shop request — same form as the phone app
async function deskPartRequest(j, kind, after) {
  const f = await api('GET', '/api/parts/form');
  const vehicle = custCar(j) === '—' ? '' : custCar(j);
  const pf = DCPartPhotos.field();
  const m = modal(`<h2>${t(kind === 'parts' ? 'Order parts' : 'Body shop request')} · ${esc(j.number)}</h2>
    <form id="dpr"><div class="row"><div><label>${t(kind === 'parts' ? 'Tech *' : 'Tech')}<input name="tech" value="${esc(j.tech || ME.name)}" ${kind === 'parts' ? 'required' : ''}></label></div>
      <div><label>${t(kind === 'parts' ? 'Make / model *' : 'Vehicle')}<input name="vehicle" value="${esc(vehicle)}" ${kind === 'parts' ? 'required' : ''}></label></div>
      <div><label>${t(kind === 'parts' ? 'VIN *' : 'VIN')}<input name="vin" value="${esc(j.cust_vin || '')}" maxlength="20" ${kind === 'parts' ? 'required' : ''}></label></div></div>
    ${kind === 'parts' ? `<label>${t('Parts')}</label><div class="desk-checks">${f.parts.map(p => `<label class="desk-chk"><input type="checkbox" name="parts" value="${esc(p)}"> ${esc(tv(p))}</label>`).join('')}</div>
      <div class="row"><div><label>${t('Other part')}<input name="other_part"></label></div><div><label>${t('Which parts (if any) do we need to supp for?')}<input name="supp_parts"></label></div></div>
      <div class="row"><div><label>${t('Misc parts')}<input name="misc_parts"></label></div><div><label>${t('Note prior damage')}<input name="prior_damage"></label></div></div>
      <label>${t('Type of mouldings')}</label><div class="desk-checks">${f.mouldings.map(x => `<label class="desk-chk"><input type="checkbox" name="mouldings" value="${esc(x)}"> ${esc(tv(x))}</label>`).join('')}</div>
      <label>${t('Other moulding')}<input name="moulding_other"></label>${pf.html}`
    : `<label>${t('Reason body shop needed *')}<textarea name="reason" rows="3" required></textarea></label>
      <label>${t('Did you upload photos to CCC?')}<select name="ccc_photos"><option value="">—</option><option value="Yes">${t('Yes')}</option><option value="No">${t('No')}</option></select></label>`}
    <label>${t('Notes')}<textarea name="notes" rows="2"></textarea></label>
    <div class="actions"><button class="primary">${t('Send to the office')}</button></div></form>`, true);
  const form = m.el.querySelector('#dpr');
  const photos = kind === 'parts' ? pf.bind(form) : null;
  form.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(form), data = Object.fromEntries(fd.entries());
    data.kind = kind; data.parts = fd.getAll('parts'); data.mouldings = fd.getAll('mouldings');
    const btn = form.querySelector('button.primary'); btn.disabled = true;
    try {
      const r = await api('POST', `/api/jobs/${j.id}/part-requests`, data);
      const files = photos ? photos.files() : [];
      let bad = false;
      if (files.length) {
        try { const n = await DCPartPhotos.upload(r.id, files, (d, tot) => { btn.textContent = t('Uploading photos… {d}/{t}', { d, t: tot }); }); bad = n < files.length; }
        catch { bad = true; }
      }
      m.close();
      toast(bad ? t("Order sent, but some photos didn't upload — tap Add photos on the order to try again.")
        : r.dealer ? t('Parts order emailed to') + ' ' + r.dealer : t(kind === 'parts' ? 'Parts order sent to the office' : 'Body shop request sent to the office'), bad);
      after();
    } catch (err) { fail(err); btn.disabled = false; }
  };
}

// ================= VALETS =================
const stepNames = { rental_dropoff: 'Rental drop-off', customer_pickup: 'Customer car pickup', customer_return: 'Customer car return', rental_return: 'Rental return' };
function reportSteps(j) {
  return Object.keys(stepNames).map(t => {
    const list = (j.inspections || []).filter(i => i.type === t), signed = list.find(i => i.status === 'signed'), draft = list.find(i => i.status === 'draft');
    return `<span class="badge ${signed ? 'b-ok' : draft ? 'b-soon' : 'b-missing'}" title="${esc(stepNames[t])}" style="margin:0 3px 3px 0">${signed ? '✓' : draft ? '…' : '○'} ${esc(stepNames[t])}</span>`;
  }).join('');
}
async function renderDeskValetJobs() {
  const jobs = await api('GET', '/api/my/jobs');
  const upcoming = jobs.filter(j => j.status !== 'completed');
  $app.innerHTML = `<div class="page-head"><div><h1>My jobs</h1><div class="sub">The pickups and returns assigned to you. Photos and signatures are done in the phone app.</div></div>
      <div class="actions"><a class="btn" href="#/schedule">Schedule</a><a class="btn" href="#/cars">Cars board</a></div></div>
    <div class="card">${upcoming.length ? `<div class="table-wrap"><table><tr><th>When</th><th>Job</th><th>Customer</th><th>Address</th><th>Rental</th><th>Reports</th></tr>
      ${upcoming.map(j => `<tr class="click" data-go="#/jobs/${j.id}"><td class="nowrap"><b>${j.scheduled_date ? fmtDate(j.scheduled_date) : 'Not scheduled'}</b><div class="help">${esc(j.pickup_window || fmtTime(j.scheduled_time) || '')}</div></td>
        <td>${esc(j.number)}</td><td>${esc(j.customer_name)}${j.customer_phone ? `<div class="help"><a href="tel:${esc(j.customer_phone)}">${esc(j.customer_phone)}</a></div>` : ''}</td>
        <td>${j.address ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([j.address, j.city, j.st, j.zip].filter(Boolean).join(', '))}" target="_blank">${esc(j.address)}</a>${j.city ? `<div class="help">${esc(j.city)}</div>` : ''}` : '—'}</td>
        <td>${j.rental_unit ? esc(j.rental_unit) : '<span class="muted">—</span>'}</td><td>${reportSteps(j)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted" style="margin:0">Nothing assigned to you right now.</p>'}</div>`;
  bindGo();
}
async function renderDeskValetJob(id) {
  const j = await api('GET', '/api/jobs/' + id);
  const addr = [j.address, j.city, j.st, j.zip].filter(Boolean).join(', ');
  $app.innerHTML = `<div class="page-head"><div><div class="muted"><a href="#/my">← My jobs</a></div><h1>${esc(j.number)} · ${esc(j.customer_name)}</h1>
      <div class="sub">${j.scheduled_date ? `${fmtDate(j.scheduled_date)} · ${esc(j.pickup_window || fmtTime(j.scheduled_time) || '')}` : 'Not scheduled'}</div></div></div>
    ${j.notes ? `<div class="alert amber"><b>Notes:</b> <span style="white-space:pre-wrap">${esc(j.notes)}</span></div>` : ''}
    <div class="grid three" style="margin-bottom:18px">
      <div class="card" style="margin:0"><h2>Customer</h2><dl class="facts"><dt>Name</dt><dd>${esc(j.customer_name)}</dd>
        <dt>Phone</dt><dd>${j.customer_phone ? `<a href="tel:${esc(j.customer_phone)}">${esc(j.customer_phone)}</a>` : '—'}</dd>
        <dt>Address</dt><dd>${addr ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}" target="_blank">${esc(addr)}</a>` : '—'}</dd></dl></div>
      <div class="card" style="margin:0"><h2>Customer's car</h2><dl class="facts"><dt>Vehicle</dt><dd>${esc(custCar(j))}</dd><dt>Plate</dt><dd>${esc(j.cust_plate || '—')}</dd><dt>VIN</dt><dd>${esc(j.cust_vin || '—')}</dd></dl></div>
      <div class="card" style="margin:0"><h2>Rental car</h2><dl class="facts"><dt>Vehicle</dt><dd>${j.rental_unit ? esc(rentalCar(j)) : 'Not assigned'}</dd><dt>Plate</dt><dd>${esc(j.rental_plate || '—')}</dd></dl></div>
    </div>
    <div class="card"><h2>Condition reports</h2>
      <table>${Object.entries(stepNames).map(([t, label]) => { const list = (j.inspections || []).filter(i => i.type === t), s = list.find(i => i.status === 'signed'), d = list.find(i => i.status === 'draft');
        return `<tr><td><b>${esc(label)}</b></td><td>${s ? `${badge('ok', 'Signed')} ${fmtStamp(s.signed_at)} · ${s.photo_count} photos${s.damage_count ? `, <b class="neg">${s.damage_count} damage</b>` : ''}` : d ? `${badge('soon', 'In progress')} ${d.photo_count} photos so far` : badge('missing', 'Not started')}</td>
          <td class="r">${s ? `<a class="btn small" href="/api/inspections/${s.id}/pdf" target="_blank">PDF</a>` : ''}</td></tr>`; }).join('')}</table>
      ${phoneNote('Taking the photos and getting signatures needs the camera, so it stays on the phone.')}</div>
    <div class="card"><h2>Messages about this job</h2><div class="job-chat" id="job-chat"></div></div>`;
  DCChat.mount(document.getElementById('job-chat'), { key: 'job:' + id, meId: ME.id, placeholder: 'Message the office about this job…', emptyText: 'No messages on this job yet.', onError: m => toast(m, true) });
}

const SCH = { from: null };
async function renderDeskSchedule() {
  const monday = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  const plus = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  if (!SCH.from) SCH.from = monday(META.today);
  const r = await api('GET', `/api/valet/calendar?from=${SCH.from}&to=${plus(SCH.from, 6)}`);
  const days = Array.from({ length: 7 }, (_, i) => plus(SCH.from, i));
  const ev = e => e.mine
    ? `<a class="desk-ev mine" href="#/jobs/${e.id}"><b>${esc(e.pickup_window || fmtTime(e.scheduled_time) || 'No time')}</b> ${esc(e.number)} · ${esc(e.customer_name)}<div class="help">${esc([e.address, e.city].filter(Boolean).join(', '))}${e.rental_unit ? ' · rental ' + esc(e.rental_unit) : ''}${e.picked_up_at ? ' · ✓ picked up' : ''}</div></a>`
    : `<div class="desk-ev"><b>${esc(e.pickup_window || fmtTime(e.scheduled_time) || 'No time')}</b> ${esc(e.valet_name)}<div class="help">${esc(e.city || '')}${e.picked_up_at ? ' · ✓ picked up' : ''}</div></div>`;
  $app.innerHTML = `<div class="page-head"><div><h1>Schedule</h1><div class="sub">Pickups for the week. Yours are highlighted and open the job; other valets' show just the time and city.</div></div>
      <div class="actions"><button id="sch-prev">← Week</button><button id="sch-now">This week</button><button id="sch-next">Week →</button></div></div>
    <div class="desk-week">${days.map(d => { const list = r.events.filter(e => e.scheduled_date === d);
      return `<div class="desk-day ${d === META.today ? 'today' : ''}"><div class="desk-dh">${new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</div>${list.map(ev).join('') || '<div class="muted help">—</div>'}</div>`; }).join('')}</div>`;
  document.getElementById('sch-prev').onclick = () => { SCH.from = plus(SCH.from, -7); renderDeskSchedule().catch(fail); };
  document.getElementById('sch-next').onclick = () => { SCH.from = plus(SCH.from, 7); renderDeskSchedule().catch(fail); };
  document.getElementById('sch-now').onclick = () => { SCH.from = monday(META.today); renderDeskSchedule().catch(fail); };
}

async function renderDeskCars() {
  const { cars, stages, valetStages } = await api('GET', '/api/valet/fleet');
  const order = ['dirty', 'detailed', 'assigned', 'at_customer', 'shop_use', 'oos'];
  $app.innerHTML = `<div class="page-head"><div><h1>Cars board</h1><div class="sub">Every rental car and where it is. You can mark a car Dirty, Detailed or Out of service.</div></div></div>
    <div class="grid desk-board">${order.map(st => { const list = cars.filter(c => c.stage === st);
      return `<div class="card" style="margin:0"><h2>${esc(stages[st]?.label || st)} · ${list.length}</h2>${list.map(c => `<div class="desk-car">
        <div><b>${esc(c.unit)}</b> ${esc([c.year, c.make, c.model].filter(Boolean).join(' '))}${c.color ? ` <span class="muted">${esc(c.color)}</span>` : ''}</div>
        <div class="help">${[c.job ? `${esc(c.job.number)} · ${esc(c.job.customer_name)}${c.job.scheduled_date ? ' · ' + fmtDate(c.job.scheduled_date) : ''}` : '', c.stage_note ? esc(c.stage_note) : '', c.fuel_level ? `⛽ ${esc(c.fuel_level)}` : ''].filter(Boolean).join(' · ')}</div>
        <select data-car="${c.id}" style="margin:6px 0 0;width:auto"><option value="">Mark as…</option>${valetStages.filter(s => s !== c.stage).map(s => `<option value="${s}">${esc(stages[s]?.label || s)}</option>`).join('')}</select></div>`).join('') || '<p class="muted help">None</p>'}</div>`; }).join('')}</div>`;
  $app.querySelectorAll('[data-car]').forEach(sel => sel.onchange = async () => {
    if (!sel.value) return;
    let note = null;
    if (sel.value === 'oos') { note = prompt("Out of service — what's wrong? (e.g. flat tire, check-engine light)"); if (!note) { sel.value = ''; return; } }
    try { await api('POST', `/api/valet/fleet/${sel.dataset.car}/stage`, { stage: sel.value, note }); toast('Updated'); renderDeskCars().catch(fail); } catch (e) { sel.value = ''; fail(e); }
  });
}

// ================= SALES REPS =================
const REP = { period: 'week' };
async function renderDeskRep() {
  const [my, board] = await Promise.all([api('GET', '/api/canvass/my'), api('GET', '/api/canvass/leaderboard?period=' + REP.period)]);
  const nums = (label, x) => `<div class="tile"><div class="label">${label}</div><div class="value">${x.signed || 0} <span style="font-size:15px;font-weight:600" class="muted">signed</span></div>
    <div class="hint">${x.knocks || 0} doors · ${x.talks || 0} talks · ${x.leads || 0} leads</div></div>`;
  const stageCls = { Paid: 'b-ok', Delivered: 'b-ok', 'In progress': 'b-soon' };
  $app.innerHTML = `<div class="page-head"><div><h1>My sales</h1><div class="sub">Your knocks, follow-ups and sign-ups. Knocking doors and signing people up happens in the canvassing app.</div></div>
      <div class="actions"><a class="btn primary" href="/canvass" target="_blank">🗺 Open the canvassing map</a></div></div>
    <div class="grid tiles">${nums('Today', my.today)}${nums('This week', my.week)}
      <div class="tile"><div class="label">My sign-ups</div><div class="value">${my.jobs.length}</div><div class="hint">${my.jobs.filter(j => j.stage === 'Paid').length} paid · ${my.jobs.filter(j => j.stage === 'Delivered').length} delivered</div></div>
      <div class="tile"><div class="label">Follow-ups</div><div class="value">${my.followUps.length}</div><div class="hint">${my.followUps.filter(f => f.follow_up_date && f.follow_up_date <= META.today).length} due today or earlier</div></div></div>
    <div class="grid two">
      <div class="card" style="margin:0"><h2>My sign-ups</h2>
        ${my.jobs.length ? `<div class="table-wrap"><table><tr><th>Job</th><th>Customer</th><th>Car</th><th>Where it is</th></tr>${my.jobs.map(j => `<tr><td>${esc(j.job_no || '')}</td><td>${esc(j.customer_name || '')}<div class="help">Signed ${j.signed_day ? fmtDate(j.signed_day) : ''}</div></td>
          <td>${esc(j.vehicle || '')}</td><td><span class="badge ${stageCls[j.stage] || 'b-missing'}">${esc(j.stage)}</span>${j.stage === 'In progress' ? `<div style="margin-top:4px">${deskStatusBadges(j.task_status)}</div>` : ''}</td></tr>`).join('')}</table></div>`
          : '<p class="muted" style="margin:0">No sign-ups yet.</p>'}</div>
      <div class="card" style="margin:0"><h2>Follow-ups</h2>
        ${my.followUps.length ? `<div class="table-wrap"><table><tr><th>When</th><th>Who</th><th>Status</th></tr>${my.followUps.map(f => `<tr><td class="nowrap">${f.follow_up_date ? fmtDate(f.follow_up_date) : '<span class="muted">No date</span>'}${f.follow_up_time ? `<div class="help">${esc(fmtTime(f.follow_up_time))}</div>` : ''}</td>
          <td>${esc(f.homeowner_name || f.address || '')}<div class="help">${esc([f.address !== f.homeowner_name ? f.address : '', f.city].filter(Boolean).join(', '))}${f.homeowner_phone ? ` · <a href="tel:${esc(f.homeowner_phone)}">${esc(f.homeowner_phone)}</a>` : ''}</div></td>
          <td>${esc(String(f.status || '').replace(/_/g, ' '))}</td></tr>`).join('')}</table></div>` : '<p class="muted" style="margin:0">Nobody to go back to.</p>'}</div>
    </div>
    <div class="card" style="margin-top:18px"><div class="toolbar"><h2 style="margin:0;flex:1">Leaderboard</h2>
      <div class="seg" id="rep-per">${[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['all', 'All time']].map(([k, l]) => `<button data-p="${k}" class="${REP.period === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${board.rows.length ? `<table><tr><th>#</th><th>Rep</th><th class="r">Doors</th><th class="r">Talks</th><th class="r">Leads</th><th class="r">Signed</th><th class="r">Delivered</th></tr>
        ${[...board.rows].sort((a, b) => (b.signed || 0) - (a.signed || 0) || (b.knocks || 0) - (a.knocks || 0)).map((x, i) => `<tr${x.rep_id === ME.id ? ' style="background:#fffbe0;font-weight:700"' : ''}><td>${i + 1}</td><td>${esc(x.name || '')}</td>
          <td class="r num">${x.knocks || 0}</td><td class="r num">${x.talks || 0}</td><td class="r num">${x.leads || 0}</td><td class="r num">${x.signed || 0}</td><td class="r num">${x.delivered || 0}</td></tr>`).join('')}</table>`
        : '<p class="muted">No knocks in this period yet.</p>'}</div>`;
  $app.querySelectorAll('#rep-per button').forEach(b => b.onclick = () => { REP.period = b.dataset.p; renderDeskRep().catch(fail); });
}
