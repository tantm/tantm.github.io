---
title: 'Taxonomy, Thesaurus, Ontology: What Each Can Answer'
description: 'Put the Part 1 bookshop catalog behind three levels of vocabulary (a genre tree, SKOS-style labels, classes with domain and range) and ask all three the same four questions. A real output table shows which level answers each one.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, knowledge-graph, skos, taxonomy]
lang: en
translationKey: ontology-02-taxonomy-thesaurus-ontology
series: ontology-engineers
part: 2
draft: true
---

People use "taxonomy", "thesaurus" and "ontology" as if they meant the same thing. They don't, and the gap shows up as wrong answers. Here you add each level to the Part 1 bookshop and ask four questions. You need `store.py` and `facts.csv` from Part 1.

## What you will build

A `compare.py` that asks the same four questions against three versions of the catalog:

```text
question                      taxonomy  thesaurus   ontology
Q1 books under 'fiction'             6          6          6
Q2 books for 'sci-fi'                0          2          2
Q3 is small_gods a Book?            no         no        yes
Q4 how many Persons?                 0          0          5
expected: 6 books, 2 books, yes, 5 persons
```

No level prints an error. A level that lacks the vocabulary answers anyway, with 0 or "no".

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Taxonomy** | A tree of concepts. Each child points to its parent with `broader`. |
| **Thesaurus** | A taxonomy plus the words people use: one `prefLabel`, any number of `altLabel`, and `related` links. These names come from SKOS, the W3C standard. |
| **Ontology** | Adds classes and rules about links: `subClassOf`, `domain`, `range`. Software can derive facts nobody wrote. |
| **domain / range** | `writtenBy domain Book` means the subject of `writtenBy` is a Book. `range Author` means the object is an Author. |
| **Layer** | A list of extra triples loaded on top of the 30 facts. Each level keeps everything in the level below it. |

## 1. A taxonomy answers "what is under fiction"

**Input.** The 30 facts from Part 1, a new book that nobody typed, and three layers. Save as `levels.py`:

```python
import contextlib, io
from store import TripleStore, load_csv

NEW_ARRIVAL = [                       # a new book, typed by nobody
    ("small_gods", "writtenBy", "terry_pratchett"),
    ("small_gods", "hasGenre", "fantasy"),
]

TAXONOMY = [                          # a tree: child --broader--> parent
    ("science_fiction", "broader", "speculative_fiction"),
    ("fantasy", "broader", "speculative_fiction"),
    ("speculative_fiction", "broader", "fiction"),
]

THESAURUS = TAXONOMY + [              # same tree, plus words people type
    ("science_fiction", "prefLabel", "Science fiction"),
    ("science_fiction", "altLabel", "sci-fi"),
    ("science_fiction", "altLabel", "SF"),
    ("fantasy", "prefLabel", "Fantasy"),
    ("fantasy", "altLabel", "sword and sorcery"),
    ("science_fiction", "related", "fantasy"),
]

ONTOLOGY = THESAURUS + [              # plus meaning for classes and links
    ("Book", "subClassOf", "Work"),
    ("Author", "subClassOf", "Person"),
    ("writtenBy", "domain", "Book"),
    ("writtenBy", "range", "Author"),
    ("hasGenre", "domain", "Book"),
    ("hasGenre", "range", "Genre"),
]

def build(layer):
    """facts.csv + the new arrival + one layer of vocabulary."""
    kb = TripleStore()
    with contextlib.redirect_stdout(io.StringIO()):   # hide load_csv's line
        load_csv(kb, "facts.csv")
    for t in NEW_ARRIVAL + layer:
        kb.add(*t)
    return kb
```

```mermaid
flowchart BT
  SF["science_fiction<br/>alt: sci-fi, SF"] -- broader --> SPEC[speculative_fiction]
  FA["fantasy<br/>alt: sword and sorcery"] -- broader --> SPEC
  SPEC -- broader --> FIC[fiction]
  SF -. related .- FA
  DU[dune, foundation] -- hasGenre --> SF
  HB[the_hobbit, good_omens,<br/>american_gods, small_gods] -- hasGenre --> FA
```

**Code.** Start `ask.py` with a walk down the tree:

```python
from store import match

def under(kb, concept):
    """The concept plus everything below it, following broader upwards."""
    found, todo = {concept}, [concept]
    while todo:
        parent = todo.pop()
        for child, _, _ in match(kb, p="broader", o=parent):
            if child not in found:
                found.add(child)
                todo.append(child)
    return found

def books_in(kb, concept):
    return sorted({s for g in under(kb, concept)
                   for s, _, _ in match(kb, p="hasGenre", o=g)})
```

`step1.py` asks the flat data and the taxonomy:

```python
from levels import build, TAXONOMY
from ask import under, books_in

flat = build([])
tax = build(TAXONOMY)
print("flat     fiction books:", books_in(flat, "fiction"))
print("taxonomy under fiction:", sorted(under(tax, "fiction")))
print("taxonomy fiction books:", books_in(tax, "fiction"))
```

**Output:**

```text
flat     fiction books: []
taxonomy under fiction: ['fantasy', 'fiction', 'science_fiction', 'speculative_fiction']
taxonomy fiction books: ['american_gods', 'dune', 'foundation', 'good_omens', 'small_gods', 'the_hobbit']
```

**Notice:** no book has `hasGenre fiction`, so the flat data finds nothing. Three `broader` triples turn that into six books.

## 2. A thesaurus answers what a shopper types

**Code.** Add a label lookup to `ask.py`:

```python
def concept_for(kb, term):
    """Turn what a person typed into a concept id, via prefLabel/altLabel."""
    term = term.strip().lower()
    for p in ("prefLabel", "altLabel"):
        for s, _, label in match(kb, p=p):
            if label.lower() == term:
                return s
    return term if term in kb.spo else None      # maybe they typed the id

def search(kb, term):
    concept = concept_for(kb, term)
    return books_in(kb, concept) if concept else []
```

`step2.py`:

```python
from levels import build, TAXONOMY, THESAURUS
from ask import search

tax = build(TAXONOMY)
the = build(THESAURUS)
for term in ["sci-fi", "SF", "Fantasy"]:
    print(f"{term!r:10} taxonomy: {search(tax, term)}")
    print(f"{'':10} thesaurus: {search(the, term)}")
```

**Output:**

```text
'sci-fi'   taxonomy: []
           thesaurus: ['dune', 'foundation']
'SF'       taxonomy: []
           thesaurus: ['dune', 'foundation']
'Fantasy'  taxonomy: ['american_gods', 'good_omens', 'small_gods', 'the_hobbit']
           thesaurus: ['american_gods', 'good_omens', 'small_gods', 'the_hobbit']
```

**Notice:** the taxonomy works only when the shopper happens to type the internal id. Labels connect the tree to real words.

## 3. An ontology answers what kind of thing a node is

Nobody wrote `small_gods type Book`. The ontology can still work it out from two of its triples:

```mermaid
flowchart LR
  SG[small_gods] -- "writtenBy" --> TP[terry_pratchett]
  SG -. "writtenBy domain Book ⇒ type" .-> B[Book]
  B -. "subClassOf" .-> W[Work]
  TP -. "type (stated)" .-> A[Author]
  A -. "subClassOf" .-> P[Person]
```

**Code.** Add the type logic to `ask.py`:

```python
def types_of(kb, node):
    """Stated types, plus types implied by domain/range, closed over subClassOf."""
    types = {o for _, _, o in match(kb, s=node, p="type")}
    for _, p, _ in match(kb, s=node):            # node is the subject of p
        types |= {c for _, _, c in match(kb, s=p, p="domain")}
    for _, p, _ in match(kb, o=node):            # node is the object of p
        types |= {c for _, _, c in match(kb, s=p, p="range")}
    todo = list(types)
    while todo:
        for _, _, parent in match(kb, s=todo.pop(), p="subClassOf"):
            if parent not in types:
                types.add(parent)
                todo.append(parent)
    return types

def all_of(kb, cls):
    nodes = set(kb.spo) | set(kb.osp)
    return sorted(n for n in nodes if cls in types_of(kb, n))
```

`step3.py`:

```python
from levels import build, THESAURUS, ONTOLOGY
from ask import types_of, all_of

the = build(THESAURUS)
ont = build(ONTOLOGY)
for kb, name in [(the, "thesaurus"), (ont, "ontology")]:
    print(f"{name}: small_gods types = {sorted(types_of(kb, 'small_gods'))}")
    print(f"{name}: Books   = {all_of(kb, 'Book')}")
    print(f"{name}: Persons = {all_of(kb, 'Person')}")
```

