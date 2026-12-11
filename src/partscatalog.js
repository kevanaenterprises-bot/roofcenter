// Parts catalog — every part the shop has bought, read off the parts receipts kept with customer jobs.
//
// When a receipt (photo or PDF) is added to a job cost of type "Parts", the AI service Penny uses (OmniRoute via
// OMNI_API_KEY; OpenAI only if OmniRoute isn't set up — src/ai.js) reads it and each part line becomes a catalog row: part, part #, qty, price, vendor and
// date, with the job # and the car's year / make / model / VIN copied from the job. Photos are sent as images; PDFs are
// read as text (scans go through OCR first when OCR_URL is set). The Parts page → Parts catalog also has a button that
// reads every parts receipt not read yet, and each row can be fixed or deleted by hand.
// PARTS_AI_MODEL overrides the model (default auto/vision:free on OmniRoute — OMNI_VISION_MODEL — or gpt-4o-mini on OpenAI).
const zlib = require('node:zlib');

const money = v => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(/[$,\s]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };
const text = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };

// OmniRoute first (a vision model that can read receipt photos), OpenAI only when OmniRoute isn't set up — src/ai.js
const aiConfig = () => require('./ai').aiConfig({ vision: true, model: process.env.PARTS_AI_MODEL || undefined });

const PROMPT = `You read auto parts receipts and invoices for a paintless dent repair / collision shop.
Return ONLY a JSON object, no other text:
{"vendor": string|null, "date": "YYYY-MM-DD"|null, "invoice_no": string|null,
 "items": [{"description": string, "part_number": string|null, "qty": number|null, "unit_price": number|null, "total": number|null}],
 "tax": number|null, "total": number|null}
Rules:
- One item per part line on the receipt. Use the part name as printed, cleaned up into plain words (e.g. "Front bumper cover", "LH headlamp assembly").
- part_number is the OEM or aftermarket part number exactly as printed (no spaces added), or null.
- unit_price is the price for one; total is the line total (qty × unit price). Numbers only, no $ signs. Credits/returns are negative.
- Do NOT list sales tax, shipping, delivery, environmental fees or the invoice total as items. Core charges ARE items.
- If the image is not a receipt or nothing can be read, return {"items": []}.`;

async function askAi(ai, content) {
  const body = { model: ai.model, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content }], max_tokens: 2000, temperature: 0 };
  if (ai.openai) body.response_format = { type: 'json_object' };
  const r = await fetch(ai.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ai.key}`, 'Content-Type': 'application/json', 'HTTP-Referer': process.env.APP_URL || 'https://dentcenter.app', 'X-Title': 'Roof Center parts receipts' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw new Error(`AI service ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  const data = await r.json();
  const out = data.choices?.[0]?.message?.content || '';
  const m = out.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("The AI didn't return a parts list");
  return JSON.parse(m[0]);
}

// PDF → plain text lines (scans go through OCR when it's set up)
async function pdfToText(buf) {
  const { pdfText, pdfRows } = require('./pdftext');
  const inflate = b => { try { return zlib.inflateSync(b); } catch { try { return zlib.inflateRawSync(b); } catch { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } } };
  const rowsOf = async b => pdfRows(await pdfText(new Uint8Array(b), inflate));
  let rows = await rowsOf(buf).catch(() => []);
  if (!rows.length) {
    const { ocrPdf } = require('./ocr');
    const o = await ocrPdf(buf).catch(() => null);
    if (o) rows = await rowsOf(o).catch(() => []);
  }
  return rows.map(r => r.cells.map(c => c.s).join('   ')).join('\n').slice(0, 30000);
}

// The receipt's parts as plain rows
function normalize(res) {
  const items = (Array.isArray(res?.items) ? res.items : []).map(it => {
    const qty = money(it.qty), unit = money(it.unit_price);
    let total = money(it.total);
    if (total === null && unit !== null) total = Math.round(unit * (qty || 1) * 100) / 100;
    return { description: text(it.description, 200), part_number: text(it.part_number, 60)?.replace(/\s+/g, '') || null, qty, unit_price: unit, total };
  }).filter(it => (it.description || it.part_number) && !(!it.part_number && /^(sales\s*)?tax\b|^(shipping|freight|delivery|subtotal|total)\b/i.test(it.description || '')));
  const d = String(res?.date || '');
  return { vendor: text(res?.vendor, 120), date: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null, invoice_no: text(res?.invoice_no, 60), items };
}

