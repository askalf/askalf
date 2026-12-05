// Timing: how late events arrive, and events stamped later than they arrived. A detection that
// fires 40 minutes after the fact is a blind spot for 40 minutes; a clock that runs ahead breaks
// every timeline it touches.
import { finding } from '../finding.mjs';
import { fmtDuration, fmtTime, num, quantile, topWindows } from '../stats.mjs';

const maxOf = (xs) => xs.reduce((m, x) => (x > m ? x : m), -Infinity);

export function timing(ctx) {
  const out = [];
  const { cfg, B, bucketMs } = ctx;
  ctx.lagStats = {};
  for (const src of Object.values(cfg.sources)) {
    if (!src.map.ingest) continue;
    const evs = ctx.bySource.get(src.name).filter((e) => Number.isFinite(e.ingest));
    if (!evs.length) continue;
    const lags = evs.map((e) => e.ingest - e.ts);
    ctx.lagStats[src.name] = { p50: quantile(lags, 0.5), p95: quantile(lags, 0.95), max: maxOf(lags) };

    const perBucket = Array.from({ length: B }, () => []);
    for (const e of evs) perBucket[ctx.bucketOf(e.ts)].push(e.ingest - e.ts);
    const p95 = perBucket.map((l) => (l.length ? quantile(l, 0.95) : NaN));
    const score = p95.map((v) => (Number.isNaN(v) ? 0 : v > cfg.maxLagMs ? 1 : -1));
    for (const w of topWindows(score, (w) => w.to - w.from + 1 >= 2)) {
      const inside = perBucket.slice(w.from, w.to + 1).flat();
      const worst = maxOf(inside);
      const t = { start: ctx.timeOf(w.from), end: ctx.timeOf(w.to + 1) };
      out.push(
        finding({
          kind: 'lag',
          severity: quantile(inside, 0.95) > 3 * cfg.maxLagMs ? 'medium' : 'low',
          confidence: 0.95,
          title: `${src.name} events arrived up to ${fmtDuration(worst)} late for ${fmtDuration(t.end - t.start)}`,
          summary: `Anything that alerts on ${src.name} was blind for that long. Usual delay is ${fmtDuration(ctx.lagStats[src.name].p50)}.`,
          sources: [src.name],
          window: t,
          evidence: [
            `Between ${fmtTime(t.start)} and ${fmtTime(t.end)} UTC, 95% of ${num(inside.length)} events arrived within ${fmtDuration(quantile(inside, 0.95))}, against a limit of ${fmtDuration(cfg.maxLagMs)}.`,
            `Across the whole window: median ${fmtDuration(ctx.lagStats[src.name].p50)}, 95th percentile ${fmtDuration(ctx.lagStats[src.name].p95)}.`,
          ],
          metrics: { p95Ms: quantile(inside, 0.95), maxMs: worst },
          series: { kind: 'lag', label: `${src.name} 95th percentile delay per ${fmtDuration(bucketMs)}, minutes`, obs: p95.map((v) => (Number.isNaN(v) ? 0 : v / 6e4)), exp: new Array(B).fill(cfg.maxLagMs / 6e4), from: w.from, to: w.to },
        }),
      );
    }

    // Stamped after it arrived: the source clock runs ahead.
    const byHost = new Map();
    for (const e of evs) if (e.ts - e.ingest > cfg.futureToleranceMs) byHost.set(e.host, [...(byHost.get(e.host) ?? []), e.ts - e.ingest]);
    for (const [host, ahead] of byHost) {
      const n = ctx.bySource.get(src.name).filter((e) => e.host === host).length;
      if (ahead.length < 10 && ahead.length / n < 0.01) continue;
      out.push(
        finding({
          kind: 'future-timestamp',
          severity: 'medium',
          confidence: 0.9,
          title: `${host}'s ${src.name} clock runs ahead: events stamped up to ${fmtDuration(maxOf(ahead))} after they arrived`,
          summary: `${num(ahead.length)} of ${num(n)} events carry a time later than when they were received. The sensor's clock is wrong, so its place in any timeline is too.`,
          hosts: [host],
          sources: [src.name],
          evidence: [`Median: stamped ${fmtDuration(quantile(ahead, 0.5))} after arrival.`],
          metrics: { count: ahead.length, of: n, medianAheadMs: quantile(ahead, 0.5) },
        }),
      );
    }
  }
  return out;
}

// Records the loader could not use.
export function readability(stats = {}) {
  const out = [];
  for (const [source, st] of Object.entries(stats)) {
    const bad = st.badJson + st.noTs + st.noHost;
    if (!bad) continue;
    const frac = bad / st.lines;
    const parts = [
      st.badJson && `${num(st.badJson)} not valid JSON`,
      st.noTs && `${num(st.noTs)} without a readable time`,
      st.noHost && `${num(st.noHost)} without a host`,
    ].filter(Boolean);
    out.push(
      finding({
        kind: 'unreadable',
        severity: frac >= 0.01 ? 'medium' : 'low',
        confidence: 1,
        title: `${num(bad)} ${source} records could not be used`,
        summary: 'Records that cannot be parsed or attributed are invisible to every detection downstream.',
        sources: [source],
        evidence: [`${parts.join(', ')}, of ${num(st.lines)} lines.`],
        metrics: { ...st },
      }),
    );
  }
  return out;
}
