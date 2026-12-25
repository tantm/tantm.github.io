---
title: 'Triples in Pure Python'
description: 'Build a tiny triple store in about 60 lines of standard-library Python: three dict-of-sets indexes, 30 bookshop facts loaded from CSV, and a neighbours() call that prints every edge around a node.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, knowledge-graph, rdf, python]
lang: en
translationKey: ontology-01-triples-pure-python
series: ontology-engineers
part: 1
draft: true
---

This series builds ontology by hand in plain Python, from triples to RDFS inference, SPARQL-style queries, OWL, SHACL and RDF 1.2. In this first part you store facts about a small bookshop as triples and ask what sits next to any node. You need basic Python.

## What you will build

A file called `store.py` that loads 30 facts from a CSV and prints every edge around one author:

```text
facts.csv: 30 added, 0 duplicate(s) skipped
neil_gaiman: 1 out, 2 in
  --type--> Author
  <--writtenBy-- american_gods
  <--writtenBy-- good_omens
```

Every later part of the series imports this same `store.py` and adds to it. The data stays small on purpose: one bookshop, five books, five authors. Later parts add classes, rules and checks on top of these exact 30 rows.

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Triple** | One fact in the shape (subject, predicate, object), e.g. `(dune, writtenBy, frank_herbert)`. |
| **Node** | Anything that appears as a subject or object: a book, an author, a genre, a year. |
| **Predicate** | The named link between two nodes, e.g. `writtenBy` or `hasGenre`. |
| **Index** | A second copy of the facts, sorted by a different position, so a lookup does not scan everything. |

## 1. Store a fact once, find it from both ends

**Input.** Three facts about one book. The third repeats the second.

```mermaid
flowchart LR
  GO[good_omens] -- "writtenBy" --> TP[terry_pratchett]
  GO -- "writtenBy" --> NG[neil_gaiman]
  GO -. "writtenBy (again)" .-> NG
```

**Code.** Save this as `store.py`. Each fact goes into three nested dicts of sets. `spo` answers "what does this subject point to", `pos` answers "who has this predicate and object", `osp` answers "what points at this object".

```python
from collections import defaultdict

class TripleStore:
    """Every fact is (subject, predicate, object), indexed three ways."""

    def __init__(self):
        self.spo = defaultdict(lambda: defaultdict(set))  # s -> p -> {o}
        self.pos = defaultdict(lambda: defaultdict(set))  # p -> o -> {s}
        self.osp = defaultdict(lambda: defaultdict(set))  # o -> s -> {p}
        self.count = 0

    def add(self, s, p, o):
        if o in self.spo[s][p]:
            return False              # already known: a set keeps one copy
        self.spo[s][p].add(o)
        self.pos[p][o].add(s)
        self.osp[o][s].add(p)
        self.count += 1
        return True

    def __len__(self):
        return self.count
```

Try it in `step1.py`:

```python
from store import TripleStore

kb = TripleStore()
print(kb.add("good_omens", "writtenBy", "terry_pratchett"))
print(kb.add("good_omens", "writtenBy", "neil_gaiman"))
print(kb.add("good_omens", "writtenBy", "neil_gaiman"))   # same fact again
print("facts:", len(kb))
print("authors of good_omens:", sorted(kb.spo["good_omens"]["writtenBy"]))
print("written by neil_gaiman:", sorted(kb.pos["writtenBy"]["neil_gaiman"]))
```

**Output:**

```text
True
True
False
facts: 2
authors of good_omens: ['neil_gaiman', 'terry_pratchett']
written by neil_gaiman: ['good_omens']
```

**Notice:** the repeated fact returns `False` and the count stays at 2. A book with two authors keeps both, because the object slot is a set, not a single value.

## 2. Load 30 bookshop facts from CSV

**Input.** `facts.csv` has a header and 30 rows: five books, five authors, two genres and two shelves.

```text
subject,predicate,object
dune,type,Book
dune,writtenBy,frank_herbert
dune,hasGenre,science_fiction
dune,publishedIn,1965
…
good_omens,writtenBy,terry_pratchett
good_omens,writtenBy,neil_gaiman
…
science_fiction,shelvedOn,shelf_a
fantasy,shelvedOn,shelf_b
```

<details><summary>Full facts.csv (30 rows), copy into the same folder</summary>

```csv
subject,predicate,object
dune,type,Book
dune,writtenBy,frank_herbert
dune,hasGenre,science_fiction
dune,publishedIn,1965
foundation,type,Book
foundation,writtenBy,isaac_asimov
foundation,hasGenre,science_fiction
foundation,publishedIn,1951
the_hobbit,type,Book
the_hobbit,writtenBy,jrr_tolkien
the_hobbit,hasGenre,fantasy
the_hobbit,publishedIn,1937
good_omens,type,Book
good_omens,writtenBy,terry_pratchett
good_omens,writtenBy,neil_gaiman
good_omens,hasGenre,fantasy
good_omens,publishedIn,1990
american_gods,type,Book
american_gods,writtenBy,neil_gaiman
american_gods,hasGenre,fantasy
american_gods,publishedIn,2001
frank_herbert,type,Author
isaac_asimov,type,Author
jrr_tolkien,type,Author
terry_pratchett,type,Author
neil_gaiman,type,Author
science_fiction,type,Genre
fantasy,type,Genre
science_fiction,shelvedOn,shelf_a
fantasy,shelvedOn,shelf_b
```

</details>

**Code.** Add this to the end of `store.py`:

```python
import csv

def load_csv(store, path):
    added = skipped = 0
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            s, p, o = (row[k].strip() for k in ("subject", "predicate", "object"))
            if store.add(s, p, o):
                added += 1
            else:
                skipped += 1
    print(f"{path}: {added} added, {skipped} duplicate(s) skipped")
```

