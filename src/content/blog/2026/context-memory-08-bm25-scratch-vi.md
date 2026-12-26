---
title: 'BM25 từ con số 0'
description: 'Viết BM25 trong một file Python chỉ dùng stdlib, xếp hạng các episode và skill của series cạnh cách đếm từ trùng ở Phần 5. IDF giữ cho một từ phổ biến không quyết định thứ hạng, còn chuẩn hoá độ dài giữ cho file skill 72 token không thắng một câu hỏi mà file đó không trả lời được.'
date: 2026-12-25
category: AI
tags: [context-memory, bm25, retrieval, ai-agents]
lang: vi
translationKey: context-memory-08-bm25-scratch
series: context-memory
part: 8
draft: true
---

Phần 5 chấm relevance bằng cách đếm từ trùng và hẹn sẽ có cách tốt hơn. Bài này dựng BM25, hàm xếp hạng đứng sau phần lớn các hệ keyword search, trong một file stdlib. Bạn sẽ xếp hạng bảy episode trong `memory.db` của Phần 6 và file skill của Phần 7. Cần thêm `recall.py` của Phần 5.

## Bạn sẽ dựng được gì

Một câu truy vấn, hai cách xếp hạng. Đếm từ trùng cho hai memory hoà nhau ở 0.50. BM25 tách hai dòng ra và đưa đúng dòng lên trước:

```text
query: 'Ship the order to River Road'  tokens: ['ship', 'order', 'river', 'road']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e5                         1.00   e5                         5.40
  2 e1                         0.50   e7                         3.26
  3 e7                         0.50   e1                         2.61
```

Hai cột điểm khác thang đo, chỉ so thứ tự.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Term frequency** `f(t,d)` | Số lần từ `t` của câu truy vấn xuất hiện trong document `d`. |
| **Document frequency** `n(t)` | Số document có chứa `t` ít nhất một lần. |
| **IDF** | Inverse document frequency: cao với từ hiếm, thấp với từ document nào cũng có. |
| **k1** | Mức chững khi một từ lặp lại. Điểm của một từ không vượt quá `idf × (k1 + 1)`. |
| **b** | Mức phạt document dài: `b = 0` là bỏ qua độ dài. |

## 1. Chấm điểm mọi memory cho câu hỏi của Phần 5

**Input.** Tám document: episode e1–e7 trong `memory.db` và file skill `skills/refund-damaged-order.md`. Câu hỏi vẫn là "Where should you ship my new order?" của Phần 5. Công thức:

```text
BM25(q, d) = sum over words t in q of
             IDF(t) * f(t,d) * (k1 + 1) / (f(t,d) + k1 * (1 - b + b * |d| / avgdl))

IDF(t)     = ln(1 + (N - n(t) + 0.5) / (n(t) + 0.5))

|d| = tokens in d    avgdl = average |d|    N = documents    k1 = 1.2    b = 0.75
```

IDF thưởng cho từ hiếm. Phân số ở giữa tăng theo số lần lặp nhưng chững lại dần. Phần `|d| / avgdl` kéo điểm của document dài hơn mức trung bình xuống.

**Code.** `tokens()` làm sạch chữ y như `words()` ở Phần 5, nhưng trả về list thay vì set, vì BM25 cần đếm số lần lặp. Lưu thành `bm25.py`, đặt cạnh `recall.py`:

```python
import contextlib, io, math, os, re, sqlite3
from collections import Counter
with contextlib.redirect_stdout(io.StringIO()):    # Part 5's recall.py prints its demo on import
    from recall import STOP, relevance

def tokens(text):
    """Same cleaning as Part 5's words(), but a list: repeats count now."""
    return [w.rstrip("s") for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP]

def load_corpus(db_path="memory.db", folder="skills"):
    """Episodes from Parts 5-6 plus every skill file from Part 7."""
    docs = {f"e{i}": t for i, t in sqlite3.connect(db_path).execute("SELECT id, text FROM episodes")}
    for f in sorted(os.listdir(folder)):
        docs["skill:" + f[:-3]] = open(os.path.join(folder, f)).read()
    return docs

class BM25:
    def __init__(self, docs, k1=1.2, b=0.75):
        self.k1, self.b = k1, b
        self.tf = {d: Counter(tokens(t)) for d, t in docs.items()}       # term counts per doc
        self.len = {d: sum(c.values()) for d, c in self.tf.items()}      # |d| in tokens
        self.avgdl = sum(self.len.values()) / len(self.len)
        self.df = Counter(t for c in self.tf.values() for t in c)        # docs containing t
        self.N = len(docs)

    def idf(self, t):
        n = self.df[t]
        return math.log(1 + (self.N - n + 0.5) / (n + 0.5))

    def term_score(self, t, d):
        f = self.tf[d][t]
        norm = 1 - self.b + self.b * self.len[d] / self.avgdl   # > 1 for long docs
        return self.idf(t) * f * (self.k1 + 1) / (f + self.k1 * norm)

    def score(self, query, d):
        return sum(self.term_score(t, d) for t in set(tokens(query)))

    def rank(self, query, k=3):
        return sorted(((self.score(query, d), d) for d in self.tf), reverse=True)[:k]

if __name__ == "__main__":
    docs = load_corpus()
    bm = BM25(docs)
    q = "Where should you ship my new order?"          # Part 5's question
    print(f"N = {bm.N} docs, avgdl = {bm.avgdl:.2f} tokens, query tokens {tokens(q)}\n")
    print(f"{'doc':<27}{'len':>3}{'BM25':>6}  text")
    for d, text in docs.items():
        label = text.splitlines()[1] if d.startswith("skill") else text   # skill: its name line
        print(f"{d:<27}{bm.len[d]:>3}{bm.score(q, d):>6.2f}  {label}")
```

**Output** khi chạy `python3 bm25.py`:

```text
N = 8 docs, avgdl = 14.75 tokens, query tokens ['ship', 'new', 'order']

doc                        len  BM25  text
e1                           6  2.61  Ship my orders to flat 3B, Hill Street.
e2                           4  0.00  Thanks, have a nice weekend!
e3                           6  0.92  Order 1140 arrived damaged, refund opened.
e4                           8  0.00  Contact me by email only, never by phone.
e5                           9  2.35  I moved. Ship orders to flat 7C, River Road now.
e6                           6  0.00  Email only please, no phone calls.
e7                           7  0.00  Yes, flat 7C, River Road is the right address.
skill:refund-damaged-order  72  1.14  name: refund-damaged-order
```

**Để ý:** e1 và e5 đều khớp `ship` và `order` một lần. e1 thắng 2.61 so với 2.35 vì ngắn hơn: 6 token so với 9. BM25 không biết gì về thời gian nên địa chỉ cũ vẫn đứng đầu. Hãy giữ thừa số recency của Phần 5 nhân thêm bên ngoài.

Con số 2.61 của e1 hình thành như sau:

```mermaid
flowchart LR
  Q["token của câu hỏi<br/>ship, new, order"] --> S["ship<br/>n = 2, idf 1.281"]
  Q --> O["order<br/>n = 4, idf 0.693"]
  Q --> N["new<br/>không document nào có"]
  S -- "e1: tf 1, norm 0.555" --> S1["1.69"]
  O -- "e1: tf 1, norm 0.555" --> O1["0.92"]
  N -- "tf 0" --> N1["0"]
  S1 --> T["e1 = 2.61"]
  O1 --> T
  N1 --> T
```

`norm` là `1 - b + b * |d| / avgdl`. Với e1, `norm` bằng `0.25 + 0.75 * 6 / 14.75`.

## 2. Xếp hạng ba câu truy vấn cạnh cách đếm từ trùng

**Input.** Câu hỏi của Phần 5, task của lần chạy thứ hai ở Phần 7, và một câu ngắn hỏi địa chỉ. Cột đếm từ trùng dùng `relevance()` của Phần 5.

**Code.** Lưu thành `compare.py`:

```python
from bm25 import BM25, load_corpus, relevance, tokens

docs = load_corpus()
bm = BM25(docs)

def overlap_rank(query, k=3):
    """Part 5's relevance: share of query words found in the doc, ties broken by doc id."""
    return sorted(((relevance(query, t), d) for d, t in docs.items()), key=lambda x: -x[0])[:k]

QUERIES = ["Where should you ship my new order?",
           "Order 1184 arrived damaged, refund please.",
           "Ship the order to River Road"]

for q in QUERIES:
    print(f"query: {q!r}  tokens: {tokens(q)}")
    print(f"  {'#':<2}{'word overlap':<34}{'BM25 (k1=1.2, b=0.75)'}")
    for i, ((o, od), (s, sd)) in enumerate(zip(overlap_rank(q), bm.rank(q)), 1):
        print(f"  {i:<2}{od:<26}{o:>5.2f}   {sd:<26}{s:>5.2f}")
    print()
```

