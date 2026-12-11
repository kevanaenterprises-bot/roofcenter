// Dent matrix: each insurer's (and PDR network's) own hail PDR price matrix, newest version only, from the
// "Hail PDR Matrix Comparison - Insurers (Dec 2026)" sheet. A count sheet is priced from the matrix of the job's
// INSURANCE; insurers with no matrix use the shop chart (src/pricechart.js DEFAULT_CHART).
// Which insurer uses which matrix: matched on the insurer's name below, or set by an admin under
// Settings → PDR price chart → Dent matrix (settings.dent_matrix_map, e.g. "Liberty Mutual" → Dent Wizard).
// Each matrix's prices and rules can be changed there too (settings.pdr_chart_m_<key>; State Farm keeps pdr_chart_sf).
//
// Prices below are typed as on the sheet: four numbers per dent count range (dime, nickel, quarter, half dollar).
// Anything that isn't a number (MCE, RR, CR, OM, BS, "—", "-", "_" for a blank cell) has no set price: the panel is
// priced by hand, same as MCE on the shop chart.
const { DEFAULT_CHART, SF_CHART } = require('./pricechart');

const SIZES = ['Dime', 'Nickel', 'Quarter', 'Half'];
const br = (...a) => a.map(([label, min, max]) => ({ label, min, max }));
// "75 100 125 150 125 …" → [[75,100,125,150], [125, …], …] for n count ranges
function grid(s, n) {
  const t = s.trim().split(/\s+/).map(x => (/^\d+(\.\d+)?$/.test(x) ? Number(x) : null));
  if (t.length !== n * 4) throw new Error(`dent matrix row has ${t.length} cells, expected ${n * 4}: ${s.slice(0, 40)}…`);
  return Array.from({ length: n }, (_, i) => t.slice(i * 4, i * 4 + 4));
}
const rows = (n, list) => list.map(([key, label, ri, s]) => ({ key, label, ri, prices: grid(s, n) }));
// every count-sheet panel, pointed at one row each
const panelMap = ({ fender, door, quarter, rail, cab, deck = 'deck_lid', ...rest }) => ({
  lt_fender: fender, rt_fender: fender, lf_door: door, rf_door: door, lr_door: door, rr_door: door,
  lt_quarter: quarter, rt_quarter: quarter, hood: 'hood', roof: 'roof', l_rail: rail, r_rail: rail, lt_cab: cab, rt_cab: cab, deck, ...rest,
});
const base = (o) => ({ ...DEFAULT_CHART, sizes: SIZES, ...o });

// ---------------- GEICO 2024 (third-party copy) — left and right panels are priced on their own rows ----------------
const GEICO_B = br(['Very light', 1, 5], ['Light', 6, 15], ['Moderate', 16, 30], ['Medium', 31, 50], ['Heavy', 51, 75], ['Severe', 76, 100],
  ['Extreme', 101, 150], ['Limit', 151, 200], ['Ceiling', 201, 250], ['Roof max', 251, 300]);
