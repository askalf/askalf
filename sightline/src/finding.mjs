export const SEVERITY = ['info', 'low', 'medium', 'high', 'critical'];
export const sevRank = (s) => SEVERITY.indexOf(s);
export const maxSeverity = (a, b) => (sevRank(a) >= sevRank(b) ? a : b);

// Every check reports in this one shape. evidence is plain sentences a person can verify against
// the raw logs; metrics carries the same numbers for machines.
export function finding(f) {
  return {
    id: null,
    kind: f.kind,
    severity: f.severity,
    confidence: f.confidence,
    title: f.title,
    summary: f.summary ?? '',
    hosts: f.hosts ?? [],
    sources: f.sources ?? [],
    window: f.window ?? null,
    evidence: f.evidence ?? [],
    metrics: f.metrics ?? {},
    series: f.series ?? null,
    links: [],
  };
}
