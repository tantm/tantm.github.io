---
title: 'BM25 from Scratch'
description: 'Write BM25 in one stdlib Python file and rank the series'' memory episodes and saved skill next to Part 5''s word overlap. IDF stops a common word from deciding the order, and length normalisation keeps a 72-token skill file from winning a question it cannot answer.'
date: 2026-12-25
category: AI
tags: [context-memory, bm25, retrieval, ai-agents]
lang: en
translationKey: context-memory-08-bm25-scratch
series: context-memory
part: 8
draft: true
---

Part 5 scored relevance by counting shared words and promised something better. This post builds BM25, the ranking function behind most keyword search, in one stdlib file. You will rank the seven episodes in Part 6's `memory.db` and Part 7's skill file. You need those two, plus Part 5's `recall.py`.

## What you will build

One query, ranked two ways. Word overlap ties two memories at 0.50. BM25 separates them and puts the right one first:

```text
query: 'Ship the order to River Road'  tokens: ['ship', 'order', 'river', 'road']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e5                         1.00   e5                         5.40
  2 e1                         0.50   e7                         3.26
  3 e7                         0.50   e1                         2.61
```

The two score columns use different scales. Compare the order, not the numbers.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Term frequency** `f(t,d)` | How many times query word `t` appears in document `d`. |
| **Document frequency** `n(t)` | How many documents contain `t` at least once. |
| **IDF** | Inverse document frequency: high for rare words, low for words most documents share. |
| **k1** | How fast repeats stop helping. A word's term never passes `idf × (k1 + 1)`. |
| **b** | How much a long document is penalised: `b = 0` ignores length. |

## 1. Score every memory for Part 5's question

**Input.** Eight documents: episodes e1–e7 from `memory.db` and the skill file `skills/refund-damaged-order.md`. The question is Part 5's "Where should you ship my new order?". The formula:

```text
BM25(q, d) = sum over words t in q of
             IDF(t) * f(t,d) * (k1 + 1) / (f(t,d) + k1 * (1 - b + b * |d| / avgdl))

IDF(t)     = ln(1 + (N - n(t) + 0.5) / (n(t) + 0.5))

|d| = tokens in d    avgdl = average |d|    N = documents    k1 = 1.2    b = 0.75
```

IDF rewards rare words. The middle fraction grows with repeats but flattens out. The `|d| / avgdl` part shrinks the score of any document longer than average.

**Code.** `tokens()` cleans text exactly like Part 5's `words()`, but keeps a list, because BM25 counts repeats. Save as `bm25.py` next to `recall.py`:

```python
import contextlib, io, math, os, re, sqlite3
from collections import Counter
with contextlib.redirect_stdout(io.StringIO()):    # Part 5's recall.py prints its demo on import
    from recall import STOP, relevance

def tokens(text):
    """Same cleaning as Part 5's words(), but a list: repeats count now."""
    return [w.rstrip("s") for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP]

def load_corpus(db_path="memory.db", folder="skills"):
    """Episodes from Parts 5-6 plus every skill file from Part 7."""
    docs = {f"e{i}": t for i, t in sqlite3.connect(db_path).execute("SELECT id, text FROM episodes")}
    for f in sorted(os.listdir(folder)):
        docs["skill:" + f[:-3]] = open(os.path.join(folder, f)).read()
    return docs

class BM25:
    def __init__(self, docs, k1=1.2, b=0.75):
        self.k1, self.b = k1, b
        self.tf = {d: Counter(tokens(t)) for d, t in docs.items()}       # term counts per doc
        self.len = {d: sum(c.values()) for d, c in self.tf.items()}      # |d| in tokens
        self.avgdl = sum(self.len.values()) / len(self.len)
        self.df = Counter(t for c in self.tf.values() for t in c)        # docs containing t
        self.N = len(docs)

    def idf(self, t):
        n = self.df[t]
        return math.log(1 + (self.N - n + 0.5) / (n + 0.5))

    def term_score(self, t, d):
        f = self.tf[d][t]
        norm = 1 - self.b + self.b * self.len[d] / self.avgdl   # > 1 for long docs
        return self.idf(t) * f * (self.k1 + 1) / (f + self.k1 * norm)

    def score(self, query, d):
        return sum(self.term_score(t, d) for t in set(tokens(query)))

    def rank(self, query, k=3):
        return sorted(((self.score(query, d), d) for d in self.tf), reverse=True)[:k]

if __name__ == "__main__":
    docs = load_corpus()
    bm = BM25(docs)
    q = "Where should you ship my new order?"          # Part 5's question
    print(f"N = {bm.N} docs, avgdl = {bm.avgdl:.2f} tokens, query tokens {tokens(q)}\n")
    print(f"{'doc':<27}{'len':>3}{'BM25':>6}  text")
    for d, text in docs.items():
        label = text.splitlines()[1] if d.startswith("skill") else text   # skill: its name line
        print(f"{d:<27}{bm.len[d]:>3}{bm.score(q, d):>6.2f}  {label}")
```

