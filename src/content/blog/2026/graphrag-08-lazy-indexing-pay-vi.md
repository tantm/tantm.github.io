---
title: 'Lazy indexing: trả phí lúc truy vấn'
description: 'Dựng cùng một graph theo hai cách: eager chạy extraction và tóm tắt cho cả 12 tài liệu trước khi có câu hỏi nào, lazy chỉ giữ một word index không gọi LLM và chỉ extract tài liệu mà câu hỏi cần, có cache. Một cost meter đếm số lần gọi LLM và token qua 8 câu hỏi, rồi in ra lúc eager bắt đầu rẻ hơn. Python stdlib, output thật.'
date: 2026-12-25
category: AI
tags: [graphrag, indexing, llm-cost, caching]
lang: vi
translationKey: graphrag-08-lazy-indexing-pay
series: graphrag
part: 8
draft: true
---

Từ Phần 4 tới Phần 6, model chạy trên mọi tài liệu trước khi có ai hỏi gì. Hoá đơn đó đến trước, kể cả với tài liệu không ai đụng tới. Bài này dựng một lazy index không gọi LLM lúc đầu và đo chi phí cả hai cách. Sau đó tìm câu hỏi mà index trước bắt đầu có lời. Cần sẵn các file của Phần 7.

## Bạn sẽ dựng được gì

Tổng cộng dồn qua 8 câu hỏi. Lazy bắt đầu từ 0, eager bắt đầu ở 1.905 token:

```text
 # question                         eager calls tokens lazy calls tokens  cheaper
 0 (index build)                             14   1905          0      0  lazy
 1 How far does the Kestrel battery          15   2164          8    778  lazy
 …
 7 Where is the Corvane Cells facto          21   3416         42   3411  lazy
 8 Who founded Pellinor Cycles?              22   3733         51   3877  eager
break-even at query 8
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Eager index** | Extract mọi tài liệu và tóm tắt mọi community trước câu hỏi đầu tiên. |
| **Lazy index** | Index rẻ, không gọi LLM. Extraction chỉ chạy trên tài liệu mà câu hỏi cần. |
| **Relevance test** | Mỗi tài liệu ứng viên một lần gọi LLM ngắn: đoạn này có giúp trả lời câu hỏi không? |
| **Cost meter** | Lớp bọc quanh model, đếm số lần gọi và token (prompt + reply) theo từng pha. |
| **Break-even** | Câu hỏi đầu tiên mà sau đó tổng cộng dồn của eager thấp hơn lazy. |

## 1. Hoá đơn eager đến trước câu hỏi đầu tiên

**Input.** 12 tài liệu từ Phần 1 và Phần 5, cùng các reply soạn sẵn từ Phần 4 tới Phần 6.

**Code.** Meter bọc bất kỳ object nào có `complete()`, nên code của Phần 4 tới Phần 7 giữ nguyên. Lưu thành `meter.py`:

```python
from collections import Counter
from reports import estimate_tokens

class Meter:
    """Wraps any llm with complete(). Counts calls and tokens (prompt + reply) per phase."""
    def __init__(self, llm):
        self.llm, self.phase = llm, "other"
        self.calls, self.tokens = Counter(), Counter()

    def complete(self, prompt):
        reply = self.llm.complete(prompt)
        self.calls[self.phase] += 1
        self.tokens[self.phase] += estimate_tokens(prompt) + estimate_tokens(reply)
        return reply

    def total(self):
        return sum(self.calls.values()), sum(self.tokens.values())
```

Với lazy, thứ tự gọi model phụ thuộc vào câu hỏi, nên `LookupLLM` chọn reply soạn sẵn theo nội dung prompt. MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi hàm `complete()`. Lưu thành `lookup_llm.py`:

```python
class LookupLLM:
    """Plays the model like MockLLM, but picks each canned reply by what the prompt
    contains, so the reply does not depend on call order."""
    def __init__(self, table, verbose=False):
        self.table, self.verbose = table, verbose      # [(needles, reply), ...]

    def complete(self, prompt):
        for needles, reply in self.table:
            if all(n in prompt for n in needles):
                if self.verbose:
                    print("model said:", reply)
                return reply
        raise KeyError("no canned reply for this prompt")
