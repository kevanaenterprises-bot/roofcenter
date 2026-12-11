// The RETURNS tab on the Google Sheet ⇄ parts returns in Dent Center (src/returns.js). Used by src/gsheet-parts.js.
// One row per part going back, with Dent Center's id in "DC ID". The tab is made by the sheet's script the first time.
// Typed on the sheet and sent to Dent Center: REASON, RA #, NOTES, STATUS (TO RETURN / RETURNED / CREDITED),
// CREDIT MEMO # and CREDIT $ (CREDITED with CREDIT $ blank = the credit expected). Everything else comes from Dent Center.
// Row color: none = to return, yellow = returned (waiting on the credit), green = credited.
// Returns are started from the job in Dent Center (they come from the job's receipts); a new row typed here is skipped.
const RET_TAB = 'RETURNS';
const RET_COLS = [
  ['id', '^DC ID$', 'DC ID'], ['date', '^DATE$', 'DATE'], ['job_no', '^JOB#?$', 'JOB#'], ['vendor', '^DEALER', 'DEALER'], ['invoice_no', '^INVOICE#$', 'INVOICE #'],
  ['description', '^PART$', 'PART'], ['part_number', '^PART#$', 'PART #'], ['qty', '^QTY$', 'QTY'], ['unit_price', '^PRICE( EACH)?$', 'PRICE EACH'],
  ['amount', '^CREDIT EXPECTED', 'CREDIT EXPECTED'], ['reason', '^REASON', 'REASON'], ['ra_number', '^RA#', 'RA #'], ['status', '^STATUS', 'STATUS'],
  ['returned_at', '^RETURNED$', 'RETURNED'], ['returned_by', '^RETURNED BY', 'RETURNED BY'], ['credit_memo', '^CREDIT MEMO', 'CREDIT MEMO #'],
  ['credit_amount', '^CREDIT \\$|^CREDIT$|^CREDIT AMOUNT', 'CREDIT $'], ['credited_at', '^CREDITED$', 'CREDITED'], ['note', '^NOTES?$', 'NOTES'],
];
const SHEET_STATUS = { to_return: 'TO RETURN', returned: 'RETURNED', credited: 'CREDITED' };
const COLOR = { to_return: '', returned: 'yellow', credited: 'green' };

