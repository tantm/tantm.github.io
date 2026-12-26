---
title: 'A Rule-Based Extractor Baseline'
description: 'Turn the 8-document corpus into triples with four regex rules, score them against a 12-triple gold set, and print precision, recall, F1 and every miss. Rules alone reach F1 0.76; the Part 2 validator lifts precision to 1.00. Stdlib Python, real output.'
date: 2026-12-25
category: AI
tags: [graphrag, information-extraction, regex, evaluation]
lang: en
translationKey: graphrag-03-rule-based-extractor
series: graphrag
part: 3
draft: true
---

Part 2 fixed which triples are allowed. Now a program writes them. Four regex rules read the corpus, a gold set says what they should have found, and a score tells you how close they got. Every later extractor in this series must beat this number. You need `corpus.py`, `schema.json` and `validate.py` from Parts 1 and 2.

## What you will build

An extractor, a score, and the exact list of what it missed:

```text
REJECT ('Saltmere', 'plant_in', 'Corvane Cells') [d7] -> subject 'Saltmere' is City, plant_in needs Company
rules + validator: found=8 gold=12 correct=8
  precision=1.00 recall=0.67 F1=0.80
  MISS  ('Heron', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Kestrel', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Tern', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Corvane Cells', 'plant_in', 'Saltmere') [d7]
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Rule-based extractor** | Hand-written patterns (here, regex) that turn a sentence into triples. No model involved. |
| **Gold set** | The triples a careful human finds in the same text. The answer key. |
| **Precision** | Of the triples the extractor wrote, the share that are in the gold set. |
| **Recall** | Of the gold triples, the share the extractor found. |
| **F1** | The harmonic mean of precision and recall. One number to compare extractors. |

The whole pipeline, with the counts you will see in the output:

```mermaid
flowchart LR
  C["corpus.py<br/>8 docs"] -- "text" --> R["rules.py<br/>R1-R4 regex"]
  R -- "9 triples" --> V["validate.py<br/>schema check"]
  V -- "1 rejected: Saltmere plant_in ..." --> X["dropped"]
  V -- "8 kept" --> S["score.py"]
  G["gold.py<br/>12 triples"] --> S
  S -- "P 1.00, R 0.67, F1 0.80" --> M["4 MISS lines"]
```

## 1. Write the answer key first

**Input.** Read `corpus.py` and list every fact the schema allows. Keep the source doc: d3 and d1 both say Pellinor Cycles makes the Kestrel, and each counts. Save as `gold.py`:

```python
from collections import Counter

# Every schema fact a careful reader finds in corpus.py, one row per (fact, doc)
GOLD = [
    ("Kestrel", "made_by", "Pellinor Cycles", "d1"),
    ("Kestrel", "battery_from", "Amberlune Power", "d1"),
    ("Amberlune Power", "plant_in", "Port Ellery", "d2"),
    ("Pellinor Cycles", "founded_by", "Ilse Marten", "d3"),
    ("Kestrel", "made_by", "Pellinor Cycles", "d3"),
    ("Heron", "made_by", "Pellinor Cycles", "d3"),
    ("Tern", "made_by", "Pellinor Cycles", "d3"),
    ("Corvane Cells", "plant_in", "Saltmere", "d4"),
    ("Heron", "made_by", "Pellinor Cycles", "d6"),
    ("Heron", "battery_from", "Corvane Cells", "d6"),
    ("Corvane Cells", "plant_in", "Saltmere", "d7"),
    ("Tern", "made_by", "Pellinor Cycles", "d8"),
]

if __name__ == "__main__":
    print(len(GOLD), "gold triples")
    for rel, n in sorted(Counter(r for _, r, _, _ in GOLD).items()):
        print(f"  {rel:12} {n}")
    print("docs:", sorted({d for *_, d in GOLD}))
```

**Output** of `python3 gold.py`:

```text
12 gold triples
  battery_from 2
  founded_by   1
  made_by      6
  plant_in     3
docs: ['d1', 'd2', 'd3', 'd4', 'd6', 'd7', 'd8']
```

**Notice:** d5 has no row. "The battery lasts 70 km" is true, but no relation in `schema.json` can hold it.

## 2. Four regex rules, one per relation

**Code.** Save as `rules.py`. A capitalised word run counts as a name. When a sentence says "Its battery" or "Its main factory", the subject is the doc's topic: its first name.

```python
import re
from corpus import DOCS

NAME = r"[A-Z][a-z]+(?: [A-Z][a-z]+)*"   # one or more Capitalised words

# (rule id, relation, regex). A rule with no (?P<s>...) group uses the doc's topic as subject.
RULES = [
    ("R1", "made_by",      rf"The (?P<s>{NAME}) is an? [\w -]+? from (?P<o>{NAME})"),
    ("R2", "battery_from", rf"Its battery(?: pack)? (?:is supplied by|comes from) (?P<o>{NAME})"),
    ("R3", "plant_in",     rf"(?:plant|factory) (?:is )?(?:in|for) (?P<o>{NAME})"),
    ("R4", "founded_by",   rf"(?P<s>{NAME}) is an? [\w ]+? founded by (?P<o>{NAME})"),
]

def topic(text):
    """The doc's first name, skipping a leading 'The'."""
    return re.search(NAME, re.sub(r"^The ", "", text)).group()

def extract(docs=DOCS, verbose=False):
    triples = []
    for doc_id, text in docs.items():
        for rule_id, rel, pattern in RULES:
            for m in re.finditer(pattern, text):
                s = m.groupdict().get("s") or topic(text)
                t = (s, rel, m.group("o"), doc_id)
                triples.append(t)
                if verbose:
                    print(f"{rule_id} {doc_id}: {t[:3]}")
    return triples

