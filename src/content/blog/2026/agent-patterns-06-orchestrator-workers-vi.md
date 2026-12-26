---
title: 'Orchestrator–workers'
description: 'Một model đọc từng email của khách rồi lập kế hoạch, số subtask tuỳ theo nội dung email. Các worker chạy song song, một lần gọi cuối gộp kết quả thành thư trả lời. So với fixed chain: cùng 16 lần gọi, wall time giảm một nửa, không sót khoản refund nào. Python thuần với mock LLM, output chạy thật.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, orchestrator-workers, planning]
lang: vi
translationKey: agent-patterns-06-orchestrator-workers
series: agent-patterns
part: 6
draft: true
---

Ở Phần 5, ba voter cùng trả lời một câu hỏi. Lần này mỗi email cần một khối việc khác nhau, và phải đọc email mới biết có bao nhiêu việc. Vì vậy một model đóng vai orchestrator lập kế hoạch trước. Các worker làm theo kế hoạch một cách song song, rồi orchestrator gộp kết quả thành một thư trả lời. Bạn cần `mock_llm.py` và `fanout.py` từ Phần 1–5.

## Bạn sẽ dựng được gì

Bốn email của khách, xử lý theo hai cách. Fixed chain chạy đúng 3 bước cho mọi email. Orchestrator lập từ 1 tới 3 subtask tuỳ từng email:

```text
email  needed | chain: done calls  wall | orch: done calls  wall
E1          1 |           1     4  1.0s |          1     3  0.5s
E2          2 |           2     4  1.0s |          2     4  0.5s
E3          3 |           3     4  1.0s |          3     5  0.5s
E4          2 |           1     4  1.0s |          2     4  0.5s
total         |                16  4.0s |               16  2.0s
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Orchestrator** | Model đọc input, lập kế hoạch, và cuối cùng gộp kết quả. |
| **Subtask** | Một việc trong kế hoạch, gồm tên worker và đối tượng, ví dụ `refund ORD-1050`. |
| **Worker** | Một lần gọi model chỉ làm đúng một subtask và không thấy gì khác. |
| **Fixed chain** | Các bước viết sẵn trong code từ trước khi có input, như ở Phần 3. Input nào cũng đi qua đúng các bước đó. |

## 1. Mỗi email, orchestrator lập một kế hoạch riêng

**Input.** Lưu `shop_data.py`: bốn email và dữ liệu đơn hàng. Worker tin dữ liệu đơn hàng hơn lời trong email, cùng luật với các gate ở Phần 3.

```python
"""shop_data.py: four customer emails and the order facts workers trust."""
EMAILS = {
    "E1": "Two cups in ORD-1048 arrived cracked. I want my money back.",
    "E2": "ORD-1049 has not arrived yet. Also, can the cups go in the microwave?",
    "E3": "ORD-1050 came with 1 cracked cup, ORD-1051 is still not here, "
          "and is the glaze dishwasher safe?",
    "E4": "Both ORD-1052 and ORD-1053 arrived broken. Refund please.",
}
ORDERS = {
    "ORD-1048": {"broken": 2, "status": "delivered"},
    "ORD-1049": {"broken": 0, "status": "in transit, arrives Dec 29"},
    "ORD-1050": {"broken": 1, "status": "delivered"},
    "ORD-1051": {"broken": 0, "status": "lost, reshipped today"},
    "ORD-1052": {"broken": 2, "status": "delivered"},
    "ORD-1053": {"broken": 2, "status": "delivered"},
    "ORD-1054": {"broken": 3, "status": "delivered"},
}
FAQ = {"microwave": "yes, microwave safe", "dishwasher": "top rack only"}
LEDGER = []          # every refund a worker issues lands here
```

**Code.** `MockLLM` đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm. Câu trả lời của MockLLM lấy từ `orchestrator_model.py`, giống router ở Phần 4 đọc `router_model.py`. Planner giả tạo một subtask cho mỗi cặp đơn hàng và vấn đề tìm thấy trong từng mệnh đề:

```python
"""orchestrator_model.py: the fake planner, workers and merger that MockLLM replays."""
import json, re
from shop_data import FAQ, ORDERS

KEYWORDS = {"refund": ["cracked", "broken", "money back", "refund"],
            "shipping": ["not arrived", "not here", "where"],
            "product": list(FAQ)}

