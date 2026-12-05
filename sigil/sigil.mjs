// SIGIL 1.1 (proposal), prototype core: lexer, parser, printer, validator and
// a quotation extractor. Zero dependencies, Node 20+. The grammar is in SPEC.md.

export const VERSION = '1.1';

export const DOMAINS = Object.freeze(['KNO', 'PRO', 'MEM', 'REL', 'QRY', 'SYN', 'VAL', 'TMP', 'CTX', 'MTA']);
// 1.0 had VAL as both a domain (Valence) and an action (Validate). The action is CHK in 1.1.
export const ACTIONS = Object.freeze(['GET', 'SET', 'MUT', 'DEL', 'CMP', 'MRG', 'SPL', 'CHK', 'GEN', 'LNK']);
// New in 1.1: every message says what kind of speech act it is.
export const PERFORMATIVES = Object.freeze(['ASK', 'TELL', 'DO', 'DONE', 'FAIL']);
export const TRUTH = Object.freeze(['VE', 'FA', 'AM']);
export const QUANTITY = Object.freeze(['NU', 'UN', 'MU', 'AL']);
export const POLARITY = Object.freeze(['PO', 'NE', 'NI', 'HI', 'LO']);
export const REFERENTIAL = Object.freeze(['SE', 'TU', 'IL', 'NOS']);
export const KEYWORDS = Object.freeze(['IF', 'TH', 'EL', 'ET', 'VL', 'NO']);
export const OUTCOMES = Object.freeze(['VE', 'FA', 'AM', 'NU', 'UN', 'MU']);
export const READ_ONLY = Object.freeze(['GET', 'CMP', 'CHK']);

const VALUE_CODES = new Set([...TRUTH, ...QUANTITY, ...POLARITY, ...REFERENTIAL, ...DOMAINS, ...ACTIONS]);

export class SigilError extends Error {
  constructor(code, message, pos) {
    super(pos == null ? message : `${message} (at ${pos})`);
    this.code = code;
    this.pos = pos;
  }
}

// ---------------------------------------------------------------- lexer

const RE = {
  ws: /\s+/y,
  num: /-?\d+(?:\.\d+)?/y,
  up: /[A-Z]+/y,
  id: /[a-z][a-z0-9_]*(?:-[a-z0-9_]+)*/y,
  str: /"(?:[^"\\\u0000-\u001f]|\\.)*"/y,
};
const at = (re, src, i) => {
  re.lastIndex = i;
  const m = re.exec(src);
  return m ? m[0] : null;
};
const REMOVED = [
  ['<->', '`<->` is removed in 1.1: use [REL.LNK:...{dir:both}]'],
  ['::', '`::` is removed in 1.1: it had no defined meaning'],
  ['@', '`@` is removed in 1.1: it had no defined meaning; use a ctx parameter'],
];

export function lex(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    let m = at(RE.ws, src, i);
    if (m) { i += m.length; continue; }
    const removed = REMOVED.find(([s]) => src.startsWith(s, i));
    if (removed) throw new SigilError('removed', removed[1], i);
    if (src.startsWith('->', i)) { toks.push({ k: '->', pos: i }); i += 2; continue; }
    const c = src[i];
    if ('[]{}()<>,:.#!?~*'.includes(c)) { toks.push({ k: c, pos: i }); i += 1; continue; }
    if (c === '"') {
      m = at(RE.str, src, i);
      if (!m) throw new SigilError('lex', 'unterminated string or raw control character in string', i);
      let v;
      try { v = JSON.parse(m); } catch { throw new SigilError('lex', 'bad escape in string', i); }
      toks.push({ k: 'str', v, pos: i }); i += m.length; continue;
    }
    if ((m = at(RE.num, src, i))) {
      const after = src.slice(i + m.length, i + m.length + 2);
      if (/^[A-Za-z_]/.test(after) || /^[-.:]\d/.test(after)) throw new SigilError('lex', 'malformed number (dates, times and versions are strings: "2026-01-13")', i);
      toks.push({ k: 'num', v: Number(m), raw: m, pos: i }); i += m.length; continue;
    }
    if ((m = at(RE.up, src, i))) {
      if (/[a-z0-9_]/.test(src[i + m.length] ?? '')) throw new SigilError('lex', 'mixed case: codes are UPPER, identifiers are lower, proper names are "strings"', i);
      toks.push({ k: 'up', v: m, pos: i }); i += m.length; continue;
    }
    if ((m = at(RE.id, src, i))) {
      if (/[A-Z]/.test(src[i + m.length] ?? '')) throw new SigilError('lex', 'mixed case: codes are UPPER, identifiers are lower, proper names are "strings"', i);
      toks.push({ k: 'id', v: m, pos: i }); i += m.length; continue;
    }
    throw new SigilError('lex', `unexpected character ${JSON.stringify(c)}`, i);
  }
  return toks;
}

