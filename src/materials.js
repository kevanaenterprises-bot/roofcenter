// Material calculator: roof measurements → what to order and what to charge.
//
// Takes one measurement (EagleView, Hover, GAF QuickMeasure… or typed in) and the job (layers, stories), and works
// out, with the rules roofers use:
//   field shingles   squares × (1 + waste) × bundles per square (3 for nearly every asphalt shingle)
//   starter strip    eaves + rakes, in bundles (≈120 ft each)
//   hip & ridge cap  ridges + hips, in bundles (≈25 ft each)
//   drip edge        eaves + rakes + 5% for laps, in 10 ft pieces
//   ice & water      valleys, plus 1 course (3 ft) up from the eaves (2 in cold climates, 0 where code doesn't ask), in rolls (≈66 ft × 3 ft)
//   underlayment     the rest of the roof, in rolls (synthetic: 10 squares a roll)
//   ridge vent       ridges only (not hips), in 4 ft pieces
//   pipe boots       one per penetration
//   step flashing    walls the roof runs into, in bundles (≈40 ft)
//   nails, cap nails, sealant
//   dumpster         about 1 cubic yard per square per layer torn off → 20, 30 or 40 yard
//   labor            per square: install, tear-off per layer, steep charges (8/12 and up, 10/12 and up), 2- and 3-story charges
// Each company sets its own prices, rules, labor rates and margin (Settings → Material calculator); the numbers here
// are only starting points. Three shingle tiers (good / better / best) share everything but the shingle.
// Pure functions: no database, so it is easy to test.

const DEFAULTS = {
  waste: { use_report: true, gable_pct: 10, hip_pct: 15 },
  rules: {
    starter_lf_per_bundle: 120, ridge_lf_per_bundle: 25, drip_edge_piece_ft: 10, iw_roll_lf: 66, iw_eave_courses: 1,
    underlay_sq_per_roll: 10, ridge_vent: true, ridge_vent_piece_ft: 4, step_lf_per_bundle: 40, pipe_boots_if_unknown: 3,
    nails_sq_per_box: 15, cap_nails_sq_per_box: 10, sealant_sq_per_tube: 8, dumpster_yd_per_sq_layer: 1,
  },
  // what each item costs you (from your supplier), per unit
  prices: {
    starter: 55, ridge_cap: 70, drip_edge: 12, ice_water: 95, underlayment: 115, ridge_vent: 22, pipe_boot: 18,
    step_flashing: 45, coil_nails: 60, cap_nails: 35, sealant: 9, dumpster_20: 450, dumpster_30: 550, dumpster_40: 650,
  },
  labor: { install_per_sq: 95, tearoff_per_sq_layer: 35, steep_8_per_sq: 15, steep_10_per_sq: 35, story_2_per_sq: 10, story_3_per_sq: 25, permit: 0 },
  tiers: [
    { name: 'Good', product: '3-tab shingles', bundle_price: 34, bundles_per_sq: 3, warranty: '25-year manufacturer warranty, 2-year workmanship' },
    { name: 'Better', product: 'Architectural shingles (e.g. GAF Timberline HDZ, Owens Corning Duration)', bundle_price: 44, bundles_per_sq: 3, warranty: 'Lifetime limited manufacturer warranty, 5-year workmanship' },
    { name: 'Best', product: 'Impact-resistant Class 4 shingles (e.g. GAF Timberline AS II, Owens Corning Duration Flex)', bundle_price: 62, bundles_per_sq: 3, warranty: 'Lifetime limited manufacturer warranty, 10-year workmanship; may lower the homeowner\'s insurance premium' },
  ],
  margin_pct: 35,       // gross margin: price = cost ÷ (1 − margin)
  material_tax_pct: 0,  // sales tax on materials, if you pay it
  round_to: 10,         // round the selling price up to the next $10
};

// a company's saved settings on top of the defaults (any missing key falls back)
function withDefaults(saved) {
  const s = saved || {};
  return {
    waste: { ...DEFAULTS.waste, ...(s.waste || {}) }, rules: { ...DEFAULTS.rules, ...(s.rules || {}) },
    prices: { ...DEFAULTS.prices, ...(s.prices || {}) }, labor: { ...DEFAULTS.labor, ...(s.labor || {}) },
    tiers: Array.isArray(s.tiers) && s.tiers.length ? s.tiers.map(t => ({ bundles_per_sq: 3, ...t })) : DEFAULTS.tiers,
    margin_pct: s.margin_pct ?? DEFAULTS.margin_pct, material_tax_pct: s.material_tax_pct ?? DEFAULTS.material_tax_pct, round_to: s.round_to ?? DEFAULTS.round_to,
  };
}