**Output:**

```text
thesaurus: small_gods types = []
thesaurus: Books   = ['american_gods', 'dune', 'foundation', 'good_omens', 'the_hobbit']
thesaurus: Persons = []
ontology: small_gods types = ['Book', 'Work']
ontology: Books   = ['american_gods', 'dune', 'foundation', 'good_omens', 'small_gods', 'the_hobbit']
ontology: Persons = ['frank_herbert', 'isaac_asimov', 'jrr_tolkien', 'neil_gaiman', 'terry_pratchett']
```

**Notice:** the CSV never says "Person". All five come from `Author subClassOf Person`.

## 4. Ask all four questions at every level

**Code.** `compare.py` runs the four questions against the three builds:

```python
from levels import build, TAXONOMY, THESAURUS, ONTOLOGY
from ask import books_in, search, types_of, all_of

QUESTIONS = [
    ("Q1 books under 'fiction'", lambda kb: len(books_in(kb, "fiction"))),
    ("Q2 books for 'sci-fi'",    lambda kb: len(search(kb, "sci-fi"))),
    ("Q3 is small_gods a Book?", lambda kb: "yes" if "Book" in types_of(kb, "small_gods") else "no"),
    ("Q4 how many Persons?",     lambda kb: len(all_of(kb, "Person"))),
]
levels = [("taxonomy", build(TAXONOMY)), ("thesaurus", build(THESAURUS)),
          ("ontology", build(ONTOLOGY))]

print(f"{'question':27}" + "".join(f"{name:>11}" for name, _ in levels))
for q, ask in QUESTIONS:
    print(f"{q:27}" + "".join(f"{ask(kb):>11}" for _, kb in levels))
print("expected: 6 books, 2 books, yes, 5 persons")
```

**Output:**

```text
question                      taxonomy  thesaurus   ontology
Q1 books under 'fiction'             6          6          6
Q2 books for 'sci-fi'                0          2          2
Q3 is small_gods a Book?            no         no        yes
Q4 how many Persons?                 0          0          5
expected: 6 books, 2 books, yes, 5 persons
```

**Notice:** each wrong cell looks like a valid answer. A report built on the thesaurus would count zero people in the shop, and nothing would warn you.

## Common mistake: treating domain as a check

A typo puts `writtenBy` on a genre instead of a book. You might expect the ontology to reject it. `mistake.py`:

```python
from levels import build, ONTOLOGY
from ask import types_of, all_of

ont = build(ONTOLOGY)
print("before:", len(all_of(ont, "Book")), "books")
ont.add("fantasy", "writtenBy", "neil_gaiman")     # typo: meant american_gods
print("after: ", len(all_of(ont, "Book")), "books")
print("fantasy types:", sorted(types_of(ont, "fantasy")))
```

**Output:**

```text
before: 6 books
after:  7 books
fantasy types: ['Book', 'Genre', 'Work']
```

**Fix:** treat `domain` and `range` as rules that add facts, not as checks. To reject bad data, use a validation step, such as the SHACL shapes in Part 7.

## Recap

- A taxonomy answers questions about hierarchy: what sits under what.
- A thesaurus adds the words people type, so search and tagging work.
- An ontology adds meaning for classes and links, so software can derive facts nobody wrote. It still does not check your data.

**Try it:** change `search` so it also follows one `related` hop. Predict how many books `'sci-fi'` returns before you run it.

## Check yourself

1. Why does Q1 give 6 at all three levels?
2. In the thesaurus, what does `search(the, "speculative fiction")` return?
3. Remove `("Author", "subClassOf", "Person")` from the ontology. What does Q4 print?

<details><summary>See answers</summary>

1. Every level includes the same three `broader` triples. The thesaurus and ontology are built on top of the taxonomy.
2. `[]`. `speculative_fiction` has no label, and the typed text has a space where the id has an underscore.
3. `0`. The `range` rule still makes the five writers Authors, but nothing links Author to Person.

</details>

**Read more:** the W3C [SKOS Reference](https://www.w3.org/TR/skos-reference/) defines `broader`, `prefLabel`, `altLabel` and `related`. [RDF Schema](https://www.w3.org/TR/rdf-schema/) defines `subClassOf`, `domain` and `range`. Part 3 turns `types_of` into a general forward-chaining reasoner.

*Next up — Part 3: RDFS Inference by Hand.*
