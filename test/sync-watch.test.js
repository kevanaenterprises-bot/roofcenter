const test = require('node:test');
const assert = require('node:assert');
const { problems, decide, OUT_AFTER, IN_AFTER, REMIND } = require('../src/sync-watch')._test;

const T = Date.parse('2026-12-10T19:00:00Z'); // noon in Arizona
const iso = ms => new Date(ms).toISOString();

test('a push that failed once is not a problem until it has kept failing 15 minutes', () => {
  const st = {};
  const s = { lastOut: iso(T - 3600e3), lastIn: iso(T), lastError: `${iso(T)} Exception: cell O18` };
  assert.deepStrictEqual(problems(s, st, T), []);
  const later = T + OUT_AFTER;
  const p = problems({ ...s, lastIn: iso(later), lastError: `${iso(later)} Exception: cell O18` }, st, later);
  assert.strictEqual(p.length, 1); assert.strictEqual(p[0].key, 'out'); assert.match(p[0].text, /cell O18/);
});

test('a successful push after the error clears the outbound problem', () => {
  const st = { outBadSince: T - 2 * OUT_AFTER };
  assert.deepStrictEqual(problems({ lastOut: iso(T), lastIn: iso(T), lastError: `${iso(T - 60e3)} boom` }, st, T), []);
  assert.strictEqual(st.outBadSince, 0);
  // a soft note written with the success (same moment) doesn't count as failing
  assert.deepStrictEqual(problems({ lastOut: iso(T), lastIn: iso(T), lastError: `${iso(T)} The sheet refused …` }, {}, T), []);
});

test('nothing in from the sheet for 30 minutes is a problem', () => {
  assert.deepStrictEqual(problems({ lastIn: iso(T - IN_AFTER + 60e3) }, {}, T), []);
  const p = problems({ lastIn: iso(T - IN_AFTER) }, {}, T);
  assert.strictEqual(p[0].key, 'in');
});

test('warn once, remind every 4 hours, all-clear when fixed', () => {
  const st = {}, found = [{ key: 'out', text: 'x' }];
  assert.deepStrictEqual(decide(found, st, T).map(s => [s.kind, s.email, s.push]), [['start', true, true]]);
  assert.deepStrictEqual(decide(found, st, T + 5 * 60e3), []);
  assert.deepStrictEqual(decide(found, st, T + REMIND).map(s => s.kind), ['remind']);
  assert.deepStrictEqual(decide([], st, T + REMIND + 5 * 60e3).map(s => [s.kind, s.key]), [['clear', 'out']]);
  assert.deepStrictEqual(decide([], st, T + REMIND + 10 * 60e3), []);
});

test('overnight: email right away, phone notification held until 6 AM', () => {
  const night = Date.parse('2026-12-10T09:17:00Z'); // 2:17 AM Arizona
  const st = {}, found = [{ key: 'in', text: 'x' }];
  assert.deepStrictEqual(decide(found, st, night).map(s => [s.kind, s.email, s.push]), [['start', true, false]]);
  assert.deepStrictEqual(decide(found, st, night + 3600e3), []); // 3:17 AM
  const six = Date.parse('2026-12-10T13:00:00Z'); // 6:00 AM Arizona
  assert.deepStrictEqual(decide(found, st, six).map(s => [s.kind, s.email, s.push]), [['remind', false, true]]);
  assert.deepStrictEqual(decide(found, st, six + 5 * 60e3), []);
});
