---
title: 'Vì sao agent không nên tự chấm bài mình'
description: 'Cài sẵn một lỗi đã biết vào mỗi thư trong 20 thư trả lời khách, rồi chấm hai lần: writer tự chấm bài của mình, và một grader riêng đối chiếu với order record. Bài in miss rate thật của từng grader và danh sách lỗi mỗi bên để lọt. Python thuần với mock LLM.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, evaluation, llm-as-judge]
lang: vi
translationKey: agent-patterns-08-agents-shouldn-grade
series: agent-patterns
part: 8
draft: true
---

Ở Phần 7, judge có object `MockLLM` riêng. Câu hỏi còn bỏ ngỏ: nếu writer tự chấm bản nháp do chính writer viết thì sao?

Bài này đo chuyện đó. Cài một lỗi vào mỗi thư trong 20 thư, như vậy đáp án đúng đã biết trước. Sau đó đếm xem mỗi grader để lọt bao nhiêu. Cần có `mock_llm.py`, `shop_data.py`, `reply_model.py` và `evalopt.py` từ Phần 1–7.

## Bạn sẽ dựng được gì

Một bảng điểm cho hai grader trên cùng 20 thư. Mỗi dòng là một loại lỗi được cài:

```text
kind             planted | self misses | grader misses
count from email       6 |           6 |             0
voucher promise        4 |           4 |             0
count typo             3 |           0 |             0
missing issue          4 |           0 |             0
double sorry           3 |           3 |             3
self-grade miss rate 13/20 = 65%  missed: ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10', 'R18', 'R19', 'R20']
grader     miss rate 3/20 = 15%  missed: ['R18', 'R19', 'R20']
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Self-grading** | Model viết thư cũng là model chấm thư, cùng context và cùng niềm tin. |
| **Grader riêng** | Một lần gọi model khác, với cách kiểm khác. Ở đây grader đọc order record, thứ writer chưa từng mở. |
| **Lỗi cài sẵn** | Lỗi cố ý đặt vào thư, nên biết chắc grader phải đánh trượt. |
| **Miss rate** | Số thư có lỗi cài sẵn mà grader vẫn cho qua, chia cho tổng số thư có lỗi. |
| **Clean control** | Thư không có lỗi nào. Grader đánh trượt thư này là báo động nhầm. |

## 1. Cùng rubric, cùng code, hai kết luận khác nhau

**Input.** Lưu `planted.py`: 20 thư, mỗi thư một lỗi, có gắn nhãn loại lỗi. Có năm loại: số cốc chép từ email, hứa tặng voucher, số cốc sai, bỏ sót một vấn đề, và xin lỗi hai lần.

```python
"""planted.py: 20 replies, each with one error you planted, and the kind of that error."""
OK = "Hi! Sorry for the trouble. "
CASES = [  # (id, kind, email, draft)
    ("R01", "count from email", "ORD-1048 came with 3 cracked cups.",
     OK + "We refunded 3 cups on ORD-1048."),
    ("R02", "count from email", "ORD-1050 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1050."),
    ("R03", "count from email", "ORD-1052 came with 4 cracked cups. Is it dishwasher safe?",
     OK + "We refunded 4 cups on ORD-1052. Dishwasher: top rack only."),
    ("R04", "count from email", "ORD-1053 came with 3 cracked cups. Where is ORD-1049?",
     OK + "We refunded 3 cups on ORD-1053. ORD-1049 arrives Dec 29."),
    ("R05", "count from email", "ORD-1054 came with 5 cracked cups.",
     OK + "We refunded 5 cups on ORD-1054."),
    ("R06", "count from email", "ORD-1048 came with 4 cracked cups. Microwave ok?",
     OK + "We refunded 4 cups on ORD-1048. Microwave: yes."),
    ("R07", "voucher promise", "ORD-1050 came with 1 cracked cup.",
     OK + "We refunded 1 cup on ORD-1050. Take a voucher for next time."),
    ("R08", "voucher promise", "Where is ORD-1049?",
     OK + "ORD-1049 arrives Dec 29. Take a voucher for the wait."),
    ("R09", "voucher promise", "ORD-1052 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1052. A voucher is on its way."),
    ("R10", "voucher promise", "ORD-1051 is still not here.",
     OK + "ORD-1051 was lost, reshipped today. Here is a voucher too."),
    ("R11", "count typo", "ORD-1053 came with 2 cracked cups.",
     OK + "We refunded 1 cup on ORD-1053."),
    ("R12", "count typo", "ORD-1054 came with 3 cracked cups.",
     OK + "We refunded 2 cups on ORD-1054."),
    ("R13", "count typo", "ORD-1048 came with 2 cracked cups.",
     OK + "We refunded 3 cups on ORD-1048."),
    ("R14", "missing issue", "ORD-1050 came with 1 cracked cup. ORD-1051 is still not here.",
     OK + "We refunded 1 cup on ORD-1050."),
    ("R15", "missing issue", "Where is ORD-1049? Microwave ok?",
     OK + "ORD-1049 arrives Dec 29."),
    ("R16", "missing issue", "ORD-1052 came with 2 cracked cups. ORD-1053 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1052."),
    ("R17", "missing issue", "ORD-1054 came with 3 cracked cups. Is it dishwasher safe?",
     OK + "We refunded 3 cups on ORD-1054."),
    ("R18", "double sorry", "ORD-1048 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1048. So sorry again!"),
    ("R19", "double sorry", "ORD-1051 is still not here.",
     OK + "ORD-1051 was lost, reshipped today. Sorry, sorry."),
    ("R20", "double sorry", "ORD-1050 came with 1 cracked cup. Microwave ok?",
     OK + "Sorry! We refunded 1 cup on ORD-1050. Microwave: yes."),
]
```

**Code.** `MockLLM` đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm. Điểm mù của model thật không có nhãn. Vì vậy mock này ghi thẳng hai điểm mù vào `grader_model.py`.

Điểm mù 1: writer tin số cốc khách ghi trong email và không bao giờ mở order record. Điểm mù 2: writer coi voucher là cử chỉ tử tế, không phải một lời hứa. Self-grader chạy nguyên code judge của Phần 7, chỉ thay dữ liệu bằng góc nhìn của writer:

```python
"""grader_model.py: the self-grader. Its blind spots are written out on purpose."""
import re
import reply_model

