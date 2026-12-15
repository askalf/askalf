// Shared look for the pulse panels: the deep indigo glass, violet and neon pink of the orbital
// workshop art, its warm amber station lights, and a monospace stack that every platform has,
// since an SVG inside <img> can't load web fonts.
export const C = {
  bg: '#0b0420', panel: '#120530', edge: '#3b1a72', grid: '#22104a', amber: '#ffb547',
  text: '#ece8ff', dim: '#8e84ad', faint: '#5b5378',
  violet: '#8b5cf6', lilac: '#c4b5fd', pink: '#f0abfc', magenta: '#e879f9', blue: '#818cf8',
  allow: '#4ade80', approve: '#fbbf24', block: '#fb4f6d',
};
// The art's own black, for anything drawn past its edge: a phone band under a hero or card has to
// paint it, since GitHub's light theme would otherwise show white through the panel.
export const ART_BG = '#0a0418';
export const MONO = `ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace`;

// Whether a source answered this hour. gather() records it in d.sources; a held over value is real
// but old, so nothing may call it current.
export const isLive = (d, key) => !d.sources || d.sources[key] === 'live';
export const hhmm = (at) => new Date(at).toISOString().slice(11, 16);

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const n = (x) => Number(x).toLocaleString('en-US');

export function ago(iso, now) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400 * 1.5) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}


// A dark glass panel with a header chip and a live dot. `h` is the height.
export function frame({ w = 1000, h, title, label, labelSize = 13, body, css = '', defs = '', footer = '' }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t">
<title id="t">${esc(title)}</title>
<style>
  text { font-family: ${MONO}; }
  .live { animation: live 1.6s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
  @keyframes live { 0%,100% { opacity: 1; transform: scale(1) } 50% { opacity: .35; transform: scale(.7) } }
  .ring { animation: ring 1.6s ease-out infinite; transform-box: fill-box; transform-origin: center; }
  @keyframes ring { 0% { opacity: .8; transform: scale(1) } 100% { opacity: 0; transform: scale(3.2) } }
  ${css}
  @media (prefers-reduced-motion: reduce) { * { animation: none !important } }
</style>
<defs>
  <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.panel}"/><stop offset="1" stop-color="${C.bg}"/></linearGradient>
  <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.violet}"/><stop offset=".55" stop-color="#7c3aed" stop-opacity=".7"/><stop offset="1" stop-color="${C.magenta}"/></linearGradient>
  <radialGradient id="wash" cx=".12" cy="0" r="1"><stop offset="0" stop-color="${C.violet}" stop-opacity=".22"/><stop offset=".55" stop-color="${C.violet}" stop-opacity="0"/></radialGradient>
  <radialGradient id="warm" cx="1" cy="1" r=".7"><stop offset="0" stop-color="${C.amber}" stop-opacity=".07"/><stop offset="1" stop-color="${C.amber}" stop-opacity="0"/></radialGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#f5d0fe" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="edgeglow" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="4"/></filter>
  ${defs}
</defs>
<rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="22" fill="url(#fill)"/>
<rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="22" fill="url(#wash)"/>
<rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="22" fill="url(#warm)"/>
<rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="22" fill="none" stroke="url(#edge)" stroke-width="3" opacity=".55" filter="url(#edgeglow)"/>
<rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="22" fill="none" stroke="url(#edge)" stroke-width="1.6"/>
<rect x="60" y="3.2" width="${w - 120}" height="1.4" fill="url(#rim)"/>
<g transform="translate(26 30)">
  <circle class="ring" cx="5" cy="-4" r="5" fill="none" stroke="${C.allow}" stroke-width="1.5"/>
  <circle class="live" cx="5" cy="-4" r="4.5" fill="${C.allow}"/>
  <text x="20" y="0" font-size="${labelSize}" fill="${C.lilac}" letter-spacing="2.5">${esc(label.toUpperCase())}</text>
</g>
${footer ? `<text x="${w - 26}" y="30" font-size="12" fill="${C.faint}" text-anchor="end">${esc(footer)}</text>` : ''}
${body}
</svg>
`;
}
