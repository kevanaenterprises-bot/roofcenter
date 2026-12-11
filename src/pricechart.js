// PDR hail price chart (the shop's chart: Dent Wizard Hail Price Chart, wholesale and insurance pricing, V1.03.26.20).
// Price for a panel = the chart cell for its dent count range and dent size, plus add-ons, plus oversize dents.
// null in the chart = MCE ("most cost effective"): no set price, the owner prices it by hand.
// Admins can change every number under Settings → PDR price chart (saved in settings.pdr_chart).

const BRACKETS = [
  { label: 'Very light', min: 1, max: 5 }, { label: 'Light', min: 6, max: 15 }, { label: 'Moderate', min: 16, max: 30 },
  { label: 'Medium', min: 31, max: 50 }, { label: 'Heavy', min: 51, max: 75 }, { label: 'Severe', min: 76, max: 100 },
  { label: 'Extreme', min: 101, max: 150 }, { label: 'Limit', min: 151, max: 200 }, { label: 'Roof max', min: 201, max: 300 },
  { label: 'Roof extreme max', min: 301, max: 400 },
];
const SIZES = ['Dime', 'Nickel', 'Quarter', 'Half'];
const M = null; // MCE
const MCE4 = [M, M, M, M];
// [dime, nickel, quarter, half] for each count range above
const DEFAULT_ROWS = [
  { key: 'hood', label: 'Hood', ri: 'Hood & liner', prices: [[75, 100, 125, 150], [125, 175, 200, 300], [200, 250, 300, 400], [300, 350, 425, 525], [400, 475, 550, 650],
    [475, 600, 700, 800], [600, 750, M, M], [700, 900, M, M], MCE4, MCE4] },
  { key: 'roof', label: 'Roof', ri: 'Liner / sunroof / rack', prices: [[100, 125, 150, 200], [175, 225, 250, 400], [250, 300, 375, 525], [375, 450, 550, 675], [475, 575, 700, 825],
    [575, 700, 850, 975], [700, 850, 1000, 1200], [850, 1000, 1250, 1500], [1075, 1275, 1500, M], [1225, 1625, 2025, M]] },
  { key: 'deck_lid', label: 'Deck lid', ri: 'Trunk / liner', prices: [[75, 100, 125, 150], [125, 175, 200, 300], [200, 250, 300, 400], [300, 350, 425, 525], [400, 475, 550, 650],
    [475, 600, 700, 800], [600, 750, M, M], [700, 900, M, M], MCE4, MCE4] },
  { key: 'quarter', label: 'Quarter', ri: 'Tail light / trim panel', prices: [[75, 100, 125, 150], [125, 150, 175, 225], [200, 225, 250, M], [300, 325, 400, M], MCE4, MCE4, MCE4, MCE4, MCE4, MCE4] },
  { key: 'roof_rail', label: 'Roof rail', ri: '', prices: [[100, 125, 150, 200], [150, 200, 250, M], [250, 300, 450, M], [450, 550, M, M], MCE4, MCE4, MCE4, MCE4, MCE4, MCE4] },
  { key: 'door', label: 'Door', ri: 'Door liner', prices: [[75, 100, 125, 150], [125, 150, 175, 225], [200, 225, 250, M], [300, 325, M, M], MCE4, MCE4, MCE4, MCE4, MCE4, MCE4] },
  { key: 'upper_door_frame', label: 'Upper door frame', ri: '', prices: [[100, 125, 150, 200], [150, 200, M, M], MCE4, MCE4, MCE4, MCE4, MCE4, MCE4, MCE4, MCE4] },
  { key: 'fender', label: 'Fender', ri: 'Headlight', prices: [[75, 100, 125, 150], [125, 150, 175, 225], [200, 225, 250, M], [300, 325, M, M], MCE4, MCE4, MCE4, MCE4, MCE4, MCE4] },
  { key: 'cowl_other', label: 'Cowl, other', ri: 'Cowl, etc.', prices: [[100, 125, 150, 200], [150, 200, 250, 400], MCE4, MCE4, MCE4, MCE4, MCE4, MCE4, MCE4, MCE4] },
];
const DEFAULT_CHART = {
  name: 'Dent Wizard Hail Price Chart (V1.03.26.20)',
  sizes: SIZES, brackets: BRACKETS, rows: DEFAULT_ROWS,
  addon_pct: 25,         // first add-on (aluminum / HSS, double panel, extended panel, glue pull …)
  second_addon_pct: 10,  // a second add-on adds 10% more: 35% at most per panel
  os_each: 50,           // oversized dent: bigger than a half dollar, smaller than two half dollars
  dos_each: 100,         // double oversized dent: bigger than two half dollars
  corrosion: 10,         // corrosion protection per vehicle, when applicable
  body_rate: 75,         // shop body labor $/hr (CCC shop rates), for estimating what replacing a panel costs
  paint_rate: 75,        // shop paint (refinish) labor $/hr
  replace_warn_pct: 85,  // a panel's PDR price at this % of replacing it is flagged "close to replace" on the count sheet
  materials_rate: 0,     // paint materials $ per refinish hour (CCC "Paint Supplies"), added to a panel's replace cost
  default_size: 'Quarter', // a count with no size written (techs usually only note oversize) is priced as quarter size
};
// State Farm's PDR matrix (State Farm form 125278.13, 04-29-2025). Jobs whose INSURANCE is State Farm are priced from
// this one; every other insurer uses the shop chart above. Admins can change it under Settings → PDR price chart → State Farm.
// Its notes: one upcharge per panel at most (25%: aluminum, HSS when requested, double-layered / limited access incl.
// roof rails, roof on full-size vans / SUVs / extended cab trucks); dents over a half dollar are $50 each.
const SF_BRACKETS = [
  { label: 'Very light', min: 1, max: 5 }, { label: 'Light', min: 6, max: 15 }, { label: 'Moderate', min: 16, max: 30 },
  { label: 'Medium', min: 31, max: 50 }, { label: 'Heavy', min: 51, max: 75 }, { label: 'Severe', min: 76, max: 100 },
  { label: 'Extreme', min: 101, max: 150 }, { label: 'Limit', min: 151, max: 200 }, { label: 'Ceiling', min: 201, max: 250 },
];
const MCE5 = [MCE4, MCE4, MCE4, MCE4, MCE4];
const SF_ROWS = [
  { key: 'hood', label: 'Hood', ri: '', prices: [[80, 100, 125, 150], [125, 175, 200, 250], [200, 225, 275, 350], [300, 350, 425, 500], [375, 400, 500, 625],
    [450, 550, 650, 750], [550, 650, M, M], [650, 800, M, M], [725, 825, M, M]] },
  { key: 'roof', label: 'Roof', ri: '', prices: [[100, 125, 150, 200], [175, 225, 250, 325], [250, 300, 350, 425], [375, 425, 525, 600], [475, 550, 675, 800],
    [575, 675, 800, 900], [650, 750, 950, 1100], [850, 950, 1150, 1450], [950, 1150, 1350, 1550]] },
  { key: 'deck_lid', label: 'Deck lid', ri: '', prices: [[80, 100, 125, 150], [125, 150, 200, 250], [175, 225, 275, 300], [275, 325, 400, 475], [400, 450, 500, 600],
    [450, 550, 650, M], [550, 650, M, M], [650, M, M, M], [750, M, M, M]] },
  { key: 'roof_rail', label: 'Roof rail', ri: '', prices: [[85, 100, 125, 150], [125, 150, 175, M], [200, 250, 275, M], [300, 400, M, M], ...MCE5] },
  { key: 'fender', label: 'Fender', ri: '', prices: [[80, 100, 125, 150], [125, 150, 175, 200], [175, 225, 275, 300], [275, 300, 350, 375], ...MCE5] },
  { key: 'door', label: 'Door', ri: '', prices: [[80, 100, 125, 150], [125, 150, 175, 200], [175, 225, 250, 300], [275, 300, 350, M], ...MCE5] },
  { key: 'quarter', label: 'Quarter', ri: '', prices: [[80, 100, 125, 150], [125, 150, 175, 200], [175, 225, 250, 300], [275, 325, 400, 475], ...MCE5] },
  { key: 'cab_corner', label: 'Cab corner', ri: '', prices: [[80, 100, 125, 150], [125, 150, 175, 200], [175, 225, 250, 300], [225, 250, 300, 375], ...MCE5] },
  { key: 'cowl_other', label: 'Cowl, other', ri: '', prices: [[100, 125, 150, 175], [150, 175, 200, 225], [200, 225, 250, 275], MCE4, ...MCE5] },
];
const SF_CHART = {
  ...DEFAULT_CHART,
  name: 'State Farm PDR matrix (125278.13, 04-29-2025)',
  brackets: SF_BRACKETS, rows: SF_ROWS,
  addon_pct: 25, second_addon_pct: 0, // "maximum of ONE per panel"
  os_each: 50, dos_each: 50,          // "damage exceeding a half-dollar size … $50 per dent"
  corrosion: 10,                      // $10 per panel, $30 per vehicle at most
  panel_rows: { lt_cab: 'cab_corner', rt_cab: 'cab_corner' }, // State Farm has its own cab corner row
  no_double: [],                      // roof rails can take the markup on State Farm's matrix
};
const isStateFarm = name => /state\s*farm/i.test(String(name || ''));