// --------------------------------------------------------------- parser

const show = (t) => (t.k === 'up' || t.k === 'id' ? t.v : t.k === 'num' ? t.raw : t.k === 'str' ? 'a string' : `\`${t.k}\``);

class Parser {
  constructor(src) { this.src = src; this.toks = lex(src); this.i = 0; }
  get tok() { return this.toks[this.i]; }
  is(k, v) { const t = this.tok; return !!t && t.k === k && (v === undefined || t.v === v); }
  isUp(...vs) { return this.is('up') && vs.includes(this.tok.v); }
  next() { return this.toks[this.i++]; }
  take(k, what) { if (!this.is(k)) this.fail(`expected ${what ?? `\`${k}\``}`); return this.next(); }
  fail(msg, t = this.tok) {
    throw new SigilError('parse', `${msg}, found ${t ? show(t) : 'end of input'}`, t ? t.pos : this.src.length);
  }
  done() { if (this.tok) this.fail('expected end of input'); }

  message() {
    if (!this.isUp(...PERFORMATIVES)) {
      this.fail('expected a performative (ASK, TELL, DO, DONE or FAIL): SIGIL without one is a quotation, not a message');
    }
    const perf = this.next().v;
    const id = this.take('id', 'a lowercase message id').v;
    let re = null;
    if (this.is('id') && this.tok.v === 're' && this.toks[this.i + 1]?.k === ':') {
      this.i += 2;
      re = this.take('id', 'the id of the message being answered').v;
    }
    const body = !this.tok ? null : this.is('[') ? this.chain() : this.value();
    this.done();
    return { type: 'message', perf, id, re, body };
  }

  chain() {
    const steps = [this.step()];
    while (this.is('->')) { this.next(); steps.push(this.step()); }
    return { type: 'chain', steps };
  }

  step() {
    this.take('[');
    const node = this.isUp('IF') ? this.ifExpr() : this.utt();
    this.take(']');
    return node;
  }

  utt() {
    const dom = this.take('up', 'a domain').v;
    this.take('.', '`.` between domain and action');
    const act = this.take('up', 'an action').v;
    this.take(':', '`:` before the target');
    let target;
    if (this.is('id') || this.is('up')) target = this.next().v;
    else this.fail('expected a target');
    const params = this.is('{') ? this.obj() : null;
    let weight = null, cert = null, outcome = null;
    if (this.is('#')) {
      this.next();
      const n = this.take('num', 'an importance 0-9 after `#`');
      if (!/^[0-9]$/.test(n.raw)) this.fail('importance is one digit 0-9', n);
      weight = n.v;
    }
    if (this.is('!') || this.is('?')) cert = this.next().k;
    if (this.is('->')) { this.next(); outcome = this.take('up', 'an outcome (VE FA AM NU UN MU) after `->` inside brackets').v; }
    if (!this.is(']')) this.fail('expected `]` (order inside brackets: target, {params}, #weight, !/?, ->outcome)');
    return { type: 'utt', dom, act, target, params, weight, cert, outcome };
  }

  ifExpr() {
    this.next(); // IF
    const cond = this.cond();
    if (!this.isUp('TH')) this.fail('expected TH');
    this.next();
    const then = this.chain();
    let otherwise = null;
    if (this.isUp('EL')) { this.next(); otherwise = this.chain(); }
    return { type: 'if', cond, then, else: otherwise };
  }

  cond() {
    if (this.isUp('NO')) { this.next(); return { type: 'not', cond: this.cond() }; }
    if (this.is('(')) {
      this.next();
      const items = [this.cond()];
      let op = null;
      while (this.isUp('ET', 'VL')) {
        const t = this.next();
        if (op && t.v !== op) throw new SigilError('parse', 'ET and VL in one group is ambiguous: group them with ( )', t.pos);
        op = t.v;
        items.push(this.cond());
      }
      if (!op) this.fail('expected ET or VL in a ( ) group');
      this.take(')');
      return { type: op === 'ET' ? 'all' : 'any', items };
    }
    return { type: 'test', chain: this.chain() };
  }

  value() {
    const t = this.tok;
    if (!t) this.fail('expected a value');
    switch (t.k) {
      case 'num': this.next(); return { t: 'num', v: t.v };
      case '~': { this.next(); const n = this.take('num', 'a number after `~`'); return { t: 'num', v: n.v, approx: true }; }
      case 'str': this.next(); return { t: 'str', v: t.v };
      case 'id': this.next(); return { t: 'sym', v: t.v };
      case '*': this.next(); return { t: 'any' };
      case '<': { this.next(); const name = this.take('id', 'a reference name').v; this.take('>'); return { t: 'ref', name }; }
      case '(': return this.list();
      case '{': return this.obj();
      case 'up': {
        this.next();
        let v = t.v;
        if (this.is('.')) { this.next(); v += '.' + this.take('up', 'an action after `.`').v; }
        return { t: 'code', v };
      }
      case '[': this.fail('expected a value (lists are ( ), because [ ] is only for utterances)'); break;
      default: this.fail('expected a value');
    }
  }

  list() {
    this.take('(');
    const items = [];
    if (!this.is(')')) {
      items.push(this.value());
      while (this.is(',')) { this.next(); items.push(this.value()); }
    }
    this.take(')', '`,` or `)`');
    return { t: 'list', items };
  }

  obj() {
    this.take('{');
    const fields = {};
    if (!this.is('}')) {
      for (;;) {
        const k = this.take('id', 'a lowercase parameter name');
        if (Object.hasOwn(fields, k.v)) throw new SigilError('parse', `duplicate parameter ${k.v}`, k.pos);
        if (!this.is(':')) this.fail(`expected \`:\` and a value after ${k.v} (bare keys like {s,p,o} are not allowed)`);
        this.next();
        fields[k.v] = this.value();
        if (!this.is(',')) break;
        this.next();
      }
    }
    this.take('}', '`,` or `}`');
    return { t: 'obj', fields };
  }
}

