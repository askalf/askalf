// Sequence: agents that number their events (most EDR and log forwarders do) say exactly how many
// they sent. A gap in the numbers is events that left the sensor and never arrived, which tells
// loss in transit apart from a sensor that simply stopped. A number that falls back is a restart.
import { finding } from '../finding.mjs';
import { fmtDuration, fmtStamp, fmtTime, num, pct } from '../stats.mjs';

// A fall in the sequence of more than this is a restart; smaller ones are reordering. Half the
// count so far for a young agent, so one restarted after a hundred events is still caught.
const restartDrop = (top) => Math.min(500, Math.max(20, top / 2));

export function sequence(ctx) {
  const out = [];
  const { cfg } = ctx;
  for (const src of Object.values(cfg.sources)) {
    if (!src.map.seq) continue;
    const byHost = new Map();
    for (const e of ctx.bySource.get(src.name)) if (e.seq !== undefined) byHost.set(e.host, [...(byHost.get(e.host) ?? []), e]);
    for (const [host, evs] of [...byHost].sort()) {
      evs.sort((a, b) => a.ts - b.ts || a.seq - b.seq);
      const segments = [[evs[0]]];
      const restarts = [];
      let top = evs[0].seq;
      for (let i = 1; i < evs.length; i++) {
        const prev = segments.at(-1);
        if (evs[i].seq < top - restartDrop(top)) {
          restarts.push({ at: evs[i].ts, from: top, to: evs[i].seq, lastBefore: prev.at(-1).ts });
          segments.push([evs[i]]);
          top = evs[i].seq;
        } else {
          prev.push(evs[i]);
          top = Math.max(top, evs[i].seq);
        }
      }
      let missing = 0;
      let dupes = 0;
      let total = 0;
      const gaps = [];
      for (const seg of segments) {
        const sorted = [...seg].sort((a, b) => a.seq - b.seq);
        total += sorted.length;
        for (let i = 1; i < sorted.length; i++) {
          const d = sorted[i].seq - sorted[i - 1].seq;
          if (d === 0) dupes++;
          else if (d > 1) {
            missing += d - 1;
            gaps.push({ start: sorted[i - 1].ts, end: sorted[i].ts, missing: d - 1 });
          }
        }
      }
      if (missing) {
        gaps.sort((a, b) => a.start - b.start);
        const spans = [];
        for (const g of gaps) {
          const s = spans.at(-1);
          if (s && g.start <= s.end + cfg.minGapMs) {
            s.end = Math.max(s.end, g.end);
            s.missing += g.missing;
            s.gaps++;
          } else spans.push({ ...g, gaps: 1 });
        }
        spans.sort((a, b) => b.missing - a.missing);
        const frac = missing / (missing + total);
        const top = spans[0];
        out.push(
          finding({
            kind: 'seq-gap',
            severity: missing >= 100 || frac >= 0.01 ? 'high' : missing >= 10 ? 'medium' : 'low',
            confidence: 0.95,
            title: `${num(missing)} ${src.name} events from ${host} were sent and never arrived`,
            summary: `The agent's own sequence numbers skip ${num(missing)} values (${pct(frac, 2)} of what it sent). The sensor was running; its events were lost between the agent and here.`,
            hosts: [host],
            sources: [src.name],
            window: { start: top.start, end: top.end },
            evidence: spans
              .slice(0, 5)
              .map((s) => `${fmtTime(s.start)} to ${fmtTime(s.end)} UTC: ${num(s.missing)} missing across ${s.gaps} gap${s.gaps > 1 ? 's' : ''}.`),
            metrics: { missing, received: total, lossRate: frac, spans: spans.length },
          }),
        );
      }
      if (dupes >= 10) {
        out.push(
          finding({
            kind: 'seq-duplicate',
            severity: 'low',
            confidence: 0.9,
            title: `${num(dupes)} ${src.name} events from ${host} arrived twice`,
            summary: 'Duplicates inflate counts and can double-fire threshold alerts. Usually a forwarder retrying without idempotence.',
            hosts: [host],
            sources: [src.name],
            metrics: { duplicates: dupes },
          }),
        );
      }
      for (const r of restarts) {
        out.push(
          finding({
            kind: 'agent-restart',
            severity: 'low',
            confidence: 0.85,
            title: `${src.name} agent on ${host} restarted its sequence at ${fmtTime(r.at)}`,
            summary: 'Sequence numbers fell back, so the agent restarted or was reinstalled. Normal after an update or reboot; suspicious next to a silence or a tamper event.',
            hosts: [host],
            sources: [src.name],
            window: { start: r.lastBefore, end: r.at },
            evidence: [
              `Last event before: ${fmtStamp(r.lastBefore)} UTC at sequence ${num(r.from)}; first after: ${fmtStamp(r.at)} UTC at sequence ${num(r.to)}.`,
              `Nothing from this agent for ${fmtDuration(r.at - r.lastBefore)} in between.`,
            ],
            metrics: { at: r.at, from: r.from, to: r.to },
          }),
        );
      }
    }
  }
  return out;
}
