// Replace cost: what it would cost to put a new panel on instead of fixing the dents. When the PDR price for a panel
// gets close to that, the shop lowers the count or prices it by hand, so the panel is repaired rather than replaced.
// Suggestions come from three places, best first:
//   1. this job's CCC estimate: a Replace line for the panel (part + body labor + paint labor)
//   2. past jobs on the same make and model (±3 years) that had that panel replaced
//   3. the replace price list (Settings → PDR price chart → Replace prices), imported from a catalog or the shop's own
//      parts history as a CSV
// Office staff and admins only: techs never see dollars.

// The kind of panel, the same on both sides (a left and right fender cost the same)
const PART_OF = { lt_fender: 'fender', rt_fender: 'fender', lf_door: 'front_door', rf_door: 'front_door', lr_door: 'rear_door', rr_door: 'rear_door',
  lt_quarter: 'quarter', rt_quarter: 'quarter', hood: 'hood', roof: 'roof', l_rail: 'rail', r_rail: 'rail', lt_cab: 'cab', rt_cab: 'cab', deck: 'deck' };
const PART_LABEL = { hood: 'Hood', roof: 'Roof', fender: 'Fender', front_door: 'Front door', rear_door: 'Rear door', quarter: 'Quarter', deck: 'Deck lid / lift gate / tail gate', rail: 'Roof rail', cab: 'Cab corner' };
// small parts that name a panel but aren't the panel ("hood insulator", "fender liner", "door moulding")
const NOT_PANEL = /insulat|liner|mould|mldg|molding|emblem|nameplate|label|seal|clip|bracket|hinge|lamp|light|glass|trim|tape|stripe|bolt|screw|nut\b|weather|handle|mirror|garnish|spoiler|rack|antenna|grille|bumper|cap\b|cover\b|strap|stay|latch|lock|actuator|harness|sensor|camera|badge|applique|filler|flare|splash|shield|absorber|reinf|support|striker|stop\b|cushion|bumper|wiper|nozzle|cowl/i;
// what does count as the panel ("hood panel", "fender", "door shell", "outer panel", "roof panel", "lift gate")
const IS_PANEL = /hood|roof|fender|door|quarter|qtr|deck\s*lid|luggage\s*lid|trunk\s*lid|lift\s*gate|liftgate|tail\s*gate|tailgate|rail|cab/i;

