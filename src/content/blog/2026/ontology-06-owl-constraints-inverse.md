---
title: 'OWL Constraints: Inverse, Transitive, Functional'
description: 'Add three OWL 2 RL rules to the bookshop reasoner in standard-library Python: owl:inverseOf, owl:TransitiveProperty and owl:FunctionalProperty. The real output shows the triples before and after, and shows a functional property merging two shelves with owl:sameAs instead of raising an error.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, owl, reasoning, rdf]
lang: en
translationKey: ontology-06-owl-constraints-inverse
series: ontology-engineers
part: 6
draft: true
---

RDFS in Part 3 could only add types. OWL also says how a property behaves: it has an inverse, it chains, or it allows one value. Here you add those three rules and meet the classic surprise. You need `store.py`, `ttl.py`, `bgp.py` and `shop.ttl` from Parts 1, 4 and 5.

## What you will build

An `owl.py` that runs OWL rules on the bookshop. The shop states that the `fantasy` genre sits on one shelf only, and a new floor plan puts it on a second shelf. You might expect an error. The reasoner prints this instead:

```text
round 1: 1 new
  prp-fp  ex:shelf_b owl:sameAs ex:shelf_c
round 2: 2 new
  eq-rep  ex:shelf_c ex:onFloor ex:ground_floor
  eq-sym  ex:shelf_c owl:sameAs ex:shelf_b
round 3: 1 new
  eq-rep  ex:shelf_b ex:onFloor ex:first_floor
round 4: 0 new
shelf_b, after:
  ex:shelf_b ex:onFloor ex:first_floor
  ex:shelf_b ex:onFloor ex:ground_floor
  ex:shelf_b owl:sameAs ex:shelf_c
```

The two shelves are now one, and nothing warns you.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **`owl:inverseOf`** | `writtenBy inverseOf wrote`: every `book writtenBy author` also means `author wrote book`. |
| **`owl:TransitiveProperty`** | If `a p b` and `b p c`, then `a p c`. Chains of any length collapse into direct edges. |
| **`owl:FunctionalProperty`** | Each subject has at most one value. Two values mean the two values are the same thing. |
| **`owl:sameAs`** | Two names for one individual. Every fact about one name then holds for the other. |
| **Open-world assumption** | A missing fact counts as unknown. OWL also never assumes that two different names mean two different things. |