**Output** of `python3 bm25.py`:

```text
N = 8 docs, avgdl = 14.75 tokens, query tokens ['ship', 'new', 'order']

doc                        len  BM25  text
e1                           6  2.61  Ship my orders to flat 3B, Hill Street.
e2                           4  0.00  Thanks, have a nice weekend!
e3                           6  0.92  Order 1140 arrived damaged, refund opened.
e4                           8  0.00  Contact me by email only, never by phone.
e5                           9  2.35  I moved. Ship orders to flat 7C, River Road now.
e6                           6  0.00  Email only please, no phone calls.
e7                           7  0.00  Yes, flat 7C, River Road is the right address.
skill:refund-damaged-order  72  1.14  name: refund-damaged-order
```

**Notice:** e1 and e5 both match `ship` and `order` once. e1 wins, 2.61 to 2.35, because it is shorter: 6 tokens against 9. BM25 knows nothing about time, so the old address leads. Keep Part 5's recency factor on top.

Here is where e1's 2.61 comes from:

```mermaid
flowchart LR
  Q["query tokens<br/>ship, new, order"] --> S["ship<br/>n = 2, idf 1.281"]
  Q --> O["order<br/>n = 4, idf 0.693"]
  Q --> N["new<br/>in no document"]
  S -- "e1: tf 1, norm 0.555" --> S1["1.69"]
  O -- "e1: tf 1, norm 0.555" --> O1["0.92"]
  N -- "tf 0" --> N1["0"]
  S1 --> T["e1 = 2.61"]
  O1 --> T
  N1 --> T
```

`norm` is `1 - b + b * |d| / avgdl`. For e1 that is `0.25 + 0.75 * 6 / 14.75`.

## 2. Rank three queries next to word overlap

**Input.** Part 5's question, Part 7's run 2 task, and a short address query. Word overlap is Part 5's `relevance()`: the share of query words found in the document.

**Code.** Save as `compare.py`:

```python
from bm25 import BM25, load_corpus, relevance, tokens

docs = load_corpus()
bm = BM25(docs)

def overlap_rank(query, k=3):
    """Part 5's relevance: share of query words found in the doc, ties broken by doc id."""
    return sorted(((relevance(query, t), d) for d, t in docs.items()), key=lambda x: -x[0])[:k]

QUERIES = ["Where should you ship my new order?",
           "Order 1184 arrived damaged, refund please.",
           "Ship the order to River Road"]

for q in QUERIES:
    print(f"query: {q!r}  tokens: {tokens(q)}")
    print(f"  {'#':<2}{'word overlap':<34}{'BM25 (k1=1.2, b=0.75)'}")
    for i, ((o, od), (s, sd)) in enumerate(zip(overlap_rank(q), bm.rank(q)), 1):
        print(f"  {i:<2}{od:<26}{o:>5.2f}   {sd:<26}{s:>5.2f}")
    print()
```

**Output** of `python3 compare.py`:

```text
query: 'Where should you ship my new order?'  tokens: ['ship', 'new', 'order']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e1                         0.67   e1                         2.61
  2 e5                         0.67   e5                         2.35
  3 e3                         0.33   skill:refund-damaged-order 1.14

query: 'Order 1184 arrived damaged, refund please.'  tokens: ['order', '1184', 'arrived', 'damaged', 'refund', 'please']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e3                         0.67   e3                         5.99
  2 skill:refund-damaged-order 0.67   skill:refund-damaged-order 4.32
  3 e1                         0.17   e6                         2.37

query: 'Ship the order to River Road'  tokens: ['ship', 'order', 'river', 'road']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e5                         1.00   e5                         5.40
  2 e1                         0.50   e7                         3.26
  3 e7                         0.50   e1                         2.61
```

**Notice:** every word-overlap ranking has a tie, broken only by document id. BM25 breaks each one. In the second query e6 ("Email only please…") reaches third place only because `please` is rare. BM25 rewards rare words even when they mean nothing, a gap Part 9 fills with vector search.

## 3. IDF: a common word counts for less

**Input.** The third query, "Ship the order to River Road". e1 matches `ship` and `order`, e7 matches `river` and `road`. Word overlap sees two matches each.

```mermaid
xychart-beta
  title "IDF by document frequency, N = 8 documents"
  x-axis "documents containing the word" ["1", "2 (ship, river, road)", "3", "4 (order)", "5", "6", "7", "8"]
  y-axis "idf" 0 --> 2
  bar [1.79, 1.28, 0.94, 0.69, 0.49, 0.33, 0.18, 0.06]
```

**Code.** Print each word's idf, then score e1 and e7 with and without it. Save as `idf.py`:

```python
from bm25 import BM25, load_corpus, tokens

docs = load_corpus()
bm = BM25(docs)
Q = "Ship the order to River Road"

print(f"{'term':<7}{'df':>3}{'idf':>7}   in docs")
for t in tokens(Q):
    print(f"{t:<7}{bm.df[t]:>3}{bm.idf(t):>7.3f}   {' '.join(d[:5] for d in docs if bm.tf[d][t])}")

class NoIDF(BM25):
    def idf(self, t):
        return 1.0                                  # every word counts the same

for name, model in (("with idf", bm), ("idf = 1", NoIDF(docs))):
    print(f"\n{name}:")
    for d in ("e1", "e7"):
        p = {t: model.term_score(t, d) for t in tokens(Q)}
        terms = "  ".join(f"{t} {v:.2f}" for t, v in p.items() if v)
        print(f"  {d}  {sum(p.values()):.2f} = {terms}   | {docs[d]}")
```

**Output** of `python3 idf.py`:

```text
term    df    idf   in docs
ship     2  1.281   e1 e5
order    4  0.693   e1 e3 e5 skill
river    2  1.281   e5 e7
road     2  1.281   e5 e7

with idf:
  e1  2.61 = ship 1.69  order 0.92   | Ship my orders to flat 3B, Hill Street.
  e7  3.26 = river 1.63  road 1.63   | Yes, flat 7C, River Road is the right address.

idf = 1:
  e1  2.64 = ship 1.32  order 1.32   | Ship my orders to flat 3B, Hill Street.
  e7  2.55 = river 1.27  road 1.27   | Yes, flat 7C, River Road is the right address.
```

**Notice:** `order` appears in 4 of 8 documents, so its idf is 0.693, about half of `river` at 1.281. With idf set to 1, e1 beats e7, 2.64 to 2.55, and the old Hill Street address climbs back into second place.

## Common mistake: setting `b = 0`

**Input.** "What is the status of order 1140?". The answer is e3. `statu` is Part 5's stemmer cutting the final `s`. The skill file contains it twice, in `{order.status}`, and `order` 14 times, in placeholders like `{order_id}`. It never mentions 1140.

**Code.** Save as `mistake.py`:

```python
from bm25 import BM25, load_corpus, tokens

docs = load_corpus()
Q = "What is the status of order 1140?"
print(f"query tokens: {tokens(Q)}")
for b in (0.75, 0.0):
    bm = BM25(docs, b=b)
    print(f"\nb = {b}")
    for s, d in bm.rank(Q):
        tf = {t: bm.tf[d][t] for t in tokens(Q) if bm.tf[d][t]}
        print(f"  {d:<26}{s:>5.2f}  len {bm.len[d]:>2}  tf {tf}")
```

**Output** of `python3 mistake.py`:

```text
query tokens: ['what', 'statu', 'order', '1140']

b = 0.75
  e3                         3.28  len  6  tf {'order': 1, '1140': 1}
  skill:refund-damaged-order 2.32  len 72  tf {'statu': 2, 'order': 14}
  e1                         0.92  len  6  tf {'order': 1}

b = 0.0
  skill:refund-damaged-order 3.87  len 72  tf {'statu': 2, 'order': 14}
  e3                         2.48  len  6  tf {'order': 1, '1140': 1}
  e5                         0.69  len  9  tf {'order': 1}
```

**Fix:** keep `b` near 0.75 when document lengths differ, as they do here: 4 to 72 tokens. With `b = 0`, a 72-token file gets the same credit per match as a 6-token episode. The skill jumps from 2.32 to 3.87 on repeats alone and pushes the answer to second place. Use a low `b` only when every document is about the same length, such as a list of titles.

## Recap

- BM25 adds one term per query word: idf × a repeat count that flattens out × a length penalty.
- IDF lets rare, specific words like `river` outweigh common ones like `order`.
- `b` stops long documents from winning on repeats alone. `b = 0` lets a long skill file beat the episode that holds the answer.

**Try it:** in `mistake.py`, build `BM25(docs, k1=10, b=b)`. Predict whether the skill file falls behind e3 or pulls further ahead at `b = 0` before you run it.

## Check yourself

1. `new` has the highest idf of any word in Part 5's question. Why does it add nothing to any score?
2. Part 5's score multiplies recency × importance × relevance, with relevance between 0 and 1. What must you do to BM25 scores before plugging them in?
3. The skill file scores 1.14 for "Where should you ship my new order?" without containing `ship`. Where does that come from?

<details><summary>See answers</summary>

1. IDF only multiplies a match. `new` appears in no document, so `f(t,d)` is 0 everywhere and its term is 0.
2. Rescale them, for example by dividing each score by the top score for that query. BM25 has no upper bound, so a raw 5.40 would swamp the other two factors.
3. From `order`, 14 times. Its idf is 0.693. Saturation and the length penalty for 72 tokens keep the term at 1.14, below the 1.525 ceiling of `idf × (k1 + 1)`.

</details>

**Read more:** [The Probabilistic Relevance Framework: BM25 and Beyond](https://doi.org/10.1561/1500000019) (Robertson and Zaragoza) derives the formula. The `1 +` inside the log is Lucene's variant, so idf never goes negative. SQLite's FTS5 has a built-in `bm25()`. Mixing BM25 with vector search is Part 9.

*Next up — Part 9: Hybrid Search with Reciprocal Rank Fusion.*
