---
title: 'Phát hiện community và tóm tắt'
description: 'Biến graph đã resolve ở Phần 5 thành cạnh có trọng số, chia graph đó thành các community bằng label propagation tất định, chấm cách chia bằng modularity, rồi để MockLLM viết một bản tóm tắt cho mỗi community. 11 node chia thành 2 community, modularity 0,369, và một bước kiểm gắn cờ bản tóm tắt nói lan ra ngoài. Python stdlib, output thật.'
date: 2026-12-25
category: AI
tags: [graphrag, community-detection, knowledge-graph, summarization]
lang: vi
translationKey: graphrag-06-community-detection-summaries
series: graphrag
part: 6
draft: true
---

Phần 5 để lại một graph sạch: 11 thực thể, không còn tên trùng. Có những câu hỏi không đi theo một đường nào cả, ví dụ "ở đây có mấy nhóm công ty chính?". Muốn trả lời, ta phải chia graph thành nhóm và viết vài dòng tóm tắt cho từng nhóm. Bài này tìm các nhóm đó, chấm điểm cách chia, rồi tóm tắt từng nhóm. Cần sẵn các file của Phần 5.

## Bạn sẽ dựng được gì

Hai community, một điểm số cho cách chia, và mỗi community một bản tóm tắt, kèm bước kiểm xem bản tóm tắt nhắc tới những ai:

```text
C0 (7): Amberlune Power, Heron, Ilse Marten, Kestrel, Pellinor Cycles, Port Ellery, Tern
C1 (4): Corvane Cells, Pellmarsh Cycles, Saltmere, Swift
modularity: 0.369
…
C0 'Pellinor Cycles and its bikes': 12 facts in, cites ['d1', 'd2', 'd3', 'd9']
C1 'Corvane Cells and the Saltmere makers': 5 facts in, cites ['d4', 'd11', 'd12']
  FLAG summary names 'Heron', which is not in C1
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Community** | Một nhóm node có nhiều cạnh nối với nhau, ít cạnh nối ra phần còn lại. |
| **Label propagation** | Mỗi node khởi đầu với nhãn riêng, rồi lấy nhãn mà hàng xóm mang nhiều nhất, lặp tới khi không còn gì đổi. |
| **Modularity** | Điểm của một cách chia: phần trọng số cạnh nằm trong community, trừ đi phần mà một graph ngẫu nhiên sẽ đặt vào đó. Trên 0,3 là chia rõ. |
| **Community summary** | Đoạn văn ngắn LLM viết từ các sự kiện bên trong một community. Câu hỏi tổng quát sẽ đọc các đoạn này thay vì đọc triple thô. |

Toàn bộ lượt chạy, số liệu lấy từ các output bên dưới:

```mermaid
flowchart LR
  T["Triple của Phần 5<br/>23 triple thô"] -- "lọc + rewrite, giữ 18" --> G["kg.py<br/>11 node, 12 cạnh"]
  G -- "danh sách kề có trọng số" --> L["label_propagation()<br/>3 vòng"]
  L -- "C0: 7 node, C1: 4 node" --> Q["modularity()<br/>0,369"]
  L -- "12 + 5 sự kiện bên trong" --> M["MockLLM<br/>2 bản tóm tắt"]
  M -- "1 tên nằm ngoài C1" --> F["gắn cờ Heron"]
```

## 1. Đổi triple đã resolve thành graph có trọng số

**Input.** 23 triple MockLLM viết cho d1 tới d12, cùng các cluster của Phần 5. Các bước lọc của Phần 4 chạy trước, nên `ceo_of`, `none` và triple chép sang d5 đã bị loại.

**Code.** Trọng số của một cạnh là số tài liệu nêu một sự kiện giữa hai node đó. Lưu thành `kg.py`:

```python
from collections import defaultdict
from corpus import DOCS
from corpus_more import DOCS2
from validate import SCHEMA
from mentions import collect
from cluster import resolve, rewrite

ALL_DOCS = {**DOCS, **DOCS2}

def clean(triples):
    """Part 4's gates for d1-d12: known relation, a real name, both names in the source doc."""
    return [(s, r, o, src) for s, r, o, src in triples
            if r in SCHEMA["relations"] and o != "none"
            and s in ALL_DOCS[src] and o in ALL_DOCS[src]]

def build():
    """Resolved triples -> undirected graph. Edge weight = number of docs that state it."""
    raw, seen = collect()
    triples = rewrite(clean(raw), resolve(seen))
    adj = defaultdict(lambda: defaultdict(int))
    for s, _, o, _ in set(triples):
        adj[s][o] += 1
        adj[o][s] += 1
    return triples, {n: dict(nb) for n, nb in adj.items()}

