// VIN scanner + lookup, shared by the valet app and the office console.
// Scans the VIN barcode (door jamb = Code 39, windshield = Data Matrix/QR) with the phone camera, then looks the VIN up.
// Uses the phone's built-in barcode reader when it has one (Android Chrome), otherwise the ZXing library (iPhone).
window.DCVin = (() => {
  const css = document.createElement('style');
  css.textContent = `
  .vin-ov { position: fixed; inset: 0; z-index: 9999; background: #0b0f17; color: #fff; display: flex; flex-direction: column; font-family: inherit; }
  .vin-top { display: flex; justify-content: space-between; align-items: center; padding: max(12px, env(safe-area-inset-top)) 16px 10px; font-size: 17px; }
  .vin-x { background: rgba(255,255,255,.15); color: #fff; border: 0; border-radius: 50%; width: 38px; height: 38px; font-size: 18px; }
  .vin-cam { position: relative; flex: 1; overflow: hidden; background: #000; }
  .vin-cam video { width: 100%; height: 100%; object-fit: cover; }
  .vin-box { position: absolute; left: 6%; right: 6%; top: 30%; bottom: 30%; border: 3px solid #ffd400; border-radius: 12px; box-shadow: 0 0 0 9999px rgba(0,0,0,.45); }
  .vin-box i { position: absolute; left: 4%; right: 4%; top: 50%; height: 2px; background: rgba(255,60,60,.85); animation: vinline 1.6s ease-in-out infinite alternate; }
  @keyframes vinline { from { transform: translateY(-40px); } to { transform: translateY(40px); } }
  .vin-tip { padding: 12px 16px 4px; font-size: 14.5px; line-height: 1.4; color: #dfe3ea; text-align: center; }
  .vin-status { min-height: 22px; padding: 2px 16px; text-align: center; font-size: 14px; color: #ffd400; }
  .vin-status.bad { color: #ff9b9b; }
  .vin-bar { display: flex; gap: 10px; justify-content: center; padding: 8px 16px; }
  .vin-bar button { background: rgba(255,255,255,.14); color: #fff; border: 1px solid rgba(255,255,255,.25); border-radius: 10px; padding: 10px 16px; font-size: 15px; }
  .vin-bar button.on { background: #ffd400; color: #111; }
  .vin-manual { display: flex; gap: 8px; padding: 6px 16px max(16px, env(safe-area-inset-bottom)); }
  .vin-manual[hidden] { display: none; }
  .vin-manual input { flex: 1; font-size: 17px; padding: 11px; border-radius: 10px; border: 0; text-transform: uppercase; letter-spacing: 1px; margin: 0; }
  .vin-manual button { background: #ffd400; color: #111; border: 0; border-radius: 10px; padding: 0 16px; font-weight: 700; font-size: 15px; }
  .vin-field { display: flex; gap: 6px; align-items: stretch; }
  .vin-field input { flex: 1; min-width: 0; }
  .vin-scan-btn { white-space: nowrap; padding: 0 10px; }
  .vin-out.ok { color: #1f7a3f; } .vin-out.bad, .vin-out .bad { color: #b42318; }
  .vin-result { font-size: 20px; font-weight: 800; margin-bottom: 8px; } .vin-result.good { color: #1f7a3f; } .vin-result.bad { color: #b42318; }`;
  document.head.appendChild(css);
  const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
  const TRANS = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
  const W = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  const checkOk = v => { let s = 0; for (let i = 0; i < 17; i++) s += (/\d/.test(v[i]) ? +v[i] : TRANS[v[i]]) * W[i]; const r = s % 11; return v[8] === (r === 10 ? 'X' : String(r)); };
  function clean(raw) {
    let s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.length === 18 && s[0] === 'I') s = s.slice(1);
    const pick = str => { const w = []; for (let i = 0; i + 17 <= str.length; i++) { const x = str.slice(i, i + 17); if (VIN_RE.test(x)) w.push(x); } return w.find(checkOk) || (str.length === 17 ? w[0] : w[w.length - 1]) || null; };
    return pick(s) || pick(s.replace(/O/g, '0').replace(/[IQ]/g, '1'));
  }
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lookup = vin => fetch('/api/vin/' + encodeURIComponent(vin)).then(r => r.json()).catch(() => ({ ok: false, vin, error: 'No connection' }));
  const carText = d => [d.year, d.make, d.model, d.trim].filter(Boolean).join(' ');

  // ---- barcode readers ----
  async function nativeReader() {
    if (!('BarcodeDetector' in window)) return null;
    try {
      const have = await BarcodeDetector.getSupportedFormats();
      const want = ['code_39', 'data_matrix', 'qr_code', 'code_128', 'pdf417'].filter(f => have.includes(f));
      if (!want.includes('code_39') && !want.includes('data_matrix')) return null;
      const det = new BarcodeDetector({ formats: want });
      return async canvas => (await det.detect(canvas)).map(b => b.rawValue);
    } catch { return null; }
  }
  const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  async function zxingReader() {
    if (!window.ZXing) {
      try { await loadScript('/vendor/zxing.js'); } catch {}
      if (!window.ZXing?.MultiFormatReader) { try { await loadScript('https://unpkg.com/@zxing/library@0.20.0/umd/index.min.js'); } catch {} }
    }
    const Z = window.ZXing;
    if (!Z?.MultiFormatReader) return null;
    const hints = new Map();
    // No TRY_HARDER: in this ZXing build it stops Code 39 (door jamb) barcodes from reading
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.DATA_MATRIX, Z.BarcodeFormat.QR_CODE]);
    const reader = new Z.MultiFormatReader(); reader.setHints(hints);
    const rot = document.createElement('canvas'), rctx = rot.getContext('2d', { willReadFrequently: true });
    let n = 0;
    const once = c => { for (let t = 0; t < 2; t++) { try { return reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c)))).getText(); } catch {} } return null; };
    return async canvas => {
      let txt = once(canvas);
      if (!txt && ++n % 3 === 0) { // every third frame also try the picture turned sideways (barcode held vertically)
        rot.width = canvas.height; rot.height = canvas.width;
        rctx.setTransform(0, 1, -1, 0, canvas.height, 0); rctx.drawImage(canvas, 0, 0); rctx.setTransform(1, 0, 0, 1, 0, 0);
        txt = once(rot);
      }
      return txt ? [txt] : [];
    };
  }

  // ---- the scanner screen ----
  function scan({ title = 'Scan the VIN' } = {}) {
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.className = 'vin-ov';
      ov.innerHTML = `<div class="vin-top"><b>${escH(title)}</b><button class="vin-x" aria-label="Close">✕</button></div>
        <div class="vin-cam"><video playsinline muted autoplay></video><div class="vin-box"><i></i></div></div>
        <div class="vin-tip">Point at the VIN barcode on the <b>driver door jamb</b> sticker or the bottom of the <b>windshield</b>. Hold steady about 6 inches away.</div>
        <div class="vin-status"></div>
        <div class="vin-bar"><button class="vin-torch" hidden>🔦 Light</button><button class="vin-type">⌨ Type it in</button></div>
        <form class="vin-manual" hidden><input maxlength="20" placeholder="17-character VIN" autocapitalize="characters" autocomplete="off" spellcheck="false"><button>Use VIN</button></form>`;
      document.body.appendChild(ov);
      const video = ov.querySelector('video'), status = ov.querySelector('.vin-status');
      let stream = null, stopped = false, last = null, timer = null;
      const finish = vin => {
        stopped = true; clearTimeout(timer);
        stream?.getTracks().forEach(t => t.stop());
        ov.remove(); resolve(vin);
      };
      ov.querySelector('.vin-x').onclick = () => finish(null);
      const manual = ov.querySelector('.vin-manual');
      ov.querySelector('.vin-type').onclick = () => { manual.hidden = false; manual.querySelector('input').focus(); };
      manual.onsubmit = e => {
        e.preventDefault();
        const v = clean(manual.querySelector('input').value);
        if (!v) { status.textContent = 'A VIN is 17 letters and numbers (no I, O or Q).'; status.className = 'vin-status bad'; return; }
        finish(v);
      };
      (async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        } catch (e) {
          status.innerHTML = `Can't use the camera${e.name === 'NotAllowedError' ? ' — camera access was blocked. Allow it in your browser settings' : ''}. You can type the VIN instead.`;
          status.className = 'vin-status bad'; manual.hidden = false; return;
        }
        if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
        video.srcObject = stream; await video.play().catch(() => {});
        const track = stream.getVideoTracks()[0];
        try {
          if (track.getCapabilities?.().torch) {
            const tb = ov.querySelector('.vin-torch'); tb.hidden = false; let on = false;
            tb.onclick = () => { on = !on; track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); tb.classList.toggle('on', on); };
          }
        } catch {}
        status.textContent = 'Starting scanner…';
        const read = (await nativeReader()) || (await zxingReader());
        if (!read) { status.innerHTML = "This phone can't read barcodes here. Type the VIN instead."; status.className = 'vin-status bad'; manual.hidden = false; return; }
        status.textContent = 'Looking for a barcode…'; status.className = 'vin-status';
        const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
        let flip = false;
        const tick = async () => {
          if (stopped) return;
          const vw = video.videoWidth, vh = video.videoHeight;
          if (vw && vh) {
            // read the middle band of the picture (where the guide box is); every other frame the whole picture
            flip = !flip;
            const sy = flip ? Math.round(vh * 0.28) : 0, sh = flip ? Math.round(vh * 0.44) : vh;
            canvas.width = vw; canvas.height = sh;
            ctx.drawImage(video, 0, sy, vw, sh, 0, 0, vw, sh);
            let texts = [];
            try { texts = await read(canvas); } catch {}
            for (const t of texts) {
              const v = clean(t);
              if (!v) continue;
              // a good check digit, or the same read twice in a row (cars made outside North America)
              if (checkOk(v) || v === last) { navigator.vibrate?.(80); return finish(v); }
              last = v; status.textContent = 'Got it — hold still…';
            }
          }
          timer = setTimeout(tick, 120);
        };
        tick();
      })();
    });
  }

  // Add a 📷 Scan button and automatic lookup to a VIN text box.
  // fields: { year, make, model, vehicle } -> names of inputs in the same form to fill from the VIN.
  function attach(input, { fields = {}, onDecoded } = {}) {
    if (!input || input.dataset.vin) return;
    input.dataset.vin = '1';
    const wrap = document.createElement('div'); wrap.className = 'vin-field';
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(input);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'vin-scan-btn'; btn.textContent = '📷 Scan';
    btn.title = 'Scan the VIN barcode with the camera';
    wrap.appendChild(btn);
    const out = document.createElement('div'); out.className = 'help vin-out';
    wrap.after(out);
    const form = input.form;
    const put = (name, val, force) => { const el = name && form?.elements[name]; if (!el || val == null || val === '') return false; if (force || !el.value) { el.value = val; el.dispatchEvent(new Event('change', { bubbles: true })); return false; } return String(el.value).toUpperCase() !== String(val).toUpperCase(); };
    let lastVin = null;
    const run = async () => {
      const v = clean(input.value);
      if (!v) { out.textContent = input.value.trim() ? 'A VIN is 17 letters and numbers (no I, O or Q).' : ''; out.className = 'help vin-out' + (input.value.trim() ? ' bad' : ''); return; }
      if (v === lastVin) return; lastVin = v;
      input.value = v;
      out.textContent = 'Looking up VIN…'; out.className = 'help vin-out';
      const d = await lookup(v);
      if (!d.ok) { out.textContent = (d.check_digit_ok === false ? "⚠ The VIN's check digit doesn't add up — double-check it. " : '') + (d.error || ''); out.className = 'help vin-out bad'; return; }
      const vehicleText = [d.year, d.make, d.model, d.trim].filter(Boolean).join(' ').toUpperCase();
      const vals = { year: d.year, make: d.make, model: d.model, vehicle: vehicleText };
      const differs = Object.entries(fields).filter(([k, name]) => put(name, vals[k], false));
      out.innerHTML = `✓ <b>${escH(carText(d))}</b>${d.engine ? ' · ' + escH(d.engine) : ''}${d.body ? ' · ' + escH(d.body) : ''}${d.check_digit_ok ? '' : ' <span class="bad">(check digit off — double-check)</span>'}
        ${differs.length ? ' <button type="button" class="small vin-use">Use these details</button>' : ''}`;
      out.className = 'help vin-out ok';
      out.querySelector('.vin-use')?.addEventListener('click', () => { Object.entries(fields).forEach(([k, name]) => put(name, vals[k], true)); out.querySelector('.vin-use').remove(); });
      onDecoded?.(d);
    };
    input.addEventListener('change', run);
    input.addEventListener('input', () => { if (clean(input.value) && input.value.replace(/[^A-Za-z0-9]/g, '').length >= 17) run(); });
    btn.onclick = async () => { const v = await scan(); if (v) { input.value = v; lastVin = null; run(); } };
    if (input.value) { lastVin = clean(input.value); }
  }

  return { scan, lookup, attach, clean, checkOk, carText };
})();
