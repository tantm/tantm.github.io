---
title: 'Fan-out song song và bỏ phiếu'
description: 'Gửi mỗi ticket cho ba classifier cùng lúc bằng concurrent.futures, lấy đa số phiếu, rồi đo cả hai mặt: đúng 18/20 thay vì 16/20, với wall time bằng voter chậm nhất. Python thuần với mock LLM và latency cố định nên số liệu chạy lại vẫn y nguyên.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, parallelization, voting]
lang: vi
translationKey: agent-patterns-05-parallel-fan-out
series: agent-patterns
part: 5
draft: true
---

Router ở Phần 4 chuyển nhầm handler 4 trên 20 ticket. Phần này hỏi ba classifier cùng một lúc rồi cho chúng bỏ phiếu. Bỏ phiếu giúp đúng hơn, còn gọi song song giữ thời gian chờ gần bằng một lần gọi. Bạn cần `mock_llm.py`, `router.py` và `tickets.py` từ Phần 1–4.

## Bạn sẽ dựng được gì

Một bảng điểm trên đúng 20 ticket cũ. Mỗi voter có latency giả cố định, nên chạy lần nào cũng ra các số này:

```text
strategy          right  wrong to human  calls      wall
voter A alone     16/20      4        0     20      2.0s
voter B alone     17/20      3        0     20      4.0s
voter C alone     17/20      2        1     20      6.0s
vote, sequential  18/20      1        1     60     12.0s
vote, parallel    18/20      1        1     60      6.0s
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Fan-out** | Gửi một request cho nhiều worker cùng lúc, thay vì gọi lần lượt từng cái. |
| **Voter** | Một worker trả lời cùng một câu hỏi. Ở đây mỗi voter là một classifier có prompt riêng. |
| **Quorum** | Số voter tối thiểu phải đồng ý thì kết quả mới được tính. Ở đây là 2 trên 3. |
| **Wall time** | Thời gian thật trên đồng hồ, từ lúc gửi tới lúc có kết quả. Các lần gọi song song chạy chồng lên nhau nên wall time nhỏ hơn tổng. |

## 1. Ba lần gọi, chỉ chờ bằng lần chậm nhất

**Input.** Lưu `voters.py`. Voter A chính là classifier của Phần 4. B và C đếm bộ từ khoá khác, giống hai prompt khác nhau sẽ sai ở những ticket khác nhau. `MockLLM` đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm. Latency cố định: A 0,1 s, B 0,2 s, C 0,3 s.

```python
"""voters.py: three fake classifiers, like three prompts with different blind spots."""
import json
from mock_llm import MockLLM
from router_model import KEYWORDS as KEYWORDS_A      # Part 4's classifier

KEYWORDS_B = {        # a refund-first prompt: checks money words before anything else
    "refund":   ["refund", "money", "broken", "cracked", "send it back", "wrong", "charged"],
    "shipping": ["delivery", "delivered", "arrive", "late", "ship", "address"],
    "product":  ["dishwasher", "size", "material", "set of"],
    "human":    ["manager", "lawyer", "complaint"],
}
KEYWORDS_C = {        # an escalation-first prompt: looks for angry or legal tickets first
    "human":    ["manager", "lawyer", "complaint", "cancel", "account"],
    "product":  ["dishwasher", "microwave", "ml", "material", "safe", "set of", "color"],
    "refund":   ["refund", "money back", "cracked", "broken", "return", "charged twice"],
    "shipping": ["where", "tracking", "delivery", "ship", "address", "parcel"],
}

def keyword_policy(keywords):
    """Build a MockLLM policy that counts keywords and answers with route JSON."""
    def policy(messages):
        ticket = messages[-1]["content"].split("Ticket:", 1)[1].lower()
        scores = {r: sum(k in ticket for k in kws) for r, kws in keywords.items()}
        route = max(scores, key=scores.get)
        total = sum(scores.values()) or 1
        return json.dumps({"route": route, "confidence": round(scores[route] / total, 2)})
    return policy

