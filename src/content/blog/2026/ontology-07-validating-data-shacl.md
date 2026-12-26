---
title: 'Validating Data with SHACL Shapes'
description: 'Write SHACL shapes in Turtle for the bookshop (sh:minCount, sh:maxCount, sh:datatype, sh:class) and check them with a small validator in standard-library Python. The real output is a W3C-style validation report with five results, and pySHACL returns the same five.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, shacl, validation, rdf]
lang: en
translationKey: ontology-07-validating-data-shacl
series: ontology-engineers
part: 7
draft: true
---

In Part 6, OWL merged two shelves rather than reject the data. SHACL does the opposite: you describe the shape that good data must have, and every node that misses it shows up in a report. You need `store.py`, `ttl.py`, `common.py`, `owl.py`, `shop.ttl` and `shelves.ttl` from Parts 1, 4 and 6.

## What you will build

A `shacl.py` validator. It reads shapes from a Turtle file, checks the bookshop plus two new arrivals, and prints a report in the shape the W3C spec defines:

```text
ex:BookShape: 7 focus nodes
ex:GenreShape: 2 focus nodes
[ a sh:ValidationReport ;
  sh:conforms false ;
  sh:result [ a sh:ValidationResult ;
              sh:focusNode ex:fantasy ;
              sh:resultPath ex:shelvedOn ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:MaxCountConstraintComponent ;
              sh:sourceShape ex:GenreShape-shelf ;
              sh:resultMessage "2 values, at most 1 allowed"
            ] ,
            …
            [ a sh:ValidationResult ;
              sh:focusNode ex:small_gods ;
              sh:resultPath ex:writtenBy ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:MinCountConstraintComponent ;
              sh:sourceShape ex:BookShape-author ;
              sh:resultMessage "0 values, at least 1 needed"
            ] ] .
```

Five results, and each one names the node, the property and the rule it broke.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Shapes graph / data graph** | Two separate sets of triples: the rules (`shapes.ttl`) and the data they check (`shop.ttl`). |
| **Node shape** | A set of checks for one kind of node. `sh:targetClass ex:Book` says which nodes it applies to. |
| **Focus node** | One node that a shape checks, e.g. `ex:dune` for `BookShape`. |
| **Property shape** | A check on the values reached through one `sh:path`, e.g. "at least one `writtenBy`, each one an `Author`". |
| **Closed-world check** | Only the triples you have count. A missing fact is a missing fact, not an unknown one. |

