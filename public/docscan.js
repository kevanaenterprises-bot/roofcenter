// In-app document scanner — the phone's camera inside Dent Center, like CamScanner but saved straight onto the job.
//  - Live camera with the page outlined as you aim; tap the shutter to take the page.
//  - The page's four corners are found automatically; drag a corner if it guessed wrong. Everything outside the
//    page (table, hands, car seat) is cut away and the page is squared up.
//  - Then the usual scanner look from scan.js (white paper, black text, sharpened) and a blur check.
//  - Add as many pages as needed; Done makes one PDF named "<job #> <Type>.pdf".
// Runs entirely in the browser. Uses scanSharpness / scanEnhance / scanPagesToPdf from scan.js.

// ---------- Finding the page ----------
// Works on a small copy (360 px). Paper is bright and colourless, so each pixel is scored by its darkest channel
// (white paper stays high; wood, carpet, dashboards and most colours drop). Otsu splits paper from background,
// the bright blob in the middle of the picture is taken as the page, and the 4 corners of its outline are fitted.
// Returns { corners: [tl, tr, br, bl] in the source's pixels, ok } — ok is false when no clear page was found.
const DS_SMALL = 360, DS_FINE = 900; // live preview / the photo that's kept
function docFindQuad(src, size = DS_SMALL) {
  const SW = src.videoWidth || src.width, SH = src.videoHeight || src.height;
  const s = Math.min(1, size / Math.max(SW, SH)), br = Math.max(2, Math.round(3 * size / DS_SMALL)), w = Math.max(8, Math.round(SW * s)), h = Math.max(8, Math.round(SH * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, N = w * h;
  let g = new Float32Array(N);
  for (let i = 0, p = 0; p < N; i += 4, p++) g[p] = Math.min(d[i], d[i + 1], d[i + 2]) * 0.75 + (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * 0.25;
  const g0 = dsBlur(g, w, h, 1); // lightly smoothed, for snapping to the page's real edges at the end
  g = dsBlur(dsBlur(g, w, h, br), w, h, br); // blurs the print away so the page is one solid blob

  // Otsu threshold
  const hist = new Float64Array(256); for (let p = 0; p < N; p++) hist[g[p] | 0]++;
  let sumAll = 0; for (let v = 0; v < 256; v++) sumAll += v * hist[v];
  let wB = 0, sumB = 0, best = -1, t = 128;
  for (let v = 0; v < 256; v++) {
    wB += hist[v]; if (!wB) continue; const wF = N - wB; if (!wF) break;
    sumB += v * hist[v]; const mB = sumB / wB, mF = (sumAll - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; t = v; }
  }
  const m = new Uint8Array(N); for (let p = 0; p < N; p++) m[p] = g[p] > t ? 1 : 0;

  // connected bright blobs; keep the one covering the middle, else the biggest
  const lab = new Int32Array(N), stack = new Int32Array(N); let nl = 0, pick = 0, pickSize = 0;
  const cx = (w / 2) | 0, cy = (h / 2) | 0, centre = new Set();
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) centre.add((cy + dy * ((h / 10) | 0)) * w + cx + dx * ((w / 10) | 0));
  const sizes = [0], hitsCentre = [false];
  for (let p0 = 0; p0 < N; p0++) {
    if (!m[p0] || lab[p0]) continue;
    const id = ++nl; let sp = 0, size = 0, hit = false; stack[sp++] = p0; lab[p0] = id;
    while (sp) {
      const p = stack[--sp]; size++; if (centre.has(p)) hit = true;
      const px = p % w;
      if (px > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (px < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (p >= w && m[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
      if (p < N - w && m[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
    }
    sizes.push(size); hitsCentre.push(hit);
  }
  for (let id = 1; id <= nl; id++) {
    const score = sizes[id] * (hitsCentre[id] ? 4 : 1);
    if (score > pickSize) { pickSize = score; pick = id; }
  }
  const fallback = { corners: dsInset(SW, SH), ok: false };
  if (!pick) return fallback;

  // outline: leftmost and rightmost pixel of the blob on each row → convex hull → best 4 corners
  const pts = []; let spanArea = 0;
  for (let y = 0; y < h; y++) {
    let lo = -1, hi = -1;
    for (let xx = 0; xx < w; xx++) if (lab[y * w + xx] === pick) { if (lo < 0) lo = xx; hi = xx; }
    if (lo >= 0) { pts.push([lo, y], [hi + 1, y], [lo, y + 1], [hi + 1, y + 1]); spanArea += hi + 1 - lo; }
  }
  const hull = dsHull(pts);
  if (hull.length < 4) return fallback;
  // column extremes too, so the top and bottom edges have points of their own
  for (let xx = 0; xx < w; xx++) {
    let lo = -1, hi = -1;
    for (let y = 0; y < h; y++) if (lab[y * w + xx] === pick) { if (lo < 0) lo = y; hi = y; }
    if (lo >= 0) pts.push([xx + 0.5, lo], [xx + 0.5, hi + 1]);
  }
  const q = dsSnap(dsRefine(dsBestQuad(hull), pts), g0, w, h), qa = dsArea(q);
  // a page: a good part of the picture, not all of it, and close to a 4-sided shape
  const ok = qa > N * 0.12 && qa < N * 0.985 && spanArea / qa > 0.86 && spanArea / qa < 1.08 && dsConvex(q);
  if (!ok) return fallback;
  return { corners: q.map(([px, py]) => [Math.min(SW, Math.max(0, px / s)), Math.min(SH, Math.max(0, py / s))]), ok: true };
}
const dsInset = (W, H) => [[W * 0.06, H * 0.06], [W * 0.94, H * 0.06], [W * 0.94, H * 0.94], [W * 0.06, H * 0.94]];
function dsBlur(a, w, h, r) { // box blur, separable
  const t = new Float32Array(a.length), o = new Float32Array(a.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0; const row = y * w;
    for (let k = -r; k <= r; k++) s += a[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) { t[row + x] = s / n; s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += t[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) { o[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; }
  }
  return o;
}
function dsHull(p) { // monotone chain
  p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const dsArea = q => Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % q.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
function dsConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4], z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (!z) return false; if (!sign) sign = Math.sign(z); else if (Math.sign(z) !== sign) return false;
  }
  return true;
}
// The 4 hull points enclosing the most area, ordered top-left, top-right, bottom-right, bottom-left
function dsBestQuad(hull) {
  const n = hull.length, pickIdx = f => hull.reduce((bi, p, i) => (f(p) > f(hull[bi]) ? i : bi), 0);
  let idx = [pickIdx(p => -p[0] - p[1]), pickIdx(p => p[0] - p[1]), pickIdx(p => p[0] + p[1]), pickIdx(p => -p[0] + p[1])];
  const area = ix => dsArea(ix.map(i => hull[i]));
  let cur = area(idx), better = true, guard = 0;
  while (better && guard++ < 50) { // move one corner at a time along the hull while the area grows
    better = false;
    for (let k = 0; k < 4; k++) for (const step of [-1, 1]) {
      const tryIdx = idx.slice(); tryIdx[k] = (idx[k] + step + n) % n;
      if (tryIdx.includes(tryIdx[k], k + 1) || tryIdx.slice(0, k).includes(tryIdx[k])) continue;
      const a = area(tryIdx); if (a > cur + 1e-6) { cur = a; idx = tryIdx; better = true; }
    }
  }
  return dsOrder(idx.map(i => hull[i]));
}
// The blur rounds the page's corners, which pulls hull corners inward. Fit a straight line to the middle part of each
// side (least squares on the outline points near it) and take where neighbouring sides meet as the corner.
function dsRefine(q, pts) {
  const lines = [];
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 4) return q;
    const nx = -dy / L, ny = dx / L, tol = Math.max(2, L * 0.04);
    let n = 0, mx = 0, my = 0; const sel = [];
    for (const p of pts) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L);
      if (t < 0.15 || t > 0.85) continue;
      if (Math.abs((p[0] - a[0]) * nx + (p[1] - a[1]) * ny) > tol) continue;
      sel.push(p); mx += p[0]; my += p[1]; n++;
    }
    if (n < 6) return q;
    mx /= n; my /= n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of sel) { const u = p[0] - mx, v = p[1] - my; sxx += u * u; syy += v * v; sxy += u * v; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy); // direction of the side
    lines.push({ px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) });
  }
  const out = [];
  for (let i = 0; i < 4; i++) { // corner i is where side i-1 meets side i
    const A = lines[(i + 3) % 4], B = lines[i], den = A.dx * B.dy - A.dy * B.dx;
    if (Math.abs(den) < 1e-3) return q;
    const t = ((B.px - A.px) * B.dy - (B.py - A.py) * B.dx) / den;
    const c = [A.px + A.dx * t, A.py + A.dy * t];
    if (Math.hypot(c[0] - q[i][0], c[1] - q[i][1]) > Math.hypot(q[1][0] - q[0][0], q[3][1] - q[0][1]) * 0.1) return q; // a wild fit: keep the hull's
    out.push(c);
  }
  return out;
}
// Final pass: along each side, look a little either way across it for the sharpest step from bright paper (inside)
// to darker background (outside), fit a straight line through those points, and intersect neighbouring sides.
// Uneven light shifts where the blurred blob ends, but not where that step is.
function dsSnap(q, g, w, h) {
  const at = (x, y) => {
    if (x < 0 || y < 0 || x > w - 2 || y > h - 2) return null;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
  };
  const lines = [];
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 10) return q;
    const ox = dy / L, oy = -dx / L, R = Math.max(3, L * 0.03); // outward normal (corners go clockwise on screen)
    const found = [];
    for (let k = 0; k <= 40; k++) {
      const t = 0.1 + 0.8 * k / 40, px = a[0] + dx * t, py = a[1] + dy * t;
      let best = 0, bd = null;
      for (let d = -R; d <= R; d += 0.5) {
        const inn = at(px + ox * (d - 1.5), py + oy * (d - 1.5)), out = at(px + ox * (d + 1.5), py + oy * (d + 1.5));
        if (inn == null || out == null) continue;
        if (inn - out > best) { best = inn - out; bd = d; }
      }
      if (bd != null && best > 12) found.push([px + ox * bd, py + oy * bd]);
    }
    if (found.length < 12) { lines.push(null); continue; }
    lines.push(dsFitLine(found));
  }
  const out = [];
  for (let i = 0; i < 4; i++) {
    const A = lines[(i + 3) % 4], B = lines[i];
    if (!A || !B) { out.push(q[i]); continue; }
    const den = A.dx * B.dy - A.dy * B.dx;
    if (Math.abs(den) < 1e-3) { out.push(q[i]); continue; }
    const t = ((B.px - A.px) * B.dy - (B.py - A.py) * B.dx) / den, c = [A.px + A.dx * t, A.py + A.dy * t];
    out.push(Math.hypot(c[0] - q[i][0], c[1] - q[i][1]) > Math.max(w, h) * 0.05 ? q[i] : c);
  }
  return out;
}
// Straight line through points, least squares across the line, refitted once without the points far off it
function dsFitLine(pts) {
  const fit = P => {
    let mx = 0, my = 0; for (const p of P) { mx += p[0]; my += p[1]; } mx /= P.length; my /= P.length;
    let sxx = 0, syy = 0, sxy = 0; for (const p of P) { const u = p[0] - mx, v = p[1] - my; sxx += u * u; syy += v * v; sxy += u * v; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy); return { px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) };
  };
  let l = fit(pts);
  const off = p => Math.abs((p[0] - l.px) * l.dy - (p[1] - l.py) * l.dx);
  const ds = pts.map(off).sort((a, b) => a - b), lim = Math.max(1, ds[(ds.length / 2) | 0] * 2.5);
  const keep = pts.filter(p => off(p) <= lim);
  if (keep.length >= 8) l = fit(keep);
  return l;
}
function dsOrder(q) { // tl, tr, br, bl
  const c = [q.reduce((s, p) => s + p[0], 0) / 4, q.reduce((s, p) => s + p[1], 0) / 4];
  const sorted = q.slice().sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
  // atan2 order starts near -180° (left) going clockwise in screen coords: find the top-left as the start
  let st = 0, bestV = Infinity; sorted.forEach((p, i) => { if (p[0] + p[1] < bestV) { bestV = p[0] + p[1]; st = i; } });
  return [0, 1, 2, 3].map(i => sorted[(st + i) % 4]);
}

