// Database setup — uses Node's built-in SQLite (Node 22.13+), no extra packages.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Many companies, one console: each company has its own database file (src/tenancy.js). The tables below are
// created in the startup template, and every company database is brought up to it. Everywhere else, `db` is the
// stand-in from tenancy.js that uses the current company's database.
const tenancy = require('./tenancy');
const db = tenancy.template;

db.exec(`
CREATE TABLE IF NOT EXISTS vehicles (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  unit                TEXT NOT NULL,            -- fleet / unit number, e.g. "R-12"
  year                INTEGER,
  make                TEXT,
  model               TEXT,
  color               TEXT,
  vin                 TEXT,
  plate               TEXT,
  status              TEXT NOT NULL DEFAULT 'active',  -- active | shop | retired
  acquired_date       TEXT,
  acquired_price      REAL,
  acquired_mileage    INTEGER DEFAULT 0,
  current_mileage     INTEGER DEFAULT 0,
  oil_interval_miles  INTEGER DEFAULT 5000,
  oil_interval_days   INTEGER DEFAULT 180,
  last_oil_date       TEXT,
  last_oil_mileage    INTEGER,
  registration_due    TEXT,
  insurance_due       TEXT,
  insurance_company   TEXT,
  insurance_policy    TEXT,
  retired_date        TEXT,
  sold_price          REAL,
  notes               TEXT,
  created_at          TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS records (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id   INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  date         TEXT NOT NULL,
  category     TEXT NOT NULL,
  description  TEXT,
  mileage      INTEGER,
  cost         REAL DEFAULT 0,
  vendor       TEXT,
  created_at   TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_records_vehicle ON records(vehicle_id, date);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- Log of reminder emails already sent, so the fleet manager isn't spammed.
CREATE TABLE IF NOT EXISTS alerts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id  INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,     -- oil | registration | insurance
  due_key     TEXT NOT NULL,     -- identifies which due date this alert was for
  stage       TEXT NOT NULL,     -- soon | overdue
  sent_at     TEXT NOT NULL
);

-- People who log in: admin (everything), office (fleet + jobs), valet (driver app only)
CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  username       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone          TEXT,
  email          TEXT,
  role           TEXT NOT NULL DEFAULT 'valet',
  password_hash  TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1,  -- bump to log the user out everywhere
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

-- A customer job: rental car goes out, hail-damaged car comes in
CREATE TABLE IF NOT EXISTS jobs (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_name      TEXT NOT NULL,
  customer_phone     TEXT,
  customer_email     TEXT,
  address            TEXT,
  claim_number       TEXT,
  cust_year          INTEGER,
  cust_make          TEXT,
  cust_model         TEXT,
  cust_color         TEXT,
  cust_plate         TEXT,
  cust_vin           TEXT,
  rental_vehicle_id  INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
  valet_id           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  scheduled_date     TEXT,
  scheduled_time     TEXT,
  status             TEXT NOT NULL DEFAULT 'scheduled', -- scheduled | out | in_shop | returning | completed | canceled
  notes              TEXT,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at         TEXT DEFAULT CURRENT_TIMESTAMP
);

-- A walk-around condition report, signed by valet and customer
CREATE TABLE IF NOT EXISTS inspections (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id            INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  type              TEXT NOT NULL,  -- rental_dropoff | customer_pickup | customer_return | rental_return
  status            TEXT NOT NULL DEFAULT 'draft', -- draft | signed
  vehicle_desc      TEXT,
  mileage           INTEGER,
  fuel_level        TEXT,
  notes             TEXT,
  valet_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  valet_name        TEXT,
  customer_signer   TEXT,
  customer_sig_key  TEXT,
  valet_sig_key     TEXT,
  signed_at         TEXT,
  gps_lat           REAL,
  gps_lng           REAL,
  gps_accuracy      REAL,
  ip                TEXT,
  user_agent        TEXT,
  pdf_key           TEXT,
  pdf_sha256        TEXT,
  emailed_to        TEXT,
  created_at        TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_insp_job ON inspections(job_id);

CREATE TABLE IF NOT EXISTS photos (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  inspection_id  INTEGER NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  storage_key    TEXT NOT NULL,
  label          TEXT,
  note           TEXT,
  is_damage      INTEGER NOT NULL DEFAULT 0,
  taken_at       TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_photos_insp ON photos(inspection_id);

-- Chat: thread_key is "job:<jobId>" for a job's conversation or "dm:<lowId>-<highId>" for two people
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_key  TEXT NOT NULL,
  job_id      INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
  dm_a        INTEGER,
  dm_b        INTEGER,
  sender_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  sender_name TEXT,
  body        TEXT NOT NULL,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_msg_thread ON messages(thread_key, id);
CREATE INDEX IF NOT EXISTS idx_msg_dm ON messages(dm_a, dm_b);

CREATE TABLE IF NOT EXISTS message_reads (
  user_id      INTEGER NOT NULL,
  thread_key   TEXT NOT NULL,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, thread_key)
);
`);