const G_SIDE_L = '75 90 125 140 100 150 175 200 175 200 225 300 225 250 300 300 325 375 425 RR 425 525 625 RR 525 625 675 RR 625 750 800 RR 625 750 800 RR - - - -';
const G_SIDE = '75 90 125 140 100 150 175 200 175 200 225 275 225 250 325 400 325 375 425 RR 425 525 625 RR 525 625 675 RR 625 750 800 RR 625 750 800 RR - - - -';
const GEICO = base({
  name: 'GEICO PDR matrix (2024)', source: 'Third-party copy (not from the carrier)',
  brackets: GEICO_B,
  rows: rows(10, [
    ['hood', 'Hood', '', '75 100 125 150 125 175 200 250 175 200 250 325 275 325 400 475 350 400 475 600 425 525 650 750 625 750 800 RR 725 800 950 RR 725 800 950 RR - - - -'],
    ['roof', 'Roof', '', '100 125 150 200 175 200 250 300 200 250 325 400 300 350 450 525 375 425 525 650 475 575 700 825 725 800 950 1150 725 800 950 RR 725 800 950 RR 1150 1475 1850 RR'],
    ['deck_lid', 'Deck lid', '', '75 90 125 140 100 150 175 200 175 200 225 250 225 250 300 325 325 375 425 475 425 525 625 775 525 625 675 775 625 750 800 RR 625 750 800 RR - - - -'],
    ['l_quarter', 'L quarter', '', '75 90 125 140 100 150 175 200 175 200 225 325 225 250 300 375 325 375 425 RR 425 525 625 RR 525 625 675 RR 625 750 800 RR 625 750 800 RR - - - -'],
    ['l_roof_rail', 'L roof rail', '', G_SIDE_L],
    ['lr_door', 'LR door', '', G_SIDE_L],
    ['lf_door', 'LF door', '', G_SIDE],
    ['lf_fender', 'LF fender', '', G_SIDE],
    ['rf_door', 'RF door', '', G_SIDE],
    ['rf_fender', 'RF fender', '', G_SIDE],
    ['r_roof_rail', 'R roof rail', '', G_SIDE],
    ['rr_door', 'RR door', '', G_SIDE],
    ['r_quarter', 'R quarter', '', '75 90 125 140 100 150 175 200 175 200 225 275 225 250 300 300 325 375 375 RR 425 525 625 RR 525 625 675 RR 625 750 800 RR 625 750 800 RR - - - -'],
    ['metal_sunroof', 'Metal sunroof', '', '75 90 125 140 100 150 175 200 175 200 225 300 325 375 450 525 325 375 425 RR 425 525 625 RR 525 625 675 RR 625 750 800 RR 625 750 800 RR - - - -'],
    ['cowl_other', 'Cowl, other', '', '75 90 125 140 100 150 175 200 175 200 225 300 325 375 425 525 325 375 375 RR 425 525 625 RR 525 625 675 RR 625 750 800 RR 625 750 800 RR - - - -'],
  ]),
  panel_rows: { lt_fender: 'lf_fender', rt_fender: 'rf_fender', lf_door: 'lf_door', rf_door: 'rf_door', lr_door: 'lr_door', rr_door: 'rr_door',
    lt_quarter: 'l_quarter', rt_quarter: 'r_quarter', hood: 'hood', roof: 'roof', l_rail: 'l_roof_rail', r_rail: 'r_roof_rail', lt_cab: 'cowl_other', rt_cab: 'cowl_other', deck: 'deck_lid' },
  // +25% aluminum / HSS / double panel (roof rails included) / big-vehicle roof; double panel + aluminum = 30%
  addon_pct: 25, second_addon_pct: 5, os_each: 50, dos_each: 50, corrosion: 0, no_double: [],
  notes: 'RR = repair or replace (price by hand). +25%: roof of minivans / SUVs / extended-cab trucks / crossovers, aluminum or HSS, double panel (roof rails included). Double panel + aluminum or HSS: +30%. Oversize: $50 per dent.',
});

// ---------------- Progressive January 2025 (third-party copy) ----------------
const TEN_B = br(['Very light', 1, 5], ['Light', 6, 15], ['Moderate', 16, 30], ['Medium', 31, 50], ['Heavy', 51, 75], ['Severe', 76, 100],
  ['Extreme', 101, 150], ['Limit', 151, 200], ['Roof max', 201, 300], ['Roof extreme max', 301, 400]);
