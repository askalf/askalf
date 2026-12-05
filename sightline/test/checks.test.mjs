// Each check on a small estate built to show exactly one thing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.mjs';
import { eventsFrom, resolveConfig } from '../src/config.mjs';
import { renderHtml } from '../src/report/html.mjs';
import { renderText } from '../src/report/text.mjs';

const START = Date.parse('2026-12-04T00:00:00Z');
const S = 1e3;
const M = 6e4;
const H = 36e5;
const MAP = { ts: 't', host: 'h', type: 'k', seq: 's', ingest: 'i' };
const src = (extra = {}) => ({ map: MAP, ...extra });
const window = (hours) => ({ start: new Date(START).toISOString(), end: new Date(START + hours * H).toISOString() });

function run(raw, records, inventory = []) {
  const cfg = resolveConfig(raw);
  const { events, stats } = eventsFrom(cfg, records);
  return analyze(events, cfg, { inventory, loadStats: stats });
}
// One event every `every` ms from `from` to `to`, minus any time in `gaps`.
function series(host, { from = START, to, every = 30 * S, gaps = [], make = () => ({}) }) {
  const out = [];
  for (let t = from, i = 0; t < to; t += every, i++) if (!gaps.some(([a, b]) => t >= a && t < b)) out.push({ t, h: host, k: 'x', ...make(t, i) });
  return out;
}
const kinds = (r) => r.findings.map((f) => f.kind).sort();

test('sequence numbers: loss in transit, restarts and duplicates', () => {
  const recs = [];
  let seq = 0;
  for (let t = START; t < START + 2 * H; t += 30 * S) {
    seq++;
    if (seq >= 50 && seq <= 80) continue; // sent, never arrived
    recs.push({ t, h: 'a', k: 'x', s: seq });
    if (seq >= 10 && seq <= 25) recs.push({ t, h: 'a', k: 'x', s: seq }); // delivered twice
  }
  for (let t = START + 2 * H + 10 * M, s = 1; t < START + 3 * H; t += 30 * S) recs.push({ t, h: 'a', k: 'x', s: s++ });
  const r = run({ window: window(3), sources: { edr: src() } }, { edr: recs });
  const gap = r.findings.find((f) => f.kind === 'seq-gap');
  assert.equal(gap.metrics.missing, 31);
  assert.equal(r.findings.find((f) => f.kind === 'seq-duplicate').metrics.duplicates, 16);
  const restart = r.findings.find((f) => f.kind === 'agent-restart');
  assert.equal(restart.metrics.from, 240);
  assert.equal(restart.metrics.to, 1);
});

test('corroboration: a break in one host, at the time it happened', () => {
  const ids = (h) => (t) => ({ id: `${h}-${t}` });
  const from = ['h1', 'h2', 'h3', 'h4'].flatMap((h) => series(h, { to: START + 6 * H, make: ids(h) }));
  const to = ['h1', 'h2', 'h3', 'h4'].flatMap((h) =>
    series(h, { to: START + 6 * H, gaps: h === 'h2' ? [[START + 2 * H, START + 3 * H]] : [], make: ids(h) }).map((e) => ({ ...e, t: e.t + 2 * S })),
  );
  const r = run(
    { window: window(6), sources: { a: src(), b: src() }, corroborate: [{ id: 'a-in-b', from: { source: 'a' }, to: { source: 'b' }, match: ['host', 'raw.id'], within: '1m' }] },
    { a: from, b: to },
  );
  const c = r.findings.filter((f) => f.kind === 'corroboration');
  assert.equal(c.length, 1);
  assert.deepEqual(c[0].hosts, ['h2']);
  assert.equal(c[0].window.start, START + 2 * H);
  assert.equal(c[0].window.end, START + 3 * H);
  assert.equal(c[0].metrics.unmatched, 120);
  assert.equal(r.rules[0].typicalHostRate, 1);
});

test('corroboration: a clock off by more than the match window is reported as a clock, not as loss', () => {
  const ids = (h) => (t) => ({ id: `${h}-${t}` });
  const hosts = ['h1', 'h2', 'h3'];
  const from = hosts.flatMap((h) => series(h, { to: START + 3 * H, make: ids(h) }));
  const to = hosts.flatMap((h) => series(h, { to: START + 3 * H, make: ids(h) }).map((e) => ({ ...e, t: e.t + (h === 'h1' ? 5 * M : S) })));
  const r = run(
    { window: window(3), sources: { a: src(), b: src() }, corroborate: [{ from: { source: 'a' }, to: { source: 'b' }, match: ['host', 'raw.id'], within: '2m' }] },
    { a: from, b: to },
  );
  assert.deepEqual(kinds(r), ['clock-skew']);
  const k = r.findings[0];
  assert.deepEqual(k.hosts, ['h1']);
  assert.equal(k.severity, 'high');
  assert.equal(k.metrics.offsetMs, 5 * M);
});

test('corroboration: a steady offset inside the match window is still named', () => {
  const ids = (h) => (t) => ({ id: `${h}-${t}` });
  const hosts = ['h1', 'h2', 'h3'];
  const from = hosts.flatMap((h) => series(h, { to: START + 3 * H, make: ids(h) }));
  const to = hosts.flatMap((h) => series(h, { to: START + 3 * H, make: ids(h) }).map((e) => ({ ...e, t: e.t + (h === 'h3' ? -75 * S : S) })));
  const r = run({ window: window(3), sources: { a: src(), b: src() }, corroborate: [{ from: { source: 'a' }, to: { source: 'b' }, match: ['host', 'raw.id'] }] }, { a: from, b: to });
  assert.deepEqual(kinds(r), ['clock-skew']);
  assert.equal(r.findings[0].severity, 'medium');
  assert.equal(r.findings[0].metrics.offsetMs, -76 * S);
  assert.match(r.findings[0].title, /h3: a timestamps run 1m16s ahead of b/);
});

