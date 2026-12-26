---
title: 'Trích xuất bằng LLM có validator'
description: 'Đưa schema.json vào prompt, parse JSON model trả về, rồi chặn mọi triple sai schema hoặc nhắc tới thứ tài liệu nguồn không hề viết. MockLLM đóng vai model. Chấm trên bộ gold của Phần 3: luật đạt F1 0,80, LLM có validator đạt F1 0,96. Python stdlib, output thật.'
date: 2026-12-25
category: AI
tags: [graphrag, information-extraction, llm, validation]
lang: vi
translationKey: graphrag-04-llm-extraction-schema
series: graphrag
part: 4
draft: true
---

Ở Phần 3, luật regex sót bốn triple gold vì không đọc nổi câu "The company makes the Kestrel, Heron and Tern". Model ngôn ngữ thì đọc được. Có điều model cũng tự bịa relation và mượn sự kiện từ tài liệu khác. Bài này cho model trích xuất, chặn chỗ nó sai, rồi chấm cả hai extractor trên cùng bộ gold. Cần sẵn các file của Phần 3.

## Bạn sẽ dựng được gì

Danh sách triple bị loại, mỗi dòng kèm lý do, rồi bảng so luật với LLM:

```text
REJECT ('Ilse Marten', 'ceo_of', 'Pellinor Cycles') [d3] -> unknown relation 'ceo_of'
REJECT ('Saltmere', 'population', '80,000') [d4] -> unknown relation 'population'
REJECT ('Kestrel', 'range_km', '70') [d5] -> unknown relation 'range_km'
REJECT ('Kestrel', 'battery_from', 'Amberlune Power') [d5] -> object 'Amberlune Power' not in d5 text
REJECT ('Tern', 'made_by', 'Pellinor') [d8] -> object 'Pellinor' has no type
REJECT ('Tern', 'battery_from', 'none') [d8] -> object 'none' has no type
11/17 kept
extractor              found correct    P    R   F1
rules                      9       8 0.89 0.67 0.76
rules + schema             8       8 1.00 0.67 0.80
llm                       17      11 0.65 0.92 0.76
llm + schema              12      11 0.92 0.92 0.92
llm + schema + ground     11      11 1.00 0.92 0.96
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **MockLLM** | Class đóng thế model, phát lại các câu trả lời soạn sẵn để code chạy không cần API key. |
| **Structured output** | Yêu cầu model trả lời theo một khuôn JSON cố định để code parse được. |
| **Hallucinated triple** | Triple do model viết ra mà văn bản nguồn không hề nói. |
| **Grounding check** | Mọi cái tên trong triple phải có mặt trong chính tài liệu mà triple ghi là nguồn. |

Toàn bộ lượt chạy, kèm đúng các con số trong output ở trên:

```mermaid
flowchart LR
  C["corpus.py<br/>8 tài liệu"] -- "mỗi tài liệu 1 prompt" --> L["MockLLM"]
  S["schema.json<br/>4 relation"] -- "liệt kê trong prompt" --> L
  L -- "17 triple" --> V["validate.check"]
  V -- "3 relation lạ,<br/>2 tên không có type" --> X["bị loại: 6"]
  V -- "qua 12" --> G["grounded()"]
  G -- "1 không có trong d5" --> X
  G -- "giữ 11" --> F["compare.py<br/>P 1.00, R 0.92, F1 0.96"]
```

## 1. Dựng prompt từ `schema.json`

**Input.** Model thấy đúng những type và relation mà validator đang kiểm, đọc thẳng từ file. MockLLM đóng vai model để bạn chạy được không cần key. Muốn thay bằng client thật thì chỉ đổi hàm `complete()`. Lưu thành `mock_llm.py`:

```python
class MockLLM:
    """Plays the model: replays canned replies in order, so no API key is needed."""
    def __init__(self, replies, verbose=False):
        self.replies, self.prompts, self.verbose = list(replies), [], verbose

    def complete(self, prompt):
        self.prompts.append(prompt)
        reply = self.replies.pop(0)
        if self.verbose:
            print("model said:", reply)
        return reply
```

Câu trả lời cho d1 tới d8 nằm trong `canned.py`. Vài câu cố tình sai, đúng kiểu model thật hay sai. Bạn sẽ gặp một relation ngoài schema, một tên viết tắt, một sự kiện chép từ tài liệu khác và một câu trả lời bọc trong code fence. Mở file ra để xem đủ tám câu.

**Code.** Lưu thành `llm_extract.py`:

```python
import json, re
from corpus import DOCS
from validate import SCHEMA