const PROGRESSIVE = base({
  name: 'Progressive PDR matrix (January 2025)', source: 'Third-party copy (not from the carrier)',
  brackets: TEN_B,
  rows: rows(10, [
    ['hood', 'Hood', 'Hood / liner', '75 100 125 150 125 175 200 300 200 250 300 400 300 350 425 525 400 475 550 650 475 600 700 800 600 750 850 1000 CR CR CR CR 900 1100 CR CR 1100 1300 CR CR'],
    ['roof', 'Roof', 'Liner / sunroof / rack', '100 125 150 200 175 225 250 400 250 300 375 525 375 450 550 675 475 575 700 825 575 700 850 975 700 850 1000 1200 850 1000 1250 1500 1075 1275 1500 CR 1225 1625 2025 CR'],
    ['deck_lid', 'Deck lid', 'Deck lid / liner', '75 100 125 150 125 175 200 300 200 250 300 400 300 350 425 525 400 475 550 650 475 600 700 800 600 750 850 CR 700 900 1025 CR 900 1100 CR CR 1100 CR CR CR'],
    ['quarter', 'Quarter', 'Tail light / trim panel', '75 100 125 150 125 150 175 225 200 225 250 375 300 325 400 525 400 450 550 CR 500 600 725 CR CR CR CR CR CR CR CR CR CR CR CR CR CR CR CR CR'],
    ['roof_rail', 'Roof rail', '', '100 125 150 200 150 200 250 300 200 225 250 _ 300 325 _ _ 400 450 _ CR _ _ _ - - - - - - - - - - - - - - - - -'],
    ['door', 'Door', 'Trim panel', '75 100 125 150 125 150 175 225 200 225 250 _ 300 325 350 _ 400 450 475 CR 500 600 _ CR CR CR CR CR CR CR CR CR CR CR CR CR CR CR CR CR'],
    ['fender', 'Fender', 'Headlight', '75 100 125 150 125 150 175 225 200 225 250 _ 300 325 350 _ 400 450 475 CR _ _ _ - - - - - - - - - - - - - - - - -'],
    ['cowl_other', 'Cowl, other', 'Cowl, etc.', '100 125 150 200 150 200 250 400 _ _ _ _ _ _ _ _ _ _ _ CR _ _ _ - - - - - - - - - - - - - - - - -'],
  ]),
  panel_rows: panelMap({ fender: 'fender', door: 'door', quarter: 'quarter', rail: 'roof_rail', cab: 'cowl_other' }),
  addon_pct: 25, second_addon_pct: 10, os_each: 50, dos_each: 100, corrosion: 10, no_double: ['roof_rail'],
  notes: 'CR = repair or replace (price by hand). +25%: extended panel, aluminum / HSS / UHSS, double panel (not roof rails); 35% at most for two or more. Oversize $50, double oversize $100 per dent. Corrosion protection $10 per vehicle.',
});

// ---------------- Allstate 2026 (third-party copy) — left and right priced on their own rows ----------------
const NINE_B = (last) => br(['Very light', 1, 5], ['Light', 6, 15], ['Moderate', 16, 30], ['Medium', 31, 50], ['Heavy', 51, 75], ['Severe', 76, 100],
  ['Extreme', 101, 150], ['Limit', 151, 200], [last, 201, 300]);
