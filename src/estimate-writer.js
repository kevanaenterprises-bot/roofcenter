// Writes an estimate from a dent count sheet: one PDR line per counted panel (priced from the PDR price chart, with its
// add-ons), oversized / double-oversized dent lines, and the R&I / R&R / blend lines for the items ticked on the sheet,
// plus the customer, vehicle, claim and insurer from the job. This is what goes out to CCC ONE as an EMS file (src/ems.js).
//
// Line descriptions and notes are written the way CCC writes them ("Hood (ALU) +25%", note "PDR 42 Quarter") so the
// same estimate read back in (bms.js / cccpdf.js) lands on the same panels and prices.
//
// Anything the sheet can't price (MCE cells, a count over the chart, R&I hours, part prices) is still written as a line,
// with $0 and a `needs` note, and listed in `warnings` so the estimator finishes it in CCC.

const { rowFor, pricePanel } = require('./pricechart');

// what CCC calls each count-sheet panel (also matches countsheet.panelForLine, so a read-back lands on the same panel)
const PANEL_DESC = { // in the order CCC lists them: hood, fenders, roof, doors, quarters, trunk / lift gate
  hood: 'Hood', rt_fender: 'RT Fender', lt_fender: 'LT Fender', roof: 'Roof panel', r_rail: 'RT Roof Rail', l_rail: 'LT Roof Rail', windshield: 'Windshield',
  rf_door: 'RT Front Door', lf_door: 'LT Front Door', rr_door: 'RT Rear Door', lr_door: 'LT Rear Door',
  rt_quarter: 'RT Quarter panel', lt_quarter: 'LT Quarter panel', rt_cab: 'RT Cab Corner', lt_cab: 'LT Cab Corner', deck: 'Deck Lid',
};
// CCC's section headings for each panel
const SECTION = {
  lt_fender: 'FENDER', rt_fender: 'FENDER', lf_door: 'FRONT DOOR', rf_door: 'FRONT DOOR', lr_door: 'REAR DOOR', rr_door: 'REAR DOOR',
  lt_quarter: 'QUARTER PANEL', rt_quarter: 'QUARTER PANEL', hood: 'HOOD', windshield: 'WINDSHIELD', roof: 'ROOF', l_rail: 'ROOF', r_rail: 'ROOF',
  lt_cab: 'CAB', rt_cab: 'CAB', deck: 'TRUNK LID',
};
// the deck lid panel is a lift gate or tail gate on SUVs and trucks
function deckDesc(model) {
  const m = String(model || '');
  if (/\b(f-?\d{3}|silverado|sierra|ram|tundra|tacoma|ranger|colorado|canyon|frontier|titan|ridgeline|gladiator|maverick|santa cruz|cybertruck)\b/i.test(m)) return 'Tailgate';
  if (/\b(suv|cr-?v|rav ?4|explorer|escape|edge|expedition|tahoe|suburban|yukon|equinox|traverse|highlander|4runner|pilot|odyssey|sienna|pacifica|rogue|murano|pathfinder|outback|forester|ascent|cx-?\d|tucson|santa fe|palisade|sorento|telluride|sportage|grand cherokee|cherokee|wrangler|durango|model [xy]|mkx|nautilus|navigator|escalade|xt\d|q\d|x\d|gl[a-z]|rx|nx|gx|lx|qx\d+)\b/i.test(m)) return 'Lift gate';
  return 'Trunk lid'; // what the shop's estimates call it on a sedan
}
const sideSide = (key, item) => {
  const side = /^(lt|lf|lr|l)_/.test(key) ? 'LT ' : /^(rt|rf|rr|r)_/.test(key) ? 'RT ' : '';
  return /^(LT|RT)\b/i.test(item) ? item : side + item;
};
const money = n => Math.round(n * 100) / 100;
const SIZE_ABBR = { dime: 'DIME', nickel: 'NKL', quarter: 'QTR', half: 'HALF', oversize: 'OS' };
// The Dent Center, as on its CCC estimates (RF_* in the EMS export); Settings key shop_info overrides any of it
const SHOP = { name: 'The Dent Center', address: '2510 Dunlap Ave. Suite 100', city: 'Phoenix', st: 'AZ', zip: '85021', phone: '817-484-6993',
  email: 'approvals@thedentcenter.com', tax_id: '80-0276747' };