```

Chuỗi câu hỏi, tài liệu mà model coi là liên quan và câu trả lời soạn sẵn nằm trong `canned_lazy.py`:

```python
# The query stream, and what a model might say for each query: which candidate docs
# help (relevance test) and the final answer.
from corpus import DOCS
from corpus_more import DOCS2, REPLIES2
from canned import REPLIES
from canned_summaries import SUMMARY_REPLIES

KESTREL = "How far does the Kestrel battery last, and who supplies it?"
QUERIES = [
    (KESTREL, ["d1", "d5", "d10"], "70 km [d5], from Amberlune Power [d1, d10]."),
    ("Who makes the Heron?", ["d3", "d6"], "Pellinor Cycles [d3, d6]."),
    ("Where does Amberlune Power build its cells?", ["d2"], "Port Ellery [d2]."),
    (KESTREL, ["d1", "d5", "d10"], "70 km [d5], from Amberlune Power [d1, d10]."),
    ("Which company supplies the Swift battery?", ["d12"], "Corvane Cells [d12]."),
    ("Who makes the Kestrel?", ["d1", "d3", "d10"], "Pellinor Cycles [d1, d3, d10]."),
    ("Where is the Corvane Cells factory?", ["d4", "d7"], "Saltmere [d4, d7]."),
    ("Who founded Pellinor Cycles?", ["d3"], "Ilse Marten [d3]."),
]

ALL_DOCS = {**DOCS, **DOCS2}
EXTRACT = [((f"Text: {ALL_DOCS[d]}",), r) for d, r in zip(ALL_DOCS, REPLIES + REPLIES2)]
SUMMARIZE = [(("Write a title", "Amberlune Power"), SUMMARY_REPLIES[0]),
             (("Write a title", "Saltmere"), SUMMARY_REPLIES[1])]

def table():
    rows = []
    for q, relevant, answer in QUERIES:
        rows += [(("Reply yes or no", f"Question: {q}", f"Text: [{d}]"),
                  "yes" if d in relevant else "no") for d in ALL_DOCS]
        rows.append((("Answer from the context only", f"Question: {q}"), answer))
    return rows + EXTRACT + SUMMARIZE
```

Bản build eager lưu thành `eager.py`. `build()` dựng lại graph của Phần 5 từ đúng các reply đó, còn meter đếm số lần gọi mà bản chạy thật sẽ tốn:

```python
from corpus import DOCS
from corpus_more import DOCS2
from llm_extract import extract_llm
from kg import build
from communities import label_propagation
from summarize import community_prompt

def eager_index(meter):
    """Parts 4-6 up front: one extraction call per doc, one summary call per community."""
    meter.phase = "extract"
    extract_llm(meter, {**DOCS, **DOCS2})
    triples, adj = build()          # Parts 4-6 turn those same replies into the graph
    meter.phase = "summarize"
    for members in label_propagation(adj):
        meter.complete(community_prompt(triples, set(members)))
    return triples

if __name__ == "__main__":
    from meter import Meter
    from lookup_llm import LookupLLM
    from canned_lazy import table
    meter = Meter(LookupLLM(table()))
    triples = eager_index(meter)
    print(f"index: {len(triples)} triples, 2 community summaries")
    for phase in meter.calls:
        print(f"  {phase:10} {meter.calls[phase]:2} calls  ~{meter.tokens[phase]:4} tokens")
    calls, tokens = meter.total()
    print(f"  {'total':10} {calls:2} calls  ~{tokens:4} tokens, before the first question")
```

**Output** của `python3 eager.py`:

```text
index: 18 triples, 2 community summaries
  extract    12 calls  ~1536 tokens
  summarize   2 calls  ~ 369 tokens
  total      14 calls  ~1905 tokens, before the first question
```

**Để ý:** extraction chiếm 81% hoá đơn, khoảng 128 token mỗi tài liệu, phần lớn là schema lặp lại trong mọi prompt.

## 2. Lazy: word index ngay bây giờ, extract khi có người hỏi

**Input.** Vẫn 12 tài liệu đó, và câu hỏi về Kestrel của Phần 7, hỏi hai lần.

**Code.** `cheap_index()` ghi mỗi từ viết hoa vào danh sách tài liệu chứa nó, không gọi model. `ask()` tìm ứng viên, chạy relevance test cho từng tài liệu, chỉ extract tài liệu qua test và giữ triple lại. Lưu thành `lazy.py`:

```python
import re
from collections import defaultdict
from corpus import DOCS
from corpus_more import DOCS2
from llm_extract import build_prompt, parse_reply
from kg import clean