const A_L = '75 100 125 150 125 150 175 225 200 225 250 300 300 325 550 650 OM OM 650 900 OM OM 750 1050 OM OM 1000 1500 OM OM OM OM OM OM OM OM';
const A_R = '75 100 125 150 125 150 175 225 200 225 250 300 300 325 550 650 OM OM 750 950 OM OM 950 1050 OM OM 1000 1500 OM OM OM OM OM OM OM OM';
const ALLSTATE = base({
  name: 'Allstate PDR matrix (2026)', source: 'Third-party copy (not from the carrier)',
  brackets: NINE_B('Ceiling'),
  rows: rows(9, [
    ['hood', 'Hood', '', '75 100 125 150 125 175 200 300 200 250 300 400 300 350 425 525 400 475 550 650 475 600 700 800 600 750 _ _ 700 900 OM OM OM OM OM OM'],
    ['roof', 'Roof', '', '100 125 150 200 175 225 250 400 250 300 375 525 375 450 550 675 475 575 700 825 575 700 850 975 700 850 1000 1200 850 1000 1250 1500 1075 1275 1500 OM'],
    ['deck_lid', 'Trunk / liftgate', '', '75 100 125 150 125 175 200 300 200 250 300 400 300 350 425 525 400 475 550 650 475 600 700 800 600 750 1000 1200 700 900 OM OM OM OM OM OM'],
    ['l_fender', 'L front fender', '', A_L],
    ['l_front_door', 'L front door', '', A_L],
    ['l_rear_door', 'L rear door', '', A_L],
    ['l_quarter', 'L quarter', '', '75 100 125 150 125 150 175 225 200 225 250 _ 300 325 550 650 OM OM 650 900 OM OM 750 1050 OM OM 1000 1500 OM OM OM OM OM OM OM OM'],
    ['l_roof_rail', 'L roof rail', '', '100 125 150 200 150 200 250 350 250 300 450 550 450 550 550 650 OM OM 700 850 OM OM 900 1000 OM OM 1000 1250 OM OM 1200 OM OM OM OM OM'],
    ['r_fender', 'R front fender', '', A_R],
    ['r_front_door', 'R front door', '', A_R],
    ['r_rear_door', 'R rear door', '', A_R],
    ['r_quarter', 'R quarter', '', A_L],
    ['r_roof_rail', 'R roof rail', '', '100 125 150 200 150 200 250 350 250 300 450 _ 450 550 550 _ OM OM 700 850 OM OM 900 1000 OM OM 1000 1250 OM OM 1200 OM OM OM OM OM'],
    ['custom_other', 'Custom, other', '', A_R],
  ]),
  panel_rows: { lt_fender: 'l_fender', rt_fender: 'r_fender', lf_door: 'l_front_door', rf_door: 'r_front_door', lr_door: 'l_rear_door', rr_door: 'r_rear_door',
    lt_quarter: 'l_quarter', rt_quarter: 'r_quarter', hood: 'hood', roof: 'roof', l_rail: 'l_roof_rail', r_rail: 'r_roof_rail', lt_cab: 'custom_other', rt_cab: 'custom_other', deck: 'deck_lid' },
  addon_pct: 25, second_addon_pct: 10, os_each: 50, dos_each: 100, corrosion: 0, no_double: [],
  notes: 'OM = off matrix (negotiate PDR or replacement). +25%: double panel, aluminum, HSS or XL, truck / SUV / van roof; double panel + aluminum = 35%. A markup needs a line note. Oversize $50, double oversize $100 per dent.',
});

// ---------------- Farmers March 2026 (third-party copy) ----------------
const FARMERS = base({
  name: 'Farmers PDR matrix (March 2026)', source: 'Third-party copy (not from the carrier)',
  brackets: NINE_B('Ceiling'),
  rows: rows(9, [
    ['hood', 'Hood', '', '75 100 125 150 125 175 200 300 200 250 300 375 300 350 425 515 400 475 550 650 475 575 675 775 575 715 — — 675 850 — — 700 875 — —'],
    ['roof', 'Roof', '', '100 125 150 200 175 225 250 375 250 300 375 475 375 450 550 625 475 575 700 825 575 675 825 950 675 800 950 1150 835 975 1225 1475 1050 1250 1500 —'],
    ['deck_lid', 'Deck lid', '', '75 100 125 150 125 175 200 300 200 250 300 375 300 350 425 515 400 475 550 650 450 550 675 — 575 725 — — 675 — — — 725 — — —'],
    ['quarter', 'Quarter panel', '', '75 100 125 150 125 150 175 225 200 225 250 300 275 300 375 400 - - - - - - - - - - - - - - - - - - - -'],
    ['roof_rail', 'Roof rail', '', '100 125 150 200 150 200 225 250 235 275 375 _ 385 475 500 _ - - - - - - - - - - - - - - - - - - - -'],
    ['door', 'Door', '', '75 100 125 150 125 150 175 215 200 225 250 275 285 315 325 350 - - - - - - - - - - - - - - - - - - - -'],
    ['fender', 'Fender', '', '75 100 125 150 125 150 175 215 200 225 250 275 285 315 325 350 - - - - - - - - - - - - - - - - - - - -'],
    ['metal_sunroof', 'Metal sunroof', '', '75 80 100 125 100 125 150 175 150 200 _ _ 200 225 275 _ - - - - - - - - - - - - - - - - - - - -'],
    ['cowl', 'Cowl', '', '100 125 150 200 150 200 250 300 175 225 250 300 200 250 275 350 - - - - - - - - - - - - - - - - - - - -'],
    ['other', 'Other', '', '75 100 125 175 125 165 190 225 175 225 250 _ 200 250 275 _ - - - - - - - - - - - - - - - - - - - -'],
  ]),
  panel_rows: panelMap({ fender: 'fender', door: 'door', quarter: 'quarter', rail: 'roof_rail', cab: 'other' }),
  addon_pct: 25, second_addon_pct: 0, os_each: 50, dos_each: 50, corrosion: 10, no_double: [],
  notes: '"—" / "-" = not on the matrix (price by hand). +25%: aluminum, HSS, large SUV / truck / van roof, double panel incl. roof rails (whole panel double). No markup on exotics, door or glue pulls. Oversize $50 per dent. Corrosion protection $10 per panel, $30 per vehicle at most.',
});