const splitName = s => { const p = String(s || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? { first: p.slice(0, -1).join(' '), last: p[p.length - 1] } : { first: '', last: p[0] || '' }; };
const dollars = s => { const n = Number(String(s ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) && String(s ?? '').trim() !== '' ? n : null; };

// job: the jobs row; sheet: { header, panels } as saved (JSON already parsed); chart: the PDR price chart
function estimateFromSheet({ job = {}, sheet, chart, shop: shopIn = {} }) {
  const shop = { ...SHOP, ...shopIn };
  const h = sheet.header || {}, panels = sheet.panels || {};
  const lines = [], warnings = [];
  const add = l => { l.line_no = lines.length + 1; lines.push(l); return l; };
  const model = h.model || job.cust_model;
  let lastSection = null;
  const section = key => { const s = key === 'deck' ? deckDesc(model).toUpperCase() : SECTION[key]; if (s && s !== lastSection) { add({ kind: 'section', description: s, panel: key, amount: 0 }); lastSection = s; } };

  for (const key of Object.keys(PANEL_DESC)) {
    const p = panels[key]; if (!p) continue;
    const desc = key === 'deck' ? deckDesc(model) : PANEL_DESC[key];
    const items = Object.entries(p.items || {}).filter(([, v]) => v);
    const counted = p.qty || p.os || p.dos;
    if (!counted && !items.length && !p.upd) continue;
    section(key);

    if (counted && rowFor(chart, key)) {
      const r = pricePanel(chart, rowFor(chart, key), p) || {};
      const flags = p.flags || [];
      const tags = [flags.includes('ALU') ? '(ALU)' : null, r.pct ? `+${r.pct}%` : null].filter(Boolean).join(' ');
      const size = String(p.size || r.size_default || chart.default_size || '').toLowerCase(); // CCC: "PDR 8 quarter"
      const note = [p.qty ? `PDR ${p.qty} ${size}`.trim() : null, flags.includes('DBL') ? 'Double panel' : null, flags.includes('OSR') ? 'Extended roof' : null,
        flags.includes('25%') && !(r.adds || []).some(a => a !== '25%') ? 'Glue pull' : null, flags.includes('P2P') ? 'P2P' : null, p.note || null].filter(Boolean).join(' · ');
      if (p.qty) {
        const priced = !r.mce && !r.needs_size && r.panel !== undefined;
        // EMS has no line notes, so the count rides in the description ("Hood PDR 158 QTR (ALU) +25%"), up to CCC's 40 characters
        const count = shop.count_in_desc === false ? '' : ` PDR ${p.qty} ${SIZE_ABBR[size] || size.toUpperCase()}`;
        let d = `${desc}${count}${tags ? ' ' + tags : ''}`;
        if (d.length > 40) d = `${desc.replace(/ panel$/i, '')}${count}${tags ? ' ' + tags : ''}`.slice(0, 40);
        const l = add({ kind: 'pdr', panel: key, operation: 'PDR', description: d, note, qty: p.qty, size, amount: priced ? r.panel : 0, base: priced ? r.base : null, pct: priced ? r.pct : 0, chart: r });
        if (!priced) { l.needs = r.why || 'Price by hand'; warnings.push(`${desc}: ${l.needs} — written at $0`); }
      }
      // Oversize dents, the way The Dent Center writes them in CCC: a manual PDR line right under the panel,
      // "Oversize  /  $50 per", qty 1, the dollars for all of them (16 OS → $800), counted in the PDR total.
      // (Insurers like GEICO write "OVERSIZE DENT PDR – RT Fender" with qty 3 under Miscellaneous: shop.oversize_style = 'insurer'.)
      const osLine = (n, each, label) => shop.oversize_style === 'insurer'
        ? add({ kind: 'misc', panel: key, description: `${label.toUpperCase()} DENT PDR – ${desc}`, qty: n, unit: each, amount: money(n * each) })
        : add({ kind: 'pdr', panel: key, operation: 'PDR', description: `${label}  /  $${each} per`, note: `${n} ${label.toLowerCase()}`, oversize: n, unit: each, amount: money(n * each) });
      if (p.os) osLine(p.os, chart.os_each, 'Oversize');
      if (p.dos) osLine(p.dos, chart.dos_each, 'Double oversize');
      if (flags.includes('BLEND')) { const l = add({ kind: 'refinish', panel: key, operation: 'Blend', labor_type: 'LAR', description: desc, amount: 0, hours: null }); l.needs = 'Refinish hours'; warnings.push(`${desc}: blend — add refinish hours in CCC`); }
    }
    for (const [item, v] of items) {
      const d = sideSide(key, item);
      if (v === 'PDR') { const l = add({ kind: 'pdr', panel: key, operation: 'PDR', description: d, amount: 0 }); l.needs = 'Price by hand'; warnings.push(`${d}: PDR — price by hand`); continue; }
      const repl = v === 'R&R';
      const l = add({ kind: repl ? 'part' : 'body', panel: key, operation: repl ? 'Replace' : 'R&I', labor_type: 'LAB', description: d, amount: 0, hours: null });
      l.needs = repl ? 'Part # and price, labor hours' : 'Labor hours';
    }
    if (p.upd) add({ kind: 'note', panel: key, description: `U.P.D. ${desc}: ${p.upd}`, amount: 0 });
  }
  const panelsW = panels.windshield;
  if (panelsW?.rock_chip === 'Y') add({ kind: 'note', panel: 'windshield', description: 'Windshield rock chip (unrelated prior damage)', amount: 0 });
  const ri = lines.filter(l => l.operation === 'R&I' || l.operation === 'Replace');
  if (ri.length) warnings.push(`${ri.length} R&I / replace line${ri.length > 1 ? 's' : ''} written without hours — CCC's database times are added when the lines are matched in CCC`);

  const sum = k => money(lines.filter(l => l.kind === k).reduce((t, l) => t + (l.amount || 0), 0));
  const pdr = sum('pdr'), misc = sum('misc');
  const grand = money(lines.reduce((t, l) => t + (l.amount || 0), 0));
  const ded = dollars(job.deductible);
  const owner = job.first_name || job.last_name ? { first: job.first_name || '', last: job.last_name || '' } : splitName(job.customer_name || h.customer);
  const vin = String(h.vin || job.cust_vin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (vin && vin.length !== 17) warnings.push(`VIN "${vin}" isn't 17 characters`);
  if (!vin) warnings.push('No VIN — CCC needs one to decode the vehicle');
  if (!(job.claim_number || h.claim)) warnings.push('No claim #');

  return {
    created_at: new Date().toISOString(),
    source: { sheet_id: sheet.id || null, sheet_label: sheet.label || null },
    admin: {
      claim_number: job.claim_number || h.claim || null, policy_no: job.policy_no || null, insurer: job.insurance || h.carrier || null,
      deductible: ded, dol: job.dol || null, ro_number: job.ro_number || job.job_no || (job.id ? String(1000 + job.id) : null),
      owner: { ...owner, phone: job.customer_phone || h.phone || null, email: job.customer_email || h.email || null, address: job.address || null, city: job.city || null, st: job.st || null, zip: job.zip || null },
      adjuster: job.adj_name || job.adj_phone || job.adj_email ? { ...splitName(job.adj_name), phone: job.adj_phone || null, email: job.adj_email || null } : null,
      estimator: { ...splitName(h.estimator || job.estimate_by), company: shop.name || null, phone: shop.phone || null, email: shop.email || null,
        address: shop.address || null, city: shop.city || null, st: shop.st || null, zip: shop.zip || null },
    },
    vehicle: { year: h.year || job.cust_year || null, make: h.make || job.cust_make || null, model: model || null, trim: h.trim || null, color: h.color || job.cust_color || null,
      vin: vin || null, plate: h.plate || job.cust_plate || null, plate_st: job.st || null, mileage: h.mileage ? Number(String(h.mileage).replace(/\D/g, '')) || null : null, prod_date: h.prod_date || null },
    shop, rates: { LAB: chart.body_rate || 0, LAR: chart.paint_rate || 0 },
    lines,
    totals: { pdr, misc, grand, deductible: ded, customer_pay: ded, insurance_pay: ded !== null ? money(Math.max(0, grand - ded)) : grand },
    warnings,
  };
}

module.exports = { estimateFromSheet, PANEL_DESC, deckDesc };
