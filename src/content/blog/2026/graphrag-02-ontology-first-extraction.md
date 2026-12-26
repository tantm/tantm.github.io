---
title: 'Ontology First: an Extraction Schema'
description: 'Write four competency questions, derive entity types and relations from them, save a schema.json, and check every triple against it. Part 1 triples all pass; four of six careless ones are rejected with a reason. Stdlib Python, real output.'
date: 2026-12-25
category: AI
tags: [graphrag, ontology, knowledge-graph, schema]
lang: en
translationKey: graphrag-02-ontology-first-extraction
series: graphrag
part: 2
draft: true
---

Part 1 wrote seven triples by hand. Before a program writes them for us, we fix which types and relations are allowed. Here you derive a small schema from the questions the graph must answer, then reject triples that break it. You need Part 1's `corpus.py` and `graph.py`.

## What you will build

A schema with four types and four relations, plus a validator that says why each bad triple fails:

```text
PASS   ('Pellinor Cycles', 'founded_by', 'Ilse Marten') [d3]
REJECT ('Pellinor Cycles', 'made_by', 'Ilse Marten') [d3] -> subject 'Pellinor Cycles' is Company, made_by needs Product
REJECT ('Kestrel', 'battery_range', '70 km') [d5] -> unknown relation 'battery_range'
REJECT ('Saltmere', 'plant_in', 'Corvane Cells') [d7] -> subject 'Saltmere' is City, plant_in needs Company
PASS   ('Corvane Cells', 'plant_in', 'Saltmere') [d7]
REJECT ('Kestrel', 'made_by', 'Pellinor') [d1] -> object 'Pellinor' has no type
2/6 kept
```

## Four terms you need

| Term | Meaning in one line |
|---|---|
| **Ontology** | The agreed list of entity types and the relations allowed between them. |
| **Competency question (CQ)** | A question the graph must be able to answer. It decides what goes into the ontology. |
| **Domain / range** | The type a relation's subject must have / the type its object must have. |
| **Validator** | Code that checks a triple against the schema and keeps it or rejects it with a reason. |

## 1. Competency questions name the hops

**Input.** Start from questions, not from the text. CQ1 is Part 1's question with the product left open. Save as `competency.py`:

```python
# Each competency question lists the hops it needs: (subject type, relation, object type)
CQS = {
    "CQ1": ("Which city hosts the factory of the company that makes product X's battery?",
            [("Product", "battery_from", "Company"), ("Company", "plant_in", "City")]),
    "CQ2": ("Who makes product X?",
            [("Product", "made_by", "Company")]),
    "CQ3": ("Who founded company Y?",
            [("Company", "founded_by", "Person")]),
    "CQ4": ("Which products get their battery from company Y?",
            [("Product", "battery_from", "Company")]),
}

if __name__ == "__main__":
    for cq, (text, hops) in CQS.items():
        print(f"{cq}: {text}")
        for s, r, o in hops:
            print(f"     {s} -{r}-> {o}")
```

**Output** of `python3 competency.py`:

```text
CQ1: Which city hosts the factory of the company that makes product X's battery?
     Product -battery_from-> Company
     Company -plant_in-> City
CQ2: Who makes product X?
     Product -made_by-> Company
CQ3: Who founded company Y?
     Company -founded_by-> Person
CQ4: Which products get their battery from company Y?
     Product -battery_from-> Company
```

**Notice:** CQ4 adds no new relation. It walks `battery_from` backwards, so one edge serves both questions.

## 2. Derive the schema and save it as `schema.json`

**Code.** Save as `make_schema.py`. It collects every type and relation the CQs use. It stops if one relation name shows up with two different signatures.

