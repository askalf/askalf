// Corroboration: two sources that watch the same activity should agree. A connection the EDR saw
// should be in the firewall log; a sign-in the identity provider granted should be a logon on the
// device. When one side keeps reporting and the other stops matching, one of them is lying, lossy
// or blind. Matched pairs also give clock offsets between sources for free.
import { finding } from '../finding.mjs';
import { get, matchRule } from '../match.mjs';
import { fmtDuration, fmtP, fmtStamp, fmtTime, mad, median, num, pct, poissonSf, topWindows } from '../stats.mjs';

function keyOf(e, match, side) {
  const parts = [];
  for (const pair of match) {
    const v = get(e, pair[side]);
    if (v == null || v === '') return null;
    parts.push(String(v).toLowerCase());
  }
  return parts.join('\u0001');
}

function lowerBound(arr, ts) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < ts) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Offset from ts to the nearest time in a sorted array, or null.
function nearest(arr, ts) {
  if (!arr?.length) return null;
  const lo = lowerBound(arr, ts);
  let best = null;
  for (const i of [lo - 1, lo]) if (i >= 0 && i < arr.length && (best === null || Math.abs(arr[i] - ts) < Math.abs(best))) best = arr[i] - ts;
  return best;
}

// Pairs are one to one: the nearest unclaimed record within the window is claimed, so one
// firewall flow cannot vouch for two connections the EDR saw. Returns the offset, or null.
function claim(entry, ts, within) {
  if (!entry) return null;
  const { ts: arr, used } = entry;
  let i = lowerBound(arr, ts) - 1;
  let j = i + 1;
  while (i >= 0 && used[i]) i--;
  while (j < arr.length && used[j]) j++;
  const di = i >= 0 ? ts - arr[i] : Infinity;
  const dj = j < arr.length ? arr[j] - ts : Infinity;
  if (Math.min(di, dj) > within) return null;
  const k = di <= dj ? i : j;
  used[k] = 1;
  return arr[k] - ts;
}

const REMATCH_MS = 36e5; // how far to look for a constant clock offset behind a total break

