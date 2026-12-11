// Reads Mitchell estimates (PDF) — Progressive, and other insurers that write in Mitchell Cloud Estimating — into the
// same shape the CCC ONE PDF reader produces (cccpdf.readCccRows), so they get the repair order, the price-chart check
// and the count-sheet comparison.
//
// A Mitchell estimate prints:
//   page 1   header: insurer, Estimate ID / "Original" or "Supplement N", claim, owner, adjuster, deductible, loss date,
//            the vehicle on one line, color, license, VIN, odometer
//   lines    Line # | code | Description | Operation | (labor) Type | Total Units | (part) Type | Number | Qty | Total Price | Tax
//            Section headings in between ("Front Fender"); wrapped operations ("Remove /" + "Install") on the next row.
//            PDR is a "Paintless Repair" Sublet line with its dollars, followed by a 900501 line with the count:
//            "24 Quarter Size Dent(s), Larger Dent @$200.00" (the larger-dent dollars are part of the line's price)
//   totals   Estimate Totals: labor units × rate (+ sublet), parts, costs, Gross Total, Deductible, Net Estimate Total.
//            Bold text is printed twice over, so it comes out doubled ("$$6655..0000" = "$65.00").
const money = s => { if (s === null || s === undefined) return null; const m = String(s).replace(/[$,\s]/g, '').match(/^(-?\d*\.?\d+)/); return m ? Number(m[1]) : null; };
const r2 = n => Math.round(n * 100) / 100;
const fmtPhone = s => { if (!s) return null; const d = String(s).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : null; };
const isoFromUs = s => { const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (!m) return null; const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; };
// "$$6655..0000" → "$65.00" (bold text drawn twice); leaves normal text alone
const undoubleWord = w => {
  if (w.length < 2 || w.length % 2) return null;
  for (let i = 0; i < w.length; i += 2) if (w[i] !== w[i + 1]) return null;
  let out = ''; for (let i = 0; i < w.length; i += 2) out += w[i]; return out;
};
// every word doubled (the spaces between them aren't): "EEssttiimmaattee TToottaallss" → "Estimate Totals"
const undouble = s => { const words = s.split(' '); if (s.replace(/\s/g, '').length < 4) return s; const u = words.map(undoubleWord); return u.every(w => w !== null) ? u.join(' ') : s; };
const FOOTER = /Committed On|Mitchell (Cloud )?Estimating|Copyright \d|All Rights Reserved|Printed On|Page \d+ of \d+|OEM [A-Z]{3}_\d|MCE PHX|Profile Version/i;
const OPS = { 'remove / install': 'Remove/Install', 'remove / replace': 'Replace', 'refinish only': 'Refinish', blend: 'Blend', 'paintless repair': 'PDR',
  repair: 'Repair', 'additional cost': 'Additional Cost', 'additional operation': 'Additional Operation', 'additional labor': 'Additional Labor', refinish: 'Refinish',
  'remove / replace / align': 'Replace', 'r&i': 'Remove/Install', align: 'Align', overhaul: 'Overhaul', sublet: 'Sublet' };
const LT = { body: 'LAB', refinish: 'LAR', mechanical: 'LAM', frame: 'LAF', structural: 'LAS', electrical: 'LAE', glass: 'LAG', diagnostic: 'LAD' };
// "R Fender Panel" → "RT Fender Panel", "Frt" → "Front", so the panel matcher (RT / LT / FRONT) finds it
const tidy = d => String(d || '').replace(/^LR\s+(ROOF\s*RAIL)/i, 'LT $1').replace(/^RR\s+(ROOF\s*RAIL)/i, 'RT $1').replace(/^R\s/, 'RT ').replace(/^L\s/, 'LT ').replace(/\bFrt\b/g, 'Front').replace(/\bRr\b/g, 'Rear').replace(/\s+/g, ' ').trim();

const isMitchell = rows => rows.some(r => r.cells.some(c => /Mitchell (Cloud )?Estimating|Mitchell International/i.test(c.s)));