if __name__ == "__main__":
    triples, adj = build()
    edges = sorted({tuple(sorted((a, b))): w for a in adj for b, w in adj[a].items()}.items())
    print(len(triples), "triples ->", len(adj), "nodes,", len(edges), "edges")
    for (a, b), w in edges:
        print(f"  {w}  {a} -- {b}")
```

**Output** của `python3 kg.py`:

```text
18 triples -> 11 nodes, 12 edges
  2  Amberlune Power -- Kestrel
  1  Amberlune Power -- Port Ellery
  1  Corvane Cells -- Heron
  2  Corvane Cells -- Saltmere
  1  Corvane Cells -- Swift
  2  Heron -- Pellinor Cycles
  1  Ilse Marten -- Pellinor Cycles
  3  Kestrel -- Pellinor Cycles
  1  Pellinor Cycles -- Port Ellery
  2  Pellinor Cycles -- Tern
  1  Pellmarsh Cycles -- Saltmere
  1  Pellmarsh Cycles -- Swift
```

**Để ý:** cạnh Kestrel nối Pellinor Cycles nặng 3, vì d1, d3 và d10 đều nói vậy. Không có Phần 5 thì chữ "PELLINOR CYCLES" của d10 sẽ thành node thứ mười hai, mang cạnh riêng.

## 2. Label propagation tìm ra hai community

**Code.** Vòng lặp duyệt node theo thứ tự đã sắp xếp. Mỗi node đọc luôn nhãn mà hàng xóm vừa cập nhật trong vòng này. Khi hoà, node giữ nhãn hiện tại nếu nhãn đó nằm trong nhóm điểm cao nhất, không thì lấy nhãn nhỏ nhất theo bảng chữ cái. Cùng graph thì lần chạy nào cũng ra cùng kết quả. Lưu thành `communities.py`:

```python
from collections import defaultdict

def label_propagation(adj, max_rounds=20, verbose=False):
    """Every node starts as its own label, then takes the label with the most edge weight
    among its neighbours. Fixed order and tie-break make every run identical."""
    label = {n: n for n in adj}
    for rnd in range(1, max_rounds + 1):
        changed = 0
        for node in sorted(adj):                       # fixed visiting order
            score = defaultdict(int)
            for nb, w in adj[node].items():
                score[label[nb]] += w
            best = max(score.values())
            tied = sorted(l for l, s in score.items() if s == best)
            new = label[node] if label[node] in tied else tied[0]   # keep, else smallest
            if new != label[node]:
                label[node], changed = new, changed + 1
        if verbose:
            print(f"round {rnd}: {changed} labels changed")
        if changed == 0:
            break
    groups = defaultdict(list)
    for n, l in label.items():
        groups[l].append(n)
    return sorted((sorted(g) for g in groups.values()), key=lambda g: (-len(g), g))

def modularity(adj, communities):
    """Q = sum over communities of (inside weight / m) - (degree sum / 2m)^2."""
    m = sum(w for n in adj for w in adj[n].values()) / 2
    q = 0.0
    for c in communities:
        members = set(c)
        inside = sum(w for n in c for nb, w in adj[n].items() if nb in members) / 2
        degree = sum(w for n in c for w in adj[n].values())
        q += inside / m - (degree / (2 * m)) ** 2
    return q

if __name__ == "__main__":
    from kg import build
    _, adj = build()
    comms = label_propagation(adj, verbose=True)
    for i, c in enumerate(comms):
        print(f"C{i} ({len(c)}): {', '.join(c)}")
    print(f"modularity: {modularity(adj, comms):.3f}")
    print(f"one big community: {modularity(adj, [sorted(adj)]):.3f}")
    print(f"every node alone: {modularity(adj, [[n] for n in adj]):.3f}")
```

**Output** của `python3 communities.py`:

```text
round 1: 9 labels changed
round 2: 2 labels changed
round 3: 0 labels changed
C0 (7): Amberlune Power, Heron, Ilse Marten, Kestrel, Pellinor Cycles, Port Ellery, Tern
C1 (4): Corvane Cells, Pellmarsh Cycles, Saltmere, Swift
modularity: 0.369
one big community: 0.000
every node alone: -0.128
```

**Để ý:** hai mốc so sánh kẹp kết quả ở giữa. Dồn hết vào một nhóm cho điểm 0, tách mỗi node một nhóm thì dưới 0, còn cách chia vừa tìm ra đạt 0,369. Heron nằm ngay đường biên:

```mermaid
flowchart LR
  subgraph C0["C0: 7 node"]
    P["Pellinor Cycles"] --- |"3"| K["Kestrel"]
    P --- |"2"| H["Heron"]
    P --- |"2"| Te["Tern"]
    P --- |"1"| I["Ilse Marten"]
    P --- |"1"| PE["Port Ellery"]
    K --- |"2"| A["Amberlune Power"]
    A --- |"1"| PE
  end
  subgraph C1["C1: 4 node"]
    CC["Corvane Cells"] --- |"2"| S["Saltmere"]
    CC --- |"1"| Sw["Swift"]
    PM["Pellmarsh Cycles"] --- |"1"| S
    PM --- |"1"| Sw
  end
  H -.-|"1, chỉ có ở d6"| CC
