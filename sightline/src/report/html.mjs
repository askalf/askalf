// The HTML report: one self-contained file with no scripts, fonts or other requests, so it can be
// opened on an isolated analysis machine and attached to a ticket as it is.
import { fmtDuration, fmtStamp, fmtTime, num, pct } from '../stats.mjs';

// Escapes, and keeps hyphenated names such as host names on one line.
const keepHosts = (v) => esc(v).replace(/\S*\w-\w\S*/g, (w) => `<span class="nb">${w}</span>`);
const RANK = ['info', 'low', 'medium', 'high', 'critical'];
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const CSS = `/* VOICE work: an audit document for a security team
   IDEA the evidence binder an auditor hands over: verdict first, exhibits after
   PICTURE the day as a timeline, one lane per incident, each break drawn at true time
   COLOUR white, ink #101418, one yellow slab behind the score, severity reds and ambers
   TYPE Manrope if installed, else the system sans; no downloads
   LAYOUT verdict and figures across the top, timeline full width beneath; one column below */
:root{color-scheme:light dark;--bg:light-dark(#fff,#101418);--ink:light-dark(#101418,#eef1f4);--mute:light-dark(#5b6670,#9aa5af);--rule:light-dark(#dfe3e7,#2a3138);--panel:light-dark(#f6f7f8,#171d22);--slab:#ffd84a;--critical:light-dark(#b3001b,#ff5a6e);--high:light-dark(#d1451b,#ff8a5c);--medium:light-dark(#9a6a00,#f2b84b);--low:light-dark(#2f6f99,#7cb8e0);--info:light-dark(#7a848c,#8d979f);--ok:light-dark(#1d7a50,#5fd39a)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Manrope,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-x:clip}
.band{padding:clamp(24px,4vw,48px) max(5vw,16px)}
.wrap{max-width:1240px;margin:0 auto}
h1{font-size:clamp(28px,4vw,44px);line-height:1.08;letter-spacing:-.02em;margin:6px 0 10px;max-width:24em}
h2{font-size:24px;letter-spacing:-.01em;margin:0 0 14px}
h3{font-size:17px;margin:0;line-height:1.35}
.lede{color:var(--mute);margin:0;max-width:60em}
.meta{color:var(--mute);font-size:14px}
.figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(10em,1fr));gap:12px;margin:22px 0 26px}
.fig{padding:14px 16px;border-top:3px solid var(--ink)}
.fig b{display:block;font-size:clamp(26px,3.4vw,38px);line-height:1.1;letter-spacing:-.02em;white-space:nowrap}
.fig span{color:var(--mute);font-size:14px}
.fig.score{background:var(--slab);color:#101418;border-top-color:#101418}
.fig.score span{color:#3b3b2e}
.sev{font-weight:700;white-space:nowrap}
.critical{color:var(--critical)}.high{color:var(--high)}.medium{color:var(--medium)}.low{color:var(--low)}.info{color:var(--info)}
.tl{border-top:1px solid var(--rule)}
.lane{display:grid;grid-template-columns:minmax(0,240px) minmax(0,1fr);gap:14px;align-items:center;padding:7px 0;border-bottom:1px solid var(--rule)}
.lane a{color:var(--ink);text-decoration:none;font-size:14px;line-height:1.3}
.track{position:relative;height:18px;background:repeating-linear-gradient(90deg,transparent 0 calc(100%/24 - 1px),var(--rule) calc(100%/24 - 1px) calc(100%/24))}
.mark{position:absolute;top:2px;bottom:2px;min-width:4px;border-radius:2px;background:currentColor}
.axis{display:grid;grid-template-columns:minmax(0,240px) minmax(0,1fr);gap:14px;font-size:13px;color:var(--mute)}
.ticks{position:relative;height:20px}
.ticks span{position:absolute;top:2px;transform:translateX(-50%)}
.ticks span:first-child{transform:none}
.ticks span:last-child{transform:translateX(-100%)}
.nb{white-space:nowrap}
.inc{border-top:2px solid var(--ink);padding-top:14px;margin-top:28px}
.inc>header{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:baseline}
.f{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,340px);gap:10px 28px;padding:16px 0;border-bottom:1px solid var(--rule)}
.f p{margin:6px 0}
.f ul{margin:8px 0 0;padding-left:18px}
.f li{margin:3px 0}
.spark{align-self:start;background:var(--panel);padding:10px 12px 8px}
.spark svg{display:block;width:100%;height:86px}
.spark .cap{font-size:13px;color:var(--mute);margin-top:4px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--rule);white-space:nowrap}
th{font-weight:600;color:var(--mute)}
td.n{text-align:right;font-variant-numeric:tabular-nums}
.c-ok{color:var(--ok)}.c-missing{color:var(--high);font-weight:700}.c-silent{color:var(--critical);font-weight:700}.c-degraded{color:var(--medium);font-weight:700}.c-none{color:var(--info)}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:28px 48px}
footer{color:var(--mute);font-size:13px}
@media(max-width:600px){.lane,.axis{grid-template-columns:minmax(0,1fr)}.axis>span{display:none}.f{grid-template-columns:minmax(0,1fr)}table{font-size:13px}th,td{padding:6px 5px}}`;

