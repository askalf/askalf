// Silence: a source that stops reporting, for one host, for a group of hosts, or for everyone.
// The question that matters is whether the host was still alive: a sensor that goes quiet while
// the firewall still sees its traffic was stopped, blinded or lost, and that is the pattern of an
// attacker turning off the lights.
import { finding } from '../finding.mjs';
import { fmtDuration, fmtP, fmtTime, median, num, pct, poissonCdf, topWindows } from '../stats.mjs';

const KEEP = 0.35; // a host's window is reported if it kept at most 35% of its expected volume
const KEEP_WIDE = 0.15; // a group's or a whole source's, at most 15%: partial drops there are corroboration's job

const mean = (arr) => arr.reduce((a, x) => a + x, 0) / arr.length;

export function silence(ctx) {
  const { cfg, B, bucketMs } = ctx;
  const minBuckets = Math.max(1, Math.ceil(cfg.minGapMs / bucketMs));
  const span = (w) => ({ start: ctx.timeOf(w.from), end: ctx.timeOf(w.to + 1) });
  const sum = (arr, w) => {
    let t = 0;
    for (let b = w.from; b <= w.to; b++) t += arr[b];
    return t;
  };

  // Windows whose volume sits below keep times expected. Scoring each bucket by its distance
  // under that line means a window found always meets it, and never widens across shallow edges.
  function drops(obs, exp, keep) {
    const score = new Float64Array(B);
    for (let b = 0; b < B; b++) score[b] = keep * exp[b] - obs[b];
    return topWindows(score, (w) => {
      w.obs = sum(obs, w);
      w.exp = sum(exp, w);
      w.p = poissonCdf(w.obs, w.exp);
      return w.to - w.from + 1 >= minBuckets && w.p < cfg.alpha;
    });
  }

  const out = [];
  const covered = []; // { source, hosts:Set, from, to } already explained at a wider level
  const isCovered = (source, host, w) =>
    covered.some((c) => (c.source === source || c.source === '*') && c.hosts.has(host) && c.from <= w.to && w.from <= c.to);
  const sourceNames = [...ctx.grid.keys()].filter((s) => ctx.grid.get(s).size);
  const allHosts = new Set(ctx.hosts);

  // Everything at once: a shared collector or the platform. Measured against its own median.
  const total = new Float64Array(B);
  for (const s of sourceNames) {
    const f = ctx.fleet(s, [...ctx.grid.get(s).keys()].sort());
    for (let b = 0; b < B; b++) total[b] += f[b];
  }
  for (const w of drops(total, new Float64Array(B).fill(median(Array.from(total))), KEEP_WIDE)) {
    covered.push({ source: '*', hosts: allHosts, from: w.from, to: w.to });
    const t = span(w);
    out.push(
      finding({
        kind: 'global-outage',
        severity: 'high',
        confidence: 0.8,
        title: `Every source went quiet for ${fmtDuration(t.end - t.start)}`,
        summary: 'All sources dropped together, so the cause is something they share: a collector, the network path to it, or the ingest platform.',
        sources: sourceNames,
        window: t,
        evidence: [`Expected about ${num(w.exp)} events between ${fmtTime(t.start)} and ${fmtTime(t.end)} UTC, received ${num(w.obs)} (${fmtP(w.p)}).`],
        metrics: { expected: w.exp, observed: w.obs, p: w.p, durationMs: t.end - t.start },
      }),
    );
  }

  // A whole source, then each peer group within it. The expectation follows what the other
  // sources saw from the same hosts, so a quiet night is not an outage but a source that drops
  // while the others hold is.
  function wideExpected(source, hosts) {
    const f = ctx.fleet(source, hosts);
    const refs = [];
    for (const s2 of sourceNames) {
      if (s2 === source) continue;
      const hs = hosts.filter((h) => ctx.grid.get(s2).has(h));
      if (hs.length < hosts.length / 2) continue;
      const g = ctx.fleet(s2, hs);
      const m = mean(g);
      if (m >= 1) refs.push({ source: s2, g, m });
    }
    const m = mean(f);
    if (!refs.length) return { f, exp: new Float64Array(B).fill(median(Array.from(f))), refs };
    const exp = new Float64Array(B);
    for (let b = 0; b < B; b++) exp[b] = m * median(refs.map((r) => r.g[b] / r.m));
    return { f, exp, refs };
  }
  for (const source of sourceNames) {
    const all = [...ctx.grid.get(source).keys()].sort();
    const levels = [{ name: null, hosts: all }];
    const groups = new Map();
    for (const h of all) groups.set(ctx.groupOf(h), [...(groups.get(ctx.groupOf(h)) ?? []), h]);
    if (groups.size > 1) for (const [g, hs] of groups) if (hs.length >= 2) levels.push({ name: g, hosts: hs });

    for (const level of levels) {
      const { f, exp, refs } = wideExpected(source, level.hosts);
      for (const w of drops(f, exp, KEEP_WIDE)) {
        if (isCovered(source, level.hosts[0], w)) continue;
        covered.push({ source, hosts: new Set(level.hosts), from: w.from, to: w.to });
        const t = span(w);
        const who = level.name ? `all ${level.hosts.length} ${level.name} hosts` : `all ${level.hosts.length} hosts`;
        const what = w.obs <= 0.02 * w.exp ? 'went silent' : `fell ${pct(1 - w.obs / w.exp, 0)}`;
        out.push(
          finding({
            kind: level.name ? 'group-silence' : 'source-outage',
            severity: 'high',
            confidence: refs.length ? 0.95 : 0.75,
            title: `${source} ${what} for ${who} for ${fmtDuration(t.end - t.start)}`,
            summary: refs.length
              ? `The other sources kept seeing the same hosts, so this is the ${source} pipeline (agents, connector or collector), not the hosts.`
              : `No other source watches these hosts, so this is measured against ${source}'s own usual volume.`,
            hosts: level.name ? level.hosts : [],
            sources: [source],
            window: t,
            evidence: [
              `Expected about ${num(w.exp)} ${source} events between ${fmtTime(t.start)} and ${fmtTime(t.end)} UTC, received ${num(w.obs)} (${fmtP(w.p)}).`,
              ...refs.map((r) => `${r.source} kept reporting from the same hosts: ${num(sum(r.g, w))} events in that window.`),
            ],
            metrics: { expected: w.exp, observed: w.obs, p: w.p, durationMs: t.end - t.start },
            series: { kind: 'volume', label: `${source} events per ${fmtDuration(bucketMs)}, ${level.name ? `${level.name} hosts` : 'all hosts'}`, obs: Array.from(f), exp: Array.from(exp), from: w.from, to: w.to },
          }),
        );
      }
    }
  }

  // Single hosts.
  const items = [];
  for (const source of sourceNames) {
    for (const host of [...ctx.grid.get(source).keys()].sort()) {
      const obs = ctx.observed(source, host);
      const exp = ctx.expected(source, host);
      for (const w of drops(obs, exp, KEEP)) {
        if (isCovered(source, host, w)) continue;
        const others = ctx
          .sourcesOf(host)
          .filter((s) => s !== source)
          .map((s) => ({ source: s, obs: sum(ctx.observed(s, host), w), exp: sum(ctx.expected(s, host), w) }));
        const o2 = others.reduce((a, o) => a + o.obs, 0);
        const x2 = others.reduce((a, o) => a + o.exp, 0);
        const state = x2 < 3 ? 'unconfirmed' : o2 >= 0.5 * x2 ? 'active' : o2 <= KEEP * x2 ? 'quiet' : 'mixed';
        items.push({ source, host, w, obs, exp, others, state });
      }
    }
  }

  // A host quiet on every source at once is most likely off, which is one finding, not one per source.
  const quiet = items.filter((i) => i.state === 'quiet');
  const byHost = new Map();
  for (const i of quiet) byHost.set(i.host, [...(byHost.get(i.host) ?? []), i]);
  for (const [host, list] of byHost) {
    list.sort((a, b) => a.w.from - b.w.from);
    const groups = [];
    for (const i of list) {
      const g = groups.at(-1);
      if (g && i.w.from <= g.to + 1) {
        g.items.push(i);
        g.from = Math.min(g.from, i.w.from);
        g.to = Math.max(g.to, i.w.to);
      } else groups.push({ from: i.w.from, to: i.w.to, items: [i] });
    }
    for (const g of groups) {
      const t = span(g);
      const crown = ctx.inventory.get(host)?.tier === 'crown';
      out.push(
        finding({
          kind: 'host-offline',
          severity: crown ? 'low' : 'info',
          confidence: 0.6,
          title: `${host} went quiet on every source for ${fmtDuration(t.end - t.start)}`,
          summary: 'Most likely powered off or disconnected. Worth a look only if this host should never be offline.',
          hosts: [host],
          sources: [...new Set(g.items.map((i) => i.source))],
          window: t,
          evidence: g.items.map((i) => `${i.source}: ${num(i.w.obs)} events against about ${num(i.w.exp)} expected.`),
          metrics: { durationMs: t.end - t.start },
        }),
      );
    }
  }

  for (const i of items.filter((x) => x.state !== 'quiet')) {
    const { source, host, w } = i;
    const t = span(w);
    const dur = fmtDuration(t.end - t.start);
    const active = i.state === 'active';
    const what = w.obs <= 0.02 * w.exp ? `went silent on ${host} for ${dur}` : `from ${host} fell ${pct(1 - w.obs / w.exp, 0)} for ${dur}`;
    out.push(
      finding({
        kind: 'silence',
        severity: active ? 'high' : 'medium',
        confidence: active ? 0.95 : 0.7,
        title: `${source} ${what}${active ? ' while the host stayed active' : ''}`,
        summary: active
          ? `Other sources kept seeing ${host}, so the host was up: the ${source} sensor was stopped, blinded, or its events were lost on the way.`
          : i.state === 'mixed'
            ? `Other sources dipped for ${host} too, but not as far. Could be load, could be the sensor.`
            : `No second source watches ${host}, so this cannot tell a stopped sensor from a stopped host.`,
        hosts: [host],
        sources: [source],
        window: t,
        evidence: [
          `Expected about ${num(w.exp)} ${source} events from ${host} between ${fmtTime(t.start)} and ${fmtTime(t.end)} UTC (its usual level, following the ${ctx.groupOf(host)} group's activity), received ${num(w.obs)} (${fmtP(w.p)}).`,
          ...i.others.map(
            (o) =>
              `${o.source} saw ${host} ${num(o.obs)} times in the same window (usual ${num(o.exp)}${o.obs >= 3 * o.exp && o.obs >= 20 ? `: ${Math.round(o.obs / o.exp)} times its normal volume, so something on ${host} was busy while ${source} was dark` : ''}).`,
          ),
        ],
        metrics: { expected: w.exp, observed: w.obs, p: w.p, durationMs: t.end - t.start, state: i.state },
        series: { kind: 'volume', label: `${source} events per ${fmtDuration(bucketMs)} from ${host}`, obs: Array.from(i.obs), exp: Array.from(i.exp), from: w.from, to: w.to },
      }),
    );
  }
  return out;
}