// ---- Migrations for databases created by earlier versions ----
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
if (!cols('vehicles').includes('stage')) {
  // Where the rental car is right now: detailed | assigned | at_customer | shop_use | dirty | oos
  db.exec("ALTER TABLE vehicles ADD COLUMN stage TEXT NOT NULL DEFAULT 'detailed'");
  db.exec('ALTER TABLE vehicles ADD COLUMN stage_note TEXT');
  db.exec('ALTER TABLE vehicles ADD COLUMN stage_at TEXT');
  db.exec("UPDATE vehicles SET stage = 'oos', status = 'active' WHERE status = 'shop'");
  db.exec("UPDATE vehicles SET stage_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");
}
// Damage diagram positions on photos, rental agreement data on inspections
if (!cols('photos').includes('pos_x')) {
  db.exec('ALTER TABLE photos ADD COLUMN pos_x REAL');
  db.exec('ALTER TABLE photos ADD COLUMN pos_y REAL');
}
if (!cols('inspections').includes('agreement')) {
  db.exec('ALTER TABLE inspections ADD COLUMN agreement TEXT');      // JSON: renter info, coverage choices, due-in
  db.exec('ALTER TABLE inspections ADD COLUMN ssn_enc TEXT');        // AES-256-GCM encrypted; never stored in plain text
  db.exec('ALTER TABLE inspections ADD COLUMN initials_key TEXT');
  db.exec('ALTER TABLE inspections ADD COLUMN addl_sig_key TEXT');
  db.exec('ALTER TABLE inspections ADD COLUMN auth_sig_key TEXT');
}
db.exec(`
CREATE TABLE IF NOT EXISTS rental_extensions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id      INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  due_in      TEXT NOT NULL,
  note        TEXT,
  user_name   TEXT,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- Every time someone views a full Social Security number
CREATE TABLE IF NOT EXISTS ssn_access_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  inspection_id  INTEGER NOT NULL,
  user_id        INTEGER,
  user_name      TEXT,
  ip             TEXT,
  created_at     TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`);