```python
import json
from competency import CQS

types, relations = set(), {}
for cq, (_, hops) in CQS.items():
    for s, r, o in hops:
        types |= {s, o}
        rel = relations.setdefault(r, {"domain": s, "range": o, "needed_by": []})
        assert (rel["domain"], rel["range"]) == (s, o), f"{r} used with two signatures"
        rel["needed_by"].append(cq)

schema = {"entity_types": sorted(types), "relations": dict(sorted(relations.items()))}
with open("schema.json", "w") as f:
    json.dump(schema, f, indent=2)

print("entity_types:", schema["entity_types"])
for name, rel in schema["relations"].items():
    print(f"  {rel['domain']:8} -{name}-> {rel['range']:8} needed_by={rel['needed_by']}")
```

**Output:**

```text
entity_types: ['City', 'Company', 'Person', 'Product']
  Product  -battery_from-> Company  needed_by=['CQ1', 'CQ4']
  Company  -founded_by-> Person   needed_by=['CQ3']
  Product  -made_by-> Company  needed_by=['CQ2']
  Company  -plant_in-> City     needed_by=['CQ1']
```

The same schema as a picture. Every edge names the questions that need it:

```mermaid
flowchart LR
  P[Product<br/>Kestrel, Heron, Tern] -- "battery_from (CQ1, CQ4)" --> C[Company<br/>Amberlune Power, Corvane Cells]
  P -- "made_by (CQ2)" --> C
  C -- "plant_in (CQ1)" --> Ci[City<br/>Port Ellery, Saltmere]
  C -- "founded_by (CQ3)" --> Pe[Person<br/>Ilse Marten]
```

**Notice:** `needed_by` records why each relation exists. If someone adds a relation by hand with no CQ behind it, the empty list shows it.

## 3. Part 1's seven triples all pass

**Code.** Save as `validate.py`. A triple passes three checks: the relation exists, the subject type matches the domain, the object type matches the range. Entity types are a hand-written dict for now.

```python
import json

SCHEMA = json.load(open("schema.json"))

# Entity -> type, written by hand from corpus.py (Part 3 extracts them from text)
ENTITY_TYPE = {
    "Kestrel": "Product", "Heron": "Product", "Tern": "Product",
    "Pellinor Cycles": "Company", "Amberlune Power": "Company", "Corvane Cells": "Company",
    "Port Ellery": "City", "Saltmere": "City", "Ilse Marten": "Person",
}

def check(triple):
    s, r, o, src = triple
    rel = SCHEMA["relations"].get(r)
    if rel is None:
        return f"unknown relation {r!r}"
    for role, name, want in [("subject", s, rel["domain"]), ("object", o, rel["range"])]:
        got = ENTITY_TYPE.get(name)
        if got is None:
            return f"{role} {name!r} has no type"
        if got != want:
            return f"{role} {name!r} is {got}, {r} needs {want}"
    return None

def report(triples):
    kept = []
    for t in triples:
        reason = check(t)
        line = f"{'PASS  ' if reason is None else 'REJECT'} {t[:3]} [{t[3]}]"
        print(line if reason is None else f"{line} -> {reason}")
        if reason is None:
            kept.append(t)
    print(f"{len(kept)}/{len(triples)} kept")
    return kept

if __name__ == "__main__":
    from graph import TRIPLES
    report(TRIPLES)
```

**Output** of `python3 validate.py`:

```text
PASS   ('Kestrel', 'made_by', 'Pellinor Cycles') [d1]
PASS   ('Kestrel', 'battery_from', 'Amberlune Power') [d1]
PASS   ('Amberlune Power', 'plant_in', 'Port Ellery') [d2]
PASS   ('Heron', 'made_by', 'Pellinor Cycles') [d6]
PASS   ('Heron', 'battery_from', 'Corvane Cells') [d6]
PASS   ('Corvane Cells', 'plant_in', 'Saltmere') [d4]
PASS   ('Tern', 'made_by', 'Pellinor Cycles') [d8]
7/7 kept
```

**Notice:** nothing fails because a careful person wrote these triples with CQ1 in mind. The real test is triples a careless extractor writes.

## 4. Four of six careless triples are rejected

**Input.** Six triples a sloppy extractor could pull from d1, d3, d5 and d7. Save as `candidates.py`:

```python
from validate import report

# What a careless extractor might write from d1, d3, d5 and d7
CANDIDATES = [
    ("Pellinor Cycles", "founded_by", "Ilse Marten", "d3"),
    ("Pellinor Cycles", "made_by", "Ilse Marten", "d3"),
    ("Kestrel", "battery_range", "70 km", "d5"),
    ("Saltmere", "plant_in", "Corvane Cells", "d7"),
    ("Corvane Cells", "plant_in", "Saltmere", "d7"),
    ("Kestrel", "made_by", "Pellinor", "d1"),
]
if __name__ == "__main__":
    report(CANDIDATES)
```

**Output:** the block under "What you will build" above, ending in `2/6 kept`. Each check catches a different mistake:

```mermaid
flowchart LR
  T["6 candidate triples"] --> R{"relation in schema?"}
  R -- "no: battery_range" --> X1["REJECT 1"]
  R -- "yes: 5" --> D{"subject type = domain?"}
  D -- "no: Pellinor Cycles made_by,<br/>Saltmere plant_in" --> X2["REJECT 2"]
  D -- "yes: 3" --> G{"object type = range?"}
  G -- "no: 'Pellinor' untyped" --> X3["REJECT 1"]
  G -- "yes: 2" --> K["KEEP founded_by, plant_in [d7]"]
```

**Notice:** `'Pellinor'` is the right company under a short name. The schema cannot fix it; Part 5 merges such duplicates.

## Common mistake: allow relation names, skip domain and range

A list of allowed names looks like a schema. Save as `names_only.py`:

```python
import json
from candidates import CANDIDATES

ALLOWED = set(json.load(open("schema.json"))["relations"])  # names only, no domain/range
kept = [t for t in CANDIDATES if t[1] in ALLOWED]
for s, r, o, src in CANDIDATES:
    print("PASS  " if r in ALLOWED else "REJECT", (s, r, o))
print(f"{len(kept)}/{len(CANDIDATES)} kept")
```

**Output:**

```text
PASS   ('Pellinor Cycles', 'founded_by', 'Ilse Marten')
PASS   ('Pellinor Cycles', 'made_by', 'Ilse Marten')
REJECT ('Kestrel', 'battery_range', '70 km')
PASS   ('Saltmere', 'plant_in', 'Corvane Cells')
PASS   ('Corvane Cells', 'plant_in', 'Saltmere')
PASS   ('Kestrel', 'made_by', 'Pellinor')
5/6 kept
```

**Notice:** the reversed edge "a city has a plant in a company" now sits in the graph. A query that starts from Corvane Cells never sees it, so the graph holds a fact no question can use.

**Fix:** store domain and range with each relation and check both ends, as `validate.py` does.

## Recap

- Competency questions come first; each hop in a question becomes one typed relation.
- `schema.json` keeps the domain, range and the questions behind every relation.
- The validator rejects unknown relations, wrong subject types and untyped objects, and prints the reason.

**Try it:** add CQ5, "Which city is company Y's head office in?", as `("Company", "plant_in", "City")`. Predict whether `make_schema.py` accepts it, then run it. Then try `("Company", "plant_in", "Person")`.

## Check yourself

1. d5 says the battery lasts 70 km. Why is `battery_range` rejected even though the fact is true?
2. Which single check would catch `("Heron", "plant_in", "Saltmere", "d6")`?

<details><summary>See answers</summary>

1. No competency question asks about range, so the schema has no relation for it. Add a CQ first if you need it; the relation follows.
2. The domain check: `plant_in` needs a Company, and Heron is a Product.

</details>

**What's new (2026):** the W3C [SHACL 1.2](https://www.w3.org/groups/wg/data-shapes/activity/2026/) drafts standardise this kind of shape check for RDF graphs. Our short validator does the same job for plain tuples.

**Read more:** this series keeps the schema flat on purpose. Class hierarchies (a CargoBike is a Product) and cardinality (one founder or many) belong to a separate ontology series.

*Next up — Part 3: A Rule-Based Extractor Baseline.*
