// dBase III (.dbf) files — the table format CIECA EMS estimate files use (CCC ONE, Mitchell and others read and write them).
// No packages: a DBF is a 32-byte header, one 32-byte descriptor per field, then fixed-width records.
//   writeDbf(fields, records) → Buffer      fields: [{ name, type: 'C'|'N'|'D'|'L', len, dec }]
//   readDbf(buf) → { fields, records }      (used to read a real CCC export and copy its exact layout)

const pad = (s, n) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length));
const lpad = (s, n) => (s.length >= n ? s.slice(-n) : ' '.repeat(n - s.length) + s);

// one value → the fixed-width text DBF stores for it
function cell(f, v) {
  const len = f.len;
  if (v === null || v === undefined || v === '') return ' '.repeat(len);
  switch (f.type) {
    case 'N': case 'F': {
      const n = Number(v);
      if (!Number.isFinite(n)) return ' '.repeat(len);
      let s = n.toFixed(f.dec || 0);
      if (s.length > len) s = n.toFixed(0);
      if (s.length > len) throw new Error(`${f.name}: ${v} doesn't fit in ${len} characters`);
      return lpad(s, len);
    }
    case 'D': {
      // YYYYMMDD, from "2026-11-24", a Date or "20261124"
      const d = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
      const m = d.match(/(\d{4})-?(\d{2})-?(\d{2})/);
      return m ? m[1] + m[2] + m[3] : ' '.repeat(8);
    }
    case 'M': return /^\d+$/.test(String(v)) && Number(v) > 0 ? lpad(String(v), len) : ' '.repeat(len); // block number in the .dbt
    case 'L': return v === true || /^(t|y|1|true|yes)$/i.test(String(v)) ? 'T' : 'F';
    default: {
      // plain text: DBF is single-byte; keep it to printable Latin-1
      const s = String(v).replace(/[\r\n\t]+/g, ' ').replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
      return pad(s, len);
    }
  }
}

function writeDbf(fields, records, date = new Date()) {
  for (const f of fields) {
    if (!/^[A-Z0-9_]{1,10}$/i.test(f.name)) throw new Error(`Bad DBF field name "${f.name}"`);
    if (f.type === 'D') f.len = 8;
    if (f.type === 'L') f.len = 1;
  }
  const recLen = 1 + fields.reduce((t, f) => t + f.len, 0);
  const headLen = 32 + 32 * fields.length + 1;
  const buf = Buffer.alloc(headLen + recLen * records.length + 1, 0x20);
  buf.fill(0, 0, headLen);
  buf[0] = fields.some(f => f.type === 'M') ? 0x8B : 0x03; // dBase IV with memo (as CCC writes the VEH table) / dBase III
  buf[1] = date.getFullYear() - 1900; buf[2] = date.getMonth() + 1; buf[3] = date.getDate();
  buf.writeUInt32LE(records.length, 4);
  buf.writeUInt16LE(headLen, 8);
  buf.writeUInt16LE(recLen, 10);
  fields.forEach((f, i) => {
    const o = 32 + i * 32;
    buf.write(f.name.toUpperCase(), o, 10, 'latin1');
    buf.write(f.type, o + 11, 1, 'latin1');
    buf[o + 16] = f.len;
    buf[o + 17] = f.dec || 0;
  });
  buf[headLen - 1] = 0x0D;
  records.forEach((r, ri) => {
    let o = headLen + ri * recLen;
    buf[o++] = 0x20; // not deleted
    for (const f of fields) { buf.write(cell(f, r[f.name]), o, f.len, 'latin1'); o += f.len; }
  });
  buf[buf.length - 1] = 0x1A;
  return buf;
}

function readDbf(buf) {
  const n = buf.readUInt32LE(4), headLen = buf.readUInt16LE(8), recLen = buf.readUInt16LE(10);
  const fields = [];
  for (let o = 32; o + 32 <= headLen && buf[o] !== 0x0D; o += 32) {
    const name = buf.toString('latin1', o, o + 11).replace(/\0.*$/, '').trim();
    fields.push({ name, type: String.fromCharCode(buf[o + 11]), len: buf[o + 16], dec: buf[o + 17] });
  }
  const records = [];
  for (let i = 0; i < n; i++) {
    let o = headLen + i * recLen;
    if (o + recLen > buf.length) break;
    const deleted = buf[o++] === 0x2A;
    const r = {};
    for (const f of fields) {
      const raw = buf.toString('latin1', o, o + f.len); o += f.len;
      const t = raw.trim();
      r[f.name] = f.type === 'N' || f.type === 'F' ? (t === '' ? null : Number(t)) : f.type === 'L' ? (t === '' || t === '?' ? null : /[TY]/i.test(t)) : f.type === 'D' ? (/^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : null) : t;
    }
    if (!deleted) records.push(r);
  }
  return { fields, records };
}

// dBase IV memo file (.dbt), the way CCC ONE writes it: a 512-byte header (next free block, the 8-character file
// name, block size 512), then each memo in its own run of blocks: FF FF 08 00, length (text + 8), text.
function writeDbt(name, texts) {
  const blocks = [], parts = [];
  let next = 1;
  for (const t of texts) {
    const body = Buffer.from(String(t).replace(/[\u2013\u2014]/g, '-').replace(/[^\x0D\x20-\x7E\xA0-\xFF]/g, ''), 'latin1');
    const len = body.length + 8, nb = Math.ceil(len / 512), b = Buffer.alloc(nb * 512, 0);
    b[0] = 0xFF; b[1] = 0xFF; b[2] = 0x08; b[3] = 0x00; b.writeUInt32LE(len, 4); body.copy(b, 8);
    blocks.push(next); parts.push(b); next += nb;
  }
  const head = Buffer.alloc(512, 0);
  head.writeUInt32LE(next, 0); head.write(String(name).slice(0, 8), 8, 8, 'latin1'); head.writeUInt16LE(512, 20);
  return { dbt: Buffer.concat([head, ...parts]), blocks };
}
// a table whose memo (M) fields hold text: → { dbf, dbt } (dbt only when the table has memo fields)
function writeTable(fields, records, name, date) {
  const memo = fields.filter(f => f.type === 'M');
  if (!memo.length) return { dbf: writeDbf(fields, records, date), dbt: null };
  const texts = [], rows = records.map(r => { const o = { ...r }; for (const f of memo) { const t = r[f.name]; if (t) { texts.push(t); o[f.name] = '#' + (texts.length - 1); } else o[f.name] = null; } return o; });
  const { dbt, blocks } = writeDbt(name, texts);
  for (const r of rows) for (const f of memo) if (typeof r[f.name] === 'string') r[f.name] = blocks[Number(r[f.name].slice(1))];
  return { dbf: writeDbf(fields, rows, date), dbt };
}
const readMemo = (dbt, block) => { const o = Number(block) * (dbt.readUInt16LE(20) || 512); if (!(o > 0) || o + 8 > dbt.length) return null; return dbt.toString('latin1', o + 8, o + dbt.readUInt32LE(o + 4)); };

module.exports = { writeDbf, readDbf, writeDbt, writeTable, readMemo };
