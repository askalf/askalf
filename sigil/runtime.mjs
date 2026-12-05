// SIGIL 1.1 prototype runtime: an agent that answers messages from an
// in-memory store shaped like SUBSTRATE's (facts, episodes, shards, context).
// What it adds over the 1.0 paper: a shared lexicon that targets must come
// from, grants agreed in the handshake, request/reply ids, typed failures,
// and chains that apply all of their steps or none.

import { parse, print, printValue, validate, DOMAINS, ACTIONS, REFERENTIAL, TRUTH, VERSION } from './sigil.mjs';

export class Fail extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const SYM = (v) => ({ t: 'sym', v });
const STR = (v) => ({ t: 'str', v });
const NUM = (v) => ({ t: 'num', v });
const CODE = (v) => ({ t: 'code', v });
const LIST = (items) => ({ t: 'list', items });
const OBJ = (fields) => ({ t: 'obj', fields });

const TYPES = {
  term: (v) => v.t === 'sym' || v.t === 'str',
  sym: (v) => v.t === 'sym',
  str: (v) => v.t === 'str',
  num: (v) => v.t === 'num',
  code: (v) => v.t === 'code',
  list: (v) => v.t === 'list',
  obj: (v) => v.t === 'obj',
  any: () => true,
};

// GET, SET, DEL and CHK are generic over every term; the others need a
// meaning per term, and this prototype does not define any.
const GENERIC = ['GET', 'SET', 'DEL', 'CHK'];

export const BASE_LEXICON = Object.freeze({
  'KNO:fact': { acts: ['GET', 'SET', 'DEL', 'CHK'], fields: { subj: 'term', pred: 'term', obj: 'term', conf: 'num' }, required: ['subj', 'pred', 'obj'] },
  'MEM:episode': { acts: ['GET', 'SET', 'DEL'], fields: { text: 'str', tags: 'list' }, required: ['text'] },
  'MEM:shard': { acts: ['GET', 'SET', 'DEL'], fields: { pattern: 'term', body: 'str' }, required: ['pattern', 'body'] },
  'CTX:var': { acts: ['GET', 'SET', 'DEL'], fields: { name: 'sym', value: 'any' }, required: ['name', 'value'] },
  'MTA:term': { acts: ['GET', 'SET'], fields: { dom: 'code', name: 'sym', fields: 'obj', acts: 'list', required: 'list' }, required: ['dom', 'name', 'fields', 'acts'] },
});

export function eq(a, b) {
  if (a.t !== b.t) return false;
  switch (a.t) {
    case 'num': case 'str': case 'sym': case 'code': return a.v === b.v; // `~` is informational
    case 'ref': return a.name === b.name;
    case 'any': return true;
    case 'list': return a.items.length === b.items.length && a.items.every((x, i) => eq(x, b.items[i]));
    case 'obj': {
      const ka = Object.keys(a.fields);
      return ka.length === Object.keys(b.fields).length && ka.every((k) => Object.hasOwn(b.fields, k) && eq(a.fields[k], b.fields[k]));
    }
    default: return false;
  }
}

const matchRow = (row, filter) =>
  Object.entries(filter).every(([k, f]) => Object.hasOwn(row, k) && (f.t === 'any' || eq(row[k], f)));

/** Does a result satisfy an ->outcome? Truth outcomes test a CHK; quantity outcomes count a list or a number. */
export function satisfies(outcome, v) {
  if (TRUTH.includes(outcome)) return v.t === 'code' && v.v === outcome;
  const n = v.t === 'list' ? v.items.length : v.t === 'num' ? v.v : v.t === 'code' && v.v === 'NU' ? 0 : null;
  if (n === null) return false;
  return outcome === 'NU' ? n === 0 : outcome === 'UN' ? n === 1 : n > 1;
}

export class Agent {
  /**
   * @param {string} name lowercase; also the prefix of its message ids
   * @param {{offer?: string[]}} opts the DOMAIN.ACTION pairs this agent will grant a peer
   */
  constructor(name, { offer = [] } = {}) {
    this.name = name;
    this.offer = new Set(offer);
    this.lexicon = new Map(Object.entries(structuredClone(BASE_LEXICON)));
    this.tables = new Map();
    this.peers = new Map();
    this.inbox = [];
    this.seq = 0;
  }

  nextId() { return `${this.name[0]}${++this.seq}`; }

  out(perf, re, body) { return print({ type: 'message', perf, id: this.nextId(), re, body }); }

  failBody(code, msg) { return OBJ({ code: SYM(code), msg: STR(msg) }); }