// which chart row each count-sheet panel is priced from (cab corners use "Cowl, other")
const PANEL_ROW = { lt_fender: 'fender', rt_fender: 'fender', lf_door: 'door', rf_door: 'door', lr_door: 'door', rr_door: 'door',
  lt_quarter: 'quarter', rt_quarter: 'quarter', hood: 'hood', roof: 'roof', l_rail: 'roof_rail', r_rail: 'roof_rail', lt_cab: 'cowl_other', rt_cab: 'cowl_other', deck: 'deck_lid' };
// the sheet's boxes that are add-ons (BLEND is paint, P2P is negotiated: neither changes the PDR price)
const ADDON_FLAGS = ['ALU', 'DBL', '25%', 'OSR'];
const NO_DOUBLE = new Set(['roof_rail', 'upper_door_frame']); // "add 25% for double panels (excludes roof rails and upper door frames)"

const r2 = n => Math.round(n * 100) / 100;
// the chart row a count-sheet panel is priced from (a chart can point a panel at its own row, e.g. State Farm's cab corner)
const rowFor = (chart, panelKey) => chart.panel_rows?.[panelKey] || PANEL_ROW[panelKey];
const noDouble = (chart, rowKey) => (chart.no_double ? chart.no_double.includes(rowKey) : NO_DOUBLE.has(rowKey));
const bracketFor = (chart, qty) => chart.brackets.findIndex(b => qty >= b.min && qty <= b.max);