const PERF_START = new RegExp(`^\\s*(?:${PERFORMATIVES.join('|')})\\s`);

/** Parse one message: `PERF id [re:id] body`. Throws SigilError. */
export function parse(src) {
  if (!PERF_START.test(src)) {
    throw new SigilError('parse', 'a message starts with a performative (ASK, TELL, DO, DONE or FAIL): SIGIL without one is a quotation, not a message', 0);
  }
  return new Parser(src).message();
}

/** Parse a bare utterance chain, such as a quotation. Throws SigilError. */
export function parseChain(src) {
  const p = new Parser(src);
  const c = p.chain();
  p.done();
  return c;
}

// -------------------------------------------------------------- printer
// The printer checks the shape of every atom, so an AST built from JSON
// cannot smuggle syntax in through a symbol or a key.

const ID = /^[a-z][a-z0-9_]*(?:-[a-z0-9_]+)*$/;
const UP = /^[A-Z]+$/;
const CODE = /^[A-Z]+(?:\.[A-Z]+)?$/;
const bad = (what, v) => { throw new SigilError('print', `${what} ${JSON.stringify(v)} is not printable`); };
const ident = (v, what) => (typeof v === 'string' && ID.test(v) ? v : bad(what, v));
const upper = (v, re, what) => (typeof v === 'string' && re.test(v) ? v : bad(what, v));

export function print(n) {
  if (n?.type === 'message') {
    let s = `${upper(n.perf, UP, 'performative')} ${ident(n.id, 'message id')}`;
    if (n.re != null) s += ` re:${ident(n.re, 'reply id')}`;
    if (n.body != null) s += ' ' + (n.body.type === 'chain' ? print(n.body) : printValue(n.body));
    return s;
  }
  if (n?.type === 'chain') {
    if (!Array.isArray(n.steps) || n.steps.length === 0) bad('chain', n.steps);
    return n.steps.map(printStep).join('->');
  }
  return printValue(n);
}

