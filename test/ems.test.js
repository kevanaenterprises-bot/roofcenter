// node --test test/
const test = require('node:test');
const assert = require('node:assert');
const { writeDbf, readDbf } = require('../src/dbf');
const { zip, unzip } = require('../src/zip');
const { estimateFromSheet } = require('../src/estimate-writer');
const { buildEms, emsZip, PROVISIONAL, PROVISIONAL_CODES } = require('../src/ems');
const { DEFAULT_CHART } = require('../src/pricechart');
const { panelForLine, parseCount } = require('../src/countsheet');

// The PDR side of a real GEICO CCC estimate on a 2025 Hyundai Elantra, entered as a count sheet (customer details made up).
const job = { id: 41, job_no: '5801', first_name: 'Pat', last_name: 'Example', customer_phone: '602-555-0142', address: '100 W Test St', city: 'Phoenix', st: 'AZ', zip: '85001',
  claim_number: 'TEST-CLAIM-0001', policy_no: 'TESTPOLICY1', insurance: 'GEICO', deductible: '$1,000', dol: '2026-10-21', cust_vin: 'KMHLM4DG0SU000001',
  cust_year: 2025, cust_make: 'Hyundai', cust_model: 'Elantra', cust_color: 'Intense Blue', cust_plate: 'TEST123', estimate_by: 'Bryan Smith' };
const sheet = { id: 7, label: 'First count', header: { mileage: '16901', prod_date: '11/2024' }, panels: {
  rt_fender: { qty: 8, size: 'Quarter', os: 1, flags: ['BLEND'] },
  lt_fender: { qty: 12, size: 'Quarter', os: 1, flags: ['BLEND'], items: { Liner: 'R&I' } },
  r_rail: { qty: 18, size: 'Quarter', os: 6, flags: ['25%'] },
  l_rail: { qty: 31, size: 'Quarter', os: 1, flags: ['25%'] },
  rf_door: { qty: 7, size: 'Quarter', flags: [] },
  lf_door: { qty: 6, size: 'Quarter', flags: ['ALU'] },
  lt_quarter: { qty: 16, size: 'Quarter', os: 3, flags: [], items: { 'Rear lamp': 'R&I' } },
  hood: { qty: 0, items: { Hood: 'R&R' } },
} };

test('writes CCC-style PDR lines priced from the chart', () => {
  const e = estimateFromSheet({ job, sheet, chart: DEFAULT_CHART });
  const pdr = e.lines.filter(l => l.kind === 'pdr' && !l.oversize);
  const by = d => e.lines.find(l => l.description === d);
  assert.strictEqual(by('RT Fender PDR 8 QTR').amount, 175);   // fender 6–15 quarter on the chart = $175, same as GEICO's line
  assert.ok(by('LT Front Door PDR 6 QTR (ALU) +25%'), 'ALU door is +25% with (ALU)');
  assert.strictEqual(by('LT Front Door PDR 6 QTR (ALU) +25%').base, 175);
  // the shop's style: "Oversize  /  $50 per", qty 1, all of the panel's oversize dollars, in the PDR total
  const os = e.lines.filter(l => l.description === 'Oversize  /  $50 per');
  assert.strictEqual(os.length, 5);
  assert.strictEqual(os.find(l => l.panel === 'r_rail').amount, 300);
  assert.strictEqual(e.totals.misc, 0);
  // GEICO's style on request
  const g = estimateFromSheet({ job, sheet, chart: DEFAULT_CHART, shop: { oversize_style: 'insurer' } });
  assert.strictEqual(g.lines.find(l => l.description === 'OVERSIZE DENT PDR – RT Roof Rail').qty, 6);
  assert.strictEqual(g.totals.misc, 600);                      // GEICO's "Miscellaneous" total on the same car
  assert.ok(by('LT Liner') && by('LT Liner').operation === 'R&I');
  assert.ok(e.lines.some(l => l.operation === 'Replace' && l.description === 'Hood'));
  assert.ok(e.lines.some(l => l.operation === 'Blend' && l.description === 'RT Fender'));
  assert.strictEqual(e.admin.deductible, 1000);
  assert.strictEqual(e.vehicle.vin, 'KMHLM4DG0SU000001');
  assert.ok(e.lines.every(l => l.description.length <= 40));
  assert.strictEqual(pdr.length, 7);
  // every PDR line reads back onto the same panel and count (the count is in the description: EMS has no notes)
  for (const l of pdr) {
    assert.strictEqual(panelForLine(l.description), l.panel, l.description);
    assert.strictEqual(parseCount(l.description).min, sheet.panels[l.panel].qty, l.description);
  }
});

