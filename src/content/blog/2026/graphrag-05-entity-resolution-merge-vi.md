---
title: 'Entity resolution: gộp thực thể trùng'
description: 'Gom mọi cái tên model đã viết, chỉ so các tên cùng block bằng Jaro-Winkler, gộp các cặp khớp bằng union-find, rồi chấm cluster với bộ đáp án gold. 18 mention gộp còn 11 thực thể, pairwise F1 1,00; hạ threshold xuống 0,85 thì F1 tụt còn 0,83. Python stdlib, output thật.'
date: 2026-12-25
category: AI
tags: [graphrag, entity-resolution, knowledge-graph, evaluation]
lang: vi
translationKey: graphrag-05-entity-resolution-merge
series: graphrag
part: 5
draft: true
---

Ở phần Thử ngay của Phần 4, bạn tự tay đổi "Pellinor" thành "Pellinor Cycles". Bốn tài liệu mới còn viết "Pellinor Cycles Ltd", "PELLINOR CYCLES", và có thêm một hãng đối thủ tên "Pellmarsh Cycles". Bài này để chương trình tự quyết tên nào cùng một công ty, rồi dùng bộ đáp án gold để kiểm. Cần sẵn các file của Phần 4.

## Bạn sẽ dựng được gì

Mười tám cái tên gộp lại còn mười một thực thể. Điểm pairwise cho thấy chỉ những tên đúng mới bị gộp:

```text
18 mentions -> 11 entities
  MERGE ['Amberlune Power', 'Amberlune Power Co.']
  MERGE ['Corvane Cells', 'Corvane Cells Inc']
  MERGE ['Kestrel', 'Kestrel e-bike']
  MERGE ['PELLINOR CYCLES', 'Pellinor', 'Pellinor Cycles', 'Pellinor Cycles Ltd']
  MERGE ['Port Ellery', 'Pt. Ellery']
…
threshold entities merged-pairs correct    P    R   F1
     0.88       11           10      10 1.00 1.00 1.00
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Mention** | Một cách viết của một cái tên, đúng như model đã viết, kèm type. |
| **Entity resolution** | Xác định các mention nào cùng chỉ một thứ ngoài đời, rồi gộp chúng lại. |
| **Blocking** | Chỉ so những mention có chung một khoá rẻ, thay vì so mọi cặp. |
| **Jaro-Winkler** | Điểm giống nhau giữa hai chuỗi, từ 0 tới 1, cộng thêm khi hai chuỗi chung phần đầu. |
| **Union-find** | Cấu trúc gộp nhóm: A khớp B, B khớp C thì cả ba vào chung một nhóm. |

Toàn bộ lượt chạy, số liệu lấy từ các output bên dưới:

```mermaid
flowchart LR
  D["12 tài liệu<br/>d1 tới d12"] -- "MockLLM, 23 triple" --> M["mentions.py<br/>18 mention"]
  M -- "153 cặp có thể so" --> B["block()<br/>cùng type + chữ cái đầu"]
  B -- "14 cặp" --> J["jaro_winkler()"]
  J -- "10 cặp đạt từ 0,88" --> U["UnionFind"]
  U -- "11 thực thể" --> S["er_score.py<br/>P 1,00, R 1,00, F1 1,00"]
