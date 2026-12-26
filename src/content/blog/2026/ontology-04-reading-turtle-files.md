---
title: 'Reading Turtle Files'
description: 'Write a parser in about 150 lines of standard-library Python for a clearly stated subset of W3C Turtle: @prefix, prefixed names, the ; and , lists, a, strings and integers. It loads the 30 bookshop facts from shop.ttl, writes them out as N-Triples, and stops with a line and column on anything outside the subset.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, turtle, rdf, parsing]
lang: en
translationKey: ontology-04-reading-turtle-files
series: ontology-engineers
part: 4
draft: true
---

Until now the bookshop lived in a CSV with short names like `dune` and `type`. Real ontologies ship as Turtle files, with full IRIs and typed values. Here you write a parser for a small, stated part of Turtle and load the same 30 facts from it. You need `store.py` and `facts.csv` from Part 1.

## What you will build

A `ttl.py` module that reads `shop.ttl` into the Part 1 store and writes `shop.nt`:

```text
shop.ttl: 30 added, 0 duplicate(s) skipped
same 30 facts as facts.csv: True
published 1965: ['dune']
shop.nt: 30 lines
  <http://example.org/shop/american_gods> <http://example.org/shop/hasGenre> <http://example.org/shop/fantasy> .
  <http://example.org/shop/american_gods> <http://example.org/shop/publishedIn> "2001"^^<http://www.w3.org/2001/XMLSchema#integer> .
  <http://example.org/shop/american_gods> <http://example.org/shop/writtenBy> <http://example.org/shop/neil_gaiman> .
lines in shop.ttl: 32 | bytes ttl/nt: 954 / 3555
```

The subset is stated up front. Anything outside it raises `TurtleError` with a line and column, instead of loading half a file.

| In the subset | Outside it (raises `TurtleError`) |
|---|---|
| `@prefix ex: <…> .`, prefixed names `ex:dune`, full IRIs `<…>` | `@base`, `PREFIX`, relative IRIs |
| `;` (same subject), `,` (same predicate), `a` | blank nodes `[ ]` `_:b1`, collections `( )` |
| `"strings"` with `\"` `\n` escapes, integers `1965` | `"Dune"@en`, `^^xsd:date`, `1.5`, `"""long strings"""` |
| `#` comments | RDF 1.2 triple terms `<<( … )>>` |

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **IRI** | A global name for a node or predicate, e.g. `http://example.org/shop/dune`. Two files that use the same IRI mean the same thing. |
| **Prefixed name** | Shorthand for an IRI: `ex:dune` once `@prefix ex: <http://example.org/shop/> .` is declared. |
| **Literal** | A value with no edges of its own: the text plus a datatype. `1965` is `"1965"^^xsd:integer`, `"Fantasy"` is `xsd:string`. |
| **Turtle** | The W3C text format for triples, with prefixes and shortcuts so a file stays readable. |
| **N-Triples** | The same triples with no shortcuts: one full triple per line, so `diff`, `grep` and streaming work line by line. |

## 1. Cut the text into tokens with line and column

**Input.** `sample.ttl`, six lines about one book and one genre:

```text
@prefix ex: <http://example.org/shop/> .

ex:good_omens a ex:Book ;
    ex:writtenBy ex:terry_pratchett, ex:neil_gaiman ;
    ex:publishedIn 1990 .
ex:fantasy ex:prefLabel "Fantasy" .
```

