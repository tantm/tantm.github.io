---
title: 'Truy vấn mẫu đồ thị kiểu SPARQL'
description: 'Viết một bộ so khớp basic graph pattern khoảng 60 dòng Python stdlib, đặt trên store của Phần 1: có biến, join theo biến dùng chung, tra qua index. Mỗi truy vấn in kèm câu SPARQL tương đương và bảng kết quả, cho một câu hỏi 1-hop và một câu hỏi 2-hop trên dữ liệu hiệu sách.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, sparql, rdf, query]
lang: vi
translationKey: ontology-05-graph-pattern-queries
series: ontology-engineers
part: 5
draft: true
---

Phần 1 kết thúc bằng một câu hỏi mà `match` chịu thua: sách nào nằm trên `shelf_b`? Đáp án cách đó hai cạnh. Bài này viết một query engine nối các triple pattern qua biến dùng chung, tức phần lõi của SPARQL. Cần `store.py`, `ttl.py` và `shop.ttl` từ Phần 1 và Phần 4.

## Bạn sẽ dựng được gì

Module `bgp.py` chạy một danh sách pattern, đồng thời in ra câu SPARQL thật cho cùng truy vấn đó:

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

Câu SPARQL in ra không phải để trang trí. Chạy câu đó trong rdflib 7.6 cũng ra đúng các dòng này.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Triple pattern** | Một triple mà ô nào cũng có thể là biến, ví dụ `?book ex:writtenBy ?author`. |
| **Biến (variable)** | Tên bắt đầu bằng `?`, nghĩa là "node nào cũng được". Engine sẽ điền giá trị vào. |
| **Solution** | Một cách điền biến sao cho mọi pattern đều khớp với fact có trong store, ví dụ `{?book: dune, ?author: frank_herbert}`. |
| **Basic graph pattern (BGP)** | Danh sách triple pattern phải khớp cùng lúc, tức khối `WHERE { … }` của một câu SPARQL. |
| **Join** | Hai pattern dùng chung một biến thì phải thống nhất giá trị của biến đó. Truy vấn đi từ cạnh này sang cạnh kế tiếp nhờ vậy. |

## 1. Một pattern ra một bảng

**Input.** 30 fact trong `shop.ttl` và một pattern có hai biến: `?book ex:writtenBy ?author`.

**Code.** Lưu thành `bgp.py`. `solve` giữ một danh sách solution đang dựng dở. Với mỗi pattern, hàm điền các biến đã có giá trị, gọi `match` của Phần 1, rồi nối kết quả vào từng solution.

`match` tự chọn `spo`, `pos` hay `osp` theo các ô đã điền. Nhờ vậy không pattern nào phải quét cả 30 fact, trừ khi bắt buộc.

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

**Để ý:** `good_omens` xuất hiện hai lần. Mỗi solution ứng với một fact khớp, nên sách có hai tác giả cho ra hai dòng. SPARQL cũng trả về đúng như thế.

## 2. Một hop: join hai pattern qua `?book`

**Input.** "Neil Gaiman viết những sách nào, năm nào?" Pattern đầu tìm sách. Pattern sau đọc năm xuất bản của từng cuốn. `?book` nối hai pattern lại.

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

**Để ý:** pattern thứ hai không bao giờ chạy với `?book` còn trống. Lúc đó `?book` đã là `good_omens` hoặc `american_gods`, nên `match` có subject và đọc thẳng `spo`.

Năm xuất bản là literal `xsd:integer` từ Phần 4, bảng chỉ in phần giá trị.

## 3. Hai hop: từ `shelf_b` quay về sách và tác giả

**Input.** Câu hỏi còn treo từ Phần 1: sách nào nằm trên `shelf_b`? Kệ chứa thể loại, thể loại chứa sách. Thêm tác giả vào cho bảng có ích hơn.

```mermaid
flowchart LR
  P1["?genre ex:shelvedOn ex:shelf_b<br/>index osp"] -- "1 dòng: ?genre = fantasy" --> P2["?book ex:hasGenre ex:fantasy<br/>index osp"]
  P2 -- "3 dòng: the_hobbit, good_omens, american_gods" --> P3["ex:good_omens ex:writtenBy ?author<br/>index spo, mỗi sách một lần"]
  P3 -- "4 dòng: good_omens có 2 tác giả" --> R["bảng kết quả"]
```

**Code.** `step3.py` giống `step2.py`, chỉ thay truy vấn:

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

