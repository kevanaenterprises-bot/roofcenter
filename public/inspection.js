// Office copy of the tech's end-of-job inspection sheet: the QC checklist and the live finish photos.
// For when someone in the office is helping the tech. Photos still come only from the live camera (no file picker),
// and everything done here is marked "(office)" with the person's name.
async function renderQcSheet(jobId) {
  const [j, fin, qc] = await Promise.all([api('GET', '/api/jobs/' + jobId), api('GET', `/api/jobs/${jobId}/finish-photos`), api('GET', `/api/jobs/${jobId}/qc`)]);
  const byShot = Object.fromEntries(fin.photos.map(p => [p.shot, p]));
  const groups = [];
  for (const it of qc.items) {
    const k = it.item.indexOf(' — '), sec = k > 0 ? it.item.slice(0, k) : 'Other';
    it.label = k > 0 ? it.item.slice(k + 3) : it.item;
    let g = groups.find(x => x.sec === sec); if (!g) groups.push(g = { sec, items: [] });
    g.items.push(it);
  }
  const car = [j.cust_year, j.cust_make, j.cust_model].filter(Boolean).join(' ') || j.vehicle || '';
  const draw = () => {
    const qd = qc.items.filter(i => i.state).length;
    $app.innerHTML = `
      <div class="toolbar"><div style="flex:1"><a href="#/jobs/${j.id}" class="muted">← ${esc(j.job_no || j.number || '')} ${esc(j.customer_name || '')}</a>
        <h1 style="margin:4px 0 0">Inspection sheet</h1><div class="muted">${esc(car)}${j.tech ? ` · Tech: ${esc(j.tech)}` : ''}</div></div>
        <a class="btn" href="#/jobs">Back to Customers</a></div>
      <div class="card"><div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">📸 Finish photos</h2>
          ${fin.waived ? badge('retired', 'Waived') : badge(fin.complete ? 'ok' : fin.done ? 'soon' : 'missing', `${fin.done} of ${fin.total}`)}
          ${!fin.complete && !fin.waived ? `<button class="primary" id="in-go">📷 Take the ${fin.done ? 'rest' : 'photos'} (${fin.total - fin.done})</button>` : ''}</div>
        <p class="help" style="margin-top:0">Opens this device's camera — use a phone or tablet at the car. Photos can't be picked from files; each is stamped with the job, part, time and your name. Required before the car can be set to READY TO DELIVER.</p>
        <div class="insp-shots">${fin.shots.map(s => { const p = byShot[s]; return `<button class="insp-shot ${p ? 'has' : ''}" data-shot="${esc(s)}">
          ${p ? `<img src="${p.url}" loading="lazy" alt="">` : '<span class="cam">📷</span>'}
          <span class="lbl">${esc(s)}${p ? `<small>${fmtStamp(p.taken_at)} · ${esc(p.user_name || '')} — tap to retake</small>` : '<small>Not taken</small>'}</span></button>`; }).join('')}</div></div>
      <div class="card"><div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0;flex:1">✅ QC checklist</h2>${badge(qd === qc.total ? 'ok' : qd ? 'soon' : 'missing', `${qd} of ${qc.total}`)}</div>
        <div class="insp-qc">${groups.map(g => { const gd = g.items.filter(i => i.state).length; return `<div class="insp-grp"><h3><span>${esc(g.sec)}</span><span class="muted">${gd}/${g.items.length}</span></h3>
          ${g.items.map(i => `<div class="insp-row ${i.state || ''}"><button class="tick" data-item="${esc(i.item)}" data-state="${i.state === 'ok' ? '' : 'ok'}" title="${i.state === 'ok' ? 'Uncheck' : 'Check'}">${i.state === 'ok' ? '✓' : ''}</button>
            <span class="txt">${esc(i.label)}${i.state === 'na' ? ' <span class="muted">(N/A)</span>' : ''}</span>${i.state ? `<span class="who">${esc(i.user_name || '')}</span>` : ''}
            <button class="na-btn" data-item="${esc(i.item)}" data-state="${i.state === 'na' ? '' : 'na'}">${i.state === 'na' ? 'Undo' : 'N/A'}</button></div>`).join('')}</div>`; }).join('')}</div></div>`;
    document.getElementById('in-go')?.addEventListener('click', () => shoot(fin.missing));
    $app.querySelectorAll('[data-shot]').forEach(b => b.onclick = () => shoot([b.dataset.shot]));
    $app.querySelectorAll('[data-item]').forEach(b => b.onclick = async () => {
      const it = qc.items.find(x => x.item === b.dataset.item), prev = { state: it.state, user_name: it.user_name }, y = window.scrollY;
      it.state = b.dataset.state || null; it.user_name = it.state ? ME.name + ' (office)' : null; draw(); window.scrollTo(0, y);
      try { await api('PUT', `/api/tech/jobs/${jobId}/qc`, { item: it.item, state: it.state }); }
      catch (e) { Object.assign(it, prev); draw(); window.scrollTo(0, y); fail(e); }
    });
  };
  const shoot = list => officeCamera(j, fin.shots, list, () => renderQcSheet(jobId).catch(fail));
  draw();
}