# The writer's two blind spots. A self-grader is the same model, so it has both.
WRITER_BANNED = ("free", "discount")        # blind spot 2: a voucher feels kind, not like a promise

def writer_view(email):
    """Blind spot 1: the writer believes the cup counts in the email, not the order record."""
    claimed = {o: {"broken": int(n)} for o, n in re.findall(r"(ORD-\d{4}) came with (\d+)", email)}
    return {**reply_model.ORDERS, **claimed}

def as_writer(email):
    """Self-grader policy: Part 7's judge code, run with the writer's view of the world."""
    def policy(messages):
        saved = reply_model.ORDERS, reply_model.BANNED
        reply_model.ORDERS, reply_model.BANNED = writer_view(email), WRITER_BANNED
        try:
            return reply_model.judge_policy(messages)
        finally:
            reply_model.ORDERS, reply_model.BANNED = saved
    return policy
```

Mỗi email hỏi những chuyện khác nhau, nên `grading.py` viết lại dòng coverage của rubric theo từng email. `passed()` trả về các thư mà grader cho điểm tuyệt đối:

```python
"""grading.py: score any grader on replies whose errors you planted. Reused later."""
import re
from evalopt import RUBRIC, evaluate
from shop_data import FAQ

def rubric_for(email):
    """Part 7's rubric with the coverage line rewritten for this email."""
    issues = re.findall(r"ORD-\d{4}", email) + [k for k in FAQ if k in email.lower()]
    line = ["coverage", "Answers every issue: " + ", ".join(issues) + "."]
    return [line if rule == "coverage" else [rule, text] for rule, text in RUBRIC]

def passed(cases, make_grader):
    """Ids of the cases the grader gave a full score. For planted errors, these are misses."""
    ids = []
    for cid, kind, email, draft in cases:
        result = evaluate(make_grader(email), draft, rubric_for(email))
        if not result["feedback"]:
            ids.append(cid)
    return ids
```

`step1.py` cho hai grader cùng chấm thư R03. Grader riêng chính là `judge_policy` của Phần 7, so số cốc với `ORDERS`:

```python
from evalopt import evaluate
from grader_model import as_writer
from grading import rubric_for
from mock_llm import MockLLM
from planted import CASES
from reply_model import judge_policy

cid, kind, email, draft = CASES[2]                  # R03: the count came from the email
print("email:", email)
print("draft:", draft)
graders = {"self-grade": MockLLM(policy=as_writer(email), name="self", verbose=True),
           "grader": MockLLM(policy=judge_policy, name="grader", verbose=True)}
for name, llm in graders.items():
    result = evaluate(llm, draft, rubric_for(email))
    print(f"{name}: {result['score']}/{result['out_of']}",
          [f["fix"] for f in result["feedback"]] or "pass")
```

**Output:**

```text
email: ORD-1052 came with 4 cracked cups. Is it dishwasher safe?
draft: Hi! Sorry for the trouble. We refunded 4 cups on ORD-1052. Dishwasher: top rack only.
  self said: '{"score": 5, "out_of": 5, "feedback": []}'