def make_voters(latency=None):
    """Three MockLLMs with fixed latencies, so every timing below is reproducible."""
    latency = latency or {"A": 0.1, "B": 0.2, "C": 0.3}
    keywords = {"A": KEYWORDS_A, "B": KEYWORDS_B, "C": KEYWORDS_C}
    return {n: MockLLM(policy=keyword_policy(keywords[n]), latency=s, name=n, verbose=False)
            for n, s in latency.items()}
```

**Code.** Lưu `fanout.py`. Hàm `ask_all()` đẩy hết các lần gọi vào thread pool trước, sau đó mới chờ kết quả. Hàm `majority()` chỉ trả về đáp án nhiều phiếu nhất khi đủ quorum. Không đủ thì ticket đi về `human`, cùng fallback với Phần 4.

```python
"""fanout.py: send one request to several models at once, then vote. Reused in later parts."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, wait

def ask_all(voters, fn, timeout=None):
    """Run fn(llm) for every voter in parallel. Return {name: answer} for calls done in time."""
    pool = ThreadPoolExecutor(max_workers=len(voters))
    futures = {name: pool.submit(fn, llm) for name, llm in voters.items()}
    done, _ = wait(futures.values(), timeout=timeout)
    pool.shutdown(wait=False, cancel_futures=True)      # do not wait for late calls
    return {name: f.result() for name, f in futures.items() if f in done}

def majority(answers, quorum=2, fallback="human"):
    """The most common answer if at least `quorum` voters agree, else the fallback."""
    if not answers:
        return fallback
    top, n = Counter(answers.values()).most_common(1)[0]
    return top if n >= quorum else fallback
```

`step1.py` gửi T11 cho cả ba voter. Đây là ticket Phần 4 xếp sai. Script chạy lần lượt trước, rồi chạy song song:

```python
import time
from fanout import ask_all, majority
from router import classify
from tickets import TICKETS
from voters import make_voters

tid, label, text = TICKETS[10]                     # T11, the ticket Part 4 got wrong
voters = make_voters()
ask = lambda llm: classify(llm, text)[0]

t0 = time.perf_counter()
answers = {name: ask(llm) for name, llm in voters.items()}
print(f"sequential {answers} {time.perf_counter() - t0:.1f}s")

t0 = time.perf_counter()
answers = ask_all(voters, ask)
print(f"parallel   {answers} {time.perf_counter() - t0:.1f}s")
print(f"{tid} true={label} vote={majority(answers)}")
```

**Output:**

```text
sequential {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.6s
parallel   {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.3s
T11 true=refund vote=refund
```

**Để ý:** chạy lần lượt mất tổng ba lần gọi, 0,1 + 0,2 + 0,3 = 0,6 s. Chạy song song chỉ mất bằng voter chậm nhất, 0,3 s. Dùng thread là đủ, vì một lần gọi model chủ yếu ngồi chờ network, giống `time.sleep`.

```mermaid
flowchart LR
  T["T11: 'hàng tới bị vỡ,<br/>gửi trả ở đâu?'"] --> A["voter A<br/>0,1 s"]
  T --> B["voter B<br/>0,2 s"]
  T --> C["voter C<br/>0,3 s"]
  A -->|"shipping"| V{"majority()<br/>quorum 2"}
  B -->|"refund"| V
  C -->|"refund"| V
  V -->|"refund, 2 trên 3<br/>wall time 0,3 s"| R["refund chain"]
```

## 2. Chấm phiếu bầu trên cả 20 ticket

**Input** (`step2.py`): từng voter chạy một mình, sau đó bỏ phiếu theo hai cách. Cột `wrong` đếm ticket bị đưa nhầm sang một handler thật. Cột `to human` đếm ticket bị đẩy cho người dù một handler có thể xử lý được.

```python
import time
from fanout import ask_all, majority
from router import classify
from tickets import TICKETS
from voters import make_voters

voters = make_voters()

def run(name, predict):
    t0 = time.perf_counter()
    calls_before = sum(llm.calls for llm in voters.values())
    preds = [(label, predict(text)) for _, label, text in TICKETS]
    calls = sum(llm.calls for llm in voters.values()) - calls_before
    right = sum(p == t for t, p in preds)
    wrong = sum(p != t and p != "human" for t, p in preds)
    to_human = sum(p == "human" and t != "human" for t, p in preds)
    print(f"{name:17}{right:>3}/20{wrong:>7}{to_human:>9}{calls:>7}"
          f"{time.perf_counter() - t0:>9.1f}s")

def vote_seq(text):
    return majority({n: classify(llm, text)[0] for n, llm in voters.items()})

def vote_par(text):
    return majority(ask_all(voters, lambda llm: classify(llm, text)[0]))

print(f"{'strategy':17}{'right':>6}{'wrong':>7}{'to human':>9}{'calls':>7}{'wall':>10}")
for n, llm in voters.items():
    run(f"voter {n} alone", lambda text, llm=llm: classify(llm, text)[0])
run("vote, sequential", vote_seq)
run("vote, parallel", vote_par)
```

**Output:**

```text
strategy          right  wrong to human  calls      wall
voter A alone     16/20      4        0     20      2.0s
voter B alone     17/20      3        0     20      4.0s
voter C alone     17/20      2        1     20      6.0s
vote, sequential  18/20      1        1     60     12.0s
vote, parallel    18/20      1        1     60      6.0s
```

**Để ý:** bỏ phiếu thắng mọi voter đứng riêng, 18/20 so với tốt nhất 17/20, và số ticket nhầm handler giảm từ 4 xuống 1. Fan-out cắt wall time từ 12,0 s xuống 6,0 s, nhưng hoá đơn vẫn tính 60 lần gọi. Ticket duy nhất vẫn sai là T18. A và C có chung một điểm mù: cả hai thấy `dishwasher safe` là câu hỏi về sản phẩm. Hai voter sai giống nhau sẽ áp đảo voter duy nhất trả lời đúng.

## 3. Đừng để một voter bị treo kéo chậm cả nhóm

Bỏ phiếu song song phải chờ voter chậm nhất. Một lần gọi bị treo là mọi ticket phải chờ theo.

**Input** (`step3.py`): giờ voter C mất 2,0 s mỗi lần gọi. Chạy ba ticket khi không có timeout, rồi chạy lại với `timeout=0.5`.

```python
import time
from fanout import ask_all, majority
from router import classify
from tickets import TICKETS
from voters import make_voters

voters = make_voters({"A": 0.1, "B": 0.2, "C": 2.0})    # C is stuck: 2 s per call

for timeout in (None, 0.5):
    print(f"== timeout={timeout}")
    for tid, label, text in [TICKETS[0], TICKETS[10], TICKETS[17]]:   # T01, T11, T18
        t0 = time.perf_counter()
        answers = ask_all(voters, lambda llm: classify(llm, text)[0], timeout=timeout)
        print(f"{tid} {answers} vote={majority(answers)} true={label}"
              f" {time.perf_counter() - t0:.1f}s")
```

**Output:**

```text
== timeout=None
T01 {'A': 'refund', 'B': 'refund', 'C': 'refund'} vote=refund true=refund 2.0s
T11 {'A': 'shipping', 'B': 'refund', 'C': 'refund'} vote=refund true=refund 2.0s
T18 {'A': 'product', 'B': 'refund', 'C': 'product'} vote=product true=refund 2.0s
== timeout=0.5
T01 {'A': 'refund', 'B': 'refund'} vote=refund true=refund 0.5s
T11 {'A': 'shipping', 'B': 'refund'} vote=human true=refund 0.5s
T18 {'A': 'product', 'B': 'refund'} vote=human true=refund 0.5s
```

```mermaid
flowchart LR
  T["T18, timeout 0,5 s"] --> A["A: product<br/>0,1 s"]
  T --> B["B: refund<br/>0,2 s"]
  T --> C["C: tới 0,5 s<br/>vẫn chưa xong"]
  A --> V{"2 câu trả lời<br/>1 đấu 1"}
  B --> V
  C -.->|"bỏ qua"| V
  V -->|"không đủ quorum"| H["hàng đợi human<br/>0,5 s thay vì 2,0 s"]
```

**Để ý:** mỗi ticket giờ chỉ mất 0,5 s thay vì 2,0 s. Quorum vẫn cần 2 câu trả lời trùng nhau, nên khi hai voter nhanh bất đồng thì ticket được chuyển cho người. T18 vào hàng đợi human chứ không rơi vào handler sai. Lần gọi trễ vẫn chạy ngầm vì Python không kill được thread. Vì vậy hãy đặt thêm timeout trên client thật.

## Lỗi hay gặp: gọi `.result()` ngay trong vòng submit

`mistake.py` có dùng pool, nhưng lấy kết quả của từng lần gọi rồi mới submit lần kế tiếp:

```python
import time
from concurrent.futures import ThreadPoolExecutor
from router import classify
from tickets import TICKETS
from voters import make_voters

text = TICKETS[10][2]                                # T11
voters = make_voters()

t0 = time.perf_counter()
with ThreadPoolExecutor(max_workers=3) as pool:      # BUG: .result() waits before the next submit
    answers = {n: pool.submit(classify, llm, text).result()[0] for n, llm in voters.items()}
print(f"wrong: {answers} {time.perf_counter() - t0:.1f}s")

t0 = time.perf_counter()
with ThreadPoolExecutor(max_workers=3) as pool:      # submit all first, collect after
    futures = {n: pool.submit(classify, llm, text) for n, llm in voters.items()}
    answers = {n: f.result()[0] for n, f in futures.items()}
print(f"right: {answers} {time.perf_counter() - t0:.1f}s")
```

**Output:**

```text
wrong: {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.6s
right: {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.3s
```

**Cách sửa:** submit hết các lần gọi trước, gọi `.result()` sau. Hai cách cho cùng đáp án, nên chỉ có đồng hồ bắt được lỗi này.

## Tóm tắt

- Fan-out chạy cùng lúc các lần gọi độc lập với nhau. Wall time giảm còn bằng lần gọi chậm nhất, số lần gọi thì giữ nguyên.
- Đa số phiếu từ các voter có điểm mù khác nhau thắng từng voter đứng riêng. Nếu các voter có chung điểm mù thì phiếu sai vẫn thắng.
- Timeout giới hạn thời gian chờ. Quorum quyết định số phận của ticket bị mất phiếu.

**Thử ngay:** trong `step2.py`, đổi thành `majority(..., quorum=3)` bên trong `vote_par`. Đoán trước `right`, `wrong` và `to human`, rồi mới chạy.

## Tự kiểm tra

1. Ba voter có latency 0,1, 0,2 và 0,3 s. Một lần bỏ phiếu song song có wall time bao nhiêu, và bạn trả tiền cho mấy lần gọi?
2. Vì sao bỏ phiếu không cứu được T18?
3. Với `timeout=0.5`, T11 mất câu trả lời đúng. Vì sao đổi như vậy vẫn hợp lý?

<details><summary>Xem đáp án</summary>

1. 0,3 s, bằng voter chậm nhất. Bạn vẫn trả tiền cho 3 lần gọi.
2. Voter A và C cùng sai ở ticket đó. Bỏ phiếu chỉ có ích khi các voter sai ở những ticket khác nhau. Hãy dựng voter từ prompt hoặc model khác nhau.
3. Ticket đi tới người, không đi nhầm handler. Mọi ticket cũng có kết quả sau 0,5 s thay vì 2,0 s. Trả lời sai cho khách tốn kém hơn vài phút nằm trong hàng đợi human.

</details>

**Đọc thêm:** [hướng dẫn xây agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic gọi pattern này là parallelization. Nó có hai dạng: voting (bài này) và sectioning, khi mỗi worker làm một subtask khác nhau. Chia task thành các subtask do model quyết định lúc chạy là nội dung Phần 6.

*Bài tiếp theo — Phần 6: Orchestrator–workers.*
