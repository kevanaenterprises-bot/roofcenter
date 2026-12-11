// Email inbox in the console (src/mail-inbox.js), against a stand-in mail server (test/fake-mail-server.js)
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { startFakeMail } = require('./fake-mail-server');

const PHX = 'service@dentcenterphoenix.com';
const mk = ({ from, subject, text, date = new Date(), id = Math.random().toString(36).slice(2), extra = '', body }) =>
  `From: ${from}\r\nTo: ${PHX}\r\nSubject: ${subject}\r\nDate: ${date.toUTCString()}\r\nMessage-ID: <${id}@ex.com>\r\n${extra}` +
  (body || `Content-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`);

test('the console inbox: brings mail in, alerts, reads, shows HTML safely, links to a job and replies', async t => {
  const fake = await startFakeMail({ users: { [PHX]: 'pw-phx' } });
  t.after(() => fake.close());
  Object.assign(process.env, { NODE_TLS_REJECT_UNAUTHORIZED: '0', IMAP_HOST: '127.0.0.1', IMAP_PORT: String(fake.imapPort), SMTP_HOST: '127.0.0.1', SMTP_PORT: String(fake.smtpPort), SMTP_SECURE: '1',
    MAILBOX_USER: PHX, MAILBOX_PASS: 'pw-phx', MAILBOX_OKC_PASS: '' });

  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, active INTEGER);
    CREATE TABLE jobs (id INTEGER PRIMARY KEY, job_no TEXT, customer_name TEXT, customer_email TEXT, customer_phone TEXT, claim_number TEXT);
    INSERT INTO users VALUES (1, 'admin', 1), (2, 'office', 1), (3, 'tech', 1);
    INSERT INTO jobs VALUES (7, 'F302', 'Damian Mora', 'damian@example.com', '602-699-0581', '26-886819269'), (8, 'F303', 'Someone Else', 'x@y.com', '', '');`);
  const routes = [], files = new Map(), live = [], pushes = [], docs = [];
  class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
  require('../src/mail-inbox')({ db, HttpError, STAFF: ['admin', 'office'], jobNumber: id => db.prepare('SELECT job_no FROM jobs WHERE id = ?').get(id).job_no,
    route: (method, pattern, roles, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>\\d+)') + '$'), handler }),
    send: (res, status, body, headers) => Object.assign(res, { status, body, headers }), readBody: async req => req.body || {},
    storage: { put: async (k, b) => files.set(k, b), get: async k => files.get(k) },
    push: { notify: async (ids, n) => pushes.push({ ids, n }) }, pushTo: (ids, ev, data) => live.push({ ids, ev, data }),
    saveDocument: async (jobId, buf, name) => { docs.push({ jobId, name, size: buf.length }); return 100 + docs.length; }, log: { error() {} } });
  const me = { id: 1, name: 'Kevin', role: 'admin' };
  const call = async (method, path, body) => {
    const url = new URL('http://x' + path);
    for (const r of routes) { if (r.method !== method) continue; const m = url.pathname.match(r.re); if (m) { const res = {}; await r.handler({ body }, res, m.groups || {}, me, url); return res; } }
    throw new Error('no route ' + path);
  };

  // already in the mailbox: one from 3 days ago (unread), one from 2 days ago that was read in webmail, one from 40 days ago
  fake.deliver(PHX, mk({ from: 'Damian Mora <damian@example.com>', subject: 'Is my car ready?', text: 'Hi, any update? Claim 26-886819269.' }), { date: Date.now() - 3 * 864e5 });
  fake.deliver(PHX, mk({ from: 'news@vendor.example', subject: 'Old newsletter', text: 'read already' }), { date: Date.now() - 2 * 864e5, seen: true });
  fake.deliver(PHX, mk({ from: 'old@x.com', subject: 'Way back', text: 'too old' }), { date: Date.now() - 40 * 864e5 });

  let st = (await call('GET', '/api/mail/status')).body;
  assert.deepStrictEqual(st.boxes.map(b => [b.key, b.connected]), [['phx', true], ['okc', false]]);

  // first check: the last two weeks come in, nothing announced (it's the first look), webmail-read mail counts as read
  let r = (await call('POST', '/api/mail/check')).body;
  assert.strictEqual(r.unread.total, 1);
  let list = (await call('GET', '/api/mail')).body.messages;
  assert.deepStrictEqual(list.map(m => m.subject), ['Old newsletter', 'Is my car ready?']);
  assert.strictEqual(pushes.length, 0);

  // a new email arrives, with HTML (a script, an outside picture, an inline picture) and a PDF attachment
  const B = 'b1', A = 'b2';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fake.deliver(PHX, mk({ from: '"Progressive Claims" <claims@progressive.example>', subject: 'Supplement approved: claim 26-886819269', id: 'supp1',
    body: `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${A}"\r\n\r\n--${A}\r\nContent-Type: multipart/related; boundary="${B}"\r\n\r\n` +
      `--${B}\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p onclick="evil()">Approved.</p><script>steal()</script><img src="https://track.example/pixel.gif"><img src="cid:logo1">\r\n` +
      `--${B}\r\nContent-Type: image/png\r\nContent-ID: <logo1>\r\nContent-Transfer-Encoding: base64\r\n\r\n${png.toString('base64')}\r\n--${B}--\r\n` +
      `--${A}\r\nContent-Type: application/pdf; name="supplement.pdf"\r\nContent-Disposition: attachment; filename="supplement.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from('%PDF-1.4 fake').toString('base64')}\r\n--${A}--\r\n` }));
  r = (await call('POST', '/api/mail/check')).body;
  assert.strictEqual(r.unread.total, 2);
  assert.strictEqual(pushes.length, 1);
  assert.deepStrictEqual(pushes[0].ids, [1, 2]);                       // admin and office, not the tech
  assert.match(pushes[0].n.title, /Progressive Claims · Phoenix/);
  assert.ok(live.some(e => e.ev === 'mail' && e.data.messages?.[0]?.subject.startsWith('Supplement approved')));

  // open it: full text, attachments, a suggested job (claim number in the subject), marked read here and in the mailbox
  const supp = (await call('GET', '/api/mail')).body.messages.find(m => m.subject.startsWith('Supplement'));
  const d = (await call('GET', `/api/mail/${supp.id}`)).body;
  assert.strictEqual(d.text.trim(), 'Approved.');
  assert.deepStrictEqual(d.attachments.map(a => a.filename).sort(), ['attachment', 'supplement.pdf']);
  assert.deepStrictEqual(d.suggest.map(j => j.number), ['F302']);
  assert.strictEqual((await call('GET', '/api/mail/status')).body.unread.total, 1);
  await new Promise(res => setTimeout(res, 400));
  assert.ok(fake.flags(PHX, 4).includes('\\Seen'));

  // its HTML: no script, no click handlers, the outside picture blocked, the inline picture drawn in; served sandboxed
  const h = await call('GET', `/api/mail/${supp.id}/html`);
  assert.doesNotMatch(h.body, /<script|onclick|track\.example/);
  assert.match(h.body, /src="data:image\/png;base64,/);
  assert.match(h.headers['Content-Security-Policy'], /^sandbox /);
  assert.strictEqual(h.headers['X-Blocked-Images'], '1');

  // link it to the job and save its attachments (the small inline logo is skipped)
  const l = (await call('POST', `/api/mail/${supp.id}/link`, { job_id: 7, save_attachments: true })).body;
  assert.strictEqual(l.job.number, 'F302'); assert.strictEqual(l.saved, 1);
  assert.deepStrictEqual(docs, [{ jobId: 7, name: 'supplement.pdf', size: 13 }]);
  assert.deepStrictEqual((await call('GET', '/api/jobs/7/mail')).body.messages.map(m => m.subject), ['Supplement approved: claim 26-886819269']);

  // find a job by phone or name
  assert.deepStrictEqual((await call('GET', '/api/mail/jobs?q=6026990581')).body.jobs.map(j => j.number), ['F302']);

  // reply: goes out from the Phoenix mailbox to the sender, threaded, quoted, saved in Sent and kept with the email
  const rep = (await call('POST', `/api/mail/${supp.id}/reply`, { text: 'Thanks, we will start the repair Monday.' })).body;
  assert.deepStrictEqual(rep.to, ['claims@progressive.example']);
  await new Promise(res => setTimeout(res, 400));
  const out = fake.sent[0];
  assert.strictEqual(out.from, PHX); assert.deepStrictEqual(out.to, ['claims@progressive.example']);
  assert.match(out.raw, /Subject: Re: Supplement approved/); assert.match(out.raw, /In-Reply-To: <supp1@ex\.com>/);
  assert.match(require('../src/mime').parse(out.raw).text, /we will start the repair Monday\.\n\nOn .+, Progressive Claims <claims@progressive\.example> wrote:\n> Approved\./);
  assert.strictEqual(fake.sentFolder(PHX).length, 1);
  const again = (await call('GET', `/api/mail/${supp.id}`)).body;
  assert.strictEqual(again.replies.length, 1);
  assert.strictEqual(again.replies[0].sent_by, 'Kevin');
  assert.deepStrictEqual((await call('GET', '/api/mail?show=sent')).body.messages.map(m => m.job?.number), ['F302']);

  // mark all read
  assert.strictEqual((await call('POST', '/api/mail/read-all', {})).body.unread.total, 0);
  // the OKC mailbox can't send until it's connected
  await assert.rejects(() => call('POST', '/api/mail/999/reply', { text: 'x' }), /no longer here/);
});

test('email HTML is made safe and addresses are split', () => {
  const { safeHtml, splitAddr } = require('../src/mail-inbox');
  const s = safeHtml('<a href="javascript:alert(1)">x</a><form action="/x"><input></form><iframe src="x"></iframe><img src="cid:a"><img src="http://t/p.gif">', { a: 'data:image/png;base64,AA' });
  assert.doesNotMatch(s.html, /javascript:|<form|<iframe/); assert.match(s.html, /data:image\/png;base64,AA/); assert.strictEqual(s.blocked, 1);
  assert.deepStrictEqual(splitAddr('"Doe, Jane" <Jane@X.com>'), { name: 'Doe, Jane', addr: 'jane@x.com' });
  assert.deepStrictEqual(splitAddr('bob@x.com'), { name: '', addr: 'bob@x.com' });
});