```

## 1. Gom mọi cái tên model đã viết

**Input.** Bốn tài liệu mới, từ d9 tới d12, cùng câu trả lời soạn sẵn của model cho từng tài liệu. Lưu thành `corpus_more.py`:

```python
# Four more docs that name the same companies in other ways, plus the model's replies
DOCS2 = {
    "d9":  "Pellinor Cycles Ltd opened a second plant in Pt. Ellery.",
    "d10": "PELLINOR CYCLES says the Kestrel e-bike uses cells from Amberlune Power Co.",
    "d11": "Pellmarsh Cycles, a rival bike maker, builds its frames in Saltmere.",
    "d12": "The Swift is a road bike from Pellmarsh Cycles. Its battery comes from Corvane Cells Inc.",
}
REPLIES2 = [
    '{"triples": [{"s": "Pellinor Cycles Ltd", "r": "plant_in", "o": "Pt. Ellery"}]}',
    '{"triples": [{"s": "Kestrel e-bike", "r": "made_by", "o": "PELLINOR CYCLES"}, '
    '{"s": "Kestrel e-bike", "r": "battery_from", "o": "Amberlune Power Co."}]}',
    '{"triples": [{"s": "Pellmarsh Cycles", "r": "plant_in", "o": "Saltmere"}]}',
    '{"triples": [{"s": "Swift", "r": "made_by", "o": "Pellmarsh Cycles"}, '
    '{"s": "Swift", "r": "battery_from", "o": "Corvane Cells Inc"}]}',
]
```

**Code.** MockLLM đóng vai model để bạn chạy được không cần key. Thay bằng client thật thì chỉ đổi hàm `complete()`. Type của mention suy ra từ relation: subject của `made_by` là Product, object là Company. Lưu thành `mentions.py`:

```python
from corpus import DOCS
from corpus_more import DOCS2, REPLIES2
from canned import REPLIES
from mock_llm import MockLLM
from llm_extract import extract_llm
from validate import SCHEMA

def collect():
    """Every distinct (name, type) the model wrote. Type comes from the relation's domain/range."""
    triples = extract_llm(MockLLM(REPLIES + REPLIES2), {**DOCS, **DOCS2})
    seen = {}
    for s, r, o, src in triples:
        rel = SCHEMA["relations"].get(r)
        if rel is None:
            continue                      # Part 4 rejects these anyway
        for name, typ in [(s, rel["domain"]), (o, rel["range"])]:
            if name != "none":            # d8's "no battery" is not a name
                seen.setdefault((name, typ), src)
    return triples, seen

