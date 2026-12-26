---
title: 'Lazy Indexing: Pay at Query Time'
description: 'Build the same graph two ways: eager runs extraction and summaries on all 12 docs before any question, lazy keeps a word index with no LLM and extracts only the docs a query needs, cached. A cost meter counts LLM calls and tokens over 8 questions and prints where eager becomes the cheaper choice. Stdlib Python, real output.'
date: 2026-12-25
category: AI
tags: [graphrag, indexing, llm-cost, caching]
lang: en
translationKey: graphrag-08-lazy-indexing-pay
series: graphrag
part: 8
draft: true
---

Parts 4 to 6 ran the model on every doc before anyone asked a question. That bill comes first, even for docs nobody ever asks about. Here you build a lazy index that does no LLM work up front and meter both versions. Then you find the question where the up-front work pays off. You need the Part 7 files.

## What you will build

Running totals for 8 questions. Lazy starts at zero; eager starts at 1,905 tokens:

```text
 # question                         eager calls tokens lazy calls tokens  cheaper
 0 (index build)                             14   1905          0      0  lazy
 1 How far does the Kestrel battery          15   2164          8    778  lazy
 …
 7 Where is the Corvane Cells facto          21   3416         42   3411  lazy
 8 Who founded Pellinor Cycles?              22   3733         51   3877  eager
break-even at query 8
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Eager index** | Extract every doc and summarize every community before the first question. |
| **Lazy index** | A cheap index with no LLM calls. Extraction runs only on docs a query needs. |
| **Relevance test** | One short LLM call per candidate doc: does this text help answer this question? |
| **Cost meter** | A wrapper around the model that counts calls and tokens (prompt + reply) per phase. |
| **Break-even** | The first query after which the eager running total is lower than the lazy one. |

## 1. The eager bill arrives before the first question

**Input.** The 12 docs from Parts 1 and 5, and the canned replies from Parts 4 to 6.

**Code.** The meter wraps any object with `complete()`, so the Part 4 to 7 functions run through it unchanged. Save as `meter.py`:

```python
from collections import Counter
from reports import estimate_tokens

class Meter:
    """Wraps any llm with complete(). Counts calls and tokens (prompt + reply) per phase."""
    def __init__(self, llm):
        self.llm, self.phase = llm, "other"
        self.calls, self.tokens = Counter(), Counter()

    def complete(self, prompt):
        reply = self.llm.complete(prompt)
        self.calls[self.phase] += 1
        self.tokens[self.phase] += estimate_tokens(prompt) + estimate_tokens(reply)
        return reply

    def total(self):
        return sum(self.calls.values()), sum(self.tokens.values())
```

Lazy call order depends on the questions, so `LookupLLM` picks each canned reply by what the prompt contains. It plays the model so you can run this with no API key; a real client changes only `complete()`. Save as `lookup_llm.py`:

```python
class LookupLLM:
    """Plays the model like MockLLM, but picks each canned reply by what the prompt
    contains, so the reply does not depend on call order."""
    def __init__(self, table, verbose=False):
        self.table, self.verbose = table, verbose      # [(needles, reply), ...]

    def complete(self, prompt):
        for needles, reply in self.table:
            if all(n in prompt for n in needles):
                if self.verbose:
                    print("model said:", reply)
                return reply
        raise KeyError("no canned reply for this prompt")
```

The question stream, with the docs a model would call relevant and its answer, goes in `canned_lazy.py`:

```python
# The query stream, and what a model might say for each query: which candidate docs
# help (relevance test) and the final answer.
from corpus import DOCS
from corpus_more import DOCS2, REPLIES2
from canned import REPLIES
from canned_summaries import SUMMARY_REPLIES

KESTREL = "How far does the Kestrel battery last, and who supplies it?"
QUERIES = [
    (KESTREL, ["d1", "d5", "d10"], "70 km [d5], from Amberlune Power [d1, d10]."),
    ("Who makes the Heron?", ["d3", "d6"], "Pellinor Cycles [d3, d6]."),
    ("Where does Amberlune Power build its cells?", ["d2"], "Port Ellery [d2]."),
    (KESTREL, ["d1", "d5", "d10"], "70 km [d5], from Amberlune Power [d1, d10]."),
    ("Which company supplies the Swift battery?", ["d12"], "Corvane Cells [d12]."),
    ("Who makes the Kestrel?", ["d1", "d3", "d10"], "Pellinor Cycles [d1, d3, d10]."),
    ("Where is the Corvane Cells factory?", ["d4", "d7"], "Saltmere [d4, d7]."),
    ("Who founded Pellinor Cycles?", ["d3"], "Ilse Marten [d3]."),
]

