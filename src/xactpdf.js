// Reads insurance estimates printed from Xactimate (most carriers: State Farm, Allstate, USAA, Farmers…) and from
// Symbility / CoreLogic Claims Connect (Travelers, Liberty Mutual, Nationwide and others) into what a roofing job needs:
//   fields  → the Customers grid: insured, property address, phone, email, carrier, claim #, policy #, date of loss,
//             adjuster, deductible, RCV, ACV, depreciation, O&P and roof squares
//   totals  → every money line of the summary (RCV, recoverable / non-recoverable depreciation, ACV, deductible,
//             net claim, net if depreciation is recovered, overhead, profit, tax)
//   lines   → each line item (description, quantity, unit, unit price, tax, O&P, RCV, depreciation, ACV) by section
//   roof    → squares, surface area and pitch from the roof area summary, or added up from the shingle lines
//   checks  → the printed totals re-added (lines vs line item total, RCV − depreciation = ACV, ACV − deductible =
//             net claim) so a misread never passes silently
// Works on the rows from pdftext.pdfRows (text + x position), so it runs in Node or a browser.
// Xactimate's own .ESX export is encrypted by Verisk and can't be read by other software, so the PDF is what's read.

const money = s => {
  if (s === null || s === undefined) return null;
  const t = String(s).trim(), neg = /^\(.*\)$|^<.*>$|^-/.test(t);
  const m = t.replace(/[$,\s()<>]/g, '').replace(/^-/, '').match(/^(\d*\.?\d+)/);
  return m ? (neg ? -1 : 1) * Number(m[1]) : null;
};
const r2 = n => Math.round(n * 100) / 100;
const fmtPhone = s => { if (!s) return null; const d = String(s).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : null; };
const PHONE_RE = /\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const isoFromUs = s => { const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (!m) return null; const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; };
const NUM = String.raw`\(?<?-?\$?\d[\d,]*\.\d{2}>?\)?`; // a printed amount: 1,234.56  (1,234.56)  <12.00>  -5.00
const NUM_RE = new RegExp('^' + NUM + '$');
const UNITS = ['SQ', 'LF', 'SF', 'EA', 'HR', 'DA', 'WK', 'MO', 'CY', 'CF', 'SY', 'LS', 'RL', 'BX', 'GL', 'TN', 'PR', 'BD', 'ST', 'KT', 'MH', 'LB', 'DY'];
const UNIT_RE = new RegExp(`^(-?[\\d,]*\\.?\\d+)\\s*(${UNITS.join('|')})$`, 'i');

const INSURERS = ['State Farm', 'Allstate', 'USAA', 'Farmers', 'Liberty Mutual', 'Nationwide', 'Travelers', 'American Family', 'Erie', 'Auto-Owners',
  'The Hartford', 'Safeco', 'Progressive', 'GEICO', 'Chubb', 'Country Financial', 'Shelter', 'Kemper', 'Mercury', 'Homesite', 'Universal Property',
  'Citizens', 'Openly', 'Lemonade', 'Hippo', 'Kin Insurance', 'Foremost', 'MetLife', 'Encompass', 'Amica', 'Westfield', 'Cincinnati Insurance',
  'Grange', 'Texas Farm Bureau', 'Farm Bureau', 'COUNTRY Financial', 'Germania', 'Branch', 'Wright', 'Assurant', 'American Modern', 'Stillwater',
  'Pure Insurance', 'Plymouth Rock', 'Hanover', 'Selective', 'Philadelphia', 'Frontline', 'Heritage', 'Tower Hill', 'Florida Peninsula', 'Security First'];

function detect(text) {
  if (/symbility|corelogic|claims\s*connect|mobile\s*claims/i.test(text)) return 'symbility';
  if (/xactimate|xactware|verisk|net claim if depreciation is recovered|recap of taxes, overhead and profit|recap by (room|category)|price list:\s*\w{4,}/i.test(text)) return 'xactimate';
  if (/replacement cost value|\bRCV\b/i.test(text) && /actual cash value|\bACV\b/i.test(text)) return 'other';
  return null;
}

