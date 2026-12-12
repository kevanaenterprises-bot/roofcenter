// Canvassing — door-to-door sales after a hail storm (like SalesRabbit), built into Roof Center.
//   Managers draw territories on a map and assign them to reps.
//   Reps drop a pin on every door they knock, with a status, notes and damage photos.
//   When a homeowner signs up, the rep fills in the lead form and it becomes a job on the Customers grid,
//   with SALES PERSON set to the rep — so the leaderboard can follow each lead all the way to delivered and paid.
const { db } = require('./db');
const { today, addDays } = require('./logic');
const FORM = require('./signup-form');

// The SalesRabbit pin set the sales team already knows (same names, icons, colors and abbreviations), plus Appointment
// and Do not knock. Existing doors keep their keys: interested = HOT LEAD, come_back = FOLLOW UP, not_home = NO ANSWER, signed = Customer.
//   knock = counts as a door knocked · scout = spotted from the road (counts as scouted, not knocked) · talk = someone answered
//   lead = a lead · followup = asks for a come-back date and shows under Follow-ups · dead = don't come back · group = where it sits on the door screen
const STATUSES = {
  signed:         { label: 'Customer',                 abbr: 'CX',   icon: '$', color: '#13b513', talk: true, lead: true, group: 'talk',  desc: 'Signed up. Set automatically when you use 📝 Sign them up.' },
  interested:     { label: 'Hot lead',                 abbr: 'HL',   icon: '☻', color: '#e00000', talk: true, lead: true, followup: true, group: 'talk', desc: 'Has damage and wants it fixed. Get them signed up, or set a come-back time.' },
  hot_lead_multi: { label: 'Hot lead multi',           abbr: 'HLM',  icon: '☻', color: '#ff1f8e', talk: true, lead: true, followup: true, group: 'talk', desc: 'Hot lead with more than one property, or a neighbor who wants an inspection too.' },
  appointment:    { label: 'Appointment',              abbr: 'APT',  icon: '★', color: '#8e24aa', talk: true, lead: true, followup: true, group: 'talk', desc: 'Set a day and time to meet them.' },
  come_back:      { label: 'Follow up',                abbr: 'FU',   icon: '↻', color: '#8fd400', talk: true, followup: true, group: 'talk', desc: 'Talked to them, not decided yet. Come back on the date you set.' },
  multi_fu:       { label: 'Multiple FUs',             abbr: 'MF',   icon: '↻', color: '#f2c200', talk: true, followup: true, group: 'talk', desc: "Followed up more than once and they still haven't decided." },
  not_home:       { label: 'No answer',                abbr: 'NA',   icon: '?', color: '#ff9800', knock: true, group: 'knock', desc: 'Knocked, nobody came to the door.' },
  knocked_multi:  { label: 'Knocked multiple',         abbr: 'KMF',  icon: '✓', color: '#f2c200', knock: true, followup: true, group: 'knock', desc: 'Knocked several times with no answer. Try a different time of day.' },
  scouted:        { label: 'Scouted',                  abbr: 'SCO',  icon: '✓', color: '#1034ff', scout: true, group: 'scout', desc: 'Spotted from the street, not knocked yet. Counts as scouted, not as a door knocked.' },
  light_damage:   { label: 'Light damage',             abbr: 'L',    icon: '!', color: '#f2c200', scout: true, group: 'scout', desc: 'Some storm damage seen from the street (a few shingles, dented gutters). Knock later.' },
  good_damage:    { label: 'Good damage',              abbr: 'G',    icon: '!', color: '#5cc700', scout: true, group: 'scout', desc: 'Clear storm damage seen from the street (missing shingles, dented vents and gutters). Worth knocking.' },
  heavy_damage:   { label: 'Heavy damage',             abbr: 'H',    icon: '!', color: '#e00000', scout: true, group: 'scout', desc: 'Heavy damage seen from the street (tarps, shingles off, siding hit). Knock first.' },
  not_interested: { label: 'Not interested',           abbr: 'NI',   icon: '✕', color: '#8a8a8a', talk: true, dead: true, group: 'dead', desc: "Talked to them, they don't want an inspection." },
  spent:          { label: 'Spent',                    abbr: 'SP',   icon: '✕', color: '#8a8a8a', talk: true, dead: true, group: 'dead', desc: 'Already took the insurance money and spent it.' },
  too_old:        { label: 'Roof too new',             abbr: 'TN',   icon: '✕', color: '#8a8a8a', talk: true, dead: true, group: 'dead', desc: 'The roof was replaced recently and has no storm damage.' },
  no_coverage:    { label: 'No coverage',              abbr: 'NC',   icon: '✕', color: '#444444', talk: true, dead: true, group: 'dead', desc: 'Their policy won’t cover it (no wind/hail coverage, or the claim was denied).' },
  no_damage:      { label: 'No damage',                abbr: 'ND',   icon: '!', color: '#8a8a8a', talk: true, dead: true, group: 'dead', desc: 'Inspected the roof, no storm damage.' },
  repaired:       { label: 'Repaired',                 abbr: 'Rep',  icon: '✕', color: '#111111', talk: true, dead: true, group: 'dead', desc: 'Another roofer already did it.' },
  do_not_knock:   { label: 'Do not knock',             abbr: 'DNK',  icon: '⛔', color: '#222222', dead: true, group: 'dead', desc: 'No soliciting, or they asked us not to come back. Nobody knocks here.' },
};
const STATUS_GROUPS = { talk: 'Talked to them', knock: 'Nobody answered', scout: 'From the street (not knocked)', dead: 'Not a sale' };
const DELIVERED = ['COMPLETE', 'DELIVERED', 'INVOICE NEEDED / DELIVERED'];
const { splitStatuses } = require('./grid');
const isDelivered = j => [...splitStatuses(j.task_status), ...splitStatuses(j.task_status_2)].some(s => DELIVERED.includes(s)) || !!j.gone;

