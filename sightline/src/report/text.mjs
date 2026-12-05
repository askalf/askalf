// The terminal report: incidents first, then every finding with its evidence, then the
// per-source, per-rule and per-host tables.
import { fmtDuration, fmtStamp, fmtTime, num, pct } from '../stats.mjs';

const CODES = { critical: '1;31', high: '31', medium: '33', low: '36', info: '2', ok: '32', dim: '2', bold: '1' };

export function renderText(r, { color = false, width = 100 } = {}) {
  const c = (k, s) => (color ? `\x1b[${CODES[k]}m${s}\x1b[0m` : s);
  const wrap = (s, indent) => {
    const words = s.split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      if (line && indent.length + line.length + 1 + w.length > width) {
        lines.push(line);
        line = w;
      } else line = line ? `${line} ${w}` : w;
    }
    if (line) lines.push(line);
    return lines.map((l) => indent + l).join('\n');
  };
  const when = (w) => (w ? (w.end - w.start < 6e4 ? `${fmtTime(w.start)}` : `${fmtTime(w.start)} to ${fmtTime(w.end)}`) : '');
  const byId = new Map(r.findings.map((f) => [f.id, f]));
  const s = r.summary;
  const out = [];

  out.push(c('bold', `sightline ${r.version}`) + c('dim', `  ${fmtStamp(r.window.start)} to ${fmtStamp(r.window.end)} UTC, ${fmtDuration(r.window.bucketMs)} buckets`));
  out.push('');
  const scoreColor = s.score >= 90 ? 'ok' : s.score >= 70 ? 'medium' : 'high';
  out.push(`  Trust score  ${c(scoreColor, c('bold', `${s.score}/100`))}`);
  if (s.coverage) out.push(`  Coverage     ${s.coverage.present} of ${s.coverage.expected} expected host/source pairs report (${pct(s.coverage.rate)})`);
  out.push(`  Telemetry    ${num(s.events)} events from ${s.hosts} hosts in ${s.sources} sources`);
  const counts = Object.entries(s.findings).filter(([, n]) => n).map(([k, n]) => c(k, `${n} ${k}`));
  out.push(`  Findings     ${counts.length ? counts.join('  ') : c('ok', 'none')}${s.incidents ? c('dim', `, in ${s.incidents} incident${s.incidents > 1 ? 's' : ''}`) : ''}`);

  if (r.incidents.length) {
    out.push('', c('bold', 'INCIDENTS'));
    for (const x of r.incidents) {
      out.push('');
      out.push(`  ${c('bold', x.id)} ${c(x.severity, x.severity.toUpperCase().padEnd(8))} ${x.title}`);
      const where = [x.hosts.slice(0, 8).join(', ') + (x.hosts.length > 8 ? ` and ${x.hosts.length - 8} more` : ''), when(x.window)].filter(Boolean).join('  ');
      if (where) out.push(c('dim', `     ${where}`));
      if (x.findings.length > 1) for (const id of x.findings) out.push(c('dim', `     ${id.padEnd(4)} ${byId.get(id).title}`));
    }
  }

  if (r.findings.length) {
    out.push('', c('bold', 'FINDINGS'));
    for (const f of r.findings) {
      out.push('');
      out.push(`  ${c('bold', f.id)} ${c(f.severity, f.severity.toUpperCase())} ${c('dim', `${f.kind}, confidence ${pct(f.confidence, 0)}${f.window ? `, ${when(f.window)} UTC` : ''}`)}`);
      out.push(wrap(f.title, '     '));
      if (f.summary) out.push(c('dim', wrap(f.summary, '     ')));
      for (const e of f.evidence) out.push(wrap(`- ${e}`, '       ').replace(/^ {7}- /, '     - '));
    }
  }

  out.push('', c('bold', 'SOURCES'));
  out.push(c('dim', `  ${'source'.padEnd(12)}${'score'.padStart(6)}${'events'.padStart(10)}${'hosts'.padStart(7)}   delay p50 / p95`));
  for (const x of r.sources)
    out.push(`  ${x.name.padEnd(12)}${String(x.score).padStart(6)}${num(x.events).padStart(10)}${String(x.hosts).padStart(7)}   ${x.lag ? `${fmtDuration(x.lag.p50)} / ${fmtDuration(x.lag.p95)}` : c('dim', 'no arrival time')}`);

  if (r.rules.length) {
    out.push('', c('bold', 'CORROBORATION'));
    for (const x of r.rules) {
      out.push(`  ${x.id}  ${x.rate == null ? c('dim', 'no events') : `${pct(x.rate)} of ${num(x.n)} matched, typical host ${pct(x.typicalHostRate)}`}`);
      out.push(c('dim', `     ${x.description}${x.unscoped ? `; ${num(x.unscoped)} from hosts ${x.to} never sees, left to coverage` : ''}`));
    }
  }

  const sources = r.sources.map((x) => x.name);
  const colW = Math.max(9, ...sources.map((x) => x.length + 2));
  const hostW = Math.max(10, ...r.hosts.map((h) => h.host.length + 2));
  const mark = { ok: c('ok', 'ok'), missing: c('high', 'MISSING'), silent: c('critical', 'SILENT'), degraded: c('medium', 'degraded'), none: c('dim', '.') };
  const plain = { ok: 'ok', missing: 'MISSING', silent: 'SILENT', degraded: 'degraded', none: '.' };
  out.push('', c('bold', 'HOSTS'));
  out.push(c('dim', `  ${'host'.padEnd(hostW)}${sources.map((x) => x.padEnd(colW)).join('')}score`));
  for (const h of r.hosts) {
    const cells = sources.map((x) => {
      const st = h.cells[x].status;
      return mark[st] + ' '.repeat(Math.max(1, colW - plain[st].length));
    });
    const tier = h.tier === 'crown' ? '*' : '';
    out.push(`  ${(h.host + tier).padEnd(hostW)}${cells.join('')}${String(h.score).padStart(5)}`);
  }
  if (r.hosts.some((h) => h.tier === 'crown')) out.push(c('dim', '  * crown-jewel tier'));
  return out.join('\n') + '\n';
}
