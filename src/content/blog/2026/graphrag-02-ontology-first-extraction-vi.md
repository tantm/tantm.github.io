---
title: 'Ontology trước: schema trích xuất'
description: 'Viết bốn competency question, suy ra entity type và relation từ đó, lưu thành schema.json rồi kiểm từng triple. Bảy triple của Phần 1 đều qua; bốn trên sáu triple viết ẩu bị loại kèm lý do. Python stdlib, output thật.'
date: 2026-12-25
category: AI
tags: [graphrag, ontology, knowledge-graph, schema]
lang: vi
translationKey: graphrag-02-ontology-first-extraction
series: graphrag
part: 2
draft: true
---

Bảy triple ở Phần 1 đều viết tay. Trước khi giao việc đó cho chương trình, cần chốt trước những type và relation nào được phép có. Bài này suy ra một schema nhỏ từ các câu hỏi mà graph phải trả lời được, rồi loại các triple vi phạm schema. Cần sẵn `corpus.py` và `graph.py` của Phần 1.

## Bạn sẽ dựng được gì

Một schema gồm bốn type và bốn relation, cùng một validator nói rõ vì sao từng triple xấu bị loại:

```text
PASS   ('Pellinor Cycles', 'founded_by', 'Ilse Marten') [d3]
REJECT ('Pellinor Cycles', 'made_by', 'Ilse Marten') [d3] -> subject 'Pellinor Cycles' is Company, made_by needs Product
REJECT ('Kestrel', 'battery_range', '70 km') [d5] -> unknown relation 'battery_range'
REJECT ('Saltmere', 'plant_in', 'Corvane Cells') [d7] -> subject 'Saltmere' is City, plant_in needs Company
PASS   ('Corvane Cells', 'plant_in', 'Saltmere') [d7]
REJECT ('Kestrel', 'made_by', 'Pellinor') [d1] -> object 'Pellinor' has no type
2/6 kept
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Ontology** | Danh sách đã thống nhất gồm các entity type và những relation được phép nối chúng. |
| **Competency question (CQ)** | Câu hỏi mà graph bắt buộc trả lời được. CQ quyết định cái gì được vào ontology. |
| **Domain / range** | Type bắt buộc của subject / type bắt buộc của object trong một relation. |
| **Validator** | Đoạn code đối chiếu triple với schema, giữ lại hoặc loại kèm lý do. |

## 1. Competency question chỉ ra từng bước nhảy

**Input.** Bắt đầu từ câu hỏi chứ không phải từ văn bản. CQ1 chính là câu hỏi của Phần 1, chỉ thay Kestrel bằng một sản phẩm X bất kỳ. Lưu thành `competency.py`:

```python
# Each competency question lists the hops it needs: (subject type, relation, object type)
CQS = {
    "CQ1": ("Which city hosts the factory of the company that makes product X's battery?",
            [("Product", "battery_from", "Company"), ("Company", "plant_in", "City")]),
    "CQ2": ("Who makes product X?",
            [("Product", "made_by", "Company")]),
    "CQ3": ("Who founded company Y?",
            [("Company", "founded_by", "Person")]),
    "CQ4": ("Which products get their battery from company Y?",
            [("Product", "battery_from", "Company")]),
}

if __name__ == "__main__":
    for cq, (text, hops) in CQS.items():
        print(f"{cq}: {text}")
        for s, r, o in hops:
            print(f"     {s} -{r}-> {o}")
```

**Output** khi chạy `python3 competency.py`:

```text
CQ1: Which city hosts the factory of the company that makes product X's battery?
     Product -battery_from-> Company
     Company -plant_in-> City
CQ2: Who makes product X?
     Product -made_by-> Company
CQ3: Who founded company Y?
     Company -founded_by-> Person
CQ4: Which products get their battery from company Y?
     Product -battery_from-> Company
```

**Để ý:** CQ4 không thêm relation mới, chỉ đi ngược cạnh `battery_from`, nên một cạnh dùng được cho cả hai câu hỏi.

## 2. Suy ra schema và lưu thành `schema.json`

**Code.** Lưu thành `make_schema.py`. Script gom mọi type và relation mà các CQ dùng tới. Nếu một tên relation xuất hiện với hai cặp domain/range khác nhau, script dừng ngay.

```python
import json
from competency import CQS

types, relations = set(), {}
for cq, (_, hops) in CQS.items():
    for s, r, o in hops:
        types |= {s, o}
        rel = relations.setdefault(r, {"domain": s, "range": o, "needed_by": []})
        assert (rel["domain"], rel["range"]) == (s, o), f"{r} used with two signatures"
        rel["needed_by"].append(cq)

