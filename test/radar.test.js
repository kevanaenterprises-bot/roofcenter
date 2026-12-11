// Storm replay: which radar and which frames (src/radar.js)
const test = require('node:test');
const assert = require('node:assert');
const { thin, nexradsByDistance, productsFor, stamp } = require('../src/radar');

test('frames are thinned to one every ~4 minutes, sorted, without duplicates', () => {
  const ts = ['2026-09-01T00:06Z', '2026-09-01T00:02Z', '2026-09-01T00:03Z', '2026-09-01T00:02Z', '2026-09-01T00:08Z', '2026-09-01T00:10Z', 'junk'];
  assert.deepStrictEqual(thin(ts), ['2026-09-01T00:02Z', '2026-09-01T00:06Z', '2026-09-01T00:10Z']);
});
test('the nearest NEXRAD wins; the composite and airport TDWRs are skipped', () => {
  const radars = [{ id: 'USCOMP', type: 'COMPOSITE', lat: 42.5, lon: -95 }, { id: 'PHX', type: 'TWDR', lat: 33.42, lon: -112.16 },
    { id: 'FSX', type: 'NEXRAD', lat: 34.574, lon: -111.198, name: 'Flagstaff' }, { id: 'IWA', type: 'NEXRAD', lat: 33.289, lon: -111.67, name: 'Phoenix' }];
  const r = nexradsByDistance(radars, { lat: 33.55, lng: -112.15 });
  assert.deepStrictEqual(r.map(x => x.id), ['IWA', 'FSX']);
  assert.ok(r[0].km > 40 && r[0].km < 60);
});
test('super-res N0B from March 2022, N0Q before; tile stamps are UTC minutes', () => {
  assert.deepStrictEqual(productsFor('2026-10-21'), ['N0B', 'N0Q']);
  assert.deepStrictEqual(productsFor('2021-06-01'), ['N0Q']);
  assert.strictEqual(stamp('2026-10-21T22:30Z'), '202610212230');
});

test("storm cells: only this radar's cells with some chance of hail (or rotation) are kept", () => {
  const { cellsFrom } = require('../src/radar');
  const f = (nexrad, storm_id, poh, max_size, extra = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-112.0872378647178, 33.614237437426894] },
    properties: { nexrad, storm_id, azimuth: 313, range: 53, tvs: 'NONE', meso: 'NONE', posh: 70, poh, max_size, vil: 67, max_dbz: 70, top: 37.2, drct: 211, sknt: 37, valid: '2026-10-21T22:30:18Z', ...extra } });
  const gj = { type: 'FeatureCollection', features: [f('IWA', 'J5', 100, 2.5, { meso: '1' }), f('IWA', 'I6', 0, 0), f('IWA', 'X5', 20, 0.01, { tvs: 'TVS' }), f('FSX', 'A1', 100, 2)] };
  const cells = cellsFrom(gj, 'IWA');
  assert.deepStrictEqual(cells.map(c => c.id), ['J5', 'X5']);
  assert.deepStrictEqual(cells[0], { id: 'J5', lat: 33.6142, lng: -112.0872, poh: 100, posh: 70, size: 2.5, dbz: 70, top: 37.2, from: 211, kt: 37, tvs: null, meso: '1', valid: '2026-10-21T22:30:18Z' });
});

test('close-up tiles: only a real radar, frame minute and map tile go to the hail service', () => {
  const { closeupQuery, CLOSE_URL, CLOSEUP_ZOOM } = require('../src/radar');
  const q = o => closeupQuery(new URLSearchParams(o));
  assert.strictEqual(q({ radar: 'tlx', t: '202405230004', z: '13', x: '1867', y: '3239' }), 'radar=TLX&t=202405230004&z=13&x=1867&y=3239');
  assert.strictEqual(q({ radar: 'TLX', t: '202405230004', z: '7', x: '1', y: '1' }), null);          // too far out
  assert.strictEqual(q({ radar: 'TLX', t: '202405230004', z: '13', x: '8192', y: '1' }), null);      // no such tile
  assert.strictEqual(q({ radar: 'TLX', t: '2024-05-23', z: '13', x: '1', y: '1' }), null);
  assert.strictEqual(q({ radar: 'TLX/../x', t: '202405230004', z: '13', x: '1', y: '1' }), null);
  assert.strictEqual(q({ radar: 'TLX', t: '202413230004', z: '13', x: '1', y: '1' }), null);         // month 13
  assert.ok(CLOSEUP_ZOOM >= 8 && CLOSE_URL.includes('{ts}') && CLOSE_URL.includes('{z}'));
});
