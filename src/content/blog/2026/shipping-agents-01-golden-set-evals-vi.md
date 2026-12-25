---
title: 'Eval bằng golden set: pass@k và pass^k'
description: 'Cho một agent chập chờn chạy 5 lần trên mỗi case trong 10 case golden, rồi tính pass@k và pass^k trên cùng một bảng kết quả. Python stdlib, có seed nên chạy lại vẫn ra đúng các con số đó.'
date: 2026-12-25
category: AI
tags: [shipping-agents, evals, agents, reliability]
lang: vi
translationKey: shipping-agents-01-golden-set-evals
series: shipping-agents
part: 1
draft: true
---

Series này đưa một agent từ bản demo lên production: eval, trace, chống prompt injection, phân quyền, sandbox, người duyệt và chi phí. Phần 1 trả lời một câu hỏi: agent của bạn đúng thường xuyên tới mức nào? Ta chạy 10 test case, mỗi case 5 lần, rồi đọc hai chỉ số từ cùng một bảng. Yêu cầu: biết Python cơ bản.

## Bạn sẽ dựng được gì

Cuối bài, `evals.py` in ra bảng dưới đây. Cùng một lần chạy, nhưng hai chỉ số lệch nhau rất xa.

```text
 k   pass@k   pass^k
 1     0.64     0.64
 2     0.77     0.51
 3     0.84     0.45
 4     0.88     0.42
 5     0.90     0.40
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Golden set** | Danh sách input cố định, mỗi input có sẵn đáp án đúng. |
| **Trial** | Một lần agent chạy trên một case, chấm là pass hoặc fail. |
| **n, c** | Số trial đã chạy trên một case (n) và số trial pass (c). |
| **pass@k** | Xác suất **ít nhất một** trong k trial pass. |
| **pass^k** | Xác suất **cả** k trial đều pass. Đọc là "pass hat k". |

## 1. Chạy một lần thì kết quả như tung đồng xu

**Input.** File `golden.json` có 10 câu hỏi về một shop nhỏ. Ba câu đầu:

| id | question | expected |
|---|---|---|
| c01 | How many orders are in the shop? | 5 |
| c02 | Total amount of all orders? | 150.0 |
| c03 | Which customer placed order 3? | bob |

**Code.** Agent cần một model. MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm. Mỗi câu hỏi có một tỷ lệ trả lời đúng được giấu trong code. Một `random.Random` có seed quyết định từng câu trả lời. Lưu thành `mock_llm.py`:

```python
import random

# How often the "model" gets each question right. A real model has no such
# table; we write it down so the flakiness is visible and reproducible.
SKILL = {"c01": 1.0, "c02": 1.0, "c03": 0.95, "c04": 0.9, "c05": 0.85,
         "c06": 0.7, "c07": 0.6, "c08": 0.5, "c09": 0.3, "c10": 0.0}
WRONG = {"c01": "4", "c02": "140.0", "c03": "alice", "c04": "3", "c05": "40.0",
         "c06": "3", "c07": "25.0", "c08": "alice", "c09": "30.0", "c10": "2"}

class MockLLM:
    """Plays the model so you can run without an API key."""
    def __init__(self, seed):
        self.rng = random.Random(seed)          # same seed -> same answers

    def complete(self, case):
        ok = self.rng.random() < SKILL[case["id"]]
        return case["expected"] if ok else WRONG[case["id"]]
```

Bản thân agent, file `agent.py`, lúc này rất ngắn:

```python
def run_agent(llm, case, verbose=False):
    answer = llm.complete(case).strip()
    if verbose:
        print(f"{case['id']} model said: {answer!r}")
    return answer
```

Giờ chấm điểm một lượt qua golden set, làm hai lần với hai seed khác nhau. Lưu thành `run_once.py`:

```python
import json
from mock_llm import MockLLM
from agent import run_agent

golden = json.load(open("golden.json"))

def grade(case, answer):
    return answer == case["expected"]

for seed in (1, 2):
    llm = MockLLM(seed)
    passed = sum(grade(c, run_agent(llm, c, verbose=(seed == 1))) for c in golden)
    print(f"seed={seed}: {passed}/10 passed")
