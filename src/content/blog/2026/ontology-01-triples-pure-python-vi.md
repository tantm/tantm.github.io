---
title: 'Triple bằng Python thuần'
description: 'Tự dựng một triple store nhỏ, khoảng 60 dòng Python stdlib: ba index dạng dict-of-sets, nạp 30 fact về một hiệu sách từ CSV, rồi gọi neighbours() để in mọi cạnh quanh một node.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, knowledge-graph, rdf, python]
lang: vi
translationKey: ontology-01-triples-pure-python
series: ontology-engineers
part: 1
draft: true
---

Series này tự tay dựng ontology bằng Python thuần, từ triple tới suy luận RDFS, truy vấn kiểu SPARQL, OWL, SHACL và RDF 1.2. Phần 1 lưu thông tin của một hiệu sách nhỏ dưới dạng triple, rồi hỏi xem quanh một node có gì. Yêu cầu: biết Python cơ bản.

## Bạn sẽ dựng được gì

Một file `store.py` nạp 30 fact từ CSV và in mọi cạnh nối với một tác giả:

```text
facts.csv: 30 added, 0 duplicate(s) skipped
neil_gaiman: 1 out, 2 in
  --type--> Author
  <--writtenBy-- american_gods
  <--writtenBy-- good_omens
```

Các phần sau của series đều import lại đúng file `store.py` này rồi viết thêm vào. Dữ liệu cố tình giữ nhỏ: một hiệu sách, năm cuốn sách, năm tác giả. Class, rule và bước kiểm tra ở các phần sau đều chạy trên chính 30 dòng này.

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Triple** | Một fact có dạng (subject, predicate, object), ví dụ `(dune, writtenBy, frank_herbert)`. |
| **Node** | Thứ xuất hiện ở vị trí subject hoặc object: sách, tác giả, thể loại, năm xuất bản. |
| **Predicate** | Tên của mối nối giữa hai node, ví dụ `writtenBy` hay `hasGenre`. |
| **Index** | Thêm một bản sao của các fact, sắp theo vị trí khác, để tra cứu khỏi phải quét hết. |

## 1. Mỗi fact lưu một lần, tra được từ cả hai đầu

**Input.** Ba fact về một cuốn sách. Fact thứ ba lặp lại fact thứ hai.

```mermaid
flowchart LR
  GO[good_omens] -- "writtenBy" --> TP[terry_pratchett]
  GO -- "writtenBy" --> NG[neil_gaiman]
  GO -. "writtenBy (lặp lại)" .-> NG
```

**Code.** Lưu thành file `store.py`. Mỗi fact được ghi vào ba dict lồng nhau chứa set. `spo` trả lời "subject này trỏ tới đâu". `pos` trả lời "ai có predicate và object này". `osp` trả lời "những gì đang trỏ vào object này".

```python
from collections import defaultdict

class TripleStore:
    """Every fact is (subject, predicate, object), indexed three ways."""

    def __init__(self):
        self.spo = defaultdict(lambda: defaultdict(set))  # s -> p -> {o}
        self.pos = defaultdict(lambda: defaultdict(set))  # p -> o -> {s}
        self.osp = defaultdict(lambda: defaultdict(set))  # o -> s -> {p}
        self.count = 0

    def add(self, s, p, o):
        if o in self.spo[s][p]:
            return False              # already known: a set keeps one copy
        self.spo[s][p].add(o)
        self.pos[p][o].add(s)
        self.osp[o][s].add(p)
        self.count += 1
        return True

    def __len__(self):
        return self.count
```

Chạy thử bằng `step1.py`:

```python
from store import TripleStore

kb = TripleStore()
print(kb.add("good_omens", "writtenBy", "terry_pratchett"))
print(kb.add("good_omens", "writtenBy", "neil_gaiman"))
print(kb.add("good_omens", "writtenBy", "neil_gaiman"))   # same fact again
print("facts:", len(kb))
print("authors of good_omens:", sorted(kb.spo["good_omens"]["writtenBy"]))
print("written by neil_gaiman:", sorted(kb.pos["writtenBy"]["neil_gaiman"]))
```

**Output:**

```text
True
True
False
facts: 2
authors of good_omens: ['neil_gaiman', 'terry_pratchett']
written by neil_gaiman: ['good_omens']
```

**Để ý:** fact lặp lại trả về `False`, số fact vẫn là 2. Sách có hai tác giả thì giữ được cả hai, vì chỗ chứa object là một set chứ không phải một giá trị đơn.