test('coverage: missing, dark and unknown hosts', () => {
  const r = run(
    { window: window(1), sources: { a: src(), b: src() } },
    { a: [...series('x', { to: START + H }), ...series('z', { to: START + H })], b: [] },
    [
      { host: 'x', expect: ['a', 'b'], tier: 'crown' },
      { host: 'y', expect: ['a'] },
    ],
  );
  assert.deepEqual(kinds(r), ['coverage-dark', 'coverage-missing', 'coverage-unknown']);
  const missing = r.findings.find((f) => f.kind === 'coverage-missing');
  assert.deepEqual([missing.hosts, missing.sources, missing.severity], [['x'], ['b'], 'high']);
  assert.deepEqual(r.findings.find((f) => f.kind === 'coverage-unknown').hosts, ['z']);
  assert.deepEqual(r.summary.coverage, { expected: 3, present: 1, rate: 1 / 3 });
});

test('silence: a sensor quiet while the host is busy, and a host that is simply off', () => {
  const hosts = ['n-1', 'n-2', 'n-3', 'n-4'];
  const gapA = { 'n-1': [[START + H, START + 2 * H]], 'n-2': [[START + 3 * H, START + 4 * H]] };
  const gapB = { 'n-2': [[START + 3 * H, START + 4 * H]] };
  const r = run(
    { window: window(6), sources: { a: src(), b: src() } },
    {
      a: hosts.flatMap((h) => series(h, { to: START + 6 * H, gaps: gapA[h] ?? [] })),
      b: hosts.flatMap((h) => series(h, { to: START + 6 * H, every: 45 * S, gaps: gapB[h] ?? [] })),
    },
  );
  assert.deepEqual(kinds(r), ['host-offline', 'silence']);
  const s = r.findings.find((f) => f.kind === 'silence');
  assert.deepEqual([s.hosts, s.sources, s.severity, s.metrics.state], [['n-1'], ['a'], 'high', 'active']);
  assert.deepEqual([s.window.start, s.window.end], [START + H, START + 2 * H]);
  const off = r.findings.find((f) => f.kind === 'host-offline');
  assert.deepEqual([off.hosts, off.severity, off.sources.sort()], [['n-2'], 'info', ['a', 'b']]);
});

test('silence and a tamper event on the same host become one critical incident', () => {
  const hosts = ['n-1', 'n-2', 'n-3'];
  const cleared = { t: START + H - 5 * M, h: 'n-1', k: '1102', winlog: { event_id: 1102 } };
  const r = run(
    { window: window(4), sources: { edr: src(), win: src() } },
    {
      edr: hosts.flatMap((h) => series(h, { to: START + 4 * H, gaps: h === 'n-1' ? [[START + H, START + 2 * H]] : [] })),
      win: [...hosts.flatMap((h) => series(h, { to: START + 4 * H, every: 60 * S })), cleared],
    },
  );
  const silence = r.findings.find((f) => f.kind === 'silence');
  const tamper = r.findings.find((f) => f.kind === 'tamper');
  assert.equal(silence.severity, 'critical');
  assert.ok(silence.links.includes(tamper.id));
  assert.equal(r.incidents.length, 1);
  assert.match(r.incidents[0].title, /^edr went silent on n-1 for 1h while the host stayed active, after: Windows Security event log cleared$/);
});

test('lag: a stretch of late arrivals', () => {
  const recs = series('a', {
    to: START + 4 * H,
    make: (t) => ({ i: t + (t >= START + 2 * H && t < START + 3 * H ? 30 * M : 5 * S) }),
  });
  const r = run({ window: window(4), maxLag: '10m', sources: { s: src() } }, { s: recs });
  assert.deepEqual(kinds(r), ['lag']);
  assert.deepEqual([r.findings[0].window.start, r.findings[0].window.end], [START + 2 * H, START + 3 * H]);
  assert.equal(r.findings[0].severity, 'low');
});

test('a clean estate has nothing to say and scores 100', () => {
  const hosts = ['n-1', 'n-2', 'n-3'];
  const r = run({ window: window(4), sources: { a: src(), b: src() } }, { a: hosts.flatMap((h) => series(h, { to: START + 4 * H })), b: hosts.flatMap((h) => series(h, { to: START + 4 * H, every: 50 * S })) });
  assert.deepEqual(r.findings, []);
  assert.equal(r.summary.score, 100);
  assert.match(renderText(r), /Findings {5}none/);
  assert.match(renderHtml(r), /Every source reported, agreed and arrived on time/);
});

test('reports escape what the logs contain', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const r = run({ window: window(1), sources: { a: src({ expectEveryHost: true }), b: src() } }, { a: series('ok', { to: START + H }), b: series(evil, { to: START + H }) });
  const html = renderHtml(r);
  assert.ok(r.findings.some((f) => f.hosts.includes(evil)));
  assert.ok(!html.includes('<img'), 'host name rendered as markup');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});