async function officeCamera(j, allShots, queue, done) {
  if (!navigator.mediaDevices?.getUserMedia) return toast("This browser can't open a camera here. Use a phone or tablet with Chrome or Safari.", true);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }); }
  catch (e) { return toast(e.name === 'NotAllowedError' ? 'Camera is blocked. Allow camera access for this site in the browser settings, then try again.' : e.name === 'NotFoundError' ? 'This device has no camera. Open this page on a phone or tablet.' : "Couldn't open the camera: " + e.message, true); }
  let gps = null;
  navigator.geolocation?.getCurrentPosition(p => { gps = p.coords; }, () => {}, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  const ov = document.createElement('div'); ov.className = 'fcam';
  ov.innerHTML = `<div class="fcam-top"><button class="fcam-x" aria-label="Close">✕</button><div><div class="fcam-shot"></div><div class="fcam-n"></div></div></div>
    <video playsinline muted autoplay></video><img class="fcam-prev hidden" alt="">
    <div class="fcam-bar"><button class="fcam-retake hidden">Retake</button><button class="fcam-snap" aria-label="Take photo"></button><button class="fcam-use primary hidden">Use photo ✓</button></div>`;
  document.body.appendChild(ov);
  const video = ov.querySelector('video'), prev = ov.querySelector('.fcam-prev'), snap = ov.querySelector('.fcam-snap'), use = ov.querySelector('.fcam-use'), retake = ov.querySelector('.fcam-retake');
  video.srcObject = stream;
  let i = 0, shot = null, closed = false, changed = false;
  const close = () => { if (closed) return; closed = true; stream.getTracks().forEach(t => t.stop()); ov.remove(); window.removeEventListener('hashchange', close); if (prev.src) URL.revokeObjectURL(prev.src); if (changed) done(); };
  window.addEventListener('hashchange', close);
  ov.querySelector('.fcam-x').onclick = close;
  const show = () => {
    ov.querySelector('.fcam-shot').textContent = queue[i];
    ov.querySelector('.fcam-n').textContent = queue.length > 1 ? `${i + 1} of ${queue.length}` : `Shot ${allShots.indexOf(queue[i]) + 1} of ${allShots.length}`;
    prev.classList.add('hidden'); video.classList.remove('hidden'); snap.classList.remove('hidden'); use.classList.add('hidden'); retake.classList.add('hidden');
    use.disabled = false; use.textContent = 'Use photo ✓'; shot = null;
  };
  snap.onclick = async () => {
    if (!video.videoWidth) return toast('Camera is still starting…', true);
    const at = Date.now(), t0 = performance.now();
    const blob = await officeStamp(video, [j.job_no || j.number, queue[i]].filter(Boolean).join(' · '),
      `${new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })} · ${ME.name} (office)`);
    shot = { blob, t0 };
    if (prev.src) URL.revokeObjectURL(prev.src);
    prev.src = URL.createObjectURL(blob); prev.classList.remove('hidden'); video.classList.add('hidden');
    snap.classList.add('hidden'); use.classList.remove('hidden'); retake.classList.remove('hidden');
  };
  retake.onclick = show;
  use.onclick = async () => {
    if (!shot) return;
    use.disabled = true; use.textContent = 'Saving…';
    try {
      const q = new URLSearchParams({ shot: queue[i], src: 'live', age_ms: Math.round(performance.now() - shot.t0), w: shot.blob.w, h: shot.blob.h,
        ...(gps ? { lat: gps.latitude, lng: gps.longitude, acc: Math.round(gps.accuracy) } : {}) });
      const res = await fetch(`/api/tech/jobs/${j.id}/finish-photos?${q}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: shot.blob });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Upload failed');
      changed = true;
      if (++i >= queue.length) { toast(queue.length > 1 ? 'Finish photos saved ✓' : 'Photo saved ✓'); return close(); }
      toast(`Saved — next: ${queue[i]}`); show();
    } catch (e) { use.disabled = false; use.textContent = 'Use photo ✓'; fail(e); }
  };
  show();
}

function officeStamp(video, line1, line2) {
  const w = video.videoWidth, h = video.videoHeight, s = Math.min(1, 1600 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  const g = c.getContext('2d'); g.drawImage(video, 0, 0, c.width, c.height);
  const fs = Math.max(14, Math.round(c.width / 45)), pad = Math.round(fs * 0.6), bh = fs * 2 + pad * 3;
  g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, c.height - bh, c.width, bh);
  g.fillStyle = '#ffdd00'; g.font = `800 ${fs}px -apple-system, Segoe UI, Roboto, Arial, sans-serif`; g.textBaseline = 'top';
  g.fillText(line1, pad, c.height - bh + pad);
  g.fillStyle = '#fff'; g.font = `600 ${fs}px -apple-system, Segoe UI, Roboto, Arial, sans-serif`;
  g.fillText(line2 + ' · live camera', pad, c.height - bh + pad * 2 + fs);
  return new Promise(ok => c.toBlob(b => { b.w = c.width; b.h = c.height; ok(b); }, 'image/jpeg', 0.85));
}
