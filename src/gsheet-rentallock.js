// Read-only RENTAL tabs (Integrations → Google Sheet → "Lock the RENTAL tabs").
//
// With the lock on, Dent Center is where cars are assigned, stages are changed (Detailed, Dirty, Reserved…) and the
// rental log is kept; the RENTAL tabs (RENTALS26, DECEMBER RENTAL 26…) only show it:
//  - every tab with RENTAL in its name gets a Google protected range that only the service account (and, as Google
//    always allows, the sheet's owner) can edit. The Apps Script runs as the owner, so it keeps writing to them.
//    Checked every hour, so a new month's tab gets locked too. Turning the lock off removes those protections.
//  - anything the sheet still sends from a RENTAL tab (car rows 1–4, day blocks, stage colors, header colors) is
//    ignored, and Dent Center's own values are sent back over it (src/gsheet.js).
// Needs the Sheets API (GOOGLE_SA_KEY + GSHEET_ID) with the sheet shared with the service account as an Editor.
const DESC = 'Dent Center: read-only. Assign cars, change stages and keep the rental log in Dent Center.';

module.exports = function rentalLock({ api, setting, setSetting }) {
  const on = () => setting('gsheet_rental_lock') === '1';
  let busy = null;
  async function run() {
    if (!api.configured()) throw new Error('The Google Sheets connection (GOOGLE_SA_KEY and GSHEET_ID) is not set up');
    const want = on(), email = api.email();
    const m = await api.meta('sheets(properties(sheetId,title),protectedRanges(protectedRangeId,description))');
    const requests = [], locked = [], unlocked = [];
    for (const s of m.sheets || []) {
      const t = s.properties || {};
      if (!/RENTAL/i.test(t.title || '')) continue;
      const mine = (s.protectedRanges || []).filter(p => p.description === DESC);
      if (want && !mine.length) {
        requests.push({ addProtectedRange: { protectedRange: { range: { sheetId: t.sheetId }, description: DESC, warningOnly: false, editors: { users: email ? [email] : [] } } } });
        locked.push(t.title);
      } else if (!want && mine.length) {
        for (const p of mine) requests.push({ deleteProtectedRange: { protectedRangeId: p.protectedRangeId } });
        unlocked.push(t.title);
      }
    }
    await api.batch(requests);
    setSetting('gsheet_rental_lock_last', new Date().toISOString());
    setSetting('gsheet_rental_lock_error', '');
    return { on: want, locked, unlocked };
  }
  // one at a time; a failure is kept for the Integrations page
  function apply() {
    busy = (busy || Promise.resolve()).then(run).catch(e => { setSetting('gsheet_rental_lock_error', e.message); throw e; });
    return busy;
  }
  const status = () => ({ on: on(), configured: api.configured(), email: api.email(), last: setting('gsheet_rental_lock_last'), lastError: setting('gsheet_rental_lock_error') });
  return { on, apply, status, DESC };
};
