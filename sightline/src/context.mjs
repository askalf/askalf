// The shared view every check reads: the analysis window cut into buckets, event counts per
// source and host per bucket, the inventory, and what each host is expected to send.

// A host's peer group: its inventory group, or its name without the trailing number
// (web-01 and web-02 are "web"). Volumes are compared within a group, so a workstation's quiet
// night is measured against other workstations, not against servers.
export const defaultGroup = (host) => host.replace(/[-_.]?\d+$/, '') || host;

// The profile is averaged over this many buckets either side: a few peers are a noisy sample,
// and an expectation that jitters makes every dip look significant.
const SMOOTH = 2;

export function smooth(xs, k) {
  const out = new Float64Array(xs.length);
  for (let i = 0; i < xs.length; i++) {
    let t = 0;
    let n = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(xs.length - 1, i + k); j++) {
      t += xs[j];
      n++;
    }
    out[i] = t / n;
  }
  return out;
}

// Mean after dropping the highest and lowest fifth (at least one each way from three values up).
export function trimmedMean(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >= 5 ? Math.floor(s.length * 0.2) : s.length >= 3 ? 1 : 0;
  const kept = s.slice(k, s.length - k);
  return kept.reduce((a, x) => a + x, 0) / kept.length;
}

export function buildContext(allEvents, cfg, inventoryList = []) {
  const bucketMs = cfg.bucketMs;
  let start;
  let end;
  if (cfg.window) {
    start = Math.floor(cfg.window.start / bucketMs) * bucketMs;
    end = Math.ceil(cfg.window.end / bucketMs) * bucketMs;
  } else {
    let lo = Infinity;
    let hi = -Infinity;
    for (const e of allEvents) {
      if (e.ts < lo) lo = e.ts;
      if (e.ts > hi) hi = e.ts;
    }
    start = Math.floor(lo / bucketMs) * bucketMs;
    // The last, partly filled bucket would read as a drop, so it is left out.
    end = Math.floor(hi / bucketMs) * bucketMs;
  }
  if (!(end > start)) end = start + bucketMs;
  const B = Math.round((end - start) / bucketMs);
  const bucketOf = (ts) => Math.floor((ts - start) / bucketMs);
  const timeOf = (b) => start + b * bucketMs;

  const events = allEvents.filter((e) => e.ts >= start && e.ts < end);
  const bySource = new Map();
  const hostsBySource = new Map();
  const grid = new Map();
  const hosts = new Set();
  for (const name of Object.keys(cfg.sources)) {
    bySource.set(name, []);
    hostsBySource.set(name, new Map());
    grid.set(name, new Map());
  }
  for (const e of events) {
    bySource.get(e.source).push(e);
    const hs = hostsBySource.get(e.source);
    hs.set(e.host, (hs.get(e.host) ?? 0) + 1);
    const g = grid.get(e.source);
    let arr = g.get(e.host);
    if (!arr) g.set(e.host, (arr = new Int32Array(B)));
    arr[bucketOf(e.ts)]++;
    hosts.add(e.host);
  }

  const inventory = new Map(inventoryList.map((x) => [x.host, x]));
  const groupOf = (host) => inventory.get(host)?.group ?? defaultGroup(host);
  const everySource = Object.values(cfg.sources).filter((s) => s.expectEveryHost).map((s) => s.name);
  const expectedSources = (host) => new Set(inventory.get(host)?.expect ?? everySource);
  const sourcesOf = (host) => [...hostsBySource].filter(([, hs]) => hs.has(host)).map(([s]) => s);

  const fleetCache = new Map();
  // Total events per bucket from a set of a source's hosts.
  function fleet(source, peers) {
    const key = `${source}\u0001${peers.join(',')}`;
    if (!fleetCache.has(key)) {
      const out = new Float64Array(B);
      const g = grid.get(source);
      for (const h of peers) {
        const arr = g.get(h);
        for (let b = 0; b < B; b++) out[b] += arr[b];
      }
      fleetCache.set(key, out);
    }
    return fleetCache.get(key);
  }
  const peersOf = (source, host) => {
    const all = [...grid.get(source).keys()].sort();
    const g = groupOf(host);
    const peers = all.filter((h) => groupOf(h) === g);
    return peers.length >= 2 ? peers : all;
  };
  const profileCache = new Map();
  // The shape of the peers' activity over the window: each peer's series divided by its own mean,
  // then a trimmed mean across peers per bucket, so one peer that surges (an intrusion) or goes
  // silent (an outage) cannot drag the others' expectation with it.
  function profile(source, peers) {
    const key = `${source}\u0001${peers.join(',')}`;
    if (!profileCache.has(key)) {
      const g = grid.get(source);
      const norm = [];
      for (const p of peers) {
        const arr = g.get(p);
        const mean = arr.reduce((a, x) => a + x, 0) / B;
        if (mean > 0) norm.push(Float64Array.from(arr, (x) => x / mean));
      }
      const raw = new Float64Array(B).fill(1);
      if (norm.length) for (let b = 0; b < B; b++) raw[b] = trimmedMean(norm.map((n) => n[b]));
      profileCache.set(key, smooth(raw, SMOOTH));
    }
    return profileCache.get(key);
  }
  const expCache = new Map();
  // What a host would have sent to a source per bucket: its own usual level, shaped by its
  // peers' activity. Following the peers absorbs daily cycles and fleet-wide changes.
  function expected(source, host) {
    const key = `${source}\u0001${host}`;
    if (expCache.has(key)) return expCache.get(key);
    const out = new Float64Array(B);
    const arr = grid.get(source)?.get(host);
    if (arr) {
      const shape = profile(source, peersOf(source, host));
      // The host's own level, leaving out its own surges: an intrusion that triples a host's
      // traffic for an hour must not make its normal hours look like a drop.
      let level = arr.reduce((a, x) => a + x, 0) / shape.reduce((a, x) => a + x, 0);
      for (let i = 0; i < 2; i++) {
        let o = 0;
        let p = 0;
        for (let b = 0; b < B; b++) {
          if (arr[b] > 3 * level * shape[b] + 3) continue;
          o += arr[b];
          p += shape[b];
        }
        if (p) level = o / p;
      }
      for (let b = 0; b < B; b++) out[b] = level * shape[b];
    }
    expCache.set(key, out);
    return out;
  }
  const observed = (source, host) => grid.get(source)?.get(host) ?? new Int32Array(B);

  return {
    cfg,
    start,
    end,
    bucketMs,
    B,
    bucketOf,
    timeOf,
    allEvents,
    events,
    bySource,
    hostsBySource,
    grid,
    hosts,
    inventory,
    groupOf,
    expectedSources,
    sourcesOf,
    fleet,
    peersOf,
    expected,
    observed,
  };
}