function spark(series, r) {
  const { obs, exp, from, to, kind } = series;
  const B = obs.length;
  const W = 600;
  const H = 86;
  const vals = kind === 'rate' ? obs.map((o, i) => (exp[i] ? o / exp[i] : null)) : obs;
  const ref = kind === 'rate' ? null : exp;
  const top = kind === 'rate' ? 1 : Math.max(1, ...vals.filter((v) => v != null), ...(ref ?? [])) * 1.08;
  const x = (i) => (i / B) * W;
  const y = (v) => H - (v / top) * (H - 4);
  const path = (arr) => {
    let d = '';
    let pen = false;
    arr.forEach((v, i) => {
      if (v == null) return (pen = false);
      d += `${pen ? 'L' : 'M'}${x(i + 0.5).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const cap =
    kind === 'rate'
      ? 'Share matched per bucket. Shaded: the window flagged.'
      : kind === 'lag'
        ? 'Delay in minutes (line) against the limit (dashes). Shaded: the window flagged.'
        : 'Events per bucket (line) against expected (dashes). Shaded: the window flagged.';
  return `<div class="spark"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(series.label)}">
<rect x="${x(from)}" y="0" width="${x(to + 1) - x(from)}" height="${H}" fill="currentColor" opacity=".12"/>
${ref ? `<path d="${path(ref)}" fill="none" stroke="var(--mute)" stroke-width="1.5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : `<path d="M0,${y(1)}H${W}" stroke="var(--rule)" vector-effect="non-scaling-stroke"/>`}
<path d="${path(vals)}" fill="none" stroke="var(--ink)" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
</svg><div class="cap">${esc(series.label)}, ${esc(fmtStamp(r.window.start))} to ${esc(fmtStamp(r.window.end))} UTC. ${cap}</div></div>`;
}

export function renderHtml(r) {
  const s = r.summary;
  const span = r.window.end - r.window.start;
  const byId = new Map(r.findings.map((f) => [f.id, f]));
  const lead = r.incidents[0];
  const serious = r.incidents.filter((x) => ['critical', 'high'].includes(x.severity)).length;
  const headline = !r.findings.length
    ? 'Every source reported, agreed and arrived on time.'
    : serious
      ? `${serious} incident${serious > 1 ? 's' : ''} where the telemetry cannot be trusted`
      : `No serious breaks; ${r.incidents.length} smaller issue${r.incidents.length > 1 ? 's' : ''} to tidy.`;
  const when = (w) => (w ? (w.end - w.start < 6e4 ? `${fmtTime(w.start)} UTC` : `${fmtTime(w.start)} to ${fmtTime(w.end)} UTC`) : 'whole window');
  const pos = (t) => Math.max(0, Math.min(100, ((t - r.window.start) / span) * 100));

  const lanes = r.incidents
    .filter((x) => x.window)
    .map((x) => {
      const marks = x.findings
        .map((id) => byId.get(id))
        .filter((f) => f.window)
        .sort((a, b) => RANK.indexOf(a.severity) - RANK.indexOf(b.severity))
        .map((f) => `<span class="mark ${f.severity}" style="left:${pos(f.window.start).toFixed(2)}%;width:${Math.max(0.4, pos(f.window.end) - pos(f.window.start)).toFixed(2)}%" title="${esc(`${f.id} ${f.title}`)}"></span>`)
        .join('');
      return `<div class="lane"><a href="#${x.id}"><span class="sev ${x.severity}">${esc(x.id)}</span> ${esc(x.hosts.length ? x.hosts.slice(0, 3).join(', ') + (x.hosts.length > 3 ? ` +${x.hosts.length - 3}` : '') : x.sources.join(', '))}</a><div class="track">${marks}</div></div>`;
    })
    .join('');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((q) => `<span style="left:${q * 100}%">${esc(fmtTime(r.window.start + span * q))}</span>`).join('');

  const incidents = r.incidents
    .map((x) => {
      const fs = x.findings.map((id) => byId.get(id));
      return `<section class="inc" id="${esc(x.id)}"><header><span class="sev ${x.severity}">${esc(x.id)} ${esc(x.severity)}</span><h3>${keepHosts(x.title)}</h3><span class="meta">${esc(when(x.window))}</span></header>
${fs
  .map(
    (f) => `<article class="f" id="${esc(f.id)}"><div><h3><span class="sev ${f.severity}">${esc(f.id)}</span> ${keepHosts(f.title)}</h3>
<div class="meta">${esc(f.kind)}, ${esc(f.severity)}, confidence ${esc(pct(f.confidence, 0))}${f.window ? `, ${esc(when(f.window))}` : ''}</div>
${f.summary ? `<p>${esc(f.summary)}</p>` : ''}<ul>${f.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>
${f.series ? spark(f.series, r) : '<div></div>'}</article>`,
  )
  .join('')}</section>`;
    })
    .join('');

  const sources = r.sources.map((x) => x.name);
  const matrix = `<div class="scroll"><table><thead><tr><th>Host</th><th>Tier</th>${sources.map((x) => `<th>${esc(x)}</th>`).join('')}<th>Score</th></tr></thead><tbody>
${r.hosts
  .map(
    (h) =>
      `<tr><td>${esc(h.host)}</td><td>${esc(h.tier ?? '')}</td>${sources
        .map((x) => {
          const c = h.cells[x];
          const label = { ok: 'ok', missing: 'missing', silent: 'silent', degraded: 'degraded', none: 'n/a' }[c.status];
          return `<td class="c-${c.status}">${c.findings.length ? `<a class="c-${c.status}" href="#${esc(c.findings[0])}">${label}</a>` : label}</td>`;
        })
        .join('')}<td class="n">${h.score}</td></tr>`,
  )
  .join('')}</tbody></table></div>`;

  const srcTable = `<div class="scroll"><table><thead><tr><th>Source</th><th>Score</th><th>Events</th><th>Hosts</th><th>Delay p50</th><th>Delay p95</th></tr></thead><tbody>
${r.sources.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${x.score}</td><td class="n">${esc(num(x.events))}</td><td class="n">${x.hosts}</td><td class="n">${x.lag ? esc(fmtDuration(x.lag.p50)) : 'n/a'}</td><td class="n">${x.lag ? esc(fmtDuration(x.lag.p95)) : 'n/a'}</td></tr>`).join('')}</tbody></table></div>`;
  const ruleTable = r.rules.length
    ? `<div class="scroll"><table><thead><tr><th>Rule</th><th>Matched</th><th>Of</th><th>Typical host</th></tr></thead><tbody>
${r.rules.map((x) => `<tr><td title="${esc(x.description)}">${esc(x.id)}</td><td class="n">${x.rate == null ? 'n/a' : esc(pct(x.rate))}</td><td class="n">${esc(num(x.n))}</td><td class="n">${esc(pct(x.typicalHostRate))}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="meta">No corroboration rules configured.</p>';

  const counts = ['critical', 'high', 'medium', 'low'].map((k) => `<span class="sev ${k}">${s.findings[k]} ${k}</span>`).join(' &nbsp; ');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sightline telemetry report</title><style>${CSS}</style></head><body>
<div class="band"><div class="wrap">
<div class="meta">Sightline ${esc(r.version)}, telemetry integrity, ${esc(fmtStamp(r.window.start))} to ${esc(fmtStamp(r.window.end))} UTC</div>
<h1>${esc(headline)}</h1>
<p class="lede">${lead && serious ? `Worst: ${keepHosts(lead.title)}. ` : ''}Checked: whether every host reported to every source it should, whether the sources agreed with each other, and whether anything switched the evidence off.</p>
<div class="figs">
<div class="fig score"><b>${s.score}/100</b><span>trust score</span></div>
<div class="fig"><b>${s.coverage ? esc(pct(s.coverage.rate)) : 'n/a'}</b><span>${s.coverage ? `${s.coverage.present} of ${s.coverage.expected} host/source pairs reporting` : 'no inventory or expectations'}</span></div>
<div class="fig"><b>${esc(num(s.events))}</b><span>events, ${s.hosts} hosts, ${s.sources} sources</span></div>
<div class="fig"><b>${r.incidents.length}</b><span>${counts}</span></div>
</div>
${lanes ? `<h2>Where the day broke</h2><div class="tl">${lanes}</div><div class="axis"><span></span><div class="ticks">${ticks}</div></div>` : ''}
</div></div>
${r.incidents.length ? `<div class="band" style="padding-top:0"><div class="wrap"><h2>Incidents and evidence</h2>${incidents}</div></div>` : ''}
<div class="band" style="padding-top:0"><div class="wrap cols">
<section><h2>Hosts by source</h2>${matrix}</section>
<section><h2>Sources</h2>${srcTable}<h2 style="margin-top:28px">Corroboration</h2>${ruleTable}</section>
</div></div>
<footer class="band" style="padding-top:0"><div class="wrap">Every finding lists the counts and times behind it, so each can be checked against the raw logs. The trust score starts at 100 and each incident takes a share of what is left: 25% for critical, 12% high, 4% medium, 1% low, times its confidence. Host and source scores take 40, 20, 8 or 2 points per finding that touches them.</div></footer>
</body></html>
`;
}