// ---------- tables ----------
db.exec(`
CREATE TABLE IF NOT EXISTS canvass_territories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '#4d60a5',
  polygon     TEXT NOT NULL,              -- JSON [[lat, lng], ...]
  rep_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- empty = open to every rep
  storm_date  TEXT,
  notes       TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_by  TEXT,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE IF NOT EXISTS canvass_doors (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  lat             REAL NOT NULL,
  lng             REAL NOT NULL,
  address         TEXT,
  city            TEXT,
  st              TEXT,
  zip             TEXT,
  status          TEXT NOT NULL,
  homeowner_name  TEXT,
  homeowner_phone TEXT,
  homeowner_email TEXT,
  follow_up_date  TEXT,                   -- come back / appointment day (YYYY-MM-DD)
  follow_up_time  TEXT,                   -- HH:MM
  notes           TEXT,
  rep_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- who knocked it last
  rep_name        TEXT,
  first_rep_id    INTEGER,
  territory_id    INTEGER REFERENCES canvass_territories(id) ON DELETE SET NULL,
  job_id          INTEGER REFERENCES jobs(id) ON DELETE SET NULL,   -- the job created when they signed up
  signed_at       TEXT,
  signed_day      TEXT,
  knocks          INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_cdoors_loc ON canvass_doors(lat, lng);
CREATE INDEX IF NOT EXISTS idx_cdoors_rep ON canvass_doors(rep_id);
CREATE INDEX IF NOT EXISTS idx_cdoors_job ON canvass_doors(job_id);
-- Every knock: one row each time a rep saves a status on a door
CREATE TABLE IF NOT EXISTS canvass_visits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  door_id     INTEGER NOT NULL REFERENCES canvass_doors(id) ON DELETE CASCADE,
  rep_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rep_name    TEXT,
  status      TEXT NOT NULL,
  note        TEXT,
  lat         REAL,
  lng         REAL,
  day         TEXT NOT NULL,              -- local date, for daily counts
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_cvisits_door ON canvass_visits(door_id, id);
CREATE INDEX IF NOT EXISTS idx_cvisits_rep ON canvass_visits(rep_id, day);
CREATE TABLE IF NOT EXISTS canvass_photos (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  door_id      INTEGER NOT NULL REFERENCES canvass_doors(id) ON DELETE CASCADE,
  storage_key  TEXT NOT NULL,
  uploaded_by  TEXT,
  created_at   TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_cphotos_door ON canvass_photos(door_id);
-- Notes kept on a house (any house on the map, knocked or not) to read the next time someone taps it
CREATE TABLE IF NOT EXISTS canvass_house_notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  parcel      TEXT,                       -- parcel # from the owner-of-record lookup, when there is one
  address     TEXT,
  door_id     INTEGER REFERENCES canvass_doors(id) ON DELETE SET NULL,
  note        TEXT NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name   TEXT,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_chnotes_loc ON canvass_house_notes(lat, lng);
CREATE INDEX IF NOT EXISTS idx_chnotes_door ON canvass_house_notes(door_id);
CREATE INDEX IF NOT EXISTS idx_chnotes_parcel ON canvass_house_notes(parcel);
`);

// VIN scanned at the door (before or after sign-up) and the car it decodes to
{
  const have = db.prepare('PRAGMA table_info(canvass_doors)').all().map(c => c.name);
  if (!have.includes('vin')) db.exec('ALTER TABLE canvass_doors ADD COLUMN vin TEXT');
  if (!have.includes('vehicle')) db.exec('ALTER TABLE canvass_doors ADD COLUMN vehicle TEXT');
  if (!have.includes('signup_form')) db.exec('ALTER TABLE canvass_doors ADD COLUMN signup_form TEXT'); // JSON of the signed sign-up form
  if (!have.includes('signup_doc_id')) db.exec('ALTER TABLE canvass_doors ADD COLUMN signup_doc_id INTEGER');
}

