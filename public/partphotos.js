// Photos of the needed parts on a parts order — shared by the office console (parts.js, crew.js) and the tech app (tech.js).
// The tech picks or takes photos while filling in the order; they're shrunk on the phone, then uploaded to the order
// right after it's sent (POST /api/part-requests/:id/photos). Thumbnails show with the order everywhere it's listed.
(function () {
  const tr = (s, v) => (window.t ? window.t(s, v) : s);
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Big photos from phones are cut down to 1600px JPEGs so uploads are quick on a weak signal
  async function shrink(file) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch {
      try { src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); }); }
      catch { return file; } // a format the browser can't draw (e.g. HEIC on a desktop): send it as it is
    }
    const w = src.width, h = src.height, s = Math.min(1, 1600 / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return new Promise(ok => c.toBlob(b => ok(b || file), 'image/jpeg', 0.82));
  }

  // The "Photos of the parts" field for a form. Returns { html, bind(root) → { files() } }.
  function field() {
    const html = `<div class="pp-field" style="margin:10px 0">
      <div style="font-weight:700;margin-bottom:4px">${escH(tr('📷 Photos of the parts'))} <span class="help" style="font-weight:400">${escH(tr('— optional, up to 10'))}</span></div>
      <div class="pp-list" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
        <label class="btn pp-add" style="cursor:pointer;margin:0">${escH(tr('＋ Take / add photos'))}
          <input type="file" accept="image/*" capture="environment" multiple style="display:none"></label>
      </div></div>`;
    function bind(root) {
      const wrap = root.querySelector('.pp-field'), list = wrap.querySelector('.pp-list'), input = wrap.querySelector('input[type=file]'), add = wrap.querySelector('.pp-add');
      let picked = [];
      const draw = () => {
        list.querySelectorAll('.pp-thumb').forEach(x => x.remove());
        picked.forEach((f, i) => {
          const d = document.createElement('div');
          d.className = 'pp-thumb';
          d.style.cssText = 'position:relative;width:72px;height:72px;border-radius:8px;overflow:hidden;background:#eef1f4';
          d.innerHTML = `<img src="${f.url}" alt="" style="width:100%;height:100%;object-fit:cover"><button type="button" aria-label="${escH(tr('Remove'))}" style="position:absolute;top:2px;right:2px;width:22px;height:22px;min-height:0;padding:0;border-radius:11px;border:0;background:rgba(0,0,0,.6);color:#fff;font-size:14px;line-height:22px">×</button>`;
          d.querySelector('button').onclick = () => { URL.revokeObjectURL(f.url); picked.splice(i, 1); draw(); };
          list.insertBefore(d, add);
        });
        add.style.display = picked.length >= 10 ? 'none' : '';
      };
      input.onchange = () => {
        for (const file of [...input.files].slice(0, 10 - picked.length)) picked.push({ file, url: URL.createObjectURL(file) });
        input.value = '';
        draw();
      };
      return { files: () => picked.map(p => p.file) };
    }
    return { html, bind };
  }

  // Upload photos to a parts order. onProgress(done, total). Returns how many went up; throws only if none did.
  async function upload(prId, files, onProgress) {
    let ok = 0, lastErr = null;
    for (let i = 0; i < files.length; i++) {
      try {
        const blob = await shrink(files[i]);
        const res = await fetch(`/api/part-requests/${prId}/photos`, { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || tr('Photo upload failed')); }
        ok++;
      } catch (e) { lastErr = e; }
      onProgress?.(i + 1, files.length);
    }
    if (files.length && !ok && lastErr) throw lastErr;
    return ok;
  }

  // Thumbnails for an order's photos, each opening the full-size photo in a new tab
  function thumbs(r, size = 56) {
    const ph = r.photos || [];
    if (!ph.length) return '';
    return `<div class="pp-thumbs" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${ph.map(p => `<a href="${p.url}" target="_blank" rel="noopener" title="${escH(p.filename || '')}"><img loading="lazy" src="${p.url}" alt="" style="width:${size}px;height:${size}px;object-fit:cover;border-radius:6px;display:block;border:1px solid #dde2e8"></a>`).join('')}</div>`;
  }

  // "＋ Photo" on an existing order: pick photos and upload them now. after() re-renders.
  function addLater(prId, after) {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.multiple = true; input.capture = 'environment';
    input.onchange = async () => {
      const files = [...input.files].slice(0, 10);
      if (!files.length) return;
      const note = window.toast;
      try { const n = await upload(prId, files); note?.(n === 1 ? tr('Photo added') : tr('{n} photos added', { n })); }
      catch (e) { note?.(e.message, true); }
      after?.();
    };
    input.click();
  }

  window.DCPartPhotos = { field, upload, thumbs, addLater, shrink };
})();