if __name__ == "__main__":
    triples, seen = collect()
    print(len(triples), "triples,", len(seen), "distinct mentions")
    for (name, typ), src in sorted(seen.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        print(f"  {typ:8} {name:22} first in {src}")
```

**Output** của `python3 mentions.py`:

```text
23 triples, 18 distinct mentions
  City     Port Ellery            first in d2
  City     Pt. Ellery             first in d9
  City     Saltmere               first in d4
…
  Company  PELLINOR CYCLES        first in d10
  Company  Pellinor               first in d8
  Company  Pellinor Cycles        first in d1
  Company  Pellinor Cycles Ltd    first in d9
  Company  Pellmarsh Cycles       first in d11
…
  Product  Kestrel                first in d1
  Product  Kestrel e-bike         first in d10
…
```

**Để ý:** có năm mention Company bắt đầu bằng "Pell". Bốn cái là cùng một công ty. Pellmarsh Cycles là công ty khác.

## 2. Chia block, rồi chỉ chấm các cặp có khả năng khớp

**Code.** `normalize()` đổi về chữ thường, thay dấu câu bằng khoảng trắng và bỏ hậu tố pháp lý. `block()` chỉ ghép cặp các tên cùng type và cùng chữ cái đầu. Lưu thành `resolve.py`:

```python
import re
from collections import defaultdict
from itertools import combinations

SUFFIXES = {"ltd", "inc", "co"}

def normalize(name):
    words = re.sub(r"[^a-z0-9 ]", " ", name.lower()).split()
    return " ".join(w for w in words if w not in SUFFIXES)

def block(mentions):
    """Only compare names of the same type that start with the same letter."""
    blocks = defaultdict(list)
    for name, typ in mentions:
        blocks[(typ, normalize(name)[0])].append(name)
    return [p for names in blocks.values() for p in combinations(sorted(names), 2)]

def jaro(a, b):
    if a == b:
        return 1.0
    window = max(len(a), len(b)) // 2 - 1
    used, ma = [False] * len(b), []
    for i, ch in enumerate(a):
        for j in range(max(0, i - window), min(len(b), i + window + 1)):
            if not used[j] and b[j] == ch:
                used[j] = True
                ma.append(ch)
                break
    if not ma:
        return 0.0
    mb = [b[j] for j in range(len(b)) if used[j]]
    t = sum(x != y for x, y in zip(ma, mb)) / 2
    m = len(ma)
    return (m / len(a) + m / len(b) + (m - t) / m) / 3

def jaro_winkler(a, b, p=0.1):
    j = jaro(a, b)
    prefix = 0
    for x, y in zip(a[:4], b[:4]):
        if x != y:
            break
        prefix += 1
    return j + prefix * p * (1 - j)

if __name__ == "__main__":
    from mentions import collect
    _, seen = collect()
    n = len(seen)
    pairs = block(seen)
    print(f"{n} mentions: {n * (n - 1) // 2} pairs without blocking, {len(pairs)} with")
    for a, b in sorted(pairs, key=lambda p: -jaro_winkler(normalize(p[0]), normalize(p[1]))):
        print(f"  {jaro_winkler(normalize(a), normalize(b)):.3f}  {a!r:22} {b!r}")
```

**Output** của `python3 resolve.py`:

```text
18 mentions: 153 pairs without blocking, 14 with
  1.000  'PELLINOR CYCLES'      'Pellinor Cycles'
  1.000  'PELLINOR CYCLES'      'Pellinor Cycles Ltd'
  1.000  'Pellinor Cycles'      'Pellinor Cycles Ltd'
  1.000  'Amberlune Power'      'Amberlune Power Co.'
  1.000  'Corvane Cells'        'Corvane Cells Inc'
  0.945  'Port Ellery'          'Pt. Ellery'
  0.907  'PELLINOR CYCLES'      'Pellinor'
  0.907  'Pellinor'             'Pellinor Cycles'
  0.907  'Pellinor'             'Pellinor Cycles Ltd'
  0.900  'Kestrel'              'Kestrel e-bike'
  0.852  'PELLINOR CYCLES'      'Pellmarsh Cycles'
  0.852  'Pellinor Cycles'      'Pellmarsh Cycles'
  0.852  'Pellinor Cycles Ltd'  'Pellmarsh Cycles'
  0.788  'Pellinor'             'Pellmarsh Cycles'
```

**Để ý:** cặp đúng thấp nhất được 0,900, cặp sai cao nhất được 0,852. Chọn threshold nằm giữa hai số này là tách được. Nhờ blocking, số lần so giảm từ 153 xuống 14.

## 3. Gộp bằng union-find và chấm với gold

**Code.** Lưu thành `cluster.py`. `resolve()` gộp mọi cặp trong block có điểm từ threshold trở lên. `rewrite()` thay tên trong các triple bằng cách viết được dùng nhiều nhất của cluster.

```python
from resolve import normalize, block, jaro_winkler

class UnionFind:
    def __init__(self, items):
        self.parent = {x: x for x in items}

    def find(self, x):
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]   # path halving
            x = self.parent[x]
        return x

    def union(self, a, b):
        self.parent[self.find(a)] = self.find(b)

def resolve(mentions, threshold=0.88):
    uf = UnionFind([name for name, _ in mentions])
    for a, b in block(mentions):
        if jaro_winkler(normalize(a), normalize(b)) >= threshold:
            uf.union(a, b)
    clusters = {}
    for name, _ in mentions:
        clusters.setdefault(uf.find(name), []).append(name)
    return sorted(sorted(c) for c in clusters.values())

def rewrite(triples, clusters):
    """Replace every name with its cluster's most-used spelling."""
    uses = {}
    for s, _, o, _ in triples:
        for n in (s, o):
            uses[n] = uses.get(n, 0) + 1
    canon = {n: max(c, key=lambda m: (uses.get(m, 0), len(m))) for c in clusters for n in c}
    return [(canon.get(s, s), r, canon.get(o, o), src) for s, r, o, src in triples]