def plan_policy(messages):
    """Fake planner: one subtask per (order, issue) it finds in each clause."""
    email = messages[-1]["content"].split("Email:", 1)[1]
    plan = []
    for clause in re.split(r"[.,?]\s+", email):
        for worker, kws in KEYWORDS.items():
            hits = [k for k in kws if k in clause.lower()]
            targets = hits if worker == "product" else re.findall(r"ORD-\d{4}", clause)
            for t in targets if hits else []:
                plan.append({"id": f"s{len(plan) + 1}", "worker": worker, "target": t})
    return json.dumps(plan)

def worker_policy(messages):
    """Fake worker: reads its one subtask and the facts, answers in one line."""
    sub = json.loads(messages[-1]["content"].split("Subtask:", 1)[1])
    t = sub["target"]
    if sub["worker"] == "refund":
        return json.dumps({"refund": t, "cups": ORDERS[t]["broken"]})
    if sub["worker"] == "shipping":
        return f"{t} is {ORDERS[t]['status']}."
    return f"{t.capitalize()}: {FAQ[t]}."

def orchestrator_policy(messages):
    """The same fake model plans first and merges last."""
    text = messages[-1]["content"]
    if "Results:" not in text:
        return plan_policy(messages)
    results = json.loads(text.split("Results:", 1)[1])
    return "Hi! " + " ".join(results[k] for k in sorted(results)) + " Thanks for your patience."
```

Mở đầu `orchestrator.py` bằng lần gọi lập kế hoạch. Prompt yêu cầu trả về danh sách JSON. Hàm `plan()` parse danh sách đó:

```python
"""orchestrator.py: one model plans subtasks, workers run them in parallel, one call merges."""
import json
from fanout import ask_all
from mock_llm import MockLLM
from orchestrator_model import KEYWORDS, worker_policy
from shop_data import LEDGER

def plan(llm, email):
    reply = llm.complete([{"role": "user", "content":
        "Split this email into subtasks. Reply with a JSON list of "
        '{"id", "worker": "refund|shipping|product", "target"}.\nEmail:' + email}])
    return json.loads(reply.text)
```

`step1.py` xin kế hoạch cho từng email:

```python
from mock_llm import MockLLM
from orchestrator import plan
from orchestrator_model import orchestrator_policy
from shop_data import EMAILS

planner = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=False)
for eid, email in EMAILS.items():
    subtasks = plan(planner, email)
    print(f"{eid} -> {len(subtasks)} subtask(s)")
    for s in subtasks:
        print(f"   {s['id']} {s['worker']:9}{s['target']}")
```

**Output:**

```text
E1 -> 1 subtask(s)
   s1 refund   ORD-1048
E2 -> 2 subtask(s)
   s1 shipping ORD-1049
   s2 product  microwave
E3 -> 3 subtask(s)
   s1 refund   ORD-1050
   s2 shipping ORD-1051
   s3 product  dishwasher
E4 -> 2 subtask(s)
   s1 refund   ORD-1052
   s2 refund   ORD-1053
```

**Để ý:** không dòng code nào chốt sẵn số subtask. E1 có một, E3 có ba. E4 có hai lần refund vì email nhắc tới hai đơn. Đây đúng là quyết định mà fixed chain không làm được.

## 2. Worker chạy song song, một lần gọi gộp kết quả

**Code.** Viết nốt `orchestrator.py`. Mỗi worker nhận một subtask và chỉ thế thôi. `finish()` là code thường, ghi khoản refund vào `LEDGER`, nên model không bao giờ tự chuyển tiền. `orchestrate()` dùng lại `ask_all()` của Phần 5, chỉ đổi key từ tên voter sang id của subtask.

```python
WORKERS = {name: MockLLM(policy=worker_policy, latency=0.3, name=name, verbose=False)
           for name in KEYWORDS}

def finish(worker, reply):
    """Plain code applies side effects. Only the refund worker has one."""
    if worker != "refund":
        return reply
    r = json.loads(reply)
    LEDGER.append((r["refund"], r["cups"]))
    return f"Refunded {r['cups']} cup(s) on {r['refund']}."

def run_subtask(sub):
    reply = WORKERS[sub["worker"]].complete([{"role": "user", "content":
        "Do only this subtask. Subtask:" + json.dumps(sub)}])
    return finish(sub["worker"], reply.text)

