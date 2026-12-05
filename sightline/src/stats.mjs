// Small, exact statistics. Security telemetry is bursty and heavy-tailed, so nothing here
// assumes a bell curve: volumes are tested with Poisson tails and match rates with binomial
// (Poisson-approximated) tails and Wilson intervals.

export const median = (xs) => quantile(xs, 0.5);

export function quantile(xs, q) {
  if (!xs.length) return NaN;
  const s = Float64Array.from(xs).sort();
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

// Median absolute deviation.
export const mad = (xs, m = median(xs)) => median(xs.map((x) => Math.abs(x - m)));

const logAdd = (a, b) => (a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b)));

// P(X <= k) for X ~ Poisson(lambda), summed in log space so large lambdas do not underflow.
export function poissonCdf(k, lambda) {
  k = Math.floor(k);
  if (k < 0) return 0;
  if (!(lambda > 0)) return 1;
  if (k > lambda * 4 + 100) return 1;
  let term = -lambda;
  let sum = term;
  for (let i = 1; i <= k; i++) {
    term += Math.log(lambda / i);
    sum = logAdd(sum, term);
  }
  return Math.min(1, Math.exp(sum));
}

// P(X >= k) for X ~ Poisson(lambda), summed upward from k so a tiny tail keeps its precision.
export function poissonSf(k, lambda) {
  k = Math.ceil(k);
  if (k <= 0) return 1;
  if (!(lambda > 0)) return 0;
  if (k <= lambda) return 1 - poissonCdf(k - 1, lambda);
  let term = -lambda;
  for (let i = 1; i <= k; i++) term += Math.log(lambda / i);
  let sum = term;
  for (let i = k + 1; i < k + 10_000; i++) {
    term += Math.log(lambda / i);
    if (term < sum - 40) break;
    sum = logAdd(sum, term);
  }
  return Math.min(1, Math.exp(sum));
}

// Wilson score interval for a proportion.
export function wilson(hits, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = hits / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

// The highest-scoring contiguous windows of a per-bucket score (maximum subarray), searched best
// first and kept disjoint. Each candidate is offered to accept(); a refused one is set aside too,
// so a long shallow dip cannot hide a short deep one. Returned in time order.
export function topWindows(scores, accept, tries = 12) {
  const s = Float64Array.from(scores);
  const out = [];
  for (let k = 0; k < tries; k++) {
    let best = 0;
    let from = -1;
    let to = -1;
    let cur = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
      if (cur <= 0) {
        cur = s[i];
        start = i;
      } else cur += s[i];
      if (cur > best) {
        best = cur;
        from = start;
        to = i;
      }
    }
    if (from < 0) break;
    const w = { from, to, score: best };
    if (accept(w)) out.push(w);
    for (let i = from; i <= to; i++) s[i] = -Infinity;
  }
  return out.sort((a, b) => a.from - b.from);
}

const UNITS = { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 };

export function parseDuration(v) {
  if (typeof v === 'number') return v;
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/.exec(String(v).trim());
  if (!m) throw new Error(`not a duration: ${JSON.stringify(v)} (use e.g. 30s, 5m, 2h)`);
  return Number(m[1]) * UNITS[m[2]];
}

export function fmtDuration(ms) {
  const neg = ms < 0;
  let s = Math.round(Math.abs(ms) / 1000);
  const parts = [];
  for (const [u, n] of [['d', 86400], ['h', 3600], ['m', 60]]) {
    if (s >= n) {
      parts.push(`${Math.floor(s / n)}${u}`);
      s %= n;
    }
  }
  if (s || !parts.length) parts.push(`${s}s`);
  return (neg ? '-' : '') + parts.slice(0, 2).join('');
}

export const fmtTime = (t) => new Date(t).toISOString().slice(11, 16);
export const fmtStamp = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 16);
export const fmtP = (p) => (p < 1e-12 ? 'p < 1e-12' : `p = ${p.toExponential(1)}`);
export const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
export const num = (n) => Math.round(n).toLocaleString('en-US');