ALL_DOCS = {**DOCS, **DOCS2}
STOP = {"the", "its", "a", "an"}

def cheap_index(docs=ALL_DOCS):
    """No LLM: every capitalised word, lowercased, points to the docs that contain it."""
    index = defaultdict(set)
    for d, text in docs.items():
        for word in re.findall(r"\b[A-Z][A-Za-z]*", text):
            if word.lower() not in STOP:
                index[word.lower()].add(d)
    return index

class LazyGraph:
    def __init__(self, meter, cache=True):
        self.meter, self.cache, self.index = meter, cache, cheap_index()
        self.triples = {}                                  # doc id -> extracted triples

    def candidates(self, question):
        words = re.findall(r"[a-z]+", question.lower())
        return sorted({d for w in words for d in self.index.get(w, ())},
                      key=lambda d: int(d[1:]))

    def relevant(self, question, docs):
        """Relevance test: one small call per candidate. Depends on the question, so never cached."""
        self.meter.phase = "relevance"
        return [d for d in docs if self.meter.complete(
            f"Does this text help answer the question? Reply yes or no.\n"
            f"Question: {question}\nText: [{d}] {ALL_DOCS[d]}").strip() == "yes"]

    def extract(self, d):
        """Part 4's extraction, run on one doc the first time a query needs it."""
        if d not in self.triples or not self.cache:
            self.meter.phase = "extract"
            reply = parse_reply(self.meter.complete(build_prompt(ALL_DOCS[d])))
            self.triples[d] = clean([(t["s"], t["r"], t["o"], d) for t in reply["triples"]])
        return self.triples[d]

    def ask(self, question):
        docs = self.relevant(question, self.candidates(question))
        rels = [t for d in docs for t in self.extract(d)]
        context = "\n".join([f"[{src}] {s} {r} {o}" for s, r, o, src in rels] +
                            [f"[{d}] {ALL_DOCS[d]}" for d in docs])
        self.meter.phase = "answer"
        return self.meter.complete(
            f"Answer from the context only. Cite [doc] ids.\n{context}\nQuestion: {question}")

if __name__ == "__main__":
    from meter import Meter
    from lookup_llm import LookupLLM
    from canned_lazy import table, KESTREL
    index = cheap_index()
    print(f"cheap index: {len(index)} words, 0 LLM calls")
    print("  kestrel ->", sorted(index["kestrel"], key=lambda d: int(d[1:])))
    meter = Meter(LookupLLM(table()))
    g = LazyGraph(meter)
    for n in (1, 2):
        print(f"ask #{n}: candidates {g.candidates(KESTREL)}")
        print("  model said:", g.ask(KESTREL))
        print("  ", dict(meter.calls), f"~{meter.total()[1]} tokens so far")
    print("cached docs:", sorted(g.triples, key=lambda d: int(d[1:])))
```

**Output** của `python3 lazy.py`:

```text
cheap index: 20 words, 0 LLM calls
  kestrel -> ['d1', 'd3', 'd5', 'd10']
ask #1: candidates ['d1', 'd3', 'd5', 'd10']
  model said: 70 km [d5], from Amberlune Power [d1, d10].
   {'relevance': 4, 'extract': 3, 'answer': 1} ~778 tokens so far
ask #2: candidates ['d1', 'd3', 'd5', 'd10']
  model said: 70 km [d5], from Amberlune Power [d1, d10].
   {'relevance': 8, 'extract': 3, 'answer': 2} ~1163 tokens so far
