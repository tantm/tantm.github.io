---
title: 'Graph Pattern Queries, SPARQL-Style'
description: 'Write a basic graph pattern matcher in about 60 lines of standard-library Python on top of the Part 1 store: variables, joins on shared variables, index lookups. It prints the matching SPARQL text and a result table for a 1-hop and a 2-hop query over the bookshop.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, sparql, rdf, query]
lang: en
translationKey: ontology-05-graph-pattern-queries
series: ontology-engineers
part: 5
draft: true
---

Part 1 ended with a question `match` could not answer: which books sit on `shelf_b`? The answer is two edges away. Here you write a query engine that chains triple patterns through shared variables, the core of SPARQL. You need `store.py`, `ttl.py` and `shop.ttl` from Parts 1 and 4.

## What you will build

A `bgp.py` module that runs a list of patterns and prints the same query as real SPARQL:

```text
PREFIX ex: <http://example.org/shop/>
SELECT ?book ?author ?genre
WHERE {
  ?genre ex:shelvedOn ex:shelf_b .
  ?book ex:hasGenre ?genre .
  ?book ex:writtenBy ?author .
}

?book             ?author             ?genre
ex:american_gods  ex:neil_gaiman      ex:fantasy
ex:good_omens     ex:neil_gaiman      ex:fantasy
ex:good_omens     ex:terry_pratchett  ex:fantasy
ex:the_hobbit     ex:jrr_tolkien      ex:fantasy
(4 rows)
rows after each pattern: [1, 3, 4]
```

The printed SPARQL is not decoration. Pasted into rdflib 7.6, it returns the same rows.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Triple pattern** | A triple where any slot may be a variable, e.g. `?book ex:writtenBy ?author`. |
| **Variable** | A name starting with `?`. It stands for "any node", and the engine fills it in. |
| **Solution** | One way to fill the variables so that every pattern matches a stored fact, e.g. `{?book: dune, ?author: frank_herbert}`. |
| **Basic graph pattern (BGP)** | A list of triple patterns that must all match at once. It is the `WHERE { … }` block of a SPARQL query. |
| **Join** | Two patterns that share a variable must agree on its value. That is how a query walks from one edge to the next. |

## 1. One pattern becomes a table

**Input.** The 30 facts in `shop.ttl` and one pattern with two variables: `?book ex:writtenBy ?author`.

**Code.** Save as `bgp.py`. `solve` keeps a list of partial solutions. For each pattern it fills in the variables already bound, asks `match` from Part 1, and extends every solution with what comes back. `match` picks `spo`, `pos` or `osp` from the slots that are filled in, so no pattern scans all 30 facts unless it has to.

```python
from store import match
from ttl import RDF_TYPE, XSD, Literal, short

NS = {"ex": "http://example.org/shop/", "rdf": RDF_TYPE[:-4], "xsd": XSD}

def is_var(term):
    return isinstance(term, str) and term.startswith("?")

def expand(term):
    """'ex:dune' -> full IRI, 'a' -> rdf:type, ints -> xsd:integer. Variables stay."""
    if is_var(term) or isinstance(term, Literal):
        return term
    if isinstance(term, int):
        return Literal(str(term), XSD + "integer")
    if term == "a":
        return RDF_TYPE
    pfx, local = term.split(":", 1)
    return NS[pfx] + local

def solve(kb, patterns, trace=None):
    """Basic graph pattern: every pattern must match, shared variables must agree."""
    rows = [{}]                                       # one empty solution to start
    for pattern in patterns:
        pattern = tuple(expand(t) for t in pattern)
        new_rows = []
        for row in rows:
            s, p, o = (row.get(t, t) if is_var(t) else t for t in pattern)
            bound = [None if is_var(t) else t for t in (s, p, o)]
            for triple in match(kb, *bound):          # the store picks spo/pos/osp
                ext = dict(row)
                for slot, value in zip((s, p, o), triple):
                    if is_var(slot):
                        if ext.setdefault(slot, value) != value:
                            break                     # ?x used twice, two values
                else:
                    new_rows.append(ext)
        rows = new_rows
        if trace is not None:
            trace.append(len(rows))
    return rows

def cell(term):
    return term.value if isinstance(term, Literal) else short(term)

def table(rows, variables):
    """Print solutions as a fixed-width table, sorted so the output is stable."""
    lines = sorted([cell(r[v]) for v in variables] for r in rows)
    widths = [max([len(v)] + [len(l[i]) for l in lines]) for i, v in enumerate(variables)]
    for l in [variables] + lines:
        print("  ".join(c.ljust(w) for c, w in zip(l, widths)).rstrip())
    print(f"({len(lines)} row{'s' if len(lines) != 1 else ''})")

def to_sparql(patterns, variables):
    """The same query as real SPARQL text."""
    body = "\n".join(f"  {' '.join(map(str, pat))} ." for pat in patterns)
    head = f"PREFIX ex: <{NS['ex']}>\n"
    return f"{head}SELECT {' '.join(variables)}\nWHERE {{\n{body}\n}}"
```