// What the chart says one panel is worth. Returns null when nothing is counted.
function pricePanel(chart, rowKey, { qty, size, flags = [], os = 0, dos = 0 }) {
  if (!qty && !os && !dos) return null;
  const row = chart.rows.find(r => r.key === rowKey);
  const extra = r2((os || 0) * chart.os_each + (dos || 0) * chart.dos_each);
  const out = { row: row?.label || rowKey, qty: qty || 0, size: size || null, os_amt: (os || 0) * chart.os_each, dos_amt: (dos || 0) * chart.dos_each, extra };
  if (!row) return { ...out, mce: true, why: 'No chart row for this panel' };
  if (!qty) return { ...out, base: 0, pct: 0, panel: 0, total: extra };
  const b = bracketFor(chart, qty);
  if (b < 0) return { ...out, mce: true, why: `Over ${chart.brackets[chart.brackets.length - 1].max} dents` };
  out.bracket = chart.brackets[b].label;
  const useSize = size || chart.default_size;
  if (!useSize) return { ...out, needs_size: true, why: 'Pick a size' };
  if (!size) out.size_default = useSize;
  const si = chart.sizes.indexOf(useSize);
  if (si < 0) return { ...out, mce: true, why: `${useSize} isn't on the chart — price by hand` };
  const base = row.prices[b]?.[si];
  if (base === null || base === undefined) return { ...out, mce: true, why: `MCE on the chart (${chart.brackets[b].label}, ${useSize.toLowerCase()})` };
  // ALU, DBL and OSR are add-ons. The paper's "25%" box sits beside them as their label, so on its own it counts as one
  // add-on (glue pull, extended panel) but doesn't add a second 25% to a panel already marked ALU, DBL or OSR.
  let adds = ['ALU', 'DBL', 'OSR'].filter(f => flags.includes(f) && !(f === 'DBL' && noDouble(chart, rowKey)));
  if (!adds.length && flags.includes('25%')) adds = ['25%'];
  const pct = !adds.length ? 0 : adds.length === 1 ? chart.addon_pct : chart.addon_pct + chart.second_addon_pct;
  const panel = r2(base * (1 + pct / 100));
  return { ...out, base, adds, pct, panel, total: r2(panel + extra) };
}

