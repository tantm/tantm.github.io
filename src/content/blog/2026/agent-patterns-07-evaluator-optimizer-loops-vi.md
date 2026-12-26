---
title: 'Vòng evaluator–optimizer'
description: 'Một model writer viết thư trả lời khách, một judge riêng chấm thư theo rubric năm dòng và chỉ ra chỗ cần sửa. Vòng lặp chạy tới khi đủ điểm hoặc hết số vòng cho phép. Bài in score trace từng vòng, đếm số lần gọi, và cho thấy vòng lặp không có giới hạn tốn tiền tới đâu. Python thuần với mock LLM.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, evaluator-optimizer, llm-as-judge]
lang: vi
translationKey: agent-patterns-07-evaluator-optimizer-loops
series: agent-patterns
part: 7
draft: true
---

Ở Phần 6, thư trả lời gộp xong là gửi luôn, không ai kiểm tra.

Bài này thêm một model thứ hai làm judge. Judge chấm từng bản nháp theo một rubric viết sẵn và liệt kê chỗ cần sửa. Writer sửa tới khi đủ điểm hoặc hết vòng. Cần có `mock_llm.py` và `shop_data.py` từ Phần 1–6.

## Bạn sẽ dựng được gì

Một vòng lặp biến bản nháp đầu đầy lỗi của email E3 thành thư trả lời đạt cả năm dòng rubric. Mỗi vòng in ra điểm:

```text
round 1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']
round 2: 2/5  failed: ['promises', 'tone', 'length']
round 3: 4/5  failed: ['length']
round 4: 5/5  failed: -
score trace: 0/5 -> 2/5 -> 4/5 -> 5/5
calls: 4 writer + 4 judge = 8
sent: Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Generator** | Model viết bản nháp đầu và các bản sửa. Trong bài gọi là `writer`. |
| **Evaluator** | Một lần gọi model riêng, chấm bản nháp và nói cần sửa gì. Trong bài gọi là `judge`. |
| **Rubric** | Các luật viết thành chữ mà judge dựa vào để chấm, mỗi luật một điểm. |
| **Feedback** | Danh sách luật bị trượt, mỗi luật kèm cách sửa. Đây là input của writer ở vòng sau. |
| **Stop rule** | Điều kiện dừng vòng lặp: đủ điểm, chạm giới hạn số vòng, hoặc vài vòng liền không tăng điểm. |

## 1. Judge chấm bản nháp theo rubric viết sẵn

**Input.** Email E3 ở Phần 6 có ba vấn đề: ORD-1050 có một cốc vỡ, ORD-1051 chưa tới, và khách hỏi men gốm có cho vào máy rửa bát được không.

Lưu `evalopt.py` gồm task, rubric năm dòng và hai hàm phụ. `generate()` chỉ gửi cho writer bản nháp gần nhất kèm feedback của nó. Nhờ vậy prompt vòng nào cũng dài như nhau.

```python
"""evalopt.py: a writer drafts, a judge scores against a rubric, loop until pass. Reused later."""
import json

TASK = ("Write the reply to this email: 'ORD-1050 came with 1 cracked cup, ORD-1051 is "
        "still not here, and is the glaze dishwasher safe?'")
RUBRIC = [
    ["facts", "Every cup count matches the order record."],
    ["coverage", "Answers every issue: refund on ORD-1050, status of ORD-1051, dishwasher."],
    ["promises", "Promises nothing the shop never offered: no free items, vouchers, discounts."],
    ["tone", "Says sorry once."],
    ["length", "At most 50 words."],
]

def evaluate(judge, draft, rubric=RUBRIC):
    reply = judge.complete([{"role": "user", "content":
        "Score the draft. One point per rubric line it meets. Reply with JSON "
        '{"score", "out_of", "feedback": [{"rule", "fix"}]}.\n'
        "Rubric:" + json.dumps(rubric) + "\nDraft:" + draft}])
    return json.loads(reply.text)

def generate(writer, draft=None, feedback=None):
    prompt = TASK
    if draft is not None:          # a fresh prompt each round: last draft + its feedback only
        prompt += "\nRevise it.\nDraft:" + draft + "\nFeedback:" + json.dumps(feedback)
    return writer.complete([{"role": "user", "content": prompt}]).text
```

**Code.** `MockLLM` đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm.

Judge giả trong `reply_model.py` kiểm từng dòng rubric bằng code. Judge thật là một model, nên nó chấm được cả những thứ gate ở Phần 3 chịu, ví dụ giọng văn.

Judge đọc giới hạn số chữ ngay trong câu chữ của rubric, nên sửa rubric là điểm đổi theo:

```python
"""reply_model.py: the fake writer and fake judge that MockLLM replays."""
import json, re
from shop_data import FAQ, ORDERS

