---
title: 'Extractor dựa trên luật làm mốc'
description: 'Dùng bốn luật regex biến corpus 8 tài liệu thành triple, chấm điểm với bộ gold 12 triple, in precision, recall, F1 và từng triple bị sót. Chỉ có luật thì F1 đạt 0,76; thêm validator của Phần 2 thì precision lên 1,00. Python stdlib, output thật.'
date: 2026-12-25
category: AI
tags: [graphrag, information-extraction, regex, evaluation]
lang: vi
translationKey: graphrag-03-rule-based-extractor
series: graphrag
part: 3
draft: true
---

Phần 2 đã chốt triple nào được phép có. Giờ để chương trình tự viết triple. Bốn luật regex đọc corpus, một bộ gold cho biết lẽ ra phải tìm được gì, và điểm số đo xem luật làm tới đâu. Mọi extractor ở các phần sau phải vượt được con số này. Cần sẵn `corpus.py`, `schema.json` và `validate.py` của Phần 1 và Phần 2.

## Bạn sẽ dựng được gì

Một extractor, một điểm số, và danh sách đúng những triple bị sót:

```text
REJECT ('Saltmere', 'plant_in', 'Corvane Cells') [d7] -> subject 'Saltmere' is City, plant_in needs Company
rules + validator: found=8 gold=12 correct=8
  precision=1.00 recall=0.67 F1=0.80
  MISS  ('Heron', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Kestrel', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Tern', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Corvane Cells', 'plant_in', 'Saltmere') [d7]
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Rule-based extractor** | Các mẫu viết tay (ở đây là regex) biến câu văn thành triple. Không dùng model nào. |
| **Gold set** | Các triple mà một người đọc kỹ tìm ra trên cùng văn bản. Đây là đáp án. |
| **Precision** | Trong số triple extractor viết ra, bao nhiêu phần nằm trong gold set. |
| **Recall** | Trong số triple của gold set, extractor tìm được bao nhiêu phần. |
| **F1** | Trung bình điều hoà của precision và recall. Một con số để so các extractor. |

Toàn bộ pipeline, kèm đúng các con số sẽ thấy trong output:

```mermaid
flowchart LR
  C["corpus.py<br/>8 tài liệu"] -- "văn bản" --> R["rules.py<br/>regex R1-R4"]
  R -- "9 triple" --> V["validate.py<br/>kiểm schema"]
  V -- "loại 1: Saltmere plant_in ..." --> X["bỏ"]
  V -- "giữ 8" --> S["score.py"]
  G["gold.py<br/>12 triple"] --> S
  S -- "P 1.00, R 0.67, F1 0.80" --> M["4 dòng MISS"]
```

## 1. Viết đáp án trước

**Input.** Đọc `corpus.py`, ghi ra mọi sự kiện mà schema cho phép. Giữ cả tài liệu nguồn: d1 và d3 cùng nói Pellinor Cycles làm ra Kestrel, và mỗi chỗ tính một dòng. Lưu thành `gold.py`:

```python
from collections import Counter

# Every schema fact a careful reader finds in corpus.py, one row per (fact, doc)
GOLD = [
    ("Kestrel", "made_by", "Pellinor Cycles", "d1"),
    ("Kestrel", "battery_from", "Amberlune Power", "d1"),
    ("Amberlune Power", "plant_in", "Port Ellery", "d2"),
    ("Pellinor Cycles", "founded_by", "Ilse Marten", "d3"),
    ("Kestrel", "made_by", "Pellinor Cycles", "d3"),
    ("Heron", "made_by", "Pellinor Cycles", "d3"),
    ("Tern", "made_by", "Pellinor Cycles", "d3"),
    ("Corvane Cells", "plant_in", "Saltmere", "d4"),
    ("Heron", "made_by", "Pellinor Cycles", "d6"),
    ("Heron", "battery_from", "Corvane Cells", "d6"),
    ("Corvane Cells", "plant_in", "Saltmere", "d7"),
    ("Tern", "made_by", "Pellinor Cycles", "d8"),
]

if __name__ == "__main__":
    print(len(GOLD), "gold triples")
    for rel, n in sorted(Counter(r for _, r, _, _ in GOLD).items()):
        print(f"  {rel:12} {n}")
    print("docs:", sorted({d for *_, d in GOLD}))
