// Reads roof measurement reports (EagleView, Hover, GAF QuickMeasure, RoofSnap, Roofr, Pictometry / generic) into the
// numbers a roofing job needs: total area, squares (with the suggested waste), predominant pitch, stories, facets and
// the linear feet of ridges, hips, valleys, rakes, eaves, flashing and step flashing.
// Works on the rows from pdftext.pdfRows, like the estimate readers.

const num = s => { const m = String(s ?? '').replace(/,/g, '').match(/-?\d*\.?\d+/); return m ? Number(m[0]) : null; };
const r2 = n => Math.round(n * 100) / 100;

const SOURCES = [['eagleview', /eagle\s*view/i, 'EagleView'], ['hover', /\bhover\b/i, 'Hover'], ['gaf', /quick\s*measure|\bGAF\b/i, 'GAF QuickMeasure'],
  ['roofsnap', /roof\s*snap/i, 'RoofSnap'], ['roofr', /\broofr\b/i, 'Roofr'], ['pictometry', /pictometry|nearmap|geomni/i, 'Aerial report']];

// [key, label regexes]. Values may follow "=", ":", or just a space, with ft / ' / sq ft / ft² after.
const LENGTHS = [
  ['ridges_hips', /total\s+ridges?\s*\/\s*hips?|ridges?\s*(?:&|and|\/)\s*hips?/i], ['ridges', /(?:total\s+)?ridges?(?!\s*(?:\/|&|and)\s*hips?)(?:\s+length)?/i],
  ['hips', /(?:total\s+)?hips?(?:\s+length)?/i], ['valleys', /(?:total\s+)?valleys?(?:\s+length)?/i], ['rakes', /(?:total\s+)?rakes?(?:\s+length)?/i],
  ['eaves', /(?:total\s+)?eaves?(?:\s+length)?|(?:total\s+)?starter/i], ['step_flashing', /(?:total\s+)?step\s+flashing/i],
  ['flashing', /(?:total\s+)?(?<!step\s)flashing/i], ['drip_edge', /(?:total\s+)?drip\s*edge/i], ['parapets', /(?:total\s+)?parapets?/i],
];

function readMeasureRows(rows) {
  const lines = rows.map(r => r.cells.map(c => c.s).join(' '));
  const whole = lines.join('\n');
  const src = SOURCES.find(([, re]) => re.test(whole));
  const out = { source: src ? src[0] : 'other', source_label: src ? src[2] : 'Measurement report' };
  const after = (re, unit = '') => {
    for (const t of lines) {
      const m = t.match(new RegExp('(?:' + re.source + ')' + String.raw`\s*(?:[=:]|is)?\s*(?:<=|>=|≤|≥)?\s*([\d,]*\.?\d+)\s*` + unit, 'i'));
      if (m) return num(m[m.length - 1]);
    }
    return null;
  };
  out.total_area = after(/total\s+(?:roof\s+)?area|roof\s+area|total\s+sloped\s+area|total\s+squares\s+feet/i, String.raw`(?:sq\.?\s*ft|ft²|sf|square\s+feet)?`);
  out.facets = after(/(?:total\s+)?(?:roof\s+)?facets|number\s+of\s+facets|planes/i);
  out.stories = after(/number\s+of\s+stories|stories/i);
  out.penetrations = after(/(?:total\s+)?penetrations/i);
  const pitch = whole.match(/predominant\s+(?:pitch|slope)\s*(?:[=:]|is)?\s*(\d{1,2})\s*\/\s*12/i) || whole.match(/(?:primary|main)\s+pitch\s*[=:]?\s*(\d{1,2})\s*\/\s*12/i);
  if (pitch) out.pitch = `${pitch[1]}/12`;
  for (const [key, re] of LENGTHS) {
    if (out[key] != null) continue;
    for (const t of lines) {
      const m = t.match(new RegExp('^\\s*(?:' + re.source + ')' + String.raw`\s*(?:[=:])?\s*([\d,]*\.?\d+)\s*(?:ft|feet|'|lf)?`, 'i'));
      if (m) { out[key] = num(m[m.length - 1]); break; }
    }
  }
  if (out.ridges_hips == null && (out.ridges != null || out.hips != null)) out.ridges_hips = r2((out.ridges || 0) + (out.hips || 0));
  // suggested waste and the squares that go with it ("Waste % 0% 10% 12%" over "Squares 25.33 27.86 28.37")
  const waste = whole.match(/suggested\s+waste\s*(?:[=:]|is)?\s*(\d{1,2})\s*%/i) || whole.match(/recommended\s+waste\s*(?:[=:]|is)?\s*(\d{1,2})\s*%/i);
  if (waste) out.waste_pct = Number(waste[1]);
  const wi = rows.findIndex(r => /^waste/i.test(r.cells[0]?.s || '') && r.cells.length > 2);
  if (wi >= 0) {
    const pcts = rows[wi].cells.slice(1).map(c => num(c.s));
    const sqRow = rows.slice(wi + 1, wi + 4).find(r => /squares/i.test(r.cells[0]?.s || ''));
    if (sqRow) {
      const sqs = sqRow.cells.slice(1).map(c => num(c.s));
      const at = p => sqs[pcts.indexOf(p)];
      out.squares = at(0) ?? sqs[0];
      if (out.waste_pct != null && at(out.waste_pct) != null) out.squares_with_waste = at(out.waste_pct);
    }
  }
  if (out.squares == null) out.squares = after(/total\s+squares|squares/i);
  if (out.squares == null && out.total_area) out.squares = r2(out.total_area / 100);
  if (out.total_area == null && out.squares) out.total_area = r2(out.squares * 100);
  if (out.squares_with_waste == null && out.squares && out.waste_pct != null) out.squares_with_waste = r2(out.squares * (1 + out.waste_pct / 100));
  const report = whole.match(/(?:report|order|job)\s*(?:#|no\.?|number|id)?\s*[:#]?\s*(\d{5,})/i);
  if (report) out.report_no = report[1];
  out.found = ['total_area', 'squares', 'pitch', 'ridges_hips', 'valleys', 'rakes', 'eaves'].filter(k => out[k] != null).length;
  return out;
}

async function readMeasurePdf(buf) {
  const zlib = require('zlib');
  const { pdfText, pdfRows } = require('./pdftext');
  const inflate = b => { try { return zlib.inflateSync(b); } catch { try { return zlib.inflateRawSync(b); } catch { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } } };
  const rows = pdfRows(await pdfText(new Uint8Array(buf), inflate));
  if (!rows.length) return { no_text: true, found: 0 };
  return readMeasureRows(rows);
}

if (typeof module !== 'undefined') module.exports = { readMeasureRows, readMeasurePdf };
