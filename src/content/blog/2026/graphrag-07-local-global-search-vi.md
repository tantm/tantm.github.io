---
title: 'Local search và global search'
description: 'Trả lời hai kiểu câu hỏi trên cùng một graph: local search bắt đầu từ một thực thể rồi đọc cạnh và tài liệu gốc của nó, global search chạy map trên các bản tóm tắt community rồi reduce các ý có điểm thành một câu trả lời. Mỗi chế độ in context, ước lượng token và câu trả lời, sau đó thử cho từng chế độ trả lời sai loại câu hỏi. Python stdlib, output thật.'
date: 2026-12-25
category: AI
tags: [graphrag, retrieval, knowledge-graph, summarization]
lang: vi
translationKey: graphrag-07-local-global-search
series: graphrag
part: 7
draft: true
---

Phần 6 đã chia graph thành hai community và viết tóm tắt cho từng nhóm. Giờ graph bắt đầu trả lời câu hỏi. Hỏi về một thứ cụ thể thì đi từ chính thứ đó. Hỏi về cả corpus thì phải đọc hết các bản tóm tắt. Bài này dựng cả hai chế độ, in ra thứ mỗi chế độ đọc, rồi cho chúng đổi câu hỏi cho nhau. Cần sẵn các file của Phần 6.

## Bạn sẽ dựng được gì

Mỗi kiểu một câu hỏi, chế độ hợp với nó, và chi phí của chế độ đó:

```text
seeds: ['Kestrel']
…
prompt: ~248 tokens, 1 LLM call
model said: The Kestrel battery lasts 70 km [d5]. Amberlune Power supplies it [d1, d10].
…
map ~197 + reduce ~88 = ~285 tokens, 3 LLM calls
model said: Two suppliers serve the bike makers. Amberlune Power supplies Pellinor Cycles (Kestrel) [C0]. Corvane Cells supplies Pellmarsh Cycles (Swift) and Pellinor Cycles (Heron) [C1].
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Local search** | Tìm thực thể câu hỏi nhắc tới, rồi dựng prompt từ cạnh, community report và các tài liệu có tên thực thể đó. |
| **Global search** | Hỏi cùng một câu với từng community report, rồi gộp các ý tốt nhất thành một câu trả lời. |
| **Seed entity** | Node mà local search xuất phát: một tên, hoặc alias của tên đó, có xuất hiện trong câu hỏi. |
| **Map / reduce** | Map: mỗi report một lần gọi LLM, trả về các ý kèm điểm. Reduce: giữ các ý điểm cao rồi viết một câu trả lời. |
| **Ước lượng token** | Văn bản tiếng Anh tốn khoảng 4 ký tự cho mỗi token. Đủ dùng để so hai prompt với nhau. |

## 1. Bản tóm tắt của Phần 6 thành chỉ mục cho global search

**Input.** Hai community và hai bản tóm tắt soạn sẵn của Phần 6. Không trích xuất gì thêm.

**Code.** `community_reports()` chạy lại Phần 6 và giữ mỗi bản tóm tắt cùng danh sách thành viên, để cả hai chế độ tra được. Lưu thành `reports.py`:

```python
import json
from kg import build
from communities import label_propagation
from summarize import community_prompt
from mock_llm import MockLLM
from canned_summaries import SUMMARY_REPLIES

def estimate_tokens(text):
    """Rough rule for English: about 4 characters per token."""
    return round(len(text) / 4)

def community_reports():
    """Part 6, kept as data: one report per community, with its members."""
    triples, adj = build()
    llm = MockLLM(SUMMARY_REPLIES)
    reports = []
    for i, members in enumerate(label_propagation(adj)):
        reply = json.loads(llm.complete(community_prompt(triples, set(members))))
        reports.append({"id": f"C{i}", "members": members, **reply})
    return reports