```

**Output:**

```text
c01 model said: '5'
c02 model said: '150.0'
c03 model said: 'bob'
…
c10 model said: '2'
seed=1: 7/10 passed
seed=2: 6/10 passed
```

**Để ý:** cùng agent, cùng bộ case, lần đầu 7/10, lần sau 6/10. Chỉ chạy một lần thì không biết sửa prompt có hiệu quả thật hay chỉ là gặp may.

## 2. Mỗi case chạy 5 lần: bảng kết quả

```mermaid
flowchart LR
  G["golden.json<br/>10 case"] -- "c06: bao nhiêu đơn còn mở?" --> A["agent × 5<br/>seed=41"]
  A -- "'2','3','3','2','2'" --> R["so với đáp án '2'"]
  R -- "✓ ✗ ✗ ✓ ✓ → n=5, c=3" --> T["bảng kết quả"]
  T --> M["pass@k · pass^k"]
```

**Code.** Lưu thành `evals.py`. Cả lượt chạy dùng chung một seed, nên lần nào chạy bảng cũng giống hệt.

```python
import json
from math import comb
from mock_llm import MockLLM
from agent import run_agent

golden = json.load(open("golden.json"))

def grade(case, answer):
    return answer == case["expected"]

def run_table(golden, n=5, seed=41):
    llm = MockLLM(seed)                      # one seed for the whole run
    return {c["id"]: [grade(c, run_agent(llm, c)) for _ in range(n)]
            for c in golden}

def print_table(table):
    for cid, trials in table.items():
        marks = " ".join("✓" if t else "✗" for t in trials)
        print(f"{cid}  {marks}   c={sum(trials)}/{len(trials)}")

if __name__ == "__main__":
    table = run_table(golden)
    print_table(table)
```

**Output:**

```text
c01  ✓ ✓ ✓ ✓ ✓   c=5/5
c02  ✓ ✓ ✓ ✓ ✓   c=5/5
c03  ✓ ✓ ✓ ✓ ✓   c=5/5
c04  ✓ ✓ ✓ ✓ ✓   c=5/5
c05  ✓ ✓ ✓ ✗ ✓   c=4/5
c06  ✓ ✗ ✗ ✓ ✓   c=3/5
c07  ✓ ✗ ✗ ✗ ✓   c=2/5
c08  ✓ ✗ ✗ ✓ ✗   c=2/5
c09  ✗ ✗ ✓ ✗ ✗   c=1/5
c10  ✗ ✗ ✗ ✗ ✗   c=0/5
```

**Để ý:** bốn case luôn đúng, một case luôn sai, năm case còn lại lúc đúng lúc sai. Điểm của một lần chạy đã che mất sự phân hoá này.

## 3. Hai chỉ số trên cùng một bảng

Cả hai chỉ số cùng hỏi một chuyện. Nếu bốc ngẫu nhiên k trial trong n trial đã chạy của một case, kết quả sẽ ra sao?

- **pass@k** = 1 − C(n−c, k) / C(n, k). Phân số là xác suất cả k trial bốc ra đều fail. Lấy 1 trừ đi thì được "có ít nhất một trial pass".
- **pass^k** = C(c, k) / C(n, k). Đây là xác suất cả k trial bốc ra đều pass.

Tính từng case, rồi lấy trung bình trên 10 case. Khi k = 1, cả hai đều bằng c/n.

**Code.** Thêm các hàm sau vào `evals.py`, đặt phía trên khối `if __name__`. Thêm `report(table)` làm dòng cuối của khối đó:

```python
def pass_at_k(n, c, k):
    """P(at least one of k trials passes), k drawn from the n you ran."""
    return 1 - comb(n - c, k) / comb(n, k)

def pass_hat_k(n, c, k):
    """P(all k trials pass), k drawn from the n you ran."""
    return comb(c, k) / comb(n, k)

def report(table, n=5):
    print(" k   pass@k   pass^k")
    for k in range(1, n + 1):
        at = sum(pass_at_k(n, sum(t), k) for t in table.values()) / len(table)
        hat = sum(pass_hat_k(n, sum(t), k) for t in table.values()) / len(table)
        print(f" {k}   {at:6.2f}   {hat:6.2f}")
```

**Output** (in ngay sau bảng kết quả):

```text
 k   pass@k   pass^k
 1     0.64     0.64
 2     0.77     0.51
 3     0.84     0.45
 4     0.88     0.42
 5     0.90     0.40