const n = v => { const x = Number(String(v ?? '').replace(/[,$\s]/g, '')); return Number.isFinite(x) ? x : 0; };
const r2 = x => Math.round(x * 100) / 100;
const up = x => Math.ceil(x - 1e-9);
const pitchRise = p => { const m = String(p || '').match(/(\d{1,2})\s*\/\s*12/); return m ? Number(m[1]) : /flat/i.test(String(p || '')) ? 0 : null; };

function calc(m, job = {}, saved) {
  const S = withDefaults(saved), R = S.rules, P = S.prices, L = S.labor;
  const warnings = [];
  // ---- the roof
  let sq = n(m.squares) || (n(m.total_area) ? n(m.total_area) / 100 : 0);
  if (!sq) return { error: 'This measurement has no roof size (squares or area), so nothing can be worked out.' };
  const eaves = n(m.eaves), rakes = n(m.rakes), valleys = n(m.valleys), step = n(m.step_flashing);
  const ridges = n(m.ridges), hips = n(m.hips);
  const ridgesHips = n(m.ridges_hips) || ridges + hips;
  const ridgeOnly = ridges || (m.ridges == null && ridgesHips ? ridgesHips : 0);
  if (m.ridges == null && hips === 0 && ridgesHips && R.ridge_vent) warnings.push('The report gives ridges and hips together, so ridge vent is worked out on both. Check the ridge length and change it if the roof has hips.');
  if (!eaves && !rakes) warnings.push('No eave or rake lengths, so starter and drip edge are missing. Add them to the measurement.');
  const layers = Math.max(1, Math.round(n(job.roof_layers) || 1));
  const stories = n(m.stories) || n(job.stories) || 1;
  const rise = pitchRise(m.pitch || job.roof_pitch);
  if (rise === null) warnings.push('No pitch, so no steep charge was added. Add the pitch to the measurement.');
  if (rise !== null && rise < 3) warnings.push(`A ${rise}/12 pitch is too low for shingles (most need 4/12, some 2/12 with extra underlayment). This roof may need a flat-roof system instead.`);

  // ---- waste: the report's suggestion, or 10% on a gable roof and 15% on a hip roof
  let wastePct = S.waste.use_report && m.waste_pct != null && m.waste_pct !== '' ? n(m.waste_pct) : null;
  const wasteFrom = wastePct != null ? 'from the report' : (hips > 0 || (!ridges && ridgesHips > 0 && ridgesHips > rakes)) ? 'hip roof' : 'gable roof';
  if (wastePct == null) wastePct = wasteFrom === 'hip roof' ? S.waste.hip_pct : S.waste.gable_pct;
  const sqW = r2(sq * (1 + wastePct / 100));

  // ---- shared items (every tier)
  const iwLf = eaves * R.iw_eave_courses + valleys;
  const iwRolls = iwLf > 0 ? up(iwLf / R.iw_roll_lf) : 0;
  const iwSq = iwRolls * (R.iw_roll_lf * 3) / 100;
  const shared = [
    { key: 'starter', label: 'Starter strip', qty: up((eaves + rakes) / R.starter_lf_per_bundle), unit: 'bundles', why: `${eaves + rakes} ft of eaves + rakes ÷ ${R.starter_lf_per_bundle} ft a bundle` },
    { key: 'ridge_cap', label: 'Hip & ridge cap', qty: up(ridgesHips / R.ridge_lf_per_bundle), unit: 'bundles', why: `${ridgesHips} ft of ridges + hips ÷ ${R.ridge_lf_per_bundle} ft a bundle` },
    { key: 'drip_edge', label: 'Drip edge', qty: up((eaves + rakes) * 1.05 / R.drip_edge_piece_ft), unit: `${R.drip_edge_piece_ft} ft pieces`, why: `${eaves + rakes} ft + 5% for laps` },
    { key: 'ice_water', label: 'Ice & water shield', qty: iwRolls, unit: 'rolls', why: `${valleys} ft of valleys${R.iw_eave_courses ? ` + ${R.iw_eave_courses} course${R.iw_eave_courses > 1 ? 's' : ''} along ${eaves} ft of eaves` : ''} ÷ ${R.iw_roll_lf} ft a roll` },
    { key: 'underlayment', label: 'Synthetic underlayment', qty: up(Math.max(0, sqW - iwSq) / R.underlay_sq_per_roll), unit: 'rolls', why: `${r2(Math.max(0, sqW - iwSq))} squares not under ice & water ÷ ${R.underlay_sq_per_roll} a roll` },
    ...(R.ridge_vent && ridgeOnly ? [{ key: 'ridge_vent', label: 'Ridge vent', qty: up(ridgeOnly / R.ridge_vent_piece_ft), unit: `${R.ridge_vent_piece_ft} ft pieces`, why: `${ridgeOnly} ft of ridge` }] : []),
    { key: 'pipe_boot', label: 'Pipe boots', qty: m.penetrations != null && m.penetrations !== '' ? n(m.penetrations) : R.pipe_boots_if_unknown, unit: 'each', why: m.penetrations != null && m.penetrations !== '' ? 'one per penetration on the report' : 'the report has no penetration count — check on the roof' },
    ...(step ? [{ key: 'step_flashing', label: 'Step flashing', qty: up(step / R.step_lf_per_bundle), unit: 'bundles', why: `${step} ft along walls ÷ ${R.step_lf_per_bundle} ft a bundle` }] : []),
    { key: 'coil_nails', label: 'Coil roofing nails', qty: up(sqW / R.nails_sq_per_box), unit: 'boxes', why: `1 box per ${R.nails_sq_per_box} squares` },
    { key: 'cap_nails', label: 'Cap nails (underlayment)', qty: up(sqW / R.cap_nails_sq_per_box), unit: 'boxes', why: `1 box per ${R.cap_nails_sq_per_box} squares` },
    { key: 'sealant', label: 'Roof sealant', qty: up(sqW / R.sealant_sq_per_tube), unit: 'tubes', why: `1 tube per ${R.sealant_sq_per_tube} squares` },
  ].filter(i => i.qty > 0).map(i => ({ ...i, unit_cost: n(P[i.key]), cost: r2(i.qty * n(P[i.key])) }));

  // ---- dumpster: about a yard per square per layer
  const yards = sq * layers * R.dumpster_yd_per_sq_layer;
  const sizes = [[20, P.dumpster_20], [30, P.dumpster_30], [40, P.dumpster_40]];
  let dumpsters = [];
  { let left = yards; while (left > 0) { const fit = sizes.find(([y]) => y >= left) || sizes[sizes.length - 1]; dumpsters.push(fit); left -= fit[0]; } }
  const dumpsterItem = { key: 'dumpster', label: dumpsters.length === 1 ? `${dumpsters[0][0]}-yard dumpster` : dumpsters.map(d => d[0] + '-yd').join(' + ') + ' dumpsters', qty: dumpsters.length, unit: 'each',
    why: `≈${Math.round(yards)} cubic yards: ${r2(sq)} squares × ${layers} layer${layers > 1 ? 's' : ''}`, unit_cost: null, cost: r2(dumpsters.reduce((s, d) => s + n(d[1]), 0)) };

  // ---- labor
  const labor = [
    { key: 'install', label: 'Install', qty: r2(sq), unit: 'squares', unit_cost: n(L.install_per_sq) },
    { key: 'tearoff', label: `Tear-off (${layers} layer${layers > 1 ? 's' : ''})`, qty: r2(sq * layers), unit: 'squares', unit_cost: n(L.tearoff_per_sq_layer) },
    ...(rise !== null && rise >= 10 ? [{ key: 'steep', label: `Steep charge (${rise}/12)`, qty: r2(sq), unit: 'squares', unit_cost: n(L.steep_10_per_sq) }]
      : rise !== null && rise >= 8 ? [{ key: 'steep', label: `Steep charge (${rise}/12)`, qty: r2(sq), unit: 'squares', unit_cost: n(L.steep_8_per_sq) }] : []),
    ...(stories >= 3 ? [{ key: 'height', label: `${stories}-story charge`, qty: r2(sq), unit: 'squares', unit_cost: n(L.story_3_per_sq) }]
      : stories >= 2 ? [{ key: 'height', label: '2-story charge', qty: r2(sq), unit: 'squares', unit_cost: n(L.story_2_per_sq) }] : []),
    ...(n(L.permit) ? [{ key: 'permit', label: 'Permit', qty: 1, unit: 'each', unit_cost: n(L.permit) }] : []),
  ].filter(x => x.unit_cost > 0).map(x => ({ ...x, cost: r2(x.qty * x.unit_cost) }));
  const laborCost = r2(labor.reduce((s, x) => s + x.cost, 0));
  const sharedCost = r2(shared.reduce((s, x) => s + x.cost, 0));

  // ---- the three tiers
  const margin = Math.min(90, Math.max(0, n(S.margin_pct))) / 100, tax = n(S.material_tax_pct) / 100, roundTo = Math.max(1, n(S.round_to) || 1);
  const tiers = S.tiers.map(t => {
    const bundles = up(sqW * (n(t.bundles_per_sq) || 3));
    const shingles = { key: 'shingles', label: t.product || 'Shingles', qty: bundles, unit: 'bundles', why: `${r2(sq)} squares + ${wastePct}% waste (${wasteFrom}) = ${sqW} squares × ${n(t.bundles_per_sq) || 3} bundles`, unit_cost: n(t.bundle_price), cost: r2(bundles * n(t.bundle_price)) };
    const materials = [shingles, ...shared];
    const matCost = r2(materials.reduce((s, x) => s + x.cost, 0));
    const matTax = r2(matCost * tax);
    const cost = r2(matCost + matTax + dumpsterItem.cost + laborCost);
    const raw = margin < 1 ? cost / (1 - margin) : cost;
    const price = Math.ceil(raw / roundTo) * roundTo;
    return { name: t.name, product: t.product, warranty: t.warranty || '', materials, material_cost: matCost, material_tax: matTax, dumpster_cost: dumpsterItem.cost, labor_cost: laborCost,
      cost, price, profit: r2(price - cost), per_square: r2(price / sq) };
  });
  return {
    inputs: { squares: r2(sq), waste_pct: wastePct, waste_from: wasteFrom, squares_with_waste: sqW, pitch: rise === null ? null : `${rise}/12`, layers, stories,
      eaves, rakes, valleys, ridges_hips: ridgesHips, ridges: ridgeOnly, hips, step_flashing: step },
    shared, dumpster: dumpsterItem, labor, tiers, margin_pct: n(S.margin_pct), warnings,
  };
}