if __name__ == "__main__":
    from corpus import DOCS
    from corpus_more import DOCS2
    raw = " ".join({**DOCS, **DOCS2}.values())
    print(f"raw corpus: 12 docs, ~{estimate_tokens(raw)} tokens")
    for r in community_reports():
        print(f"{r['id']} ~{estimate_tokens(r['summary'])} tokens  {r['title']!r}")
        print(f"   {r['summary']}")
```

**Output** của `python3 reports.py`:

```text
raw corpus: 12 docs, ~242 tokens
C0 ~42 tokens  'Pellinor Cycles and its bikes'
   Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.
C1 ~39 tokens  'Corvane Cells and the Saltmere makers'
   Corvane Cells and Pellmarsh Cycles both build in Saltmere. Pellmarsh makes the Swift, whose battery comes from Corvane Cells, which also supplies the Heron.
```

**Để ý:** hai report chỉ tốn 81 token, trong khi tài liệu gốc tốn 242. Không report nào nói pin Kestrel chạy bao xa, vì schema của Phần 4 đã chặn triple quãng đường của d5.

## 2. Local search: xuất phát từ Kestrel

**Input.** Câu hỏi về đúng một sản phẩm: "How far does the Kestrel battery last, and who supplies it?"

**Code.** Seed là node có tên hoặc alias (từ Phần 5) nằm trong câu hỏi. Context gồm các cạnh của seed, community report chứa seed, và mọi tài liệu nhắc tới seed dưới bất kỳ cách viết nào. MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi hàm `complete()`. Các câu trả lời soạn sẵn của bài này lưu thành `canned_answers.py`:

```python
# What a model might return for each call in this part, in order of use.
LOCAL_REPLY = ("The Kestrel battery lasts 70 km [d5]. "
               "Amberlune Power supplies it [d1, d10].")
MAP_REPLIES = [
    '{"points": [{"text": "Pellinor Cycles gets the Kestrel battery from Amberlune Power.", "score": 80}]}',
    '{"points": [{"text": "Pellmarsh Cycles gets the Swift battery from Corvane Cells.", "score": 85}, '
    '{"text": "Corvane Cells also supplies the Heron, a Pellinor Cycles bike.", "score": 70}]}',
]
REDUCE_REPLY = ("Two suppliers serve the bike makers. Amberlune Power supplies Pellinor Cycles "
                "(Kestrel) [C0]. Corvane Cells supplies Pellmarsh Cycles (Swift) and Pellinor "
                "Cycles (Heron) [C1].")
# Wrong mode: the local question through global search, the global question through local search
WRONG_MAP_REPLIES = [
    '{"points": [{"text": "The Kestrel battery comes from Amberlune Power.", "score": 60}]}',
    '{"points": []}',
]
WRONG_REDUCE_REPLY = ("Amberlune Power supplies the Kestrel battery [C0]. "
                      "The reports do not say how far it lasts.")
WRONG_LOCAL_REPLY = ("Pellinor Cycles relies on Amberlune Power for the Kestrel [d1] "
                     "and Corvane Cells for the Heron [d6].")
```

Phần tìm kiếm lưu thành `local_search.py`:

```python
from corpus import DOCS
from corpus_more import DOCS2
from kg import build
from mentions import collect
from cluster import resolve
from reports import community_reports, estimate_tokens
from mock_llm import MockLLM

ALL_DOCS = {**DOCS, **DOCS2}

def local_context(question):
    """Seed = an entity named in the question. Context = its edges, its community, its docs."""
    triples, adj = build()
    clusters = resolve(collect()[1])
    alias = {n: c for c in clusters for n in c}
    seeds = [n for n in sorted(adj) if any(a.lower() in question.lower() for a in alias[n])]
    rels = sorted({t for t in triples if t[0] in seeds or t[2] in seeds},
                  key=lambda t: (int(t[3][1:]), t))
    docs = [d for d, text in ALL_DOCS.items()
            if any(a.lower() in text.lower() for s in seeds for a in alias[s])]
    reports = [r for r in community_reports() if set(seeds) & set(r["members"])]
    lines = ["-- entities --"]
    lines += [f"{s}: neighbours {', '.join(sorted(adj[s]))}" for s in seeds]
    lines += ["-- relationships --"] + [f"[{src}] {s} {r} {o}" for s, r, o, src in rels]
    lines += ["-- community report --"] + [f"[{r['id']}] {r['summary']}" for r in reports]
    lines += ["-- sources --"] + [f"[{d}] {ALL_DOCS[d]}" for d in docs]
    return seeds, "\n".join(lines)

