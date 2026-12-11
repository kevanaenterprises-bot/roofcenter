// Tech screens in the phone app (/driver) — for the techs who repair the cars and hail dents.
// A tech sees only the jobs where they're named in the Customers sheet's TECH column:
// the car, office notes, check-in photos, task status (they can change it), parts / body shop requests and the job chat.
// Uses the helpers in driver.js (api, esc, header, toast, fail, sheet, refreshUnread, custCar, fmtDate).

async function techRoute(h) {
  let m;
  if ((m = h.match(/^\/job\/(\d+)$/))) return await renderTechJob(Number(m[1]));
  if ((m = h.match(/^\/job\/(\d+)\/(parts|bodyshop)$/))) return await renderTechRequest(Number(m[1]), m[2]);
  if ((m = h.match(/^\/job\/(\d+)\/count\/(\d+)$/))) return await renderTechCount(Number(m[1]), Number(m[2]));
  if ((m = h.match(/^\/job\/(\d+)\/finish$/))) return await renderTechFinish(Number(m[1]));
  if ((m = h.match(/^\/job\/(\d+)\/qc$/))) return await renderTechQc(Number(m[1]));
  if ((m = h.match(/^\/photo\/(\d+)\/(\d+)$/))) return await renderTechPhoto(Number(m[1]), Number(m[2]));
  if (h === '/inbox' || /^\/chat\//.test(h)) return false; // shared with the valet app
  return await renderTechJobs();
}

const techSplit = v => [...new Set(String(v || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean))];
const techStatusBadge = (s, statuses) => {
  const list = techSplit(s);
  if (!list.length) return `<span class="badge b-gray">${t('No status')}</span>`;
  return list.map(v => { const c = (statuses || []).find(x => x.value === v)?.color; return `<span class="badge" style="background:${esc(c || '#eef1f4')};color:#16202c;white-space:normal;margin:0 4px 4px 0">${esc(tv(v))}</span>`; }).join('');
};

async function renderTechJobs() {
  header(t('My repairs'));
  const [jobs, running] = await Promise.all([api('GET', '/api/tech/jobs'), api('GET', '/api/tech/labor/current')]);
  const card = j => `<a class="card" href="#/job/${j.id}">
    <div class="top"><div class="name">${esc(custCar(j))}</div><span class="muted" style="font-size:13px">${esc(j.number)}</span></div>
    <div class="sub">${esc(j.customer_name || '')}${j.cust_plate ? ' · ' + esc(j.cust_plate) : ''}${j.date_in ? ' · ' + esc(t('In {date}', { date: fmtDate(j.date_in) })) : ''}</div>
    <div style="margin-top:8px">${j.started ? `<span class="badge b-ok" style="margin:0 4px 4px 0">${t('🔧 In progress')}</span>` : ''}${techStatusBadge(j.task_status)}${j.dnp === 'Yes' ? ' <span class="badge b-red">DNP</span>' : ''}</div>
    ${j.photo_count ? `<div class="sub" style="margin-top:6px">${t(j.photo_count === 1 ? '📷 {n} check-in photo' : '📷 {n} check-in photos', { n: j.photo_count })}</div>` : ''}</a>`;
  $app.innerHTML = `
    <div id="pushcard"></div>
    <div class="muted" style="margin:4px 4px 0">${t('Hi {name} 👋', { name: esc(ME.name.split(' ')[0]) })}</div>
    ${running ? timerCard(running, true) : ''}
    <div id="returns-btn"></div>
    <h2>${jobs.length ? t('My repairs ({n})', { n: jobs.length }) : t('My repairs')}</h2>
    ${jobs.map(card).join('') || `<div class="card muted">${t('No cars assigned to you right now. The office assigns cars by putting your name (<b>{name}</b>) in the TECH column.', { name: esc(ME.name) })}</div>`}
    <button class="big" style="margin-top:12px" onclick="location.reload()">${t('↻ Refresh')}</button>`;
  renderPushCard();
  returnsButton();
  bindTimer(running, () => renderTechJobs().catch(fail));
}

async function renderTechJob(id) {
  const j = await api('GET', '/api/tech/jobs/' + id);
  const prs = await api('GET', `/api/jobs/${id}/part-requests`).catch(() => []);
  const ro = await api('GET', `/api/tech/jobs/${id}/ro`).catch(() => null);
  const fin = await api('GET', `/api/tech/jobs/${id}/finish`).catch(() => null);
  const qc = await api('GET', `/api/tech/jobs/${id}/qc`).catch(() => null);
  const locked = fin && fin.total && !fin.complete && !fin.waived ? new Set(fin.gated) : new Set();
  header(j.number, '#/');
  const picked = new Set(techSplit(j.task_status));
  const dates = [['Date in', j.date_in], ['Started', j.started], ['Trim out', j.trim_out], ['B/S', j.bs], ['Wash / inspect', j.wash_inspect], ['Completed', j.completed], ['Ready to deliver', j.rtd]].filter(([, v]) => v).map(([k, v]) => [t(k), v]);
  const damage = j.photos.filter(p => p.is_damage), other = j.photos.filter(p => !p.is_damage);
  const thumbs = list => `<div class="tech-photos">${list.map(p => `<a href="#/photo/${j.id}/${p.id}"><img loading="lazy" src="/api/files/photo/${p.id}" alt="${esc(p.label || '')}"><span>${esc(tv(p.label || ''))}</span></a>`).join('')}</div>`;
  $app.innerHTML = `
    <div class="card">
      <div class="name" style="font-size:19px">${esc(custCar(j))}</div>
      <div class="sub">${esc(j.number)} · ${esc(j.customer_name || '')}</div>
      ${j.cust_plate ? `<div class="sub">${t('Plate {plate}', { plate: esc(j.cust_plate) })}</div>` : ''}${j.cust_vin ? `<div class="sub">${t('VIN {vin}', { vin: esc(j.cust_vin) })}</div>` : ''}
      ${dates.length ? `<div class="sub" style="margin-top:6px">${dates.map(([k, v]) => `${k}: <b>${esc(fmtDate(v))}</b>`).join(' · ')}</div>` : ''}
      ${j.dnp === 'Yes' ? `<div class="hint" style="margin:10px 0 0;background:var(--red-bg);color:var(--red)">${t('<b>DNP — Do Not Proceed.</b> Check with the office before working on this car.')}</div>` : ''}
    </div>
    ${j.notes ? `<div class="hint">${t('<b>Office notes:</b>')} ${esc(j.notes)}</div>` : ''}
    ${ro ? techTimerSection(j, ro) : ''}
    ${await DCCount.card(j.id, sid => `#/job/${j.id}/count/${sid}`)}
    ${ro && ro.lines.length ? techLinesSection(ro) : ''}
    ${qc && qc.total ? qcCard(j, qc) : ''}
    ${fin && fin.total ? finishCard(j, fin) : ''}
    <div class="card">
      <div style="font-weight:800;margin-bottom:6px">${t('Current task status')} <span class="muted" style="font-weight:600;font-size:13px">${t('— tick all that apply')}</span></div>
      ${locked.size ? `<div class="hint" style="margin:0 0 8px">${t('🔒 <b>{list}</b> unlock once all {total} finish photos are in ({done} so far).', { list: [...locked].map(v => esc(tv(v))).join(', '), total: fin.total, done: fin.done })}</div>` : ''}
      <div id="tsl">${j.statuses.map(s => { const lock = locked.has(s.value) && !picked.has(s.value); return `<label class="tech-chk" style="margin-bottom:6px;border-left:6px solid ${esc(s.color || '#eef1f4')}${lock ? ';opacity:.5' : ''}"><input type="checkbox" value="${esc(s.value)}" ${picked.has(s.value) ? 'checked' : ''} ${lock ? 'disabled' : ''}><span>${lock ? '🔒 ' : ''}${esc(tv(s.value))}</span></label>`; }).join('')}</div>
      <button class="big primary" id="tssave" style="margin-top:6px">${t('Save status')}</button>
      <div class="sub" style="margin-top:6px">${t('Changes show up on the office\'s Customers sheet right away.')}</div>
    </div>
    <a class="btn big" href="#/chat/job:${j.id}" style="justify-content:space-between;margin-bottom:10px">${t('💬 Message the office about this car')} <span class="count hidden" data-unread-for="job:${j.id}"></span></a>
    <div class="btn-row" style="margin-bottom:10px"><a class="btn big" href="#/job/${j.id}/parts">${t('📦 Order parts')}</a><a class="btn big" href="#/job/${j.id}/bodyshop">${t('🛠 Body shop')}</a></div>
    ${prs.length ? `<h2>${esc(t('Parts & body shop'))}</h2>${prs.map(r => `<div class="card"><div class="top"><div style="font-weight:700">${esc(tv(r.kind_label))}</div><span class="badge ${r.status === 'received' || r.status === 'done' ? 'b-ok' : r.status === 'canceled' ? 'b-gray' : 'b-soon'}">${esc(tv(r.status_label || r.status))}</span></div>
      <div class="sub">${esc(r.kind === 'parts' ? [...(r.parts || []).map(tv), r.other_part, r.misc_parts].filter(Boolean).join(', ') : r.reason || '')}</div>
      ${r.supp_parts ? `<div class="sub">${t('Supp')}: ${esc(r.supp_parts)}</div>` : ''}${r.mouldings?.length ? `<div class="sub">${t('Mouldings')}: ${esc(r.mouldings.map(tv).join(', '))}</div>` : ''}${r.prior_damage ? `<div class="sub">${t('Prior damage')}: ${esc(r.prior_damage)}</div>` : ''}${r.notes ? `<div class="sub">${t('Notes')}: ${esc(r.notes)}</div>` : ''}
      ${DCPartPhotos.thumbs(r, 64)}
      <div class="sub">${esc(new Date(r.created_at).toLocaleDateString(DCLang.locale, { month: 'short', day: 'numeric' }))} · ${esc(r.created_by_name || '')}</div>
      ${r.kind === 'parts' ? `<button class="small" data-prphoto="${r.id}" style="margin-top:8px">${t('📷 Add photos')}</button>` : ''}</div>`).join('')}` : ''}
    <h2>${t('Check-in photos')}</h2>
    ${j.photos.length ? `${damage.length ? `<div class="sub" style="margin:0 4px 6px">${t('Marked as damage ({n})', { n: damage.length })}</div>${thumbs(damage)}` : ''}${other.length ? `<div class="sub" style="margin:10px 4px 6px">${t('Walk-around ({n})', { n: other.length })}</div>${thumbs(other)}` : ''}`
      : `<div class="card muted">${t('No check-in photos yet. They appear here once the valet signs the customer car pickup report.')}</div>`}`;
  refreshUnread();
  document.getElementById('tssave').onclick = async e => {
    const btn = e.currentTarget, values = [...document.querySelectorAll('#tsl input:checked')].map(i => i.value);
    btn.disabled = true;
    try { await api('PATCH', `/api/tech/jobs/${id}/status`, { values }); toast(t('Status saved')); }
    catch (err) { fail(err); } finally { btn.disabled = false; }
  };
  if (ro) bindTechRepair(j, ro, () => renderTechJob(id).catch(fail));
  DCCount.bindCard($app, sid => `#/job/${id}/count/${sid}`);
  $app.querySelectorAll('[data-prphoto]').forEach(b => b.onclick = () => DCPartPhotos.addLater(b.dataset.prphoto, () => renderTechJob(id).catch(fail)));
}

async function renderTechPhoto(jobId, photoId) {
  const j = await api('GET', '/api/tech/jobs/' + jobId);
  const p = j.photos.find(x => x.id === photoId);
  header(p?.label ? tv(p.label) : t('Photo'), '#/job/' + jobId);
  $app.innerHTML = p ? `<img src="/api/files/photo/${p.id}" style="width:100%;border-radius:12px;display:block" alt="">
    ${p.note ? `<div class="card" style="margin-top:10px">${esc(p.note)}</div>` : ''}${p.is_damage ? `<div class="sub" style="margin:8px 4px">${t('Marked as damage at check-in')}</div>` : ''}`
    : `<div class="card muted">${t('Photo not found.')}</div>`;
}

let TECH_PF = null;
async function renderTechRequest(jobId, kind) {
  const [j, f] = await Promise.all([api('GET', '/api/tech/jobs/' + jobId), api('GET', '/api/parts/form')]);
  TECH_PF = DCPartPhotos.field();
  header(t(kind === 'parts' ? 'Order parts' : 'Body shop request'), '#/job/' + jobId);
  const vehicle = custCar(j) === 'Customer car' ? '' : custCar(j);
  $app.innerHTML = `<form id="trf" class="card" autocomplete="off">
    <div class="sub" style="margin-bottom:10px">${esc(j.number)} · ${esc(j.customer_name || '')}</div>
    <label>${t(kind === 'parts' ? 'Tech *' : 'Tech')}<input name="tech" value="${esc(j.tech || ME.name)}" ${kind === 'parts' ? 'required' : ''}></label>
    <label>${t(kind === 'parts' ? 'Make / model *' : 'Vehicle')}<input name="vehicle" value="${esc(vehicle)}" ${kind === 'parts' ? 'required' : ''}></label>
    <label>${t(kind === 'parts' ? 'VIN *' : 'VIN')}<input name="vin" value="${esc(j.cust_vin || '')}" maxlength="20" style="text-transform:uppercase" ${kind === 'parts' ? 'required' : ''}></label>
    ${kind === 'parts' ? `
      <h2 style="margin-top:14px">${t('Check parts that apply')}</h2>
      <div class="tech-checks">${f.parts.map(p => `<label class="tech-chk"><input type="checkbox" name="parts" value="${esc(p)}"><span>${esc(tv(p))}</span></label>`).join('')}</div>
      <label style="margin-top:10px">${t('Other part')}<input name="other_part"></label>
      <label>${t('Which parts (if any) do we need to supp for?')}<input name="supp_parts"></label>
      <label>${t('Misc parts')}<input name="misc_parts"></label>
      <label>${t('Note prior damage')}<input name="prior_damage"></label>
      <h2 style="margin-top:14px">${t('Type of mouldings')}</h2>
      <div class="tech-checks">${f.mouldings.map(m => `<label class="tech-chk"><input type="checkbox" name="mouldings" value="${esc(m)}"><span>${esc(tv(m))}</span></label>`).join('')}</div>
      <label style="margin-top:10px">${t('Other moulding')}<input name="moulding_other"></label>
      ${TECH_PF.html}`
    : `<label>${t('Reason body shop needed *')}<textarea name="reason" rows="3" required></textarea></label>
      <label>${t('Did you upload photos to CCC?')}<select name="ccc_photos"><option value="">—</option><option value="Yes">${t('Yes')}</option><option value="No">${t('No')}</option></select></label>`}
    <label>${t('Notes')}<textarea name="notes" rows="2"></textarea></label>
    <button class="primary big">${t('Send')}</button>
  </form>`;
  const form = document.getElementById('trf');
  const photos = kind === 'parts' ? TECH_PF.bind(form) : null;
  if (window.DCVin && form.vin) DCVin.attach?.(form.vin, { fields: kind === 'parts' ? { vehicle: 'vehicle' } : {} });
  form.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(form), data = Object.fromEntries(fd.entries());
    data.kind = kind; data.parts = fd.getAll('parts'); data.mouldings = fd.getAll('mouldings');
    const btn = form.querySelector('button.primary'); btn.disabled = true; btn.textContent = t('Sending…');
    try {
      const r = await api('POST', `/api/jobs/${jobId}/part-requests`, data);
      const files = photos ? photos.files() : [];
      let bad = false;
      if (files.length) {
        try { const n = await DCPartPhotos.upload(r.id, files, (d, tot) => { btn.textContent = t('Uploading photos… {d}/{t}', { d, t: tot }); }); bad = n < files.length; }
        catch { bad = true; }
      }
      toast(bad ? t("Order sent, but some photos didn't upload — tap Add photos on the order to try again.")
        : r.dealer ? t('Parts order emailed to') + ' ' + r.dealer : t(kind === 'parts' ? 'Parts order sent to the office' : 'Body shop request sent to the office'), bad);
      location.hash = '#/job/' + jobId;
    } catch (err) { fail(err); btn.disabled = false; btn.textContent = t('Send'); }
  };
}


