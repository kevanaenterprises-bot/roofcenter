// Scan to PDF — turns phone photos of paperwork into one clean PDF, like a phone scanner app, before it's uploaded.
// Each photo is flattened (shadows and uneven light removed, paper made white), given more contrast, lightly sharpened,
// and checked for blur. All photos picked together become the pages of one PDF. Runs in the browser; uses pdf-lib
// (served at /vendor/pdf-lib.js from the pdf-lib package the server already uses).

// Types that are scanned by default (job kinds, and the fleet "doc:" kinds)
const SCAN_KINDS = ['rental_bill', 'rental_agreement', 'rental_pop', 'doc:invoice'];
// Below this the photo is treated as blurry (variance of the Laplacian on a 1000 px wide grey copy)
const SCAN_BLUR_LIMIT = 60;
const SCAN_MAX_EDGE = 2400; // long edge of each page image, about 220 dpi on a letter page

let PDFLIB_P = null;
function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  return PDFLIB_P ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = '/vendor/pdf-lib.js';
    s.onload = () => window.PDFLib ? ok(window.PDFLib) : no(new Error('The PDF library did not load'));
    s.onerror = () => { PDFLIB_P = null; s.remove(); no(new Error("Couldn't load the PDF library — check the connection and try again")); };
    document.head.appendChild(s);
  });
}

const isScanImage = f => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name);

async function scanDecode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    return new Promise((ok, no) => {
      const im = new Image(), u = URL.createObjectURL(file);
      im.onload = () => { URL.revokeObjectURL(u); ok(im); };
      im.onerror = () => { URL.revokeObjectURL(u); no(new Error(`${file.name}: this phone's photo format can't be read here — take it again or upload it as a PDF`)); };
      im.src = u;
    });
  }
}

// Sharpness: variance of the Laplacian on a grey copy 1000 px on its long edge. Low = blurry.
function scanSharpness(src) {
  const s = Math.min(1, 1000 / Math.max(src.width, src.height));
  const w = Math.max(3, Math.round(src.width * s)), h = Math.max(3, Math.round(src.height * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.drawImage(src, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0, p = 0; p < g.length; i += 4, p++) g[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let xx = 1; xx < w - 1; xx++) {
    const p = y * w + xx, l = g[p - 1] + g[p + 1] + g[p - w] + g[p + w] - 4 * g[p];
    sum += l; sum2 += l * l; n++;
  }
  const m = sum / n; return sum2 / n - m * m;
}

// The scanner look: grey, paper flattened to white, text darkened, a light unsharp mask
function scanEnhance(src) {
  const s = Math.min(1, SCAN_MAX_EDGE / Math.max(src.width, src.height));
  const w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h);
  const img = x.getImageData(0, 0, w, h), d = img.data, N = w * h;
  const g = new Float32Array(N);
  for (let i = 0, p = 0; p < N; i += 4, p++) g[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  // 1. Paper brightness per block (a high percentile, so text doesn't count), smoothed, then divided out:
  //    shadows, lamp glare and grey paper all become white
  const B = Math.max(16, Math.round(Math.max(w, h) / 40)), bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  const bg = new Float32Array(bw * bh), hist = new Uint32Array(256);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    hist.fill(0); let n = 0;
    for (let y = by * B; y < Math.min(h, (by + 1) * B); y += 2) for (let xx = bx * B; xx < Math.min(w, (bx + 1) * B); xx += 2) { hist[g[y * w + xx] | 0]++; n++; }
    let k = 255, acc = 0; const want = n * 0.1;
    while (k > 0 && acc + hist[k] < want) acc += hist[k--];
    bg[by * bw + bx] = Math.max(k, 40);
  }
  const bs = new Float32Array(bw * bh); // 3×3 smoothing of the block grid
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let t = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = by + dy, xx = bx + dx; if (yy < 0 || xx < 0 || yy >= bh || xx >= bw) continue; t += bg[yy * bw + xx]; n++;
    }
    bs[by * bw + bx] = t / n;
  }
  const flat = new Float32Array(N);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / B - 0.5)), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
    for (let xx = 0; xx < w; xx++) {
      const fx = Math.min(bw - 1, Math.max(0, (xx + 0.5) / B - 0.5)), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
      const b = (bs[y0 * bw + x0] * (1 - tx) + bs[y0 * bw + x1] * tx) * (1 - ty) + (bs[y1 * bw + x0] * (1 - tx) + bs[y1 * bw + x1] * tx) * ty;
      flat[y * w + xx] = Math.min(255, g[y * w + xx] / b * 255);
    }
  }

  // 2. Levels: the darkest 1% goes to black, anything near paper-white to white, a gamma to darken faint print
  hist.fill(0); for (let p = 0; p < N; p += 3) hist[flat[p] | 0]++;
  let lo = 0, acc = 0; const want = (N / 3) * 0.01;
  while (lo < 200 && acc + hist[lo] < want) acc += hist[lo++];
  const hi = 225, span = Math.max(20, hi - lo);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(Math.min(1, Math.max(0, (v - lo) / span)), 1.35);

  // 3. Unsharp mask (3×3 box blur, amount 0.7) on the levelled image, written back as grey
  const lv = new Float32Array(N);
  for (let p = 0; p < N; p++) lv[p] = lut[flat[p] | 0];
  for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
    const p = y * w + xx; let v = lv[p];
    if (y > 0 && xx > 0 && y < h - 1 && xx < w - 1) {
      const blur = (lv[p - w - 1] + lv[p - w] + lv[p - w + 1] + lv[p - 1] + v + lv[p + 1] + lv[p + w - 1] + lv[p + w] + lv[p + w + 1]) / 9;
      v += 0.7 * (v - blur);
    }
    const o = v < 0 ? 0 : v > 255 ? 255 : v, i = p * 4;
    d[i] = d[i + 1] = d[i + 2] = o; d[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return c;
}

