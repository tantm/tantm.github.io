---
title: 'Entity Resolution: Merge the Duplicates'
description: 'Collect every name the model wrote, compare only names in the same block with Jaro-Winkler, merge matches with union-find, and score the clusters against a gold answer key. 18 mentions become 11 entities at pairwise F1 1.00; a threshold of 0.85 drops it to 0.83. Stdlib Python, real output.'
date: 2026-12-25
category: AI
tags: [graphrag, entity-resolution, knowledge-graph, evaluation]
lang: en
translationKey: graphrag-05-entity-resolution-merge
series: graphrag
part: 5
draft: true
---

Part 4's Try it mapped "Pellinor" to "Pellinor Cycles" by hand. Four new docs add "Pellinor Cycles Ltd", "PELLINOR CYCLES" and a rival called "Pellmarsh Cycles". Here a program decides which names are the same company, and a gold answer key checks it. You need the Part 4 files.

## What you will build

Eighteen names become eleven entities, and a pairwise score shows that only the right ones merged:

```text
18 mentions -> 11 entities
  MERGE ['Amberlune Power', 'Amberlune Power Co.']
  MERGE ['Corvane Cells', 'Corvane Cells Inc']
  MERGE ['Kestrel', 'Kestrel e-bike']
  MERGE ['PELLINOR CYCLES', 'Pellinor', 'Pellinor Cycles', 'Pellinor Cycles Ltd']
  MERGE ['Port Ellery', 'Pt. Ellery']
…
threshold entities merged-pairs correct    P    R   F1
     0.88       11           10      10 1.00 1.00 1.00
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Mention** | One spelling of a name as the model wrote it, with its type. |
| **Entity resolution** | Deciding which mentions name the same real thing, then merging them. |
| **Blocking** | Comparing only mentions that share a cheap key, instead of every pair. |
| **Jaro-Winkler** | A string score from 0 to 1 that rewards shared characters and a shared prefix. |
| **Union-find** | A structure that merges groups: if A matches B and B matches C, all three end up in one group. |

The whole run, with the counts from the outputs below:

```mermaid
flowchart LR
  D["12 docs<br/>d1 to d12"] -- "MockLLM, 23 triples" --> M["mentions.py<br/>18 mentions"]
  M -- "153 possible pairs" --> B["block()<br/>same type + first letter"]
  B -- "14 pairs" --> J["jaro_winkler()"]
  J -- "10 pairs at 0.88 or more" --> U["UnionFind"]
  U -- "11 entities" --> S["er_score.py<br/>P 1.00, R 1.00, F1 1.00"]
```

## 1. Collect every name the model wrote

**Input.** Four more docs, d9 to d12, and the model's canned replies for them. Save as `corpus_more.py`:

```python
# Four more docs that name the same companies in other ways, plus the model's replies
DOCS2 = {
    "d9":  "Pellinor Cycles Ltd opened a second plant in Pt. Ellery.",
    "d10": "PELLINOR CYCLES says the Kestrel e-bike uses cells from Amberlune Power Co.",
    "d11": "Pellmarsh Cycles, a rival bike maker, builds its frames in Saltmere.",
    "d12": "The Swift is a road bike from Pellmarsh Cycles. Its battery comes from Corvane Cells Inc.",
}
REPLIES2 = [
    '{"triples": [{"s": "Pellinor Cycles Ltd", "r": "plant_in", "o": "Pt. Ellery"}]}',
    '{"triples": [{"s": "Kestrel e-bike", "r": "made_by", "o": "PELLINOR CYCLES"}, '
    '{"s": "Kestrel e-bike", "r": "battery_from", "o": "Amberlune Power Co."}]}',
    '{"triples": [{"s": "Pellmarsh Cycles", "r": "plant_in", "o": "Saltmere"}]}',
    '{"triples": [{"s": "Swift", "r": "made_by", "o": "Pellmarsh Cycles"}, '
    '{"s": "Swift", "r": "battery_from", "o": "Corvane Cells Inc"}]}',
]
```

**Code.** The MockLLM plays the model so you can run this with no API key; a real client changes only `complete()`. A mention's type comes from the relation: the subject of `made_by` is a Product, its object is a Company. Save as `mentions.py`:

```python
from corpus import DOCS
from corpus_more import DOCS2, REPLIES2
from canned import REPLIES
from mock_llm import MockLLM
from llm_extract import extract_llm
from validate import SCHEMA