def local_search(question, llm):
    seeds, context = local_context(question)
    prompt = f"Answer from the context only. Cite [doc] ids.\n{context}\nQuestion: {question}"
    return seeds, context, estimate_tokens(prompt), llm.complete(prompt)

if __name__ == "__main__":
    from canned_answers import LOCAL_REPLY
    q = "How far does the Kestrel battery last, and who supplies it?"
    seeds, context, tokens, answer = local_search(q, MockLLM([LOCAL_REPLY]))
    print("seeds:", seeds)
    print(context)
    print(f"prompt: ~{tokens} tokens, 1 LLM call")
    print("model said:", answer)
```

**Output** của `python3 local_search.py`:

```text
seeds: ['Kestrel']
-- entities --
Kestrel: neighbours Amberlune Power, Pellinor Cycles
-- relationships --
[d1] Kestrel battery_from Amberlune Power
[d1] Kestrel made_by Pellinor Cycles
[d3] Kestrel made_by Pellinor Cycles
[d10] Kestrel battery_from Amberlune Power
[d10] Kestrel made_by Pellinor Cycles
-- community report --
[C0] Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.
-- sources --
[d1] The Kestrel is an e-bike from Pellinor Cycles. Its battery pack is supplied by Amberlune Power.
[d3] Pellinor Cycles is a bike company founded by Ilse Marten. The company makes the Kestrel, Heron and Tern.
[d5] Kestrel bike review: the battery lasts 70 km, and the bike folds for city commuting.
[d10] PELLINOR CYCLES says the Kestrel e-bike uses cells from Amberlune Power Co.
prompt: ~248 tokens, 1 LLM call
model said: The Kestrel battery lasts 70 km [d5]. Amberlune Power supplies it [d1, d10].
```

**Để ý:** "70 km" lọt vào prompt chỉ nhờ văn bản gốc của d5. Graph không có cạnh nào cho thông tin này, nhưng d5 nhắc tới seed nên đi kèm. Tài liệu d10 khớp vì Phần 5 đã gom "PELLINOR CYCLES" và "Kestrel e-bike" thành alias.

```mermaid
flowchart LR
  Q["câu hỏi<br/>'...Kestrel battery...'"] -- "khớp alias" --> S["seed: Kestrel"]
  S -- "5 cạnh<br/>d1, d3, d10" --> P["prompt<br/>~248 token"]
  S -- "thuộc C0" --> P
  S -- "4 tài liệu nhắc tên<br/>d1, d3, d5, d10" --> P
  P -- "1 lần gọi LLM" --> A["70 km [d5]<br/>Amberlune Power [d1, d10]"]
```

## 3. Global search: map trên từng report, reduce thành một câu trả lời

**Input.** Câu hỏi về cả corpus, không nhắc tên thực thể nào: "Which battery suppliers do the bike makers in this corpus rely on?"

**Code.** Bước map gửi riêng từng report cho model, nhận về các ý chấm điểm từ 0 tới 100. Bước reduce bỏ ý 0 điểm, sắp xếp phần còn lại, rồi xin một câu trả lời. Lưu thành `global_search.py`:

```python
import json
from reports import community_reports, estimate_tokens
from mock_llm import MockLLM