// The words for a proposal option (what the homeowner reads)
function scopeText(tier, r) {
  const has = k => r.shared.some(i => i.key === k);
  const lines = [
    `Remove ${r.inputs.layers > 1 ? `all ${r.inputs.layers} layers of` : 'the'} existing roofing down to the deck and haul it away.`,
    'Inspect the decking; replace any rotten or damaged boards (see terms).',
    has('ice_water') ? `Ice & water shield ${r.inputs.valleys ? 'in all valleys' : ''}${r.inputs.valleys && has('ice_water') && r.inputs.eaves ? ' and ' : ''}${r.inputs.eaves ? 'along the eaves' : ''}.`.replace(/\s+\./, '.') : null,
    'Synthetic underlayment over the rest of the roof.',
    has('drip_edge') ? 'New drip edge on all eaves and rakes.' : null,
    'Starter strip at the eaves and rakes.',
    `${tier.product} — about ${r.inputs.squares} squares.`,
    'Matching hip and ridge cap shingles.',
    has('ridge_vent') ? 'Ridge vent for attic ventilation.' : null,
    has('pipe_boot') ? 'New pipe boots on every plumbing vent.' : null,
    has('step_flashing') ? 'New step flashing where the roof meets walls.' : null,
    'Magnetic nail sweep of the yard and driveway; full clean-up.',
    tier.warranty ? `Warranty: ${tier.warranty}.` : null,
  ].filter(Boolean);
  return lines.map(l => '• ' + l).join('\n');
}

module.exports = { DEFAULTS, withDefaults, calc, scopeText, pitchRise };