schema = {"entity_types": sorted(types), "relations": dict(sorted(relations.items()))}
with open("schema.json", "w") as f:
    json.dump(schema, f, indent=2)

print("entity_types:", schema["entity_types"])
for name, rel in schema["relations"].items():
    print(f"  {rel['domain']:8} -{name}-> {rel['range']:8} needed_by={rel['needed_by']}")
```

**Output:**

```text
entity_types: ['City', 'Company', 'Person', 'Product']
  Product  -battery_from-> Company  needed_by=['CQ1', 'CQ4']
  Company  -founded_by-> Person   needed_by=['CQ3']
  Product  -made_by-> Company  needed_by=['CQ2']
  Company  -plant_in-> City     needed_by=['CQ1']
```

Vẽ schema đó ra hình. Cạnh nào cũng ghi CQ cần đến nó:

```mermaid
flowchart LR
  P[Product<br/>Kestrel, Heron, Tern] -- "battery_from (CQ1, CQ4)" --> C[Company<br/>Amberlune Power, Corvane Cells]
  P -- "made_by (CQ2)" --> C
  C -- "plant_in (CQ1)" --> Ci[City<br/>Port Ellery, Saltmere]
  C -- "founded_by (CQ3)" --> Pe[Person<br/>Ilse Marten]
```

**Để ý:** `needed_by` ghi lại lý do một relation tồn tại. Ai đó thêm tay một relation không có CQ nào đứng sau thì danh sách rỗng sẽ lộ ra ngay.

## 3. Bảy triple của Phần 1 đều qua

**Code.** Lưu thành `validate.py`. Một triple phải qua ba lớp kiểm: relation có trong schema, type của subject khớp domain, type của object khớp range. Tạm thời type của entity nằm trong một dict viết tay.

```python
import json

SCHEMA = json.load(open("schema.json"))

# Entity -> type, written by hand from corpus.py (Part 3 extracts them from text)
ENTITY_TYPE = {
    "Kestrel": "Product", "Heron": "Product", "Tern": "Product",
    "Pellinor Cycles": "Company", "Amberlune Power": "Company", "Corvane Cells": "Company",
    "Port Ellery": "City", "Saltmere": "City", "Ilse Marten": "Person",
}

def check(triple):
    s, r, o, src = triple
    rel = SCHEMA["relations"].get(r)
    if rel is None:
        return f"unknown relation {r!r}"
    for role, name, want in [("subject", s, rel["domain"]), ("object", o, rel["range"])]:
        got = ENTITY_TYPE.get(name)
        if got is None:
            return f"{role} {name!r} has no type"
        if got != want:
            return f"{role} {name!r} is {got}, {r} needs {want}"
    return None

def report(triples):
    kept = []
    for t in triples:
        reason = check(t)
        line = f"{'PASS  ' if reason is None else 'REJECT'} {t[:3]} [{t[3]}]"
        print(line if reason is None else f"{line} -> {reason}")
        if reason is None:
            kept.append(t)
    print(f"{len(kept)}/{len(triples)} kept")
    return kept

if __name__ == "__main__":
    from graph import TRIPLES
    report(TRIPLES)
```

**Output** khi chạy `python3 validate.py`:

```text
PASS   ('Kestrel', 'made_by', 'Pellinor Cycles') [d1]
PASS   ('Kestrel', 'battery_from', 'Amberlune Power') [d1]
PASS   ('Amberlune Power', 'plant_in', 'Port Ellery') [d2]
PASS   ('Heron', 'made_by', 'Pellinor Cycles') [d6]
PASS   ('Heron', 'battery_from', 'Corvane Cells') [d6]
PASS   ('Corvane Cells', 'plant_in', 'Saltmere') [d4]
PASS   ('Tern', 'made_by', 'Pellinor Cycles') [d8]
7/7 kept
```

**Để ý:** không triple nào trượt, vì người viết chúng đã nghĩ sẵn tới CQ1. Phép thử thật là các triple do một extractor ẩu sinh ra.

## 4. Bốn trên sáu triple viết ẩu bị loại

**Input.** Sáu triple mà một extractor cẩu thả có thể rút ra từ d1, d3, d5 và d7. Lưu thành `candidates.py`:

```python
from validate import report