// Checks each photo for blur without changing anything. Returns [{ file, sharpness, blurry }].
async function scanCheck(files) {
  const out = [];
  for (const f of files) {
    const src = await scanDecode(f), sharp = scanSharpness(src);
    if (src.close) src.close();
    out.push({ file: f, sharpness: Math.round(sharp), blurry: sharp < SCAN_BLUR_LIMIT });
  }
  return out;
}

// Photos → one PDF (one page per photo, in the order picked), each page as wide as a letter sheet
// Each photo's page is found and cut out first (docscan.js) when its edges are clear, so the table around it goes.
async function scanToPdf(files, name) {
  const pages = [];
  for (const f of files) {
    const src = await scanDecode(f);
    const page = typeof docAutoCrop === 'function' ? docAutoCrop(src) : src;
    pages.push(scanEnhance(page));
    if (src.close) src.close();
  }
  return scanPagesToPdf(pages, name);
}
// Cleaned-up page canvases → one PDF
async function scanPagesToPdf(canvases, name) {
  const { PDFDocument } = await loadPdfLib();
  const pdf = await PDFDocument.create();
  for (const c of canvases) {
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
    const jpg = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const W = 612, H = W * c.height / c.width; // 8.5 in wide
    pdf.addPage([W, H]).drawImage(jpg, { x: 0, y: 0, width: W, height: H });
  }
  pdf.setTitle(name.replace(/\.pdf$/i, '')); pdf.setProducer('Roof Center scan');
  return new File([await pdf.save()], name, { type: 'application/pdf' });
}

// Names a phone, camera or scanner app makes up (IMG_1234, CamScanner 12-2-26 09.50, Scanned Document, PXL_…)
const SCAN_MACHINE_NAME = /^((img|image|photo|pxl|dsc|dcim|scan|scanned|screenshot|doc|document|untitled|new doc|file)([_\- ]?(document|doc|file))?([_\- ]?[\d(].*)?|(camscanner|cam scanner|adobe scan|genius scan|tiny ?scanner|scanner pro|microsoft lens|office lens|notes)\b.*|\d{8}[_-]\d{6}.*|\d[\d\-_. ()]*)$/i;
// The PDF's file name: the photo's own name with .pdf (F301 rental.jpg → F301 rental.pdf), but a camera name
// (IMG_1234.jpg, image.jpg, PXL_…) becomes "F301 Rental Bill.pdf"
function scanPdfName(file, no, label) {
  const base = String(file.name || '').replace(/\.[^.]+$/, '');
  const camera = !base || SCAN_MACHINE_NAME.test(base);
  if (camera && no) return docScanName(no, label);
  return `${base || 'scan'}.pdf`;
}
