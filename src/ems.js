// Writes an estimate (from estimate-writer.js) as a CIECA EMS 2.01 file set — the format CCC ONE imports from disk
// (desktop: Configure → Machine Settings → File Import → CIECA/EMS Files; cccone.com: the same folder, picked up by the
// CCC ONE Data Transfer app on a Windows PC). In CCC: Estimate → Find EMS Estimate and Update merges it into the workfile.
//
// An EMS estimate is a set of dBase tables sharing one 8-character file id:
//   <id>.ENV envelope · .AD1 / .AD2 admin (insurer, claim, owner, estimator, repair facility) · .VEH vehicle (+ .DBT,
//   its memo file) · .LIN lines · .TTL totals
//
// FIELD LAYOUTS come from src/ems-layout.json, read from a real CCC ONE export (scripts/ems-inspect.js). If that file is
// missing, a standard EMS 2.01 layout is used and the export is marked provisional.
//
// LINE CODING is CCC's own, from the same export (RO F300):
//   heading      LINE_REF 0, everything else zero
//   PDR          PART_TYPE PAO, LAB, LBR_OP OP0, qty 1, price in MISC_AMT (untaxed); an add-on as PRT_DSMK_P (25) and
//                PRT_DSMK_M (the markup $), MISC_AMT already including it
//   oversize     "Oversize  /  $50 per", LAB, OP0, qty 1, DB_PRICE = $ per dent, MISC_AMT = all of them (untaxed)
//   R&I          PAO, LAB, OP2, hours in MOD_LB_HRS          replace  PAN, LAB, OP11, part price in DB/ACT_PRICE
//   blend        PAO, LAR, OP15, PAINT_STG 2                 sublet   LAB, OP16, MISC_AMT, MISC_SUBLT + MISC_TAX
//   scans        LAM, OP9 (repair)
// EMS has no line-notes field (CCC's export drops "Note: PDR 16 quarter"), so the dent count goes in the description.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeTable } = require('./dbf');
const { zip } = require('./zip');

const C = (name, len) => ({ name, type: 'C', len });
const N = (name, len, dec = 0) => ({ name, type: 'N', len, dec });
const D = name => ({ name, type: 'D', len: 8 });
const L = name => ({ name, type: 'L', len: 1 });
const party = p => [C(`${p}_LN`, 35), C(`${p}_FN`, 35), C(`${p}_TITLE`, 2), C(`${p}_CO_NM`, 35), C(`${p}_ADDR1`, 40), C(`${p}_ADDR2`, 40),
  C(`${p}_CITY`, 30), C(`${p}_ST`, 2), C(`${p}_ZIP`, 11), C(`${p}_CTRY`, 3), C(`${p}_PH1`, 10), C(`${p}_PH1X`, 8), C(`${p}_PH2`, 10), C(`${p}_PH2X`, 8),
  C(`${p}_FAX`, 10), C(`${p}_FAXX`, 8), C(`${p}_EA`, 80)];