// ---------- labor timer + repair order lines ----------
let TECH_LINES = 'mine';
const fmtClock = h => { const m = Math.max(0, Math.round(h * 60)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
let timerTick = null;
function timerCard(s, showJob) {
  return `<div class="card tech-timer on" data-started="${esc(s.started_at)}">
    <div class="top"><div><div style="font-weight:800">${showJob ? t('⏱ Working on {job}', { job: esc(s.job_no || '') }) : t('⏱ Working on this car')}</div>
      <div class="sub">${showJob && s.vehicle ? esc(s.vehicle) + ' · ' : ''}${s.line ? esc(s.line) : t('Whole job')} · ${t('since {time}', { time: new Date(s.started_at).toLocaleTimeString(DCLang.locale, { hour: 'numeric', minute: '2-digit' }) })}</div></div>
      <div class="tech-clock" data-clock>${fmtClock(s.hours)}</div></div>
    <div class="btn-row" style="margin-top:10px">${showJob ? `<a class="btn" href="#/job/${s.job_id}">${t('Open car')}</a>` : ''}<button class="danger" data-timer-stop="${s.id}">${t('■ Stop')}</button></div>
    ${s.long ? `<div class="sub" style="margin-top:8px;color:var(--red)">${t('This has been running over 12 hours. If you forgot to stop it, stop it now and tell the office the real time.')}</div>` : ''}</div>`;
}
function bindTimer(running, after) {
  clearInterval(timerTick);
  const el = document.querySelector('.tech-timer.on [data-clock]');
  if (el && running) timerTick = setInterval(() => {
    if (!document.body.contains(el)) return clearInterval(timerTick);
    el.textContent = fmtClock((Date.now() - Date.parse(running.started_at)) / 3600e3);
  }, 20000);
  document.querySelectorAll('[data-timer-stop]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await api('POST', `/api/labor/${b.dataset.timerStop}/stop`); toast(t('Timer stopped')); after(); } catch (err) { b.disabled = false; fail(err); }
  });
}
function techTimerSection(j, ro) {
  const r = ro.running;
  if (r && r.job_id === j.id) return timerCard(r, false);
  return `${r ? `<div class="hint">${t('Your timer is running on <b>{job}</b>. Starting here stops that one.', { job: esc(r.job_no || t('another car')) })}</div>` : ''}
    <button class="big primary" id="tstart" style="margin-bottom:10px">${t('▶ Start working on this car')}</button>
    ${ro.my_hours ? `<div class="sub" style="margin:-4px 4px 10px">${t('You\'ve clocked {time} on this car so far.', { time: fmtClock(ro.my_hours) })}</div>` : ''}`;
}
function techLinesSection(ro) {
  const r = ro.running;
  const card = l => l.kind === 'section' ? `<div class="tech-sect">${esc(l.description)}</div>` : `<div class="card tech-line ${l.status}" data-line="${l.id}">
    <div class="top"><div style="font-weight:700">${esc(l.description)}</div><span class="badge ${l.status === 'done' ? 'b-ok' : l.status === 'doing' ? 'b-soon' : 'b-gray'}">${esc(tv(ro.statuses[l.status] || l.status))}</span></div>
    <div class="sub">${esc(tv(l.kind_label))}${l.operation && l.operation !== l.kind_label ? ' · ' + esc(l.operation) : ''}${l.hours ? ` · ${l.hours} h` : ''}${l.part_num ? ` · ${t('part #{num}', { num: esc(l.part_num) })}` : ''}${l.has_part && l.part_status_label ? ` · <b>${esc(tv(l.part_status_label))}</b>` : ''}</div>
    <div class="sub">${l.tech ? (l.mine ? t('Yours') : esc(l.tech)) : t('Not assigned — doing it makes it yours')}${l.actual_hours ? ` · ${t('{time} clocked', { time: fmtClock(l.actual_hours) })}` : ''}</div>
    ${l.note ? `<div class="sub tech-note">📏 ${esc(l.note)}</div>` : ''}${l.notes ? `<div class="sub">📝 ${esc(l.notes)}</div>` : ''}
    ${!l.tech || l.mine ? `<div class="btn-row" style="margin-top:10px">
      ${l.status !== 'done' && !(r && r.line_id === l.id) ? `<button data-work="${l.id}">${t('▶ Work on this')}</button>` : ''}
      ${l.status !== 'done' ? `<button class="primary" data-done="${l.id}">${t('✓ Done')}</button>` : `<button data-undo="${l.id}">${t('Not done yet')}</button>`}</div>` : ''}
  </div>`;
  const hasMine = ro.lines.some(l => l.work && l.mine);
  const showAll = !hasMine || TECH_LINES === 'all';
  // only my lines (and unassigned ones), keeping a heading only when something under it is shown
  const shown = showAll ? ro.lines : ro.lines.filter((l, i, a) => {
    if (l.work) return l.mine || !l.tech;
    for (let k = i + 1; k < a.length && a[k].kind !== 'section'; k++) if (a[k].mine || !a[k].tech) return true;
    return false;
  });
  const mineLeft = ro.lines.filter(l => l.work && l.mine && l.status !== 'done').length;
  const left = ro.lines.filter(l => l.work && l.status !== 'done').length;
  return `<h2>${hasMine ? t('Repair order · {n} of yours to go', { n: mineLeft }) : left ? t('Repair order · {n} to go', { n: left }) : t('Repair order · all done ✓')}</h2>
    ${hasMine ? `<div class="btn-row" style="margin-bottom:10px"><button data-lines="mine" class="${showAll ? '' : 'primary'}">${t('My lines')}</button><button data-lines="all" class="${showAll ? 'primary' : ''}">${t('All lines ({n})', { n: ro.lines.filter(l => l.work).length })}</button></div>` : ''}
    ${shown.map(card).join('')}`;
}
function bindTechRepair(j, ro, after) {
  const start = async lineId => {
    try { const r = await api('POST', `/api/tech/jobs/${j.id}/labor/start`, lineId ? { line_id: lineId } : {}); toast(t(r.stopped?.length ? 'Timer moved to this car' : 'Timer started')); after(); } catch (err) { fail(err); }
  };
  document.getElementById('tstart')?.addEventListener('click', e => { e.currentTarget.disabled = true; start(null); });
  document.querySelectorAll('[data-work]').forEach(b => b.onclick = () => { b.disabled = true; start(Number(b.dataset.work)); });
  const setStatus = async (id, status) => { try { await api('PATCH', `/api/tech/ro-lines/${id}`, { status }); toast(t(status === 'done' ? 'Marked done ✓' : 'Saved')); after(); } catch (err) { fail(err); } };
  document.querySelectorAll('[data-done]').forEach(b => b.onclick = () => { b.disabled = true; setStatus(Number(b.dataset.done), 'done'); });
  document.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => setStatus(Number(b.dataset.undo), 'doing'));
  document.querySelectorAll('[data-lines]').forEach(b => b.onclick = () => { TECH_LINES = b.dataset.lines; after(); });
  bindTimer(ro.running && ro.running.job_id === j.id ? ro.running : null, after);
}

