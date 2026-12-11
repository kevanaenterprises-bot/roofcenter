// Database backups. Once Roof Center keeps the books, losing the database means losing the accounting.
//  - Automatic: a copy of the database once a day in DATA_DIR/backups (the last BACKUP_KEEP_DAYS, default 14).
//  - Download: Accounting → Setup → "Download a backup" gives an admin a fresh copy to keep somewhere else
//    (the automatic copies sit on the same disk as the database, so they don't help if that disk is lost).
const fs = require('node:fs');
const path = require('node:path');

module.exports = function backup({ db, route, send, HttpError, ADMIN, onDownload }) {
  // Each company's backups sit next to its own database: DATA_DIR/companies/<id>/backups
  const tenancy = require('./tenancy');
  const dir = () => path.join(tenancy.companyDir(tenancy.companyId()), 'backups');
  const keep = Math.max(1, Number(process.env.BACKUP_KEEP_DAYS) || 14);
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  // VACUUM INTO writes a clean, consistent copy even while the app is running
  function snapshot(file) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    return file;
  }
  const list = () => (fs.existsSync(dir()) ? fs.readdirSync(dir()) : []).filter(f => /^fleet-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  function daily() {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      const day = new Date().toISOString().slice(0, 10), name = `fleet-${day}.db`;
      if (!list().includes(name)) { snapshot(path.join(dir(), name)); console.log(`[backup] saved ${name}`); }
      const all = list();
      for (const f of all.slice(0, Math.max(0, all.length - keep))) fs.unlinkSync(path.join(dir(), f));
    } catch (e) { console.error('[backup] failed:', e.message); }
  }
  function status() {
    const all = list(), last = all[all.length - 1];
    return { count: all.length, keep, last: last ? last.slice(6, 16) : null, last_size: last ? fs.statSync(path.join(dir(), last)).size : null };
  }

  route('GET', '/api/admin/backup/status', ADMIN, (req, res) => send(res, 200, status()));
  route('GET', '/api/admin/backup', ADMIN, (req, res, p, me) => {
    fs.mkdirSync(dir(), { recursive: true });
    const file = path.join(dir(), `download-${process.pid}-${Date.now()}.db`);
    try { snapshot(file); } catch (e) { throw new HttpError(500, 'Could not make a backup: ' + e.message); }
    const data = fs.readFileSync(file);
    fs.unlinkSync(file);
    if (onDownload) onDownload(me);
    send(res, 200, data, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="roofcenter-backup-${stamp()}.db"` });
  });

  if (process.env.DISABLE_SCHEDULER !== '1') {
    setTimeout(daily, 60e3).unref();
    setInterval(daily, 6 * 3600e3).unref(); // checks every 6 hours, saves one copy per day
  }
  return { daily, status };
};