// ---------- Cutting the page out and squaring it up ----------
// Solves the perspective map from the output rectangle onto the 4 corners, then samples the photo (bilinear).
function dsHomography(src4, dst4) { // maps dst → src
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = dst4[i], [u, v] = src4[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let col = 0; col < 8; col++) { // Gaussian elimination with partial pivoting
    let piv = col; for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]]; [b[col], b[piv]] = [b[piv], b[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue; const f = A[r][col] / A[col][col];
      for (let k = col; k < 8; k++) A[r][k] -= f * A[col][k]; b[r] -= f * b[col];
    }
  }
  return b.map((v, i) => v / A[i][i]).concat(1);
}
const DS_SRC_MAX = 3200, DS_OUT_MAX = 2400;
function docWarp(src, corners) {
  const SW = src.videoWidth || src.width, SH = src.videoHeight || src.height;
  const s = Math.min(1, DS_SRC_MAX / Math.max(SW, SH)), sw = Math.round(SW * s), sh = Math.round(SH * s);
  const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
  const sx = sc.getContext('2d'); sx.drawImage(src, 0, 0, sw, sh);
  const sd = sx.getImageData(0, 0, sw, sh).data;
  const q = corners.map(([x, y]) => [x * s, y * s]);
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = Math.max(len(q[0], q[1]), len(q[3], q[2])), H = Math.max(len(q[0], q[3]), len(q[1], q[2]));
  const k = Math.min(1, DS_OUT_MAX / Math.max(W, H)); W = Math.max(50, Math.round(W * k)); H = Math.max(50, Math.round(H * k));
  // a hair inside the edges (0.4%), so no sliver of the table shows along the border
  const mx = W * 0.004, my = H * 0.004;
  const M = dsHomography(q, [[-mx, -my], [W + mx, -my], [W + mx, H + my], [-mx, H + my]]);
  const oc = document.createElement('canvas'); oc.width = W; oc.height = H;
  const ox = oc.getContext('2d'), out = ox.createImageData(W, H), od = out.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const z = M[6] * x + M[7] * y + 1, u = (M[0] * x + M[1] * y + M[2]) / z, v = (M[3] * x + M[4] * y + M[5]) / z;
    const x0 = Math.min(sw - 2, Math.max(0, u | 0)), y0 = Math.min(sh - 2, Math.max(0, v | 0)), fx = Math.min(1, Math.max(0, u - x0)), fy = Math.min(1, Math.max(0, v - y0));
    const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, o = (y * W + x) * 4;
    for (let ch = 0; ch < 3; ch++) od[o + ch] = (sd[i00 + ch] * (1 - fx) + sd[i10 + ch] * fx) * (1 - fy) + (sd[i01 + ch] * (1 - fx) + sd[i11 + ch] * fx) * fy;
    od[o + 3] = 255;
  }
  ox.putImageData(out, 0, 0);
  return oc;
}
function dsRotate(src, quarter) { // 90° steps, clockwise
  const W = src.width, H = src.height, c = document.createElement('canvas');
  c.width = quarter % 2 ? H : W; c.height = quarter % 2 ? W : H;
  const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(quarter * Math.PI / 2); x.drawImage(src, -W / 2, -H / 2);
  return c;
}
// A photo that's already been picked: find the page and cut it out when the page is clear; otherwise leave it whole
function docAutoCrop(src) {
  try { const f = docFindQuad(src, DS_FINE); return f.ok ? docWarp(src, f.corners) : src; } catch { return src; }
}