function readMitchellRows(rows, { lineKind } = {}) {
  rows = rows.map(r => ({ ...r, cells: r.cells.map(c => ({ ...c, s: undouble(c.s) })) }));
  // the header: everything before the first line table (Mercury's runs onto page 2)
  const firstTable = rows.findIndex(r => r.cells.some(c => /^Line #$/.test(c.s)));
  const p1 = firstTable > 0 ? rows.slice(0, firstTable) : rows.filter(r => r.page === 1);
  const at = (label, dx = 30) => { // the value under a label on page 1 (same column)
    for (let i = 0; i < p1.length; i++) {
      const c = p1[i].cells.find(c => c.s === label); if (!c) continue;
      for (let j = i + 1; j < Math.min(i + 4, p1.length); j++) { const v = p1[j].cells.find(v => Math.abs(v.x - c.x) < dx); if (v) return { s: v.s, i: j, x: c.x }; }
    }
    return null;
  };
  const under = (label, n = 2) => { const v = at(label); if (!v) return []; const out = [v.s]; for (let j = v.i + 1; j < Math.min(v.i + n, p1.length); j++) { const w = p1[j].cells.find(w => Math.abs(w.x - v.x) < 30); if (w) out.push(w.s); else break; } return out; };

  // ---- header
  const insurer = (() => { const r = p1.find(r => r.cells.some(c => /insurance|casualty|mutual|indemnity/i.test(c.s) && !/^underwriter$/i.test(c.s))); return r ? r.cells.find(c => /insurance|casualty|mutual|indemnity/i.test(c.s)).s : null; })();
  const verText = (() => { const v = at('Estimate ID'); if (!v) return ''; const r = p1[v.i + 1]; return r ? (r.cells.find(c => Math.abs(c.x - v.x) < 30)?.s || '') : ''; })();
  const supNum = Number((verText.match(/supplement\s*(\d+)/i) || [])[1] || 0);
  const claim = at('Claim Number')?.s || null, policy = at('Policy Number')?.s || null;
  const owner = at('Owner')?.s || null;
  const adj = under('Adjuster', 2), appr = under('Appraiser', 2);
  const adjName = adj[0] || appr[0] || null, adjPhone = fmtPhone((adj[1] || appr[1] || '').match(/\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/)?.[0]);
  const ded = money(at('Deductible')?.s);
  const dol = isoFromUs(at('Loss Date')?.s);
  const vehRow = p1.find(r => /^(19|20)\d{2}\s+\S+/.test(r.cells[0]?.s || '') && r.cells.length === 1);
  const veh = vehRow ? vehRow.cells[0].s : '';
  const vm = veh.match(/^((?:19|20)\d{2})\s+(\S+(?:\s+Benz)?)\s+(\S+)/);
  const year = vm ? vm[1] : null, make = vm ? vm[2] : null, model = vm ? vm[3] : null;
  const color = at('Exterior Color')?.s || null, plate = at('License')?.s || null, vin = (at('VIN')?.s || '').replace(/\s/g, '') || null;

  // ---- lines
  const lines = [];
  let cols = null, section = null, prev = null, inLines = false;
  const near = x => { let best = null, d = Infinity; for (const [k, cx] of Object.entries(cols || {})) if (Math.abs(cx - x) < d) { d = Math.abs(cx - x); best = k; } return best; };
  for (let ri = 0; ri < rows.length; ri++) {
    const r = rows[ri], ss = r.cells.map(c => c.s);
    if (ss.some(s => /^Line #$/.test(s)) && ss.includes('Description')) {
      cols = {};
      for (const c of r.cells) {
        if (/^Line #$/.test(c.s)) cols.line = c.x;
        else if (c.s === 'Description') cols.desc = c.x;
        else if (c.s === 'Operation') cols.op = c.x;
        else if (c.s === 'Type') { if (cols.ltype === undefined) cols.ltype = c.x; else cols.ptype = c.x; }
        else if (/^Total Units$/.test(c.s)) cols.units = c.x;
        else if (c.s === 'Number') cols.pnum = c.x;
        else if (/^Qty/.test(c.s)) { cols.qty = c.x; cols.price = c.x + 20; }
        else if (c.s === 'Tax') cols.tax = c.x;
      }
      inLines = true; continue;
    }
    if (!inLines) continue;
    if (/^\*\* Judgment Item|^Parts Vendors$|^Estimate Totals$/i.test(ss[0] || '')) { inLines = false; continue; }
    if (ss.some(s => FOOTER.test(s)) || r.y < 70 || /^(LABOR|PART)$/.test(ss[0])) continue;
    const first = r.cells[0];
    const lineNo = /^\d{1,3}$/.test(first.s) && first.x < (cols.desc ?? 100) - 20 ? Number(first.s) : null;
    if (lineNo === null) {
      // a section heading at the left edge, or a wrapped piece of the line above
      if (r.cells.length === 1 && first.x < (cols.line ?? 30) + 10 && !/\d/.test(first.s)) {
        section = first.s.toUpperCase();
        lines.push({ key: 'S' + ri, line_no: null, kind: 'section', description: section, operation: null, labor_type: null, labor_hours: null, labor_amt: null, paint_hours: null, paint_amt: null,
          part_type: null, part_num: null, part_price: null, quantity: null, other_amt: null, sublet: false, manual: false, note: null, included: false, ver: null, price_flags: null });
        prev = null; continue;
      }
      if (!prev) continue;
      for (const c of r.cells) {
        const k = near(c.x);
        if (k === 'op') prev._op = `${prev._op} ${c.s}`.trim();
        else if (k === 'ptype') prev._ptype = `${prev._ptype || ''} ${c.s}`.trim();
        else if (k === 'desc' || k === 'line') { if (prev._countLine) prev.note = `${prev.note} ${c.s}`.trim(); else prev.description = `${prev.description} ${c.s}`.trim(); }
      }
      continue;
    }
    const l = { key: 'L' + lineNo, line_no: lineNo, description: '', operation: null, labor_type: null, labor_hours: null, labor_amt: null, paint_hours: null, paint_amt: null,
      part_type: null, part_num: null, part_price: null, quantity: null, other_amt: null, sublet: false, manual: false, note: null, included: false, ver: null, price_flags: null, _op: '' };
    let code = null, price = null;
    for (const c of r.cells.slice(1)) {
      const k = near(c.x), s = c.s.trim();
      if (code === null && /^(\d{6}|AUTO)$/.test(s) && c.x < (cols.desc ?? 100)) { code = s; continue; }
      if (/^\$/.test(s) || (k === 'price' && /^-?[\d,]+\.\d\d\*?$/.test(s))) { price = money(s); if (/\*$/.test(s)) l.price_flags = '*'; continue; }
      if (k === 'desc') l.description = `${l.description} ${s}`.trim();
      else if (k === 'op') l._op = `${l._op} ${s}`.trim();
      else if (k === 'ltype') l._ltype = s.replace(/\*$/, '');
      else if (k === 'units') { if (/^INC/i.test(s)) l.included = true; else { const m = s.match(/^(-?\d*\.?\d+)/); if (m) l._units = Number(m[1]); } if (/[#*]/.test(s)) l.manual = true; }
      else if (k === 'ptype') l._ptype = s;
      else if (k === 'pnum') l.part_num = s;
      else if (k === 'qty' && /^\d+$/.test(s)) l.quantity = Number(s);
      else if (k === 'tax') { /* Yes / blank */ }
    }
    l._code = code; l._price = price;
    // a dent-count line (code 900501) belongs to the PDR line above it
    if (code === '900501' && prev && /paintless/i.test(prev._op || '') && !prev._countLine) { prev.note = l.description; prev._countLine = true; continue; }
    lines.push(l); prev = l;
  }

  // ---- finish each line
  const rates = {};
  // rates from the totals: "Body Labor | 16.2 | $65.00 | $5,350.00 | $6,403.00", "Mechanical Labor | 1.0$105.00 | $105.00"
  const totals = { items: [], grand: null, deductible: null, customer_pay: null, insurance_pay: null, tax: null, pdr: null, subtotal: null, subtotals: null };
  const ti = rows.findIndex(r => /^Estimate Totals$/i.test(r.cells.map(c => c.s).join(' ').trim()));
  let sublet = null;
  if (ti >= 0) for (let i = ti + 1; i < rows.length; i++) {
    const cs = rows[i].cells, label = cs.map(c => c.s).filter(s => !/[\d$]/.test(s)).join(' ').trim(), nums = cs.map(c => c.s).filter(s => /\d/.test(s));
    if (/Labor$/i.test(label) && !/^Total Labor$/i.test(label) && nums.length) {
      const joined = nums.join(' '), unitsRate = joined.match(/^(\d*\.?\d+)\s*\$\s*([\d,]+\.\d\d)/);
      const units = unitsRate ? Number(unitsRate[1]) : null, rate = unitsRate ? money(unitsRate[2]) : null;
      const amt = money(nums[nums.length - 1]);
      const t = /body/i.test(label) ? 'LAB' : /refinish|paint/i.test(label) ? 'LAR' : /mech/i.test(label) ? 'LAM' : /frame/i.test(label) ? 'LAF' : /struct/i.test(label) ? 'LAS' : /elec/i.test(label) ? 'LAE' : /glass/i.test(label) ? 'LAG' : /diag/i.test(label) ? 'LAD' : null;
      if (t && rate) rates[t] = rate;
      // a sublet column between the rate and the total (Body Labor carries the PDR sublets)
      if (nums.length >= 4 || (unitsRate && nums.length >= 3)) { const sv = money(nums[nums.length - 2]); if (sv && sv !== rate) sublet = r2((sublet || 0) + sv); }
      totals.items.push({ desc: label, hours: units, rate, amt });
      continue;
    }
    const amt = nums.length ? money(nums[nums.length - 1].replace(/^-?-/, '-')) : null;
    if (/^Gross Total$/i.test(label) && amt !== null) totals.grand = Math.abs(amt);
    else if (/^Deductible$/i.test(label) && amt !== null) totals.deductible = Math.abs(amt);
    else if (/^Net Estimate Total$/i.test(label) && amt !== null) totals.insurance_pay = amt;
    else if (/^Total Customer$/i.test(label) && amt !== null) totals.customer_pay = Math.abs(amt);
    else if (/^Tax$/i.test(label) && amt !== null) totals.tax = amt; // the Gross Totals tax (printed last)
    else if (/^(Labor Total|Parts Total|Costs Total)$/i.test(label) && amt !== null) totals.items.push({ desc: label, amt });
    if (/^Net Estimate Total$/i.test(label)) break;
  }

  for (const l of lines) {
    if (l.kind === 'section') continue;
    const opText = (l._op || '').toLowerCase().replace(/\s+/g, ' ').trim();
    l.operation = OPS[opText] || (opText ? l._op : null);
    const lt = LT[(l._ltype || '').toLowerCase()] || null;
    if (l._units != null) {
      if (lt === 'LAR') l.paint_hours = l._units; else if (l._units) { l.labor_hours = l._units; l.labor_type = lt || 'LAB'; }
    }
    const ptype = (l._ptype || '').trim();
    if (/^sublet$/i.test(ptype)) l.sublet = true;
    l.part_type = ptype && !/^existing$/i.test(ptype) ? ptype.toUpperCase() : null;
    if (l.operation === 'PDR') {
      // PDR dollars are the line's labor $; the larger-dent dollars in the note go on their own oversize line
      l.description = tidy(l.description);
      l.labor_amt = l._price; l.sublet = false; l.part_type = null;
    } else if (l._price !== null) {
      if (/^additional cost$/i.test(l.operation || '') || (!l.part_num && !l.part_type)) l.other_amt = l._price;
      else { const q = l.quantity || 1; l.part_price = r2(l._price / q); if (!l.quantity) l.quantity = 1; }
    }
    if (l.labor_hours && l.labor_type && rates[l.labor_type] !== undefined) l.labor_amt = r2(l.labor_hours * rates[l.labor_type]);
    if (l.paint_hours && rates.LAR !== undefined) l.paint_amt = r2(l.paint_hours * rates.LAR);
    l.description = l.operation === 'PDR' ? l.description : tidy(l.description);
    l.kind = l.operation === 'PDR' ? 'pdr' : lineKind ? lineKind(l) : 'other';
  }
  // split out the larger-dent dollars ("Larger Dent @$200.00") as an oversize line under the panel
  const out = [];
  for (const l of lines) {
    const extra = l.kind === 'pdr' ? money((String(l.note || '').match(/Larger Dent[^@]*@\s*\$?([\d,]+\.?\d*)/i) || [])[1]) : null;
    if (extra && l.labor_amt) {
      l.labor_amt = r2(l.labor_amt - extra);
      out.push(l, { ...l, key: l.key + 'OS', line_no: null, description: 'Oversize dents (larger dents)', note: null, labor_amt: extra, kind: 'pdr' });
    } else out.push(l);
  }
  for (const l of out) for (const k of Object.keys(l)) if (k[0] === '_') delete l[k];
  const finalLines = out;

  // ---- checks: re-add the printed numbers
  const checks = [];
  const check = (label, printed, computed, tol = 0.02) => { if (printed === null || printed === undefined || computed === null) return; checks.push({ label, printed: r2(printed), computed: r2(computed), ok: Math.abs(printed - computed) <= tol }); };
  const sum = (arr, f) => r2(arr.reduce((t, l) => t + (Number(f(l)) || 0), 0));
  const pdrLines = finalLines.filter(l => l.kind === 'pdr');
  if (sublet !== null) check('PDR lines add up to the Body Labor sublet total', sublet, sum(pdrLines, l => l.labor_amt));
  const bodyItem = totals.items.find(t => /^Body Labor$/i.test(t.desc));
  if (bodyItem && bodyItem.hours !== null) check('Body hours add up to the Body Labor units', bodyItem.hours, sum(finalLines.filter(l => l.labor_type === 'LAB'), l => l.labor_hours), 0.05);
  const refItem = totals.items.find(t => /^Refinish Labor$/i.test(t.desc));
  if (refItem && refItem.hours !== null) check('Refinish hours add up to the Refinish Labor units', refItem.hours, sum(finalLines, l => l.paint_hours), 0.05);
  const lab = totals.items.find(t => /^Labor Total$/i.test(t.desc)), parts = totals.items.find(t => /^Parts Total$/i.test(t.desc)), costs = totals.items.find(t => /^Costs Total$/i.test(t.desc));
  if (totals.grand !== null && lab && parts && costs) check('Labor + parts + costs = gross total', totals.grand, lab.amt + parts.amt + costs.amt);
  if (totals.grand !== null && totals.deductible !== null && totals.insurance_pay !== null) check('Gross total − deductible = net estimate total', totals.insurance_pay, totals.grand - totals.deductible);
  totals.pdr = sum(pdrLines, l => l.labor_amt) || null;

  const [first, ...rest] = String(owner || '').split(/\s+/);
  const fields = {
    claim_number: claim, policy_no: policy, ro_number: null, dol, insurance: insurer,
    deductible: ded ? `$${ded.toLocaleString('en-US')}` : null,
    estimate_total: totals.grand !== null ? totals.grand.toFixed(2) : null,
    first_name: first || null, last_name: rest.join(' ') || null, customer_phone: null, customer_email: null, address: null, city: null, st: null, zip: null,
    vehicle: [year, color, make, model].filter(Boolean).join(' ').toUpperCase() || null,
    cust_year: year, cust_make: make, cust_model: model, cust_color: color, cust_vin: vin, cust_plate: plate,
    adj_name: adjName, adj_phone: adjPhone, adj_email: null,
  };
  for (const k of Object.keys(fields)) if (fields[k] === '' || fields[k] === undefined) fields[k] = null;
  const version = { code: supNum ? 'SU' : 'EM', num: supNum, label: supNum ? `Supplement ${supNum}` : 'Estimate' };
  return { doc_kind: supNum ? 'supplement' : 'estimate_of_record', doc_label: `Insurance estimate (Mitchell${insurer ? ' · ' + insurer.replace(/\s+(advanced\s+)?(insurance|casualty|mutual|indemnity).*$/i, '') : ''})`,
    title: `${insurer || 'Mitchell'} estimate ${verText}`.trim(), fields, version, rates, lines: finalLines, totals, checks, rate_changes: [], dent_counts: [], pages: rows.length ? rows[rows.length - 1].page : 0, source_format: 'mitchell' };
}

if (typeof module !== 'undefined') module.exports = { readMitchellRows, isMitchell };
