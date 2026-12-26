---
title: 'Statements About Statements: RDF 1.2'
description: 'Attach a source and a confidence score to bookshop facts with RDF 1.2 triple terms and reifiers, parse the Turtle annotation syntax (~ and {| |}) in standard-library Python, and answer "who says X?" and "which facts have confidence above 0.8?". The real output also shows the same claims in classic RDF reification: 66 triples instead of 48.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, rdf, rdf-1-2, provenance]
lang: en
translationKey: ontology-08-statements-about-statements
series: ontology-engineers
part: 8
draft: true
---

Part 7 checked whether a fact has the right shape. It could not say where the fact came from. Here you attach a source and a confidence score to single triples with RDF 1.2, then query them. You need `store.py`, `ttl.py`, `common.py`, `bgp.py` and `shop.ttl` from Parts 1, 4, 5 and 6.

## What you will build

A `claims.ttl` file in RDF 1.2 Turtle, a parser that reads it, and two queries over the result:

```text
Who says good_omens writtenBy neil_gaiman?
?claim  ?source            ?conf
ex:c2   ex:publisher_feed  0.98
ex:c3   ex:wiki_import     0.9
(2 rows)

Facts with confidence above 0.8:
?fact                                                     ?source            ?conf
<<( ex:dune ex:publishedIn "1965"^^xsd:integer )>>        ex:publisher_feed  0.99
<<( ex:good_omens ex:writtenBy ex:neil_gaiman )>>         ex:publisher_feed  0.98
<<( ex:good_omens ex:writtenBy ex:neil_gaiman )>>         ex:wiki_import     0.9
<<( ex:the_hobbit ex:publishedIn "1937"^^xsd:integer )>>  ex:wiki_import     0.85
(4 rows)
```

The Good Omens credit has two sources, and each gives its own confidence.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Triple term** | A whole triple used as a value, written `<<( s p o )>>`. It can only be the object of a triple. |
| **Reifier** | A node that stands for one claim about a triple, e.g. `ex:c3`. Source and confidence hang off it. |
| **Reifying triple** | `reifier rdf:reifies <<( s p o )>>`: the link from the claim to the triple term. |
| **Asserted** | The triple itself is in the graph. A triple term alone does not assert anything. |
| **Annotation** | Turtle shorthand `s p o ~ name {| … |}`: assert the triple and describe it in one line. |