// ---- Customers grid (the company's tracking spreadsheet) ----
{
  const { NEW_JOB_COLUMNS, RTW_JOB_COLUMNS, DEFAULT_LISTS, DEFAULT_INSURERS } = require('./grid');
  const have = cols('jobs');
  for (const c of [...NEW_JOB_COLUMNS, ...RTW_JOB_COLUMNS]) if (!have.includes(c)) db.exec(`ALTER TABLE jobs ADD COLUMN ${c} TEXT`);
  if (!have.includes('job_no')) {
    // Split existing names into first/last and give existing jobs a job number
    for (const j of db.prepare('SELECT id, customer_name, cust_year, cust_make, cust_model, cust_color FROM jobs').all()) {
      const parts = String(j.customer_name || '').trim().split(/\s+/);
      const last = parts.length > 1 ? parts.pop() : '';
      db.prepare('UPDATE jobs SET first_name = ?, last_name = ?, job_no = ?, vehicle = ? WHERE id = ?').run(parts.join(' '), last, String(1000 + j.id),
        [j.cust_year, j.cust_color, j.cust_make, j.cust_model].filter(Boolean).join(' ').toUpperCase() || null, j.id);
    }
  }
  if (!cols('users').includes('prefs')) db.exec('ALTER TABLE users ADD COLUMN prefs TEXT');
  // Office/admin people who also do valet runs: 'valet' here puts them in the valet pickers (calendar, Customers grid)
  if (!cols('users').includes('also_valet')) db.exec('ALTER TABLE users ADD COLUMN also_valet INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_job_no ON jobs(job_no);
    CREATE TABLE IF NOT EXISTS lists (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      list_key  TEXT NOT NULL,
      value     TEXT NOT NULL,
      color     TEXT,
      sort      INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_lists_key ON lists(list_key, sort);
    CREATE TABLE IF NOT EXISTS vendors (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      type        TEXT NOT NULL DEFAULT 'other',
      contact     TEXT,
      phone       TEXT,
      email       TEXT,
      address     TEXT,
      notes       TEXT,
      active      INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT DEFAULT CURRENT_TIMESTAMP
    );
    -- Who changed which cell, so nothing in the grid is a mystery later
    CREATE TABLE IF NOT EXISTS job_changes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id     INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      field      TEXT NOT NULL,
      old_value  TEXT,
      new_value  TEXT,
      user_name  TEXT,
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_job_changes ON job_changes(job_id, id);
  `);
  // Starting lists + insurers are added once; after that the office owns them (deleting stays deleted)
  // lists.grp: which heading a choice sits under in its dropdown (PAPERWORK STATUS: 'paperwork' or 'accounting')
  if (!cols('lists').includes('grp')) db.exec('ALTER TABLE lists ADD COLUMN grp TEXT');
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'grid_seeded'").get()) {
    const ins = db.prepare('INSERT INTO lists (list_key, value, color, sort, grp) VALUES (?, ?, ?, ?, ?)');
    for (const [key, items] of Object.entries(DEFAULT_LISTS)) items.forEach(([v, c, g], k) => ins.run(key, v, c || null, k, g || null));
    // a new install starts with CAR STATUS + PAPERWORK STATUS already split
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('status_split_done', '1')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('paperwork_list_seeded', '1')").run();
    const iv = db.prepare("INSERT INTO vendors (name, type) VALUES (?, 'insurance')");
    DEFAULT_INSURERS.forEach(n => iv.run(n));
    db.prepare("INSERT INTO settings (key, value) VALUES ('grid_seeded', '1')").run();
  }
}

// ---- Documents, adjuster contact, outside connections (CCC, QuickBooks) ----
{
  const have = cols('jobs');
  for (const c of ['adj_name', 'adj_email', 'adj_phone', 'estimate_total', 'ro_number']) if (!have.includes(c)) db.exec(`ALTER TABLE jobs ADD COLUMN ${c} TEXT`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id       INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      storage_key  TEXT NOT NULL,
      filename     TEXT NOT NULL,
      mime         TEXT,
      size         INTEGER,
      kind         TEXT NOT NULL DEFAULT 'other',
      note         TEXT,
      source       TEXT NOT NULL DEFAULT 'upload',   -- upload | valet | ccc
      uploaded_by  TEXT,
      created_at   TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_docs_job ON documents(job_id, id);
    CREATE TABLE IF NOT EXISTS sent_emails (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id      INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      to_addr     TEXT NOT NULL,
      cc_addr     TEXT,
      subject     TEXT,
      message     TEXT,
      attachments TEXT,          -- JSON list of file names
      status      TEXT NOT NULL, -- sent | simulated | failed
      error       TEXT,
      user_name   TEXT,
      created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS qb_links (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id      INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      kind        TEXT NOT NULL,     -- invoice
      qb_id       TEXT NOT NULL,
      doc_number  TEXT,
      bill_to     TEXT,
      total       REAL,
      user_name   TEXT,
      created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS import_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      source      TEXT NOT NULL,     -- ccc-file | ccc-secure-share
      job_id      INTEGER,
      action      TEXT,              -- created | updated | unmatched | error
      summary     TEXT,
      created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
}

// What was read out of a CCC PDF (estimate, self-audit, PDR worksheet) saved in Documents
db.exec(`
CREATE TABLE IF NOT EXISTS pdf_reads (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id      INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  document_id INTEGER,
  doc_kind    TEXT,
  summary     TEXT,
  created_by  TEXT,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS pdf_reads_job ON pdf_reads(job_id);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS vehicle_stages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id  INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  stage       TEXT NOT NULL,
  note        TEXT,
  user_name   TEXT,
  auto        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_vstage ON vehicle_stages(vehicle_id, id);
`);

// ---- Calendar / pickup scheduling ----
{
  const have = cols('jobs');
  for (const c of ['pickup_window', 'scheduled_end', 'pickup_reminded', 'scheduled_by']) if (!have.includes(c)) db.exec(`ALTER TABLE jobs ADD COLUMN ${c} TEXT`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_sched ON jobs(scheduled_date)');
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'pickup_seeded'").get()) {
    const { DEFAULT_LISTS } = require('./grid');
    if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'pickup_window'").get()) {
      const ins = db.prepare("INSERT INTO lists (list_key, value, sort) VALUES ('pickup_window', ?, ?)");
      DEFAULT_LISTS.pickup_window.forEach(([v], k) => ins.run(v, k));
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('pickup_seeded', '1')").run();
  }
  // Switch the original 2-hour windows to 1-hour slots, unless the office already edited the list
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'pickup_hourly'").get()) {
    const OLD = ['8:00 AM - 10:00 AM', '10:00 AM - 12:00 PM', '12:00 PM - 2:00 PM', '2:00 PM - 4:00 PM', '4:00 PM - 6:00 PM'];
    const cur = db.prepare("SELECT value FROM lists WHERE list_key = 'pickup_window' ORDER BY sort, id").all().map(r => r.value);
    if (cur.length === OLD.length && cur.every((v, k) => v === OLD[k])) {
      const { DEFAULT_LISTS } = require('./grid');
      db.prepare("DELETE FROM lists WHERE list_key = 'pickup_window'").run();
      const ins = db.prepare("INSERT INTO lists (list_key, value, sort) VALUES ('pickup_window', ?, ?)");
      DEFAULT_LISTS.pickup_window.forEach(([v], k) => ins.run(v, k));
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('pickup_hourly', '1')").run();
  }
}

// ---- Sales fleet: rental cars moved over to be sold ----
{
  const have = cols('vehicles');
  const add = { sale_status: 'TEXT', asking_price: 'REAL', sale_description: 'TEXT', sale_features: 'TEXT', title_status: 'TEXT', sale_condition: 'TEXT',
    moved_to_sales_at: 'TEXT', sold_date: 'TEXT', buyer_name: 'TEXT', buyer_phone: 'TEXT', sale_notes: 'TEXT', listed: 'INTEGER DEFAULT 0', listed_at: 'TEXT' };
  for (const [c, t] of Object.entries(add)) if (!have.includes(c)) db.exec(`ALTER TABLE vehicles ADD COLUMN ${c} ${t}`);
  db.exec(`CREATE TABLE IF NOT EXISTS vehicle_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);
}

{ // which rental car went out on each drop-off (a job's rental can be swapped later)
  if (!cols('inspections').includes('rental_vehicle_id')) db.exec('ALTER TABLE inspections ADD COLUMN rental_vehicle_id INTEGER');
}

{ // next oil service from the windshield sticker, and how much gas is in the car
  const have = cols('vehicles');
  for (const [c, t] of [['oil_next_date', 'TEXT'], ['oil_next_mileage', 'INTEGER'], ['fuel_level', 'TEXT'], ['fuel_at', 'TEXT'], ['toll_tag', 'TEXT']]) if (!have.includes(c)) db.exec(`ALTER TABLE vehicles ADD COLUMN ${c} ${t}`);
}

{ // where the car is: 'AZ' or 'DAL', read from the car's header color on the sheet's RENTAL tab (black = Dallas)
  const have = cols('vehicles');
  for (const [c, t] of [['location', 'TEXT'], ['location_at', 'TEXT']]) if (!have.includes(c)) db.exec(`ALTER TABLE vehicles ADD COLUMN ${c} ${t}`);
}

// ---- Tech finish photos: taken live with the in-app camera when the repair is done (never picked from the gallery) ----
{
  db.exec(`CREATE TABLE IF NOT EXISTS finish_photos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id      INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    shot        TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    user_id     INTEGER,
    user_name   TEXT,
    taken_at    TEXT NOT NULL,
    lat REAL, lng REAL, gps_accuracy REAL,
    width INTEGER, height INTEGER,
    device      TEXT,
    created_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_finish_photos_job ON finish_photos(job_id, shot, id);`);
  // Starting list of shots, added once; after that the office owns it under Edit dropdown lists
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'finish_photo_seeded'").get()) {
    const { DEFAULT_LISTS } = require('./grid');
    if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'finish_photo'").get()) {
      const ins = db.prepare("INSERT INTO lists (list_key, value, sort) VALUES ('finish_photo', ?, ?)");
      DEFAULT_LISTS.finish_photo.forEach(([v], k) => ins.run(v, k));
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('finish_photo_seeded', '1')").run();
  }
  // QC checklist ticks: one row per job + item ('ok' or 'na' for not applicable)
  db.exec(`CREATE TABLE IF NOT EXISTS qc_checks (
    job_id     INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    item       TEXT NOT NULL,
    state      TEXT NOT NULL,
    user_name  TEXT,
    checked_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (job_id, item)
  )`);
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'qc_check_seeded'").get()) {
    const { DEFAULT_LISTS } = require('./grid');
    if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'qc_check'").get()) {
      const ins = db.prepare("INSERT INTO lists (list_key, value, sort) VALUES ('qc_check', ?, ?)");
      DEFAULT_LISTS.qc_check.forEach(([v], k) => ins.run(v, k));
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('qc_check_seeded', '1')").run();
  }
  // PAPERWORK STATUS list, added once to installs that had the old single CURRENT TASK STATUS
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'paperwork_list_seeded'").get()) {
    const { PAPERWORK_STATUSES } = require('./grid');
    if (!db.prepare("SELECT 1 FROM lists WHERE list_key = 'paperwork_status'").get()) {
      const ins = db.prepare("INSERT INTO lists (list_key, value, color, sort, grp) VALUES ('paperwork_status', ?, ?, ?, ?)");
      PAPERWORK_STATUSES.forEach(([v, c, g], k) => ins.run(v, c, k, g));
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('paperwork_list_seeded', '1')").run();
  }
  // APPROVED added to PAPERWORK STATUS (insurance approved the estimate / supplement), once, after the last insurance choice
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'paperwork_approved_added'").get()) {
    const have = db.prepare("SELECT 1 FROM lists WHERE list_key = 'paperwork_status'").get();
    if (have && !db.prepare("SELECT 1 FROM lists WHERE list_key = 'paperwork_status' AND UPPER(value) = 'APPROVED'").get()) {
      const after = db.prepare("SELECT MAX(sort) AS s FROM lists WHERE list_key = 'paperwork_status' AND grp = 'paperwork'").get()?.s;
      const at = after == null ? (db.prepare("SELECT COALESCE(MAX(sort), -1) AS s FROM lists WHERE list_key = 'paperwork_status'").get().s + 1) : after + 1;
      db.prepare("UPDATE lists SET sort = sort + 1 WHERE list_key = 'paperwork_status' AND sort >= ?").run(at);
      db.prepare("INSERT INTO lists (list_key, value, color, sort, grp) VALUES ('paperwork_status', 'APPROVED', '#d9eedd', ?, 'paperwork')").run(at);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('paperwork_approved_added', '1')").run();
  }
  // Statuses the office added to the sheet's PAPERWORK STATUS dropdown, added once to the live list (each after its neighbour)
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'paperwork_sheet_statuses_added'").get()) {
    if (db.prepare("SELECT 1 FROM lists WHERE list_key = 'paperwork_status'").get()) {
      const add = [['INS WILL NOT SUPPLEMENT', '#d9cdf9', 'paperwork', 'INS SUPPLEMENT NEEDS REVIEW'], ['PUSH BACK ON TOTAL LOSS', '#d9cdf9', 'paperwork', 'INS WILL NOT SUPPLEMENT'],
        ['PENDING PAYMENT REISSUE', '#fff1c9', 'accounting', 'WAITING ON CHECK']];
      for (const [value, color, grp, after] of add) {
        if (db.prepare("SELECT 1 FROM lists WHERE list_key = 'paperwork_status' AND UPPER(value) = ?").get(value)) continue;
        const prev = db.prepare("SELECT sort FROM lists WHERE list_key = 'paperwork_status' AND UPPER(value) = ?").get(after)?.sort
          ?? db.prepare("SELECT MAX(sort) AS s FROM lists WHERE list_key = 'paperwork_status' AND grp = ?").get(grp)?.s
          ?? db.prepare("SELECT COALESCE(MAX(sort), -1) AS s FROM lists WHERE list_key = 'paperwork_status'").get().s;
        db.prepare("UPDATE lists SET sort = sort + 1 WHERE list_key = 'paperwork_status' AND sort > ?").run(prev);
        db.prepare("INSERT INTO lists (list_key, value, color, sort, grp) VALUES ('paperwork_status', ?, ?, ?, ?)").run(value, color, prev + 1, grp);
      }
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('paperwork_sheet_statuses_added', '1')").run();
  }
  // An admin can waive the finish photos on a job (e.g. cars already finished before this was turned on)
  const jc = cols('jobs');
  for (const c of ['finish_waived_by', 'finish_waived_at', 'finish_waived_reason']) if (!jc.includes(c)) db.exec(`ALTER TABLE jobs ADD COLUMN ${c} TEXT`);
}