cached docs: ['d1', 'd5', 'd10']
```

**Để ý:** lần hỏi thứ hai không tốn thêm lần extract nào, nhưng vẫn chạy 4 relevance test. Lazy không cache được khoản này, vì test nào cũng gắn với một câu hỏi.

```mermaid
flowchart LR
  D["12 tài liệu"] -- "eager: 12 lần extract + 2 lần tóm tắt<br/>~1905 token" --> E["graph đầy đủ + 2 report"]
  D -- "lazy: 0 lần gọi" --> C["index rẻ<br/>20 từ"]
  Q["câu hỏi về Kestrel"] -- "1 lần gọi trả lời" --> E
  Q -- "'kestrel' -> d1, d3, d5, d10" --> C
  C -- "4 lần relevance test<br/>3 lần trả lời yes" --> X["extract d1, d5, d10<br/>3 lần gọi, có cache"]
  X -- "1 lần gọi trả lời<br/>tổng ~778 token" --> A["70 km [d5]"]
```

## 3. Chạy 8 câu hỏi và tìm điểm break-even

**Input.** 8 câu hỏi trong `canned_lazy.py`. Câu về Kestrel lặp hai lần. Câu 3 và câu 8 chứa từ phổ biến như "cells" và "cycles".

**Code.** Eager trả lời bằng `local_search()` của Phần 7, lazy bằng `ask()`. Lưu thành `break_even.py`:

```python
import sys
from meter import Meter
from lookup_llm import LookupLLM
from canned_lazy import table, QUERIES
from eager import eager_index
from local_search import local_search
from lazy import LazyGraph

def run(cache=True):
    eager, lazy = Meter(LookupLLM(table())), Meter(LookupLLM(table()))
    eager_index(eager)
    g = LazyGraph(lazy, cache=cache)
    print(f"{'#':>2} {'question':32} {'eager calls':>11} {'tokens':>6} {'lazy calls':>10} {'tokens':>6}  cheaper")
    print(f"{0:>2} {'(index build)':32} {eager.total()[0]:>11} {eager.total()[1]:>6} {0:>10} {0:>6}  lazy")
    crossed = None
    for i, (q, _, _) in enumerate(QUERIES, 1):
        eager.phase = "answer"
        local_search(q, eager)
        g.ask(q)
        (ec, et), (lc, lt) = eager.total(), lazy.total()
        winner = "lazy" if lt < et else "eager"
        if winner == "eager" and crossed is None:
            crossed = i
        print(f"{i:>2} {q[:32]:32} {ec:>11} {et:>6} {lc:>10} {lt:>6}  {winner}")
    print(f"break-even at query {crossed}" if crossed else "no break-even in this stream")
    print("lazy by phase:", dict(lazy.tokens))

if __name__ == "__main__":
    run(cache="--no-cache" not in sys.argv)
```

**Output** của `python3 break_even.py`:

```text
 # question                         eager calls tokens lazy calls tokens  cheaper
 0 (index build)                             14   1905          0      0  lazy
 1 How far does the Kestrel battery          15   2164          8    778  lazy
 2 Who makes the Heron?                      16   2340         13   1316  lazy
 3 Where does Amberlune Power build          17   2542         22   1863  lazy
 4 How far does the Kestrel battery          18   2801         27   2248  lazy
 5 Which company supplies the Swift          19   2944         30   2506  lazy
 6 Who makes the Kestrel?                    20   3191         35   2883  lazy
 7 Where is the Corvane Cells facto          21   3416         42   3411  lazy
 8 Who founded Pellinor Cycles?              22   3733         51   3877  eager
break-even at query 8
lazy by phase: {'relevance': 1749, 'extract': 1196, 'answer': 932}
```

**Để ý:** từ câu 3, lazy gọi model nhiều lần hơn eager, nhưng tính theo token vẫn rẻ hơn tới câu 8. Lúc đó relevance test đã tốn hơn cả extraction. Còn d8, d9 và d11 chưa bị extract lần nào.

```mermaid
xychart-beta
  title "Token cộng dồn qua 8 câu hỏi"
  x-axis [0, 1, 2, 3, 4, 5, 6, 7, 8]
  y-axis "token" 0 --> 4000
  line [1905, 2164, 2340, 2542, 2801, 2944, 3191, 3416, 3733]
  line [0, 778, 1316, 1863, 2248, 2506, 2883, 3411, 3877]