// ---------------- Dent Wizard 2023 ----------------
const DW_SIDE = '65 75 100 125 100 125 150 175 150 200 225 RR 200 225 RR RR - - - - - - - - - - - - - - - - - - - -';
const DENT_WIZARD = base({
  name: 'Dent Wizard PDR matrix (2023)', source: 'Dent Wizard',
  brackets: NINE_B('Roof max'),
  rows: rows(9, [
    ['hood', 'Hood', 'Hood & liner', '75 100 125 150 125 150 175 225 175 200 225 300 275 325 375 450 325 350 400 500 375 450 550 650 450 600 RR RR 575 675 RR RR RR RR RR RR'],
    ['roof', 'Roof', 'Liner / sunroof', '100 125 150 200 175 200 225 250 250 275 325 375 350 375 475 525 400 475 575 650 450 525 650 850 475 550 700 950 675 775 975 1250 950 1200 1500 RR'],
    ['deck_lid', 'Deck lid', 'Trunk / liner', '65 75 100 125 100 125 175 200 150 175 225 250 200 250 300 350 325 375 425 RR 375 450 550 RR 450 550 RR RR RR RR RR RR RR RR RR RR'],
    ['quarter', 'Quarter', 'Tail light / liner', '65 75 100 125 100 125 150 175 150 200 225 RR 200 225 275 RR - - - - - - - - - - - - - - - - - - - -'],
    ['roof_rail', 'Roof rail', '', '65 75 100 _ 100 125 150 _ 150 200 _ RR _ _ RR RR - - - - - - - - - - - - - - - - - - - -'],
    ['door', 'Door', 'Door liner', DW_SIDE],
    ['fender', 'Fender', 'Light', DW_SIDE],
    ['metal_sunroof', 'Metal sunroof', 'Sunroof / rack', '65 75 100 125 100 125 150 175 _ _ _ RR _ _ RR RR - - - - - - - - - - - - - - - - - - - -'],
    ['cowl_other', 'Cowl, other', 'Cowl, etc.', '65 75 100 125 100 125 150 175 _ _ _ RR _ _ RR RR - - - - - - - - - - - - - - - - - - - -'],
  ]),
  panel_rows: panelMap({ fender: 'fender', door: 'door', quarter: 'quarter', rail: 'roof_rail', cab: 'cowl_other' }),
  addon_pct: 25, second_addon_pct: 0, os_each: 40, dos_each: 40, corrosion: 10, no_double: ['roof_rail'],
  notes: 'RR = repair or replace (not defined on the chart). +25%: big-vehicle roof, aluminum, double panel (not roof rails); 25% at most per panel. Oversize $40 per dent. Corrosion protection $10 per vehicle.',
});