def build_prompt(text):
    rels = "\n".join(f"- {r}: {d['domain']} -> {d['range']}"
                     for r, d in SCHEMA["relations"].items())
    return ("Extract facts from the text as triples.\n"
            f"Entity types: {', '.join(SCHEMA['entity_types'])}\n"
            f"Allowed relations:\n{rels}\n"
            'Reply with JSON only: {"triples": [{"s": ..., "r": ..., "o": ...}]}\n'
            f"Text: {text}")

def parse_reply(reply):
    """Take the outermost {...} so a fenced or chatty reply still parses."""
    m = re.search(r"\{.*\}", reply, re.S)
    return json.loads(m.group()) if m else {"triples": []}

def extract_llm(llm, docs=DOCS):
    triples = []
    for doc_id, text in docs.items():
        data = parse_reply(llm.complete(build_prompt(text)))
        triples += [(t["s"], t["r"], t["o"], doc_id) for t in data["triples"]]
    return triples

if __name__ == "__main__":
    from mock_llm import MockLLM
    from canned import REPLIES
    llm = MockLLM(REPLIES[2:3], verbose=True)
    print(build_prompt(DOCS["d3"]))
    print("---")
    for t in extract_llm(llm, {"d3": DOCS["d3"]}):
        print(t)
```

**Output** của `python3 llm_extract.py` (chỉ chạy d3):

```text
Extract facts from the text as triples.
Entity types: City, Company, Person, Product
Allowed relations:
- battery_from: Product -> Company
- founded_by: Company -> Person
- made_by: Product -> Company
- plant_in: Company -> City
Reply with JSON only: {"triples": [{"s": ..., "r": ..., "o": ...}]}
Text: Pellinor Cycles is a bike company founded by Ilse Marten. The company makes the Kestrel, Heron and Tern.
---
model said: {"triples": [{"s": "Pellinor Cycles", "r": "founded_by", "o": "Ilse Marten"}, {"s": "Ilse Marten", "r": "ceo_of", "o": "Pellinor Cycles"}, {"s": "Kestrel", "r": "made_by", "o": "Pellinor Cycles"}, {"s": "Heron", "r": "made_by", "o": "Pellinor Cycles"}, {"s": "Tern", "r": "made_by", "o": "Pellinor Cycles"}]}
('Pellinor Cycles', 'founded_by', 'Ilse Marten', 'd3')
('Ilse Marten', 'ceo_of', 'Pellinor Cycles', 'd3')
('Kestrel', 'made_by', 'Pellinor Cycles', 'd3')
('Heron', 'made_by', 'Pellinor Cycles', 'd3')
('Tern', 'made_by', 'Pellinor Cycles', 'd3')
```

**Để ý:** model lấy lại được ba triple `made_by` mà Phần 3 bỏ sót. Model còn viết thêm `ceo_of`, một relation không hề có trong prompt.

## 2. Chặn từng triple: kiểm schema trước, rồi tới văn bản nguồn

**Code.** Lưu thành `llm_validate.py`. File này dùng lại `check()` của Phần 2 và thêm một phép kiểm mà schema không làm được: hai cái tên có nằm trong tài liệu không?

```python
from corpus import DOCS
from validate import check

def grounded(triple):
    """Both names must appear in the doc the triple claims to come from."""
    s, r, o, src = triple
    for role, name in [("subject", s), ("object", o)]:
        if name not in DOCS[src]:
            return f"{role} {name!r} not in {src} text"
    return None

def gate(triples, grounding=True, verbose=True):
    kept = []
    for t in triples:
        reason = check(t) or (grounded(t) if grounding else None)
        if reason and verbose:
            print(f"REJECT {t[:3]} [{t[3]}] -> {reason}")
        if not reason:
            kept.append(t)
    if verbose:
        print(f"{len(kept)}/{len(triples)} kept")
    return kept

if __name__ == "__main__":
    from mock_llm import MockLLM
    from canned import REPLIES
    from llm_extract import extract_llm
    gate(extract_llm(MockLLM(REPLIES)))
```

**Output** của `python3 llm_validate.py`: sáu dòng `REJECT` và dòng `11/17 kept` ở mục "Bạn sẽ dựng được gì".

**Để ý:** triple ở d5 qua được schema. Kestrel là Product, Amberlune Power là Company, và sự kiện này còn đúng thật (d1 có viết). Chỉ grounding check mới thấy d5 không hề nhắc tới Amberlune Power. Diễn biến ở d5:

```mermaid
sequenceDiagram
  participant P as llm_extract.py
  participant M as MockLLM
  participant V as llm_validate.py
  P->>M: prompt có 4 relation + văn bản d5
  M-->>P: Kestrel range_km 70, Kestrel battery_from Amberlune Power
  P->>V: 2 triple gắn nguồn d5
  V-->>P: loại triple 1, relation lạ range_km
  V-->>P: loại triple 2, Amberlune Power không có trong d5
