// Reads CIECA BMS estimate / assignment XML (the format CCC ONE sends through CCC Secure Share
// and can export) and pulls out the fields the Customers grid uses.
// Written to be forgiving: namespaces are ignored and fields are found wherever they appear,
// so small differences between CCC versions don't break the import.

// --- tiny XML reader -------------------------------------------------------
function parseXml(xml) {
  const root = { name: '#root', children: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const node = { name: m[3].split(':').pop(), children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += decode(m[6]);
  }
  return root;
}
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(d)).replace(/&amp;/g, '&');
const all = (node, name, out = []) => { for (const c of node.children) { if (c.name === name) out.push(c); all(c, name, out); } return out; };
const first = (node, ...path) => { let n = node; for (const p of path) { n = n && all(n, p)[0]; if (!n) return null; } return n; };
const val = (node, ...path) => { const n = first(node, ...path); const t = n && n.text.trim(); return t || null; };

// --- pull out a person/company party --------------------------------------
function party(roleNode) {
  if (!roleNode) return null;
  const p = { first: val(roleNode, 'PersonName', 'FirstName'), last: val(roleNode, 'PersonName', 'LastName'), company: val(roleNode, 'OrgInfo', 'CompanyName') };
  for (const comm of all(roleNode, 'Communications')) {
    const q = (val(comm, 'CommQualifier') || '').toUpperCase();
    const phone = val(comm, 'CommPhone'), mail = val(comm, 'CommEmail');
    const addr = first(comm, 'Address');
    if (addr && !p.address) p.address = { line: [val(addr, 'Address1'), val(addr, 'Address2')].filter(Boolean).join(' '), city: val(addr, 'City'), st: val(addr, 'StateProvince'), zip: val(addr, 'PostalCode') };
    if (mail && !p.email) p.email = mail;
    if (phone) { p.phones = p.phones || {}; p.phones[q || 'XX'] = phone; }
  }
  const ph = p.phones || {};
  p.phone = ph.CP || ph.HP || ph.WP || ph.PH || Object.values(ph)[0] || null; // cell, home, work…
  return p;
}
const fmtPhone = s => { if (!s) return null; const d = String(s).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : s; };
const money = s => { const n = Number(String(s || '').replace(/[$,]/g, '')); return isFinite(n) && s !== null && s !== '' ? n : null; };
const isoDate = s => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

function parseEstimate(xml) {
  if (!/<[^>]*(Rq|Rs|Estimate|Assignment)/i.test(xml)) throw new Error("This doesn't look like a CCC/BMS estimate file (XML).");
  const doc = parseXml(xml);
  const top = doc.children.find(c => c.name !== '#text') || doc;
  const admin = first(top, 'AdminInfo') || top;
  const owner = party(first(admin, 'Owner')) || party(first(admin, 'Customer')) || party(first(admin, 'PolicyHolder')) || party(first(admin, 'Insured')) || party(first(admin, 'Claimant'));
  const insurer = party(first(admin, 'InsuranceCompany'));
  const adjuster = party(first(admin, 'Adjuster')) || party(first(admin, 'ClaimRep')) || party(first(admin, 'Appraiser')) || party(first(admin, 'InsuranceAgent'));
  const veh = first(top, 'VehicleInfo') || top;

  // Grand total: prefer an explicit gross/grand total, otherwise the largest summary total
  let total = null;
  const totals = all(top, 'SummaryTotalsInfo').map(t => ({ type: (val(t, 'TotalType') || '') + ' ' + (val(t, 'TotalTypeDesc') || ''), amt: money(val(t, 'TotalAmt')) })).filter(t => t.amt !== null);
  const gross = totals.find(t => /gross|grand|^\s*TOT\b|total cost of repairs|estimate total/i.test(t.type));
  total = gross ? gross.amt : totals.length ? Math.max(...totals.map(t => t.amt)) : money(val(top, 'GrossTotal')) ?? money(val(top, 'TotalAmt'));

  let deductible = null;
  for (const d of all(top, 'DeductibleAmt')) { const n = money(d.text); if (n !== null && n > 0) { deductible = n; break; } }

  const year = val(veh, 'ModelYear'), make = val(veh, 'MakeDesc') || val(veh, 'MakeCode'), model = val(veh, 'ModelName') || val(veh, 'ModelNum');
  const color = val(veh, 'ColorName') || val(veh, 'Color');
  const out = {
    claim_number: val(top, 'ClaimNum') || val(top, 'RefClaimNum'),
    policy_no: val(top, 'PolicyNum'),
    ro_number: val(top, 'RONum') || val(top, 'RepairOrderNum') || val(first(top, 'DocumentInfo') || top, 'DocumentID'),
    dol: isoDate(val(top, 'LossDateTime') || val(top, 'LossDate')),
    insurance: insurer?.company || null,
    deductible: deductible !== null ? `$${deductible.toLocaleString('en-US')}` : null,
    estimate_total: total !== null ? total.toFixed(2) : null,
    first_name: owner?.first || null, last_name: owner?.last || (owner?.company && !owner.first ? owner.company : null),
    customer_phone: fmtPhone(owner?.phone), customer_email: owner?.email || null,
    address: owner?.address?.line || null, city: owner?.address?.city || null, st: owner?.address?.st || null, zip: owner?.address?.zip || null,
    vehicle: [year, color, make, model].filter(Boolean).join(' ').toUpperCase() || null,
    cust_year: year, cust_make: make, cust_model: model, cust_color: color,
    cust_vin: val(veh, 'VINNum') || val(veh, 'VIN'), cust_plate: val(veh, 'LicensePlateNum'),
    adj_name: adjuster ? [adjuster.first, adjuster.last].filter(Boolean).join(' ') || adjuster.company : null,
    adj_phone: fmtPhone(adjuster?.phone), adj_email: adjuster?.email || null,
  };
  for (const k of Object.keys(out)) if (out[k] === '' || out[k] === undefined) out[k] = null;
  if (!out.claim_number && !out.cust_vin && !out.last_name) throw new Error('Could not find a claim number, VIN or owner name in this file.');
  return out;
}