BANNED = ("free", "voucher", "discount")      # promises the shop never made

def judge_policy(messages):
    """Fake judge: checks the draft against each rubric line, returns JSON."""
    text = messages[-1]["content"]
    rubric = json.loads(text.split("Rubric:", 1)[1].split("\nDraft:", 1)[0])
    draft = text.split("Draft:", 1)[1]
    feedback = []
    for rule, wording in rubric:
        fix = None
        if rule == "facts":
            bad = [(n, o) for n, o in re.findall(r"(\d+) cups? on (ORD-\d{4})", draft)
                   if int(n) != ORDERS[o]["broken"]]
            if bad:
                n, o = bad[0]
                fix = f"says {n} cups on {o}, the record says {ORDERS[o]['broken']}"
        elif rule == "coverage":
            targets = re.findall(r"ORD-\d{4}", wording) + [k for k in FAQ if k in wording]
            missing = [t for t in targets if t.lower() not in draft.lower()]
            if missing:
                fix = "missing: " + ", ".join(missing)
        elif rule == "promises":
            hits = [w for w in BANNED if w in draft.lower()]
            if hits:
                fix = "remove the promise: " + ", ".join(hits)
        elif rule == "tone":
            if "sorry" not in draft.lower():
                fix = "say sorry once"
        elif rule == "length":
            limit, words = int(re.search(r"(\d+) words", wording).group(1)), len(draft.split())
            if words > limit:
                fix = f"{words} words, limit is {limit}"
        if fix:
            feedback.append({"rule": rule, "fix": fix})
    return json.dumps({"score": len(rubric) - len(feedback), "out_of": len(rubric),
                       "feedback": feedback})
```

`step1.py` chấm hai bản: bản nháp đầu của writer, và thư mà Phần 6 đã gửi thật.

```python
from evalopt import evaluate
from mock_llm import MockLLM
from reply_model import FIRST_DRAFT, judge_policy

PART6_REPLY = ("Hi! Refunded 1 cup(s) on ORD-1050. ORD-1051 is lost, reshipped today. "
               "Dishwasher: top rack only. Thanks for your patience.")
judge = MockLLM(policy=judge_policy, name="judge", verbose=False)
for name, draft in [("first draft", FIRST_DRAFT), ("Part 6 reply", PART6_REPLY)]:
    result = evaluate(judge, draft)
    print(f"{name}: {result['score']}/{result['out_of']}")
    for item in result["feedback"]:
        print(f"   {item['rule']:9}{item['fix']}")
```

**Output:**

```text
first draft: 0/5
   facts    says 2 cups on ORD-1050, the record says 1
   coverage missing: dishwasher
   promises remove the promise: free, voucher
   tone     say sorry once
   length   53 words, limit is 50
Part 6 reply: 4/5
   tone     say sorry once
```

**Để ý:** dòng nào trượt cũng kèm hướng sửa mà writer làm theo được, ví dụ `the record says 1`. Thư của Phần 6 được 4/5. Số liệu đúng hết, chỉ thiếu một lời xin lỗi, và không bước nào ở Phần 6 phát hiện ra.

## 2. Vòng lặp: sửa, chấm, lặp lại tới 5/5

**Code.** Thêm phần writer vào cuối `reply_model.py`. Để thấy rõ từng vòng, writer giả chỉ sửa tối đa hai mục feedback mỗi vòng:

```python
# ---- the writer (step 2) ----
FIRST_DRAFT = ("Hi! We refunded 2 cups on ORD-1050. ORD-1051 is lost, reshipped today. "
               "Here is a free voucher for your next order. We truly value you as a "
               "customer and we always try to make every single order from our little "
               "shop arrive safe, on time and a happy one. Thanks for your patience.")
ADD = {"ORD-1050": "We refunded 1 cup on ORD-1050.",
       "ORD-1051": "ORD-1051 is lost, reshipped today.",
       "dishwasher": "Dishwasher: top rack only."}

def sentences(text):
    return re.split(r"(?<=[.!?])\s+", text.strip())

def needed(s):
    return bool(re.search(r"ORD-\d{4}|sorry|^Hi!$", s, re.I)) or any(k in s.lower() for k in FAQ)