// How CCC ONE itself coded these lines in a real EMS export (RO F300, 11/24/2026) — codes and amounts only.
const CCC = {
  pdr_markup: { PART_TYPE: 'PAO', MOD_LBR_TY: 'LAB', LBR_OP: 'OP0', PART_QTY: 1, TAX_PART: false, DB_PRICE: 0, ACT_PRICE: 0, MISC_AMT: 843.75, PRT_DSMK_P: 25, PRT_DSMK_M: 168.75, WHO_PAYS: 'I' },
  oversize: { LINE_DESC: 'Oversize  /  $50 per', MOD_LBR_TY: 'LAB', LBR_OP: 'OP0', PART_QTY: 1, TAX_PART: false, DB_PRICE: 50, ACT_PRICE: 0, MISC_AMT: 800 },
  ri: { PART_TYPE: 'PAO', MOD_LBR_TY: 'LAB', LBR_OP: 'OP2', TAX_PART: true, MOD_LB_HRS: 1.4, LBR_AMT: 91 },
  blend: { PART_TYPE: 'PAO', MOD_LBR_TY: 'LAR', LBR_OP: 'OP15', TAX_PART: true, PAINT_STG: 2, MOD_LB_HRS: 1.2, LBR_AMT: 78 },
  heading: { LINE_REF: 0, TAX_PART: true, MISC_AMT: 0, PART_QTY: 0, LBR_OP: undefined },
};
test('lines are coded the way CCC codes them', () => {
  const { linRow } = require('../src/ems');
  const rates = { LAB: 65, LAR: 65 };
  const check = (row, want) => { for (const [k, v] of Object.entries(want)) assert.strictEqual(row[k], v, k); };
  check(linRow({ kind: 'pdr', description: 'RT Roof Rail +25%', amount: 843.75, base: 675, pct: 25 }, 28, rates), CCC.pdr_markup);
  check(linRow({ kind: 'pdr', oversize: 16, description: 'Oversize  /  $50 per', unit: 50, amount: 800 }, 10, rates), CCC.oversize);
  check(linRow({ kind: 'body', operation: 'R&I', description: 'R&I bumper cover', hours: 1.4 }, 2, rates), CCC.ri);
  check(linRow({ kind: 'refinish', operation: 'Blend', description: 'RT Fender', hours: 1.2 }, 12, rates), CCC.blend);
  check(linRow({ kind: 'section', description: 'HOOD' }, 6, rates), CCC.heading);
});

test('DBF round trip', () => {
  const fields = [{ name: 'A', type: 'C', len: 5 }, { name: 'N', type: 'N', len: 8, dec: 2 }, { name: 'D', type: 'D' }, { name: 'L', type: 'L' }];
  const buf = writeDbf(fields, [{ A: 'Hood', N: 12.5, D: '2026-11-24', L: true }, { A: 'toolongvalue', N: null }]);
  const { fields: f, records } = readDbf(buf);
  assert.deepStrictEqual(f.map(x => x.name), ['A', 'N', 'D', 'L']);
  assert.deepStrictEqual(records[0], { A: 'Hood', N: 12.5, D: '2026-11-24', L: true });
  assert.strictEqual(records[1].A, 'toolo');
  assert.strictEqual(records[1].N, null);
});