if __name__ == "__main__":
    found = extract(verbose=True)
    print(len(found), "triples from", len({t[3] for t in found}), "docs")
```

**Output** of `python3 rules.py`:

```text
R1 d1: ('Kestrel', 'made_by', 'Pellinor Cycles')
R2 d1: ('Kestrel', 'battery_from', 'Amberlune Power')
R3 d2: ('Amberlune Power', 'plant_in', 'Port Ellery')
R4 d3: ('Pellinor Cycles', 'founded_by', 'Ilse Marten')
R3 d4: ('Corvane Cells', 'plant_in', 'Saltmere')
R1 d6: ('Heron', 'made_by', 'Pellinor Cycles')
R2 d6: ('Heron', 'battery_from', 'Corvane Cells')
R3 d7: ('Saltmere', 'plant_in', 'Corvane Cells')
R1 d8: ('Tern', 'made_by', 'Pellinor Cycles')
9 triples from 7 docs
```

**Notice:** R3 fired on d7 and wrote the edge backwards. "Factory for Corvane Cells" matched `for`, and the topic of d7 is the city Saltmere.

## 3. Score against the gold set

**Code.** Save as `score.py`. Both lists become sets of `(subject, relation, object, doc)`, so a triple counts only if it came from the right doc.

```python
from gold import GOLD
from rules import extract

def score(found, gold=GOLD, label="rules"):
    found, gold = set(found), set(gold)
    tp = found & gold
    p = len(tp) / len(found) if found else 0.0
    r = len(tp) / len(gold)
    f1 = 2 * p * r / (p + r) if p + r else 0.0
    print(f"{label}: found={len(found)} gold={len(gold)} correct={len(tp)}")
    print(f"  precision={p:.2f} recall={r:.2f} F1={f1:.2f}")
    for t in sorted(gold - found, key=lambda t: (t[3], t)):
        print(f"  MISS  {t[:3]} [{t[3]}]")
    for t in sorted(found - gold, key=lambda t: (t[3], t)):
        print(f"  WRONG {t[:3]} [{t[3]}]")
    return p, r, f1

if __name__ == "__main__":
    score(extract())
```

**Output** of `python3 score.py`:

```text
rules: found=9 gold=12 correct=8
  precision=0.89 recall=0.67 F1=0.76
  MISS  ('Heron', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Kestrel', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Tern', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Corvane Cells', 'plant_in', 'Saltmere') [d7]
  WRONG ('Saltmere', 'plant_in', 'Corvane Cells') [d7]
```

**Notice:** three of the four misses come from one sentence. Grouped by cause, the misses look like this:

```mermaid
flowchart LR
  D3["d3: 'The company makes the<br/>Kestrel, Heron and Tern.'"] -- "subject is 'The company',<br/>objects are a list" --> M1["3 MISS made_by"]
  D7["d7: 'Saltmere city council approved<br/>a second factory for Corvane Cells.'"] -- "city comes first,<br/>R3 takes it as subject" --> M2["1 MISS plant_in<br/>+ 1 WRONG reversed"]
```

## 4. The validator removes the wrong triple

**Code.** Save as `pipeline.py`. It runs the rules, drops what `validate.check` rejects, and scores what is left.

```python
from rules import extract
from validate import check
from score import score

found = extract()
kept = []
for t in found:
    reason = check(t)
    if reason:
        print(f"REJECT {t[:3]} [{t[3]}] -> {reason}")
    else:
        kept.append(t)
score(kept, label="rules + validator")
```

**Output:** the block under "What you will build": `precision=1.00 recall=0.67 F1=0.80`.

**Notice:** the schema fixed precision, not recall. The d7 fact is still missing. Only a better reader can recover it.

## Common mistake: score facts and drop the source

It is tempting to compare `(subject, relation, object)` and ignore the doc. Save as `score_facts.py`:

```python
from gold import GOLD
from rules import extract
from validate import check
from score import score

drop_source = lambda ts: {t[:3] for t in ts}
kept = [t for t in extract() if check(t) is None]
score(drop_source(kept), drop_source(GOLD), label="facts only")
```

**Output:**

```text
facts only: found=8 gold=8 correct=8
  precision=1.00 recall=1.00 F1=1.00
```

**Notice:** the same extractor now looks perfect. Each d3 fact also appears in another doc, so its miss disappears. Add one product that only d3 lists and recall drops, with no warning.

**Fix:** keep the doc ID in both sets, as `score.py` does. Part 10 needs those IDs to cite sources anyway.

## Recap

- Write `gold.py` before the extractor. A score means nothing without an answer key.
- Four regex rules found 8 of 12 gold triples, all in sentences shaped like the rule.
- The validator from Part 2 removed the one reversed triple. The four misses need a reader that handles "The company" and lists.

**Try it:** add rule R5 for "The company makes the A, B and C". Split the list on `", "` and `" and "`, use `topic(text)` as the object. Predict the new recall, then run `pipeline.py`.

## Check yourself

1. Why does R3 give Saltmere as the subject in d7?
2. With R5 added and the validator on, which gold triple is still missed?

<details><summary>See answers</summary>

1. R3 has no subject group, so it uses the doc topic. The first name in d7 is "Saltmere".
2. `('Corvane Cells', 'plant_in', 'Saltmere') [d7]`. Recall becomes 11/12 = 0.92, F1 0.96.

</details>

**Read more:** a trained named-entity recognition (NER) model could replace the `NAME` regex. This series skips that step and goes straight to an LLM reader.

*Next up — Part 4: LLM Extraction with a Schema Validator.*
