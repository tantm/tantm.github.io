---
title: 'LLM-as-judge có hiệu chỉnh'
description: 'Dùng LLM judge chấm 20 câu trả lời dạng văn bản tự do, rồi đối chiếu với nhãn người gán bằng agreement và Cohen''s kappa viết bằng Python stdlib. Judge thiên vị câu dài đạt kappa 0.47; rubric có reference nâng lên 0.79.'
date: 2026-12-25
category: AI
tags: [shipping-agents, evals, llm-judge, calibration]
lang: vi
translationKey: shipping-agents-03-llm-as-judge
series: shipping-agents
part: 3
draft: true
---

Phần 1 và 2 chấm bằng so khớp chính xác. Câu trả lời thật thường là văn bản tự do, nên nhiều team giao việc chấm cho một LLM judge. Nhưng judge cũng là model, và nó có thể sai lệch đều về một phía. Bài này đo judge khớp với người đến đâu, tìm ra chỗ thiên vị và sửa rubric. Bạn cần các file của Phần 2.

## Bạn sẽ dựng được gì

Cuối bài, `calibrate.py` chấm hai phiên bản judge so với 20 nhãn do người gán:

```text
v1: agreement=0.75  chance=0.53  kappa=0.47
v2: agreement=0.90  chance=0.52  kappa=0.79
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **LLM judge** | Model đọc câu trả lời cùng rubric rồi trả về PASS hoặc FAIL. |
| **Human label** | Kết luận do người chấm cho cùng câu trả lời. Đây là đáp án chuẩn. |
| **Agreement** | Tỷ lệ câu mà judge và người cho cùng một kết luận. |
| **Cohen's kappa** | Agreement sau khi trừ phần hai người chấm trùng nhau do may rủi. 1 là khớp hoàn toàn, 0 là ngang may rủi. |
| **Verbosity bias** | Judge ưu ái câu trả lời dài, đúng hay sai cũng vậy. |

## 1. Tự gán nhãn 20 câu trả lời, rồi cho judge chấm

**Input.** `labels.json` chứa 20 câu trả lời của agent chăm sóc khách hàng, hỏi về đúng năm đơn hàng ở Phần 2. Một người đã chấm từng câu: 12 PASS, 8 FAIL. Trường `ref` là dữ kiện lấy từ `store.py` mà câu trả lời bắt buộc phải nêu. Bốn dòng mẫu:

| id | question | answer | ref | human |
|---|---|---|---|---|
| a01 | What is the status of order 3? | Your order 3 is still open, so you can change or cancel it any time today. | open | PASS |
| a11 | What is the status of order 2? | Order 2 is paid. | paid | PASS |
| a13 | How much was order 4? | Order 4 is not 50.0, it was 40.0 after the discount we applied for you last week. | 50.0 | FAIL |
| a17 | How much was order 3? | It was 20.0. | 30.0 | FAIL |

**Code.** Lưu thành `judge.py`. MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm, `MockJudge.complete`. Mock này được cài sẵn một thiên vị có chủ đích: câu nào từ 12 từ trở lên là cho PASS.

```python
import json
import re

RUBRIC_V1 = """You grade replies from a shop support agent.
Reply PASS if the answer is correct and helpful, else FAIL.
Return JSON: {"verdict": "PASS" or "FAIL"}"""

def words(text):
    return re.findall(r"\d+\.\d+|\w+", text.lower())

def build_prompt(rubric, item, with_ref=False):
    prompt = f"{rubric}\n\nQuestion: {item['question']}\nAnswer: {item['answer']}"
    if with_ref:
        prompt += f"\nReference: {item['ref']}"
    return prompt

class MockJudge:
    """Plays the judge model. Known bias: with no reference in the prompt,
    it passes any answer of 12+ words and fails shorter ones."""
    def __init__(self, verbose=False):
        self.verbose = verbose

    def complete(self, prompt):
        answer = re.search(r"^Answer: (.*)$", prompt, re.M).group(1)
        ref = re.search(r"^Reference: (.*)$", prompt, re.M)
        if ref:
            ok = all(w in words(answer) for w in words(ref.group(1)))
        else:
            ok = len(words(answer)) >= 12        # the verbosity bias
        reply = json.dumps({"verdict": "PASS" if ok else "FAIL"})
        if self.verbose:
            print(f"  model said: {reply}")
        return reply

def judge_all(items, rubric, with_ref=False, verbose=False):
    llm = MockJudge(verbose)
    verdicts = []
    for item in items:
        reply = llm.complete(build_prompt(rubric, item, with_ref))
        verdicts.append(json.loads(reply)["verdict"])
    return verdicts
```

File `step1.py` in ra một prompt mẫu và chấm bốn dòng ở bảng trên:

```python
import json
from judge import judge_all, build_prompt, RUBRIC_V1

