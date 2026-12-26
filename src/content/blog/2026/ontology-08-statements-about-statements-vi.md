---
title: 'Nói về một phát biểu: RDF 1.2'
description: 'Gắn nguồn và độ tin cậy cho từng fact của hiệu sách bằng triple term và reifier của RDF 1.2, parse cú pháp annotation của Turtle (~ và {| |}) bằng Python stdlib, rồi trả lời "ai nói X?" và "fact nào có độ tin cậy trên 0.8?". Output thật còn cho thấy cùng các claim đó ở dạng reification cổ điển: 66 triple thay vì 48.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, rdf, rdf-1-2, provenance]
lang: vi
translationKey: ontology-08-statements-about-statements
series: ontology-engineers
part: 8
draft: true
---

Phần 7 kiểm tra một fact có đúng hình dạng hay không, nhưng không cho biết fact đó từ đâu ra. Bài này gắn nguồn và độ tin cậy vào từng triple bằng RDF 1.2, rồi truy vấn chúng. Cần `store.py`, `ttl.py`, `common.py`, `bgp.py` và `shop.ttl` từ Phần 1, 4, 5 và 6.

## Bạn sẽ dựng được gì

File `claims.ttl` viết bằng Turtle 1.2, parser đọc file đó, và hai câu truy vấn:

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

Chuyện Neil Gaiman viết Good Omens có hai nguồn xác nhận. Mỗi nguồn cho một độ tin cậy riêng.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa |
|---|---|
| **Triple term** | Cả một triple dùng làm giá trị, viết `<<( s p o )>>`. Triple term chỉ đứng ở vị trí object. |
| **Reifier** | Node đại diện cho một lời khẳng định về triple, vd `ex:c3`. Nguồn và độ tin cậy gắn vào node này. |
| **Reifying triple** | `reifier rdf:reifies <<( s p o )>>`: cạnh nối lời khẳng định với triple term. |
| **Asserted** | Bản thân triple có trong graph. Một triple term đứng riêng thì không khẳng định gì cả. |
| **Annotation** | Cú pháp tắt của Turtle `s p o ~ name {| … |}`: vừa khẳng định triple, vừa mô tả triple đó trên cùng một dòng. |