// ---------------- DentShark ----------------
const DS_SIDE = '75 75 100 125 100 125 150 175 150 200 225 CR 200 225 CR CR - - - - - - - - - - - - - - - -';
const DENTSHARK = base({
  name: 'DentShark PDR matrix', source: 'DentShark',
  brackets: br(['Very light', 1, 5], ['Light', 6, 15], ['Moderate', 16, 30], ['Medium', 31, 50], ['Heavy', 51, 75], ['Severe', 76, 100], ['Extreme', 101, 150], ['Limit', 151, 200]),
  rows: rows(8, [
    ['hood', 'Hood', 'Hood & liner', '75 100 125 150 125 150 175 225 175 200 225 300 275 325 375 450 325 350 450 575 375 450 550 650 450 600 CR CR 575 675 CR CR'],
    ['roof', 'Roof', 'Liner / sunroof', '100 125 150 200 175 200 225 250 250 275 325 375 350 400 475 525 425 500 625 725 450 525 675 850 525 600 700 950 675 800 975 1300'],
    ['deck_lid', 'Trunk lid / lift gate', 'Trunk & liner', '75 75 100 125 100 125 175 200 150 175 225 250 200 250 300 350 350 400 450 550 375 450 575 CR 450 575 CR CR 600 CR CR CR'],
    ['quarter', 'Quarter / bedside', 'Tail light', '75 75 100 125 100 125 150 175 150 200 225 CR 200 225 275 CR - - - - - - - - - - - - - - - -'],
    ['roof_rail', 'Top roof rail', 'Double panel', '75 100 100 125 100 125 150 _ 150 200 _ CR _ _ CR CR - - - - - - - - - - - - - - - -'],
    ['door', 'Door', 'Door liner', DS_SIDE],
    ['fender', 'Front fender', 'Light & fender liner', DS_SIDE],
    ['metal_sunroof', 'Metal sunroof', 'Sunroof', '75 75 100 125 100 125 150 175 _ _ _ CR _ _ CR CR - - - - - - - - - - - - - - - -'],
    ['cowl_other', 'Cowl, other', 'Cowl, etc.', '75 75 100 125 100 125 150 175 _ _ _ CR _ _ CR CR - - - - - - - - - - - - - - - -'],
  ]),
  panel_rows: panelMap({ fender: 'fender', door: 'door', quarter: 'quarter', rail: 'roof_rail', cab: 'cowl_other' }),
  addon_pct: 25, second_addon_pct: 0, os_each: 50, dos_each: 50, corrosion: 30, no_double: [],
  notes: 'CR = conventional repair may be needed (price by hand). +25%: aluminum panel, big-vehicle roof, double panel (front of hood, roof rails) or body-line dents. Over a half dollar: $25–$50 per dent by severity (set to $50). Corrosion protection $30 per vehicle.',
});