**Output** khi chạy `python3 compare.py`:

```text
query: 'Where should you ship my new order?'  tokens: ['ship', 'new', 'order']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e1                         0.67   e1                         2.61
  2 e5                         0.67   e5                         2.35
  3 e3                         0.33   skill:refund-damaged-order 1.14

query: 'Order 1184 arrived damaged, refund please.'  tokens: ['order', '1184', 'arrived', 'damaged', 'refund', 'please']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e3                         0.67   e3                         5.99
  2 skill:refund-damaged-order 0.67   skill:refund-damaged-order 4.32
  3 e1                         0.17   e6                         2.37

query: 'Ship the order to River Road'  tokens: ['ship', 'order', 'river', 'road']
  # word overlap                      BM25 (k1=1.2, b=0.75)
  1 e5                         1.00   e5                         5.40
  2 e1                         0.50   e7                         3.26
  3 e7                         0.50   e1                         2.61
```

**Để ý:** bảng đếm từ trùng nào cũng có cặp hoà, và chỉ phân thắng thua nhờ thứ tự id. BM25 tách mọi cặp hoà. Ở câu thứ hai, e6 ("Email only please…") lọt vào hạng ba chỉ vì `please` là từ hiếm. BM25 thưởng cho mọi từ hiếm, kể cả từ vô nghĩa. Phần 9 bù chỗ hổng ấy bằng vector search.

## 3. IDF: từ phổ biến thì nhẹ ký hơn

**Input.** Câu thứ ba, "Ship the order to River Road". e1 khớp `ship` và `order`, e7 khớp `river` và `road`. Với cách đếm từ trùng, mỗi bên đều khớp hai từ.

```mermaid
xychart-beta
  title "IDF theo số document chứa từ, N = 8"
  x-axis "số document chứa từ" ["1", "2 (ship, river, road)", "3", "4 (order)", "5", "6", "7", "8"]
  y-axis "idf" 0 --> 2
  bar [1.79, 1.28, 0.94, 0.69, 0.49, 0.33, 0.18, 0.06]
```

**Code.** In idf của từng từ, rồi chấm e1 và e7 khi có và khi bỏ idf. Lưu thành `idf.py`:

```python
from bm25 import BM25, load_corpus, tokens

docs = load_corpus()
bm = BM25(docs)
Q = "Ship the order to River Road"

print(f"{'term':<7}{'df':>3}{'idf':>7}   in docs")
for t in tokens(Q):
    print(f"{t:<7}{bm.df[t]:>3}{bm.idf(t):>7.3f}   {' '.join(d[:5] for d in docs if bm.tf[d][t])}")

class NoIDF(BM25):
    def idf(self, t):
        return 1.0                                  # every word counts the same

for name, model in (("with idf", bm), ("idf = 1", NoIDF(docs))):
    print(f"\n{name}:")
    for d in ("e1", "e7"):
        p = {t: model.term_score(t, d) for t in tokens(Q)}
        terms = "  ".join(f"{t} {v:.2f}" for t, v in p.items() if v)
        print(f"  {d}  {sum(p.values()):.2f} = {terms}   | {docs[d]}")
```

**Output** khi chạy `python3 idf.py`:

```text
term    df    idf   in docs
ship     2  1.281   e1 e5
order    4  0.693   e1 e3 e5 skill
river    2  1.281   e5 e7
road     2  1.281   e5 e7

with idf:
  e1  2.61 = ship 1.69  order 0.92   | Ship my orders to flat 3B, Hill Street.
  e7  3.26 = river 1.63  road 1.63   | Yes, flat 7C, River Road is the right address.

idf = 1:
  e1  2.64 = ship 1.32  order 1.32   | Ship my orders to flat 3B, Hill Street.
  e7  2.55 = river 1.27  road 1.27   | Yes, flat 7C, River Road is the right address.
```

**Để ý:** `order` có trong 4 trên 8 document nên idf chỉ 0.693, cỡ một nửa của `river` (1.281). Đặt idf bằng 1 thì e1 thắng e7, 2.64 so với 2.55, và địa chỉ cũ Hill Street lại leo lên hạng hai.

## Lỗi hay gặp: đặt `b = 0`

