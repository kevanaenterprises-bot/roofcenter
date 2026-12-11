// The RTW tab on the Google Sheet ⇄ Roof Center's RTW page (used by src/gsheet-parts.js / src/gsheet.js).
// One row per job, found by the "DC ID" column (the job's id; added at the end of the tab), or by JOB NUMBER for rows
// that don't have one yet. The RTW tab is its own list: its CUSTOMER NAME, CAR, TECH, NOTES… are kept apart from the
// job's own fields (the month tabs), so the two never overwrite each other. AMOUNT APPROVED and SUPP1-3 are the job's.
// Row color: yellow = waiting on the owner (don't start). Taking the yellow off, here or on the sheet, clears the job
// to start and fills in the Approval date.
const RTW_TAB = 'RTW';
// [key (jobs column), header pattern on the normalized header, header to add when missing, kind]
const RTW_COLS = [
  ['id', '^DC ID$', 'DC ID'], ['job_no', '^JOB ?(NUMBER|#|NO\\b)'],
  ['rtw_customer', '^CUSTOMER'], ['rtw_car', '^CAR$'], ['rtw_insurance', '^INSURANCE'], ['est_received', 'EST RECEIVED'], ['rtw_on', 'PUT ON'],
  ['dispatched', 'DISPATCHED'], ['rtw_tech', '^TECH$'], ['rtw_sales', '^SALES'], ['rtw_notes', '^NOTES$'], ['adjuster_notes', '^ADJUSTER'],
  ['amount_approved', '^AMOUNT APPROVED', '', 'money'], ['rtw_after_ded', 'AFTER DEDUCTIBLE'], ['rtw_deductible', '^DEDUCTIBLE'],
  ['supp1', '^SUPP ?1$', '', 'money'], ['supp2', '^SUPP ?2$', '', 'money'], ['supp3', '^SUPP ?3$', '', 'money'],
  ['our_amount', '^OUR AMOUNT'], ['ins_paid_pct', '^% ?INS'], ['threshold_pct', '^% ?THRESHOLD'], ['rtw_approved_at', '^APPROVAL DATE', '', 'date'],
  ['parts_count', 'PARTS ORDERED'], ['panels_painted', 'PANELS PAINTED'], ['rc', '^R/C'], ['tech_notes', '^TECH NOTES'],
  ['rtw_completed', 'REPAIRS COMPLETED'], ['rtw_days', 'DAYS IN REPAIR'], ['rtw_estimate', '^OUR ESTIMATE'],
  ['threshold', '^THRESHOLD$'], ['avc', '^AVC$'], ['carfax', '^CARFAX$'],
];
// RTW fields that are filled in from the job when it first goes on the list (then the RTW tab keeps its own)
const PREFILL = { rtw_customer: j => j.last_name || j.customer_name, rtw_car: j => j.vehicle, rtw_insurance: j => j.insurance, rtw_tech: j => j.tech,
  rtw_sales: j => j.salesperson, rtw_notes: j => j.notes, rtw_deductible: j => j.deductible, rtw_estimate: j => j.estimate_total };
