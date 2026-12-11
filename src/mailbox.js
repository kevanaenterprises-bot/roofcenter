// A plain SMTP sender and a small IMAP reader for the service@ mailboxes at Hostinger, no extra packages.
// Every function takes an optional account ({ user, pass, name, smtpHost, smtpPort, imapHost, imapPort }); without one it
// uses the main mailbox below (service@dentcenterphoenix.com). The console inbox (src/mail-inbox.js) adds the OKC one.
//
// Railway variables:
//   MAILBOX_USER   service@dentcenterphoenix.com      (the full email address)
//   MAILBOX_PASS   that mailbox's password
//   MAILBOX_NAME   The Dent Center                    (optional: the name dealers see)
//   SMTP_HOST      smtp.hostinger.com  (default)      SMTP_PORT 465 (SSL, default) or 587 (STARTTLS); SMTP_SECURE=1/0 to say which
//   IMAP_HOST      imap.hostinger.com  (default)      IMAP_PORT 993 (default)
const net = require('node:net');
const tls = require('node:tls');

const cfg = () => ({
  user: process.env.MAILBOX_USER || '', pass: process.env.MAILBOX_PASS || '',
  name: process.env.MAILBOX_NAME || 'The Dent Center',
  smtpHost: process.env.SMTP_HOST || 'smtp.hostinger.com', smtpPort: Number(process.env.SMTP_PORT || 465),
  imapHost: process.env.IMAP_HOST || 'imap.hostinger.com', imapPort: Number(process.env.IMAP_PORT || 993),
});
const acctOf = a => (a && a.user ? { ...cfg(), ...a } : cfg());
const configured = a => { const c = acctOf(a); return !!(c.user && c.pass); };
const fromAddress = a => { const c = acctOf(a); return `${c.name} <${c.user}>`; };

// A socket that hands back what the server says, a line (or a set number of bytes) at a time
function reader(sock) {
  let buf = Buffer.alloc(0), waiting = null, err = null;
  const onData = d => { buf = Buffer.concat([buf, d]); flush(); };
  const flush = () => {
    if (!waiting) return;
    if (err) { const w = waiting; waiting = null; return w.reject(err); }
    if (waiting.bytes !== undefined) {
      if (buf.length >= waiting.bytes) { const out = buf.subarray(0, waiting.bytes); buf = buf.subarray(waiting.bytes); const w = waiting; waiting = null; w.resolve(out); }
    } else {
      const i = buf.indexOf('\r\n');
      if (i >= 0) { const out = buf.subarray(0, i).toString('utf8'); buf = buf.subarray(i + 2); const w = waiting; waiting = null; w.resolve(out); }
    }
  };
  const attach = s => { s.on('data', onData); s.on('error', e => { err = e; flush(); }); s.on('close', () => { err = err || new Error('The mail server closed the connection'); flush(); }); };
  attach(sock);
  return {
    line: () => new Promise((resolve, reject) => { waiting = { resolve, reject }; flush(); }),
    bytes: n => new Promise((resolve, reject) => { waiting = { resolve, reject, bytes: n }; flush(); }),
    swap(s) { sock.removeAllListeners('data'); sock = s; buf = Buffer.alloc(0); attach(s); },
  };
}
const connect = (host, port, secure, timeout = 30000) => new Promise((resolve, reject) => {
  const s = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
  s.setTimeout(timeout, () => s.destroy(new Error(`Timed out talking to ${host}`)));
  s.once(secure ? 'secureConnect' : 'connect', () => resolve(s));
  s.once('error', reject);
});

// ---------- SMTP ----------
async function smtpSend({ from, to, raw }, acct) {
  const c = acctOf(acct);
  if (!configured(c)) throw new Error('The service@ mailbox is not set up (MAILBOX_USER / MAILBOX_PASS in Railway).');
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === '1' : c.smtpPort === 465; // SSL from the start (465), else STARTTLS
  let sock = await connect(c.smtpHost, c.smtpPort, secure);
  const r = reader(sock);
  const reply = async () => { // multi-line replies: "250-…" … "250 …"
    let line, all = [];
    do { line = await r.line(); all.push(line); } while (/^\d{3}-/.test(line));
    return { code: Number(line.slice(0, 3)), text: all.join('\n') };
  };
  const cmd = async (s, ok, hide) => {
    if (s !== null) sock.write(s + '\r\n');
    const res = await reply();
    if (!ok.includes(res.code)) throw new Error(`Mail server said "${res.text}" to ${hide ? hide : s?.split(' ')[0]}`);
    return res;
  };
  try {
    await cmd(null, [220]);
    let ehlo = await cmd('EHLO dentcenter', [250]);
    if (!secure && /STARTTLS/i.test(ehlo.text)) {
      await cmd('STARTTLS', [220]);
      sock = await new Promise((resolve, reject) => { const t = tls.connect({ socket: sock, servername: c.smtpHost }, () => resolve(t)); t.once('error', reject); });
      r.swap(sock);
      ehlo = await cmd('EHLO dentcenter', [250]);
    }
    if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) await cmd('AUTH PLAIN ' + Buffer.from(`\0${c.user}\0${c.pass}`).toString('base64'), [235], 'AUTH');
    else { await cmd('AUTH LOGIN', [334]); await cmd(Buffer.from(c.user).toString('base64'), [334], 'AUTH user'); await cmd(Buffer.from(c.pass).toString('base64'), [235], 'AUTH password'); }
    await cmd(`MAIL FROM:<${from}>`, [250]);
    for (const a of to) await cmd(`RCPT TO:<${a}>`, [250, 251]);
    await cmd('DATA', [354]);
    // dot-stuffing: a line starting with "." gets a second "."
    const body = raw.toString('latin1').replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    sock.write(Buffer.from(body + (body.endsWith('\r\n') ? '' : '\r\n') + '.\r\n', 'latin1'));
    const done = await cmd(null, [250]);
    sock.write('QUIT\r\n'); sock.end();
    return { ok: true, response: done.text };
  } catch (e) { sock.destroy(); throw e; }
}

