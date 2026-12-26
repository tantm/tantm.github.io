---
title: 'Vì sao vector RAG trượt câu hỏi nhiều bước'
description: 'Dựng corpus 8 tài liệu và một TF-IDF retriever khoảng 30 dòng, xem nó trả lời trượt một câu hỏi 2-hop, rồi trả lời đúng câu đó bằng một graph 7 triple có dẫn nguồn. Python stdlib, có output thật ở từng bước.'
date: 2026-12-25
category: AI
tags: [graphrag, rag, knowledge-graph, retrieval]
lang: vi
translationKey: graphrag-01-vector-rag-misses
series: graphrag
part: 1
draft: true
runnable: true
---

Series này dựng từng phần một pipeline RAG chạy trên knowledge graph, cuối khoá có eval. Phần 1 cho thấy vì sao cần nó: một retriever theo từ khoá trả lời trượt câu hỏi cần ghép hai sự kiện nằm ở hai tài liệu. Yêu cầu: biết Python cơ bản.

## Bạn sẽ dựng được gì

Cùng một câu hỏi, hỏi theo hai cách. Retriever trả về ba tài liệu, không tài liệu nào chứa đáp án. Graph đi theo hai cạnh và dẫn nguồn cả hai tài liệu.

```text
'Port Ellery' in top-3 context: False
'Saltmere' in top-3 context: True
----
answer: Port Ellery
  via Kestrel -battery_from-> Amberlune Power [d1]
  via Amberlune Power -plant_in-> Port Ellery [d2]
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **RAG** | Retrieval-Augmented Generation: lấy vài tài liệu, dán vào prompt, để model trả lời. |
| **TF-IDF** | Chấm điểm cao cho từ xuất hiện nhiều trong tài liệu này nhưng hiếm ở các tài liệu khác. |
| **Top-k** | k tài liệu có điểm cao nhất. Chỉ chúng được đưa tới model. |
| **Câu hỏi multi-hop** | Câu hỏi phải biết sự kiện A thì mới tìm được sự kiện B. |
| **Triple** | Một sự kiện dạng `(subject, relation, object)`, ví dụ `(Kestrel, battery_from, Amberlune Power)`. |

## 1. Tám tài liệu ngắn về xe đạp và pin

**Input.** Mọi công ty và địa danh ở đây đều là tên bịa. Lưu thành `corpus.py`, các phần sau sẽ dùng lại file này.

```python
DOCS = {
    "d1": "The Kestrel is an e-bike from Pellinor Cycles. Its battery pack is supplied by Amberlune Power.",
    "d2": "Amberlune Power builds its cells at a plant in Port Ellery, on the northern coast.",
    "d3": "Pellinor Cycles is a bike company founded by Ilse Marten. The company makes the Kestrel, Heron and Tern.",
    "d4": "Corvane Cells is a battery company. Its main factory is in Saltmere, a city of 80,000 people.",
    "d5": "Kestrel bike review: the battery lasts 70 km, and the bike folds for city commuting.",
    "d6": "The Heron is a cargo bike from Pellinor Cycles. Its battery comes from Corvane Cells.",
    "d7": "Saltmere city council approved a second factory for Corvane Cells.",
    "d8": "The Tern is a kids bike from Pellinor Cycles with no battery.",
}
QUESTION = "Which city hosts the factory of the company that makes the Kestrel bike's battery?"
```

Người đọc sẽ trả lời qua hai bước. d1 cho biết pin của Kestrel do Amberlune Power cung cấp. d2 cho biết nhà máy của Amberlune Power ở Port Ellery.

## 2. TF-IDF retriever trả về sai cả ba

**Code.** Lưu thành `retriever.py`. Script đổi chữ thường, bỏ stopword, gán trọng số TF-IDF cho từng từ rồi xếp hạng tài liệu theo cosine similarity.

```python
import math, re
from collections import Counter
from corpus import DOCS, QUESTION

STOP = {"the", "a", "an", "of", "is", "its", "in", "at", "on", "by", "from",
        "for", "and", "with", "that", "which", "s", "no", "to"}

def tokens(text):
    return [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP]

N = len(DOCS)
df = Counter(t for text in DOCS.values() for t in set(tokens(text)))
idf = {t: math.log(N / df[t]) + 1 for t in df}

def vector(text):
    tf = Counter(t for t in tokens(text) if t in idf)
    v = {t: c * idf[t] for t, c in tf.items()}
    norm = math.sqrt(sum(x * x for x in v.values())) or 1.0
    return {t: x / norm for t, x in v.items()}

INDEX = {doc_id: vector(text) for doc_id, text in DOCS.items()}

