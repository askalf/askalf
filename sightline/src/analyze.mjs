// Runs every check, links findings that explain each other, groups them into incidents, and
// scores how far each host and source can be trusted.
import { buildContext } from './context.mjs';
import { coverage } from './checks/coverage.mjs';
import { silence } from './checks/silence.mjs';
import { corroboration } from './checks/corroboration.mjs';
import { tamper } from './checks/tamper.mjs';
import { sequence } from './checks/sequence.mjs';
import { readability, timing } from './checks/timing.mjs';
import { maxSeverity, sevRank } from './finding.mjs';
import { fmtDuration, fmtTime } from './stats.mjs';

export const VERSION = '0.1.0';
const WEIGHT = { critical: 40, high: 20, medium: 8, low: 2, info: 0 };
const LEAD = ['silence', 'global-outage', 'source-outage', 'group-silence', 'corroboration', 'seq-gap', 'coverage-missing', 'coverage-dark', 'tamper'];
const INCIDENT_COST = { critical: 0.25, high: 0.12, medium: 0.04, low: 0.01, info: 0 };

export function analyze(events, cfg, { inventory = [], loadStats = {} } = {}) {
  const ctx = buildContext(events, cfg, inventory);
  const findings = [
    ...coverage(ctx),
    ...silence(ctx),
    ...corroboration(ctx),
    ...tamper(ctx),
    ...sequence(ctx),
    ...timing(ctx),
    ...readability(loadStats),
  ];
  link(findings, ctx);
  findings.sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || (a.window?.start ?? Infinity) - (b.window?.start ?? Infinity) || a.title.localeCompare(b.title));
  findings.forEach((f, i) => (f.id = `F${i + 1}`));
  for (const f of findings) {
    for (const n of f.notes ?? []) f.evidence.push(`${n.text} (${n.ref.id}).`);
    f.links = [...new Set((f.linked ?? []).map((g) => g.id))];
    delete f.notes;
    delete f.linked;
  }
  const incidents = group(findings, ctx);
  const { hostScores, sourceScores, coverage: cov, matrix } = score(findings, ctx);
  // The overall score counts incidents, not findings, so one event seen four ways costs once:
  // each takes its share by severity and confidence.
  const overall = Math.round(100 * incidents.reduce((a, x) => a * (1 - INCIDENT_COST[x.severity] * Math.max(...x.findings.map((id) => findings.find((f) => f.id === id).confidence))), 1));
  const counts = Object.fromEntries(['critical', 'high', 'medium', 'low', 'info'].map((s) => [s, findings.filter((f) => f.severity === s).length]));

  return {
    tool: 'sightline',
    version: VERSION,
    window: { start: ctx.start, end: ctx.end, bucketMs: ctx.bucketMs },
    summary: {
      score: overall,
      coverage: cov,
      events: ctx.events.length,
      hosts: matrix.hosts.length,
      sources: Object.keys(cfg.sources).length,
      findings: counts,
      incidents: incidents.length,
    },
    sources: Object.keys(cfg.sources).map((name) => ({
      name,
      events: ctx.bySource.get(name).length,
      hosts: ctx.hostsBySource.get(name).size,
      score: sourceScores[name],
      lag: ctx.lagStats[name] ?? null,
      load: loadStats[name] ?? null,
    })),
    rules: ctx.ruleStats,
    hosts: matrix.hosts.map((h) => ({ host: h, group: ctx.groupOf(h), tier: ctx.inventory.get(h)?.tier ?? null, score: hostScores[h], cells: matrix.cells[h] })),
    incidents,
    findings,
  };
}

const overlaps = (a, b, pad = 0) => a && b && a.start - pad <= b.end && b.start - pad <= a.end;
const shareHost = (a, b) => a.hosts.some((h) => b.hosts.includes(h));
const shareSource = (a, b) => a.sources.some((s) => b.sources.includes(s));

function note(f, text, ref) {
  (f.notes ??= []).push({ text, ref });
  (f.linked ??= []).push(ref);
  (ref.linked ??= []).push(f);
}

// Findings that explain one another, made explicit.
function link(findings, ctx) {
  const pad = ctx.cfg.linkWindowMs;
  const of = (...kinds) => findings.filter((f) => kinds.includes(f.kind));

  for (const s of of('silence')) {
    for (const g of of('seq-gap')) {
      if (!shareHost(s, g) || !shareSource(s, g) || !overlaps(s.window, g.window, ctx.cfg.minGapMs)) continue;
      s.title = `${s.sources[0]} events from ${s.hosts[0]} were lost in transit for ${fmtDuration(s.window.end - s.window.start)}`;
      s.summary = `The sensor kept running and numbering its events, but they never arrived. Look at the forwarder, the network path from ${s.hosts[0]}, and the ingest pipeline.`;
      note(s, `Sequence numbers confirm it: ${g.metrics.missing.toLocaleString('en-US')} events were sent and never received`, g);
    }
    for (const r of of('agent-restart')) {
      if (!shareHost(s, r) || !shareSource(s, r) || Math.abs(r.metrics.at - s.window.end) > pad) continue;
      r.severity = maxSeverity(r.severity, 'medium');
      note(s, `The agent came back at ${fmtTime(r.metrics.at)} UTC with its sequence restarted, so it was stopped, not just cut off`, r);
    }
  }
  // A tamper event shortly before a silence or loss on the same host turns both into one story.
  for (const t of of('tamper')) {
    for (const f of of('silence', 'seq-gap', 'agent-restart', 'corroboration')) {
      if (!f.window || !shareHost(t, f)) continue;
      const lead = f.window.start - t.window.start;
      if (lead < -pad || t.window.start > f.window.end) continue;
      if (f.kind === 'silence' && sevRank(t.severity) >= sevRank('high')) {
        f.severity = 'critical';
        f.summary = `${f.summary} It began ${fmtDuration(Math.max(0, lead))} after a tamper event on the same host: treat as a possible intrusion until shown otherwise.`;
      }
      note(f, `${lead >= 0 ? 'Preceded' : 'Accompanied'} by: ${t.title} at ${fmtTime(t.window.start)} UTC`, t);
      note(t, `Followed by: ${f.title}`, f);
    }
  }
  // Pairs that stopped matching because one side went silent are the same event seen twice.
  for (const c of of('corroboration')) {
    for (const s of of('silence', 'source-outage', 'group-silence')) {
      if (!shareSource(c, s) || !overlaps(c.window, s.window) || (s.hosts.length && !shareHost(c, s))) continue;
      note(c, `Explained in part by: ${s.title}`, s);
    }
  }
  for (const k of of('clock-skew')) {
    for (const f of of('future-timestamp')) {
      if (!shareHost(k, f) || !shareSource(k, f)) continue;
      note(k, `The ${f.sources[0]} clock is the one that is off: it stamps events after they arrive`, f);
    }
  }
}