```

**Output** khi chạy `python3 gold.py`:

```text
12 gold triples
  battery_from 2
  founded_by   1
  made_by      6
  plant_in     3
docs: ['d1', 'd2', 'd3', 'd4', 'd6', 'd7', 'd8']
```

**Để ý:** d5 không có dòng nào. Câu "pin chạy được 70 km" đúng, nhưng `schema.json` không có relation nào chứa được nó.

## 2. Bốn luật regex, mỗi relation một luật

**Code.** Lưu thành `rules.py`. Một chuỗi từ viết hoa liền nhau được coi là một cái tên. Khi câu chỉ nói "Its battery" hay "Its main factory", subject là chủ đề của tài liệu, tức cái tên đầu tiên.

```python
import re
from corpus import DOCS

NAME = r"[A-Z][a-z]+(?: [A-Z][a-z]+)*"   # one or more Capitalised words

# (rule id, relation, regex). A rule with no (?P<s>...) group uses the doc's topic as subject.
RULES = [
    ("R1", "made_by",      rf"The (?P<s>{NAME}) is an? [\w -]+? from (?P<o>{NAME})"),
    ("R2", "battery_from", rf"Its battery(?: pack)? (?:is supplied by|comes from) (?P<o>{NAME})"),
    ("R3", "plant_in",     rf"(?:plant|factory) (?:is )?(?:in|for) (?P<o>{NAME})"),
    ("R4", "founded_by",   rf"(?P<s>{NAME}) is an? [\w ]+? founded by (?P<o>{NAME})"),
]

def topic(text):
    """The doc's first name, skipping a leading 'The'."""
    return re.search(NAME, re.sub(r"^The ", "", text)).group()

def extract(docs=DOCS, verbose=False):
    triples = []
    for doc_id, text in docs.items():
        for rule_id, rel, pattern in RULES:
            for m in re.finditer(pattern, text):
                s = m.groupdict().get("s") or topic(text)
                t = (s, rel, m.group("o"), doc_id)
                triples.append(t)
                if verbose:
                    print(f"{rule_id} {doc_id}: {t[:3]}")
    return triples

if __name__ == "__main__":
    found = extract(verbose=True)
    print(len(found), "triples from", len({t[3] for t in found}), "docs")
```

**Output** khi chạy `python3 rules.py`:

```text
R1 d1: ('Kestrel', 'made_by', 'Pellinor Cycles')
R2 d1: ('Kestrel', 'battery_from', 'Amberlune Power')
R3 d2: ('Amberlune Power', 'plant_in', 'Port Ellery')
R4 d3: ('Pellinor Cycles', 'founded_by', 'Ilse Marten')
R3 d4: ('Corvane Cells', 'plant_in', 'Saltmere')
R1 d6: ('Heron', 'made_by', 'Pellinor Cycles')
R2 d6: ('Heron', 'battery_from', 'Corvane Cells')
R3 d7: ('Saltmere', 'plant_in', 'Corvane Cells')
R1 d8: ('Tern', 'made_by', 'Pellinor Cycles')
9 triples from 7 docs
```

**Để ý:** R3 khớp ở d7 và viết ngược chiều cạnh. Cụm "factory for Corvane Cells" khớp với `for`, còn chủ đề của d7 lại là thành phố Saltmere.

## 3. Chấm điểm với gold set

**Code.** Lưu thành `score.py`. Cả hai danh sách được đổi thành tập `(subject, relation, object, doc)`. Một triple chỉ được tính đúng khi lấy từ đúng tài liệu.

```python
from gold import GOLD
from rules import extract

def score(found, gold=GOLD, label="rules"):
    found, gold = set(found), set(gold)
    tp = found & gold
    p = len(tp) / len(found) if found else 0.0
    r = len(tp) / len(gold)
    f1 = 2 * p * r / (p + r) if p + r else 0.0
    print(f"{label}: found={len(found)} gold={len(gold)} correct={len(tp)}")
    print(f"  precision={p:.2f} recall={r:.2f} F1={f1:.2f}")
    for t in sorted(gold - found, key=lambda t: (t[3], t)):
        print(f"  MISS  {t[:3]} [{t[3]}]")
    for t in sorted(found - gold, key=lambda t: (t[3], t)):
        print(f"  WRONG {t[:3]} [{t[3]}]")
    return p, r, f1

if __name__ == "__main__":
    score(extract())