// ---------------- DentSmart ----------------
const DM_SIDE = '75 100 150 200 125 175 225 325 200 250 300 450 300 375 450 575 350 425 500 BS - - - - - - - - - - - - - - - - - - - -';
const DM_BED = '125 175 225 325 200 250 325 400 275 350 400 525 375 450 600 750 _ _ _ BS - - - - - - - - - - - - - - - - - - - -';
const DENTSMART = base({
  name: 'DentSmart PDR matrix', source: 'DentSmart',
  brackets: br(['Very light', 1, 5], ['Light', 6, 15], ['Moderate', 16, 30], ['Medium', 31, 50], ['Heavy', 51, 75], ['Severe', 76, 100],
    ['Extreme', 101, 150], ['Limit', 151, 200], ['Maximum', 201, 300], ['Extreme max', 301, 400]),
  rows: rows(10, [
    ['hood', 'Hood', '', '75 125 200 300 150 175 300 450 200 250 375 550 275 325 500 700 400 500 650 800 500 600 750 950 575 700 900 1100 675 775 1000 BS 900 1000 BS BS 1200 1400 BS BS'],
    ['roof', 'Roof', '', '100 150 225 350 225 275 375 475 300 350 475 600 425 500 600 800 500 600 700 900 550 650 850 1100 675 800 1000 1400 800 950 1400 1700 1200 1450 1700 BS 1450 1750 2100 BS'],
    ['deck_lid', 'Deck', '', '75 125 200 300 150 175 300 450 200 250 375 550 275 325 500 700 400 500 650 800 500 600 750 950 575 700 900 1100 675 775 1000 BS 900 1000 BS BS 1200 1400 BS BS'],
    ['fender', 'Fender', '', DM_SIDE],
    ['door', 'Door', '', DM_SIDE], // the sheet's RRD row has 37 at medium / nickel, a typo for 375 like every other door
    ['quarter', 'Quarter', '', DM_SIDE],
    ['bedside', 'Bedside', '', DM_BED],
    ['uniside', 'Uniside', '', DM_BED],
    ['gate', 'Gate', '', DM_BED],
    ['other', 'Other', '', '75 100 150 200 125 175 225 325 _ _ _ _ _ _ _ _ _ _ _ BS - - - - - - - - - - - - - - - - - - - -'],
  ]),
  panel_rows: panelMap({ fender: 'fender', door: 'door', quarter: 'quarter', rail: 'other', cab: 'other' }),
  addon_pct: 25, second_addon_pct: 0, os_each: 40, dos_each: 80, corrosion: 10, no_double: [],
  notes: 'BS = past the guide limits (price by hand). +25%: aluminum, HSS, extended roofs (SUVs, minivans, vans, extended cabs, crossovers), double panels (incl. door frames, some fenders; not bedsides / unisides). Oversize (not in the count): 1.5–2.5" $40, 2.5–3.25" $80, bigger = most cost-effective repair. Corrosion $10 per panel, $30 at most. No roof rail row: rails and cab corners use Other.',
});

// newest matrix per insurer / network; `match` picks it from the job's INSURANCE when no admin mapping says otherwise
const MATRICES = [
  { key: 'state_farm', match: /state\s*farm/i, chart: { ...SF_CHART, source: 'Official (published by the carrier)',
    notes: 'MCE = most cost effective (price by hand). One 25% upcharge per panel at most: aluminum, HSS when requested, double-layered / limited access (roof rails included), roof on full-size vans / SUVs / extended cab trucks. Over a half dollar: $50 per dent. Corrosion protection $10 per panel, $30 per vehicle at most.' }, setting: 'pdr_chart_sf' },
  { key: 'geico', match: /geico/i, chart: GEICO },
  { key: 'progressive', match: /progressive/i, chart: PROGRESSIVE },
  { key: 'allstate', match: /allstate/i, chart: ALLSTATE },
  { key: 'farmers', match: /farmers/i, chart: FARMERS },
  { key: 'dent_wizard', match: /dent\s*wizard/i, chart: DENT_WIZARD },
  { key: 'dentshark', match: /dent\s*shark/i, chart: DENTSHARK },
  { key: 'dentsmart', match: /dent\s*smart/i, chart: DENTSMART },
].map(m => ({ setting: `pdr_chart_m_${m.key}`, ...m }));
const byKey = k => MATRICES.find(m => m.key === k) || null;

// which matrix an insurer uses: an admin's choice first ("shop" = the shop chart), then the name match
function matrixFor(insurer, map = {}) {
  const name = String(insurer || '').trim();
  if (!name) return null;
  const hit = Object.entries(map || {}).find(([k]) => k.trim().toLowerCase() === name.toLowerCase());
  if (hit) return hit[1] === 'shop' ? null : byKey(hit[1]);
  return MATRICES.find(m => m.match.test(name)) || null;
}

module.exports = { MATRICES, byKey, matrixFor };