// Dent count sheet on the phone
async function renderTechCount(jobId, sheetId) {
  header(t('Dent count'), '#/job/' + jobId);
  $app.innerHTML = `<div id="cs-mount"></div><h2>${t('Against the CCC estimate')}</h2><div class="card" id="cs-cmp"></div>`;
  await DCCount.mount(document.getElementById('cs-mount'), sheetId, { back: '#/job/' + jobId, onChange: () => renderTechCount(jobId, sheetId).catch(fail) });
  document.getElementById('cs-cmp').innerHTML = await DCCount.compareHtml(sheetId);
}


// ---------- finish photos: live camera only, taken when the repair is done ----------
// There is no file picker here on purpose: the photo comes straight off the camera's live picture, so it can't come from the gallery.
function finishCard(j, fin) {
  return `<a class="card finish-card ${fin.complete ? 'done' : ''}" href="#/job/${j.id}/finish">
    <div class="top"><div style="font-weight:800">${t('📸 Finish photos')}</div><span class="badge ${fin.complete ? 'b-ok' : fin.done ? 'b-soon' : 'b-gray'}">${t('{done} of {total}', { done: fin.done, total: fin.total })}</span></div>
    <div class="sub">${t(fin.complete ? 'All taken ✓ — tap to see or retake one.' : fin.waived ? 'Waived by the office for this car.' : 'Required before the car can be marked ready to deliver. Live photos with the app camera.')}</div></a>`;
}