// Findings about the same host at about the same time, or linked, form one incident.
function group(findings, ctx) {
  const parent = new Map(findings.map((f) => [f.id, f.id]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const join = (a, b) => parent.set(find(a), find(b));
  const byId = new Map(findings.map((f) => [f.id, f]));
  for (const f of findings) for (const l of f.links) join(f.id, l);
  for (let i = 0; i < findings.length; i++)
    for (let j = i + 1; j < findings.length; j++) {
      const a = findings[i];
      const b = findings[j];
      if (shareHost(a, b) && overlaps(a.window, b.window, ctx.cfg.linkWindowMs)) join(a.id, b.id);
    }
  const sets = new Map();
  for (const f of findings) sets.set(find(f.id), [...(sets.get(find(f.id)) ?? []), f]);
  const incidents = [...sets.values()].map((fs) => {
    // The incident is named for what broke, with a tamper event that led to it as context.
    const lead = [...fs].sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || LEAD.indexOf(a.kind) - LEAD.indexOf(b.kind))[0];
    const cause = fs.find((f) => f.kind === 'tamper' && f !== lead);
    const ws = fs.filter((f) => f.window);
    return {
      id: null,
      severity: lead.severity,
      title: cause ? `${lead.title}, after: ${cause.title.replace(/ on \S+( \(\d+ times\))?$/, '')}` : lead.title,
      hosts: [...new Set(fs.flatMap((f) => f.hosts))].sort(),
      sources: [...new Set(fs.flatMap((f) => f.sources))].sort(),
      window: ws.length ? { start: Math.min(...ws.map((f) => f.window.start)), end: Math.max(...ws.map((f) => f.window.end)) } : null,
      findings: fs.map((f) => f.id),
    };
  });
  incidents.sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || Number(a.findings[0].slice(1)) - Number(b.findings[0].slice(1)));
  incidents.forEach((x, i) => (x.id = `I${i + 1}`));
  for (const x of incidents) for (const id of x.findings) byId.get(id).incident = x.id;
  return incidents;
}

const blame = (f) => (f.kind === 'corroboration' ? [f.sources[1]] : f.sources);

function score(findings, ctx) {
  const sources = Object.keys(ctx.cfg.sources);
  const hosts = [...new Set([...ctx.hosts, ...ctx.inventory.keys()])].sort((a, b) => ctx.groupOf(a).localeCompare(ctx.groupOf(b)) || a.localeCompare(b));
  const hit = (f) => WEIGHT[f.severity] * f.confidence;

  const hostScores = {};
  for (const h of hosts) hostScores[h] = Math.max(0, Math.round(100 - findings.filter((f) => f.hosts.includes(h)).reduce((a, f) => a + hit(f), 0)));
  const sourceScores = {};
  for (const s of sources) {
    const size = Math.max(1, ctx.hostsBySource.get(s).size);
    let d = 0;
    for (const f of findings) if (blame(f).includes(s)) d += hit(f) * (f.hosts.length ? Math.min(1, (3 * f.hosts.length) / size) : 1);
    sourceScores[s] = Math.max(0, Math.round(100 - d));
  }
  let want = 0;
  let have = 0;
  const cells = {};
  for (const h of hosts) {
    cells[h] = {};
    const expected = ctx.expectedSources(h);
    for (const s of sources) {
      const seen = ctx.hostsBySource.get(s).has(h);
      if (expected.has(s)) {
        want++;
        if (seen) have++;
      }
      const fs = findings.filter((f) => f.hosts.includes(h) && blame(f).includes(s) && !['host-offline', 'coverage-unknown'].includes(f.kind));
      const worst = fs.reduce((m, f) => maxSeverity(m, f.severity), 'info');
      let status = !seen ? (expected.has(s) ? 'missing' : 'none') : 'ok';
      if (seen && fs.some((f) => ['silence', 'group-silence'].includes(f.kind))) status = 'silent';
      else if (seen && sevRank(worst) >= sevRank('medium')) status = 'degraded';
      cells[h][s] = { status, findings: fs.map((f) => f.id) };
    }
  }
  return { hostScores, sourceScores, coverage: want ? { expected: want, present: have, rate: have / want } : null, matrix: { hosts, cells } };
}
