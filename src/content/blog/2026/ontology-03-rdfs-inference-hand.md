---
title: 'RDFS Inference by Hand'
description: 'Write the four core W3C RDFS entailment rules (rdfs2, rdfs3, rdfs9, rdfs11) as small Python generators, then loop them over the bookshop until a round adds nothing. The real output shows 25 new facts across three rounds.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, rdfs, reasoning, python]
lang: en
translationKey: ontology-03-rdfs-inference-hand
series: ontology-engineers
part: 3
draft: true
---

In Part 2, `types_of` worked out types on every call, with the logic baked into one function. Here you replace it with four named rules and a loop that writes every derived fact into the store once. You need `store.py`, `facts.csv`, `levels.py` and `ask.py` from Parts 1 and 2.

## What you will build

A `reason.py` that applies the rules round by round and stops when nothing new appears:

```text
facts before: 49
round 1: 13 new
  rdfs11 Author --subClassOf--> Agent
  rdfs11 Book --subClassOf--> Product
  rdfs2  small_gods --type--> Book
  rdfs9  frank_herbert, isaac_asimov, jrr_tolkien, neil_gaiman, terry_pratchett --type--> Person
  rdfs9  american_gods, dune, foundation, good_omens, the_hobbit --type--> Work
round 2: 12 new
  rdfs9  frank_herbert, isaac_asimov, jrr_tolkien, neil_gaiman, terry_pratchett --type--> Agent
  rdfs9  american_gods, dune, foundation, good_omens, small_gods, the_hobbit --type--> Product
  rdfs9  small_gods --type--> Work
round 3: 0 new
fixpoint after 3 round(s), 25 facts derived
facts after:  74
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Entailment rule** | "If the store contains these triples, it also implies this one." W3C gives each RDFS rule a name like `rdfs9`. |
| **Forward chaining** | Apply rules to the data you have, add the results, repeat. The opposite (backward chaining) starts from a question. |
| **Round** | One pass of every rule over the store as it was when the round began. |
| **Fixpoint** | The round where no rule produces a fact the store lacks. The loop stops there. |
| **Closure** | The stored facts plus everything derived, once you reach the fixpoint. |

In this series `type` stands for `rdf:type` and `subClassOf`, `domain`, `range` for their `rdfs:` versions. Prefixes come back with Turtle in Part 4.

## 1. Four rules, one generator each

**Input.** The four rules from the W3C [RDF Semantics](https://www.w3.org/TR/rdf11-mt/#patterns-of-rdfs-entailment-informative) table, section 9.2.1:

| Rule | If the store contains | Then add |
|---|---|---|
| `rdfs2` | `p domain C` and `s p o` | `s type C` |
| `rdfs3` | `p range C` and `s p o` | `o type C` |
| `rdfs9` | `X subClassOf Y` and `z type X` | `z type Y` |
| `rdfs11` | `X subClassOf Y` and `Y subClassOf Z` | `X subClassOf Z` |

The Part 2 ontology has class chains only one step long, so `rdfs11` would have nothing to do. `shop.py` adds one more level on top:

```python
from levels import ONTOLOGY

SHOP = ONTOLOGY + [("Work", "subClassOf", "Product"),     # one level deeper
                   ("Person", "subClassOf", "Agent")]
```

```mermaid
flowchart LR
  SG[small_gods] -- "writtenBy" --> TP[terry_pratchett]
  SG == "rdfs2: writtenBy domain Book" ==> B[Book]
  B -- "subClassOf" --> W[Work]
  W -- "subClassOf" --> PR[Product]
  B == "rdfs11: Book subClassOf Product" ==> PR
  SG -. "round 2, rdfs9: type Work, type Product" .-> W
```

**Code.** `rules.py` turns each row of the table into a generator over `match` from Part 1. `has` looks up a fact without the `defaultdict` creating empty entries:

```python
from store import match

def has(kb, s, p, o):
    """Look up one fact without creating empty dict entries."""
    return o in kb.spo.get(s, {}).get(p, ())