test('EMS file set matches CCC\'s layout and reads back', () => {
  const { loadLayout } = require('../src/ems');
  const { readMemo } = require('../src/dbf');
  const layout = loadLayout();
  assert.strictEqual(layout.provisional, false, 'src/ems-layout.json (from CCC) is loaded');
  const e = estimateFromSheet({ job, sheet, chart: DEFAULT_CHART });
  const out = emsZip(e);
  assert.match(out.id, /^[0-9a-f]{8}$/);
  const files = unzip(out.zip);
  const raw = t => files.find(f => f.name === `${out.id}.${t}`).data;
  const get = t => readDbf(raw(t));
  // the same 15 files CCC's own export has
  for (const t of ['env', 'ad1', 'ad2', 'veh', 'dbt', 'lin', 'ttl', 'stl', 'pfh', 'pfl', 'pfm', 'pfo', 'pfp', 'pft', 'ven']) assert.ok(files.some(f => f.name === `${out.id}.${t}`), t);
  assert.strictEqual(get('env').records[0].INCL_PROFL, true);
  const pas = get('stl').records.find(r => r.TTL_TYPECD === 'PAS');
  assert.strictEqual(pas.NT_AMT, e.lines.filter(l => l.kind === 'pdr').reduce((t, l) => t + l.amount, 0));
  for (const t of ['env', 'ad1', 'ad2', 'veh', 'lin', 'ttl'])
    assert.deepStrictEqual(get(t).fields.map(f => `${f.name}${f.type}${f.len}.${f.dec}`), layout.tables[t.toUpperCase()].map(f => `${f.name}${f.type}${f.len}.${f.dec}`), t);
  assert.strictEqual(raw('veh')[0], 0x8B);                    // dBase IV with memo, like CCC's VEH
  const lin = get('lin').records;
  assert.strictEqual(lin.length, e.lines.length);
  const rf = lin.find(r => r.LINE_DESC === 'RT Fender PDR 8 QTR');
  assert.strictEqual(rf.MISC_AMT, 175); assert.strictEqual(rf.LBR_OP, 'OP0'); assert.strictEqual(rf.PART_TYPE, 'PAO');
  const os = lin.filter(r => r.LINE_DESC === 'Oversize  /  $50 per');
  assert.ok(os.some(r => r.PART_QTY === 1 && r.MISC_AMT === 300 && r.DB_PRICE === 50));
  const ad1 = get('ad1').records[0];
  assert.strictEqual(ad1.INS_CO_ID, 'GE'); assert.strictEqual(ad1.CLM_NO, 'TEST-CLAIM-0001'); assert.strictEqual(ad1.OWNR_LN, 'Example'); assert.strictEqual(ad1.DED_AMT, 1000); assert.strictEqual(ad1.LOSS_DATE, '2026-10-21');
  const ad2 = get('ad2').records[0];
  assert.strictEqual(ad2.RF_CO_NM, 'THE DENT CENTER'); assert.strictEqual(ad2.RF_TAX_ID, '80-0276747'); assert.strictEqual(ad2.EST_CT_LN, 'Smith');
  const veh = get('veh').records[0];
  assert.strictEqual(veh.V_VIN, 'KMHLM4DG0SU000001'); assert.strictEqual(veh.V_MODEL_YR, '25'); assert.strictEqual(veh.V_MAKECODE, 'HYUN'); assert.strictEqual(veh.V_PROD_DT, '1124');
  assert.strictEqual(readMemo(raw('dbt'), veh.DMG_MEMO), 'Hail');
  assert.strictEqual(get('ttl').records[0].G_TTL_AMT, e.totals.grand);
});

test('zip round trip', () => {
  const z = zip([{ name: 'a.txt', data: Buffer.from('hello') }, { name: 'b.bin', data: Buffer.from([0, 1, 2, 255]) }]);
  const f = unzip(z);
  assert.strictEqual(f[0].data.toString(), 'hello'); assert.deepStrictEqual([...f[1].data], [0, 1, 2, 255]);
});
