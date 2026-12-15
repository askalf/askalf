// The hero, alive: the same art as hero.jpg, ALF at the window of the orbital workshop. A glint
// runs the satellite ring, the launching ships' engines flare, the console's hologram breathes, the
// antennae glow, the wordmark shimmers, and ALF blinks. Pure CSS animation, so it runs inside
// GitHub's <img> sandbox and stops for prefers-reduced-motion.
import { readFileSync } from 'node:fs';
import { C, ART_BG, MONO, esc, n, isLive } from './kit.mjs';
import { fmtWait } from './pitlane.mjs';

// Traced off hero.jpg (1774×887 pixel space).
const RING = 'M430 470C600 330 900 212 1300 178'; // the satellite ring, from the planet's edge to ALF
const ENGINES = [[925, 448, 1.4], [826, 490, 1]]; // the two launching ships' engines: x, y, size
const CONSOLE = [1080, 722]; // the hologram disc under ALF's hand
const ANTENNAE = [[1299, 67], [1629, 119]];
// Eye openings: [cx, cy, rx, ry, tilt°]
const EYES = [[1297, 327, 47, 44, 0], [1505, 363, 53, 45, 0]];
const WORDMARK = { x: 100, y: 70, w: 680, h: 175 };
// The glass plate the type sits on, over the dark wall at the lower left, and the band it moves to
// under the art on a phone.
export const PLATE = { w: 872, h: 252, pad: 42 };
const PHONE_BAND = 410;
// Type sizes, and where the live line starts on the plate, after its pip.
export const HERO_TYPE = { wide: { says: 62, line: 25, lineX: 76 }, phone: { says: 130, line: 56 } };

// The line under the wordmark: what the runners did in the last hour, both numbers from that hour.
export function heroLine(d) {
  const p = d?.pitlane;
  if (!p || p.stale || !isLive(d, 'pitlane') || !Number.isFinite(p.lastHourJobs) || !Number.isFinite(p.lastHourP50Ms)) return null;
  return `${n(p.lastHourJobs)} jobs in the last hour · ${fmtWait(p.lastHourP50Ms)} median wait`;
}

// What askalf is, in two lines, then the live line. Over the art they sit on the glass plate; a
// phone shows the hero at a fifth of its size, where that type is unreadable, so there they move to
// a band of their own below it.
export const SAYS = ['I build open source', 'for AI coding.'];

