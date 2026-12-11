// Parts orders emailed to the dealer from service@, and the dealer's replies matched back to the order (src/dealer-orders.js)
const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const { DatabaseSync } = require('node:sqlite');
const MIME = require('../src/mime');

// A pretend SMTP server that keeps what it was sent
function fakeSmtp() {
  const got = [];
  const server = net.createServer(sock => {
    let buf = '', data = false, msg = { rcpt: [] };
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', d => {
      buf += d.toString('latin1');
      for (;;) {
        if (data) {
          const end = buf.indexOf('\r\n.\r\n'); if (end < 0) return;
          msg.raw = buf.slice(0, end + 2).replace(/^\.\./gm, '.'); buf = buf.slice(end + 5); data = false; got.push(msg); msg = { rcpt: [] };
          sock.write('250 queued\r\n'); continue;
        }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) sock.write('250-fake\r\n250 AUTH LOGIN PLAIN\r\n');
        else if (/^AUTH PLAIN/i.test(line)) { msg.auth = Buffer.from(line.split(' ')[2], 'base64').toString(); sock.write('235 ok\r\n'); }
        else if (/^MAIL FROM/i.test(line)) { msg.from = line; sock.write('250 ok\r\n'); }
        else if (/^RCPT TO/i.test(line)) { msg.rcpt.push(line.match(/<(.+)>/)[1]); sock.write('250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { data = true; sock.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('500 ?\r\n');
      }
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, got, port: server.address().port })));
}