## 2. Nạp 30 fact của hiệu sách từ CSV

**Input.** `facts.csv` có một dòng header và 30 dòng dữ liệu: năm cuốn sách, năm tác giả, hai thể loại và hai kệ sách.

```text
subject,predicate,object
dune,type,Book
dune,writtenBy,frank_herbert
dune,hasGenre,science_fiction
dune,publishedIn,1965
…
good_omens,writtenBy,terry_pratchett
good_omens,writtenBy,neil_gaiman
…
science_fiction,shelvedOn,shelf_a
fantasy,shelvedOn,shelf_b
```

<details><summary>Toàn bộ facts.csv (30 dòng), lưu cùng thư mục</summary>

```csv
subject,predicate,object
dune,type,Book
dune,writtenBy,frank_herbert
dune,hasGenre,science_fiction
dune,publishedIn,1965
foundation,type,Book
foundation,writtenBy,isaac_asimov
foundation,hasGenre,science_fiction
foundation,publishedIn,1951
the_hobbit,type,Book
the_hobbit,writtenBy,jrr_tolkien
the_hobbit,hasGenre,fantasy
the_hobbit,publishedIn,1937
good_omens,type,Book
good_omens,writtenBy,terry_pratchett
good_omens,writtenBy,neil_gaiman
good_omens,hasGenre,fantasy
good_omens,publishedIn,1990
american_gods,type,Book
american_gods,writtenBy,neil_gaiman
american_gods,hasGenre,fantasy
american_gods,publishedIn,2001
frank_herbert,type,Author
isaac_asimov,type,Author
jrr_tolkien,type,Author
terry_pratchett,type,Author
neil_gaiman,type,Author
science_fiction,type,Genre
fantasy,type,Genre
science_fiction,shelvedOn,shelf_a
fantasy,shelvedOn,shelf_b
```

</details>

**Code.** Thêm vào cuối `store.py`:

```python
import csv

def load_csv(store, path):
    added = skipped = 0
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            s, p, o = (row[k].strip() for k in ("subject", "predicate", "object"))
            if store.add(s, p, o):
                added += 1
            else:
                skipped += 1
    print(f"{path}: {added} added, {skipped} duplicate(s) skipped")
```

Chạy bằng `step2.py`, cố ý nạp file hai lần:

```python
from store import TripleStore, load_csv

kb = TripleStore()
load_csv(kb, "facts.csv")
load_csv(kb, "facts.csv")          # load the same file twice
print("facts:", len(kb))
print("subjects:", len(kb.spo), "| predicates:", sorted(kb.pos))
```

**Output:**

```text
facts.csv: 30 added, 0 duplicate(s) skipped
facts.csv: 0 added, 30 duplicate(s) skipped
facts: 30
subjects: 12 | predicates: ['hasGenre', 'publishedIn', 'shelvedOn', 'type', 'writtenBy']
```

**Để ý:** lần nạp thứ hai không thêm được gì. Cũng không có schema nào cả: năm predicate kia tồn tại chỉ vì có dòng dữ liệu dùng tới.

## 3. Hỏi xem quanh một node có gì

**Code.** Thêm vào `store.py` một hàm tra theo mẫu và một hàm in `neighbours()`. `None` nghĩa là "gì cũng được". Hàm tự chọn index dựa vào những vị trí bạn đã điền.

Quy tắc chọn rất gọn. Biết subject thì đi từ `spo`. Chỉ biết object thì đi từ `osp`. Chỉ biết predicate thì đi từ `pos`.

```python
def match(store, s=None, p=None, o=None):
    """Yield every triple that fits the pattern. None means 'anything'."""
    if s is not None:                                 # start from spo
        for p2 in ([p] if p is not None else list(store.spo.get(s, {}))):
            for o2 in store.spo.get(s, {}).get(p2, ()):
                if o is None or o == o2:
                    yield (s, p2, o2)
    elif o is not None:                               # start from osp
        for s2, preds in store.osp.get(o, {}).items():
            for p2 in preds:
                if p is None or p == p2:
                    yield (s2, p2, o)
    elif p is not None:                               # start from pos
        for o2, subjects in store.pos.get(p, {}).items():
            for s2 in subjects:
                yield (s2, p, o2)
    else:
        for s2 in list(store.spo):
            yield from match(store, s=s2)

def neighbours(store, node):
    out = sorted(match(store, s=node))
    inc = sorted(match(store, o=node))
    print(f"{node}: {len(out)} out, {len(inc)} in")
    for _, p, o in out:
        print(f"  --{p}--> {o}")
    for s, p, _ in inc:
        print(f"  <--{p}-- {s}")
```