def merge(llm, results):
    return llm.complete([{"role": "user", "content":
        "Write one reply that covers every result. Results:" + json.dumps(results)}]).text

def orchestrate(planner, email):
    subtasks = plan(planner, email)
    results = ask_all({s["id"]: s for s in subtasks}, run_subtask)   # Part 5's fan-out
    return subtasks, results, merge(planner, results)
```

**Input** (`step2.py`): E3, email có ba vấn đề. Orchestrator bật verbose nên in ra cả hai câu trả lời.

```python
import time
from mock_llm import MockLLM
from orchestrator import WORKERS, orchestrate
from orchestrator_model import orchestrator_policy
from shop_data import EMAILS, LEDGER

planner = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=True)
t0 = time.perf_counter()
subtasks, results, reply = orchestrate(planner, EMAILS["E3"])
for sid, r in sorted(results.items()):
    print(f"worker {sid}: {r}")
print(f"ledger: {LEDGER}")
calls = planner.calls + sum(w.calls for w in WORKERS.values())
print(f"calls: {calls} | wall: {time.perf_counter() - t0:.1f}s")
```

**Output:**

```text
  orchestrator said: '[{"id": "s1", "worker": "refund", "target": "ORD-1050"}, {"id": "s2", "worker": "shipping", "target": "ORD-1051"}, {"id": "s3", "worker": "product", "target": "dishwasher"}]'
  orchestrator said: 'Hi! Refunded 1 cup(s) on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.'
worker s1: Refunded 1 cup(s) on ORD-1050.
worker s2: ORD-1051 is lost, reshipped today.
worker s3: Dishwasher: top rack only.
ledger: [('ORD-1050', 1)]
calls: 5 | wall: 0.5s
```

```mermaid
flowchart LR
  E["E3: 'ORD-1050 có 1 cốc nứt,<br/>ORD-1051 chưa tới,<br/>rửa bằng máy được không?'"] --> P["orchestrator: lập kế hoạch<br/>0,1 s"]
  P -->|"s1 refund ORD-1050"| W1["worker refund<br/>0,3 s"]
  P -->|"s2 shipping ORD-1051"| W2["worker shipping<br/>0,3 s"]
  P -->|"s3 product dishwasher"| W3["worker product<br/>0,3 s"]
  W1 -->|"đã refund 1 cốc"| M["orchestrator: gộp<br/>0,1 s"]
  W2 -->|"thất lạc, gửi lại hôm nay"| M
  W3 -->|"chỉ để giá trên"| M
  M -->|"một thư, 5 lần gọi, 0,5 s"| R["khách hàng"]
```

**Để ý:** 5 lần gọi, 0,5 s. Gồm lập kế hoạch 0,1 s, worker chậm nhất 0,3 s và bước gộp 0,1 s. Thêm subtask thứ tư thì thêm một lần gọi, còn wall time vẫn vậy.

## 3. So với fixed chain

**Code.** Lưu `chain_fixed.py`. Chain này luôn chạy refund, rồi shipping, rồi product, lần lượt từng bước. Mỗi bước đọc cả email và xử lý vấn đề đầu tiên thuộc loại của mình.

```python
"""chain_fixed.py: the Part 3 way. The same 3 steps for every email, one after another."""
import json
from mock_llm import MockLLM
from orchestrator import finish, merge
from orchestrator_model import plan_policy, worker_policy

STEPS = ["refund", "shipping", "product"]

def step_policy(worker):
    """Fake fixed step: reads the whole email, handles the first issue of its kind."""
    def policy(messages):
        mine = [s for s in json.loads(plan_policy(messages)) if s["worker"] == worker]
        if not mine:
            return "nothing to do"
        return worker_policy([{"content": "Subtask:" + json.dumps(mine[0])}])
    return policy

STEP_LLMS = {w: MockLLM(policy=step_policy(w), latency=0.3, name=w, verbose=False)
             for w in STEPS}

def run_fixed_chain(merger, email):
    results = {}
    for i, w in enumerate(STEPS, 1):                  # always 3 steps, in this order
        out = STEP_LLMS[w].complete([{"role": "user", "content":
            f"Handle the {w} part of this email. Email:" + email}]).text
        if out != "nothing to do":
            results[f"s{i}"] = finish(w, out)
    return results, merge(merger, results)
