---
title: 'Why Vector RAG Misses Multi-Hop Questions'
description: 'Build an 8-document corpus and a 30-line TF-IDF retriever, watch it fail a 2-hop question, then answer the same question with a 7-triple graph that cites its sources. Stdlib Python, real output at every step.'
date: 2026-12-25
category: AI
tags: [graphrag, rag, knowledge-graph, retrieval]
lang: en
translationKey: graphrag-01-vector-rag-misses
series: graphrag
part: 1
draft: true
runnable: true
---

This series builds a RAG pipeline on a knowledge graph, one piece at a time, ending with an eval. Part 1 shows why you need it: a keyword retriever fails a question that needs two facts from two documents. You need basic Python.

## What you will build

The same question, asked two ways. The retriever returns three documents and none of them holds the answer. The graph follows two edges and cites both source documents.

```text
'Port Ellery' in top-3 context: False
'Saltmere' in top-3 context: True
----
answer: Port Ellery
  via Kestrel -battery_from-> Amberlune Power [d1]
  via Amberlune Power -plant_in-> Port Ellery [d2]
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **RAG** | Retrieval-Augmented Generation: fetch a few documents, paste them into the prompt, let the model answer. |
| **TF-IDF** | Score a word high when it is frequent in this document and rare in the others. |
| **Top-k** | The k best-scoring documents. Only these reach the model. |
| **Multi-hop question** | A question whose answer needs fact A to find fact B. |
| **Triple** | One fact as `(subject, relation, object)`, for example `(Kestrel, battery_from, Amberlune Power)`. |

## 1. Eight short documents about bikes and batteries

**Input.** Every company and place here is invented. Save this as `corpus.py`; the later parts reuse it.

```python
DOCS = {
    "d1": "The Kestrel is an e-bike from Pellinor Cycles. Its battery pack is supplied by Amberlune Power.",
    "d2": "Amberlune Power builds its cells at a plant in Port Ellery, on the northern coast.",
    "d3": "Pellinor Cycles is a bike company founded by Ilse Marten. The company makes the Kestrel, Heron and Tern.",
    "d4": "Corvane Cells is a battery company. Its main factory is in Saltmere, a city of 80,000 people.",
    "d5": "Kestrel bike review: the battery lasts 70 km, and the bike folds for city commuting.",
    "d6": "The Heron is a cargo bike from Pellinor Cycles. Its battery comes from Corvane Cells.",
    "d7": "Saltmere city council approved a second factory for Corvane Cells.",
    "d8": "The Tern is a kids bike from Pellinor Cycles with no battery.",
}
QUESTION = "Which city hosts the factory of the company that makes the Kestrel bike's battery?"
```

A person answers in two hops. d1 says the battery comes from Amberlune Power. d2 says Amberlune Power's plant is in Port Ellery.

## 2. A TF-IDF retriever returns the wrong three

**Code.** Save as `retriever.py`. It lowercases, drops stopwords, weights each word by TF-IDF and ranks documents by cosine similarity.

```python
import math, re
from collections import Counter
from corpus import DOCS, QUESTION

STOP = {"the", "a", "an", "of", "is", "its", "in", "at", "on", "by", "from",
        "for", "and", "with", "that", "which", "s", "no", "to"}

def tokens(text):
    return [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP]

N = len(DOCS)
df = Counter(t for text in DOCS.values() for t in set(tokens(text)))
idf = {t: math.log(N / df[t]) + 1 for t in df}

def vector(text):
    tf = Counter(t for t in tokens(text) if t in idf)
    v = {t: c * idf[t] for t, c in tf.items()}
    norm = math.sqrt(sum(x * x for x in v.values())) or 1.0
    return {t: x / norm for t, x in v.items()}

INDEX = {doc_id: vector(text) for doc_id, text in DOCS.items()}

def search(query, k=3):
    q = vector(query)
    scores = {d: sum(q[t] * v.get(t, 0) for t in q) for d, v in INDEX.items()}
    return sorted(scores.items(), key=lambda x: -x[1])[:k]

if __name__ == "__main__":
    print("question:", QUESTION)
    print("query terms:", tokens(QUESTION))
    for rank, (d, s) in enumerate(search(QUESTION), 1):
        print(f"#{rank} {d} score={s:.3f}  {DOCS[d][:60]}")
```

**Output** of `python3 retriever.py`:

```text
question: Which city hosts the factory of the company that makes the Kestrel bike's battery?
query terms: ['city', 'hosts', 'factory', 'company', 'makes', 'kestrel', 'bike', 'battery']
#1 d3 score=0.512  Pellinor Cycles is a bike company founded by Ilse Marten. Th
#2 d4 score=0.369  Corvane Cells is a battery company. Its main factory is in S
#3 d5 score=0.287  Kestrel bike review: the battery lasts 70 km, and the bike f
```

**Notice:** both documents we need, d1 and d2, are missing. d4 made the cut, and it names the wrong city.

## 3. Why it missed: the second hop shares no words

**Code.** Save as `why_missed.py`. It prints the full ranking with the query words each document shares.

```python
from corpus import DOCS, QUESTION
from retriever import search, tokens

q = set(tokens(QUESTION))
for rank, (d, s) in enumerate(search(QUESTION, k=8), 1):
    shared = sorted(q & set(tokens(DOCS[d])))
    print(f"#{rank} {d} score={s:.3f} shared={shared}")

context = " ".join(DOCS[d] for d, _ in search(QUESTION, k=3))
for city in ["Port Ellery", "Saltmere"]:
    print(f"{city!r} in top-3 context: {city in context}")
