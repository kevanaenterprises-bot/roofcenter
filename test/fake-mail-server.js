// A tiny stand-in for Hostinger's mail servers (IMAP on TLS, SMTP on TLS), for testing the console inbox without a real
// mailbox. Just enough of each to answer what src/mailbox.js and src/mail-inbox.js ask.
//   const fake = await startFakeMail({ users: { 'service@x.com': 'pw' } });  fake.deliver(user, rawEmail);  fake.sent; fake.close()
// Also runnable for a browser check: node test/fake-mail-server.js  (IMAP 9993, SMTP 9465; prints the env to use)
const tls = require('node:tls');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

function selfSigned() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fakemail-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  return { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
}

async function startFakeMail({ users = {}, imapPort = 0, smtpPort = 0 } = {}) {
  const creds = selfSigned();
  const boxes = {};   // user → { uidValidity, next, inbox: [{ uid, raw, flags:Set, date }], sent: [] }
  const box = u => (boxes[u] ||= { uidValidity: 777, next: 1, inbox: [], sent: [] });
  const sent = [];    // what went out through SMTP: { user, from, to, raw }
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  const imap = tls.createServer(creds, sock => {
    let user = null, buf = Buffer.alloc(0), pendingAppend = null;
    sock.write('* OK fake IMAP ready\r\n');
    const handle = line => {
      const m = line.match(/^(\S+) (\S+)(?: (.*))?$/); if (!m) return;
      const [, tag, cmd0, rest = ''] = m, cmd = cmd0.toUpperCase();
      const ok = (t = 'done') => sock.write(`${tag} OK ${t}\r\n`), no = t => sock.write(`${tag} NO ${t}\r\n`);
      if (cmd === 'LOGIN') { const [u, p] = [...rest.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => x[1].replace(/\\(.)/g, '$1')); if (users[u] && users[u] === p) { user = u; return ok(); } return no('bad login'); }
      if (cmd === 'LOGOUT') { sock.write('* BYE\r\n'); ok(); return sock.end(); }
      if (!user) return no('log in first');
      const b = box(user);
      if (cmd === 'SELECT') { sock.write(`* ${b.inbox.length} EXISTS\r\n* OK [UIDVALIDITY ${b.uidValidity}] ok\r\n* OK [UIDNEXT ${b.next}] ok\r\n`); return ok('[READ-WRITE] selected'); }
      if (cmd === 'LIST') { sock.write('* LIST (\\HasNoChildren) "." "INBOX"\r\n* LIST (\\HasNoChildren \\Sent) "." "INBOX.Sent"\r\n'); return ok(); }
      if (cmd === 'APPEND') { const n = Number(rest.match(/\{(\d+)\}$/)[1]); pendingAppend = { tag, n }; sock.write('+ go\r\n'); return; }
      if (cmd === 'UID') {
        const sub = rest.split(' ')[0].toUpperCase(), args = rest.slice(sub.length + 1);
        if (sub === 'SEARCH') {
          let hits = b.inbox;
          const since = args.match(/SINCE (\d+)-(\w+)-(\d+)/i);
          if (since) { const d = Date.UTC(Number(since[3]), MON[since[2].toLowerCase()], Number(since[1])); hits = hits.filter(x => x.date >= d); }
          const range = args.match(/UID (\d+):\*/i);
          if (range) { hits = hits.filter(x => x.uid >= Number(range[1])); if (!hits.length && b.inbox.length) hits = [b.inbox[b.inbox.length - 1]]; } // like real servers: n:* always matches the last one
          sock.write(`* SEARCH ${hits.map(x => x.uid).join(' ')}\r\n`.replace(' \r\n', '\r\n')); return ok();
        }
        if (sub === 'FETCH') {
          const uid = Number(args.split(' ')[0]), msg = b.inbox.find(x => x.uid === uid);
          if (msg) { sock.write(`* ${b.inbox.indexOf(msg) + 1} FETCH (UID ${uid} FLAGS (${[...msg.flags].join(' ')}) BODY[] {${msg.raw.length}}\r\n`); sock.write(msg.raw); sock.write(')\r\n'); }
          return ok();
        }
        if (sub === 'STORE') {
          const [uidS, op] = args.split(' '), msg = b.inbox.find(x => x.uid === Number(uidS));
          if (msg) op.startsWith('+') ? msg.flags.add('\\Seen') : msg.flags.delete('\\Seen');
          return ok();
        }
      }
      return ok();
    };
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (pendingAppend) {
          if (buf.length < pendingAppend.n + 2) return;
          box(user).sent.push(buf.subarray(0, pendingAppend.n).toString());
          buf = buf.subarray(pendingAppend.n + 2); sock.write(`${pendingAppend.tag} OK appended\r\n`); pendingAppend = null; continue;
        }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const line = buf.subarray(0, i).toString(); buf = buf.subarray(i + 2); handle(line);
      }
    });
    sock.on('error', () => {});
  });

  const smtp = tls.createServer(creds, sock => {
    let user = null, from = null, to = [], data = null, authStep = null;
    sock.write('220 fake SMTP\r\n');
    let buf = '';
    sock.on('data', d => {
      buf += d.toString('latin1');
      for (;;) {
        if (data !== null) {
          const end = buf.indexOf('\r\n.\r\n'); if (end < 0) return;
          data += buf.slice(0, end); buf = buf.slice(end + 5);
          sent.push({ user, from, to, raw: data.replace(/^\.\./gm, '.') }); data = null; from = null; to = [];
          sock.write('250 queued\r\n'); continue;
        }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (authStep) { const v = Buffer.from(line, 'base64').toString(); if (authStep === 'user') { authStep = v; sock.write('334 UGFzc3dvcmQ6\r\n'); } else { if (users[authStep] === v) { user = authStep; sock.write('235 ok\r\n'); } else sock.write('535 bad\r\n'); authStep = null; } continue; }
        const up = line.toUpperCase();
        if (up.startsWith('EHLO')) sock.write('250-fake\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (up.startsWith('AUTH PLAIN')) { const [, u, p] = Buffer.from(line.slice(11), 'base64').toString().split('\0'); if (users[u] === p) { user = u; sock.write('235 ok\r\n'); } else sock.write('535 bad login\r\n'); }
        else if (up === 'AUTH LOGIN') { authStep = 'user'; sock.write('334 VXNlcm5hbWU6\r\n'); }
        else if (up.startsWith('MAIL FROM')) { if (!user) sock.write('530 auth first\r\n'); else { from = line.match(/<([^>]*)>/)[1]; sock.write('250 ok\r\n'); } }
        else if (up.startsWith('RCPT TO')) { to.push(line.match(/<([^>]*)>/)[1]); sock.write('250 ok\r\n'); }
        else if (up === 'DATA') { data = ''; sock.write('354 go\r\n'); }
        else if (up === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
    sock.on('error', () => {});
  });

  await new Promise(r => imap.listen(imapPort, '127.0.0.1', r));
  await new Promise(r => smtp.listen(smtpPort, '127.0.0.1', r));
  return {
    imapPort: imap.address().port, smtpPort: smtp.address().port, sent,
    deliver(u, raw, { date = Date.now(), seen = false } = {}) { const b = box(u); const uid = b.next++; b.inbox.push({ uid, raw: Buffer.from(raw), flags: new Set(seen ? ['\\Seen'] : []), date }); return uid; },
    flags: (u, uid) => [...(box(u).inbox.find(x => x.uid === uid)?.flags || [])],
    sentFolder: u => box(u).sent,
    close: () => { imap.close(); smtp.close(); },
  };
}
module.exports = { startFakeMail };

if (require.main === module) {
  (async () => {
    const f = await startFakeMail({ users: { 'service@dentcenterphoenix.com': 'test-phx', 'service@dentcenterokc.com': 'test-okc' }, imapPort: 9993, smtpPort: 9465 });
    const mk = (from, to, subject, text, extra = '') => `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nDate: ${new Date().toUTCString()}\r\nMessage-ID: <${Math.random().toString(36).slice(2)}@ex.com>\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`;
    f.deliver('service@dentcenterphoenix.com', mk('Damian Mora <damian@example.com>', 'service@dentcenterphoenix.com', 'Question about my Mercedes repair', 'Hi, is my car ready yet? Claim 26-886819269.\n\nThanks,\nDamian'));
    f.deliver('service@dentcenterphoenix.com', mk('Progressive Claims <claims@progressive.example>', 'service@dentcenterphoenix.com', 'Supplement approved for claim 26-886819269', 'The supplement for the 2022 Mercedes has been approved.'));
    f.deliver('service@dentcenterokc.com', mk('Jake Moore <jake@example.com>', 'service@dentcenterokc.com', 'Hail on my truck in Edmond', 'Can someone come look at my F-150 this week?'));
    setInterval(() => {}, 1e9);
    module.exports.fake = f;
    console.log('IMAP 127.0.0.1:9993  SMTP 127.0.0.1:9465  — use NODE_TLS_REJECT_UNAUTHORIZED=0 IMAP_HOST=127.0.0.1 IMAP_PORT=9993 SMTP_HOST=127.0.0.1 SMTP_PORT=9465 MAILBOX_USER=service@dentcenterphoenix.com MAILBOX_PASS=test-phx MAILBOX_OKC_PASS=test-okc');
    process.stdin.on('data', d => { const [u, ...rest] = d.toString().trim().split('|'); if (rest.length) f.deliver(u, mk(rest[0], u, rest[1], rest[2] || '')); });
  })();
}