async function renderTechFinish(jobId) {
  const [j, fin] = await Promise.all([api('GET', '/api/tech/jobs/' + jobId), api('GET', `/api/tech/jobs/${jobId}/finish`)]);
  header(t('Finish photos'), '#/job/' + jobId);
  const byShot = Object.fromEntries(fin.photos.map(p => [p.shot, p]));
  const when = iso => new Date(iso).toLocaleString(DCLang.locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  $app.innerHTML = `
    <div class="card"><div class="name">${esc(custCar(j))}</div><div class="sub">${esc(j.number)} · ${esc(j.customer_name || '')}</div>
      <div style="margin-top:8px"><span class="badge ${fin.complete ? 'b-ok' : 'b-soon'}">${t('{done} of {total} taken', { done: fin.done, total: fin.total })}</span></div></div>
    <div class="hint">${t('Take these <b>now, with the car in front of you</b>. The app opens the camera itself — photos can\'t be picked from your gallery. Each one is stamped with the job, the part, the time and your name.')}</div>
    ${fin.complete ? '' : `<button class="big primary" id="fin-go" style="margin-bottom:12px">${t(fin.done ? '📷 Take the rest ({n} to go)' : '📷 Start taking photos ({n} to go)', { n: fin.total - fin.done })}</button>`}
    <div class="shots">${fin.shots.map(s => { const p = byShot[s]; return `<button class="shot ${p ? 'has' : ''}" data-shot="${esc(s)}">
      ${p ? `<img loading="lazy" src="${p.url}" alt=""><span class="state badge b-ok">✓</span>` : '<span class="cam">📷</span>'}
      <span class="lbl">${esc(tv(s))}${p ? ` · ${esc(when(p.taken_at))}` : ''}</span></button>`; }).join('')}</div>
    <div class="sub" style="margin:10px 4px">${t('Tap a photo to retake it. The office sees every photo with the time it was taken.')}</div>`;
  const shoot = list => finishCamera(j, fin.shots, list, () => renderTechFinish(jobId).catch(fail));
  document.getElementById('fin-go')?.addEventListener('click', () => shoot(fin.missing));
  $app.querySelectorAll('[data-shot]').forEach(b => b.onclick = () => shoot([b.dataset.shot]));
}

// Full-screen live viewfinder. Walks through `queue` one shot at a time; uploads each as soon as it's accepted.
async function finishCamera(j, allShots, queue, done) {
  if (!navigator.mediaDevices?.getUserMedia) return toast(t('This phone\'s browser can\'t open the camera here. Update the browser or use Chrome / Safari.'), true);
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    return toast(e.name === 'NotAllowedError' ? t('Camera is blocked. Allow camera access for this site in your browser settings, then try again.') : t('Couldn\'t open the camera: {msg}', { msg: e.message }), true);
  }
  let gps = null;
  navigator.geolocation?.getCurrentPosition(p => { gps = p.coords; }, () => {}, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  const ov = document.createElement('div');
  ov.className = 'fcam';
  ov.innerHTML = `<div class="fcam-top"><button class="fcam-x" aria-label="Close">✕</button><div><div class="fcam-shot"></div><div class="fcam-n"></div></div></div>
    <video playsinline muted autoplay></video><img class="fcam-prev hidden" alt="">
    <div class="fcam-bar"><button class="fcam-retake hidden">${t('Retake')}</button><button class="fcam-snap" aria-label="${t('Take photo')}"></button><button class="fcam-use primary hidden">${t('Use photo ✓')}</button></div>`;
  document.body.appendChild(ov);
  const video = ov.querySelector('video'), prev = ov.querySelector('.fcam-prev');
  const snap = ov.querySelector('.fcam-snap'), use = ov.querySelector('.fcam-use'), retake = ov.querySelector('.fcam-retake');
  video.srcObject = stream;
  let i = 0, shot = null, closed = false, changed = false;
  const close = () => { if (closed) return; closed = true; stream.getTracks().forEach(t => t.stop()); ov.remove(); window.removeEventListener('hashchange', close); if (prev.src) URL.revokeObjectURL(prev.src); if (changed) done(); };
  window.addEventListener('hashchange', close);
  ov.querySelector('.fcam-x').onclick = close;
  const show = () => {
    ov.querySelector('.fcam-shot').textContent = tv(queue[i]);
    ov.querySelector('.fcam-n').textContent = queue.length > 1 ? t('{i} of {n}', { i: i + 1, n: queue.length }) : t('Shot {i} of {n}', { i: allShots.indexOf(queue[i]) + 1, n: allShots.length });
    prev.classList.add('hidden'); video.classList.remove('hidden');
    snap.classList.remove('hidden'); use.classList.add('hidden'); retake.classList.add('hidden'); use.disabled = false; use.textContent = t('Use photo ✓');
    shot = null;
  };
  snap.onclick = async () => {
    if (!video.videoWidth) return toast(t('Camera is still starting…'), true);
    const at = Date.now(), t0 = performance.now();
    const blob = await stampFrame(video, [j.number, queue[i]].filter(Boolean).join(' · '), `${new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })} · ${ME.name}`);
    shot = { blob, t0, w: blob.w, h: blob.h };
    if (prev.src) URL.revokeObjectURL(prev.src);
    prev.src = URL.createObjectURL(blob);
    prev.classList.remove('hidden'); video.classList.add('hidden');
    snap.classList.add('hidden'); use.classList.remove('hidden'); retake.classList.remove('hidden');
  };
  retake.onclick = show;
  use.onclick = async () => {
    if (!shot) return;
    use.disabled = true; use.textContent = t('Saving…');
    try {
      for (let attempt = 0; ; attempt++) {
        const q = new URLSearchParams({ shot: queue[i], src: 'live', age_ms: Math.round(performance.now() - shot.t0), w: shot.w, h: shot.h,
          ...(gps ? { lat: gps.latitude, lng: gps.longitude, acc: Math.round(gps.accuracy) } : {}) });
        try { await api('POST', `/api/tech/jobs/${j.id}/finish-photos?${q}`, null, shot.blob); break; }
        catch (e) { if (attempt >= 2 || !/Failed to fetch|network|5\d\d/i.test(e.message)) throw e; await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); }
      }
      changed = true;
      if (navigator.vibrate) navigator.vibrate(60);
      if (++i >= queue.length) { toast(t(queue.length > 1 ? 'Finish photos saved ✓' : 'Photo saved ✓')); return close(); }
      toast(t('Saved — next: {shot}', { shot: tv(queue[i]) }));
      show();
    } catch (e) { use.disabled = false; use.textContent = t('Use photo ✓'); fail(e); }
  };
  show();
}

