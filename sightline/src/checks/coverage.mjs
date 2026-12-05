// Coverage: is every host reporting to every source it should, and is every host that reports
// one we know about?
import { finding } from '../finding.mjs';
import { num } from '../stats.mjs';

export function coverage(ctx) {
  const out = [];
  const { inventory, hostsBySource } = ctx;
  const all = [...new Set([...ctx.hosts, ...inventory.keys()])].sort();
  for (const host of all) {
    const inv = inventory.get(host);
    const crown = inv?.tier === 'crown';
    const seen = ctx.sourcesOf(host).map((s) => `${s} (${num(hostsBySource.get(s).get(host))} events)`);
    if (!seen.length) {
      out.push(
        finding({
          kind: 'coverage-dark',
          severity: crown ? 'high' : 'medium',
          confidence: 0.8,
          title: `${host} is in the inventory but no source saw it`,
          summary: 'Either the asset is gone and the inventory is stale, or nothing is watching it.',
          hosts: [host],
          sources: [...ctx.expectedSources(host)],
          evidence: [`No events from ${host} in any of ${Object.keys(ctx.cfg.sources).join(', ')} during the window.`],
        }),
      );
      continue;
    }
    // A host missing from the inventory is reported once, as unknown, below.
    if (inventory.size && !inv) continue;
    for (const s of ctx.expectedSources(host)) {
      if (hostsBySource.get(s)?.has(host)) continue;
      out.push(
        finding({
          kind: 'coverage-missing',
          severity: crown ? 'high' : 'medium',
          confidence: 0.95,
          title: `${host} sends nothing to ${s}`,
          summary: `${host} was active, but ${s} has no record of it: a blind spot${crown ? ' on a crown-jewel asset' : ''}.`,
          hosts: [host],
          sources: [s],
          evidence: [
            inv?.expect
              ? `The inventory lists ${s} as expected for ${host}${inv.tier ? ` (tier: ${inv.tier})` : ''}.`
              : `${s} is configured to expect every host.`,
            `${host} was seen in ${seen.join(', ')} during the same window, so it was up.`,
          ],
        }),
      );
    }
  }
  if (inventory.size) {
    const unknown = [...ctx.hosts].filter((h) => !inventory.has(h)).sort();
    if (unknown.length) {
      out.push(
        finding({
          kind: 'coverage-unknown',
          severity: 'medium',
          confidence: 0.9,
          title: `${unknown.length} host${unknown.length > 1 ? 's' : ''} in telemetry but not in the inventory`,
          summary: 'Unmanaged assets: something is talking on the network that no inventory accounts for.',
          hosts: unknown,
          sources: [...new Set(unknown.flatMap((h) => ctx.sourcesOf(h)))],
          evidence: unknown.slice(0, 20).map((h) => {
            const seen = ctx.sourcesOf(h);
            const not = Object.keys(ctx.cfg.sources).filter((s) => !seen.includes(s));
            return `${h}: seen in ${seen.map((s) => `${s} (${num(hostsBySource.get(s).get(h))})`).join(', ')}${not.length ? `; nothing in ${not.join(', ')}` : ''}.`;
          }),
        }),
      );
    }
  }
  return out;
}
