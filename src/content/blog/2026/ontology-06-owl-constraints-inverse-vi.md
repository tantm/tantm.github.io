---
title: 'Ràng buộc OWL: inverse, transitive, functional'
description: 'Thêm ba luật OWL 2 RL vào reasoner của hiệu sách bằng Python stdlib: owl:inverseOf, owl:TransitiveProperty và owl:FunctionalProperty. Output thật in triple trước và sau suy luận, và cho thấy một functional property gộp hai kệ sách bằng owl:sameAs thay vì báo lỗi.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, owl, reasoning, rdf]
lang: vi
translationKey: ontology-06-owl-constraints-inverse
series: ontology-engineers
part: 6
draft: true
---

RDFS ở Phần 3 chỉ thêm type. OWL nói thêm về cách một property hoạt động: có chiều ngược, nối thành chuỗi, hay chỉ nhận một giá trị. Bài này thêm ba luật đó vào reasoner và gặp một bất ngờ kinh điển. Cần `store.py`, `ttl.py`, `bgp.py` và `shop.ttl` từ Phần 1, 4 và 5.

## Bạn sẽ dựng được gì

File `owl.py` chạy luật OWL trên dữ liệu hiệu sách. Mỗi thể loại chỉ nằm trên một kệ, nhưng sơ đồ mới xếp `fantasy` lên thêm kệ thứ hai. Tưởng sẽ có lỗi, reasoner lại in ra:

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

Hai kệ đã thành một, và không có cảnh báo nào.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **`owl:inverseOf`** | `writtenBy inverseOf wrote`: mỗi fact `book writtenBy author` cũng có nghĩa là `author wrote book`. |
| **`owl:TransitiveProperty`** | Có `a p b` và `b p c` thì có `a p c`. Chuỗi dài bao nhiêu cũng gom thành cạnh trực tiếp. |
| **`owl:FunctionalProperty`** | Mỗi subject có tối đa một giá trị. Gặp hai giá trị thì hai giá trị đó là cùng một thứ. |
| **`owl:sameAs`** | Hai cái tên cho cùng một cá thể. Fact nào đúng với tên này cũng đúng với tên kia. |
| **Open-world assumption** | Fact vắng mặt nghĩa là chưa biết. OWL cũng không mặc định hai tên khác nhau là hai thứ khác nhau. |