def search(query, k=3):
    q = vector(query)
    scores = {d: sum(q[t] * v.get(t, 0) for t in q) for d, v in INDEX.items()}
    return sorted(scores.items(), key=lambda x: -x[1])[:k]

if __name__ == "__main__":
    print("question:", QUESTION)
    print("query terms:", tokens(QUESTION))
    for rank, (d, s) in enumerate(search(QUESTION), 1):
        print(f"#{rank} {d} score={s:.3f}  {DOCS[d][:60]}")
```

**Output** khi chạy `python3 retriever.py`:

```text
question: Which city hosts the factory of the company that makes the Kestrel bike's battery?
query terms: ['city', 'hosts', 'factory', 'company', 'makes', 'kestrel', 'bike', 'battery']
#1 d3 score=0.512  Pellinor Cycles is a bike company founded by Ilse Marten. Th
#2 d4 score=0.369  Corvane Cells is a battery company. Its main factory is in S
#3 d5 score=0.287  Kestrel bike review: the battery lasts 70 km, and the bike f
```

**Để ý:** hai tài liệu cần dùng là d1 và d2 đều không có mặt. d4 lọt vào top-3, mà d4 lại nêu sai thành phố.

## 3. Vì sao trượt: bước thứ hai không chung từ nào với câu hỏi

**Code.** Lưu thành `why_missed.py`. Script in toàn bộ bảng xếp hạng, kèm các từ của câu hỏi mà mỗi tài liệu có chứa.

```python
from corpus import DOCS, QUESTION
from retriever import search, tokens

q = set(tokens(QUESTION))
for rank, (d, s) in enumerate(search(QUESTION, k=8), 1):
    shared = sorted(q & set(tokens(DOCS[d])))
    print(f"#{rank} {d} score={s:.3f} shared={shared}")

context = " ".join(DOCS[d] for d, _ in search(QUESTION, k=3))
for city in ["Port Ellery", "Saltmere"]:
    print(f"{city!r} in top-3 context: {city in context}")
```

**Output:**

```text
#1 d3 score=0.512 shared=['bike', 'company', 'kestrel', 'makes']
#2 d4 score=0.369 shared=['battery', 'city', 'company', 'factory']
#3 d5 score=0.287 shared=['battery', 'bike', 'city', 'kestrel']
#4 d7 score=0.235 shared=['city', 'factory']
#5 d1 score=0.196 shared=['battery', 'bike', 'kestrel']
#6 d8 score=0.150 shared=['battery', 'bike']
#7 d6 score=0.117 shared=['battery', 'bike']
#8 d2 score=0.000 shared=[]
'Port Ellery' in top-3 context: False
'Saltmere' in top-3 context: True
```

**Để ý:** d2 được đúng `0.000` điểm. Từ nối d2 với câu hỏi là "Amberlune", mà câu hỏi không hề nhắc tới. Phải đọc d1 thì mới biết cái tên này.

Thông tin vẫn tìm được, chỉ cần tách câu hỏi bằng tay thành hai query, mỗi bước một query:

```python
from retriever import search
for query in ["Kestrel battery supplied by", "Amberlune Power plant"]:
    print(query, "->", [(d, round(s, 3)) for d, s in search(query, k=2)])
```

```text
Kestrel battery supplied by -> [('d1', 0.538), ('d5', 0.177)]
Amberlune Power plant -> [('d2', 0.542), ('d1', 0.34)]
```

Tách riêng thì bước nào cũng xếp đúng tài liệu lên đầu. Có điều query thứ hai cần đáp án của query thứ nhất. Một lần similarity search không làm được việc đó.

## 4. Bảy triple trả lời được và dẫn nguồn

**Input.** Chuyển các sự kiện thành cạnh của graph. Mỗi cạnh giữ lại tài liệu gốc của nó:

```mermaid
flowchart LR
  K[Kestrel] -- "battery_from (nguồn d1)" --> A[Amberlune Power]
  A -- "plant_in (nguồn d2)" --> P[Port Ellery]
  H[Heron] -- "battery_from (nguồn d6)" --> C[Corvane Cells]
  C -- "plant_in (nguồn d4)" --> S[Saltmere]
  K -- "made_by (nguồn d1)" --> PC[Pellinor Cycles]
  H -- "made_by (nguồn d6)" --> PC
```

**Code.** Lưu thành `graph.py`. Hôm nay ta tự viết triple bằng tay. Phần 3 và Phần 4 sẽ trích xuất tự động.

```python
# (subject, relation, object, source doc), written by hand from corpus.py
TRIPLES = [
    ("Kestrel", "made_by", "Pellinor Cycles", "d1"),
    ("Kestrel", "battery_from", "Amberlune Power", "d1"),
    ("Amberlune Power", "plant_in", "Port Ellery", "d2"),
    ("Heron", "made_by", "Pellinor Cycles", "d6"),
    ("Heron", "battery_from", "Corvane Cells", "d6"),
    ("Corvane Cells", "plant_in", "Saltmere", "d4"),
    ("Tern", "made_by", "Pellinor Cycles", "d8"),
]

