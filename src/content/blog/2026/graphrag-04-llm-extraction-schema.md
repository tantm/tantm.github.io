---
title: 'LLM Extraction with a Schema Validator'
description: 'Prompt a model with schema.json, parse its JSON reply, and block every triple that breaks the schema or names something the source doc never mentions. A MockLLM plays the model. Scored on the Part 3 gold set: rules F1 0.80, LLM plus validator F1 0.96. Stdlib Python, real output.'
date: 2026-12-25
category: AI
tags: [graphrag, information-extraction, llm, validation]
lang: en
translationKey: graphrag-04-llm-extraction-schema
series: graphrag
part: 4
draft: true
---

Part 3's regex rules missed four gold triples because they cannot read "The company makes the Kestrel, Heron and Tern". A language model can. It also invents relations and borrows facts from other docs. Here you let a model extract, block what it gets wrong, and score both extractors on the same gold set. You need the Part 3 files.

## What you will build

The rejected triples, each with a reason, then rules and LLM side by side:

```text
REJECT ('Ilse Marten', 'ceo_of', 'Pellinor Cycles') [d3] -> unknown relation 'ceo_of'
REJECT ('Saltmere', 'population', '80,000') [d4] -> unknown relation 'population'
REJECT ('Kestrel', 'range_km', '70') [d5] -> unknown relation 'range_km'
REJECT ('Kestrel', 'battery_from', 'Amberlune Power') [d5] -> object 'Amberlune Power' not in d5 text
REJECT ('Tern', 'made_by', 'Pellinor') [d8] -> object 'Pellinor' has no type
REJECT ('Tern', 'battery_from', 'none') [d8] -> object 'none' has no type
11/17 kept
extractor              found correct    P    R   F1
rules                      9       8 0.89 0.67 0.76
rules + schema             8       8 1.00 0.67 0.80
llm                       17      11 0.65 0.92 0.76
llm + schema              12      11 0.92 0.92 0.92
llm + schema + ground     11      11 1.00 0.92 0.96
```

## Four terms you need

| Term | Meaning in one line |
|---|---|
| **MockLLM** | A stand-in class that replays canned replies, so the code runs with no API key. |
| **Structured output** | Asking the model to reply in a fixed JSON shape that code can parse. |
| **Hallucinated triple** | A triple the model wrote that the source text does not support. |
| **Grounding check** | Every name in a triple must appear in the doc the triple claims to come from. |

The whole run, with the counts from the output above:

```mermaid
flowchart LR
  C["corpus.py<br/>8 docs"] -- "1 prompt per doc" --> L["MockLLM"]
  S["schema.json<br/>4 relations"] -- "listed in prompt" --> L
  L -- "17 triples" --> V["validate.check"]
  V -- "3 unknown relation,<br/>2 name with no type" --> X["rejected: 6"]
  V -- "12 pass" --> G["grounded()"]
  G -- "1 not in d5 text" --> X
  G -- "11 kept" --> F["compare.py<br/>P 1.00, R 0.92, F1 0.96"]
```

## 1. Build the prompt from `schema.json`

**Input.** The model sees the same types and relations the validator enforces, read from the file. The MockLLM plays the model so you can run this with no key; to use a real client you change only `complete()`. Save as `mock_llm.py`:

```python
class MockLLM:
    """Plays the model: replays canned replies in order, so no API key is needed."""
    def __init__(self, replies, verbose=False):
        self.replies, self.prompts, self.verbose = list(replies), [], verbose

    def complete(self, prompt):
        self.prompts.append(prompt)
        reply = self.replies.pop(0)
        if self.verbose:
            print("model said:", reply)
        return reply
```

The replies for d1 to d8 live in `canned.py`. Some are wrong on purpose, the way real replies go wrong. You will meet a relation outside the schema, a short name, a fact copied from another doc and a reply wrapped in a code fence. Open the file to see all eight.

**Code.** Save as `llm_extract.py`:

```python
import json, re
from corpus import DOCS
from validate import SCHEMA

def build_prompt(text):
    rels = "\n".join(f"- {r}: {d['domain']} -> {d['range']}"
                     for r, d in SCHEMA["relations"].items())
    return ("Extract facts from the text as triples.\n"
            f"Entity types: {', '.join(SCHEMA['entity_types'])}\n"
            f"Allowed relations:\n{rels}\n"
            'Reply with JSON only: {"triples": [{"s": ..., "r": ..., "o": ...}]}\n'
            f"Text: {text}")

def parse_reply(reply):
    """Take the outermost {...} so a fenced or chatty reply still parses."""
    m = re.search(r"\{.*\}", reply, re.S)
    return json.loads(m.group()) if m else {"triples": []}

def extract_llm(llm, docs=DOCS):
    triples = []
    for doc_id, text in docs.items():
        data = parse_reply(llm.complete(build_prompt(text)))
        triples += [(t["s"], t["r"], t["o"], doc_id) for t in data["triples"]]
    return triples

if __name__ == "__main__":
    from mock_llm import MockLLM
    from canned import REPLIES
    llm = MockLLM(REPLIES[2:3], verbose=True)
    print(build_prompt(DOCS["d3"]))
    print("---")
    for t in extract_llm(llm, {"d3": DOCS["d3"]}):
        print(t)
```

**Output** of `python3 llm_extract.py` (d3 only):

```text
Extract facts from the text as triples.
Entity types: City, Company, Person, Product
Allowed relations:
- battery_from: Product -> Company
- founded_by: Company -> Person
- made_by: Product -> Company
- plant_in: Company -> City
Reply with JSON only: {"triples": [{"s": ..., "r": ..., "o": ...}]}
Text: Pellinor Cycles is a bike company founded by Ilse Marten. The company makes the Kestrel, Heron and Tern.
---
model said: {"triples": [{"s": "Pellinor Cycles", "r": "founded_by", "o": "Ilse Marten"}, {"s": "Ilse Marten", "r": "ceo_of", "o": "Pellinor Cycles"}, {"s": "Kestrel", "r": "made_by", "o": "Pellinor Cycles"}, {"s": "Heron", "r": "made_by", "o": "Pellinor Cycles"}, {"s": "Tern", "r": "made_by", "o": "Pellinor Cycles"}]}
('Pellinor Cycles', 'founded_by', 'Ilse Marten', 'd3')
('Ilse Marten', 'ceo_of', 'Pellinor Cycles', 'd3')
('Kestrel', 'made_by', 'Pellinor Cycles', 'd3')
('Heron', 'made_by', 'Pellinor Cycles', 'd3')
('Tern', 'made_by', 'Pellinor Cycles', 'd3')
```

**Notice:** the model recovered the three `made_by` triples that Part 3 missed. It also wrote `ceo_of`, a relation the prompt never listed.

## 2. Gate every triple: schema first, then the source text

**Code.** Save as `llm_validate.py`. It reuses `check()` from Part 2 and adds one test the schema cannot do: are both names in the doc?

```python
from corpus import DOCS
from validate import check

def grounded(triple):
    """Both names must appear in the doc the triple claims to come from."""
    s, r, o, src = triple
    for role, name in [("subject", s), ("object", o)]:
        if name not in DOCS[src]:
            return f"{role} {name!r} not in {src} text"
    return None

def gate(triples, grounding=True, verbose=True):
    kept = []
    for t in triples:
        reason = check(t) or (grounded(t) if grounding else None)
        if reason and verbose:
            print(f"REJECT {t[:3]} [{t[3]}] -> {reason}")
        if not reason:
            kept.append(t)
    if verbose:
        print(f"{len(kept)}/{len(triples)} kept")
    return kept

if __name__ == "__main__":
    from mock_llm import MockLLM
    from canned import REPLIES
    from llm_extract import extract_llm
    gate(extract_llm(MockLLM(REPLIES)))
```

**Output** of `python3 llm_validate.py`: the six `REJECT` lines and `11/17 kept` under "What you will build".

**Notice:** the d5 triple passes the schema. Kestrel is a Product, Amberlune Power is a Company, and the fact is even true (d1 says so). Only the grounding check sees that d5 never names Amberlune Power. The trace for d5:

```mermaid
sequenceDiagram
  participant P as llm_extract.py
  participant M as MockLLM
  participant V as llm_validate.py
  P->>M: prompt with 4 relations + d5 text
  M-->>P: Kestrel range_km 70, Kestrel battery_from Amberlune Power
  P->>V: 2 triples tagged d5
  V-->>P: REJECT 1, unknown relation range_km
  V-->>P: REJECT 2, Amberlune Power not in d5 text
```

