// Reads CCC ONE printouts (PDF) — the shop's Estimate / Preliminary Estimate / Final Bill / Supplement, an insurer's
// Estimate of Record, the Self-Audit report and the PDR worksheet — into the same shapes the BMS XML import produces:
//   fields  → like bms.parseEstimate (customer, vehicle, claim, insurer, totals) for the Customers grid
//   lines, rates, totals, version → like bms.parseEstimateLines, for repair orders and the price-chart check
// It also re-adds the printed numbers (line prices vs SUBTOTALS, PDR lines vs the PDR total, categories vs the
// subtotal, …) and reports any that don't add up, so a misread never passes silently.
//
// Works on the rows from pdftext.pdfRows (text + x position), so it runs in Node or a browser.

const money = s => { if (s === null || s === undefined) return null; const m = String(s).replace(/[$,\s]/g, '').match(/^(-?\d*\.?\d+)/); return m ? Number(m[1]) : null; };
const r2 = n => Math.round(n * 100) / 100;
const fmtPhone = s => { if (!s) return null; const d = String(s).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : null; };
const PHONE_RE = /\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/;
const isoFromUs = s => { const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (!m) return null; const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; };

// CCC's make abbreviations
const MAKES = { ACUR: 'Acura', ALFA: 'Alfa Romeo', AUDI: 'Audi', BMW: 'BMW', BUIC: 'Buick', CADI: 'Cadillac', CHEV: 'Chevrolet', CHRY: 'Chrysler', DODG: 'Dodge',
  FIAT: 'Fiat', FORD: 'Ford', GENE: 'Genesis', GENS: 'Genesis', GMC: 'GMC', HOND: 'Honda', HYUN: 'Hyundai', INFI: 'Infiniti', JAGU: 'Jaguar', JEEP: 'Jeep', KIA: 'Kia',
  LAND: 'Land Rover', LEXS: 'Lexus', LEXU: 'Lexus', LINC: 'Lincoln', MAZD: 'Mazda', MERZ: 'Mercedes-Benz', MERC: 'Mercury', MINI: 'Mini', MITS: 'Mitsubishi',
  NISS: 'Nissan', PONT: 'Pontiac', PORS: 'Porsche', RAM: 'Ram', RIVN: 'Rivian', SAAB: 'Saab', SATU: 'Saturn', SCIO: 'Scion', SUBA: 'Subaru', SUZU: 'Suzuki',
  TESL: 'Tesla', TOYT: 'Toyota', TOYO: 'Toyota', VOLK: 'Volkswagen', VW: 'Volkswagen', VOLV: 'Volvo', POLE: 'Polestar', LUCI: 'Lucid' };
const OPS = { 'r&i': 'Remove/Install', 'remove/install': 'Remove/Install', 'remove/replace': 'Replace', repl: 'Replace', replace: 'Replace', rpr: 'Repair', repair: 'Repair',
  blnd: 'Blend', blend: 'Blend', refn: 'Refinish', refinish: 'Refinish', pdr: 'PDR', subl: 'Sublet', sublet: 'Sublet', 'o/h': 'Overhaul', overhaul: 'Overhaul',
  algn: 'Align', align: 'Align', sect: 'Section', section: 'Section', "add'l labor": 'Additional Labor', "add'l opr": 'Additional Operation', "add'l cost": 'Additional Cost', 'paint': 'Refinish' };
const LT = { body: 'LAB', b: 'LAB', refn: 'LAR', refinish: 'LAR', r: 'LAR', mech: 'LAM', m: 'LAM', frame: 'LAF', frm: 'LAF', f: 'LAF', struc: 'LAS', struct: 'LAS', s: 'LAS',
  elec: 'LAE', e: 'LAE', glass: 'LAG', g: 'LAG', diag: 'LAD', d: 'LAD' };
