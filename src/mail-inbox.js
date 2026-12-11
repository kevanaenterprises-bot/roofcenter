// Email inbox in the console: the service@ mailboxes (Phoenix, and Oklahoma City once it exists) read into Roof Center,
// so the office sees new email in the header (✉️ with a count), reads it on the Inbox page, replies from the right
// address, and links an email to a customer's job (it then shows on the job page; its attachments can be saved to the
// job's documents). New email also pops up in the console and as a phone/computer notification for admin and office.
//
// The email stays in the mailbox at Hostinger: this only reads it (and marks it read there when someone opens it here),
// so webmail and phones keep working the same. Replies go out through that mailbox and are saved in its Sent folder.
//
// Railway variables (passwords are entered there by the owner; the app never shows them):
//   MAILBOX_USER / MAILBOX_PASS            service@dentcenterphoenix.com and its password (also used by dealer orders)
//   MAILBOX_OKC_USER / MAILBOX_OKC_PASS    service@dentcenterokc.com and its password (once that mailbox exists)
//   (both use Hostinger's mail servers: SMTP_HOST, IMAP_HOST… as in src/mailbox.js)
const crypto = require('node:crypto');
const MAILBOX = require('./mailbox');
const MIME = require('./mime');

const BOXES = {
  phx: { key: 'phx', label: 'Phoenix', user: () => process.env.MAILBOX_USER || '', pass: () => process.env.MAILBOX_PASS || '', name: () => process.env.MAILBOX_NAME || 'The Roof Center' },
  okc: { key: 'okc', label: 'Oklahoma City', user: () => process.env.MAILBOX_OKC_USER || 'service@dentcenterokc.com', pass: () => process.env.MAILBOX_OKC_PASS || '', name: () => process.env.MAILBOX_OKC_NAME || 'The Roof Center Oklahoma City' },
};
const acct = b => ({ user: b.user(), pass: b.pass(), name: b.name() });
const ready = b => !!(b.user() && b.pass());
const FIRST_DAYS = 14;          // the first time a mailbox is connected, bring in its last two weeks
const MAX_PER_PASS = 40;        // messages read per check (the rest come on the next one)
const MAX_TEXT = 200000, MAX_HTML = 600000, MAX_ATTACH = 25e6;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const imapDate = d => `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;

// "Jane Doe <jane@x.com>" → { name, addr }
function splitAddr(s) {
  const str = String(s || '').trim(), m = str.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim(), addr: m[2].trim().toLowerCase() };
  return { name: '', addr: MIME.addrOnly(str).toLowerCase() };
}
const snippetOf = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 180);
const reSubject = s => (/^\s*re\s*:/i.test(s || '') ? s : `Re: ${s || ''}`).trim();
// The original message quoted under a reply, the usual "On … wrote:" way
function quote(m) {
  const when = new Date(m.date || m.created_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: process.env.TZ || 'America/Phoenix' });
  return `\n\nOn ${when}, ${m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr} wrote:\n` + String(m.text || '').split('\n').map(l => '> ' + l).join('\n');
}

// Email HTML, made safe to show in the console: no scripts, no forms, no outside pictures (they can track opens), and the
// pictures inside the email (cid:) drawn in. It is still served sandboxed (see the /html route).
function safeHtml(html, inline) {
  let h = String(html || '')
    .replace(/<(script|iframe|object|embed|form|meta|base|link)\b[\s\S]*?(<\/\1>|\/?>)/gi, '')
    .replace(/\s(on[a-z]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["']?)\s*javascript:[^"'\s>]*\2/gi, '$1="#"');
  let blocked = 0;
  h = h.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi, (m, pre, q, src) => {
    if (/^cid:/i.test(src)) { const d = inline[src.slice(4).replace(/^<|>$/g, '').toLowerCase()]; return d ? `${pre}${q}${d}${q}` : `${pre}${q}${q}`; }
    if (/^data:image\//i.test(src)) return m;
    blocked++; return `${pre}${q}${q} data-blocked="1"`;
  });
  return { html: `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{font:15px/1.5 system-ui,sans-serif;color:#111;margin:12px;word-wrap:break-word}img{max-width:100%;height:auto}img[data-blocked]{display:none}</style>${h}`, blocked };
}

