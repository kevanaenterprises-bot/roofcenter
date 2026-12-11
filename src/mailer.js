// Email sending through an HTTPS email API (no extra packages needed).
// Set ONE of these in the environment:
//   RESEND_API_KEY   — https://resend.com   (simplest; free tier)
//   SENDGRID_API_KEY — https://sendgrid.com
// plus EMAIL_FROM, e.g. "Roof Center Fleet <fleet@dentcenter.com>" (must be a sender/domain you verified with the provider).
// With no key set, emails are printed to the server log instead of sent.

function provider() {
  if (process.env.RESEND_API_KEY) return 'resend';
  if (process.env.SENDGRID_API_KEY) return 'sendgrid';
  return 'console';
}

// attachments: [{ filename, content: Buffer, type }]
async function sendEmail({ to, subject, html, text, attachments = [] }) {
  const list = (Array.isArray(to) ? to : String(to).split(',')).map(s => s.trim()).filter(Boolean);
  if (!list.length) throw new Error('No recipient email addresses are set (Settings → Fleet manager emails).');
  const from = process.env.EMAIL_FROM || 'Roof Center Fleet <onboarding@resend.dev>';
  const p = provider();

  if (p === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: list, subject, html, text,
        ...(attachments.length ? { attachments: attachments.map(a => ({ filename: a.filename, content: a.content.toString('base64') })) } : {}) }),
    });
    if (!res.ok) throw new Error(`Resend error ${res.status}: ${await res.text()}`);
    return { provider: p, to: list };
  }

  if (p === 'sendgrid') {
    const m = from.match(/^(.*)<(.+)>$/);
    const fromObj = m ? { name: m[1].trim(), email: m[2].trim() } : { email: from };
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: list.map(email => ({ email })) }],
        from: fromObj, subject,
        content: [{ type: 'text/plain', value: text }, { type: 'text/html', value: html }],
        ...(attachments.length ? { attachments: attachments.map(a => ({ content: a.content.toString('base64'), filename: a.filename, type: a.type || 'application/octet-stream', disposition: 'attachment' })) } : {}),
      }),
    });
    if (!res.ok) throw new Error(`SendGrid error ${res.status}: ${await res.text()}`);
    return { provider: p, to: list };
  }

  console.log(`\n[email — not sent, no email provider configured]\nTo: ${list.join(', ')}\nSubject: ${subject}\n${attachments.length ? 'Attachments: ' + attachments.map(a => a.filename).join(', ') + '\n' : ''}${text}\n`);
  return { provider: p, to: list, simulated: true };
}

module.exports = { sendEmail, provider };
