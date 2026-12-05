#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { analyzeFile, renderHtml, renderText, SEVERITY, VERSION } from '../src/index.mjs';
import { scenario } from '../demo/scenario.mjs';

const HELP = `sightline ${VERSION}: can you trust your security telemetry?

Usage:
  sightline analyze <config.json> [options]
  sightline demo [dir] [--seed N] [--clean]

analyze reads the sources a config names and reports where they went silent, stopped agreeing,
lost events, arrived late, or were tampered with.

Options:
  --json <file>       also write the full report as JSON
  --html <file>       also write a self-contained HTML report
  --format <f>        what to print: text (default), json or none
  --fail-on <level>   exit 2 if any finding is at least this severe: ${SEVERITY.slice(1).join(', ')}
  --no-color          plain text output

demo writes a day of synthetic telemetry from 24 hosts with known faults into dir
(default ./sightline-demo), with its config and ground truth, then analyzes it.
--clean writes the same day with no faults, as a control.
`;

function fail(msg) {
  process.stderr.write(`sightline: ${msg}\n`);
  process.exit(1);
}

async function report(configPath, opts) {
  const r = await analyzeFile(configPath);
  if (opts.json) writeFileSync(opts.json, JSON.stringify(r, null, 2));
  if (opts.html) writeFileSync(opts.html, renderHtml(r));
  const format = opts.format ?? 'text';
  if (format === 'json') process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else if (format === 'text') process.stdout.write(renderText(r, { color: opts.color && process.stdout.isTTY && !process.env.NO_COLOR, width: Math.min(process.stdout.columns || 100, 110) }));
  else if (format !== 'none') fail(`unknown --format ${format}`);
  if (opts['fail-on']) {
    const at = SEVERITY.indexOf(opts['fail-on']);
    if (at < 0) fail(`unknown --fail-on level ${opts['fail-on']}`);
    if (r.findings.some((f) => SEVERITY.indexOf(f.severity) >= at)) process.exitCode = 2;
  }
}

function writeDemo(dir, { seed, clean }) {
  mkdirSync(dir, { recursive: true });
  const s = scenario({ seed, clean });
  for (const [name, recs] of Object.entries(s.records))
    writeFileSync(join(dir, `${name}.jsonl`), recs.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  writeFileSync(join(dir, 'inventory.json'), JSON.stringify(s.inventory, null, 2) + '\n');
  writeFileSync(join(dir, 'sightline.json'), JSON.stringify(s.config, null, 2) + '\n');
  writeFileSync(join(dir, 'truth.json'), JSON.stringify(s.truth, null, 2) + '\n');
  return join(dir, 'sightline.json');
}

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    json: { type: 'string' },
    html: { type: 'string' },
    format: { type: 'string' },
    'fail-on': { type: 'string' },
    'no-color': { type: 'boolean' },
    seed: { type: 'string' },
    clean: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
  },
});
opts.color = !opts['no-color'];
const [cmd, arg] = positionals;

try {
  if (opts.version) process.stdout.write(`${VERSION}\n`);
  else if (opts.help || !cmd) process.stdout.write(HELP);
  else if (cmd === 'analyze') {
    if (!arg) fail('analyze needs a config file: sightline analyze sightline.json');
    await report(arg, opts);
  } else if (cmd === 'demo') {
    const dir = resolve(arg ?? 'sightline-demo');
    const config = writeDemo(dir, { seed: opts.seed ? Number(opts.seed) : 7, clean: !!opts.clean });
    opts.json ??= join(dir, 'report.json');
    opts.html ??= join(dir, 'report.html');
    await report(config, opts);
    process.stderr.write(`\nWrote the demo data, config and ground truth to ${dir}\nReports: ${opts.html} and ${opts.json}\n`);
  } else fail(`unknown command ${cmd}; see sightline --help`);
} catch (e) {
  fail(e.message);
}