module.exports = function mailInbox({ db, route, send, readBody, HttpError, STAFF, storage, push, pushTo, jobNumber, saveDocument, log = console }) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS mail_messages (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    box           TEXT NOT NULL,                 -- phx | okc
    direction     TEXT NOT NULL DEFAULT 'in',    -- in: received · out: a reply sent from the console
    uid           INTEGER, uid_validity INTEGER, -- where it is in the mailbox (received mail)
    message_id    TEXT, in_reply_to TEXT, refs TEXT,
    from_name     TEXT, from_addr TEXT, to_addr TEXT, cc TEXT, subject TEXT,
    date          TEXT,                          -- when it was sent (ISO)
    text          TEXT, html TEXT, snippet TEXT,
    attachments   INTEGER NOT NULL DEFAULT 0,
    read_at       TEXT, read_by TEXT,
    job_id        INTEGER, linked_by TEXT, linked_at TEXT,
    reply_to_id   INTEGER, sent_by TEXT,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS mail_messages_uid ON mail_messages (box, uid_validity, uid) WHERE direction = 'in';
  CREATE INDEX IF NOT EXISTS mail_messages_unread ON mail_messages (read_at) WHERE direction = 'in';
  CREATE INDEX IF NOT EXISTS mail_messages_job ON mail_messages (job_id);
  CREATE TABLE IF NOT EXISTS mail_attachments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id  INTEGER NOT NULL,
    filename    TEXT, mime TEXT, size INTEGER, content_id TEXT, storage_key TEXT,
    document_id INTEGER                          -- once saved to the linked job's documents
  );
  CREATE INDEX IF NOT EXISTS mail_attachments_msg ON mail_attachments (message_id);`);

  const staffIds = () => db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id);
  const getSetting = k => { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : null; };
  const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
  const unreadCount = () => db.prepare("SELECT box, COUNT(*) AS n FROM mail_messages WHERE direction = 'in' AND read_at IS NULL GROUP BY box").all()
    .reduce((o, r) => ({ ...o, [r.box]: r.n, total: o.total + r.n }), { total: 0 });

  // ---------- reading a mailbox ----------
  async function saveMessage(box, uid, uidValidity, raw, seen) {
    const m = MIME.parse(raw), from = splitAddr(m.from);
    const date = m.date && !isNaN(m.date) ? m.date.toISOString() : new Date().toISOString();
    const r = db.prepare(`INSERT OR IGNORE INTO mail_messages (box, direction, uid, uid_validity, message_id, in_reply_to, refs, from_name, from_addr, to_addr, cc, subject, date, text, html, snippet, attachments, read_at, read_by)
      VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(box.key, uid, uidValidity, m.messageId, (m.inReplyTo || [])[0] || null, (m.references || []).join(' ') || null, from.name || null, from.addr || null,
        String(m.to || '').slice(0, 2000), String(m.cc || '').slice(0, 2000), String(m.subject || '(no subject)').slice(0, 500), date,
        String(m.text || '').slice(0, MAX_TEXT), m.html ? String(m.html).slice(0, MAX_HTML) : null, snippetOf(m.text),
        m.attachments.length, seen ? new Date().toISOString() : null, seen ? 'Read in webmail' : null);
    if (!r.changes) return null;
    const id = Number(r.lastInsertRowid);
    for (const a of m.attachments) {
      if (!a.content || a.content.length > MAX_ATTACH) continue;
      const name = String(a.filename || 'attachment').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 120);
      const key = `mail/${box.key}/${id}/${crypto.randomBytes(4).toString('hex')}-${name}`;
      try { await storage.put(key, a.content, a.type || 'application/octet-stream'); }
      catch (e) { log.error('[mail] saving an attachment', e.message); continue; }
      const cid = String((a.headers && a.headers['content-id']) || a.contentId || '').replace(/^<|>$/g, '').toLowerCase() || null;
      db.prepare('INSERT INTO mail_attachments (message_id, filename, mime, size, content_id, storage_key) VALUES (?, ?, ?, ?, ?, ?)').run(id, name, a.type || null, a.content.length, cid, key);
    }
    return id;
  }

  const status = {};   // box → { last_check, last_error, checking }
  async function checkBox(box, { quiet = false } = {}) {
    const st = status[box.key] ||= {};
    if (st.checking || !ready(box)) return { skipped: true };
    st.checking = true;
    const added = [];
    try {
      const stateKey = 'mail_inbox_state_' + box.key, state = getSetting(stateKey) || {};
      await MAILBOX.imapSession(async ({ run }) => {
        const sel = await run('SELECT INBOX');
        const val = re => { for (const i of sel) { const m = i.line.match(re); if (m) return Number(m[1]); } return null; };
        const uidValidity = val(/UIDVALIDITY (\d+)/i), uidNext = val(/UIDNEXT (\d+)/i);
        const first = !state.lastUid || state.uidValidity !== uidValidity;
        // catching up: the first look at a mailbox can take several checks (40 messages each); none of that is "new mail"
        const catchup = first || !!state.catchup;
        const search = first ? `UID SEARCH SINCE ${imapDate(new Date(Date.now() - FIRST_DAYS * 86400e3))}` : `UID SEARCH UID ${state.lastUid + 1}:*`;
        const found = await run(search);
        let uids = found.flatMap(i => (i.line.match(/^\* SEARCH(.*)$/i)?.[1] || '').trim().split(/\s+/)).map(Number).filter(Boolean)
          .filter(u => first || u > state.lastUid).sort((a, b) => a - b);
        if (first) uids = uids.slice(-200);
        let last = first ? 0 : state.lastUid;
        const batch = uids.slice(0, MAX_PER_PASS), done = batch.length === uids.length;
        for (const uid of batch) {
          const res = await run(`UID FETCH ${uid} (UID FLAGS BODY.PEEK[])`);
          const hit = res.find(i => i.literals.length);
          if (hit) {
            const seen = /\\Seen/i.test(hit.line);
            try { const id = await saveMessage(box, uid, uidValidity, hit.literals[0], seen); if (id && !seen && !catchup) added.push(id); }
            catch (e) { log.error('[mail] reading a message', e.message); }
          }
          last = uid;
          setSetting(stateKey, { uidValidity, lastUid: last, catchup: catchup && !done ? true : undefined });
        }
        // all caught up: carry on from the newest message in the mailbox (older ones past two weeks are left out)
        if (done && catchup) setSetting(stateKey, { uidValidity, lastUid: Math.max(last, (uidNext || 1) - 1) });
      }, acct(box));
      st.last_error = null;
    } catch (e) {
      st.last_error = e.message; if (!quiet) log.error(`[mail ${box.key}] check`, e.message);
    } finally { st.checking = false; st.last_check = new Date().toISOString(); }
    if (added.length) announce(box, added);
    return { added: added.length, error: st.last_error };
  }
  // New email: a pop-up in every open console and a notification on admin/office phones and computers
  function announce(box, ids) {
    const rows = ids.map(id => db.prepare('SELECT id, box, from_name, from_addr, subject, snippet FROM mail_messages WHERE id = ?').get(id)).filter(Boolean);
    const users = staffIds();
    pushTo(users, 'mail', { box: box.key, label: box.label, unread: unreadCount(), messages: rows });
    const one = rows[0];
    push.notify(users, rows.length === 1
      ? { title: `📧 ${one.from_name || one.from_addr} · ${box.label}`, body: `${one.subject}${one.snippet ? ' — ' + one.snippet : ''}`.slice(0, 180), url: `/#/mail/${one.id}`, tag: 'mail-' + one.id }
      : { title: `📧 ${rows.length} new emails · ${box.label}`, body: rows.map(r => r.from_name || r.from_addr).join(', ').slice(0, 180), url: '/#/mail', tag: 'mail-' + box.key }).catch(() => {});
  }
  // The mailboxes are set on the server (MAILBOX_* variables), not per company, so only the platform owner's company
  // reads them. (Each company connecting its own mailbox is still to come.)
  const ownerCompany = () => { const co = require('./tenancy').companyId(); return co == null || co === (Number(process.env.PLATFORM_COMPANY_ID) || 1); };
  const checkAll = opts => ownerCompany() ? Promise.all(Object.values(BOXES).map(b => checkBox(b, opts))) : Promise.resolve([]);
  function start(everyMs = 60e3) {
    setTimeout(() => checkAll(), 15e3);
    setInterval(() => checkAll({ quiet: true }), everyMs);
  }

  // Opening an email here marks it read in the mailbox too (best effort)
  function markSeenInMailbox(m, seen = true) {
    const box = BOXES[m.box];
    if (!box || !ready(box) || m.direction !== 'in' || !m.uid) return;
    MAILBOX.imapSession(async ({ run }) => {
      const sel = await run('SELECT INBOX');
      const v = sel.map(i => i.line.match(/UIDVALIDITY (\d+)/i)).find(Boolean);
      if (!v || Number(v[1]) !== m.uid_validity) return;
      await run(`UID STORE ${m.uid} ${seen ? '+' : '-'}FLAGS (\\Seen)`);
    }, acct(box)).catch(e => log.error('[mail] mark read in mailbox', e.message));
  }

  // ---------- shapes the console gets ----------
  const jobLabel = id => { const j = id && db.prepare('SELECT id, customer_name FROM jobs WHERE id = ?').get(id); return j ? { id: j.id, number: jobNumber(j.id), customer_name: j.customer_name } : null; };
  const listOut = m => ({ id: m.id, box: m.box, box_label: BOXES[m.box]?.label || m.box, direction: m.direction, from_name: m.from_name, from_addr: m.from_addr, to_addr: m.to_addr,
    subject: m.subject, snippet: m.snippet, date: m.date, attachments: m.attachments, read: !!m.read_at, job: jobLabel(m.job_id) });
  const attachmentsOf = id => db.prepare('SELECT id, filename, mime, size, document_id FROM mail_attachments WHERE message_id = ? ORDER BY id').all(id)
    .map(a => ({ ...a, url: `/api/mail/attachments/${a.id}` }));
  // Jobs this email is probably about: the sender is the job's customer, or the subject has its claim or job number
  function suggestJobs(m) {
    const out = new Map(), add = rows => rows.forEach(j => out.size < 4 && out.set(j.id, j));
    if (m.from_addr) add(db.prepare('SELECT id, customer_name FROM jobs WHERE lower(trim(customer_email)) = ? ORDER BY id DESC LIMIT 3').all(m.from_addr));
    const words = t => String(t || '').match(/[A-Za-z]?\d[\d-]*\d/g) || [];
    for (const tok of words(m.subject)) add(db.prepare('SELECT id, customer_name FROM jobs WHERE upper(job_no) = upper(?) LIMIT 1').all(tok));
    for (const tok of new Set([...words(m.subject), ...words(String(m.text || '').slice(0, 3000))])) {
      if (tok.replace(/\D/g, '').length >= 6) add(db.prepare('SELECT id, customer_name FROM jobs WHERE claim_number = ? ORDER BY id DESC LIMIT 2').all(tok));
    }
    return [...out.values()].filter(j => j.id !== m.job_id).map(j => jobLabel(j.id));
  }
  const getMsg = id => { const m = db.prepare('SELECT * FROM mail_messages WHERE id = ?').get(Number(id)); if (!m) throw new HttpError(404, 'That email is no longer here'); return m; };

  // ---------- routes (admin and office) ----------
  // GET /api/mail/status → { boxes: [{ key, label, address, connected, last_check, last_error }], unread: { total, phx, okc } }
  route('GET', '/api/mail/status', STAFF, (req, res) => send(res, 200, {
    boxes: Object.values(BOXES).map(b => ({ key: b.key, label: b.label, address: b.user(), connected: ready(b), last_check: status[b.key]?.last_check || null, last_error: status[b.key]?.last_error || null })),
    unread: unreadCount(),
  }));
  // GET /api/mail?box=phx|okc&show=all|unread|linked|sent&q=…&before=<id> → 50 at a time, newest first
  route('GET', '/api/mail', STAFF, (req, res, p, me, url) => {
    const box = url.searchParams.get('box'), show = url.searchParams.get('show') || 'all', q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const before = Number(url.searchParams.get('before')) || 0;
    const where = [show === 'sent' ? "direction = 'out'" : "direction = 'in'"], args = [];
    if (BOXES[box]) { where.push('box = ?'); args.push(box); }
    if (show === 'unread') where.push('read_at IS NULL');
    if (show === 'linked') where.push('job_id IS NOT NULL');
    if (q) { where.push("(lower(subject) LIKE ? OR lower(from_addr) LIKE ? OR lower(COALESCE(from_name, '')) LIKE ? OR lower(COALESCE(snippet, '')) LIKE ? OR lower(COALESCE(to_addr, '')) LIKE ?)"); args.push(...Array(5).fill(`%${q}%`)); }
    if (before) { where.push('id < ?'); args.push(before); }
    const rows = db.prepare(`SELECT * FROM mail_messages WHERE ${where.join(' AND ')} ORDER BY date DESC, id DESC LIMIT 51`).all(...args);
    send(res, 200, { messages: rows.slice(0, 50).map(listOut), more: rows.length > 50, unread: unreadCount() });
  });
  // GET /api/mail/:id → the whole email (and marks it read, here and in the mailbox)
  route('GET', '/api/mail/:id', STAFF, (req, res, p, me) => {
    const m = getMsg(p.id);
    if (m.direction === 'in' && !m.read_at) { db.prepare('UPDATE mail_messages SET read_at = ?, read_by = ? WHERE id = ?').run(new Date().toISOString(), me.name, m.id); markSeenInMailbox(m); pushTo(staffIds(), 'mail', { unread: unreadCount() }); }
    const replies = db.prepare("SELECT id, to_addr, subject, text, date, sent_by FROM mail_messages WHERE direction = 'out' AND reply_to_id = ? ORDER BY id").all(m.id);
    send(res, 200, { ...listOut({ ...m, read_at: m.read_at || 'now' }), cc: m.cc, text: m.text, has_html: !!m.html, read_by: m.read_by, read_at: m.read_at,
      attachments: attachmentsOf(m.id), replies, suggest: suggestJobs(m), box_address: BOXES[m.box]?.user() || null, can_reply: !!(BOXES[m.box] && ready(BOXES[m.box])) });
  });
  // The email as it was designed (its HTML), safe to show: served in a locked-down frame with no scripts or outside pictures
  route('GET', '/api/mail/:id/html', STAFF, async (req, res, p) => {
    const m = getMsg(p.id);
    if (!m.html) throw new HttpError(404, 'This email has no formatted version');
    const inline = {};
    for (const a of db.prepare("SELECT content_id, mime, storage_key, size FROM mail_attachments WHERE message_id = ? AND content_id IS NOT NULL AND mime LIKE 'image/%' AND size < 3000000").all(m.id)) {
      try { inline[a.content_id] = `data:${a.mime};base64,${(await storage.get(a.storage_key)).toString('base64')}`; } catch {}
    }
    const out = safeHtml(m.html, inline);
    send(res, 200, out.html, { 'Content-Type': 'text/html; charset=utf-8', 'X-Blocked-Images': String(out.blocked),
      'Content-Security-Policy': "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:", 'X-Frame-Options': 'SAMEORIGIN' });
  });
  route('POST', '/api/mail/:id/read', STAFF, async (req, res, p, me) => {
    const m = getMsg(p.id), b = await readBody(req), read = b.read !== false;
    db.prepare('UPDATE mail_messages SET read_at = ?, read_by = ? WHERE id = ?').run(read ? new Date().toISOString() : null, read ? me.name : null, m.id);
    markSeenInMailbox(m, read);
    const unread = unreadCount(); pushTo(staffIds(), 'mail', { unread });
    send(res, 200, { ok: true, unread });
  });
  // Mark everything (in one mailbox, or all) as read
  route('POST', '/api/mail/read-all', STAFF, async (req, res, p, me) => {
    const b = await readBody(req), box = BOXES[b.box] ? b.box : null;
    db.prepare(`UPDATE mail_messages SET read_at = ?, read_by = ? WHERE direction = 'in' AND read_at IS NULL${box ? ' AND box = ?' : ''}`).run(new Date().toISOString(), me.name, ...(box ? [box] : []));
    const unread = unreadCount(); pushTo(staffIds(), 'mail', { unread });
    send(res, 200, { ok: true, unread });
  });
  // Link an email to a job (job_id null unlinks). save_attachments: also copy its attachments to the job's documents
  route('POST', '/api/mail/:id/link', STAFF, async (req, res, p, me) => {
    const m = getMsg(p.id), b = await readBody(req), jobId = b.job_id ? Number(b.job_id) : null;
    if (jobId && !db.prepare('SELECT 1 FROM jobs WHERE id = ?').get(jobId)) throw new HttpError(404, 'That job was not found');
    db.prepare('UPDATE mail_messages SET job_id = ?, linked_by = ?, linked_at = ? WHERE id = ?').run(jobId, jobId ? me.name : null, jobId ? new Date().toISOString() : null, m.id);
    let saved = 0;
    if (jobId && b.save_attachments) {
      for (const a of db.prepare('SELECT * FROM mail_attachments WHERE message_id = ? AND document_id IS NULL').all(m.id)) {
        if (a.content_id && /^image\//.test(a.mime || '') && a.size < 60000) continue; // logos and signature pictures
        try {
          const docId = await saveDocument(jobId, await storage.get(a.storage_key), a.filename, { kind: 'other', note: `From an email: ${m.subject} (${m.from_name || m.from_addr})`, source: 'email', by: me.name });
          db.prepare('UPDATE mail_attachments SET document_id = ? WHERE id = ?').run(docId ?? -1, a.id); saved++;
        } catch (e) { log.error('[mail] save attachment to job', e.message); }
      }
    }
    send(res, 200, { ok: true, job: jobLabel(jobId), saved });
  });
  // Jobs to link to: by job number, customer name, email, phone or claim number
  route('GET', '/api/mail/jobs', STAFF, (req, res, p, me, url) => {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    if (q.length < 2) return send(res, 200, { jobs: [] });
    const like = `%${q}%`;
    const rows = db.prepare(`SELECT id FROM jobs WHERE lower(COALESCE(job_no, '')) LIKE ? OR lower(COALESCE(customer_name, '')) LIKE ? OR lower(COALESCE(customer_email, '')) LIKE ?
      OR replace(replace(replace(replace(COALESCE(customer_phone, ''), '-', ''), ' ', ''), '(', ''), ')', '') LIKE ? OR lower(COALESCE(claim_number, '')) LIKE ? ORDER BY id DESC LIMIT 12`)
      .all(like, like, like, `%${q.replace(/\D/g, '') || q}%`, like);
    send(res, 200, { jobs: rows.map(r => jobLabel(r.id)) });
  });
  // Reply from the console: sent from the mailbox the email came to, saved in its Sent folder, and kept with the email
  route('POST', '/api/mail/:id/reply', STAFF, async (req, res, p, me) => {
    const m = getMsg(p.id), b = await readBody(req), box = BOXES[m.box];
    const text = String(b.text || '').trim();
    if (!text) throw new HttpError(400, 'Write a reply first');
    if (!box || !ready(box)) throw new HttpError(400, `The ${box?.label || ''} mailbox isn't connected, so replies can't be sent from it yet.`);
    const to = [m.direction === 'in' ? m.from_addr : MIME.addrOnly(m.to_addr)].filter(Boolean);
    const cc = b.reply_all ? String(m.cc || '').split(',').map(x => MIME.addrOnly(x).toLowerCase()).filter(a => a && a !== box.user().toLowerCase()) : [];
    if (!to.length) throw new HttpError(400, "This email has no address to reply to");
    const domain = box.user().split('@')[1] || 'dentcenter';
    const messageId = MIME.newMessageId(domain), refs = [...String(m.refs || '').split(/\s+/).filter(Boolean), m.message_id].filter(Boolean);
    const subject = reSubject(m.subject), body = text + quote(m);
    const { raw } = MIME.build({ from: MAILBOX.fromAddress(acct(box)), to, cc, subject, text: body, messageId, inReplyTo: m.message_id || undefined, references: refs.length ? refs.join(' ') : undefined });
    try { await MAILBOX.smtpSend({ from: box.user(), to: [...to, ...cc], raw }, acct(box)); }
    catch (e) { throw new HttpError(502, `The email didn't send: ${e.message}`); }
    MAILBOX.saveToSent(raw, acct(box)).catch(e => log.error('[mail] save to Sent', e.message));
    const r = db.prepare(`INSERT INTO mail_messages (box, direction, message_id, in_reply_to, refs, from_name, from_addr, to_addr, cc, subject, date, text, snippet, read_at, read_by, job_id, reply_to_id, sent_by)
      VALUES (?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(box.key, messageId, m.message_id, refs.join(' ') || null, box.name(), box.user(), to.join(', '), cc.join(', ') || null, subject, new Date().toISOString(),
        body, snippetOf(text), new Date().toISOString(), me.name, m.job_id, m.id, me.name);
    if (m.direction === 'in' && !m.read_at) db.prepare('UPDATE mail_messages SET read_at = ?, read_by = ? WHERE id = ?').run(new Date().toISOString(), me.name, m.id);
    send(res, 200, { ok: true, id: Number(r.lastInsertRowid), to });
  });
  route('GET', '/api/mail/attachments/:id', STAFF, async (req, res, p) => {
    const a = db.prepare('SELECT * FROM mail_attachments WHERE id = ?').get(Number(p.id));
    if (!a) throw new HttpError(404, 'Attachment not found');
    const inlineOk = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain)$/i.test(a.mime || '');
    send(res, 200, await storage.get(a.storage_key), { 'Content-Type': inlineOk ? a.mime : 'application/octet-stream', 'Cache-Control': 'private, max-age=3600',
      'Content-Disposition': `${inlineOk ? 'inline' : 'attachment'}; filename="${String(a.filename).replace(/["\\\r\n]/g, '_')}"`, 'X-Content-Type-Options': 'nosniff' });
  });
  route('POST', '/api/mail/check', STAFF, async (req, res) => send(res, 200, { results: await checkAll(), unread: unreadCount() }));
  // Emails linked to a job (the job page's Emails card)
  route('GET', '/api/jobs/:id/mail', STAFF, (req, res, p) => {
    const rows = db.prepare('SELECT * FROM mail_messages WHERE job_id = ? ORDER BY date DESC, id DESC LIMIT 100').all(Number(p.id));
    send(res, 200, { messages: rows.map(listOut) });
  });

  return { start, checkAll, checkBox, unreadCount, BOXES, _test: { safeHtml, splitAddr, suggestJobs, saveMessage } };
};
module.exports.safeHtml = safeHtml;
module.exports.splitAddr = splitAddr;
module.exports.BOXES = BOXES;