// Grab the current camera frame (max 1600 px) and burn a label strip into the bottom of it
function stampFrame(video, line1, line2) {
  const w = video.videoWidth, h = video.videoHeight, s = Math.min(1, 1600 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  const g = c.getContext('2d');
  g.drawImage(video, 0, 0, c.width, c.height);
  const fs = Math.max(14, Math.round(c.width / 45)), pad = Math.round(fs * 0.6), bh = fs * 2 + pad * 3;
  g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, c.height - bh, c.width, bh);
  g.fillStyle = '#ffdd00'; g.font = `800 ${fs}px -apple-system, Segoe UI, Roboto, Arial, sans-serif`; g.textBaseline = 'top';
  g.fillText(line1, pad, c.height - bh + pad);
  g.fillStyle = '#fff'; g.font = `600 ${fs}px -apple-system, Segoe UI, Roboto, Arial, sans-serif`;
  g.fillText(line2 + ' · live camera', pad, c.height - bh + pad * 2 + fs);
  return new Promise(ok => c.toBlob(b => { b.w = c.width; b.h = c.height; ok(b); }, 'image/jpeg', 0.85));
}


// ---------- QC checklist: every item ticked (or N/A) at the end of the job ----------
function qcCard(j, qc) {
  return `<a class="card finish-card ${qc.complete ? 'done' : ''}" href="#/job/${j.id}/qc">
    <div class="top"><div style="font-weight:800">${t('✅ QC checklist')}</div><span class="badge ${qc.complete ? 'b-ok' : qc.done ? 'b-soon' : 'b-gray'}">${t('{done} of {total}', { done: qc.done, total: qc.total })}</span></div>
    <div class="sub">${t(qc.complete ? 'Every item checked ✓' : 'Go through the car and tick off each item.')}</div></a>`;
}
const QC_OPEN = new Set();
async function renderTechQc(jobId) {
  const [j, qc] = await Promise.all([api('GET', '/api/tech/jobs/' + jobId), api('GET', `/api/tech/jobs/${jobId}/qc`)]);
  header(t('QC checklist'), '#/job/' + jobId);
  const groups = [];
  for (const it of qc.items) {
    const k = it.item.indexOf(' — '), sec = k > 0 ? it.item.slice(0, k) : 'Other', label = k > 0 ? it.item.slice(k + 3) : it.item;
    let g = groups.find(x => x.sec === sec); if (!g) groups.push(g = { sec, items: [] });
    it.label = label; g.items.push(it);
  }
  const draw = () => {
    const done = qc.items.filter(i => i.state).length;
    $app.innerHTML = `<div class="card"><div class="name">${esc(custCar(j))}</div><div class="sub">${esc(j.number)} · ${esc(j.customer_name || '')}</div>
      <div style="margin-top:8px"><span class="badge ${done === qc.total ? 'b-ok' : 'b-soon'}">${t('{done} of {total} checked', { done, total: qc.total })}</span></div></div>
      ${groups.map((g, gi) => { const gd = g.items.filter(i => i.state).length, open = QC_OPEN.has(g.sec) || gd < g.items.length && !QC_OPEN.has('!' + g.sec);
        return `<div class="card qc-grp"><button class="qc-head" data-g="${gi}"><span>${gd === g.items.length ? '✅' : '⬜'} ${esc(tv(g.sec))}</span><span class="badge ${gd === g.items.length ? 'b-ok' : 'b-gray'}">${gd}/${g.items.length}</span></button>
        ${open ? g.items.map(i => `<div class="qc-row ${i.state || ''}"><button class="qc-tick" data-item="${esc(i.item)}" data-state="${i.state === 'ok' ? '' : 'ok'}">${i.state === 'ok' ? '✓' : ''}</button>
          <div class="qc-lbl">${esc(tv(i.label))}${i.state === 'na' ? ` <span class="badge b-gray">${t('N/A')}</span>` : ''}</div>
          <button class="qc-na" data-item="${esc(i.item)}" data-state="${i.state === 'na' ? '' : 'na'}">${t(i.state === 'na' ? 'Undo' : 'N/A')}</button></div>`).join('') : ''}</div>`; }).join('')}
      <a class="btn big" href="#/job/${jobId}">${t('Done')}</a>`;
    $app.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { const g = groups[b.dataset.g], open = !!b.parentNode.querySelector('.qc-row');
      QC_OPEN.delete(g.sec); QC_OPEN.delete('!' + g.sec); QC_OPEN.add(open ? '!' + g.sec : g.sec); draw(); });
    $app.querySelectorAll('[data-item]').forEach(b => b.onclick = async () => {
      const it = qc.items.find(x => x.item === b.dataset.item), prev = it.state, y = window.scrollY;
      it.state = b.dataset.state || null; draw(); window.scrollTo(0, y);
      try { await api('PUT', `/api/tech/jobs/${jobId}/qc`, { item: it.item, state: it.state }); }
      catch (e) { it.state = prev; draw(); window.scrollTo(0, y); fail(e); }
    });
  };
  draw();
}