Tên luật lấy từ [OWL 2 RL profile](https://www.w3.org/TR/owl2-profiles/#Reasoning_in_OWL_2_RL_and_RDF_Graphs_using_Rules) của W3C, mục 4.3. OWL 2 RL là phần của OWL chạy bằng luật forward chaining, giống Phần 3.

## 1. `owl:inverseOf`: tác giả biết mình viết những gì

**Input.** 30 fact trong `shop.ttl`, thêm một axiom trong `inverse.ttl`:

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .

ex:writtenBy owl:inverseOf ex:wrote .
```

**Code.** Lưu thành `owl.py`. Mỗi luật là một generator trên `match`, như Phần 3. `prp_inv` gộp hai luật W3C `prp-inv1` và `prp-inv2`. `closure` là vòng lặp của Phần 3, in bằng `short` cho dễ đọc.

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

`common.py` nạp nhiều file Turtle, giấu dòng thông báo của loader, và in các cạnh:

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

**Để ý:** một axiom sinh ra sáu cạnh mới, mỗi fact `writtenBy` cho một cạnh. Vòng 2 chạy luật theo chiều ngược lại và chỉ gặp fact đã có.

## 2. `owl:TransitiveProperty`: chuỗi thể loại thành cạnh trực tiếp

**Input.** `genres.ttl` thêm một chuỗi ba bậc dưới `fiction`. Chưa cuốn sách nào trỏ thẳng tới `fiction`.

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
  U[urban_fantasy] -- "có sẵn" --> F[fantasy]
  F -- "có sẵn" --> S[speculative_fiction]
  SF[science_fiction] -- "có sẵn" --> S
  S -- "có sẵn" --> FI[fiction]
  F -. "vòng 1" .-> FI
  SF -. "vòng 1" .-> FI
  U -. "vòng 1" .-> S
  U -. "vòng 2" .-> FI
```

**Code.** Thêm `prp_trp` vào `owl.py`:

```python
def prp_trp(kb):    # p transitive  +  x p y  +  y p z  =>  x p z
    for p in declared(kb, "TransitiveProperty"):
        for x, _, y in match(kb, p=p):
            for _, _, z in match(kb, s=y, p=p):
                yield (x, p, z)
```

`step2.py` hỏi engine của Phần 5 xem sách nào thuộc `fiction`:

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

**Để ý:** cùng một truy vấn hai pattern, kết quả đi từ 0 dòng lên 5 dòng. `urban_fantasy subGenreOf fiction` phải chờ tới vòng 2, vì cần cạnh do vòng 1 tạo ra.

## 3. `owl:FunctionalProperty`: hai giá trị thành một thứ

**Input.** `shelves.ttl` quy định mỗi thể loại nằm trên một kệ. Sau đó sơ đồ mới thêm một kệ thứ hai cho `fantasy`:

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .

ex:shelvedOn a owl:FunctionalProperty .     # a genre sits on one shelf
ex:shelf_b ex:onFloor ex:ground_floor .
ex:shelf_c ex:onFloor ex:first_floor .
ex:fantasy ex:shelvedOn ex:shelf_c .        # from the new floor plan
```

**Code.** Thêm `prp_fp` và ba luật về đẳng thức vào `owl.py`. Luật W3C `prp-fp` kết luận `y1 sameAs y2`. `eq_rep` gộp `eq-rep-s` và `eq-rep-o`: hai tên đã là một thì fact của tên này chép sang tên kia.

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

`step3.py` gọi `closure` không truyền danh sách luật, nên cả năm luật đều chạy:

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
  IN["fantasy shelvedOn shelf_b<br/>fantasy shelvedOn shelf_c"] --> Q{"shelvedOn là functional"}
  Q -. "closed world, điều bạn chờ" .-> ERR["lỗi: hai kệ"]
  Q == "OWL, open world: prp-fp" ==> SA["shelf_b sameAs shelf_c"]
  SA == "eq-rep" ==> FL["shelf_b onFloor ground_floor VÀ first_floor"]
```

**Để ý:** không có lỗi nào. OWL không bao giờ mặc định `shelf_b` và `shelf_c` là hai kệ khác nhau, nên coi đây là một kệ mang hai tên. [OWL 2 Primer](https://www.w3.org/TR/owl2-primer/), mục 6.1, nêu đúng ý này bằng ví dụ người chồng tên James và Jim.

## 4. Khi nào OWL mới báo xung đột

**Input.** Muốn có xung đột thì phải có một fact nói hai thứ là khác nhau. `clash.ttl` đưa ra hai trường hợp như vậy:

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .

ex:shelf_b owl:differentFrom ex:shelf_c .   # two real shelves, say so
ex:publishedIn a owl:FunctionalProperty .
ex:dune ex:publishedIn 1966 .               # a typo next to 1965
```

**Code.** Thêm `conflicts` vào `owl.py`. Luật W3C `eq-diff1` biến cặp `sameAs` và `differentFrom` thành `false`. Luật `dt-diff` nói hai literal có giá trị khác nhau thì luôn khác nhau, nên `1965 sameAs 1966` cũng ra `false`.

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

**Để ý:** lỗi đến từ fact bổ sung. Thiếu `differentFrom` thì functional axiom chỉ gộp hai kệ lại. Hai số nguyên thì không cần fact thêm, vì giá trị vốn đã khác.

## Lỗi hay gặp: "sách nào cũng chỉ có một tác giả"

Có người đánh dấu `writtenBy` là functional, vì gần như cuốn nào cũng một tác giả. `authors.ttl` chỉ có dòng `ex:writtenBy a owl:FunctionalProperty .`, còn `mistake.py` hỏi sách của Terry Pratchett:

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

**Cách sửa:** chỉ khai báo functional khi hai giá trị bắt buộc phải là một thứ. `good_omens` có hai tác giả, nên reasoner gộp hai người làm một. Giờ Terry Pratchett "viết" cả American Gods. Muốn từ chối giá trị thứ hai thì dùng SHACL `sh:maxCount 1` (Phần 7).

## Tóm tắt

- `owl:inverseOf` và `owl:TransitiveProperty` thêm cạnh mới, mỗi loại một luật, chạy chung vòng lặp với RDFS.
- `owl:FunctionalProperty` không kiểm tra dữ liệu. Hai giá trị sinh ra `owl:sameAs`, rồi fact của hai tên trộn vào nhau.
- Xung đột chỉ xuất hiện khi có thông tin nói hai giá trị khác nhau: `owl:differentFrom`, hoặc hai literal mang giá trị khác nhau.

**Thử ngay:** thêm `ex:shelf_a ex:onFloor ex:ground_floor .` vào `shelves.ttl`, rồi thêm `ex:science_fiction ex:shelvedOn ex:shelf_b .`. Đoán trước những kệ nào sẽ thành `sameAs`, rồi mới chạy `step3.py`.

## Tự kiểm tra

1. Ở bước 1, vì sao vòng 2 không ra fact mới nào, dù `prp_inv` vẫn yield?
2. Khai báo thêm `subGenreOf` là functional và chạy bước 2 với cả năm luật. Những thể loại nào thành `sameAs`?
3. Vì sao `conflicts` trả về list rỗng trên store của bước 3?

<details><summary>Xem đáp án</summary>

1. Luật đọc các fact `wrote` mới và yield ra fact `writtenBy`, mà cả sáu fact đó đã có trong store.
2. `fantasy`, `speculative_fiction` và `fiction` thành một. Sau luật transitive, `urban_fantasy` có cả ba làm cha, và `prp-fp` ghép từng cặp.
3. Không có fact nào nói hai kệ là khác nhau. Theo open-world assumption, hai tên vẫn có thể chỉ cùng một kệ.

</details>

**Đọc thêm:** OWL 2 RL đầy đủ còn có `eq-ref` (node nào cũng `sameAs` chính nó) và `eq-trans`, bài này bỏ qua cho output gọn. Gói `owlrl` 7.6.2 (`pip install owlrl`) trên rdflib 7.6 cho cùng cạnh `wrote`, cùng chuỗi thể loại, cùng phép gộp kệ và cùng xung đột về kệ. Phần 7 làm phần kiểm tra mà OWL không làm, bằng SHACL shape.

*Bài tiếp theo — Phần 7: Validate dữ liệu bằng SHACL shape.*
