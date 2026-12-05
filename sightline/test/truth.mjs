// Holds a report to a scenario's ground truth: what it found, what it missed, and what it
// reported that nothing explains.
import { sevRank } from '../src/finding.mjs';

const overlap = (a, b) => a.start <= b.end && b.start <= a.end;

export function fits(f, t) {
  if (f.kind !== t.kind) return false;
  if (t.hosts && !(f.hosts.length && f.hosts.every((h) => t.hosts.includes(h)))) return false;
  if (t.sources && !t.sources.every((s) => f.sources.includes(s))) return false;
  if (t.window && f.window && !overlap(t.window, f.window)) return false;
  if (t.at && f.window && !(f.window.start <= t.at && t.at <= f.window.end)) return false;
  return true;
}

export function judge(report, truth) {
  const missed = truth.filter((t) => !t.optional && !report.findings.some((f) => fits(f, t) && (!t.hosts || f.hosts.length >= t.hosts.length / 2)));
  const unexplained = report.findings.filter((f) => sevRank(f.severity) >= sevRank('low') && !truth.some((t) => fits(f, t)));
  return { missed, unexplained };
}
