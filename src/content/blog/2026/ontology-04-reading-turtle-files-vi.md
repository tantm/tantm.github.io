---
title: 'Đọc file Turtle'
description: 'Viết parser khoảng 150 dòng Python stdlib cho một tập con ghi rõ của W3C Turtle: @prefix, prefixed name, danh sách ; và ,, từ khoá a, chuỗi và số nguyên. Parser nạp 30 fact hiệu sách từ shop.ttl, xuất ra N-Triples, và dừng kèm số dòng, số cột khi gặp cú pháp nằm ngoài tập con.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, turtle, rdf, parsing]
lang: vi
translationKey: ontology-04-reading-turtle-files
series: ontology-engineers
part: 4
draft: true
---

Tới giờ, dữ liệu hiệu sách nằm trong file CSV với tên ngắn như `dune` hay `type`. Ontology ngoài đời được phát hành dưới dạng file Turtle, có IRI đầy đủ và giá trị có kiểu. Bài này viết parser cho một phần nhỏ của Turtle, phần đó được ghi rõ, rồi nạp lại đúng 30 fact cũ. Cần `store.py` và `facts.csv` từ Phần 1.

## Bạn sẽ dựng được gì

Module `ttl.py` đọc `shop.ttl` vào store của Phần 1 rồi ghi ra `shop.nt`:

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

Tập con được nói rõ ngay từ đầu. Gặp gì nằm ngoài, parser báo `TurtleError` kèm dòng và cột. Không có chuyện nạp được nửa file.

| Trong tập con | Ngoài tập con (báo `TurtleError`) |
|---|---|
| `@prefix ex: <…> .`, prefixed name `ex:dune`, IRI đầy đủ `<…>` | `@base`, `PREFIX`, IRI tương đối |
| `;` (giữ subject), `,` (giữ predicate), `a` | blank node `[ ]` `_:b1`, collection `( )` |
| `"chuỗi"` có escape `\"` `\n`, số nguyên `1965` | `"Dune"@en`, `^^xsd:date`, `1.5`, `"""chuỗi dài"""` |
| comment `#` | triple term của RDF 1.2 `<<( … )>>` |

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **IRI** | Tên toàn cục của một node hay predicate, ví dụ `http://example.org/shop/dune`. Hai file dùng chung một IRI là đang nói về cùng một thứ. |
| **Prefixed name** | Cách viết tắt IRI: khai báo `@prefix ex: <http://example.org/shop/> .` rồi thì `ex:dune` là đủ. |
| **Literal** | Một giá trị, không có cạnh riêng: phần chữ cộng datatype. `1965` là `"1965"^^xsd:integer`, còn `"Fantasy"` là `xsd:string`. |
| **Turtle** | Định dạng text của W3C để ghi triple, có prefix và vài cách viết tắt cho file dễ đọc. |
| **N-Triples** | Vẫn các triple đó nhưng bỏ hết viết tắt: mỗi dòng một triple đầy đủ, nên `diff`, `grep` hay đọc dạng stream đều chạy theo từng dòng. |

## 1. Cắt text thành token, kèm dòng và cột

**Input.** `sample.ttl`, sáu dòng về một cuốn sách và một thể loại:

```text
@prefix ex: <http://example.org/shop/> .

ex:good_omens a ex:Book ;
    ex:writtenBy ex:terry_pratchett, ex:neil_gaiman ;
    ex:publishedIn 1990 .
ex:fantasy ex:prefLabel "Fantasy" .
```