if __name__ == "__main__":
    from mentions import collect
    triples, seen = collect()
    clusters = resolve(seen)
    print(len(seen), "mentions ->", len(clusters), "entities")
    for c in clusters:
        if len(c) > 1:
            print("  MERGE", c)
    for old, new in zip(triples, rewrite(triples, clusters)):
        if old != new:
            print(f"  {old[3]:3} {old[:3]} -> {new[:3]}")
```

**Output** của `python3 cluster.py`, phần nằm sau các dòng MERGE ở mục "Bạn sẽ dựng được gì":

```text
  d8  ('Tern', 'made_by', 'Pellinor') -> ('Tern', 'made_by', 'Pellinor Cycles')
  d9  ('Pellinor Cycles Ltd', 'plant_in', 'Pt. Ellery') -> ('Pellinor Cycles', 'plant_in', 'Port Ellery')
  d10 ('Kestrel e-bike', 'made_by', 'PELLINOR CYCLES') -> ('Kestrel', 'made_by', 'Pellinor Cycles')
  d10 ('Kestrel e-bike', 'battery_from', 'Amberlune Power Co.') -> ('Kestrel', 'battery_from', 'Amberlune Power')
  d12 ('Swift', 'battery_from', 'Corvane Cells Inc') -> ('Swift', 'battery_from', 'Corvane Cells')
```

**Code.** Bộ đáp án gán mỗi mention cho một thực thể thật. Cách chấm pairwise đếm các cặp mention bị xếp chung một cluster. Lưu thành `er_score.py`:

```python
from itertools import combinations
from mentions import collect
from cluster import resolve

# The answer key: mention -> the real-world entity it names
GOLD_ENTITY = {
    "Pellinor Cycles": "E1", "Pellinor": "E1", "Pellinor Cycles Ltd": "E1", "PELLINOR CYCLES": "E1",
    "Pellmarsh Cycles": "E2",
    "Amberlune Power": "E3", "Amberlune Power Co.": "E3",
    "Corvane Cells": "E4", "Corvane Cells Inc": "E4",
    "Port Ellery": "E5", "Pt. Ellery": "E5", "Saltmere": "E6",
    "Kestrel": "E7", "Kestrel e-bike": "E7",
    "Heron": "E8", "Tern": "E9", "Swift": "E10", "Ilse Marten": "E11",
}

def same_pairs(clusters):
    return {p for c in clusters for p in combinations(sorted(c), 2)}

def pairwise(clusters):
    gold = {}
    for name, eid in GOLD_ENTITY.items():
        gold.setdefault(eid, []).append(name)
    pred, true = same_pairs(clusters), same_pairs(gold.values())
    tp = len(pred & true)
    p = tp / len(pred) if pred else 0.0
    r = tp / len(true)
    return len(pred), tp, p, r, 2 * p * r / (p + r) if p + r else 0.0

if __name__ == "__main__":
    _, seen = collect()
    print("threshold entities merged-pairs correct    P    R   F1")
    for th in [0.95, 0.88, 0.85]:
        clusters = resolve(seen, th)
        n, tp, p, r, f1 = pairwise(clusters)
        print(f"{th:9.2f} {len(clusters):8} {n:12} {tp:7} {p:.2f} {r:.2f} {f1:.2f}")
```

**Output** của `python3 er_score.py`:

```text
threshold entities merged-pairs correct    P    R   F1
     0.95       14            5       5 1.00 0.50 0.67
     0.88       11           10      10 1.00 1.00 1.00
     0.85       10           14      10 0.71 1.00 0.83
