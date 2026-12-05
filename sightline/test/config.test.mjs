import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEvents, loadInventory, normHost, normalize, parseTime, resolveConfig } from '../src/config.mjs';
import { matchRule } from '../src/match.mjs';
import { BUILTIN_TAMPER } from '../src/rules.mjs';

const T = Date.parse('2026-12-04T02:47:00Z');

test('times in every common shape', () => {
  assert.equal(parseTime('2026-12-04T02:47:00Z'), T);
  assert.equal(parseTime('2026-12-04T02:47:00'), T, 'zoneless ISO is UTC');
  assert.equal(parseTime('2026-12-04 02:47:00'), T);
  assert.equal(parseTime(T / 1000), T, 'epoch seconds');
  assert.equal(parseTime(T), T, 'epoch milliseconds');
  assert.equal(parseTime(String(T / 1000)), T);
  assert.ok(Number.isNaN(parseTime('')));
  assert.ok(Number.isNaN(parseTime(null)));
});

test('hosts are compared without case or domain, and aliases apply', () => {
  assert.equal(normHost('WEB-01.corp.example'), 'web-01');
  assert.equal(normHost('10.0.3.11'), '10.0.3.11', 'an IP keeps its dots');
  assert.equal(normHost('Web-01.corp.example', { keepDomain: true }), 'web-01.corp.example');
  assert.equal(normHost('sqlprod', { aliases: { sqlprod: 'db-01' } }), 'db-01');
  assert.equal(normHost(''), null);
});

const cfg = resolveConfig({
  sources: {
    edr: { path: 'edr.jsonl', map: { ts: 'timestamp', host: 'device.name', type: 'event', seq: 'seq', ingest: 'ingested_at' } },
    winlog: { path: 'win.jsonl', map: { ts: '@timestamp', host: 'host.name', type: 'winlog.event_id' }, types: { 4624: 'logon' } },
  },
});

test('records are normalized through the source map', () => {
  const e = normalize({ timestamp: '2026-12-04T02:47:00Z', device: { name: 'WS-005' }, event: 'net.connect', seq: '17', ingested_at: 1764816430 }, cfg.sources.edr, cfg);
  assert.deepEqual([e.ts, e.host, e.type, e.seq, e.ingest], [T, 'ws-005', 'net.connect', 17, 1764816430000]);
  assert.equal(normalize({ device: { name: 'x' } }, cfg.sources.edr, cfg), 'noTs');
  assert.equal(normalize({ timestamp: T }, cfg.sources.edr, cfg), 'noHost');
  assert.equal(normalize({ '@timestamp': T, host: { name: 'a' }, winlog: { event_id: 4624 } }, cfg.sources.winlog, cfg).type, 'logon');
});

test('config errors name what is wrong', () => {
  assert.throws(() => resolveConfig({}), /at least one source/);
  assert.throws(() => resolveConfig({ sources: { a: { map: { ts: 't' } } } }), /map.ts and map.host/);
  assert.throws(() => resolveConfig({ sources: { a: { map: { ts: 't', host: 'h' } } }, corroborate: [{ id: 'r', from: { source: 'a' }, to: { source: 'b' } }] }), /to.source must name a source/);
});

test('files load line by line and bad lines are counted, not fatal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sightline-'));
  writeFileSync(
    join(dir, 'edr.jsonl'),
    [
      JSON.stringify({ timestamp: '2026-12-04T00:00:00Z', device: { name: 'a' }, event: 'x' }),
      '{"timestamp": "2026-12-04T00:01',
      '',
      JSON.stringify({ device: { name: 'a' } }),
      JSON.stringify({ timestamp: '2026-12-04T00:02:00Z', device: { name: 'b' }, event: 'x' }),
    ].join('\n'),
  );
  writeFileSync(join(dir, 'win.jsonl'), '');
  writeFileSync(join(dir, 'inv.json'), JSON.stringify([{ host: 'A.corp', tier: 'crown' }]));
  const { events, stats } = await loadEvents(cfg, dir);
  assert.equal(events.length, 2);
  assert.deepEqual(stats.edr, { lines: 4, events: 2, badJson: 1, noTs: 1, noHost: 0 });
  assert.deepEqual(loadInventory({ ...cfg, inventory: 'inv.json' }, dir), [{ host: 'a', tier: 'crown' }]);
});

test('built-in tamper rules match the shapes shippers produce', () => {
  const hit = (raw, type = null) => BUILTIN_TAMPER.filter((r) => matchRule({ raw, type }, r)).map((r) => r.id);
  assert.deepEqual(hit({ winlog: { event_id: 1102, channel: 'Security' } }), ['win-security-log-cleared']);
  assert.deepEqual(hit({ EventID: '1102' }), ['win-security-log-cleared']);
  assert.deepEqual(hit({ eventSource: 'cloudtrail.amazonaws.com', eventName: 'StopLogging' }), ['aws-cloudtrail-stopped']);
  assert.deepEqual(hit({ winlog: { event_id: 16, channel: 'Microsoft-Windows-Sysmon/Operational' } }), ['sysmon-config-changed']);
  assert.deepEqual(hit({ winlog: { event_id: 16, channel: 'System' } }), [], 'event 16 outside Sysmon is something else');
  assert.deepEqual(hit({ type: 'DAEMON_END' }), ['linux-auditd-stopped']);
  assert.deepEqual(hit({}, 'sensor.stopped'), ['sensor-stopped']);
  assert.deepEqual(hit({ winlog: { event_id: 4624 } }), []);
});