**Input.** "What is the status of order 1140?". Câu trả lời nằm ở e3. `statu` là do bộ stemmer của Phần 5 cắt chữ `s` cuối. File skill chứa `statu` hai lần (trong `{order.status}`) và chứa `order` 14 lần (trong các placeholder như `{order_id}`). File skill không hề nhắc tới 1140.

**Code.** Lưu thành `mistake.py`:

```python
from bm25 import BM25, load_corpus, tokens

docs = load_corpus()
Q = "What is the status of order 1140?"
print(f"query tokens: {tokens(Q)}")
for b in (0.75, 0.0):
    bm = BM25(docs, b=b)
    print(f"\nb = {b}")
    for s, d in bm.rank(Q):
        tf = {t: bm.tf[d][t] for t in tokens(Q) if bm.tf[d][t]}
        print(f"  {d:<26}{s:>5.2f}  len {bm.len[d]:>2}  tf {tf}")
```

**Output** khi chạy `python3 mistake.py`:

```text
query tokens: ['what', 'statu', 'order', '1140']

b = 0.75
  e3                         3.28  len  6  tf {'order': 1, '1140': 1}
  skill:refund-damaged-order 2.32  len 72  tf {'statu': 2, 'order': 14}
  e1                         0.92  len  6  tf {'order': 1}

b = 0.0
  skill:refund-damaged-order 3.87  len 72  tf {'statu': 2, 'order': 14}
  e3                         2.48  len  6  tf {'order': 1, '1140': 1}
  e5                         0.69  len  9  tf {'order': 1}
```

**Cách sửa:** giữ `b` quanh 0.75 khi độ dài document chênh nhau, như ở đây là từ 4 tới 72 token. Với `b = 0`, mỗi lần khớp trong file 72 token cũng ăn điểm ngang một episode 6 token. Skill nhảy từ 2.32 lên 3.87 chỉ nhờ lặp từ, đẩy câu trả lời đúng xuống hạng hai. `b` thấp chỉ hợp khi mọi document dài xấp xỉ nhau, như một danh sách tiêu đề.

## Tóm tắt

- Với mỗi từ trong câu truy vấn, BM25 cộng thêm idf × số lần lặp (có trần) × mức phạt độ dài.
- IDF cho từ hiếm và cụ thể như `river` nặng ký hơn từ phổ biến như `order`.
- `b` ngăn document dài thắng chỉ nhờ lặp từ. `b = 0` để file skill dài vượt mặt episode chứa câu trả lời.

**Thử ngay:** trong `mistake.py`, đổi thành `BM25(docs, k1=10, b=b)`. Ở `b = 0`, file skill tụt xuống sau e3 hay bỏ xa e3 thêm? Đoán trước rồi mới chạy.

## Tự kiểm tra

1. Trong câu hỏi của Phần 5, `new` có idf cao nhất. Vì sao `new` không cộng thêm điểm cho document nào?
2. Điểm ở Phần 5 là recency × importance × relevance, với relevance nằm trong khoảng 0 tới 1. Phải làm gì với điểm BM25 trước khi thay vào?
3. File skill đạt 1.14 điểm cho "Where should you ship my new order?" dù không chứa `ship`. Điểm đó từ đâu ra?

<details><summary>Xem đáp án</summary>

1. IDF chỉ nhân vào khi có khớp. Không document nào chứa `new`, nên `f(t,d)` bằng 0 ở mọi nơi và số hạng của nó bằng 0.
2. Đưa về cùng thang, ví dụ chia mỗi điểm cho điểm cao nhất của cùng câu truy vấn. BM25 không có trần, nên một điểm thô 5.40 sẽ lấn át hai thừa số còn lại.
3. Từ `order`, lặp 14 lần. Idf của `order` là 0.693. Độ chững của k1 và mức phạt cho 72 token giữ số hạng ở 1.14, dưới trần 1.525 của `idf × (k1 + 1)`.

</details>

**Đọc thêm:** [The Probabilistic Relevance Framework: BM25 and Beyond](https://doi.org/10.1561/1500000019) (Robertson và Zaragoza) giải thích công thức từ gốc. Chữ `1 +` trong log là biến thể Lucene dùng, nên idf không bao giờ âm. FTS5 của SQLite có sẵn hàm `bm25()`. Kết hợp BM25 với vector search là Phần 9.

*Bài tiếp theo — Phần 9: Hybrid search với Reciprocal Rank Fusion.*
