// Dent count sheets — the shop's paper hail count sheet, filled in on a phone or computer and kept with the job.
// The heading fills itself in from the job (claim #, customer, carrier, vehicle, VIN, plate…). Each panel has a dent
// count, size and oversize count, the ALU / DBL / 25% / BLEND / P2P boxes, its R&I / R&R items and U.P.D. (unrelated
// prior damage). A job can have more than one sheet (e.g. the first count and a recount for a supplement).
// The sheet is compared with the CCC estimate's PDR lines so a panel counted differently stands out.
//
// Techs see and save only the vehicle part of the heading: no customer phone, email or carrier (same as the tech app).

// ---- the sheet's layout, in the order of the paper form ----
const FRONT_DOOR = ['Belt mldg', 'Upper mldg', 'Applique', 'Bodyside mldg', 'Mirror assy', 'Mirror glass', 'Door / skin', 'Door trim', 'Handle'];
const REAR_DOOR = ['Belt mldg', 'Upper mldg', 'Applique', 'Bodyside mldg', 'Door / skin', 'Door trim', 'Handle'];
const QUARTER = ['Rear lamp', 'Glass', 'Qtr glass mldg', 'Fuel door'];
const PANELS = [
  { key: 'lt_fender', label: 'LT Fender', col: 'left', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: ['Front lamp', 'Liner'] },
  { key: 'lf_door', label: 'LF Door', col: 'left', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: FRONT_DOOR },
  { key: 'lr_door', label: 'LR Door', col: 'left', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: REAR_DOOR },
  { key: 'lt_quarter', label: 'LT Quarter', col: 'left', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: QUARTER },
  { key: 'hood', label: 'Hood', col: 'center', flags: ['P2P', 'ALU', 'DBL', '25%'], items: ['Hood', 'Insulator', 'Labels', 'Emblem', 'Front bumper', 'Cowl'] },
  { key: 'windshield', label: 'Windshield', col: 'center', noCount: true, flags: [], items: ['Windshield'], rockChip: true },
  { key: 'l_rail', label: 'L Rail', col: 'center', flags: ['BLEND', '25%', 'DBL'], items: [] },
  { key: 'roof', label: 'Roof', col: 'center', flags: ['ALU', 'DBL', 'OSR', '25%', 'BLEND', 'P2P'], sunroof: true,
    items: ['Headliner', 'Sunroof frame', 'Antenna', 'Luggage rack', 'High mount lamp', 'Back glass', 'LT roof mldg', 'RT roof mldg', 'Cowl LT / RT'] },
  { key: 'r_rail', label: 'R Rail', col: 'center', flags: ['BLEND', '25%', 'DBL'], items: [] },
  { key: 'lt_cab', label: 'LT Cab', col: 'center', flags: ['BLEND', '25%', 'DBL'], items: [] },
  { key: 'rt_cab', label: 'RT Cab', col: 'center', flags: ['BLEND', '25%', 'DBL'], items: [] },
  { key: 'deck', label: 'Deck lid / Lift gate / Tail gate', col: 'center', flags: ['P2P', 'ALU', 'DBL', '25%'], items: ['Deck lid', 'Trim', 'Spoiler', 'Emblems', 'Bumper cover'] },
  { key: 'rt_fender', label: 'RT Fender', col: 'right', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: ['Front lamp', 'Liner'] },
  { key: 'rf_door', label: 'RT Door', col: 'right', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: FRONT_DOOR },
  { key: 'rr_door', label: 'RR Door', col: 'right', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: REAR_DOOR },
  { key: 'rt_quarter', label: 'RT Quarter', col: 'right', flags: ['BLEND', 'ALU', 'DBL', '25%'], items: QUARTER },
];
const SIZES = ['Nickel', 'Dime', 'Quarter', 'Half', 'Oversize'];
const HEADER = ['date', 'claim', 'customer', 'carrier', 'estimator', 'email', 'phone', 'year', 'make', 'model', 'trim', 'color', 'vin', 'prod_date', 'mileage', 'plate'];
const PRIVATE = new Set(['claim', 'carrier', 'email', 'phone']); // not shown to techs
const ITEM_VALUES = ['', 'R&I', 'R&R', 'PDR'];

// the chart's "add for R&I" column, as the sheet's items
const SUGGEST = { hood: ['Hood', 'Insulator'], roof: ['Headliner', 'Sunroof frame', 'Luggage rack'], deck: ['Trim'], lt_quarter: ['Rear lamp'], rt_quarter: ['Rear lamp'],
  lf_door: ['Door trim'], rf_door: ['Door trim'], lr_door: ['Door trim'], rr_door: ['Door trim'], lt_fender: ['Front lamp'], rt_fender: ['Front lamp'] };
