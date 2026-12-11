// Parts orders emailed straight to the dealership, from the shop's own mailbox (service@dentcenterphoenix.com).
//
// When a tech sends a parts order from a job, the order goes to the parts supplier set up for that car's make
// (Customers → Vendors: a parts supplier with "Makes" and an email). The make comes from the VIN (NHTSA decoder),
// falling back to the job's make. The email's subject carries a reference ("[DC-123]") and a Message-ID, so when the
// dealer replies, the reply is matched back to the order: it shows on the order, is posted in the job chat, and any
// attachments (invoices, quotes) are saved to the job's documents.
//
// Settings → parts_dealer_mode:
//   auto   — send to the dealer as soon as the tech sends the order (the office gets it only when it can't be sent)
//   review — the order goes to the office (parts_email) as before; the office clicks "Send to dealer" on it
//   off    — no dealer emails
const MIME = require('./mime');
const MAILBOX = require('./mailbox');

// "Chevy", "Mopar", "GM" … → the makes the NHTSA decoder gives
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES = { chevy: ['chevrolet'], vw: ['volkswagen'], benz: ['mercedesbenz'], mercedes: ['mercedesbenz'], mb: ['mercedesbenz'],
  mopar: ['chrysler', 'dodge', 'jeep', 'ram', 'fiat'], cdjr: ['chrysler', 'dodge', 'jeep', 'ram'], cjdr: ['chrysler', 'dodge', 'jeep', 'ram'],
  gm: ['chevrolet', 'gmc', 'buick', 'cadillac'], hyundaikia: ['hyundai', 'kia'], landrover: ['landrover'], rangerover: ['landrover'],
  toyotalexus: ['toyota', 'lexus'], scion: ['toyota'] };
const makeKeys = s => { const n = norm(s); return n ? (ALIASES[n] || [n]) : []; };
const vendorMakes = v => String(v.makes || '').split(/[,;/\n]+/).flatMap(makeKeys);

