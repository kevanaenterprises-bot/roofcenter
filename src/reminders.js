// Checks the fleet for things coming due and emails the fleet manager(s) a digest.
// Each due item is emailed once when it becomes "due soon", once when it goes overdue,
// and then again every `overdue_repeat_days` until it's taken care of.
const { db, getSettings } = require('./db');
const { dueItems, today } = require('./logic');
const { sendEmail } = require('./mailer');

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function collect(settings) {
  const t = today();
  const repeatDays = Number(settings.overdue_repeat_days) || 7;
  const vehicles = db.prepare("SELECT * FROM vehicles WHERE status != 'retired' ORDER BY unit").all();
  const lastSent = db.prepare('SELECT sent_at FROM alerts WHERE vehicle_id = ? AND kind = ? AND due_key = ? AND stage = ? ORDER BY sent_at DESC LIMIT 1');
  const toSend = [];
  for (const v of vehicles) {
    for (const item of dueItems(v, settings, t)) {
      if (item.state !== 'soon' && item.state !== 'overdue') continue;
      const prev = lastSent.get(v.id, item.kind, item.due_key, item.state);
      if (prev) {
        if (item.state === 'soon') continue;
        const ageDays = (Date.now() - Date.parse(prev.sent_at)) / 86400000;
        if (ageDays < repeatDays) continue;
      }
      toSend.push({ v, item });
    }
  }
  return toSend;
}

function buildEmail(list) {
  const overdue = list.filter(x => x.item.state === 'overdue').length;
  const soon = list.length - overdue;
  const subject = `Roof Center fleet: ${overdue ? overdue + ' overdue' : ''}${overdue && soon ? ', ' : ''}${soon ? soon + ' coming due' : ''}`;
  const appUrl = process.env.APP_URL || '';
  const name = v => `${v.unit} — ${[v.year, v.make, v.model].filter(Boolean).join(' ')}`;
  const rows = list.map(({ v, item }) => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb"><b>${esc(v.unit)}</b><br><span style="color:#6b7280">${esc([v.year, v.make, v.model].filter(Boolean).join(' '))}${v.plate ? ' · ' + esc(v.plate) : ''}</span></td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb">${esc(item.label)}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb;color:${item.state === 'overdue' ? '#b91c1c' : '#b45309'};font-weight:600">${item.state === 'overdue' ? 'OVERDUE' : 'Due soon'}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb">${esc(item.detail)}</td>
    </tr>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827">
    <h2 style="margin:0 0 12px">Fleet reminders</h2>
    <table style="border-collapse:collapse;width:100%;max-width:760px">
      <tr style="text-align:left;background:#f3f4f6"><th style="padding:8px">Vehicle</th><th style="padding:8px">Item</th><th style="padding:8px">Status</th><th style="padding:8px">Details</th></tr>
      ${rows}
    </table>
    ${appUrl ? `<p style="margin-top:16px"><a href="${esc(appUrl)}">Open the fleet console</a></p>` : ''}
    <p style="color:#6b7280;font-size:12px">Log the work in the console and these reminders stop automatically.</p>
  </div>`;
  const text = 'Fleet reminders\n\n' + list.map(({ v, item }) =>
    `${name(v)}: ${item.label} — ${item.state === 'overdue' ? 'OVERDUE' : 'due soon'} — ${item.detail}`).join('\n') +
    (appUrl ? `\n\nOpen the fleet console: ${appUrl}` : '');
  return { subject, html, text };
}

const busy = new (require('./tenancy').CompanySet)(); // one check at a time, per company
async function runReminderCheck() {
  if (busy.has('x')) return { skipped: true };
  busy.add('x');
  try {
    const settings = getSettings();
    const list = collect(settings);
    if (!list.length) return { sent: 0, message: 'Nothing new is coming due.' };
    if (!settings.manager_emails.trim()) return { sent: 0, pending: list.length, message: `${list.length} item(s) coming due, but no fleet manager email is set in Settings.` };
    const email = buildEmail(list);
    const result = await sendEmail({ to: settings.manager_emails, ...email });
    const now = new Date().toISOString();
    const log = db.prepare('INSERT INTO alerts (vehicle_id, kind, due_key, stage, sent_at) VALUES (?, ?, ?, ?, ?)');
    for (const { v, item } of list) log.run(v.id, item.kind, item.due_key, item.state, now);
    return { sent: list.length, to: result.to, simulated: !!result.simulated, message: `Emailed ${list.length} reminder(s) to ${result.to.join(', ')}${result.simulated ? ' (simulated — no email provider set up, see server log)' : ''}.` };
  } finally {
    busy.delete('x');
  }
}

function startScheduler() {
  const tick = () => runReminderCheck()
    .then(r => { if (r.sent || r.pending) console.log('[reminders]', r.message); })
    .catch(e => console.error('[reminders] failed:', e.message));
  setTimeout(tick, 5000);                 // shortly after start-up
  setInterval(tick, 60 * 60 * 1000);      // then every hour
}

module.exports = { runReminderCheck, startScheduler, buildEmail };
