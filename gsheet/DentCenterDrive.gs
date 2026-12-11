/**
 * Dent Center ⇄ Google Drive (two-way files)
 *
 * Set up (once):
 *   1. Go to script.google.com → New project. Delete what's there, paste this whole file, click 💾 Save.
 *   2. Fill in SECRET (from Dent Center → Settings → Connections → Google Drive) and FOLDER (the link to the
 *      ARIZONA DC 2026 FOLDER in Drive) just below.
 *   3. At the top, pick "setup" in the function list and click ▶ Run. Google asks you to allow access:
 *      your account → Advanced → Go to the project → Allow. The first sync then runs (see the log).
 *   From then on it runs by itself every 5 minutes. To stop it, pick "stop" and click ▶ Run.
 *
 * What it does
 *   - Drive → Dent Center: new files in the folders (DIRECTION TO PAY, ESTIMATES, FUEL RECEIPTS…) are filed under the job
 *     or fleet number in the file name (F301.pdf, "F301 - scope.pdf", 12.jpg) or in the name of a subfolder (JOBS/F301/…).
 *     The folder says what kind of paperwork it is. Files that don't match anything yet are listed in Dent Center and
 *     tried again on every run.
 *   - Dent Center → Drive: documents, receipts and signed reports added in Dent Center are saved into the matching folder,
 *     named with the job or fleet number.
 *   - Deletes (job documents and car paperwork): a file deleted in Dent Center is moved to Drive's trash, and a file
 *     deleted in Drive (or moved out of these folders) is moved to Dent Center's trash. Both trashes keep files 30 days.
 *     If a lot of files go missing at once, Dent Center holds off and asks an admin first. Receipts and signed reports
 *     are never deleted.
 */
var SERVER = 'https://dentcenter-production.up.railway.app';
var SECRET = 'PASTE THE SYNC SECRET FROM DENT CENTER HERE';
var FOLDER = 'PASTE THE LINK TO THE DRIVE FOLDER HERE';

var MAX_MS = 4.5 * 60 * 1000;          // Google stops a run at 6 minutes; leave room
var MARK = 'Saved by Dent Center';     // put on files this script creates, so they aren't sent back
var MAX_BYTES = 30 * 1000 * 1000;      // Dent Center's limit per file
var SCRIPT_VERSION = 2;               // 2: mirrors deletes both ways

function setup() {
  var name = check_();
  stop();
  ScriptApp.newTrigger('syncDrive').timeBased().everyMinutes(5).create();
  Logger.log('Linked to "' + name + '". It will run every 5 minutes. Running the first sync now…');
  syncDrive();
}
function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncDrive') ScriptApp.deleteTrigger(t); });
  Logger.log('Automatic syncing is off.');
}
function syncNow() { syncDrive(); }

// ---------------- helpers ----------------
function key_(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9&]/g, ''); }
function folderId_() {
  var m = String(FOLDER).match(/[-\w]{25,}/);
  if (!m) throw new Error('Paste the link to the Drive folder into FOLDER at the top of the script.');
  return m[0];
}
function root_() { return DriveApp.getFolderById(folderId_()); }
function check_() {
  if (!SECRET || /PASTE/.test(SECRET)) throw new Error('Paste the sync secret from Dent Center into SECRET at the top of the script.');
  var name = root_().getName();
  var r = api_('post', '/api/integrations/gdrive/ping', { folder: name, version: SCRIPT_VERSION });
  if (!r.ok) throw new Error('Dent Center said: ' + r.error);
  return name;
}
function api_(method, path, body, blob) {
  var opt = { method: method, muteHttpExceptions: true, headers: { 'X-DC-Secret': SECRET } };
  if (blob) { opt.payload = blob.getBytes(); opt.contentType = blob.getContentType() || 'application/octet-stream'; }
  else if (body) { opt.payload = JSON.stringify(body); opt.contentType = 'application/json'; }
  var res = UrlFetchApp.fetch(SERVER.replace(/\/+$/, '') + path, opt), code = res.getResponseCode();
  if (path.indexOf('/gdrive/file?') >= 0 && code < 300) return { ok: true, res: res };
  var data;
  try { data = JSON.parse(res.getContentText() || '{}'); } catch (e) { data = {}; }
  if (code >= 300) { data.ok = false; data.code = code; data.error = data.error || ('HTTP ' + code); }
  return data;
}
function subfolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
function blobOf_(file) {
  var mime = file.getMimeType();
  if (mime.indexOf('application/vnd.google-apps.') === 0) return file.getAs('application/pdf'); // Google Docs/Sheets → PDF
  return file.getBlob();
}

