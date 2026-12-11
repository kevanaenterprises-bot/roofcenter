// Careers: the info sheet (careers.html) and the questionnaire (apply.html).
(function () {
  const $ = id => document.getElementById(id);
  const showErr = (el, msg) => { el.textContent = msg; el.hidden = !msg; if (msg) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  async function postJSON(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again or call 1-800-87-DENTS.');
    return j;
  }

  // ---------- Step 1: info sheet ----------
  const info = $('info-form');
  if (info) {
    info.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('info-btn'), err = $('info-err');
      const body = Object.fromEntries(new FormData(info).entries());
      showErr(err, '');
      btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const r = await postJSON('/api/public/careers/apply', body);
        $('done-name').textContent = r.first_name || body.first_name;
        info.hidden = true; $('info-done').hidden = false;
      } catch (x) { showErr(err, x.message); }
      btn.disabled = false; btn.textContent = 'Send and get the questionnaire';
    });
  }

  // ---------- Step 2: questionnaire ----------
  const qBox = $('q-box');
  if (!qBox) return;
  const token = new URLSearchParams(location.search).get('t') || '';
  const api = `/api/public/careers/q/${encodeURIComponent(token)}`;
  const uploaded = { resume: false, video: false };

  function field(q) {
    const wrap = document.createElement('div');
    wrap.className = 'fld';
    const label = document.createElement('span');
    label.textContent = q.label;
    if (!q.required) { const i = document.createElement('i'); i.textContent = ' (optional)'; label.append(i); }
    wrap.append(label);
    if (q.type === 'choice') {
      const box = document.createElement('div'); box.className = 'choices'; box.setAttribute('role', 'radiogroup');
      for (const o of q.options) {
        const l = document.createElement('label'), r = document.createElement('input');
        r.type = 'radio'; r.name = q.id; r.value = o;
        l.append(r, document.createTextNode(o)); box.append(l);
      }
      wrap.append(box);
    } else {
      const el = document.createElement(q.type === 'long' ? 'textarea' : 'input');
      el.name = q.id; el.maxLength = q.type === 'long' ? 3000 : 200;
      const l = document.createElement('label'); l.className = 'fld'; l.append(label, el);
      return l;
    }
    return wrap;
  }

  function upload(kind, file) {
    const bar = $(kind + '-bar'), done = $(kind + '-done'), err = $('q-err');
    showErr(err, '');
    done.hidden = true; bar.hidden = false; bar.firstElementChild.style.width = '0';
    return new Promise(resolve => {
      const x = new XMLHttpRequest();
      x.open('POST', `${api}/file?kind=${kind}&name=${encodeURIComponent(file.name || kind)}`);
      x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      x.upload.onprogress = e => { if (e.lengthComputable) bar.firstElementChild.style.width = Math.round(100 * e.loaded / e.total) + '%'; };
      x.onload = () => {
        bar.hidden = true;
        let j = {}; try { j = JSON.parse(x.responseText); } catch {}
        if (x.status >= 200 && x.status < 300) { uploaded[kind] = true; done.textContent = '✓ Uploaded: ' + (j.name || file.name); done.hidden = false; }
        else { uploaded[kind] = false; showErr(err, j.error || (x.status === 413 ? 'That file is too large.' : 'The upload didn\'t go through. Please try again.')); }
        resolve();
      };
      x.onerror = () => { bar.hidden = true; showErr(err, 'The upload didn\'t go through. Check your connection and try again.'); resolve(); };
      x.send(file);
    });
  }

  let busy = 0;
  for (const kind of ['resume', 'video']) {
    $(kind + '-file').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      const max = Number($(kind + '-max').textContent) * 1024 * 1024;
      if (max && f.size > max) {
        e.target.value = '';
        return showErr($('q-err'), kind === 'video'
          ? `That video is ${Math.round(f.size / 1048576)} MB; the limit is ${max / 1048576} MB. Record a shorter one, or upload it to YouTube or Google Drive and paste the link below.`
          : `That file is ${Math.round(f.size / 1048576)} MB; the limit is ${max / 1048576} MB.`);
      }
      busy++; await upload(kind, f); busy--;
    });
  }

  fetch(api).then(async r => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'This questionnaire link isn\'t valid.');
    return j;
  }).then(d => {
    if (d.submitted) { $('q-done').hidden = false; $('q-lead').hidden = true; return; }
    $('q-title').textContent = `Hi ${d.first_name}, here's your questionnaire`;
    $('resume-max').textContent = d.resume_max_mb; $('video-max').textContent = d.video_max_mb;
    $('video-prompt').textContent = d.video_prompt;
    const box = $('q-fields');
    for (const q of d.questions) box.append(field(q));
    if (d.resume) { uploaded.resume = true; $('resume-done').textContent = '✓ Uploaded: ' + d.resume; $('resume-done').hidden = false; }
    if (d.video) { uploaded.video = true; $('video-done').textContent = '✓ Uploaded: ' + d.video; $('video-done').hidden = false; }
    qBox.hidden = false;

    $('q-form').addEventListener('submit', async e => {
      e.preventDefault();
      const err = $('q-err'), btn = $('q-btn');
      if (busy) return showErr(err, 'Please wait for your upload to finish.');
      const fd = new FormData(e.target), answers = {};
      for (const q of d.questions) answers[q.id] = (fd.get(q.id) || '').toString();
      const missing = d.questions.find(q => q.required && !answers[q.id].trim());
      if (missing) return showErr(err, 'Please answer: ' + missing.label);
      if (!uploaded.resume) return showErr(err, 'Please upload your resume.');
      const link = $('video-link').value.trim();
      if (!uploaded.video && !link) return showErr(err, 'Please upload your video or paste a link to it.');
      showErr(err, '');
      btn.disabled = true; btn.textContent = 'Sending…';
      try {
        await postJSON(`${api}/submit`, { answers, video_link: link });
        qBox.hidden = true; $('q-lead').hidden = true; $('q-done').hidden = false;
        $('q-title').textContent = 'Thank you!';
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (x) { showErr(err, x.message); }
      btn.disabled = false; btn.textContent = 'Send my application';
    });
  }).catch(x => { $('q-lead').hidden = true; showErr($('q-load-err'), x.message + ' Questions? Call or text 1-800-87-DENTS.'); });
})();