`step1.py`:

```python
import contextlib, io
from store import TripleStore
from ttl import load_turtle
from bgp import solve, table, to_sparql

kb = TripleStore()
with contextlib.redirect_stdout(io.StringIO()):
    load_turtle(kb, "shop.ttl")

query = [("?book", "ex:writtenBy", "?author")]
print(to_sparql(query, ["?book", "?author"]))
print()
table(solve(kb, query), ["?book", "?author"])
```

**Output:**

```text
PREFIX ex: <http://example.org/shop/>
SELECT ?book ?author
WHERE {
  ?book ex:writtenBy ?author .
}

?book             ?author
ex:american_gods  ex:neil_gaiman
ex:dune           ex:frank_herbert
ex:foundation     ex:isaac_asimov
ex:good_omens     ex:neil_gaiman
ex:good_omens     ex:terry_pratchett
ex:the_hobbit     ex:jrr_tolkien
(6 rows)
```

**Notice:** `good_omens` appears twice. Each solution is one matching fact, so a book with two authors gives two rows, exactly as in SPARQL.

## 2. One hop: join two patterns on `?book`

**Input.** "Which books did Neil Gaiman write, and when?" The first pattern finds the books. The second reads each book's year. `?book` links them.

**Code.** `step2.py`:

```python
import contextlib, io
from store import TripleStore
from ttl import load_turtle
from bgp import solve, table, to_sparql

kb = TripleStore()
with contextlib.redirect_stdout(io.StringIO()):
    load_turtle(kb, "shop.ttl")

query = [("?book", "ex:writtenBy", "ex:neil_gaiman"),     # 1 hop out from the author
         ("?book", "ex:publishedIn", "?year")]            # ?book joins the two
print(to_sparql(query, ["?book", "?year"]))
print()
trace = []
table(solve(kb, query, trace), ["?book", "?year"])
print("rows after each pattern:", trace)
```

**Output:**

```text
PREFIX ex: <http://example.org/shop/>
SELECT ?book ?year
WHERE {
  ?book ex:writtenBy ex:neil_gaiman .
  ?book ex:publishedIn ?year .
}

?book             ?year
ex:american_gods  2001
ex:good_omens     1990
(2 rows)
rows after each pattern: [2, 2]
```

**Notice:** the second pattern never runs with `?book` open. By then `?book` is `good_omens` or `american_gods`, so `match` gets a subject and reads `spo` directly. The years are `xsd:integer` literals from Part 4, printed by value.

## 3. Two hops: from `shelf_b` back to books and authors

**Input.** The question from Part 1: which books sit on `shelf_b`? Shelves hold genres, genres hold books. Add the author so the table shows something useful.

```mermaid
flowchart LR
  P1["?genre ex:shelvedOn ex:shelf_b<br/>osp index"] -- "1 row: ?genre = fantasy" --> P2["?book ex:hasGenre ex:fantasy<br/>osp index"]
  P2 -- "3 rows: the_hobbit, good_omens, american_gods" --> P3["ex:good_omens ex:writtenBy ?author<br/>spo index, once per book"]
  P3 -- "4 rows: good_omens has 2 authors" --> R["result table"]
```

**Code.** `step3.py` is `step2.py` with a new query:

```python
query = [("?genre", "ex:shelvedOn", "ex:shelf_b"),        # hop 2: genre -> shelf
         ("?book", "ex:hasGenre", "?genre"),              # hop 1: book -> genre
         ("?book", "ex:writtenBy", "?author")]
print(to_sparql(query, ["?book", "?author", "?genre"]))
print()
trace = []
table(solve(kb, query, trace), ["?book", "?author", "?genre"])
print("rows after each pattern:", trace)
```

**Output:** the block under "What you will build", ending in:

```text
rows after each pattern: [1, 3, 4]
```

**Notice:** the row count grows one step at a time: 1 genre, 3 books, 4 book–author pairs. Each pattern starts from a value the previous one bound, so every lookup goes through an index.

## Common mistake: wide patterns first

SPARQL queries often open with type patterns, `?book a ex:Book`, as if declaring variables. In `solve` that is expensive. The patterns run in the order you write them, and two patterns that share no variable produce every combination of their rows. `mistake.py` asks the same question in two orders, on the shop and on the shop plus 2,000 made-up books:

```python
import contextlib, io, time
from store import TripleStore
from ttl import load_turtle
from bgp import solve, expand

def shop(extra_books=0):
    kb = TripleStore()
    with contextlib.redirect_stdout(io.StringIO()):
        load_turtle(kb, "shop.ttl")
    for i in range(extra_books):                     # made-up stock, same shape
        book, genre = f"ex:book_{i}", f"ex:genre_{i % 40}"
        kb.add(expand(book), expand("a"), expand("ex:Book"))
        kb.add(expand(book), expand("ex:hasGenre"), expand(genre))
        kb.add(expand(book), expand("ex:writtenBy"), expand(f"ex:author_{i % 400}"))
        kb.add(expand(genre), expand("a"), expand("ex:Genre"))
    return kb

types_first = [("?book", "a", "ex:Book"),             # BUG: wide patterns first,
               ("?genre", "a", "ex:Genre"),           # and these two share no variable
               ("?book", "ex:hasGenre", "?genre"),
               ("?book", "ex:writtenBy", "ex:neil_gaiman")]
selective_first = [types_first[3], types_first[2], types_first[0], types_first[1]]

for extra in (0, 2000):
    kb = shop(extra)
    print(f"store: {len(kb)} facts")
    for name, query in (("types first", types_first), ("selective first", selective_first)):
        trace, t0 = [], time.perf_counter()
        rows = solve(kb, query, trace)
        ms = (time.perf_counter() - t0) * 1000
        print(f"  {name:16} rows after each pattern {str(trace):24} -> {len(rows)} answers, {ms:7.2f} ms")
```

**Output:**

```text
store: 30 facts
  types first      rows after each pattern [5, 10, 5, 2]            -> 2 answers,    0.07 ms
  selective first  rows after each pattern [2, 2, 2, 2]             -> 2 answers,    0.02 ms
store: 6070 facts
  types first      rows after each pattern [2005, 84210, 2005, 2]   -> 2 answers,  141.19 ms
  selective first  rows after each pattern [2, 2, 2, 2]             -> 2 answers,    0.03 ms
```

```mermaid
flowchart LR
  subgraph BAD["types first, 6070 facts"]
    B1["?book a ex:Book<br/>2005 rows"] --> B2["?genre a ex:Genre<br/>84210 rows"] --> B3["?book ex:hasGenre ?genre<br/>2005 rows"] --> B4["?book ex:writtenBy ex:neil_gaiman<br/>2 rows"]
  end
  subgraph GOOD["selective first, 6070 facts"]
    G1["?book ex:writtenBy ex:neil_gaiman<br/>2 rows"] --> G2["?book ex:hasGenre ?genre<br/>2 rows"] --> G3["?book a ex:Book<br/>2 rows"] --> G4["?genre a ex:Genre<br/>2 rows"]
  end
```

**Fix:** put the pattern with the most constants first, and make each next pattern share a variable with what is already bound. Both orders give the same 2 answers. The wrong one builds 84,210 rows on the way, because 2,005 books times 42 genres is a cross product.

## Recap

- A basic graph pattern is a list of triple patterns. A solution fills every variable so all of them match at once.
- Shared variables do the joining. Each pattern runs with the values bound so far, so the store answers from an index.
- Pattern order decides how many rows exist in the middle. Start narrow and stay connected.

**Try it:** move `("?book", "ex:writtenBy", "?author")` to the front of the step 3 query. Predict the `trace` list before you run it.

## Check yourself

1. Why does the step 3 query return 4 rows, not 3?
2. In step 2, which index does the second pattern read?
3. What does `solve` return for `("?x", "ex:writtenBy", "?x")` on the shop, and why?

<details><summary>See answers</summary>

1. `good_omens` has two authors. The third pattern matches twice for it, so one book gives two solutions.
2. `spo`. By the time the second pattern runs, `?book` is bound, so `match` gets a subject and a predicate.
3. An empty list. `?x` must take the same value in both slots, and no book wrote itself. The `setdefault` check drops every candidate.

</details>

**Read more:** real SPARQL engines reorder patterns with statistics, so the written order matters less there, but the intermediate counts are the same idea. `OPTIONAL`, `FILTER`, `UNION` and property paths like `ex:hasGenre/ex:shelvedOn` build on this join. Part 9 runs them in rdflib, where the SPARQL printed above already returns the same rows. SPARQL 1.2 is still a Working Draft and adds queries over RDF 1.2 triple terms ([what is new in RDF 1.2](https://www.w3.org/TR/rdf12-new/)).

*Next up — Part 6: OWL Constraints: Inverse, Transitive, Functional.*