// ---------------- the sync ----------------
function syncDrive() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // the last run is still going
  var t0 = Date.now(), err = '', filedIn = 0, sentOut = 0, notFiled = 0, trashedIn = 0, trashedOut = 0;
  var late = function () { return Date.now() - t0 > MAX_MS; };
  try {
    var root = root_(), folders = {}, it = root.getFolders();
    while (it.hasNext()) { var f = it.next(); folders[key_(f.getName())] = f; }
    var hello = api_('post', '/api/integrations/gdrive/ping', { folder: root.getName(), version: SCRIPT_VERSION });
    if (!hello.ok) throw new Error(hello.error);

    // ---- Drive → Dent Center ----
    var list = [], byId = {}, allIds = [];
    var add = function (file, folderName, sub) {
      if (file.isTrashed()) return;
      allIds.push(file.getId()); // every file here, ours too, so Dent Center can tell which were deleted
      if (String(file.getDescription() || '').indexOf(MARK) === 0) return;
      var mime = file.getMimeType();
      if (mime === 'application/vnd.google-apps.shortcut' || mime === 'application/vnd.google-apps.folder') return;
      byId[file.getId()] = file;
      list.push({ id: file.getId(), name: file.getName(), folder: folderName, sub: sub || '', mime: mime, url: file.getUrl() });
    };
    (hello.folders || []).forEach(function (name) {
      if (key_(name) === 'OFFICEEXPENSES') return; // office expenses are entered in Dent Center (they need an amount)
      var folder = folders[key_(name)];
      if (!folder) return;
      var files = folder.getFiles();
      while (files.hasNext()) add(files.next(), name, '');
      var subs = folder.getFolders();
      while (subs.hasNext()) {
        var s = subs.next(), sf = s.getFiles();
        while (sf.hasNext()) add(sf.next(), name, s.getName());
      }
    });
    for (var i = 0; i < list.length && !late(); i += 1000) {
      var chunk = list.slice(i, i + 1000);
      var chk = api_('post', '/api/integrations/gdrive/check', { files: chunk, complete: list.length <= 1000 });
      if (!chk.ok) throw new Error(chk.error);
      var meta = {};
      chunk.forEach(function (m) { meta[m.id] = m; });
      for (var k = 0; k < chk.results.length && !late(); k++) {
        var r = chk.results[k];
        if (r.action === 'unmatched') { notFiled++; continue; }
        if (r.action !== 'send') continue;
        var m = meta[r.id], file = byId[r.id];
        if (file.getSize() > MAX_BYTES) { Logger.log('Too big to send (over 30 MB): ' + m.name); continue; }
        var q = '?id=' + encodeURIComponent(m.id) + '&name=' + encodeURIComponent(m.name) + '&folder=' + encodeURIComponent(m.folder) + '&sub=' + encodeURIComponent(m.sub);
        var up = api_('post', '/api/integrations/gdrive/upload' + q, null, blobOf_(file));
        if (up.ok) { filedIn++; if (up.to) Logger.log('→ Dent Center: ' + m.folder + '/' + m.name + ' → ' + up.to); }
        else Logger.log('Could not file ' + m.name + ': ' + up.error);
      }
    }

    // ---- deleted in Drive → Dent Center's trash (only with a complete listing) ----
    if (hello.deletes && !late()) {
      var pr = api_('post', '/api/integrations/gdrive/present', { ids: allIds, complete: true });
      if (!pr.ok) throw new Error(pr.error);
      trashedIn = pr.removed || 0;
      if (pr.held) Logger.log(pr.held + ' files are missing from Drive. Dent Center is holding off on deleting them until an admin decides (Settings → Connections → Google Drive).');
    }

    // ---- deleted in Dent Center → Drive's trash ----
    while (hello.deletes && !late()) {
      var tr = api_('get', '/api/integrations/gdrive/trash');
      if (!tr.ok) throw new Error(tr.error);
      if (!tr.items || !tr.items.length) break;
      for (var t = 0; t < tr.items.length && !late(); t++) {
        var it2 = tr.items[t], problem = '';
        try { DriveApp.getFileById(it2.drive_id).setTrashed(true); trashedOut++; Logger.log('🗑 Drive trash: ' + it2.folder + '/' + it2.name); }
        catch (e3) {
          problem = String(e3 && e3.message || e3);
          if (/not found|no item with the given id|does not exist/i.test(problem)) problem = ''; // already gone from Drive
          else Logger.log('Could not move ' + it2.name + ' to Drive\'s trash: ' + problem);
        }
        api_('post', '/api/integrations/gdrive/trashed', { drive_id: it2.drive_id, error: problem });
      }
    }

    // ---- Dent Center → Drive ----
    while (!late()) {
      var box = api_('get', '/api/integrations/gdrive/outbox?limit=20');
      if (!box.ok) throw new Error(box.error);
      if (!box.items || !box.items.length) break;
      var progress = 0;
      for (var j = 0; j < box.items.length && !late(); j++) {
        var item = box.items[j];
        var got = api_('get', '/api/integrations/gdrive/file?key=' + encodeURIComponent(item.key));
        if (!got.ok) {
          if (got.code === 404) { api_('post', '/api/integrations/gdrive/sent', { key: item.key, drive_id: 'missing:' + item.key, name: item.name }); progress++; }
          else Logger.log('Could not get ' + item.name + ': ' + got.error);
          continue;
        }
        var target = folders[key_(item.folder)] || (folders[key_(item.folder)] = root.createFolder(item.folder));
        if (item.sub) target = subfolder_(target, item.sub);
        var created = target.createFile(got.res.getBlob().setName(item.name));
        created.setDescription(MARK + ' · ' + item.key);
        api_('post', '/api/integrations/gdrive/sent', { key: item.key, drive_id: created.getId(), name: item.name, folder: item.folder + (item.sub ? '/' + item.sub : ''), label: item.label });
        sentOut++; progress++;
        Logger.log('→ Drive: ' + item.folder + (item.sub ? '/' + item.sub : '') + '/' + item.name);
      }
      if (!progress) break;
    }
  } catch (e) {
    err = String(e && e.message || e);
    Logger.log('Problem: ' + err);
  } finally {
    try { api_('post', '/api/integrations/gdrive/ping', { done: true, error: err }); } catch (e2) {}
    lock.releaseLock();
  }
  Logger.log('Done: ' + filedIn + ' filed into Dent Center, ' + sentOut + ' saved to Drive' + (trashedIn ? ', ' + trashedIn + ' moved to Dent Center\'s trash' : '') + (trashedOut ? ', ' + trashedOut + ' moved to Drive\'s trash' : '') + (notFiled ? ', ' + notFiled + ' not matched to a job or car yet (see Dent Center → Settings → Connections)' : '') + '.');
}
