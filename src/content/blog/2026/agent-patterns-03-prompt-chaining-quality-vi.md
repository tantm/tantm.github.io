---
title: 'Prompt chaining có cổng kiểm tra'
description: 'Chia một việc thành nhiều lần gọi model (outline rồi mới draft), sau mỗi lần đặt một bước kiểm tra bằng code. Kiểm tra trượt thì lỗi được gửi lại để model thử thêm một lần, còn draft trượt hai lần thì không bao giờ được gửi đi. Python thuần với mock LLM, có output pass/fail thật.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, prompt-chaining, guardrails]
lang: vi
translationKey: agent-patterns-03-prompt-chaining-quality
series: agent-patterns
part: 3
draft: true
---

Có những việc hợp với một chuỗi lần gọi model cố định hơn là một vòng lặp mở. Phần này nối hai lần gọi, outline rồi draft, và đặt một bước kiểm tra bằng code ở giữa. Nhờ vậy dữ kiện sai bị chặn ngay từ sớm. Bạn cần file `mock_llm.py` của Phần 1 và đơn refund ở Phần 2.

## Bạn sẽ dựng được gì

Một chain viết email báo refund cho đơn ORD-1042. Gate loại outline ghi nhầm 6 cốc, nhận bản thử lại, rồi mới cho draft đi tiếp:

```text
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
  gate outline: FAIL says 6 cups, facts say 5
  model said: '- Sorry about order ORD-1042\n- We refunded 5 broken cups\n- Thanks for your patience'
  gate outline: PASS
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience!'
  gate draft: PASS
sent: Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience! | model calls: 3
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Prompt chain** | Danh sách lần gọi model cố định, output của bước trước được đưa vào prompt của bước sau. |
| **Gate** | Đoạn code nằm giữa hai bước, trả về danh sách lỗi. Danh sách rỗng nghĩa là qua. |
| **Facts** | Dữ liệu bạn tin được, ví dụ bản ghi đơn hàng. Gate so với facts, không so với chữ model viết. |
| **Blocked** | Chain dừng vì một bước trượt gate sau khi đã hết lượt thử lại. Không có gì được gửi đi. |

## 1. Không có gate, lỗi ở bước 1 tới thẳng tay khách

**Input.** Facts lấy từ đơn refund ở Phần 2: `ORD-1042`, 5 cốc, lý do vỡ. Model nhận lần lượt hai prompt. Lưu file `chain.py`:

```python
"""chain.py: prompt chaining, one model call per step. Reused across the series."""
FACTS = {"order_id": "ORD-1042", "cups": 5, "reason": "broken"}

def outline_prompt(facts, prev):
    return f"Outline a refund email to the customer in exactly 3 bullets. Facts: {facts}"

def draft_prompt(facts, prev):
    return f"Write the email from this outline. Under 60 words.\n{prev}"

STEPS = [("outline", outline_prompt), ("draft", draft_prompt)]

def run_chain(llm, steps, facts):
    out = None
    for name, prompt in steps:
        print(f"step {name}")
        out = llm.complete([{"role": "user", "content": prompt(facts, out)}]).text
    return out
```

**Code.** `MockLLM` đóng vai model để bạn chạy được mà không cần key; thay bằng client thật chỉ đổi một hàm. Các câu trả lời soạn sẵn nằm trong `replies.py` (`OUTLINE_BAD`, `OUTLINE_OK`, `DRAFT_BAD`, `DRAFT_OK`, `DRAFT_6`), mỗi cái là một chuỗi. File `step1.py`:

```python
from mock_llm import MockLLM
from chain import run_chain, STEPS, FACTS
from replies import OUTLINE_BAD, DRAFT_6

llm = MockLLM(script=[OUTLINE_BAD, DRAFT_6])
email = run_chain(llm, STEPS, FACTS)
print("sent:", email)
```

**Output:**

```text
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 6 cups to your card. Thanks for your patience!'
sent: Hi, sorry about order ORD-1042. We refunded 6 cups to your card. Thanks for your patience!
```

**Để ý:** bước draft làm không sai chút nào. Nó bám đúng outline, chỉ có điều outline sai từ đầu. Trong một chain, bước sau luôn tin bước trước.

```mermaid
flowchart LR
  F["facts<br/>ORD-1042, 5 cốc"] --> O["bước 1: outline"]
  O -->|"'We refunded 6 cups'"| D["bước 2: draft"]
  D -->|"'We refunded 6 cups<br/>to your card'"| S["gửi cho khách"]
```

## 2. Gate: những bước kiểm tra nhỏ trả về danh sách lỗi

**Code.** Lưu file `gates.py`. Gate nào cũng trả về danh sách chuỗi lỗi, giống `validate()` ở Phần 2. `check_facts` so chữ của model với `FACTS`. Hai hàm còn lại thêm luật về hình dạng cho từng bước.

```python
"""gates.py: plain-code checks between chain steps. Each returns a list of errors."""
import re