export function corroboration(ctx) {
  const out = [];
  const { cfg, B } = ctx;
  ctx.ruleStats = [];
  const skewSeen = new Set();
  const span = (from, to) => ({ start: ctx.timeOf(from), end: ctx.timeOf(to + 1) });

  for (const rule of cfg.corroborate) {
    const fromEvents = ctx.events.filter((e) => matchRule(e, rule.from)).sort((a, b) => a.ts - b.ts);
    const index = new Map();
    for (const e of ctx.allEvents) {
      if (!matchRule(e, rule.to)) continue;
      const k = keyOf(e, rule.match, 1);
      if (k === null) continue;
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(e.ts);
    }
    for (const [k, arr] of index) index.set(k, { ts: arr.sort((a, b) => a - b), used: new Uint8Array(arr.length) });
    const toHosts = ctx.hostsBySource.get(rule.to.source);

    // Pass one: each host's typical offset to the other source, from nearest neighbours.
    const keyed = [];
    let unscoped = 0;
    let unkeyed = 0;
    const firstLook = new Map();
    for (const e of fromEvents) {
      // Hosts the other source never sees at all are a coverage gap, reported there.
      if (!toHosts.has(e.host)) {
        unscoped++;
        continue;
      }
      const k = keyOf(e, rule.match, 0);
      if (k === null) {
        unkeyed++;
        continue;
      }
      keyed.push({ e, k });
      const d = nearest(index.get(k)?.ts, e.ts);
      if (d !== null && Math.abs(d) <= rule.withinMs) firstLook.set(e.host, [...(firstLook.get(e.host) ?? []), d]);
    }
    const shift = new Map([...firstLook].map(([h, ds]) => [h, ds.length >= 20 ? median(ds) : 0]));

    // Pass two: claim one to one, on that host's aligned clock, so a host whose clock is a minute
    // off is matched to its own records rather than to its neighbours'.
    const per = new Map();
    for (const { e, k } of keyed) {
      let h = per.get(e.host);
      if (!h) per.set(e.host, (h = { n: new Int32Array(B), hits: new Int32Array(B), deltas: [], N: 0, H: 0, events: [] }));
      const off = shift.get(e.host) ?? 0;
      const r = claim(index.get(k), e.ts + off, rule.withinMs);
      const hit = r !== null;
      const b = ctx.bucketOf(e.ts);
      h.n[b]++;
      h.N++;
      h.events.push({ e, k, hit });
      if (hit) {
        h.hits[b]++;
        h.H++;
        h.deltas.push(r + off);
      }
    }

    const N = [...per.values()].reduce((a, h) => a + h.N, 0);
    const H = [...per.values()].reduce((a, h) => a + h.H, 0);
    const rates = [...per.values()].filter((h) => h.N >= 20).map((h) => h.H / h.N);
    const base = rates.length ? median(rates) : N ? H / N : 1;
    const allDeltas = [...per.values()].flatMap((h) => h.deltas);
    ctx.ruleStats.push({
      id: rule.id,
      description: rule.description,
      from: rule.from.source,
      to: rule.to.source,
      n: N,
      matched: H,
      rate: N ? H / N : null,
      typicalHostRate: base,
      hosts: per.size,
      unscoped,
      unkeyed,
      medianOffsetMs: allDeltas.length ? median(allDeltas) : null,
    });
    if (!N) continue;

    if (rule.expect != null && base < rule.expect) {
      out.push(
        finding({
          kind: 'corroboration-fleet',
          severity: 'medium',
          confidence: 0.8,
          title: `A typical host matches only ${pct(base)} of ${rule.from.source} events in ${rule.to.source}, below the ${pct(rule.expect)} expected`,
          summary: `${rule.description}. The shortfall is fleet-wide, so look at the rule's match fields and at what ${rule.to.source} is configured to keep before looking at hosts.`,
          sources: [rule.from.source, rule.to.source],
          evidence: [`${num(H)} of ${num(N)} matched across ${per.size} hosts (rule ${rule.id}).`],
          metrics: { rule: rule.id, rate: H / N, typicalHostRate: base, expect: rule.expect },
        }),
      );
    }

    // Windows where one host stops matching far more than usual.
    const q0 = Math.max(1 - base, 0.002);
    const qT = Math.max(3 * q0, q0 + 0.1);
    const windows = [];
    for (const [host, h] of per) {
      const score = new Float64Array(B);
      for (let b = 0; b < B; b++) score[b] = h.n[b] - h.hits[b] - h.n[b] * qT;
      for (const w of topWindows(score, (w) => {
        let n = 0;
        let m = 0;
        for (let b = w.from; b <= w.to; b++) {
          n += h.n[b];
          m += h.n[b] - h.hits[b];
        }
        Object.assign(w, { n, m, p: poissonSf(m, n * q0) });
        return m >= 5 && m / n >= qT && w.p < cfg.alpha;
      })) {
        const t = span(w.from, w.to);
        const inside = h.events.filter((x) => x.e.ts >= t.start && x.e.ts < t.end);
        // A total break with a constant offset just beyond the match window is a clock, not lost data.
        let skew = null;
        if (w.m / w.n >= 0.9) {
          const ds = inside.map((x) => nearest(index.get(x.k)?.ts, x.e.ts)).filter((d) => d !== null && Math.abs(d) <= REMATCH_MS);
          if (ds.length >= 0.8 * inside.length && mad(ds) <= 10_000) skew = median(ds);
        }
        windows.push({ host, h, w, t, inside, skew });
      }
    }

    for (const x of windows.filter((x) => x.skew !== null)) {
      skewSeen.add(`${x.host}\u0001${[rule.from.source, rule.to.source].sort()}`);
      out.push(skewFinding(rule, x.host, x.skew, x.inside.length, 0, x.t, true));
    }

    // Hosts that broke at the same time broke together: one finding, not one per host.
    const breaks = windows.filter((x) => x.skew === null).sort((a, b) => a.w.from - b.w.from);
    const clusters = [];
    for (const x of breaks) {
      // Together means overlapping for at least half of the shorter window, not merely touching.
      const together = (y) => Math.min(x.w.to, y.w.to) - Math.max(x.w.from, y.w.from) + 1 >= 0.5 * Math.min(x.w.to - x.w.from + 1, y.w.to - y.w.from + 1);
      const c = clusters.find((c) => c.items.some(together));
      if (c) {
        c.items.push(x);
        c.from = Math.min(c.from, x.w.from);
        c.to = Math.max(c.to, x.w.to);
      } else clusters.push({ from: x.w.from, to: x.w.to, items: [x] });
    }
    for (const c of clusters) {
      const t = span(c.from, c.to);
      const n = c.items.reduce((a, x) => a + x.w.n, 0);
      const m = c.items.reduce((a, x) => a + x.w.m, 0);
      c.items.sort((a, b) => a.host.localeCompare(b.host));
      const hosts = c.items.map((x) => x.host);
      const many = hosts.length > 1;
      const sample = c.items[0].inside.filter((x) => !x.hit).slice(0, 3);
      const nObs = new Float64Array(B);
      const nHit = new Float64Array(B);
      for (const x of c.items)
        for (let b = 0; b < B; b++) {
          nObs[b] += x.h.n[b];
          nHit[b] += x.h.hits[b];
        }
      out.push(
        finding({
          kind: 'corroboration',
          severity: hosts.length >= 3 || m / n >= 0.5 ? 'high' : 'medium',
          confidence: 0.9,
          title: many
            ? `${rule.to.source} lost track of ${hosts.length} ${groupName(ctx, hosts)} hosts for ${fmtDuration(t.end - t.start)}: ${pct(m / n, 0)} of ${rule.from.source} events unmatched`
            : `${pct(m / n, 0)} of ${rule.from.source} events from ${hosts[0]} had no match in ${rule.to.source} for ${fmtDuration(t.end - t.start)}`,
          summary: `${rule.description}. Between ${fmtTime(t.start)} and ${fmtTime(t.end)} UTC they stopped agreeing${many ? ' for several hosts at once, which points at something they share (a segment, a collector, a log pipeline)' : ''}. Normally ${pct(q0, 1)} go unmatched.`,
          hosts,
          sources: [rule.from.source, rule.to.source],
          window: t,
          evidence: [
            ...c.items.map((x) => `${x.host}: ${num(x.w.m)} of ${num(x.w.n)} unmatched (${pct(x.w.m / x.w.n, 0)}, ${fmtP(x.w.p)}).`),
            ...sample.map((x) => `Unmatched, for example: ${rule.from.source} ${fmtStamp(x.e.ts)} ${rule.match.map((p) => `${p[0]}=${get(x.e, p[0])}`).join(' ')}`),
          ],
          metrics: { rule: rule.id, n, unmatched: m, missRate: m / n, usualMissRate: q0 },
          series: { kind: 'rate', label: `${rule.from.source} events matched in ${rule.to.source}, ${many ? `${hosts.length} hosts` : hosts[0]}`, obs: Array.from(nHit), exp: Array.from(nObs), from: c.from, to: c.to },
        }),
      );
    }

    // Steady offsets, from pairs that did match.
    const offsets = [...per].filter(([, h]) => h.deltas.length >= 20).map(([host, h]) => ({ host, d: median(h.deltas), n: h.deltas.length }));
    if (offsets.length) {
      const D = median(offsets.map((o) => o.d));
      if (Math.abs(D) > cfg.skewToleranceMs) {
        out.push(
          finding({
            kind: 'clock-skew',
            severity: 'medium',
            confidence: 0.85,
            title: `${rule.from.source} and ${rule.to.source} timestamps disagree by ${fmtDuration(Math.abs(D))} across the fleet`,
            summary: 'One of the two sources keeps a different clock or time zone. Every timeline that joins them is off by this much.',
            sources: [rule.from.source, rule.to.source],
            evidence: [`Median ${rule.to.source} minus ${rule.from.source} offset over ${num(allDeltas.length)} matched pairs: ${fmtDuration(D)}.`],
            metrics: { rule: rule.id, offsetMs: D },
          }),
        );
      }
      for (const o of offsets) {
        const dev = o.d - D;
        const key = `${o.host}\u0001${[rule.from.source, rule.to.source].sort()}`;
        if (Math.abs(dev) <= cfg.skewToleranceMs || skewSeen.has(key)) continue;
        skewSeen.add(key);
        out.push(skewFinding(rule, o.host, dev, o.n, D, null, false));
      }
    }
  }
  return out;
}

