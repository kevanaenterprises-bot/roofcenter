// Parts on the Google Sheet (used by src/gsheet.js):
//  PARTS tab          — parts orders, one row each (the old "ARIZONA PARTS FORM" responses). Dent Center writes the
//                       orders sent from jobs; "Parts ordered", "Parts ETA" and "Dealership" typed on the sheet come
//                       back to the order (and the app's own edits of them go to the sheet).
//  PARTS CATALOG tab  — the parts catalog (parts read off the receipts on jobs). Created by the sheet's script if
//                       missing. Edits there update the catalog; a new row typed with a PART adds a part.
// Each row carries Dent Center's id in a "DC ID" column (added at the end of the tab if it isn't there).
const PARTS = require('./parts');
const { jobCar } = require('./partscatalog');

const PARTS_TAB = 'PARTS', CAT_TAB = 'PARTS CATALOG';
// [key, header pattern (on the normalized header), header to add when missing]
const PR_COLS = [
  ['id', '^DC ID$', 'DC ID'], ['ts', '^TIMESTAMP$'], ['job_no', '^JOB'], ['vin', '^VIN'], ['tech', '^TECH'], ['vehicle', '^MAKE'],
  ['parts', '^CHECK PARTS'], ['supp_parts', 'SUPP'], ['misc_parts', '^MISC'], ['prior_damage', 'PRIOR DAMAGE'], ['mouldings', 'MOULDING|MOLDING'],
  ['ordered_note', '^(PARTS )?ORDERED'], ['eta', '\\bETA\\b'], ['dealership', '^(DEALER|VENDOR)'], ['salesman', 'SALES ?(MAN|PERSON|REP)'], ['store_phone', 'PHONE'],
];
const CAT_COLS = [
  ['id', '^DC ID$', 'DC ID'], ['date', '^DATE$', 'DATE'], ['job_no', '^JOB#?$', 'JOB#'], ['year', '^YEAR$', 'YEAR'], ['make', '^MAKE$', 'MAKE'],
  ['model', '^MODEL$', 'MODEL'], ['vin', '^VIN#?$', 'VIN'], ['description', '^PART$', 'PART'], ['part_number', '^PART#$', 'PART #'],
  ['qty', '^QTY$', 'QTY'], ['unit_price', '^PRICE( EACH)?$', 'PRICE EACH'], ['total', '^TOTAL$', 'TOTAL'], ['vendor', '^VENDOR$', 'VENDOR'],
  ['invoice_no', '^INVOICE#$', 'INVOICE #'], ['receipt', '^RECEIPT$', 'RECEIPT'],
];
// Row colors on the PARTS tab: yellow = ordered, green = here (received), blue = glass. Dent Center's status sets the
// color (received / done → green, a glass order not here yet → blue, ordered → yellow, requested → no color), and a row
// recolored on the sheet sets the status (yellow → Ordered, green → Received, blue → Glass).
const colorOf = r => (['received', 'done'].includes(r.status) ? 'green' : r.glass ? 'blue' : r.status === 'ordered' ? 'yellow' : '');

const RTW = require('./gsheet-rtw');
const RET = require('./gsheet-returns');
const SPEC = { [PARTS_TAB]: { cols: PR_COLS, kind: 'partreq' }, [CAT_TAB]: { cols: CAT_COLS, kind: 'partcat' }, [RTW.RTW_TAB]: { cols: RTW.RTW_COLS, kind: 'rtw' },
  [RET.RET_TAB]: { cols: RET.RET_COLS, kind: 'partret' } };
// What the sheet's script needs to find / add columns: { tab: { key: [pattern, headerToAdd] } }
const MATCH = Object.fromEntries(Object.entries(SPEC).map(([t, s]) => [t, Object.fromEntries(s.cols.map(([k, re, add]) => [k, [re, add || '']]))]));