def collect():
    """Every distinct (name, type) the model wrote. Type comes from the relation's domain/range."""
    triples = extract_llm(MockLLM(REPLIES + REPLIES2), {**DOCS, **DOCS2})
    seen = {}
    for s, r, o, src in triples:
        rel = SCHEMA["relations"].get(r)
        if rel is None:
            continue                      # Part 4 rejects these anyway
        for name, typ in [(s, rel["domain"]), (o, rel["range"])]:
            if name != "none":            # d8's "no battery" is not a name
                seen.setdefault((name, typ), src)
    return triples, seen

if __name__ == "__main__":
    triples, seen = collect()
    print(len(triples), "triples,", len(seen), "distinct mentions")
    for (name, typ), src in sorted(seen.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        print(f"  {typ:8} {name:22} first in {src}")
```

**Output** of `python3 mentions.py`:

```text
23 triples, 18 distinct mentions
  City     Port Ellery            first in d2
  City     Pt. Ellery             first in d9
  City     Saltmere               first in d4
…
  Company  PELLINOR CYCLES        first in d10
  Company  Pellinor               first in d8
  Company  Pellinor Cycles        first in d1
  Company  Pellinor Cycles Ltd    first in d9
  Company  Pellmarsh Cycles       first in d11
…
  Product  Kestrel                first in d1
  Product  Kestrel e-bike         first in d10
…
```

**Notice:** five Company mentions start with "Pell". Four are one company. Pellmarsh Cycles is a different one.

## 2. Block, then score only the pairs that could match

**Code.** `normalize()` lowercases, turns punctuation into spaces and drops legal suffixes. `block()` pairs only names with the same type and first letter. Save as `resolve.py`:

```python
import re
from collections import defaultdict
from itertools import combinations

SUFFIXES = {"ltd", "inc", "co"}

def normalize(name):
    words = re.sub(r"[^a-z0-9 ]", " ", name.lower()).split()
    return " ".join(w for w in words if w not in SUFFIXES)

def block(mentions):
    """Only compare names of the same type that start with the same letter."""
    blocks = defaultdict(list)
    for name, typ in mentions:
        blocks[(typ, normalize(name)[0])].append(name)
    return [p for names in blocks.values() for p in combinations(sorted(names), 2)]

def jaro(a, b):
    if a == b:
        return 1.0
    window = max(len(a), len(b)) // 2 - 1
    used, ma = [False] * len(b), []
    for i, ch in enumerate(a):
        for j in range(max(0, i - window), min(len(b), i + window + 1)):
            if not used[j] and b[j] == ch:
                used[j] = True
                ma.append(ch)
                break
    if not ma:
        return 0.0
    mb = [b[j] for j in range(len(b)) if used[j]]
    t = sum(x != y for x, y in zip(ma, mb)) / 2
    m = len(ma)
    return (m / len(a) + m / len(b) + (m - t) / m) / 3

def jaro_winkler(a, b, p=0.1):
    j = jaro(a, b)
    prefix = 0
    for x, y in zip(a[:4], b[:4]):
        if x != y:
            break
        prefix += 1
    return j + prefix * p * (1 - j)

if __name__ == "__main__":
    from mentions import collect
    _, seen = collect()
    n = len(seen)
    pairs = block(seen)
    print(f"{n} mentions: {n * (n - 1) // 2} pairs without blocking, {len(pairs)} with")
    for a, b in sorted(pairs, key=lambda p: -jaro_winkler(normalize(p[0]), normalize(p[1]))):
        print(f"  {jaro_winkler(normalize(a), normalize(b)):.3f}  {a!r:22} {b!r}")
```

**Output** of `python3 resolve.py`:

```text
18 mentions: 153 pairs without blocking, 14 with
  1.000  'PELLINOR CYCLES'      'Pellinor Cycles'
  1.000  'PELLINOR CYCLES'      'Pellinor Cycles Ltd'
  1.000  'Pellinor Cycles'      'Pellinor Cycles Ltd'
  1.000  'Amberlune Power'      'Amberlune Power Co.'
  1.000  'Corvane Cells'        'Corvane Cells Inc'
  0.945  'Port Ellery'          'Pt. Ellery'
  0.907  'PELLINOR CYCLES'      'Pellinor'
  0.907  'Pellinor'             'Pellinor Cycles'
  0.907  'Pellinor'             'Pellinor Cycles Ltd'
  0.900  'Kestrel'              'Kestrel e-bike'
  0.852  'PELLINOR CYCLES'      'Pellmarsh Cycles'
  0.852  'Pellinor Cycles'      'Pellmarsh Cycles'
  0.852  'Pellinor Cycles Ltd'  'Pellmarsh Cycles'
  0.788  'Pellinor'             'Pellmarsh Cycles'
```

**Notice:** the lowest true pair scores 0.900 and the highest false pair scores 0.852. Any threshold between them separates the two. Blocking cut the work from 153 comparisons to 14.

## 3. Merge with union-find and score against gold

**Code.** Save as `cluster.py`. `resolve()` unions every blocked pair at or above the threshold. `rewrite()` puts each cluster's most-used spelling back into the triples.

```python
from resolve import normalize, block, jaro_winkler

class UnionFind:
    def __init__(self, items):
        self.parent = {x: x for x in items}

    def find(self, x):
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]   # path halving
            x = self.parent[x]
        return x

    def union(self, a, b):
        self.parent[self.find(a)] = self.find(b)

