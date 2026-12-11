/**
 * Dent Center ⇄ Google Sheet sync
 * Paste this whole file into the sheet: Extensions → Apps Script → replace everything in Code.gs → Save.
 * Then follow the steps in Dent Center → Settings → Connections → Google Sheet.
 *
 * What it does
 *  - Job tabs (any tab whose cell A1 says JOB NUMBER, e.g. "NOV 26"): when someone edits a row, the edited
 *    cells go to Dent Center's Customers sheet (matched by JOB NUMBER). Changes made in Dent Center come back
 *    into the right row; new jobs are added to the month's tab (e.g. "DEC 26" — created if missing).
 *  - RENTAL tabs (e.g. "NOVEMBER RENTAL 26"): rows 1–4 of each car column (#unit year color make model,
 *    tag, VIN, toll tag) stay in step with Dent Center's Fleet. When a valet signs a rental drop-off or
 *    return in Dent Center, that day's block (DATE OUT / FUEL OUT / MILEAGE / CUSTOMER / JOB #, or
 *    DATE IN / FUEL IN) is filled in for the car. Each day, a car that's red (at a customer) with CUSTOMER and
 *    JOB # empty gets them copied down from the day before (or, with nothing to copy, from the job Dent Center
 *    has the car on). Only empty boxes are filled, once a day per car, so clearing them by hand sticks.
 *  - Car locations: the fill color of each car's top cell on the latest RENTAL tab says where the car is.
 *    Black (or very dark) = Dallas, any other color = Arizona. Dent Center's Fleet page shows it. Color
 *    changes are sent within a few minutes (and right away when Google reports the format change).
 *  - RTW tab: Dent Center's RTW page (jobs with an AMOUNT APPROVED), column for column. Typing in a row updates the
 *    job's RTW page; changes there come back here; a job put on the list in Dent Center is added at the bottom.
 *    Each row's job id goes in a "DC ID" column (rows without one are matched by JOB NUMBER).
 *    Row color: yellow = waiting on the owner. Taking the yellow off (here or in Dent Center) = cleared to start, and
 *    fills in the Approval date. Checked when Google reports the format change, and every few minutes.
 *  - RETURNS tab (made if missing): parts going back to the dealer, one row per part, started from the job in Dent
 *    Center. Typing REASON, RA #, NOTES, STATUS (TO RETURN / RETURNED / CREDITED), CREDIT MEMO # or CREDIT $ here
 *    updates Dent Center (CREDITED puts the credit on the job's costs). Row color: none = to return,
 *    yellow = returned (waiting on the credit), green = credited.
 *  - PARTS tab: parts orders. Orders sent from a job in Dent Center are added here; typing in a row (e.g. Parts
 *    ordered, Parts ETA, Dealership) updates that order in Dent Center, and a new row (or a Google Form response)
 *    with a JOB# Dent Center has becomes an order there. Each row's Dent Center id goes in a "DC ID" column.
 *    Row colors: yellow = ordered, green = here, blue = glass. Recoloring a row sets the order's status in Dent
 *    Center (checked when Google reports the format change, and every 10 minutes); a status changed in Dent Center
 *    recolors the row.
 *  - CAR STATUS + PAPERWORK STATUS (menu: Dent Center → Set up CAR STATUS + PAPERWORK STATUS columns): on every job
 *    tab, CURRENT TASK STATUS is renamed CAR STATUS, a PAPERWORK STATUS column is added right after it, and both get
 *    Dent Center's choices as their dropdown and its colors. A cell can hold several choices ("A; B"), like Dent Center;
 *    those show a small warning corner because they aren't a single dropdown choice, which is fine.
 *  - PARTS CATALOG tab (made if missing): Dent Center's parts catalog, the parts read off the receipts on jobs.
 *    Edits update the catalog; a new row with a PART adds one. Parts deleted in Dent Center are removed here.
 */

var PROP = PropertiesService.getScriptProperties();
var DEFAULT_SERVER = 'https://dentcenter-production.up.railway.app';
// Dent Center checks this: version 2 deletes rows for jobs deleted in Dent Center, and skips (and reports)
// single cells the sheet refuses (e.g. a value that isn't in a dropdown) instead of stopping the whole update.
var SCRIPT_VERSION = 13; // 13: a cell the sheet refuses (dropdown rules) is skipped and reported instead of failing the whole push. 12: CAR STATUS + PAPERWORK STATUS columns. 3: car locations (header color). 4: PARTS and PARTS CATALOG tabs. 5: PARTS row colors. 6: car stage colors. 7: day blocks ⇄ rental log. 8: RTW tab. 9: RETURNS tab. 10: names carried down for red cars. 11: DC car numbers, Dallas cars off the rental tab

// ---------------- menu ----------------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Dent Center')
    .addItem('1. Set up the link…', 'dcSetup')
    .addItem('2. Sync everything now', 'dcFullSync')
    .addSeparator()
    .addItem('Update car locations now', 'dcLocationsNow')
    .addItem('Send today\'s car colors now', 'dcCarColorsNow')
    .addItem('Send this month\'s rental log now', 'dcSendRentalLog')
    .addItem('Test the connection', 'dcTest')
    .addSeparator()
    .addItem('Set up CAR STATUS + PAPERWORK STATUS columns', 'dcSetupStatusColumns')
    .addItem('Put DC in front of the car numbers', 'dcAddDcToCars')
    .addItem('Remove Dallas cars from this month\'s RENTAL tab', 'dcRemoveDallasCars')
    .addItem('Turn the link off', 'dcTurnOff')
    .addToUi();
}

function dcSetup() {
  var ui = SpreadsheetApp.getUi();
  var server = ui.prompt('Dent Center address', 'Press OK to use ' + (PROP.getProperty('server') || DEFAULT_SERVER) + ', or type a different address.', ui.ButtonSet.OK_CANCEL);
  if (server.getSelectedButton() !== ui.Button.OK) return;
  var addr = (server.getResponseText() || PROP.getProperty('server') || DEFAULT_SERVER).trim().replace(/\/+$/, '');
  var secret = ui.prompt('Sync secret', 'Paste the sync secret from Dent Center → Settings → Connections → Google Sheet.', ui.ButtonSet.OK_CANCEL);
  if (secret.getSelectedButton() !== ui.Button.OK || !secret.getResponseText().trim()) return;
  PROP.setProperty('server', addr);
  PROP.setProperty('secret', secret.getResponseText().trim());
  // Edits go to Dent Center through an "installable" edit trigger (simple onEdit can't reach the internet)
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dcOnEdit') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dcOnEdit').forSpreadsheet(SpreadsheetApp.getActive()).onEdit().create();
  ensureLocationTriggers_();
  var r = call_({ type: 'ping' });
  ui.alert(r.ok ? 'Linked ✓' : 'Saved, but Dent Center could not be reached',
    r.ok ? 'Edits in this sheet now go to Dent Center.\n\nLast step so Dent Center can write back here: Deploy → New deployment → type "Web app", Execute as "Me", Who has access "Anyone" → Deploy, then copy the Web app URL into Dent Center → Settings → Connections → Google Sheet.\n\nThen run Dent Center → 2. Sync everything now.'
         : (r.error || 'Check the address and the secret.'), ui.ButtonSet.OK);
}

function dcTest() {
  var r = call_({ type: 'ping' });
  SpreadsheetApp.getUi().alert(r.ok ? 'Connected to Dent Center ✓ (' + r.jobs + ' jobs there)' : 'Not connected: ' + (r.error || 'unknown error'));
}