```

Heron nối Pellinor Cycles với trọng số 2 (d3, d6), nối Corvane Cells với trọng số 1 (d6), nên Heron vào C0. GraphRAG của Microsoft làm bước này bằng [thuật toán Hierarchical Leiden](https://microsoft.github.io/graphrag/index/default_dataflow/): community nào lớn quá thì chia tiếp, tới khi đủ nhỏ. Label propagation làm cùng việc đó ở một tầng, với chưa tới 25 dòng code.

## 3. Mỗi community một bản tóm tắt, có bước kiểm

**Input.** Hai câu trả lời soạn sẵn. Câu cho C1 cố tình thêm một sự kiện không có trong prompt. Lưu thành `canned_summaries.py`:

```python
# What a model might return for C0 and C1, in order. C1 says one thing too many on purpose.
SUMMARY_REPLIES = [
    '{"title": "Pellinor Cycles and its bikes", '
    '"summary": "Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. '
    'The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.", '
    '"docs": ["d1", "d2", "d3", "d9"]}',
    '{"title": "Corvane Cells and the Saltmere makers", '
    '"summary": "Corvane Cells and Pellmarsh Cycles both build in Saltmere. '
    'Pellmarsh makes the Swift, whose battery comes from Corvane Cells, which also supplies the Heron.", '
    '"docs": ["d4", "d11", "d12"]}',
]
```

**Code.** MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi hàm `complete()`. Prompt chỉ chứa những sự kiện có cả hai đầu nằm trong community. `outsiders()` gắn cờ mọi tên khác trong graph mà bản tóm tắt nhắc tới. Lưu thành `summarize.py`:

```python
import json
from kg import build
from communities import label_propagation
from mock_llm import MockLLM
from canned_summaries import SUMMARY_REPLIES

def community_prompt(triples, members):
    """Only facts with both ends inside the community go into the prompt."""
    facts = sorted({(s, r, o, src) for s, r, o, src in triples if s in members and o in members},
                   key=lambda t: (int(t[3][1:]), t))
    lines = "\n".join(f"- [{src}] {s} {r} {o}" for s, r, o, src in facts)
    return ("Write a title and a 2-sentence summary of this group of entities.\n"
            'Reply with JSON only: {"title": ..., "summary": ..., "docs": [...]}\n'
            f"Facts:\n{lines}")

def outsiders(summary, members, all_nodes):
    """Graph names the summary mentions that are not in this community."""
    return [n for n in sorted(all_nodes - members) if n.split()[0] in summary]

if __name__ == "__main__":
    triples, adj = build()
    llm = MockLLM(SUMMARY_REPLIES, verbose=True)
    for i, c in enumerate(label_propagation(adj)):
        members = set(c)
        prompt = community_prompt(triples, members)
        if i == 0:
            print(prompt)
            print("---")
        report = json.loads(llm.complete(prompt))
        n_facts = prompt.count("\n- ")
        print(f"C{i} {report['title']!r}: {n_facts} facts in, cites {report['docs']}")
        for name in outsiders(report["summary"], members, set(adj)):
            print(f"  FLAG summary names {name!r}, which is not in C{i}")
```

**Output** của `python3 summarize.py`:

```text
Write a title and a 2-sentence summary of this group of entities.
Reply with JSON only: {"title": ..., "summary": ..., "docs": [...]}
Facts:
- [d1] Kestrel battery_from Amberlune Power
- [d1] Kestrel made_by Pellinor Cycles
- [d2] Amberlune Power plant_in Port Ellery
…
- [d10] Kestrel battery_from Amberlune Power
- [d10] Kestrel made_by Pellinor Cycles
---
model said: {"title": "Pellinor Cycles and its bikes", "summary": "Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.", "docs": ["d1", "d2", "d3", "d9"]}
C0 'Pellinor Cycles and its bikes': 12 facts in, cites ['d1', 'd2', 'd3', 'd9']
model said: {"title": "Corvane Cells and the Saltmere makers", "summary": "Corvane Cells and Pellmarsh Cycles both build in Saltmere. Pellmarsh makes the Swift, whose battery comes from Corvane Cells, which also supplies the Heron.", "docs": ["d4", "d11", "d12"]}
C1 'Corvane Cells and the Saltmere makers': 5 facts in, cites ['d4', 'd11', 'd12']
  FLAG summary names 'Heron', which is not in C1