def hop(subject, relation):
    return [(o, src) for s, r, o, src in TRIPLES if s == subject and r == relation]

def follow(start, path):
    frontier = [(start, [])]
    for relation in path:
        frontier = [(o, cites + [f"{node} -{relation}-> {o} [{src}]"])
                    for node, cites in frontier for o, src in hop(node, relation)]
    return frontier

if __name__ == "__main__":
    for answer, cites in follow("Kestrel", ["battery_from", "plant_in"]):
        print("answer:", answer)
        for c in cites:
            print("  via", c)
```

**Output:**

```text
answer: Port Ellery
  via Kestrel -battery_from-> Amberlune Power [d1]
  via Amberlune Power -plant_in-> Port Ellery [d2]
```

**Để ý:** graph không so sánh từ nào cả. Cạnh đầu tiên đưa nó tới Amberlune Power, rồi từ node đó nó tìm cạnh thứ hai. Nhãn `[d1]` và `[d2]` là dẫn chứng cho từng bước.

## Lỗi hay gặp: cứ tăng k lên

Cách sửa dễ nghĩ ra nhất là đặt `k=8`: gửi hết mọi thứ cho model tự lọc. Lưu thành `raise_k.py`:

```python
from corpus import DOCS, QUESTION
from retriever import search

hits = search(QUESTION, k=8)
context = " ".join(DOCS[d] for d, _ in hits)
for city in ["Saltmere", "Port Ellery"]:
    print(f"{city!r}: first seen in doc #{next(i for i, (d, _) in enumerate(hits, 1) if city in DOCS[d])}, "
          f"mentions={context.count(city)}")
print("context words:", len(context.split()))
```

**Output:**

```text
'Saltmere': first seen in doc #2, mentions=2
'Port Ellery': first seen in doc #8, mentions=1
context words: 118
```

**Để ý:** thành phố đúng giờ nằm ở tài liệu cuối cùng, còn thành phố sai xuất hiện ngay tài liệu thứ hai và lặp lại hai lần. Model nhận thêm nhiễu, mắt xích còn thiếu thì vẫn thiếu.

**Cách sửa:** truy xuất theo quan hệ thay vì nới rộng cùng một bảng xếp hạng. Corpus có 8.000 tài liệu thì không k nào phủ hết được.

## Tóm tắt

- Similarity search xếp hạng tài liệu theo số từ chung với câu hỏi.
- Câu hỏi multi-hop giấu mất entity bắc cầu (Amberlune Power), nên tài liệu thứ hai bị 0 điểm.
- Graph đi theo cạnh từ entity này sang entity khác, và cạnh nào cũng mang theo tài liệu chứng minh nó.

**Thử ngay:** thêm d9 là `"Amberlune Power also supplies the Heron."` cùng cạnh `("Heron", "battery_from", "Amberlune Power", "d9")`. Đoán xem `follow("Heron", ["battery_from", "plant_in"])` in ra gì, rồi chạy để kiểm tra.

## Tự kiểm tra

1. d1 nhắc cả Kestrel lẫn pin của nó, vậy sao chỉ xếp hạng #5?
2. Bạn viết lại câu hỏi thành "Nhà máy của Amberlune Power ở đâu?". Đó còn là câu hỏi multi-hop không?

<details><summary>Xem đáp án</summary>

1. Bốn tài liệu xếp trên chứa những từ của câu hỏi mà d1 không có, như "city", "company" và "factory". TF-IDF thưởng điểm cho từ trùng, không xét câu đó có trả lời được câu hỏi hay không.
2. Không còn. Entity bắc cầu đã nằm trong câu hỏi, nên một lần search là tìm ra d2, như query tách bước ở trên. Cái khó của multi-hop là hệ thống phải tự tìm ra cái tên đó.

</details>

**Có gì mới (2026):** bản [GraphRAG reference implementation](https://github.com/microsoft/graphrag/releases) mã nguồn mở đã lên v3.3.0 vào tháng 10/2026. Series này tự dựng lại các ý tưởng đó bằng tay để bạn thấy rõ từng bước.

**Đọc thêm:** dense embedding cũng trượt y như vậy khi thiếu entity bắc cầu. Phần 11 kết hợp vector với graph, Phần 12 đo cả hai.

*Bài tiếp theo — Phần 2: Ontology trước: schema trích xuất.*
