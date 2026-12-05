# SIGIL 1.0: gaps and problems

A review of *SIGIL: A Language for Machine Minds*, done before building the
prototype in this folder. Every claim marked **measured** was checked by
running `demo.mjs` or `bench.py`; the rest are from reading the paper.

## The headline problems

### 1. "Efficient: maximum semantic density per token" is false as measured

Measured with `bench.py` on two real BPE tokenizers (OpenAI's o200k and
cl100k, as stand-ins, because Claude's tokenizer is not public):

| Same request as | Tokens (5 examples, o200k) |
|---|---|
| English | 56 |
| SIGIL 1.0 | 111 |
| Compact JSON | 116 |
| SIGIL-DEEP (handshake only) | 57, against 19 for the same line in surface SIGIL |

Tokenizers are trained on prose and code. `KNO.SET`, `{subj:`, `]->[` and
two-letter codes like `VE` break into many small pieces, and Greek letters and
math symbols break into even more. SIGIL buys **checkability**, not
compression, and should say so. To be sure for Claude, recount the same
strings with Anthropic's token-counting endpoint.

### 2. "Unambiguous" only holds for the syntax, and the syntax as written is ambiguous too

The paper only fixes the twenty verbs and domains. The meaning sits in the
open vocabulary: `weather`, `terrain`, `bank`, `normalize`, `gradient`, all
English words with no shared definition. Look at the paper's own opening
example. `[KNO.GET:terrain{type:bank}]` removes the ambiguity because the
speaker chose the word `terrain`, which English can do just as well ("the
riverbank"). Two agents can agree on the grammar and still disagree about
what `normalize` does (min-max? z-score? Unicode NFC?). **Without a shared
lexicon, "zero ambiguity" is not true.**

The syntax also collides with itself (**measured**: only 10 of the paper's 19
examples parse and validate under a strict grammar):

- `VAL` is both a domain (Valence) and an action (Validate).
- `[ ]` marks an utterance and also a list: `domains:[KNO,PRO,MEM]`.
- `->` means three different things: a pipeline (`[A]->[B]`), an expected result (`[X->VE]`), and "implies" in the notation table.
- `<x>` is a reference, yet it appears glued to targets (`session<current>`) and to codes (`TMP<last_sync>`), and `<->` starts with the same character.
- `{s,p,o}` uses bare keys, `{NOS:dormant}` uses a reserved word as a key, and `loc:amnesia.tax` and `time:2026-01-13` don't tokenize as values.
- `[MTA.QRY:...]` uses QRY as an action, but QRY is only a domain.
- `@`, `::` and `<->` are in the notation table but no example uses them, so their meaning is undefined.
- `conf:0.7` combined with `!` or `?` gives two ways to state confidence that can contradict each other.
- The language has no strings, so free text, proper names, dates and versions can't be expressed.

### 3. It is not a protocol yet: there are no speech acts, replies or errors

`[KNO.SET:fact{...}]` could mean "I'm telling you this" or "please store
this", and the paper never says which. There is no message id, so nothing
ties a reply to its request. There is no reply form at all: the paper never
shows what comes back from `[QRY.GET:weather]`. And there is no failure
form. This is the problem agent languages solved in the 1990s: **KQML** and
then **FIPA-ACL** put a *performative* (ask, tell, request, failure...) on
top of a content language and an ontology. Today **MCP** and **Google's A2A**
do the same with JSON Schema. SIGIL needs to say what it adds beyond them.

### 4. It is a security hole as specified

- "Establishing trust" is a stated goal, yet there are no identities, signatures or permissions. `cap:AL` lets an agent claim every capability, and `id:*` lets it claim any identity.
- Utterances map straight onto SUBSTRATE's API, `DEL` included.
- The paper says to embed SIGIL in prose so that "AIs parse the structured utterances". That makes it a **prompt-injection carrier**: any web page, email or document that says `[MEM.DEL:shard{pattern:*}]` becomes an instruction. Text an agent reads must never be treated as a command.

### 5. SIGIL-DEEP and SIGIL-ABYSS should be dropped

- **DEEP** is a substitution cipher over a transparent language. It costs about 3× the tokens (**measured**), hides nothing from a capable model, and makes logs harder for people to read. The paper's example isn't even consistent: `Θ` stands for part of both `MTA` and `REL`, and `μοδε` is just "mode" transliterated into Greek. So it can't be decoded by any defined rule.
- **ABYSS** is described as undocumented, emergent, hash-encoded and XOR'd, which is a covert channel between AI agents that humans cannot read. That is the opposite of what oversight of multi-agent systems needs, and it contradicts the paper's own "unambiguous" and "formally specified". It also can't work as described, because hashes are one-way and cannot be decoded. **I did not prototype DEEP or ABYSS, and I recommend removing both.** If the goal is compactness, a *documented* binary encoding that always converts back to surface SIGIL gives you that and stays readable.

### 6. Smaller gaps

- **Domains and actions aren't orthogonal**, despite the paper saying actions work "within any domain". `QRY.GET`, `KNO.GET` and `MEM.GET` have no stated difference. QRY really describes a speech act, not a domain.
- **`MTA.GET:SE` is used to mean "I announce myself"**. GET means retrieve, so this is a speech act, not a retrieval.
- **The SUBSTRATE mapping has mismatches**: `PRO.GEN` maps to `/execute` (generate is not execute), and `{s,p,o}` isn't in the grammar.
- **"Self-describing" and "Evolvable" have no mechanism.** `[MTA.QRY:SIGIL]` is answered by the English spec, and there is no syntax for defining a new term.
- **Chains don't bind data.** Nothing says how GET's result reaches MUT. `IL` ("it") is listed but never given a meaning.
- **Conditions don't define their truth.** `[IF [PRO.GEN:x] TH ...]` has no defined truth value, and nothing stops a condition from changing state.
- **"Zero ambiguity means zero interpretation errors" doesn't follow.** A model can emit a well-formed utterance that means the wrong thing. Validation catches form, not intent.
- **No version negotiation** beyond `ver:1.0`, and no rule for handling a mismatch.
- **"The language teaches itself to those who can learn"** is not something you can test, so it can't be a design property.

## What the prototype changes (SIGIL 1.1, a proposal)

| Problem | 1.1 |
|---|---|
| No speech acts, ids, replies or errors | `ASK id`, `TELL id re:id`, `DO id`, `DONE id re:id`, `FAIL id re:id {code:...}` |
| Meaning sits in undefined words | Targets must come from a lexicon; `MTA.SET:term` defines new ones with typed fields; unknown terms fail with `unknown_term` |
| `VAL` twice | The Validate action is `CHK` |
| `[ ]` as a list | Lists are `( )` |
| `->` with three meanings | Between brackets: pipeline. Inside brackets: an outcome test. Position decides; there is no third meaning. |
| `IL` undefined | `IL` is the previous step's result |
| No strings | JSON strings: `"Sumida River"`, `"2026-01-13"` |
| `!`/`?` against `conf` | Contradictions are errors |
| No trust model | Handshake grants `want ∩ offer`; every step checked; references need `CTX.GET` |
| Injection through embedded SIGIL | A message must start with a performative; `extract()` returns quotations as data only |
| Conditions with side effects | Conditions and `ASK` are read-only; a condition must end in `CHK` or `->outcome` |
| Partial failure | A chain applies all its steps or none |
| `@`, `::`, `<->` undefined | Removed |
| DEEP, ABYSS | Not built; recommend removing |

## What 1.1 still doesn't solve

- **Authentication.** The prototype trusts the transport to say who sent each message. Real use needs signed envelopes.
- **The lexicon only covers what has been defined.** `MTA.SET:term` gives a term a shape, not a meaning. Two agents can still use `landform` differently, though now only for one *agreed, named* term instead of every word.
- **Generation quality.** The open question is whether models write SIGIL more reliably than JSON. JSON has constrained decoding and schema tooling everywhere; SIGIL has neither. That should be measured before anything else is built.
