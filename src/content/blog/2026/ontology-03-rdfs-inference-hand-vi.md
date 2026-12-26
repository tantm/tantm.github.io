---
title: 'Tự cài suy luận RDFS'
description: 'Viết bốn luật entailment cốt lõi của RDFS theo W3C (rdfs2, rdfs3, rdfs9, rdfs11) thành các generator Python nhỏ, rồi cho chạy lặp trên dữ liệu hiệu sách tới khi một vòng không thêm gì. Output thật cho thấy 25 fact mới qua ba vòng.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, rdfs, reasoning, python]
lang: vi
translationKey: ontology-03-rdfs-inference-hand
series: ontology-engineers
part: 3
draft: true
---

Ở Phần 2, mỗi lần gọi `types_of` là một lần tính lại type, và toàn bộ logic nằm gọn trong một hàm. Bài này thay hàm đó bằng bốn luật có tên, cộng một vòng lặp ghi hẳn fact suy ra vào store, mỗi fact một lần. Cần có sẵn `store.py`, `facts.csv`, `levels.py` và `ask.py` từ Phần 1 và 2.

## Bạn sẽ dựng được gì

File `reason.py` chạy các luật theo từng vòng, dừng khi không còn gì mới:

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

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Entailment rule** | "Store có các triple này thì cũng ngầm có triple kia." W3C đặt tên cho từng luật RDFS, ví dụ `rdfs9`. |
| **Forward chaining** | Áp luật lên dữ liệu đang có, thêm kết quả vào, rồi lặp lại. Ngược lại là backward chaining: đi từ câu hỏi về. |
| **Round** (vòng) | Một lượt chạy mọi luật trên store, đúng như lúc vòng bắt đầu. |
| **Fixpoint** | Vòng mà không luật nào sinh được fact store chưa có. Vòng lặp dừng ở đây. |
| **Closure** | Fact đã ghi cộng mọi fact suy ra, tính tới lúc chạm fixpoint. |

Trong series này, `type` là viết tắt của `rdf:type`, còn `subClassOf`, `domain`, `range` là bản `rdfs:` của chúng. Prefix sẽ quay lại cùng Turtle ở Phần 4.

## 1. Bốn luật, mỗi luật một generator