function readEstimateRows(rows) {
  const text = r => r.cells.map(c => c.s).join(' ');
  const all = rows.map(text);
  const whole = all.join('\n');
  const source = detect(whole);
  if (!source) return { source: null, doc_kind: 'unknown', doc_label: 'PDF', fields: {}, totals: {}, lines: [], roof: {}, checks: [] };
  const first = rows.filter(r => r.page <= 2).map(text);

  // ---- "Label: value" in the header (same cell, or the next cell on the row)
  function label(re, where = rows.filter(r => r.page <= 2)) {
    for (const r of where) {
      for (let i = 0; i < r.cells.length; i++) {
        const s = r.cells[i].s, m = s.match(re);
        if (!m) continue;
        const rest = s.slice(m.index + m[0].length).replace(/^[\s:#.-]+/, '').trim();
        if (rest) return rest;
        const next = r.cells[i + 1]?.s;
        if (next && !/:\s*$/.test(next)) return next.trim();
      }
    }
    return null;
  }
  // a label and the few rows under it (the insured's block, the claim rep's block). wide: also take the other
  // columns of those rows ("Business: (480) 555-…", "E-mail: …" printed to the right of the name)
  function block(re, n = 4, { wide = false } = {}) {
    for (let i = 0; i < rows.length && rows[i].page <= 2; i++) {
      const r = rows[i], k = r.cells.findIndex(c => re.test(c.s));
      if (k < 0) continue;
      const x0 = r.cells[k].x, isLabel = s => /:\s*$/.test(s) || /^[A-Z][\w .&/-]{1,24}:\s+\S/.test(s);
      const take = cells => {
        if (wide) return cells.map(c => c.s).join(' ');
        const out = []; for (const c of cells) { if (out.length && isLabel(c.s)) break; out.push(c.s); } return out.join(' ');
      };
      const out = [];
      const own = r.cells[k].s.replace(re, '').replace(/^[\s:]+/, '').trim();
      const restOwn = take([...(own ? [{ s: own }] : []), ...r.cells.slice(k + 1)]);
      if (restOwn) out.push(restOwn);
      const vx = r.cells[k + 1]?.x ?? x0;
      for (let j = i + 1; j < rows.length && out.length < n && rows[j].page === r.page; j++) {
        const cells = rows[j].cells, left = cells.find(c => Math.abs(c.x - x0) < 40);
        if (left && isLabel(left.s)) break;
        if (rows[i].y - rows[j].y > 60) break;
        const mine = wide ? cells : cells.filter(c => c.x >= vx - 20 && c.x < vx + 200);
        if (!mine.length) { if (wide) continue; else break; }
        out.push(take(mine));
      }
      return out;
    }
    return [];
  }

  const fields = {};
  // insured
  const insured = label(/^(insured|policyholder|customer|owner)\s*(name)?\s*:/i) || label(/^insured\b/i);
  if (insured) {
    const name = insured.replace(/\s{2,}.*$/, '').replace(/\b(and|&)\b.*$/i, '').trim();
    const parts = name.includes(',') ? name.split(',').map(s => s.trim()).reverse() : name.split(/\s+/);
    // a middle initial ("JOHN A SMITH") isn't part of the last name
    if (parts.length >= 3 && /^[A-Z]\.?$/i.test(parts[1])) parts.splice(1, 1);
    if (parts.length >= 2) { fields.first_name = titleCase(parts[0]); fields.last_name = titleCase(parts.slice(1).join(' ')); }
    else if (parts[0]) fields.last_name = titleCase(parts[0]);
  }
  // property address: "Property:" (Xactimate) / "Loss Location:" / "Risk Address:" (Symbility), street then "City, ST 12345"
  const addrBlock = block(/^(property|loss location|loss address|risk address|location of loss|property address)\s*:?/i, 3);
  const addrText = addrBlock.join(' | ');
  const csz = addrText.match(/([A-Za-z .'-]+),?\s+([A-Z]{2})\s+(\d{5})(?:-\d{4})?/);
  if (csz) {
    const before = addrText.slice(0, csz.index).replace(/[|,\s]+$/, '').split('|').map(s => s.trim()).filter(Boolean);
    // the street and city can share a line ("123 Main St Phoenix, AZ"): split after the last street word
    const line = [before.pop() || '', csz[1].trim()].filter(Boolean).join(' ');
    const SUFFIX = /^(.*\b(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|way|pl|place|cir|circle|trl|trail|pkwy|parkway|hwy|highway|ter|terrace|loop|pass|run|sq)\.?(?:\s+(?:apt|unit|ste|suite|#)\s*[\w-]+)?)\s+([A-Za-z][A-Za-z .'-]*)$/i;
    const m = line.match(SUFFIX);
    let street, city;
    if (m && /\d/.test(m[1])) { street = m[1]; city = m[2]; }
    else if (/\d/.test(line) && before.length === 0 && line !== csz[1].trim()) { street = line.slice(0, line.length - csz[1].trim().length).trim(); city = csz[1].trim(); }
    else { street = before.pop() || null; city = csz[1].trim(); if (/^\d/.test(line) && !street) street = line; }
    if (street) fields.address = street.replace(/,$/, '');
    fields.city = titleCase(city); fields.st = csz[2]; fields.zip = csz[3];
  }
  // phones / email of the insured: "Home:", "Cell:", "Business:" before the claim rep block
  const repAt = rows.findIndex(r => r.page <= 2 && r.cells.some(c => /^(claim rep|adjuster|field adjuster|desk adjuster|claim representative)\b/i.test(c.s)));
  const insRows = rows.slice(0, repAt > 0 ? repAt : 40).filter(r => r.page <= 2);
  const ph = label(/^(cell|mobile|home|phone|primary phone)\s*:/i, insRows);
  if (fmtPhone(ph?.match(PHONE_RE)?.[0])) fields.customer_phone = fmtPhone(ph.match(PHONE_RE)[0]);
  const em = label(/^e-?mail\s*:/i, insRows);
  if (em && EMAIL_RE.test(em)) fields.customer_email = em.match(EMAIL_RE)[0].toLowerCase();
  // adjuster
  const rep = block(/^(claim rep|claim representative|field adjuster|adjuster|desk adjuster)\s*:?/i, 3, { wide: true });
  if (rep.length) {
    const name = rep[0].replace(/\b(business|cell|phone|mobile|office|e-?mail)\s*:.*$/i, '').replace(PHONE_RE, '').replace(EMAIL_RE, '').trim();
    if (name && !/^(business|e-?mail|phone)/i.test(name)) fields.adj_name = titleCase(name);
    const rt = rep.join(' ');
    if (PHONE_RE.test(rt)) fields.adj_phone = fmtPhone(rt.match(PHONE_RE)[0]);
    if (EMAIL_RE.test(rt)) fields.adj_email = rt.match(EMAIL_RE)[0].toLowerCase();
  }
  if (!fields.adj_name) { const est = label(/^estimator\s*:/i); if (est) fields.adj_name = titleCase(est.replace(PHONE_RE, '').trim()); }
  const claim = label(/^(claim\s*(number|no\.?|#)|claim)\s*:/i);
  if (claim) fields.claim_number = claim.split(/\s{2,}/)[0].trim();
  const policy = label(/^policy\s*(number|no\.?|#)?\s*:/i);
  if (policy) fields.policy_no = policy.split(/\s{2,}/)[0].trim();
  const dol = label(/^(date of loss|loss date|dol)\s*:/i);
  if (isoFromUs(dol)) fields.dol = isoFromUs(dol);
  const tol = label(/^(type of loss|cause of loss|peril|loss type)\s*:/i);
  if (tol) fields.type_of_loss = titleCase(tol.split(/\s{2,}/)[0]);
  const carrier = label(/^(insurance company|carrier|insurer|company)\s*:/i);
  const firstText = first.slice(0, 30).join(' ');
  const known = INSURERS.find(n => new RegExp('\\b' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(carrier || firstText));
  if (known) fields.insurance = known; else if (carrier) fields.insurance = carrier;
  const estName = label(/^(estimate|estimate name|file name)\s*:/i);
  const priceList = label(/^price\s*list\s*:/i);

  // ---- line items
  let cols = ['price', 'tax', 'op', 'rcv', 'dep', 'acv'];
  const lines = [];
  let section = null;
  for (const r of rows) {
    const t = text(r).trim();
    // the column header says which amounts follow the quantity
    if (/\b(QUANTITY|QTY)\b/i.test(t) && /\b(UNIT\s*PRICE|PRICE|UNIT COST)\b/i.test(t)) {
      const h = t.toUpperCase(), order = [];
      const find = (re, key) => { const m = h.match(re); if (m) order.push([m.index, key]); };
      find(/UNIT\s*(PRICE|COST)|\bPRICE\b/, 'price'); find(/\bTAX\b/, 'tax'); find(/O\s*&\s*P|\bOVERHEAD/, 'op');
      find(/\bRCV\b|REPLACEMENT|\bTOTAL\b/, 'rcv'); find(/DEPREC|\bDEP\b/, 'dep'); find(/\bACV\b|CASH VALUE/, 'acv');
      if (order.length >= 2) cols = order.sort((a, b) => a[0] - b[0]).map(x => x[1]);
      continue;
    }
    const m = t.match(/^(\d{1,4})\.?\s+(.+)$/);
    const parsed = m && parseLine(m[2], cols);
    if (parsed) { lines.push({ n: Number(m[1]), section, ...parsed }); continue; }
    // a section heading: a short line of words, no amounts, not a label
    if (t.length < 60 && !/\d+\.\d{2}/.test(t) && !/:/.test(t) && /^[A-Z][\w &/'()-]+$/i.test(t) && !/^(page|description|continued)/i.test(t) && r.cells.length <= 2) section = t;
  }

  // ---- summary totals (one block per coverage; the totals block is used when there is one, else they are added up)
  const KEYS = [
    ['line_total', /^(line item total|line item totals|subtotal of line items|total line items)\b/i],
    ['tax', /^(material sales tax|sales tax|tax)\b/i],
    ['overhead', /^overhead\b(?!\s*&)/i], ['profit', /^profit\b/i], ['op', /^(overhead\s*(&|and)\s*profit|o\s*&\s*p)\b/i],
    ['rcv', /^(replacement cost value|total replacement cost|rcv\b|replacement cost)/i],
    ['rec_dep', /^less recoverable depreciation|^recoverable depreciation/i],
    ['nonrec_dep', /^less non-?recoverable depreciation|^non-?recoverable depreciation/i],
    ['dep_any', /^(less depreciation|depreciation|total depreciation)\b/i],
    ['acv', /^(actual cash value|acv\b)/i], ['deductible', /^(less deductible|deductible|less applied deductible)\b/i],
    ['net_claim', /^(net claim|net payable|net payment|claim payable|net actual cash value payment)\b(?! if)/i],
    ['total_rec_dep', /^total recoverable depreciation/i],
    ['net_if_recovered', /^net claim if depreciation is recovered|^net claim if recoverable/i],
  ];
  const blocks = []; let cur = null;
  for (const r of rows) {
    const t = text(r).trim();
    const head = t.match(/^(summary for|coverage summary|estimate summary|claim summary|summary)\s*:?\s*(.*)$/i);
    if (head && t.length < 80) { cur = { name: (head[2] || head[1]).trim(), v: {} }; blocks.push(cur); continue; }
    const amt = [...t.matchAll(new RegExp(NUM, 'g'))].map(x => x[0]);
    if (!amt.length) continue;
    const lab = t.replace(new RegExp(NUM, 'g'), '').replace(/[$]/g, '').trim();
    const hit = KEYS.find(([, re]) => re.test(lab));
    if (!hit) continue;
    if (!cur) { cur = { name: 'Estimate', v: {}, implicit: true }; blocks.push(cur); }
    if (cur.v[hit[0]] === undefined) cur.v[hit[0]] = Math.abs(money(amt[amt.length - 1]));
  }
  // amounts printed before the first summary heading (per-room totals) only count when there's no summary at all
  let used = blocks.filter(b => Object.keys(b.v).length);
  if (used.some(b => !b.implicit)) used = used.filter(b => !b.implicit);
  const total = used.find(b => /all coverages|total|grand|combined/i.test(b.name));
  const totals = {};
  const pick = total ? [total] : used;
  for (const b of pick) for (const [k, v] of Object.entries(b.v)) totals[k] = r2((totals[k] || 0) + v);
  if (totals.rec_dep === undefined && totals.total_rec_dep !== undefined) totals.rec_dep = totals.total_rec_dep;
  if (totals.rec_dep === undefined && totals.nonrec_dep === undefined && totals.dep_any !== undefined) totals.rec_dep = totals.dep_any;
  delete totals.dep_any;
  if (totals.op === undefined && (totals.overhead || totals.profit)) totals.op = r2((totals.overhead || 0) + (totals.profit || 0));
  const sumCol = k => r2(lines.reduce((s, l) => s + (l[k] || 0), 0));
  if (totals.rcv === undefined && lines.length) totals.rcv = sumCol('rcv');
  if (totals.acv === undefined && totals.rcv !== undefined && (totals.rec_dep !== undefined || totals.nonrec_dep !== undefined)) totals.acv = r2(totals.rcv - (totals.rec_dep || 0) - (totals.nonrec_dep || 0));
  totals.depreciation = totals.rec_dep ?? null;
  const dedHeader = label(/^deductible\s*:/i);
  if (totals.deductible === undefined && money(dedHeader) !== null) totals.deductible = money(dedHeader);

  // ---- the roof: "25.33 Number of Squares" (Xactimate puts the number first), "Squares: 25.33", surface area, pitch
  const roof = {};
  for (const t of all) {
    let m;
    if (roof.squares == null && (m = t.match(/([\d,]+\.?\d*)\s*Number of Squares/i) || t.match(/(?:Number of Squares|Total Squares|Roof Squares|Squares)\s*:?\s*([\d,]+\.?\d*)/i))) roof.squares = money(m[1]);
    if (roof.surface_area == null && (m = t.match(/([\d,]+\.?\d*)\s*Surface Area/i) || t.match(/(?:Roof Surface Area|Total Roof Area|Surface Area)\s*:?\s*([\d,]+\.?\d*)/i))) roof.surface_area = money(m[1]);
  }
  const pitches = {};
  for (const t of all) for (const m of t.matchAll(/(?:pitch|slope)\s*:?\s*(\d{1,2})\s*\/\s*12/gi)) pitches[m[1]] = (pitches[m[1]] || 0) + 1;
  const topPitch = Object.entries(pitches).sort((a, b) => b[1] - a[1])[0];
  if (topPitch) roof.pitch = `${topPitch[0]}/12`;
  if (roof.squares == null && roof.surface_area) roof.squares = r2(roof.surface_area / 100);
  if (roof.squares == null) {
    // the shingle tear-off (or install) line in squares
    const sq = lines.filter(l => l.unit === 'SQ' && /shingle|comp|roofing|tear|felt|underlay|tile|metal/i.test(l.desc));
    const tear = sq.find(l => /remove|tear/i.test(l.desc)) || sq[0];
    if (tear) roof.squares = tear.qty;
  }

  // ---- which estimate is this
  const titleish = [estName, ...first.slice(0, 12)].filter(Boolean).join(' ');
  const supp = titleish.match(/supp(?:lement)?\s*[#_ -]?(\d+)?/i);
  const revised = /revised|re-?inspection/i.test(titleish);
  const doc_kind = supp ? 'supplement' : 'estimate';
  const doc_label = supp ? `Supplement${supp[1] ? ' ' + supp[1] : ''}` : revised ? 'Revised estimate' : 'Estimate';

  // ---- re-add the printed numbers
  const checks = [];
  const near = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.002);
  if (lines.length && totals.line_total !== undefined) {
    const rcvSum = sumCol('rcv'), base = r2(lines.reduce((s, l) => s + (l.qty || 0) * (l.price || 0), 0));
    const ok = near(rcvSum, totals.line_total) || near(base, totals.line_total) || near(r2(rcvSum - sumCol('op') - sumCol('tax')), totals.line_total);
    checks.push({ label: 'Line items vs line item total', printed: totals.line_total, computed: rcvSum, ok });
  }
  if (totals.rcv !== undefined && totals.acv !== undefined && (totals.rec_dep !== undefined || totals.nonrec_dep !== undefined)) {
    const c = r2(totals.rcv - (totals.rec_dep || 0) - (totals.nonrec_dep || 0));
    checks.push({ label: 'RCV − depreciation = ACV', printed: totals.acv, computed: c, ok: near(c, totals.acv) });
  }
  if (totals.acv !== undefined && totals.deductible !== undefined && totals.net_claim !== undefined) {
    const c = r2(Math.max(0, totals.acv - totals.deductible));
    checks.push({ label: 'ACV − deductible = net claim', printed: totals.net_claim, computed: c, ok: near(c, totals.net_claim) });
  }

  // ---- what goes on the job
  if (totals.rcv) fields.rcv = totals.rcv;
  if (totals.acv) fields.acv = totals.acv;
  if (totals.rec_dep != null) fields.depreciation = totals.rec_dep;
  if (totals.op) fields.op_amount = totals.op;
  if (totals.deductible != null) fields.deductible = '$' + Number(totals.deductible).toLocaleString('en-US', { minimumFractionDigits: totals.deductible % 1 ? 2 : 0 });
  if (roof.squares) fields.roof_squares = roof.squares;
  if (roof.pitch) fields.roof_pitch = roof.pitch;

  return { source, source_label: { xactimate: 'Xactimate', symbility: 'Symbility', other: 'Insurance' }[source], doc_kind, doc_label,
    estimate_name: estName || null, price_list: priceList || null, fields, totals, lines, roof, checks,
    coverages: used.map(b => ({ name: b.name, ...b.v })) };
}

// "Remove Laminated - comp. shingle rfg. - w/out felt  25.33 SQ  62.33  0.00  315.76  1,894.62  (0.00)  1,894.62"
function parseLine(rest, cols) {
  // a long description can run into the quantity column: "w/out felt25.33 SQ"
  const unstuck = rest.replace(new RegExp(`([A-Za-z.)/])(\\d[\\d,]*\\.\\d+)\\s*(${UNITS.join('|')})\\b`, 'g'), '$1 $2 $3');
  const toks = unstuck.replace(/[@=]/g, ' ').replace(/\$/g, '').split(/\s+/).filter(Boolean);
  // from the end: the amounts, then "25.33 SQ" (or "25.33SQ")
  const nums = [];
  let i = toks.length - 1;
  while (i >= 0 && NUM_RE.test(toks[i])) { nums.unshift(toks[i]); i--; }
  if (!nums.length || i < 1) return null;
  let qty, unit;
  const joined = toks[i].match(UNIT_RE);
  if (joined) { qty = money(joined[1]); unit = joined[2].toUpperCase(); i--; }
  else if (UNITS.includes(toks[i].toUpperCase()) && /^-?[\d,]*\.?\d+$/.test(toks[i - 1] || '')) { unit = toks[i].toUpperCase(); qty = money(toks[i - 1]); i -= 2; }
  else return null;
  const desc = toks.slice(0, i + 1).join(' ').replace(/^[-*]\s*/, '').trim();
  if (!desc || desc.length < 3) return null;
  const v = {};
  const use = nums.length === cols.length ? cols : nums.length === 6 ? ['price', 'tax', 'op', 'rcv', 'dep', 'acv'] : nums.length === 5 ? ['price', 'tax', 'rcv', 'dep', 'acv']
    : nums.length === 4 ? ['price', 'tax', 'op', 'rcv'] : nums.length === 3 ? ['price', 'tax', 'rcv'] : nums.length === 2 ? ['price', 'rcv'] : ['rcv'];
  use.forEach((k, j) => { if (nums[j] !== undefined) v[k] = money(nums[j]); });
  // depreciation prints in (parentheses) when recoverable, <angle brackets> when not
  const depTok = nums[use.indexOf('dep')];
  if (depTok && /^</.test(depTok)) { v.dep_nonrec = Math.abs(v.dep); v.dep = 0; }
  else if (v.dep != null) v.dep = Math.abs(v.dep);
  if (v.rcv == null && v.price != null) v.rcv = r2(qty * v.price + (v.tax || 0) + (v.op || 0));
  return { desc, qty, unit, ...v };
}

function titleCase(s) {
  const t = String(s || '').trim();
  if (!t || /[a-z]/.test(t)) return t;
  return t.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\bMc([a-z])/g, (x, c) => 'Mc' + c.toUpperCase());
}

async function readEstimatePdf(buf, { ocr = true } = {}) {
  const zlib = require('zlib');
  const { pdfText, pdfRows } = require('./pdftext');
  const inflate = b => { try { return zlib.inflateSync(b); } catch { try { return zlib.inflateRawSync(b); } catch { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } } };
  const rowsOf = async b => pdfRows(await pdfText(new Uint8Array(b), inflate));
  let rows = await rowsOf(buf), viaOcr = false;
  if (!rows.length && ocr) {
    try { const { ocrPdf, cleanOcrRows } = require('./ocr'); const out = await ocrPdf(buf); if (out) { rows = cleanOcrRows(await rowsOf(out)); viaOcr = true; } } catch { /* OCR service not set up */ }
  }
  if (!rows.length) return { source: null, doc_kind: 'unknown', doc_label: 'PDF', no_text: true, fields: {}, totals: {}, lines: [], roof: {}, checks: [] };
  const r = readEstimateRows(rows);
  if (viaOcr) r.ocr = true;
  return r;
}

if (typeof module !== 'undefined') module.exports = { readEstimateRows, readEstimatePdf, detect, parseLine, money };