# What a careless extractor might write from d1, d3, d5 and d7
CANDIDATES = [
    ("Pellinor Cycles", "founded_by", "Ilse Marten", "d3"),
    ("Pellinor Cycles", "made_by", "Ilse Marten", "d3"),
    ("Kestrel", "battery_range", "70 km", "d5"),
    ("Saltmere", "plant_in", "Corvane Cells", "d7"),
    ("Corvane Cells", "plant_in", "Saltmere", "d7"),
    ("Kestrel", "made_by", "Pellinor", "d1"),
]
if __name__ == "__main__":
    report(CANDIDATES)
```

**Output:** chính là khối ở mục "Bạn sẽ dựng được gì", dòng cuối là `2/6 kept`. Mỗi lớp kiểm bắt một kiểu lỗi khác nhau:

```mermaid
flowchart LR
  T["6 triple ứng viên"] --> R{"relation có trong schema?"}
  R -- "không: battery_range" --> X1["loại 1"]
  R -- "có: 5" --> D{"type subject = domain?"}
  D -- "không: Pellinor Cycles made_by,<br/>Saltmere plant_in" --> X2["loại 2"]
  D -- "có: 3" --> G{"type object = range?"}
  G -- "không: 'Pellinor' chưa có type" --> X3["loại 1"]
  G -- "có: 2" --> K["giữ founded_by, plant_in (nguồn d7)"]
```

**Để ý:** `'Pellinor'` vẫn là đúng công ty, chỉ bị viết tắt. Schema không sửa được lỗi này. Phần 5 sẽ gộp các bản trùng như vậy.

## Lỗi hay gặp: chỉ duyệt tên relation, bỏ qua domain và range

Một danh sách tên relation được phép trông giống schema lắm. Lưu thành `names_only.py`:

```python
import json
from candidates import CANDIDATES

ALLOWED = set(json.load(open("schema.json"))["relations"])  # names only, no domain/range
kept = [t for t in CANDIDATES if t[1] in ALLOWED]
for s, r, o, src in CANDIDATES:
    print("PASS  " if r in ALLOWED else "REJECT", (s, r, o))
print(f"{len(kept)}/{len(CANDIDATES)} kept")
```

**Output:**

```text
PASS   ('Pellinor Cycles', 'founded_by', 'Ilse Marten')
PASS   ('Pellinor Cycles', 'made_by', 'Ilse Marten')
REJECT ('Kestrel', 'battery_range', '70 km')
PASS   ('Saltmere', 'plant_in', 'Corvane Cells')
PASS   ('Corvane Cells', 'plant_in', 'Saltmere')
PASS   ('Kestrel', 'made_by', 'Pellinor')
5/6 kept
```

**Để ý:** cạnh bị lộn chiều "một thành phố có nhà máy đặt trong một công ty" đã lọt vào graph. Query xuất phát từ Corvane Cells không bao giờ chạm tới cạnh này. Graph giữ một sự kiện mà không câu hỏi nào dùng được.

**Cách sửa:** lưu domain và range cho từng relation rồi kiểm cả hai đầu, như `validate.py` đang làm.

## Tóm tắt

- Viết competency question trước. Mỗi bước nhảy trong câu hỏi thành một relation có type.
- `schema.json` lưu domain, range và các CQ đứng sau từng relation.
- Validator loại relation lạ, subject sai type, object chưa có type, và in lý do ra.

**Thử ngay:** thêm CQ5 "Trụ sở của công ty Y ở thành phố nào?" với bước nhảy `("Company", "plant_in", "City")`. Đoán xem `make_schema.py` có chấp nhận không, rồi chạy. Sau đó đổi thành `("Company", "plant_in", "Person")`.

## Tự kiểm tra

1. d5 nói pin chạy được 70 km. Sự kiện đó đúng, vậy sao `battery_range` vẫn bị loại?
2. Lớp kiểm nào sẽ chặn `("Heron", "plant_in", "Saltmere", "d6")`?

<details><summary>Xem đáp án</summary>

1. Không CQ nào hỏi về quãng đường pin, nên schema không có relation cho nó. Cần thì thêm CQ trước, relation sẽ theo sau.
2. Lớp kiểm domain: `plant_in` cần subject là Company, còn Heron là Product.

</details>

**Có gì mới (2026):** các bản draft [SHACL 1.2](https://www.w3.org/groups/wg/data-shapes/activity/2026/) của W3C đang chuẩn hoá đúng kiểu kiểm shape này cho RDF graph. Validator ngắn trong bài làm cùng việc đó trên tuple thường.

**Đọc thêm:** series này cố ý giữ schema phẳng. Phân cấp class (CargoBike là một Product) và cardinality (một hay nhiều người sáng lập) thuộc về một series ontology riêng.

*Bài tiếp theo — Phần 3: Extractor dựa trên luật làm mốc.*