const rateType = label => {
  const l = label.toLowerCase();
  if (/suppl|material/.test(l)) return null;
  if (/body/.test(l)) return 'LAB'; if (/refinish|paint/.test(l)) return 'LAR'; if (/mech/.test(l)) return 'LAM'; if (/frame/.test(l)) return 'LAF';
  if (/struct/.test(l)) return 'LAS'; if (/elec/.test(l)) return 'LAE'; if (/glass/.test(l)) return 'LAG'; if (/diag/.test(l)) return 'LAD';
  return null;
};

const TITLES = [
  [/self-?audit/i, 'self_audit'], [/paintless dent repair worksheet/i, 'pdr_worksheet'], [/^parts list/i, 'parts_list'],
  [/final bill/i, 'final_bill'], [/estimate of record/i, 'estimate_of_record'], [/preliminary/i, 'preliminary'],
  [/supplement/i, 'supplement'], [/^(estimate|repair order|work order)\b/i, 'estimate'],
];
const KIND_LABEL = { estimate: 'Estimate', preliminary: 'Preliminary estimate', final_bill: 'Final bill', estimate_of_record: 'Insurance estimate (estimate of record)',
  supplement: 'Supplement', self_audit: 'Self-audit report', pdr_worksheet: 'PDR worksheet', parts_list: 'Parts list', unknown: 'PDF' };