// --- estimate line items, labor rates and version -----------------------------
// Each DamageLineInfo is one estimate line. A line can carry a part, body labor and refinish (paint) labor at once.
const LABOR_TYPES = { LAB: 'Body', LAR: 'Refinish', LAF: 'Frame', LAS: 'Structural', LAM: 'Mechanical', LAE: 'Electrical', LAG: 'Glass', LAD: 'Diagnostic', LAU: 'Other labor', PDR: 'PDR' };
const num = s => { const n = money(s); return n === null ? null : n; };
// What kind of line this is. CCC puts "PDR" in the operation column (the description is just the panel, e.g.
// "Hood (ALU) +25%"), and the dent count goes in the line note ("PDR 42 quarter"), so all three are checked.
// Some insurers (e.g. Allstate) write roof-rail PDR and oversize dents as Sublet lines: "RT Rail +25%" with the note
// "31-50 QTR", or "Oversized Dents 3 @ $50 Each". A dent count with a coin size, or "oversized dents", makes it PDR too.
const DENT_COUNT = /\b\d+\s*(?:-\s*\d+)?\s*(?:QTR|quarters?|dimes?|nickels?|NKL|half(?:\s*dollars?)?)\b/i;
const isPdr = l => /^\s*P\.?D\.?R\b/i.test(l.operation || '') || /\bP\.?D\.?R\b|paintless/i.test(`${l.description || ''} ${l.note || ''}`)
  || (!l.part_num && (/oversi[sz]ed?\s+dents?|\bDOS\b/i.test(l.description || '') || DENT_COUNT.test(l.note || '')));