Các định nghĩa lấy từ §1.5 của [RDF 1.2 Concepts](https://www.w3.org/TR/rdf12-concepts/). Tài liệu này đang là W3C Candidate Recommendation Draft, bản ngày 16/11/2026. Cú pháp lấy từ [RDF 1.2 Turtle](https://www.w3.org/TR/rdf12-turtle/), vẫn là W3C Working Draft (bản 18/12/2026). Hai bản này đã đối chiếu ngày 26/12/2026.

## 1. Triple term chỉ là thêm một loại giá trị trong store

**Input.** Một review của độc giả nói Dune ra năm 1966, còn dữ liệu cửa hàng ghi 1965. Cần giữ lời khẳng định này mà không biến lời đó thành fact.

**Code.** Thêm một kiểu term vào `ttl.py`, rồi dạy `short` và `nt_term` cách in kiểu này. `store.py` giữ nguyên. Named tuple hash được, nên triple term nằm vừa trong các index như mọi IRI khác.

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

**Để ý:** store đã chứa lời khẳng định về năm 1966, nhưng `dune publishedIn` vẫn chỉ trả về 1965. Triple 1966 có mặt dưới dạng một giá trị, không phải một fact.

## 2. Đọc cú pháp annotation từ file Turtle

**Input.** File `claims.ttl`. Bốn câu đầu dùng `~ name {| … |}`, nên mỗi câu vừa khẳng định triple vừa mô tả triple đó. Câu cuối dùng `<< … >>`: chỉ mô tả, không khẳng định.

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
  GO[ex:good_omens] -- "writtenBy (có trong graph)" --> NG[ex:neil_gaiman]
  C2[ex:c2] -- "rdf:reifies" --> TT["triple term<br/>good_omens writtenBy neil_gaiman"]
  C3[ex:c3] -- "rdf:reifies" --> TT
  C2 -- "nguồn" --> PF[ex:publisher_feed]
  C2 -- "độ tin cậy" --> V1["0.98"]
  C3 -- "nguồn" --> WI[ex:wiki_import]
  C3 -- "độ tin cậy" --> V2["0.9"]
```

**Code.** Thêm bốn loại token vào `ttl.py` và cho phép số thập phân, vì độ tin cậy là số thập phân:

```python
  | (?P<open>   <<\(? )
  | (?P<close>  \)?>> )
  | (?P<tilde>  ~ )
  | (?P<annot>  \{\| | \|\} )
  …
  | (?P<double> [+-]?[0-9]*\.?[0-9]+[eE][+-]?[0-9]+ )
  | (?P<decimal>[+-]?[0-9]*\.[0-9]+ )
```

Giờ `term` trả về `Literal(value, XSD + kind)` cho cả `integer` lẫn `decimal`. Vòng lặp đọc câu của `parse_turtle` tách ra thành vài hàm nhỏ. Các hàm này bám theo luật [28]–[36] trong grammar của bản draft Turtle. Có một giới hạn: reifier nào cũng phải có tên, vì tập con này vẫn chưa nhận blank node.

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

Sau nhánh `@prefix`, vòng lặp chính chỉ còn gọi `po_list(subj())`. `step2.py`:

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

**Để ý:** 4 triple bị bỏ qua chính là bốn fact có annotation, vốn đã có trong `shop.ttl`. Riêng `claims.ttl` có 22 triple: 4 asserted, 6 reifying và 12 triple mô tả reifier. pyoxigraph 0.5.14 (`pip install pyoxigraph`) đọc cùng file này và ra đúng 22 triple đó.

## 3. Hỏi ai nói X, và fact nào vượt 0.8

**Code.** Hàm `expand` của Phần 5 cần thêm một trường hợp, để pattern chứa triple term viết bằng prefixed name:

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

**Output:** hai bảng ở đầu bài.

**Để ý:** `c5` (0.6) và `c6` (0.4) bị loại. Viết bằng SPARQL 1.2 (cũng đang là Working Draft) thì hai câu hỏi trông như dưới đây. pyoxigraph trả về đúng 2 dòng và 4 dòng như trên:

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

## 4. Cùng các claim đó, viết theo reification cổ điển

**Input.** Vẫn 48 triple ấy. RDF 1.1 chưa có triple term, nên mỗi claim là một `rdf:Statement` kèm ba triple thành phần. RDF 1.2 Schema §7.2 vẫn giữ bộ từ này, gọi là "old-style".

**Code.** `classic.py` viết lại mỗi reifying triple thành bốn triple:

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
  subgraph R12["RDF 1.2: 1 triple gọi tên claim"]
    A3[ex:c3] -- "rdf:reifies" --> AT["triple term<br/>good_omens writtenBy neil_gaiman"]
  end
  subgraph R11["Cổ điển: 4 triple gọi tên claim"]
    B3[ex:c3] -- "rdf:type" --> BS[rdf:Statement]
    B3 -- "rdf:subject" --> BSU[ex:good_omens]
    B3 -- "rdf:predicate" --> BP[ex:writtenBy]
    B3 -- "rdf:object" --> BO[ex:neil_gaiman]
  end
```

**Để ý:** kết quả giống hệt, nhưng tốn thêm 18 triple (3 cho mỗi claim) và ba pattern chỉ để gọi tên triple. Với RDF 1.2, `c2` và `c3` cùng trỏ vào một triple term, nên một lần tra index là ra cả hai.

## Lỗi hay gặp: coi `<< … >>` là fact

`mistake.py` gom năm xuất bản từ mọi claim:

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

**Cách sửa:** chỉ giữ claim nào có triple cũng nằm trong graph, tức là thêm `and t.o in kb.spo.get(t.s, {}).get(t.p, ())` vào điều kiện lọc. Output còn lại `asserted years: [('ex:dune', '1965'), ('ex:the_hobbit', '1937')]`.

## Tóm tắt

- Triple term `<<( s p o )>>` là một giá trị. Reifier trỏ vào triple term qua `rdf:reifies` và mang nguồn cùng độ tin cậy.
- `~ name {| … |}` vừa khẳng định vừa mô tả. `<< … ~ name >>` chỉ mô tả, triple không lọt vào tập fact.
- Reification cổ điển cho cùng đáp án, nhưng mỗi claim tốn thêm 3 triple và câu truy vấn phải join ba pattern.

**Thử ngay:** thêm `~ ex:c7 {| ex:source ex:reader_review ; ex:confidence 0.81 |}` vào trước dấu `.` ở dòng `the_hobbit`. Đoán trước hai bảng của `step3.py`, rồi mới chạy.

## Tự kiểm tra

1. Vì sao nạp `claims.ttl` sau `shop.ttl` thì thêm 18 triple và bỏ qua 4?
2. Xoá `ex:dune ex:publishedIn 1965` khỏi store. `c1` còn nói gì không?
3. Vì sao gắn độ tin cậy vào `ex:c2` mà không gắn thẳng vào triple term?

<details><summary>Xem đáp án</summary>

1. Cú pháp annotation khẳng định luôn triple đi kèm. Bốn fact có annotation đã nằm sẵn trong `shop.ttl`, và store chỉ giữ một bản.
2. Còn. `c1 rdf:reifies <<( … )>>` không cần triple kia có mặt trong graph, nên giờ `c1` giống hệt trường hợp `c6`.
3. Triple term chỉ làm object, không làm subject. `c2` và `c3` lại cùng reify một triple với hai độ tin cậy khác nhau, nên mỗi điểm số cần một node riêng.

</details>

**Đọc thêm:** named graph cho mỗi graph một nguồn, thay vì mỗi triple một nguồn. Reifier dạng blank node (dấu `~` không kèm tên) và directive `VERSION "1.2"` nằm ngoài tập con của parser này. Phần 9 chuyển dữ liệu hiệu sách sang rdflib.

*Bài tiếp theo — Phần 9: rdflib và SPARQL thật.*
