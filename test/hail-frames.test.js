// Storm replay's hail size per frame (src/hail.js hailFrames): asks the hail service only for frames it doesn't have,
// keeps finished frames, and asks again for ones too recent to be final.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-hailframes-'));
process.env.HAIL_URL = 'http://hail.test';
const test = require('node:test');
const assert = require('node:assert');
const { hailFrames, frameKey } = require('../src/hail');

const box = [33, -112.5, 34, -111.5];
let calls = [];
global.fetch = async url => {
  const u = new URL(url); calls.push(u.searchParams.get('at').split(','));
  const frames = u.searchParams.get('at').split(',').map(at => at.endsWith('22:34:00Z') ? { at, error: 'no NOAA hail file within 4 minutes of this time' }
    : { at, valid: at, max_in: 1.75, features: [{ type: 'Feature', properties: { tier: 3 }, geometry: null }] });
  return { ok: true, json: async () => ({ frames }) };
};

test('frame times from the radar list are normalised', () => {
  assert.strictEqual(frameKey('2026-10-21T22:30Z'), '2026-10-21T22:30:00Z');
  assert.strictEqual(frameKey('nope'), null);
});

test('only missing frames go to the hail service; finished ones are kept', async () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const a = await hailFrames(['2026-10-21T22:30:00Z', '2026-10-21T22:34:00Z'], box, now);
  assert.strictEqual(a['2026-10-21T22:30:00Z'].max_in, 1.75);
  assert.match(a['2026-10-21T22:34:00Z'].error, /no NOAA hail file/);
  assert.deepStrictEqual(calls, [['2026-10-21T22:30:00Z', '2026-10-21T22:34:00Z']]);
  calls = [];
  const b = await hailFrames(['2026-10-21T22:30:00Z', '2026-10-21T22:34:00Z', '2026-10-21T22:38:00Z'], box, now);
  assert.deepStrictEqual(calls, [['2026-10-21T22:38:00Z']]);
  assert.strictEqual(Object.keys(b).length, 3);
});

test('a frame from the last few minutes is asked for again (NOAA may still be adding to it)', async () => {
  calls = [];
  const now = Date.parse('2026-12-10T18:10:00Z');
  await hailFrames(['2026-12-10T18:00:00Z'], box, now);
  await hailFrames(['2026-12-10T18:00:00Z'], box, now);
  assert.strictEqual(calls.length, 2);
});

// ---- Hail at one house (tap a door) ----
const { pointIn, cellOf, timelineFor, latestStormNear } = require('../src/hail');
const { db } = require('../src/db');
const grid = (() => { // 50×50 grid of the ½° square 33.5–34.0, -112.5–-112.0, 0.01° spots
  const t = { top: 34.0, left: -112.5, dlat: 0.01, dlon: 0.01, rows: 50, cols: 50, size: Array(2500).fill(0), at: Array(2500).fill(-1), start: '2026-10-21T12:00:00Z', max_in: 1.75 };
  t.size[10 * 50 + 20] = 125; t.at[10 * 50 + 20] = 154;  // 1.25" at 14:34Z
  t.size[11 * 50 + 21] = 175; t.at[11 * 50 + 21] = 150;  // 1.75" next door at 14:30Z
  return t;
})();

test('hail at a house, and the biggest within about half a mile', () => {
  const r = pointIn(grid, 34.0 - 0.105, -112.5 + 0.205);  // inside row 10, col 20
  assert.deepStrictEqual(r, { size: 1.25, at: '2026-10-21T14:34:00Z', near_size: 1.75, near_at: '2026-10-21T14:30:00Z' });
  const far = pointIn(grid, 33.6, -112.1);
  assert.deepStrictEqual(far, { size: 0, at: null, near_size: 0, near_at: null });
  assert.deepStrictEqual(cellOf(33.51, -112.07), [33.5, -112.5]);
});

test('a finished storm day is worked out once per ½° square, then kept', async () => {
  let n = 0;
  global.fetch = async url => { n++; assert.match(url, /\/timeline\?start=.*&bbox=33.5,-112.5,34,-112/); return { ok: true, json: async () => grid }; };
  const a = await timelineFor('2026-10-21', [33.5, -112.5], Date.parse('2026-12-10T00:00:00Z'));
  const b = await timelineFor('2026-10-21', [33.5, -112.5], Date.parse('2026-12-10T00:00:00Z'));
  assert.strictEqual(n, 1); assert.strictEqual(a.max_in, 1.75); assert.deepStrictEqual(a, b);
});

test('with no day picked, the latest storm with ¾"+ reports within 25 miles is used', () => {
  db.exec(`CREATE TABLE IF NOT EXISTS storm_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, valid TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
    size REAL, city TEXT, county TEXT, state TEXT, source TEXT, remark TEXT)`);
  const ins = db.prepare('INSERT INTO storm_reports (day, valid, lat, lng, size) VALUES (?, ?, ?, ?, ?)');
  ins.run('2026-10-21', '2026-10-21T22:34:00Z', 33.55, -112.15, 1.75);   // Phoenix
  ins.run('2026-11-02', '2026-11-02T22:00:00Z', 33.6, -112.2, 0.5);      // too small
  ins.run('2026-11-20', '2026-11-20T22:00:00Z', 35.47, -97.52, 2.0);     // Oklahoma City
  assert.strictEqual(latestStormNear(33.5, -112.1, '2026-12-10'), '2026-10-21');
  assert.strictEqual(latestStormNear(35.4, -97.6, '2026-12-10'), '2026-11-20');
  assert.strictEqual(latestStormNear(40, -100, '2026-12-10'), null);
});