```

**Output:**

```text
#1 d3 score=0.512 shared=['bike', 'company', 'kestrel', 'makes']
#2 d4 score=0.369 shared=['battery', 'city', 'company', 'factory']
#3 d5 score=0.287 shared=['battery', 'bike', 'city', 'kestrel']
#4 d7 score=0.235 shared=['city', 'factory']
#5 d1 score=0.196 shared=['battery', 'bike', 'kestrel']
#6 d8 score=0.150 shared=['battery', 'bike']
#7 d6 score=0.117 shared=['battery', 'bike']
#8 d2 score=0.000 shared=[]
'Port Ellery' in top-3 context: False
'Saltmere' in top-3 context: True
```

**Notice:** d2 scores exactly `0.000`. The word that links it to the question is "Amberlune", and the question never says it. You only learn that name after reading d1.

You can prove the facts are reachable. Split the question by hand, one query per hop:

```python
from retriever import search
for query in ["Kestrel battery supplied by", "Amberlune Power plant"]:
    print(query, "->", [(d, round(s, 3)) for d, s in search(query, k=2)])
```

```text
Kestrel battery supplied by -> [('d1', 0.538), ('d5', 0.177)]
Amberlune Power plant -> [('d2', 0.542), ('d1', 0.34)]
```

Each hop alone ranks the right document first. But the second query needs the answer to the first. One similarity search cannot do that.

## 4. Seven triples answer it and cite their sources

**Input.** Turn the facts into edges. Each edge keeps the document it came from:

```mermaid
flowchart LR
  K[Kestrel] -- "battery_from [d1]" --> A[Amberlune Power]
  A -- "plant_in [d2]" --> P[Port Ellery]
  H[Heron] -- "battery_from [d6]" --> C[Corvane Cells]
  C -- "plant_in [d4]" --> S[Saltmere]
  K -- "made_by [d1]" --> PC[Pellinor Cycles]
  H -- "made_by [d6]" --> PC
```

**Code.** Save as `graph.py`. We write the triples by hand today; Parts 3 and 4 extract them automatically.

```python
# (subject, relation, object, source doc), written by hand from corpus.py
TRIPLES = [
    ("Kestrel", "made_by", "Pellinor Cycles", "d1"),
    ("Kestrel", "battery_from", "Amberlune Power", "d1"),
    ("Amberlune Power", "plant_in", "Port Ellery", "d2"),
    ("Heron", "made_by", "Pellinor Cycles", "d6"),
    ("Heron", "battery_from", "Corvane Cells", "d6"),
    ("Corvane Cells", "plant_in", "Saltmere", "d4"),
    ("Tern", "made_by", "Pellinor Cycles", "d8"),
]

def hop(subject, relation):
    return [(o, src) for s, r, o, src in TRIPLES if s == subject and r == relation]

def follow(start, path):
    frontier = [(start, [])]
    for relation in path:
        frontier = [(o, cites + [f"{node} -{relation}-> {o} [{src}]"])
                    for node, cites in frontier for o, src in hop(node, relation)]
    return frontier

if __name__ == "__main__":
    for answer, cites in follow("Kestrel", ["battery_from", "plant_in"]):
        print("answer:", answer)
        for c in cites:
            print("  via", c)
```

**Output:**

```text
answer: Port Ellery
  via Kestrel -battery_from-> Amberlune Power [d1]
  via Amberlune Power -plant_in-> Port Ellery [d2]
```

**Notice:** the graph never compares words. It reaches Amberlune Power from the first edge, then uses that node to find the second. The `[d1]` and `[d2]` tags give a citation for every step.

## Common mistake: just raise k

The tempting fix is `k=8`: send everything and let the model sort it out. Save as `raise_k.py`:

```python
from corpus import DOCS, QUESTION
from retriever import search

hits = search(QUESTION, k=8)
context = " ".join(DOCS[d] for d, _ in hits)
for city in ["Saltmere", "Port Ellery"]:
    print(f"{city!r}: first seen in doc #{next(i for i, (d, _) in enumerate(hits, 1) if city in DOCS[d])}, "
          f"mentions={context.count(city)}")
print("context words:", len(context.split()))
```

**Output:**

```text
'Saltmere': first seen in doc #2, mentions=2
'Port Ellery': first seen in doc #8, mentions=1
context words: 118
```

**Notice:** the right city now sits in the last document, and the wrong one shows up first and twice. The model gets more noise and the same missing link.

**Fix:** retrieve along relations instead of widening the same ranking. With 8,000 documents no k can cover the corpus.

## Recap

- Similarity search ranks documents by words shared with the question.
- A multi-hop question hides the bridge entity (Amberlune Power), so the second document scores zero.
- A graph follows edges from entity to entity, and each edge carries the document that proves it.

**Try it:** add d9, `"Amberlune Power also supplies the Heron."`, and an edge `("Heron", "battery_from", "Amberlune Power", "d9")`. Predict what `follow("Heron", ["battery_from", "plant_in"])` prints, then run it.

## Check yourself

1. Why does d1 rank only #5 even though it names the Kestrel and its battery?
2. You rewrite the question as "Where is the Amberlune Power plant?". Is that still a multi-hop question?

<details><summary>See answers</summary>

1. Four documents contain query words that d1 lacks, such as "city", "company" and "factory". TF-IDF rewards word overlap, not whether the sentence answers the question.
2. No. The bridge entity is now in the question, so one search finds d2 directly, as the per-hop query showed. The hard part of multi-hop is that the system has to find that name by itself.

</details>

**What's new (2026):** the open-source [GraphRAG reference implementation](https://github.com/microsoft/graphrag/releases) reached v3.3.0 in October 2026. This series builds the same ideas by hand, so you can see each step.

**Read more:** dense embeddings fail the same way when the bridge entity is missing; Part 11 combines vectors and graphs, and Part 12 measures both.

*Next up — Part 2: Ontology First: an Extraction Schema.*