// Fallback only (standard EMS 2.01); src/ems-layout.json from CCC's export is what's used.
const PROVISIONAL = {
  ENV: [C('EST_SYSTEM', 1), C('SW_VERSION', 10), C('DB_VERSION', 12), D('DB_DATE'), C('UNQFILE_ID', 8), C('RO_ID', 8), C('ESTFILE_ID', 38), C('SUPP_NO', 3),
    C('EST_CTRY', 3), C('TOP_SECRET', 80), C('H_TRANS_ID', 9), C('H_CTRL_NO', 9), C('TRANS_TYPE', 1), L('STATUS'), D('CREATE_DT'), C('CREATE_TM', 6),
    D('TRANSMT_DT'), C('TRANSMT_TM', 6), L('INCL_ADMIN'), L('INCL_VEH'), L('INCL_EST'), L('INCL_PROFL'), L('INCL_TOTAL'), L('INCL_VENDR'), C('EMS_VER', 5)],
  AD1: [C('INS_CO_ID', 5), C('INS_CO_NM', 35), C('INS_CT_LN', 35), C('INS_CT_FN', 35), C('INS_CT_PH', 10), C('INS_EA', 80), C('POLICY_NO', 30), N('DED_AMT', 9, 2),
    C('DED_STATUS', 2), C('ASGN_NO', 25), C('ASGN_TYPE', 1), C('CLM_NO', 30), C('CLM_CTRY', 3), D('LOSS_DATE'), C('LOSS_CAT', 1), C('LOSS_TYPE', 7), C('LOSS_DESC', 38),
    C('CUST_PR', 1), ...party('INSD'), ...party('OWNR')],
  AD2: [C('EST_CO_NM', 35), C('EST_CT_LN', 35), C('EST_CT_FN', 35), C('EST_EA', 80), C('EST_FILENO', 25), C('RF_CO_NM', 35), C('RF_ADDR1', 40), C('RF_CITY', 30),
    C('RF_ST', 2), C('RF_ZIP', 11), C('RF_CTRY', 3), C('RF_PH1', 10), C('RF_EA', 80), C('RF_TAX_ID', 30), C('RF_ESTIMTR', 35)],
  VEH: [C('IMPACT_1', 2), C('IMPACT_2', 30), { name: 'DMG_MEMO', type: 'M', len: 10 }, C('DB_V_CODE', 7), C('PLATE_NO', 10), C('PLATE_ST', 2), C('V_VIN', 25),
    C('V_COND', 2), C('V_PROD_DT', 4), C('V_MODEL_YR', 2), C('V_MAKECODE', 12), C('V_MAKEDESC', 20), C('V_MODEL', 50), C('V_TYPE', 2), C('V_BSTYLE', 20),
    C('V_TRIMCODE', 20), C('V_MILEAGE', 6), C('V_COLOR', 20), N('V_TONE', 1), N('V_STAGE', 1)],
  LIN: [N('LINE_NO', 3), C('LINE_IND', 3), N('LINE_REF', 3), C('TRAN_CODE', 1), C('DB_REF', 7), N('UNQ_SEQ', 4), C('WHO_PAYS', 2), C('LINE_DESC', 40),
    C('PART_TYPE', 4), L('PART_DES_J'), L('GLASS_FLAG'), C('OEM_PARTNO', 25), L('PRICE_INC'), L('ALT_PART_I'), L('TAX_PART'), N('DB_PRICE', 9, 2),
    N('ACT_PRICE', 9, 2), L('PRICE_J'), L('CERT_PART'), N('PART_QTY', 2), C('ALT_CO_ID', 20), C('ALT_PARTNO', 25), L('ALT_OVERRD'), C('ALT_PARTM', 45),
    N('PRT_DSMK_P', 7, 2), N('PRT_DSMK_M', 9, 2), C('MOD_LBR_TY', 4), N('DB_HRS', 5, 1), N('MOD_LB_HRS', 5, 1), L('LBR_INC'), C('LBR_OP', 4), L('LBR_HRS_J'),
    L('LBR_TYP_J'), L('LBR_OP_J'), N('PAINT_STG', 1), N('PAINT_TONE', 1), L('LBR_TAX'), N('LBR_AMT', 9, 2), N('MISC_AMT', 9, 2), L('MISC_SUBLT'), L('MISC_TAX'),
    C('BETT_TYPE', 4), N('BETT_PCTG', 8, 4), N('BETT_AMT', 9, 2), L('BETT_TAX')],
  TTL: [N('G_TTL_AMT', 10, 2), N('G_BETT_AMT', 10, 2), N('G_RPD_AMT', 10, 2), N('G_DED_AMT', 10, 2), N('G_CUST_AMT', 10, 2), N('G_AA_AMT', 10, 2),
    N('N_TTL_AMT', 10, 2), N('PREV_NET', 10, 2), N('SUPP_AMT', 10, 2), N('N_SUPP_ANT', 10, 2), N('G_UPD_AMT', 10, 2), N('G_TTL_DISC', 10, 2), N('G_TAX', 10, 2), N('GST_AMT', 10, 2)],
};
// EST_SYSTEM: CCC ONE's estimate screen only knows other vendors' codes and crashes on "O" ("Case for enumeration value
// (String.O) not defined", EmsVendorUtility.GetDescription), and the Data Transfer app skips "C" (CCC itself). Blank, then.
const DEFAULT_CODES = { est_system: '', sw_version: 'DentCenter', ems_ver: '2.01' };

