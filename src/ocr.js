// Scanned PDFs (a printed estimate run through a scanner, or "Microsoft Print to PDF" of a picture) have no text in
// them. When OCR_URL is set, the app sends them to an OCRmyPDF service (ocr-service/ — runs next to the app on
// Railway), which gives the same PDF back with a hidden text layer, and the normal CCC / Mitchell readers read that.
//
// OCR misreads a few characters in predictable ways, so the rows are cleaned up before they're read:
//   numbers      "1O0.00" → "100.00" (O → 0, l / I / | → 1 inside a number)
//   versions     "EO1", "E0i", "EOQi" → "E01" (CCC's estimate / supplement column)
//   quantities   a lone "i", "a", "l", "zi" in the Qty column → "1"
//   line numbers a line number misread between two good ones ("is" between 14 and 16 → 15)
// What's still wrong after that (a price OCR missed) shows up in the reader's own checks — and an OCR'd estimate is
// only used when every check adds up (see readDocumentPdf).

const OCR_TIMEOUT_MS = 5 * 60e3;

// PDF bytes → the same PDF with a text layer, or null when OCR isn't set up
async function ocrPdf(buf) {
  const url = String(process.env.OCR_URL || '').trim().replace(/\/+$/, '');
  if (!url) return null;
  const headers = { 'Content-Type': 'application/pdf' };
  if (process.env.OCR_TOKEN) headers.Authorization = `Bearer ${process.env.OCR_TOKEN}`;
  const res = await fetch(`${url}/ocr`, { method: 'POST', headers, body: buf, signal: AbortSignal.timeout(OCR_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`OCR service: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return Buffer.from(await res.arrayBuffer());
}

const NUMERIC_ISH = /^[$(-]?[\dOoIl|,.]+[)%]?$/;
// "1O0.00" → "100.00"; a decimal comma ("-37,86", two digits after it) → "-37.86"
const fixNumber = s => {
  if (!(NUMERIC_ISH.test(s) && /\d/.test(s) && /[.,]/.test(s))) return s;
  s = s.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  return /^[$(-]?\$?\s?\d{1,3},\d{2}\)?$/.test(s) && !s.includes('.') ? s.replace(/,(\d{2})/, '.$1') : s;
};
const fixVersion = s => {
  const m = s.match(/^([EeSs])([O0oQD][0-9OoQDIil|L]{0,2})$/);
  if (!m) return s;
  const digits = m[2].replace(/[OoQD]/g, '0').replace(/[Iil|L]/g, '1');
  return m[1].toUpperCase() + digits.slice(-2).padStart(2, '0');
};
const isQtyJunk = s => /^(a|i|l|I|\||!|zi|il|li|ll|ii)$/.test(s);
// operations OCR gets slightly wrong ("Rep!" → "Repl")
const OPS_FIX = { rep: 'Repl', 'rep!': 'Repl', 'repi': 'Repl', 'rep1': 'Repl', 'repl.': 'Repl', 'r&l': 'R&I', 'r&1': 'R&I', 'rai': 'R&I', 'bind': 'Blnd', 'b1nd': 'Blnd', 'sub1': 'Subl', 'subi': 'Subl', 'refh': 'Refn', 'rpr.': 'Rpr' };

// OCR baselines wobble a point or two: a price can land just below its own line. Rows on the same page within 3 points
// are one row.
function mergeRows(rows) {
  const out = [];
  for (const r of rows) {
    const prev = out[out.length - 1];
    if (prev && prev.page === r.page && Math.abs(prev.y - r.y) <= 3) { prev.cells = [...prev.cells, ...r.cells].sort((a, b) => a.x - b.x); continue; }
    out.push({ ...r, cells: [...r.cells] });
  }
  return out;
}

function cleanOcrRows(rows) {
  const out = mergeRows(rows).map(r => ({ ...r, cells: r.cells.map(c => ({ ...c, s: fixVersion(fixNumber(String(c.s).trim())) })) }));
  // per line table: the Qty column (quantities) and the Line column (line numbers)
  let qtyX = null, lineX = null, inTable = false, last = null, hourXs = [], priceX = null, opX = null;
  for (let i = 0; i < out.length; i++) {
    const r = out[i], ss = r.cells.map(c => c.s);
    if (ss.includes('Line') && ss.some(s => /^(Description|Oper|Operation)$/.test(s))) {
      inTable = true; lineX = r.cells.find(c => c.s === 'Line').x;
      const q = r.cells.find(c => /^Qty$/i.test(c.s)); qtyX = q ? q.x : null;
      // hours columns (always printed with one decimal) and the price column (two decimals)
      hourXs = r.cells.filter(c => /^(Labor|Paint)$/i.test(c.s)).map(c => c.x);
      const op = r.cells.find(c => /^(Oper|Operation)$/i.test(c.s)); opX = op ? op.x : null;
      const p = r.cells.find(c => /^Extended$/i.test(c.s)); priceX = p ? p.x : null;
      continue;
    }
    if (!inTable) continue;
    if (ss.some(s => /^(SUBTOTALS|ESTIMATE TOTALS)$/i.test(s))) { inTable = false; last = null; continue; }
    // the narrow marker column between the line number and the operation ("*", "#", "**"): OCR reads "= *", "«#",
    // "=«**", "eK". Keep only the * and # (or drop the cell), and split a marker run into the operation ("«# Subl").
    if (opX !== null) r.cells = r.cells.flatMap(c => {
      if (c.x <= lineX + 12 || c.x >= opX - 8) return [c];
      if (/^[%*xX#]{1,3}$/.test(c.s)) return [{ ...c, s: [...new Set(c.s.replace(/[%xX]/g, '*'))].join('') }]; // "%", "*x" = *
      const m = c.s.match(/^([^A-Za-z0-9]*?[#*][^A-Za-z0-9]*|[=«»~—\-\s]+|eK|«O\*\*|O\*\*)\s*(.*)$/);
      if (!m) return [c];
      const marks = m[1].replace(/[^#*]/g, ''), rest = m[2];
      return [...(marks ? [{ ...c, s: marks }] : []), ...(rest ? [{ ...c, x: opX, s: rest }] : [])];
    });
    // an operation run into its description ("Rpr___Post-repair scan")
    if (opX !== null) r.cells = r.cells.flatMap(c => {
      const own = r.cells.some(o => o !== c && o.x > opX + 16 && o.x < opX + 120); // the row has its own description cell
      const m = Math.abs(c.x - opX) < 16 && c.s.match(own ? /^(Rpr|Repl?|R&I|Subl|Blnd|Refn|PDR|Algn|Sect|O\/H)[_\s]{2,}(.+)$/i : /^(Rpr|Repl|R&I|Subl|Blnd|Refn|PDR|Algn|Sect|O\/H)[_\s]+(.+)$/i);
      return m ? [{ ...c, s: m[1] }, { ...c, x: c.x + 24, s: m[2] }] : [c];
    });
    for (const c of r.cells) {
      if (opX !== null && Math.abs(c.x - opX) < 16) c.s = c.s.replace(/[\s_\-.,!]+$/, '') || c.s;
      if (qtyX !== null && Math.abs(c.x - qtyX) < 14 && isQtyJunk(c.s)) c.s = '1';
      if (OPS_FIX[c.s.toLowerCase()]) c.s = OPS_FIX[c.s.toLowerCase()];
      // a dropped decimal point: "15" in an hours column is 1.5; "12000" in the price column is 120.00
      if (hourXs.some(x => Math.abs(c.x - x) < 16)) { const h = c.s.match(/^(-?\d{1,2})(\d)(\s?[A-Z*#]{0,2})$/); if (h) c.s = h[1] + '.' + h[2] + h[3]; }
      if (priceX !== null && Math.abs(c.x - priceX) < 24 && /^\d{3,6}$/.test(c.s.replace(/,/g, ''))) { const d = c.s.replace(/,/g, ''); c.s = d.slice(0, -2) + '.' + d.slice(-2); }
      if (priceX !== null && Math.abs(c.x - priceX) < 24 && /^\d+,\d\d$/.test(c.s)) c.s = c.s.replace(',', '.');
    }
    const first = r.cells[0];
    if (!first || Math.abs(first.x - lineX) > 14 || r.cells.length < 2) continue;
    first.s = first.s.replace(/[.,]$/, '').replace(/^(\d{1,3})[A-Za-z|!]$/, '$1');
    if (/^\d{1,3}$/.test(first.s)) {
      // a line number that breaks the sequence ("130" between 12 and 14) when the next one agrees
      const n = Number(first.s);
      if (last !== null && n !== last + 1) {
        const next = out.slice(i + 1, i + 6).find(x => x.cells[0] && Math.abs(x.cells[0].x - lineX) <= 14 && /^\d{1,3}\.?$/.test(x.cells[0].s));
        if (next && Number(next.cells[0].s.replace('.', '')) === last + 2) { first.s = String(last + 1); last += 1; continue; }
      }
      last = n; continue;
    }
    // a misread line number: take the next one in sequence when the next numbered row agrees
    if (last !== null && first.s.length <= 3) {
      const next = out.slice(i + 1, i + 6).find(n => n.cells[0] && Math.abs(n.cells[0].x - lineX) <= 14 && /^\d{1,3}$/.test(n.cells[0].s));
      if (!next || Number(next.cells[0].s) === last + 2) { first.s = String(last + 1); last += 1; }
    }
  }
  // the rates table under the lines: "Glass Labor | 26 hrs | @ | $ 40.00 /hr | 104.00" → 2.6 hrs when only that adds up
  const num = t => Number(String(t).replace(/[$,\s]|\/?hrs?$/gi, ''));
  for (const r of out) {
    const hc = r.cells.find(c => /^\d{2,4}\s?hrs?$/i.test(c.s)), rc = r.cells.find(c => /\/hr$/i.test(c.s)), tc = r.cells[r.cells.length - 1];
    if (!hc || !rc || tc === hc || tc === rc) continue;
    const h = num(hc.s), rate = num(rc.s), amt = num(tc.s);
    if (!(rate > 0 && amt > 0) || Math.abs(h * rate - amt) < 0.02) continue;
    if (Math.abs((h / 10) * rate - amt) < 0.02) hc.s = (h / 10).toFixed(1) + 'hrs';
  }
  return out;
}

module.exports = { ocrPdf, cleanOcrRows };
