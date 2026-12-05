// Reads a config and the sources it names into normalized events:
// { ts, ingest, source, host, type, seq, raw }.
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, resolve } from 'node:path';
import { get } from './match.mjs';
import { parseDuration } from './stats.mjs';
import { BUILTIN_TAMPER } from './rules.mjs';

// Epoch seconds, epoch milliseconds, numeric strings and ISO 8601. A zoneless ISO time is UTC.
export function parseTime(v) {
  if (v == null || v === '') return NaN;
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return parseTime(Number(s));
  const iso = s.replace(' ', 'T');
  return Date.parse(/^\d{4}-\d\d-\d\dT[\d:.]+$/.test(iso) ? `${iso}Z` : iso);
}

const IP = /^(\d{1,3}\.){3}\d{1,3}$|:/;

// Hosts compare lowercase and, unless keepDomain is set, without their domain, so WEB-01.corp.example
// in one source and web-01 in another are the same host. Aliases map any remaining names.
export function normHost(h, opt = {}) {
  if (h == null || h === '') return null;
  let s = String(h).trim().toLowerCase();
  if (!opt.keepDomain && !IP.test(s)) s = s.split('.')[0];
  return opt.aliases?.[s] ?? s;
}

const pair = (m) => (Array.isArray(m) ? [m[0], m[1] ?? m[0]] : [m, m]);

export function resolveConfig(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('config must be a JSON object');
  if (!raw.sources || !Object.keys(raw.sources).length) throw new Error('config needs at least one source under "sources"');
  const sources = {};
  for (const [name, s] of Object.entries(raw.sources)) {
    if (!s.map?.ts || !s.map?.host) throw new Error(`source "${name}" needs map.ts and map.host`);
    sources[name] = {
      name,
      paths: s.path == null ? [] : [].concat(s.path),
      map: s.map,
      types: s.types ?? null,
      expectEveryHost: !!s.expectEveryHost,
      label: s.label ?? name,
    };
  }
  const corroborate = (raw.corroborate ?? []).map((r, i) => {
    const id = r.id ?? `rule-${i + 1}`;
    for (const side of ['from', 'to'])
      if (!sources[r[side]?.source]) throw new Error(`corroborate rule "${id}": ${side}.source must name a source`);
    return {
      id,
      description: r.description ?? `${r.from.source} events should appear in ${r.to.source}`,
      from: r.from,
      to: r.to,
      match: (r.match ?? ['host']).map(pair),
      withinMs: parseDuration(r.within ?? '2m'),
      expect: r.expect ?? null,
    };
  });
  return {
    bucketMs: parseDuration(raw.bucket ?? '5m'),
    minGapMs: parseDuration(raw.minGap ?? '10m'),
    alpha: raw.alpha ?? 1e-7,
    maxLagMs: parseDuration(raw.maxLag ?? '10m'),
    futureToleranceMs: parseDuration(raw.futureTolerance ?? '30s'),
    skewToleranceMs: parseDuration(raw.skewTolerance ?? '30s'),
    linkWindowMs: parseDuration(raw.linkWindow ?? '30m'),
    window: raw.window ? { start: parseTime(raw.window.start), end: parseTime(raw.window.end) } : null,
    host: { keepDomain: !!raw.host?.keepDomain, aliases: raw.host?.aliases ?? {} },
    sources,
    inventory: raw.inventory ?? null,
    corroborate,
    tamper: [...(raw.builtinTamper === false ? [] : BUILTIN_TAMPER), ...(raw.tamper ?? [])],
  };
}

export function normalize(rec, src, cfg) {
  const ts = parseTime(get(rec, src.map.ts));
  if (!Number.isFinite(ts)) return 'noTs';
  const host = normHost(get(rec, src.map.host), cfg.host);
  if (!host) return 'noHost';
  let type = src.map.type ? get(rec, src.map.type) : null;
  type = type == null ? null : String(type);
  if (type != null && src.types && Object.hasOwn(src.types, type)) type = src.types[type];
  const seqRaw = src.map.seq ? get(rec, src.map.seq) : undefined;
  const seq = seqRaw == null || seqRaw === '' ? undefined : Number(seqRaw);
  const ingest = src.map.ingest ? parseTime(get(rec, src.map.ingest)) : NaN;
  return { ts, ingest, source: src.name, host, type, seq: Number.isFinite(seq) ? seq : undefined, raw: rec };
}

const blankStats = () => ({ lines: 0, events: 0, badJson: 0, noTs: 0, noHost: 0 });

async function readLines(path, onLine) {
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of rl) onLine(line);
}

// Loads every source's files (JSON Lines: one JSON object per line).
export async function loadEvents(cfg, baseDir) {
  const events = [];
  const stats = {};
  for (const src of Object.values(cfg.sources)) {
    const st = (stats[src.name] = blankStats());
    for (const p of src.paths) {
      await readLines(resolve(baseDir, p), (line) => {
        if (!line.trim()) return;
        st.lines++;
        let rec;
        try {
          rec = JSON.parse(line);
        } catch {
          st.badJson++;
          return;
        }
        const e = normalize(rec, src, cfg);
        if (typeof e === 'string') st[e]++;
        else {
          st.events++;
          events.push(e);
        }
      });
    }
  }
  return { events, stats };
}

// Normalizes records already in memory: { sourceName: [record or JSON line, ...] }.
export function eventsFrom(cfg, recordsBySource) {
  const events = [];
  const stats = {};
  for (const [name, recs] of Object.entries(recordsBySource)) {
    const src = cfg.sources[name];
    if (!src) throw new Error(`records given for unknown source "${name}"`);
    const st = (stats[name] = blankStats());
    for (let rec of recs) {
      st.lines++;
      if (typeof rec === 'string') {
        try {
          rec = JSON.parse(rec);
        } catch {
          st.badJson++;
          continue;
        }
      }
      const e = normalize(rec, src, cfg);
      if (typeof e === 'string') st[e]++;
      else {
        st.events++;
        events.push(e);
      }
    }
  }
  return { events, stats };
}

// The inventory: an array, or a path to a JSON array or JSON Lines file, of
// { host, tier?, group?, expect?: [source, ...] }.
export function loadInventory(cfg, baseDir) {
  let inv = cfg.inventory;
  if (inv == null) return [];
  if (typeof inv === 'string') {
    const text = readFileSync(resolve(baseDir, inv), 'utf8').trim();
    inv = text.startsWith('[') ? JSON.parse(text) : text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  }
  return inv.map((x) => ({ ...x, host: normHost(x.host, cfg.host) }));
}

export function readConfig(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  return { raw, cfg: resolveConfig(raw), baseDir: dirname(resolve(path)) };
}
