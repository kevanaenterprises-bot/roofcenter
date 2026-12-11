// GONE date ⇄ the DELIVERED tab of the Google Sheet, through the Sheets API (src/gsheet-api.js).
//
//  A job gets a GONE date (in Dent Center, or typed on the sheet): its row moves from MASTER to the bottom of
//  DELIVERED, column by column by header name. The GONE date is cleared (the car came back): the row moves back
//  to the bottom of MASTER. Only changes from now on move rows: when this is first switched on, every job's
//  current state is noted and nothing already on the sheet is moved.
//
//  Switched on with GSHEET_MOVE_DELIVERED=1 (plus GOOGLE_SA_KEY and GSHEET_ID). Tab names can be changed with
//  GSHEET_MASTER_TAB and GSHEET_DELIVERED_TAB.
//
//  Safety: DELIVERED's cell A1 must say JOB NUMBER (that is what makes the sheet's script treat it as a job tab, so
//  later changes still find the row there instead of adding it again on a month tab). A row is only deleted from
//  the tab it left after it has been written to the other tab and read back. If the other tab has no column for
//  something in the row, nothing is moved and the error says which headers to add.
const ON = v => /^(1|on|true|yes)$/i.test(String(v || '').trim());

module.exports = function delivered({ db, api, normHeader, busy = () => false, log = console }) {
  const setting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
  const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v == null ? '' : String(v));
  const getState = id => db.prepare("SELECT snapshot FROM gsheet_sync WHERE kind = 'delivered' AND ref_id = ?").get(id)?.snapshot ?? null;
  const putState = (id, s) => db.prepare("INSERT INTO gsheet_sync (kind, ref_id, snapshot) VALUES ('delivered', ?, ?) ON CONFLICT(kind, ref_id) DO UPDATE SET snapshot = excluded.snapshot").run(id, s);
  const masterTab = () => process.env.GSHEET_MASTER_TAB || 'MASTER';
  const deliveredTab = () => process.env.GSHEET_DELIVERED_TAB || 'DELIVERED';
  const enabled = () => api.configured() && ON(process.env.GSHEET_MOVE_DELIVERED);
  const want = j => (j.gone && String(j.gone).trim() ? 'gone' : 'active');

  // First time on: note where every job stands now, so only later changes move anything
  function seed() {
    if (!enabled() || setting('gsheet_delivered_seeded')) return;
    const put = db.prepare("INSERT OR IGNORE INTO gsheet_sync (kind, ref_id, snapshot) VALUES ('delivered', ?, ?)");
    for (const j of db.prepare('SELECT id, gone FROM jobs').all()) put.run(j.id, want(j));
    setSetting('gsheet_delivered_seeded', new Date().toISOString());
  }

  const queue = new Set();
  let timer = null, running = false;
  const schedule = (ms = 5000) => { clearTimeout(timer); timer = setTimeout(() => flush().catch(e => log.error('[gsheet delivered]', e.message)), ms); timer.unref?.(); };

  // Called whenever a job changes (from Dent Center or from the sheet)
  function check(id) {
    if (!enabled()) return;
    seed();
    const j = db.prepare('SELECT id, gone FROM jobs WHERE id = ?').get(id);
    if (!j) return;
    const s = getState(id);
    if (s === null) { putState(id, want(j)); return; } // a job we've never seen: nothing to move yet
    if (s === want(j)) return;
    queue.add(id); schedule();
  }

  const norm = t => String(t ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
  const cell = (rows, r, c) => String(rows[r]?.[c] ?? '');
  const headerIndex = (head, name) => head.findIndex(h => normHeader(h) === name);
  const lastUsedRow = rows => { for (let r = rows.length - 1; r >= 0; r--) if ((rows[r] || []).some(v => String(v ?? '').trim() !== '')) return r + 1; return 1; };
  const findRow = (rows, col, jobNo) => { for (let r = 1; r < rows.length; r++) if (cell(rows, r, col).trim() === jobNo) return r + 1; return 0; };
  // As shown on the sheet, typed back in. Digits with a leading zero stay text ("08540" doesn't become 8540).
  const typed = v => (/^0\d+$/.test(v) ? "'" + v : v);

  // Move one job's row between tabs. Returns 'moved' | 'already' | 'notfound'.
  async function move(jobNo, fromName, toName) {
    const tabs = await api.tabs(true);
    const title = n => tabs.find(t => norm(t.title) === norm(n))?.title;
    const from = title(fromName), to = title(toName);
    if (!from) throw new Error(`The sheet has no ${fromName} tab`);
    if (!to) throw new Error(`The sheet has no ${toName} tab`);
    const src = await api.values(from), dst = await api.values(to);
    const sHead = src[0] || [], dHead = dst[0] || [];
    const sCol = headerIndex(sHead, 'JOB NUMBER'), dCol = headerIndex(dHead, 'JOB NUMBER');
    if (sCol < 0) throw new Error(`${from} has no JOB NUMBER column`);
    if (dCol !== 0) throw new Error(`Cell A1 of ${to} must say JOB NUMBER (the sheet's script only treats tabs like that as job tabs)`);

    const already = findRow(dst, dCol, jobNo);
    let srcRow = findRow(src, sCol, jobNo);
    if (!srcRow) return already ? 'already' : 'notfound';

    if (!already) {
      const colOf = {};
      dHead.forEach((h, i) => { const k = normHeader(h); if (k && !(k in colOf)) colOf[k] = i; });
      const out = dHead.map(() => ''), missing = [];
      sHead.forEach((h, c) => {
        const v = cell(src, srcRow - 1, c);
        if (!String(h ?? '').trim() || v.trim() === '') return;
        const i = colOf[normHeader(h)];
        // a header that's on the tab twice (MASTER has PAYMENT STATUS twice): the first one with something in it wins
        if (i === undefined) missing.push(String(h).trim()); else if (out[i] === '') out[i] = typed(v);
      });
      if (missing.length) throw new Error(`${to} has no column for ${missing.join(', ')} (job ${jobNo}). Add ${missing.length > 1 ? 'those headers' : 'that header'} to ${to}, or rename to match ${from}; nothing was moved.`);
      const row = lastUsedRow(dst) + 1;
      await api.writeRow(to, row, out);
      // read it back before deleting anything
      const check = await api.values(to);
      if (cell(check, row - 1, dCol).trim() !== jobNo) throw new Error(`Writing job ${jobNo} to ${to} row ${row} didn't stick; nothing was deleted from ${from}`);
    }
    // the tab may have changed while we worked: find the row again right before deleting it
    srcRow = findRow(await api.values(from), sCol, jobNo);
    if (srcRow) await api.deleteRow(from, srcRow);
    return 'moved';
  }

  async function flush() {
    if (running || !enabled()) return;
    if (busy()) return schedule(3000); // the sheet's script is still writing this job's cells: let that land first
    running = true;
    const ids = [...queue]; queue.clear();
    const retry = [];
    try {
      for (const id of ids) {
        const j = db.prepare('SELECT id, job_no, gone FROM jobs WHERE id = ?').get(id);
        if (!j || !j.job_no) continue;
        const goal = want(j);
        if (getState(id) === goal) continue; // changed back before we got to it
        const [from, to] = goal === 'gone' ? [masterTab(), deliveredTab()] : [deliveredTab(), masterTab()];
        try {
          const r = await move(String(j.job_no).trim(), from, to);
          putState(id, goal);
          const note = r === 'notfound' ? `job ${j.job_no} wasn't on ${from}, left as is` : `job ${j.job_no} ${r === 'moved' ? 'moved' : 'was already'} ${from} → ${to}`;
          setSetting('gsheet_delivered_last', `${new Date().toISOString()} ${note}`);
        } catch (e) {
          retry.push(id);
          setSetting('gsheet_delivered_error', `${new Date().toISOString()} ${e.message}`);
          log.error('[gsheet delivered]', e.message);
        }
      }
      if (!retry.length && ids.length) setSetting('gsheet_delivered_error', '');
    } finally {
      running = false;
      for (const id of retry) queue.add(id);
      if (queue.size) schedule(retry.length ? 120000 : 1000); // errors: try again in 2 minutes
    }
  }

  const status = () => ({ on: enabled(), configured: api.configured(), master: masterTab(), delivered: deliveredTab(),
    last: setting('gsheet_delivered_last'), lastError: setting('gsheet_delivered_error'), pending: queue.size });

  // After a restart (a deploy), pick up moves that were waiting or had failed: jobs whose GONE no longer matches
  // the side of the sheet we last put them on
  function catchUp() {
    if (!enabled()) return;
    seed();
    const rows = db.prepare("SELECT j.id, j.gone, s.snapshot FROM jobs j JOIN gsheet_sync s ON s.kind = 'delivered' AND s.ref_id = j.id").all();
    for (const r of rows) if (r.snapshot !== want(r)) queue.add(r.id);
    if (queue.size) schedule(20000);
  }
  setTimeout(catchUp, 0).unref?.();
  return { check, flush, move, status, enabled, _test: { queue, seed, catchUp } };
};