  /** Handle one message line from a peer on an authenticated channel. Returns the reply line, or null. */
  receive(from, line) {
    let msg;
    try { msg = parse(line); } catch (e) { return this.out('FAIL', null, this.failBody('syntax', e.message)); }
    const { errors } = validate(msg);
    if (errors.length) return this.out('FAIL', msg.id, this.failBody('invalid', errors.join('; ')));
    if (msg.perf === 'TELL') { this.inbox.push({ from, msg }); return null; }
    if (msg.perf === 'DONE' || msg.perf === 'FAIL') return null;

    const snapshot = structuredClone({ tables: this.tables, lexicon: this.lexicon, peers: this.peers });
    try {
      const value = this.execChain(msg.body, { from }, null);
      return this.out(msg.perf === 'ASK' ? 'TELL' : 'DONE', msg.id, value ?? CODE('NU'));
    } catch (e) {
      if (!(e instanceof Fail)) throw e;
      Object.assign(this, snapshot); // all steps or none
      return this.out('FAIL', msg.id, this.failBody(e.code, e.message));
    }
  }

  execChain(chain, env, input, testLast = false) {
    let prev = input;
    chain.steps.forEach((s, i) => {
      const last = i === chain.steps.length - 1;
      prev = s.type === 'if' ? this.execIf(s, env, prev) : this.execUtt(s, env, prev, testLast && last);
    });
    return prev;
  }

  execIf(s, env, input) {
    if (this.execCond(s.cond, env, input)) return this.execChain(s.then, env, input);
    return s.else ? this.execChain(s.else, env, input) : CODE('NU');
  }

  execCond(c, env, input) {
    switch (c.type) {
      case 'not': return !this.execCond(c.cond, env, input);
      case 'all': return c.items.every((x) => this.execCond(x, env, input));
      case 'any': return c.items.some((x) => this.execCond(x, env, input));
      default: {
        const r = this.execChain(c.chain, env, input, true);
        return r.t === 'code' && r.v === 'VE';
      }
    }
  }

  allowed(env, key) {
    const peer = this.peers.get(env.from);
    if (!peer) throw new Fail('not_linked', `link first: DO <id> [REL.LNK:TU{proto:sigil,ver:"${VERSION}",want:(...)}]`);
    if (!peer.grant.has(key)) throw new Fail('forbidden', `${env.from} has no grant for ${key}`);
  }

  execUtt(u, env, input, test) {
    const key = `${u.dom}.${u.act}`;
    const handshake = key === 'REL.LNK' && u.target === 'TU';
    const intro = key === 'MTA.GET' && u.target === 'SE';
    const unlink = key === 'REL.DEL' && u.target === 'TU';
    if (!handshake && !intro && !unlink) this.allowed(env, key);
    const params = u.params ? this.resolve(u.params, env, input) : OBJ({});

    let result;
    if (handshake) result = this.link(env.from, params.fields);
    else if (intro) result = this.introduce();
    else if (unlink) { this.peers.delete(env.from); result = CODE('VE'); }
    else if (u.target === 'IL') result = this.transform(u, params.fields, input);
    else if (REFERENTIAL.includes(u.target)) throw new Fail('unsupported', `${key}:${u.target} has no meaning in this prototype`);
    else result = this.table(u, params.fields, env);

    if (u.outcome) {
      const ok = satisfies(u.outcome, result);
      if (test) return CODE(ok ? 'VE' : 'FA');
      if (!ok) throw new Fail('outcome_mismatch', `${key}:${u.target} expected ${u.outcome}, got ${printValue(result)}`);
    }
    return result;
  }

  resolve(v, env, input) {
    switch (v.t) {
      case 'ref': {
        this.allowed(env, 'CTX.GET'); // reading a reference reads context
        const row = (this.tables.get('CTX:var') ?? []).find((r) => r.name.v === v.name);
        if (!row) throw new Fail('unknown_ref', `<${v.name}> is not set; set it with [CTX.SET:var{name:${v.name},value:...}]`);
        return row.value;
      }
      case 'code':
        if (v.v !== 'IL') return v;
        if (input == null) throw new Fail('invalid', 'IL used with no previous result');
        return input;
      case 'list': return LIST(v.items.map((x) => this.resolve(x, env, input)));
      case 'obj': return OBJ(Object.fromEntries(Object.entries(v.fields).map(([k, x]) => [k, this.resolve(x, env, input)])));
      default: return v;
    }
  }

  link(from, f) {
    if (!(f.proto?.t === 'sym' && f.proto.v === 'sigil')) throw new Fail('protocol', 'proto must be sigil');
    if (!(f.ver?.t === 'str' && f.ver.v === VERSION)) throw new Fail('version', `this agent speaks "${VERSION}"`);
    const wanted = f.want?.t === 'list' ? f.want.items : [];
    if (!wanted.every((x) => x.t === 'code' && x.v.includes('.'))) throw new Fail('invalid', 'want is a list of DOMAIN.ACTION');
    const names = wanted.map((x) => x.v);
    const grant = names.filter((k) => this.offer.has(k));
    this.peers.set(from, { grant: new Set(grant) });
    return OBJ({ ver: STR(VERSION), grant: LIST(grant.map(CODE)), refused: LIST(names.filter((k) => !this.offer.has(k)).map(CODE)) });
  }