## 3. Score rules and LLM on the same gold set

**Code.** Save as `compare.py`. It runs both extractors and scores each stage against `GOLD` from Part 3.

```python
from gold import GOLD
from rules import extract
from validate import check
from mock_llm import MockLLM
from canned import REPLIES
from llm_extract import extract_llm
from llm_validate import gate

def prf(found, gold=set(GOLD)):
    found = set(found)
    tp = len(found & gold)
    p, r = tp / len(found), tp / len(gold)
    return len(found), tp, p, r, 2 * p * r / (p + r)

rules = extract()
llm = extract_llm(MockLLM(REPLIES))
rows = [
    ("rules",                 rules),
    ("rules + schema",        [t for t in rules if check(t) is None]),
    ("llm",                   llm),
    ("llm + schema",          gate(llm, grounding=False, verbose=False)),
    ("llm + schema + ground", gate(llm, verbose=False)),
]
print(f"{'extractor':22} found correct    P    R   F1")
for name, ts in rows:
    n, tp, p, r, f1 = prf(ts)
    print(f"{name:22} {n:5} {tp:7} {p:.2f} {r:.2f} {f1:.2f}")
best = set(rows[-1][1])
for t in sorted(set(GOLD) - best):
    print(f"MISS  {t[:3]} [{t[3]}]")
for t in sorted(set(rows[3][1]) - set(GOLD)):
    print(f"WRONG {t[:3]} [{t[3]}] (llm + schema)")
```

**Output** of `python3 compare.py`:

```text
extractor              found correct    P    R   F1
rules                      9       8 0.89 0.67 0.76
rules + schema             8       8 1.00 0.67 0.80
llm                       17      11 0.65 0.92 0.76
llm + schema              12      11 0.92 0.92 0.92
llm + schema + ground     11      11 1.00 0.92 0.96
MISS  ('Tern', 'made_by', 'Pellinor Cycles') [d8]
WRONG ('Kestrel', 'battery_from', 'Amberlune Power') [d5] (llm + schema)
```

**Notice:** the raw LLM scores F1 0.76, the same as raw rules. The model brings recall and the validator brings precision. You need both.

## Common mistake: `json.loads` on the raw reply

The d2 reply starts with "Here are the triples:" and wraps the JSON in a code fence. Save as `naive_parse.py`:

```python
import json
from canned import REPLIES

reply = REPLIES[1]          # the d2 reply
print(json.loads(reply))
```

**Output:**

```text
Traceback (most recent call last):
…
    print(json.loads(reply))
…
json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)
```

**Notice:** inside `extract_llm()`, this one chatty reply would stop the run at d2. Docs d3 to d8 would never be read.

**Fix:** parse through `parse_reply()`, which keeps only the outermost `{...}`. A reply with no JSON gives zero triples for that doc and the run goes on.

## Recap

- Build the prompt from `schema.json`, so the model and the validator read the same rules.
- The schema check blocks invented relations and untyped names. The grounding check blocks well-typed facts copied from another doc.
- On the Part 3 gold set, the LLM plus both checks reaches F1 0.96, against 0.80 for the rules.

**Try it:** before `gate()`, map the short name `"Pellinor"` to `"Pellinor Cycles"` in every triple. Predict the new row for `llm + schema + ground`, then run `compare.py`.

## Check yourself

1. Why does `('Kestrel', 'battery_from', 'Amberlune Power') [d5]` pass `validate.check`?
2. In the Try it, what are P, R and F1 after the alias fix?

<details><summary>See answers</summary>

1. Both names have the right types for `battery_from`. The schema checks types only. It cannot see what d5 says.
2. found=12, correct=12, so P 1.00, R 1.00, F1 1.00. The `'none'` triple is still rejected.

</details>

**Read more:** many model APIs can force a reply to match a JSON Schema. That fixes the shape of the reply, but you still need both checks here, because a well-formed triple can still be wrong. Mapping short names such as "Pellinor" to one entity is Part 5.

*Next up — Part 5: Entity Resolution: Merge the Duplicates.*