BANNED = ("free", "voucher", "discount")      # promises the shop never made

def check_facts(text, facts):
    errors = []
    if facts["order_id"] not in text:
        errors.append(f"order id {facts['order_id']} is missing")
    for n in re.findall(r"(\d+) (?:\w+ )?cups", text):
        if int(n) != facts["cups"]:
            errors.append(f"says {n} cups, facts say {facts['cups']}")
    return errors

def check_outline(text, facts):
    bullets = [line for line in text.splitlines() if line.startswith("- ")]
    errors = [] if len(bullets) == 3 else [f"expected 3 bullets, got {len(bullets)}"]
    return errors + check_facts(text, facts)

def check_draft(text, facts):
    errors = check_facts(text, facts)
    words = len(text.split())
    if words > 60:
        errors.append(f"{words} words, limit is 60")
    errors += [f"promises '{w}'" for w in BANNED if w in text.lower()]
    return errors

GATES = {"outline": check_outline, "draft": check_draft}
```

**Input** (`step2.py`): năm đoạn chữ soạn sẵn, mỗi đoạn đi qua gate tương ứng.

```python
from chain import FACTS
from gates import check_outline, check_draft
from replies import OUTLINE_BAD, OUTLINE_OK, DRAFT_BAD, DRAFT_OK

for name, gate, text in [("OUTLINE_BAD", check_outline, OUTLINE_BAD),
                         ("OUTLINE_OK", check_outline, OUTLINE_OK),
                         ("DRAFT_BAD", check_draft, DRAFT_BAD),
                         ("DRAFT_OK", check_draft, DRAFT_OK),
                         ("one-line outline", check_outline, "ORD-1042: refund 5 cups")]:
    errors = gate(text, FACTS)
    print(f"{name:17}", "FAIL " + "; ".join(errors) if errors else "PASS")
```

**Output:**

```text
OUTLINE_BAD       FAIL says 6 cups, facts say 5
OUTLINE_OK        PASS
DRAFT_BAD         FAIL promises 'free'; promises 'voucher'
DRAFT_OK          PASS
one-line outline  FAIL expected 3 bullets, got 0
```

**Để ý:** `DRAFT_BAD` ghi đúng facts nhưng lại hứa tặng voucher mà chẳng ai duyệt. Chỉ kiểm facts thì chưa đủ, nên gate của draft kiểm thêm cả lời hứa. Không bước nào ở đây cần gọi model, nên chạy rẻ và lần nào cũng ra cùng kết quả.

## 3. Chạy chain, mỗi bước có một gate đứng sau

**Code.** Thêm hàm `run_gated_chain()` vào cuối `chain.py`. Khi trượt, hàm này append chữ model vừa viết và một message `Fix:` liệt kê lỗi, rồi gọi lại. Thử hết lượt vẫn trượt thì trả về `None`.

```python
def run_gated_chain(llm, steps, facts, gates, max_retries=1):
    out = None
    for name, prompt in steps:
        print(f"step {name}")
        messages = [{"role": "user", "content": prompt(facts, out)}]
        for attempt in range(1 + max_retries):
            out = llm.complete(messages).text
            errors = gates[name](out, facts)
            if not errors:
                print(f"  gate {name}: PASS")
                break
            print(f"  gate {name}: FAIL {'; '.join(errors)}")
            messages += [{"role": "assistant", "content": out},
                         {"role": "user", "content": "Fix: " + "; ".join(errors)}]
        else:
            print(f"  BLOCKED at {name} after {attempt + 1} tries")
            return None
    return out
```

**Input** (`step3.py`): run A mở đầu bằng outline sai. Run B thì draft lần nào cũng đòi tặng voucher. Mock ở đây chỉ phát lại kịch bản nên bỏ qua dòng `Fix:`, còn model thật sẽ đọc dòng đó.

```python
from mock_llm import MockLLM
from chain import run_gated_chain, STEPS, FACTS
from gates import GATES
from replies import OUTLINE_BAD, OUTLINE_OK, DRAFT_BAD, DRAFT_OK

print("== run A: the gate catches 6 cups, the retry fixes it")
llm = MockLLM(script=[OUTLINE_BAD, OUTLINE_OK, DRAFT_OK])
print("sent:", run_gated_chain(llm, STEPS, FACTS, GATES), "| model calls:", llm.calls)

print("== run B: the draft keeps promising a voucher")
llm = MockLLM(script=[OUTLINE_OK, DRAFT_BAD, DRAFT_BAD])
print("sent:", run_gated_chain(llm, STEPS, FACTS, GATES), "| model calls:", llm.calls)
```

**Output:**

```text
== run A: the gate catches 6 cups, the retry fixes it
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
  gate outline: FAIL says 6 cups, facts say 5
  model said: '- Sorry about order ORD-1042\n- We refunded 5 broken cups\n- Thanks for your patience'
  gate outline: PASS
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience!'
  gate draft: PASS