```

*Đường bắt đầu ở 1.905 là eager, đường bắt đầu ở 0 là lazy. Hai đường cắt nhau giữa câu 7 và câu 8.*

Microsoft Research mô tả đúng cách chia này trong [bài viết về LazyGraphRAG](https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/) (tháng 11/2024). Index dùng NLP noun-phrase extraction thay cho LLM, và mọi lần gọi LLM dời sang lúc truy vấn. Theo bài viết, chi phí index ngang vector RAG và bằng 0,1% so với GraphRAG đầy đủ. Núm vặn chính để cân giữa chi phí và chất lượng là relevance test budget.

## Lỗi hay gặp: bỏ cache

Câu hỏi đã tự lọc bớt tài liệu, nên cache trông như không cần. Chạy lại với `cache=False`:

**Output** của `python3 break_even.py --no-cache`:

```text
 # question                         eager calls tokens lazy calls tokens  cheaper
 0 (index build)                             14   1905          0      0  lazy
 …
 4 How far does the Kestrel battery          18   2801         30   2641  lazy
 5 Which company supplies the Swift          19   2944         33   2899  lazy
 6 Who makes the Kestrel?                    20   3191         41   3721  eager
 7 Where is the Corvane Cells facto          21   3416         48   4249  eager
 8 Who founded Pellinor Cycles?              22   3733         58   4894  eager
break-even at query 6
lazy by phase: {'relevance': 1749, 'extract': 2213, 'answer': 932}
```

**Để ý:** extraction tăng từ 1.196 lên 2.213 token. Câu 4 và câu 6 extract lại những tài liệu mà câu hỏi trước đã trả tiền rồi. Break-even lùi từ câu 8 về câu 6, và tới câu 8 thì lazy tốn hơn eager 1.161 token.

**Cách sửa:** cache theo doc ID, như `extract()` đang làm. Extraction chỉ phụ thuộc vào tài liệu, nên dùng lại cho mọi câu hỏi vẫn đúng.

## Tóm tắt

- Eager trả một lần cho mọi tài liệu, có dùng hay không. Sau đó mỗi câu hỏi chỉ tốn một lần gọi.
- Lazy không trả gì lúc đầu, chỉ extract tài liệu khi có câu hỏi cần, nhưng câu hỏi nào cũng tốn relevance test.
- Break-even bằng chi phí index trước chia cho phần lazy tốn thêm mỗi câu hỏi. Index nhiều từ nhiễu hoặc thiếu cache sẽ kéo điểm này lại gần.

**Thử ngay:** chạy `python3 -c "import lazy; lazy.STOP |= {'cells', 'cycles', 'power'}; import break_even; break_even.run()"`. Đoán trước xem trong 8 câu hỏi còn break-even hay không, rồi mới chạy.

## Tự kiểm tra

1. Tính theo số lần gọi, lazy vượt eager từ câu 3. Tính theo token thì phải tới câu 8. Vì sao?
2. Lệnh ở phần Thử ngay in gì ở mấy dòng cuối?
3. Với 10.000 tài liệu và mỗi câu hỏi chạm khoảng 5 tài liệu, eager phải trả bao nhiêu trước câu hỏi đầu tiên?

<details><summary>Xem đáp án</summary>

1. Một relevance test ngắn, khoảng 58 token, còn một lần extract tốn khoảng 128. Lazy gọi nhiều lần nhỏ, nên số lần gọi tăng nhanh hơn số token.
2. `8 Who founded Pellinor Cycles?  22  3733  45  3577  lazy`, rồi `no break-even in this stream`. Câu 3 giảm từ 7 ứng viên xuống 3, câu 8 từ 8 xuống 6, nên relevance giảm từ 1.749 xuống 1.449 token.
3. Khoảng 10.000 × 128 ≈ 1,28 triệu token cho extraction, chưa kể phần tóm tắt. Lazy chỉ trả cho vài trăm tài liệu mà câu hỏi chạm tới, nên break-even lùi ra rất xa.

</details>

**Đọc thêm:** context của lazy ở đây thiếu alias và community report, tức là bỏ qua Phần 5 và Phần 6. Câu hỏi về cả corpus cần cả hai, và đó là chỗ tóm tắt của eager có lời.

*Bài tiếp theo — Phần 9: Từ câu hỏi đến truy vấn đồ thị.*