These definitions come from §1.5 of [RDF 1.2 Concepts](https://www.w3.org/TR/rdf12-concepts/), a W3C Candidate Recommendation Draft dated 16 November 2026. The syntax comes from [RDF 1.2 Turtle](https://www.w3.org/TR/rdf12-turtle/), still a W3C Working Draft (18 December 2026). Both were checked on 26 December 2026.

## 1. A triple term is just another value in the store

**Input.** A reader review claims Dune came out in 1966. The shop says 1965. You want to keep the claim without making it a fact.

**Code.** Add a term type to `ttl.py` and print it in `short` and `nt_term`. `store.py` does not change: a named tuple is hashable, so it fits the indexes like any IRI.

```python
TripleTerm = namedtuple("TripleTerm", "s p o")         # RDF 1.2: a triple used as a term
RDF_REIFIES = RDF_TYPE[:-4] + "reifies"

def nt_term(term):
    if isinstance(term, TripleTerm):
        return "<<( " + " ".join(map(nt_term, term)) + " )>>"
    …                                                   # Part 4 code unchanged

def short(term):
    """Put the prefixes back, only for printing."""
    if isinstance(term, TripleTerm):
        return "<<( " + " ".join(map(short, term)) + " )>>"
    …                                                   # Part 4 code unchanged
```

`step1.py`:

```python
from common import load
from store import match
from ttl import TripleTerm, RDF_REIFIES, Literal, XSD, short

EX = "http://example.org/shop/"
kb = load("shop.ttl")
claim = TripleTerm(EX + "dune", EX + "publishedIn", Literal("1966", XSD + "integer"))
kb.add(EX + "c6", RDF_REIFIES, claim)             # c6 is about the triple, not dune
kb.add(EX + "c6", EX + "source", EX + "reader_review")

print(f"store: {len(kb)} triples")
print("c6 reifies", short(claim))
print("dune publishedIn:", [short(o) for _, _, o in match(kb, s=EX + "dune", p=EX + "publishedIn")])
print("pointing at the claim:", [short(s) for s, _, _ in match(kb, o=claim)])
print("claim == same claim:", claim == TripleTerm(EX + "dune", EX + "publishedIn",
                                                    Literal("1966", XSD + "integer")))
```

**Output:**

```text
store: 32 triples
c6 reifies <<( ex:dune ex:publishedIn "1966"^^xsd:integer )>>
dune publishedIn: ['"1965"^^xsd:integer']
pointing at the claim: ['ex:c6']
claim == same claim: True
```

**Notice:** the store holds a claim about 1966, but `dune publishedIn` still returns only 1965. The 1966 triple exists as a value, not as a fact.

## 2. Read the annotation syntax from Turtle

**Input.** `claims.ttl`. Four lines use `~ name {| … |}`, so each one asserts the triple and describes it. The last line uses `<< … >>`, which describes the triple without asserting it.

```turtle
@prefix ex: <http://example.org/shop/> .

# asserted AND described: the annotation syntax
ex:dune ex:publishedIn 1965 ~ ex:c1 {| ex:source ex:publisher_feed ; ex:confidence 0.99 |} .
ex:good_omens ex:writtenBy ex:neil_gaiman
    ~ ex:c2 {| ex:source ex:publisher_feed ; ex:confidence 0.98 |}
    ~ ex:c3 {| ex:source ex:wiki_import ; ex:confidence 0.9 |} .
ex:the_hobbit ex:publishedIn 1937 ~ ex:c4 {| ex:source ex:wiki_import ; ex:confidence 0.85 |} .
ex:american_gods ex:hasGenre ex:fantasy
    ~ ex:c5 {| ex:source ex:reader_review ; ex:confidence 0.6 |} .

# described only, NOT asserted: a reified triple
<< ex:dune ex:publishedIn 1966 ~ ex:c6 >> ex:source ex:reader_review ; ex:confidence 0.4 .
```

```mermaid
flowchart LR
  GO[ex:good_omens] -- "writtenBy (asserted)" --> NG[ex:neil_gaiman]
  C2[ex:c2] -- "rdf:reifies" --> TT["triple term<br/>good_omens writtenBy neil_gaiman"]
  C3[ex:c3] -- "rdf:reifies" --> TT
  C2 -- "source" --> PF[ex:publisher_feed]
  C2 -- "confidence" --> V1["0.98"]
  C3 -- "source" --> WI[ex:wiki_import]
  C3 -- "confidence" --> V2["0.9"]
```

**Code.** Add four token kinds to `ttl.py` and allow decimals for the confidences:

```python
  | (?P<open>   <<\(? )
  | (?P<close>  \)?>> )
  | (?P<tilde>  ~ )
  | (?P<annot>  \{\| | \|\} )
  …
  | (?P<double> [+-]?[0-9]*\.?[0-9]+[eE][+-]?[0-9]+ )
  | (?P<decimal>[+-]?[0-9]*\.[0-9]+ )
```

`term` now returns `Literal(value, XSD + kind)` for both `integer` and `decimal`. The statement loop of `parse_turtle` becomes small functions. They follow grammar rules [28]–[36] of the Turtle draft. One limit: every reifier needs a name, because the subset still has no blank nodes.

```python
    def closing(value):
        tok = take("close", wanted=f"'{value}'")
        if tok[1] != value:
            fail(tok, f"'{value}'")

    def inner():                                       # s p o inside << >> or <<( )>>
        s = iri(take("pname", "iri", wanted="a subject"))
        verb = take("pname", "iri", "a", wanted="a predicate or 'a'")
        return TripleTerm(s, RDF_TYPE if verb[0] == "a" else iri(verb), obj())

    def obj():                                         # IRI, literal or <<( s p o )>>
        tok = take("pname", "iri", "string", "integer", "decimal", "open", wanted="an object")
        if tok[0] != "open":
            return term(tok)
        if tok[1] != "<<(":
            fail(tok, "'<<(' (<< >> as an object is outside the subset)")
        t = inner()
        closing(")>>")
        return t

    def subj():                                        # IRI or << s p o ~ name >>
        tok = take("pname", "iri", "open", wanted="a subject")
        if tok[0] != "open":
            return iri(tok)
        if tok[1] != "<<":
            fail(tok, "'<<'")
        t = inner()
        take("tilde", wanted="'~ name' (this subset needs a named reifier)")
        r = iri(take("pname", "iri", wanted="a reifier name"))
        closing(">>")
        triples.append((r, RDF_REIFIES, t))            # reified only: t is NOT asserted
        return r

    def annotations(s, p, o):                          # ~ name {| ... |}, any number
        nonlocal pos
        while toks[pos][0] == "tilde":
            pos += 1
            r = iri(take("pname", "iri", wanted="a reifier name after '~'"))
            triples.append((r, RDF_REIFIES, TripleTerm(s, p, o)))
            if toks[pos][1] == "{|":
                pos += 1
                po_list(r)                             # the block describes the reifier
                if take("annot", wanted="'|}'")[1] != "|}":
                    fail(toks[pos - 1], "'|}'")
        if toks[pos][1] == "{|":
            fail(toks[pos], "'~ name' before '{|' (blank reifiers are outside the subset)")

    def po_list(subject):                              # verb objectList (';' ...)*
        nonlocal pos
        while True:
            verb = take("pname", "iri", "a", wanted="a predicate or 'a'")
            predicate = RDF_TYPE if verb[0] == "a" else iri(verb)
            while True:
                o = obj()
                triples.append((subject, predicate, o))
                annotations(subject, predicate, o)
                if toks[pos][1] != ",":
                    break
                pos += 1
            if toks[pos][1] != ";":
                break
            while toks[pos][1] == ";":                 # ';' may repeat or trail
                pos += 1
            if toks[pos][1] in (".", "|}"):
                break
```

After the `@prefix` branch, the main loop now calls `po_list(subj())`. `step2.py`:

```python
from store import TripleStore
from common import edges
from ttl import load_turtle, RDF_REIFIES

EX = "http://example.org/shop/"
kb = TripleStore()
load_turtle(kb, "shop.ttl")
load_turtle(kb, "claims.ttl")
print(f"reifying triples: {edges(kb, p=RDF_REIFIES)}")
print(f"about ex:c3: {edges(kb, s=EX + 'c3')}")
```

**Output:**

```text
shop.ttl: 30 added, 0 duplicate(s) skipped
claims.ttl: 18 added, 4 duplicate(s) skipped
  ex:c1 rdf:reifies <<( ex:dune ex:publishedIn "1965"^^xsd:integer )>>
  ex:c2 rdf:reifies <<( ex:good_omens ex:writtenBy ex:neil_gaiman )>>
  ex:c3 rdf:reifies <<( ex:good_omens ex:writtenBy ex:neil_gaiman )>>
  ex:c4 rdf:reifies <<( ex:the_hobbit ex:publishedIn "1937"^^xsd:integer )>>
  ex:c5 rdf:reifies <<( ex:american_gods ex:hasGenre ex:fantasy )>>
  ex:c6 rdf:reifies <<( ex:dune ex:publishedIn "1966"^^xsd:integer )>>
reifying triples: 6
  ex:c3 ex:confidence "0.9"^^xsd:decimal
  ex:c3 ex:source ex:wiki_import
  ex:c3 rdf:reifies <<( ex:good_omens ex:writtenBy ex:neil_gaiman )>>
about ex:c3: 3
```

**Notice:** the 4 skipped triples are the four annotated facts, already in `shop.ttl`. `claims.ttl` alone holds 22 triples. That is 4 asserted, 6 reifying and 12 about reifiers. pyoxigraph 0.5.14 (`pip install pyoxigraph`) reads the same file into the same 22 triples.

## 3. Ask who says X, and which facts pass 0.8

**Code.** Part 5's `expand` needs one more case, so a pattern can hold a triple term with prefixed names:

```python
    if isinstance(term, TripleTerm):                  # Part 8: expand inside <<( )>>
        return TripleTerm(*map(expand, term))
```

`step3.py`:

```python
from common import load
from bgp import solve, table
from ttl import TripleTerm

kb = load("shop.ttl", "claims.ttl")

X = TripleTerm("ex:good_omens", "ex:writtenBy", "ex:neil_gaiman")
print("Who says good_omens writtenBy neil_gaiman?")
table(solve(kb, [("?claim", "rdf:reifies", X),
                 ("?claim", "ex:source", "?source"),
                 ("?claim", "ex:confidence", "?conf")]), ["?claim", "?source", "?conf"])

print("\nFacts with confidence above 0.8:")
rows = solve(kb, [("?claim", "rdf:reifies", "?fact"),
                  ("?claim", "ex:source", "?source"),
                  ("?claim", "ex:confidence", "?conf")])
rows = [r for r in rows if float(r["?conf"].value) > 0.8]      # FILTER(?conf > 0.8)
table(rows, ["?fact", "?source", "?conf"])
```

**Output:** the two tables under "What you will build".

**Notice:** `c5` (0.6) and `c6` (0.4) drop out. In SPARQL 1.2, also a Working Draft, the same questions read like this, and pyoxigraph returns the same 2 and 4 rows:

```sparql
SELECT ?claim ?source ?conf WHERE {
  << ex:good_omens ex:writtenBy ex:neil_gaiman ~ ?claim >> ex:source ?source ;
                                                          ex:confidence ?conf .
}

SELECT ?s ?p ?o ?source ?conf WHERE {
  ?claim rdf:reifies <<( ?s ?p ?o )>> ; ex:source ?source ; ex:confidence ?conf .
  FILTER(?conf > 0.8)
}
```

## 4. The same claims in classic reification

**Input.** The same 48 triples. RDF 1.1 had no triple terms, so a claim was an `rdf:Statement` plus three triples for its parts. RDF 1.2 Schema §7.2 keeps this vocabulary as "old-style" reification.

**Code.** `classic.py` rewrites each reifying triple as four triples:

```python
from store import TripleStore, match
from ttl import RDF_TYPE, RDF_REIFIES

RDF = RDF_TYPE[:-4]

def to_classic(kb):
    """RDF 1.1 style: each reifier becomes an rdf:Statement with three part triples."""
    out = TripleStore()
    for s, p, o in match(kb):
        if p == RDF_REIFIES:
            out.add(s, RDF_TYPE, RDF + "Statement")
            out.add(s, RDF + "subject", o.s)
            out.add(s, RDF + "predicate", o.p)
            out.add(s, RDF + "object", o.o)
        else:
            out.add(s, p, o)
    return out
```

`step4.py`:

```python
from common import load, edges
from bgp import solve, table
from classic import to_classic

kb = load("shop.ttl", "claims.ttl")
old = to_classic(kb)
print(f"RDF 1.2 store: {len(kb)} triples, classic store: {len(old)} triples")
print(f"ex:c3 in classic form: {edges(old, s='http://example.org/shop/c3')} triples")

WHO = [("?claim", "rdf:subject", "ex:good_omens"),     # three patterns
       ("?claim", "rdf:predicate", "ex:writtenBy"),    # just to name
       ("?claim", "rdf:object", "ex:neil_gaiman"),     # the triple
       ("?claim", "ex:source", "?source")]
table(solve(old, WHO), ["?claim", "?source"])
```

**Output:**

```text
RDF 1.2 store: 48 triples, classic store: 66 triples
  ex:c3 ex:confidence "0.9"^^xsd:decimal
  ex:c3 ex:source ex:wiki_import
  ex:c3 rdf:object ex:neil_gaiman
  ex:c3 rdf:predicate ex:writtenBy
  ex:c3 rdf:subject ex:good_omens
  ex:c3 rdf:type rdf:Statement
ex:c3 in classic form: 6 triples
?claim  ?source
ex:c2   ex:publisher_feed
ex:c3   ex:wiki_import
(2 rows)
```

```mermaid
flowchart LR
  subgraph R12["RDF 1.2: 1 triple names the claim"]
    A3[ex:c3] -- "rdf:reifies" --> AT["triple term<br/>good_omens writtenBy neil_gaiman"]
  end
  subgraph R11["Classic: 4 triples name the claim"]
    B3[ex:c3] -- "rdf:type" --> BS[rdf:Statement]
    B3 -- "rdf:subject" --> BSU[ex:good_omens]
    B3 -- "rdf:predicate" --> BP[ex:writtenBy]
    B3 -- "rdf:object" --> BO[ex:neil_gaiman]
  end
```

**Notice:** same answer, 18 more triples (3 per claim), and three patterns just to name the triple. In RDF 1.2, `c2` and `c3` point at one shared triple term, so a single lookup finds both.

## Common mistake: reading `<< … >>` as a fact

Someone collects publication years from every claim. `mistake.py`:

```python
from common import load
from store import match
from ttl import RDF_REIFIES, short

EX = "http://example.org/shop/"
kb = load("shop.ttl", "claims.ttl")
years = sorted((short(t.s), t.o.value) for _, _, t in match(kb, p=RDF_REIFIES)
               if t.p == EX + "publishedIn")          # every claim treated as a fact
print("years from claims:", years)
```

**Output:**

```text
years from claims: [('ex:dune', '1965'), ('ex:dune', '1966'), ('ex:the_hobbit', '1937')]
```

**Fix:** keep a claim only if its triple is also in the graph, i.e. add `and t.o in kb.spo.get(t.s, {}).get(t.p, ())` to the filter. The output becomes `asserted years: [('ex:dune', '1965'), ('ex:the_hobbit', '1937')]`.

## Recap

- A triple term `<<( s p o )>>` is a value. A reifier points at it with `rdf:reifies` and carries the source and the confidence.
- `~ name {| … |}` asserts and describes. `<< … ~ name >>` only describes, and the triple stays out of the facts.
- Classic reification gives the same answers with 3 more triples per claim and three join patterns.

**Try it:** add `~ ex:c7 {| ex:source ex:reader_review ; ex:confidence 0.81 |}` before the `.` on the `the_hobbit` line. Predict both tables of `step3.py`, then run it.

## Check yourself

1. Why does loading `claims.ttl` after `shop.ttl` add 18 triples and skip 4?
2. You delete `ex:dune ex:publishedIn 1965` from the store. Does `c1` still say anything?
3. Why put the confidence on `ex:c2` and not on the triple term itself?

<details><summary>See answers</summary>

1. The annotation syntax asserts its triple. The four annotated facts were already in `shop.ttl`, and the store keeps one copy.
2. Yes. `c1 rdf:reifies <<( … )>>` does not depend on the triple being asserted, so `c1` now looks like `c6`.
3. A triple term can only be an object. And `c2` and `c3` reify the same triple with different confidences, so the scores need separate nodes.

</details>

**Read more:** named graphs give one source per graph instead of one per triple. Blank reifiers (a bare `~`) and the `VERSION "1.2"` directive are outside this parser's subset. Part 9 moves the bookshop to rdflib.

*Next up — Part 9: rdflib and Real SPARQL.*
