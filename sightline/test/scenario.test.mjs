// The demo day, held to its ground truth: every injected fault found, nothing else reported,
// and the same estate with no faults stays silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scenario } from '../demo/scenario.mjs';
import { analyze } from '../src/analyze.mjs';
import { eventsFrom, resolveConfig } from '../src/config.mjs';
import { judge } from './truth.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'sightline.mjs');

function analyzeScenario(opts) {
  const s = scenario(opts);
  const cfg = resolveConfig(s.config);
  const { events, stats } = eventsFrom(cfg, s.records);
  return { s, r: analyze(events, cfg, { inventory: s.inventory, loadStats: stats }) };
}

for (const seed of [1, 2, 3, 7, 11]) {
  test(`seed ${seed}: every injected fault is found and nothing else is reported`, () => {
    const { s, r } = analyzeScenario({ seed });
    const { missed, unexplained } = judge(r, s.truth);
    assert.deepEqual(missed.map((t) => `${t.kind} ${t.hosts ?? t.sources}`), []);
    assert.deepEqual(unexplained.map((f) => `${f.severity} ${f.title}`), []);
  });
}

test('the intrusion is the worst incident, and its story holds together', () => {
  const { r } = analyzeScenario({ seed: 7 });
  const top = r.incidents[0];
  assert.equal(top.severity, 'critical');
  assert.deepEqual(top.hosts, ['ws-005']);
  const fs = top.findings.map((id) => r.findings.find((f) => f.id === id));
  assert.deepEqual(fs.map((f) => f.kind).sort(), ['agent-restart', 'corroboration', 'silence', 'tamper']);
  const silence = fs.find((f) => f.kind === 'silence');
  assert.equal(silence.metrics.state, 'active');
  assert.ok(silence.evidence.some((e) => /firewall saw ws-005 \d+ times .*normal volume/.test(e)), 'the intruder traffic is called out');
});

for (const seed of [1, 2, 3]) {
  test(`seed ${seed}, clean: no findings, full score`, () => {
    const { r } = analyzeScenario({ seed, clean: true });
    assert.deepEqual(r.findings.map((f) => f.title), []);
    assert.equal(r.summary.score, 100);
  });
}

test('the CLI writes the demo, its reports, and fails the build on request', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sightline-demo-'));
  const bad = spawnSync(process.execPath, [BIN, 'demo', dir, '--format', 'none', '--fail-on', 'critical'], { encoding: 'utf8' });
  assert.equal(bad.status, 2, bad.stderr);
  for (const f of ['edr.jsonl', 'firewall.jsonl', 'idp.jsonl', 'winlog.jsonl', 'inventory.json', 'sightline.json', 'truth.json', 'report.html', 'report.json']) assert.ok(existsSync(join(dir, f)), f);
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  assert.equal(report.summary.findings.critical, 2);

  const text = spawnSync(process.execPath, [BIN, 'analyze', join(dir, 'sightline.json'), '--no-color'], { encoding: 'utf8' });
  assert.equal(text.status, 0);
  assert.match(text.stdout, /I1 CRITICAL edr went silent on ws-005/);

  const clean = mkdtempSync(join(tmpdir(), 'sightline-clean-'));
  const ok = spawnSync(process.execPath, [BIN, 'demo', clean, '--clean', '--format', 'none', '--fail-on', 'low'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);

  const usage = spawnSync(process.execPath, [BIN, 'analyze'], { encoding: 'utf8' });
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /needs a config file/);
});