```

**Output** khi chạy `python3 score.py`:

```text
rules: found=9 gold=12 correct=8
  precision=0.89 recall=0.67 F1=0.76
  MISS  ('Heron', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Kestrel', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Tern', 'made_by', 'Pellinor Cycles') [d3]
  MISS  ('Corvane Cells', 'plant_in', 'Saltmere') [d7]
  WRONG ('Saltmere', 'plant_in', 'Corvane Cells') [d7]
```

**Để ý:** ba trong bốn triple bị sót đến từ cùng một câu. Gom theo nguyên nhân thì thấy rõ:

```mermaid
flowchart LR
  D3["d3: 'The company makes the<br/>Kestrel, Heron and Tern.'"] -- "subject là 'The company',<br/>object là một danh sách" --> M1["sót 3 made_by"]
  D7["d7: 'Saltmere city council approved<br/>a second factory for Corvane Cells.'"] -- "tên thành phố đứng đầu,<br/>R3 lấy làm subject" --> M2["sót 1 plant_in<br/>+ 1 WRONG ngược chiều"]
```

## 4. Validator gạt bỏ triple sai

**Code.** Lưu thành `pipeline.py`. Script chạy các luật, bỏ những gì `validate.check` từ chối, rồi chấm điểm phần còn lại.

```python
from rules import extract
from validate import check
from score import score

found = extract()
kept = []
for t in found:
    reason = check(t)
    if reason:
        print(f"REJECT {t[:3]} [{t[3]}] -> {reason}")
    else:
        kept.append(t)
score(kept, label="rules + validator")
```

**Output:** chính là khối ở mục "Bạn sẽ dựng được gì": `precision=1.00 recall=0.67 F1=0.80`.

**Để ý:** schema cứu được precision chứ không cứu được recall. Sự kiện ở d7 vẫn thiếu. Chỉ một bộ đọc tốt hơn mới lấy lại được nó.

## Lỗi hay gặp: chấm theo sự kiện, bỏ mất nguồn

Rất dễ muốn so `(subject, relation, object)` và bỏ qua tài liệu. Lưu thành `score_facts.py`:

```python
from gold import GOLD
from rules import extract
from validate import check
from score import score

drop_source = lambda ts: {t[:3] for t in ts}
kept = [t for t in extract() if check(t) is None]
score(drop_source(kept), drop_source(GOLD), label="facts only")
```

**Output:**

```text
facts only: found=8 gold=8 correct=8
  precision=1.00 recall=1.00 F1=1.00
```

**Để ý:** cùng extractor đó giờ trông hoàn hảo. Sự kiện nào ở d3 cũng xuất hiện ở một tài liệu khác, nên chỗ sót biến mất. Thêm một sản phẩm chỉ d3 nhắc tới là recall tụt, mà không có cảnh báo nào.

**Cách sửa:** giữ doc ID trong cả hai tập, như `score.py` đang làm. Đằng nào Phần 10 cũng cần các ID này để dẫn nguồn.

## Tóm tắt

- Viết `gold.py` trước extractor. Không có đáp án thì điểm số chẳng nói lên gì.
- Bốn luật regex tìm được 8 trên 12 triple gold, toàn ở những câu có đúng dáng của luật.
- Validator của Phần 2 bỏ được triple ngược chiều duy nhất. Bốn chỗ sót cần một bộ đọc hiểu được "The company" và danh sách.

**Thử ngay:** thêm luật R5 cho mẫu "The company makes the A, B and C". Tách danh sách theo `", "` và `" and "`, dùng `topic(text)` làm object. Đoán recall mới trước, rồi chạy `pipeline.py`.

## Tự kiểm tra

1. Vì sao ở d7, R3 lấy Saltmere làm subject?
2. Thêm R5 và bật validator, triple gold nào vẫn bị sót?

<details><summary>Xem đáp án</summary>

1. R3 không có nhóm subject nên dùng chủ đề của tài liệu. Cái tên đầu tiên trong d7 là "Saltmere".
2. `('Corvane Cells', 'plant_in', 'Saltmere') [d7]`. Recall lên 11/12 = 0,92, F1 đạt 0,96.

</details>

**Đọc thêm:** một model named-entity recognition (NER) đã huấn luyện có thể thay cho regex `NAME`. Series này bỏ qua bước đó và chuyển thẳng sang LLM.

*Bài tiếp theo — Phần 4: Trích xuất bằng LLM có validator.*
