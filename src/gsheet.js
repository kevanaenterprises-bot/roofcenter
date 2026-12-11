// Two-way link with the company's Google Sheet, through a small Apps Script that lives in the sheet
// (gsheet/DentCenterSync.gs). The script and Dent Center share a secret.
//
//  Sheet → Dent Center: someone edits a job row (JOB NUMBER tabs) or a car's info rows 1–4 (RENTAL tabs);
//    the script posts the edited cells to /api/integrations/gsheet. Only the edited cells are applied.
//  Dent Center → Sheet: any change to a job or a fleet car is queued, batched for a moment, and posted to
//    the script's web app URL. Only the fields that changed since the last sync are sent (a snapshot per
//    job/car remembers what the sheet last had), so nobody's typing in other cells is overwritten.
//    Signed rental drop-off / return reports also fill in that day's block on the RENTAL tab.
//  Car stage <-> color of the car's cells in today's block on the RENTAL tab (Arizona cars only):
//    green = Detailed, pink (magenta) = Reserved, red = At Customer, blue = Shop Use (employee driving), orange = Dirty,
//    yellow = Out of Service.
//    A stage change in Dent Center recolors today's cells; recoloring them on the sheet sets the stage
//    (the script checks every 5 minutes and when Google reports a format change).
//  Rental log <-> the car's day block on the RENTAL tab: DATE OUT, DATE IN, FUEL OUT, FUEL IN, MILEAGE,
//    CUSTOMER, JOB # — typing in either place updates the other (sheet script version 7 and later).
//  "Sync everything" (from the sheet's Dent Center menu) merges both sides once: sheet values win where
//    the sheet has something, Dent Center fills in what the sheet is missing, and new rows/cars are added.
const crypto = require('node:crypto');