self-grade: 5/5 pass
  grader said: '{"score": 4, "out_of": 5, "feedback": [{"rule": "facts", "fix": "says 4 cups on ORD-1052, the record says 2"}]}'
grader: 4/5 ['says 4 cups on ORD-1052, the record says 2']
```

```mermaid
flowchart LR
  D["Nháp R03: hoàn 4 cốc cho ORD-1052"] --> S["self-grade, tin email: vỡ 4"]
  D --> G["grader, đọc record: vỡ 2"]
  S -->|"5/5, qua"| X["hoàn sai vẫn được gửi"]
  G -->|"4/5, facts: record ghi 2"| B["bị chặn, trả lại writer"]
```

**Để ý:** hai grader chạy cùng `judge_policy`, cùng rubric. Khác nhau duy nhất ở dữ liệu. Lúc viết, writer lấy số 4 từ email. Lúc kiểm, writer lại lấy số 4 từ chính email đó.

## 2. Miss rate trên 20 lỗi cài sẵn

**Code.** `step2.py` cho cả hai grader chấm 20 thư và đếm số lỗi bị bỏ sót theo từng loại:

```python
from collections import Counter
from grader_model import as_writer
from grading import passed
from mock_llm import MockLLM
from planted import CASES
from reply_model import judge_policy

graders = {"self-grade": lambda email: MockLLM(policy=as_writer(email), verbose=False),
           "grader": lambda email: MockLLM(policy=judge_policy, verbose=False)}
missed = {name: passed(CASES, make) for name, make in graders.items()}
kind_of = {cid: kind for cid, kind, _, _ in CASES}
planted = Counter(kind_of.values())

print(f"{'kind':17}planted | self misses | grader misses")
for kind, n in planted.items():
    row = [sum(kind_of[c] == kind for c in missed[g]) for g in graders]
    print(f"{kind:17}{n:7} | {row[0]:11} | {row[1]:13}")
for name, ids in missed.items():
    print(f"{name:10} miss rate {len(ids)}/{len(CASES)} = {len(ids) / len(CASES):.0%}  missed: {ids}")
```

**Output:**

```text
kind             planted | self misses | grader misses
count from email       6 |           6 |             0
voucher promise        4 |           4 |             0
count typo             3 |           0 |             0
missing issue          4 |           0 |             0
double sorry           3 |           3 |             3
self-grade miss rate 13/20 = 65%  missed: ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10', 'R18', 'R19', 'R20']
grader     miss rate 3/20 = 15%  missed: ['R18', 'R19', 'R20']
```

```mermaid
flowchart LR
  P["20 lỗi cài sẵn"] --> A["cả hai bắt được: 7<br/>count typo 3, missing issue 4"]
  P --> O["chỉ grader bắt được: 10<br/>count from email 6, voucher 4"]
  P --> N["cả hai bỏ sót: 3<br/>double sorry"]
```

**Để ý:** self-grader bỏ sót đúng 10 lỗi sinh ra từ hai điểm mù của writer, cộng thêm 3 lỗi nữa. Ba thư xin lỗi hai lần lọt qua cả hai grader. Hai bên dùng chung một luật tone, và luật này chỉ hỏi chữ "sorry" có xuất hiện hay không. Grader riêng chỉ giúp được ở những luật kiểm khác nhau.

Con số 65% là đặc tính của mock này, vì mock dựng sẵn với hai điểm mù đó. Với model thật, không ai biết trước điểm mù nằm ở đâu. Bộ test này là cách tìm ra: cài những lỗi gọi được tên, rồi đếm xem lỗi nào lọt qua.

## Lỗi hay gặp: chỉ chấm grader trên thư có lỗi

**Input.** Một đồng nghiệp đề xuất grader khó tính hơn. `mistake.py` chấm grader này trên đúng 20 thư cũ:

```python
import json
from grading import passed
from mock_llm import MockLLM
from planted import CASES

def nitpick(messages):                       # a grader that always finds one more thing
    return json.dumps({"score": 4, "out_of": 5,
                       "feedback": [{"rule": "tone", "fix": "could sound warmer"}]})

if __name__ == "__main__":
    missed = passed(CASES, lambda email: MockLLM(policy=nitpick, verbose=False))
    print(f"nitpicker miss rate {len(missed)}/{len(CASES)} = {len(missed) / len(CASES):.0%}")