**Code.** Start `ttl.py`. One regex lists every token kind. Refused kinds have names too, so the error can say what it saw. The token rules follow the [Turtle grammar](https://www.w3.org/TR/turtle/#sec-grammar), cut down: an `INTEGER` is `[+-]?[0-9]+`, and `a` is a keyword only when no name characters follow it.

```python
import re
from collections import namedtuple

RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"
XSD = "http://www.w3.org/2001/XMLSchema#"
Literal = namedtuple("Literal", "value datatype")

class TurtleError(ValueError):
    pass

TOKEN = re.compile(r'''
    (?P<skip>   \s+ | \#[^\n]* )
  | (?P<prefix> @prefix\b )
  | (?P<iri>    <[^<>"{}|^`\\\s]*> )
  | (?P<long>   """ | ' )
  | (?P<string> "(?:[^"\\\n\r]|\\[tbnrf"'\\])*" )
  | (?P<decimal>[+-]?[0-9]*\.[0-9]+(?:[eE][+-]?[0-9]+)? | [+-]?[0-9]+[eE][+-]?[0-9]+ )
  | (?P<integer>[+-]?[0-9]+ )
  | (?P<bnode>  _: | \[ | \] )
  | (?P<pname>  (?:[A-Za-z][A-Za-z0-9_-]*)?:(?:[A-Za-z0-9_][A-Za-z0-9_-]*)? )
  | (?P<a>      a(?![A-Za-z0-9_:-]) )
  | (?P<punct>  [.;,] )
  | (?P<lang>   @[A-Za-z]+(?:-[A-Za-z0-9]+)* )
  | (?P<dtype>  \^\^ )
  | (?P<coll>   [()] )
  | (?P<other>  [^\s.;,]+ )
''', re.VERBOSE)

OUTSIDE = {"long": "long or single-quoted strings", "decimal": "decimals and doubles",
           "bnode": "blank nodes", "lang": "language tags and other @ keywords",
           "dtype": "explicit datatypes like ^^xsd:date", "coll": "collections ( )",
           "other": "anything else"}

def tokenize(text, source="<input>"):
    """Yield (kind, value, line, col). Stop at the first token outside the subset."""
    line, start = 1, 0
    for m in TOKEN.finditer(text):
        kind, value = m.lastgroup, m.group()
        col = m.start() - start + 1
        if kind in OUTSIDE:
            raise TurtleError(f"{source}:{line}:{col}: {value!r} is outside the subset "
                              f"({OUTSIDE[kind]})")
        if kind != "skip":
            yield (kind, value, line, col)
        line += value.count("\n")
        if "\n" in value:
            start = m.start() + value.rindex("\n") + 1
    yield ("eof", "", line, len(text) - start + 1)
```

`step1.py` prints the first twelve tokens:

```python
from ttl import tokenize

text = open("sample.ttl").read()
print(text)
for kind, value, line, col in list(tokenize(text, "sample.ttl"))[:12]:
    print(f"{line}:{col:<3} {kind:8} {value}")
print("…")
```

**Output** (after the file text):

```text
1:1   prefix   @prefix
1:9   pname    ex:
1:13  iri      <http://example.org/shop/>
1:40  punct    .
3:1   pname    ex:good_omens
3:15  a        a
3:17  pname    ex:Book
3:25  punct    ;
4:5   pname    ex:writtenBy
4:18  pname    ex:terry_pratchett
4:36  punct    ,
4:38  pname    ex:neil_gaiman
…
```

**Notice:** `ex:` alone is a valid token. The grammar allows an empty local name, and `@prefix` needs exactly that form.

## 2. Expand `;`, `,` and `a` into full triples

**Input.** The tokens above. In Turtle, `;` keeps the subject and starts a new predicate. `,` keeps the subject and the predicate and adds another object ([predicate lists](https://www.w3.org/TR/turtle/#predicate-lists), [object lists](https://www.w3.org/TR/turtle/#object-lists)).

```mermaid
flowchart LR
  T["ex:good_omens a ex:Book ;<br/>ex:writtenBy ex:terry_pratchett, ex:neil_gaiman ;<br/>ex:publishedIn 1990 ."]
  T -- "a = rdf:type" --> T1["good_omens rdf:type Book"]
  T -- "after ;" --> T2["good_omens writtenBy terry_pratchett"]
  T -- "after , (same predicate)" --> T3["good_omens writtenBy neil_gaiman"]
  T -- "after ;" --> T4["good_omens publishedIn 1990 (xsd:integer)"]
```

**Code.** Add the parser to `ttl.py`. It follows the grammar rule `predicateObjectList ::= verb objectList (';' (verb objectList)?)*`, so a trailing `;` before `.` is legal. Prefixes resolve to full IRIs the moment they are read.

```python
ESCAPES = {"t": "\t", "b": "\b", "n": "\n", "r": "\r", "f": "\f", '"': '"', "'": "'", "\\": "\\"}

def parse_turtle(text, source="<input>"):
    """Turtle subset -> list of (s, p, o). IRIs are str, literals are Literal."""
    toks, prefixes, triples = list(tokenize(text, source)), {}, []
    pos = 0

    def fail(tok, wanted):
        kind, value, line, col = tok
        raise TurtleError(f"{source}:{line}:{col}: expected {wanted}, got {value or kind!r}")

    def take(*kinds, wanted):
        nonlocal pos
        tok = toks[pos]
        if tok[0] not in kinds:
            fail(tok, wanted)
        pos += 1
        return tok

    def iri(tok):
        kind, value, line, col = tok
        if kind == "iri":
            return value[1:-1]
        pfx, local = value.split(":", 1)
        if pfx not in prefixes:
            raise TurtleError(f"{source}:{line}:{col}: prefix '{pfx}:' was never declared")
        return prefixes[pfx] + local

    def term(tok):
        kind, value = tok[0], tok[1]
        if kind == "string":
            body = re.sub(r"\\(.)", lambda m: ESCAPES[m.group(1)], value[1:-1])
            return Literal(body, XSD + "string")
        if kind == "integer":
            return Literal(value, XSD + "integer")
        return iri(tok)

    while toks[pos][0] != "eof":
        if toks[pos][0] == "prefix":                           # @prefix ex: <...> .
            pos += 1
            name = take("pname", wanted="a prefix like ex:")
            if not name[1].endswith(":"):
                fail(name, "a prefix ending in ':'")
            target = take("iri", wanted="<an IRI>")
            prefixes[name[1][:-1]] = target[1][1:-1]
            take("punct", wanted="'.'")
            continue
        subject = iri(take("pname", "iri", wanted="a subject"))
        while True:                                            # predicate list
            verb = take("pname", "iri", "a", wanted="a predicate or 'a'")
            predicate = RDF_TYPE if verb[0] == "a" else iri(verb)
            while True:                                        # object list
                obj = take("pname", "iri", "string", "integer", wanted="an object")
                triples.append((subject, predicate, term(obj)))
                if toks[pos][1] != ",":
                    break
                pos += 1
            if toks[pos][1] != ";":
                break
            while toks[pos][1] == ";":                         # ';' may repeat or trail
                pos += 1
            if toks[pos][1] == ".":
                break
        end = take("punct", wanted="'.' to end the statement")
        if end[1] != ".":
            fail(end, "'.' to end the statement")
    return triples
```

Add a printer that puts prefixes back, for reading only:

```python
PREFIXES = {"http://example.org/shop/": "ex:",
            "http://www.w3.org/1999/02/22-rdf-syntax-ns#": "rdf:",
            XSD: "xsd:"}

def short(term):
    """Put the prefixes back, only for printing."""
    if isinstance(term, Literal):
        return f'"{term.value}"^^{short(term.datatype)}'
    for base, pfx in PREFIXES.items():
        if term.startswith(base):
            return pfx + term[len(base):]
    return f"<{term}>"
```

`step2.py`:

```python
from ttl import parse_turtle, short

triples = parse_turtle(open("sample.ttl").read(), "sample.ttl")
print(len(triples), "triples")
for s, p, o in triples:
    print(f"  {short(s):15} {short(p):14} {short(o)}")
print("first subject in full:", triples[0][0])
```

**Output:**

```text
5 triples
  ex:good_omens   rdf:type       ex:Book
  ex:good_omens   ex:writtenBy   ex:terry_pratchett
  ex:good_omens   ex:writtenBy   ex:neil_gaiman
  ex:good_omens   ex:publishedIn "1990"^^xsd:integer
  ex:fantasy      ex:prefLabel   "Fantasy"^^xsd:string
first subject in full: http://example.org/shop/good_omens
```

**Notice:** the year is a `Literal` with datatype `xsd:integer`, where the CSV only had the bare string `"1990"`. That answers the Part 1 question about `1965` versus `"1965"`.

## 3. Load `shop.ttl` and write N-Triples

**Input.** `shop.ttl` holds the same 30 facts as `facts.csv`, in 32 lines:

```text
@prefix ex: <http://example.org/shop/> .

# five books
ex:dune a ex:Book ;
    ex:writtenBy ex:frank_herbert ;
    ex:hasGenre ex:science_fiction ;
    ex:publishedIn 1965 .
…
ex:good_omens a ex:Book ;
    ex:writtenBy ex:terry_pratchett, ex:neil_gaiman ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn 1990 .
…
ex:science_fiction a ex:Genre ; ex:shelvedOn ex:shelf_a .
ex:fantasy a ex:Genre ; ex:shelvedOn ex:shelf_b .
```

<details><summary>Full shop.ttl (32 lines), copy into the same folder</summary>

```text
@prefix ex: <http://example.org/shop/> .

# five books
ex:dune a ex:Book ;
    ex:writtenBy ex:frank_herbert ;
    ex:hasGenre ex:science_fiction ;
    ex:publishedIn 1965 .
ex:foundation a ex:Book ;
    ex:writtenBy ex:isaac_asimov ;
    ex:hasGenre ex:science_fiction ;
    ex:publishedIn 1951 .
ex:the_hobbit a ex:Book ;
    ex:writtenBy ex:jrr_tolkien ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn 1937 .
ex:good_omens a ex:Book ;
    ex:writtenBy ex:terry_pratchett, ex:neil_gaiman ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn 1990 .
ex:american_gods a ex:Book ;
    ex:writtenBy ex:neil_gaiman ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn 2001 .

# five authors, two genres
ex:frank_herbert a ex:Author .
ex:isaac_asimov a ex:Author .
ex:jrr_tolkien a ex:Author .
ex:terry_pratchett a ex:Author .
ex:neil_gaiman a ex:Author .
ex:science_fiction a ex:Genre ; ex:shelvedOn ex:shelf_a .
ex:fantasy a ex:Genre ; ex:shelvedOn ex:shelf_b .
```

</details>

**Code.** Add a loader shaped like `load_csv`, plus the N-Triples writer. A string literal may drop `^^xsd:string` in [N-Triples](https://www.w3.org/TR/n-triples/#sec-literals); every other datatype is written as a full IRI.

```python
def load_turtle(store, path):
    added = skipped = 0
    for s, p, o in parse_turtle(open(path).read(), path):
        if store.add(s, p, o):
            added += 1
        else:
            skipped += 1
    print(f"{path}: {added} added, {skipped} duplicate(s) skipped")

def nt_term(term):
    if isinstance(term, Literal):
        v = term.value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
        return f'"{v}"' if term.datatype == XSD + "string" else f'"{v}"^^<{term.datatype}>'
    return f"<{term}>"

def to_ntriples(triples):
    """One line per triple, full IRIs, no prefixes: the N-Triples format."""
    return "".join(f"{nt_term(s)} {nt_term(p)} {nt_term(o)} .\n" for s, p, o in triples)
```

`step3.py` loads the file, checks it against the CSV by local name, and writes `shop.nt`:

```python
import csv
from store import TripleStore, match
from ttl import load_turtle, to_ntriples, Literal, XSD

kb = TripleStore()
load_turtle(kb, "shop.ttl")

def local(term):                       # .../shop/dune -> dune, ...#type -> type
    if isinstance(term, Literal):
        return term.value
    return term.rsplit("/", 1)[-1].rsplit("#", 1)[-1]

from_ttl = {tuple(local(t) for t in triple) for triple in match(kb)}
from_csv = {tuple(r.values()) for r in csv.DictReader(open("facts.csv"))}
print("same 30 facts as facts.csv:", from_ttl == from_csv)
print("published 1965:", [local(s) for s, _, _ in match(kb, o=Literal("1965", XSD + "integer"))])

nt = to_ntriples(sorted(match(kb), key=str))
open("shop.nt", "w").write(nt)
lines = nt.splitlines()
print(f"shop.nt: {len(lines)} lines")
for line in lines[:3]:
    print(" ", line)
print("lines in shop.ttl:", len(open("shop.ttl").read().splitlines()),
      "| bytes ttl/nt:", len(open("shop.ttl").read()), "/", len(nt))
```

**Output:** the block under "What you will build".

```mermaid
flowchart LR
  TTL["shop.ttl<br/>32 lines, 954 bytes"] -- "tokenize: ex:dune, a, ex:Book, ;, …" --> P[parse_turtle]
  P -- "30 triples, full IRIs" --> KB["TripleStore<br/>30 facts"]
  KB -- "to_ntriples" --> NT["shop.nt<br/>30 lines, 3555 bytes"]
  BAD["bad.ttl"] -- "'@en' at 3:24" --> ERR["TurtleError, 0 facts loaded"]
```

**Notice:** the N-Triples file is 3.7 times bigger, because it repeats every IRI in full. That is the price of one self-contained triple per line.

## 4. Stop on anything outside the subset

**Input.** `bad.ttl`. Line 2 is fine. Line 3 uses a language tag:

```text
@prefix ex: <http://example.org/shop/> .
ex:dune ex:publishedIn 1965 .
ex:dune ex:title "Dune"@en .
```

**Code.** `step4.py`:

```python
from store import TripleStore
from ttl import load_turtle, TurtleError

kb = TripleStore()
try:
    load_turtle(kb, "bad.ttl")
except TurtleError as err:
    print("TurtleError:", err)
print("facts loaded:", len(kb))
```

**Output:**

```text
TurtleError: bad.ttl:3:24: '@en' is outside the subset (language tags and other @ keywords)
facts loaded: 0
```

**Notice:** the valid line 2 is not loaded either. `parse_turtle` reads every token before it builds a triple, so a file loads whole or not at all.

## Common mistake: a number in quotes

Someone writes the year as a string. `quoted.ttl`:

```text
@prefix ex: <http://example.org/shop/> .
ex:dune ex:publishedIn "1965" .
```

`mistake.py`:

```python
from store import TripleStore, match
from ttl import load_turtle, Literal, XSD, short

kb = TripleStore()
load_turtle(kb, "quoted.ttl")                  # BUG: the year is in quotes
print("stored:", [short(o) for _, _, o in match(kb, s="http://example.org/shop/dune")])
print("published 1965:", list(match(kb, o=Literal("1965", XSD + "integer"))))
```

**Output:**

```text
quoted.ttl: 1 added, 0 duplicate(s) skipped
stored: ['"1965"^^xsd:string']
published 1965: []
```

**Fix:** write numbers without quotes. The file is valid Turtle, so nothing complains. The literal is a string, and a lookup for the integer finds nothing.

## Recap

- Turtle is triples plus shortcuts: prefixes, `;`, `,` and `a`. A parser expands each shortcut back into full triples.
- Literals carry a datatype. `1965` and `"1965"` are different values.
- State the subset and fail with a line and column outside it. A file that half loads is worse than one that does not load.

**Try it:** add `ex:dune ex:title "Dune" .` to `shop.ttl`. Predict both of the first two lines of `step3.py` before you run it.

## Check yourself

1. How many triples does `ex:a ex:p ex:b, ex:c ; ex:q ex:d .` produce?
2. Is `ex:dune ex:publishedIn 1965.`, with no space before the dot, an integer or a decimal?
3. Why is `ex:` on its own a valid token?

<details><summary>See answers</summary>

1. Three: `a p b`, `a p c`, `a q d`.
2. An integer followed by the end of the statement. A decimal needs at least one digit after the dot, so the parser stores `"1965"^^xsd:integer`.
3. The prefixed-name rule allows an empty local name. `@prefix ex: <…>` uses exactly that form, and `ex:` in a triple means the namespace IRI itself.

</details>

**Read more:** blank nodes, collections, language tags and `@base` are left out on purpose. Part 9 reads the full language with rdflib. As a cross-check, rdflib 7.6 already reads `shop.ttl` into the same 30 triples as `shop.nt`. RDF 1.2 Turtle is still a Working Draft and adds triple terms `<<( … )>>` and a `VERSION` directive ([RDF 1.2 Turtle](https://www.w3.org/TR/rdf12-turtle/)). Part 8 builds those statements about statements.

*Next up — Part 5: Graph Pattern Queries, SPARQL-Style.*