**Input.** Bốn luật lấy từ bảng ở mục 9.2.1 của [RDF Semantics](https://www.w3.org/TR/rdf11-mt/#patterns-of-rdfs-entailment-informative) (W3C):

| Luật | Nếu store có | Thì thêm |
|---|---|---|
| `rdfs2` | `p domain C` và `s p o` | `s type C` |
| `rdfs3` | `p range C` và `s p o` | `o type C` |
| `rdfs9` | `X subClassOf Y` và `z type X` | `z type Y` |
| `rdfs11` | `X subClassOf Y` và `Y subClassOf Z` | `X subClassOf Z` |

Ontology ở Phần 2 chỉ có chuỗi class dài một bậc, nên `rdfs11` sẽ không có việc gì làm. `shop.py` thêm một bậc nữa:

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
  SG -. "vòng 2, rdfs9: type Work, type Product" .-> W
```

**Code.** `rules.py` biến mỗi dòng của bảng thành một generator dựa trên `match` của Phần 1. Hàm `has` tra một fact mà không để `defaultdict` tự tạo entry rỗng:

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

`step1.py` chạy mỗi luật một lần rồi đếm xem bao nhiêu fact thật sự mới:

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

**Để ý:** `rdfs3` khớp bảy lần mà không thêm được gì, vì file CSV đã ghi sẵn mọi Author và Genre. Luật chỉ xác nhận lại fact đã có là chuyện bình thường.

## 2. Lặp tới khi một vòng không thêm gì

**Code.** `reason.py` gom kết quả của cả vòng trước, hết vòng mới ghi vào store. Nhờ vậy không luật nào đọc phải fact vừa sinh trong cùng vòng. Hàm `show` gom nhóm output cho vừa màn hình:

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

**Output:** chính là khối ở đầu bài, kết thúc bằng:

```text
round 3: 0 new
fixpoint after 3 round(s), 25 facts derived
facts after:  74
```

```mermaid
flowchart LR
  R0["ban đầu: 49 fact"] -- "vòng 1: +13, vd small_gods type Book" --> R1["62 fact"]
  R1 -- "vòng 2: +12, vd small_gods type Work" --> R2["74 fact"]
  R2 -- "vòng 3: +0" --> FP["fixpoint: closure"]
```

**Để ý:** `small_gods type Work` chỉ xuất hiện ở vòng 2. Nó cần `small_gods type Book`, mà fact này do `rdfs2` sinh ra ở vòng 1.

## 3. Truy vấn giờ chỉ là tra cứu

**Code.** `step3.py` so hàm của Phần 2 với một lần tra trên store đã closure, rồi chạy bộ suy luận thêm lần nữa:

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

**Để ý:** kết quả khớp với Phần 2. Khác ở chỗ giờ mọi đoạn code đọc store đều thấy, chứ không riêng ai gọi `types_of`. Chạy lần hai không thêm gì, nên sau mỗi lần nạp dữ liệu cứ chạy lại thoải mái.

## Lỗi hay gặp: tưởng chạy một lượt là đủ

Dễ nghĩ rằng chạy các luật một lần rồi giữ kết quả là xong. `mistake.py`:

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

**Cách sửa:** lặp tới khi một vòng không thêm gì. Chạy một lượt chỉ dừng ở 62 trên 74 fact. Báo cáo đếm Agent sẽ ra 0 mà không có lỗi nào hiện lên.

## Tóm tắt

- Mỗi luật RDFS nhận hai mẫu triple và sinh ra một triple. Bốn generator là đủ phần lõi của RDFS.
- Forward chaining lặp các luật tới fixpoint, vì output của luật này là input của luật khác.
- Có closure rồi thì truy vấn chỉ là gọi `match`. Phần suy luận đã làm xong một lần, ngay lúc nạp dữ liệu.

**Thử ngay:** thêm `("Product", "subClassOf", "Thing")` vào `SHOP`. Đoán trước sẽ mất mấy vòng rồi mới chạy `forward_chain`.

## Tự kiểm tra

1. Vì sao `small_gods type Work` không có ở vòng 1?
2. Luật nào sinh ra `Author subClassOf Agent`, từ hai triple nào?
3. Thêm lại lỗi gõ nhầm của Phần 2, `("fantasy", "writtenBy", "neil_gaiman")`. Bộ suy luận giờ nói gì về `fantasy`?

<details><summary>Xem đáp án</summary>

1. `rdfs9` cần `small_gods type Book` có sẵn trong store. Fact đó sinh ra ở vòng 1 nhưng phải hết vòng 1 mới được ghi vào.
2. `rdfs11`, từ `Author subClassOf Person` và `Person subClassOf Agent`.
3. `rdfs2` biến nó thành `Book` ở vòng 1, rồi `rdfs9` thêm `Work` và `Product` ở vòng 2: tổng cộng 28 fact suy ra thay vì 25. Luật không bao giờ từ chối dữ liệu. Phần kiểm tra để dành cho SHACL ở Phần 7.

</details>

**Đọc thêm:** RDF 1.2 Semantics, hiện là Candidate Recommendation Draft, vẫn giữ nguyên tên các luật ([RDF 1.2 Semantics](https://www.w3.org/TR/rdf12-semantics/)). Bảng đầy đủ còn có luật cho `subPropertyOf` (`rdfs5`, `rdfs7`) và cho datatype. Mỗi vòng chạy lại mọi luật gọi là đánh giá "naive". Các reasoner lớn chỉ chạy lại luật trên những fact mới nhất.

*Bài tiếp theo — Phần 4: Đọc file Turtle.*