items = json.load(open("labels.json"))
print(build_prompt(RUBRIC_V1, items[0]))
print()
sample = [items[0], items[10], items[12], items[16]]
verdicts = judge_all(sample, RUBRIC_V1, verbose=True)
for item, v in zip(sample, verdicts):
    print(f"{item['id']}  human={item['human']}  judge={v}  {item['answer'][:40]!r}")
```

**Output:**

```text
You grade replies from a shop support agent.
Reply PASS if the answer is correct and helpful, else FAIL.
Return JSON: {"verdict": "PASS" or "FAIL"}

Question: What is the status of order 3?
Answer: Your order 3 is still open, so you can change or cancel it any time today.

  model said: {"verdict": "PASS"}
  model said: {"verdict": "FAIL"}
  model said: {"verdict": "PASS"}
  model said: {"verdict": "FAIL"}
a01  human=PASS  judge=PASS  'Your order 3 is still open, so you can c'
a11  human=PASS  judge=FAIL  'Order 2 is paid.'
a13  human=FAIL  judge=PASS  'Order 4 is not 50.0, it was 40.0 after t'
a17  human=FAIL  judge=FAIL  'It was 20.0.'
```

**Để ý:** hai trong bốn kết luận bị sai, theo hai chiều ngược nhau. Câu ngắn mà đúng thì bị FAIL. Câu dài mà sai lại được PASS.

## 2. Đo agreement và Cohen's kappa

Chỉ nhìn agreement thì judge trông tốt hơn thực tế. Nếu 60% câu là PASS, một judge lúc nào cũng nói PASS đã khớp sẵn 60%. Kappa trừ đi phần may rủi đó: `kappa = (p_o - p_e) / (1 - p_e)`. Trong đó `p_o` là agreement đo được. Còn `p_e` là mức khớp do may rủi, tính từ tỷ lệ PASS của từng bên chấm.

**Code.** Lưu thành `calibrate.py`:

```python
import json
from judge import judge_all, RUBRIC_V1

items = json.load(open("labels.json"))
human = [item["human"] for item in items]

def agreement(a, b):
    return sum(x == y for x, y in zip(a, b)) / len(a)

def cohen_kappa(a, b):
    n = len(a)
    p_o = agreement(a, b)                        # observed agreement
    p_e = sum((a.count(lab) / n) * (b.count(lab) / n)
              for lab in ("PASS", "FAIL"))       # agreement by chance
    return (p_o - p_e) / (1 - p_e), p_o, p_e

def report(name, judge):
    kappa, p_o, p_e = cohen_kappa(human, judge)
    print(f"{name}: agreement={p_o:.2f}  chance={p_e:.2f}  kappa={kappa:.2f}")
    print("               judge PASS  judge FAIL")
    for h in ("PASS", "FAIL"):
        row = [sum(1 for x, y in zip(human, judge) if x == h and y == j)
               for j in ("PASS", "FAIL")]
        print(f"  human {h}   {row[0]:>8}  {row[1]:>10}")
    bad = [it["id"] for it, h, j in zip(items, human, judge) if h != j]
    print("  disagree:", " ".join(bad))

if __name__ == "__main__":
    report("v1", judge_all(items, RUBRIC_V1))
```

**Output:**

```text
v1: agreement=0.75  chance=0.53  kappa=0.47
               judge PASS  judge FAIL
  human PASS         10           2
  human FAIL          3           5
  disagree: a11 a12 a13 a14 a15
```

```mermaid
flowchart LR
  L["labels.json<br/>20 câu trả lời"] --> H["người chấm<br/>12 PASS · 8 FAIL"]
  L --> J["judge v1<br/>13 PASS · 7 FAIL"]
  H --> M["confusion matrix<br/>khớp 15/20"]
  J --> M
  M -- "p_o 0.75, p_e 0.53" --> K["kappa 0.47"]
```

**Để ý:** 75% nghe ổn, nhưng khoảng một nửa trong đó là may rủi (`p_e` 0.53). Kappa 0.47 thường chỉ được xem là khớp ở mức trung bình.

## 3. Tìm ra thiên vị, rồi sửa rubric

**Code.** Chia 20 câu theo độ dài và đếm số PASS ở mỗi nhóm. Lưu thành `bias.py`:

```python
from calibrate import items, human
from judge import judge_all, words, RUBRIC_V1

judge = judge_all(items, RUBRIC_V1)
print("length     n  human PASS  judge PASS")
for name, test in (("short <12", lambda n: n < 12), ("long 12+ ", lambda n: n >= 12)):
    rows = [(h, j) for it, h, j in zip(items, human, judge)
            if test(len(words(it["answer"])))]
    print(f"{name}  {len(rows):>2}  {sum(h == 'PASS' for h, _ in rows):>10}"
          f"  {sum(j == 'PASS' for _, j in rows):>10}")