function readCccRows(rows, { lineKind } = {}) {
  const text = r => r.cells.map(c => c.s).join(' ');
  // ---- what document is this
  let title = null, docKind = 'unknown';
  for (const r of rows.slice(0, 25)) {
    const t = text(r).trim();
    // instructions in the header, not the title ("Please e-mail Supplement Requests to:" on Allstate's Estimate of Record)
    if (/request a supplement|supplement requests?\b|direct all supplements|supplements? will be|@|e-?mail/i.test(t)) continue;
    const hit = TITLES.find(([re]) => re.test(t) && t.length < 70);
    if (hit) { title = t; docKind = hit[1]; break; }
  }
  const head = rows.filter(r => r.page === 1);

  // ---- header fields: "Label: value" (same cell, the next cell, or a block underneath)
  const isLabel = s => /:\s*$/.test(s);
  function inline(re, where = head) {
    for (let i = 0; i < where.length; i++) {
      const cells = where[i].cells;
      for (let k = 0; k < cells.length; k++) {
        const m = cells[k].s.match(new RegExp('^(?:' + re.source + ')\\s*:\\s*(.*)$', 'i'));
        if (!m) continue;
        if (m[1].trim()) return m[1].trim();
        const nx = cells[k + 1];
        if (nx && !isLabel(nx.s)) return nx.s.trim();
        return '';
      }
    }
    return null;
  }
  function below(re, max = 6) {
    for (let i = 0; i < head.length; i++) {
      const c = head[i].cells.find(c => new RegExp('^(?:' + re.source + ')\\s*:\\s*$', 'i').test(c.s));
      if (!c) continue;
      const out = []; let lastY = head[i].y;
      for (let j = i + 1; j < head.length && out.length < max; j++) {
        if (lastY - head[j].y > 46) break; // a big gap: the block ended
        const v = head[j].cells.find(x => Math.abs(x.x - c.x) <= 8);
        if (!v) { if (out.length) break; continue; }
        if (isLabel(v.s) || /^[A-Z ]{4,}$/.test(v.s) && /VEHICLE/.test(v.s)) break;
        out.push(v.s.trim()); lastY = head[j].y;
      }
      return out;
    }
    return null;
  }
  const blank = v => (v === null || v === undefined || v === '' ? null : v);
  const claim = blank(inline(/Claim\s*#|Claim(?:\s*Number)?/));
  const policy = blank(inline(/(?:Owner\s+)?Policy\s*#|Policy(?:\s*Number)?/));
  const ro = blank(inline(/RO\s*(?:Number|#)/));
  const dolRaw = inline(/Date of Loss|Loss Date/);
  // owner / customer block
  const block = below(/Owner(?:\s*\(Insured\))?|Customer/) || [];
  const insuredInline = blank(inline(/Insured|Customer|Owner/));
  const nameRaw = block.find(s => /[a-z]/i.test(s) && !PHONE_RE.test(s) && !/@/.test(s)) || insuredInline;
  let first = null, last = null;
  if (nameRaw) {
    if (/,/.test(nameRaw)) { const [l, f] = nameRaw.split(','); last = l.trim(); first = (f || '').trim() || null; }
    else { const w = nameRaw.trim().split(/\s+/); last = w.pop(); first = w.join(' ') || null; }
  }
  const phoneCell = block.find(s => PHONE_RE.test(s));
  const emailCell = block.find(s => /@/.test(s));
  let address = null, city = null, st = null, zip = null;
  for (const s of block) {
    const m = s.match(/^(.+?),\s*([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/);
    if (m) { city = m[1].trim(); st = m[2]; zip = m[3]; }
    else if (!address && /^\d+\s+\S/.test(s) && !PHONE_RE.test(s)) address = s;
  }
  // insurer
  let insurance = blank(inline(/Insurance Company/)) || (below(/Insurance Company/) || [])[0] || (docKind === 'estimate' || docKind === 'final_bill' ? (below(/Insurance/) || [])[0] : null) || blank(inline(/Insurance/));
  if (!insurance && docKind === 'estimate_of_record') insurance = text(rows[0]).trim().replace(/\s+(casualty|insurance|indemnity|general|mutual|property).*$/i, '').trim() || null;
  // adjuster: "Adjuster: LANE, JEFFERY, (808) 219-7656 Business" or a block
  let adjName = null, adjPhone = null, adjEmail = null;
  const adjInline = inline(/Adjuster|Appraiser/);
  if (adjInline) {
    adjPhone = fmtPhone((adjInline.match(PHONE_RE) || [])[0]);
    const nm = adjInline.replace(PHONE_RE, '').replace(/\b(Business|Cell|Home|Day|Evening|Fax|Other)\b/gi, '').replace(/[,\s]+$/, '').trim();
    if (nm) { const p = nm.split(',').map(x => x.trim()).filter(Boolean); adjName = p.length >= 2 ? `${p[1]} ${p[0]}` : p[0]; }
  }
  // other shops' printouts (e.g. Gerber) put the adjuster's phone on its own "Phone:" line right under "Adjuster:"
  if (adjName && !adjPhone) {
    for (let i = 0; i < head.length && !adjPhone; i++) {
      const a = head[i].cells.find(c => /^Adjuster\s*:/i.test(c.s));
      const nx = a && head[i + 1];
      if (!nx || head[i].y - nx.y > 16) continue;
      const k = nx.cells.findIndex(c => Math.abs(c.x - a.x) <= 8 && /^Phone\s*:/i.test(c.s));
      if (k < 0) continue;
      const v = nx.cells[k].s.replace(/^Phone\s*:\s*/i, '') || (nx.cells[k + 1] || {}).s || '';
      adjPhone = fmtPhone((v.match(PHONE_RE) || [])[0]);
    }
  }
  const appr = below(/Appraiser Information/) || [];
  adjEmail = appr.find(s => /@/.test(s)) || null;
  if (adjEmail) adjEmail = adjEmail.toLowerCase();
  // vehicle: "2025 HYUN Elantra SEL …" — the first row that starts with a year and a make code
  let year = null, make = null, model = null;
  for (const r of head) {
    const m = text(r).match(/^((?:19|20)\d{2})\s+([A-Z]{2,5})\s+(\S+)/);
    if (m && (MAKES[m[2]] || /^[A-Z]{3,4}$/.test(m[2]))) { year = m[1]; make = MAKES[m[2]] || m[2]; model = m[3]; break; }
  }
  const vin = blank(inline(/VIN/));
  const plate = blank(inline(/License(?:\s*Plate)?/));
  const color = blank(inline(/Exterior Color|Color/));

  // ---- the line table
  const lines = [];
  let cols = null, active = false, descX = null, prev = null, subtotals = null, ended = false;
  const numCols = ['qty', 'price', 'labor', 'paint'];
  const center = c => (c.x + (c.end ?? c.x)) / 2;
  for (const r of rows) {
    if (ended) break;
    const ss = r.cells.map(c => c.s);
    if (ss.includes('Line') && ss.some(s => /^Description$/.test(s))) {
      cols = {};
      for (const c of r.cells) {
        const k = /^Qty$/i.test(c.s) ? 'qty' : /^Extended/i.test(c.s) ? 'price' : /^Labor/i.test(c.s) ? 'labor' : /^Paint/i.test(c.s) ? 'paint' : /^Part Number/i.test(c.s) ? 'partnum' : /^Description/.test(c.s) ? 'desc' : null;
        if (k) cols[k] = center(c);
      }
      active = true; continue;
    }
    if (!active) continue;
    if (ss.some(s => /^SUBTOTALS$/i.test(s))) {
      const nums = r.cells.filter(c => /^-?[\d,]*\.\d+$/.test(c.s.replace(/[$\s]/g, '')));
      subtotals = {};
      for (const c of nums) { const k = nearest(center(c)); if (k) subtotals[k] = money(c.s); }
      ended = true; break;
    }
    if (/^estimate totals$/i.test(ss[0] || '')) { ended = true; break; }
    if (/^Price \$$/.test(ss.join(' ').trim())) continue;
    const first = r.cells[0];
    const lineNo = /^\d{1,3}$/.test(first.s) ? Number(first.s) : null;
    if (lineNo === null) {
      // a wrapped description or a note under the last line
      if (!prev || descX === null || Math.abs(first.x - descX) > 12) continue;
      const t = ss.join(' ').trim();
      const nm = t.match(/^note\s*:\s*(.*)$/i);
      if (nm) prev.note = prev.note ? `${prev.note} · ${nm[1]}` : nm[1];
      else if (prev.note) prev.note += ' ' + t;
      else prev.description = `${prev.description} ${t}`.trim();
      continue;
    }
    // one estimate line
    const l = { key: 'L' + lineNo, line_no: lineNo, description: '', operation: null, labor_type: null, labor_hours: null, labor_amt: null, paint_hours: null, paint_amt: null,
      part_type: null, part_num: null, part_price: null, quantity: null, other_amt: null, sublet: false, manual: false, note: null, included: false, ver: null, price_flags: null };
    const rest = r.cells.slice(1);
    const textCells = [];
    let extended = null;
    for (const c of rest) {
      const s = c.s.trim();
      if (/^[ES]\d{2}$/.test(s) && !l.ver && !textCells.length) { l.ver = s; continue; }
      if (/^[#*<>^]+$/.test(s) && !textCells.length) { l.manual = true; continue; }
      const isNumberish = /^-?\$?[\d,]*\.?\d+(?:\s*[A-Za-z*#]{1,5}\.?){0,3}$/.test(s) || /^incl\.?$/i.test(s);
      const k = cols && isNumberish && (cols.qty !== undefined || cols.price !== undefined) && center(c) > ((cols.desc ?? 0) + (cols.qty ?? cols.price)) / 2 ? nearest(center(c)) : null;
      if (k === 'qty') { l.quantity = money(s); continue; }
      if (k === 'price') { if (/incl/i.test(s)) l.included = true; else { extended = money(s); const f = s.replace(/^[-$\d,.\s]+/, '').trim(); if (f) l.price_flags = f; } continue; }
      if (k === 'labor') {
        if (/incl/i.test(s)) { l.included = true; continue; }
        const m = s.match(/^(-?\d*\.?\d+)\s*([A-Za-z]+)?/);
        if (m) { l.labor_hours = Number(m[1]); if (m[2]) l.labor_type = LT[m[2].toLowerCase()] || null; }
        continue;
      }
      if (k === 'paint') { if (!/incl/i.test(s)) l.paint_hours = money(s); continue; }
      // short text out in the number columns: the labor type ("Body", "Mech") or a price flag ("X", "T", "s")
      if (cols && cols.price !== undefined && center(c) > cols.price - 15) {
        const near = nearest(center(c));
        if ((near === 'labor' || near === 'paint') && LT[s.toLowerCase()]) { l.labor_type = LT[s.toLowerCase()]; continue; }
        if (/^[A-Za-z*#]{1,2}(?:\s+[A-Za-z*#]{1,2})*$/.test(s) && !/^(oe)$/i.test(s)) { l.price_flags = [l.price_flags, s].filter(Boolean).join(' '); continue; }
      }
      textCells.push(c);
    }
    // text: [operation] description [part number] [part type]
    let tc = textCells.slice();
    if (tc.length >= 2 && OPS[tc[0].s.toLowerCase()]) { l.operation = OPS[tc[0].s.toLowerCase()]; tc = tc.slice(1); }
    if (tc.length) {
      l.description = tc[0].s;
      // where descriptions start (wrapped text and notes line up under it); section headings sit further left
      if (l.operation || tc.length > 1 || r.cells.length > 3) descX = descX === null ? tc[0].x : Math.min(descX, tc[0].x);
      tc = tc.slice(1);
    }
    for (const c of tc) {
      if (/^(other|oem|a\/m|used|reman|rechr|recor|lkq|opt oem|existing|sublet|new)$/i.test(c.s)) l.part_type = c.s.toUpperCase();
      else if (!l.part_num && /\d/.test(c.s) && /^[A-Z0-9][A-Z0-9-]{3,}$/i.test(c.s)) l.part_num = c.s;
      else l.description = `${l.description} ${c.s}`.trim();
    }
    if (l.operation === 'Sublet' || /^sublet$/i.test(l.part_type || '')) l.sublet = true;
    if (extended !== null) { const q = l.quantity || 1; l.part_price = r2(extended / q); if (l.quantity === null) l.quantity = 1; }
    l.extended = extended;
    if (!l.labor_type && l.labor_hours) l.labor_type = 'LAB';
    lines.push(l); prev = l;
  }
  function nearest(x) {
    let best = null, d = Infinity;
    for (const k of numCols) if (cols && cols[k] !== undefined && Math.abs(cols[k] - x) < d) { d = Math.abs(cols[k] - x); best = k; }
    return best;
  }

  // ---- totals
  let pdrFromMisc = false;
  const totals = { items: [], grand: null, deductible: null, customer_pay: null, insurance_pay: null, tax: null, pdr: null, subtotal: null, subtotals };
  const rates = {};
  const ti = rows.findIndex(r => /^estimate totals$/i.test(r.cells[0]?.s || '') || r.cells.some(c => /^ESTIMATE TOTALS$/.test(c.s)));
  if (ti >= 0) {
    let tcols = null;
    for (let i = ti; i < rows.length; i++) {
      const r = rows[i], ss = r.cells.map(c => c.s);
      if (i === ti && ss.length > 1) { tcols = {}; for (const c of r.cells.slice(1)) tcols[c.s.replace(/\s*\$$/, '').toLowerCase()] = center(c); continue; }
      if (/^Category$/i.test(ss[0])) continue;
      if (/Page \d+$/.test(ss[ss.length - 1]) || /^(Estimate Version|Original|Remarks|NOTES)/i.test(ss[0]) && totals.grand !== null) break;
      if (r.page !== rows[ti].page && i > ti + 1 && totals.grand !== null) break;
      const label = ss[0];
      const nums = r.cells.slice(1);
      if (!nums.length || !/[a-z]/i.test(label)) continue;
      const item = { desc: label, amt: null, hours: null, rate: null, markup: null };
      const plain = [];
      for (const c of nums) {
        const s = c.s;
        if (/\/\s*hr$/i.test(s)) item.rate = money(s);
        else if (/hrs?$/i.test(s)) item.hours = money(s);
        else if (/%$/.test(s) || s === '@' || /^tier/i.test(s)) continue;
        else if (/^\$?\s*-?[\d,]*\.\d+$/.test(s.replace(/\s/g, ''))) plain.push(c);
      }
      if (!plain.length) continue;
      const last = plain[plain.length - 1];
      item.amt = money(last.s);
      if (tcols) { // shop layout: Discount / Markup / Rate / Total Hours / Total
        for (const c of plain.slice(0, -1)) {
          let best = null, d = Infinity; for (const [k, x] of Object.entries(tcols)) if (Math.abs(x - center(c)) < d) { d = Math.abs(x - center(c)); best = k; }
          if (/rate/.test(best)) item.rate = money(c.s); else if (/hour/.test(best)) item.hours = money(c.s); else if (/markup/.test(best)) item.markup = money(c.s);
        }
      } else if (plain.length > 1 && /tax/i.test(label)) item.basis = money(plain[0].s);
      totals.items.push(item);
      const L = label.toLowerCase();
      if (/^(grand total|total cost of repairs)$/.test(L)) totals.grand = item.amt;
      else if (/^deductible$/.test(L)) totals.deductible = item.amt;
      else if (/^customer pay$/.test(L)) totals.customer_pay = item.amt;
      else if (/^(insurance pay|net cost of repairs|net total|insurance total)/.test(L) && totals.insurance_pay === null) totals.insurance_pay = item.amt;
      else if (/^subtotal$/.test(L)) totals.subtotal = item.amt;
      else if (/tax/.test(L)) totals.tax = r2((totals.tax || 0) + item.amt);
      else if (/^p\.?d\.?r$/.test(L)) totals.pdr = item.amt;
      const rt = rateType(label);
      if (rt && item.rate && /labor/i.test(label) && rates[rt] === undefined) rates[rt] = item.rate;
    }
    // shop layout prints the PDR total on "Miscellaneous" (with its markup)
    if (totals.pdr === null) { const misc = totals.items.find(t => /^miscellaneous$/i.test(t.desc) && t.markup !== null); if (misc) { totals.pdr = misc.amt; pdrFromMisc = true; } }
    if (totals.insurance_pay === null) { const it = totals.items.find(t => /insurance total/i.test(t.desc)); if (it) totals.insurance_pay = it.amt; }
  }
  // labor/paint $ from the rates, then classify like the XML import
  const PDR_OP = l => l.operation === 'PDR';
  for (const l of lines) {
    if (l.labor_hours && l.labor_type && rates[l.labor_type] !== undefined) l.labor_amt = r2(l.labor_hours * rates[l.labor_type]);
    if (l.paint_hours && rates.LAR !== undefined) l.paint_amt = r2(l.paint_hours * rates.LAR);
    if (!l.description && l.note) { l.description = l.note; l.note = null; }
    l.kind = lineKind ? lineKind(l) : (PDR_OP(l) ? 'pdr' : 'other');
    if (l.kind === 'pdr' && !l.labor_amt) {
      // PDR is priced in dollars: keep it as the line's labor $ (as the XML import does)
      l.labor_amt = l.extended ?? l.part_price; l.part_price = null; l.quantity = null; l.part_type = null;
    }
  }
  // ---- re-add the printed numbers
  const checks = [];
  const check = (label, printed, computed, tol = 0.015) => { if (printed === null || printed === undefined || computed === null) return; checks.push({ label, printed: r2(printed), computed: r2(computed), ok: Math.abs(printed - computed) <= tol }); };
  const sum = (arr, f) => r2(arr.reduce((t, x) => t + (Number(f(x)) || 0), 0));
  if (lines.length) {
    if (subtotals) {
      check('Line prices add up to the SUBTOTALS line', subtotals.price, sum(lines, l => l.extended));
      check('Labor hours add up to the SUBTOTALS line', subtotals.labor, sum(lines, l => l.labor_hours), 0.05);
      check('Paint hours add up to the SUBTOTALS line', subtotals.paint, sum(lines, l => l.paint_hours), 0.05);
    }
    // the shop's own Estimate / Final Bill prints PDR lines at the base price and the add-ons (+25% etc.) as one markup
    // CCC's PDR total counts lines with the PDR operation; a typed-in "oversize dents" line lands in Miscellaneous
    const anyPdrOp = lines.some(l => l.operation === 'PDR');
    const pdrMarkup = totals.items.find(t => /^miscellaneous$/i.test(t.desc) && t.markup !== null)?.markup || 0;
    // "Miscellaneous" also carries the estimate's other "Other"-type charges (e.g. corrosion protection)
    const miscOther = pdrFromMisc ? sum(lines.filter(l => l.kind !== 'pdr' && /^other$/i.test(l.part_type || '') && l.part_price), l => l.part_price * (l.quantity || 1)) : 0;
    if (totals.pdr !== null) check(pdrMarkup ? `PDR lines + markup${miscOther ? ' + other charges' : ''} add up to the ${pdrFromMisc ? 'Miscellaneous' : 'PDR'} total` : 'PDR lines add up to the PDR total', totals.pdr, sum(lines.filter(l => l.kind === 'pdr' && (!anyPdrOp || l.operation === 'PDR')), l => l.labor_amt) + pdrMarkup + miscOther);
    totals.pdr_markup = pdrMarkup || null;
    for (const it of totals.items) if (it.hours && it.rate && /labor|supplies|material/i.test(it.desc)) check(`${it.desc}: ${it.hours} hrs × $${it.rate}`, it.amt, it.hours * it.rate);
  }
  if (totals.subtotal !== null) {
    const cats = []; for (const it of totals.items) { if (/^subtotal$/i.test(it.desc)) break; cats.push(it); }
    if (cats.length) check('Categories add up to the subtotal', totals.subtotal, sum(cats, t => t.amt));
    if (totals.grand !== null) check('Subtotal + tax = grand total', totals.grand, totals.subtotal + (totals.tax || 0));
  }
  if (totals.grand !== null && totals.deductible && totals.insurance_pay !== null) check('Grand total − deductible = insurance pays', totals.insurance_pay, totals.grand - totals.deductible - (totals.customer_pay && totals.customer_pay !== totals.deductible ? totals.customer_pay - totals.deductible : 0));

  // ---- version
  const supNum = Math.max(0, ...lines.map(l => (l.ver && l.ver[0] === 'S' ? Number(l.ver.slice(1)) : 0)), Number(((title || '').match(/supplement\s*(\d+)/i) || [])[1] || 0));
  const version = { code: supNum ? 'SU' : 'EM', num: supNum, label: supNum ? `Supplement ${supNum}` : 'Estimate' };

  // ---- self-audit: rate changes; PDR worksheet: dent counts
  const rate_changes = [];
  const rc = rows.findIndex(r => /^RATE CHANGES$/i.test(r.cells[0]?.s || ''));
  if (rc >= 0) for (let i = rc + 1; i < rows.length; i++) {
    const ss = rows[i].cells.map(c => c.s);
    if (/^Category$/i.test(ss[0])) continue;
    if (ss.length < 3 || money(ss[1]) === null) break;
    rate_changes.push({ category: ss[0], profile: money(ss[1]), estimate: money(ss[2]) });
  }
  const dent_counts = [];
  const dh = rows.findIndex(r => r.cells[0]?.s === 'Panel' && r.cells.some(c => /^(Dime|Nickel|Quarter)$/.test(c.s)));
  if (dh >= 0) {
    const hcols = rows[dh].cells.slice(1).map(c => ({ k: c.s.toLowerCase(), x: center(c) }));
    for (let i = dh + 1; i < rows.length; i++) {
      const r = rows[i];
      if (/^total\b/i.test(r.cells[0].s) || /\d{1,2}\/\d{1,2}\/\d{4}/.test(r.cells[0].s)) break;
      if (r.cells.length === 1) { if (dent_counts.length && r.page === rows[dh].page) dent_counts[dent_counts.length - 1].panel += ' ' + r.cells[0].s; else if (dent_counts.length) break; continue; }
      const row = { panel: r.cells[0].s };
      for (const c of r.cells.slice(1)) { let best = null, d = Infinity; for (const h of hcols) if (Math.abs(h.x - center(c)) < d) { d = Math.abs(h.x - center(c)); best = h.k; } if (best) row[best] = money(c.s); }
      if (Object.keys(row).length < 3) break;
      dent_counts.push(row);
    }
  }

  const fields = {
    claim_number: claim, policy_no: policy, ro_number: ro, dol: isoFromUs(dolRaw),
    insurance: insurance || null,
    deductible: (() => { const d = totals.deductible ?? money(inline(/Deductible/)); return d ? `$${d.toLocaleString('en-US')}` : null; })(),
    estimate_total: totals.grand !== null ? totals.grand.toFixed(2) : null,
    first_name: first, last_name: last, customer_phone: fmtPhone(phoneCell), customer_email: emailCell ? emailCell.toLowerCase() : null,
    address, city, st, zip,
    vehicle: [year, color, make, model].filter(Boolean).join(' ').toUpperCase() || null,
    cust_year: year, cust_make: make, cust_model: model, cust_color: color, cust_vin: vin, cust_plate: plate,
    adj_name: adjName, adj_phone: adjPhone, adj_email: adjEmail,
  };
  for (const k of Object.keys(fields)) if (fields[k] === '' || fields[k] === undefined) fields[k] = null;
  for (const l of lines) { delete l.extended; }
  return { doc_kind: docKind, doc_label: KIND_LABEL[docKind], title, fields, version, rates, lines, totals, checks, rate_changes, dent_counts, pages: rows.length ? rows[rows.length - 1].page : 0 };
}

// Node: bytes → result. A scan (no text) goes through OCR when it's set up (OCR_URL), and the OCR'd text is cleaned
// up before it's read; the result then has ocr: true. Without OCR a scan comes back with no_text: true.
//   cleanOcr: the PDF already has an OCR text layer (tests) — clean it up the same way
async function readCccPdf(buf, { ocr = true, cleanOcr = false } = {}) {
  const zlib = require('zlib');
  const { pdfText, pdfRows } = require('./pdftext');
  const { lineKind } = require('./bms');
  const { ocrPdf, cleanOcrRows } = require('./ocr');
  const inflate = b => { try { return zlib.inflateSync(b); } catch { try { return zlib.inflateRawSync(b); } catch { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } } };
  const rowsOf = async b => pdfRows(await pdfText(new Uint8Array(b), inflate));
  let rows = await rowsOf(buf), viaOcr = cleanOcr, ocrError = null, ocrPdfBuf = null;
  if (!rows.length && ocr) {
    try { ocrPdfBuf = await ocrPdf(buf); if (ocrPdfBuf) { rows = await rowsOf(ocrPdfBuf); viaOcr = true; } }
    catch (e) { ocrError = e.message; }
  }
  if (!rows.length) return { doc_kind: 'unknown', doc_label: 'PDF', no_text: true, ocr_error: ocrError, lines: [], checks: [], fields: {}, totals: {}, rates: {}, rate_changes: [], dent_counts: [] };
  if (viaOcr) rows = cleanOcrRows(rows);
  // Mitchell estimates (Progressive and others) have their own layout
  const { isMitchell, readMitchellRows } = require('./mitchellpdf');
  const r = isMitchell(rows) ? readMitchellRows(rows, { lineKind }) : readCccRows(rows, { lineKind });
  if (viaOcr) { r.ocr = true; if (ocrPdfBuf) Object.defineProperty(r, 'ocr_pdf', { value: ocrPdfBuf, enumerable: false }); }
  return r;
}

// printouts that carry estimate lines
const ESTIMATE_PDFS = ['estimate', 'preliminary', 'final_bill', 'estimate_of_record', 'supplement'];

// Admin troubleshooting: what the OCR service saw on a scan (raw text rows, before the cleanup), to tune src/ocr.js
async function ocrRowsOf(buf) {
  const zlib = require('zlib');
  const { pdfText, pdfRows } = require('./pdftext');
  const { ocrPdf } = require('./ocr');
  const inflate = b => { try { return zlib.inflateSync(b); } catch { try { return zlib.inflateRawSync(b); } catch { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } } };
  const out = await ocrPdf(buf);
  if (!out) return null;
  return pdfRows(await pdfText(new Uint8Array(out), inflate));
}
if (typeof module !== 'undefined') module.exports = { readCccRows, readCccPdf, ocrRowsOf, ESTIMATE_PDFS, KIND_LABEL, MAKES };