// ---------- The camera screen ----------
// openDocScanner({ title, name, onDone(file) }) — name is the PDF's file name. Resolves when closed.
function openDocScanner({ title = 'Scan', name = 'scan.pdf', onDone }) {
  dsStyle();
  const el = document.createElement('div'); el.className = 'dscan';
  el.innerHTML = `
    <div class="ds-top"><button class="ds-x" aria-label="Close">✕</button><div class="ds-title">${esc(title)}</div><div class="ds-count"></div></div>
    <div class="ds-stage">
      <video playsinline muted autoplay></video><canvas class="ds-live"></canvas>
      <div class="ds-msg" hidden></div>
      <div class="ds-review" hidden><canvas class="ds-photo"></canvas><canvas class="ds-handles"></canvas><div class="ds-warn" hidden></div></div>
    </div>
    <div class="ds-pages"></div>
    <div class="ds-bar ds-shoot">
      <label class="ds-btn">🖼️<span>Photos</span><input type="file" accept="image/*" multiple hidden></label>
      <button class="ds-shutter" aria-label="Take the picture"></button>
      <button class="ds-btn ds-done" disabled>✓<span>Done</span></button>
    </div>
    <div class="ds-bar ds-check" hidden>
      <button class="ds-btn ds-retake">↺<span>Retake</span></button>
      <button class="ds-btn ds-rot">⟳<span>Rotate</span></button>
      <button class="ds-btn ds-full">⛶<span>Whole photo</span></button>
      <button class="ds-keep primary">Keep page</button>
    </div>`;
  document.body.appendChild(el); document.body.style.overflow = 'hidden';
  const $ = s => el.querySelector(s);
  const video = $('video'), live = $('.ds-live'), msg = $('.ds-msg'), review = $('.ds-review'), photoC = $('.ds-photo'), handles = $('.ds-handles');
  const pages = []; // { canvas (enhanced), thumb }
  const queue = []; // gallery photos still to review
  let stream = null, raf = 0, lastDetect = 0, found = null, shot = null, corners = null, quarter = 0, closed = false;

  const showMsg = t => { msg.hidden = !t; msg.innerHTML = t || ''; };
  const updateCount = () => {
    $('.ds-count').textContent = pages.length ? `${pages.length} page${pages.length > 1 ? 's' : ''}` : '';
    $('.ds-done').disabled = !pages.length;
    $('.ds-pages').innerHTML = pages.map((p, i) => `<div class="ds-thumb"><img src="${p.thumb}"><button data-rm="${i}" aria-label="Remove page">✕</button><span>${i + 1}</span></div>`).join('');
    $('.ds-pages').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { pages.splice(Number(b.dataset.rm), 1); updateCount(); });
  };
  const close = () => {
    closed = true; cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach(t => t.stop());
    el.remove(); document.body.style.overflow = '';
  };
  $('.ds-x').onclick = () => { if (!pages.length || confirm(`Throw away the ${pages.length} page${pages.length > 1 ? 's' : ''} scanned so far?`)) close(); };

  // live camera + page outline
  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) { showMsg("This browser can't open the camera here.<br>Tap <b>🖼️ Photos</b> to take or pick pictures instead."); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
      if (closed) { stream.getTracks().forEach(t => t.stop()); return; }
      video.srcObject = stream; await video.play().catch(() => {});
      showMsg(''); loop();
    } catch (e) {
      showMsg(e && e.name === 'NotAllowedError'
        ? 'Camera access is blocked.<br>Allow the camera for this site in the browser settings, or tap <b>🖼️ Photos</b>.'
        : "Couldn't open the camera.<br>Tap <b>🖼️ Photos</b> to take or pick pictures instead.");
    }
  }
  function fitRect(cw, ch, iw, ih) { const k = Math.min(cw / iw, ch / ih); return { k, x: (cw - iw * k) / 2, y: (ch - ih * k) / 2 }; }
  function loop() {
    raf = requestAnimationFrame(loop);
    if (!video.videoWidth || !review.hidden) return;
    const r = live.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (live.width !== Math.round(r.width * dpr) || live.height !== Math.round(r.height * dpr)) { live.width = Math.round(r.width * dpr); live.height = Math.round(r.height * dpr); }
    const now = performance.now();
    if (now - lastDetect > 220) { lastDetect = now; try { found = docFindQuad(video); } catch { found = null; } }
    const x = live.getContext('2d'); x.clearRect(0, 0, live.width, live.height);
    if (found && found.ok) {
      const f = fitRect(live.width, live.height, video.videoWidth, video.videoHeight);
      x.beginPath(); found.corners.forEach(([px, py], i) => x[i ? 'lineTo' : 'moveTo'](f.x + px * f.k, f.y + py * f.k)); x.closePath();
      x.fillStyle = 'rgba(255,196,0,.18)'; x.fill(); x.lineWidth = 3 * dpr; x.strokeStyle = '#ffc400'; x.stroke();
    }
  }
  function grabFrame() {
    const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0); return c;
  }

  // review: the photo with 4 draggable corners
  function drawReview() {
    const r = review.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    for (const c of [photoC, handles]) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const f = fitRect(photoC.width, photoC.height, shot.width, shot.height);
    const px = photoC.getContext('2d'); px.clearRect(0, 0, photoC.width, photoC.height); px.drawImage(shot, f.x, f.y, shot.width * f.k, shot.height * f.k);
    const hx = handles.getContext('2d'); hx.clearRect(0, 0, handles.width, handles.height);
    const P = corners.map(([a, b]) => [f.x + a * f.k, f.y + b * f.k]);
    hx.fillStyle = 'rgba(0,0,0,.45)'; hx.beginPath(); hx.rect(0, 0, handles.width, handles.height);
    P.forEach(([a, b], i) => hx[i ? 'lineTo' : 'moveTo'](a, b)); hx.closePath(); hx.fill('evenodd');
    hx.beginPath(); P.forEach(([a, b], i) => hx[i ? 'lineTo' : 'moveTo'](a, b)); hx.closePath();
    hx.lineWidth = 3 * dpr; hx.strokeStyle = '#ffc400'; hx.stroke();
    for (const [a, b] of P) { hx.beginPath(); hx.arc(a, b, 13 * dpr, 0, 7); hx.fillStyle = 'rgba(255,196,0,.35)'; hx.fill(); hx.lineWidth = 3 * dpr; hx.stroke(); }
    return f;
  }
  let drag = -1;
  handles.onpointerdown = e => {
    const dpr = window.devicePixelRatio || 1, f = fitRect(photoC.width, photoC.height, shot.width, shot.height);
    const r = handles.getBoundingClientRect(), mx = (e.clientX - r.left) * dpr, my = (e.clientY - r.top) * dpr;
    let bi = -1, bd = Infinity;
    corners.forEach(([a, b], i) => { const dd = Math.hypot(f.x + a * f.k - mx, f.y + b * f.k - my); if (dd < bd) { bd = dd; bi = i; } });
    if (bd < 48 * dpr) { drag = bi; handles.setPointerCapture(e.pointerId); }
  };
  handles.onpointermove = e => {
    if (drag < 0) return;
    const dpr = window.devicePixelRatio || 1, f = fitRect(photoC.width, photoC.height, shot.width, shot.height), r = handles.getBoundingClientRect();
    corners[drag] = [Math.min(shot.width, Math.max(0, ((e.clientX - r.left) * dpr - f.x) / f.k)), Math.min(shot.height, Math.max(0, ((e.clientY - r.top) * dpr - f.y) / f.k))];
    drawReview();
  };
  handles.onpointerup = handles.onpointercancel = () => { drag = -1; };

  function toReview(canvas) {
    shot = canvas; quarter = 0;
    const f = docFindQuad(shot, DS_FINE); corners = f.corners;
    review.hidden = false; $('.ds-shoot').hidden = true; $('.ds-check').hidden = false; video.style.visibility = 'hidden'; live.style.visibility = 'hidden';
    const warn = $('.ds-warn'), sharp = scanSharpness(shot);
    warn.hidden = sharp >= SCAN_BLUR_LIMIT && f.ok;
    warn.textContent = sharp < SCAN_BLUR_LIMIT ? '⚠ This looks blurry — hold steady and Retake' : !f.ok ? "Couldn't find the page's edges — drag the corners onto them" : '';
    requestAnimationFrame(drawReview);
  }
  function backToCamera() {
    shot = null; review.hidden = true; $('.ds-shoot').hidden = false; $('.ds-check').hidden = true; video.style.visibility = ''; live.style.visibility = '';
    if (queue.length) toReview(queue.shift());
  }
  $('.ds-shutter').onclick = () => { if (video.videoWidth) { el.classList.add('ds-flash'); setTimeout(() => el.classList.remove('ds-flash'), 150); toReview(grabFrame()); } };
  $('.ds-retake').onclick = backToCamera;
  $('.ds-rot').onclick = () => { // rotate the photo (and its corners) a quarter turn clockwise
    const H = shot.height; shot = dsRotate(shot, 1); corners = corners.map(([a, b]) => [H - b, a]); corners = dsOrder(corners); drawReview();
  };
  $('.ds-full').onclick = () => { corners = [[0, 0], [shot.width, 0], [shot.width, shot.height], [0, shot.height]]; drawReview(); };
  $('.ds-keep').onclick = async () => {
    const b = $('.ds-keep'); b.disabled = true; b.textContent = 'Cleaning up…';
    await new Promise(r => setTimeout(r, 30)); // let the button repaint
    try {
      const page = scanEnhance(docWarp(shot, corners));
      const tc = document.createElement('canvas'), k = 120 / Math.max(page.width, page.height);
      tc.width = Math.round(page.width * k); tc.height = Math.round(page.height * k); tc.getContext('2d').drawImage(page, 0, 0, tc.width, tc.height);
      pages.push({ canvas: page, thumb: tc.toDataURL('image/jpeg', 0.7) }); updateCount(); backToCamera();
    } catch (e) { fail(e); }
    b.disabled = false; b.textContent = 'Keep page';
  };
  // photos from the gallery (or the phone's own camera when the live camera isn't available): each goes through review
  $('.ds-shoot input').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    for (const f of files) {
      try { const bmp = await scanDecode(f), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); if (bmp.close) bmp.close(); queue.push(c); }
      catch (err) { fail(err); }
    }
    if (queue.length && review.hidden) toReview(queue.shift());
  };
  $('.ds-done').onclick = async () => {
    const b = $('.ds-done'); b.disabled = true; b.querySelector('span').textContent = 'Saving…';
    try {
      const file = await scanPagesToPdf(pages.map(p => p.canvas), name);
      await onDone(file);
      close();
    } catch (e) { fail(e); b.disabled = false; b.querySelector('span').textContent = 'Done'; }
  };
  window.addEventListener('resize', () => { if (shot) drawReview(); });
  updateCount(); startCamera();
  return { close };
}