```

## 3. Chấm luật và LLM trên cùng bộ gold

**Code.** Lưu thành `compare.py`. Script chạy cả hai extractor và chấm từng tầng với `GOLD` của Phần 3.

```python
from gold import GOLD
from rules import extract
from validate import check
from mock_llm import MockLLM
from canned import REPLIES
from llm_extract import extract_llm
from llm_validate import gate

def prf(found, gold=set(GOLD)):
    found = set(found)
    tp = len(found & gold)
    p, r = tp / len(found), tp / len(gold)
    return len(found), tp, p, r, 2 * p * r / (p + r)

rules = extract()
llm = extract_llm(MockLLM(REPLIES))
rows = [
    ("rules",                 rules),
    ("rules + schema",        [t for t in rules if check(t) is None]),
    ("llm",                   llm),
    ("llm + schema",          gate(llm, grounding=False, verbose=False)),
    ("llm + schema + ground", gate(llm, verbose=False)),
]
print(f"{'extractor':22} found correct    P    R   F1")
for name, ts in rows:
    n, tp, p, r, f1 = prf(ts)
    print(f"{name:22} {n:5} {tp:7} {p:.2f} {r:.2f} {f1:.2f}")
best = set(rows[-1][1])
for t in sorted(set(GOLD) - best):
    print(f"MISS  {t[:3]} [{t[3]}]")
for t in sorted(set(rows[3][1]) - set(GOLD)):
    print(f"WRONG {t[:3]} [{t[3]}] (llm + schema)")
```

**Output** của `python3 compare.py`:

```text
extractor              found correct    P    R   F1
rules                      9       8 0.89 0.67 0.76
rules + schema             8       8 1.00 0.67 0.80
llm                       17      11 0.65 0.92 0.76
llm + schema              12      11 0.92 0.92 0.92
llm + schema + ground     11      11 1.00 0.92 0.96
MISS  ('Tern', 'made_by', 'Pellinor Cycles') [d8]
WRONG ('Kestrel', 'battery_from', 'Amberlune Power') [d5] (llm + schema)
```

**Để ý:** LLM chưa qua validator chỉ đạt F1 0,76, bằng đúng luật regex chưa qua validator. Model kéo recall lên, validator giữ precision. Thiếu một trong hai là hụt.

## Lỗi hay gặp: gọi `json.loads` thẳng lên câu trả lời

Câu trả lời cho d2 mở đầu bằng "Here are the triples:" rồi bọc JSON trong code fence. Lưu thành `naive_parse.py`:

```python
import json
from canned import REPLIES

reply = REPLIES[1]          # the d2 reply
print(json.loads(reply))
```

**Output:**

```text
Traceback (most recent call last):
…
    print(json.loads(reply))
…
json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)
```

**Để ý:** nếu đặt trong `extract_llm()`, chỉ một câu trả lời lắm lời này đã làm lượt chạy dừng ở d2. Các tài liệu d3 tới d8 không bao giờ được đọc.

**Cách sửa:** parse qua `parse_reply()`, hàm này chỉ lấy khối `{...}` ngoài cùng. Câu trả lời không có JSON thì tài liệu đó ra 0 triple và lượt chạy vẫn đi tiếp.

## Tóm tắt

- Dựng prompt từ `schema.json` để model và validator cùng đọc một bộ luật.
- Schema check chặn relation bịa và tên không có type. Grounding check chặn những sự kiện đúng type nhưng chép từ tài liệu khác.
- Trên bộ gold của Phần 3, LLM qua cả hai phép kiểm đạt F1 0,96, còn luật chỉ đạt 0,80.

**Thử ngay:** trước khi gọi `gate()`, đổi tên viết tắt `"Pellinor"` thành `"Pellinor Cycles"` trong mọi triple. Đoán trước dòng `llm + schema + ground` mới, rồi chạy `compare.py`.

## Tự kiểm tra

1. Vì sao `('Kestrel', 'battery_from', 'Amberlune Power') [d5]` qua được `validate.check`?
2. Ở phần Thử ngay, P, R và F1 sau khi đổi tên là bao nhiêu?

<details><summary>Xem đáp án</summary>

1. Hai cái tên đều đúng type mà `battery_from` cần. Schema chỉ kiểm type, còn d5 viết gì thì schema không biết.
2. found=12, correct=12, nên P 1,00, R 1,00, F1 1,00. Triple có `'none'` vẫn bị loại.

</details>

**Đọc thêm:** nhiều API model có thể ép câu trả lời khớp một JSON Schema. Cách đó sửa được khuôn của câu trả lời. Bạn vẫn cần cả hai phép kiểm ở đây, vì triple đúng khuôn vẫn có thể sai. Gộp các tên viết tắt như "Pellinor" về một thực thể là việc của Phần 5.

*Bài tiếp theo — Phần 5: Entity resolution: gộp thực thể trùng.*