function heroType(line, phone) {
  const t = phone ? HERO_TYPE.phone : HERO_TYPE.wide;
  const font = MONO.replace(/"/g, '&quot;');
  const says = (x, y, size, step, anchor) => SAYS.map((t, i) => `<text x="${x}" y="${y + i * step}" ${anchor}font-family="${font}" font-size="${size}" font-weight="700" fill="${C.text}">${t}</text>`).join('\n  ');
  if (!phone) {
    const h = line ? PLATE.h : PLATE.h - 62;
    return `<g transform="translate(56 ${831 - h})">
  <rect width="${PLATE.w}" height="${h}" rx="24" fill="${C.panel}" fill-opacity=".84"/>
  <rect width="${PLATE.w}" height="${h}" rx="24" fill="none" stroke="url(#plateEdge)" stroke-width="3" opacity=".6" filter="url(#plateGlow)"/>
  <rect width="${PLATE.w}" height="${h}" rx="24" fill="none" stroke="url(#plateEdge)" stroke-width="2"/>
  ${says(PLATE.pad, 84, t.says, 74, '')}
  ${line ? `<g transform="translate(52 214)"><circle class="pip" r="8" fill="${C.allow}"/><text x="${t.lineX - 52}" y="9" font-family="${font}" font-size="${t.line}" fill="${C.lilac}">${esc(line)}</text></g>` : ''}
</g>`;
  }
  return `<rect y="797" width="1774" height="90" fill="url(#fade)"/><rect y="886" width="1774" height="${PHONE_BAND + 1}" fill="${ART_BG}"/>
${says(887, 887 + 110, t.says, 146, 'text-anchor="middle" ')}
${line ? `<text x="887" y="${887 + 360}" text-anchor="middle" font-family="${font}" font-size="${t.line}" fill="${C.lilac}">${esc(line)}</text>` : ''}`;
}

export function renderHero({ heroPath, d, phone = false }) {
  const line = heroLine(d);
  const jpg = readFileSync(heroPath).toString('base64');
  const glints = [0, 2.6].map((delay) => `<path class="glint" d="${RING}" pathLength="1000" style="animation-delay:${delay}s"/>`).join('');
  const engines = ENGINES.map(([x, y, k], i) => `<circle class="engine" cx="${x}" cy="${y}" r="${(26 * k).toFixed(0)}" fill="url(#flame)" style="transform-origin:${x}px ${y}px;animation-delay:${(i * 0.45).toFixed(2)}s"/>`).join('');
  const lids = EYES.map(([cx, cy, rx, ry, t], i) => `
    <clipPath id="eye${i}"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${t} ${cx} ${cy})"/></clipPath>
    `).join('');
  const lidShapes = EYES.map(([cx, cy, rx, ry, t], i) => `
    <g clip-path="url(#eye${i})">
      <g class="lid" filter="url(#lidsoft)" style="transform-origin:${cx}px ${cy - ry}px">
        <rect x="${cx - rx - 4}" y="${cy - ry - 4}" width="${2 * rx + 8}" height="${2 * ry + 8}" fill="url(#skin)" transform="rotate(${t} ${cx} ${cy})"/>
        <path d="M${cx - rx - 4} ${cy + ry + 2}Q${cx} ${cy + ry + 12} ${cx + rx + 4} ${cy + ry + 2}" stroke="#2a0b5c" stroke-width="5" fill="none" transform="rotate(${t} ${cx} ${cy})"/>
      </g>
    </g>`).join('');
  const bulbs = ANTENNAE.map(([x, y], i) => `
    <circle class="bulb" cx="${x}" cy="${y}" r="70" fill="url(#halo)" style="transform-origin:${x}px ${y}px;animation-delay:${i * 1.3}s"/>`).join('');
  // Twinkling dust in the empty dark field, placed deterministically.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dust = Array.from({ length: 24 }, () => {
    let x, y;
    do { x = rnd() * 1774; y = rnd() * 887; }
    while (x > 1150 || y > 560 || (x < 900 && y < 400) || (x > 380 && y > 330));
    return `<circle class="dust" cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(0.8 + rnd() * 1.6).toFixed(1)}" style="animation-delay:-${(rnd() * 6).toFixed(2)}s;animation-duration:${(3 + rnd() * 4).toFixed(2)}s"/>`;
  }).join('');

  const h = phone ? 887 + PHONE_BAND : 887;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1774 ${h}" width="1774" height="${h}" role="img" aria-labelledby="t">