def rdfs2(kb):    # p domain C  +  s p o   =>  s type C
    for p, _, c in match(kb, p="domain"):
        for s, _, _ in match(kb, p=p):
            yield (s, "type", c)

def rdfs3(kb):    # p range C  +  s p o    =>  o type C
    for p, _, c in match(kb, p="range"):
        for _, _, o in match(kb, p=p):
            yield (o, "type", c)

def rdfs9(kb):    # X subClassOf Y  +  z type X   =>  z type Y
    for x, _, y in match(kb, p="subClassOf"):
        for z, _, _ in match(kb, p="type", o=x):
            yield (z, "type", y)

def rdfs11(kb):   # X subClassOf Y  +  Y subClassOf Z   =>  X subClassOf Z
    for x, _, y in match(kb, p="subClassOf"):
        for _, _, z in match(kb, s=y, p="subClassOf"):
            yield (x, "subClassOf", z)

RULES = {"rdfs2": rdfs2, "rdfs3": rdfs3, "rdfs9": rdfs9, "rdfs11": rdfs11}
```

`step1.py` runs each rule once and counts what is actually new:

```python
from levels import build
from shop import SHOP
from rules import RULES, has

kb = build(SHOP)
print("facts:", len(kb))
for name, rule in RULES.items():
    found = set(rule(kb))
    new = sorted(t for t in found if not has(kb, *t))
    first = " ".join(new[0]) if new else "-"
    print(f"{name:7} {len(found):2} matches, {len(new):2} new   e.g. {first}")
```

**Output:**

```text
facts: 49
rdfs2    6 matches,  1 new   e.g. small_gods type Book
rdfs3    7 matches,  0 new   e.g. -
rdfs9   10 matches, 10 new   e.g. american_gods type Work
rdfs11   2 matches,  2 new   e.g. Author subClassOf Agent
```

**Notice:** `rdfs3` matches seven times and adds nothing, because the CSV already states every Author and Genre. A rule that only confirms stated facts is normal.

## 2. Loop until a round adds nothing

**Code.** `reason.py` collects one round of results first and adds them after the loop, so no rule reads a fact made in the same round. `show` groups the output so it fits on screen:

```python
from collections import defaultdict
from rules import RULES, has

def show(derived):
    """Group derived facts by (rule, predicate, object) to keep lines short."""
    groups = defaultdict(list)
    for (s, p, o), rule in derived.items():
        groups[(rule, p, o)].append(s)
    for (rule, p, o), subjects in sorted(groups.items()):
        print(f"  {rule:7}{', '.join(sorted(subjects))} --{p}--> {o}")

def forward_chain(kb, rules=RULES):
    """Apply every rule, add what is new, repeat until a round adds nothing."""
    total, rnd = 0, 0
    while True:
        rnd += 1
        derived = {}                          # fact -> name of the rule
        for name, rule in rules.items():
            for t in rule(kb):
                if not has(kb, *t) and t not in derived:
                    derived[t] = name
        print(f"round {rnd}: {len(derived)} new")
        show(derived)
        if not derived:
            print(f"fixpoint after {rnd} round(s), {total} facts derived")
            return total
        for t in derived:                     # add only after the loop
            kb.add(*t)
        total += len(derived)
```

`step2.py`:

```python
from levels import build
from shop import SHOP
from reason import forward_chain

kb = build(SHOP)
print("facts before:", len(kb))
forward_chain(kb)
print("facts after: ", len(kb))
```

**Output:** the block at the top of this post, ending in:

```text
round 3: 0 new
fixpoint after 3 round(s), 25 facts derived
facts after:  74
```

```mermaid
flowchart LR
  R0["start: 49 facts"] -- "round 1: +13, e.g. small_gods type Book" --> R1["62 facts"]
  R1 -- "round 2: +12, e.g. small_gods type Work" --> R2["74 facts"]
  R2 -- "round 3: +0" --> FP["fixpoint: closure"]