def resolve(mentions, threshold=0.88):
    uf = UnionFind([name for name, _ in mentions])
    for a, b in block(mentions):
        if jaro_winkler(normalize(a), normalize(b)) >= threshold:
            uf.union(a, b)
    clusters = {}
    for name, _ in mentions:
        clusters.setdefault(uf.find(name), []).append(name)
    return sorted(sorted(c) for c in clusters.values())

def rewrite(triples, clusters):
    """Replace every name with its cluster's most-used spelling."""
    uses = {}
    for s, _, o, _ in triples:
        for n in (s, o):
            uses[n] = uses.get(n, 0) + 1
    canon = {n: max(c, key=lambda m: (uses.get(m, 0), len(m))) for c in clusters for n in c}
    return [(canon.get(s, s), r, canon.get(o, o), src) for s, r, o, src in triples]

if __name__ == "__main__":
    from mentions import collect
    triples, seen = collect()
    clusters = resolve(seen)
    print(len(seen), "mentions ->", len(clusters), "entities")
    for c in clusters:
        if len(c) > 1:
            print("  MERGE", c)
    for old, new in zip(triples, rewrite(triples, clusters)):
        if old != new:
            print(f"  {old[3]:3} {old[:3]} -> {new[:3]}")
```

**Output** of `python3 cluster.py`, after the MERGE lines shown in "What you will build":

```text
  d8  ('Tern', 'made_by', 'Pellinor') -> ('Tern', 'made_by', 'Pellinor Cycles')
  d9  ('Pellinor Cycles Ltd', 'plant_in', 'Pt. Ellery') -> ('Pellinor Cycles', 'plant_in', 'Port Ellery')
  d10 ('Kestrel e-bike', 'made_by', 'PELLINOR CYCLES') -> ('Kestrel', 'made_by', 'Pellinor Cycles')
  d10 ('Kestrel e-bike', 'battery_from', 'Amberlune Power Co.') -> ('Kestrel', 'battery_from', 'Amberlune Power')
  d12 ('Swift', 'battery_from', 'Corvane Cells Inc') -> ('Swift', 'battery_from', 'Corvane Cells')
```

**Code.** The answer key maps each mention to a real entity. Pairwise scoring counts pairs of mentions placed in the same cluster. Save as `er_score.py`:

```python
from itertools import combinations
from mentions import collect
from cluster import resolve

# The answer key: mention -> the real-world entity it names
GOLD_ENTITY = {
    "Pellinor Cycles": "E1", "Pellinor": "E1", "Pellinor Cycles Ltd": "E1", "PELLINOR CYCLES": "E1",
    "Pellmarsh Cycles": "E2",
    "Amberlune Power": "E3", "Amberlune Power Co.": "E3",
    "Corvane Cells": "E4", "Corvane Cells Inc": "E4",
    "Port Ellery": "E5", "Pt. Ellery": "E5", "Saltmere": "E6",
    "Kestrel": "E7", "Kestrel e-bike": "E7",
    "Heron": "E8", "Tern": "E9", "Swift": "E10", "Ilse Marten": "E11",
}