```

**Input** (`step3.py`): chạy cả bốn email qua hai cách. Cột `needed` là số vấn đề do người đếm tay.

```python
import time
from chain_fixed import STEP_LLMS, run_fixed_chain
from mock_llm import MockLLM
from orchestrator import WORKERS, orchestrate
from orchestrator_model import orchestrator_policy
from shop_data import EMAILS

NEEDED = {"E1": 1, "E2": 2, "E3": 3, "E4": 2}         # issues a person counted by hand

def measure(fn, llms, email):
    before = sum(m.calls for m in llms)
    t0 = time.perf_counter()
    results = fn(email)
    return len(results), sum(m.calls for m in llms) - before, time.perf_counter() - t0

boss = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=False)
chain_llms = [boss, *STEP_LLMS.values()]
orch_llms = [boss, *WORKERS.values()]

print(f"{'email':6}{'needed':>7} | {'chain: done':>11}{'calls':>6}{'wall':>6}"
      f" | {'orch: done':>10}{'calls':>6}{'wall':>6}")
tot = [0, 0, 0, 0]
for eid, email in EMAILS.items():
    cd, cc, cw = measure(lambda e: run_fixed_chain(boss, e)[0], chain_llms, email)
    od, oc, ow = measure(lambda e: orchestrate(boss, e)[1], orch_llms, email)
    tot = [tot[0] + cc, tot[1] + cw, tot[2] + oc, tot[3] + ow]
    print(f"{eid:6}{NEEDED[eid]:>7} | {cd:>11}{cc:>6}{cw:>5.1f}s | {od:>10}{oc:>6}{ow:>5.1f}s")
print(f"{'total':13} | {'':>11}{tot[0]:>6}{tot[1]:>5.1f}s | {'':>10}{tot[2]:>6}{tot[3]:>5.1f}s")
```

**Output:**

```text
email  needed | chain: done calls  wall | orch: done calls  wall
E1          1 |           1     4  1.0s |          1     3  0.5s
E2          2 |           2     4  1.0s |          2     4  0.5s
E3          3 |           3     4  1.0s |          3     5  0.5s
E4          2 |           1     4  1.0s |          2     4  0.5s
total         |                16  4.0s |               16  2.0s
```

**Để ý:** tổng cộng hai cách đều tốn 16 lần gọi, nhưng orchestrator mất 2,0 s còn chain mất 4,0 s. Ở E4, chain chỉ xử lý được 1 trên 2 vấn đề. Bước refund duy nhất của chain refund ORD-1052 rồi bỏ qua ORD-1053. Orchestrator gọi ít hơn một lần với E1 (một vấn đề) và nhiều hơn một lần với E3 (ba vấn đề). Email cần bao nhiêu việc thì trả tiền bấy nhiêu.

## Lỗi hay gặp: subtask chồng nhau, hai worker làm cùng một việc

**Input.** Thêm một email nhắc chuyện refund hai lần: *"ORD-1054 arrived with 3 cracked cups. Please refund ORD-1054."* `mistake.py` đưa thẳng kế hoạch cho worker:

```python
from fanout import ask_all
from mock_llm import MockLLM
from orchestrator import merge, plan, run_subtask
from orchestrator_model import orchestrator_policy
from shop_data import LEDGER

email = "ORD-1054 arrived with 3 cracked cups. Please refund ORD-1054."
boss = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=False)

subtasks = plan(boss, email)                      # BUG: two clauses, same job
print("plan:", [(s["id"], s["worker"], s["target"]) for s in subtasks])
results = ask_all({s["id"]: s for s in subtasks}, run_subtask)
print("reply:", merge(boss, results))
print("ledger:", LEDGER)
```

**Output:**

```text
plan: [('s1', 'refund', 'ORD-1054'), ('s2', 'refund', 'ORD-1054')]
reply: Hi! Refunded 3 cup(s) on ORD-1054. Refunded 3 cup(s) on ORD-1054. Thanks for your patience.
ledger: [('ORD-1054', 3), ('ORD-1054', 3)]
```

```mermaid
flowchart LR
  E["'ORD-1054 tới với 3 cốc nứt.<br/>Hãy refund ORD-1054.'"] --> P["kế hoạch: 2 mệnh đề"]
  P -->|"s1 refund ORD-1054"| W1["worker refund"]
  P -->|"s2 refund ORD-1054"| W2["worker refund"]
  W1 -->|"+3 cốc"| L["LEDGER: refund 6 cốc<br/>đơn chỉ vỡ 3"]
  W2 -->|"+3 cốc"| L
  P -.->|"check_plan bỏ s2"| F["LEDGER: 3 cốc"]
