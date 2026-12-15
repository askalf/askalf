// A product tile: the art as it was made, moving, over a strip with that product's live numbers.
// The README sets the four two across. The art never holds a number: every figure is drawn each
// hour from the same sources as the rest of the page. One that has never had a source reads as a
// dash, and one whose source failed this hour keeps its last good value under a heading and a dim
// pip that say it is not live.
//
// Two across on a phone, a tile is about 165 px wide, where two figures would be unreadable. So the
// phone tile carries the first figure only, in larger type.
import { readFileSync } from 'node:fs';
import { C, ART_BG, esc, MONO } from './kit.mjs';

const ART_W = 1774, H = 887;
export const TILE_W = 1168; // the scene; the art's empty glass display, to the right of it, is cut
export const EDGE = 56; // the strip's side margin
export const COL_2 = 640; // where the second figure starts
// Type sizes by layout, in tile units.
export const TYPE = {
  wide: { heading: 30, value: 104, label: 38, foot: 28 },
  phone: { heading: 58, value: 170, label: 68 },
};
const STRIP = { wide: 252, phone: 400 };
const GAP = 16; // clear space under a tile, so the grid's two rows stand apart
const dash = (v) => (v === null || v === undefined || v === '' || Number.isNaN(v) ? '-' : v);

function livePip(x, y, heading, size, live) {
  return `<g transform="translate(${x} ${y})">
  ${live ? `<circle class="ring" r="${size * 0.36}" fill="none" stroke="${C.allow}" stroke-width="3"/>
  <circle class="live" r="${size * 0.33}" fill="${C.allow}"/>` : `<circle r="${size * 0.33}" fill="${C.faint}"/>`}
  <text x="${size * 0.93}" y="${size * 0.36}" font-size="${size}" letter-spacing="4" fill="${C.lilac}">${esc(heading)}</text>
</g>`;
}

function strip({ heading, figures, foot, live }, phone) {
  const t = phone ? TYPE.phone : TYPE.wide;
  const top = H + (phone ? 70 : 46), value = H + (phone ? 262 : 162), label = H + (phone ? 350 : 216);
  const rows = (phone ? figures.slice(0, 1) : figures).map((f, i) => `<text x="${i ? COL_2 : EDGE}" y="${value}" font-size="${t.value}" font-weight="700" fill="${f.color ?? C.text}" filter="url(#soft)">${esc(dash(f.value))}</text>
<text x="${i ? COL_2 : EDGE}" y="${label}" font-size="${t.label}" fill="${C.lilac}">${esc(f.label)}</text>`).join('\n');
  return `<rect y="${H - 70}" width="${TILE_W}" height="71" fill="url(#fade)"/>
<rect y="${H}" width="${TILE_W}" height="${phone ? STRIP.phone : STRIP.wide}" fill="${ART_BG}"/>
${livePip(EDGE + t.heading * 0.36, top, heading, t.heading, live)}
${!phone && foot ? `<text x="${TILE_W - EDGE}" y="${top + t.heading * 0.36}" text-anchor="end" font-size="${t.foot}" fill="${C.dim}">${esc(foot)}</text>` : ''}
${rows}`;
}

export function renderCard({ artPath, title, heading, figures, foot, live = true, life }, { phone = false } = {}) {
  const jpg = readFileSync(artPath).toString('base64');
  const w = TILE_W, h = H + (phone ? STRIP.phone : STRIP.wide);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h + GAP}" width="${w}" height="${h + GAP}" role="img" aria-labelledby="t">
<title id="t">${esc(title)}</title>
<style>
  text { font-family: ${MONO}; }
  .live { animation: live 1.6s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
  @keyframes live { 0%,100% { opacity: 1; transform: scale(1) } 50% { opacity: .35; transform: scale(.7) } }
  .ring { animation: ring 1.6s ease-out infinite; transform-box: fill-box; transform-origin: center; }
  @keyframes ring { 0% { opacity: .8; transform: scale(1) } 100% { opacity: 0; transform: scale(3) } }
  ${life.css}
  @media (prefers-reduced-motion: reduce) { * { animation: none !important } }
</style>
<defs>
  <clipPath id="tile"><rect width="${w}" height="${h}" rx="44"/></clipPath>
  <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ART_BG}" stop-opacity="0"/><stop offset="1" stop-color="${ART_BG}"/></linearGradient>
  <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.violet}"/><stop offset="1" stop-color="${C.magenta}"/></linearGradient>
  <filter id="soft" x="-20%" y="-30%" width="140%" height="160%"><feGaussianBlur stdDeviation="7" result="b"/><feColorMatrix in="b" type="matrix" values="0 0 0 0 .75  0 0 0 0 .45  0 0 0 0 1  0 0 0 .55 0" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  ${life.defs}
</defs>
<g clip-path="url(#tile)">
<image href="data:image/jpeg;base64,${jpg}" width="${ART_W}" height="${H}"/>
${life.over}
${strip({ heading, figures, foot, live }, phone)}
</g>
<rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="42" fill="none" stroke="url(#edge)" stroke-width="6"/>
</svg>
`;
}