```

**Để ý:** threshold cao chỉ làm mất recall, vì không có gì bị gộp sai. Threshold thấp làm mất precision. Mục dưới cho thấy chuyện đó làm hỏng graph ra sao.

## Lỗi hay gặp: threshold thấp tới mức gộp nhầm hai công ty

Hạ threshold xuống 0,85 rồi giữ nguyên các cluster. Lưu thành `low_threshold.py`:

```python
from mentions import collect
from cluster import resolve, rewrite

triples, seen = collect()
clusters = resolve(seen, threshold=0.85)
for c in clusters:
    if "Pellmarsh Cycles" in c:
        print("MERGE", c)
for t in rewrite(triples, clusters):
    if t[3] in ("d11", "d12") and t[1] in ("made_by", "plant_in"):
        print(t)
```

**Output:**

```text
MERGE ['PELLINOR CYCLES', 'Pellinor', 'Pellinor Cycles', 'Pellinor Cycles Ltd', 'Pellmarsh Cycles']
('Pellinor Cycles', 'plant_in', 'Saltmere', 'd11')
('Swift', 'made_by', 'Pellinor Cycles', 'd12')
```

**Để ý:** graph giờ nói Pellinor sản xuất chiếc Swift và có nhà máy ở Saltmere. Cả hai đều sai. Câu trả lời nào dựa vào node này cũng mang theo lỗi đó. "Pellmarsh" so với "Pellinor" chỉ được 0,788. Nhưng union-find nối dây qua "Pellinor Cycles", cặp này được 0,852:

```mermaid
flowchart LR
  A["Pellinor"] -- "0,907" --- B["Pellinor Cycles"]
  B -- "1,000" --- C["Pellinor Cycles Ltd"]
  B -- "1,000" --- D["PELLINOR CYCLES"]
  B -.-|"0,852, gộp ở 0,85, không gộp ở 0,88"| E["Pellmarsh Cycles"]
  A -.-|"0,788"| E
```

**Cách sửa:** chọn threshold dựa trên bộ gold đã chấm điểm, đừng chọn theo cảm giác. Gộp sai làm hỏng sự kiện trong graph. Bỏ sót chỉ để lại một node trùng. Nên khi phân vân, cứ đặt threshold cao.

## Tóm tắt

- Blocking theo type và chữ cái đầu giảm số lần so từ 153 xuống 14, và không bỏ lỡ cặp đúng nào.
- Jaro-Winkler chấm điểm từng cặp tên đã normalize. Union-find biến các cặp khớp thành cluster, kể cả khi nối thành chuỗi.
- Chấm cluster theo kiểu pairwise với bộ gold. Ở 0,88 corpus này đạt F1 1,00. Ở 0,85, chỉ một lần gộp nhầm đã kéo F1 xuống 0,83.

**Thử ngay:** đặt threshold 0,91 trong `er_score.py`. Đoán trước những cặp đúng nào rớt ra và F1 mới, rồi mới chạy.

## Tự kiểm tra

1. Một tài liệu mới có model viết "The Kestrel". Tên này có gộp với "Kestrel" không?
2. Ở 0,95, recall là 0,50. Năm cặp đúng nào bị thiếu?

<details><summary>Xem đáp án</summary>

1. Không. Tên này normalize thành "the kestrel", rơi vào block Product chữ "t" cùng với Tern, nên không bao giờ được so với Kestrel. Sửa bằng cách bỏ chữ "the" ở đầu trong `normalize()`.
2. Ba cặp có "Pellinor" (0,907), cặp Port Ellery với Pt. Ellery (0,945), và cặp Kestrel với Kestrel e-bike (0,900).

</details>

**Đọc thêm:** điểm chuỗi không bắt được những bí danh ít chữ chung, ví dụ tên cũ của một công ty. Các trường hợp đó cần đặc trưng ngữ cảnh (hàng xóm chung trong graph) hoặc nhờ LLM phán từng cặp. Series này dừng ở mức so chuỗi.

*Bài tiếp theo — Phần 6: Phát hiện community và tóm tắt.*
