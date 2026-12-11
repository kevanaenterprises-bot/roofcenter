// Google Sheet sync watchdog: every 5 minutes, day and night, checks that the sheet and Dent Center are still
// talking to each other, and warns the office (admin + office users) when they aren't.
//
//   Dent Center → sheet: the last push attempt failed and it has been failing for 15 minutes or more
//                        (e.g. a cell the sheet refuses, or the sheet's script is down).
//   Sheet → Dent Center: nothing has come in from the sheet for 30 minutes (its 5-minute check normally
//                        calls in all day and night), e.g. the sheet's trigger or link stopped working.
//
// Warnings go out as an email (any time) and a phone notification (6 AM–9 PM Arizona time; a problem that starts
// overnight is pushed at 6 AM if it's still there). Once when a problem starts, a reminder every 4 hours while it
// lasts, and an all-clear when it's fixed. Only runs while the sheet link is set up.
const OUT_AFTER = 15 * 60e3, IN_AFTER = 30 * 60e3, REMIND = 4 * 3600e3, EVERY = 5 * 60e3;

const ts = s => { const m = String(s || '').match(/^\d{4}-\d\d-\d\dT[\d:.]+Z/); return m ? Date.parse(m[0]) : 0; };
const azHour = now => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Phoenix', hour: 'numeric', hourCycle: 'h23' }).format(now));

// What's wrong right now: [{ key: 'out'|'in', since, text }]. `state.outBadSince` is kept between checks.
function problems({ lastOut, lastIn, lastError }, state, now) {
  const out = [];
  const errAt = ts(lastError), outAt = ts(lastOut);
  if (errAt && errAt > outAt) {
    // the latest push attempt failed: note when the failing started (the first failed check after a success)
    if (!state.outBadSince || state.outBadSince < outAt) state.outBadSince = now;
    if (now - state.outBadSince >= OUT_AFTER) out.push({ key: 'out', since: state.outBadSince,
      text: 'Dent Center can\'t update the Google Sheet. ' + String(lastError).replace(/^\S+\s/, '').slice(0, 300) });
  } else state.outBadSince = 0;
  const inAt = ts(lastIn);
  if (inAt && now - inAt >= IN_AFTER) out.push({ key: 'in', since: inAt,
    text: `Nothing has come in from the Google Sheet since ${new Date(inAt).toLocaleString('en-US', { timeZone: 'America/Phoenix', dateStyle: 'short', timeStyle: 'short' })}. The sheet's 5-minute check may have stopped (Dent Center menu → Test the connection, or "1. Set up the link…").` });
  return out;
}

// Which warnings to send this check: [{ kind: 'start'|'remind'|'clear', key, text, push: bool }]
function decide(found, state, now) {
  const hour = azHour(now), dayTime = hour >= 6 && hour < 21;
  const sends = [];
  state.open = state.open || {};
  for (const p of found) {
    const o = state.open[p.key];
    if (!o) { state.open[p.key] = { at: now, pushed: dayTime }; sends.push({ kind: 'start', key: p.key, text: p.text, email: true, push: dayTime }); }
    else if (now - o.at >= REMIND) { o.at = now; if (dayTime) o.pushed = true; sends.push({ kind: 'remind', key: p.key, text: p.text, email: true, push: dayTime }); }
    else if (!o.pushed && dayTime) { o.pushed = true; sends.push({ kind: 'remind', key: p.key, text: p.text, email: false, push: true }); }
  }
  for (const key of Object.keys(state.open)) {
    if (found.some(p => p.key === key)) continue;
    delete state.open[key];
    sends.push({ kind: 'clear', key, text: key === 'out' ? 'Dent Center is updating the Google Sheet again.' : 'The Google Sheet is sending to Dent Center again.', email: true, push: dayTime });
  }
  return sends;
}

module.exports = function syncWatch({ db, gsheet, push, sendEmail, getSettings, log = console }) {
  const get = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
  const put = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  const load = () => { try { return JSON.parse(get('sync_watch_state') || '{}'); } catch { return {}; } };
  const office = () => db.prepare("SELECT id, email FROM users WHERE active = 1 AND role IN ('admin','office')").all();

  async function check(now = Date.now()) {
    if (!gsheet?.enabled?.()) return [];
    const state = load();
    const found = problems({ lastOut: get('gsheet_last_out'), lastIn: get('gsheet_last_in'), lastError: get('gsheet_last_error') }, state, now);
    const sends = decide(found, state, now);
    put('sync_watch_state', JSON.stringify(state));
    // one message for the problems and one for the all-clears, however many directions are involved
    for (const group of [sends.filter(s => s.kind !== 'clear'), sends.filter(s => s.kind === 'clear')]) {
      if (!group.length) continue;
      const clear = group[0].kind === 'clear';
      const title = clear ? '✅ Google Sheet sync is working again' : '⚠️ Google Sheet sync isn\'t working';
      const body = group.map(s => (s.kind === 'remind' ? 'Still not fixed. ' : '') + s.text).join('\n\n');
      if (group.some(s => s.push)) push.notify(office().map(u => u.id), { title, body: body.replace(/\n+/g, ' ').slice(0, 180), url: '/#/settings', tag: 'sync-watch', urgent: !clear }).catch(e => log.error('[sync-watch] push', e.message));
      if (group.some(s => s.email)) {
        const to = [...new Set([...office().map(u => u.email), ...String(getSettings().manager_emails || '').split(/[,;\s]+/)].map(e => String(e || '').trim()).filter(e => /@/.test(e)))];
        if (to.length) sendEmail({ to: to.join(', '), subject: title, text: `${body}\n\nSettings → Connections → Google Sheet in Dent Center shows the details.` }).catch(e => log.error('[sync-watch] email', e.message));
      }
      log.warn(`[sync-watch] ${title}: ${body.replace(/\n+/g, ' ')}`);
    }
    return sends;
  }

  function start() { setTimeout(() => { check().catch(e => log.error('[sync-watch]', e.message)); setInterval(() => check().catch(e => log.error('[sync-watch]', e.message)), EVERY).unref?.(); }, 60e3).unref?.(); }
  return { check, start };
};
module.exports._test = { problems, decide, OUT_AFTER, IN_AFTER, REMIND };