const LAYOUT_FILE = path.join(__dirname, 'ems-layout.json');
function loadLayout() {
  try {
    const j = JSON.parse(fs.readFileSync(LAYOUT_FILE, 'utf8'));
    // who wrote the file stays Dent Center (not CCC's "C"): CCC skips EMS that says it came from CCC itself
    // ("Skipping import … due to import rules"), so only the EMS and database versions are taken from CCC's export
    const { est_system, sw_version, ...fromCcc } = j.codes || {};
    return { tables: { ...PROVISIONAL, ...j.tables }, codes: { ...DEFAULT_CODES, ...fromCcc }, profile: j.profile || null, stl: j.stl || null, from: j.from || 'CCC export', provisional: false };
  } catch { return { tables: PROVISIONAL, codes: DEFAULT_CODES, profile: null, stl: null, from: null, provisional: true }; }
}

let MAKES = {};
try { MAKES = require('./cccpdf').MAKES || {}; } catch { /* make codes are optional */ }
const makeCode = make => { const m = String(make || '').trim().toLowerCase(); if (!m) return null; const hit = Object.entries(MAKES).find(([, name]) => name.toLowerCase() === m); return hit ? hit[0] : m.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); };
// CCC's insurance company codes (Settings → Insurance Companies). CCC's own export fills INS_CO_ID, and the Data Transfer
// app skips EMS it can't tie to an insurer. shop_info.insurer_codes adds or overrides any of these.
const INSURER_CODES = {
  'ACCC INSURANCE COMPANY': 'DX', 'ACUITY': 'HE', 'ALLSTATE': 'AL', 'AMERICAN ACCESS CASUALTY COMPANY': 'AACX', 'AMERICAN FAMILY': 'AF', 'AMICA': 'AM',
  'AUTO CLUB': 'ATCE', 'AAA': 'ATCE', 'BRISTOL WEST': '8E', 'ELEPHANT': 'ELEP', 'ENCOMPASS': 'CN', 'ESURANCE': '0W', 'FARMERS': 'FA', 'FARMERS INSURANCE': 'ME',
  'FARM BUREAU': null, 'FRED LOYA': '83', 'GEICO': 'GE', 'INFINITY': 'AQ', 'KEMPER': 'KM', 'LIBERTY MUTUAL': 'LM', 'NATIONAL GENERAL': 'NG', 'NATIONWIDE': 'NA',
  'ROOT': 'ROIC', 'STATE AUTO': 'ST', 'STATE FARM': 'SF', 'TESLA': 'TESI', 'HANOVER': 'HN', 'HARTFORD': 'HA', 'HORACE MANN': 'HM', 'TRAVELERS': 'AE', 'USAA': 'US',
};
function insurerCode(name, extra = {}) {
  const n = String(name || '').toUpperCase().replace(/\b(THE|INSURANCE|INS|COMPANY|COMPANIES|CO|GROUP|MUTUAL)\b/g, ' ').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  const all = { ...INSURER_CODES, ...extra };
  for (const [k, v] of Object.entries(all)) if (String(name).toUpperCase().trim() === k) return v;
  let best = null;
  for (const [k, v] of Object.entries(all)) { const kk = k.replace(/\b(THE|INSURANCE|COMPANY|COMPANIES|GROUP|MUTUAL)\b/g, ' ').replace(/\s+/g, ' ').trim(); if (v && (n === kk || n.startsWith(kk + ' ') || kk.startsWith(n + ' '))) { if (!best || kk.length > best[0].length) best = [kk, v]; } }
  return best ? best[1] : null;
}
const digits = s => String(s || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').slice(0, 10) || null;
const up = s => (s == null || s === '' ? null : String(s).toUpperCase());
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
// 8 lowercase hex characters, like CCC's own file ids ("66af741a")
const fileId = () => crypto.randomBytes(4).toString('hex');

// every numeric LIN field CCC fills with 0 rather than leaving blank
const LIN_ZERO = ['LINE_REF', 'DB_PRICE', 'ACT_PRICE', 'PART_QTY', 'PRT_DSMK_P', 'PRT_DSMK_M', 'DB_HRS', 'MOD_LB_HRS', 'PAINT_STG', 'PAINT_TONE', 'LBR_AMT', 'MISC_AMT', 'BETT_PCTG', 'BETT_AMT'];

function linRow(l, n, rates) {
  const r = { LINE_NO: n, LINE_IND: 'E01', TRAN_CODE: '1', UNQ_SEQ: n, WHO_PAYS: 'I', LINE_DESC: String(l.description || '').slice(0, 40) };
  for (const k of LIN_ZERO) r[k] = 0;
  r.ALT_PART_I = true; // CCC sets this on every line
  if (l.kind === 'section' || l.kind === 'note') { r.TAX_PART = true; return r; }
  r.LINE_REF = n;
  r.PART_DES_J = true; // manual line: description entered by hand
  const hrs = Number(l.hours) || 0;
  if (l.kind === 'pdr' && !l.oversize) {
    Object.assign(r, { PART_TYPE: 'PAO', MOD_LBR_TY: 'LAB', LBR_OP: 'OP0', PART_QTY: 1, TAX_PART: false, MISC_AMT: r2(l.amount) });
    if (l.pct && l.base) { r.PRT_DSMK_P = l.pct; r.PRT_DSMK_M = r2(l.amount - l.base); }
  } else if (l.oversize || l.kind === 'misc') {
    Object.assign(r, { MOD_LBR_TY: 'LAB', LBR_OP: 'OP0', PART_QTY: 1, TAX_PART: false, DB_PRICE: r2(l.unit || 0), MISC_AMT: r2(l.amount) });
  } else if (l.operation === 'R&I') {
    Object.assign(r, { PART_TYPE: 'PAO', MOD_LBR_TY: 'LAB', LBR_OP: 'OP2', TAX_PART: true, MOD_LB_HRS: hrs, LBR_HRS_J: hrs > 0, LBR_AMT: r2(hrs * (rates.LAB || 0)) });
  } else if (l.operation === 'Replace') {
    Object.assign(r, { PART_TYPE: 'PAN', MOD_LBR_TY: 'LAB', LBR_OP: 'OP11', TAX_PART: true, PART_QTY: 1, DB_PRICE: r2(l.part_price), ACT_PRICE: r2(l.part_price), MOD_LB_HRS: hrs, LBR_AMT: r2(hrs * (rates.LAB || 0)) });
  } else if (l.operation === 'Blend') {
    Object.assign(r, { PART_TYPE: 'PAO', MOD_LBR_TY: 'LAR', LBR_OP: 'OP15', TAX_PART: true, PAINT_STG: 2, PAINT_TONE: 1, MOD_LB_HRS: hrs, LBR_HRS_J: hrs > 0, LBR_AMT: r2(hrs * (rates.LAR || 0)) });
  } else if (l.operation === 'Sublet') {
    Object.assign(r, { MOD_LBR_TY: 'LAB', LBR_OP: 'OP16', TAX_PART: true, PART_QTY: 1, DB_PRICE: r2(l.amount), MISC_AMT: r2(l.amount), MISC_SUBLT: true, MISC_TAX: true });
  } else if (l.operation === 'Scan') {
    Object.assign(r, { MOD_LBR_TY: 'LAM', LBR_OP: 'OP9', TAX_PART: true, MOD_LB_HRS: hrs, LBR_AMT: r2(hrs * (rates.LAM || 0)) });
  } else {
    Object.assign(r, { MOD_LBR_TY: 'LAB', LBR_OP: 'OP2', TAX_PART: true, MOD_LB_HRS: hrs });
  }
  return r;
}

function records(est, codes, id, layout = {}) {
  const a = est.admin, o = a.owner || {}, v = est.vehicle || {}, e = a.estimator || {}, adj = a.adjuster || {}, shop = est.shop || {};
  const now = new Date(), d = now.toISOString().slice(0, 10), t = now.toTimeString().slice(0, 8).replace(/:/g, '');
  const withProfile = !!layout.profile;
  const ENV = [{ EST_SYSTEM: codes.est_system, SW_VERSION: codes.sw_version, DB_VERSION: codes.db_version, DB_DATE: codes.db_date, UNQFILE_ID: id, RO_ID: String(a.ro_number || '').slice(0, 8), ESTFILE_ID: id,
    SUPP_NO: 'E01', EST_CTRY: 'USA', TOP_SECRET: crypto.randomUUID(), TRANS_TYPE: 'E', STATUS: false, CREATE_DT: d, CREATE_TM: t,
    INCL_ADMIN: true, INCL_VEH: true, INCL_EST: true, INCL_PROFL: withProfile, INCL_TOTAL: true, INCL_VENDR: withProfile, EMS_VER: codes.ems_ver }];
  ENV[0].TOP_SECRET = ENV[0].TOP_SECRET.slice(0, -8) + id; // CCC's ends in the file id
  const owner = p => ({ [`${p}_LN`]: o.last, [`${p}_FN`]: o.first, [`${p}_ADDR1`]: o.address, [`${p}_CITY`]: o.city, [`${p}_ST`]: up(o.st), [`${p}_ZIP`]: o.zip,
    [`${p}_CTRY`]: o.address || o.city ? 'USA' : null, [`${p}_PH1`]: digits(o.phone), [`${p}_EA`]: o.email });
  const AD1 = [{ INS_CO_ID: insurerCode(a.insurer, shop.insurer_codes), INS_CO_NM: up(a.insurer), INS_CT_LN: adj.last, INS_CT_FN: adj.first, INS_CT_PH: digits(adj.phone), INS_EA: adj.email, POLICY_NO: a.policy_no,
    DED_AMT: a.deductible ?? 0, DED_STATUS: 'Y', ASGN_NO: '0', ASGN_TYPE: 'O', CLM_NO: a.claim_number, CLM_CTRY: 'USA',
    LOSS_DATE: a.dol, LOSS_CAT: 'C', LOSS_TYPE: 'HAIL', LOSS_DESC: 'Hail', CUST_PR: 'I', ...owner('INSD'), ...owner('OWNR') }];
  const place = p => ({ [`${p}_ADDR1`]: shop.address, [`${p}_CITY`]: shop.city, [`${p}_ST`]: up(shop.st), [`${p}_ZIP`]: shop.zip, [`${p}_CTRY`]: 'USA', [`${p}_PH1`]: digits(shop.phone) });
  const AD2 = [{ EST_CT_LN: e.last, EST_CT_FN: e.first, EST_EA: shop.email, EST_FILENO: a.ro_number, RF_CO_NM: up(shop.name), ...place('RF'), RF_EA: shop.email,
    RF_TAX_ID: shop.tax_id, RF_ESTIMTR: e.last, LOC_NM: up(shop.name), ...place('LOC'), LOC_PH: digits(shop.phone),
    INSP_CODE: 'F', INSP_DESC: 'Field', ...place('INSP') }];
  const yr = String(v.year || '');
  const VEH = [{ IMPACT_1: '27', DMG_MEMO: 'Hail', PLATE_NO: up(v.plate), PLATE_ST: up(v.plate_st), V_VIN: v.vin, V_MODEL_YR: yr.slice(-2), V_MAKECODE: makeCode(v.make),
    V_MAKEDESC: up(v.make), V_MODEL: v.model, V_TRIMCODE: up(v.trim), V_COLOR: v.color, V_MILEAGE: v.mileage ? String(v.mileage) : null, V_TONE: 1, V_STAGE: 2,
    V_PROD_DT: (() => { const m = String(v.prod_date || '').match(/(\d{1,2})\/(?:\d{2})?(\d{2})$/); return m ? m[1].padStart(2, '0') + m[2] : null; })() }];
  // labor rates: the shop's CCC profile when we have it, otherwise the price chart's
  const rates = { ...(est.rates || {}) };
  for (const r of layout.profile?.PFL?.rows || []) if (r.LBR_RATE) rates[r.LBR_TYPE] = r.LBR_RATE;
  const LIN = est.lines.map((l, i) => linRow(l, i + 1, rates));
  const taxRate = Number(layout.profile?.PFH?.rows?.[0]?.TAX_PRETHR) || 0;
  const STL = layout.stl ? subtotals(layout.stl.rows, LIN, taxRate) : null;
  const tax = STL ? r2(STL.filter(r => r.TTL_TYPE === 'PA' && r.TTL_TYPECD !== 'PAT' || r.TTL_TYPECD === 'MAT').reduce((t, r) => t + (r.TAX_AMT || 0), 0)) : 0;
  const net = r2(LIN.reduce((t, r) => t + (r.MISC_AMT || 0) + (r.ACT_PRICE || 0) * (r.PART_QTY || 1) * (r.MISC_AMT ? 0 : 1) + (r.LBR_AMT || 0), 0));
  const grand = r2(net + tax), ded = est.totals.deductible ?? 0;
  const TTL = [{ G_TTL_AMT: grand, G_BETT_AMT: 0, G_RPD_AMT: 0, G_DED_AMT: ded, G_CUST_AMT: ded, G_AA_AMT: 0, N_TTL_AMT: r2(Math.max(0, grand - ded)),
    PREV_NET: 0, SUPP_AMT: 0, N_SUPP_ANT: 0, G_UPD_AMT: 0, G_TTL_DISC: 0, G_TAX: tax, GST_AMT: 0 }];
  const out = { ENV, AD1, AD2, VEH, LIN, TTL };
  if (STL) out.STL = STL;
  return out;
}

// The subtotal table CCC writes with every estimate (same rows, same order), computed from our lines: labor hours and $ by
// labor type (LA*), parts by part type (PA*: taxed in T_AMT, untaxed PDR in NT_AMT with its markup in NT_MKUP — CCC
// files PDR under PAS), and zero rows for materials and other charges.
function subtotals(skeleton, lin, taxRate) {
  const row = (t, cd) => skeleton.find(r => r.TTL_TYPE === t && r.TTL_TYPECD === cd);
  const rows = skeleton.map(r => ({ ...r }));
  const at = (t, cd) => rows[skeleton.indexOf(row(t, cd))];
  const add = (r, k, v) => { if (r) r[k] = r2((r[k] || 0) + v); };
  for (const l of lin) {
    if (!l.LINE_REF) continue;
    if (l.MOD_LB_HRS) { for (const cd of [l.MOD_LBR_TY, 'LAT']) { const r = at('LA', cd); add(r, 'NT_HRS', l.MOD_LB_HRS); add(r, 'NT_AMT', l.LBR_AMT || 0); } }
    if (l.MISC_AMT && !l.MISC_SUBLT) { for (const cd of ['PAS', 'PAT']) { const r = at('PA', cd); add(r, 'NT_AMT', l.MISC_AMT); add(r, 'NT_MKUP', l.PRT_DSMK_M || 0); } }
    else if (l.MISC_AMT && l.MISC_SUBLT) { for (const cd of ['PAS', 'PAT']) add(at('PA', cd), 'T_AMT', l.MISC_AMT); }
    else if (l.ACT_PRICE) { const v = l.ACT_PRICE * (l.PART_QTY || 1); for (const cd of [l.PART_TYPE || 'PAO', 'PAT']) add(at('PA', cd), 'T_AMT', v); }
  }
  for (const r of rows) {
    if (r.TTL_TYPE === 'PA' && r.T_AMT) { r.TAX_AMT = r2(r.T_AMT * taxRate / 100); r.TTL_TYPAMT = r.TAX_AMT; }
    if (r.TTL_TYPE === 'LA') { r.TTL_HRS = r2((r.T_HRS || 0) + (r.NT_HRS || 0)); }
    r.TTL_AMT = r2((r.T_AMT || 0) + (r.NT_AMT || 0));
  }
  return rows;
}

// → { id, files: [{ name, data }], provisional, from }
function buildEms(est, layout = loadLayout()) {
  const id = fileId(), recs = records(est, layout.codes, id, layout), files = [];
  const put = (t, fields, rows) => {
    const { dbf, dbt } = writeTable(fields.map(f => ({ ...f })), rows, id);
    files.push({ name: `${id}.${t.toLowerCase()}`, data: dbf });
    if (dbt) files.push({ name: `${id}.dbt`, data: dbt });
  };
  for (const [t, rows] of Object.entries(recs)) put(t, t === 'STL' ? layout.stl.fields : layout.tables[t], rows);
  // the shop's CCC profile and vendor tables, as CCC includes them
  for (const [t, p] of Object.entries(layout.profile || {})) put(t, p.fields, p.rows);
  return { id, files, provisional: layout.provisional, from: layout.from };
}
function emsZip(est, layout) {
  const out = buildEms(est, layout);
  const readme = [`EMS estimate ${out.id} from Dent Center`, '', 'Unzip these files into the CCC ONE EMS import folder', '(CCC ONE desktop: Configure → Machine Settings → File Import → CIECA/EMS Files).',
    'Then in the workfile: Estimate → Find EMS Estimate and Update.', '', out.provisional ? 'NOTE: written with the standard EMS layout (no CCC sample export loaded). Check every line after importing.' : `Layout: ${out.from}`,
    '', ...est.warnings.map(w => '- ' + w)].join('\r\n');
  return { ...out, zip: zip([...out.files, { name: 'README.txt', data: Buffer.from(readme, 'utf8') }]) };
}

module.exports = { buildEms, emsZip, loadLayout, linRow, insurerCode, PROVISIONAL, LAYOUT_FILE };
