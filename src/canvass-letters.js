// Scouting letters: a rep scouting a neighborhood sees a car with hail damage in front of a house, taps the house
// (owner of record comes from public property records), notes the car and the damage, and hits Send. The letter lands in
// the office's "Letters to mail" queue, where the office prints them (one letter per page, address placed for a #10
// window envelope) and marks them mailed. No DMV / plate data is used anywhere: the name is the house's owner of record.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS canvass_letters (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  door_id     INTEGER REFERENCES canvass_doors(id) ON DELETE SET NULL,
  owner_name  TEXT,                       -- owner of record (or blank = "Current Resident")
  address     TEXT NOT NULL,
  city        TEXT,
  st          TEXT,
  zip         TEXT,
  car         TEXT,                       -- what the rep saw, e.g. "White Honda Accord"
  damage      TEXT,                       -- light / good / heavy
  note        TEXT,                       -- note to the office (not printed)
  status      TEXT NOT NULL DEFAULT 'queued',   -- queued → printed → mailed, or canceled
  rep_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rep_name    TEXT,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  printed_at  TEXT, printed_by TEXT,
  mailed_at   TEXT, mailed_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_cletters_status ON canvass_letters(status, id);
CREATE INDEX IF NOT EXISTS idx_cletters_door ON canvass_letters(door_id);
-- Each rep's signature block for the letters they send: title, phone, email and a signature drawn on the phone
CREATE TABLE IF NOT EXISTS canvass_rep_letter (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT,
  phone       TEXT,
  email       TEXT,
  signature   TEXT,                       -- PNG data URL
  updated_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`);

const DAMAGE = { light: 'Light damage', good: 'Good damage', heavy: 'Heavy damage' };
const DAMAGE_STATUS = { light: 'light_damage', good: 'good_damage', heavy: 'heavy_damage' };
const STATUS_LABEL = { queued: 'To print', printed: 'Printed', mailed: 'Mailed', canceled: 'Canceled' };

// The letter: the company's form letter, filled in per letter. Placeholders: {first} (first name(s), "Neighbor" if none),
// {name}, {car}, {address}, {date}, {rep}, {rep_title}, {rep_phone}, {rep_email}, {web}, {phone}, and {signature} (the rep's
// signature drawn on their phone). Formatting: **bold**, *italic*, ***bold italic***, __bold italic underline__, ==highlight==,
// "# Heading" = a bullet heading, "- item" = a bullet. A blank line starts a new paragraph.
// The standard letter for a roofing company. The sender block (name, address, phone, website) is blank here and filled
// from the company's profile (Settings → Company profile) unless the company types its own on the letter page.
const DEFAULT_TEMPLATE = {
  from_name: '',
  from_lines: '',
  phone: '',
  web: '',
  window: 'yes',                          // print the homeowner's address for a #10 window envelope
  body: `Dear {first}

I recently stopped by your home at {address} after the recent storm in your area. Hail and high winds often damage a roof in ways that are hard to see from the ground: bruised or cracked shingles, lost granules, dented vents and flashing, and damaged gutters.

==Left alone, storm damage can turn into leaks, and most insurance policies set a time limit for filing a claim.==

# A Free Roof Inspection
We will inspect your roof, gutters and siding at no cost, take photos of everything we find, and walk you through it. If there's no damage, we'll tell you so.

# We Work With Your Insurance Company
If there is damage, we can meet your insurance adjuster at your home so nothing gets missed, and help you through the claim from start to finish.

# Licensed, Insured and Local
We are a licensed and insured roofing contractor, and our work comes with a written workmanship warranty.

The process is simple:
- A representative __inspects your roof with you__ and documents the damage
- If you file a claim, we __meet your adjuster__ at your home
- Once your claim is approved, we __schedule your new roof__ and keep you updated until the job is done

Please call or text me to set up your free inspection.

Sincerely,

{signature}
**{rep}**
**{rep_title}**
**{rep_phone}**
**{rep_email}**
**{web}**`,
};
const setting = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
// The letter as the company set it up, with the sender block filled from the company profile where it's blank
function template() {
  let t; try { t = { ...DEFAULT_TEMPLATE, ...JSON.parse(setting('scout_letter_template') || '{}') }; } catch { t = { ...DEFAULT_TEMPLATE }; }
  const b = require('./brand').profile();
  if (!String(t.from_name || '').trim()) t.from_name = b.name;
  if (!String(t.from_lines || '').trim()) t.from_lines = b.address.join('\n');
  if (!String(t.phone || '').trim()) t.phone = b.phone;
  if (!String(t.web || '').trim()) t.web = b.website;
  return t;
}

const norm = s => String(s || '').toLowerCase().replace(/[.,#]/g, ' ').replace(/\s+/g, ' ').trim();

function register(deps, { isStaff, STAFF, CANVASS, STATUSES }) {
  const { route, send, readBody, HttpError, str } = deps;

  // A rep sends a letter from the door screen
  route('POST', '/api/canvass/letters', CANVASS, async (req, res, p, me) => {
    const b = await readBody(req);
    const door_id = Number(b.door_id) || null;
    const door = door_id ? db.prepare('SELECT * FROM canvass_doors WHERE id = ?').get(door_id) : null;
    if (door_id && !door) throw new HttpError(404, 'Door not found');
    if (door?.status === 'do_not_knock') throw new HttpError(400, 'This house is marked Do not knock, so no letter');
    if (door?.job_id) throw new HttpError(400, 'This homeowner already signed up');
    const L = {
      owner_name: str(b.owner_name, 120), address: str(b.address, 200), city: str(b.city, 80), st: (str(b.st, 2) || '').toUpperCase() || null, zip: str(b.zip, 10),
      car: str(b.car, 120), damage: DAMAGE[b.damage] ? b.damage : null, note: str(b.note, 1000),
    };
    if (!L.address) throw new HttpError(400, 'Enter the street address');
    if (!L.city || !L.st || !L.zip) throw new HttpError(400, 'Enter the city, state and zip so the letter can be mailed');
    if (!L.car) throw new HttpError(400, 'Describe the car (color, make, model)');
    // one letter per house every 60 days
    const recent = db.prepare(`SELECT id, address, created_at, rep_name, status FROM canvass_letters WHERE status != 'canceled' AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-60 days') AND zip IS ?`).all(L.zip)
      .find(x => norm(x.address) === norm(L.address));
    if (recent && !b.again) throw new HttpError(409, `${recent.rep_name || 'Someone'} already sent a letter to this house on ${new Date(recent.created_at).toLocaleDateString('en-US', { timeZone: process.env.TZ || 'America/Phoenix', month: 'short', day: 'numeric' })} (${STATUS_LABEL[recent.status].toLowerCase()})`);
    const id = Number(db.prepare(`INSERT INTO canvass_letters (door_id, owner_name, address, city, st, zip, car, damage, note, rep_id, rep_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(door_id, L.owner_name, L.address, L.city, L.st, L.zip, L.car, L.damage, L.note, me.id, me.name).lastInsertRowid);
    deps.pushTo(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id), 'letters', { id });
    send(res, 201, { ok: true, id, damage_status: L.damage ? DAMAGE_STATUS[L.damage] : null });
  });

  // Letters on one door (shown on the door screen)
  route('GET', '/api/canvass/doors/:id/letters', CANVASS, (req, res, p) => send(res, 200,
    db.prepare('SELECT id, status, rep_name, car, created_at, mailed_at FROM canvass_letters WHERE door_id = ? ORDER BY id DESC').all(Number(p.id))));

  // ---- each rep's letter signature (Me → My letter signature on the phone) ----
  const myLetter = id => {
    const u = db.prepare('SELECT name, phone, email FROM users WHERE id = ?').get(id) || {};
    const r = db.prepare('SELECT * FROM canvass_rep_letter WHERE user_id = ?').get(id) || {};
    return { name: u.name, title: r.title || '', phone: r.phone || u.phone || '', email: r.email || u.email || '', has_signature: !!r.signature, signature_url: r.signature ? `/api/canvass/letters/signature/${id}?v=${encodeURIComponent(r.updated_at || '')}` : null };
  };
  route('GET', '/api/canvass/letters/me', CANVASS, (req, res, p, me) => send(res, 200, myLetter(me.id)));
  route('PUT', '/api/canvass/letters/me', CANVASS, async (req, res, p, me) => {
    const b = await readBody(req, 2e6);
    const ex = db.prepare('SELECT signature FROM canvass_rep_letter WHERE user_id = ?').get(me.id);
    let sig = ex?.signature || null;
    if (b.signature === '') sig = null;
    else if (b.signature) {
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(b.signature) || b.signature.length > 1.5e6) throw new HttpError(400, 'That signature could not be saved');
      sig = b.signature;
    }
    db.prepare(`INSERT INTO canvass_rep_letter (user_id, title, phone, email, signature, updated_at) VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ON CONFLICT(user_id) DO UPDATE SET title = excluded.title, phone = excluded.phone, email = excluded.email, signature = excluded.signature, updated_at = excluded.updated_at`)
      .run(me.id, str(b.title, 80), str(b.phone, 30), str(b.email, 120), sig);
    send(res, 200, myLetter(me.id));
  });
  route('GET', '/api/canvass/letters/signature/:id', CANVASS, (req, res, p, me) => {
    const id = Number(p.id);
    if (id !== me.id && !isStaff(me)) throw new HttpError(403, 'Not yours');
    const r = db.prepare('SELECT signature FROM canvass_rep_letter WHERE user_id = ?').get(id);
    if (!r?.signature) throw new HttpError(404, 'No signature');
    const buf = Buffer.from(r.signature.split(',')[1], 'base64');
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400' });
    res.end(buf);
  });

  // ---- office ----
  route('GET', '/api/canvass/letters', STAFF, (req, res, p, me, url) => {
    const st = url.searchParams.get('status') || 'queued';
    const where = st === 'all' ? '' : 'WHERE l.status = ?';
    const rows = db.prepare(`SELECT l.*, d.status AS door_status, d.lat, d.lng, u.name AS rep_user_name,
        COALESCE(NULLIF(rl.title, ''), '') AS rep_title, COALESCE(NULLIF(rl.phone, ''), u.phone, '') AS rep_phone, COALESCE(NULLIF(rl.email, ''), u.email, '') AS rep_email,
        CASE WHEN rl.signature IS NOT NULL AND rl.signature != '' THEN 1 ELSE 0 END AS rep_has_sig
      FROM canvass_letters l LEFT JOIN canvass_doors d ON d.id = l.door_id LEFT JOIN users u ON u.id = l.rep_id LEFT JOIN canvass_rep_letter rl ON rl.user_id = l.rep_id
      ${where} ORDER BY l.id DESC LIMIT 1000`).all(...(st === 'all' ? [] : [st]));
    const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS c FROM canvass_letters GROUP BY status').all().map(r => [r.status, r.c]));
    send(res, 200, { rows, counts, template: template(), damage: DAMAGE, statusLabels: STATUS_LABEL });
  });
  route('POST', '/api/canvass/letters/mark', STAFF, async (req, res, p, me) => {
    const b = await readBody(req), ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean);
    if (!ids.length) throw new HttpError(400, 'Pick at least one letter');
    if (!STATUS_LABEL[b.status]) throw new HttpError(400, 'Unknown status');
    const at = new Date().toISOString();
    const upd = {
      printed: db.prepare("UPDATE canvass_letters SET status = 'printed', printed_at = ?, printed_by = ? WHERE id = ? AND status IN ('queued','printed')"),
      mailed: db.prepare("UPDATE canvass_letters SET status = 'mailed', mailed_at = ?, mailed_by = ?, printed_at = COALESCE(printed_at, ?), printed_by = COALESCE(printed_by, ?) WHERE id = ?"),
      canceled: db.prepare("UPDATE canvass_letters SET status = 'canceled' WHERE id = ?"),
      queued: db.prepare("UPDATE canvass_letters SET status = 'queued', mailed_at = NULL, mailed_by = NULL WHERE id = ?"),
    }[b.status];
    let n = 0;
    for (const id of ids) n += Number((b.status === 'printed' ? upd.run(at, me.name, id) : b.status === 'mailed' ? upd.run(at, me.name, at, me.name, id) : upd.run(id)).changes);
    send(res, 200, { ok: true, changed: n });
  });
  route('PUT', '/api/canvass/letters/template', STAFF, async (req, res) => {
    const b = await readBody(req), t = {};
    for (const k of Object.keys(DEFAULT_TEMPLATE)) t[k] = String(b[k] ?? '').slice(0, k === 'body' ? 12000 : 300);
    t.window = b.window === 'no' ? 'no' : 'yes';
    if (!t.body.trim()) throw new HttpError(400, 'The letter needs some text');
    db.prepare("INSERT INTO settings (key, value) VALUES ('scout_letter_template', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(t));
    send(res, 200, { ok: true, template: t });
  });
  route('DELETE', '/api/canvass/letters/template', STAFF, (req, res) => {
    db.prepare("DELETE FROM settings WHERE key = 'scout_letter_template'").run();
    send(res, 200, { ok: true, template: template() });
  });
}

module.exports = { register, DAMAGE, DAMAGE_STATUS, DEFAULT_TEMPLATE };