module.exports = function dealerOrders({ db, route, send, readBody, HttpError, STAFF, jobNumber, getSettings, VIN, prOut, PARTS,
  saveDocument, jobChat, changed = () => {}, TZ = 'America/Phoenix', log = console }) {
  // ---- schema ----
  const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
  for (const c of ['makes TEXT', 'account_no TEXT']) if (!cols('vendors').includes(c.split(' ')[0])) db.exec(`ALTER TABLE vendors ADD COLUMN ${c}`);
  for (const c of ['vendor_id INTEGER', 'dealer_sent_at TEXT', 'dealer_msg_id TEXT', 'dealer_note TEXT', 'dealer_reply_at TEXT', 'dealer_reply_seen INTEGER NOT NULL DEFAULT 1'])
    if (!cols('part_requests').includes(c.split(' ')[0])) db.exec(`ALTER TABLE part_requests ADD COLUMN ${c}`);
  db.exec(`CREATE TABLE IF NOT EXISTS part_request_emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    part_request_id INTEGER REFERENCES part_requests(id) ON DELETE CASCADE,
    job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
    direction TEXT NOT NULL,          -- out (we sent it) | in (the dealer sent it)
    from_addr TEXT, to_addr TEXT, subject TEXT,
    body TEXT,                        -- what was written (for a reply: just the new part, without the quoted email)
    full_body TEXT,
    message_id TEXT,
    document_ids TEXT,                -- JSON list of job documents saved from the attachments
    sent_by TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_pre_req ON part_request_emails(part_request_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_pre_msgid ON part_request_emails(message_id)');

  const mode = () => (['auto', 'review', 'off'].includes(getSettings().parts_dealer_mode) ? getSettings().parts_dealer_mode : 'auto');
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const emails = v => String(v?.email || '').split(/[,;\s]+/).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  const partsVendors = () => db.prepare("SELECT * FROM vendors WHERE type = 'parts' AND active = 1 ORDER BY name COLLATE NOCASE").all();
  const getReq = id => db.prepare('SELECT * FROM part_requests WHERE id = ?').get(Number(id));
  const getJob = id => db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(id));
  const refTag = id => `[DC-${id}]`;

  // What car is this? VIN decoder first (it's never misspelled), then the job, then what the tech typed
  async function vehicleFor(r, job) {
    const vin = VIN.clean(r.vin);
    const out = { vin: vin || r.vin || null, vin_ok: !!(vin && VIN.checkDigitOk(vin)), make: null, label: r.vehicle || '' };
    if (out.vin_ok) {
      try {
        const d = await VIN.decode(vin);
        if (d.ok) { out.make = d.make; out.label = [d.year, d.make, d.model, d.trim].filter(Boolean).join(' '); out.decoded = d; }
      } catch {}
    }
    if (!out.make && job?.cust_make) out.make = job.cust_make;
    if (!out.make && r.vehicle) {
      const first = String(r.vehicle).trim().split(/\s+/).find(w => !/^\d{2,4}$/.test(w));
      // the techs' spellings: HUNDAY, Mercedez, Chevy…
      const fix = { hunday: 'Hyundai', hundai: 'Hyundai', hyundia: 'Hyundai', mercedez: 'Mercedes', merc: 'Mercedes', toyta: 'Toyota', nisan: 'Nissan', chevy: 'Chevrolet' };
      out.make = fix[norm(first)] || first || null;
    }
    return out;
  }
  function dealerFor(make) {
    const keys = makeKeys(make);
    if (!keys.length) return null;
    return partsVendors().filter(v => emails(v).length).find(v => vendorMakes(v).some(k => keys.includes(k))) || null;
  }

  function buildEmail(r, job, veh, vendor) {
    const x = prOut(r);
    const parts = [...x.parts, x.other_part && x.other_part, x.misc_parts && x.misc_parts].filter(Boolean);
    const jobNo = job.job_no || jobNumber(job.id);
    const rows = [
      ['Vehicle', veh.label || r.vehicle],
      ['VIN', veh.vin],
      ['Parts', parts.join('\n')],
      ['Moulding color', x.mouldings.join(', ')],
      ['Notes', r.notes],
      ['Our job #', jobNo],
      ['Our account #', vendor.account_no],
    ].filter(([, v]) => v);
    const hi = vendor.contact ? `Hi ${String(vendor.contact).split(/\s+/)[0]},` : 'Hi,';
    const ask = 'Please send us pricing and an ETA for the parts below. Reply to this email — it comes straight back to our job.';
    const sign = `Thank you,\n${MAILBOX.cfg().name}\n${MAILBOX.cfg().user}`;
    const text = `${hi}\n\n${ask}\n\n${rows.map(([k, v]) => `${k}: ${String(v).includes('\n') ? '\n  - ' + String(v).split('\n').join('\n  - ') : v}`).join('\n')}\n\n${sign}\n\nRef ${refTag(r.id)}`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222"><p>${esc(hi)}</p><p>${esc(ask)}</p>
      <table style="border-collapse:collapse;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:5px 14px 5px 0;color:#667;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:5px 0"><b>${String(v).split('\n').map(esc).join('<br>')}</b></td></tr>`).join('')}</table>
      <p>${sign.split('\n').map(esc).join('<br>')}</p><p style="color:#999;font-size:11px">Ref ${esc(refTag(r.id))}</p></div>`;
    const subject = `Parts order · ${veh.label || r.vehicle || 'vehicle'} · VIN ${veh.vin || '?'} · ${jobNo} ${refTag(r.id)}`;
    return { subject, text, html };
  }

  // Sends one order to one dealer. Throws with a reason the office can read.
  async function sendToDealer(id, vendorId, by = 'Auto') {
    if (!MAILBOX.configured()) throw new HttpError(400, 'The service@ mailbox isn\'t connected yet (MAILBOX_USER and MAILBOX_PASS in Railway).');
    const r = getReq(id); if (!r) throw new HttpError(404, 'Order not found');
    if (r.kind !== 'parts') throw new HttpError(400, 'Only parts orders go to a dealer');
    const vendor = db.prepare("SELECT * FROM vendors WHERE id = ? AND active = 1").get(Number(vendorId));
    if (!vendor) throw new HttpError(400, 'Pick a dealer');
    const to = emails(vendor); if (!to.length) throw new HttpError(400, `${vendor.name} has no email address in Vendors`);
    const job = getJob(r.job_id), veh = await vehicleFor(r, job);
    const { subject, text, html } = buildEmail(r, job, veh, vendor);
    const from = MAILBOX.fromAddress(), domain = MAILBOX.cfg().user.split('@')[1];
    const { raw, messageId } = MIME.build({ from, to, subject, text, html, messageId: MIME.newMessageId(domain, `dc-pr-${r.id}`) });
    await MAILBOX.smtpSend({ from: MAILBOX.cfg().user, to, raw });
    MAILBOX.saveToSent(raw).catch(e => log.error('[dealer mail] copy to Sent:', e.message));
    const now = new Date().toISOString(), day = new Date().toLocaleDateString('en-US', { timeZone: TZ });
    db.prepare('INSERT INTO part_request_emails (part_request_id, job_id, direction, from_addr, to_addr, subject, body, full_body, message_id, sent_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(r.id, r.job_id, 'out', MAILBOX.cfg().user, to.join(', '), subject, text, text, messageId, by);
    const sets = { vendor_id: vendor.id, dealership: vendor.name, dealer_sent_at: now, dealer_msg_id: messageId, dealer_note: null,
      emailed_to: [r.emailed_to, to.join(', ')].filter(Boolean).join('; ').slice(0, 500) };
    if (r.status === 'requested') Object.assign(sets, { status: 'ordered', status_at: now, status_by: by === 'Auto' ? 'Emailed to dealer' : by });
    if (!r.ordered_note) sets.ordered_note = `${day} emailed`;
    db.prepare(`UPDATE part_requests SET ${Object.keys(sets).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(sets), r.id);
    changed(r.id);
    return { vendor, to };
  }

  // Called right after a parts order is saved. { sent, vendor, reason }
  async function onNewOrder(id) {
    const r = getReq(id);
    if (!r || r.kind !== 'parts') return { sent: false };
    const m = mode();
    const note = reason => { db.prepare('UPDATE part_requests SET dealer_note = ? WHERE id = ?').run(reason, id); return { sent: false, reason }; };
    if (m === 'off') return { sent: false };
    if (!MAILBOX.configured()) return note('Not sent to a dealer: the service@ mailbox isn\'t connected yet.');
    const job = getJob(r.job_id), veh = await vehicleFor(r, job);
    const vendor = dealerFor(veh.make);
    if (m === 'review') return note(vendor ? `Waiting for the office: send to ${vendor.name}?` : `No dealer set up for ${veh.make || 'this make'} yet.`);
    if (!veh.vin_ok) return note(`Not sent to a dealer: the VIN "${r.vin || ''}" doesn't check out — double-check it on the car.`);
    if (!vendor) return note(`Not sent to a dealer: no parts supplier is set up for ${veh.make || 'this make'} (Customers → Vendors → Makes).`);
    try {
      await sendToDealer(id, vendor.id, 'Auto');
      return { sent: true, vendor: vendor.name };
    } catch (e) {
      log.error('[dealer mail] send', e.message);
      return note(`Not sent to ${vendor.name}: ${e.message}`);
    }
  }

  // ---- replies ----
  const ownAddr = () => MAILBOX.cfg().user.toLowerCase();
  function matchOrder(msg) {
    for (const ref of [...msg.inReplyTo, ...msg.references].reverse()) {
      const hit = db.prepare('SELECT part_request_id FROM part_request_emails WHERE message_id = ?').get(ref)
        || db.prepare('SELECT id AS part_request_id FROM part_requests WHERE dealer_msg_id = ?').get(ref);
      if (hit?.part_request_id) return hit.part_request_id;
      const m = ref.match(/^<dc-pr-(\d+)-/); if (m && getReq(m[1])) return Number(m[1]);
    }
    const t = msg.subject.match(/\[DC-(\d+)\]/i);
    if (t && getReq(t[1])) return Number(t[1]);
    return null;
  }
  async function takeReply(msg) {
    const reqId = matchOrder(msg);
    if (!reqId) return null;
    if (msg.fromAddress === ownAddr()) return null;
    if (msg.messageId && db.prepare('SELECT 1 FROM part_request_emails WHERE message_id = ?').get(msg.messageId)) return null;
    const r = getReq(reqId), job = getJob(r.job_id);
    if (!job) return null;
    const vendor = r.vendor_id ? db.prepare('SELECT * FROM vendors WHERE id = ?').get(r.vendor_id) : null;
    const who = vendor?.name || msg.from || msg.fromAddress;
    const docIds = [];
    for (const a of msg.attachments) {
      if (!a.content?.length || a.content.length > 20 * 1024 * 1024) continue;
      if (/^image\//.test(a.type) && a.content.length < 15 * 1024) continue; // signature logos
      try { docIds.push(await saveDocument(job.id, a.content, a.filename, { kind: 'other', note: `Emailed by ${who} (parts order)`, source: 'email', by: who })); }
      catch (e) { log.error('[dealer mail] attachment', e.message); }
    }
    const body = MIME.replyOnly(msg.text).slice(0, 20000);
    db.prepare('INSERT INTO part_request_emails (part_request_id, job_id, direction, from_addr, to_addr, subject, body, full_body, message_id, document_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(r.id, job.id, 'in', msg.from || msg.fromAddress, msg.to, msg.subject, body, String(msg.text || '').slice(0, 100000), msg.messageId,
        JSON.stringify(docIds), (msg.date && !isNaN(msg.date) ? msg.date : new Date()).toISOString());
    db.prepare('UPDATE part_requests SET dealer_reply_at = ?, dealer_reply_seen = 0 WHERE id = ?').run(new Date().toISOString(), r.id);
    const short = body.length > 700 ? body.slice(0, 700) + '…' : body;
    jobChat(job.id, `📧 ${who} replied about the parts order:\n${short}${docIds.length ? `\n📎 ${docIds.length} attachment${docIds.length > 1 ? 's' : ''} saved to the job's documents` : ''}`, `${jobNumber(job.id)} · ${job.customer_name || ''}`);
    return { part_request_id: r.id, job_id: job.id, attachments: docIds.length };
  }

  let polling = false, lastCheck = null, lastError = null;
  const STATE_KEY = 'dealer_imap_state';
  async function pollOnce() {
    // server-wide mailbox (MAILBOX_* variables): only the platform owner's company uses it
    { const co = require('./tenancy').companyId(); if (co != null && co !== (Number(process.env.PLATFORM_COMPANY_ID) || 1)) return { skipped: true }; }
    if (polling || !MAILBOX.configured() || mode() === 'off') return { skipped: true };
    polling = true;
    try {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(STATE_KEY);
      const state = row ? JSON.parse(row.value) : {};
      const res = await MAILBOX.fetchNew(state);
      let matched = 0;
      for (const m of res.messages) {
        try { if (await takeReply(MIME.parse(m.raw))) matched++; } catch (e) { log.error('[dealer mail] reading a message', e.message); }
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .run(STATE_KEY, JSON.stringify({ uidValidity: res.uidValidity, lastUid: m.uid }));
      }
      if (!res.messages.length) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(STATE_KEY, JSON.stringify({ uidValidity: res.uidValidity, lastUid: res.lastUid }));
      lastCheck = new Date().toISOString(); lastError = null;
      return { checked: res.messages.length, matched };
    } catch (e) {
      lastError = e.message; lastCheck = new Date().toISOString();
      log.error('[dealer mail] check inbox', e.message);
      return { error: e.message };
    } finally { polling = false; }
  }
  function start(everyMs = 2 * 60 * 1000) {
    if (!MAILBOX.configured()) return;
    setTimeout(() => pollOnce(), 20000);
    setInterval(() => pollOnce(), everyMs);
  }

  // ---- routes ----
  route('GET', '/api/dealer-mail/status', STAFF, (req, res) => send(res, 200, {
    configured: MAILBOX.configured(), mailbox: MAILBOX.cfg().user || null, name: MAILBOX.cfg().name, mode: mode(), last_check: lastCheck, last_error: lastError,
    dealers: partsVendors().map(v => ({ id: v.id, name: v.name, makes: v.makes, email: v.email, ready: !!(v.makes && emails(v).length) })),
  }));
  route('POST', '/api/dealer-mail/check', STAFF, async (req, res) => send(res, 200, await pollOnce()));
  route('POST', '/api/dealer-mail/test', STAFF, async (req, res, p, me) => {
    const b = await readBody(req), to = String(b.to || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new HttpError(400, 'Enter an email address to send the test to');
    if (!MAILBOX.configured()) throw new HttpError(400, 'The service@ mailbox isn\'t connected yet (MAILBOX_USER and MAILBOX_PASS in Railway).');
    const { raw } = MIME.build({ from: MAILBOX.fromAddress(), to: [to], subject: 'Test from the Roof Center console',
      text: `This is a test sent by ${me.name} from the Operations Console through ${MAILBOX.cfg().user}. Parts orders to dealers will come from this address.` });
    try { await MAILBOX.smtpSend({ from: MAILBOX.cfg().user, to: [to], raw }); } catch (e) { throw new HttpError(400, e.message); }
    send(res, 200, { ok: true });
  });
  route('GET', '/api/part-requests/:id/emails', STAFF, (req, res, p) => {
    const r = getReq(p.id); if (!r) throw new HttpError(404, 'Order not found');
    if (!r.dealer_reply_seen) db.prepare('UPDATE part_requests SET dealer_reply_seen = 1 WHERE id = ?').run(r.id);
    const list = db.prepare('SELECT * FROM part_request_emails WHERE part_request_id = ? ORDER BY created_at, id').all(r.id).map(e => {
      const ids = JSON.parse(e.document_ids || '[]');
      return { ...e, full_body: undefined, documents: ids.length ? db.prepare(`SELECT id, filename FROM documents WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [] };
    });
    send(res, 200, { emails: list, dealer_note: r.dealer_note });
  });
  route('GET', '/api/part-requests/:id/dealer', STAFF, async (req, res, p) => {
    const r = getReq(p.id); if (!r) throw new HttpError(404, 'Order not found');
    const veh = await vehicleFor(r, getJob(r.job_id)), match = dealerFor(veh.make);
    send(res, 200, { make: veh.make, vehicle: veh.label, vin: veh.vin, vin_ok: veh.vin_ok, suggested: match?.id || null, configured: MAILBOX.configured(),
      dealers: partsVendors().map(v => ({ id: v.id, name: v.name, makes: v.makes, email: v.email, contact: v.contact })) });
  });
  route('POST', '/api/part-requests/:id/send-dealer', STAFF, async (req, res, p, me) => {
    const b = await readBody(req), r = getReq(p.id);
    if (r && b.vin !== undefined) { // the office fixed the VIN in the send box
      const v = VIN.clean(b.vin) || String(b.vin || '').trim().toUpperCase().slice(0, 20);
      if (v && v !== r.vin) { db.prepare('UPDATE part_requests SET vin = ? WHERE id = ?').run(v, r.id); changed(r.id); }
    }
    const out = await sendToDealer(p.id, b.vendor_id, me.name).catch(e => { throw e.status ? e : new HttpError(400, e.message); });
    send(res, 200, { ok: true, vendor: out.vendor.name, to: out.to, order: prOut(getReq(p.id)) });
  });

  return { onNewOrder, sendToDealer, pollOnce, start, mode, _test: { matchOrder, takeReply, dealerFor, vehicleFor, buildEmail, makeKeys } };
};