ALL_DOCS = {**DOCS, **DOCS2}
EXTRACT = [((f"Text: {ALL_DOCS[d]}",), r) for d, r in zip(ALL_DOCS, REPLIES + REPLIES2)]
SUMMARIZE = [(("Write a title", "Amberlune Power"), SUMMARY_REPLIES[0]),
             (("Write a title", "Saltmere"), SUMMARY_REPLIES[1])]

def table():
    rows = []
    for q, relevant, answer in QUERIES:
        rows += [(("Reply yes or no", f"Question: {q}", f"Text: [{d}]"),
                  "yes" if d in relevant else "no") for d in ALL_DOCS]
        rows.append((("Answer from the context only", f"Question: {q}"), answer))
    return rows + EXTRACT + SUMMARIZE
```

Then the eager build, as `eager.py`. `build()` turns the same canned replies into Part 5's graph; the meter counts the calls a real run would make:

```python
from corpus import DOCS
from corpus_more import DOCS2
from llm_extract import extract_llm
from kg import build
from communities import label_propagation
from summarize import community_prompt

def eager_index(meter):
    """Parts 4-6 up front: one extraction call per doc, one summary call per community."""
    meter.phase = "extract"
    extract_llm(meter, {**DOCS, **DOCS2})
    triples, adj = build()          # Parts 4-6 turn those same replies into the graph
    meter.phase = "summarize"
    for members in label_propagation(adj):
        meter.complete(community_prompt(triples, set(members)))
    return triples

if __name__ == "__main__":
    from meter import Meter
    from lookup_llm import LookupLLM
    from canned_lazy import table
    meter = Meter(LookupLLM(table()))
    triples = eager_index(meter)
    print(f"index: {len(triples)} triples, 2 community summaries")
    for phase in meter.calls:
        print(f"  {phase:10} {meter.calls[phase]:2} calls  ~{meter.tokens[phase]:4} tokens")
    calls, tokens = meter.total()
    print(f"  {'total':10} {calls:2} calls  ~{tokens:4} tokens, before the first question")
```

**Output** of `python3 eager.py`:

```text
index: 18 triples, 2 community summaries
  extract    12 calls  ~1536 tokens
  summarize   2 calls  ~ 369 tokens
  total      14 calls  ~1905 tokens, before the first question
```

**Notice:** extraction is 81% of the bill, about 128 tokens per doc, mostly the schema repeated in every prompt.

## 2. Lazy: a word index now, extraction when asked

**Input.** The same 12 docs, and Part 7's Kestrel question asked twice.

**Code.** `cheap_index()` maps each capitalised word to the docs that contain it, with no model call. `ask()` finds candidates, runs a relevance test on each, extracts only the docs that pass, and keeps their triples. Save as `lazy.py`:

```python
import re
from collections import defaultdict
from corpus import DOCS
from corpus_more import DOCS2
from llm_extract import build_prompt, parse_reply
from kg import clean

ALL_DOCS = {**DOCS, **DOCS2}
STOP = {"the", "its", "a", "an"}

def cheap_index(docs=ALL_DOCS):
    """No LLM: every capitalised word, lowercased, points to the docs that contain it."""
    index = defaultdict(set)
    for d, text in docs.items():
        for word in re.findall(r"\b[A-Z][A-Za-z]*", text):
            if word.lower() not in STOP:
                index[word.lower()].add(d)
    return index

class LazyGraph:
    def __init__(self, meter, cache=True):
        self.meter, self.cache, self.index = meter, cache, cheap_index()
        self.triples = {}                                  # doc id -> extracted triples

    def candidates(self, question):
        words = re.findall(r"[a-z]+", question.lower())
        return sorted({d for w in words for d in self.index.get(w, ())},
                      key=lambda d: int(d[1:]))

    def relevant(self, question, docs):
        """Relevance test: one small call per candidate. Depends on the question, so never cached."""
        self.meter.phase = "relevance"
        return [d for d in docs if self.meter.complete(
            f"Does this text help answer the question? Reply yes or no.\n"
            f"Question: {question}\nText: [{d}] {ALL_DOCS[d]}").strip() == "yes"]

    def extract(self, d):
        """Part 4's extraction, run on one doc the first time a query needs it."""
        if d not in self.triples or not self.cache:
            self.meter.phase = "extract"
            reply = parse_reply(self.meter.complete(build_prompt(ALL_DOCS[d])))
            self.triples[d] = clean([(t["s"], t["r"], t["o"], d) for t in reply["triples"]])
        return self.triples[d]

    def ask(self, question):
        docs = self.relevant(question, self.candidates(question))
        rels = [t for d in docs for t in self.extract(d)]
        context = "\n".join([f"[{src}] {s} {r} {o}" for s, r, o, src in rels] +
                            [f"[{d}] {ALL_DOCS[d]}" for d in docs])
        self.meter.phase = "answer"
        return self.meter.complete(
            f"Answer from the context only. Cite [doc] ids.\n{context}\nQuestion: {question}")

