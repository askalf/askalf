import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtDuration, mad, median, parseDuration, poissonCdf, poissonSf, quantile, topWindows, wilson } from '../src/stats.mjs';

const close = (a, b, rel = 1e-6) => assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-300), `${a} vs ${b}`);

test('Poisson tails match exact values', () => {
  close(poissonCdf(0, 2), Math.exp(-2));
  close(poissonCdf(2, 2), Math.exp(-2) * (1 + 2 + 2));
  close(poissonSf(3, 2), 1 - Math.exp(-2) * 5);
  assert.equal(poissonCdf(-1, 3), 0);
  assert.equal(poissonSf(0, 3), 1);
});

test('Poisson tails keep precision far out', () => {
  // A long silence: expected 500 events, saw none.
  close(Math.log(poissonCdf(0, 500)), -500, 1e-9);
  // 40 misses where 0.5 were expected.
  const p = poissonSf(40, 0.5);
  assert.ok(p > 0 && p < 1e-60, String(p));
});

test('Wilson interval brackets the rate', () => {
  const [lo, hi] = wilson(95, 100);
  assert.ok(lo < 0.95 && hi > 0.95 && lo > 0.88 && hi < 0.98);
  assert.deepEqual(wilson(0, 0), [0, 1]);
});

test('robust summaries', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(mad([1, 1, 2, 2, 4, 6, 9]), 1);
});

test('topWindows finds disjoint best windows and passes over refused ones', () => {
  const s = [-1, 3, 4, -3, -3, 2, 2, -5, 0.5];
  const all = topWindows(s, () => true);
  assert.deepEqual(all.map((w) => [w.from, w.to, w.score]), [[1, 2, 7], [5, 6, 4], [8, 8, 0.5]]);
  // Refusing the strongest still lets the next through.
  const some = topWindows(s, (w) => w.from !== 1);
  assert.deepEqual(some.map((w) => [w.from, w.to]), [[5, 6], [8, 8]]);
});

test('durations', () => {
  assert.equal(parseDuration('5m'), 300_000);
  assert.equal(parseDuration('1.5h'), 5_400_000);
  assert.equal(parseDuration(42), 42);
  assert.throws(() => parseDuration('5 minutes'), /not a duration/);
  assert.equal(fmtDuration(9_000_000), '2h30m');
  assert.equal(fmtDuration(-95_000), '-1m35s');
  assert.equal(fmtDuration(0), '0s');
});