// "12/3 @ 1:44 PM" — how the sheet writes DATE/TIME PUT ON THIS LIST
const stamp = (d = new Date(), tz = process.env.TZ || 'America/Phoenix') => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.month}/${p.day} @ ${p.hour}:${p.minute} ${p.dayPeriod}`;
};
// A sheet date/time → "12/3 @ 2:45 PM"; a plain date (midnight) → "12/3"
const whenText = (iso, tz = process.env.TZ || 'America/Phoenix') => { const t = stamp(new Date(iso), tz); return / @ 12:00 AM$/.test(t) ? t.replace(/ @ 12:00 AM$/, '') : t; };
const today = (tz = process.env.TZ || 'America/Phoenix') => new Date().toLocaleDateString('en-CA', { timeZone: tz });

module.exports = function gsheetRtw({ db, normHeader, text, plain, sheetDate, getSnap, putSnap }) {
  function keysOf(headers) {
    const out = {};
    (headers || []).forEach((h, i) => {
      const n = normHeader(h);
      if (!n) return;
      for (const [k, re] of RTW_COLS) if (!(k in out) && new RegExp(re).test(n)) { out[k] = i; break; }
    });
    return out;
  }
  const T = v => ({ t: 'text', v: v === null || v === undefined ? '' : String(v) });
  const cellKey = c => (c ? c.t + ':' + String(c.v ?? '') : 'text:');
  const job = id => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  const jobByNo = no => (no ? db.prepare('SELECT * FROM jobs WHERE upper(trim(job_no)) = upper(?)').get(String(no).trim()) : null);
  const onList = j => j && j.amount_approved !== null && j.amount_approved !== undefined && String(j.amount_approved) !== '';

  // ---- Roof Center → cells ----
  function cells(j) {
    const out = { id: { t: 'number', v: j.id }, job_no: T(j.job_no) };
    for (const [k, , , kind] of RTW_COLS) {
      if (k === 'id' || k === 'job_no') continue;
      const v = j[k];
      if (kind === 'money') out[k] = v === null || v === undefined || v === '' ? T('') : { t: 'number', v: Number(v) };
      else if (kind === 'date') out[k] = /^\d{4}-\d\d-\d\d$/.test(String(v || '')) ? { t: 'date', v } : T(v);
      else out[k] = T(v);
    }
    out.color = { t: 'color', v: j.rtw_flag === '1' ? 'yellow' : '' };
    return out;
  }
  // Jobs on the RTW list, plus jobs the sheet already has a row for (so a cleared amount shows there too)
  function buildPush(id) {
    const j = job(id), snap = getSnap('rtw', id);
    if (!j || (!onList(j) && !snap)) return null;
    const c = cells(j), fields = {};
    for (const [k, v] of Object.entries(c)) if (!snap || cellKey(snap[k]) !== cellKey(v)) fields[k] = v;
    if (!Object.keys(fields).length) return null;
    fields.id = c.id; fields.job_no = c.job_no; // always: how the row is found (and named, for a new row)
    return { item: { tab: RTW_TAB, id, fields }, commit: () => putSnap('rtw', id, c) };
  }

  // ---- cells → Roof Center ----
  const tx = raw => { const t = text(raw); return t ? t.replace(/[ \t]+/g, ' ').trim() : null; };
  function value(k, kind, raw) {
    if (kind === 'money') {
      const v = plain(raw);
      if (typeof v === 'number') return { [k]: Math.round(v * 100) / 100 };
      const t = String(v ?? '').trim();
      if (!t) return { [k]: null };
      // "$10.964.11": a mistyped thousands point
      const s = t.replace(/[$\s]/g, '').replace(/^(\d{1,3})\.(\d{3})\.(\d{2})$/, '$1$2.$3').replace(/,/g, '');
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? { [k]: Math.round(n * 100) / 100 } : {}; // not a dollar amount: leave Roof Center's
    }
    if (kind === 'date') { const d = sheetDate(raw); return { [k]: d === '' ? null : d || tx(raw) }; }
    if (k === 'rc') { const t = tx(raw); return { rc: t ? t.toUpperCase().slice(0, 5) : null }; }
    // a real date/time in the cell (e.g. 12/3 2:45 PM typed into DATE/TIME PUT ON THIS LIST): keep the time too
    if (raw && typeof raw === 'object' && raw.t === 'date' && raw.iso) return { [k]: whenText(raw.iso) };
    return { [k]: tx(raw) };
  }
  // A color on the sheet → the yellow flag. yellow = on; no color = off (cleared to start). Other colors mean nothing.
  function flagSets(color, j) {
    const was = j.rtw_flag === '1';
    if (color === 'yellow' && !was) return { rtw_flag: '1', rtw_approved_at: null };
    if (color === '' && was) return { rtw_flag: null, rtw_approved_at: today() };
    return {};
  }
  function applyColor(id, color, who) {
    const j = job(id);
    if (!j) return { skipped: `DC ID ${id} isn't a job in Roof Center` };
    const sets = flagSets(color, j);
    if (Object.keys(sets).length) {
      db.prepare(`UPDATE jobs SET ${Object.keys(sets).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(sets), id);
      db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)')
        .run(id, 'rtw_flag', j.rtw_flag === '1' ? 'on' : 'off', sets.rtw_flag ? 'on' : 'off — cleared to start', who);
    }
    // the sheet shows this color now (and the Approval date Roof Center filled in goes back to it)
    const snap = getSnap('rtw', id) || {};
    snap.color = cells(job(id)).color;
    putSnap('rtw', id, snap);
    return Object.keys(sets).length ? { updated: id, kind: 'rtw', fields: Object.keys(sets) } : { unchanged: id };
  }
  // One RTW row. mode 'edit': only the edited cells. mode 'full': the sheet wins where it has something that differs;
  // Roof Center fills in what the sheet is missing. Rows without a DC ID are matched by JOB NUMBER (set_id written back).
  function applyRow(item, who, mode = 'edit') {
    const keys = keysOf(item.headers), vals = item.values || [];
    const get = k => (k in keys ? vals[keys[k]] : undefined);
    const edited = mode === 'edit' && Array.isArray(item.edited) ? new Set(item.edited) : null;
    const id = Number(text(get('id'))) || null;
    let j = id ? job(id) : null, newId = null;
    if (!j) {
      if (id) return { skipped: `DC ID ${id} isn't a job in Roof Center` };
      const no = text(get('job_no'));
      if (!no) return { skipped: 'no job number' };
      j = jobByNo(no);
      if (!j) return { skipped: `job ${no} isn't in Roof Center` };
      newId = j.id;
    }
    const want = {};
    for (const [k, , , kind] of RTW_COLS) {
      if (k === 'id' || k === 'job_no' || !(k in keys)) continue;
      const i = keys[k];
      if (edited && !edited.has(i)) continue;
      if (mode === 'full' && text(vals[i]) === '') continue;
      Object.assign(want, value(k, kind, vals[i]));
    }
    const sets = {};
    for (const [k, v] of Object.entries(want)) if (String(j[k] ?? '') !== String(v ?? '')) sets[k] = v;
    // went on the list from the sheet: date it if the sheet didn't
    if ('amount_approved' in sets && sets.amount_approved !== null && !onList(j) && !j.rtw_on && !want.rtw_on) sets.rtw_on = stamp();
    if (mode === 'full' && 'color' in item) Object.assign(sets, flagSets(item.color === 'yellow' ? 'yellow' : item.color === '' ? '' : 'other', { ...j, ...sets }));
    if (Object.keys(sets).length) {
      db.prepare(`UPDATE jobs SET ${Object.keys(sets).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(sets), j.id);
      const log = db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, ?, ?, ?)');
      for (const [k, v] of Object.entries(sets)) log.run(j.id, k, j[k] == null ? null : String(j[k]), v == null ? null : String(v), who);
    }
    // what the sheet has now is in sync; in a full sync, cells it's missing are left out so Roof Center fills them in
    const now = cells(job(j.id)), snap = mode === 'full' || newId ? {} : (getSnap('rtw', j.id) || {});
    snap.id = now.id; snap.job_no = now.job_no;
    for (const [k, i] of Object.entries(keys)) if (k in now && (mode === 'full' || newId ? text(vals[i]) !== '' : (!edited || edited.has(i)))) snap[k] = now[k];
    // the row's color as the sheet has it is in sync (a color that isn't yellow is left alone until the yellow changes)
    if ('color' in item) snap.color = now.color;
    putSnap('rtw', j.id, snap);
    const r = Object.keys(sets).length ? { updated: j.id, fields: Object.keys(sets), kind: 'rtw' } : { unchanged: j.id, kind: 'rtw' };
    if (newId) r.set_id = newId;
    return r;
  }
  const allIds = () => db.prepare("SELECT id FROM jobs WHERE amount_approved IS NOT NULL AND amount_approved != ''").all().map(r => r.id);

  return { keysOf, buildPush, applyRow, applyColor, allIds };
};
module.exports.RTW_TAB = RTW_TAB;
module.exports.RTW_COLS = RTW_COLS;
module.exports.PREFILL = PREFILL;
module.exports.stamp = stamp;
module.exports.today = today;