The vocabulary comes from the W3C [SHACL Recommendation](https://www.w3.org/TR/shacl/). Section 4 lists the constraint components used here.

## 1. Write the rules as shapes in Turtle

**Input.** `shapes.ttl`. A book needs an author who is an `Author` and exactly one integer year. A genre sits on at most one shelf.

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

ex:BookShape a sh:NodeShape ;
    sh:targetClass ex:Book ;
    sh:property ex:BookShape-author, ex:BookShape-year .

ex:BookShape-author sh:path ex:writtenBy ;
    sh:minCount 1 ;
    sh:class ex:Author .

ex:BookShape-year sh:path ex:publishedIn ;
    sh:minCount 1 ;
    sh:maxCount 1 ;
    sh:datatype xsd:integer .

ex:GenreShape a sh:NodeShape ;
    sh:targetClass ex:Genre ;
    sh:property ex:GenreShape-shelf .

ex:GenreShape-shelf sh:path ex:shelvedOn ;
    sh:maxCount 1 .
```

Real shapes files usually write `sh:property [ sh:path … ]` with blank nodes. The Part 4 parser rejects blank nodes, so each property shape gets a name here. The spec allows it: any subject of `sh:path` is a property shape.

```mermaid
flowchart LR
  BS["ex:BookShape<br/>targetClass ex:Book"] -- "sh:property" --> PA["BookShape-author<br/>path writtenBy<br/>minCount 1, class Author"]
  BS -- "sh:property" --> PY["BookShape-year<br/>path publishedIn<br/>minCount 1, maxCount 1, datatype integer"]
  GS["ex:GenreShape<br/>targetClass ex:Genre"] -- "sh:property" --> PS["GenreShape-shelf<br/>path shelvedOn<br/>maxCount 1"]
  BS -. "focus nodes" .-> F1["dune, foundation, the_hobbit,<br/>good_omens, american_gods"]
  GS -. "focus nodes" .-> F2["fantasy, science_fiction"]
```

**Code.** Start `shacl.py`. Shapes are triples like any other, so `read_shapes` uses `match` from Part 1. `instances` follows `rdfs:subClassOf`, because the spec counts an instance of a subclass as an instance of the class.

```python
from store import match
from ttl import RDF_TYPE, PREFIXES, Literal, short

SH = "http://www.w3.org/ns/shacl#"
SUBCLASS = "http://www.w3.org/2000/01/rdf-schema#subClassOf"
PREFIXES[SH] = "sh:"                                  # print sh:path, not <...>
CONSTRAINTS = ["minCount", "maxCount", "datatype", "class"]

def values(g, s, p):
    return sorted(g.spo.get(s, {}).get(p, ()), key=str)

def read_shapes(sg):
    """Node shapes, their targets, and their property shapes, from the shapes graph."""
    shapes = []
    for node, _, _ in sorted(match(sg, p=RDF_TYPE, o=SH + "NodeShape")):
        props = []
        for ps in values(sg, node, SH + "property"):
            rules = {}
            for c in CONSTRAINTS:
                for v in values(sg, ps, SH + c):
                    rules[c] = int(v.value) if c.endswith("Count") else v
            props.append({"id": ps, "path": values(sg, ps, SH + "path")[0], "rules": rules})
        shapes.append({"id": node, "targets": values(sg, node, SH + "targetClass"),
                       "props": props})
    return shapes

def subclasses(dg, cls):
    """cls plus every class below it via rdfs:subClassOf in the data graph."""
    found, todo = {cls}, [cls]
    while todo:
        for sub, _, _ in match(dg, p=SUBCLASS, o=todo.pop()):
            if sub not in found:
                found.add(sub)
                todo.append(sub)
    return found

def instances(dg, cls):
    return {s for c in subclasses(dg, cls) for s, _, _ in match(dg, p=RDF_TYPE, o=c)}
```

`step1.py` prints what it read:

```python
from common import load
from shacl import read_shapes
from ttl import short

sg = load("shapes.ttl")
print(f"shapes graph: {len(sg)} triples")
for shape in read_shapes(sg):
    print(short(shape["id"]), "targets", ", ".join(short(t) for t in shape["targets"]))
    for ps in shape["props"]:
        rules = ", ".join(f"{k} {v if isinstance(v, int) else short(v)}"
                          for k, v in ps["rules"].items())
        print(f"  {short(ps['id']):22}path {short(ps['path']):16}{rules}")
```

**Output:**

```text
shapes graph: 16 triples
ex:BookShape targets ex:Book
  ex:BookShape-author   path ex:writtenBy    minCount 1, class ex:Author
  ex:BookShape-year     path ex:publishedIn  minCount 1, maxCount 1, datatype xsd:integer
ex:GenreShape targets ex:Genre
  ex:GenreShape-shelf   path ex:shelvedOn    maxCount 1
```

**Notice:** 16 triples become two shapes and three checks. The validator never looks at the data while it reads them.

## 2. Check the bookshop: zero results

**Code.** Add `check` and `validate` to `shacl.py`. `check` runs the four constraints on one focus node. Every result keeps the fields a W3C result needs.

```python
def check(dg, focus, ps):
    """Yield (constraint, value or None, message) for each failure on one focus node."""
    vals, rules = values(dg, focus, ps["path"]), ps["rules"]
    if "minCount" in rules and len(vals) < rules["minCount"]:
        yield "minCount", None, f"{len(vals)} values, at least {rules['minCount']} needed"
    if "maxCount" in rules and len(vals) > rules["maxCount"]:
        yield "maxCount", None, f"{len(vals)} values, at most {rules['maxCount']} allowed"
    for v in vals:
        dt = rules.get("datatype")
        if dt and not (isinstance(v, Literal) and v.datatype == dt):
            yield "datatype", v, f"value is not {short(dt)}"
        cls = rules.get("class")
        if cls and (isinstance(v, Literal) or v not in instances(dg, cls)):
            yield "class", v, f"value is not an instance of {short(cls)}"

def validate(dg, sg, log=print):
    """Closed world: only the triples in dg count. Returns a list of results."""
    results = []
    for shape in read_shapes(sg):
        focus = sorted({n for t in shape["targets"] for n in instances(dg, t)}, key=str)
        log(f"{short(shape['id'])}: {len(focus)} focus nodes")
        for node in focus:
            for ps in shape["props"]:
                for c, v, msg in check(dg, node, ps):
                    results.append({"focusNode": node, "resultPath": ps["path"], "value": v,
                                    "sourceShape": ps["id"], "constraint": c, "message": msg})
    return sorted(results, key=lambda r: (str(r["focusNode"]), str(r["resultPath"]), r["constraint"]))
```

`step2.py`:

```python
from common import load
from shacl import validate

dg = load("shop.ttl")
sg = load("shapes.ttl")
results = validate(dg, sg)
print(f"results: {len(results)}")
```

**Output:**

```text
ex:BookShape: 5 focus nodes
ex:GenreShape: 2 focus nodes
results: 0
```

**Notice:** seven focus nodes and no results. Every book in `shop.ttl` has an author and one integer year, and each genre has one shelf.

## 3. Check new arrivals: a full report

**Input.** `arrivals.ttl` adds two books, plus `shelves.ttl` from Part 6, which puts `fantasy` on a second shelf:

```turtle
@prefix ex: <http://example.org/shop/> .

ex:small_gods a ex:Book ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn "1992" .
ex:mort a ex:Book ;
    ex:writtenBy ex:discworld ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn 1987, 1988 .
```

**Code.** Add `report` to `shacl.py`. It prints the results as Turtle, with the property names from the spec.

```python
def report(results):
    """Print the results as a W3C-style sh:ValidationReport in Turtle."""
    print("[ a sh:ValidationReport ;")
    print(f"  sh:conforms {'false' if results else 'true'}" + (" ;" if results else " ] ."))
    for i, r in enumerate(results):
        lines = ["a sh:ValidationResult",
                 f"sh:focusNode {short(r['focusNode'])}",
                 f"sh:resultPath {short(r['resultPath'])}"]
        if r["value"] is not None:
            lines.append(f"sh:value {short(r['value'])}")
        lines += ["sh:resultSeverity sh:Violation",
                  f"sh:sourceConstraintComponent sh:{r['constraint'][0].upper()}"
                  f"{r['constraint'][1:]}ConstraintComponent",
                  f"sh:sourceShape {short(r['sourceShape'])}",
                  f'sh:resultMessage "{r["message"]}"']
        head = "  sh:result [ " if i == 0 else "            [ "
        print(head + (" ;\n" + " " * 14).join(lines))
        print("            ]" + (" ," if i < len(results) - 1 else " ] ."))
```

`step3.py`:

```python
from common import load
from shacl import validate, report

dg = load("shop.ttl", "arrivals.ttl", "shelves.ttl")
sg = load("shapes.ttl")
report(validate(dg, sg))
```

**Output** (the first and last results are shown under "What you will build"):

```text
[ a sh:ValidationReport ;
  sh:conforms false ;
  sh:result …   (ex:fantasy, as above)
            [ a sh:ValidationResult ;
              sh:focusNode ex:mort ;
              sh:resultPath ex:publishedIn ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:MaxCountConstraintComponent ;
              sh:sourceShape ex:BookShape-year ;
              sh:resultMessage "2 values, at most 1 allowed"
            ] ,
            [ a sh:ValidationResult ;
              sh:focusNode ex:mort ;
              sh:resultPath ex:writtenBy ;
              sh:value ex:discworld ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:ClassConstraintComponent ;
              sh:sourceShape ex:BookShape-author ;
              sh:resultMessage "value is not an instance of ex:Author"
            ] ,
            [ a sh:ValidationResult ;
              sh:focusNode ex:small_gods ;
              sh:resultPath ex:publishedIn ;
              sh:value "1992"^^xsd:string ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:DatatypeConstraintComponent ;
              sh:sourceShape ex:BookShape-year ;
              sh:resultMessage "value is not xsd:integer"
            ] ,
            …   (ex:small_gods minCount, as above)
```

```mermaid
flowchart LR
  SG[ex:small_gods] -- "writtenBy: 0 values" --> R1["minCount 1: violation"]
  SG -- "publishedIn: 1992 as a string" --> R2["datatype xsd:integer: violation"]
  M[ex:mort] -- "writtenBy: ex:discworld, no type" --> R3["class ex:Author: violation"]
  M -- "publishedIn: 1987, 1988" --> R4["maxCount 1: violation"]
  FA[ex:fantasy] -- "shelvedOn: shelf_b, shelf_c" --> R5["maxCount 1: violation"]
```

**Notice:** the `sh:class` and `sh:datatype` results carry `sh:value`, the bad value itself. Count results have none, because no single value is wrong. pySHACL 0.40.2 (`pip install pyshacl`) returns the same five results on the same files.

## 4. Same data, OWL first: SHACL still says no

**Code.** `step4.py` runs the five OWL rules from Part 6 on the same store, then validates again:

```python
import contextlib, io
from common import load, edges
from owl import closure, conflicts, SAME
from shacl import validate
from ttl import short

kb = load("shop.ttl", "arrivals.ttl", "shelves.ttl")
sg = load("shapes.ttl")
before = validate(kb, sg, log=lambda _: None)
with contextlib.redirect_stdout(io.StringIO()):
    derived = closure(kb)                             # Part 6: all five OWL rules
print(f"OWL   derived {derived} facts, conflicts: {conflicts(kb) or 'none'}")
edges(kb, p=SAME)
after = validate(kb, sg, log=lambda _: None)
print(f"SHACL before OWL: {len(before)} results, after OWL: {len(after)} results")
for r in after:
    print(f"  {short(r['focusNode']):15}{r['constraint']:10}{r['message']}")
```

**Output:**

```text
OWL   derived 4 facts, conflicts: none
  ex:shelf_b owl:sameAs ex:shelf_c
  ex:shelf_c owl:sameAs ex:shelf_b
SHACL before OWL: 5 results, after OWL: 5 results
  ex:fantasy     maxCount  2 values, at most 1 allowed
  ex:mort        maxCount  2 values, at most 1 allowed
  ex:mort        class     value is not an instance of ex:Author
  ex:small_gods  datatype  value is not xsd:integer
  ex:small_gods  minCount  0 values, at least 1 needed
```

```mermaid
flowchart LR
  IN["fantasy shelvedOn shelf_b, shelf_c<br/>small_gods has no writtenBy"] --> O["OWL rules, open world"]
  IN --> S["SHACL shapes, closed world"]
  O -- "prp-fp" --> OA["shelf_b sameAs shelf_c<br/>no author = unknown<br/>conflicts: none"]
  S -- "maxCount, minCount" --> SA["2 of the 5 results<br/>sh:conforms false"]
```

**Notice:** OWL finds nothing wrong. It merges the shelves and treats the missing author as unknown. SHACL counts two different IRIs on `shelvedOn` and zero authors, so it reports both, even after the merge.

## Common mistake: a target that matches nothing

A plural slips into `typo_shapes.ttl`: `sh:targetClass ex:Books ;`. `mistake.py` checks the same arrivals:

```python
from common import load
from shacl import validate, report

dg = load("shop.ttl", "arrivals.ttl")
sg = load("typo_shapes.ttl")                  # targetClass ex:Books, not ex:Book
report(validate(dg, sg))
```

**Output:**

```text
ex:BookShape: 0 focus nodes
ex:GenreShape: 2 focus nodes
[ a sh:ValidationReport ;
  sh:conforms true ] .
```

**Fix:** treat 0 focus nodes as a failure in your own pipeline. The data is not clean. No node has type `ex:Books`, so `BookShape` checked nothing, and `sh:conforms true` is still correct by the spec. pySHACL also returns `True` here.

## Recap

- A shape is triples too: a target picks the focus nodes, and each property shape checks the values on one path.
- The report lists one result per broken rule, with `sh:focusNode`, `sh:resultPath` and, for value checks, `sh:value`.
- OWL adds facts and assumes an open world. SHACL only checks the triples it is given, so a missing author is an error.

**Try it:** add `ex:discworld a ex:Author .` to `arrivals.ttl`. Predict how many results `step3.py` prints, then run it.

## Check yourself

1. `ex:mort` has two years, both integers. Why is there one `maxCount` result and no `datatype` result?
2. After step 4, `shelf_b sameAs shelf_c` is stored. Why does `maxCount` still fail for `fantasy`?
3. `ex:discworld a ex:Novelist` and `ex:Novelist rdfs:subClassOf ex:Author` are added to the data. Does the `sh:class` result go away?

<details><summary>See answers</summary>

1. `datatype` checks each value on its own, and 1987 and 1988 are both integers. `maxCount` counts the values, and two is one too many.
2. SHACL counts distinct terms in the data graph. It does not read `owl:sameAs`, so it still sees two IRIs.
3. Yes. `instances` walks `rdfs:subClassOf` in the data graph, so `discworld` counts as an `Author`. The report drops to 4 results.

</details>

**Read more:** pySHACL can run RDFS inference before it validates (`inference='rdfs'`). With `ex:writtenBy rdfs:range ex:Author` loaded, it makes `discworld` an `Author` and the report drops to 4 results, so decide whether you validate raw data or inferred data. SHACL 1.2 (Core, Rules and more) is still a W3C Working Draft in 2026 ([Data Shapes WG](https://www.w3.org/groups/wg/data-shapes/activity/2026/)). Part 8 attaches a source and a confidence to each statement.

*Next up — Part 8: Statements About Statements: RDF 1.2.*