const MAKES = { ACURA: 'Acura', AUDI: 'Audi', BMW: 'BMW', BUICK: 'Buick', CADILLAC: 'Cadillac', CHEVY: 'Chevrolet', CHEVROLET: 'Chevrolet', CHRYSLER: 'Chrysler',
  DODGE: 'Dodge', FIAT: 'Fiat', FORD: 'Ford', GENESIS: 'Genesis', GMC: 'GMC', HONDA: 'Honda', HYUNDAI: 'Hyundai', INFINITI: 'Infiniti', JAGUAR: 'Jaguar', JEEP: 'Jeep',
  KIA: 'Kia', LEXUS: 'Lexus', LINCOLN: 'Lincoln', MAZDA: 'Mazda', MERCEDES: 'Mercedes-Benz', 'MERCEDES-BENZ': 'Mercedes-Benz', MINI: 'Mini', MITSUBISHI: 'Mitsubishi',
  NISSAN: 'Nissan', PORSCHE: 'Porsche', RAM: 'Ram', RIVIAN: 'Rivian', SUBARU: 'Subaru', TESLA: 'Tesla', TOYOTA: 'Toyota', VOLKSWAGEN: 'Volkswagen', VW: 'Volkswagen', VOLVO: 'Volvo' };

// the car on a job: year / make / model from the job, or pulled out of the job's vehicle text ("2021 WHITE TOYOTA CAMRY")
function jobCar(job) {
  let year = job.cust_year || null, make = job.cust_make || null, model = job.cust_model || null;
  if ((!year || !make) && job.vehicle) {
    // "2023 WHITE HYUNDAI ELANTRA": the year, then the make, and whatever follows the make is the model
    const words = String(job.vehicle).replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean);
    const yi = words.findIndex(w => /^(19[5-9]\d|20\d\d)$/.test(w));
    if (!year && yi >= 0) year = Number(words[yi]);
    const mi = words.findIndex(w => MAKES[w.toUpperCase()]);
    if (!make && mi >= 0) { make = MAKES[words[mi].toUpperCase()]; if (!model) model = words.slice(mi + 1).join(' ') || null; }
  }
  // "TOYOTA" → "Toyota", "RAV4" / "CR-V" / "F-150" stay in capitals
  const word = w => (/[\d-]/.test(w) || (w.length <= 3 && !/^(fit|rio|one|neo|kia)$/i.test(w)) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase());
  const tidy = s => s ? String(s).trim().split(/\s+/).map(word).join(' ') : null;
  if (make && MAKES[String(make).trim().toUpperCase()]) make = MAKES[String(make).trim().toUpperCase()];
  return { year, make: MAKES[String(make || '').toUpperCase()] || tidy(make), model: tidy(model), vin: job.cust_vin || null, job_no: job.job_no || String(1000 + job.id) };
}