// ---------- IMAP ----------
const q = s => '"' + String(s).replace(/(["\\])/g, '\\$1') + '"';
async function imapSession(fn, acct) {
  const c = acctOf(acct);
  if (!configured(c)) throw new Error('The service@ mailbox is not set up (MAILBOX_USER / MAILBOX_PASS in Railway).');
  const sock = await connect(c.imapHost, c.imapPort, true, 60000);
  const r = reader(sock);
  let n = 0;
  // Runs one command; returns its untagged responses, each { line, literals: [Buffer] }
  const run = async (command, literal) => {
    const tag = 'A' + (++n);
    if (literal) {
      sock.write(`${tag} ${command} {${literal.length}}\r\n`);
      const cont = await r.line();
      if (!cont.startsWith('+')) throw new Error('Mail server refused: ' + cont);
      sock.write(Buffer.concat([literal, Buffer.from('\r\n')]));
    } else sock.write(`${tag} ${command}\r\n`);
    const items = [];
    for (;;) {
      let line = await r.line(); const lits = [];
      let m;
      while ((m = line.match(/\{(\d+)\}$/))) { lits.push(await r.bytes(Number(m[1]))); line = line.slice(0, -m[0].length) + `<lit${lits.length - 1}>` + await r.line(); }
      if (line.startsWith(tag + ' ')) {
        if (!/^\S+ OK/i.test(line)) throw new Error(`Mail server said "${line.slice(tag.length + 1)}" to ${command.split(' ')[0]}`);
        return items;
      }
      items.push({ line, literals: lits });
    }
  };
  try {
    await r.line(); // greeting
    await run(`LOGIN ${q(c.user)} ${q(c.pass)}`);
    const out = await fn({ run, q });
    try { await run('LOGOUT'); } catch {}
    sock.end();
    return out;
  } catch (e) { sock.destroy(); throw e; }
}

// New mail in INBOX since a UID: [{ uid, raw: Buffer }]. On the first run (no sinceUid) nothing old is read: it just
// returns where INBOX is now. state: { uidValidity, lastUid }
async function fetchNew(state = {}, { max = 50 } = {}, acct) {
  return imapSession(async ({ run }) => {
    const sel = await run('SELECT INBOX');
    const val = (re) => { for (const i of sel) { const m = i.line.match(re); if (m) return Number(m[1]); } return null; };
    const uidValidity = val(/UIDVALIDITY (\d+)/i), uidNext = val(/UIDNEXT (\d+)/i);
    if (!state.lastUid || state.uidValidity !== uidValidity) return { uidValidity, lastUid: Math.max(0, (uidNext || 1) - 1), messages: [], first: true };
    const found = await run(`UID SEARCH UID ${state.lastUid + 1}:*`);
    const uids = found.flatMap(i => (i.line.match(/^\* SEARCH(.*)$/i)?.[1] || '').trim().split(/\s+/)).map(Number).filter(u => u > state.lastUid).sort((a, b) => a - b).slice(0, max);
    const messages = [];
    for (const uid of uids) {
      const res = await run(`UID FETCH ${uid} (UID BODY.PEEK[])`);
      const hit = res.find(i => i.literals.length);
      if (hit) messages.push({ uid, raw: hit.literals[0] });
    }
    return { uidValidity, lastUid: uids.length ? uids[uids.length - 1] : state.lastUid, messages };
  }, acct);
}

// Puts a copy of a sent message in the mailbox's Sent folder, so it shows in webmail like any other sent email
async function saveToSent(raw, acct) {
  return imapSession(async ({ run, q }) => {
    const folders = await run('LIST "" "*"');
    const pick = folders.map(i => i.line.match(/^\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) (.+)$/i)).filter(Boolean)
      .map(m => ({ flags: m[1], name: m[2].replace(/^"|"$/g, '') }));
    const sent = pick.find(f => /\\Sent/i.test(f.flags)) || pick.find(f => /(^|[./])Sent( Items| Messages)?$/i.test(f.name));
    if (!sent) return { saved: false };
    await run(`APPEND ${q(sent.name)} (\\Seen)`, raw);
    return { saved: true, folder: sent.name };
  }, acct);
}

module.exports = { configured, fromAddress, cfg: () => { const c = cfg(); return { user: c.user, name: c.name, smtpHost: c.smtpHost, smtpPort: c.smtpPort, imapHost: c.imapHost, imapPort: c.imapPort }; }, smtpSend, fetchNew, saveToSent, imapSession };
