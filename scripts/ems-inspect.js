#!/usr/bin/env node
// Reads an EMS export from CCC ONE (a folder or a .zip) and:
//   1. prints every table, its fields and each estimate line, so you can see exactly how CCC wrote it
//   2. writes src/ems-layout.json: CCC's exact field layouts (names, types, widths) for ENV, AD1, AD2, VEH, LIN and TTL —
//      src/ems.js then writes Dent Center's exports in that same shape. How each kind of line is coded (PDR, oversize,
//      R&I, replace, blend, sublet) is in src/ems.js, taken from a real CCC ONE export (RO F300, 11/24/2026).
//
//   node scripts/ems-inspect.js "C:\CCC\EMS export"        (or a .zip of that folder)
//   node scripts/ems-inspect.js export.zip --dry-run        (print only, don't write the layout)
//
// Best sample: a CCC estimate with PDR lines (with NOTE: PDR n quarter), an oversize dent line, an R&I, a Repl and a Blnd.

const fs = require('fs');
const path = require('path');
const { readDbf } = require('../src/dbf');
const { unzip } = require('../src/zip');
const { LAYOUT_FILE } = require('../src/ems');

const src = process.argv[2], dry = process.argv.includes('--dry-run');
if (!src) { console.error('Usage: node scripts/ems-inspect.js <CCC EMS export folder or .zip> [--dry-run]'); process.exit(1); }

let files;
if (fs.statSync(src).isDirectory()) files = fs.readdirSync(src).map(n => ({ name: n, data: fs.readFileSync(path.join(src, n)) }));
else files = unzip(fs.readFileSync(src));

const TABLES = ['ENV', 'AD1', 'AD2', 'VEH', 'LIN', 'TTL', 'STL', 'PFH', 'PFL', 'PFT', 'PFM', 'PFP', 'PFO', 'VEN'];
const found = {};
for (const f of files) {
  const ext = path.extname(f.name).slice(1).toUpperCase();
  if (TABLES.includes(ext) && f.data[0] !== undefined && [0x03, 0x83, 0x30, 0xF5, 0x8B].includes(f.data[0])) {
    if (found[ext]) console.warn(`More than one .${ext} file — using ${found[ext].file}`); else found[ext] = { file: f.name, ...readDbf(f.data) };
  }
}
if (!Object.keys(found).length) { console.error('No EMS tables (.ENV, .AD1, .VEH, .LIN …) found in ' + src); process.exit(1); }

for (const [t, x] of Object.entries(found)) {
  console.log(`\n== ${x.file}: ${x.fields.length} fields, ${x.records.length} record(s)`);
  console.log(x.fields.map(f => `${f.name} ${f.type}${f.len}${f.dec ? '.' + f.dec : ''}`).join(', '));
  if (t !== 'LIN') for (const r of x.records.slice(0, 1)) console.log(Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== '' && v !== false)));
}

// what CCC put on each kind of line
const lin = found.LIN?.records || [];
const text = r => `${r.LINE_DESC || ''} ${r.LINE_MEMO || ''} ${r.LINE_NOTE || ''}`;
const priceField = r => (Number(r.MISC_AMT) ? 'MISC_AMT' : Number(r.ACT_PRICE) || Number(r.DB_PRICE) ? 'ACT_PRICE' : Number(r.LBR_AMT) ? 'LBR_AMT' : null);
if (lin.length) {
  console.log('\n== Estimate lines');
  for (const r of lin) console.log([r.LINE_NO, r.LBR_OP || '-', r.MOD_LBR_TY || '-', (r.LINE_DESC || '').padEnd(40), r.PART_QTY ?? '', r.ACT_PRICE ?? '', r.MISC_AMT ?? '', r.MOD_LB_HRS ?? ''].join(' | '));
}
// how CCC coded each kind of line (for reference; src/ems.js writes lines the way CCC's own export does)
if (lin.length) {
  console.log('\n== Line codes in this export');
  const seen = new Set();
  for (const r of lin) { const k = [r.LBR_OP || '-', r.MOD_LBR_TY || '-', r.PART_TYPE || '-', priceField(r) || '-', r.MISC_SUBLT ? 'sublet' : ''].join(' '); if (!seen.has(k)) { seen.add(k); console.log(`  ${k.padEnd(28)} e.g. line ${r.LINE_NO} "${r.LINE_DESC}"`); } }
}
// the envelope's "who wrote this" values, copied so the files look like CCC's own export to CCC's importer
const codes = {};
const env = found.ENV?.records[0] || {};
for (const [k, f] of [['ems_ver', 'EMS_VER'], ['est_system', 'EST_SYSTEM'], ['sw_version', 'SW_VERSION'], ['db_version', 'DB_VERSION'], ['db_date', 'DB_DATE']]) if (env[f]) codes[k] = env[f];
// the shop's CCC profile (labor rates, taxes, paint materials, parts tax) and the vendor table: shop settings, no customer data
const profile = {};
for (const t of ['PFH', 'PFL', 'PFM', 'PFO', 'PFP', 'PFT', 'VEN']) if (found[t]) profile[t] = { fields: found[t].fields, rows: found[t].records };
// the subtotal rows CCC always writes, in its order (amounts are computed per estimate)
const stl = found.STL ? { fields: found.STL.fields, rows: found.STL.records.map(r => ({ TTL_TYPE: r.TTL_TYPE, TTL_TYPECD: r.TTL_TYPECD })) } : null;

const tables = Object.fromEntries(Object.entries(found).filter(([t]) => ['ENV', 'AD1', 'AD2', 'VEH', 'LIN', 'TTL'].includes(t)).map(([t, x]) => [t, x.fields]));
if (tables.LIN && !tables.LIN.some(f => f.type === 'M' || /MEMO|NOTE/.test(f.name))) console.log('\nNote: this LIN table has no notes field — line notes (dent counts) don\'t travel in EMS.');
const out = { from: `${path.basename(src)} (read ${new Date().toISOString().slice(0, 10)})`, tables, codes, profile, stl };
if (dry) console.log('\n(dry run — src/ems-layout.json not written)');
else { fs.writeFileSync(LAYOUT_FILE, JSON.stringify(out, null, 1)); console.log(`\nWrote ${path.relative(process.cwd(), LAYOUT_FILE)} — EMS exports now use CCC's layout.`); }