if __name__ == "__main__":
    from meter import Meter
    from lookup_llm import LookupLLM
    from canned_lazy import table, KESTREL
    index = cheap_index()
    print(f"cheap index: {len(index)} words, 0 LLM calls")
    print("  kestrel ->", sorted(index["kestrel"], key=lambda d: int(d[1:])))
    meter = Meter(LookupLLM(table()))
    g = LazyGraph(meter)
    for n in (1, 2):
        print(f"ask #{n}: candidates {g.candidates(KESTREL)}")
        print("  model said:", g.ask(KESTREL))
        print("  ", dict(meter.calls), f"~{meter.total()[1]} tokens so far")
    print("cached docs:", sorted(g.triples, key=lambda d: int(d[1:])))
```

**Output** of `python3 lazy.py`:

```text
cheap index: 20 words, 0 LLM calls
  kestrel -> ['d1', 'd3', 'd5', 'd10']
ask #1: candidates ['d1', 'd3', 'd5', 'd10']
  model said: 70 km [d5], from Amberlune Power [d1, d10].
   {'relevance': 4, 'extract': 3, 'answer': 1} ~778 tokens so far
ask #2: candidates ['d1', 'd3', 'd5', 'd10']
  model said: 70 km [d5], from Amberlune Power [d1, d10].
   {'relevance': 8, 'extract': 3, 'answer': 2} ~1163 tokens so far
cached docs: ['d1', 'd5', 'd10']
```

**Notice:** the second ask adds no extraction calls, but it still runs 4 relevance tests. That is the per-question cost lazy can never cache, because each test depends on the question.

```mermaid
flowchart LR
  D["12 docs"] -- "eager: 12 extract + 2 summary calls<br/>~1905 tokens" --> E["full graph + 2 reports"]
  D -- "lazy: 0 calls" --> C["cheap index<br/>20 words"]
  Q["Kestrel question"] -- "1 answer call" --> E
  Q -- "'kestrel' -> d1, d3, d5, d10" --> C
  C -- "4 relevance calls<br/>3 say yes" --> X["extract d1, d5, d10<br/>3 calls, cached"]
  X -- "1 answer call<br/>~778 tokens total" --> A["70 km [d5]"]
```

## 3. Run 8 questions and find the break-even

**Input.** The 8 questions in `canned_lazy.py`. The Kestrel question comes twice, and queries 3 and 8 use common words such as "cells" and "cycles".

**Code.** Each eager question goes through Part 7's `local_search()`. Each lazy one goes through `ask()`. Save as `break_even.py`:

```python
import sys
from meter import Meter
from lookup_llm import LookupLLM
from canned_lazy import table, QUERIES
from eager import eager_index
from local_search import local_search
from lazy import LazyGraph

def run(cache=True):
    eager, lazy = Meter(LookupLLM(table())), Meter(LookupLLM(table()))
    eager_index(eager)
    g = LazyGraph(lazy, cache=cache)
    print(f"{'#':>2} {'question':32} {'eager calls':>11} {'tokens':>6} {'lazy calls':>10} {'tokens':>6}  cheaper")
    print(f"{0:>2} {'(index build)':32} {eager.total()[0]:>11} {eager.total()[1]:>6} {0:>10} {0:>6}  lazy")
    crossed = None
    for i, (q, _, _) in enumerate(QUERIES, 1):
        eager.phase = "answer"
        local_search(q, eager)
        g.ask(q)
        (ec, et), (lc, lt) = eager.total(), lazy.total()
        winner = "lazy" if lt < et else "eager"
        if winner == "eager" and crossed is None:
            crossed = i
        print(f"{i:>2} {q[:32]:32} {ec:>11} {et:>6} {lc:>10} {lt:>6}  {winner}")
    print(f"break-even at query {crossed}" if crossed else "no break-even in this stream")
    print("lazy by phase:", dict(lazy.tokens))

if __name__ == "__main__":
    run(cache="--no-cache" not in sys.argv)