sent: Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience! | model calls: 3
== run B: the draft keeps promising a voucher
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 5 broken cups\n- Thanks for your patience'
  gate outline: PASS
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups. Here is a free voucher for next time. Thanks for your patience!'
  gate draft: FAIL promises 'free'; promises 'voucher'
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups. Here is a free voucher for next time. Thanks for your patience!'
  gate draft: FAIL promises 'free'; promises 'voucher'
  BLOCKED at draft after 2 tries
sent: None | model calls: 3
```

Hai lần chạy gộp vào một hình, trên mỗi mũi tên là dữ liệu thật:

```mermaid
flowchart LR
  O["bước 1: outline"] -->|"'6 cups'"| G1{"gate outline"}
  G1 -->|"FAIL: ghi 6, facts là 5"| O
  G1 -->|"PASS: '5 broken cups'"| D["bước 2: draft"]
  D --> G2{"gate draft"}
  G2 -->|"run A, PASS"| S["gửi đi"]
  G2 -->|"run B, FAIL: hứa 'voucher'"| D
  G2 -->|"run B, FAIL lần 2"| B["BLOCKED<br/>sent: None"]
```

**Để ý:** run A bắt được con số sai trước khi viết draft, nên sửa chỉ tốn thêm một lần gọi outline ngắn. Run B dùng hết lượt thử lại rồi dừng. Ra `sent: None` nghĩa là gate đang làm đúng việc.

## Lỗi hay gặp: kiểm một bước bằng chính bước trước nó

So draft với outline nghe rất hợp lý, vì draft vốn phải bám theo outline. File `mistake.py`:

```python
import re
from mock_llm import MockLLM
from chain import outline_prompt, draft_prompt, FACTS
from gates import check_draft
from replies import OUTLINE_BAD, DRAFT_6

def check_draft_vs_outline(draft, outline):   # BUG: checks the last step, not the facts
    return [f"{n} from outline is missing" for n in re.findall(r"\b\d+\b", outline)
            if n not in draft]

llm = MockLLM(script=[OUTLINE_BAD, DRAFT_6])
outline = llm.complete([{"role": "user", "content": outline_prompt(FACTS, None)}]).text
draft = llm.complete([{"role": "user", "content": draft_prompt(FACTS, outline)}]).text
print("gate vs outline:", check_draft_vs_outline(draft, outline) or "PASS")
print("gate vs facts:  ", check_draft(draft, FACTS) or "PASS")
```

**Output:**

```text
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
  model said: 'Hi, sorry about order ORD-1042. We refunded 6 cups to your card. Thanks for your patience!'
gate vs outline: PASS
gate vs facts:   ['says 6 cups, facts say 5']
```

**Cách sửa:** gate nào cũng phải nhận facts, như `check_facts` đang làm. Gate chỉ so chữ model với chữ model thì sẽ cho lỗi đi qua, miễn là hai bước cùng lặp lại lỗi đó.

## Tóm tắt

- Prompt chain là một danh sách bước cố định. Biết trước các bước thì dùng chain, còn khi model phải tự chọn bước thì dùng vòng lặp của Phần 1.
- Sau mỗi bước đặt một gate bằng code. Bắt lỗi ở outline chỉ tốn một lần gọi ngắn. Để lỗi lọt tới draft thì mất trắng cả lần viết draft.
- Gate so với facts tin được, trả về đủ mọi lỗi, và dừng chain khi hết lượt thử lại.

**Thử ngay:** ở run B, truyền `max_retries=2` và thêm `DRAFT_OK` làm câu trả lời thứ tư trong kịch bản. Đoán trước `sent` và `model calls` ra gì, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Vì sao gate của outline phải chạy trước bước draft? Chỉ kiểm email cuối cùng thì thiếu gì?
2. `check_draft` đã gọi `check_facts` rồi. Vậy giữ `check_outline` làm gì?
3. Gặp `sent: None` thì code của bạn nên xử lý ra sao?

<details><summary>Xem đáp án</summary>

1. Bắt lỗi ở outline chỉ tốn một lần thử lại ngắn. Cũng lỗi đó mà tới email cuối mới thấy thì lần gọi draft coi như bỏ, lại còn phải dò xem bước nào hỏng.
2. Nó chặn outline sai trước khi tốn lần gọi draft. Nó còn kiểm hình dạng riêng của outline (3 bullet), thứ mà gate của draft không nhìn thấy.
3. Coi đó là một job thất bại: ghi log lỗi, rồi chuyển cho người xử lý hoặc sang một luồng khác. Đừng gửi một đoạn chữ dự phòng chưa qua gate.

</details>

**Đọc thêm:** prompt chaining kèm bước kiểm tra bằng code giữa các bước là workflow đầu tiên trong [bài hướng dẫn dựng agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic. Đưa mỗi request vào một chain khác nhau là nội dung của Phần 4.

*Bài tiếp theo — Phần 4: Routing: chuyển request đến đúng handler.*