// ---- Checks received on a job: the initial estimate payment and each supplement payment (the job total for pay) ----
db.exec(`CREATE TABLE IF NOT EXISTS job_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  date TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'initial', amount REAL NOT NULL DEFAULT 0,
  payer TEXT, ref TEXT, note TEXT, created_by_name TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_job_payments_job ON job_payments(job_id);`);

// ---- Receipts: photos/PDFs kept with fleet expenses and with customer job costs ----
{
  if (!cols('records').includes('created_by')) db.exec('ALTER TABLE records ADD COLUMN created_by INTEGER');
  if (!cols('records').includes('created_by_name')) db.exec('ALTER TABLE records ADD COLUMN created_by_name TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS job_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    date TEXT NOT NULL, category TEXT, amount REAL NOT NULL DEFAULT 0, vendor TEXT, note TEXT,
    created_by INTEGER, created_by_name TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS receipt_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id INTEGER REFERENCES records(id) ON DELETE CASCADE,
    job_cost_id INTEGER REFERENCES job_costs(id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL, mime TEXT NOT NULL,
    uploaded_by INTEGER, uploaded_by_name TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_rf_record ON receipt_files(record_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_rf_cost ON receipt_files(job_cost_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_job_costs_job ON job_costs(job_id)');
}

// ---- Paperwork kept with a rental car (title, registration, invoices…), filed by fleet number ----
db.exec(`CREATE TABLE IF NOT EXISTS vehicle_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT, size INTEGER,
  kind TEXT NOT NULL DEFAULT 'other', note TEXT, uploaded_by TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_vdocs_vehicle ON vehicle_documents(vehicle_id, id)');

// ---- Parts orders and body shop requests (replaces the Google Forms) ----
// Day-by-day rental log for each car — the same boxes as the car's day block on the RENTAL tab of the Google Sheet
db.exec(`CREATE TABLE IF NOT EXISTS rental_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id  INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,              -- YYYY-MM-DD (the day block)
  date_out    TEXT, date_in TEXT, fuel_out TEXT, fuel_in TEXT, mileage TEXT, customer TEXT, job_no TEXT,
  updated_at  TEXT, updated_by TEXT,
  UNIQUE (vehicle_id, day)
)`);
db.exec(`CREATE TABLE IF NOT EXISTS part_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,              -- parts | bodyshop
  tech TEXT, vin TEXT, vehicle TEXT,
  parts TEXT,                      -- JSON list of checked parts
  other_part TEXT, supp_parts TEXT, misc_parts TEXT, prior_damage TEXT, mouldings TEXT,
  reason TEXT, ccc_photos TEXT, notes TEXT,
  status TEXT NOT NULL DEFAULT 'requested', status_at TEXT, status_by TEXT,
  emailed_to TEXT,
  created_by INTEGER, created_by_name TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_part_requests_job ON part_requests(job_id)');
// Photos a tech takes of the needed parts: job documents (kind parts_photo) linked to their parts order
if (!cols('documents').includes('part_request_id')) db.exec('ALTER TABLE documents ADD COLUMN part_request_id INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS idx_docs_part_request ON documents(part_request_id)');
// Filled in by whoever orders the parts (also the "Parts ordered" / "Parts ETA" / "Dealership" / "Parts Salesman" / "Parts Store Phone"
// columns on the sheet's PARTS tab)
// glass: a glass order (blue on the sheet's PARTS tab)
for (const c of ['ordered_note TEXT', 'eta TEXT', 'dealership TEXT', 'glass INTEGER NOT NULL DEFAULT 0', 'received_cost_id INTEGER', 'salesman TEXT', 'store_phone TEXT']) if (!cols('part_requests').includes(c.split(' ')[0])) db.exec(`ALTER TABLE part_requests ADD COLUMN ${c}`);
// When the order was placed and who placed it: set the first time it becomes Ordered, from any screen or the sheet,
// and kept when the parts arrive later (status_at moves on then). Shown as PARTS ORDERED on the Customers sheet.
if (!cols('part_requests').includes('ordered_at')) {
  db.exec('ALTER TABLE part_requests ADD COLUMN ordered_at TEXT');
  db.exec('ALTER TABLE part_requests ADD COLUMN ordered_by TEXT');
  db.exec("UPDATE part_requests SET ordered_at = status_at, ordered_by = status_by WHERE status = 'ordered' AND ordered_at IS NULL");
}
// The "parts ordered" message to the job's techs: the message id once it's been posted (-1 = orders from before this)
if (!cols('part_requests').includes('ordered_msg_id')) {
  db.exec('ALTER TABLE part_requests ADD COLUMN ordered_msg_id INTEGER');
  db.exec("UPDATE part_requests SET ordered_msg_id = -1 WHERE status != 'requested'");
}
db.exec(`CREATE TRIGGER IF NOT EXISTS part_ordered_upd AFTER UPDATE OF status ON part_requests WHEN NEW.status = 'ordered' AND NEW.ordered_at IS NULL
  BEGIN UPDATE part_requests SET ordered_at = COALESCE(NEW.status_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ordered_by = NEW.status_by WHERE id = NEW.id; END`);
db.exec(`CREATE TRIGGER IF NOT EXISTS part_ordered_ins AFTER INSERT ON part_requests WHEN NEW.status = 'ordered' AND NEW.ordered_at IS NULL
  BEGIN UPDATE part_requests SET ordered_at = COALESCE(NEW.status_at, NEW.created_at), ordered_by = COALESCE(NEW.status_by, NEW.created_by_name) WHERE id = NEW.id; END`);

// ---- Usage log: visits, active time and pages viewed per person ----
db.exec(`CREATE TABLE IF NOT EXISTS user_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app TEXT,                    -- console | valet
  started_at TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  active_seconds INTEGER NOT NULL DEFAULT 0,
  pages TEXT NOT NULL DEFAULT '{}', -- {"Customers": seconds, ...}
  ip TEXT, device TEXT
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_activity_user ON user_activity(user_id, last_seen)');

const DEFAULT_SETTINGS = {
  // Company profile (Settings → Company profile, src/brand.js): on the console, sign-up forms, PDFs, letters and emails
  company_name: '',          // what customers see, e.g. "Acme Roofing"
  company_legal_name: '',    // on contracts, e.g. "Acme Roofing LLC" (blank = company name)
  company_tagline: '',       // under the logo on forms, e.g. "Roofing · Gutters · Storm Restoration"
  company_address: '',       // office address, one line per line
  company_phone: '',
  company_email: '',
  company_website: '',
  company_license: '',       // contractor license number, printed on forms
  company_tax_id: '',        // printed on the direction to pay
  payment_mail_to: '',       // where insurance checks are mailed, one line per line (blank = company name + office address)
  authorization_text: '',    // the homeowner's authorization on the sign-up form (blank = standard wording)
  dtp_text: '',              // direction to pay wording (blank = standard wording)
  company_logo_key: '',      // the uploaded logo, in file storage (set by the logo upload)
  // Settings → Your website: the company's homeowner website (src/website.js)
  website_enabled: '1', website_area: '', website_years: '', website_headline: '', website_intro: '', website_warranty: '',
  website_domain: '',        // the company's own domain, once it points at Roof Center (e.g. acmeroofing.com)
  website_hero_key: '',      // the home page photo, in file storage (set by its upload)
  // Cameras page → Connect your cameras (src/cameras.js)
  unifi_console_id: '', unifi_host: '', unifi_api_key: '', unifi_site_name: '', unifi_tz: '', unifi_self_signed: '',
  manager_emails: '',        // comma-separated list of who gets reminder emails
  oil_lead_days: '7',        // warn this many days before an oil change is due
  oil_lead_miles: '500',     // ...or this many miles before
  doc_lead_days: '30',       // warn this many days before registration / insurance expire
  overdue_repeat_days: '7',  // re-send overdue reminders this often
  default_oil_miles: '5000',
  default_oil_days: '180',
  cpm_limit: '0.20',         // flag a car when lifetime cost-per-mile goes above this ($)
  repair_12mo_limit: '3000', // flag when repair/damage spend in the last 12 months goes above this ($)
  max_mileage: '150000',     // flag when odometer passes this
  // Statement both people agree to when signing a condition report
  fuel_service_fee: '',      // rental agreement: refueling service fee when a car comes back with less fuel ($, blank = no amount stated)
  qb_rental_rate: '',
  rental_daily_rate: '',
  parts_email: '',     // who gets parts orders when they're sent (comma-separated)
  parts_dealer_mode: 'auto', // auto | review | off — parts orders emailed straight to the dealer from service@ (src/dealer-orders.js)
  bodyshop_email: '',  // who gets body shop requests // what insurance companies usually pay per rental day; used to estimate rental income per car
  pickup_reminder_minutes: '60', // remind the valet's phone this long before a pickup window starts (0 = off)          // last daily rental rate used on a QuickBooks invoice
  finish_photos_required: '1', // '0' = the finish-photo rule is off (jobs can be marked done / delivered / gone without them)
  final_auth_auto: '0',         // '1' = make & email the final repair authorization on its own when a car is delivered
  signoff_text: 'We have walked around this vehicle together. The photos and notes in this report accurately show its condition, including any existing damage, at the date, time and location shown.',
};

const insertDefault = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertDefault.run(k, v);

const cdb = tenancy.db; // the current company's database, for the helpers below
function getSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const row of cdb.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
  return out;
}

function saveSettings(obj) {
  const up = cdb.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (obj[key] !== undefined && obj[key] !== null) up.run(key, String(obj[key]).trim());
  }
  return getSettings();
}

module.exports = { db: tenancy.db, getSettings, saveSettings, DEFAULT_SETTINGS, tenancy };
