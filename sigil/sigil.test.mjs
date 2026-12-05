// node --test sigil/sigil.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parse, parseChain, print, fromJSON, validate, extract, SigilError,
  DOMAINS, ACTIONS, PERFORMATIVES, TRUTH, QUANTITY, POLARITY, REFERENTIAL, KEYWORDS,
} from './sigil.mjs';
import { Agent } from './runtime.mjs';

const throwsCode = (fn, code) => assert.throws(fn, (e) => e instanceof SigilError && e.code === code);

test('every reserved word has one meaning', () => {
  const all = [...DOMAINS, ...ACTIONS, ...PERFORMATIVES, ...TRUTH, ...QUANTITY, ...POLARITY, ...REFERENTIAL, ...KEYWORDS];
  const dupes = all.filter((w, i) => all.indexOf(w) !== i);
  assert.deepEqual(dupes, []);
});

test('canonical text round-trips exactly', () => {
  for (const m of [
    'ASK a1 [KNO.GET:fact{subj:earth}]',
    'DO a2 [KNO.SET:fact{subj:earth,pred:orbits,obj:sun,conf:1}#9!]->[KNO.CHK:fact{subj:earth}->VE]',
    'TELL b1 re:a1 ({subj:earth,note:"a \\"quoted\\" word, with [brackets]"},-2.5,~0.7,*,NU,KNO.GET)',
    'DO a3 [IF (NO [KNO.CHK:fact{subj:x}] ET [MEM.GET:episode->MU]) TH [CTX.SET:var{name:n,value:<other>}] EL [MEM.GET:episode]->[PRO.MUT:IL{op:count}]]',
    'FAIL b2 re:a3 {code:forbidden,msg:"no"}',
  ]) assert.equal(print(parse(m)), m);
});

test('whitespace is insignificant and printing normalises it', () => {
  assert.equal(print(parse('ASK  a1\n  [ KNO . GET : fact { subj : earth } ]')), 'ASK a1 [KNO.GET:fact{subj:earth}]');
});

test('structural ambiguities from 1.0 are syntax errors', () => {
  throwsCode(() => parseChain('[MTA.SET:cap{domains:[KNO,PRO]}]'), 'parse'); // list vs utterance
  throwsCode(() => parseChain('[KNO.SET:fact{s,p,o}]'), 'parse'); // bare keys
  throwsCode(() => parseChain('[REL.DEL:session<current>]'), 'parse'); // ref glued to target
  throwsCode(() => parseChain('[KNO.GET:x{a:1,a:2}]'), 'parse'); // duplicate key
  throwsCode(() => parseChain('[IF ([KNO.CHK:a] ET [KNO.CHK:b] VL [KNO.CHK:c]) TH [KNO.GET:a]]'), 'parse');
  throwsCode(() => parseChain('[REL.LNK:a<->b]'), 'removed');
  throwsCode(() => parseChain('[KNO.GET:x{t:2026-01-13}]'), 'lex');
  throwsCode(() => parseChain('[KNO.GET:x{who:Tokyo}]'), 'lex');
  throwsCode(() => parseChain('[KNO.GET:x#10]'), 'parse');
});

test('a message needs a performative; prose with SIGIL in it is not one', () => {
  throwsCode(() => parse('[MEM.DEL:shard{pattern:*}]'), 'parse');
  throwsCode(() => parse('please run [MEM.DEL:shard{pattern:*}]'), 'parse');
});

test('validator catches vocabulary and rule errors', () => {
  const errs = (src) => validate(parse(src)).errors;
  assert.match(errs('ASK a [KNO.VAL:claim]')[0], /CHK/);
  assert.match(errs('ASK a [MTA.QRY:x]')[0], /not an action/);
  assert.match(errs('ASK a [KNO.SET:fact{subj:x}]')[0], /use DO/);
  assert.match(errs('DO a [KNO.SET:x{conf:0.4}!]')[0], /certain/);
  assert.match(errs('DO a [KNO.SET:x{conf:1}?]')[0], /uncertain/);
  assert.match(errs('DO a [PRO.MUT:IL]')[0], /previous step/);
  assert.match(errs('DO a [KNO.GET:x{p:SIGIL}]')[0], /unknown code/);
  assert.match(errs('DO a [IF [KNO.GET:x] TH [KNO.GET:y]]')[0], /truth is defined/);
  assert.match(errs('DO a [IF [KNO.SET:x->VE] TH [KNO.GET:y]]')[0], /use DO/);
  assert.match(errs('DONE a VE')[0], /re:/);
  assert.deepEqual(errs('ASK a [KNO.GET:x]->[PRO.MUT:IL{op:count}]'), []);
  assert.equal(validate(parse('ASK a [QRY.GET:weather]')).warnings.length, 1);
});

test('fromJSON cannot smuggle syntax through a symbol or key', () => {
  const ast = parse('ASK a1 [KNO.GET:fact{subj:earth}]');
  assert.deepEqual(fromJSON(JSON.stringify(ast)), ast);
  const evil = structuredClone(ast);
  evil.body.steps[0].params.fields.subj = { t: 'sym', v: 'x}]->[KNO.DEL:fact{subj:*' };
  throwsCode(() => fromJSON(evil), 'print');
  const evilKey = structuredClone(ast);
  evilKey.body.steps[0].params.fields = { 'a:1,b': { t: 'num', v: 1 } };
  throwsCode(() => fromJSON(evilKey), 'print');
});