**Code.** Bắt đầu file `ttl.py`. Một regex liệt kê mọi loại token. Loại bị từ chối cũng có tên, để thông báo lỗi nói được nó vừa gặp gì. Luật token lấy từ [Turtle grammar](https://www.w3.org/TR/turtle/#sec-grammar), có lược bớt: `INTEGER` là `[+-]?[0-9]+`, còn `a` chỉ là từ khoá khi ngay sau nó không có ký tự của tên.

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

`step1.py` in ra 12 token đầu:

```python
from ttl import tokenize

text = open("sample.ttl").read()
print(text)
for kind, value, line, col in list(tokenize(text, "sample.ttl"))[:12]:
    print(f"{line}:{col:<3} {kind:8} {value}")
print("…")
```

**Output** (sau phần nội dung file):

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

**Để ý:** `ex:` đứng một mình vẫn là token hợp lệ. Grammar cho phép local name rỗng, và `@prefix` cần đúng dạng đó.

## 2. Bung `;`, `,` và `a` thành triple đầy đủ

**Input.** Dãy token ở trên. Trong Turtle, `;` giữ nguyên subject và mở predicate mới. Còn `,` giữ cả subject lẫn predicate, chỉ thêm object ([predicate list](https://www.w3.org/TR/turtle/#predicate-lists), [object list](https://www.w3.org/TR/turtle/#object-lists)).

```mermaid
flowchart LR
  T["ex:good_omens a ex:Book ;<br/>ex:writtenBy ex:terry_pratchett, ex:neil_gaiman ;<br/>ex:publishedIn 1990 ."]
  T -- "a = rdf:type" --> T1["good_omens rdf:type Book"]
  T -- "sau dấu ;" --> T2["good_omens writtenBy terry_pratchett"]
  T -- "sau dấu , (cùng predicate)" --> T3["good_omens writtenBy neil_gaiman"]
  T -- "sau dấu ;" --> T4["good_omens publishedIn 1990 (xsd:integer)"]
```

**Code.** Thêm parser vào `ttl.py`. Parser đi theo luật grammar `predicateObjectList ::= verb objectList (';' (verb objectList)?)*`, nên dấu `;` thừa ngay trước `.` vẫn hợp lệ. Prefix được đổi ra IRI đầy đủ ngay lúc đọc.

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

Thêm hàm in gắn prefix trở lại, chỉ để đọc cho dễ:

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

**Để ý:** năm xuất bản giờ là `Literal` có datatype `xsd:integer`. Trong CSV nó chỉ là chuỗi `"1990"` trơn. Đây là lời giải cho câu hỏi `1965` hay `"1965"` ở Phần 1.

## 3. Nạp `shop.ttl` và ghi ra N-Triples

**Input.** `shop.ttl` chứa đúng 30 fact của `facts.csv`, gói trong 32 dòng:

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

<details><summary>Toàn bộ shop.ttl (32 dòng), chép vào cùng thư mục</summary>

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

**Code.** Thêm hàm nạp giống `load_csv`, cộng hàm ghi N-Triples. Theo [N-Triples](https://www.w3.org/TR/n-triples/#sec-literals), literal kiểu chuỗi được bỏ `^^xsd:string`. Các datatype khác phải ghi bằng IRI đầy đủ.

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

`step3.py` nạp file, so với CSV theo local name, rồi ghi `shop.nt`:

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

**Output:** chính là khối ở mục "Bạn sẽ dựng được gì".

```mermaid
flowchart LR
  TTL["shop.ttl<br/>32 dòng, 954 byte"] -- "tokenize: ex:dune, a, ex:Book, ;, …" --> P[parse_turtle]
  P -- "30 triple, IRI đầy đủ" --> KB["TripleStore<br/>30 fact"]
  KB -- "to_ntriples" --> NT["shop.nt<br/>30 dòng, 3555 byte"]
  BAD["bad.ttl"] -- "'@en' ở 3:24" --> ERR["TurtleError, nạp 0 fact"]
```

**Để ý:** file N-Triples to gấp 3,7 lần, vì IRI nào cũng được viết lại đầy đủ. Đó là cái giá để mỗi dòng là một triple tự đứng được.

## 4. Dừng lại khi gặp cú pháp ngoài tập con

**Input.** `bad.ttl`. Dòng 2 không có vấn đề. Dòng 3 dùng language tag:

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

**Để ý:** dòng 2 hợp lệ nhưng cũng không được nạp. `parse_turtle` đọc hết token rồi mới dựng triple, nên một file hoặc vào trọn, hoặc không vào gì.

## Lỗi hay gặp: để số trong dấu nháy

Có người ghi năm xuất bản thành chuỗi. `quoted.ttl`:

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

**Cách sửa:** viết số không có dấu nháy. File vẫn là Turtle hợp lệ nên chẳng có gì báo lỗi. Literal lúc này là chuỗi, và tra theo số nguyên thì không ra gì.

## Tóm tắt

- Turtle là triple cộng vài cách viết tắt: prefix, `;`, `,` và `a`. Việc của parser là bung từng cách viết tắt về lại triple đầy đủ.
- Literal luôn đi kèm datatype. `1965` và `"1965"` là hai giá trị khác nhau.
- Ghi rõ tập con, và báo lỗi kèm dòng, cột khi gặp thứ nằm ngoài. File nạp dở dang còn tệ hơn file không nạp được.

**Thử ngay:** thêm `ex:dune ex:title "Dune" .` vào `shop.ttl`. Đoán trước hai dòng đầu mà `step3.py` in ra rồi mới chạy.

## Tự kiểm tra

1. `ex:a ex:p ex:b, ex:c ; ex:q ex:d .` sinh ra mấy triple?
2. `ex:dune ex:publishedIn 1965.`, không có dấu cách trước dấu chấm, là số nguyên hay số thập phân?
3. Vì sao `ex:` đứng một mình vẫn là token hợp lệ?

<details><summary>Xem đáp án</summary>

1. Ba triple: `a p b`, `a p c`, `a q d`.
2. Số nguyên, theo sau là dấu kết thúc câu lệnh. Số thập phân cần ít nhất một chữ số sau dấu chấm, nên parser lưu `"1965"^^xsd:integer`.
3. Luật prefixed name cho phép local name rỗng. `@prefix ex: <…>` dùng đúng dạng này, còn `ex:` trong triple nghĩa là chính IRI của namespace.

</details>

**Đọc thêm:** blank node, collection, language tag và `@base` được cố ý để ngoài. Phần 9 đọc Turtle đầy đủ bằng rdflib. Kiểm tra chéo trước: rdflib 7.6 đọc `shop.ttl` ra đúng 30 triple như `shop.nt`. Turtle của RDF 1.2 vẫn là Working Draft, có thêm triple term `<<( … )>>` và directive `VERSION` ([RDF 1.2 Turtle](https://www.w3.org/TR/rdf12-turtle/)). Phần 8 sẽ dựng loại phát biểu về phát biểu này.

*Bài tiếp theo — Phần 5: Truy vấn mẫu đồ thị kiểu SPARQL.*