def same_pairs(clusters):
    return {p for c in clusters for p in combinations(sorted(c), 2)}

def pairwise(clusters):
    gold = {}
    for name, eid in GOLD_ENTITY.items():
        gold.setdefault(eid, []).append(name)
    pred, true = same_pairs(clusters), same_pairs(gold.values())
    tp = len(pred & true)
    p = tp / len(pred) if pred else 0.0
    r = tp / len(true)
    return len(pred), tp, p, r, 2 * p * r / (p + r) if p + r else 0.0

if __name__ == "__main__":
    _, seen = collect()
    print("threshold entities merged-pairs correct    P    R   F1")
    for th in [0.95, 0.88, 0.85]:
        clusters = resolve(seen, th)
        n, tp, p, r, f1 = pairwise(clusters)
        print(f"{th:9.2f} {len(clusters):8} {n:12} {tp:7} {p:.2f} {r:.2f} {f1:.2f}")
```

**Output** of `python3 er_score.py`:

```text
threshold entities merged-pairs correct    P    R   F1
     0.95       14            5       5 1.00 0.50 0.67
     0.88       11           10      10 1.00 1.00 1.00
     0.85       10           14      10 0.71 1.00 0.83
```

**Notice:** a high threshold only costs recall, because nothing wrong merges. A low one costs precision, and the next section shows what that does to the graph.

## Common mistake: a threshold low enough to merge two companies

Lower the threshold to 0.85 and keep the clusters. Save as `low_threshold.py`:

```python
from mentions import collect
from cluster import resolve, rewrite

triples, seen = collect()
clusters = resolve(seen, threshold=0.85)
for c in clusters:
    if "Pellmarsh Cycles" in c:
        print("MERGE", c)
for t in rewrite(triples, clusters):
    if t[3] in ("d11", "d12") and t[1] in ("made_by", "plant_in"):
        print(t)
```

**Output:**

```text
MERGE ['PELLINOR CYCLES', 'Pellinor', 'Pellinor Cycles', 'Pellinor Cycles Ltd', 'Pellmarsh Cycles']
('Pellinor Cycles', 'plant_in', 'Saltmere', 'd11')
('Swift', 'made_by', 'Pellinor Cycles', 'd12')
```

**Notice:** the graph now says Pellinor makes the Swift and has a plant in Saltmere. Neither is true, and every answer built on that node inherits the error. "Pellmarsh" scores only 0.788 against "Pellinor", but union-find chains the merge through "Pellinor Cycles" at 0.852:

```mermaid
flowchart LR
  A["Pellinor"] -- "0.907" --- B["Pellinor Cycles"]
  B -- "1.000" --- C["Pellinor Cycles Ltd"]
  B -- "1.000" --- D["PELLINOR CYCLES"]
  B -.-|"0.852, merges at 0.85, not at 0.88"| E["Pellmarsh Cycles"]
  A -.-|"0.788"| E
```

**Fix:** pick the threshold from a scored gold set, not by feel. A wrong merge corrupts facts. A missed merge only leaves a duplicate node, so when you are unsure, lean high.

## Recap

- Blocking by type and first letter cut 153 comparisons to 14 here and lost no true pair.
- Jaro-Winkler on normalized names scores pairs; union-find turns matching pairs into clusters, including chains.
- Score clusters pairwise against a gold key. At 0.88 this corpus reaches F1 1.00; at 0.85 one false merge drops it to 0.83.

**Try it:** set the threshold to 0.91 in `er_score.py`. Predict which true pairs drop out and the new F1, then run it.

## Check yourself

1. The model writes "The Kestrel" in a new doc. Does it merge with "Kestrel"?
2. At 0.95, recall is 0.50. Which five true pairs are missing?

<details><summary>See answers</summary>

1. No. It normalizes to "the kestrel", lands in the Product block for "t" with Tern, and is never compared to Kestrel. Strip a leading "the" in `normalize()`.
2. The three pairs with "Pellinor" (0.907), Port Ellery and Pt. Ellery (0.945), and Kestrel and Kestrel e-bike (0.900).

</details>

**Read more:** string scores miss aliases that share few letters, such as an old company name. Context features (shared neighbours in the graph) and LLM-judged pairs handle those; this series stays with strings.

*Next up — Part 6: Community Detection and Summaries.*