module.exports = function gsheetReturns({ db, normHeader, text, plain, sheetDate, getSnap, putSnap, returns }) {
  function keysOf(headers) {
    const out = {};
    (headers || []).forEach((h, i) => {
      const n = normHeader(h);
      if (!n) return;
      for (const [k, re] of RET_COLS) if (!(k in out) && new RegExp(re).test(n)) { out[k] = i; break; }
    });
    return out;
  }
  const T = v => ({ t: 'text', v: v === null || v === undefined ? '' : String(v) });
  const N = v => (v === null || v === undefined || v === '' ? T('') : { t: 'number', v: Number(v) });
  const D = iso => (iso ? { t: 'date', v: String(iso).slice(0, 10) } : T(''));
  const cellKey = c => (c ? c.t + ':' + String(c.v ?? '') : 'text:');
  const get = id => db.prepare('SELECT * FROM part_returns WHERE id = ?').get(id);
  const localDay = iso => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: process.env.TZ || 'America/Phoenix' }) : null);

  function cells(r) {
    return {
      id: N(r.id), date: D(localDay(r.created_at)), job_no: T(r.job_no), vendor: T(r.vendor), invoice_no: T(r.invoice_no), description: T(r.description),
      part_number: T(r.part_number), qty: N(r.qty), unit_price: N(r.unit_price), amount: N(r.amount), reason: T(r.reason), ra_number: T(r.ra_number),
      status: T(SHEET_STATUS[r.status] || r.status), returned_at: D(localDay(r.returned_at)), returned_by: T(r.returned_by), credit_memo: T(r.credit_memo),
      credit_amount: N(r.credit_amount), credited_at: D(localDay(r.credited_at)), note: T(r.note), color: { t: 'color', v: COLOR[r.status] ?? '' },
    };
  }
  function buildPush(id) {
    const r = get(id);
    if (!r) return null;
    const c = cells(r), snap = getSnap('partret', id), fields = {};
    for (const [k, v] of Object.entries(c)) if (!snap || cellKey(snap[k]) !== cellKey(v)) fields[k] = v;
    if (!Object.keys(fields).length) return null;
    fields.id = c.id;
    return { item: { tab: RET_TAB, id, fields }, commit: () => putSnap('partret', id, c) };
  }

  const tx = raw => { const t = text(raw); return t ? t.replace(/\s+/g, ' ').trim() : null; };
  const moneyOf = raw => { const v = plain(raw); if (typeof v === 'number') return Math.round(v * 100) / 100; const t = String(v ?? '').replace(/[$,\s]/g, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined; };
  const statusOf = raw => { const t = String(text(raw) || '').toUpperCase(); return /CREDIT/.test(t) ? 'credited' : /RETURNED|DROPPED|BACK/.test(t) ? 'returned' : /TO RETURN|PENDING|^RETURN$/.test(t) ? 'to_return' : null; };

  // mode 'edit': the edited cells. mode 'full': only the notes-type cells the sheet has (Dent Center's status, credits and
  // part details win, and are sent back where the sheet differs).
  function applyRow(item, who, mode = 'edit') {
    const keys = keysOf(item.headers), vals = item.values || [];
    const val = k => (k in keys ? vals[keys[k]] : undefined);
    const id = Number(text(val('id'))) || null;
    if (!id) return text(val('job_no')) || text(val('description')) ? { skipped: 'a new row on RETURNS — returns are started from the job in Dent Center' } : { skipped: 'empty row' };
    const r = get(id);
    if (!r) return { skipped: `DC ID ${id} isn't a return in Dent Center (canceled there?)` };
    const edited = mode === 'edit' && Array.isArray(item.edited) ? new Set(item.edited) : null;
    const has = k => k in keys && (!edited || edited.has(keys[k])) && !(mode === 'full' && text(vals[keys[k]]) === '');
    const R = returns(), changed = [];
    // notes-type cells
    const plainSets = {};
    for (const k of ['reason', 'ra_number', 'note']) if (has(k)) plainSets[k] = tx(val(k));
    if (Object.keys(plainSets).length && R.edit(id, plainSets, who).length) changed.push(...Object.keys(plainSets));
    if (mode === 'edit') {
      // the status typed on the sheet moves the return along (or back)
      const want = has('status') ? statusOf(val('status')) : null;
      const amount = has('credit_amount') ? moneyOf(val('credit_amount')) : undefined, memo = has('credit_memo') ? tx(val('credit_memo')) : undefined;
      const order = { to_return: 0, returned: 1, credited: 2 };
      if (want && want !== r.status) {
        if (order[want] > order[r.status]) {
          if (want === 'returned' || r.status === 'to_return') R.setReturned([id], who);
          if (want === 'credited') {
            // CREDIT $ / CREDIT MEMO # from the row as it is now (they may have been typed before the status)
            const amt = amount !== undefined ? amount : 'credit_amount' in keys ? moneyOf(vals[keys.credit_amount]) : null;
            const m = memo !== undefined ? memo : 'credit_memo' in keys ? tx(vals[keys.credit_memo]) : null;
            R.setCredited([id], { memo: m, amount: amt === undefined ? null : amt }, who);
          }
        } else {
          while (order[get(id).status] > order[want]) R.undo(id, who);
        }
        changed.push('status');
      } else if (get(id).status === 'credited' && (amount !== undefined || memo !== undefined)) {
        if (R.setCredit(id, { memo, amount: amount === undefined ? undefined : amount }, who)) changed.push('credit');
      }
    }
    // what the sheet has now is in sync; the rest (and anything Dent Center refused) goes back to it
    const now = cells(get(id)), snap = mode === 'full' ? {} : (getSnap('partret', id) || {});
    snap.id = now.id;
    for (const [k, i] of Object.entries(keys)) {
      if (!(k in now) || k === 'id') continue;
      if (mode === 'full' ? text(vals[i]) !== '' && cellKey(now[k]) === cellKey(sheetCell(k, vals[i])) : (!edited || edited.has(i)) && ['reason', 'ra_number', 'note'].includes(k)) snap[k] = now[k];
    }
    if (mode === 'full' && 'color' in item && (item.color || '') === now.color.v) snap.color = now.color;
    putSnap('partret', id, snap);
    return changed.length ? { updated: id, fields: changed, kind: 'partret' } : { unchanged: id, kind: 'partret' };
  }
  // A sheet cell as Dent Center would write it (to tell whether the sheet already matches)
  function sheetCell(k, raw) {
    if (['qty', 'unit_price', 'amount', 'credit_amount', 'id'].includes(k)) { const n = moneyOf(raw); return n === null || n === undefined ? T(text(raw)) : { t: 'number', v: n }; }
    if (['date', 'returned_at', 'credited_at'].includes(k)) { const d = sheetDate(raw); return d ? { t: 'date', v: d } : T(text(raw)); }
    if (k === 'status') { const s = statusOf(raw); return T(s ? SHEET_STATUS[s] : text(raw)); }
    return T(tx(raw));
  }
  const allIds = () => db.prepare('SELECT id FROM part_returns').all().map(r => r.id);
  return { keysOf, buildPush, applyRow, allIds };
};
module.exports.RET_TAB = RET_TAB;
module.exports.RET_COLS = RET_COLS;