def global_search(question, llm, top=5, verbose=True):
    """Map: one call per community report returns scored points.
    Reduce: keep points with score > 0, best first, and write one answer from them."""
    points, map_tokens = [], 0
    for r in community_reports():
        prompt = (f"Using only this report, list points that help answer the question, "
                  f'each with a score 0-100. JSON: {{"points": [...]}}\n'
                  f"[{r['id']}] {r['title']}: {r['summary']}\nQuestion: {question}")
        map_tokens += estimate_tokens(prompt)
        got = json.loads(llm.complete(prompt))["points"]
        if verbose:
            print(f"map {r['id']}: ~{estimate_tokens(prompt)} tokens -> {len(got)} point{'s' * (len(got) != 1)}")
        points += [(p["score"], r["id"], p["text"]) for p in got]
    kept = sorted((p for p in points if p[0] > 0), reverse=True)[:top]
    context = "\n".join(f"[{cid}] ({score}) {text}" for score, cid, text in kept)
    prompt = f"Combine these points into one answer. Cite [community] ids.\n{context}\nQuestion: {question}"
    answer = llm.complete(prompt)
    calls = len(llm.prompts)
    return context, map_tokens, estimate_tokens(prompt), calls, answer

if __name__ == "__main__":
    from canned_answers import MAP_REPLIES, REDUCE_REPLY
    q = "Which battery suppliers do the bike makers in this corpus rely on?"
    context, map_t, red_t, calls, answer = global_search(q, MockLLM(MAP_REPLIES + [REDUCE_REPLY]))
    print("-- reduce context --")
    print(context)
    print(f"map ~{map_t} + reduce ~{red_t} = ~{map_t + red_t} tokens, {calls} LLM calls")
    print("model said:", answer)
```

**Output** của `python3 global_search.py`:

```text
map C0: ~99 tokens -> 1 point
map C1: ~98 tokens -> 2 points
-- reduce context --
[C1] (85) Pellmarsh Cycles gets the Swift battery from Corvane Cells.
[C0] (80) Pellinor Cycles gets the Kestrel battery from Amberlune Power.
[C1] (70) Corvane Cells also supplies the Heron, a Pellinor Cycles bike.
map ~197 + reduce ~88 = ~285 tokens, 3 LLM calls
model said: Two suppliers serve the bike makers. Amberlune Power supplies Pellinor Cycles (Kestrel) [C0]. Corvane Cells supplies Pellmarsh Cycles (Swift) and Pellinor Cycles (Heron) [C1].
```

**Để ý:** câu trả lời cần cả hai community, mà mỗi lần map chỉ thấy một. Chi phí map tăng theo số report, không phụ thuộc câu hỏi.

```mermaid
flowchart LR
  Q["câu hỏi về cả corpus"] --> M0["map C0<br/>~99 token"]
  Q --> M1["map C1<br/>~98 token"]
  M0 -- "1 ý: 80 điểm" --> R["reduce<br/>3 ý, ~88 token"]
  M1 -- "2 ý: 85, 70 điểm" --> R
  R -- "lần gọi LLM thứ 3" --> A["Amberlune Power [C0]<br/>Corvane Cells [C1]"]
```

Microsoft GraphRAG cũng có đúng hai chế độ này. [Local search](https://microsoft.github.io/graphrag/query/local_search/) của họ lấy các thực thể tìm được từ câu hỏi làm điểm vào graph. Sau đó hệ thống thêm cạnh, community report và đoạn văn bản liên quan cho tới khi đầy một context window cố định. [Global search](https://microsoft.github.io/graphrag/query/global_search/) chạy map trên các community report, chấm điểm từng ý, rồi reduce các ý quan trọng nhất thành câu trả lời cuối.

## Lỗi hay gặp: dồn mọi câu hỏi vào một chế độ

Giờ đổi chéo: mỗi câu hỏi chạy bằng chế độ còn lại. Lưu thành `wrong_mode.py`:

```python
from mock_llm import MockLLM
from local_search import local_search
from global_search import global_search
from canned_answers import WRONG_MAP_REPLIES, WRONG_REDUCE_REPLY, WRONG_LOCAL_REPLY

LOCAL_Q = "How far does the Kestrel battery last, and who supplies it?"
GLOBAL_Q = "Which battery suppliers do Pellinor Cycles and the other bike makers rely on?"