module.exports = function gsheetParts({ db, normHeader, text, plain, sheetDate, getSnap, putSnap, appUrl, returns = () => null }) {
  const R = RTW({ db, normHeader, text, plain, sheetDate, getSnap, putSnap }); // the RTW tab
  const RT = RET({ db, normHeader, text, plain, sheetDate, getSnap, putSnap, returns }); // the RETURNS tab
  // headers (as on the sheet) → { key: column index }
  function keysOf(tab, headers) {
    const out = {};
    (headers || []).forEach((h, i) => {
      const n = normHeader(h);
      if (!n) return;
      for (const [k, re] of SPEC[tab].cols) if (!(k in out) && new RegExp(re).test(n)) { out[k] = i; break; }
    });
    return out;
  }
  const T = v => ({ t: 'text', v: v === null || v === undefined ? '' : String(v) });
  const N = v => (v === null || v === undefined || v === '' ? T('') : { t: 'number', v: Number(v) });
  const cellKey = c => (c ? c.t + ':' + String(c.v ?? '') : 'text:');

  // ---- Dent Center → cells ----
  function prCells(r) {
    const job = db.prepare('SELECT job_no FROM jobs WHERE id = ?').get(r.job_id) || {};
    const parts = JSON.parse(r.parts || '[]'), mould = JSON.parse(r.mouldings || '[]');
    return {
      id: N(r.id), ts: r.created_at ? { t: 'datetime', v: r.created_at } : T(''), job_no: T(job.job_no), vin: T(r.vin), tech: T(r.tech), vehicle: T(r.vehicle),
      parts: T([...parts, r.other_part].filter(Boolean).join(', ')), supp_parts: T(r.supp_parts), misc_parts: T(r.misc_parts), prior_damage: T(r.prior_damage),
      mouldings: T(mould.map(m => m.replace(/^Other:\s*/, '')).join(', ')), ordered_note: T(r.ordered_note), eta: T(r.eta), dealership: T(r.dealership), salesman: T(r.salesman), store_phone: T(r.store_phone),
      color: { t: 'color', v: colorOf(r) },
    };
  }
  function catCells(r) {
    return {
      id: N(r.id), date: r.date ? { t: 'date', v: r.date } : T(''), job_no: T(r.job_no), year: N(r.year), make: T(r.make), model: T(r.model), vin: T(r.vin),
      description: T(r.description), part_number: T(r.part_number), qty: N(r.qty), unit_price: N(r.unit_price), total: N(r.total), vendor: T(r.vendor),
      invoice_no: T(r.invoice_no), receipt: T(r.receipt_file_id ? `${appUrl()}/api/receipt-files/${r.receipt_file_id}` : ''),
    };
  }
  const rowOf = (kind, id) => kind === 'partreq'
    ? db.prepare("SELECT * FROM part_requests WHERE id = ? AND kind = 'parts'").get(id)
    : db.prepare('SELECT * FROM parts_catalog WHERE id = ?').get(id);
  const cellsOf = (kind, r) => (kind === 'partreq' ? prCells(r) : catCells(r));
  const tabOf = kind => (kind === 'partreq' ? PARTS_TAB : kind === 'rtw' ? RTW.RTW_TAB : kind === 'partret' ? RET.RET_TAB : CAT_TAB);

  // what to send for one row: only the cells that changed since the sheet last had them
  function buildPush(kind, id) {
    if (kind === 'rtw') return R.buildPush(id);
    if (kind === 'partret') return RT.buildPush(id);
    const r = rowOf(kind, id);
    if (!r) return null;
    const cells = cellsOf(kind, r), snap = getSnap(kind, id);
    const fields = {};
    for (const [k, c] of Object.entries(cells)) if (!snap || cellKey(snap[k]) !== cellKey(c)) fields[k] = c;
    if (!Object.keys(fields).length) return null;
    fields.id = cells.id; // always: it's how the row is found
    return { item: { tab: tabOf(kind), id, fields }, commit: () => putSnap(kind, id, cells) };
  }

  // ---- cells → Dent Center ----
  const tx = raw => { const t = text(raw); return t ? t.replace(/\s+/g, ' ').trim() : null; };
  const numOf = raw => { const v = plain(raw); if (typeof v === 'number') return v; const t = String(v ?? '').replace(/[$,\s]/g, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : undefined; };
  function prValue(k, raw) {
    if (k === 'parts') {
      const known = [], other = [];
      for (const p of String(text(raw) || '').split(',').map(s => s.trim()).filter(Boolean)) { const m = PARTS.PARTS.find(x => x.toUpperCase() === p.toUpperCase()); (m ? known : other).push(m || p); }
      return { parts: JSON.stringify(known), other_part: other.join(', ') || null };
    }
    if (k === 'mouldings') {
      const list = String(text(raw) || '').split(',').map(s => s.trim()).filter(Boolean).map(m => PARTS.MOULDINGS.find(x => x === m.toUpperCase()) || 'Other: ' + m);
      return { mouldings: JSON.stringify(list) };
    }
    if (k === 'vin') { const t = tx(raw); return { vin: t ? t.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-17) || t : null }; }
    if (['tech', 'vehicle', 'supp_parts', 'misc_parts', 'prior_damage', 'ordered_note', 'eta', 'dealership', 'salesman', 'store_phone'].includes(k)) return { [k]: tx(raw) };
    return {};
  }
  function catValue(k, raw) {
    if (['qty', 'unit_price', 'total'].includes(k)) { const n = numOf(raw); return n === undefined ? {} : { [k]: n === null ? null : Math.round(n * 100) / 100 }; }
    if (k === 'year') { const n = numOf(raw); return n === undefined ? {} : { year: n >= 1950 && n <= 2100 ? Math.round(n) : null }; }
    if (k === 'date') { const d = sheetDate(raw); return d === null ? {} : { date: d || null }; }
    if (k === 'vin') { const t = tx(raw); return { vin: t ? t.replace(/\s+/g, '').toUpperCase() : null }; }
    if (['job_no', 'make', 'model', 'description', 'part_number', 'vendor', 'invoice_no'].includes(k)) return { [k]: tx(raw) };
    return {};
  }
  const jobByNo = no => (no ? db.prepare('SELECT * FROM jobs WHERE upper(trim(job_no)) = upper(?)').get(String(no).trim()) : null);
  // status of an order that came from the sheet: received / ordered / requested from what's typed there
  const statusFrom = r => (/RECEIV/i.test(`${r.eta || ''} ${r.ordered_note || ''}`) ? 'received' : r.ordered_note ? 'ordered' : 'requested');
  // what a row color means for an order: { status?, glass? } (white / other colors mean nothing)
  function fromColor(color, r) {
    if (color === 'green') return ['received', 'done'].includes(r.status) ? {} : { status: 'received' };
    if (color === 'yellow') return r.status === 'ordered' ? {} : { status: 'ordered' };
    if (color === 'blue') return r.glass ? {} : { glass: 1 };
    return {};
  }
  // A row recolored on the sheet
  function applyColor(id, color, who, tab = PARTS_TAB) {
    if (tab === RTW.RTW_TAB) return R.applyColor(id, color, who);
    const r = rowOf('partreq', id);
    if (!r) return { skipped: `DC ID ${id} isn't in Dent Center` };
    const sets = fromColor(color, r);
    if (sets.status) Object.assign(sets, { status_at: new Date().toISOString(), status_by: who });
    if (Object.keys(sets).length) db.prepare(`UPDATE part_requests SET ${Object.keys(sets).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(sets), id);
    // the sheet shows this color now; if Dent Center's color still differs (e.g. yellow on a glass order) it stays as the sheet has it
    const snap = getSnap('partreq', id) || {};
    snap.color = prCells(rowOf('partreq', id)).color;
    putSnap('partreq', id, snap);
    return Object.keys(sets).length ? { updated: id, fields: Object.keys(sets) } : { unchanged: id };
  }

  // One sheet row. item: { tab, row, headers, values, edited? (column indexes; missing = whole row) }
  //   mode 'edit': only the edited cells are applied.  mode 'full': the sheet wins where it has something that differs,
  //   Dent Center keeps (and sends) what the sheet is missing.
  // Returns { set_id } when a new Dent Center row was made (the script writes the id into the row).
  function applyRow(item, who, mode = 'edit') {
    const tab = item.tab, spec = SPEC[tab];
    if (!spec) return { skipped: 'not a parts tab' };
    if (spec.kind === 'rtw') return R.applyRow(item, who, mode);
    if (spec.kind === 'partret') return returns() ? RT.applyRow(item, who, mode) : { skipped: 'returns not set up' };
    const keys = keysOf(tab, item.headers), vals = item.values || [];
    const get = k => (k in keys ? vals[keys[k]] : undefined);
    const edited = mode === 'edit' && Array.isArray(item.edited) ? new Set(item.edited) : null;
    const id = Number(text(get('id'))) || null;
    const conv = spec.kind === 'partreq' ? prValue : catValue;
    const want = {}, sheetHas = {};
    for (const [k, i] of Object.entries(keys)) {
      if (k === 'id' || k === 'ts' || k === 'receipt' || (spec.kind === 'partreq' && k === 'job_no')) continue;
      if (edited && !edited.has(i)) continue;
      sheetHas[k] = text(vals[i]) !== '';
      if (mode === 'full' && !sheetHas[k]) continue;
      Object.assign(want, conv(k, vals[i]));
    }
    let r = id ? rowOf(spec.kind, id) : null;
    if (!r) {
      if (id) return { skipped: `DC ID ${id} isn't in Dent Center (deleted there?)` };
      if (spec.kind === 'partreq') {
        const job = jobByNo(text(get('job_no')));
        if (!job) return text(get('job_no')) ? { skipped: `job ${text(get('job_no'))} isn't in Dent Center` } : { skipped: 'no job number' };
        const all = {}; for (const k of Object.keys(keys)) Object.assign(all, prValue(k, vals[keys[k]]));
        const tsRaw = get('ts'), ts = tsRaw && typeof tsRaw === 'object' && tsRaw.iso ? tsRaw.iso : new Date().toISOString();
        const row = { job_id: job.id, kind: 'parts', parts: '[]', mouldings: '[]', ...all, created_by_name: who, created_at: ts };
        row.status = statusFrom(row); row.status_by = who;
        Object.assign(row, fromColor(item.color, { status: row.status, glass: 0 }));
        const cols = Object.keys(row);
        const nid = Number(db.prepare(`INSERT INTO part_requests (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => row[c])).lastInsertRowid);
        snapFromSheet('partreq', nid, keys, vals, item.color);
        return { created: nid, set_id: nid, kind: 'partreq' };
      }
      const all = {}; for (const k of Object.keys(keys)) Object.assign(all, catValue(k, vals[keys[k]]));
      if (!all.description && !all.part_number) return { skipped: 'no part yet' };
      const job = jobByNo(all.job_no);
      if (job) { all.job_id = job.id; const car = jobCar(job); for (const k of ['year', 'make', 'model', 'vin']) if (!all[k]) all[k] = car[k] || null; }
      if (all.total == null && all.unit_price != null) all.total = Math.round(all.unit_price * (all.qty || 1) * 100) / 100;
      const row = { ...all, source: 'manual', created_by_name: who };
      const cols = Object.keys(row);
      const nid = Number(db.prepare(`INSERT INTO parts_catalog (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => row[c])).lastInsertRowid);
      snapFromSheet('partcat', nid, keys, vals);
      return { created: nid, set_id: nid, kind: 'partcat' }; // the car / total it filled in go back to the sheet
    }
    const sets = {};
    for (const [k, v] of Object.entries(want)) if (String(r[k] ?? '') !== String(v ?? '')) sets[k] = v;
    if (spec.kind === 'partreq' && mode === 'full' && item.color) Object.assign(sets, fromColor(item.color, { ...r, ...sets }));
    if (spec.kind === 'partreq' && !sets.status && (sets.ordered_note !== undefined || sets.eta !== undefined)) {
      const st = statusFrom({ ...r, ...sets });
      if (r.status === 'requested' && st !== 'requested' || r.status === 'ordered' && st === 'received') Object.assign(sets, { status: st, status_at: new Date().toISOString(), status_by: who });
    }
    if (spec.kind === 'partcat') {
      // price or qty changed on the sheet (and not the total): the line total follows
      if (('unit_price' in sets || 'qty' in sets) && !('total' in want)) {
        const unit = 'unit_price' in sets ? sets.unit_price : r.unit_price, qty = 'qty' in sets ? sets.qty : r.qty;
        if (unit !== null && unit !== undefined) { const t = Math.round(unit * (qty || 1) * 100) / 100; if (t !== r.total) sets.total = t; }
      }
      // a job # typed on the sheet: link the job and fill in the car where it's blank
      if ('job_no' in sets) { const job = jobByNo(sets.job_no); sets.job_id = job ? job.id : null; if (job) { const car = jobCar(job); for (const k of ['year', 'make', 'model', 'vin']) if (!r[k] && !sets[k] && car[k]) sets[k] = car[k]; } }
      if (Object.keys(sets).length) sets.edited_by = who;
    }
    if (spec.kind === 'partreq' && sets.status && !sets.status_at) Object.assign(sets, { status_at: new Date().toISOString(), status_by: who });
    if (Object.keys(sets).length) db.prepare(`UPDATE ${spec.kind === 'partreq' ? 'part_requests' : 'parts_catalog'} SET ${Object.keys(sets).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(sets), r.id);
    // the sheet now has these: remember them so they aren't sent back. In a full sync, cells the sheet is missing are
    // left out of the snapshot so Dent Center fills them in.
    const now = cellsOf(spec.kind, rowOf(spec.kind, r.id)), snap = mode === 'full' ? {} : (getSnap(spec.kind, r.id) || {});
    for (const [k, i] of Object.entries(keys)) if (mode === 'full' ? text(vals[i]) !== '' : (!edited || edited.has(i))) snap[k] = now[k];
    // the row's color: a colored row is in sync; an uncolored one (full sync) gets Dent Center's color
    if (spec.kind === 'partreq' && mode === 'full' && ['green', 'yellow', 'blue'].includes(item.color)) snap.color = now.color;
    putSnap(spec.kind, r.id, snap);
    return Object.keys(sets).length ? { updated: r.id, fields: Object.keys(sets), kind: spec.kind } : { unchanged: r.id };
  }
  // A row that came from the sheet: what the sheet has is in sync (blank cells are left out so they get filled in)
  function snapFromSheet(kind, id, keys, vals, color) {
    const now = cellsOf(kind, rowOf(kind, id)), snap = {};
    for (const [k, i] of Object.entries(keys)) if (text(vals[i]) !== '') snap[k] = now[k];
    if (kind === 'partreq' && ['green', 'yellow', 'blue'].includes(color)) snap.color = now.color;
    putSnap(kind, id, snap);
  }
  // Every Dent Center row of a kind (to add the ones the sheet doesn't have)
  const allIds = kind => kind === 'rtw' ? R.allIds() : kind === 'partret' ? RT.allIds() : (kind === 'partreq'
    ? db.prepare("SELECT id FROM part_requests WHERE kind = 'parts'").all() : db.prepare('SELECT id FROM parts_catalog').all()).map(r => r.id);

  return { PARTS_TAB, CAT_TAB, RET_TAB: RET.RET_TAB, MATCH, SPEC, keysOf, buildPush, applyRow, applyColor, allIds, tabOf };
};
module.exports.PARTS_TAB = PARTS_TAB;
module.exports.CAT_TAB = CAT_TAB;
