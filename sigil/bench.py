"""Token cost of the same request written as English, SIGIL and JSON.

    pip install tiktoken && python3 sigil/bench.py

tiktoken is OpenAI's tokenizer (o200k_base and cl100k_base), used here as a
stand-in: Claude's tokenizer is not public, so these numbers show the trend,
not Claude's exact counts. For Claude, count the same strings with the
Messages API token-counting endpoint before trusting any efficiency claim.
"""

import tiktoken

CASES = [
    (
        "store a certain fact",
        "Store the fact that Earth orbits the Sun, with certainty.",
        "[KNO.SET:fact{subj:earth,pred:orbits,obj:sun,conf:1.0}!]",
        'DO a1 [KNO.SET:fact{subj:earth,pred:orbits,obj:sun,conf:1}!]',
        '{"do":"set","term":"fact","subj":"earth","pred":"orbits","obj":"sun","conf":1}',
    ),
    (
        "query with parameters",
        "What is the weather in Tokyo right now?",
        "[QRY.GET:weather{location:tokyo,time:now}]",
        'ASK a2 [KNO.GET:weather{location:"Tokyo",time:now}]',
        '{"ask":"get","term":"weather","location":"Tokyo","time":"now"}',
    ),
    (
        "pipeline",
        "Get the data, normalize it, and store the result.",
        "[QRY.GET:data]->[PRO.MUT:data{op:normalize}]->[MEM.SET:result]",
        "DO a3 [KNO.GET:data]->[PRO.MUT:IL{op:normalize}]->[MEM.SET:result{value:IL}]",
        '[{"get":"data"},{"mut":"$prev","op":"normalize"},{"set":"result","value":"$prev"}]',
    ),
    (
        "conditional",
        "If the claim checks out, write a response; otherwise ask for clarification.",
        "[IF [KNO.VAL:claim->VE] TH [PRO.GEN:response] EL [QRY.GET:clarification]]",
        "DO a4 [IF [KNO.CHK:claim] TH [PRO.GEN:response] EL [KNO.GET:clarification]]",
        '{"if":{"chk":"claim"},"then":{"gen":"response"},"else":{"get":"clarification"}}',
    ),
    (
        "handshake",
        "Hi, I'd like to collaborate.",
        "[MTA.GET:SE]->[REL.LNK:TU{mode:collaborative}]",
        'DO a5 [REL.LNK:TU{proto:sigil,ver:"1.1",want:(KNO.GET,KNO.SET)}]',
        '{"link":{"proto":"sigil","ver":"1.1","want":["KNO.GET","KNO.SET"]}}',
    ),
]

DEEP = (
    "[MTA.GET:SE]->[REL.LNK:TU{mode:collaborative}]",
    "⟦ΛΨΘ⊢⊕⊗⊘⊢ΣΕ⟧⊨⟦ΘΨΩ⊢⊘⊕⊘⊢ΤΥ⟪μοδε⊢χολλαβ⟫⟧",
)


def main():
    for name in ("o200k_base", "cl100k_base"):
        enc = tiktoken.get_encoding(name)
        n = lambda s: len(enc.encode(s))
        print(f"\n{name} tokens   English  SIGIL1.0  SIGIL1.1  JSON")
        totals = [0, 0, 0, 0]
        for label, *forms in CASES:
            counts = [n(f) for f in forms]
            totals = [a + b for a, b in zip(totals, counts)]
            print(f"  {label:<22}" + "".join(f"{c:>9}" for c in counts))
        print(f"  {'total':<22}" + "".join(f"{c:>9}" for c in totals))
        print(f"  SIGIL-DEEP handshake: surface {n(DEEP[0])} tokens, deep {n(DEEP[1])} tokens")


if __name__ == "__main__":
    main()