function printStep(s) {
  if (s?.type === 'utt') {
    let out = `${upper(s.dom, UP, 'domain')}.${upper(s.act, UP, 'action')}:`;
    out += typeof s.target === 'string' && UP.test(s.target) ? s.target : ident(s.target, 'target');
    if (s.params != null) out += printValue(s.params.t ? s.params : bad('params', s.params));
    if (s.weight != null) out += '#' + (Number.isInteger(s.weight) && s.weight >= 0 && s.weight <= 9 ? s.weight : bad('weight', s.weight));
    if (s.cert != null) out += s.cert === '!' || s.cert === '?' ? s.cert : bad('certainty', s.cert);
    if (s.outcome != null) out += '->' + upper(s.outcome, UP, 'outcome');
    return `[${out}]`;
  }
  if (s?.type === 'if') {
    return `[IF ${printCond(s.cond)} TH ${print(s.then)}${s.else ? ` EL ${print(s.else)}` : ''}]`;
  }
  return bad('step', s?.type);
}

function printCond(c) {
  switch (c?.type) {
    case 'test': return print(c.chain);
    case 'not': return `NO ${printCond(c.cond)}`;
    case 'all': case 'any':
      if (!Array.isArray(c.items) || c.items.length < 2) bad('condition group', c.items);
      return `(${c.items.map(printCond).join(c.type === 'all' ? ' ET ' : ' VL ')})`;
    default: return bad('condition', c?.type);
  }
}

export function printValue(v) {
  switch (v?.t) {
    case 'num': {
      const s = typeof v.v === 'number' && Number.isFinite(v.v) ? String(v.v) : bad('number', v.v);
      if (/e/i.test(s)) bad('number', v.v);
      return (v.approx ? '~' : '') + s;
    }
    case 'str': return typeof v.v === 'string' ? JSON.stringify(v.v) : bad('string', v.v);
    case 'sym': return ident(v.v, 'symbol');
    case 'code': return upper(v.v, CODE, 'code');
    case 'ref': return `<${ident(v.name, 'reference')}>`;
    case 'any': return '*';
    case 'list': return Array.isArray(v.items) ? `(${v.items.map(printValue).join(',')})` : bad('list', v.items);
    case 'obj': {
      if (v.fields == null || typeof v.fields !== 'object' || Array.isArray(v.fields)) bad('object', v.fields);
      return `{${Object.entries(v.fields).map(([k, x]) => `${ident(k, 'parameter')}:${printValue(x)}`).join(',')}}`;
    }
    default: return bad('value', v?.t);
  }
}

/** Build a message from its JSON form. Goes through the printer and parser, so the result is always well formed. */
export function fromJSON(obj) {
  return parse(print(typeof obj === 'string' ? JSON.parse(obj) : obj));
}

// ------------------------------------------------------------ validator
// Syntax is the parser's job; this checks vocabulary and the rules the
// grammar cannot express. Accepts a message or a bare chain.