const GOOD_VIN = '3CZRZ1H57TM711452'; // the HR-V from job F317
async function setup() {
  const smtp = await fakeSmtp();
  Object.assign(process.env, { MAILBOX_USER: 'service@dentcenterphoenix.com', MAILBOX_PASS: 'pw', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), IMAP_HOST: '127.0.0.1', IMAP_PORT: '1' });
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE jobs (id INTEGER PRIMARY KEY, job_no TEXT, customer_name TEXT, cust_make TEXT);
    CREATE TABLE vendors (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, type TEXT, contact TEXT, email TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE documents (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER, filename TEXT);
    CREATE TABLE part_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER, kind TEXT, tech TEXT, vin TEXT, vehicle TEXT, parts TEXT, other_part TEXT,
      supp_parts TEXT, misc_parts TEXT, prior_damage TEXT, mouldings TEXT, notes TEXT, status TEXT DEFAULT 'requested', status_at TEXT, status_by TEXT,
      emailed_to TEXT, ordered_note TEXT, dealership TEXT);`);
  db.prepare("INSERT INTO jobs VALUES (1, 'F317', 'Kelly Yahraus', 'Honda')").run();
  const settings = { parts_dealer_mode: 'auto' };
  const chats = [], changed = [], docs = [];
  const VIN = {
    clean: v => (/^[A-HJ-NPR-Z0-9]{17}$/.test(String(v || '').toUpperCase()) ? String(v).toUpperCase() : null),
    checkDigitOk: v => v === GOOD_VIN,
    decode: async () => ({ ok: true, year: 2026, make: 'Honda', model: 'HR-V', trim: 'LX' }),
  };
  const routes = {};
  const D = require('../src/dealer-orders')({
    db, route: (m, p, roles, fn) => { routes[m + ' ' + p] = fn; }, send() {}, readBody: async () => ({}), HttpError: class extends Error { constructor(s, m) { super(m); this.status = s; } },
    STAFF: [], jobNumber: id => 'F' + id, getSettings: () => settings, VIN,
    prOut: r => ({ ...r, parts: JSON.parse(r.parts || '[]'), mouldings: JSON.parse(r.mouldings || '[]') }), PARTS: {},
    saveDocument: async (jobId, buf, name) => { docs.push(name); return Number(db.prepare('INSERT INTO documents (job_id, filename) VALUES (?, ?)').run(jobId, name).lastInsertRowid); },
    jobChat: (jobId, body) => chats.push(body), changed: id => changed.push(id), log: { error() {} },
  });
  db.prepare("INSERT INTO vendors (name, type, contact, email, makes, account_no) VALUES ('Bell Honda', 'parts', 'Mike Smith', 'parts@bellhonda.test', 'Honda, Acura', 'DC-4410')").run();
  db.prepare("INSERT INTO vendors (name, type, email, makes) VALUES ('Bill Luke CJDR', 'parts', 'wholesale@billluke.test', 'Mopar')").run();
  const order = (vin = GOOD_VIN) => Number(db.prepare(`INSERT INTO part_requests (job_id, kind, tech, vin, vehicle, parts, mouldings, misc_parts, prior_damage, notes)
    VALUES (1, 'parts', 'Jose', ?, 'Honda HRv', '["L F BELT","L R BELT","L R SASH"]', '["BLACK"]', NULL, 'door ding LF', 'need by Friday')`).run(vin).lastInsertRowid);
  return { db, D, smtp, chats, changed, docs, settings, order };
}

test('a parts order is emailed to the dealer for the make, from service@, and marked ordered', async () => {
  const { db, D, smtp, changed, order } = await setup();
  const id = order();
  const r = await D.onNewOrder(id);
  assert.deepStrictEqual(r, { sent: true, vendor: 'Bell Honda' });
  assert.strictEqual(smtp.got.length, 1);
  assert.deepStrictEqual(smtp.got[0].rcpt, ['parts@bellhonda.test']);
  assert.match(smtp.got[0].auth, /service@dentcenterphoenix\.com/);
  const msg = MIME.parse(Buffer.from(smtp.got[0].raw, 'latin1'));
  assert.match(msg.subject, /2026 Honda HR-V LX/);
  assert.match(msg.subject, new RegExp(`\\[DC-${id}\\]`));
  assert.match(msg.from, /service@dentcenterphoenix\.com/);
  assert.match(msg.text, /Hi Mike,/);
  assert.match(msg.text, /L R SASH/);
  assert.match(msg.text, /Moulding color: BLACK/);
  assert.match(msg.text, /DC-4410/);
  assert.doesNotMatch(msg.text, /door ding/); // prior damage stays in the shop
  const row = db.prepare('SELECT * FROM part_requests WHERE id = ?').get(id);
  assert.strictEqual(row.status, 'ordered');
  assert.strictEqual(row.dealership, 'Bell Honda');
  assert.strictEqual(row.dealer_msg_id, msg.messageId);
  assert.deepStrictEqual(changed, [id]);
  smtp.server.close();
});

test('a bad VIN or a make with no dealer is not sent, and says why', async () => {
  const { db, D, smtp, order } = await setup();
  const bad = order('213P1RFV0KW076769');
  assert.strictEqual((await D.onNewOrder(bad)).sent, false);
  assert.match(db.prepare('SELECT dealer_note FROM part_requests WHERE id = ?').get(bad).dealer_note, /doesn't check out/);
  db.prepare("UPDATE vendors SET makes = 'Acura' WHERE name = 'Bell Honda'").run();
  const none = order();
  const r = await D.onNewOrder(none);
  assert.strictEqual(r.sent, false); assert.match(r.reason, /no parts supplier is set up for Honda/);
  assert.strictEqual(smtp.got.length, 0);
  assert.strictEqual(db.prepare('SELECT status FROM part_requests WHERE id = ?').get(none).status, 'requested');
  smtp.server.close();
});

test('review mode leaves the order for the office', async () => {
  const { D, smtp, settings, order } = await setup();
  settings.parts_dealer_mode = 'review';
  const r = await D.onNewOrder(order());
  assert.strictEqual(r.sent, false); assert.match(r.reason, /send to Bell Honda\?/);
  assert.strictEqual(smtp.got.length, 0);
  smtp.server.close();
});

test("the dealer's reply lands on the order, in the job chat, with its attachment on the job", async () => {
  const { db, D, smtp, chats, docs, order } = await setup();
  const id = order(); await D.onNewOrder(id);
  const sent = MIME.parse(Buffer.from(smtp.got[0].raw, 'latin1'));
  const { raw } = MIME.build({ from: 'Mike Smith <parts@bellhonda.test>', to: 'service@dentcenterphoenix.com', subject: 'RE: ' + sent.subject,
    inReplyTo: sent.messageId, references: sent.messageId,
    text: `Belts are in stock, sash is 2 days out. Total $412.18.\n\nOn Fri, Dec 5, 2026 at 12:43 PM The Dent Center <service@dentcenterphoenix.com> wrote:\n> Hi Mike,\n> Please send us pricing`,
    attachments: [{ filename: 'Invoice 88123.pdf', type: 'application/pdf', content: Buffer.from('%PDF-1.4 fake') }] });
  const got = await D._test.takeReply(MIME.parse(raw));
  assert.deepStrictEqual(got, { part_request_id: id, job_id: 1, attachments: 1 });
  const e = db.prepare("SELECT * FROM part_request_emails WHERE direction = 'in'").get();
  assert.strictEqual(e.body, 'Belts are in stock, sash is 2 days out. Total $412.18.');
  assert.deepStrictEqual(docs, ['Invoice 88123.pdf']);
  assert.match(chats[0], /Bell Honda replied/); assert.match(chats[0], /\$412\.18/);
  assert.strictEqual(db.prepare('SELECT dealer_reply_seen FROM part_requests WHERE id = ?').get(id).dealer_reply_seen, 0);
  // the same email read twice is only taken once
  assert.strictEqual(await D._test.takeReply(MIME.parse(raw)), null);
  // a reply that lost its headers still matches on the [DC-…] in the subject
  const { raw: raw2 } = MIME.build({ from: 'counter@bellhonda.test', to: 'service@dentcenterphoenix.com', subject: `Fwd: order [DC-${id}]`, text: 'ETA Monday' });
  assert.strictEqual((await D._test.takeReply(MIME.parse(raw2))).part_request_id, id);
  // unrelated mail is left alone
  const { raw: raw3 } = MIME.build({ from: 'someone@else.test', to: 'service@dentcenterphoenix.com', subject: 'Hail season special', text: 'hi' });
  assert.strictEqual(await D._test.takeReply(MIME.parse(raw3)), null);
  smtp.server.close();
});

test('makes match the way dealers are named', async () => {
  const { D, smtp } = await setup();
  assert.strictEqual(D._test.dealerFor('Ram').name, 'Bill Luke CJDR');
  assert.strictEqual(D._test.dealerFor('ACURA').name, 'Bell Honda');
  assert.strictEqual(D._test.dealerFor('Toyota'), null);
  smtp.server.close();
});

test('MIME: quoted-printable, encoded subjects and Outlook-style replies', () => {
  const raw = Buffer.from([
    'From: =?UTF-8?B?Sm9zw6kgUGFydHM=?= <jose@dealer.test>', 'To: service@dentcenterphoenix.com', 'Subject: =?UTF-8?Q?Re:_Parts_order_=E2=80=94_F317?=',
    'Message-ID: <abc@dealer.test>', 'In-Reply-To: <dc-pr-7-x@dentcenterphoenix.com>', 'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="b1"', '', '--b1', 'Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: quoted-printable', '',
    'Back-ordered until 12/12 =E2=80=94 sorry.', '', '-----Original Message-----', 'From: service@dentcenterphoenix.com', '--b1', 'Content-Type: text/html', '', '<p>x</p>', '--b1--', ''].join('\r\n'));
  const m = MIME.parse(raw);
  assert.strictEqual(m.from, 'José Parts <jose@dealer.test>');
  assert.strictEqual(m.subject, 'Re: Parts order — F317');
  assert.deepStrictEqual(m.inReplyTo, ['<dc-pr-7-x@dentcenterphoenix.com>']);
  assert.strictEqual(MIME.replyOnly(m.text), 'Back-ordered until 12/12 — sorry.');
});