module.exports = function partsCatalog({ db, route, send, readBody, HttpError, storage, STAFF, changed = () => {}, deleted = () => {} }) {
  db.exec(`CREATE TABLE IF NOT EXISTS parts_catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
    job_cost_id INTEGER REFERENCES job_costs(id) ON DELETE SET NULL,
    receipt_file_id INTEGER REFERENCES receipt_files(id) ON DELETE SET NULL,
    job_no TEXT, year INTEGER, make TEXT, model TEXT, vin TEXT,
    description TEXT, part_number TEXT, qty REAL, unit_price REAL, total REAL,
    vendor TEXT, invoice_no TEXT, date TEXT,
    source TEXT NOT NULL DEFAULT 'receipt',          -- receipt | manual
    edited_by TEXT, created_by_name TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_parts_catalog_vehicle ON parts_catalog(make, year, model);
  CREATE INDEX IF NOT EXISTS idx_parts_catalog_file ON parts_catalog(receipt_file_id);
  CREATE INDEX IF NOT EXISTS idx_parts_catalog_job ON parts_catalog(job_id);
  CREATE TABLE IF NOT EXISTS receipt_reads (
    receipt_file_id INTEGER PRIMARY KEY REFERENCES receipt_files(id) ON DELETE CASCADE,
    status TEXT NOT NULL,                            -- reading | done | error
    items INTEGER, error TEXT, model TEXT,
    read_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );`);

  // Unread parts receipts (photos/PDFs on a job cost of type Parts that haven't been read yet)
  //   retry: also the ones that failed before (otherwise a receipt that can't be read is only tried again by hand)
  const unreadSql = (retry = false) => `SELECT rf.* FROM receipt_files rf JOIN job_costs c ON c.id = rf.job_cost_id
    WHERE c.category = 'parts' AND NOT EXISTS (SELECT 1 FROM receipt_reads rr WHERE rr.receipt_file_id = rf.id AND rr.status IN (${retry ? "'done', 'reading'" : "'done', 'reading', 'error'"})) ORDER BY rf.id`;
  const unreadCount = (retry = false) => db.prepare(`SELECT COUNT(*) n FROM (${unreadSql(retry)})`).get().n;
  const reading = new Set();

  // Read one receipt file into the catalog (replaces whatever an earlier read of it put there)
  async function readReceipt(fileId, who = 'Receipt reader') {
    if (reading.has(fileId)) return { skipped: true };
    const f = db.prepare('SELECT * FROM receipt_files WHERE id = ?').get(fileId);
    if (!f || !f.job_cost_id) throw new HttpError(404, 'Receipt not found');
    const cost = db.prepare('SELECT * FROM job_costs WHERE id = ?').get(f.job_cost_id);
    const job = cost && db.prepare('SELECT * FROM jobs WHERE id = ?').get(cost.job_id);
    if (!job) throw new HttpError(404, 'Job not found for this receipt');
    const ai = aiConfig();
    if (!ai) throw new HttpError(503, 'Receipt reading needs OMNI_API_KEY (OmniRoute) set in Railway');
    reading.add(fileId);
    db.prepare("INSERT INTO receipt_reads (receipt_file_id, status, model) VALUES (?, 'reading', ?) ON CONFLICT(receipt_file_id) DO UPDATE SET status = 'reading', error = NULL, model = excluded.model, read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").run(f.id, ai.model);
    try {
      const buf = await storage.get(f.storage_key);
      const car = jobCar(job);
      const intro = `Receipt for job ${car.job_no}${car.year || car.make ? ` on a ${[car.year, car.make, car.model].filter(Boolean).join(' ')}` : ''}. Vendor entered by the shop: ${cost.vendor || 'unknown'}. Amount entered: $${cost.amount}.`;
      let content;
      if (f.mime === 'application/pdf') {
        const t = await pdfToText(buf);
        if (!t.trim()) throw new Error('No text could be read from this PDF (a scan with OCR not set up?)');
        content = `${intro}\n\nReceipt text:\n${t}`;
      } else content = [{ type: 'text', text: intro }, { type: 'image_url', image_url: { url: `data:${f.mime};base64,${Buffer.from(buf).toString('base64')}` } }];
      const r = normalize(await askAi(ai, content));
      const ins = db.prepare(`INSERT INTO parts_catalog (job_id, job_cost_id, receipt_file_id, job_no, year, make, model, vin, description, part_number, qty, unit_price, total, vendor, invoice_no, date, source, created_by_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'receipt', ?)`);
      const gone = db.prepare("SELECT id FROM parts_catalog WHERE receipt_file_id = ? AND source = 'receipt'").all(f.id).map(x => x.id), added = [];
      db.exec('BEGIN');
      try {
        db.prepare("DELETE FROM parts_catalog WHERE receipt_file_id = ? AND source = 'receipt'").run(f.id);
        for (const it of r.items) added.push(Number(ins.run(job.id, cost.id, f.id, car.job_no, car.year, car.make, car.model, car.vin, it.description, it.part_number, it.qty, it.unit_price, it.total,
          r.vendor || cost.vendor || null, r.invoice_no, r.date || cost.date, who).lastInsertRowid));
        db.prepare("UPDATE receipt_reads SET status = 'done', items = ?, error = NULL WHERE receipt_file_id = ?").run(r.items.length, f.id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      gone.forEach(id => deleted(id)); added.forEach(id => changed(id));
      return { items: r.items.length };
    } catch (e) {
      console.error(`[parts receipt ${f.id}]`, e.message);
      db.prepare("UPDATE receipt_reads SET status = 'error', error = ? WHERE receipt_file_id = ?").run(String(e.message).slice(0, 300), f.id);
      return { error: e.message };
    } finally { reading.delete(fileId); }
  }

  // Called after a receipt is uploaded to a job cost: parts receipts are read in the background
  function receiptAdded(fileId) {
    const row = db.prepare('SELECT c.category FROM receipt_files rf JOIN job_costs c ON c.id = rf.job_cost_id WHERE rf.id = ?').get(fileId);
    if (row?.category === 'parts' && aiConfig()) readReceipt(fileId).catch(e => console.error('[parts receipt]', e.message));
  }

  const rowOut = r => ({ ...r, receipt_url: r.receipt_file_id ? `/api/receipt-files/${r.receipt_file_id}` : null, receipt_pdf: r.mime === 'application/pdf' });
  route('GET', '/api/parts-catalog', STAFF, (req, res, p, me, url) => {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const where = [], args = [];
    if (q) { where.push("LOWER(COALESCE(pc.description,'') || ' ' || COALESCE(pc.part_number,'') || ' ' || COALESCE(pc.make,'') || ' ' || COALESCE(pc.model,'') || ' ' || COALESCE(pc.year,'') || ' ' || COALESCE(pc.vendor,'') || ' ' || COALESCE(pc.job_no,'')) LIKE ?"); args.push(`%${q}%`); }
    for (const k of ['make', 'model']) { const v = url.searchParams.get(k); if (v) { where.push(`pc.${k} = ? COLLATE NOCASE`); args.push(v); } }
    const y = Number(url.searchParams.get('year')); if (y) { where.push('pc.year = ?'); args.push(y); }
    const rows = db.prepare(`SELECT pc.*, rf.mime FROM parts_catalog pc LEFT JOIN receipt_files rf ON rf.id = pc.receipt_file_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY COALESCE(pc.date, pc.created_at) DESC, pc.id DESC LIMIT 3000`).all(...args).map(rowOut);
    const ai = aiConfig();
    const unread = unreadCount();
    const errors = db.prepare(`SELECT rr.receipt_file_id, rr.error, j.job_no, j.id job_id FROM receipt_reads rr JOIN receipt_files rf ON rf.id = rr.receipt_file_id
      JOIN job_costs c ON c.id = rf.job_cost_id JOIN jobs j ON j.id = c.job_id WHERE rr.status = 'error' ORDER BY rr.receipt_file_id DESC LIMIT 50`).all();
    send(res, 200, { rows, unread, errors, ai: !!ai, makes: db.prepare("SELECT DISTINCT make FROM parts_catalog WHERE make IS NOT NULL ORDER BY make").all().map(r => r.make) });
  });
  // Read the parts receipts not read yet, a few at a time (the page calls this until nothing is left)
  route('POST', '/api/parts-catalog/read', STAFF, async (req, res, p, me) => {
    const b = await readBody(req);
    if (b.receipt_file_id) return send(res, 200, { ...(await readReceipt(Number(b.receipt_file_id), me.name)), left: unreadCount() });
    if (!aiConfig()) throw new HttpError(503, 'Receipt reading needs OMNI_API_KEY (OmniRoute) set in Railway');
    const retry = !!b.retry_errors;
    const files = db.prepare(`${unreadSql(retry)} LIMIT 5`).all();
    let items = 0, read = 0, failed = 0;
    for (const f of files) { const r = await readReceipt(f.id, me.name); if (r.error) failed++; else if (!r.skipped) { read++; items += r.items; } }
    const left = unreadCount(retry);
    send(res, 200, { read, failed, items, left });
  });
  const FIELDS = { description: v => text(v, 200), part_number: v => text(v, 60), qty: money, unit_price: money, total: money, vendor: v => text(v, 120),
    date: v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null), year: v => { const n = Number(v); return n >= 1950 && n <= 2100 ? Math.round(n) : null; },
    make: v => text(v, 40), model: v => text(v, 60), vin: v => text(v, 20)?.toUpperCase() || null, job_no: v => text(v, 20), invoice_no: v => text(v, 60) };
  route('POST', '/api/parts-catalog', STAFF, async (req, res, p, me) => {
    const b = await readBody(req), row = {};
    for (const [k, f] of Object.entries(FIELDS)) row[k] = f(b[k]);
    if (!row.description && !row.part_number) throw new HttpError(400, 'Enter the part');
    if (row.job_no) { const j = db.prepare('SELECT * FROM jobs WHERE job_no = ?').get(row.job_no); if (j) { row.job_id = j.id; const car = jobCar(j); for (const k of ['year', 'make', 'model', 'vin']) if (!row[k]) row[k] = car[k]; } }
    if (row.total === null && row.unit_price !== null) row.total = Math.round(row.unit_price * (row.qty || 1) * 100) / 100;
    row.source = 'manual'; row.created_by_name = me.name;
    const cols = Object.keys(row);
    const id = db.prepare(`INSERT INTO parts_catalog (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => row[c])).lastInsertRowid;
    changed(Number(id));
    send(res, 201, { id: Number(id) });
  });
  route('PATCH', '/api/parts-catalog/:id', STAFF, async (req, res, p, me) => {
    const r = db.prepare('SELECT * FROM parts_catalog WHERE id = ?').get(Number(p.id));
    if (!r) throw new HttpError(404, 'Part not found');
    const b = await readBody(req), set = {};
    for (const [k, f] of Object.entries(FIELDS)) if (k in b) set[k] = f(b[k]);
    if (!Object.keys(set).length) return send(res, 200, r);
    set.edited_by = me.name;
    db.prepare(`UPDATE parts_catalog SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), r.id);
    changed(r.id);
    send(res, 200, db.prepare('SELECT * FROM parts_catalog WHERE id = ?').get(r.id));
  });
  route('DELETE', '/api/parts-catalog/:id', STAFF, (req, res, p) => {
    if (!db.prepare('DELETE FROM parts_catalog WHERE id = ?').run(Number(p.id)).changes) throw new HttpError(404, 'Part not found');
    deleted(Number(p.id));
    send(res, 200, { ok: true });
  });

  return { readReceipt, receiptAdded };
};
module.exports.normalize = normalize;
module.exports.jobCar = jobCar;