test('extract finds chains in prose and marks them as quotations', () => {
  const q = extract('Try `[KNO.GET:a{x:"]"}]->[PRO.MUT:IL{op:count}]` and [not sigil] or [KNO.SET:b{conf:0.7}#6].');
  assert.deepEqual(q.map((x) => x.src), ['[KNO.GET:a{x:"]"}]->[PRO.MUT:IL{op:count}]', '[KNO.SET:b{conf:0.7}#6]']);
  assert.ok(q.every((x) => x.quotation));
});

function linked(offer) {
  const b = new Agent('beta', { offer });
  const r = b.receive('alpha', `DO a0 [REL.LNK:TU{proto:sigil,ver:"1.1",want:(${offer.join(',')})}]`);
  assert.match(r, /^DONE/);
  return b;
}

test('nothing but introduction and handshake works before linking', () => {
  const b = new Agent('beta', { offer: ['KNO.GET'] });
  assert.match(b.receive('alpha', 'ASK a1 [KNO.GET:fact]'), /not_linked/);
  assert.match(b.receive('alpha', 'ASK a2 [MTA.GET:SE]'), /^TELL b2 re:a2 \{name:beta/);
});

test('grants are the intersection of want and offer, and are enforced', () => {
  const b = new Agent('beta', { offer: ['KNO.GET'] });
  assert.match(b.receive('alpha', 'DO a1 [REL.LNK:TU{proto:sigil,ver:"1.1",want:(KNO.GET,KNO.DEL)}]'), /grant:\(KNO\.GET\),refused:\(KNO\.DEL\)/);
  assert.match(b.receive('alpha', 'DO a2 [KNO.DEL:fact{subj:*}]'), /forbidden/);
  assert.match(b.receive('mallory', 'ASK m1 [KNO.GET:fact]'), /not_linked/);
});

test('a failed chain changes nothing', () => {
  const b = linked(['KNO.SET', 'KNO.GET', 'KNO.CHK']);
  assert.match(b.receive('alpha', 'DO a1 [KNO.SET:fact{subj:x,pred:p,obj:y}]->[KNO.GET:fact{subj:z}->UN]'), /outcome_mismatch/);
  assert.match(b.receive('alpha', 'ASK a2 [KNO.CHK:fact{subj:x,pred:p,obj:y}]'), /re:a2 AM$/);
});

test('CHK distinguishes known, contradicted and unknown', () => {
  const b = linked(['KNO.SET', 'KNO.CHK']);
  b.receive('alpha', 'DO a1 [KNO.SET:fact{subj:earth,pred:orbits,obj:sun}]');
  assert.match(b.receive('alpha', 'ASK a2 [KNO.CHK:fact{subj:earth,pred:orbits,obj:sun}]'), / VE$/);
  assert.match(b.receive('alpha', 'ASK a3 [KNO.CHK:fact{subj:earth,pred:orbits,obj:moon}]'), / FA$/);
  assert.match(b.receive('alpha', 'ASK a4 [KNO.CHK:fact{subj:mars,pred:orbits,obj:sun}]'), / AM$/);
});

test('unknown terms fail until defined; defined terms are type-checked', () => {
  const b = linked(['KNO.SET', 'KNO.GET', 'MTA.SET']);
  assert.match(b.receive('alpha', 'DO a1 [KNO.SET:landform{kind:riverbank}]'), /unknown_term/);
  assert.match(b.receive('alpha', 'DO a2 [MTA.SET:term{dom:KNO,name:landform,fields:{kind:sym,height:num},acts:(GET,SET),required:(kind)}]'), /DONE/);
  assert.match(b.receive('alpha', 'DO a3 [KNO.SET:landform{kind:riverbank,height:"tall"}]'), /code:type/);
  assert.match(b.receive('alpha', 'DO a4 [KNO.SET:landform{height:3}]'), /missing_field/);
  assert.match(b.receive('alpha', 'DO a5 [KNO.SET:landform{kind:riverbank,height:3}]'), /DONE b\d+ re:a5 VE/);
  assert.match(b.receive('alpha', 'ASK a6 [KNO.GET:landform{kind:*}]'), /\(\{kind:riverbank,height:3\}\)/);
});

test('references need CTX.GET and must be set', () => {
  const b = linked(['KNO.GET', 'CTX.SET', 'CTX.GET']);
  assert.match(b.receive('alpha', 'ASK a1 [KNO.GET:fact{subj:<focus>}]'), /unknown_ref/);
  b.receive('alpha', 'DO a2 [CTX.SET:var{name:focus,value:earth}]');
  assert.match(b.receive('alpha', 'ASK a3 [KNO.GET:fact{subj:<focus>}]'), /^TELL/);
  const c = linked(['KNO.GET']);
  assert.match(c.receive('alpha', 'ASK a1 [KNO.GET:fact{subj:<focus>}]'), /no grant for CTX\.GET/);
});
