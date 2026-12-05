// Tamper: the telemetry reporting on itself being switched off, cleared or reconfigured.
import { finding } from '../finding.mjs';
import { matchRule } from '../match.mjs';
import { fmtStamp } from '../stats.mjs';

export function tamper(ctx) {
  const out = [];
  for (const rule of ctx.cfg.tamper) {
    const byHost = new Map();
    for (const e of ctx.events) if (matchRule(e, rule)) byHost.set(e.host, [...(byHost.get(e.host) ?? []), e]);
    for (const [host, hits] of byHost) {
      hits.sort((a, b) => a.ts - b.ts);
      out.push(
        finding({
          kind: 'tamper',
          severity: rule.severity ?? 'high',
          confidence: 0.9,
          title: `${rule.title} on ${host}${hits.length > 1 ? ` (${hits.length} times)` : ''}`,
          summary: rule.summary ?? 'An action that removes or weakens the evidence the other sources depend on. Confirm who did it and why.',
          hosts: [host],
          sources: [...new Set(hits.map((e) => e.source))],
          window: { start: hits[0].ts, end: hits.at(-1).ts },
          evidence: hits.slice(0, 5).map((e) => `${fmtStamp(e.ts)} UTC in ${e.source}${e.type ? ` (${e.type})` : ''}`),
          metrics: { rule: rule.id, count: hits.length, times: hits.map((e) => e.ts) },
        }),
      );
    }
  }
  return out;
}