// Price a CCC estimate line from its own count note ("PDR 42 quarter", "16-30 QTR") with the chart's add-ons:
// aluminum / HSS, double panel (not roof rails or upper door frames) and extended panels (pick-up bedsides, extended roofs)
// each add one; one = 25%, two or more = 35%. A "+25%" with none of those (e.g. glue pull) counts as one.
function estimateAddons(rowKey, { desc = '', note = '', section = '' } = {}, chart = {}) {
  const all = `${desc} ${note}`, adds = [];
  if (/\(ALU\)|alumin|\(HSS\)|\bU?HSS\b|high[\s-]*strength/i.test(all)) adds.push('Aluminum / HSS');
  if (/double\s*panel/i.test(all) && !noDouble(chart, rowKey)) adds.push('Double panel');
  if (/pick\s*up\s*box|bed\s*side|bedside|extended/i.test(`${section} ${desc}`)) adds.push('Extended panel');
  if (!adds.length && /\+\s*\d+(?:\.\d+)?\s*%/.test(desc)) adds.push('+25% on the estimate');
  return adds;
}
function priceEstimateLine(chart, rowKey, count, desc, ctx = {}) {
  if (!count || !rowKey) return null;
  const qty = count.max || count.min;
  const adds = estimateAddons(rowKey, { desc, ...ctx }, chart);
  const pct = !adds.length ? 0 : adds.length === 1 ? chart.addon_pct : chart.addon_pct + chart.second_addon_pct;
  const row = chart.rows.find(r => r.key === rowKey); if (!row) return null;
  const b = bracketFor(chart, qty), si = chart.sizes.indexOf(count.size || '');
  if (b < 0 || si < 0) return null;
  const base = row.prices[b]?.[si];
  if (base === null || base === undefined) return { mce: true, bracket: chart.brackets[b].label };
  return { base, pct, adds, price: r2(base * (1 + pct / 100)), bracket: chart.brackets[b].label };
}

// Check a chart sent from the settings page
function cleanChart(c, d = DEFAULT_CHART) {
  const num = (v, min, max) => { const n = Number(v); if (!isFinite(n) || n < min || n > max) throw new Error(`"${v}" isn't a valid number`); return n; };
  const rows = d.rows.map(dr => {
    const r = (c.rows || []).find(x => x.key === dr.key) || dr;
    return { key: dr.key, label: dr.label, ri: String(r.ri ?? dr.ri).slice(0, 60), prices: d.brackets.map((_, bi) => d.sizes.map((_, si) => {
      const v = r.prices?.[bi]?.[si];
      return v === null || v === undefined || v === '' || /^mce$/i.test(String(v).trim()) ? null : num(String(v).replace(/[$,]/g, ''), 0, 100000);
    })) };
  });
  return { ...d, rows, addon_pct: num(c.addon_pct ?? d.addon_pct, 0, 100), second_addon_pct: num(c.second_addon_pct ?? d.second_addon_pct, 0, 100),
    os_each: num(c.os_each ?? d.os_each, 0, 10000), dos_each: num(c.dos_each ?? d.dos_each, 0, 10000), corrosion: num(c.corrosion ?? d.corrosion, 0, 10000),
    body_rate: num(c.body_rate ?? d.body_rate, 0, 1000), paint_rate: num(c.paint_rate ?? d.paint_rate, 0, 1000), materials_rate: num(c.materials_rate ?? d.materials_rate, 0, 1000), replace_warn_pct: num(c.replace_warn_pct ?? d.replace_warn_pct, 10, 100),
    default_size: c.default_size === '' || c.default_size === null ? null : d.sizes.includes(c.default_size) ? c.default_size : d.default_size };
}

module.exports = { DEFAULT_CHART, SF_CHART, PANEL_ROW, ADDON_FLAGS, pricePanel, priceEstimateLine, cleanChart, rowFor, isStateFarm };
