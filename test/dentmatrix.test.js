// Dent matrix: the insurer on a job picks the matrix its count sheet is priced from
const test = require('node:test');
const assert = require('node:assert');
const { MATRICES, matrixFor } = require('../src/dentmatrix');
const { pricePanel, rowFor, PANEL_ROW, cleanChart } = require('../src/pricechart');

test('every matrix prices every count-sheet panel from a row it has', () => {
  for (const m of MATRICES) for (const p of Object.keys(PANEL_ROW)) assert.ok(m.chart.rows.find(r => r.key === rowFor(m.chart, p)), `${m.key} ${p}`);
});
test('every matrix survives the settings page round trip', () => {
  for (const m of MATRICES) assert.deepStrictEqual(cleanChart(JSON.parse(JSON.stringify(m.chart)), m.chart).rows, m.chart.rows);
});
test('the insurer picks the matrix; an admin mapping wins; unknown insurers get the shop chart', () => {
  assert.strictEqual(matrixFor('GEICO General Insurance').key, 'geico');
  assert.strictEqual(matrixFor('Progressive Casualty').key, 'progressive');
  assert.strictEqual(matrixFor('State Farm Mutual').key, 'state_farm');
  assert.strictEqual(matrixFor('Farmers Insurance Exchange').key, 'farmers');
  assert.strictEqual(matrixFor('Liberty Mutual'), null);
  assert.strictEqual(matrixFor('liberty mutual', { 'Liberty Mutual': 'dent_wizard' }).key, 'dent_wizard');
  assert.strictEqual(matrixFor('GEICO', { geico: 'shop' }), null);
  assert.strictEqual(matrixFor(''), null);
});
test('prices come off the sheet', () => {
  const get = k => MATRICES.find(m => m.key === k).chart;
  const p = (k, panel, x) => pricePanel(get(k), rowFor(get(k), panel), x);
  // GEICO prices left and right quarters differently at 31–50 half
  assert.strictEqual(p('geico', 'lt_quarter', { qty: 40, size: 'Half' }).base, 375);
  assert.strictEqual(p('geico', 'rt_quarter', { qty: 40, size: 'Half' }).base, 300);
  // GEICO double panel + aluminum = 30%
  assert.strictEqual(p('geico', 'hood', { qty: 3, size: 'Dime', flags: ['ALU', 'DBL'] }).panel, 97.5);
  // Allstate right-side doors at 51–75 quarter
  assert.strictEqual(p('allstate', 'rf_door', { qty: 60, size: 'Quarter' }).base, 750);
  assert.strictEqual(p('allstate', 'lf_door', { qty: 60, size: 'Quarter' }).base, 650);
  assert.ok(p('allstate', 'lf_door', { qty: 60, size: 'Dime' }).mce); // OM
  assert.strictEqual(p('progressive', 'roof', { qty: 350, size: 'Quarter' }).base, 2025);
  assert.strictEqual(p('farmers', 'hood', { qty: 40, size: 'Half' }).base, 515);
  assert.strictEqual(p('dent_wizard', 'lf_door', { qty: 10, size: 'Nickel' }).base, 125);
  assert.strictEqual(p('dentshark', 'roof', { qty: 180, size: 'Half' }).base, 1300);
  assert.strictEqual(p('dentsmart', 'rr_door', { qty: 40, size: 'Nickel' }).base, 375);
  assert.strictEqual(p('dentsmart', 'hood', { qty: 5, size: 'Dime', os: 2, dos: 1 }).total, 75 + 80 + 80);
});
