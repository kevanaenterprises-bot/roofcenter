// VIN tools: clean up a scanned/typed VIN, check its check digit, and look it up in the free NHTSA vPIC decoder.
const { db } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS vin_cache (vin TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`);

const VIN_RE = /[A-HJ-NPR-Z0-9]{17}/;
// Barcodes sometimes add a leading "I" (imported) or extra characters; O/Q/I are never in a VIN
function clean(raw) {
  let s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length === 18 && s[0] === 'I') s = s.slice(1);
  const pickFrom = str => { // every 17-character window; prefer one whose check digit works
    const wins = [];
    for (let i = 0; i + 17 <= str.length; i++) { const w = str.slice(i, i + 17); if (VIN_RE.test(w) && w.length === 17 && /^[A-HJ-NPR-Z0-9]{17}$/.test(w)) wins.push(w); }
    return wins.find(checkDigitOk) || (str.length === 17 ? wins[0] : wins[wins.length - 1]) || null;
  };
  return pickFrom(s) || pickFrom(s.replace(/O/g, '0').replace(/[IQ]/g, '1'));
}
const TRANS = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
const W = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
function checkDigitOk(vin) {
  let sum = 0;
  for (let i = 0; i < 17; i++) { const c = vin[i]; sum += (/\d/.test(c) ? Number(c) : TRANS[c]) * W[i]; }
  const r = sum % 11;
  return vin[8] === (r === 10 ? 'X' : String(r));
}
const title = s => String(s || '').toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(Bmw|Gmc|Ram|Mini|Vw|Suv|Awd|Fwd|Rwd|4wd)\b/g, w => w.toUpperCase());

async function decode(raw) {
  const vin = clean(raw);
  if (!vin) return { ok: false, error: "That doesn't look like a 17-character VIN." };
  const valid = checkDigitOk(vin);
  const hit = db.prepare('SELECT data FROM vin_cache WHERE vin = ?').get(vin);
  if (hit) return JSON.parse(hit.data);
  const base = process.env.VPIC_URL || 'https://vpic.nhtsa.dot.gov/api/vehicles';
  let r;
  try {
    const res = await fetch(`${base}/DecodeVinValues/${vin}?format=json`, { signal: AbortSignal.timeout(9000) });
    if (!res.ok) throw new Error('lookup service returned ' + res.status);
    r = (await res.json()).Results?.[0] || {};
  } catch (e) {
    return { ok: false, vin, check_digit_ok: valid, error: `Couldn't reach the VIN lookup right now (${e.message}). The VIN was still saved.` };
  }
  const engine = [r.DisplacementL && Number(r.DisplacementL).toFixed(1) + 'L', r.EngineCylinders && r.EngineCylinders + '-cyl', r.FuelTypePrimary && r.FuelTypePrimary !== 'Gasoline' ? r.FuelTypePrimary : ''].filter(Boolean).join(' ');
  const out = {
    ok: !!(r.Make && r.ModelYear), vin, check_digit_ok: valid,
    year: r.ModelYear ? Number(r.ModelYear) : null, make: title(r.Make) || null, model: r.Model || null, trim: r.Trim || r.Series || null,
    body: r.BodyClass || null, engine: engine || null, drive: r.DriveType || null, doors: r.Doors ? Number(r.Doors) : null,
    plant: [title(r.PlantCity), r.PlantCountry && title(r.PlantCountry)].filter(Boolean).join(', ') || null,
  };
  if (!out.ok) out.error = (r.ErrorText || '').split(';')[0] || 'No vehicle found for that VIN.';
  else db.prepare('INSERT OR REPLACE INTO vin_cache (vin, data) VALUES (?, ?)').run(vin, JSON.stringify(out));
  return out;
}
module.exports = { clean, checkDigitOk, decode };