```

Planner tạo một subtask cho mỗi mệnh đề, mà cả hai mệnh đề cùng xin một khoản refund. Các worker không nhìn thấy nhau nên worker nào cũng refund. Khách được refund 6 cốc trong khi chỉ vỡ 3.

**Cách sửa:** kiểm tra kế hoạch trước khi worker nào chạy. Thêm `check_plan()` vào `orchestrator.py` rồi gọi hàm này trong `orchestrate()`:

```python
def check_plan(subtasks):
    """Each (worker, target) pair may appear once. Drop overlaps before any worker runs."""
    seen, kept = set(), []
    for s in subtasks:
        key = (s["worker"], s["target"])
        if key in seen:
            print(f"  check_plan: drop {s['id']}, overlaps {key}")
            continue
        seen.add(key)
        kept.append(s)
    return kept

def orchestrate(planner, email):
    subtasks = check_plan(plan(planner, email))          # the fix: one line
    results = ask_all({s["id"]: s for s in subtasks}, run_subtask)   # Part 5's fan-out
    return subtasks, results, merge(planner, results)
```

Chạy lại email đó qua `orchestrate()` (`fixed.py`):

```text
  check_plan: drop s2, overlaps ('refund', 'ORD-1054')
reply: Hi! Refunded 3 cup(s) on ORD-1054. Thanks for your patience.
ledger: [('ORD-1054', 3)]
```

Mỗi subtask phải giữ riêng một key, ở đây là `(worker, target)`. Model planner thật cũng mắc lỗi này, nên hãy đặt phần kiểm tra trong code, ngoài việc dặn trong prompt.

## Tóm tắt

- Orchestrator quyết định danh sách subtask sau khi đọc input. Fixed chain chốt danh sách đó trong code từ trước.
- Mỗi worker chỉ thấy một subtask và các worker chạy song song. Wall time bằng lập kế hoạch + worker chậm nhất + gộp.
- Các subtask không được chồng nhau. Kiểm tra kế hoạch bằng code trước khi giao việc, nhất là với worker có side effect.

**Thử ngay:** trong `step3.py`, thêm `WORKERS["product"].latency = 0.6` và `STEP_LLMS["product"].latency = 0.6` trước vòng lặp. Đoán wall time của hai cách cho E1 và E2, rồi mới chạy.

## Tự kiểm tra

1. E3 có ba subtask, mỗi cái 0,3 s. Vì sao orchestrator xong trong 0,5 s chứ không phải 1,1 s?
2. Vì sao fixed chain bỏ sót ORD-1053 ở E4?
3. `check_plan()` đã chặn được refund hai lần. Vì sao vẫn nên làm `finish()` chạy hai lần cũng không sao?

<details><summary>Xem đáp án</summary>

1. Ba worker chạy cùng lúc nên chỉ tốn 0,3 s cho cả ba. Cộng thêm 0,1 s lập kế hoạch và 0,1 s gộp.
2. Chain chỉ có một bước refund, viết trong code từ trước khi có email. Hai đơn cần hai lần refund, và chỉ orchestrator thêm được subtask thứ hai.
3. `check_plan()` chỉ bắt được chỗ chồng nhau nằm trong một kế hoạch. Một lần retry sau timeout, hay hai email về cùng một đơn, vẫn có thể gửi cùng một khoản refund hai lần. Refund có key theo order id thì lần gọi thứ hai không làm gì cả.

</details>

**Đọc thêm:** [hướng dẫn xây agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic mô tả orchestrator-workers là dạng parallelization mà model chọn subtask lúc chạy. Kế hoạch hỏng giữa chừng phải lập lại là nội dung Phần 10. Chấm thư trả lời đã gộp theo rubric là Phần 7.

*Bài tiếp theo — Phần 7: Vòng evaluator–optimizer.*