for (const p of PANELS) p.suggest = SUGGEST[p.key] || [];
const { DEFAULT_CHART, PANEL_ROW, pricePanel, priceEstimateLine, cleanChart, rowFor } = require('./pricechart');
const { MATRICES, byKey: matrixByKey, matrixFor } = require('./dentmatrix');
const byKey = Object.fromEntries(PANELS.map(p => [p.key, p]));
const validYear = v => { const s = String(v ?? '').trim(); return /^(19|20)\d{2}$/.test(s) && Number(s) <= new Date().getFullYear() + 2 ? Number(s) : null; };
const clip = (v, n = 120) => String(v ?? '').trim().slice(0, n);
const int = v => { const n = parseInt(String(v ?? '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? Math.min(n, 9999) : null; };

function cleanPanels(input) {
  const out = {};
  for (const p of PANELS) {
    const x = (input || {})[p.key] || {};
    const o = {};
    if (!p.noCount) {
      o.qty = int(x.qty); o.os = int(x.os); o.dos = int(x.dos);
      o.size = SIZES.includes(x.size) ? x.size : clip(x.size, 30) || null;
    }
    o.flags = (Array.isArray(x.flags) ? x.flags : []).filter(f => p.flags.includes(f));
    o.items = {};
    for (const it of p.items) { const v = x.items?.[it]; if (ITEM_VALUES.includes(v) && v) o.items[it] = v === 'PDR' && it !== 'Fuel door' ? 'R&I' : v; }
    if (p.rockChip) o.rock_chip = x.rock_chip === 'Y' || x.rock_chip === 'N' ? x.rock_chip : null;
    if (p.sunroof) o.sunroof = x.sunroof === 'Y' || x.sunroof === 'N' ? x.sunroof : null;
    o.upd = clip(x.upd, 300) || null;
    o.note = clip(x.note, 300) || null;
    // what a new panel would cost (part + labor + paint), and where that number came from — office and admins only
    if (!p.noCount) { const rc = Number(String(x.replace ?? '').replace(/[$,\s]/g, '')); o.replace = x.replace !== '' && x.replace !== null && Number.isFinite(rc) && rc > 0 ? Math.min(Math.round(rc * 100) / 100, 500000) : null; o.replace_src = o.replace ? clip(x.replace_src, 80) || null : null; }
    out[p.key] = o;
  }
  return out;
}
// auto: the replace cost to compare against for panels the office left blank ({ key: { amount, label, estimate } })
function priceAll(chart, panels, auto = {}) {
  const warn = (Number(chart.replace_warn_pct) || 85) / 100;
  const out = {};
  for (const p of PANELS) if (!p.noCount) {
    const x = panels[p.key] || {}, r = pricePanel(chart, rowFor(chart, p.key), x);
    if (r) out[p.key] = r;
    // PDR against replacing the panel: 'over' at or above the replace cost, 'close' at the warning % of it (Settings → PDR price chart).
    // A panel with dents and no replace cost typed in is compared to the best known one (this car's CCC price, else the
    // average for its kind of vehicle) and marked auto.
    const a = !x.replace && r && auto[p.key] ? auto[p.key] : null, amt = x.replace || a?.amount;
    if (amt) {
      const pdr = r ? (r.total ?? r.extra ?? 0) : 0, priced = r && !r.mce && !r.needs_size;
      const cmp = { amount: amt, pdr, diff: Math.round((pdr - amt) * 100) / 100, pct: Math.round(pdr / amt * 100), partial: !priced && !!r, warn_pct: Math.round(warn * 100) };
      if (a) { cmp.auto = true; cmp.src = a.label; cmp.estimate = a.estimate; }
      cmp.status = pdr >= amt ? 'over' : pdr >= amt * warn ? 'close' : 'ok';
      out[p.key] = { ...(r || { row: p.label, qty: 0 }), replace: cmp };
    }
  }
  return out;
}
function summary(panels, prices) {
  let dents = 0, os = 0, damaged = 0, items = 0;
  for (const p of PANELS) {
    const x = panels[p.key] || {};
    if (x.qty) { dents += x.qty; damaged++; }
    os += (x.os || 0) + (x.dos || 0); items += Object.keys(x.items || {}).length;
  }
  const pr = Object.values(prices || {});
  const pdr = Math.round(pr.reduce((t, r) => t + (r.total ?? r.extra ?? 0), 0) * 100) / 100;
  return { dents, os, panels: damaged, items, pdr, unpriced: pr.filter(r => r.mce || r.needs_size).length,
    over_replace: pr.filter(r => r.replace && r.replace.status === 'over').length, close_replace: pr.filter(r => r.replace && r.replace.status === 'close').length };
}

// ---- matching the CCC estimate's PDR lines to the sheet's panels ----
function panelForLine(desc, section) {
  // a dent count in the text ("PDR 6 QTR", "31-50 QTR") isn't the quarter panel
  const noCount = t => String(t || '').replace(/\b(?:PDR\s+)?\d+(?:\s*-\s*\d+)?\s*(?:QTR|quarters?|dimes?|nickels?|NKL|half(?:\s*dollars?)?)\b/gi, ' ');
  const d = noCount(desc), s = noCount(section);
  const side = /\b(RT|RIGHT|RH)\b/i.test(d) ? 'r' : /\b(LT|LEFT|LH)\b/i.test(d) ? 'l' : null;
  const both = `${s} ${d}`;
  // CCC calls the roof rail the "Aperture panel" (PILLARS, ROCKER & FLOOR)
  if (/roof\s*rail|\brail\b|aperture/i.test(d)) return side === 'r' ? 'r_rail' : side === 'l' ? 'l_rail' : null;
  if (/\bcab\b|cab corner/i.test(both)) return side === 'r' ? 'rt_cab' : side === 'l' ? 'lt_cab' : null;
  if (/hood/i.test(both)) return 'hood';
  if (/roof/i.test(both)) return 'roof';
  if (/lift\s*gate|liftgate|deck\s*lid|luggage\s*lid|trunk|tail\s*gate|tailgate/i.test(both)) return 'deck';
  if (/pick\s*up\s*box|bed\s*side|bedside/i.test(both)) return side === 'r' ? 'rt_quarter' : side === 'l' ? 'lt_quarter' : null; // a truck's bedsides are its quarters
  if (/fender/i.test(both)) return side === 'r' ? 'rt_fender' : side === 'l' ? 'lt_fender' : null;
  if (/quarter|qtr/i.test(both)) return side === 'r' ? 'rt_quarter' : side === 'l' ? 'lt_quarter' : null;
  if (/rear\s*door/i.test(both)) return side === 'r' ? 'rr_door' : side === 'l' ? 'lr_door' : null;
  if (/front\s*door|\bdoor\b/i.test(both)) return side === 'r' ? 'rf_door' : side === 'l' ? 'lf_door' : null;
  return null;
}
// "PDR 42 quarter", "16-30Q", "12 dime"
function parseCount(note) {
  const s = String(note || '');
  // a count with a coin size first ("PDR 18 quarter", "31-50 QTR"), so "25% markup" isn't taken for a count
  const m = s.match(/(\d+)(?:\s*-\s*(\d+))?\s*(dimes?|nickels?|nkl|quarters?|qtr|half|q|d|n|h)\b/i) || s.match(/\bPDR\s+(\d+)(?:\s*-\s*(\d+))?/i);
  if (!m) return null;
  const raw = (m[3] || '').toLowerCase().replace(/s$/, '');
  const size = { q: 'Quarter', qtr: 'Quarter', quarter: 'Quarter', d: 'Dime', dime: 'Dime', n: 'Nickel', nkl: 'Nickel', nickel: 'Nickel', h: 'Half', half: 'Half' }[raw] || null;
  return { min: Number(m[1]), max: m[2] ? Number(m[2]) : Number(m[1]), size };
}

module.exports = function countsheet({ db, route, send, readBody, readRaw, HttpError, loadJob, pushGrid, today, storage, safeName, findJobByNo }) {
  // the price chart (Settings → PDR price chart); the shop's chart until an admin changes it
  const shopChart = () => { try { const v = db.prepare("SELECT value FROM settings WHERE key = 'pdr_chart'").get()?.value; return v ? cleanChart(JSON.parse(v)) : DEFAULT_CHART; } catch { return DEFAULT_CHART; } };
  // Dent matrix (src/dentmatrix.js): the insurer's own PDR matrix — State Farm, GEICO, Progressive, Allstate, Farmers,
  // Dent Wizard, DentShark, DentSmart. Admins can change a matrix (settings key per matrix) and point any insurer at one
  // (settings.dent_matrix_map). Prices and upcharge rules come from the matrix; the shop's labor rates and replace warning
  // still come from the shop chart.
  const getSet = k => { try { return db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || ''; } catch { return ''; } };
  const putSet = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  const matrixMap = () => { try { return JSON.parse(getSet('dent_matrix_map') || '{}') || {}; } catch { return {}; } };
  const matrixChart = m => { try { const v = getSet(m.setting); return v ? cleanChart(JSON.parse(v), m.chart) : m.chart; } catch { return m.chart; } };
  const SHOP_KEYS = ['body_rate', 'paint_rate', 'materials_rate', 'replace_warn_pct', 'default_size'];
  const withShop = (m, shop = shopChart()) => { const c = { ...matrixChart(m), matrix: m.key }; for (const k of SHOP_KEYS) c[k] = shop[k]; return c; };
  // the chart a job is priced from: its insurer's dent matrix (job INSURANCE, or the sheet's carrier), else the shop chart
  const chart = (job, header) => {
    const shop = shopChart(), m = matrixFor(job?.insurance || header?.carrier, matrixMap());
    return m ? withShop(m, shop) : shop;
  };
  db.exec(`CREATE TABLE IF NOT EXISTS count_sheets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    label TEXT,
    header TEXT, panels TEXT,
    finished_at TEXT, finished_by TEXT,
    created_by INTEGER, created_by_name TEXT, updated_by_name TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), updated_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_count_sheets_job ON count_sheets(job_id);`);
  // a photo or PDF of the paper sheet the count was written on (old paperwork, or a tech who counted on paper)
  for (const c of ['scan_key TEXT', 'scan_name TEXT', 'scan_mime TEXT', 'scan_read TEXT']) { try { db.exec(`ALTER TABLE count_sheets ADD COLUMN ${c}`); } catch { /* already there */ } }
  const ROLES = ['admin', 'office', 'tech'];
  const REPLACE = require('./replacecost')({ db, route, send, readRaw, HttpError, loadJob, panelForLine, chart });
  const STAFF = ['admin', 'office'];
  const isStaff = me => STAFF.includes(me.role);

  // what the job already knows, for the heading
  function fromJob(j, me) {
    const vparts = String(j.vehicle || '').trim().split(/\s+/);
    const h = {
      date: today(), claim: j.claim_number, customer: j.customer_name, carrier: j.insurance,
      estimator: j.estimate_by || j.scoped_by || (me.role !== 'office' && me.role !== 'admin' ? me.name : '') || me.name,
      email: j.customer_email, phone: j.customer_phone,
      year: j.cust_year || (/^\d{4}$/.test(vparts[0]) ? vparts[0] : ''), make: j.cust_make || '', model: j.cust_model || '',
      trim: '', color: j.cust_color || '', vin: j.cust_vin || '', prod_date: '', mileage: '', plate: j.cust_plate || '',
    };
    // "2017 LINCOLN MKX" with no separate make/model
    if (!h.make && vparts.length > 1) { const rest = /^\d{4}$/.test(vparts[0]) ? vparts.slice(1) : vparts; h.make = rest[0] || ''; h.model = rest.slice(1).join(' '); }
    for (const k of HEADER) h[k] = h[k] == null ? '' : String(h[k]);
    return h;
  }
  const strip = (h, me) => isStaff(me) ? h : Object.fromEntries(Object.entries(h).filter(([k]) => !PRIVATE.has(k)));
  function sheetOut(row, me, job) {
    const header = JSON.parse(row.header || '{}'), panels = JSON.parse(row.panels || '{}');
    // blank heading fields show what the job has now
    const live = fromJob(job, me);
    for (const k of HEADER) if (!header[k]) header[k] = live[k];
    const ch = chart(job, header), staff = isStaff(me);
    let auto = {}; if (staff) { try { auto = REPLACE.auto(job, header, ch); } catch (e) { console.error('replace auto', e.message); } }
    const prices = priceAll(ch, panels, auto), sum = summary(panels, prices);
    // techs see counts, not dollars (same as the rest of the tech app)
    if (!isStaff(me)) { delete sum.pdr; delete sum.unpriced; delete sum.over_replace; delete sum.close_replace; for (const k in panels) { delete panels[k].replace; delete panels[k].replace_src; } }
    return { id: row.id, job_id: row.job_id, label: row.label, header: strip(header, me), panels, prices: isStaff(me) ? prices : null, summary: sum, matrix: { key: ch.matrix || 'shop', name: ch.name },
      scan: row.scan_key ? { name: row.scan_name, mime: row.scan_mime, url: `/api/count-sheets/${row.id}/scan`, read: readInfo(row.scan_read), job_no: job.job_no || String(1000 + job.id), job_vin: String(job.cust_vin || '').slice(-4) } : null,
      finished_at: row.finished_at, finished_by: row.finished_by, created_by: row.created_by_name, created_at: row.created_at, updated_by: row.updated_by_name, updated_at: row.updated_at };
  }
  // what the AI noted when it read the paper: when, and the job number and VIN digits written on it
  const readInfo = v => { if (!v) return null; try { const o = JSON.parse(v); return o && typeof o === 'object' ? o : { at: v }; } catch { return { at: v }; } };
  const getSheet = (id, me) => {
    const row = db.prepare('SELECT * FROM count_sheets WHERE id = ?').get(Number(id));
    if (!row) throw new HttpError(404, 'Count sheet not found');
    return { row, job: loadJob(row.job_id, me) };
  };

  route('GET', '/api/count-sheet/layout', ROLES, (req, res) => send(res, 200, { panels: PANELS, sizes: SIZES, header: HEADER, chart_name: chart().name }));

  // ---- the price chart ----
  route('GET', '/api/price-chart', ROLES, (req, res) => {
    const custom = !!db.prepare("SELECT 1 FROM settings WHERE key = 'pdr_chart' AND value != ''").get();
    send(res, 200, { chart: chart(), custom, panel_rows: PANEL_ROW });
  });
  route('PUT', '/api/price-chart', ['admin'], async (req, res, p, me) => {
    let c; try { c = cleanChart(await readBody(req)); } catch (e) { throw new HttpError(400, e.message); }
    db.prepare("INSERT INTO settings (key, value) VALUES ('pdr_chart', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(c));
    send(res, 200, { ok: true, chart: c });
  });
  route('DELETE', '/api/price-chart', ['admin'], (req, res) => { db.prepare("DELETE FROM settings WHERE key = 'pdr_chart'").run(); send(res, 200, { ok: true, chart: DEFAULT_CHART }); });
  // ---- Dent matrix: every insurer's matrix, and which insurer uses which ----
  route('GET', '/api/dent-matrix', ROLES, (req, res) => {
    const map = matrixMap();
    const insurers = db.prepare("SELECT name FROM vendors WHERE type = 'insurance' AND active = 1 ORDER BY name COLLATE NOCASE").all().map(v => v.name);
    for (const k of Object.keys(map)) if (!insurers.some(n => n.toLowerCase() === k.toLowerCase())) insurers.push(k);
    send(res, 200, {
      matrices: MATRICES.map(m => ({ key: m.key, name: m.chart.name, source: m.chart.source || '', custom: !!getSet(m.setting) })),
      insurers: insurers.map(name => ({ name, matrix: matrixFor(name, map)?.key || 'shop', set: Object.keys(map).find(k => k.toLowerCase() === name.toLowerCase()) ? map[Object.keys(map).find(k => k.toLowerCase() === name.toLowerCase())] : null, auto: matrixFor(name)?.key || 'shop' })),
    });
  });
  // { "Liberty Mutual": "dent_wizard", "USAA": "shop", "GEICO": null (back to automatic) }
  route('PUT', '/api/dent-matrix/map', ['admin'], async (req, res) => {
    const body = await readBody(req), map = matrixMap();
    for (const [name, key] of Object.entries(body || {})) {
      const n = String(name).trim().slice(0, 120); if (!n) continue;
      for (const k of Object.keys(map)) if (k.toLowerCase() === n.toLowerCase()) delete map[k];
      if (key === null || key === '' || key === 'auto') continue;
      if (key !== 'shop' && !matrixByKey(key)) throw new HttpError(400, `"${key}" isn't a dent matrix`);
      map[n] = key;
    }
    putSet('dent_matrix_map', JSON.stringify(map));
    send(res, 200, { ok: true, map });
  });
  // one set of routes per matrix (route params here are numbers only): /api/price-chart/m/geico …
  for (const m of MATRICES) {
    const url = `/api/price-chart/m/${m.key}`;
    route('GET', url, ROLES, (req, res) => send(res, 200, { chart: withShop(m), custom: !!getSet(m.setting), panel_rows: { ...PANEL_ROW, ...m.chart.panel_rows } }));
    route('PUT', url, ['admin'], async (req, res) => {
      let c; try { c = cleanChart(await readBody(req), m.chart); } catch (e) { throw new HttpError(400, e.message); }
      putSet(m.setting, JSON.stringify(c));
      send(res, 200, { ok: true, chart: c });
    });
    route('DELETE', url, ['admin'], (req, res) => { db.prepare('DELETE FROM settings WHERE key = ?').run(m.setting); send(res, 200, { ok: true, chart: m.chart }); });
  }
  // older links: State Farm's matrix at its first address
  route('GET', '/api/price-chart/state-farm', ROLES, (req, res) => { const m = matrixByKey('state_farm'); send(res, 200, { chart: withShop(m), custom: !!getSet(m.setting), panel_rows: { ...PANEL_ROW, ...m.chart.panel_rows } }); });

  route('GET', '/api/jobs/:id/count-sheets', ROLES, (req, res, p, me) => {
    const j = loadJob(Number(p.id), me);
    const rows = db.prepare('SELECT * FROM count_sheets WHERE job_id = ? ORDER BY id DESC').all(j.id);
    send(res, 200, rows.map(r => { const s = sheetOut(r, me, j); return { id: s.id, label: s.label, summary: s.summary, paper: !!s.scan, finished_at: s.finished_at, finished_by: s.finished_by, created_by: s.created_by, created_at: s.created_at, updated_by: s.updated_by, updated_at: s.updated_at }; }));
  });
  route('POST', '/api/jobs/:id/count-sheets', ROLES, async (req, res, p, me) => {
    const j = loadJob(Number(p.id), me), b = await readBody(req);
    const n = db.prepare('SELECT COUNT(*) AS n FROM count_sheets WHERE job_id = ?').get(j.id).n;
    const label = clip(b.label, 60) || (n ? `Recount ${n}` : 'First count');
    // copy the last sheet's counts when asked (a recount usually starts from the first count)
    const prev = b.copy_last ? db.prepare('SELECT panels FROM count_sheets WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(j.id) : null;
    const header = fromJob(j, me);
    const id = Number(db.prepare('INSERT INTO count_sheets (job_id, label, header, panels, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?)')
      .run(j.id, label, JSON.stringify(isStaff(me) ? header : { ...header, ...Object.fromEntries([...PRIVATE].map(k => [k, ''])) }), prev?.panels || JSON.stringify(cleanPanels({})), me.id, me.name).lastInsertRowid);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(j.id, 'count_sheet', label, me.name);
    send(res, 201, { id });
  });
  // suggested replace costs for each panel (this job's estimate, past jobs on the same car, the price list)
  route('GET', '/api/count-sheets/:id/replace-hints', STAFF, (req, res, p, me) => {
    const { row, job } = getSheet(p.id, me);
    send(res, 200, REPLACE.hints(job, JSON.parse(row.header || '{}'), chart(job)));
  });
  route('GET', '/api/count-sheets/:id', ROLES, (req, res, p, me) => {
    const { row, job } = getSheet(p.id, me);
    send(res, 200, sheetOut(row, me, job));
  });
  route('PUT', '/api/count-sheets/:id', ROLES, async (req, res, p, me) => {
    const { row, job } = getSheet(p.id, me), b = await readBody(req);
    const header = JSON.parse(row.header || '{}');
    if (b.header) for (const k of HEADER) {
      if (!isStaff(me) && PRIVATE.has(k)) continue; // techs can't change (or see) the customer's contact details
      if (b.header[k] !== undefined) header[k] = clip(b.header[k], k === 'vin' ? 20 : 120);
    }
    const panels = b.panels ? cleanPanels(b.panels) : JSON.parse(row.panels || '{}');
    // techs don't see (or send) replace costs, so keep the ones the office put in
    if (b.panels && !isStaff(me)) { const old = JSON.parse(row.panels || '{}'); for (const k in panels) if (old[k]) { panels[k].replace = old[k].replace ?? null; panels[k].replace_src = old[k].replace_src ?? null; } }
    const label = b.label !== undefined ? clip(b.label, 60) || row.label : row.label;
    let finished = row.finished_at, finishedBy = row.finished_by;
    if (b.finished === true && !finished) { finished = new Date().toISOString(); finishedBy = me.name; }
    if (b.finished === false) { finished = null; finishedBy = null; }
    db.prepare("UPDATE count_sheets SET label = ?, header = ?, panels = ?, finished_at = ?, finished_by = ?, updated_by_name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .run(label, JSON.stringify(header), JSON.stringify(panels), finished, finishedBy, me.name, row.id);
    // vehicle details the job is missing are saved to the job too
    const fill = { cust_vin: header.vin && /^[A-HJ-NPR-Z0-9]{11,17}$/i.test(header.vin) ? header.vin.toUpperCase() : null, cust_plate: header.plate, cust_color: header.color, cust_year: validYear(header.year), cust_make: header.make, cust_model: header.model };
    const changed = [];
    for (const [k, v] of Object.entries(fill)) {
      if (!v || (job[k] !== null && job[k] !== undefined && String(job[k]).trim() !== '')) continue;
      db.prepare(`UPDATE jobs SET ${k} = ? WHERE id = ?`).run(v, job.id);
      db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(job.id, k, String(v), me.name + ' (count sheet)');
      changed.push(k);
    }
    if (b.finished === true && !row.finished_at) db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(job.id, 'count_sheet', `${label} finished — ${summary(panels).dents} dents`, me.name);
    if (changed.length) pushGrid(job.id);
    const fresh = db.prepare('SELECT * FROM count_sheets WHERE id = ?').get(row.id);
    send(res, 200, sheetOut(fresh, me, db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.id)));
  });
  // Move a sheet to another job (put on the wrong job by mistake). Counts, paper sheet and history go with it; heading
  // fields that just came from the old job are cleared so they fill in from the new one. Office and admins only.
  route('POST', '/api/count-sheets/:id/move', STAFF, async (req, res, p, me) => {
    const { row, job } = getSheet(p.id, me), b = await readBody(req);
    const to = findJobByNo(b.job_no, me);
    if (to.id === job.id) throw new HttpError(400, 'The sheet is already on that job');
    const header = JSON.parse(row.header || '{}'), was = fromJob(job, me);
    for (const k of HEADER) if (k !== 'date' && header[k] && String(header[k]).trim() === String(was[k] ?? '').trim()) header[k] = '';
    db.prepare("UPDATE count_sheets SET job_id = ?, header = ?, updated_by_name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(to.id, JSON.stringify(header), me.name, row.id);
    const num = j => j.job_no || String(1000 + j.id);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(job.id, 'count_sheet', row.label, `moved to job ${num(to)}`, me.name);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)').run(to.id, 'count_sheet', `from job ${num(job)}`, row.label, me.name);
    send(res, 200, { ok: true, job_id: to.id, job_no: num(to), customer: to.customer_name });
  });
  route('DELETE', '/api/count-sheets/:id', ROLES, async (req, res, p, me) => {
    const { row, job } = getSheet(p.id, me);
    if (!isStaff(me) && row.created_by !== me.id) throw new HttpError(403, 'Only the office can delete a sheet someone else started');
    db.prepare('DELETE FROM count_sheets WHERE id = ?').run(row.id);
    if (row.scan_key) await storage.remove(row.scan_key).catch(() => {});
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, NULL, ?)').run(job.id, 'count_sheet', row.label, me.name + ' (deleted)');
    send(res, 200, { ok: true });
  });

  // The sheet against the CCC estimate's PDR lines, panel by panel
  // The estimate's PDR, panel by panel: count, dollars (+ oversize) and what the chart says for its own count
  function estimatePanels(job, ch) {
    const lines = db.prepare("SELECT kind, description, note, labor_amt, removed FROM ro_lines WHERE job_id = ? ORDER BY sort, id").all(job.id);
    const est = db.prepare('SELECT label, lines FROM ro_estimates WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(job.id);
    // with no repair order yet, use the latest imported estimate directly
    const source = lines.length ? lines.filter(l => !l.removed) : est ? JSON.parse(est.lines || '[]') : [];
    const ccc = {};
    let section = '', last = null;
    for (const l of source) {
      if (l.kind === 'section') { section = l.description; last = null; continue; }
      if (l.kind !== 'pdr') continue;
      if (/oversize/i.test(l.description || '') && last) { ccc[last].oversize_dollars += Number(l.labor_amt) || 0; continue; }
      const key = panelForLine(l.description, section);
      if (!key) continue;
      const c = parseCount(l.note);
      const o = ccc[key] ||= { lines: [], min: 0, max: 0, size: null, dollars: 0, oversize_dollars: 0, chart: 0, chart_ok: true };
      o.lines.push(l.description); o.dollars += Number(l.labor_amt) || 0;
      if (c) { o.min += c.min; o.max += c.max; o.size = o.size || c.size; }
      // what the chart says for the estimate's own count, size and "+25%"
      const ec = priceEstimateLine(ch, rowFor(ch, key), c, l.description, { note: l.note, section });
      if (ec && !ec.mce) { o.chart += ec.price; o.adds = ec.adds; o.pct = ec.pct; o.base = (o.base || 0) + ec.base; } else { o.chart_ok = false; o.mce = !!ec?.mce; }
      o.notes = [...(o.notes || []), l.note].filter(Boolean);
      last = key;
    }
    return { ccc, estimate: est ? est.label : null };
  }
  // The estimate against the price chart, without a count sheet (office and admins)
  route('GET', '/api/jobs/:id/chart-check', ['admin', 'office'], (req, res, p, me) => {
    const job = loadJob(Number(p.id), me), ch = chart(job);
    const { ccc, estimate } = estimatePanels(job, ch);
    const rows = PANELS.filter(pp => ccc[pp.key]).map(pp => {
      const c = ccc[pp.key], chartPrice = c.chart_ok && c.chart ? Math.round(c.chart * 100) / 100 : null;
      const under = chartPrice !== null && c.dollars + 0.5 < chartPrice ? Math.round((chartPrice - c.dollars) * 100) / 100 : 0;
      return { key: pp.key, label: pp.label, lines: c.lines, notes: c.notes || [], min: c.min, max: c.max, size: c.size, dollars: Math.round(c.dollars * 100) / 100,
        oversize_dollars: c.oversize_dollars, chart: chartPrice, base: c.base || null, pct: c.pct || 0, adds: c.adds || [], mce: !!c.mce, no_count: !c.max, under };
    });
    const under = rows.filter(r => r.under);
    // the estimate as read from a CCC PDF: anything that didn't add up, and whether PDR prices are before add-ons
    const latest = db.prepare('SELECT label, source, totals FROM ro_estimates WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(job.id);
    const tot = latest?.totals ? JSON.parse(latest.totals) : null;
    const reading = tot?.from_pdf ? { doc_label: tot.doc_label, bad: (tot.checks || []).filter(c => !c.ok), checks: (tot.checks || []).length, pdr_markup: tot.pdr_markup || null } : null;
    // CCC Self-Audit: labor rates on the estimate below the shop's profile rates, priced with the estimate's hours
    const sa = db.prepare("SELECT summary, created_at FROM pdf_reads WHERE job_id = ? AND doc_kind = 'self_audit' ORDER BY id DESC LIMIT 1").get(job.id);
    let audit = null;
    if (sa) {
      const sum = JSON.parse(sa.summary);
      const hoursFor = cat => {
        const re = /paint|refinish/i.test(cat) ? /(paint|refinish)\b.*labor|labor,?\s*(paint|refinish)/i : /body/i.test(cat) ? /body\b.*labor|labor,?\s*body/i : /mech/i.test(cat) ? /mech/i : /frame/i.test(cat) ? /frame/i : null;
        const it = re && (tot?.items || []).find(t => re.test(t.desc) && t.hours);
        return it ? it.hours : null;
      };
      // what the shop accepts: the body / paint labor rate on the price chart when it's set (e.g. $65, what insurers
      // pay), otherwise the CCC profile rate from the Self-Audit
      const ch = chart();
      const rates = (sum.rate_changes || []).map(c => {
        const chartRate = /paint|refinish/i.test(c.category) ? Number(ch.paint_rate) || null : /body/i.test(c.category) ? Number(ch.body_rate) || null : null;
        const expected = chartRate ?? c.profile;
        const hours = hoursFor(c.category), diff = expected !== null && c.estimate !== null ? Math.round((expected - c.estimate) * 100) / 100 : null;
        return { ...c, expected, from_chart: chartRate !== null, diff, hours, dollars: diff > 0 && hours ? Math.round(diff * hours * 100) / 100 : null };
      });
      audit = { at: sa.created_at, rates, low: rates.filter(r => r.diff > 0), low_total: Math.round(rates.reduce((t, r) => t + (r.dollars || 0), 0) * 100) / 100 };
    }
    send(res, 200, { estimate, rows, under: under.length, under_total: Math.round(under.reduce((t, r) => t + r.under, 0) * 100) / 100,
      pdr_total: Math.round(rows.reduce((t, r) => t + r.dollars + r.oversize_dollars, 0) * 100) / 100, reading, audit });
  });
  // ---- write an estimate from this sheet and send it to CCC ONE as an EMS file (office and admins) ----
  const { estimateFromSheet } = require('./estimate-writer');
  const { emsZip, loadLayout } = require('./ems');
  // the shop's own details for the estimator / repair facility on the estimate (Settings key shop_info, JSON)
  const shop = () => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'shop_info'").get()?.value || 'null') || {}; } catch { return {}; } };
  const sheetEstimate = (id, me) => {
    const { row, job } = getSheet(id, me);
    const sheet = { id: row.id, label: row.label, header: JSON.parse(row.header || '{}'), panels: JSON.parse(row.panels || '{}') };
    const live = fromJob(job, me);
    for (const k of HEADER) if (!sheet.header[k]) sheet.header[k] = live[k];
    return { job, est: estimateFromSheet({ job, sheet, chart: chart(job, sheet.header), shop: shop() }) };
  };
  route('GET', '/api/count-sheets/:id/estimate', STAFF, (req, res, p, me) => {
    const { est } = sheetEstimate(p.id, me), layout = loadLayout();
    send(res, 200, { ...est, ems: { provisional: layout.provisional, from: layout.from } });
  });
  route('GET', '/api/count-sheets/:id/ems.zip', STAFF, (req, res, p, me) => {
    const { job, est } = sheetEstimate(p.id, me);
    if (!est.lines.some(l => l.kind !== 'section' && l.kind !== 'note')) throw new HttpError(400, 'Nothing counted on this sheet yet');
    const out = emsZip(est);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)')
      .run(job.id, 'ems_export', `EMS ${out.id} for CCC ONE (${est.lines.length} lines, $${est.totals.grand.toFixed(2)})`, me.name);
    const name = `${safeName ? safeName(`EMS-${job.job_no || 1000 + job.id}-${out.id}`) : `EMS-${out.id}`}.zip`;
    send(res, 200, out.zip, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"` });
  });
  route('GET', '/api/count-sheets/:id/compare', ROLES, (req, res, p, me) => {
    const { row, job } = getSheet(p.id, me);
    const panels = JSON.parse(row.panels || '{}');
    const ch = chart(job, JSON.parse(row.header || '{}')), prices = priceAll(ch, panels);
    const { ccc, estimate } = estimatePanels(job, ch);
    const est = estimate ? { label: estimate } : null;
    const rows = PANELS.filter(pp => !pp.noCount).map(pp => {
      const s = panels[pp.key] || {}, c = ccc[pp.key] || null;
      const counted = s.qty || 0;
      const status = !counted && !c ? 'none' : !c ? 'not_on_estimate' : !counted ? 'not_counted' : !c.max ? 'no_count_on_estimate'
        : counted >= c.min && counted <= c.max ? 'match' : counted > c.max ? 'more' : 'fewer';
      const pr = prices[pp.key] || null;
      const estChart = c && c.chart_ok && c.chart ? Math.round(c.chart * 100) / 100 : null;
      // the estimate priced this panel below what the chart says for the estimate's own count
      const below = estChart !== null && c.dollars + 0.5 < estChart ? Math.round((estChart - c.dollars) * 100) / 100 : 0;
      return { key: pp.key, label: pp.label, counted, size: s.size || null, os: (s.os || 0) + (s.dos || 0),
        sheet_price: pr && !pr.mce && !pr.needs_size ? pr.total : null, sheet_price_note: pr && (pr.mce || pr.needs_size) ? pr.why : null,
        ccc: c && { min: c.min, max: c.max, size: c.size, lines: c.lines, dollars: Math.round(c.dollars * 100) / 100, oversize_dollars: c.oversize_dollars, chart: estChart, below_chart: below }, status };
    }).filter(r => r.status !== 'none');
    if (!isStaff(me)) {
      for (const r of rows) { delete r.sheet_price; delete r.sheet_price_note; if (r.ccc) { delete r.ccc.dollars; delete r.ccc.oversize_dollars; delete r.ccc.chart; delete r.ccc.below_chart; } }
      return send(res, 200, { estimate: est ? est.label : null, rows, differences: rows.filter(r => !['match', 'no_count_on_estimate'].includes(r.status)).length });
    }
    const below = rows.filter(r => r.ccc?.below_chart);
    send(res, 200, { estimate: est ? est.label : null, rows, differences: rows.filter(r => !['match', 'no_count_on_estimate'].includes(r.status)).length,
      below_chart: below.length, below_chart_total: Math.round(below.reduce((t, r) => t + r.ccc.below_chart, 0) * 100) / 100,
      sheet_total: summary(panels, prices).pdr, ccc_total: Math.round(Object.values(ccc).reduce((t, c) => t + c.dollars + c.oversize_dollars, 0) * 100) / 100 });
  });

  // ---- paper count sheets: upload a photo or PDF of the paper form ----
  const SCAN_MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif' };
  async function saveScan(jobId, req, url) {
    const buf = await readRaw(req, 30e6);
    if (!buf.length) throw new HttpError(400, 'The file is empty');
    const name = safeName(url.searchParams.get('filename') || 'paper-count-sheet.jpg'), ext = (name.split('.').pop() || '').toLowerCase();
    const mime = SCAN_MIME[ext] || (String(req.headers['content-type'] || '').match(/^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf)$/) || [])[0];
    if (!mime) throw new HttpError(400, 'Upload a photo (JPG, PNG, HEIC) or a PDF of the paper count sheet');
    const key = `jobs/${jobId}/count-sheets/${Date.now()}-${require('node:crypto').randomBytes(4).toString('hex')}-${name}`;
    await storage.put(key, buf, mime);
    return { key, name, mime, buf };
  }

  // Reads the handwritten sheet with AI: OmniRoute first (OMNI_API_KEY, OMNI_VISION_MODEL — default auto/vision:free), OpenAI
  // (gpt-4o) only when OmniRoute isn't set up — src/ai.js. COUNT_SHEET_MODEL overrides the model. A PDF is read from its first page (pdfFirstPage).
  // What the AI copied off each panel → the sheet's panel fields
  //   "157" → 157 · "16-30" (a chart range) → 30, the top of the range, which prices the same · "16 or 31" → 31, flagged
  //   to check · a number on the SIZE line is the OS when the OS line is empty (techs often write it there)
  function paperPanels(raw) {
    const out = {};
    for (const p of PANELS) {
      const x = raw[p.key]; if (!x || typeof x !== 'object') continue;
      const o = { items: {}, flags: [] }, notes = [];
      const nums = t => (String(t ?? '').match(/\d+/g) || []).map(Number);
      const qtyText = String(x.qty ?? '').trim();
      if (!p.noCount && qtyText) {
        const n = nums(qtyText);
        if (n.length === 1) o.qty = n[0];
        else if (n.length > 1 && /\bor\b|\//i.test(qtyText)) { o.qty = Math.max(...n); notes.push(`Paper says "${qtyText}" — check`); }
        else if (n.length > 1) { o.qty = n[n.length - 1]; if (!/^\s*\d+\s*[-–]\s*\d+\s*$/.test(qtyText)) notes.push(`Paper says "${qtyText}" — check`); else notes.push(`Paper says ${qtyText}`); }
      }
      if (!p.noCount) {
        const os = nums(x.os), dos = nums(x.dos), sizeText = String(x.size ?? '').trim();
        if (os.length) o.os = os[0];
        if (dos.length) o.dos = dos[0];
        const coin = sizeText.match(/nick|dime|quar|qtr|half|over/i);
        if (coin) o.size = { nick: 'Nickel', dime: 'Dime', quar: 'Quarter', qtr: 'Quarter', half: 'Half', over: 'Oversize' }[coin[0].toLowerCase().slice(0, 4)] || null;
        else if (nums(sizeText).length && o.os == null) o.os = nums(sizeText)[0];
      }
      for (const it of Array.isArray(x.items) ? x.items : []) {
        const name = p.items.find(i => i.toLowerCase() === String(it?.item || '').toLowerCase()) || p.items.find(i => String(it?.item || '').toLowerCase().startsWith(i.toLowerCase().slice(0, 5)));
        if (name) o.items[name] = ['R&I', 'R&R', 'PDR'].includes(it.mark) ? it.mark : 'R&R';
      }
      if (x.upd) o.upd = x.upd;
      if (x.sunroof) o.sunroof = x.sunroof;
      if (x.rock_chip) o.rock_chip = x.rock_chip;
      if (notes.length) o.note = notes.join('; ');
      out[p.key] = o;
    }
    return out;
  }

  // A PDF of the paper sheet (a phone scanner app, a copier) → its first page as a JPEG the AI can read.
  // Uses pdftoppm (poppler-utils, installed in the Dockerfile); null when it isn't there or the PDF won't open.
  async function pdfFirstPage(buf) {
    const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
    const { execFile } = require('node:child_process');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'countsheet-'));
    try {
      await fs.writeFile(path.join(dir, 'in.pdf'), buf);
      await new Promise((ok, fail) => execFile('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-r', '200', '-jpeg', '-jpegopt', 'quality=85',
        path.join(dir, 'in.pdf'), path.join(dir, 'page')], { timeout: 60e3 }, e => e ? fail(e) : ok()));
      return await fs.readFile(path.join(dir, 'page.jpg'));
    } catch (e) { console.warn('[count sheet] couldn\'t turn the PDF into a picture:', e.message); return null; }
    finally { fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }

  async function readPaper(buf, mime) {
    const ai = require('./ai').aiConfig({ vision: true, model: process.env.COUNT_SHEET_MODEL || undefined });
    if (ai?.openai && !process.env.COUNT_SHEET_MODEL) ai.model = 'gpt-4o'; // the OpenAI model this was tuned on
    if (!ai) return null;
    if (mime === 'application/pdf') { buf = await pdfFirstPage(buf); mime = 'image/jpeg'; if (!buf) return null; }
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime) || buf.length > 15e6) return null;
    const layout = PANELS.map(p => `${p.key} (${p.label})${p.noCount ? ' — no dent count' : ''}; items: ${p.items.join(', ') || 'none'}`).join('\n');
    // The AI copies what's written on each line as text; the numbers are worked out here, so a count and its OS (or a
    // range like "16-30") are never run together into one number.
    const prompt = `This is a photo of a paper PDR hail "dent count sheet" (The Dent Center's form) filled in by hand. Copy what is HANDWRITTEN on it — as text, exactly as written — and return JSON only:
{"job_no": "", "vin_written": "",
 "header": {"date": "YYYY-MM-DD", "estimator": "", "year": "", "make": "", "model": "", "trim": "", "color": "", "vin": "", "prod_date": "", "mileage": "", "plate": ""},
 "panels": {"<panel key>": {"qty": "<text on the QTY line>", "size": "<text on the SIZE line>", "os": "<text on the OS line>", "dos": "", "items": [{"item": "<item name>", "mark": "R&I"|"R&R"|"PDR"}], "upd": "<text on the U.P.D. line>", "sunroof": "Y"|"N"|"", "rock_chip": "Y"|"N"|""}}}

Rules:
- Every panel box has three lines: "____ QTY", "SIZE ____" and "____ OS". Copy each line's handwriting into its own field. NEVER combine the text of two lines into one field. Examples: QTY "157", OS "8" → {"qty": "157", "os": "8"}; QTY "16-30" → {"qty": "16-30"}; QTY "16 or 31" → {"qty": "16 or 31"}; a written 0 → "0".
- If a number is crossed out, copy only the one that isn't. Leave a line "" when nothing is written on it.
- The middle of the sheet, left to right: "L RAIL" (a narrow column left of the roof box) → l_rail, then the ROOF box (its own QTY / SIZE / OS lines, low in the box) → roof, then "R RAIL" → r_rail. Under the rails: LT CAB → lt_cab, RT CAB → rt_cab. Numbers in a rail column belong to that rail, never to the roof. A roof with nothing on its QTY line is empty even if notes are written in the box.
- Left column top to bottom: LT FENDER, LF DOOR, LR DOOR, LT QUARTER. Right column: RT FENDER, RT DOOR (key rf_door), RR DOOR, RT QUARTER. Hood is top middle, deck lid / lift gate / tail gate bottom middle.
- Items: the words "R&I" and "R&R" are PRE-PRINTED on every item row. List an item ONLY if it is circled, checked or marked by hand; "mark" is the side that is circled (R&R if the R&R is circled or the circle covers the row and the R&R). Most panels have none.
- The ALU / DBL / 25% / BLEND / P2P / OSR boxes: ignore them.
- Notes written in the margins or inside a box (like "MAX", "Repl Cost", "Half dollar") are NOT counts and NOT U.P.D. — leave them out.
- A job number written by hand at the top (like "F317") → "job_no". Digits on the VIN line (often just the last 4) → "vin_written"; only fill header.vin with a full 17-character VIN.
- Leave out any panel with nothing handwritten in it.

Panels (use these keys):
${layout}`;
    try {
      const r = await fetch(ai.url, {
        method: 'POST', headers: { Authorization: `Bearer ${ai.key}`, 'Content-Type': 'application/json', 'HTTP-Referer': process.env.APP_URL || 'https://dentcenter.app', 'X-Title': 'Dent Center count sheets' },
        body: JSON.stringify({ model: ai.model, temperature: 0, max_tokens: 3000, ...(ai.openai ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${mime};base64,${buf.toString('base64')}`, detail: 'high' } }] }] }),
        signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) { console.error(`[count sheet] ${ai.name} read failed`, r.status, (await r.text().catch(() => '')).slice(0, 300)); return null; }
      // other models may wrap the JSON in a sentence or a ``` block
      const txt = (await r.json()).choices?.[0]?.message?.content || '{}';
      const out = JSON.parse(txt.match(/\{[\s\S]*\}/)?.[0] || '{}');
      const panels = cleanPanels(paperPanels(out.panels || {}));
      const header = {};
      for (const k of ['date', 'estimator', 'year', 'make', 'model', 'trim', 'color', 'vin', 'prod_date', 'mileage', 'plate']) {
        const v = clip(out.header?.[k], k === 'vin' ? 20 : 120); if (v) header[k] = k === 'vin' ? v.toUpperCase().replace(/\s/g, '') : v;
      }
      if (header.date && !/^\d{4}-\d{2}-\d{2}$/.test(header.date)) delete header.date;
      if (header.year && !validYear(header.year)) delete header.year;
      if (header.vin && !/^[A-HJ-NPR-Z0-9]{17}$/.test(header.vin)) delete header.vin;
      const jobNo = clip(out.job_no, 30), vinWritten = clip(out.vin_written, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
      const n = Object.values(panels).filter(x => x.qty || Object.keys(x.items || {}).length).length;
      return { panels, header, n, info: { at: new Date().toISOString(), job_no: jobNo || null, vin_written: vinWritten || null } };
    } catch (e) { console.error('[count sheet] AI read failed:', e.message); return null; }
  }

  // New sheet from a paper one
  route('POST', '/api/jobs/:id/count-sheets/upload', ROLES, async (req, res, p, me, url) => {
    const j = loadJob(Number(p.id), me);
    const scan = await saveScan(j.id, req, url);
    const n = db.prepare('SELECT COUNT(*) AS n FROM count_sheets WHERE job_id = ? AND scan_key IS NOT NULL').get(j.id).n;
    const label = clip(url.searchParams.get('label'), 60) || (n ? `Paper count ${n + 1}` : 'Paper count');
    const read = await readPaper(scan.buf, scan.mime);
    let header = fromJob(j, me);
    if (read) header = { ...header, ...read.header };
    if (!isStaff(me)) for (const k of PRIVATE) header[k] = '';
    const id = Number(db.prepare('INSERT INTO count_sheets (job_id, label, header, panels, created_by, created_by_name, scan_key, scan_name, scan_mime, scan_read) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(j.id, label, JSON.stringify(header), JSON.stringify(read ? read.panels : cleanPanels({})), me.id, me.name, scan.key, scan.name, scan.mime, read ? JSON.stringify(read.info) : null).lastInsertRowid);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(j.id, 'count_sheet', `${label} (paper sheet uploaded)`, me.name);
    send(res, 201, { id, read: read ? read.n : null });
  });
  // Attach (or replace) the paper sheet on a sheet that's already there. Doesn't touch the counts.
  route('POST', '/api/count-sheets/:id/scan', ROLES, async (req, res, p, me, url) => {
    const { row, job } = getSheet(p.id, me);
    const scan = await saveScan(job.id, req, url);
    db.prepare('UPDATE count_sheets SET scan_key = ?, scan_name = ?, scan_mime = ?, scan_read = NULL WHERE id = ?').run(scan.key, scan.name, scan.mime, row.id);
    if (row.scan_key) await storage.remove(row.scan_key).catch(() => {});
    send(res, 200, { ok: true });
  });
  route('GET', '/api/count-sheets/:id/scan', ROLES, async (req, res, p, me) => {
    const { row } = getSheet(p.id, me);
    if (!row.scan_key) throw new HttpError(404, 'No paper sheet on this count sheet');
    send(res, 200, await storage.get(row.scan_key), { 'Content-Type': row.scan_mime || 'application/octet-stream', 'Content-Disposition': `inline; filename="${String(row.scan_name || 'paper-count-sheet').replace(/"/g, '')}"`, 'Cache-Control': 'private, max-age=3600' });
  });

  // ---- a dent count sheet filed in Documents (type "Dent count sheet", or Drive's SCOPE SHEETS folder) ----
  // is read like a paper sheet uploaded here: a new count sheet on the job, with the file attached as its paper sheet.
  // One count sheet per file (count_sheets.document_id); a file that reads as no counts at all (filed under the wrong
  // type) makes nothing. Reads run one at a time so a Drive sync of many files doesn't fire them all at once.
  try { db.exec('ALTER TABLE count_sheets ADD COLUMN document_id INTEGER'); } catch { /* already there */ }
  let docQueue = Promise.resolve();
  function readDocument(docId, by) {
    const run = docQueue.then(() => sheetFromDocument(docId, by));
    docQueue = run.catch(e => console.error(`[count sheet] reading document ${docId} failed:`, e.message));
    return run;
  }
  async function sheetFromDocument(docId, by) {
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
    if (!d || d.kind !== 'scope_sheet') return null;
    if (db.prepare('SELECT 1 FROM count_sheets WHERE document_id = ?').get(d.id)) return null; // already made from this file
    const ext = (String(d.filename).split('.').pop() || '').toLowerCase(), mime = SCAN_MIME[ext] || d.mime;
    if (!/^(image\/|application\/pdf$)/.test(mime || '')) return null;
    const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(d.job_id);
    if (!j) return null;
    const buf = await storage.get(d.storage_key);
    const read = await readPaper(buf, mime);
    if (!read || !read.n) { console.warn(`[count sheet] ${d.filename} (job ${j.job_no || j.id}): no counts read${read ? '' : ' (AI not set up or the read failed)'}`); return null; }
    if (db.prepare('SELECT 1 FROM count_sheets WHERE document_id = ?').get(d.id)) return null; // made while this one was reading
    const key = `jobs/${j.id}/count-sheets/${Date.now()}-${require('node:crypto').randomBytes(4).toString('hex')}-${safeName(d.filename)}`;
    await storage.put(key, buf, mime);
    const n = db.prepare('SELECT COUNT(*) AS n FROM count_sheets WHERE job_id = ? AND scan_key IS NOT NULL').get(j.id).n;
    const label = n ? `Paper count ${n + 1}` : 'Paper count';
    const header = { ...fromJob(j, { role: 'office', name: by || 'Documents' }), ...read.header };
    const id = Number(db.prepare('INSERT INTO count_sheets (job_id, label, header, panels, created_by, created_by_name, scan_key, scan_name, scan_mime, scan_read, document_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(j.id, label, JSON.stringify(header), JSON.stringify(read.panels), null, by || 'Documents', key, safeName(d.filename), mime, JSON.stringify(read.info), d.id).lastInsertRowid);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(j.id, 'count_sheet', `${label} (read from ${d.filename})`, by || 'Documents');
    if (typeof pushGrid === 'function') pushGrid(j.id);
    return { id, n: read.n };
  }

  return { PANELS, readDocument };
};
module.exports.parseCount = parseCount;
module.exports.panelForLine = panelForLine;