```

**Notice:** `small_gods type Work` appears only in round 2. It needs `small_gods type Book`, which `rdfs2` produced in round 1.

## 3. Queries become plain lookups

**Code.** `step3.py` compares the Part 2 function with a lookup on the closed store, then runs the reasoner a second time:

```python
import contextlib, io
from levels import build
from shop import SHOP
from reason import forward_chain
from store import match
from ask import types_of                      # the Part 2 version

def instances(kb, cls):
    return sorted(s for s, _, _ in match(kb, p="type", o=cls))

raw = build(SHOP)
kb = build(SHOP)
with contextlib.redirect_stdout(io.StringIO()):
    forward_chain(kb)

print("small_gods, Part 2:", sorted(types_of(raw, "small_gods")))
print("small_gods, closed:", sorted(o for _, _, o in match(kb, s="small_gods", p="type")))
for cls in ["Person", "Agent", "Product"]:
    print(f"{cls:8} raw lookup {len(instances(raw, cls))}, closed lookup {len(instances(kb, cls))}")
print("run again:")
forward_chain(kb)
```

**Output:**

```text
small_gods, Part 2: ['Book', 'Product', 'Work']
small_gods, closed: ['Book', 'Product', 'Work']
Person   raw lookup 0, closed lookup 5
Agent    raw lookup 0, closed lookup 5
Product  raw lookup 0, closed lookup 6
run again:
round 1: 0 new
fixpoint after 1 round(s), 0 facts derived
```

**Notice:** the answers match Part 2, but now any code that reads the store sees them, not only callers of `types_of`. A second run adds nothing, so the reasoner is safe to rerun after each load.

## Common mistake: one pass is enough

It is tempting to run the rules once and keep the results. `mistake.py`:

```python
from levels import build
from shop import SHOP
from rules import RULES
from store import match

kb = build(SHOP)
new = {t for rule in RULES.values() for t in rule(kb)}   # BUG: one pass only
for t in new:
    kb.add(*t)
print("facts:", len(kb))
print("small_gods types:", sorted(o for _, _, o in match(kb, s="small_gods", p="type")))
print("Agents:", len(list(match(kb, p="type", o="Agent"))))
```

**Output:**

```text
facts: 62
small_gods types: ['Book']
Agents: 0
```

**Fix:** loop until a round adds nothing. One pass stops at 62 of 74 facts, and a report counting Agents would print 0 without any error.

## Recap

- Each RDFS rule is two triple patterns in and one triple out. Four generators cover the core of RDFS.
- Forward chaining repeats the rules until a fixpoint, because one rule's output feeds another rule.
- After the closure, queries are plain `match` calls. The reasoning happened once, at load time.

**Try it:** add `("Product", "subClassOf", "Thing")` to `SHOP`. Predict the number of rounds before you run `forward_chain`.

## Check yourself

1. Why is `small_gods type Work` not in round 1?
2. Which rule makes `Author subClassOf Agent`, and from which two triples?
3. You add the Part 2 typo `("fantasy", "writtenBy", "neil_gaiman")`. What does the reasoner now say about `fantasy`?

<details><summary>See answers</summary>

1. `rdfs9` needs `small_gods type Book` in the store. That fact is made in round 1 but added only when round 1 ends.
2. `rdfs11`, from `Author subClassOf Person` and `Person subClassOf Agent`.
3. `rdfs2` makes it a `Book` in round 1, and `rdfs9` adds `Work` and `Product` in round 2: 28 derived facts instead of 25. The rules never reject anything. Checks come with SHACL in Part 7.

</details>

**Read more:** RDF 1.2 Semantics, a Candidate Recommendation Draft, keeps the same rule names ([RDF 1.2 Semantics](https://www.w3.org/TR/rdf12-semantics/)). The full table also has rules for `subPropertyOf` (`rdfs5`, `rdfs7`) and for datatypes. Rerunning every rule each round is "naive" evaluation, and larger reasoners only rerun rules on the newest facts.

*Next up — Part 4: Reading Turtle Files.*