```

**Output** of `python3 break_even.py`:

```text
 # question                         eager calls tokens lazy calls tokens  cheaper
 0 (index build)                             14   1905          0      0  lazy
 1 How far does the Kestrel battery          15   2164          8    778  lazy
 2 Who makes the Heron?                      16   2340         13   1316  lazy
 3 Where does Amberlune Power build          17   2542         22   1863  lazy
 4 How far does the Kestrel battery          18   2801         27   2248  lazy
 5 Which company supplies the Swift          19   2944         30   2506  lazy
 6 Who makes the Kestrel?                    20   3191         35   2883  lazy
 7 Where is the Corvane Cells facto          21   3416         42   3411  lazy
 8 Who founded Pellinor Cycles?              22   3733         51   3877  eager
break-even at query 8
lazy by phase: {'relevance': 1749, 'extract': 1196, 'answer': 932}
```

**Notice:** lazy makes more calls than eager from query 3 on, but stays cheaper in tokens until query 8. By then relevance tests cost more than extraction, and d8, d9 and d11 were never extracted.

```mermaid
xychart-beta
  title "Running tokens over 8 questions"
  x-axis [0, 1, 2, 3, 4, 5, 6, 7, 8]
  y-axis "tokens" 0 --> 4000
  line [1905, 2164, 2340, 2542, 2801, 2944, 3191, 3416, 3733]
  line [0, 778, 1316, 1863, 2248, 2506, 2883, 3411, 3877]
```

*The line that starts at 1,905 is eager; the line that starts at 0 is lazy. They cross between queries 7 and 8.*

Microsoft Research describes the same split in its [LazyGraphRAG post](https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/) (November 2024). Its index uses NLP noun-phrase extraction instead of an LLM and defers all LLM use to query time. The post puts indexing cost at the level of vector RAG and 0.1% of full GraphRAG. A relevance test budget is its main knob for trading cost against quality.

## Common mistake: skip the cache

A cache looks optional when each question already narrows the docs. Run the stream with `cache=False`:

**Output** of `python3 break_even.py --no-cache`:

```text
 # question                         eager calls tokens lazy calls tokens  cheaper
 0 (index build)                             14   1905          0      0  lazy
 …
 4 How far does the Kestrel battery          18   2801         30   2641  lazy
 5 Which company supplies the Swift          19   2944         33   2899  lazy
 6 Who makes the Kestrel?                    20   3191         41   3721  eager
 7 Where is the Corvane Cells facto          21   3416         48   4249  eager
 8 Who founded Pellinor Cycles?              22   3733         58   4894  eager
break-even at query 6
lazy by phase: {'relevance': 1749, 'extract': 2213, 'answer': 932}
```

**Notice:** extraction rises from 1,196 to 2,213 tokens. Queries 4 and 6 re-extract docs that an earlier question already paid for. Break-even moves from query 8 to query 6, and by query 8 lazy costs 1,161 tokens more than eager.

**Fix:** key the cache by doc ID, as `extract()` does. Extraction depends only on the doc, so its result is safe to reuse across questions.

## Recap

- Eager pays once for every doc, used or not. Each question then costs one call.
- Lazy pays nothing up front, extracts a doc the first time a question needs it, and pays relevance tests on every question.
- Break-even is up-front cost divided by lazy's extra cost per question. Noisy index words and missing caches pull it closer.

**Try it:** run `python3 -c "import lazy; lazy.STOP |= {'cells', 'cycles', 'power'}; import break_even; break_even.run()"`. Predict whether a break-even still appears in 8 questions before you run it.

## Check yourself

1. Lazy passes eager in calls at query 3, but in tokens only at query 8. Why?
2. What does the Try it print on its last lines?
3. With 10,000 docs and questions that touch about 5 each, what does eager pay before the first question?

<details><summary>See answers</summary>

1. A relevance test is short, about 58 tokens, while an extraction call is about 128. Lazy makes many small calls, so its call count climbs much faster than its token count.
2. `8 Who founded Pellinor Cycles?  22  3733  45  3577  lazy`, then `no break-even in this stream`. Query 3 drops from 7 candidates to 3, and query 8 from 8 to 6, so relevance falls from 1,749 to 1,449 tokens.
3. About 10,000 × 128 ≈ 1.28 million tokens of extraction, plus the summaries. Lazy pays for the few hundred docs questions actually reach, so the break-even moves out by orders of magnitude.

</details>

**Read more:** this lazy context has no aliases and no community reports, so it skips Part 5 and Part 6 at query time. A whole-corpus question needs both, which is where eager summaries pay off.

*Next up — Part 9: From Question to Graph Query.*