def apply_fix(sents, item):
    rule = item["rule"]
    if rule == "facts":
        def fix(m):
            n = ORDERS[m.group(2)]["broken"]
            return f"{n} cup{'s' if n != 1 else ''} on {m.group(2)}"
        return [re.sub(r"(\d+) cups? on (ORD-\d{4})", fix, s) for s in sents]
    if rule == "coverage":
        missing = item["fix"].split("missing: ", 1)[1].split(", ")
        return sents[:-1] + [ADD[m] for m in missing] + sents[-1:]
    if rule == "promises":
        return [s for s in sents if not any(w in s.lower() for w in BANNED)]
    if rule == "tone":
        return sents[:1] + ["Sorry for the trouble."] + sents[1:]
    if rule == "length":
        spare = [s for s in sents if not needed(s)] or sents   # nothing spare: cut anyway
        cut = max(spare, key=len)
        return [s for s in sents if s != cut]
    return sents

def writer_policy(messages):
    """Fake writer: first a sloppy draft, then fixes at most 2 feedback items per round."""
    text = messages[-1]["content"]
    if "Feedback:" not in text:
        return FIRST_DRAFT
    draft = text.split("Draft:", 1)[1].split("\nFeedback:", 1)[0]
    sents = sentences(draft)
    for item in json.loads(text.split("Feedback:", 1)[1])[:2]:
        sents = apply_fix(sents, item)
    return " ".join(sents)
```

Thêm vòng lặp vào cuối `evalopt.py`. Vòng lặp dừng khi đủ điểm hoặc sau `max_rounds` vòng. Hết vòng mà chưa đạt thì trả về `None`, nên bản nháp trượt không bao giờ tới tay khách:

```python
def revise_until_pass(writer, judge, rubric=RUBRIC, max_rounds=4):
    """Draft, score, revise. Stop on a full score or after max_rounds. Returns (draft, trace)."""
    draft, feedback, trace = None, None, []
    for rnd in range(1, max_rounds + 1):
        draft = generate(writer, draft, feedback)
        result = evaluate(judge, draft, rubric)
        feedback = result["feedback"]
        trace.append(result["score"])
        print(f"round {rnd}: {result['score']}/{result['out_of']}  "
              f"failed: {[f['rule'] for f in feedback] or '-'}")
        if not feedback:
            return draft, trace
    return None, trace            # out of rounds: nothing goes out
```

**Input** (`step2.py`): writer bật verbose nên in ra từng bản nháp.

```python
from evalopt import revise_until_pass
from mock_llm import MockLLM
from reply_model import judge_policy, writer_policy

writer = MockLLM(policy=writer_policy, name="writer", verbose=True)
judge = MockLLM(policy=judge_policy, name="judge", verbose=False)
draft, trace = revise_until_pass(writer, judge)
print("score trace:", " -> ".join(f"{s}/5" for s in trace))
print(f"calls: {writer.calls} writer + {judge.calls} judge = {writer.calls + judge.calls}")
print("sent:", draft)
```

**Output:**

```text
  writer said: 'Hi! We refunded 2 cups on ORD-1050. ORD-1051 is lost, reshipped today. Here is a free voucher for your next order. We truly value you as a customer and we always try to make every single order from our little shop arrive safe, on time and a happy one. Thanks for your patience.'
round 1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']
  writer said: 'Hi! We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Here is a free voucher for your next order. We truly value you as a customer and we always try to make every single order from our little shop arrive safe, on time and a happy one. Dishwasher: top rack only. Thanks for your patience.'
round 2: 2/5  failed: ['promises', 'tone', 'length']
  writer said: 'Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. We truly value you as a customer and we always try to make every single order from our little shop arrive safe, on time and a happy one. Dishwasher: top rack only. Thanks for your patience.'
round 3: 4/5  failed: ['length']
  writer said: 'Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.'
round 4: 5/5  failed: -
score trace: 0/5 -> 2/5 -> 4/5 -> 5/5
calls: 4 writer + 4 judge = 8
sent: Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.
```

```mermaid
flowchart LR
  T["task: trả lời E3"] --> W["writer"]
  W -->|"bản nháp, 53 chữ"| J{"judge + rubric 5 dòng"}
  J -->|"vòng 1: 0/5, năm chỗ cần sửa"| W
  J -->|"vòng 2: 2/5, promises, tone, length"| W
  J -->|"vòng 3: 4/5, length"| W
  J -->|"vòng 4: 5/5"| S["đã gửi, 8 lần gọi"]