**Output:** chính là khối ở mục "Bạn sẽ dựng được gì", dòng cuối là:

```text
rows after each pattern: [1, 3, 4]
```

**Để ý:** số dòng tăng dần qua từng bước: 1 thể loại, 3 cuốn sách, 4 cặp sách–tác giả. Pattern nào cũng bắt đầu từ giá trị mà pattern trước vừa gán, nên lần tra nào cũng đi qua index.

## Lỗi hay gặp: đặt pattern rộng lên đầu

Nhiều câu SPARQL mở đầu bằng pattern kiểu `?book a ex:Book`, như thể đang khai báo biến. Với `solve`, thói quen này rất đắt. Các pattern chạy đúng theo thứ tự viết.

Hai pattern không chung biến nào sẽ sinh ra mọi tổ hợp dòng của nhau. `mistake.py` hỏi cùng một câu theo hai thứ tự, trên dữ liệu hiệu sách gốc và trên bản có thêm 2.000 cuốn sách giả:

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
  subgraph BAD["pattern type đặt trước, 6070 fact"]
    B1["?book a ex:Book<br/>2005 dòng"] --> B2["?genre a ex:Genre<br/>84210 dòng"] --> B3["?book ex:hasGenre ?genre<br/>2005 dòng"] --> B4["?book ex:writtenBy ex:neil_gaiman<br/>2 dòng"]
  end
  subgraph GOOD["pattern hẹp đặt trước, 6070 fact"]
    G1["?book ex:writtenBy ex:neil_gaiman<br/>2 dòng"] --> G2["?book ex:hasGenre ?genre<br/>2 dòng"] --> G3["?book a ex:Book<br/>2 dòng"] --> G4["?genre a ex:Genre<br/>2 dòng"]
  end
```

**Cách sửa:** đặt pattern có nhiều hằng nhất lên đầu, và pattern kế tiếp phải chung biến với phần đã gán. Hai thứ tự cho cùng 2 đáp án. Thứ tự sai dựng 84.210 dòng ở giữa đường: 2.005 cuốn sách nhân 42 thể loại, một tích Descartes.

## Tóm tắt

- Basic graph pattern là một danh sách triple pattern. Một solution điền đủ mọi biến để tất cả pattern cùng khớp.
- Biến dùng chung làm nhiệm vụ join. Mỗi pattern chạy với các giá trị đã gán, nên store trả lời bằng index.
- Thứ tự pattern quyết định có bao nhiêu dòng nằm ở giữa. Bắt đầu từ chỗ hẹp và giữ cho các pattern nối với nhau.

**Thử ngay:** chuyển `("?book", "ex:writtenBy", "?author")` lên đầu truy vấn ở bước 3. Đoán trước list `trace` rồi mới chạy.

## Tự kiểm tra

1. Vì sao truy vấn ở bước 3 trả về 4 dòng chứ không phải 3?
2. Ở bước 2, pattern thứ hai đọc index nào?
3. `solve` trả về gì cho `("?x", "ex:writtenBy", "?x")` trên dữ liệu hiệu sách, và vì sao?

<details><summary>Xem đáp án</summary>

1. `good_omens` có hai tác giả. Pattern thứ ba khớp hai lần cho cuốn này, nên một cuốn sách thành hai solution.
2. `spo`. Khi pattern thứ hai chạy, `?book` đã có giá trị, nên `match` nhận cả subject lẫn predicate.
3. Một list rỗng. `?x` phải mang cùng một giá trị ở cả hai ô, mà không cuốn sách nào là tác giả của chính cuốn đó. Phép kiểm tra `setdefault` loại hết mọi ứng viên.

</details>

**Đọc thêm:** SPARQL engine thật tự sắp lại thứ tự pattern dựa trên thống kê, nhưng số dòng trung gian vẫn là thứ engine phải tính. `OPTIONAL`, `FILTER`, `UNION` và property path như `ex:hasGenre/ex:shelvedOn` đều xây trên phép join này. Phần 9 chạy chúng bằng rdflib, nơi câu SPARQL in ở trên đã trả về đúng các dòng như bài này. SPARQL 1.2 vẫn là Working Draft, và thêm khả năng truy vấn triple term của RDF 1.2 ([what is new in RDF 1.2](https://www.w3.org/TR/rdf12-new/)).

*Bài tiếp theo — Phần 6: Ràng buộc OWL: inverse, transitive, functional.*