print("== local question, global search ==")
context, map_t, red_t, calls, answer = global_search(LOCAL_Q, MockLLM(WRONG_MAP_REPLIES + [WRONG_REDUCE_REPLY]))
print(f"'70 km' in context: {'70 km' in context}, ~{map_t + red_t} tokens, {calls} LLM calls")
print("model said:", answer)

print("== global question, local search ==")
seeds, context, tokens, answer = local_search(GLOBAL_Q, MockLLM([WRONG_LOCAL_REPLY]))
print(f"seeds: {seeds}, 'Pellmarsh' in context: {'Pellmarsh' in context}, ~{tokens} tokens")
print("model said:", answer)
```

**Output** của `python3 wrong_mode.py`:

```text
== local question, global search ==
map C0: ~97 tokens -> 1 point
map C1: ~96 tokens -> 0 points
'70 km' in context: False, ~240 tokens, 3 LLM calls
model said: Amberlune Power supplies the Kestrel battery [C0]. The reports do not say how far it lasts.
== global question, local search ==
seeds: ['Pellinor Cycles'], 'Pellmarsh' in context: False, ~326 tokens
model said: Pellinor Cycles relies on Amberlune Power for the Kestrel [d1] and Corvane Cells for the Heron [d6].
```

**Để ý:** cả hai câu trả lời đều đúng, và đều thiếu. Global tốn 3 lần gọi mà vẫn mất thông tin quãng đường, vì không bản tóm tắt nào giữ nó. Local xuất phát từ Pellinor Cycles và không bao giờ chạm tới Pellmarsh Cycles. Câu trả lời nghe rất trọn vẹn, nhưng bỏ sót hẳn một công ty.

**Cách sửa:** chọn chế độ theo dạng câu hỏi. Câu hỏi nhắc tên một thực thể thì đi local. Câu hỏi về "tất cả", "chính" hay "cả corpus" thì đi global, kể cả khi có nhắc một tên, như `GLOBAL_Q`.

## Tóm tắt

- Local search đọc vùng lân cận của một thực thể cùng tài liệu gốc, nên giữ chi tiết mà bản tóm tắt đã bỏ. Một lần gọi LLM.
- Global search đọc mọi community report, nên thấy cả corpus. Mỗi report một lần gọi, thêm một lần để reduce.
- Chọn sai chế độ vẫn ra câu trả lời trôi chảy, có trích nguồn. Vì vậy hãy kiểm xem context có chứa nổi câu trả lời hay không.

**Thử ngay:** chạy `python3 -c "from local_search import local_context; print(local_context('Which bikes use Corvane Cells batteries?')[1])"`. Đoán trước seed là gì, và có thấy cả Heron lẫn Swift không, rồi mới chạy.

## Tự kiểm tra

1. Không triple nào chứa "70 km", vậy sao local search vẫn tìm ra?
2. Lệnh ở phần Thử ngay in ra gì?
3. Nếu có 200 community thay vì 2, chi phí của chế độ nào tăng, và tăng bao nhiêu?

<details><summary>Xem đáp án</summary>

1. Local search còn thêm mọi tài liệu nhắc tới seed. d5 có nhắc Kestrel, nên cả đoạn văn của d5, gồm "70 km", vào prompt.
2. Seed là `Corvane Cells`, hàng xóm là Heron, Saltmere và Swift. Có bốn cạnh (d4, d6, d7, d12) và bốn tài liệu, nên cả hai xe đều hiện ra. Cả hai chỉ cách seed một bước.
3. Global search: 200 lần map và một lần reduce, so với 3 lần gọi hiện giờ. Chi phí local phụ thuộc vùng lân cận của seed, nên gần như không đổi.

</details>

**Đọc thêm:** global search ở đây chỉ đọc một tầng community. Có nhiều tầng thì bạn chọn tầng theo từng câu hỏi, đổi độ chi tiết lấy chi phí; series này chỉ giữ một tầng.

*Bài tiếp theo — Phần 8: Lazy indexing: trả phí lúc truy vấn.*