// "F310 Rental Agreement.pdf" — job / fleet number + the type, title-cased
function docScanName(no, label) {
  const t = String(label || 'Scan').replace(/\(.*?\)/g, '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b([a-z])/g, (m, c) => c.toUpperCase()).replace(/ (Of|To|And|For|The|A) /g, w => w.toLowerCase());
  return `${String(no || '').trim()} ${t}`.trim() + '.pdf';
}

function dsStyle() {
  if (document.getElementById('ds-css')) return;
  const s = document.createElement('style'); s.id = 'ds-css';
  s.textContent = `
  .dscan { position: fixed; inset: 0; z-index: 1000; background: #000; color: #fff; display: flex; flex-direction: column; font-family: inherit; touch-action: none; }
  .dscan.ds-flash .ds-stage { opacity: .3; }
  .ds-top { display: flex; align-items: center; gap: 10px; padding: calc(env(safe-area-inset-top) + 8px) 12px 8px; }
  .ds-top .ds-title { flex: 1; font-weight: 700; font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ds-top .ds-count { font-size: 14px; color: #ffc400; }
  .ds-x { background: none; border: none; color: #fff; font-size: 22px; padding: 4px 8px; }
  .ds-stage { position: relative; flex: 1; min-height: 0; transition: opacity .15s; }
  .ds-stage video, .ds-stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  .ds-review { position: absolute; inset: 0; }
  .ds-msg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 30px; font-size: 16px; line-height: 1.5; }
  .ds-warn { position: absolute; left: 12px; right: 12px; top: 10px; background: rgba(192,57,43,.92); padding: 8px 12px; border-radius: 8px; font-size: 14px; text-align: center; }
  .ds-pages { display: flex; gap: 8px; padding: 6px 12px; overflow-x: auto; min-height: 0; }
  .ds-pages:empty { display: none; }
  .ds-thumb { position: relative; flex: 0 0 auto; }
  .ds-thumb img { height: 64px; border-radius: 4px; display: block; background: #fff; }
  .ds-thumb button { position: absolute; top: -6px; right: -6px; width: 22px; height: 22px; border-radius: 50%; border: none; background: #c0392b; color: #fff; font-size: 12px; padding: 0; }
  .ds-thumb span { position: absolute; bottom: 2px; left: 4px; font-size: 11px; color: #000; font-weight: 700; }
  .ds-bar { display: flex; align-items: center; justify-content: space-around; gap: 10px; padding: 12px 12px calc(env(safe-area-inset-bottom) + 16px); }
  .ds-bar[hidden] { display: none; }
  .ds-btn { background: none; border: none; color: #fff; font-size: 24px; display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 64px; cursor: pointer; margin: 0; padding: 0; }
  .ds-btn span { font-size: 12px; }
  .ds-btn:disabled { opacity: .35; }
  .ds-shutter { width: 72px; height: 72px; border-radius: 50%; border: 5px solid #fff; background: #ffc400; padding: 0; }
  .ds-shutter:active { transform: scale(.92); }
  .ds-keep { background: #ffc400; color: #000; border: none; border-radius: 10px; padding: 12px 18px; font-weight: 700; font-size: 16px; }
  `;
  document.head.appendChild(s);
}