```

Tính tay một case, c06 với n = 5, c = 3:

```text
c06 (n=5, c=3) k=1: pass@k=0.60  pass^k=0.60
c06 (n=5, c=3) k=2: pass@k=0.90  pass^k=0.30
c06 (n=5, c=3) k=5: pass@k=1.00  pass^k=0.00
```

**Để ý:** k càng lớn, hai chỉ số càng xa nhau. Ở k = 5 là 0.90 so với 0.40. pass@k thưởng cho agent *có lúc* đúng. pass^k thưởng cho agent *lần nào cũng* đúng.

## 4. Chọn chỉ số theo cách agent được dùng

| Agent chạy thế nào | Báo cáo | Lý do |
|---|---|---|
| Sinh 5 bản nháp, test hoặc người chọn một bản | pass@5 = 0.90 | Chỉ cần một bản tốt. |
| Trả lời khách một lần, không thử lại | pass@1 = 0.64 | Mỗi khách chỉ thấy một trial. |
| Một việc chạy hằng ngày, không được hỏng | pass^5 = 0.40 | Hỏng một lần là thành sự cố. |

Với trợ lý của shop phải trả lời đúng mỗi ngày, con số nên báo cáo là 0.40.

## Lỗi hay gặp: coi pass^k là (pass@1)^k

Trông như một cách tính tắt. Nó ngầm giả định case nào cũng fail với cùng một tỷ lệ.

```python
from evals import golden, run_table, pass_hat_k

table = run_table(golden)
n, k = 5, 5
p1 = sum(sum(t) for t in table.values()) / (n * len(table))
print(f"pass@1 = {p1:.2f}")
print(f"wrong: pass@1 ** 5           = {p1 ** k:.2f}")
right = sum(pass_hat_k(n, sum(t), k) for t in table.values()) / len(table)
print(f"right: mean of per-case pass^5 = {right:.2f}")
```

**Output:**

```text
pass@1 = 0.64
wrong: pass@1 ** 5           = 0.11
right: mean of per-case pass^5 = 0.40
```

**Cách sửa:** tính pass^k cho từng case từ c của chính nó, rồi mới lấy trung bình. Thực tế lỗi thường dồn vào vài case khó, còn cách tính tắt bỏ qua điều đó.

## Tóm tắt

- Mỗi case golden chạy n lần. Điểm của một lần chạy phần lớn là nhiễu.
- pass@k = 1 − C(n−c,k)/C(n,k): ít nhất một trong k trial pass.
- pass^k = C(c,k)/C(n,k): cả k trial đều pass. Được thử lại thì báo pass@k, phải đúng mọi lần thì báo pass^k.

**Thử ngay:** trong `mock_llm.py`, đổi skill của c06 thành `1.0`. Đoán xem pass@5 hay pass^5 thay đổi nhiều hơn, rồi chạy `evals.py`. Mỗi trial vẫn chỉ gọi `rng.random()` đúng một lần, nên các dòng khác giữ nguyên.

## Tự kiểm tra

1. Một case pass cả 5/5 trial. pass@3 và pass^3 của nó là bao nhiêu?
2. Một case pass 0/5. pass@k của nó có lúc nào lớn hơn 0 không?
3. Vì sao n = 5 không ước lượng được pass^10?

<details><summary>Xem đáp án</summary>

1. Cả hai đều là 1.0. C(0,3) = 0 nên pass@3 = 1 − 0; pass^3 = C(5,3)/C(5,3) = 1.
2. Không. Với c = 0 thì C(n,k)/C(n,k) = 1, nên pass@k = 0 với mọi k. Case mà agent chưa từng giải được thì thử lại bao nhiêu lần cũng vậy.
3. Công thức bốc k trial từ n trial đã chạy, nên cần k ≤ n. Muốn báo cáo k bao nhiêu thì phải chạy ít nhất bấy nhiêu trial.

</details>

**Đọc thêm:** cách ước lượng pass@k lấy từ [bài báo Codex](https://arxiv.org/abs/2107.03374). pass^k được giới thiệu trong [bài báo τ-bench](https://arxiv.org/abs/2406.12045). Phần 2 sẽ chấm cả các tool mà agent đã gọi trên đường đi tới đáp án.

*Bài tiếp theo — Phần 2: Trajectory eval: chấm cả đường đi.*