const r2 = n => Math.round(n * 100) / 100;
const num = v => { const t = String(v ?? '').replace(/[$,\s]/g, ''); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// "HR-V" = "HRV"; "CR-V EX" matches "CR-V"; a blank make or model on a price list line matches any car
const MAKE_CODES = { merz: 'mercedesbenz', benz: 'mercedesbenz', merc: 'mercedesbenz', lexs: 'lexus', lndr: 'landrover', vw: 'volkswagen', chev: 'chevrolet' };
const sameName = (a, b) => { a = MAKE_CODES[norm(a)] || a; b = MAKE_CODES[norm(b)] || b; return sameName0(a, b); };
const sameName0 = (a, b) => { const x = norm(a), y = norm(b); return !!x && !!y && (x === y || x.startsWith(y) || y.startsWith(x)); };

// The kind of vehicle, for the fallback estimate when the price list has nothing for this car: the shop's own CCC prices
// (part + labor + paint + materials) are averaged per vehicle type and panel, so the count sheet always has something to compare to
const VTYPES = [
  ['truck', 'Truck', /silverado|sierra|\bf-?\d{3}\b|\b[1-5]500\b|ram|tundra|tacoma|ranger|colorado|canyon|frontier|titan|ridgeline|gladiator|maverick|santa cruz|cybertruck|lightning/],
  ['big_suv', 'Large SUV / van', /tahoe|suburban|yukon|escalade|expedition|navigator|sequoia|durango|grand cherokee l|wagoneer|pilot|highlander|explorer|traverse|palisade|telluride|atlas(?! cross)|ascent|enclave|acadia|pathfinder|\bmdx\b|4runner|land cruiser|\bgx\b|\blx\b|qx60|qx80|armada|aviator|odyssey|sienna|pacifica|carnival|\bx5\b|\bx7\b|gls|\bq7\b|xc90|model x|cx-9|cx-90|grand highlander|xt6|lyriq|\bxt5\b/],
  ['small_suv', 'SUV / crossover', /cherokee|rav4|cr-?v|hr-?v|equinox|escape|rogue|tucson|sportage|cx-\d+|tiguan|outback|forester|crosstrek|terrain|\bedge\b|nautilus|corsair|\brdx\b|\bnx\b|\brx\b|\bux\b|murano|santa fe|sorento|blazer|bronco|compass|renegade|wrangler|model y|outlander|eclipse cross|kona|trax|encore|venue|seltos|soul|kicks|corolla cross|envision|\bxt4\b|trailblazer|ecosport|passport|niro|ev6|ioniq 5|mach-e|\bx[1-4]\b|\bq[3-5]\b|\bq8\b|gl[abc]|macan|cayenne|xc[46]0|qx50|qx55|atlas cross|taos|id\.?4|solterra|bz4x|c-hr|venza|countryman|evoque|discovery|defender|stelvio|g[789]0 (?!sedan)|gv\d0/],
];
function vehicleType(make, model) {
  const t = `${make || ''} ${model || ''}`.toLowerCase();
  if (!t.trim()) return null;
  for (const [key, label, re] of VTYPES) if (re.test(t)) return { key, label };
  return { key: 'car', label: 'Car' };
}

// A Replace line on an estimate → { part, panelKey, amount, part_price, labor, paint } or null
function replaceLine(l, section, panelForLine) {
  if (l.removed || l.kind === 'section') return null;
  if (!/replace|repl/i.test(l.operation || '')) return null;
  const price = num(l.part_price);
  if (!price || price <= 0) return null;
  const desc = String(l.description || '');
  if (!IS_PANEL.test(desc) || NOT_PANEL.test(desc)) return null;
  const key = panelForLine(desc, section);
  if (!key || !PART_OF[key]) return null;
  const qty = num(l.quantity) || 1, labor = num(l.labor_amt) || 0, paint = num(l.paint_amt) || 0;
  return { key, part: PART_OF[key], part_price: r2(price * qty), labor: r2(labor), paint: r2(paint), amount: r2(price * qty + labor + paint), description: desc,
    labor_hours: num(l.labor_hours), paint_hours: num(l.paint_hours) };
}
// Every Replace line on one job's estimate, in order (sections tell a front door from a rear door)
function replaceLines(lines, panelForLine) {
  const out = []; let section = '';
  for (const l of lines) {
    if (l.kind === 'section') { section = l.description || ''; continue; }
    const r = replaceLine(l, section, panelForLine); if (r) out.push(r);
  }
  return out;
}

// CSV → rows of strings (handles quotes, commas and line breaks inside quotes)
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ',' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}
// Which part a price list line is for: a part column ("hood", "front door") or the description ("HOOD PANEL", "LT FRONT DOOR SHELL")
function partOf(text) {
  const t = String(text || '').toLowerCase().trim();
  if (!t) return null;
  if (PART_LABEL[t.replace(/\s+/g, '_')]) return t.replace(/\s+/g, '_');
  if (NOT_PANEL.test(t)) return null;
  if (/rail/.test(t)) return 'rail';
  if (/\bcab\b|cab corner/.test(t)) return 'cab';
  if (/hood/.test(t)) return 'hood';
  if (/roof/.test(t)) return 'roof';
  if (/fender/.test(t)) return 'fender';
  if (/quarter|qtr|bed\s*side|bedside/.test(t)) return 'quarter';
  if (/deck|luggage|trunk|lift\s*gate|liftgate|tail\s*gate|tailgate|back\s*door/.test(t)) return 'deck';
  if (/rear\s*door|\b(lr|rr)\b.*door|door.*\brear\b/.test(t)) return 'rear_door';
  if (/door/.test(t)) return 'front_door';
  return null;
}
// Header names people use, to our fields
const COLS = {
  make: /^(make|mfr|manufacturer|brand)$/, model: /^(model)$/, year: /^(year|yr|model ?year)$/, year_from: /^(year ?from|from ?year|start ?year|years? ?start)$/, year_to: /^(year ?to|to ?year|end ?year|thru|through)$/,
  part: /^(part|panel|part ?type|category)$/, description: /^(desc|description|part ?name|name|item)$/, part_no: /^(part ?(no|num|number|#)|oem ?(no|number|#)|sku)$/,
  part_price: /^(part ?price|price|list ?price|list|cost|part ?cost|msrp|amount)$/, labor: /^(labor|body ?labor|labor ?\$|labor ?amount)$/, paint: /^(paint|refinish|paint ?labor|refinish ?labor|paint ?\$)$/,
  labor_hours: /^(labor ?(hours|hrs|hr|h)|body ?(hours|hrs|hr|h)|body ?labor ?(hours|hrs))$/, paint_hours: /^(paint ?(hours|hrs|hr|h)|refinish ?(hours|hrs|hr|h)|paint ?labor ?(hours|hrs))$/,
  ri_hours: /^(r ?& ?i ?(hours|hrs|hr|h)|ri ?(hours|hrs))$/, includes: /^(includes|r ?& ?i ?items|r ?& ?i ?detail|includes ?detail)$/,
  total: /^(total|replace ?cost|replace|total ?cost|max ?replace ?cost)$/, date: /^(date|invoice ?date|replaced|replaced ?on)$/,
};
function importRows(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('The file needs a header row and at least one price');
  const head = rows[0].map(h => String(h).trim().toLowerCase().replace(/[_.]+/g, ' ').replace(/\s+/g, ' '));
  const at = {}; for (const [k, re] of Object.entries(COLS)) { const i = head.findIndex(h => re.test(h)); if (i >= 0) at[k] = i; }
  if (at.part === undefined && at.description === undefined) throw new Error('Add a "Part" or "Description" column (hood, fender, front door …)');
  if (at.part_price === undefined && at.total === undefined) throw new Error('Add a "Part price" or "Total" column');
  const hrs = v => { const n = num(v); return n === null || n < 0 || n > 500 ? null : n; };
  const out = [], skipped = [];
  rows.slice(1).forEach((r, i) => {
    const g = k => at[k] === undefined ? '' : String(r[at[k]] ?? '').trim();
    const part = partOf(g('part')) || partOf(g('description'));
    const part_price = num(g('part_price')), labor = num(g('labor')), paint = num(g('paint'));
    const labor_hours = hrs(g('labor_hours')), paint_hours = hrs(g('paint_hours')), ri_hours = hrs(g('ri_hours'));
    const hasHours = labor_hours !== null || paint_hours !== null || ri_hours !== null;
    let total = num(g('total'));
    if (!total && part_price) total = r2(part_price + (labor || 0) + (paint || 0));
    const yr = s => { const m = String(s).match(/(19|20)\d{2}/); return m ? Number(m[0]) : null; };
    let year_from = yr(g('year_from')), year_to = yr(g('year_to'));
    const y = g('year'); const span = y.match(/((?:19|20)\d{2})\s*[-–to]+\s*((?:19|20)\d{2})/);
    if (span) { year_from = Number(span[1]); year_to = Number(span[2]); } else if (yr(y)) { year_from = year_from || yr(y); year_to = year_to || yr(y); }
    if (!part || !total) { skipped.push(i + 2); return; }
    out.push({ make: g('make').slice(0, 40) || null, model: g('model').slice(0, 60) || null, year_from, year_to, part, description: g('description').slice(0, 120) || null,
      part_no: g('part_no').slice(0, 40) || null, part_price, labor, paint, total: r2(total), part_only: !labor && !paint && !hasHours && !num(g('total')), date: g('date').slice(0, 20) || null,
      labor_hours, paint_hours, ri_hours, includes: g('includes').slice(0, 400) || null });
  });
  return { rows: out, skipped };
}

module.exports = function replacecost({ db, route, send, readRaw, HttpError, loadJob, panelForLine, chart = () => ({}) }) {
  db.exec(`CREATE TABLE IF NOT EXISTS replace_prices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    make TEXT, model TEXT, year_from INTEGER, year_to INTEGER, part TEXT NOT NULL,
    description TEXT, part_no TEXT, part_price REAL, labor REAL, paint REAL, total REAL NOT NULL, part_only INTEGER NOT NULL DEFAULT 0,
    price_date TEXT, source TEXT, created_by TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_replace_prices_part ON replace_prices(part);`);
  // hours from CCC (body labor to replace the panel, refinish incl. clear coat, R&I of what comes off with it): priced at the
  // shop's rates when shown, so changing a rate in the price chart reprices the whole list
  { const have = db.prepare('PRAGMA table_info(replace_prices)').all().map(c => c.name);
    for (const c of ['labor_hours REAL', 'paint_hours REAL', 'ri_hours REAL', 'includes TEXT']) if (!have.includes(c.split(' ')[0])) db.exec(`ALTER TABLE replace_prices ADD COLUMN ${c}`); }
  // A price list row in dollars at the shop's rates: part + body labor (replace + R&I) + paint labor + paint materials
  function priced(p, ch = chart()) {
    const hasHours = p.labor_hours !== null && p.labor_hours !== undefined || p.paint_hours !== null && p.paint_hours !== undefined || p.ri_hours !== null && p.ri_hours !== undefined;
    if (!hasHours) return { part_price: p.part_price, labor: p.labor, paint: p.paint, materials: null, total: p.total, part_only: !!p.part_only, hours: null };
    const body = Number(ch.body_rate) || 0, paintR = Number(ch.paint_rate) || 0, mat = Number(ch.materials_rate) || 0;
    const lh = Number(p.labor_hours) || 0, rh = Number(p.ri_hours) || 0, ph = Number(p.paint_hours) || 0;
    const labor = r2((lh + rh) * body), paint = r2(ph * paintR), materials = r2(ph * mat);
    return { part_price: p.part_price, labor, paint, materials, total: r2((p.part_price || 0) + labor + paint + materials), part_only: false,
      hours: { labor: lh, ri: rh, paint: ph, body_rate: body, paint_rate: paintR, materials_rate: mat, includes: p.includes || null } };
  }
  const STAFF = ['admin', 'office'];

  // The estimate lines for a job: its repair order, or the latest imported estimate when there's no repair order yet
  function jobLines(jobId) {
    const lines = db.prepare('SELECT kind, description, operation, part_price, quantity, labor_hours, labor_amt, paint_hours, paint_amt, removed FROM ro_lines WHERE job_id = ? ORDER BY sort, id').all(jobId);
    if (lines.length) return lines.filter(l => !l.removed);
    const est = db.prepare('SELECT lines FROM ro_estimates WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(jobId);
    return est ? JSON.parse(est.lines || '[]') : [];
  }

  // How long replacing each kind of panel usually takes, from the Replace lines on the shop's own CCC estimates:
  // the median body and paint hours per part (needs 2 or more estimates for that part)
  let HOURS = null, HOURS_AT = 0;
  function typicalHours() {
    if (HOURS && Date.now() - HOURS_AT < 10 * 60e3) return HOURS;
    const jobs = db.prepare("SELECT DISTINCT job_id FROM ro_lines WHERE part_price > 0 AND removed = 0 AND operation LIKE '%epl%'").all();
    const by = {};
    for (const { job_id } of jobs) for (const r of replaceLines(jobLines(job_id), panelForLine)) {
      if (!r.labor_hours && !r.paint_hours) continue;
      (by[r.part] ||= []).push([r.labor_hours || 0, r.paint_hours || 0]);
    }
    const med = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
    HOURS = {};
    for (const [part, list] of Object.entries(by)) if (list.length >= 2) HOURS[part] = { labor: Math.round(med(list.map(x => x[0])) * 10) / 10, paint: Math.round(med(list.map(x => x[1])) * 10) / 10, estimates: list.length };
    HOURS_AT = Date.now();
    return HOURS;
  }

  // Average all-in replace cost per vehicle type and panel, from every price list row that has CCC hours
  // (the middle value, so one odd job doesn't move it); needs 3 or more prices. Recomputed at the current rates.
  function averages(ch = chart()) {
    const by = {};
    for (const p of db.prepare('SELECT * FROM replace_prices WHERE labor_hours IS NOT NULL OR paint_hours IS NOT NULL OR ri_hours IS NOT NULL').all()) {
      const vt = vehicleType(p.make, p.model); if (!vt) continue;
      const pr = priced(p, ch); if (!pr.total) continue;
      for (const k of [vt.key, 'all']) (by[`${k}|${p.part}`] ||= []).push(pr.total);
    }
    const out = {};
    for (const [k, list] of Object.entries(by)) {
      if (list.length < 3) continue;
      const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
      out[k] = { amount: Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2), low: Math.round(s[0]), high: Math.round(s[s.length - 1]), n: s.length };
    }
    return out;
  }
  const TYPE_LABEL = Object.fromEntries([...VTYPES.map(v => [v[0], v[1]]), ['car', 'Car'], ['all', 'All vehicles']]);

  // Suggested replace costs for each panel of a sheet, best first
  function hints(job, header, chart = {}) {
    const hours = typicalHours(), bodyRate = Number(chart.body_rate) || 0, paintRate = Number(chart.paint_rate) || 0;
    const make = header.make || job.cust_make || '', model = header.model || job.cust_model || '';
    const year = Number(String(header.year || job.cust_year || '').match(/(19|20)\d{2}/)?.[0]) || null;
    const byPart = {}; const add = (part, h) => (byPart[part] ||= []).push(h);
    const fmt = r => ({ part_price: r.part_price, labor: r.labor, paint: r.paint });
    // 1. this job's estimate (the exact side and panel)
    const mine = {};
    for (const r of replaceLines(jobLines(job.id), panelForLine)) (mine[r.key] ||= []).push({ source: 'estimate', amount: r.amount, ...fmt(r), label: 'This job\'s estimate', detail: r.description });
    // 2. past jobs on the same make and model
    if (make && model) {
      const jobs = db.prepare(`SELECT DISTINCT j.id, j.job_no, j.cust_make, j.cust_model, j.cust_year, j.vehicle, l.created_at FROM ro_lines l JOIN jobs j ON j.id = l.job_id
        WHERE l.job_id != ? AND l.part_price > 0 AND l.removed = 0 AND (l.operation LIKE '%epl%') ORDER BY l.id DESC LIMIT 400`).all(job.id);
      const seen = new Set();
      for (const j of jobs) {
        if (seen.has(j.id)) continue; seen.add(j.id);
        const vparts = String(j.vehicle || '').trim().split(/\s+/);
        const jm = j.cust_make || (/^\d{4}$/.test(vparts[0]) ? vparts[1] : vparts[0]) || '', jmod = j.cust_model || (/^\d{4}$/.test(vparts[0]) ? vparts.slice(2) : vparts.slice(1)).join(' ');
        if (!sameName(jm, make) || !sameName(jmod, model)) continue;
        const jy = Number(j.cust_year) || Number(vparts[0]) || null;
        if (year && jy && Math.abs(jy - year) > 3) continue;
        for (const r of replaceLines(jobLines(j.id), panelForLine)) add(r.part, { source: 'history', amount: r.amount, ...fmt(r), label: `Job ${j.job_no || 1000 + j.id}${jy ? ` · ${jy}` : ''} ${jm} ${jmod}`.trim(), detail: r.description, job_id: j.id, when: j.created_at });
      }
    }
    // 3. the price list (a blank make, model or year matches any car)
    for (const p of db.prepare('SELECT * FROM replace_prices').all()) {
      if (p.make && !sameName(p.make, make)) continue;
      if (p.model && !sameName(p.model, model)) continue;
      // a price for one model year (e.g. from CCC's Parts Detail) fits ±2 years; a range fits only the range
      const single = p.year_from && p.year_from === p.year_to, slack = single ? 2 : 0;
      if (year && ((p.year_from && year < p.year_from - slack) || (p.year_to && year > p.year_to + slack))) continue;
      const yearGap = year && single ? Math.abs(year - p.year_from) : 0;
      if (!make && (p.make || p.model)) continue;
      // a part price with no labor or paint: add the usual hours for this part at the shop's rates
      const pr = priced(p, chart);
      let amount = pr.total, labor = pr.labor, paint = pr.paint, part_only = pr.part_only, est = null;
      const h = hours[p.part];
      if (part_only && h && (bodyRate || paintRate)) {
        labor = r2(h.labor * bodyRate); paint = r2(h.paint * paintRate); amount = r2((p.part_price || p.total) + labor + paint); part_only = false;
        est = { labor_hours: h.labor, paint_hours: h.paint, body_rate: bodyRate, paint_rate: paintRate, estimates: h.estimates };
      }
      add(p.part, { source: 'list', amount, part_price: p.part_price, labor, paint, materials: pr.materials, hours: pr.hours, part_only, est,
        label: `Price list${p.make || p.model ? ` · ${[p.year_from && p.year_to && p.year_from !== p.year_to ? `${p.year_from}–${p.year_to}` : p.year_from || '', p.make, p.model].filter(Boolean).join(' ')}` : ' · any car'}`,
        detail: [p.description, p.part_no && `#${p.part_no}`].filter(Boolean).join(' '), specific: (p.make ? 10 : 0) + (p.model ? 10 : 0) + (p.year_from ? 5 - yearGap : 0), when: p.price_date || p.created_at });
    }
    // 4. no price for this car: the average for its kind of vehicle (or for every vehicle), marked as an estimate
    const vt = vehicleType(make, model), avg = averages(chart);
    for (const part of Object.keys(PART_LABEL)) {
      const t = vt && avg[`${vt.key}|${part}`] ? vt.key : avg[`all|${part}`] ? 'all' : null; if (!t) continue;
      const a = avg[`${t}|${part}`];
      (byPart[part] ||= []).push({ source: 'average', amount: a.amount, estimate: true, label: `Est. ${t === 'all' ? 'all-vehicle' : TYPE_LABEL[t]} average`,
        detail: `Middle of ${a.n} all-in CCC replace prices for ${t === 'all' ? 'all vehicles' : 'the ' + TYPE_LABEL[t] + ' type'} (${'$' + a.low.toLocaleString()}–${'$' + a.high.toLocaleString()}) at today's rates`, range: [a.low, a.high], n: a.n });
    }
    const RANK = { estimate: 0, history: 1, list: 2, average: 3 };
    const out = {};
    for (const [key, part] of Object.entries(PART_OF)) {
      const list = [...(mine[key] || []), ...(byPart[part] || []).sort((a, b) => a.source !== b.source ? RANK[a.source] - RANK[b.source] : (b.specific || 0) - (a.specific || 0) || String(b.when || '').localeCompare(String(a.when || '')))];
      // keep the vehicle-type average when nothing above it is a full replace cost (part + labor + paint)
      const top = list.filter(x => x.source !== 'average').slice(0, 4), av = list.find(x => x.source === 'average');
      if (av && !top.some(x => !x.part_only && x.amount > 0)) top.push(av);
      if (top.length) out[key] = top;
    }
    return out;
  }
  // The replace cost to compare against when the office hasn't typed or picked one: the best hint that's a full
  // replace cost (not a part price alone) — a real CCC price for this car when there is one, else the vehicle-type average
  function auto(job, header, ch = chart()) {
    const h = hints(job, header, ch), out = {};
    for (const [key, list] of Object.entries(h)) { const b = list.find(x => !x.part_only && x.amount > 0); if (b) out[key] = { amount: b.amount, label: b.label, estimate: !!b.estimate }; }
    return out;
  }
  // ---- the price list ----
  route('GET', '/api/replace-prices', STAFF, (req, res) => {
    const ch = chart(), rows = db.prepare('SELECT * FROM replace_prices ORDER BY make, model, year_from, part').all().map(r => ({ ...r, ...priced(r, ch) }));
    send(res, 200, { parts: PART_LABEL, count: rows.length, rows: rows.slice(0, 2000), hours: typicalHours(), with_hours: rows.filter(r => r.hours).length,
      averages: averages(ch), types: TYPE_LABEL });
  });
  // A CSV: Make, Model, Year (or Year from / Year to), Part or Description, Part #, Part price, Labor, Paint, Total,
  // and/or hours from CCC: Labor hours, Paint hours (refinish incl. clear coat), R&I hours, Includes
  route('POST', '/api/replace-prices/import', ['admin'], async (req, res, p, me, url) => {
    const text = (await readRaw(req, 10e6)).toString('utf8');
    let r; try { r = importRows(text); } catch (e) { throw new HttpError(400, e.message); }
    if (!r.rows.length) throw new HttpError(400, `No prices could be read${r.skipped.length ? ` (rows ${r.skipped.slice(0, 10).join(', ')}${r.skipped.length > 10 ? '…' : ''} had no part or price)` : ''}`);
    const source = String(url.searchParams.get('source') || url.searchParams.get('filename') || 'import').slice(0, 80);
    if (url.searchParams.get('replace') === '1') db.prepare('DELETE FROM replace_prices').run();
    const ins = db.prepare('INSERT INTO replace_prices (make, model, year_from, year_to, part, description, part_no, part_price, labor, paint, total, part_only, price_date, source, created_by, labor_hours, paint_hours, ri_hours, includes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    db.exec('BEGIN'); try { for (const x of r.rows) ins.run(x.make, x.model, x.year_from, x.year_to, x.part, x.description, x.part_no, x.part_price, x.labor, x.paint, x.total, x.part_only ? 1 : 0, x.date, source, me.name, x.labor_hours, x.paint_hours, x.ri_hours, x.includes); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    send(res, 201, { added: r.rows.length, skipped: r.skipped, part_only: r.rows.filter(x => x.part_only).length, with_hours: r.rows.filter(x => x.labor_hours !== null || x.paint_hours !== null || x.ri_hours !== null).length });
  });
  route('DELETE', '/api/replace-prices', ['admin'], (req, res) => { const n = db.prepare('DELETE FROM replace_prices').run().changes; send(res, 200, { deleted: n }); });
  route('DELETE', '/api/replace-prices/:id', ['admin'], (req, res, p) => { db.prepare('DELETE FROM replace_prices WHERE id = ?').run(Number(p.id)); send(res, 200, { ok: true }); });

  return { hints, auto, averages, PART_OF };
};
module.exports.importRows = importRows;
module.exports.replaceLines = replaceLines;
module.exports.partOf = partOf;
module.exports.vehicleType = vehicleType;