Run it from `step2.py`, loading the file twice on purpose:

```python
from store import TripleStore, load_csv

kb = TripleStore()
load_csv(kb, "facts.csv")
load_csv(kb, "facts.csv")          # load the same file twice
print("facts:", len(kb))
print("subjects:", len(kb.spo), "| predicates:", sorted(kb.pos))
```

**Output:**

```text
facts.csv: 30 added, 0 duplicate(s) skipped
facts.csv: 0 added, 30 duplicate(s) skipped
facts: 30
subjects: 12 | predicates: ['hasGenre', 'publishedIn', 'shelvedOn', 'type', 'writtenBy']
```

**Notice:** the second load adds nothing. No schema exists anywhere: the five predicates exist only because some row used them.

## 3. Ask what is next to a node

**Code.** Add a pattern lookup and a `neighbours()` printer to `store.py`. `None` means "anything", and the function picks the index that matches the slots you filled in.

The rule is short. If you know the subject, start from `spo`. If you only know the object, start from `osp`. If you only know the predicate, start from `pos`.

```python
def match(store, s=None, p=None, o=None):
    """Yield every triple that fits the pattern. None means 'anything'."""
    if s is not None:                                 # start from spo
        for p2 in ([p] if p is not None else list(store.spo.get(s, {}))):
            for o2 in store.spo.get(s, {}).get(p2, ()):
                if o is None or o == o2:
                    yield (s, p2, o2)
    elif o is not None:                               # start from osp
        for s2, preds in store.osp.get(o, {}).items():
            for p2 in preds:
                if p is None or p == p2:
                    yield (s2, p2, o)
    elif p is not None:                               # start from pos
        for o2, subjects in store.pos.get(p, {}).items():
            for s2 in subjects:
                yield (s2, p, o2)
    else:
        for s2 in list(store.spo):
            yield from match(store, s=s2)

def neighbours(store, node):
    out = sorted(match(store, s=node))
    inc = sorted(match(store, o=node))
    print(f"{node}: {len(out)} out, {len(inc)} in")
    for _, p, o in out:
        print(f"  --{p}--> {o}")
    for s, p, _ in inc:
        print(f"  <--{p}-- {s}")
```

Then `step3.py`:

```python
from store import TripleStore, load_csv, match, neighbours

kb = TripleStore()
load_csv(kb, "facts.csv")
print("fantasy books:", sorted(s for s, _, _ in match(kb, p="hasGenre", o="fantasy")))
print("anything about 1965:", sorted(match(kb, o="1965")))
neighbours(kb, "neil_gaiman")
neighbours(kb, "fantasy")
```

**Output:**

```text
facts.csv: 30 added, 0 duplicate(s) skipped
fantasy books: ['american_gods', 'good_omens', 'the_hobbit']
anything about 1965: [('dune', 'publishedIn', '1965')]
neil_gaiman: 1 out, 2 in
  --type--> Author
  <--writtenBy-- american_gods
  <--writtenBy-- good_omens
fantasy: 2 out, 3 in
  --shelvedOn--> shelf_b
  --type--> Genre
  <--hasGenre-- american_gods
  <--hasGenre-- good_omens
  <--hasGenre-- the_hobbit
```

**Notice:** the incoming edges come from `osp`, with no scan of all 30 facts. A table keyed only by book could not answer "what points at neil_gaiman" without reading every row.

## Common mistake: one value per property

The obvious first try is a nested dict, `books[subject][predicate] = object`.

```python
import csv

books = {}
with open("facts.csv", newline="") as f:
    for row in csv.DictReader(f):
        books.setdefault(row["subject"], {})[row["predicate"]] = row["object"]  # BUG

print("good_omens writtenBy:", books["good_omens"]["writtenBy"])
print("facts kept:", sum(len(props) for props in books.values()), "of 30")
```

**Output:**

```text
good_omens writtenBy: neil_gaiman
facts kept: 29 of 30
```

**Fix:** make the object slot a set, as `TripleStore` does. The second author silently overwrote the first, and no error told you.

## Recap

- A triple is one fact: (subject, predicate, object). A graph is just a set of them.
- Three indexes (`spo`, `pos`, `osp`) let you start a lookup from any position.
- Sets give you multi-valued properties and free deduplication.

**Try it:** predict what `neighbours(kb, "shelf_b")` prints before you run it. Does `the_hobbit` appear?

## Check yourself

1. Why does `neighbours(kb, "shelf_b")` not list any book?
2. You call `kb.add("dune", "publishedIn", 1965)` with an integer after loading the CSV. What does `len(kb)` become?
3. Which index does `match(kb, p="writtenBy")` read?

<details><summary>See answers</summary>

1. Books link to a genre, and the genre links to the shelf. `shelf_b` has one incoming edge, from `fantasy`. Following two hops is the job of graph pattern queries in Part 5.
2. 31. The integer `1965` is not equal to the string `"1965"`, so the store treats it as a new fact. Typed values (literals) come back when we read Turtle files in Part 4.
3. `pos`, because only the predicate is filled in. It loops over the objects of `writtenBy` and yields each subject.

</details>

**Read more:** RDF, the W3C standard for triples, is moving to version 1.2. Its Concepts and Semantics documents reached Candidate Recommendation in 2026 ([what is new in RDF 1.2](https://www.w3.org/TR/rdf12-new/)). Part 8 builds its headline feature, statements about statements.

*Next up — Part 2: Taxonomy, Thesaurus, Ontology: What Each Can Answer.*