// ---------- geometry ----------
function inPolygon(lat, lng, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function territoryFor(lat, lng) {
  for (const t of db.prepare('SELECT id, polygon FROM canvass_territories WHERE active = 1 ORDER BY id DESC').all()) {
    try { if (inPolygon(lat, lng, JSON.parse(t.polygon))) return t.id; } catch {}
  }
  return null;
}
const metersBetween = (a, b, c, d) => {
  const R = 6371000, toR = x => (x * Math.PI) / 180;
  const dLat = toR(c - a), dLng = toR(d - b);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a)) * Math.cos(toR(c)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const normAddr = s => String(s || '').toLowerCase().replace(/[.,#]/g, ' ').replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave').replace(/\bdrive\b/g, 'dr')
  .replace(/\broad\b/g, 'rd').replace(/\blane\b/g, 'ln').replace(/\bcourt\b/g, 'ct').replace(/\bboulevard\b/g, 'blvd').replace(/\s+/g, ' ').trim();
const digits = s => String(s || '').replace(/\D/g, '').slice(-10);

// ---------- reverse geocoding (OpenStreetMap Nominatim: max 1 request a second, cached) ----------
const geoCache = new Map();
let geoChain = Promise.resolve();
function reverseGeocode(lat, lng) {
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (geoCache.has(key)) return Promise.resolve(geoCache.get(key));
  const job = geoChain.then(async () => {
    if (geoCache.has(key)) return geoCache.get(key);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`;
    const out = {};
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 6000);
      const r = await fetch(url, { headers: { 'User-Agent': process.env.GEOCODER_USER_AGENT || 'RoofCenter-Canvassing/1.0', 'Accept-Language': 'en' }, signal: ctrl.signal });
      clearTimeout(t);
      if (r.ok) {
        const a = (await r.json()).address || {};
        out.address = [a.house_number, a.road].filter(Boolean).join(' ') || null;
        out.city = a.city || a.town || a.village || a.suburb || a.hamlet || null;
        out.st = STATE_CODES[a.state] || (a['ISO3166-2-lvl4'] || '').replace(/^US-/, '') || null;
        out.zip = (a.postcode || '').slice(0, 5) || null;
      }
    } catch {}
    if (geoCache.size > 5000) geoCache.clear();
    geoCache.set(key, out);
    await new Promise(r => setTimeout(r, 1100));
    return out;
  });
  geoChain = job.catch(() => {});
  return job;
}
const STATE_CODES = { Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', Florida: 'FL', Georgia: 'GA',
  Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA',
  Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM',
  'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC',
  'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY', 'District of Columbia': 'DC' };

// ---------- scoring ----------
// One row per rep for a stretch of time. range is { day: [fromDay, toDay] } (local dates, inclusive)
// or { ts: [fromIso, toIso] } (exact times, for competitions). onlyIds limits it to those reps.
//   knocks = different doors knocked (the same door twice counts once), scouts = different doors scouted,
//   talks = times someone answered, leads = different doors that became interested / appointment / signed.
// `at` keeps when each number last went up, to break ties (whoever got there first).
function tally(range, onlyIds = null) {
  const byDay = !!range.day, [from, to] = byDay ? range.day : range.ts;
  const vcol = byDay ? 'v.day' : 'v.created_at', scol = byDay ? 'd.signed_day' : 'd.signed_at';
  const only = onlyIds ? new Set(onlyIds.map(Number)) : null;
  const reps = new Map();
  const get = (id, name) => {
    const k = id ?? 'gone:' + name; // deleted logins stay on the board under their name
    if (!reps.has(k)) reps.set(k, { rep_id: id, name: name || 'Deleted user', knocks: 0, scouts: 0, visits: 0, talks: 0, leads: 0, signed: 0, in_repair: 0, delivered: 0, paid: 0, estimate: 0,
      at: {}, _k: new Set(), _s: new Set(), _l: new Set() });
    return reps.get(k);
  };
  const want = id => !only || only.has(Number(id));
  if (only) { for (const u of db.prepare(`SELECT id, name FROM users WHERE id IN (${[...only].map(() => '?').join(',') || 'NULL'})`).all(...only)) get(u.id, u.name); }
  else for (const u of db.prepare("SELECT id, name FROM users WHERE active = 1 AND role = 'rep'").all()) get(u.id, u.name);
  const visits = db.prepare(`SELECT v.rep_id, COALESCE(u.name, v.rep_name) AS name, v.status, v.door_id, v.created_at FROM canvass_visits v LEFT JOIN users u ON u.id = v.rep_id
    WHERE ${vcol} >= ? AND ${vcol} <= ? ORDER BY v.id`).all(from, to);
  for (const v of visits) {
    if (!want(v.rep_id)) continue;
    const r = get(v.rep_id, v.name), s = STATUSES[v.status] || {};
    r.visits++;
    if (s.scout) { if (!r._s.has(v.door_id)) { r._s.add(v.door_id); r.scouts++; r.at.scouts = v.created_at; } continue; }
    if (!r._k.has(v.door_id)) { r._k.add(v.door_id); r.knocks++; r.at.knocks = v.created_at; }
    if (s.talk) { r.talks++; r.at.talks = v.created_at; }
    if (s.lead && !r._l.has(v.door_id)) { r._l.add(v.door_id); r.leads++; r.at.leads = v.created_at; }
  }
  const signed = db.prepare(`SELECT d.job_id, d.signed_at, j.created_by AS rep_id, COALESCE(u.name, j.salesperson) AS name, j.task_status, j.task_status_2, j.gone, j.checks_received, j.estimate_total
    FROM canvass_doors d JOIN jobs j ON j.id = d.job_id LEFT JOIN users u ON u.id = j.created_by WHERE ${scol} >= ? AND ${scol} <= ? ORDER BY d.signed_at`).all(from, to);
  for (const s of signed) {
    if (!want(s.rep_id)) continue;
    const r = get(s.rep_id, s.name);
    r.signed++; r.at.signed = s.signed_at; // the knock itself was counted above, from the 'signed' visit
    const delivered = isDelivered(s);
    if (delivered) r.delivered++; else r.in_repair++;
    if (s.checks_received) r.paid++;
    r.estimate += Number(String(s.estimate_total || '').replace(/[$,]/g, '')) || 0;
  }
  return [...reps.values()].map(({ _k, _s, _l, ...r }) => ({ ...r, close_rate: r.talks ? Math.round((r.signed / r.talks) * 100) : 0 }))
    .sort((a, b) => b.signed - a.signed || b.leads - a.leads || b.knocks - a.knocks || b.scouts - a.scouts || a.name.localeCompare(b.name));
}
const NUMS = ['knocks', 'scouts', 'visits', 'talks', 'leads', 'signed', 'in_repair', 'delivered', 'paid', 'estimate'];
const sumRows = rows => Object.fromEntries(NUMS.map(k => [k, rows.reduce((a, r) => a + (r[k] || 0), 0)]));

// ---------- routes ----------
function register(deps) {
  const { route, send, readBody, readRaw, HttpError, storage, str, email, date, time, cleanJob, nextJobNo, pushGrid, autoSheetNo, pushTo, jobNumber, vinChanged } = deps;
  const STAFF = ['admin', 'office'], CANVASS = ['admin', 'office', 'rep'];
  const isStaff = me => STAFF.includes(me.role);

  const audience = () => db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office','rep')").all().map(u => u.id);
  const status = x => { if (!STATUSES[x]) throw new HttpError(400, 'Pick a status for this door'); return x; };
  const latlng = (lat, lng) => {
    const a = Number(lat), b = Number(lng);
    if (!isFinite(a) || !isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) throw new HttpError(400, 'That location is not valid');
    return [a, b];
  };

  const DOOR_SELECT = `SELECT d.*, t.name AS territory_name, j.job_no, j.task_status, j.task_status_2, j.payment_status, j.checks_received, j.gone, j.estimate_total,
      j.created_by AS job_rep_id, COALESCE(ju.name, j.salesperson) AS job_rep_name
    FROM canvass_doors d LEFT JOIN canvass_territories t ON t.id = d.territory_id LEFT JOIN jobs j ON j.id = d.job_id LEFT JOIN users ju ON ju.id = j.created_by`;
  // Reps only see the job details (job #, status, estimate, payment) of the customers they signed up themselves
  const JOB_PRIVATE = ['job_no', 'task_status', 'task_status_2', 'payment_status', 'checks_received', 'gone', 'estimate_total', 'homeowner_phone', 'homeowner_email'];
  const forViewer = (d, me) => {
    if (!d || !me || isStaff(me) || !d.job_id || d.job_rep_id === me.id) return d;
    const out = { ...d, other_rep_signup: true };
    for (const k of JOB_PRIVATE) out[k] = null;
    return out;
  };
  const pin = d => ({ id: d.id, lat: d.lat, lng: d.lng, status: d.status, address: d.address, rep_id: d.rep_id, rep_name: d.rep_name, updated_at: d.updated_at,
    follow_up_date: d.follow_up_date, job_id: d.job_id, homeowner_name: d.homeowner_name, knocks: d.knocks });
  function doorFull(id) {
    const d = db.prepare(DOOR_SELECT + ' WHERE d.id = ?').get(id);
    if (!d) throw new HttpError(404, 'Door not found');
    d.visits = db.prepare('SELECT id, rep_name, status, note, created_at FROM canvass_visits WHERE door_id = ? ORDER BY id DESC LIMIT 50').all(id);
    d.photos = db.prepare('SELECT id, uploaded_by, created_at FROM canvass_photos WHERE door_id = ? ORDER BY id').all(id).map(p => ({ ...p, url: `/api/canvass/photos/${p.id}` }));
    return d;
  }
  const dataUrlPng = s => {
    const m = String(s || '').match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return null;
    const buf = Buffer.from(m[1], 'base64');
    return buf.length > 200 && buf.length < 2e6 ? buf : null;
  };
  const announce = id => { const d = db.prepare('SELECT * FROM canvass_doors WHERE id = ?').get(id); pushTo(audience(), 'canvass', d ? pin(d) : { id, deleted: true }); };

  const doorFields = b => ({
    address: str(b.address, 200), city: str(b.city, 80), st: str(b.st, 2)?.toUpperCase() ?? null, zip: str(b.zip, 10),
    homeowner_name: str(b.homeowner_name, 120), homeowner_phone: str(b.homeowner_phone, 30), homeowner_email: email(b.homeowner_email),
    follow_up_date: date(b.follow_up_date), follow_up_time: time(b.follow_up_time), notes: str(b.notes, 4000),
    vin: (str(b.vin, 40) || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 17) || null, vehicle: str(b.vehicle, 120),
  });
  // A VIN scanned at a door that already signed up goes onto the job too, if the job doesn't have one yet
  function vinToJob(doorId) {
    const d = db.prepare('SELECT job_id, vin FROM canvass_doors WHERE id = ?').get(doorId);
    if (!d?.job_id || !d.vin) return;
    const j = db.prepare('SELECT cust_vin FROM jobs WHERE id = ?').get(d.job_id);
    if (!j || j.cust_vin) return;
    db.prepare('UPDATE jobs SET cust_vin = ? WHERE id = ?').run(d.vin, d.job_id);
    db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(d.job_id, 'cust_vin', d.vin, 'Scanned at the door');
    vinChanged(d.job_id, {}); pushGrid(d.job_id);
  }
  function addVisit(doorId, me, st, note, lat, lng) {
    db.prepare('INSERT INTO canvass_visits (door_id, rep_id, rep_name, status, note, lat, lng, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(doorId, me.id, me.name, st, note, lat ?? null, lng ?? null, today());
    db.prepare("UPDATE canvass_doors SET status = ?, rep_id = ?, rep_name = ?, knocks = knocks + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .run(st, me.id, me.name, doorId);
  }

  // Everything the canvassing screens need to start
  route('GET', '/api/canvass/config', CANVASS, (req, res, p, me) => send(res, 200, {
    me: { id: me.id, name: me.name, role: me.role }, today: today(), statuses: STATUSES, statusGroups: STATUS_GROUPS,
    hail: !!String(process.env.HAIL_URL || '').trim(), // hail swath overlay (src/hail.js)
    radar: true, // storm replay: past radar frame by frame (src/radar.js)
    tiles: { street: process.env.MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', streetAttribution: process.env.MAP_TILE_ATTRIBUTION || '&copy; OpenStreetMap contributors',
      satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', satelliteAttribution: 'Imagery &copy; Esri' },
    insurers: db.prepare("SELECT name FROM vendors WHERE active = 1 AND type = 'insurance' ORDER BY name COLLATE NOCASE").all().map(r => r.name),
    deductibles: db.prepare("SELECT value FROM lists WHERE list_key = 'deductible' ORDER BY sort, id").all().map(r => r.value),
    reps: db.prepare("SELECT id, name, role FROM users WHERE active = 1 AND role IN ('rep','admin','office') ORDER BY role = 'rep' DESC, name COLLATE NOCASE").all(),
    form: { damageRows: FORM.DAMAGE_ROWS, authText: FORM.authText(), dtp: FORM.dtp(), company: FORM.company(),
      // the company's roofing lists (Settings → Lists) for the sign-up form
      roofLists: Object.fromEntries(['job_type', 'roof_type', 'roof_layers', 'roof_pitch', 'stories', 'gutters'].map(k => [k, db.prepare('SELECT value FROM lists WHERE list_key = ? ORDER BY sort, id').all(k).map(r => r.value)])) },
  }));

  // ---- territories ----
  const terrOut = t => ({ ...t, polygon: JSON.parse(t.polygon), active: !!t.active,
    doors: db.prepare('SELECT COUNT(*) AS c FROM canvass_doors WHERE territory_id = ?').get(t.id).c });
  route('GET', '/api/canvass/territories', CANVASS, (req, res) => send(res, 200,
    db.prepare('SELECT t.*, u.name AS rep_name FROM canvass_territories t LEFT JOIN users u ON u.id = t.rep_id WHERE t.active = 1 ORDER BY t.id DESC').all().map(terrOut)));
  function cleanTerritory(b, existing = {}) {
    const t = {
      name: b.name !== undefined ? str(b.name, 80) : existing.name, color: /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : (existing.color || '#4d60a5'),
      rep_id: b.rep_id !== undefined ? (b.rep_id ? Number(b.rep_id) : null) : (existing.rep_id ?? null),
      storm_date: b.storm_date !== undefined ? date(b.storm_date) : (existing.storm_date ?? null), notes: b.notes !== undefined ? str(b.notes, 2000) : (existing.notes ?? null),
      polygon: existing.polygon,
    };
    if (b.polygon !== undefined) {
      if (!Array.isArray(b.polygon) || b.polygon.length < 3 || b.polygon.length > 500) throw new HttpError(400, 'Draw at least 3 corners for the territory');
      t.polygon = JSON.stringify(b.polygon.map(([a, c]) => latlng(a, c)));
    }
    if (!t.name) throw new HttpError(400, 'Give the territory a name');
    if (!t.polygon) throw new HttpError(400, 'Draw the territory on the map');
    if (t.rep_id && !db.prepare("SELECT 1 FROM users WHERE id = ? AND active = 1").get(t.rep_id)) throw new HttpError(400, 'Unknown rep');
    return t;
  }
  // Doors inside a new or redrawn territory get tagged with it
  function retag(tid) {
    const t = db.prepare('SELECT * FROM canvass_territories WHERE id = ?').get(tid); if (!t) return;
    const poly = JSON.parse(t.polygon);
    const lats = poly.map(p => p[0]), lngs = poly.map(p => p[1]);
    db.prepare('UPDATE canvass_doors SET territory_id = NULL WHERE territory_id = ?').run(tid);
    const up = db.prepare('UPDATE canvass_doors SET territory_id = ? WHERE id = ?');
    for (const d of db.prepare('SELECT id, lat, lng FROM canvass_doors WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?').all(Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)))
      if (inPolygon(d.lat, d.lng, poly)) up.run(tid, d.id);
  }
  const notifyRep = (repId, t, me) => { if (repId && repId !== me.id) deps.push.notify([repId], { title: 'New territory assigned', body: t.name, url: '/canvass', tag: 'terr-' + t.id }).catch(() => {}); };
  route('POST', '/api/canvass/territories', STAFF, async (req, res, p, me) => {
    const t = cleanTerritory(await readBody(req));
    const id = Number(db.prepare('INSERT INTO canvass_territories (name, color, polygon, rep_id, storm_date, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(t.name, t.color, t.polygon, t.rep_id, t.storm_date, t.notes, me.name).lastInsertRowid);
    retag(id); notifyRep(t.rep_id, { ...t, id }, me);
    pushTo(audience(), 'territories', {});
    send(res, 201, { id });
  });
  route('PUT', '/api/canvass/territories/:id', STAFF, async (req, res, p, me) => {
    const ex = db.prepare('SELECT * FROM canvass_territories WHERE id = ?').get(Number(p.id));
    if (!ex) throw new HttpError(404, 'Territory not found');
    const b = await readBody(req), t = cleanTerritory(b, ex);
    db.prepare('UPDATE canvass_territories SET name = ?, color = ?, polygon = ?, rep_id = ?, storm_date = ?, notes = ? WHERE id = ?')
      .run(t.name, t.color, t.polygon, t.rep_id, t.storm_date, t.notes, ex.id);
    if (b.polygon !== undefined) retag(ex.id);
    if (t.rep_id !== ex.rep_id) notifyRep(t.rep_id, { ...t, id: ex.id }, me);
    pushTo(audience(), 'territories', {});
    send(res, 200, { ok: true });
  });
  route('DELETE', '/api/canvass/territories/:id', STAFF, (req, res, p) => {
    db.prepare('UPDATE canvass_territories SET active = 0 WHERE id = ?').run(Number(p.id));
    const up = db.prepare('UPDATE canvass_doors SET territory_id = ? WHERE id = ?');
    for (const d of db.prepare('SELECT id, lat, lng FROM canvass_doors WHERE territory_id = ?').all(Number(p.id))) up.run(territoryFor(d.lat, d.lng), d.id);
    pushTo(audience(), 'territories', {});
    send(res, 200, { ok: true });
  });

  // ---- doors ----
  // Pins inside the part of the map on screen. Managers can filter by rep, status and how recent.
  route('GET', '/api/canvass/doors', CANVASS, (req, res, p, me, url) => {
    const q = url.searchParams, where = [], args = [];
    const bbox = (q.get('bbox') || '').split(',').map(Number);
    if (bbox.length === 4 && bbox.every(isFinite)) { where.push('d.lat BETWEEN ? AND ? AND d.lng BETWEEN ? AND ?'); args.push(bbox[0], bbox[2], bbox[1], bbox[3]); }
    if (q.get('rep')) { where.push('d.rep_id = ?'); args.push(Number(q.get('rep'))); }
    if (q.get('status')) { const s = q.get('status').split(',').filter(x => STATUSES[x]); if (s.length) { where.push(`d.status IN (${s.map(() => '?').join(',')})`); args.push(...s); } }
    if (q.get('since')) { where.push('d.updated_at >= ?'); args.push(date(q.get('since'))); }
    const rows = db.prepare(`SELECT * FROM canvass_doors d ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY d.updated_at DESC LIMIT 4000`).all(...args);
    send(res, 200, rows.map(pin));
  });
  route('GET', '/api/canvass/doors/:id', CANVASS, (req, res, p, me) => send(res, 200, forViewer(doorFull(Number(p.id)), me)));
  route('GET', '/api/canvass/geocode', CANVASS, async (req, res, p, me, url) => {
    const [lat, lng] = latlng(url.searchParams.get('lat'), url.searchParams.get('lng'));
    send(res, 200, await reverseGeocode(lat, lng));
  });
  // Owner of record for the house at a point (public appraisal / assessor records: Texas statewide + Maricopa County, AZ)
  route('GET', '/api/canvass/owner', CANVASS, async (req, res, p, me, url) => {
    const [lat, lng] = latlng(url.searchParams.get('lat'), url.searchParams.get('lng'));
    send(res, 200, await require('./canvass-owner').lookupOwner(lat, lng));
  });
  // New door. If the same house already has a pin (same address, or within ~12 m), that door is updated instead of making a duplicate.
  route('POST', '/api/canvass/doors', CANVASS, async (req, res, p, me) => {
    const b = await readBody(req);
    const [lat, lng] = latlng(b.lat, b.lng), st = status(b.status), f = doorFields(b);
    let existing = null;
    const near = db.prepare('SELECT * FROM canvass_doors WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?').all(lat - 0.0005, lat + 0.0005, lng - 0.0006, lng + 0.0006);
    if (f.address) existing = near.find(d => d.address && normAddr(d.address) === normAddr(f.address));
    if (!existing && !b.new_door) existing = near.filter(d => metersBetween(lat, lng, d.lat, d.lng) < 12).sort((x, y) => metersBetween(lat, lng, x.lat, x.lng) - metersBetween(lat, lng, y.lat, y.lng))[0];
    if (st === 'signed' && !existing?.job_id) throw new HttpError(400, 'Use “Sign them up” to fill in the lead form');
    let id;
    if (existing) {
      id = existing.id;
      const keep = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, ['address', 'city', 'st', 'zip'].includes(k) ? (existing[k] ?? v) : (v ?? existing[k])]));
      db.prepare(`UPDATE canvass_doors SET ${Object.keys(keep).map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(keep), id);
    } else {
      id = Number(db.prepare(`INSERT INTO canvass_doors (lat, lng, status, rep_id, rep_name, first_rep_id, territory_id, ${Object.keys(f).join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ?, ${Object.keys(f).map(() => '?').join(', ')})`)
        .run(lat, lng, st, me.id, me.name, me.id, territoryFor(lat, lng), ...Object.values(f)).lastInsertRowid);
    }
    addVisit(id, me, st, str(b.note, 1000), lat, lng);
    announce(id);
    send(res, existing ? 200 : 201, { ...forViewer(doorFull(id), me), merged: !!existing });
  });
  route('PUT', '/api/canvass/doors/:id', CANVASS, async (req, res, p, me) => {
    const id = Number(p.id), ex = db.prepare('SELECT * FROM canvass_doors WHERE id = ?').get(id);
    if (!ex) throw new HttpError(404, 'Door not found');
    const b = await readBody(req), f = doorFields({ ...ex, ...b });
    db.prepare(`UPDATE canvass_doors SET ${Object.keys(f).map(k => k + ' = ?').join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(...Object.values(f), id);
    if (b.lat !== undefined && b.lng !== undefined && isStaff(me)) {
      const [lat, lng] = latlng(b.lat, b.lng);
      db.prepare('UPDATE canvass_doors SET lat = ?, lng = ?, territory_id = ? WHERE id = ?').run(lat, lng, territoryFor(lat, lng), id);
    }
    if (b.status) {
      const st = status(b.status);
      if (st === 'signed' && !ex.job_id) throw new HttpError(400, 'Use “Sign them up” to fill in the lead form');
      if (ex.job_id && st !== 'signed' && !isStaff(me)) throw new HttpError(400, 'This homeowner already signed up — ask the office to change it');
      addVisit(id, me, st, str(b.note, 1000), b.my_lat ?? null, b.my_lng ?? null);
    }
    if (b.vin !== undefined) vinToJob(id);
    announce(id);
    send(res, 200, forViewer(doorFull(id), me));
  });
  route('DELETE', '/api/canvass/doors/:id', STAFF, async (req, res, p) => {
    const id = Number(p.id);
    for (const ph of db.prepare('SELECT storage_key FROM canvass_photos WHERE door_id = ?').all(id)) await storage.remove(ph.storage_key).catch(() => {});
    db.prepare('DELETE FROM canvass_doors WHERE id = ?').run(id);
    announce(id);
    send(res, 200, { ok: true });
  });

  // ---- house notes: kept on the house, not on a knock, so they're there the next time anyone taps it ----
  // Same house = same pin, same parcel, same street address nearby, or within ~15 m.
  function houseNotes({ lat, lng, parcel, door_id, address }) {
    const near = db.prepare('SELECT * FROM canvass_house_notes WHERE (lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?) OR (door_id IS NOT NULL AND door_id = ?) OR (parcel IS NOT NULL AND parcel = ?) ORDER BY id DESC LIMIT 200')
      .all(lat - 0.002, lat + 0.002, lng - 0.0025, lng + 0.0025, door_id ?? -1, parcel || '\u0000');
    const a = address ? normAddr(address) : '';
    return near.filter(n => (door_id && n.door_id === door_id) || (parcel && n.parcel === parcel) || (a && n.address && normAddr(n.address) === a) || metersBetween(lat, lng, n.lat, n.lng) < 15)
      .map(({ id, note, user_id, user_name, created_at }) => ({ id, note, user_id, user_name, created_at }));
  }
  const nearestDoor = (lat, lng) => db.prepare('SELECT id, lat, lng FROM canvass_doors WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?').all(lat - 0.0003, lat + 0.0003, lng - 0.0004, lng + 0.0004)
    .map(d => ({ id: d.id, m: metersBetween(lat, lng, d.lat, d.lng) })).filter(d => d.m < 12).sort((x, y) => x.m - y.m)[0]?.id ?? null;
  const notePlace = q => {
    const [lat, lng] = latlng(q.lat, q.lng);
    return { lat, lng, parcel: str(q.parcel, 60), address: str(q.address, 200), door_id: Number(q.door_id) || null };
  };
  route('GET', '/api/canvass/house-notes', CANVASS, (req, res, p, me, url) => {
    const q = Object.fromEntries(url.searchParams);
    // bbox = every house on screen that has notes (the 📝 marks on the office map)
    const bbox = (q.bbox || '').split(',').map(Number);
    if (bbox.length === 4 && bbox.every(isFinite)) {
      return send(res, 200, db.prepare('SELECT lat, lng, address, COUNT(*) AS count, MAX(created_at) AS last_at FROM canvass_house_notes WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? GROUP BY ROUND(lat, 4), ROUND(lng, 4) LIMIT 3000')
        .all(bbox[0], bbox[2], bbox[1], bbox[3]));
    }
    send(res, 200, houseNotes(notePlace(q)));
  });
  route('POST', '/api/canvass/house-notes', CANVASS, async (req, res, p, me) => {
    const b = await readBody(req), place = notePlace(b), note = str(b.note, 2000);
    if (!note) throw new HttpError(400, 'Type a note first');
    if (place.door_id && !db.prepare('SELECT 1 FROM canvass_doors WHERE id = ?').get(place.door_id)) place.door_id = null;
    if (!place.door_id) place.door_id = nearestDoor(place.lat, place.lng);
    db.prepare('INSERT INTO canvass_house_notes (lat, lng, parcel, address, door_id, note, user_id, user_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(place.lat, place.lng, place.parcel, place.address, place.door_id, note, me.id, me.name);
    send(res, 201, houseNotes(place));
  });
  route('DELETE', '/api/canvass/house-notes/:id', CANVASS, (req, res, p, me) => {
    const n = db.prepare('SELECT user_id FROM canvass_house_notes WHERE id = ?').get(Number(p.id));
    if (!n) throw new HttpError(404, 'Note not found');
    if (n.user_id !== me.id && !isStaff(me)) throw new HttpError(403, 'Only the person who wrote it (or the office) can delete a note');
    db.prepare('DELETE FROM canvass_house_notes WHERE id = ?').run(Number(p.id));
    send(res, 200, { ok: true });
  });

  // ---- damage photos ----
  route('POST', '/api/canvass/doors/:id/photos', CANVASS, async (req, res, p, me) => {
    const id = Number(p.id);
    if (!db.prepare('SELECT 1 FROM canvass_doors WHERE id = ?').get(id)) throw new HttpError(404, 'Door not found');
    const buf = await readRaw(req, 12e6);
    if (buf.length < 100) throw new HttpError(400, 'No photo received');
    const png = buf[0] === 0x89 && buf[1] === 0x50;
    if (!png && !(buf[0] === 0xff && buf[1] === 0xd8)) throw new HttpError(400, 'Photos must be JPEG or PNG');
    const key = `canvass/${id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${png ? 'png' : 'jpg'}`;
    await storage.put(key, buf, png ? 'image/png' : 'image/jpeg');
    const pid = Number(db.prepare('INSERT INTO canvass_photos (door_id, storage_key, uploaded_by) VALUES (?, ?, ?)').run(id, key, me.name).lastInsertRowid);
    // Photos of a signed-up door also go on the job, so the office sees the damage
    const job = db.prepare('SELECT job_id FROM canvass_doors WHERE id = ?').get(id).job_id;
    if (job) await copyPhotoToJob(job, key, buf, me).catch(e => console.error('[canvass] photo to job', e.message));
    send(res, 201, { id: pid, url: `/api/canvass/photos/${pid}` });
  });
  route('GET', '/api/canvass/photos/:id', CANVASS, async (req, res, p) => {
    const ph = db.prepare('SELECT storage_key FROM canvass_photos WHERE id = ?').get(Number(p.id));
    if (!ph) throw new HttpError(404, 'Photo not found');
    send(res, 200, await storage.get(ph.storage_key), { 'Content-Type': ph.storage_key.endsWith('.png') ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
  });
  route('DELETE', '/api/canvass/photos/:id', CANVASS, async (req, res, p, me) => {
    const ph = db.prepare('SELECT * FROM canvass_photos WHERE id = ?').get(Number(p.id));
    if (!ph) throw new HttpError(404, 'Photo not found');
    if (!isStaff(me) && ph.uploaded_by !== me.name) throw new HttpError(403, 'You can only delete photos you took');
    await storage.remove(ph.storage_key).catch(() => {});
    db.prepare('DELETE FROM canvass_photos WHERE id = ?').run(ph.id);
    send(res, 200, { ok: true });
  });
  const copyPhotoToJob = (jobId, key, buf, me) =>
    deps.saveDocument(jobId, buf, `door-photo.${key.endsWith('.png') ? 'png' : 'jpg'}`, { kind: 'photo', note: 'Damage photo from the door knock', source: 'upload', by: me.name });

  // ---- sign-up: the lead becomes a job on the Customers grid ----
  route('POST', '/api/canvass/doors/:id/signup', CANVASS, async (req, res, p, me) => {
    const id = Number(p.id), door = db.prepare('SELECT * FROM canvass_doors WHERE id = ?').get(id);
    if (!door) throw new HttpError(404, 'Door not found');
    if (door.job_id && db.prepare('SELECT 1 FROM jobs WHERE id = ?').get(door.job_id)) throw new HttpError(400, `Already signed up as job ${jobNumber(door.job_id)}`);
    const b = await readBody(req);
    // The paper form has work, home and cell phones; the job's phone is the cell, else home, else work
    b.customer_phone = str(b.cell_phone, 30) || str(b.home_phone, 30) || str(b.work_phone, 30) || str(b.customer_phone, 30) || '';
    const sig = dataUrlPng(b.customer_sig), signer = str(b.signer_name, 120);
    if (!sig) throw new HttpError(400, 'The customer needs to sign the authorization');
    if (!signer) throw new HttpError(400, "Type the customer's printed name under the signature");
    // Same phone number already on a job? Ask before making a second one.
    const phone = digits(b.customer_phone);
    if (phone.length === 10 && !b.force) {
      const dup = db.prepare('SELECT id, job_no, customer_name, customer_phone, vehicle FROM jobs').all().find(j => digits(j.customer_phone) === phone);
      if (dup) return send(res, 409, { error: `Job ${dup.job_no || jobNumber(dup.id)} already has this phone number (${dup.customer_name}). Save anyway to make a second job for them (another property).`, duplicate: dup });
    }
    const fields = ['first_name', 'last_name', 'customer_phone', 'customer_email', 'address', 'city', 'st', 'zip', 'job_type',
      'roof_type', 'roof_layers', 'roof_pitch', 'roof_squares', 'stories', 'gutters', 'roof_extras', 'mortgage_company', 'loan_no',
      'insurance', 'policy_no', 'claim_number', 'dol', 'deductible', 'notes'];
    const body = Object.fromEntries(fields.filter(k => b[k] !== undefined && b[k] !== '').map(k => [k, b[k]]));
    if (str(b.adj_name, 120)) body.adj_name = str(b.adj_name, 120);
    // Estimated total from the door (the CCC estimate import replaces it later)
    const estTotal = Math.max(0, Number(String(b.estimate_total ?? '').replace(/[$,]/g, '')) || 0);
    if (estTotal) body.estimate_total = '$' + estTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (str(b.adj_phone, 30)) body.adj_phone = str(b.adj_phone, 30) + (str(b.adj_ext, 10) ? ' ext ' + str(b.adj_ext, 10) : '');
    // Damage estimate from the form, per panel
    const damage = {};
    let totDC = 0, totO = 0;
    for (const [key] of FORM.DAMAGE_ROWS) {
      const v = (b.damage || {})[key] || {}, dc = Math.max(0, Number(String(v.dc ?? '').replace(/[$,]/g, '')) || 0), o = Math.max(0, Number(String(v.other ?? '').replace(/[$,]/g, '')) || 0);
      if (dc || o) { damage[key] = { dc, other: o }; totDC += dc; totO += o; }
    }
    const prior = (Array.isArray(b.prior) ? b.prior : []).slice(0, 30).map(m => ({ x: Number(m.x), y: Number(m.y), note: str(m.note, 200) }))
      .filter(m => m.x >= -20 && m.x <= 220 && m.y >= -20 && m.y <= 420);
    const money = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const formNotes = [
      str(b.work_phone, 30) && `Work phone: ${str(b.work_phone, 30)}`, str(b.home_phone, 30) && `Home phone: ${str(b.home_phone, 30)}`,
      str(b.cell_phone, 30) && `Cell phone: ${str(b.cell_phone, 30)}`,
      str(b.adj_fax, 30) && `Adjuster fax: ${str(b.adj_fax, 30)}`,
      totDC || totO ? `Door estimate: ${require('./brand').profile().name} ${money(totDC)}${totO ? ', Other ' + money(totO) : ''}` : null,
      ...FORM.DAMAGE_ROWS.filter(([k]) => damage[k]).map(([k, l]) => `  ${l}: ${damage[k].dc ? money(damage[k].dc) : ''}${damage[k].other ? ' (other ' + money(damage[k].other) + ')' : ''}`),
      str(b.remarks, 2000) && `Remarks: ${str(b.remarks, 2000)}`,
      prior.length ? 'Prior damage: ' + prior.map((m, k) => `${k + 1}. ${m.note || 'marked on diagram'}`).join('; ') : null,
    ].filter(Boolean).join('\n');
    body.notes = [formNotes, body.notes].filter(Boolean).join('\n') || undefined;
    body.address ??= door.address; body.city ??= door.city; body.st ??= door.st; body.zip ??= door.zip;
    body.salesperson = me.name;
    const knockNotes = db.prepare('SELECT rep_name, note, day FROM canvass_visits WHERE door_id = ? AND note IS NOT NULL ORDER BY id').all(id).map(v => `${v.day} ${v.rep_name}: ${v.note}`);
    body.notes = [`Signed up at the door by ${me.name} on ${today()}.`, body.notes, door.notes ? `Door notes: ${door.notes}` : null, ...knockNotes].filter(Boolean).join('\n');
    if (!body.first_name && !body.last_name) throw new HttpError(400, "Enter the homeowner's name");
    if (!body.customer_phone) throw new HttpError(400, 'Enter a phone number so the office can call them');
    const j = cleanJob(body);
    j.job_no = nextJobNo();
    j.task_status = db.prepare("SELECT value FROM lists WHERE list_key = 'task_status' ORDER BY sort LIMIT 1").get()?.value || null;
    const cols = Object.keys(j);
    db.exec('BEGIN');
    let jobId;
    try {
      jobId = Number(db.prepare(`INSERT INTO jobs (${cols.join(',')}, created_by) VALUES (${cols.map(() => '?').join(',')}, ?)`).run(...cols.map(c => j[c]), me.id).lastInsertRowid);
      // Keep the rep's name in the SALES PERSON dropdown
      if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'salesperson' AND value = ? COLLATE NOCASE").get(me.name)) {
        const sort = (db.prepare("SELECT MAX(sort) AS m FROM lists WHERE list_key = 'salesperson'").get().m ?? -1) + 1;
        db.prepare("INSERT INTO lists (list_key, value, sort) VALUES ('salesperson', ?, ?)").run(me.name, sort);
      }
      db.prepare('INSERT INTO job_changes (job_id, field, old_value, new_value, user_name) VALUES (?, ?, NULL, ?, ?)').run(jobId, 'created', `Door knock #${id}`, me.name);
      db.prepare("UPDATE canvass_doors SET job_id = ?, signed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), signed_day = ?, homeowner_name = COALESCE(homeowner_name, ?), homeowner_phone = COALESCE(homeowner_phone, ?), homeowner_email = COALESCE(homeowner_email, ?) WHERE id = ?")
        .run(jobId, today(), j.customer_name, j.customer_phone, j.customer_email, id);
      addVisit(id, me, 'signed', 'Signed up — job ' + j.job_no, null, null);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    for (const ph of db.prepare('SELECT storage_key FROM canvass_photos WHERE door_id = ?').all(id)) {
      try { await copyPhotoToJob(jobId, ph.storage_key, await storage.get(ph.storage_key), me); } catch (e) { console.error('[canvass] photo to job', e.message); }
    }
    // The signed form: a PDF laid out like the paper form, saved to the job and emailed to the customer
    const signedAt = new Date();
    const gps = b.gps && isFinite(b.gps.lat) && isFinite(b.gps.lng) ? { lat: Number(b.gps.lat), lng: Number(b.gps.lng), accuracy: Number(b.gps.accuracy) || 0 } : null;
    const f = {
      jobNo: j.job_no, rep: me.name, estimateDate: new Date(today() + 'T12:00:00').toLocaleDateString('en-US'),
      name: j.customer_name, address: j.address, city: j.city, st: j.st, zip: j.zip, email: j.customer_email,
      workPhone: str(b.work_phone, 30), homePhone: str(b.home_phone, 30), cellPhone: str(b.cell_phone, 30),
      jobType: j.job_type, roofType: j.roof_type, layers: j.roof_layers, pitch: j.roof_pitch, squares: j.roof_squares, stories: j.stories,
      gutters: j.gutters, extras: j.roof_extras, mortgage: [j.mortgage_company, j.loan_no && '#' + j.loan_no].filter(Boolean).join(' '),
      insurance: j.insurance, deductible: j.deductible, claim: j.claim_number, policy: j.policy_no,
      adjName: str(b.adj_name, 120), adjPhone: str(b.adj_phone, 30), adjExt: str(b.adj_ext, 10), adjFax: str(b.adj_fax, 30),
      dol: j.dol ? new Date(j.dol + 'T12:00:00').toLocaleDateString('en-US') : '', estimateTotal: estTotal || null,
      damage, remarks: str(b.remarks, 2000), prior, signerName: signer, gps, ip: deps.clientIp(req),
      signedAtText: deps.fmtWhen(signedAt), signedDate: new Date(today() + 'T12:00:00').toLocaleDateString('en-US'),
    };
    let formMsg = '';
    try {
      const pdf = await FORM.buildSignupPdf({ ...f, signature: sig });
      const docId = await deps.saveDocument(jobId, pdf, `Signed-form-${j.job_no}.pdf`, { kind: 'authorization', note: `Repair authorization & direction to pay, signed by ${signer} at the door`, source: 'upload', by: me.name });
      db.prepare('UPDATE canvass_doors SET signup_form = ?, signup_doc_id = ? WHERE id = ?').run(JSON.stringify({ ...f, signed_at: signedAt.toISOString(), user_agent: String(req.headers['user-agent'] || '').slice(0, 300) }), docId, id);
      if (j.customer_email) {
        const r = await deps.sendEmail({ to: j.customer_email, subject: `Your ${require('./brand').profile().name} authorization — job ${j.job_no}`,
          text: `Hi ${j.customer_name},\n\nThank you for choosing ${require('./brand').profile().name}. Attached is a copy of the authorization you signed with ${me.name} today. Please keep it for your records.\n\n${require('./brand').profile().phone ? 'Questions? Call us at ' + require('./brand').profile().phone + '.' : ''}\n\n${require('./brand').profile().name}`,
          html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827"><p>Hi ${String(j.customer_name).replace(/</g, '&lt;')},</p><p>Thank you for choosing ${require('./brand').profile().name}. Attached is a copy of the authorization you signed with ${String(me.name).replace(/</g, '&lt;')} today. Please keep it for your records.</p><p>${require('./brand').profile().phone ? 'Questions? Call us at ' + require('./brand').profile().phone + '.' : ''}</p><p>${require('./brand').profile().name}</p></div>`,
          attachments: [{ filename: `${(require('./brand').profile().name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Roof-Center')}-authorization-${j.job_no}.pdf`, content: pdf, type: 'application/pdf' }] });
        formMsg = r?.simulated ? "Email isn't set up yet, so the customer copy was not emailed." : `A copy was emailed to ${j.customer_email}.`;
      } else formMsg = 'No email on file, so the customer copy was not emailed.';
    } catch (e) { console.error('[canvass] signed form', e); formMsg = 'The job was created, but the signed form could not be saved: ' + e.message; }
    autoSheetNo(jobId, me.name); // NO column = the rep's car count
    pushGrid(jobId); vinChanged(jobId, {}); announce(id);
    pushTo(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id), 'lists', {});
    deps.push.notify(db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin','office')").all().map(u => u.id).filter(x => x !== me.id),
      { title: `New sign-up from ${me.name}`, body: `${j.customer_name}${j.vehicle ? ' · ' + j.vehicle : ''} — job ${j.job_no}`, url: '/#/jobs', tag: 'signup-' + jobId }).catch(() => {});
    send(res, 201, { job_id: jobId, job_no: j.job_no, message: formMsg });
  });

  // ---- scoreboard ----
  function periodStart(period) {
    const t = today();
    if (period === 'today') return t;
    if (period === 'week' || period === '7d') return addDays(t, -6);
    if (period === '30d') return addDays(t, -29);
    if (period === '6mo') return addDays(t, -182);
    if (period === 'month') return t.slice(0, 8) + '01';
    if (period === 'all') return '0000-00-00';
    return date(period) || t;
  }
  const board = (from, to = '9999-12-31') => tally({ day: [from, to] });
  route('GET', '/api/canvass/leaderboard', CANVASS, (req, res, p, me, url) => {
    const period = url.searchParams.get('period') || 'week', from = periodStart(period);
    const daily = db.prepare(`SELECT day, COUNT(DISTINCT CAST(rep_id AS TEXT) || ':' || door_id) AS knocks, SUM(CASE WHEN status = 'signed' THEN 1 ELSE 0 END) AS signed
      FROM canvass_visits WHERE day >= ? AND status NOT IN (${Object.keys(STATUSES).filter(k => STATUSES[k].scout).map(k => `'${k}'`).join(',')}) GROUP BY day ORDER BY day`).all(period === 'all' ? addDays(today(), -29) : from);
    send(res, 200, { period, from, rows: board(from), daily });
  });

  // ---- history: one rep (or the whole team) over the last 7 days, 30 days or 6 months, broken into days / weeks / months ----
  // Reps only ever see their own numbers; the office can pick any rep or the team.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dow = d => new Date(d + 'T12:00:00Z').getUTCDay();
  const short = d => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;
  function buckets(period) {
    const t = today(), out = [];
    if (period === '6mo') {
      const from = addDays(t, -182);
      for (let m = from.slice(0, 7); m <= t.slice(0, 7);) {
        const [y, mo] = m.split('-').map(Number), next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
        out.push({ label: `${MONTHS[mo - 1]} ${y}`, from: m + '-01' < from ? from : m + '-01', to: addDays(next + '-01', -1) > t ? t : addDays(next + '-01', -1) });
        m = next;
      }
      return { from, to: t, unit: 'month', list: out.reverse() };
    }
    if (period === '30d') {
      const from = addDays(t, -29);
      for (let end = t; end >= from;) { // weeks run Monday to Sunday
        let start = addDays(end, -((dow(end) + 6) % 7));
        if (start < from) start = from;
        out.push({ label: start === end ? short(start) : `${short(start)} – ${short(end)}`, from: start, to: end });
        end = addDays(start, -1);
      }
      return { from, to: t, unit: 'week', list: out };
    }
    const from = addDays(t, -6);
    for (let d = t; d >= from; d = addDays(d, -1)) out.push({ label: new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }), from: d, to: d });
    return { from, to: t, unit: 'day', list: out };
  }
  route('GET', '/api/canvass/history', CANVASS, (req, res, p, me, url) => {
    const period = ['7d', '30d', '6mo'].includes(url.searchParams.get('period')) ? url.searchParams.get('period') : '7d';
    const repParam = url.searchParams.get('rep');
    const repId = isStaff(me) ? (repParam && repParam !== 'all' ? Number(repParam) : null) : me.id;
    const ids = repId ? [repId] : null;
    const b = buckets(period);
    const pick = r => Object.fromEntries(NUMS.map(k => [k, r[k]]));
    const rows = tally({ day: [b.from, b.to] }, ids);
    send(res, 200, {
      period, from: b.from, to: b.to, unit: b.unit, rep_id: repId,
      rep_name: repId ? (db.prepare('SELECT name FROM users WHERE id = ?').get(repId)?.name || '') : 'Whole team',
      totals: pick(sumRows(rows)),
      buckets: b.list.map(x => ({ ...x, ...pick(sumRows(tally({ day: [x.from, x.to] }, ids))) })),
      reps: repId ? undefined : rows.filter(r => NUMS.some(k => r[k])).map(r => ({ rep_id: r.rep_id, name: r.name, ...pick(r) })),
    });
  });

  // ---- a rep's own day: numbers, people to go back to, and how their sign-ups are doing ----
  route('GET', '/api/canvass/my', CANVASS, (req, res, p, me) => {
    const blank = { knocks: 0, scouts: 0, talks: 0, leads: 0, signed: 0, delivered: 0, paid: 0 };
    const mine = from => tally({ day: [from, '9999-12-31'] }, [me.id]).find(r => r.rep_id === me.id) || blank;
    const followUps = db.prepare(`SELECT * FROM canvass_doors WHERE rep_id = ? AND status IN (${Object.keys(STATUSES).filter(k => STATUSES[k].followup || STATUSES[k].scout).map(k => `'${k}'`).join(',')}) AND job_id IS NULL
      ORDER BY COALESCE(follow_up_date, '9999'), follow_up_time, updated_at DESC LIMIT 200`).all(me.id).map(d => ({ ...pin(d), follow_up_time: d.follow_up_time, homeowner_phone: d.homeowner_phone, city: d.city }));
    const jobs = db.prepare(`SELECT d.id AS door_id, j.id, j.job_no, j.customer_name, j.vehicle, j.task_status, j.task_status_2, j.gone, j.checks_received, d.signed_day
      FROM canvass_doors d JOIN jobs j ON j.id = d.job_id WHERE j.created_by = ? ORDER BY d.signed_at DESC LIMIT 100`).all(me.id)
      .map(j => ({ ...j, stage: j.checks_received ? 'Paid' : isDelivered(j) ? 'Delivered' : 'In progress' }));
    const terrs = db.prepare("SELECT id, name, color, storm_date FROM canvass_territories WHERE active = 1 AND rep_id = ?").all(me.id);
    send(res, 200, { today: mine(today()), week: mine(periodStart('week')), followUps, jobs, territories: terrs, comps: comps.liveFor(me) });
  });

  // ---- competitions (src/canvass-comps.js) ----
  const comps = require('./canvass-comps').register(deps, { tally, isStaff, STAFF, CANVASS });
  // ---- scouting letters (src/canvass-letters.js) ----
  require('./canvass-letters').register(deps, { isStaff, STAFF, CANVASS, STATUSES });
  // ---- rep location trails (src/canvass-track.js) ----
  require('./canvass-track').register(deps, { isStaff, STAFF, CANVASS });
}

module.exports = { register, STATUSES, inPolygon, tally };