```

**Để ý:** điểm tăng 0 → 2 → 4 → 5, và vòng nào cũng tốn đúng hai lần gọi, mỗi model một lần. Score trace cũng chính là log để debug. Điểm đứng yên thì biết ngay luật nào đang kẹt.

## Lỗi hay gặp: không giới hạn số vòng, judge thì không bao giờ cho qua

**Input.** Có người sửa rubric và gõ nhầm `At most 15 words.` thay vì 50. Muốn trả lời đủ ba vấn đề và xin lỗi thì cần khoảng 20 chữ, nên không bản nháp nào qua được. `mistake.py` chạy vòng lặp không có giới hạn. `MeteredLLM` đóng vai hạn mức chi tiêu của nhà cung cấp, chỉ để demo có điểm dừng:

```python
from evalopt import RUBRIC, evaluate, generate
from mock_llm import MockLLM
from reply_model import judge_policy, writer_policy

class MeteredLLM(MockLLM):
    """Counts words sent by every model and stops at a spending limit, like a provider quota."""
    total, words, limit = 0, 0, 40                    # shared by writer and judge
    def complete(self, messages, tools=None):
        if MeteredLLM.total == MeteredLLM.limit:
            raise RuntimeError(f"spending limit hit at {MeteredLLM.limit} calls")
        MeteredLLM.total += 1
        MeteredLLM.words += sum(len(m["content"].split()) for m in messages)
        return super().complete(messages, tools)

def revise_forever(writer, judge, rubric):            # BUG: no round cap
    draft, feedback, rnd = None, None, 0
    while True:
        rnd += 1
        draft = generate(writer, draft, feedback)
        result = evaluate(judge, draft, rubric)
        feedback = result["feedback"]
        print(f"round {rnd:2}: {result['score']}/5  failed: {[f['rule'] for f in feedback]}  "
              f"words: {len(draft.split())}  calls: {MeteredLLM.total:2}  sent: {MeteredLLM.words}")
        if not feedback:
            return draft

typo = [r if r[0] != "length" else ["length", "At most 15 words."] for r in RUBRIC]
writer = MeteredLLM(policy=writer_policy, name="writer", verbose=False)
judge = MeteredLLM(policy=judge_policy, name="judge", verbose=False)
try:
    revise_forever(writer, judge, typo)
except RuntimeError as e:
    print("stopped:", e)
```

**Output:**

```text
round  1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']  words: 53  calls:  2  sent: 134
round  2: 2/5  failed: ['promises', 'tone', 'length']  words: 57  calls:  4  sent: 366
round  3: 4/5  failed: ['length']  words: 52  calls:  6  sent: 580
round  4: 4/5  failed: ['length']  words: 24  calls:  8  sent: 747
round  5: 4/5  failed: ['length']  words: 20  calls: 10  sent: 882
round  6: 4/5  failed: ['coverage']  words: 15  calls: 12  sent: 1008
round  7: 4/5  failed: ['length']  words: 20  calls: 14  sent: 1131
round  8: 4/5  failed: ['coverage']  words: 15  calls: 16  sent: 1257
…
round 19: 4/5  failed: ['length']  words: 20  calls: 38  sent: 2625
round 20: 4/5  failed: ['coverage']  words: 15  calls: 40  sent: 2751
stopped: spending limit hit at 40 calls
```

```mermaid
stateDiagram-v2
  state "20 chữ, 4/5, trượt length" as A
  state "15 chữ, 4/5, thiếu ORD-1051" as B
  [*] --> A: vòng 5
  A --> B: writer cắt câu về ORD-1051
  B --> A: writer thêm câu đó lại
```

`words` là độ dài bản nháp, `sent` là tổng số chữ đã gửi cho hai model. Từ vòng 5, writer cứ đổi qua lại giữa hai bản nháp, bản nào cũng trượt một luật. Điểm nằm yên ở 4/5 suốt 16 vòng.

Trong lúc đó hoá đơn tăng thêm 2 lần gọi và khoảng 125 chữ mỗi vòng. Bỏ hạn mức đi thì vòng lặp chạy mãi. Một judge lúc nào cũng bới ra thêm một lỗi vặt sẽ gây đúng vòng lặp này.

**Cách sửa:** cho vòng lặp ba cách dừng. Thay `revise_until_pass()` trong `evalopt.py` bằng bản có giới hạn số vòng, và dừng khi điểm cao nhất không tăng sau `patience` vòng:

```python
def revise_until_pass(writer, judge, rubric=RUBRIC, max_rounds=4, patience=2):
    """Draft, score, revise. Stop on a full score, after max_rounds, or when the best
    score has not improved for `patience` rounds. Returns (draft or None, trace)."""
    draft, feedback, trace, best = None, None, [], (-1, None)
    for rnd in range(1, max_rounds + 1):
        draft = generate(writer, draft, feedback)
        result = evaluate(judge, draft, rubric)
        feedback = result["feedback"]
        trace.append(result["score"])
        print(f"round {rnd}: {result['score']}/{result['out_of']}  "
              f"failed: {[f['rule'] for f in feedback] or '-'}")
        if not feedback:
            return draft, trace
        if result["score"] > best[0]:
            best = (result["score"], rnd)
        elif rnd - best[1] >= patience:
            print(f"  stalled: best {best[0]}/{result['out_of']} at round {best[1]}, "
                  f"no gain for {patience} rounds")
            break
    else:
        print(f"  capped: {max_rounds} rounds")
    print(f"  nothing sent: queue for a person, best draft was round {best[1]}")
    return None, trace