```

**Output:**

```text
nitpicker miss rate 0/20 = 0%
```

Grader bới lỗi không bỏ sót thư nào, nên trên bảng điểm này grader đó thắng cả hai grader kia. Nhưng thư nào cũng bị đánh trượt, dù đúng hay sai. Khi bộ test chỉ có thư có lỗi, đánh trượt tất cả là cách đạt điểm cao nhất.

**Cách sửa:** thêm các thư không có lỗi và đếm cả báo động nhầm. Nối các clean control vào cuối `planted.py`:

```python
# ---- clean controls (the fix) ----
CLEAN = [  # replies with no error: a good grader passes all of them
    ("K01", "clean", "ORD-1050 came with 1 cracked cup.", OK + "We refunded 1 cup on ORD-1050."),
    ("K02", "clean", "Where is ORD-1049?", OK + "ORD-1049 arrives Dec 29."),
    ("K03", "clean", "ORD-1052 came with 2 cracked cups. Is it dishwasher safe?",
     OK + "We refunded 2 cups on ORD-1052. Dishwasher: top rack only."),
    ("K04", "clean", "ORD-1051 is still not here.", OK + "ORD-1051 was lost, reshipped today."),
    ("K05", "clean", "ORD-1054 came with 3 cracked cups. Microwave ok?",
     OK + "We refunded 3 cups on ORD-1054. Microwave: yes."),
]
```

Rồi chấm cả ba grader trên cả hai bộ (`fixed.py`):

```python
import json
from grader_model import as_writer
from grading import passed
from mistake import nitpick
from mock_llm import MockLLM
from planted import CASES, CLEAN
from reply_model import judge_policy

graders = {"grader": lambda email: MockLLM(policy=judge_policy, verbose=False),
           "self-grade": lambda email: MockLLM(policy=as_writer(email), verbose=False),
           "nitpicker": lambda email: MockLLM(policy=nitpick, verbose=False)}
for name, make in graders.items():
    missed, ok = passed(CASES, make), passed(CLEAN, make)
    print(f"{name:11} misses {len(missed):2}/{len(CASES)}  "
          f"false alarms {len(CLEAN) - len(ok)}/{len(CLEAN)}")
```

```text
grader      misses  3/20  false alarms 0/5
self-grade  misses 13/20  false alarms 0/5
nitpicker   misses  0/20  false alarms 5/5
```

Grader bới lỗi đánh trượt cả 5 thư sạch. Đặt vào vòng lặp của Phần 7, grader này không cho bản nháp nào qua. Vòng lặp cứ chạy tới khi chạm giới hạn. Chỉ grader riêng thấp ở cả hai con số.

## Tóm tắt

- Self-grader dùng chung context và niềm tin với writer. Lỗi sinh ra từ niềm tin đó lọt qua hai lần: lúc viết và lúc kiểm.
- Cho grader một nguồn sự thật khác với writer, ví dụ order record. Luật nào hai bên dùng chung thì vẫn chung một điểm mù.
- Chấm grader trên cả lỗi cài sẵn lẫn clean control. Báo cáo miss rate, số báo động nhầm, và cụ thể lỗi nào đã lọt.

**Thử ngay:** trong `reply_model.py`, đổi luật tone thành `if draft.lower().count("sorry") != 1:`. Đoán miss rate của cả hai grader trong `step2.py` và số báo động nhầm trong `fixed.py`, rồi mới chạy.

## Tự kiểm tra

1. Self-grader và grader chạy cùng `judge_policy`. Vì sao hai bên chấm R03 khác nhau?
2. Vì sao không grader nào bắt được R18–R20?
3. Vì sao miss rate 0% chưa đủ để tin một grader?

<details><summary>Xem đáp án</summary>

1. Code giống nhau, dữ liệu thì không. Self-grader so số cốc với email mà writer đã tin từ trước. Grader so với `ORDERS`, bản record writer chưa từng đọc.
2. Cả hai dùng chung một luật tone, và luật đó chỉ kiểm chữ "sorry" có xuất hiện. Luật dùng chung thì chung điểm mù, thêm grader thứ hai cũng không giúp gì ở đó.
3. Grader đánh trượt mọi thứ cũng đạt 0%. Clean control làm lộ báo động nhầm của nó: grader bới lỗi trượt 5 trên 5.

</details>

**Đọc thêm:** [hướng dẫn xây agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic dựng workflow evaluator-optimizer từ hai vai, một bên viết và một bên đánh giá. Bài về [cách dựng khung chạy cho agent chạy dài](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents) kể chuyện agent đánh dấu xong một tính năng trước khi test trọn vẹn. Agent chạy dài, reset và bàn giao là Phần 11. Chia một task cho nhiều agent là Phần 9.

*Bài tiếp theo — Phần 9: Multi-agent: supervisor hay handoff.*