```

**Để ý:** 12 + 5 = 17 trên 18 triple lọt vào prompt. Triple còn thiếu là cạnh d6 giữa Heron và Corvane Cells, cạnh này vắt qua hai community. Sự kiện đó đúng, nhưng prompt của C1 chưa từng chứa sự kiện này. Tức là model tự lấy thông tin này từ chỗ khác.

## Lỗi hay gặp: cập nhật mọi nhãn cùng một lúc

Bản viết đầu tiên hay gặp là cho mọi node đọc nhãn cũ, rồi đổi đồng loạt. Lưu thành `sync_lpa.py`:

```python
from collections import defaultdict
from kg import build
from communities import modularity

def sync_label_propagation(adj, max_rounds=6):
    """Wrong: every node reads the OLD labels, then all switch at once."""
    label = {n: n for n in adj}
    for rnd in range(1, max_rounds + 1):
        old = dict(label)
        for node in sorted(adj):
            score = defaultdict(int)
            for nb, w in adj[node].items():
                score[old[nb]] += w
            best = max(score.values())
            tied = sorted(l for l, s in score.items() if s == best)
            label[node] = old[node] if old[node] in tied else tied[0]
        print(f"round {rnd}: Kestrel={label['Kestrel']!r:18} Pellinor Cycles={label['Pellinor Cycles']!r}")
    groups = defaultdict(list)
    for n, l in label.items():
        groups[l].append(n)
    return list(groups.values())

_, adj = build()
comms = sync_label_propagation(adj)
print(len(comms), "communities, modularity", f"{modularity(adj, comms):.3f}")
```

**Output:**

```text
round 1: Kestrel='Pellinor Cycles'  Pellinor Cycles='Kestrel'
round 2: Kestrel='Kestrel'          Pellinor Cycles='Pellinor Cycles'
round 3: Kestrel='Pellinor Cycles'  Pellinor Cycles='Kestrel'
round 4: Kestrel='Kestrel'          Pellinor Cycles='Pellinor Cycles'
round 5: Kestrel='Pellinor Cycles'  Pellinor Cycles='Kestrel'
round 6: Kestrel='Kestrel'          Pellinor Cycles='Pellinor Cycles'
4 communities, modularity -0.289
```

**Để ý:** Kestrel và Pellinor Cycles là hàng xóm nặng ký nhất của nhau. Vì vậy hai node đổi nhãn cho nhau mỗi vòng và không bao giờ dừng. Cách chia lúc vòng lặp bị cắt còn thấp điểm hơn cả "mỗi node một nhóm".

**Cách sửa:** cập nhật tại chỗ, theo thứ tự cố định, như `communities.py`. Khi đó mỗi node thấy ngay nhãn hàng xóm vừa nhận trong vòng này, và lượt chạy kết thúc sau 3 vòng.

## Tóm tắt

- Đặt trọng số cạnh bằng số tài liệu nêu sự kiện đó, để sự kiện lặp lại kéo các node lại gần nhau.
- Label propagation với thứ tự duyệt và luật hoà cố định cho ra đúng 2 community ở mọi lần chạy. Modularity 0,369 cho thấy cách chia này có thật.
- Chỉ tóm tắt mỗi community từ các sự kiện bên trong community đó, và gắn cờ mọi tên đến từ bên ngoài.

**Thử ngay:** trong `communities.py`, trước khi gọi `label_propagation()`, đặt trọng số giữa Heron và Corvane Cells thành 3 theo cả hai chiều. Coi như có thêm hai tài liệu nói vậy. Đoán trước Heron sẽ về nhóm nào và modularity có tăng không, rồi mới chạy.

## Tự kiểm tra

1. Vì sao "một nhóm duy nhất" ra đúng 0 điểm?
2. Phần Thử ngay in ra gì?

<details><summary>Xem đáp án</summary>

1. Toàn bộ trọng số nằm bên trong, nên vế đầu bằng 1. Tổng bậc bằng đúng 2m, nên vế sau cũng bằng 1. 1 − 1 = 0.
2. Heron chuyển sang C1, nhóm này thành Corvane Cells, Heron, Pellmarsh Cycles, Saltmere, Swift. C0 còn 6 node, modularity tăng lên 0,395.

</details>

**Đọc thêm:** corpus thật cần community lồng trong community, để câu trả lời tổng quát chọn nhóm to hay nhóm nhỏ tuỳ câu hỏi. Cấu trúc nhiều tầng đó là thứ Leiden bổ sung; series này chỉ giữ một tầng.

*Bài tiếp theo — Phần 7: Local search và global search.*