export function validate(node) {
  const errors = [];
  const warnings = [];

  const checkValue = (v, hasPrev, where) => {
    switch (v.t) {
      case 'code': {
        const parts = v.v.split('.');
        if (parts.length === 2) {
          if (!DOMAINS.includes(parts[0]) || !ACTIONS.includes(parts[1])) errors.push(`${where}: ${v.v} is not DOMAIN.ACTION`);
        } else if (!VALUE_CODES.has(v.v)) {
          errors.push(`${where}: unknown code ${v.v}${v.v === 'SIGIL' ? ' (write the protocol name as a symbol: sigil)' : ''}`);
        } else if (v.v === 'IL' && !hasPrev) {
          errors.push(`${where}: IL means the previous step's result, and there is none here`);
        }
        break;
      }
      case 'list': v.items.forEach((x) => checkValue(x, hasPrev, where)); break;
      case 'obj': for (const [k, x] of Object.entries(v.fields)) checkValue(x, hasPrev, `${where}.${k}`); break;
      default: break;
    }
  };

  const checkUtt = (u, readOnly, hasPrev, path) => {
    const where = `${path} ${u.dom}.${u.act}:${u.target}`;
    if (!DOMAINS.includes(u.dom)) errors.push(`${where}: unknown domain ${u.dom}`);
    if (u.dom === 'QRY') warnings.push(`${where}: QRY is deprecated in 1.1; asking is a performative (ASK [KNO.GET:...])`);
    if (u.act === 'VAL') errors.push(`${where}: the Validate action is CHK in 1.1 (VAL is the Valence domain)`);
    else if (u.act === 'QRY') errors.push(`${where}: QRY is not an action; use ASK with GET`);
    else if (!ACTIONS.includes(u.act)) errors.push(`${where}: unknown action ${u.act}`);
    // MUT on IL transforms the value in flight and stores nothing, so it is pure.
    const pure = READ_ONLY.includes(u.act) || (u.act === 'MUT' && u.target === 'IL');
    if (readOnly && ACTIONS.includes(u.act) && !pure) {
      errors.push(`${where}: ${u.act} changes state, which is not allowed in an ASK or an IF condition; use DO`);
    }
    if (UP.test(u.target)) {
      if (!REFERENTIAL.includes(u.target)) errors.push(`${where}: an UPPER target must be SE, TU, IL or NOS`);
      else if (u.target === 'IL' && !hasPrev) errors.push(`${where}: IL means the previous step's result, and there is none here`);
    }
    if (u.params) checkValue(u.params, hasPrev, where);
    if (u.outcome && !OUTCOMES.includes(u.outcome)) errors.push(`${where}: outcome must be one of ${OUTCOMES.join(' ')}`);
    const conf = u.params?.fields.conf;
    if (conf) {
      if (conf.t !== 'num' || conf.v < 0 || conf.v > 1) errors.push(`${where}: conf must be a number 0-1`);
      else if (u.cert === '!' && conf.v < 1) errors.push(`${where}: ! means certain, but conf is ${conf.v}`);
      else if (u.cert === '?' && conf.v === 1) errors.push(`${where}: ? means uncertain, but conf is 1`);
    }
  };

  const checkCond = (c, hasPrev, path) => {
    if (c.type === 'test') {
      checkChain(c.chain, true, hasPrev, path);
      const last = c.chain.steps.at(-1);
      if (last.type === 'utt' && !last.outcome && last.act !== 'CHK') {
        errors.push(`${path}: a condition must end in a CHK or an ->outcome, so its truth is defined`);
      }
    } else if (c.type === 'not') checkCond(c.cond, hasPrev, path);
    else c.items.forEach((x) => checkCond(x, hasPrev, path));
  };

  const checkChain = (c, readOnly, hasPrev, path) => {
    c.steps.forEach((s, i) => {
      const p = `${path}step ${i + 1}`;
      const prev = i > 0 || hasPrev;
      if (s.type === 'if') {
        checkCond(s.cond, prev, `${p} IF `);
        checkChain(s.then, readOnly, prev, `${p} TH `);
        if (s.else) checkChain(s.else, readOnly, prev, `${p} EL `);
      } else checkUtt(s, readOnly, prev, p);
    });
  };

  if (node.type === 'chain') {
    checkChain(node, false, false, '');
  } else {
    const { perf, re, body } = node;
    if (perf === 'DONE' && !re) errors.push('DONE must answer a message (re:<id>)');
    if (perf === 'FAIL') {
      if (!(body?.t === 'obj' && body.fields.code?.t === 'sym')) errors.push('FAIL needs a body {code:<symbol>,...}');
      else if (!re && body.fields.code.v !== 'syntax') errors.push('FAIL must answer a message (re:<id>) unless that message could not be parsed');
    }
    if ((perf === 'ASK' || perf === 'DO') && body?.type !== 'chain') errors.push(`${perf} needs an utterance`);
    if (body?.type === 'chain') checkChain(body, perf === 'ASK', false, '');
    else if (body) checkValue(body, false, 'body');
  }
  return { ok: errors.length === 0, errors, warnings };
}

// ------------------------------------------------------------ extractor
// SIGIL found inside prose is a quotation. It is returned as data, never as
// a message: a message must start with a performative and arrive on a channel.

export function extract(text) {
  const found = [];
  const start = /\[(?=\s*(?:[A-Z]{3}\s*\.|IF\b))/g;
  let m;
  while ((m = start.exec(text))) {
    const end = scanChain(text, m.index);
    if (end < 0) continue;
    const src = text.slice(m.index, end);
    try {
      const chain = parseChain(src);
      found.push({ index: m.index, src, chain, quotation: true, check: validate(chain) });
      start.lastIndex = end;
    } catch (e) {
      found.push({ index: m.index, src, error: e.message, quotation: true });
      start.lastIndex = end;
    }
  }
  return found;
}

function closeBracket(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (c === '"') {
      for (j++; j < text.length && text[j] !== '"'; j++) if (text[j] === '\\') j++;
      if (j >= text.length) return -1;
    } else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return j + 1;
  }
  return -1;
}

function scanChain(text, i) {
  let end = closeBracket(text, i);
  while (end > 0) {
    const m = /^\s*->\s*\[/.exec(text.slice(end));
    if (!m) break;
    const next = closeBracket(text, end + m[0].length - 1);
    if (next < 0) break;
    end = next;
  }
  return end;
}