Sau đó chạy `step3.py`:

```python
from store import TripleStore, load_csv, match, neighbours

kb = TripleStore()
load_csv(kb, "facts.csv")
print("fantasy books:", sorted(s for s, _, _ in match(kb, p="hasGenre", o="fantasy")))
print("anything about 1965:", sorted(match(kb, o="1965")))
neighbours(kb, "neil_gaiman")
neighbours(kb, "fantasy")
```

**Output:**

```text
facts.csv: 30 added, 0 duplicate(s) skipped
fantasy books: ['american_gods', 'good_omens', 'the_hobbit']
anything about 1965: [('dune', 'publishedIn', '1965')]
neil_gaiman: 1 out, 2 in
  --type--> Author
  <--writtenBy-- american_gods
  <--writtenBy-- good_omens
fantasy: 2 out, 3 in
  --shelvedOn--> shelf_b
  --type--> Genre
  <--hasGenre-- american_gods
  <--hasGenre-- good_omens
  <--hasGenre-- the_hobbit
```

**Để ý:** các cạnh đi vào lấy thẳng từ `osp`, không phải quét cả 30 fact. Nếu chỉ có một bảng khoá theo sách, muốn biết "cái gì trỏ vào neil_gaiman" thì phải đọc từng dòng.

## Lỗi hay gặp: mỗi thuộc tính chỉ giữ một giá trị

Cách nhiều người thử đầu tiên là dict lồng nhau: `books[subject][predicate] = object`.

```python
import csv

books = {}
with open("facts.csv", newline="") as f:
    for row in csv.DictReader(f):
        books.setdefault(row["subject"], {})[row["predicate"]] = row["object"]  # BUG

print("good_omens writtenBy:", books["good_omens"]["writtenBy"])
print("facts kept:", sum(len(props) for props in books.values()), "of 30")
```

**Output:**

```text
good_omens writtenBy: neil_gaiman
facts kept: 29 of 30
```

**Cách sửa:** cho chỗ chứa object là một set, như `TripleStore` đang làm. Ở đây tác giả thứ hai đã âm thầm ghi đè tác giả thứ nhất, không có lỗi nào báo ra.

## Tóm tắt

- Triple là một fact: (subject, predicate, object). Graph chỉ là một tập các triple.
- Ba index (`spo`, `pos`, `osp`) cho phép bắt đầu tra cứu từ vị trí nào cũng được.
- Dùng set thì thuộc tính nhiều giá trị chạy đúng, và tự khử trùng lặp.

**Thử ngay:** đoán xem `neighbours(kb, "shelf_b")` in ra gì rồi mới chạy. Có thấy `the_hobbit` không?

## Tự kiểm tra

1. Vì sao `neighbours(kb, "shelf_b")` không liệt kê cuốn sách nào?
2. Sau khi nạp CSV, bạn gọi `kb.add("dune", "publishedIn", 1965)` với số nguyên. `len(kb)` thành bao nhiêu?
3. `match(kb, p="writtenBy")` đọc index nào?

<details><summary>Xem đáp án</summary>

1. Sách nối với thể loại, thể loại mới nối với kệ. `shelf_b` chỉ có một cạnh đi vào, từ `fantasy`. Đi qua hai bước là việc của truy vấn mẫu đồ thị ở Phần 5.
2. 31. Số nguyên `1965` khác chuỗi `"1965"`, nên store coi đó là một fact mới. Giá trị có kiểu (literal) sẽ quay lại khi đọc file Turtle ở Phần 4.
3. `pos`, vì chỉ có predicate được điền. Hàm duyệt các object của `writtenBy` rồi trả ra từng subject.

</details>

**Đọc thêm:** RDF, chuẩn W3C cho triple, đang lên phiên bản 1.2. Hai tài liệu Concepts và Semantics đã thành Candidate Recommendation trong năm 2026 ([RDF 1.2 có gì mới](https://www.w3.org/TR/rdf12-new/)). Phần 8 sẽ tự dựng tính năng chính của nó: nói về một phát biểu.

*Bài tiếp theo — Phần 2: Taxonomy, thesaurus, ontology: mỗi loại trả lời được gì.*