<title id="t">askalf. ALF, the violet alien mascot, leans at the window of his orbital workshop above a violet planet, beside the askalf wordmark.</title>
<style>
  .glint { fill: none; stroke: #fdf4ff; stroke-width: 5; stroke-linecap: round; stroke-dasharray: 40 2000; stroke-dashoffset: 40; opacity: 0; animation: run 5.2s cubic-bezier(.45,.05,.55,.95) infinite; filter: url(#glow); }
  @keyframes run { 0% { stroke-dashoffset: 40; opacity: 0 } 8% { opacity: 1 } 80% { opacity: 1 } 100% { stroke-dashoffset: -1000; opacity: 0 } }
  .engine { mix-blend-mode: screen; animation: engine .9s ease-in-out infinite alternate; }
  @keyframes engine { from { opacity: .45; transform: scale(.8) } to { opacity: 1; transform: scale(1.15) } }
  .holo { mix-blend-mode: screen; animation: holo 3.4s ease-in-out infinite; }
  @keyframes holo { 0%,100% { opacity: .2 } 50% { opacity: .85 } }
  .bulb { mix-blend-mode: screen; animation: breathe 2.6s ease-in-out infinite; opacity: .35 }
  @keyframes breathe { 0%,100% { opacity: .25; transform: scale(.85) } 50% { opacity: .95; transform: scale(1.08) } }
  .lid { transform: scaleY(0); animation: blink 6.4s infinite; }
  @keyframes blink { 0%,91% { transform: scaleY(0) } 93.5% { transform: scaleY(1.02) } 96% { transform: scaleY(0) } 97.2% { transform: scaleY(0) } 98.4% { transform: scaleY(1.02) } 100% { transform: scaleY(0) } }
  .aura { opacity: .15; animation: aura 5.2s ease-in-out infinite; }
  @keyframes aura { 0%,100% { opacity: .1 } 50% { opacity: .75 } }
  .dust { fill: #e9d5ff; opacity: 0; animation-name: twinkle; animation-iteration-count: infinite; animation-timing-function: ease-in-out; }
  @keyframes twinkle { 0%,100% { opacity: 0 } 50% { opacity: .75 } }
  .pip { animation: pip 1.6s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
  @keyframes pip { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important } }
</style>
<defs>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <radialGradient id="halo"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".35" stop-color="#f0abfc" stop-opacity=".7"/><stop offset="1" stop-color="#c026d3" stop-opacity="0"/></radialGradient>
  <radialGradient id="skin" cx=".5" cy=".62" r=".62"><stop offset="0" stop-color="#9634ee"/><stop offset=".6" stop-color="#7420d4"/><stop offset="1" stop-color="#4a0fa0"/></radialGradient>
  <filter id="soft" x="-10%" y="-20%" width="120%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
  <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ART_BG}" stop-opacity="0"/><stop offset="1" stop-color="${ART_BG}"/></linearGradient>
  <filter id="lidsoft"><feGaussianBlur stdDeviation="1.2"/></filter>
  <filter id="bright" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  .3 .5 .2 0 -.55"/><feComponentTransfer><feFuncA type="linear" slope="3"/></feComponentTransfer></filter>
  <mask id="letters" maskUnits="userSpaceOnUse" x="${WORDMARK.x}" y="${WORDMARK.y}" width="${WORDMARK.w}" height="${WORDMARK.h}"><use href="#img" filter="url(#bright)"/></mask>
  <radialGradient id="flame"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".35" stop-color="#f0abfc" stop-opacity=".75"/><stop offset="1" stop-color="#c026d3" stop-opacity="0"/></radialGradient>
  <radialGradient id="disc"><stop offset="0" stop-color="#f5d0fe" stop-opacity=".9"/><stop offset=".5" stop-color="#e879f9" stop-opacity=".35"/><stop offset="1" stop-color="#c026d3" stop-opacity="0"/></radialGradient>
  <linearGradient id="plateEdge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.violet}"/><stop offset="1" stop-color="${C.magenta}"/></linearGradient>
  <filter id="plateGlow" x="-5%" y="-10%" width="110%" height="120%"><feGaussianBlur stdDeviation="5"/></filter>
  ${lids}
</defs>
<image id="img" href="data:image/jpeg;base64,${jpg}" width="1774" height="887"/>
<g>${dust}</g>
<g class="aura" filter="url(#soft)" style="mix-blend-mode:screen"><rect x="${WORDMARK.x}" y="${WORDMARK.y}" width="${WORDMARK.w}" height="${WORDMARK.h}" fill="#c084fc" mask="url(#letters)"/></g>
<g>${glints}</g>
<g>${engines}</g>
<ellipse class="holo" cx="${CONSOLE[0]}" cy="${CONSOLE[1]}" rx="92" ry="26" fill="url(#disc)"/>
<g>${bulbs}</g>
<g>${lidShapes}</g>
${heroType(line, phone)}
</svg>
`;
}