// Normalized sheet header -> Dent Center job field
const JOB_HEADERS = {
  'JOB NUMBER': 'job_no', 'JOB#': 'job_no', 'FIRST NAME': 'first_name', 'LAST NAME': 'last_name', 'VEHICLE': 'vehicle',
  'VEHICLE PLATE NUMBER': 'cust_plate', 'PLATE': 'cust_plate', 'VIN': 'cust_vin', 'VIN#': 'cust_vin', 'NOTES': 'notes', 'ADDRESS': 'address',
  'CITY': 'city', 'STATE': 'st', 'ST': 'st', 'ZIP': 'zip', 'PHONE': 'customer_phone', 'EMAIL': 'customer_email',
  'SALES MAN': 'salesperson', 'SALESMAN': 'salesperson', 'SALES PERSON': 'salesperson', 'NO': 'sheet_no',
  'PREMIUM': 'deductible', 'DEDUCTIBLE': 'deductible', 'INSURANCE': 'insurance', 'POLICY#': 'policy_no', 'RENTAL': 'rental_vehicle_id',
  'CLAIM#': 'claim_number', 'DATE IN': 'date_in', 'DOL': 'dol', '1ST/2ND': 'adjuster_visit', 'ASSISTANT': 'assistant',
  'SCOPED BY': 'scoped_by', 'TECH': 'tech', 'ESTIMATE WRITTEN BY': 'estimate_by', 'CURRENT TASK STATUS': 'task_status', 'CAR STATUS': 'task_status', 'PAPERWORK STATUS': 'paperwork_status',
  'INSURANCE NOTES': 'insurance_notes', 'PAYMENT STATUS': 'payment_status',
  'RENTAL COV': 'rental_coverage', 'RENTAL COVERAGE': 'rental_coverage', 'COMPLETED': 'completed', 'DNP': 'dnp',
  'STARTED': 'started', 'START DATE': 'started', 'TRIM OUT': 'trim_out', 'B/S': 'bs', 'WASH/INSPECT': 'wash_inspect', 'RTD': 'rtd', 'GONE': 'gone', 'COME BACK': 'come_back',
  'DELIVERY NOTES': 'delivery_notes', 'CHECKS RECEIVED': 'checks_received', 'RENTAL PAYMENT': 'rental_payment',
  'PARTS ORDERED': 'parts_ordered', 'PARTS ETA': 'parts_eta', 'RENTAL DAYS': 'rental_days', 'RETURN DATE': 'return_date', 'ADJUSTER': 'adj_name', 'ADJ PHONE': 'adj_phone',
  'ADJ EMAIL': 'adj_email', 'RO#': 'ro_number', 'ESTIMATE $': 'estimate_total', 'PICKUP DATE': 'scheduled_date',
};
const normHeader = h => String(h ?? '').toUpperCase().replace(/\s+/g, ' ').replace(/\s*([\/#$])\s*/g, '$1').replace(/\$$/, ' $').trim();
const SYNC_KEYS = [...new Set(Object.values(JOB_HEADERS))];
const READ_ONLY = new Set(['rental_days', 'parts_ordered', 'parts_eta']); // Dent Center works these out
const COMPUTED = READ_ONLY; // taken from the Customers sheet row (gridRow), not the jobs table
const DATE_KEYS = new Set(['started', 'date_in', 'dol', 'completed', 'trim_out', 'bs', 'wash_inspect', 'rtd', 'gone', 'come_back', 'checks_received', 'rental_payment', 'return_date', 'scheduled_date']);
const YESNO_KEYS = new Set(['rental_coverage', 'dnp']);
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTHS_LONG = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const TZ = process.env.TZ || 'America/Phoenix';
// Car stage <-> the fill color of the car's cells in today's block on the RENTAL tab
const STAGE_COLOR = { detailed: 'green', assigned: 'pink', at_customer: 'red', shop_use: 'blue', dirty: 'orange', oos: 'yellow' };
const COLOR_STAGE = Object.fromEntries(Object.entries(STAGE_COLOR).map(([k, v]) => [v, k]));
const STAGE_SCRIPT = 6; // the sheet's script understands car colors from this version on
const RTW_SCRIPT = 8;   // the RTW tab from this version on
const RET_SCRIPT = 9;   // the RETURNS tab from this version on
const DAYS_SCRIPT = 7;  // … and rental log lines (a car's day block) from this version on
// Day block row label on the sheet <-> rental log field
const DAY_LABELS = { 'DATE OUT': 'date_out', 'DATE IN': 'date_in', 'FUEL OUT': 'fuel_out', 'FUEL IN': 'fuel_in', 'MILEAGE': 'mileage', 'CUSTOMER': 'customer', 'JOB#': 'job_no', 'JOB NUMBER': 'job_no' };
const dayLabel = l => DAY_LABELS[String(l ?? '').toUpperCase().replace(/\s+/g, ' ').replace(/\s*#\s*/g, '#').trim()];
const LABEL_OF = { date_out: 'DATE OUT', date_in: 'DATE IN', fuel_out: 'FUEL OUT', fuel_in: 'FUEL IN', mileage: 'MILEAGE', customer: 'CUSTOMER', job_no: 'JOB#' };
const localDate = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });

// ---- reading values that came from the sheet ----
// The script sends dates as { t: 'date', v: 'YYYY-MM-DD' }, everything else as plain numbers/strings
function sheetDate(x) {
  if (x && typeof x === 'object' && x.t === 'date') return x.v;
  const s = String(x ?? '').trim();
  if (!s) return '';
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : Number(localDate(Date.now()).slice(0, 4));
    return `${y}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  }
  return null; // not a date — don't touch the field
}
const plain = x => (x && typeof x === 'object' ? x.v : x);
const text = x => { const v = plain(x); return v === null || v === undefined ? '' : (typeof v === 'number' && Number.isInteger(v) ? String(v) : String(v)).trim(); };
const sameText = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim().toUpperCase() === String(b ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

module.exports = function gsheet(d) {
  const { db } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS gsheet_sync (kind TEXT NOT NULL, ref_id INTEGER NOT NULL, snapshot TEXT, PRIMARY KEY (kind, ref_id))`);
  const setting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
  const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v == null ? '' : String(v));
  const secret = () => process.env.GSHEET_SECRET || setting('gsheet_secret');
  const scriptUrl = () => process.env.GSHEET_URL || setting('gsheet_url');
  const enabled = () => !!(secret() && scriptUrl());
  // Nothing goes to the sheet until the first "Sync everything" has lined both sides up
  const sending_on = () => enabled() && !!setting('gsheet_last_full');
  const getSnap = (kind, id) => { try { return JSON.parse(db.prepare('SELECT snapshot FROM gsheet_sync WHERE kind = ? AND ref_id = ?').get(kind, id)?.snapshot || 'null'); } catch { return null; } };
  const putSnap = (kind, id, snap) => db.prepare('INSERT INTO gsheet_sync (kind, ref_id, snapshot) VALUES (?, ?, ?) ON CONFLICT(kind, ref_id) DO UPDATE SET snapshot = excluded.snapshot').run(kind, id, JSON.stringify(snap));
  const vehicleByUnit = unit => db.prepare('SELECT * FROM vehicles WHERE upper(unit) = upper(?)').get(unit);
  const appUrl = () => (process.env.APP_URL || 'https://' + (process.env.RAILWAY_PUBLIC_DOMAIN || 'dentcenter-production.up.railway.app')).replace(/\/+$/, '');
  // Parts orders (PARTS tab) and the parts catalog (PARTS CATALOG tab): src/gsheet-parts.js
  const GP = require('./gsheet-parts')({ db, normHeader, text, plain, sheetDate, getSnap, putSnap, appUrl, returns: d.returns });
  // Direct Sheets API access (service account) and the GONE ⇄ DELIVERED row move: src/gsheet-api.js, src/gsheet-delivered.js
  const API = d.sheetsApi || require('./gsheet-api')();
  const DELIV = require('./gsheet-delivered')({ db, api: API, normHeader, busy: () => sending || queue.jobs.size > 0 });
  // Rental log lines → the car's day block on the RENTAL tab, straight through the API: src/gsheet-rental.js
  const RENT = require('./gsheet-rental')({ api: API });
  const LOCK = require('./gsheet-rentallock')({ api: API, setting, setSetting });
  // the lock is re-checked every hour, so a new month's RENTAL tab is locked too
  if (!d.noTimers) {
    const relock = () => { if (LOCK.on()) LOCK.apply().catch(e => console.warn('[gsheet] locking the RENTAL tabs:', e.message)); };
    setTimeout(relock, 30e3).unref?.(); setInterval(relock, 60 * 60e3).unref?.();
  }
  // Locked RENTAL tabs: what the sheet sent from them is ignored, and Dent Center's values are sent back over it
  function revertCars(list) {
    if (!sending_on()) return;
    for (const c of list || []) {
      const h = parseCarHeader(text(c && c.header)); const v = h && vehicleByUnit(h.unit); if (!v) continue;
      db.prepare("DELETE FROM gsheet_sync WHERE kind = 'car' AND ref_id = ?").run(v.id); queue.cars.add(v.id);
    }
    schedule(3000);
  }
  function revertDays(list) {
    if (!sending_on()) return;
    for (const it of list || []) {
      const h = parseCarHeader(text(it && it.header)); const v = h && vehicleByUnit(h.unit); if (!v) continue;
      const row = db.prepare('SELECT id FROM rental_log WHERE vehicle_id = ? AND day = ?').get(v.id, String(it.date || ''));
      if (row) { db.prepare("DELETE FROM gsheet_sync WHERE kind = 'rlog' AND ref_id = ?").run(row.id); queue.days.add(row.id); }
    }
    schedule(3000);
  }
  const LOCKED_NOTE = 'The RENTAL tabs are read-only: change this in Dent Center';

  // ---------- Dent Center values -> what goes in a sheet cell ----------
  function jobCells(j) {
    const g = d.gridRow(j.id) || {};
    const out = {};
    for (const k of SYNC_KEYS) {
      let v = COMPUTED.has(k) ? g[k] : j[k];
      if (k === 'rental_vehicle_id') {
        const car = j.rental_vehicle_id && db.prepare('SELECT unit, year, make, model FROM vehicles WHERE id = ?').get(j.rental_vehicle_id);
        out[k] = { t: 'text', v: car ? [car.unit, car.year, car.make, car.model].filter(Boolean).join(' ').toUpperCase() : '', ref: j.rental_vehicle_id || null };
        continue;
      }
      if (v === null || v === undefined || v === '') { out[k] = { t: 'text', v: '' }; continue; }
      if (DATE_KEYS.has(k)) out[k] = { t: 'date', v: String(v).slice(0, 10) };
      else if (k === 'deductible' && /^\$?[\d,]+(\.\d+)?$/.test(String(v).trim())) out[k] = { t: 'number', v: Number(String(v).replace(/[$,]/g, '')) };
      else if ((k === 'sheet_no' || k === 'rental_days') && /^\d+$/.test(String(v))) out[k] = { t: 'number', v: Number(v) };
      else out[k] = { t: 'text', v: String(v) };
    }
    return out;
  }
  const cellKey = c => (c.ref !== undefined ? 'ref:' + (c.ref || '') : c.t + ':' + String(c.v ?? ''));
  function monthTab(j) {
    const dt = j.date_in || (j.created_at ? localDate(j.created_at.replace(' ', 'T') + 'Z') : localDate(Date.now()));
    return `${MONTHS[Number(dt.slice(5, 7)) - 1]} ${dt.slice(2, 4)}`;
  }

  // Cars: what's on rows 1–4 of the car's column on the RENTAL tab
  function carCells(v) {
    const num = /^DC\s*(\d+)$/i.test(v.unit) ? v.unit.replace(/^DC\s*/i, '') : v.unit;
    const [plate, st] = String(v.plate || '').trim().split(/\s+(?=[A-Z]{2}$)/);
    const reg = v.registration_due ? `${Number(v.registration_due.slice(5, 7))}/${v.registration_due.slice(2, 4)}` : '';
    return {
      header: `DC${num} ${[v.year, v.color, v.make, v.model].filter(Boolean).join(' ')}`.toUpperCase(),
      tag: plate ? `${st ? st + ' ' : ''}TAG# ${plate}${reg ? ' EXP ' + reg : ''}` : '',
      vin: v.vin || '', toll: v.toll_tag || '',
      stage: v.status === 'retired' ? '' : (STAGE_COLOR[v.stage] || ''),
    };
  }
  const scriptVersion = () => Number(setting('gsheet_script_version') || 0);
  const noteVersion = n => {
    if (!(Number(n) > 0) || Number(n) === scriptVersion()) return;
    const was = scriptVersion();
    setSetting('gsheet_script_version', Number(n));
    // the sheet just learned rental log lines: send the last 6 weeks it hasn't had
    if (was < DAYS_SCRIPT && Number(n) >= DAYS_SCRIPT && sending_on()) {
      const since = new Date(Date.now() - 42 * 86400000).toISOString().slice(0, 10);
      for (const r of db.prepare('SELECT id FROM rental_log WHERE day >= ?').all(since)) queue.days.add(r.id);
      schedule(3000);
    }
  };
  // Snapshot for a car after the sheet sent us its info rows: the stage stays as it was, so it still goes if it hadn't
  const carSnap = (v, num, prev) => { const c = { ...carCells(v), num }; if (prev && 'stage' in prev) c.stage = prev.stage; else delete c.stage; return c; };
  const carNumber = v => (/^DC\s*(\d+)$/i.test(v.unit) ? v.unit.replace(/^DC\s*/i, '') : v.unit);

  // ---------- outgoing queue (Dent Center -> sheet) ----------
  // deletes are kept in settings too, so a restart (or a sheet script that still needs updating) doesn't lose them
  const queue = { jobs: new Set(), cars: new Set(), days: new Set(), logs: [], deletes: (() => { try { return JSON.parse(setting('gsheet_pending_deletes') || '[]'); } catch { return []; } })(),
    rows: new Set(), // 'partreq:12' / 'partcat:40' — parts rows to write
    rowDeletes: (() => { try { return JSON.parse(setting('gsheet_pending_row_deletes') || '[]'); } catch { return []; } })() };
  const saveDeletes = () => { setSetting('gsheet_pending_deletes', JSON.stringify(queue.deletes)); setSetting('gsheet_pending_row_deletes', JSON.stringify(queue.rowDeletes)); };
  let timer = null, sending = false, quiet = 0;
  const schedule = (ms = 1500) => { if (!sending_on()) return; clearTimeout(timer); timer = setTimeout(flush, ms); };
  // While applying an edit that came from the sheet, don't echo it back
  function fromSheet(fn) { quiet++; try { return fn(); } finally { quiet--; } }
  // RTW rows only go to the sheet once its script handles the RTW tab and a "Sync everything" has matched its rows to
  // jobs (before that, an RTW row Dent Center sent would be added again at the bottom of the tab)
  const rtw_on = () => sending_on() && scriptVersion() >= RTW_SCRIPT && !!setting('gsheet_rtw_full');
  function jobChanged(id) { DELIV.check(id); if (quiet || !sending_on()) return; queue.jobs.add(id); if (rtw_on()) queue.rows.add('rtw:' + id); schedule(); }
  function rtwChanged(id) { if (quiet || !rtw_on()) return; queue.rows.add('rtw:' + id); schedule(); }
  // Parts returns → the RETURNS tab (made by the version 9 script). A return canceled in Dent Center: its row goes.
  const ret_on = () => sending_on() && scriptVersion() >= RET_SCRIPT;
  function returnChanged(id, gone) {
    if (gone) {
      db.prepare("DELETE FROM gsheet_sync WHERE kind = 'partret' AND ref_id = ?").run(id);
      queue.rows.delete('partret:' + id);
      if (ret_on()) { queue.rowDeletes.push({ tab: GP.RET_TAB, id }); saveDeletes(); schedule(500); }
      return;
    }
    if (quiet || !ret_on()) return; queue.rows.add('partret:' + id); schedule();
  }
  function carChanged(id) { if (quiet || !sending_on()) return; queue.cars.add(id); schedule(); }
  function dayChanged(id) { if (quiet || !sending_on()) return; queue.days.add(id); schedule(); }
  function partReqChanged(id) { if (quiet || !sending_on()) return; queue.rows.add('partreq:' + id); schedule(); }
  function catChanged(id) { if (quiet || !sending_on()) return; queue.rows.add('partcat:' + id); schedule(); }
  // A catalog part deleted in Dent Center: its row on the PARTS CATALOG tab goes too
  function catDeleted(id) {
    db.prepare("DELETE FROM gsheet_sync WHERE kind = 'partcat' AND ref_id = ?").run(id);
    queue.rows.delete('partcat:' + id);
    if (!sending_on()) return;
    queue.rowDeletes.push({ tab: GP.CAT_TAB, id }); saveDeletes(); schedule(500);
  }
  // A job deleted in Dent Center: its row is deleted from the sheet too (needs the version 2 script)
  function jobDeleted(job) {
    if (!job) return;
    db.prepare("DELETE FROM gsheet_sync WHERE kind = 'job' AND ref_id = ?").run(job.id);
    queue.jobs.delete(job.id);
    if (!job.job_no || !sending_on()) return;
    if (!queue.deletes.includes(job.job_no)) queue.deletes.push(job.job_no);
    saveDeletes();
    schedule(500);
  }

  function buildJobPush(id) {
    const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    if (!j || !j.job_no) return null;
    const cells = jobCells(j), snap = getSnap('job', id);
    const fields = {};
    for (const [k, c] of Object.entries(cells)) if (!snap || cellKey(snap[k] || { t: 'text', v: '' }) !== cellKey(c)) fields[k] = c;
    if (!Object.keys(fields).length) return null;
    const oldNo = snap?.job_no?.v && snap.job_no.v !== j.job_no ? snap.job_no.v : null;
    // skip: fields the sheet refused (e.g. not one of a dropdown's choices) — keep the old snapshot for those, so they go again next time
    return { item: { job_no: j.job_no, old_job_no: oldNo, tab: monthTab(j), fields }, commit: (skip = []) => {
      if (!skip.length) return putSnap('job', id, cells);
      const keep = { ...cells };
      for (const k of skip) { if (snap && k in snap) keep[k] = snap[k]; else delete keep[k]; }
      putSnap('job', id, keep);
    } };
  }
  const headKey = h => String(h ?? '').replace(/^\s*(?:#\s*(?:DC\s*)?|DC\s*)/i, '').replace(/\s+/g, ' ').trim().toUpperCase();
  function buildCarPush(id) {
    const v = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
    if (!v || !v.unit) return null;
    const cells = carCells(v), snap = getSnap('car', id);
    // an older script in the sheet can't color cars: hold the stage back until it's updated
    if (scriptVersion() < STAGE_SCRIPT) { if (snap && 'stage' in snap) cells.stage = snap.stage; else delete cells.stage; }
    const fields = {};
    // "#1 …" and "DC1 …" are the same header (the sheet's numbers got DC in front): don't rewrite it for that
    const same = (k, a, b) => k === 'header' ? headKey(a) === headKey(b) : a === b;
    for (const [k, c] of Object.entries(cells)) if (!snap || !same(k, snap[k], c)) fields[k] = c;
    if (!Object.keys(fields).length) return null;
    const oldNum = snap?.num && snap.num !== carNumber(v) ? snap.num : null;
    return { item: { num: carNumber(v), old_num: oldNum, fields, location: v.location || 'AZ' }, commit: () => putSnap('car', id, { ...cells, num: carNumber(v) }) };
  }

  // A rental log line -> the car's day block on that month's RENTAL tab (only the boxes that changed)
  function buildDayPush(id) {
    if (scriptVersion() < DAYS_SCRIPT && !RENT.enabled()) return null;
    const r = db.prepare('SELECT l.*, v.unit FROM rental_log l JOIN vehicles v ON v.id = l.vehicle_id WHERE l.id = ?').get(id);
    if (!r) return null;
    const snap = getSnap('rlog', id) || {}, cells = {}, fields = {};
    for (const [f, label] of Object.entries(LABEL_OF)) { cells[f] = r[f] == null ? '' : String(r[f]); if ((snap[f] ?? '') !== cells[f]) fields[label] = cells[f]; }
    if (!Object.keys(fields).length) return null;
    return { item: { num: carNumber({ unit: r.unit }), date: r.day, tab: `${MONTHS_LONG[Number(r.day.slice(5, 7)) - 1]} RENTAL ${r.day.slice(2, 4)}`, fields },
      commit: () => putSnap('rlog', id, cells) };
  }

  async function post(payload) {
    const res = await fetch(scriptUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'follow',
      body: JSON.stringify({ secret: secret(), map: JOB_HEADERS, ...payload }), signal: AbortSignal.timeout(330000) }); // Apps Script may take up to 6 minutes on a big batch
    const body = await res.text();
    let data; try { data = JSON.parse(body); } catch { throw new Error(`The sheet's script answered ${res.status}: ${body.slice(0, 160)}`); }
    if (!data.ok) throw new Error(data.error || 'The sheet refused the update');
    return data;
  }
  async function flush() {
    if (sending) return schedule(2000);
    if (!sending_on()) return;
    const dayIds = [...queue.days]; queue.days.clear();
    let days = dayIds.map(buildDayPush).filter(Boolean);
    // With the Sheets API on for rentals, day blocks are written straight into the sheet, not through its script
    if (days.length && RENT.enabled()) {
      const viaApi = days; days = [];
      const now = new Date().toISOString();
      try {
        const res = await RENT.writeDays(viaApi.map(x => x.item));
        const missing = [];
        res.forEach((r, i) => { viaApi[i].commit(); const it = viaApi[i].item; if (r.missing) missing.push(`#${it.num} ${it.date}: ${r.missing}`); else if (r.skipped?.length) missing.push(`#${it.num} ${it.date}: no ${r.skipped.join(', ')} row`); });
        setSetting('gsheet_rental_last', `${now} ${res.filter(r => r.ok).length} of ${res.length} day block line(s) written`);
        setSetting('gsheet_rental_error', missing.length ? `${now} Not written: ${missing.join('; ')}` : '');
      } catch (e) {
        console.error('[gsheet rental]', e.message);
        setSetting('gsheet_rental_error', `${now} ${e.message}`);
        dayIds.forEach(id => queue.days.add(id)); clearTimeout(timer); timer = setTimeout(flush, 60000);
      }
    }
    const jobIds = [...queue.jobs], carIds = [...queue.cars], logs = queue.logs.splice(0), deletes = queue.deletes.splice(0);
    const rowKeys = [...queue.rows].filter(k => (!k.startsWith('rtw:') || rtw_on()) && (!k.startsWith('partret:') || ret_on())), rowDeletes = queue.rowDeletes.splice(0);
    queue.jobs.clear(); queue.cars.clear(); queue.rows.clear();
    const jobs = jobIds.map(buildJobPush).filter(Boolean), cars = carIds.map(buildCarPush).filter(Boolean);
    const rows = rowKeys.map(k => { const [kind, id] = k.split(':'); return GP.buildPush(kind, Number(id)); }).filter(Boolean);
    if (!jobs.length && !cars.length && !days.length && !logs.length && !deletes.length && !rows.length && !rowDeletes.length) return;
    sending = true;
    const skipped = [];
    let oldScript = false;
    try {
      let partsScript = true;
      // in batches of 40 so each one finishes well inside the time the sheet's script gets (big ones timed out)
      const B = 40;
      for (let i = 0; i < Math.max(jobs.length, cars.length, rows.length, days.length, logs.length || deletes.length || rowDeletes.length ? 1 : 0); i += B) {
        const r = await post({ type: 'push', jobs: jobs.slice(i, i + B).map(x => x.item), cars: cars.slice(i, i + B).map(x => x.item), logs: i ? [] : logs, deletes: i ? [] : deletes,
          rows: rows.slice(i, i + B).map(x => x.item), rowDeletes: i ? [] : rowDeletes, days: days.slice(i, i + B).map(x => x.item), match: GP.MATCH });
        noteVersion(r.version);
        if (!(r.version >= 2)) oldScript = true;
        if (!(r.version >= 4)) partsScript = false;
        skipped.push(...(r.skipped || []));
      }
      jobs.forEach(x => x.commit(skipped.filter(s => s.job_no === x.item.job_no).map(s => s.field))); cars.forEach(x => x.commit()); days.forEach(x => x.commit());
      if (partsScript) rows.forEach(x => x.commit());
      else if (rows.length || rowDeletes.length) {
        // the sheet's script is older than the parts tabs: keep them until it's updated
        rowKeys.forEach(k => queue.rows.add(k)); queue.rowDeletes.push(...rowDeletes);
      }
      setSetting('gsheet_last_out', new Date().toISOString());
      saveDeletes(); // sent (or put back just below)
      const problems = [];
      if (!partsScript && (rows.length || rowDeletes.length)) problems.push(`Update the script in the Google Sheet (Settings → Connections → Google Sheet) — ${rows.length + rowDeletes.length} parts row(s) are waiting to go to the PARTS / PARTS CATALOG tabs.`);
      if (oldScript && deletes.length) {
        // the sheet's script is older than deletes: keep them until it's updated
        for (const n of deletes) if (!queue.deletes.includes(n)) queue.deletes.push(n);
        saveDeletes();
        problems.push(`Update the script in the Google Sheet (Settings → Connections → Google Sheet) — deleted job(s) ${deletes.join(', ')} are waiting to be removed from the sheet.`);
      }
      if (skipped.length) problems.push('The sheet refused ' + skipped.map(s => `${s.job_no} ${s.field} "${s.value}" (${s.cell})`).join('; ')
        + ' — usually a value that isn\'t one of that column\'s dropdown choices in the sheet. Everything else was written.');
      setSetting('gsheet_last_error', problems.length ? `${new Date().toISOString()} ${problems.join(' ')}` : '');
    } catch (e) {
      console.error('[gsheet] push failed:', e.message);
      setSetting('gsheet_last_error', `${new Date().toISOString()} ${e.message}`);
      jobIds.forEach(id => queue.jobs.add(id)); carIds.forEach(id => queue.cars.add(id)); dayIds.forEach(id => queue.days.add(id)); queue.logs.unshift(...logs);
      rowKeys.forEach(k => queue.rows.add(k)); queue.rowDeletes.push(...rowDeletes); saveDeletes();
      for (const n of deletes) if (!queue.deletes.includes(n)) queue.deletes.push(n);
      clearTimeout(timer); timer = setTimeout(flush, 60000); // try again in a minute
    } finally { sending = false; }
  }

  // Signed rental drop-off / return: fill in that day's block for the car on the RENTAL tab
  // (only for a sheet script older than version 7 — newer ones get the rental log line instead)
  function rentalReportSigned(insp, job) {
    if (!sending_on() || !/^rental_/.test(insp.type) || scriptVersion() >= DAYS_SCRIPT) return;
    const vid = insp.rental_vehicle_id || job.rental_vehicle_id;
    const v = vid && db.prepare('SELECT unit FROM vehicles WHERE id = ?').get(vid);
    if (!v) return;
    const day = localDate(insp.signed_at || Date.now());
    queue.logs.push({ num: carNumber(v), date: day, tab: `${MONTHS_LONG[Number(day.slice(5, 7)) - 1]} RENTAL ${day.slice(2, 4)}`,
      kind: insp.type === 'rental_dropoff' ? 'out' : 'in', fuel: insp.fuel_level || '', mileage: insp.mileage ?? '',
      customer: job.customer_name || '', job_no: job.job_no || '' });
    schedule(500);
  }

  // Boxes typed in a car's day block on the RENTAL tab: [{ header, date: 'YYYY-MM-DD', cells: { 'FUEL OUT': '1/2 TANK', … } }]
  // → that car's rental log line. The snapshot then says the sheet has those values, so nothing is sent back.
  function applyDays(list, who, { fill = false } = {}) {
    const out = [];
    for (const it of list || []) {
      const h = parseCarHeader(text(it && it.header)); if (!h) continue;
      const v = vehicleByUnit(h.unit);
      if (!v) { out.push({ skipped: `#${h.num} is not in Dent Center` }); continue; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(it.date || ''))) continue;
      const vals = {};
      for (const [label, raw] of Object.entries(it.cells || {})) { const f = dayLabel(label); if (f) vals[f] = text(raw); }
      if (!Object.keys(vals).length) continue;
      const changed = fromSheet(() => d.saveRentalDay(v.id, it.date, vals, who, { fill }));
      const row = db.prepare('SELECT * FROM rental_log WHERE vehicle_id = ? AND day = ?').get(v.id, it.date);
      if (row) { const snap = getSnap('rlog', row.id) || {}; for (const f of Object.keys(vals)) snap[f] = row[f] == null ? '' : String(row[f]); putSnap('rlog', row.id, snap); }
      out.push(changed.length ? { updated: v.id, num: h.num, date: it.date, fields: changed } : { unchanged: v.id, num: h.num, date: it.date });
    }
    return out;
  }

  // { '330': { customer: 'CRUZ', job_no: 'F313  BRYAN' } } — written the way the office types them (last name, job + salesperson)
  function carNames(nums) {
    const out = {};
    for (const num of (Array.isArray(nums) ? nums : []).slice(0, 300)) {
      const n = String(num).replace(/\D/g, ''); if (!n) continue;
      const v = vehicleByUnit('DC' + n); if (!v) continue;
      const j = db.prepare("SELECT * FROM jobs WHERE rental_vehicle_id = ? AND status NOT IN ('completed', 'canceled', 'returning') AND COALESCE(return_date, '') = '' ORDER BY id DESC LIMIT 1").get(v.id);
      if (!j) continue;
      const sales = String(j.salesperson || '').trim().split(/\s+/)[0].toUpperCase();
      out[n] = { customer: String(j.last_name || j.customer_name || '').trim().toUpperCase(), job_no: [j.job_no, sales].filter(Boolean).join('  ') };
    }
    return out;
  }

  // ---------- incoming (sheet -> Dent Center) ----------
  // Turn one sheet cell into a Dent Center value. Returns undefined to leave the field alone.
  function readCell(key, raw, curJob) {
    if (READ_ONLY.has(key)) return undefined;
    const t = text(raw);
    if (DATE_KEYS.has(key)) { const dt = sheetDate(raw); return dt === null ? undefined : dt || null; }
    if (YESNO_KEYS.has(key)) return /^\s*y/i.test(t) ? 'Yes' : /^\s*n/i.test(t) ? 'No' : t ? undefined : null;
    if (key === 'rental_vehicle_id') {
      if (!t) return null;
      const m = t.match(/\bDC\s*(\d+)\b/i) || t.match(/^#?\s*(\d+)\b/);
      if (!m) return undefined;
      const car = vehicleByUnit('DC' + m[1]);
      return car ? car.id : undefined;
    }
    if (key === 'deductible') { const n = plain(raw); return typeof n === 'number' ? '$' + n.toLocaleString('en-US') : t || null; }
    if (key === 'adjuster_visit') return t ? t.toUpperCase() : null;
    if (key === 'insurance' && t) { const v = db.prepare("SELECT name FROM vendors WHERE type = 'insurance' AND upper(trim(name)) = upper(?)").get(t.replace(/\s+/g, ' ')); if (v) return v.name; }
    const fn = d.JOB_FIELDS[key];
    try { return fn ? fn(t || null) : t || null; } catch { return undefined; }
  }

  function applyJobEdit(row, who) {
    // row: { job_no, old_job_no?, cells: { HEADER: value } } — only the edited cells
    const fields = {};
    for (const [h, raw] of Object.entries(row.cells || {})) { const k = JOB_HEADERS[normHeader(h)]; if (k) fields[k] = raw; }
    const jobNo = text(row.job_no);
    let j = jobNo && db.prepare('SELECT * FROM jobs WHERE job_no = ?').get(jobNo);
    if (!j && row.old_job_no) j = db.prepare('SELECT * FROM jobs WHERE job_no = ?').get(text(row.old_job_no));
    if (!j) {
      if (!jobNo) return { skipped: 'no job number' };
      if (queue.deletes.includes(jobNo)) return { skipped: 'deleted in Dent Center — its row is being removed from the sheet' };
      const body = { job_no: jobNo };
      const all = {};
      for (const [h, raw] of Object.entries(row.row || row.cells || {})) { const k = JOB_HEADERS[normHeader(h)]; if (k) all[k] = raw; }
      for (const [k, raw] of Object.entries(all)) { const v = readCell(k, raw); if (v !== undefined && k !== 'job_no') body[k] = v; }
      if (!body.first_name && !body.last_name) return { skipped: 'no name yet' };
      const id = fromSheet(() => d.createJob(body, who));
      putSnap('job', id, jobCells(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)));
      return { created: id };
    }
    const sets = {};
    for (const [k, raw] of Object.entries(fields)) {
      const v = readCell(k, raw, j);
      if (v === undefined) continue;
      if (k === 'job_no') { if (!v || v === j.job_no || db.prepare('SELECT 1 FROM jobs WHERE job_no = ? AND id != ?').get(v, j.id)) continue; }
      if (String(j[k] ?? '') !== String(v ?? '')) sets[k] = v;
    }
    if (!Object.keys(sets).length) return { unchanged: j.id };
    fromSheet(() => d.updateJob(j, sets, who));
    // The sheet now has these values: remember them so they aren't sent back
    const snap = getSnap('job', j.id) || {}, cells = jobCells(db.prepare('SELECT * FROM jobs WHERE id = ?').get(j.id));
    for (const k of Object.keys(sets)) snap[k] = cells[k];
    if (sets.job_no) snap.job_no = cells.job_no;
    putSnap('job', j.id, snap);
    return { updated: j.id, fields: Object.keys(sets) };
  }

  // Car column on a RENTAL tab: rows 1 (#N year color make model), 2 (tag), 3 (VIN), 4 (toll tag)
  function parseCarHeader(h) {
    const m = String(h || '').match(/^\s*(?:#\s*(?:DC\s*)?|DC\s*)(\d+)\s*(.*)$/i); // "DC1 2016 …" (or the older "#1 2016 …")
    if (!m) return null;
    const rest = m[2].replace(/\*+/g, ' ').replace(/\(.*$/, '').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
    const COLORS = ['BLUE/BLACK', 'GLACIER BLUE', 'BLACK', 'WHITE', 'GREY', 'GRAY', 'SILVER', 'RED', 'MAROON', 'BLUE', 'GOLD', 'BROWN', 'CHARCOAL', 'GREEN', 'ORANGE', 'YELLOW', 'BEIGE', 'TAN', 'PURPLE'];
    const MAKES = { CHEVY: 'Chevrolet', CHEVROLET: 'Chevrolet', NISSAN: 'Nissan', JEEP: 'Jeep', HYUNDAI: 'Hyundai', HONDA: 'Honda', MAZDA: 'Mazda', INFINITI: 'Infiniti', GMC: 'GMC', MERCEDES: 'Mercedes-Benz', FORD: 'Ford', TOYOTA: 'Toyota', DODGE: 'Dodge', RAM: 'Ram', KIA: 'Kia', LEXUS: 'Lexus', BUICK: 'Buick', BMW: 'BMW', ACURA: 'Acura', TESLA: 'Tesla', MITSUBISHI: 'Mitsubishi', SUBARU: 'Subaru', VOLKSWAGEN: 'Volkswagen', VW: 'Volkswagen', AUDI: 'Audi', CADILLAC: 'Cadillac', CHRYSLER: 'Chrysler', LINCOLN: 'Lincoln', VOLVO: 'Volvo' };
    let words = rest.split(' ').filter(Boolean), year = null, color = null, make = null;
    const yi = words.findIndex(w => /^(19|20)\d\d$/.test(w)); if (yi >= 0) { year = Number(words[yi]); words.splice(yi, 1); }
    const up = words.join(' ').toUpperCase();
    for (const c of COLORS) { const re = new RegExp(`\\b${c.replace('/', '\\/')}\\b`); if (re.test(up)) { { const lc = c.toLowerCase().replace('grey', 'gray'); color = lc[0].toUpperCase() + lc.slice(1).replace(/\/(\w)/, (x, y) => '/' + y.toUpperCase()); } words = up.replace(re, ' ').split(' ').filter(Boolean); break; } }
    const mi = words.findIndex(w => MAKES[w.toUpperCase()]); if (mi >= 0) { make = MAKES[words[mi].toUpperCase()]; words.splice(mi, 1); }
    const model = words.map(w => (/\d/.test(w) || w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join(' ') || null;
    return { unit: 'DC' + m[1], num: m[1], year, color, make, model };
  }
  function parseTag(t) {
    const s = String(t || '').toUpperCase().replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
    const m = s.match(/^([A-Z]{2})[ -]?TAG#?\s*([A-Z0-9 ]+?)\s+EXP\s*(\d{1,2})\s*\/\s*(\d{2})/);
    if (!m) return null;
    const mo = Number(m[3]), yy = 2000 + Number(m[4]), last = new Date(Date.UTC(yy, mo, 0)).getUTCDate();
    return { plate: `${m[2].replace(/\s/g, '')} ${m[1]}`, registration_due: `${yy}-${String(mo).padStart(2, '0')}-${String(last).padStart(2, '0')}` };
  }
  function applyCarEdit(c, who, { fillOnly = false } = {}) {
    // c: { header, tag, vin, toll, rows: [1..4 that were edited] }
    const h = parseCarHeader(text(c.header));
    if (!h) return { skipped: 'not a car column' };
    const rows = new Set(c.rows || [1, 2, 3, 4]);
    const want = {};
    if (rows.has(1)) Object.assign(want, { year: h.year, color: h.color, make: h.make, model: h.model });
    if (rows.has(2)) { const t = parseTag(text(c.tag)); if (t) Object.assign(want, t); }
    if (rows.has(3)) { const vin = text(c.vin).replace(/\s+/g, '').toUpperCase(); if (/^[A-HJ-NPR-Z0-9]{17}$/.test(vin.replace(/O/g, '0'))) want.vin = vin.replace(/O/g, '0'); }
    if (rows.has(4)) { const t = text(c.toll).replace(/\s+/g, ''); if (t) want.toll_tag = t; }
    let v = vehicleByUnit(h.unit);
    if (!v) {
      if (fillOnly === 'no-create') return { skipped: 'unknown car' };
      const id = fromSheet(() => d.createVehicle({ unit: h.unit, year: h.year, color: h.color, make: h.make, model: h.model, ...want }, who));
      putSnap('car', id, carSnap(db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id), h.num, null));
      return { created: id };
    }
    const sets = {};
    for (const [k, val] of Object.entries(want)) {
      if (val === null || val === undefined || val === '') continue;
      if (fillOnly && v[k] !== null && v[k] !== undefined && v[k] !== '') continue;
      if (['year', 'color', 'make', 'model'].includes(k) && sameText(v[k], val)) continue;
      if (String(v[k] ?? '') !== String(val)) sets[k] = val;
    }
    if (Object.keys(sets).length) fromSheet(() => d.updateVehicle(v, sets, who));
    putSnap('car', v.id, carSnap(db.prepare('SELECT * FROM vehicles WHERE id = ?').get(v.id), h.num, getSnap('car', v.id)));
    return Object.keys(sets).length ? { updated: v.id, fields: Object.keys(sets) } : { unchanged: v.id };
  }

  // Where each car is, from its header color on the RENTAL tab: { header, location: 'AZ' | 'DAL' }.
  // Saved straight to the car (no change goes back to the sheet — the sheet is where it's set).
  function applyLocations(list) {
    let changed = 0;
    const now = new Date().toISOString();
    for (const c of list || []) {
      const loc = String(c && c.location || '').toUpperCase();
      if (loc !== 'AZ' && loc !== 'DAL') continue;
      const h = parseCarHeader(text(c.header)); if (!h) continue;
      const v = vehicleByUnit(h.unit); if (!v || v.location === loc) continue;
      db.prepare('UPDATE vehicles SET location = ?, location_at = ? WHERE id = ?').run(loc, now, v.id);
      changed++;
    }
    return changed;
  }

  // Cars recolored in today's block of the RENTAL tab: [{ header, color, note }] → the car's stage.
  // The snapshot then says the sheet has that color, so nothing is sent back.
  function applyCarColors(list, who) {
    const out = [];
    for (const c of list || []) {
      const h = parseCarHeader(text(c && c.header)); if (!h) continue;
      const color = String(c.color || '').toLowerCase(), stage = COLOR_STAGE[color];
      const v = vehicleByUnit(h.unit);
      if (!stage || !v) { out.push({ skipped: !v ? `#${h.num} is not in Dent Center` : `#${h.num}: ${color || 'no'} color isn't a stage`, num: h.num }); continue; }
      if (v.status === 'retired') { out.push({ skipped: `#${h.num} is retired in Dent Center`, num: h.num }); continue; }
      if (v.stage !== stage) {
        const note = text(c.note).slice(0, 200) || `Marked ${d.stages?.[stage]?.label || stage} on the Google Sheet`;
        fromSheet(() => d.setCarStage(v.id, stage, note, who));
        out.push({ updated: v.id, num: h.num, stage });
      } else out.push({ unchanged: v.id, num: h.num });
      const snap = getSnap('car', v.id) || { ...carCells(v), num: h.num };
      snap.stage = color;
      putSnap('car', v.id, snap);
    }
    return out;
  }

  // "Sync everything": the sheet sends every job row and every car column once
  function fullSync(body, who) {
    const result = { jobsCreated: 0, jobsUpdated: 0, carsCreated: 0, carsUpdated: 0, toSheetJobs: 0, toSheetCars: 0, skipped: [] };
    const seenJobs = new Set();
    for (const row of body.jobs || []) {
      const jobNo = text(row.job_no);
      if (!jobNo || seenJobs.has(jobNo)) continue;
      seenJobs.add(jobNo);
      const existing = db.prepare('SELECT * FROM jobs WHERE job_no = ?').get(jobNo);
      if (!existing && queue.deletes.includes(jobNo)) { result.skipped.push(`${jobNo}: deleted in Dent Center (its row is being removed)`); continue; }
      if (!existing) {
        const r = applyJobEdit({ job_no: jobNo, cells: row.cells }, who);
        if (r.created) result.jobsCreated++; else result.skipped.push(`${jobNo}: ${r.skipped}`);
        continue;
      }
      // Sheet wins where it has a value that really differs; Dent Center keeps (and sends) what the sheet lacks
      const cells = {}, sheetHas = {};
      for (const [h, raw] of Object.entries(row.cells || {})) {
        const k = JOB_HEADERS[normHeader(h)]; if (!k || READ_ONLY.has(k)) continue;
        sheetHas[k] = text(raw) !== '';
        const v = readCell(k, raw, existing);
        if (v === undefined || v === null) continue;
        if (typeof v === 'string' && sameText(v, existing[k])) continue; // same apart from capitals/spaces: keep Dent Center's
        if (String(existing[k] ?? '') !== String(v)) cells[h] = raw;
      }
      if (Object.keys(cells).length) { applyJobEdit({ job_no: jobNo, cells }, who); result.jobsUpdated++; }
      // Snapshot = what's in sync now; fields the sheet is missing are left out so they get sent
      const now = jobCells(db.prepare('SELECT * FROM jobs WHERE id = ?').get(existing.id)), snap = {};
      for (const k of Object.keys(now)) if (sheetHas[k] || (now[k].v === '' && !now[k].ref)) snap[k] = now[k];
      for (const k of COMPUTED) if (!(k in sheetHas)) snap[k] = now[k];
      putSnap('job', existing.id, snap);
      queue.jobs.add(existing.id);
    }
    // Jobs that are only in Dent Center get added to the sheet
    for (const j of db.prepare("SELECT id, job_no FROM jobs WHERE job_no IS NOT NULL AND job_no != ''").all()) {
      if (seenJobs.has(j.job_no)) continue;
      db.prepare("DELETE FROM gsheet_sync WHERE kind = 'job' AND ref_id = ?").run(j.id);
      queue.jobs.add(j.id); result.toSheetJobs++;
    }
    const seenCars = new Set();
    for (const c of body.cars || []) {
      const h = parseCarHeader(text(c.header)); if (!h || seenCars.has(h.unit)) continue;
      seenCars.add(h.unit);
      if (LOCK.on()) { const v = vehicleByUnit(h.unit); if (v) { db.prepare("DELETE FROM gsheet_sync WHERE kind = 'car' AND ref_id = ?").run(v.id); queue.cars.add(v.id); } continue; } // Dent Center wins
      const existed = !!vehicleByUnit(h.unit);
      const r = applyCarEdit(c, who, { fillOnly: true });
      if (r.created) result.carsCreated++; else if (r.updated) result.carsUpdated++;
      const v = vehicleByUnit(h.unit);
      if (v && existed) {
        // Header text is the sheet's own wording — keep it; send tag / VIN / toll only where the sheet is blank
        const now = carCells(v), prev = getSnap('car', v.id), snap = { header: now.header, tag: text(c.tag) ? now.tag : '', vin: text(c.vin) ? now.vin : '', toll: text(c.toll) ? now.toll : '', num: h.num };
        if (prev && 'stage' in prev) snap.stage = prev.stage;
        putSnap('car', v.id, snap);
        queue.cars.add(v.id);
      }
    }
    // cars the sheet doesn't have are added to it, except Dallas cars (they aren't kept on the sheet)
    for (const v of db.prepare("SELECT id, unit FROM vehicles WHERE status != 'retired' AND COALESCE(location, 'AZ') != 'DAL'").all()) {
      if (seenCars.has(String(v.unit).toUpperCase())) continue;
      db.prepare("DELETE FROM gsheet_sync WHERE kind = 'car' AND ref_id = ?").run(v.id);
      queue.cars.add(v.id); result.toSheetCars++;
    }
    if (!LOCK.on()) {
      result.locationsChanged = applyLocations(body.cars);
      if (Array.isArray(body.carColors)) result.stagesChanged = applyCarColors(body.carColors, who).filter(x => x.updated).length;
    }
    // Parts tabs: rows with a DC ID are merged (sheet wins where it has something), rows without one are added to
    // Dent Center (orders whose job # is in Dent Center; catalog rows with a part), Dent Center rows the sheet lacks are added there
    result.partsIn = 0; result.partsToSheet = 0; result.set_ids = [];
    if (Array.isArray(body.partsRows)) {
      const seen = { partreq: new Set(), partcat: new Set(), rtw: new Set(), partret: new Set() };
      for (const item of body.partsRows) {
        const spec = GP.SPEC[item.tab]; if (!spec) continue;
        try {
          const r = applyRow({ ...item }, who, 'full');
          const id = r.set_id || r.updated || r.unchanged;
          if (r.set_id) { result.set_ids.push({ tab: item.tab, row: item.row, id: r.set_id }); result.partsIn++; }
          else if (r.updated) result.partsIn++;
          else if (r.skipped) result.skipped.push(`${item.tab} row ${item.row}: ${r.skipped}`);
          if (id) { seen[spec.kind].add(id); queue.rows.add(spec.kind + ':' + id); }
        } catch (e) { result.skipped.push(`${item.tab} row ${item.row}: ${e.message}`); }
      }
      // the RTW tab: from a script that sends it (version 8+); after this, RTW rows go to the sheet
      const rtwNow = Number(body.version) >= RTW_SCRIPT;
      if (rtwNow) setSetting('gsheet_rtw_full', new Date().toISOString());
      for (const kind of ['partreq', 'partcat', ...(rtwNow ? ['rtw'] : []), ...(Number(body.version) >= RET_SCRIPT ? ['partret'] : [])]) for (const id of GP.allIds(kind)) {
        if (seen[kind].has(id)) continue;
        db.prepare('DELETE FROM gsheet_sync WHERE kind = ? AND ref_id = ?').run(kind, id);
        queue.rows.add(kind + ':' + id); result.partsToSheet++;
      }
      result.match = GP.MATCH;
    }
    setSetting('gsheet_last_full', new Date().toISOString());
    schedule(1000);
    return result;
  }

  // a parts order changed from the sheet: once that's done, its job's PARTS ORDERED / PARTS ETA go out too
  const partsFromSheet = id => { if (id) setImmediate(() => d.partsTouched?.(id, { fromSheet: true })); };
  const applyRow = (item, who, mode) => { const r = fromSheet(() => GP.applyRow(item, who, mode)); if (r && r.kind === 'partreq') partsFromSheet(r.created || r.updated || r.set_id); return r; };

  // ---------- routes ----------
  const checkSecret = got => {
    const s = secret();
    if (!s) throw new d.HttpError(503, 'The Google Sheet link is not set up in Dent Center yet');
    const a = Buffer.from(String(got || '')), b = Buffer.from(s);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new d.HttpError(401, 'Wrong sync secret');
  };
  d.route('POST', '/api/integrations/gsheet', null, async (req, res) => {
    let body; try { body = JSON.parse((await d.readRaw(req, 25e6)).toString() || '{}'); } catch { throw new d.HttpError(400, 'Invalid JSON'); }
    checkSecret(body.secret);
    const who = 'Google Sheet' + (body.user ? ` (${String(body.user).slice(0, 60)})` : '');
    noteVersion(body.version);
    setSetting('gsheet_last_in', new Date().toISOString());
    if (body.type === 'ping') return d.send(res, 200, { ok: true, app: 'Dent Center', jobs: db.prepare('SELECT COUNT(*) AS c FROM jobs').get().c });
    if (body.type === 'edit') {
      const results = [];
      for (const row of body.jobs || []) { try { results.push(applyJobEdit(row, who)); } catch (e) { results.push({ error: e.message, job_no: row.job_no }); } }
      if (LOCK.on()) {
        if ((body.cars || []).length || (body.days || []).length) results.push({ error: LOCKED_NOTE });
        revertCars(body.cars); revertDays(body.days);
      } else {
        for (const c of body.cars || []) { try { results.push(applyCarEdit(c, who)); } catch (e) { results.push({ error: e.message }); } }
        applyLocations((body.cars || []).filter(c => c.location));
        if (Array.isArray(body.days)) for (const r of applyDays(body.days, who)) results.push(r.skipped ? { ...r, error: r.skipped } : r);
      }
      // parts tabs: new rows get their DC ID written back by the script; rows Dent Center filled in more of go back too
      const set_ids = []; let rtwIn = false;
      for (const item of body.rows || []) {
        try {
          const r = applyRow(item, who, 'edit');
          if (r.set_id) set_ids.push({ tab: item.tab, row: item.row, id: r.set_id });
          // what Dent Center worked out from the edit (a line total, the car from the job #…) goes back to the row
          if (r.kind && sending_on() && (r.kind !== 'rtw' || rtw_on()) && (r.kind !== 'partret' || ret_on()) && (r.set_id || r.updated)) { queue.rows.add(r.kind + ':' + (r.set_id || r.updated)); schedule(3000); }
          if (r.kind === 'rtw') rtwIn = true;
          if (r.kind === 'partret') d.onReturns?.();
          // tell the person on the sheet why a row didn't go in (not for rows that are still being typed)
          results.push(r.skipped && !['no job number', 'no part yet', 'not a parts tab'].includes(r.skipped) ? { ...r, error: r.skipped } : r);
        } catch (e) { results.push({ error: e.message }); }
      }
      if (rtwIn) d.onRtw?.(); // the RTW page refreshes
      return d.send(res, 200, { ok: true, results, set_ids, match: GP.MATCH });
    }
    if (body.type === 'locations') return d.send(res, 200, { ok: true, changed: LOCK.on() ? 0 : applyLocations(body.cars) });
    // PARTS tab rows recolored on the sheet: yellow → Ordered, green → Received, blue → Glass
    if (body.type === 'colors') {
      const results = (body.colors || []).map(c => { try { const r = fromSheet(() => GP.applyColor(Number(c.id), String(c.color || ''), who, c.tab || GP.PARTS_TAB)); if ((c.tab || GP.PARTS_TAB) === GP.PARTS_TAB) partsFromSheet(Number(c.id)); return r; } catch (e) { return { error: e.message }; } });
      // the RTW Approval date Dent Center filled in goes back to the row
      if (rtw_on()) { for (const r of results) if (r.kind === 'rtw' && r.updated) queue.rows.add('rtw:' + r.updated); schedule(3000); }
      if (results.some(r => r.kind === 'rtw')) d.onRtw?.();
      return d.send(res, 200, { ok: true, results });
    }
    // Cars recolored on today's block of the RENTAL tab → stage
    if (body.type === 'carColors') {
      if (LOCK.on()) {
        // a color that isn't the car's stage in Dent Center gets Dent Center's color back
        const off = (body.cars || []).filter(c => { const h = parseCarHeader(text(c && c.header)); const v = h && vehicleByUnit(h.unit); return v && STAGE_COLOR[v.stage] && STAGE_COLOR[v.stage] !== String(c.color || '').toLowerCase(); });
        revertCars(off);
        return d.send(res, 200, { ok: true, results: [], stages: STAGE_COLOR, locked: true });
      }
      const results = applyCarColors(body.cars, who);
      // stages Dent Center has that the sheet hasn't shown yet go back (e.g. a color that isn't a stage)
      if (sending_on()) { for (const r of results) if (r.unchanged || r.updated) queue.cars.add(r.unchanged || r.updated); schedule(3000); }
      return d.send(res, 200, { ok: true, results, stages: STAGE_COLOR });
    }
    // Red cars with nothing typed for today and nothing to copy from yesterday: the job Dent Center has each one out on
    // The sheet's "Set up CAR / PAPERWORK STATUS" menu item asks for the dropdown choices
    if (body.type === 'statusLists') {
      const { CAR_STATUSES } = require('./grid');
      const list = k => db.prepare('SELECT value, color FROM lists WHERE list_key = ? ORDER BY sort, id').all(k);
      const split = db.prepare("SELECT value FROM settings WHERE key = 'status_split_done'").get()?.value === '1';
      return d.send(res, 200, { ok: true, car: split ? list('task_status') : CAR_STATUSES.map(([value, color]) => ({ value, color })), paperwork: list('paperwork_status') });
    }
    if (body.type === 'carNames') return d.send(res, 200, { ok: true, names: carNames(body.nums) });
    // A month's day blocks, sent once from the sheet's menu (the sheet wins where a box has something)
    // Locked: these come from the sheet's script, not a person (the names it copies into a red car's day block from the
    // day before or from Dent Center), so they only fill boxes Dent Center has empty and are never sent back over
    if (body.type === 'days') return d.send(res, 200, { ok: true, results: applyDays(body.days, who, { fill: LOCK.on() }) });
    if (body.type === 'full') return d.send(res, 200, { ok: true, ...fullSync(body, who) });
    throw new d.HttpError(400, 'Unknown request');
  });
  d.route('GET', '/api/integrations/gsheet/status', ['admin', 'office'], (req, res, p, me) => d.send(res, 200, {
    enabled: enabled(), synced: !!setting('gsheet_last_full'), hasSecret: !!secret(), hasUrl: !!scriptUrl(), fromEnv: !!process.env.GSHEET_SECRET,
    secret: me.role === 'admin' ? secret() : undefined, url: me.role === 'admin' ? scriptUrl() : undefined,
    lastIn: setting('gsheet_last_in'), lastOut: setting('gsheet_last_out'), lastFull: setting('gsheet_last_full'), lastError: setting('gsheet_last_error'),
    pending: queue.jobs.size + queue.cars.size + queue.days.size + queue.logs.length + queue.deletes.length + queue.rows.size + queue.rowDeletes.length,
    delivered: DELIV.status(),
    rental: { on: RENT.enabled(), last: setting('gsheet_rental_last'), lastError: setting('gsheet_rental_error') },
    rentalLock: LOCK.status(),
  }));
  // Lock / unlock the RENTAL tabs (src/gsheet-rentallock.js)
  d.route('POST', '/api/integrations/gsheet/rental-lock', ['admin'], async (req, res) => {
    const b = await d.readBody(req), was = LOCK.on();
    setSetting('gsheet_rental_lock', b.on ? '1' : '');
    try { const r = await LOCK.apply(); d.send(res, 200, { ok: true, ...r }); }
    catch (e) { setSetting('gsheet_rental_lock', was ? '1' : ''); throw new d.HttpError(400, e.message); }
  });
  // The Apps Script to paste into the sheet (admins only — it doesn't contain the secret)
  d.route('GET', '/api/integrations/gsheet/script', ['admin'], (req, res) => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'gsheet', 'DentCenterSync.gs'), 'utf8')
      .replace("var DEFAULT_SERVER = 'https://dentcenter-production.up.railway.app';", `var DEFAULT_SERVER = '${(process.env.APP_URL || 'https://' + (process.env.RAILWAY_PUBLIC_DOMAIN || 'dentcenter-production.up.railway.app')).replace(/'/g, '')}';`);
    d.send(res, 200, src, { 'Content-Type': 'text/plain; charset=utf-8' });
  });
  d.route('POST', '/api/integrations/gsheet/setup', ['admin'], async (req, res) => {
    const b = await d.readBody(req);
    if (b.newSecret || !setting('gsheet_secret')) setSetting('gsheet_secret', crypto.randomBytes(24).toString('base64url'));
    if (b.url !== undefined) {
      const u = String(b.url || '').trim();
      if (u && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)) throw new d.HttpError(400, 'Paste the web app URL from Apps Script (it starts with https://script.google.com/macros/s/ and ends with /exec)');
      setSetting('gsheet_url', u);
    }
    d.send(res, 200, { ok: true });
  });
  d.route('POST', '/api/integrations/gsheet/test', ['admin'], async (req, res) => {
    if (!enabled()) throw new d.HttpError(400, 'Add the secret and the web app URL first');
    try { const r = await post({ type: 'ping' }); noteVersion(r.version); setSetting('gsheet_last_error', ''); d.send(res, 200, { ok: true, message: `Connected to "${r.sheet || 'your sheet'}".` }); }
    catch (e) { setSetting('gsheet_last_error', `${new Date().toISOString()} ${e.message}`); throw new d.HttpError(502, e.message); }
  });

  if (queue.deletes.length || queue.rowDeletes.length) setTimeout(() => schedule(0), 15000); // deletes left over from before a restart
  return { DELIV, RENT, LOCK, jobChanged, rtwChanged, returnChanged, carChanged, dayChanged, jobDeleted, partReqChanged, catChanged, catDeleted, rentalReportSigned, enabled, _test: { GP, carNames, flush, applyCarColors, STAGE_COLOR, applyDays, buildDayPush, dayLabel, noteVersion, applyLocations, parseCarHeader, parseTag, readCell, jobCells, carCells, normHeader, applyJobEdit, applyCarEdit, fullSync, buildJobPush, buildCarPush, queue } };
};
module.exports.JOB_HEADERS = JOB_HEADERS;
module.exports.normHeader = normHeader;
