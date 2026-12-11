// Rental log → the car's day block on the RENTAL tab, written straight into the sheet through the Sheets API
// (src/gsheet-api.js), instead of through the Apps Script in the sheet.
//
// The tab is found by looking, not by its name: any tab whose name has RENTAL in it (RENTAL26, DECEMBER RENTAL 26, …)
// with a day block for that date (the date in column A, the labels DATE OUT / DATE IN / FUEL OUT / FUEL IN /
// MILEAGE / CUSTOMER / JOB # in column B, down to the next date) and the car's column (row 1 starts with DC3, #3 …).
// A label that's in a block twice (DATE IN) is written in the first one, the same as the sheet's script reads it.
//
// Switched on with GSHEET_RENTAL=1 (plus GOOGLE_SA_KEY and GSHEET_ID). While it's on, rental log lines don't go
// through the sheet's script at all.
const { serialDate } = require('./gsheet-api');
const ON = v => /^(1|on|true|yes)$/i.test(String(v || '').trim());
const CAR_NUM = /^\s*(?:#\s*(?:DC\s*)?|DC\s*)(\d+)/i;
const normLabel = l => String(l ?? '').toUpperCase().replace(/\s+/g, ' ').replace(/\s*#\s*/g, '#').trim();
// Typed as a person would (dates and numbers understood) vs. kept exactly as text (fuel "1/2" must not become Jan 2)
const TYPED = new Set(['DATE OUT', 'DATE IN', 'MILEAGE']);

module.exports = function rental({ api }) {
  const enabled = () => api.configured() && ON(process.env.GSHEET_RENTAL);

  // One tab, read once per batch: { title, cars: { '3': col }, blocks: { 'YYYY-MM-DD': { LABEL: row } } }
  function mapTab(title, rows) {
    const cars = {};
    (rows[0] || []).forEach((h, i) => { const m = String(h ?? '').match(CAR_NUM); if (m && !(m[1] in cars)) cars[String(Number(m[1]))] = i + 1; });
    const blocks = {};
    let cur = null;
    for (let r = 4; r < rows.length; r++) {
      const day = serialDate(rows[r]?.[0]);
      if (day) { cur = blocks[day] = blocks[day] || {}; }
      if (!cur) continue;
      const label = normLabel(rows[r]?.[1]);
      if (label && !(label in cur)) cur[label] = r + 1;
    }
    return { title, cars, blocks };
  }
  async function rentalTabs() {
    const out = [];
    for (const t of (await api.tabs(true)).filter(t => /RENTAL/i.test(t.title))) out.push(mapTab(t.title, await api.values(t.title, 'UNFORMATTED_VALUE')));
    return out;
  }

  /**
   * items: [{ num: '3', date: 'YYYY-MM-DD', fields: { 'DATE OUT': '12/8', 'FUEL OUT': '1/2', 'JOB#': 'F301' } }]
   * Returns one result per item: { ok: true, tab } or { missing: 'why' }. Throws only when the sheet can't be reached.
   */
  async function writeDays(items) {
    if (!items.length) return [];
    const tabs = await rentalTabs();
    const typed = [], raw = [], results = [];
    for (const it of items) {
      const num = String(Number(it.num));
      const t = tabs.find(x => x.blocks[it.date] && x.cars[num]);
      if (!t) {
        results.push({ missing: !tabs.length ? 'the sheet has no RENTAL tab' : !tabs.some(x => x.cars[num]) ? `car ${num} isn't on a RENTAL tab` : `no day block for ${it.date}` });
        continue;
      }
      const block = t.blocks[it.date], col = t.cars[num], skipped = [];
      for (const [label, value] of Object.entries(it.fields || {})) {
        const L = normLabel(label), row = block[L];
        if (!row) { skipped.push(L); continue; }
        (TYPED.has(L) ? typed : raw).push({ tab: t.title, row, col, value: value == null ? '' : String(value) });
      }
      results.push({ ok: true, tab: t.title, skipped });
    }
    await api.writeCells(typed, 'USER_ENTERED');
    await api.writeCells(raw, 'RAW');
    return results;
  }

  return { enabled, writeDays, _test: { mapTab, normLabel } };
};