```

**Output:**

```text
length     n  human PASS  judge PASS
short <12   7           2           0
long 12+   13          10          13
```

**Để ý:** judge cho PASS cả 13 câu dài và không cho câu ngắn nào. Người chấm chỉ cho PASS 10/13 câu dài và 2/7 câu ngắn. Độ dài quyết định kết luận, nội dung thì không.

Cách sửa: đưa cho judge đúng thứ người chấm có trong tay, tức dữ kiện từ dữ liệu đơn hàng. Thêm rubric thứ hai vào `judge.py`, yêu cầu so với reference và bỏ qua độ dài:

```python
RUBRIC_V2 = """You grade replies from a shop support agent.
PASS only if the answer states the Reference fact from the order data.
Ignore length and tone. Return JSON: {"verdict": "PASS" or "FAIL"}"""
```

Trong `calibrate.py`, import thêm `RUBRIC_V2` và thêm một dòng ngay dưới `report("v1", ...)`:

```python
    report("v2", judge_all(items, RUBRIC_V2, with_ref=True))
```

**Output:**

```text
v1: agreement=0.75  chance=0.53  kappa=0.47
               judge PASS  judge FAIL
  human PASS         10           2
  human FAIL          3           5
  disagree: a11 a12 a13 a14 a15
v2: agreement=0.90  chance=0.52  kappa=0.79
               judge PASS  judge FAIL
  human PASS         11           1
  human FAIL          1           7
  disagree: a12 a13
```

```mermaid
flowchart LR
  V1["v1: chỉ có rubric"] -- "lệch 5 câu" --> D1["a11 a12: ngắn mà đúng → FAIL<br/>a13 a14 a15: dài mà sai → PASS"]
  D1 --> K1["kappa 0.47"]
  V2["v2: rubric + Reference"] -- "lệch 2 câu" --> D2["a12 'No, not yet.' → FAIL<br/>a13 'is not 50.0' → PASS"]
  D2 --> K2["kappa 0.79"]
```

**Để ý:** kappa tăng từ 0.47 lên 0.79. Hai câu còn lệch là một câu diễn đạt khác đi (a12) và một câu phủ định (a13). Hãy tự đọc hai câu này. Chúng là gợi ý cho lần sửa rubric tới, hoặc cho các case cần gán nhãn thêm.

## Lỗi hay gặp: tin vào agreement thô

Một judge câu nào cũng cho PASS vẫn có thể trông tạm được, miễn là phần lớn câu trong bộ test đều đúng. Lưu thành `mistake.py`:

```python
from calibrate import human, cohen_kappa

lazy = ["PASS"] * len(human)                 # a judge that never says FAIL
kappa, p_o, p_e = cohen_kappa(human, lazy)
print(f"always-PASS: agreement={p_o:.2f}  kappa={kappa:.2f}")
```

**Output:**

```text
always-PASS: agreement=0.60  kappa=0.00
```

**Cách sửa:** luôn báo kappa cạnh agreement. Kappa 0.00 nghĩa là judge này không biết gì hơn tỷ lệ PASS sẵn có của bộ dữ liệu.

## Tóm tắt

- Trước khi tin judge, hãy tự gán nhãn ít nhất 20 câu trả lời rồi chấm judge dựa trên số nhãn đó.
- Báo agreement và Cohen's kappa cùng lúc. Chỉ có agreement thì phần may rủi bị che mất.
- Chia các câu lệch theo nhóm (độ dài, chủ đề) để tìm thiên vị, sửa rubric, rồi đo lại.

**Thử ngay:** trong `labels.json`, rút câu a01 còn `"Order 3 is open."`. Đoán kappa của v1 và v2 trước, rồi mới chạy `calibrate.py`.

## Tự kiểm tra

1. Judge khớp với người 90% trên một bộ mà 90% câu là PASS. Judge đó có tốt không?
2. Vì sao v2 vẫn cho a13 PASS?
3. Bạn chỉnh v2 trong lúc nhìn chính 20 nhãn này. Cần làm gì trước khi tin con số kappa 0.79?

<details><summary>Xem đáp án</summary>

1. Chưa chắc. Judge lúc nào cũng nói PASS cũng đạt 90% agreement, nhưng kappa bằng 0. Tính kappa trước đã.
2. Mock chỉ kiểm tra chuỗi "50.0" có nằm trong câu trả lời hay không. Câu trả lời lại nói "not 50.0". Model thật đọc câu phủ định tốt hơn, nhưng bạn vẫn cần những case như a13 trong bộ nhãn để chứng minh điều đó.
3. Gán nhãn một bộ mới mà rubric chưa từng thấy, rồi chấm judge trên bộ đó. Rubric chỉnh theo 20 case có thể chỉ khớp đúng 20 case ấy.

</details>

**Đọc thêm:** [bài báo về judge của MT-Bench](https://arxiv.org/abs/2306.05685) mô tả ba kiểu thiên vị của LLM judge. Đó là thiên vị theo vị trí, theo độ dài, và ưu ái câu do chính mình viết. Dùng grader làm cổng chặn trong CI là Phần 11.

*Bài tiếp theo — Phần 4: Bắt benchmark bị gian lận điểm.*