function dcTurnOff() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (['dcOnEdit', 'dcOnChange', 'dcSendLocations', 'dcOnFormSubmit'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  PROP.deleteProperty('secret');
  SpreadsheetApp.getUi().alert('The link is off. Edits here no longer go to Dent Center, and Dent Center can no longer write here.');
}

// ---------------- helpers ----------------
function norm_(h) {
  return String(h == null ? '' : h).toUpperCase().replace(/\s+/g, ' ').replace(/\s*([\/#$])\s*/g, '$1').replace(/\$$/, ' $').trim();
}
function tz_() { return SpreadsheetApp.getActive().getSpreadsheetTimeZone(); }
function enc_(v) {
  if (v instanceof Date) return { t: 'date', v: Utilities.formatDate(v, tz_(), 'yyyy-MM-dd'), iso: v.toISOString() };
  return v;
}
var PARTS_TABS = ['PARTS', 'PARTS CATALOG', 'RTW', 'RETURNS']; // tabs with one Dent Center row per sheet row (DC ID column)
function isPartsTab_(sh) { return PARTS_TABS.indexOf(norm_(sh.getName())) >= 0; }
function partsTabName_(sh) { return norm_(sh.getName()); }
// A cell background → 'yellow' | 'green' | 'blue' | '' (white / no fill) | 'other'
function colorClass_(hex) {
  var h = String(hex || '').toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(h)) return '';
  var r = parseInt(h.substr(1, 2), 16) / 255, g = parseInt(h.substr(3, 2), 16) / 255, b = parseInt(h.substr(5, 2), 16) / 255;
  var max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d < 0.12) return ''; // white, greys, black: no color
  var hue = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  if (hue < 0) hue += 360;
  if (hue >= 40 && hue < 75) return 'yellow';
  if (hue >= 75 && hue < 165) return 'green';
  if (hue >= 165 && hue < 260) return 'blue';
  return 'other';
}
var PARTS_FILL = { yellow: '#ffff00', green: '#00ff00', blue: '#00ffff', '': null };
// Tabs whose row colors mean something in Dent Center: which colors are sent, how Dent Center's color is painted,
// and where the colors last seen are kept (so only recolors are sent)
var COLOR_TABS = {
  'PARTS': { prop: 'pcolors', send: ['yellow', 'green', 'blue'], fill: PARTS_FILL }, // ordered / here / glass
  'RTW': { prop: 'rcolors', send: ['yellow', ''], fill: { yellow: '#ffff00', '': null } }, // yellow = waiting on the owner; none = cleared to start
  'RETURNS': { prop: 'tcolors', send: [], fill: { yellow: '#ffff00', green: '#b7e1cd', '': null } } // painted from Dent Center's status (STATUS is what's typed)
};
// A color tab: DC ID → row color class (the first cell's fill), for the rows that have a DC ID
function tabColors_(tab) {
  var sh = partsSheet_(tab, null, false);
  if (!sh) return {};
  var lr = sh.getLastRow(), lc = sh.getLastColumn(), out = {};
  if (lr < 2) return out;
  var hdr = sh.getRange(1, 1, 1, lc).getValues()[0], idCol = 0;
  hdr.forEach(function (h, i) { if (norm_(h) === 'DC ID') idCol = i + 1; });
  if (!idCol) return out;
  var ids = sh.getRange(2, idCol, lr - 1, 1).getValues(), bg = sh.getRange(2, 1, lr - 1, 1).getBackgrounds();
  for (var i = 0; i < ids.length; i++) { var id = String(ids[i][0]).trim(); if (id) out[id] = colorClass_(bg[i][0]); }
  return out;
}
function partColors_() { return tabColors_('PARTS'); }
function lastColors_(tab) { try { return JSON.parse(PROP.getProperty(COLOR_TABS[tab].prop) || '{}'); } catch (e) { return {}; } }
// Sends the rows recolored since last time: PARTS (yellow → Ordered, green → Received, blue → Glass) and
// RTW (yellow → waiting on the owner, no color → cleared to start)
function dcSendPartColors() {
  if (!PROP.getProperty('secret')) return;
  var res;
  Object.keys(COLOR_TABS).forEach(function (tab) {
    var spec = COLOR_TABS[tab], now = tabColors_(tab), last = lastColors_(tab), changed = [];
    Object.keys(now).forEach(function (id) {
      if (now[id] !== last[id] && spec.send.indexOf(now[id]) >= 0 && id in last) changed.push({ tab: tab, id: id, color: now[id] });
    });
    if (changed.length) { var r = call_({ type: 'colors', colors: changed }); if (!r.ok) { res = r; return; } }
    PROP.setProperty(spec.prop, JSON.stringify(now));
  });
  return res;
}
// Dent Center colored a row: remember it so it isn't sent back
function rememberColor_(tab, id, color) {
  if (!COLOR_TABS[tab]) return;
  var last = lastColors_(tab);
  last[String(id)] = color;
  PROP.setProperty(COLOR_TABS[tab].prop, JSON.stringify(last));
}
function rememberPartColor_(id, color) { rememberColor_('PARTS', id, color); }
function isJobTab_(sh) { return norm_(sh.getRange(1, 1).getValue()) === 'JOB NUMBER'; }
function isRentalTab_(sh) { return /RENTAL/i.test(sh.getName()); }
// A car's top cell starts with its number: "DC1 2016 GREY CHEVY TAHOE" (or the older "#1 …")
var CAR_HEAD = /^\s*(#\s*(DC\s*)?|DC\s*)\d+/i;
var CAR_NUM = /^\s*(?:#\s*(?:DC\s*)?|DC\s*)(\d+)/i;
function call_(body) {
  var server = PROP.getProperty('server') || DEFAULT_SERVER, secret = PROP.getProperty('secret');
  if (!secret) return { ok: false, error: 'Run Dent Center → Set up the link first.' };
  body.secret = secret;
  body.version = SCRIPT_VERSION;
  try { body.user = Session.getActiveUser().getEmail() || ''; } catch (e) { body.user = ''; }
  try {
    var res = UrlFetchApp.fetch(server + '/api/integrations/gsheet', { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true });
    var data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() >= 300) return { ok: false, error: data.error || ('HTTP ' + res.getResponseCode()) };
    return data;
  } catch (e) { return { ok: false, error: String(e) }; }
}

// ---------------- sheet → Dent Center ----------------
function dcOnEdit(e) {
  if (!e || !e.range || !PROP.getProperty('secret')) return;
  var sh = e.range.getSheet(), r0 = e.range.getRow(), c0 = e.range.getColumn(), nr = e.range.getNumRows(), nc = e.range.getNumColumns();
  if (nr * nc > 5000) return; // huge pastes: use "Sync everything now"
  var body = { type: 'edit', jobs: [], cars: [] };
  if (isJobTab_(sh)) {
    var lastCol = sh.getLastColumn();
    var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
    var jobCol = 0;
    for (var i = 0; i < headers.length; i++) if (norm_(headers[i]) === 'JOB NUMBER') { jobCol = i; break; }
    var first = Math.max(r0, 2), last = r0 + nr - 1;
    if (last < first) return;
    var rows = sh.getRange(first, 1, last - first + 1, lastCol).getValues();
    rows.forEach(function (row, idx) {
      var jobNo = String(row[jobCol] == null ? '' : row[jobCol]).trim();
      if (!jobNo) return;
      var cells = {}, full = {};
      for (var c = 0; c < lastCol; c++) {
        if (!headers[c]) continue;
        full[headers[c]] = enc_(row[c]);
        if (c + 1 >= c0 && c + 1 < c0 + nc) cells[headers[c]] = enc_(row[c]);
      }
      var item = { job_no: jobNo, cells: cells, row: full }; // row: used only if Dent Center doesn't have this job yet
      if (nr === 1 && nc === 1 && c0 === jobCol + 1 && e.oldValue) item.old_job_no = e.oldValue;
      body.jobs.push(item);
    });
  } else if (isPartsTab_(sh)) {
    var lc = sh.getLastColumn(), first = Math.max(r0, 2), lastR = r0 + nr - 1;
    if (lastR < first || lc < 1) return;
    var hdr = sh.getRange(1, 1, 1, lc).getValues()[0], vals = sh.getRange(first, 1, lastR - first + 1, lc).getValues(), edited = [];
    for (var ec = c0; ec < c0 + nc && ec <= lc; ec++) edited.push(ec - 1);
    body.rows = vals.map(function (v, i) { return { tab: partsTabName_(sh), row: first + i, headers: hdr, values: v.map(enc_), edited: edited }; })
      .filter(function (x) { return x.values.some(function (c) { return String(c && c.v !== undefined ? c.v : c).trim() !== ''; }); });
    if (!body.rows.length) return;
    var pr = call_(body);
    if (!pr.ok) { SpreadsheetApp.getActive().toast(pr.error || 'Could not reach Dent Center', 'Dent Center sync', 8); return; }
    writeIds_(pr.set_ids, pr.match);
    (pr.results || []).forEach(function (x) { if (x.error) SpreadsheetApp.getActive().toast(x.error, 'Dent Center sync', 8); });
    return;
  } else if (isRentalTab_(sh) && r0 >= 5) {
    // typing in a car's day block (DATE OUT … JOB #) → that car's rental log line in Dent Center
    body.days = dayCellsFor_(sh, r0, nr, c0, nc);
    if (!body.days.length) return;
  } else if (isRentalTab_(sh) && r0 <= 4) {
    var c1 = Math.max(c0, 3), c2 = c0 + nc - 1;
    if (c2 < c1) return;
    var top = sh.getRange(1, c1, 4, c2 - c1 + 1).getValues();
    var editedRows = [];
    for (var rr = r0; rr <= Math.min(4, r0 + nr - 1); rr++) editedRows.push(rr);
    for (var k = 0; k <= c2 - c1; k++) {
      if (!CAR_HEAD.test(String(top[0][k]))) continue;
      body.cars.push({ header: top[0][k], tag: top[1][k], vin: top[2][k], toll: top[3][k], rows: editedRows });
    }
  } else return;
  if (!body.jobs.length && !body.cars.length && !(body.days && body.days.length)) return;
  var r = call_(body);
  if (!r.ok) SpreadsheetApp.getActive().toast(r.error || 'Could not reach Dent Center', 'Dent Center sync', 8);
  else (r.results || []).forEach(function (x) { if (x.error) SpreadsheetApp.getActive().toast(x.error, 'Dent Center sync' + (x.job_no ? ' · ' + x.job_no : ''), 8); });
}

// A Google Form response landing on the PARTS tab goes to Dent Center like a typed row
function dcOnFormSubmit(e) {
  if (!e || !e.range || !PROP.getProperty('secret')) return;
  var sh = e.range.getSheet();
  if (!isPartsTab_(sh)) return;
  var lc = sh.getLastColumn(), row = e.range.getRow();
  var r = call_({ type: 'edit', jobs: [], cars: [], rows: [{ tab: partsTabName_(sh), row: row, headers: sh.getRange(1, 1, 1, lc).getValues()[0], values: sh.getRange(row, 1, 1, lc).getValues()[0].map(enc_) }] });
  if (r.ok) writeIds_(r.set_ids, r.match);
}
// Dent Center made a row for a sheet row: put its id in the row's DC ID column
function writeIds_(ids, match) {
  if (!ids || !ids.length) return;
  var ss = SpreadsheetApp.getActive();
  ids.forEach(function (x) {
    var sh = partsSheet_(x.tab, match, false);
    if (!sh) return;
    var col = partsCols_(sh, match[x.tab], ['id']).id;
    if (col) sh.getRange(x.row, col).setValue(x.id);
    if (col && COLOR_TABS[x.tab]) rememberColor_(x.tab, x.id, colorClass_(sh.getRange(x.row, 1).getBackgrounds()[0][0]));
  });
}

// ---------------- Sync everything (one-time merge, safe to run again) ----------------
function dcFullSync() {
  var ss = SpreadsheetApp.getActive(), jobs = [], cars = [];
  ss.getSheets().forEach(function (sh) {
    if (isJobTab_(sh)) {
      var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
      if (lastRow < 2) return;
      var vals = sh.getRange(1, 1, lastRow, lastCol).getValues(), headers = vals[0], jobCol = 0;
      for (var i = 0; i < headers.length; i++) if (norm_(headers[i]) === 'JOB NUMBER') { jobCol = i; break; }
      for (var r = 1; r < vals.length; r++) {
        var jobNo = String(vals[r][jobCol] == null ? '' : vals[r][jobCol]).trim();
        if (!jobNo) continue;
        var cells = {};
        for (var c = 0; c < headers.length; c++) if (headers[c]) cells[headers[c]] = enc_(vals[r][c]);
        jobs.push({ job_no: jobNo, cells: cells });
      }
    }
  });
  var rental = latestRentalTab_();
  if (rental) {
    var lc = rental.getLastColumn();
    if (lc >= 3) {
      var top = rental.getRange(1, 3, 4, lc - 2).getValues(), bg = rental.getRange(1, 3, 1, lc - 2).getBackgrounds()[0];
      for (var k = 0; k < lc - 2; k++) if (CAR_HEAD.test(String(top[0][k]))) cars.push({ header: top[0][k], tag: top[1][k], vin: top[2][k], toll: top[3][k], location: locOf_(bg[k]) });
    }
  }
  var partsRows = [];
  ss.getSheets().filter(isPartsTab_).forEach(function (sh) {
    var lr = sh.getLastRow(), lc = sh.getLastColumn();
    if (lr < 2 || lc < 1) return;
    var all = sh.getRange(1, 1, lr, lc).getValues(), pbg = COLOR_TABS[partsTabName_(sh)] ? sh.getRange(2, 1, lr - 1, 1).getBackgrounds() : null;
    for (var pr = 1; pr < all.length; pr++) {
      if (!all[pr].some(function (c) { return String(c).trim() !== ''; })) continue;
      partsRows.push({ tab: partsTabName_(sh), row: pr + 1, headers: all[0], values: all[pr].map(enc_), color: pbg ? colorClass_(pbg[pr - 1][0]) : '' });
    }
  });
  ensureLocationTriggers_();
  PROP.deleteProperty('locs');
  // today's car colors: the sheet wins, so Dent Center's stages match what's shown here
  var tb = todayBlock_(), carColors = tb ? todayCarColors_(tb).filter(function (c) { return CAR_FILL[c.color]; }) : [];
  var r = call_({ type: 'full', jobs: jobs, cars: cars, partsRows: partsRows, carColors: carColors.map(function (c) { return { header: c.header, color: c.color, note: c.note }; }) });
  if (r.ok && carColors.length) {
    var st = carState_(), stages = carStages_();
    carColors.forEach(function (c) { st.colors[c.num] = c.color; stages[c.num] = c.color; });
    PROP.setProperty('ccolors', JSON.stringify(st)); PROP.setProperty('cstages', JSON.stringify(stages));
  }
  if (r.ok) writeIds_(r.set_ids, r.match);
  // remember the PARTS row colors as they are now, so only later recolors are sent
  if (r.ok) { try { SpreadsheetApp.flush(); Object.keys(COLOR_TABS).forEach(function (t) { PROP.setProperty(COLOR_TABS[t].prop, JSON.stringify(tabColors_(t))); }); } catch (e) {} }
  SpreadsheetApp.getUi().alert(r.ok
    ? 'Synced ✓\n\nJobs: ' + r.jobsCreated + ' new in Dent Center, ' + r.jobsUpdated + ' updated from this sheet, ' + r.toSheetJobs + ' being added here.\nCars: ' + r.carsCreated + ' new in Dent Center, ' + r.carsUpdated + ' updated, ' + r.toSheetCars + ' being added here.\nParts: ' + (r.partsIn || 0) + ' new or updated in Dent Center, ' + (r.partsToSheet || 0) + ' being added here.' + (r.skipped && r.skipped.length ? '\n\nSkipped: ' + r.skipped.slice(0, 10).join('; ') : '') + '\n\nDent Center is now filling in anything this sheet was missing — give it a minute.'
    : 'Sync failed: ' + (r.error || 'unknown error'));
}

// ---------------- CAR STATUS + PAPERWORK STATUS columns ----------------
function dcSetupStatusColumns() {
  var ui = SpreadsheetApp.getUi();
  var r = call_({ type: 'statusLists' });
  if (!r.ok) { ui.alert('Could not reach Dent Center: ' + (r.error || 'unknown error') + '\n\nRun "1. Set up the link…" first if the sheet isn\'t connected yet.'); return; }
  var lists = { car: r.car || [], paperwork: r.paperwork || [] };
  var tabs = SpreadsheetApp.getActive().getSheets().filter(isJobTab_), done = [], added = 0;
  tabs.forEach(function (sh) {
    var lc = sh.getLastColumn(), hdr = sh.getRange(1, 1, 1, lc).getValues()[0], carCol = 0, paperCol = 0;
    hdr.forEach(function (h, i) { var n = norm_(h); if (!carCol && (n === 'CURRENT TASK STATUS' || n === 'CAR STATUS')) carCol = i + 1; if (!paperCol && n === 'PAPERWORK STATUS') paperCol = i + 1; });
    if (!carCol) return;
    sh.getRange(1, carCol).setValue('CAR STATUS');
    if (!paperCol) {
      sh.insertColumnAfter(carCol); paperCol = carCol + 1; added++;
      sh.getRange(1, carCol).copyTo(sh.getRange(1, paperCol));
      sh.getRange(1, paperCol).setValue('PAPERWORK STATUS');
      sh.setColumnWidth(paperCol, sh.getColumnWidth(carCol));
    }
    var rows = Math.max(sh.getMaxRows() - 1, 1);
    statusColumn_(sh, carCol, rows, lists.car);
    statusColumn_(sh, paperCol, rows, lists.paperwork);
    done.push(sh.getName());
  });
  ui.alert(done.length ? 'Done ✓ on ' + done.length + ' job tab(s)' + (added ? ' (PAPERWORK STATUS added to ' + added + ')' : '') + '.\n\nNow go to Dent Center → Settings → Split task status and click Apply. The new statuses then come into this sheet.'
    : 'No job tab has a CURRENT TASK STATUS or CAR STATUS column.');
}
// Dropdown + colors for one status column: Dent Center's choices, several allowed per cell ("A; B")
function statusColumn_(sh, col, rows, list) {
  var rng = sh.getRange(2, col, rows, 1);
  rng.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(list.map(function (x) { return x.value; }), true).setAllowInvalid(true).build());
  // colors: drop this column's old rules, then one rule per choice (longest first, so SUPPLEMENT SENT doesn't color NEEDS SUPPLEMENT SENT)
  var keep = sh.getConditionalFormatRules().filter(function (rule) {
    return !rule.getRanges().some(function (x) { return x.getColumn() === col && x.getNumColumns() === 1 && x.getRow() <= 2; });
  });
  var sorted = list.filter(function (x) { return x.color; }).sort(function (a, b) { return b.value.length - a.value.length; });
  sorted.forEach(function (x) {
    keep.push(SpreadsheetApp.newConditionalFormatRule().whenTextContains(x.value).setBackground(x.color).setRanges([rng]).build());
  });
  sh.setConditionalFormatRules(keep);
}

// ---------------- car locations (header color) ----------------
// Black or very dark fill = Dallas; white or any other color = Arizona.
function locOf_(hex) {
  var m = String(hex || '').match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  if (!m) return 'AZ';
  var lum = (0.2126 * parseInt(m[1], 16) + 0.7152 * parseInt(m[2], 16) + 0.0722 * parseInt(m[3], 16)) / 255;
  return lum < 0.2 ? 'DAL' : 'AZ';
}
function carLocations_() {
  var sh = latestRentalTab_(), out = [];
  if (!sh) return out;
  var lc = sh.getLastColumn();
  if (lc < 3) return out;
  var rng = sh.getRange(1, 3, 1, lc - 2), vals = rng.getValues()[0], bg = rng.getBackgrounds()[0];
  for (var k = 0; k < vals.length; k++) if (CAR_HEAD.test(String(vals[k]))) out.push({ header: vals[k], location: locOf_(bg[k]) });
  return out;
}
// Menu, once: "#1 2016 GREY CHEVY TAHOE" → "DC1 2016 GREY CHEVY TAHOE" on every RENTAL tab (the rest of the text is kept)
function dcAddDcToCars() {
  var ui = SpreadsheetApp.getUi(), todo = [];
  SpreadsheetApp.getActive().getSheets().filter(isRentalTab_).forEach(function (sh) {
    var lc = sh.getLastColumn();
    if (lc < 3) return;
    var rng = sh.getRange(1, 3, 1, lc - 2), vals = rng.getValues()[0], n = 0;
    var out = vals.map(function (v) {
      var t = String(v == null ? '' : v), m = t.match(/^\s*#\s*(?:DC\s*)?(\d+)\s*([\s\S]*)$/i);
      if (!m) return v;
      n++;
      return 'DC' + m[1] + (m[2] ? ' ' + m[2] : '');
    });
    if (n) todo.push({ sh: sh, rng: rng, out: out, n: n });
  });
  if (!todo.length) { ui.alert('Every car number already starts with DC.'); return; }
  var msg = todo.map(function (t) { return t.sh.getName() + ': ' + t.n + ' cars'; }).join('\n');
  if (ui.alert('Put DC in front of the car numbers?', msg + '\n\n"#1 2016 GREY CHEVY TAHOE" becomes "DC1 2016 GREY CHEVY TAHOE".', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  todo.forEach(function (t) { t.rng.setValues([t.out]); });
  ui.alert('Done ✓ — ' + msg.replace(/\n/g, ', ') + '.');
}
// Menu, once: delete the Dallas cars' columns (black top cell) from the latest RENTAL tab. They stay in Dent Center's
// Fleet as Dallas cars; Dent Center won't add them back to the sheet.
function dcRemoveDallasCars() {
  var ui = SpreadsheetApp.getUi(), sh = latestRentalTab_();
  if (!sh) { ui.alert('No RENTAL tab with cars on it.'); return; }
  var lc = sh.getLastColumn(), rng = sh.getRange(1, 3, 1, lc - 2), vals = rng.getValues()[0], bg = rng.getBackgrounds()[0], cols = [], names = [];
  for (var k = 0; k < vals.length; k++) if (CAR_HEAD.test(String(vals[k])) && locOf_(bg[k]) === 'DAL') { cols.push(k + 3); names.push(String(vals[k]).match(CAR_NUM)[1]); }
  if (!cols.length) { ui.alert('No Dallas cars (black top cell) on ' + sh.getName() + '.'); return; }
  if (ui.alert('Remove ' + cols.length + ' Dallas cars from ' + sh.getName() + '?',
    'Their columns are deleted from this tab: ' + names.join(', ') + '\n\nThey stay in Dent Center as Dallas cars. Other tabs are not touched. File → Version history can bring them back.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  var r = dcSendLocations(true); // Dent Center marks them Dallas first, so it doesn't add them back
  if (r && !r.ok) { ui.alert('Could not reach Dent Center, nothing was deleted: ' + (r.error || 'unknown error')); return; }
  // delete right to left, a run of side-by-side columns at a time
  for (var i = cols.length - 1; i >= 0;) {
    var end = cols[i], start = end;
    while (i > 0 && cols[i - 1] === start - 1) { i--; start--; }
    sh.deleteColumns(start, end - start + 1);
    i--;
  }
  ui.alert('Removed ' + cols.length + ' Dallas cars from ' + sh.getName() + ' ✓');
}
// Sends only cars whose location changed since the last send (all of them with force)
function dcSendLocations(force) {
  if (!PROP.getProperty('secret')) return;
  if (force !== true) { try { dcSendPartColors(); } catch (err) {} try { dcSendCarColors(); } catch (err) {} } // the 5-minute check covers PARTS row colors and car colors too
  var cars = carLocations_(), last = {}, now = {}, changed = [];
  try { last = JSON.parse(PROP.getProperty('locs') || '{}'); } catch (e) { last = {}; }
  cars.forEach(function (c) {
    var num = String(c.header).match(CAR_NUM)[1];
    now[num] = c.location;
    if (force === true || last[num] !== c.location) changed.push(c);
  });
  if (!changed.length) return;
  var r = call_({ type: 'locations', cars: changed });
  if (r.ok) PROP.setProperty('locs', JSON.stringify(now));
  return r;
}
function dcOnChange(e) {
  if (e && ['FORMAT', 'OTHER', 'INSERT_COLUMN', 'REMOVE_COLUMN'].indexOf(e.changeType) < 0) return;
  dcSendLocations();
  try { dcSendPartColors(); } catch (err) {}
  try { dcSendCarColors(); } catch (err) {}
}
function dcLocationsNow() {
  ensureLocationTriggers_();
  var r = dcSendLocations(true);
  var n = carLocations_(), az = n.filter(function (c) { return c.location === 'AZ'; }).length;
  SpreadsheetApp.getUi().alert(r && !r.ok ? 'Could not reach Dent Center: ' + (r.error || 'unknown error')
    : 'Sent ✓\n\n' + az + ' cars in Arizona, ' + (n.length - az) + ' in Dallas.\n\nFrom now on, changing a car\'s top cell color updates Dent Center within a few minutes.');
}
// A color change isn't an "edit", so locations go on a change trigger plus a 10-minute check as a backup
function ensureLocationTriggers_() {
  var have = {};
  ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = true; });
  if (!have.dcOnChange) ScriptApp.newTrigger('dcOnChange').forSpreadsheet(SpreadsheetApp.getActive()).onChange().create();
  // every 5 minutes (earlier versions checked every 10: replace that trigger once)
  if (have.dcSendLocations && PROP.getProperty('every5') !== '1') {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dcSendLocations') ScriptApp.deleteTrigger(t); });
    have.dcSendLocations = false;
  }
  if (!have.dcSendLocations) { ScriptApp.newTrigger('dcSendLocations').timeBased().everyMinutes(5).create(); PROP.setProperty('every5', '1'); }
  if (!have.dcOnFormSubmit) { try { ScriptApp.newTrigger('dcOnFormSubmit').forSpreadsheet(SpreadsheetApp.getActive()).onFormSubmit().create(); } catch (e) {} }
}

// ---------------- car stage colors (today's block on the RENTAL tab) ----------------
// green = Detailed (ready), pink = Reserved, red = At Customer, blue = Shop Use (employee driving), orange = Dirty,
// yellow = Out of Service.
// Only Arizona cars (header not black) are colored. Recoloring a car's cells for today sets its stage in
// Dent Center; a stage changed in Dent Center recolors them. Each new day's block is filled in from the stages.
var CAR_FILL = { green: '#00ff00', pink: '#ff00ff', red: '#ff0000', blue: '#4a86e8', orange: '#ff9900', yellow: '#ffff00' };
function carColorOf_(hex) {
  var h = String(hex || '').toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(h)) return '';
  var r = parseInt(h.substr(1, 2), 16) / 255, g = parseInt(h.substr(3, 2), 16) / 255, b = parseInt(h.substr(5, 2), 16) / 255;
  var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.12) return ''; // white, greys, black: no color
  var hue = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  if (hue < 0) hue += 360;
  if (hue < 15 || hue >= 345) return 'red';
  if (hue < 40) return 'orange';
  if (hue < 75) return 'yellow';
  if (hue < 165) return 'green';
  if (hue >= 260) return 'pink';
  if (hue >= 195) return 'blue'; // cyan (the DATE OUT / DATE IN band color) isn't a stage
  return 'other';
}
function todayKey_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }
// Today's block on the latest RENTAL tab: the rows under DATE OUT / DATE IN (FUEL OUT … JOB #)
function todayBlock_() {
  var sh = latestRentalTab_();
  if (!sh) return null;
  var lastRow = sh.getLastRow(), colA = sh.getRange(1, 1, lastRow, 1).getValues(), tz = tz_(), today = todayKey_(), start = -1, next = -1;
  for (var r = 4; r < colA.length; r++) {
    var a = colA[r][0];
    if (!(a instanceof Date)) continue;
    if (start < 0) { if (Utilities.formatDate(a, tz, 'yyyy-MM-dd') === today) start = r; }
    else { next = r; break; }
  }
  if (start < 0) return null;
  if (next < 0) next = Math.min(start + 8, lastRow);
  var top = start + 3, height = next - start - 2; // 1-based first row after DATE OUT / DATE IN
  if (height < 1) return null;
  return { sh: sh, top: top, height: height };
}
function carState_() {
  var st = {};
  try { st = JSON.parse(PROP.getProperty('ccolors') || '{}'); } catch (e) { st = {}; }
  if (st.date !== todayKey_()) st = { date: todayKey_(), colors: {} };
  return st;
}
function carStages_() { try { return JSON.parse(PROP.getProperty('cstages') || '{}'); } catch (e) { return {}; } }
// Today's color for every Arizona car: [{ num, col, header, color ('' = no fill, 'other' = a color that isn't a stage), note }]
function todayCarColors_(b) {
  var sh = b.sh, lc = sh.getLastColumn(), out = [];
  if (lc < 3) return out;
  var head = sh.getRange(1, 3, 1, lc - 2), hv = head.getValues()[0], hb = head.getBackgrounds()[0];
  var cells = sh.getRange(b.top, 3, b.height, lc - 2), bg = cells.getBackgrounds(), vals = cells.getDisplayValues();
  for (var k = 0; k < hv.length; k++) {
    var m = String(hv[k]).match(CAR_NUM);
    if (!m || locOf_(hb[k]) === 'DAL') continue;
    var count = {}, best = '', n = 0, other = false, notes = [];
    for (var i = 0; i < b.height; i++) {
      var c = carColorOf_(bg[i][k]);
      if (c === 'other') other = true; else if (c) count[c] = (count[c] || 0) + 1;
      var t = String(vals[i][k] || '').trim(); if (t) notes.push(t);
    }
    Object.keys(count).forEach(function (c) { if (count[c] > n) { best = c; n = count[c]; } });
    out.push({ num: m[1], col: k + 3, header: hv[k], color: best || (other ? 'other' : ''), note: notes.join(' · ').slice(0, 200) });
  }
  return out;
}
function paintCar_(b, col, color) { b.sh.getRange(b.top, col, b.height, 1).setBackground(CAR_FILL[color]); }
// Every 5 minutes / on a format change: fill in a new day's block, and send cars someone recolored to Dent Center
function dcSendCarColors(force) {
  if (!PROP.getProperty('secret')) return;
  var b = todayBlock_();
  if (!b) return;
  var st = carState_(), stages = carStages_(), changed = [];
  todayCarColors_(b).forEach(function (c) {
    if (!c.color) {
      // empty today (a new day): color it from Dent Center's stage
      if (CAR_FILL[stages[c.num]]) { paintCar_(b, c.col, stages[c.num]); st.colors[c.num] = stages[c.num]; }
      return;
    }
    if (!CAR_FILL[c.color]) return; // a color that isn't a stage: leave it alone
    var before = c.num in st.colors ? st.colors[c.num] : stages[c.num];
    if (force === true || c.color !== before) changed.push(c);
  });
  if (changed.length) {
    var r = call_({ type: 'carColors', cars: changed.map(function (c) { return { header: c.header, color: c.color, note: c.note }; }) });
    if (!r.ok) { PROP.setProperty('ccolors', JSON.stringify(st)); return r; }
    changed.forEach(function (c) { st.colors[c.num] = c.color; stages[c.num] = c.color; });
    PROP.setProperty('cstages', JSON.stringify(stages));
    (r.results || []).forEach(function (x) { if (x.skipped && force === true) SpreadsheetApp.getActive().toast(x.skipped, 'Dent Center · car colors', 6); });
  }
  PROP.setProperty('ccolors', JSON.stringify(st));
  try { fillRedNames_(); } catch (err) {}
  return { ok: true, sent: changed.length };
}

// ---------------- names in red blocks ----------------
// A car still out at a customer (today's block mostly red) with CUSTOMER and JOB # empty: copy them down from the
// day before; with nothing to copy, ask Dent Center which job the car is out on. Each car once a day.
function previousRentalTab_(sh) {
  var tabs = SpreadsheetApp.getActive().getSheets().filter(function (s) {
    return isRentalTab_(s) && s.getLastColumn() >= 3 && CAR_HEAD.test(String(s.getRange(1, 3).getValue()));
  });
  for (var i = 0; i < tabs.length; i++) if (tabs[i].getSheetId() === sh.getSheetId()) return i > 0 ? tabs[i - 1] : null;
  return null;
}
function namesIn_(sh, block) {
  var out = {};
  if (!sh || !block || !block.rows['CUSTOMER'] || !block.rows['JOB#']) return out;
  var lc = sh.getLastColumn();
  if (lc < 3) return out;
  var heads = sh.getRange(1, 1, 1, lc).getValues()[0];
  var cust = sh.getRange(block.rows['CUSTOMER'], 1, 1, lc).getDisplayValues()[0], job = sh.getRange(block.rows['JOB#'], 1, 1, lc).getDisplayValues()[0];
  for (var c = 2; c < lc; c++) {
    var m = String(heads[c]).match(CAR_NUM);
    var cu = String(cust[c] || '').trim(), jo = String(job[c] || '').trim();
    if (m && (cu || jo)) out[m[1]] = { customer: cu, job_no: jo };
  }
  return out;
}
function fillRedNames_() {
  var b = todayBlock_();
  if (!b) return 0;
  var sh = b.sh, blocks = dayBlocks_(sh), today = todayKey_(), i = -1;
  for (var k = 0; k < blocks.length; k++) if (blocks[k].date === today) { i = k; break; }
  if (i < 0) return 0;
  var cr = blocks[i].rows['CUSTOMER'], jr = blocks[i].rows['JOB#'], lc = sh.getLastColumn();
  if (!cr || !jr || lc < 3) return 0;
  var st = {};
  try { st = JSON.parse(PROP.getProperty('cnames') || '{}'); } catch (e) { st = {}; }
  if (st.date !== today) st = { date: today, done: {}, tried: {} };
  st.tried = st.tried || {};
  var now = Date.now(), heads = sh.getRange(1, 3, 1, lc - 2).getValues()[0], bg = sh.getRange(b.top, 3, b.height, lc - 2).getBackgrounds();
  var cust = sh.getRange(cr, 3, 1, lc - 2).getDisplayValues()[0], job = sh.getRange(jr, 3, 1, lc - 2).getDisplayValues()[0];
  var want = [];
  for (var k = 0; k < heads.length; k++) {
    var m = String(heads[k]).match(CAR_NUM);
    if (!m || st.done[m[1]] || now - (st.tried[m[1]] || 0) < 3600000 || String(cust[k]).trim() || String(job[k]).trim()) continue;
    var red = 0;
    for (var r = 0; r < b.height; r++) if (carColorOf_(bg[r][k]) === 'red') red++;
    if (red * 2 > b.height) want.push({ num: m[1], col: k + 3, header: heads[k] });
  }
  if (!want.length) return 0;
  // the day before: the block above today's, or the last block of the RENTAL tab before this one
  var prev = i > 0 ? namesIn_(sh, blocks[i - 1]) : {};
  if (i === 0) { var ps = previousRentalTab_(sh), pbs = ps ? dayBlocks_(ps) : []; if (pbs.length) prev = namesIn_(ps, pbs[pbs.length - 1]); }
  var ask = want.filter(function (w) { return !prev[w.num]; }).map(function (w) { return w.num; }), dc = {};
  if (ask.length) { var res = call_({ type: 'carNames', nums: ask }); if (res.ok && res.names) dc = res.names; }
  var days = [];
  want.forEach(function (w) {
    var v = prev[w.num] || dc[w.num];
    if (!v || (!v.customer && !v.job_no)) { st.tried[w.num] = now; return; } // nothing known yet: look again in an hour
    st.done[w.num] = true;
    if (v.customer) sh.getRange(cr, w.col).setValue(v.customer);
    if (v.job_no) sh.getRange(jr, w.col).setValue(v.job_no);
    days.push({ header: w.header, date: today, cells: { 'CUSTOMER': v.customer || '', 'JOB#': v.job_no || '' } });
  });
  PROP.setProperty('cnames', JSON.stringify(st));
  if (days.length) call_({ type: 'days', days: days }); // → each car's rental log line in Dent Center
  return days.length;
}
// Dent Center changed a car's stage: remember it, and color today's cells (Arizona cars)
function writeCarStage_(num, color) {
  var stages = carStages_();
  if (color) stages[num] = color; else delete stages[num];
  PROP.setProperty('cstages', JSON.stringify(stages));
  if (!CAR_FILL[color]) return;
  var b = todayBlock_();
  if (!b) return;
  var col = carCol_(b.sh, num);
  if (!col || locOf_(b.sh.getRange(1, col).getBackground()) === 'DAL') return;
  paintCar_(b, col, color);
  var st = carState_(); st.colors[num] = color; PROP.setProperty('ccolors', JSON.stringify(st));
}
function dcCarColorsNow() {
  ensureLocationTriggers_();
  var r = dcSendCarColors(true);
  SpreadsheetApp.getUi().alert(!r ? 'No block for today on the latest RENTAL tab (the date goes in column A).'
    : !r.ok ? 'Could not reach Dent Center: ' + (r.error || 'unknown error')
    : 'Sent ✓ — ' + r.sent + ' car(s).\n\nGreen = Detailed, pink = Reserved, red = At Customer, blue = Shop Use, orange = Dirty, yellow = Out of Service.\nFrom now on, recoloring a car\'s cells for today updates Dent Center within 5 minutes, and stage changes in Dent Center recolor them here.');
}

function latestRentalTab_() {
  var tabs = SpreadsheetApp.getActive().getSheets().filter(function (sh) {
    return isRentalTab_(sh) && sh.getLastColumn() >= 3 && CAR_HEAD.test(String(sh.getRange(1, 3).getValue()));
  });
  return tabs.length ? tabs[tabs.length - 1] : null;
}

// ---------------- Dent Center → sheet ----------------
function doPost(e) {
  var out;
  try {
    var body = JSON.parse(e.postData.contents);
    if (!PROP.getProperty('secret') || body.secret !== PROP.getProperty('secret')) return json_({ ok: false, error: 'Wrong secret' });
    if (body.type === 'ping') return json_({ ok: true, version: SCRIPT_VERSION, sheet: SpreadsheetApp.getActive().getName() });
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    var skipped = [], deleted = [];
    try {
      var map = body.map || {};
      (body.jobs || []).forEach(function (j) { writeJob_(j, map, skipped); });
      (body.deletes || []).forEach(function (d) { deleted.push({ job_no: d.job_no, rows: deleteJob_(d.job_no) }); });
      (body.cars || []).forEach(function (c) { guard_(skipped, 'car #' + c.num, function () { writeCar_(c); }); });
      (body.logs || []).forEach(function (l) { guard_(skipped, 'rental log #' + l.num + ' ' + l.date, function () { writeLog_(l); }); });
      (body.days || []).forEach(function (x) { guard_(skipped, 'day block #' + x.num + ' ' + x.date, function () { writeDay_(x); }); });
      if ((body.rows && body.rows.length) || (body.rowDeletes && body.rowDeletes.length)) writeRows_(body.rows || [], body.rowDeletes || [], body.match || {}, skipped);
      SpreadsheetApp.flush();
    } finally { lock.releaseLock(); }
    out = { ok: true, version: SCRIPT_VERSION, skipped: skipped, deleted: deleted };
  } catch (err) { out = { ok: false, error: String(err) }; }
  return json_(out);
}
// One car / log line / day block the sheet refuses must not stop everything else in the push
function guard_(skipped, what, fn) {
  try { fn(); } catch (err) { skipped.push({ job_no: what, field: '', cell: '', value: '', error: String(err).slice(0, 160) }); }
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function cellValue_(c) {
  if (!c) return '';
  if (c.t === 'date' && c.v) { var p = String(c.v).split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
  if (c.t === 'number' && c.v !== '' && c.v !== null) return Number(c.v);
  return c.v == null ? '' : c.v;
}

// A job deleted in Dent Center: remove its row from every job tab. Returns how many rows went.
function deleteJob_(jobNo) {
  jobNo = String(jobNo == null ? '' : jobNo).trim();
  if (!jobNo) return 0;
  var n = 0;
  SpreadsheetApp.getActive().getSheets().filter(isJobTab_).forEach(function (sh) {
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return;
    var col = sh.getRange(2, jobCol_(sh), lastRow - 1, 1).getValues();
    for (var r = col.length - 1; r >= 0; r--) { // bottom up, so row numbers don't shift under us
      if (String(col[r][0]).trim() === jobNo) { sh.deleteRow(r + 2); n++; }
    }
  });
  return n;
}

function writeJob_(item, map, skipped) {
  var ss = SpreadsheetApp.getActive(), tabs = ss.getSheets().filter(isJobTab_);
  var target = null, row = 0;
  // Find the job's row on any job tab (or its old number, if the job number was changed)
  for (var t = 0; t < tabs.length && !target; t++) {
    var sh = tabs[t], lastRow = sh.getLastRow();
    if (lastRow < 2) continue;
    var colA = sh.getRange(2, jobCol_(sh), lastRow - 1, 1).getValues();
    for (var r = 0; r < colA.length; r++) {
      var v = String(colA[r][0]).trim();
      if (v && (v === item.job_no || (item.old_job_no && v === item.old_job_no))) { target = sh; row = r + 2; break; }
    }
  }
  if (!target) {
    target = ss.getSheetByName(item.tab) || tabs.filter(function (s) { return norm_(s.getName()) === norm_(item.tab); })[0];
    if (!target) target = newJobTab_(item.tab, tabs);
    row = lastDataRow_(target, jobCol_(target)) + 1;
    target.getRange(row, jobCol_(target)).setValue(item.job_no);
  }
  var headers = target.getRange(1, 1, 1, target.getLastColumn()).getValues()[0];
  var colOf = {};
  headers.forEach(function (h, i) { var k = map[norm_(h)]; if (k && !colOf[k]) colOf[k] = i + 1; });
  Object.keys(item.fields || {}).forEach(function (k) {
    if (!colOf[k]) return;
    var cell = target.getRange(row, colOf[k]);
    try { cell.setValue(cellValue_(item.fields[k])); }
    catch (err) {
      // e.g. the value isn't one of the cell's dropdown choices: leave this cell, write the rest
      if (skipped) skipped.push({ job_no: item.job_no, field: k, cell: target.getName() + '!' + cell.getA1Notation(), value: String(item.fields[k] && item.fields[k].v || ''), error: String(err).slice(0, 160) });
      else throw err;
    }
  });
}
function jobCol_(sh) {
  var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  for (var i = 0; i < headers.length; i++) if (norm_(headers[i]) === 'JOB NUMBER') return i + 1;
  return 1;
}
function lastDataRow_(sh, col) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return 1;
  var vals = sh.getRange(1, col, lastRow, 1).getValues();
  for (var r = vals.length - 1; r >= 0; r--) if (String(vals[r][0]).trim() !== '') return r + 1;
  return 1;
}
function newJobTab_(name, tabs) {
  var ss = SpreadsheetApp.getActive(), tmpl = tabs[tabs.length - 1];
  var sh = ss.insertSheet(name, tmpl ? tmpl.getIndex() : ss.getNumSheets());
  if (tmpl) {
    var lc = tmpl.getLastColumn();
    tmpl.getRange(1, 1, 1, lc).copyTo(sh.getRange(1, 1, 1, lc));
    for (var c = 1; c <= lc; c++) sh.setColumnWidth(c, tmpl.getColumnWidth(c));
    sh.setFrozenRows(tmpl.getFrozenRows()); sh.setFrozenColumns(tmpl.getFrozenColumns());
  }
  return sh;
}

function carCol_(sh, num) {
  var lc = sh.getLastColumn();
  if (lc < 3) return 0;
  var top = sh.getRange(1, 3, 1, lc - 2).getValues()[0];
  var re = new RegExp('^\\s*(#\\s*(DC\\s*)?|DC\\s*)' + num + '(\\s|$)', 'i');
  for (var i = 0; i < top.length; i++) if (re.test(String(top[i]))) return i + 3;
  return 0;
}
function writeCar_(item) {
  var tabs = SpreadsheetApp.getActive().getSheets().filter(isRentalTab_), latest = latestRentalTab_(), wrote = false;
  var ROW = { header: 1, tag: 2, vin: 3, toll: 4 };
  if ('stage' in item.fields) writeCarStage_(item.num, item.fields.stage);
  if (!Object.keys(item.fields).some(function (k) { return ROW[k]; })) return;
  tabs.forEach(function (sh) {
    var col = carCol_(sh, item.num) || (item.old_num ? carCol_(sh, item.old_num) : 0);
    if (!col) return;
    Object.keys(item.fields).forEach(function (k) { if (ROW[k]) sh.getRange(ROW[k], col).setValue(item.fields[k]); });
    if (item.old_num && !item.fields.header) sh.getRange(1, col).setValue(String(sh.getRange(1, col).getValue()).replace(new RegExp('^(\\s*(?:#\\s*(?:DC\\s*)?|DC\\s*))' + item.old_num + '(?!\\d)', 'i'), '$1' + item.num));
    wrote = true;
  });
  if (!wrote && latest && item.fields.header && item.location !== 'DAL') { // Dallas cars aren't kept on the sheet
    // A car Dent Center has that the sheet doesn't: add a column at the end of the latest RENTAL tab
    var col = latest.getLastColumn() + 1;
    if (col > latest.getMaxColumns()) latest.insertColumnAfter(latest.getMaxColumns());
    latest.getRange(1, col - 1, latest.getMaxRows(), 1).copyTo(latest.getRange(1, col, latest.getMaxRows(), 1), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    latest.setColumnWidth(col, latest.getColumnWidth(col - 1));
    Object.keys(ROW).forEach(function (k) { latest.getRange(ROW[k], col).setValue(item.fields[k] || ''); });
  }
}

function writeLog_(item) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheets().filter(function (s) { return norm_(s.getName()) === norm_(item.tab); })[0];
  if (!sh) return;
  var col = carCol_(sh, item.num);
  if (!col) return;
  var lastRow = sh.getLastRow(), colAB = sh.getRange(1, 1, lastRow, 2).getValues(), tz = tz_(), start = 0;
  for (var r = 4; r < colAB.length; r++) {
    var a = colAB[r][0];
    if (a instanceof Date && Utilities.formatDate(a, tz, 'yyyy-MM-dd') === item.date) { start = r; break; }
  }
  if (!start) return;
  var p = item.date.split('-'), day = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  var want = item.kind === 'out'
    ? { 'DATE OUT': day, 'FUEL OUT': item.fuel, 'MILEAGE': item.mileage, 'CUSTOMER': item.customer, 'JOB#': item.job_no }
    : { 'DATE IN': day, 'FUEL IN': item.fuel, 'MILEAGE': item.mileage };
  var done = {};
  for (var i = start; i < Math.min(start + 8, colAB.length); i++) {
    if (i > start && colAB[i][0] instanceof Date) break; // next day's block
    var label = norm_(colAB[i][1]);
    if (!(label in want) || done[label]) continue;
    done[label] = true; // the first DATE IN in the block
    var cell = sh.getRange(i + 1, col);
    if (label === 'MILEAGE' && item.kind === 'in' && String(cell.getValue()).trim() !== '') continue;
    if (want[label] !== '' && want[label] != null) cell.setValue(want[label]);
  }
}

// ---------------- day blocks ⇄ Dent Center's rental log ----------------
var DAY_LABELS = ['DATE OUT', 'DATE IN', 'FUEL OUT', 'FUEL IN', 'MILEAGE', 'CUSTOMER', 'JOB#'];
// The day blocks on a RENTAL tab: [{ date: 'yyyy-MM-dd', rows: { 'DATE OUT': 141, 'FUEL OUT': 143, … } }] (first row of each label)
function dayBlocks_(sh) {
  var lastRow = sh.getLastRow();
  if (lastRow < 5) return [];
  var ab = sh.getRange(1, 1, lastRow, 2).getValues(), tz = tz_(), out = [], cur = null;
  for (var r = 4; r < ab.length; r++) {
    var a = ab[r][0];
    if (a instanceof Date) { cur = { date: Utilities.formatDate(a, tz, 'yyyy-MM-dd'), rows: {} }; out.push(cur); }
    if (!cur) continue;
    var label = norm_(ab[r][1]);
    if (DAY_LABELS.indexOf(label) >= 0 && !cur.rows[label]) cur.rows[label] = r + 1;
  }
  return out;
}
// Edited cells inside day blocks → [{ header, date, cells: { LABEL: shown value } }]
function dayCellsFor_(sh, r0, nr, c0, nc) {
  var c1 = Math.max(c0, 3), c2 = c0 + nc - 1;
  if (c2 < c1) return [];
  var heads = sh.getRange(1, c1, 1, c2 - c1 + 1).getValues()[0];
  var shown = sh.getRange(r0, c1, nr, c2 - c1 + 1).getDisplayValues();
  var rowInfo = {};
  dayBlocks_(sh).forEach(function (b) { Object.keys(b.rows).forEach(function (l) { rowInfo[b.rows[l]] = { date: b.date, label: l }; }); });
  var items = {}, out = [];
  for (var i = 0; i < nr; i++) {
    var info = rowInfo[r0 + i];
    if (!info) continue;
    for (var k = 0; k < heads.length; k++) {
      if (!CAR_HEAD.test(String(heads[k]))) continue;
      var key = k + '|' + info.date;
      if (!items[key]) { items[key] = { header: heads[k], date: info.date, cells: {} }; out.push(items[key]); }
      items[key].cells[info.label] = shown[i][k];
    }
  }
  return out;
}
// Dent Center changed a rental log line: write those boxes in the car's day block
function writeDay_(item) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheets().filter(function (s) { return norm_(s.getName()) === norm_(item.tab); })[0];
  if (!sh) return;
  var col = carCol_(sh, item.num);
  if (!col) return;
  var b = dayBlocks_(sh).filter(function (x) { return x.date === item.date; })[0];
  if (!b) return;
  Object.keys(item.fields || {}).forEach(function (label) {
    var row = b.rows[norm_(label)];
    if (row) sh.getRange(row, col).setValue(item.fields[label] == null ? '' : item.fields[label]);
  });
}
// Menu: send every filled-in box of this month's day blocks to Dent Center (the sheet wins where it has something)
function dcSendRentalLog() {
  var sh = latestRentalTab_();
  if (!sh) { SpreadsheetApp.getUi().alert('No RENTAL tab with cars on it.'); return; }
  var lc = sh.getLastColumn(), heads = sh.getRange(1, 1, 1, lc).getValues()[0], lastRow = sh.getLastRow();
  var shown = sh.getRange(1, 1, lastRow, lc).getDisplayValues(), items = [];
  dayBlocks_(sh).forEach(function (b) {
    for (var c = 2; c < lc; c++) {
      if (!CAR_HEAD.test(String(heads[c]))) continue;
      var cells = {}, any = false;
      Object.keys(b.rows).forEach(function (l) { var v = String(shown[b.rows[l] - 1][c] || '').trim(); if (v) { cells[l] = v; any = true; } });
      if (any) items.push({ header: heads[c], date: b.date, cells: cells });
    }
  });
  var sent = 0, problems = [];
  for (var i = 0; i < items.length; i += 250) {
    var r = call_({ type: 'days', days: items.slice(i, i + 250) });
    if (!r.ok) { SpreadsheetApp.getUi().alert('Could not reach Dent Center: ' + (r.error || 'unknown error')); return; }
    (r.results || []).forEach(function (x) { if (x.skipped) problems.push(x.skipped); else if (x.updated) sent++; });
  }
  SpreadsheetApp.getUi().alert('Sent ✓ — ' + items.length + ' car-days from ' + sh.getName() + ' (' + sent + ' changed in Dent Center).' + (problems.length ? '\n\nSkipped: ' + problems.slice(0, 8).join('; ') : '') + '\n\nFrom now on, typing in a car\'s day block updates its rental log in Dent Center (Fleet → the car → Rental log), and changes there come back here.');
}

// ---------------- PARTS / PARTS CATALOG tabs ----------------
// match: { tab: { key: [header pattern, header to add when missing] } } from Dent Center
function partsSheet_(tab, match, create) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheets().filter(function (s) { return norm_(s.getName()) === tab; })[0];
  if (sh || !create) return sh || null;
  sh = ss.insertSheet(tab);
  var heads = Object.keys(match[tab] || {}).map(function (k) { return match[tab][k][1]; }).filter(String);
  sh.getRange(1, 1, 1, heads.length).setValues([heads]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // RETURNS: a dropdown for STATUS
  var st = heads.indexOf('STATUS');
  if (tab === 'RETURNS' && st >= 0) sh.getRange(2, st + 1, sh.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['TO RETURN', 'RETURNED', 'CREDITED'], true).setAllowInvalid(true).build());
  return sh;
}
// key → column number; columns for the keys in addKeys are added at the end when the tab doesn't have them
function partsCols_(sh, m, addKeys) {
  var lc = Math.max(sh.getLastColumn(), 1), hdr = sh.getRange(1, 1, 1, lc).getValues()[0], out = {};
  hdr.forEach(function (h, i) {
    var n = norm_(h);
    if (!n) return;
    for (var k in m) if (!out[k] && new RegExp(m[k][0]).test(n)) { out[k] = i + 1; break; }
  });
  (addKeys || []).forEach(function (k) {
    if (out[k] || !m[k] || !m[k][1]) return;
    var col = sh.getLastColumn() + 1;
    if (col > sh.getMaxColumns()) sh.insertColumnAfter(sh.getMaxColumns());
    sh.getRange(1, col).setValue(m[k][1]).setFontWeight('bold');
    out[k] = col;
  });
  return out;
}
function partsValue_(c) {
  if (c && c.t === 'datetime' && c.v) return new Date(c.v);
  return cellValue_(c);
}
function writeRows_(rows, deletes, match, skipped) {
  var byTab = {};
  rows.forEach(function (r) { (byTab[r.tab] = byTab[r.tab] || []).push(r); });
  Object.keys(byTab).forEach(function (tab) {
    var m = match[tab]; if (!m) return;
    var sh = partsSheet_(tab, match, true), items = byTab[tab];
    var need = {}; items.forEach(function (it) { Object.keys(it.fields).forEach(function (k) { need[k] = true; }); });
    var cols = partsCols_(sh, m, Object.keys(need));
    if (!cols.id) return;
    var lr = sh.getLastRow(), rowOf = {};
    if (lr >= 2) sh.getRange(2, cols.id, lr - 1, 1).getValues().forEach(function (v, i) { var id = String(v[0]).trim(); if (id) rowOf[id] = i + 2; });
    var lc = sh.getLastColumn(), adds = [];
    items.forEach(function (it) {
      var row = rowOf[String(it.id)];
      if (row) {
        Object.keys(it.fields).forEach(function (k) { if (cols[k]) { try { sh.getRange(row, cols[k]).setValue(partsValue_(it.fields[k])); } catch (e) { if (skipped) skipped.push({ job_no: tab + ' ' + it.id, field: k, cell: tab + '!' + sh.getRange(row, cols[k]).getA1Notation(), value: String(it.fields[k] && it.fields[k].v || ''), error: String(e).slice(0, 160) }); } } });
        if (it.fields.color) colorRow_(sh, row, lc, it.id, it.fields.color.v, tab);
      } else {
        var vals = []; for (var c = 0; c < lc; c++) vals.push('');
        Object.keys(it.fields).forEach(function (k) { if (cols[k]) vals[cols[k] - 1] = partsValue_(it.fields[k]); });
        adds.push({ vals: vals, it: it });
      }
    });
    if (adds.length) {
      var start = lastDataRow_(sh, cols.id) + 1, used = sh.getLastRow();
      // after the last row that has anything in it (form responses may not have a DC ID yet)
      if (used >= start) start = used + 1;
      if (start + adds.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), start + adds.length - 1 - sh.getMaxRows());
      try { sh.getRange(start, 1, adds.length, lc).setValues(adds.map(function (a) { return a.vals; })); }
      catch (err) {
        // a value isn't one of a column's dropdown choices: write the new rows cell by cell, leave the refused ones blank
        adds.forEach(function (a, i) {
          a.vals.forEach(function (v, c) {
            if (v === '' || v == null) return;
            var cell = sh.getRange(start + i, c + 1);
            try { cell.setValue(v); }
            catch (e2) { if (skipped) skipped.push({ job_no: tab + ' ' + a.it.id, field: String(sh.getRange(1, c + 1).getValue()), cell: tab + '!' + cell.getA1Notation(), value: String(v), error: String(e2).slice(0, 160) }); }
          });
        });
      }
      adds.forEach(function (a, i) { if (a.it.fields.color) colorRow_(sh, start + i, lc, a.it.id, a.it.fields.color.v, tab); });
    }
  });
  deletes.forEach(function (d) {
    var m = match[d.tab]; if (!m) return;
    var sh = partsSheet_(d.tab, match, false); if (!sh) return;
    var col = partsCols_(sh, m, []).id, lr = sh.getLastRow();
    if (!col || lr < 2) return;
    var ids = sh.getRange(2, col, lr - 1, 1).getValues();
    for (var r = ids.length - 1; r >= 0; r--) if (String(ids[r][0]).trim() === String(d.id)) sh.deleteRow(r + 2);
  });
}

// Color a row the way the office does (PARTS: yellow ordered, green here, blue glass; RTW: yellow = waiting on
// the owner); no color clears it
function colorRow_(sh, row, width, id, color, tab) {
  var spec = COLOR_TABS[tab || 'PARTS'];
  if (!spec || !(color in spec.fill)) return;
  sh.getRange(row, 1, 1, width).setBackground(spec.fill[color]);
  rememberColor_(tab || 'PARTS', id, color);
}
