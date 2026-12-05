// Field access and matching on normalized events: { ts, ingest, source, host, type, seq, raw }.
// Paths are dotted: "host", "type", "raw.winlog.event_id".

export function get(obj, path) {
  let o = obj;
  for (const k of path.split('.')) {
    if (o == null) return undefined;
    o = o[k];
  }
  return o;
}

// Strings compare case-insensitively and numbers compare by value, so 1102 matches "1102".
export function eq(actual, want) {
  if (want == null) return actual == null;
  if (actual == null) return false;
  if (typeof actual === 'object') return false;
  return String(actual).toLowerCase() === String(want).toLowerCase();
}

const oneOf = (actual, want) => (Array.isArray(want) ? want.some((w) => eq(actual, w)) : eq(actual, want));

export function matchWhere(e, where) {
  if (!where) return true;
  for (const [path, want] of Object.entries(where)) if (!oneOf(get(e, path), want)) return false;
  return true;
}

// A selector: { source?, type?, where?, any?: [where, ...] }. Every given part must hold.
export function matchRule(e, r) {
  if (r.source && e.source !== r.source) return false;
  if (r.type != null && !oneOf(e.type, r.type)) return false;
  if (!matchWhere(e, r.where)) return false;
  if (r.any && !r.any.some((w) => matchWhere(e, w))) return false;
  return true;
}