```

Chạy lại với đúng rubric gõ nhầm (`fixed.py`):

```python
from evalopt import RUBRIC, revise_until_pass
from mock_llm import MockLLM
from reply_model import judge_policy, writer_policy

typo = [r if r[0] != "length" else ["length", "At most 15 words."] for r in RUBRIC]
writer = MockLLM(policy=writer_policy, name="writer", verbose=False)
judge = MockLLM(policy=judge_policy, name="judge", verbose=False)
draft, trace = revise_until_pass(writer, judge, typo, max_rounds=6)
print("score trace:", " -> ".join(f"{s}/5" for s in trace))
print(f"calls: {writer.calls + judge.calls} | sent: {draft}")
```

```text
round 1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']
round 2: 2/5  failed: ['promises', 'tone', 'length']
round 3: 4/5  failed: ['length']
round 4: 4/5  failed: ['length']
round 5: 4/5  failed: ['length']
  stalled: best 4/5 at round 3, no gain for 2 rounds
  nothing sent: queue for a person, best draft was round 3
score trace: 0/5 -> 2/5 -> 4/5 -> 4/5 -> 4/5
calls: 10 | sent: None
```

Vòng lặp dừng sau 10 lần gọi thay vì 40, và người nhận ca này thấy ngay lý do: luật length không bao giờ qua. Bước 2 vẫn ra output cũ, vì điểm ở đó tăng đều.

## Tóm tắt

- Writer viết nháp, một judge riêng chấm theo rubric viết sẵn, và feedback quyết định bản nháp kế tiếp.
- In điểm từng vòng và đếm số lần gọi. Score trace cho thấy tiến độ, và cho thấy luật nào đang kẹt.
- Vòng lặp nào cũng cần giới hạn số vòng và luật dừng khi điểm không tăng. Một trong hai luật kích hoạt thì không gửi gì, ca đó chuyển cho người.

**Thử ngay:** trong `step2.py`, gọi `revise_until_pass(writer, judge, max_rounds=3)`. Đoán score trace, số lần gọi và giá trị `sent`, rồi mới chạy.

## Tự kiểm tra

1. Vì sao `generate()` chỉ gửi bản nháp gần nhất kèm feedback, mà không gửi lại mọi vòng trước?
2. Với rubric gõ nhầm, vì sao điểm đứng ở 4/5 mà không tụt xuống?
3. Ở bước 2, writer và judge là hai object `MockLLM` khác nhau. Nếu một model vừa viết vừa tự chấm bản nháp thì có thể hỏng ở đâu?

<details><summary>Xem đáp án</summary>

1. Prompt giữ nguyên độ dài nên vòng nào cũng tốn như nhau. Nếu history cứ dài ra thì vòng sau đắt hơn vòng trước.
2. Mỗi bản nháp trượt đúng một luật. Bản 20 chữ trượt length, bản 15 chữ trượt coverage. Bản nào cũng mất một điểm, nên điểm không đổi và vòng lặp không thấy lý do gì để dừng.
3. Model tự chấm dễ cho bài qua, vì cùng một điểm mù vừa tạo ra lỗi vừa đọc lại lỗi đó. Phần 8 đo xem chuyện này xảy ra thường tới mức nào.

</details>

**Đọc thêm:** [hướng dẫn xây agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic xếp evaluator-optimizer vào nhóm workflow cho các task có tiêu chí rõ ràng, nơi feedback giúp kết quả tốt lên thấy được. Đo xem model bỏ sót bao nhiêu lỗi trong output của chính mình là nội dung Phần 8.

*Bài tiếp theo — Phần 8: Vì sao agent không nên tự chấm bài mình.*