  introduce() {
    return OBJ({
      name: SYM(this.name),
      ver: STR(VERSION),
      offers: LIST([...this.offer].map(CODE)),
      terms: LIST([...this.lexicon.keys()].map(STR)),
    });
  }

  transform(u, f, input) {
    if (u.dom !== 'PRO' || u.act !== 'MUT') throw new Fail('unsupported', 'only PRO.MUT acts on IL in this prototype');
    if (input == null) throw new Fail('invalid', 'IL used with no previous result');
    const items = input.t === 'list' ? input.items : [input];
    const by = f.by?.v;
    const field = (o) => (o.t === 'obj' && by ? o.fields[by] : undefined);
    switch (f.op?.v) {
      case 'count': return NUM(items.length);
      case 'first': return items[0] ?? CODE('NU');
      case 'pluck': return LIST(items.map(field).filter(Boolean));
      case 'sort': return LIST([...items].sort((a, b) => String(field(a)?.v ?? '').localeCompare(String(field(b)?.v ?? ''))));
      default: throw new Fail('unknown_op', `op must be count, first, pluck or sort; got ${f.op ? printValue(f.op) : 'none'}`);
    }
  }

  table(u, f, env) {
    const key = `${u.dom}:${u.target}`;
    const term = this.lexicon.get(key);
    if (!term) throw new Fail('unknown_term', `${key} is not in my lexicon; ask [MTA.GET:SE] for my terms, or define it with MTA.SET:term`);
    if (!term.acts.includes(u.act)) throw new Fail('unsupported', `${u.act} is not defined for ${key}`);
    for (const [k, v] of Object.entries(f)) {
      const type = term.fields[k];
      if (!type) throw new Fail('unknown_field', `${key} has no field ${k}; its fields are ${Object.keys(term.fields).join(', ')}`);
      if (v.t === 'any') {
        if (u.act === 'SET') throw new Fail('invalid', '* is a filter; SET needs values');
      } else if (!TYPES[type](v)) throw new Fail('type', `${key}.${k} must be ${type}, got ${printValue(v)}`);
    }
    if (!this.tables.has(key)) this.tables.set(key, []);
    const rows = this.tables.get(key);

    switch (u.act) {
      case 'SET': {
        const missing = term.required.filter((k) => !f[k]);
        if (missing.length) throw new Fail('missing_field', `${key} needs ${missing.join(', ')}`);
        if (key === 'MTA:term') this.define(f, env);
        if (!rows.some((r) => eq(OBJ(r), OBJ(f)))) rows.push(f);
        return CODE('VE');
      }
      case 'GET': return LIST(rows.filter((r) => matchRow(r, f)).map(OBJ));
      case 'DEL': {
        const keep = rows.filter((r) => !matchRow(r, f));
        const n = rows.length - keep.length;
        this.tables.set(key, keep);
        return NUM(n);
      }
      case 'CHK': {
        const hits = rows.filter((r) => matchRow(r, f));
        if (hits.length) return CODE(hits.every((r) => r.conf?.t === 'num' && r.conf.v < 0.5) ? 'AM' : 'VE');
        // A fact with the same subject and predicate but another object contradicts
        // the claim. This assumes the predicate has one value, which is not always so.
        if (key === 'KNO:fact' && f.subj && f.pred && f.obj && rows.some((r) => eq(r.subj, f.subj) && eq(r.pred, f.pred))) return CODE('FA');
        return CODE('AM'); // nothing known either way
      }
      default: throw new Fail('unsupported', `${u.act} is not implemented`);
    }
  }

  define(f, env) {
    const dom = f.dom.v;
    if (!DOMAINS.includes(dom)) throw new Fail('invalid', `dom must be a domain, got ${dom}`);
    const key = `${dom}:${f.name.v}`;
    if (this.lexicon.has(key)) throw new Fail('exists', `${key} is already defined`);
    const fields = {};
    for (const [k, v] of Object.entries(f.fields.fields)) {
      if (v.t !== 'sym' || !TYPES[v.v]) throw new Fail('type', `field ${k}: type must be one of ${Object.keys(TYPES).join(', ')}`);
      fields[k] = v.v;
    }
    const acts = f.acts.items.map((x) => x.v);
    const bad = acts.filter((a) => !ACTIONS.includes(a) || !GENERIC.includes(a));
    if (bad.length) throw new Fail('unsupported', `this prototype can define terms with ${GENERIC.join(', ')} only, not ${bad.join(', ')}`);
    const required = (f.required?.items ?? []).map((x) => x.v);
    if (!required.every((r) => Object.hasOwn(fields, r))) throw new Fail('invalid', 'required names a field the term does not have');
    this.lexicon.set(key, { acts, fields, required, definedBy: env.from });
  }
}