function skewFinding(rule, host, dev, n, fleet, window, broke) {
  const [ahead, behind] = dev > 0 ? [rule.to.source, rule.from.source] : [rule.from.source, rule.to.source];
  return finding({
    kind: 'clock-skew',
    severity: broke ? 'high' : 'medium',
    confidence: 0.9,
    title: `${host}: ${ahead} timestamps run ${fmtDuration(Math.abs(dev))} ahead of ${behind}`,
    summary: broke
      ? `The offset is wider than the ${fmtDuration(rule.withinMs)} match window, so ${host}'s events looked missing. They are there, at the wrong time.`
      : `Matching still worked because the offset is inside the ${fmtDuration(rule.withinMs)} match window, but timelines and correlation rules that join these sources for ${host} are off by this much.`,
    hosts: [host],
    sources: [rule.from.source, rule.to.source],
    window,
    evidence: [`Median ${rule.to.source} minus ${rule.from.source} offset for ${host}: ${fmtDuration(dev + fleet)} over ${num(n)} pairs, against ${fmtDuration(fleet)} for the fleet.`],
    metrics: { rule: rule.id, offsetMs: dev, pairs: n },
  });
}

function groupName(ctx, hosts) {
  const gs = new Set(hosts.map((h) => ctx.groupOf(h)));
  return gs.size === 1 ? [...gs][0] : 'related';
}