The rule names come from the W3C [OWL 2 RL profile](https://www.w3.org/TR/owl2-profiles/#Reasoning_in_OWL_2_RL_and_RDF_Graphs_using_Rules), section 4.3. OWL 2 RL is the part of OWL that runs as forward-chaining rules, like Part 3.

## 1. `owl:inverseOf`: authors learn what they wrote

**Input.** The 30 facts in `shop.ttl` plus one axiom in `inverse.ttl`:

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .

ex:writtenBy owl:inverseOf ex:wrote .
```

**Code.** Save as `owl.py`. Each rule is a generator over `match`, as in Part 3. `prp_inv` covers both W3C rules, `prp-inv1` and `prp-inv2`. `closure` is the Part 3 loop, printing with `short` so the prefixes stay readable.

```python
from collections import defaultdict
from itertools import combinations
from store import match
from ttl import RDF_TYPE, XSD, PREFIXES, Literal, short

OWL = "http://www.w3.org/2002/07/owl#"
PREFIXES[OWL] = "owl:"                                # print owl:sameAs, not <...>
SAME, DIFF = OWL + "sameAs", OWL + "differentFrom"

def has(kb, s, p, o):
    return o in kb.spo.get(s, {}).get(p, ())

def declared(kb, kind):
    """Every property p with 'p a owl:<kind>'."""
    return [p for p, _, _ in match(kb, p=RDF_TYPE, o=OWL + kind)]

def prp_inv(kb):    # p1 inverseOf p2  +  x p1 y  =>  y p2 x   (and the other way)
    for p1, _, p2 in match(kb, p=OWL + "inverseOf"):
        for x, _, y in match(kb, p=p1):
            yield (y, p2, x)
        for x, _, y in match(kb, p=p2):
            yield (y, p1, x)

def closure(kb, rules=None):
    """The Part 3 loop: one round of every rule, add what is new, repeat."""
    rules = rules or RULES                            # RULES arrives in step 3
    rnd = total = 0
    while True:
        rnd += 1
        derived = {}
        for name, rule in rules.items():
            for t in rule(kb):
                if not has(kb, *t) and t not in derived:
                    derived[t] = name
        print(f"round {rnd}: {len(derived)} new")
        for (s, p, o), name in sorted(derived.items(), key=lambda kv: (kv[1], str(kv[0]))):
            print(f"  {name:8}{short(s)} {short(p)} {short(o)}")
        if not derived:
            return total
        for t in derived:
            kb.add(*t)
        total += len(derived)
```

`common.py` loads several Turtle files without the loader's messages and prints edges:

```python
import contextlib, io
from store import TripleStore, match
from ttl import load_turtle, short

def load(*paths):
    kb = TripleStore()
    with contextlib.redirect_stdout(io.StringIO()):
        for path in paths:
            load_turtle(kb, path)
    return kb

def edges(kb, s=None, p=None, o=None):
    lines = sorted(" ".join(short(t) for t in triple) for triple in match(kb, s, p, o))
    for line in lines:
        print("  " + line)
    return len(lines)
```

`step1.py`:

```python
from common import load, edges
from owl import closure, prp_inv
from bgp import expand

kb = load("shop.ttl", "inverse.ttl")
neil = expand("ex:neil_gaiman")
print(f"facts before: {len(kb)}")
print("neil_gaiman, out-edges before:"); edges(kb, s=neil)
closure(kb, {"prp-inv": prp_inv})
print(f"facts after: {len(kb)}")
print("neil_gaiman, out-edges after:"); edges(kb, s=neil)
```

**Output:**

```text
facts before: 31
neil_gaiman, out-edges before:
  ex:neil_gaiman rdf:type ex:Author
round 1: 6 new
  prp-inv ex:frank_herbert ex:wrote ex:dune
  prp-inv ex:isaac_asimov ex:wrote ex:foundation
  prp-inv ex:jrr_tolkien ex:wrote ex:the_hobbit
  prp-inv ex:neil_gaiman ex:wrote ex:american_gods
  prp-inv ex:neil_gaiman ex:wrote ex:good_omens
  prp-inv ex:terry_pratchett ex:wrote ex:good_omens
round 2: 0 new
facts after: 37
neil_gaiman, out-edges after:
  ex:neil_gaiman ex:wrote ex:american_gods
  ex:neil_gaiman ex:wrote ex:good_omens
  ex:neil_gaiman rdf:type ex:Author
```

**Notice:** one axiom gave six new edges, one per `writtenBy` fact. Round 2 runs the rule backwards and finds only stored facts.

## 2. `owl:TransitiveProperty`: a genre chain becomes direct edges

**Input.** `genres.ttl` adds a three-step chain under `fiction`. No book points at `fiction` directly.

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .

ex:subGenreOf a owl:TransitiveProperty .
ex:urban_fantasy ex:subGenreOf ex:fantasy .
ex:fantasy ex:subGenreOf ex:speculative_fiction .
ex:science_fiction ex:subGenreOf ex:speculative_fiction .
ex:speculative_fiction ex:subGenreOf ex:fiction .
```

```mermaid
flowchart LR
  U[urban_fantasy] -- "stated" --> F[fantasy]
  F -- "stated" --> S[speculative_fiction]
  SF[science_fiction] -- "stated" --> S
  S -- "stated" --> FI[fiction]
  F -. "round 1" .-> FI
  SF -. "round 1" .-> FI
  U -. "round 1" .-> S
  U -. "round 2" .-> FI
```

**Code.** Add `prp_trp` to `owl.py`:

```python
def prp_trp(kb):    # p transitive  +  x p y  +  y p z  =>  x p z
    for p in declared(kb, "TransitiveProperty"):
        for x, _, y in match(kb, p=p):
            for _, _, z in match(kb, s=y, p=p):
                yield (x, p, z)
```

`step2.py` asks the Part 5 engine for books under `fiction`:

```python
from common import load, edges
from owl import closure, prp_trp
from bgp import solve, table, expand

kb = load("shop.ttl", "genres.ttl")
sub = expand("ex:subGenreOf")
query = [("?genre", "ex:subGenreOf", "ex:fiction"),
         ("?book", "ex:hasGenre", "?genre")]

print("subGenreOf before:"); edges(kb, p=sub)
table(solve(kb, query), ["?book", "?genre"])
closure(kb, {"prp-trp": prp_trp})
print("subGenreOf after:"); edges(kb, p=sub)
table(solve(kb, query), ["?book", "?genre"])
```

**Output:**

```text
subGenreOf before:
  ex:fantasy ex:subGenreOf ex:speculative_fiction
  ex:science_fiction ex:subGenreOf ex:speculative_fiction
  ex:speculative_fiction ex:subGenreOf ex:fiction
  ex:urban_fantasy ex:subGenreOf ex:fantasy
?book  ?genre
(0 rows)
round 1: 3 new
  prp-trp ex:fantasy ex:subGenreOf ex:fiction
  prp-trp ex:science_fiction ex:subGenreOf ex:fiction
  prp-trp ex:urban_fantasy ex:subGenreOf ex:speculative_fiction
round 2: 1 new
  prp-trp ex:urban_fantasy ex:subGenreOf ex:fiction
round 3: 0 new
subGenreOf after:
  …  (the 4 stated edges plus the 4 derived ones)
?book             ?genre
ex:american_gods  ex:fantasy
ex:dune           ex:science_fiction
ex:foundation     ex:science_fiction
ex:good_omens     ex:fantasy
ex:the_hobbit     ex:fantasy
(5 rows)
```

**Notice:** the same two-pattern query goes from 0 rows to 5. `urban_fantasy subGenreOf fiction` needs round 2, because it uses an edge that round 1 made.

## 3. `owl:FunctionalProperty`: two values become one thing

**Input.** `shelves.ttl` says a genre sits on one shelf. Then the new floor plan adds a second shelf for `fantasy`:

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .

ex:shelvedOn a owl:FunctionalProperty .     # a genre sits on one shelf
ex:shelf_b ex:onFloor ex:ground_floor .
ex:shelf_c ex:onFloor ex:first_floor .
ex:fantasy ex:shelvedOn ex:shelf_c .        # from the new floor plan
```

**Code.** Add `prp_fp` and three equality rules to `owl.py`. W3C rule `prp-fp` concludes `y1 sameAs y2`. `eq_rep` joins `eq-rep-s` and `eq-rep-o`: once two names are the same, facts copy across.

```python
def prp_fp(kb):     # p functional  +  x p y1  +  x p y2  =>  y1 sameAs y2
    for p in declared(kb, "FunctionalProperty"):
        values = defaultdict(set)
        for x, _, y in match(kb, p=p):
            values[x].add(y)
        for ys in values.values():
            for y1, y2 in combinations(sorted(ys, key=str), 2):
                yield (y1, SAME, y2)

def eq_sym(kb):     # x sameAs y  =>  y sameAs x
    for x, _, y in match(kb, p=SAME):
        yield (y, SAME, x)

def eq_rep(kb):     # x sameAs y: every fact about x also holds for y
    for x, _, y in match(kb, p=SAME):
        for _, p, o in match(kb, s=x):
            if p != SAME:
                yield (y, p, o)                       # eq-rep-s
        for s, p, _ in match(kb, o=x):
            if p != SAME:
                yield (s, p, y)                       # eq-rep-o

RULES = {"prp-inv": prp_inv, "prp-trp": prp_trp, "prp-fp": prp_fp,
         "eq-sym": eq_sym, "eq-rep": eq_rep}
```

`step3.py` calls `closure` with no rule list, so all five rules run:

```python
from common import load, edges
from owl import closure
from bgp import expand

kb = load("shop.ttl", "shelves.ttl")
print("fantasy and the shelves, before:")
edges(kb, p=expand("ex:shelvedOn"), s=expand("ex:fantasy"))
edges(kb, p=expand("ex:onFloor"))
closure(kb)
print("shelf_b, after:"); edges(kb, s=expand("ex:shelf_b"))
```

**Output:**

```text
fantasy and the shelves, before:
  ex:fantasy ex:shelvedOn ex:shelf_b
  ex:fantasy ex:shelvedOn ex:shelf_c
  ex:shelf_b ex:onFloor ex:ground_floor
  ex:shelf_c ex:onFloor ex:first_floor
round 1: 1 new
  prp-fp  ex:shelf_b owl:sameAs ex:shelf_c
…
  ex:shelf_b owl:sameAs ex:shelf_c
```

```mermaid
flowchart LR
  IN["fantasy shelvedOn shelf_b<br/>fantasy shelvedOn shelf_c"] --> Q{"shelvedOn is functional"}
  Q -. "closed world, what you expect" .-> ERR["error: two shelves"]
  Q == "OWL, open world: prp-fp" ==> SA["shelf_b sameAs shelf_c"]
  SA == "eq-rep" ==> FL["shelf_b onFloor ground_floor AND first_floor"]
```

**Notice:** no error. OWL never assumes `shelf_b` and `shelf_c` are different, so it reads them as one shelf with two names. The [OWL 2 Primer](https://www.w3.org/TR/owl2-primer/), section 6.1, makes the same point with a husband called James and Jim.

## 4. When OWL does report a conflict

**Input.** A conflict needs a fact that says two things are different. `clash.ttl` gives two such cases:

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .

ex:shelf_b owl:differentFrom ex:shelf_c .   # two real shelves, say so
ex:publishedIn a owl:FunctionalProperty .
ex:dune ex:publishedIn 1966 .               # a typo next to 1965
```

**Code.** Add `conflicts` to `owl.py`. W3C rule `eq-diff1` turns `sameAs` plus `differentFrom` into `false`. Rule `dt-diff` says two literals with different values are always different, so `1965 sameAs 1966` is also `false`.

```python
def data_value(lit):
    return int(lit.value) if lit.datatype == XSD + "integer" else lit

def conflicts(kb):
    """The only two ways the rules above can reach 'false'."""
    found = []
    for x, _, y in match(kb, p=SAME):
        if str(x) > str(y):
            continue                                  # each pair once
        if has(kb, x, DIFF, y) or has(kb, y, DIFF, x):
            found.append(f"eq-diff1: {short(x)} is sameAs and differentFrom {short(y)}")
        elif isinstance(x, Literal) and isinstance(y, Literal) and data_value(x) != data_value(y):
            found.append(f"dt-diff:  {short(x)} sameAs {short(y)}, two different values")
    return found
```

`step4.py`:

```python
import contextlib, io
from common import load
from owl import closure, conflicts

kb = load("shop.ttl", "shelves.ttl", "clash.ttl")
with contextlib.redirect_stdout(io.StringIO()):
    derived = closure(kb)
print(f"derived: {derived} facts")
found = conflicts(kb)
print(f"inconsistent: {bool(found)}")
for line in found:
    print("  " + line)
```

**Output:**

```text
derived: 9 facts
inconsistent: True
  eq-diff1: ex:shelf_b is sameAs and differentFrom ex:shelf_c
  dt-diff:  "1965"^^xsd:integer sameAs "1966"^^xsd:integer, two different values
```

**Notice:** the error comes from the extra fact. Without `differentFrom`, the functional axiom only merges the shelves. Two integers need no extra fact, because their values already differ.

## Common mistake: "most books have one author"

Someone marks `writtenBy` as functional because nearly every book has one author. `authors.ttl` holds only `ex:writtenBy a owl:FunctionalProperty .` and `mistake.py` asks for Terry Pratchett's books:

```python
import contextlib, io
from common import load, edges
from owl import closure, conflicts, SAME
from bgp import solve, table

kb = load("shop.ttl", "authors.ttl")
query = [("?book", "ex:writtenBy", "ex:terry_pratchett")]
table(solve(kb, query), ["?book"])
with contextlib.redirect_stdout(io.StringIO()):
    closure(kb)
table(solve(kb, query), ["?book"])
edges(kb, p=SAME)
print("conflicts:", conflicts(kb) or "none")
```

**Output:**

```text
?book
ex:good_omens
(1 row)
?book
ex:american_gods
ex:good_omens
(2 rows)
  ex:neil_gaiman owl:sameAs ex:terry_pratchett
  ex:terry_pratchett owl:sameAs ex:neil_gaiman
conflicts: none
```

**Fix:** declare a property functional only when two values must mean one thing. `good_omens` has two authors, so the reasoner merged them, and Terry Pratchett now "wrote" American Gods. To reject a second value instead, use a SHACL `sh:maxCount 1` check (Part 7).

## Recap

- `owl:inverseOf` and `owl:TransitiveProperty` add edges, one rule each, in the same loop as RDFS.
- `owl:FunctionalProperty` does not check data. Two values give `owl:sameAs`, and the facts of both names then merge.
- A conflict appears only when something says the two values are different: `owl:differentFrom`, or two literals with different values.

**Try it:** add `ex:shelf_a ex:onFloor ex:ground_floor .` to `shelves.ttl`, then add `ex:science_fiction ex:shelvedOn ex:shelf_b .`. Predict which shelves become `sameAs` before you run `step3.py`.

## Check yourself

1. In step 1, why does round 2 find nothing new, even though `prp_inv` yields facts?
2. You also declare `subGenreOf` functional and run step 2 with all five rules. Which genres end up `sameAs`?
3. Why would `conflicts` return an empty list on the step 3 store?

<details><summary>See answers</summary>

1. It reads the new `wrote` facts and yields `writtenBy` facts, and all six are already stored.
2. `fantasy`, `speculative_fiction` and `fiction` all become one. After the transitive rule, `urban_fantasy` has all three as parents, and `prp-fp` pairs them up.
3. Nothing says the two shelves are different. Under the open-world assumption, two names may name one shelf.

</details>

**Read more:** the full OWL 2 RL rule set also has `eq-ref` (every node is `sameAs` itself) and `eq-trans`. Both are left out here to keep the output short. As a cross-check, the `owlrl` 7.6.2 package (`pip install owlrl`) runs on rdflib 7.6. It gives the same `wrote` edges, the same chain, the same shelf merge and the same shelf conflict. Part 7 does the checking that OWL does not, with SHACL shapes.

*Next up — Part 7: Validating Data with SHACL Shapes.*
