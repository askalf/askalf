# SIGIL 1.1: prototype

A working parser, validator and two-agent runtime for SIGIL, rebuilt from
the 1.0 paper with its gaps fixed. [REVIEW.md](REVIEW.md) lists the gaps and
why each change was made. Zero dependencies, Node 20+.

```
node sigil/demo.mjs                   # two agents talk; the paper's examples are checked; an injection is refused
node --test sigil/sigil.test.mjs      # 14 tests
pip install tiktoken && python3 sigil/bench.py   # token cost against English and JSON
```

| File | What it is |
|---|---|
| `sigil.mjs` | Lexer, parser, printer (`print(parse(m)) === m`), validator, quotation extractor, `fromJSON` |
| `runtime.mjs` | `Agent`: lexicon, handshake and grants, chains that apply all steps or none, an in-memory store shaped like SUBSTRATE's |
| `demo.mjs` | The transcript worth reading first |
| `bench.py` | Token counts |

## Grammar

Whitespace between tokens is ignored. `print` writes the canonical form.

```
message  := PERF id ('re' ':' id)? body?
PERF     := ASK | TELL | DO | DONE | FAIL
body     := chain | value
chain    := step ('->' step)*                       -- pipeline: IL in a step is the previous step's result
step     := '[' (utt | if) ']'
utt      := DOM '.' ACT ':' target obj? ('#' DIGIT)? ('!' | '?')? ('->' OUTCOME)?
target   := id | SE | TU | IL | NOS
if       := 'IF' cond 'TH' chain ('EL' chain)?
cond     := chain                                   -- must end in CHK or ->OUTCOME; read-only
          | 'NO' cond
          | '(' cond ('ET' cond)+ ')' | '(' cond ('VL' cond)+ ')'   -- one connective per group
value    := num | '~' num | string | id | code | '<' id '>' | '*' | list | obj
list     := '(' (value (',' value)*)? ')'
obj      := '{' (id ':' value (',' id ':' value)*)? '}'
code     := UPPER | DOM '.' ACT                     -- must be a known word
id       := [a-z][a-z0-9_]*(-[a-z0-9_]+)*           -- names you define
string   := JSON string                             -- proper names, free text, dates, versions
num      := -?[0-9]+(.[0-9]+)?
OUTCOME  := VE | FA | AM | NU | UN | MU
```

Domains: `KNO PRO MEM REL QRY SYN VAL TMP CTX MTA` (`QRY` is deprecated).
Actions: `GET SET MUT DEL CMP MRG SPL CHK GEN LNK`.
Every reserved word has one meaning; a test checks this.

## Semantics

| Performative | Means | Reply |
|---|---|---|
| `ASK id [chain]` | Answer this; read-only (`GET`, `CMP`, `CHK`, `PRO.MUT:IL`) | `TELL id re:… value` or `FAIL` |
| `DO id [chain]` | Do this | `DONE id re:… value` or `FAIL` |
| `TELL id body` | I assert this | none |
| `FAIL id re:… {code:…,msg:"…"}` | It did not happen, and why | none |

Session: `ASK x [MTA.GET:SE]` asks what an agent offers and which terms it knows.
`DO x [REL.LNK:TU{proto:sigil,ver:"1.1",want:(KNO.GET,…)}]` returns
`{grant:(…),refused:(…)}`, and every later step is checked against the grant.
Until the link, only those two messages work. `[REL.DEL:TU]` unlinks.

Results: `SET` gives `VE`. `GET` gives a list. `DEL` gives a count. `CHK` gives
`VE` (known), `FA` (contradicted) or `AM` (nothing known). Outcomes test truth
(`VE FA AM`) or count (`NU UN MU`). A failed outcome fails the chain, and the
chain changes nothing.

Failure codes: `syntax invalid not_linked forbidden unknown_term unknown_field
type missing_field unknown_ref outcome_mismatch unsupported exists version
protocol unknown_op`.

## Prototype limits

- Sender identity comes from the caller of `receive()`; nothing is signed.
- Only `GET SET DEL CHK` work on stored terms, and `PRO.MUT:IL` supports `count first pluck sort`. The other actions parse and validate, but the runtime answers `unsupported`.
- CHK's `FA` assumes a predicate has a single value.
- The store is in memory. A SUBSTRATE adapter would replace `Agent.table()`.