function lineKind(l) {
  const money = l.labor_hours || l.paint_hours || l.labor_amt || l.paint_amt || l.part_price || l.other_amt;
  if ((Number(l.labor_hours) || 0) < 0 || /deduct|overlap/i.test(l.description || '') && !l.part_price) return 'adjust';
  if (!money && !l.part_num) {
    // headings like "FRONT BUMPER & GRILLE" or "HOOD", and admin lines like "Direction to Pay"
    const d = String(l.description || '').trim();
    return d && d === d.toUpperCase() && /[A-Z]/.test(d) && d.length <= 40 && !/@/.test(d) ? 'section' : 'note';
  }
  if (isPdr(l)) return 'pdr';
  if (l.sublet) return 'sublet';
  if (l.labor_type === 'LAR' && !l.labor_hours) return 'refinish';
  if (['LAF', 'LAS'].includes(l.labor_type)) return 'frame';
  if (['LAM', 'LAE', 'LAD'].includes(l.labor_type)) return 'mechanical';
  if (l.labor_type === 'LAG') return 'glass';
  if (l.labor_hours || l.paint_hours || l.labor_amt) return 'body';
  if (l.part_price || l.part_num) return 'part';
  if (l.other_amt) return 'other';
  return 'note';
}
function parseEstimateLines(xml) {
  const doc = parseXml(xml);
  const top = doc.children.find(c => c.name !== '#text') || doc;
  // labor rates ($/hour by labor type)
  const rates = {};
  for (const r of all(top, 'RateInfo')) {
    const type = (val(r, 'RateType') || '').toUpperCase();
    const rate = num(val(r, 'RateTierInfo', 'Rate')) ?? num(val(r, 'Rate'));
    if (type && rate !== null && rates[type] === undefined) rates[type] = rate;
  }
  // which version: the original estimate or supplement N
  const docInfo = first(top, 'DocumentInfo') || top;
  const verCode = (val(docInfo, 'DocumentVerCode') || '').toUpperCase();
  const verNum = Number(val(docInfo, 'DocumentVerNum') || val(top, 'SupplementNum') || 0) || 0;
  const version = { code: verCode || null, num: verNum, label: verCode === 'SU' || (verNum > 0 && verCode !== 'EM') ? `Supplement ${verNum || ''}`.trim() : 'Estimate' };
  const lines = [];
  for (const d of all(top, 'DamageLineInfo')) {
    const part = first(d, 'PartInfo'), labor = first(d, 'LaborInfo'), paint = first(d, 'RefinishLaborInfo'), other = first(d, 'OtherChargesInfo');
    const partType = part ? (val(part, 'PartType') || '').toUpperCase() : '';
    const l = {
      key: val(d, 'UniqueSequenceNum') || (val(d, 'LineNum') ? 'L' + val(d, 'LineNum') : null),
      line_no: Number(val(d, 'LineNum')) || null,
      description: val(d, 'LineDesc') || val(d, 'LineDescription') || '',
      operation: labor ? val(labor, 'LaborOperation') : null,
      labor_type: labor ? (val(labor, 'LaborType') || '').toUpperCase() || null : null,
      labor_hours: labor ? num(val(labor, 'LaborHours')) ?? num(val(labor, 'ActualLaborHours')) : null,
      labor_amt: labor ? num(val(labor, 'LaborAmt')) : null,
      paint_hours: paint ? num(val(paint, 'LaborHours')) : null,
      paint_amt: paint ? num(val(paint, 'LaborAmt')) : null,
      part_type: partType || null,
      part_num: part ? val(part, 'PartNum') || val(part, 'OEMPartNum') : null,
      part_price: part ? num(val(part, 'PartPrice')) ?? num(val(part, 'ActualPrice')) ?? num(val(part, 'OEMPartPrice')) : null,
      quantity: part ? num(val(part, 'Quantity')) || 1 : null,
      other_amt: other ? num(val(other, 'Price')) ?? num(val(other, 'OtherChargesAmt')) : null,
      sublet: partType === 'PAS' || /sublet/i.test(val(d, 'LineType') || '') || !!first(d, 'SubletInfo'),
      manual: /^(1|Y|true)$/i.test(val(d, 'ManualLineInd') || ''),
      // line notes, e.g. the dent count and size: "PDR 42 quarter", "16-30Q 25% for Glue Pull"
      note: ['LineMemo', 'LineNote', 'LineNotes', 'Memo', 'NoteText', 'Notes'].map(t => all(d, t).map(n => n.text.trim()).filter(Boolean).join(' · ')).find(Boolean) || null,
    };
    if (!l.operation) l.operation = val(d, 'LineOperation') || val(d, 'OperationCode') || (part ? val(part, 'PartOperation') : null);
    if (l.sublet && l.part_price === null) l.part_price = num(val(d, 'SubletInfo', 'SubletAmt'));
    // labor $ if the file only gives hours
    if (l.labor_amt === null && l.labor_hours && l.labor_type && rates[l.labor_type] !== undefined) l.labor_amt = Math.round(l.labor_hours * rates[l.labor_type] * 100) / 100;
    if (l.paint_amt === null && l.paint_hours && rates.LAR !== undefined) l.paint_amt = Math.round(l.paint_hours * rates.LAR * 100) / 100;
    l.kind = lineKind(l);
    // PDR is priced in dollars (CCC's "PDR" total), whichever column the file put it in: keep it as the line's labor $
    if (l.kind === 'pdr' && !l.labor_amt && !l.part_num) {
      l.labor_amt = l.part_price !== null ? Math.round(l.part_price * (l.quantity || 1) * 100) / 100 : l.other_amt;
      l.part_price = null; l.other_amt = null; l.part_type = null; l.quantity = null;
    }
    if (!l.key) l.key = 'D' + (l.description || '').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 40) + (l.part_num || '');
    if (!l.description && !l.labor_hours && !l.part_price && !l.other_amt && !l.paint_hours && !l.note) continue;
    lines.push(l);
  }
  // make keys unique if a file repeats one
  const seen = new Map();
  for (const l of lines) { const n = (seen.get(l.key) || 0) + 1; seen.set(l.key, n); if (n > 1) l.key += '#' + n; }
  // CCC's bottom line: category totals, tax, grand total, deductible, customer pay and insurance pay
  const totals = { items: all(top, 'SummaryTotalsInfo').map(t => ({ type: val(t, 'TotalType'), desc: val(t, 'TotalTypeDesc'), sub: val(t, 'TotalSubType'), amt: money(val(t, 'TotalAmt')), hours: num(val(t, 'TotalHours')) })).filter(t => t.amt !== null || t.hours !== null) };
  const find = re => totals.items.find(t => re.test(`${t.type || ''} ${t.desc || ''} ${t.sub || ''}`))?.amt ?? null;
  totals.grand = find(/gross|grand|total cost of repairs|estimate total|^\s*TOT\b/i);
  totals.deductible = find(/deductible/i);
  totals.customer_pay = find(/customer\s*(pay|resp)|owner\s*(pay|resp)/i);
  totals.insurance_pay = find(/insurance\s*pay|net\s*cost|insurer|payable/i);
  totals.tax = find(/\btax/i);
  totals.pdr = find(/\bP\.?D\.?R\b|paintless/i);
  return { version, rates, lines, totals };
}

module.exports = { parseEstimate, parseXml, parseEstimateLines, LABOR_TYPES, lineKind, fmtPhone, money };
