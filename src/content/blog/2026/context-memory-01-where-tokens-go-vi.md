---
title: 'Token đi đâu: lập ngân sách context'
description: 'Ước lượng token cho từng phần của prompt agent chỉ bằng Python stdlib, in bảng ngân sách, rồi cắt bớt lượt chat cũ trước khi tràn context window. Một file Python, có output thật ở từng bước.'
date: 2026-12-25
category: AI
tags: [context-memory, context-window, tokens, ai-agents]
lang: vi
translationKey: context-memory-01-where-tokens-go
series: context-memory
part: 1
draft: true
runnable: true
---

Series này trả lời câu hỏi: cái gì nên vào context window của agent, vì sao, đo bằng số thật. Phần 1 bắt đầu từ việc đếm: token của prompt đang nằm ở đâu? Bạn sẽ in bảng ngân sách cho từng phần và cắt history trước khi tràn. Yêu cầu: biết Python cơ bản.

## Bạn sẽ dựng được gì

Tới lượt thứ 30 của một cuộc chat hỗ trợ khách hàng, prompt không còn vừa nữa. Script bỏ 7 lượt cũ nhất và vẫn giữ nguyên phần dành cho câu trả lời:

```text
OVER BUDGET by 1796 tokens
tool results inside history: ~7260 tokens

kept turns 8..30, dropped 1..7
part              chars  ~tokens  % window
system              488      122      1.5%
tools              1009      253      3.2%
retrieved docs     1578      395      4.9%
history           24582     6146     76.8%
user message         49       13      0.2%
output reserve              1000     12.5%
free                          71      0.9%
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Token** | Đơn vị model đọc và tính tiền: một từ, một mảnh của từ, hoặc một ký hiệu. |
| **Context window** | Số token tối đa của một request, tính cả input lẫn output. |
| **Output reserve** | Phần token để trống sẵn cho model viết câu trả lời. |
| **Context budget** | Kế hoạch chia token: mỗi phần của prompt được dùng bao nhiêu. |
| **Tool result** | Nội dung tool trả về (thường là JSON), được đưa ngược vào prompt. |

## 1. Ước lượng token khi không có tokenizer

**Input.** Ba chuỗi mà agent hay gặp: một câu hỏi tiếng Anh, cùng câu đó bằng tiếng Việt, và một tool result JSON nhỏ.

**Code.** Lưu thành file `context_budget.py`. Chỉ dùng thư viện chuẩn.

```python
import json, math

def est_tokens(text):
    """Rough estimate: ~4 characters per token for English. Not a real tokenizer."""
    return math.ceil(len(text) / 4)

samples = [
    "Where is my order?",
    "Đơn hàng của tôi đâu rồi?",
    json.dumps({"order_id": 1042, "status": "shipped"}),
]
for s in samples:
    print(f"{len(s):3d} chars → ~{est_tokens(s):2d} tokens   {s}")
```

**Output:**

```text
 18 chars → ~ 5 tokens   Where is my order?
 25 chars → ~ 7 tokens   Đơn hàng của tôi đâu rồi?
 39 chars → ~10 tokens   {"order_id": 1042, "status": "shipped"}
```

**Để ý:** mọi con số ở đây đều là **ước lượng**, nên có dấu `~` đi kèm. Tokenizer thật thường cắt tiếng Việt và JSON thành nhiều mảnh hơn luật 4 ký tự. Hãy chừa khoảng 20% dư. Khi cần số chính xác, gọi endpoint đếm token của nhà cung cấp model.

## 2. Lượt 3: in ra window đang bị chia thế nào

**Input.** Một model giả định có window 8.000 token. Prompt gồm năm phần, và 1.000 token để dành cho câu trả lời:

| Phần | Nội dung |
|---|---|
| system | Luật cho agent hỗ trợ của một shop online |
| tools | JSON schema của `get_order`, `list_orders`, `create_refund` |
| retrieved docs | 3 đoạn chính sách: hoàn tiền, giao hàng, thất lạc |
| history | Các lượt đã qua. Mỗi lượt: câu hỏi → JSON danh sách đơn → câu trả lời ngắn |
| user message | "My order 1042 hasn't arrived. Can I get a refund?" |

**Code.** Thêm vào `context_budget.py`:

```python
WINDOW = 8000          # pretend model: 8,000-token context window
OUTPUT_RESERVE = 1000  # room kept free for the model's answer

SYSTEM = (
    "You are the support agent for a small online shop. Answer in short, "
    "friendly sentences. Look up orders with tools before you answer. Never "
    "promise a refund the policy does not allow. If you are unsure, say so "
    "and offer to hand over to a human. "
) * 2

TOOLS = json.dumps([
    {"name": "get_order", "description": "Look up one order by id.",
     "input_schema": {"type": "object", "properties": {
         "order_id": {"type": "integer", "description": "Order number"}},
         "required": ["order_id"]}},
    {"name": "list_orders", "description": "List recent orders of a customer.",
     "input_schema": {"type": "object", "properties": {
         "customer_id": {"type": "integer"}, "limit": {"type": "integer"}},
         "required": ["customer_id"]}},
    {"name": "create_refund", "description": "Open a refund request.",
     "input_schema": {"type": "object", "properties": {
         "order_id": {"type": "integer"}, "reason": {"type": "string"}},
         "required": ["order_id", "reason"]}},
], indent=2)

DOCS = [
    "Refund policy: items can be returned within 30 days of delivery. " * 8,
    "Shipping policy: standard delivery takes 3 to 5 working days. " * 8,
    "Lost parcels: if tracking shows no movement for 7 days, open a claim. " * 8,
]

def make_turn(i):
    """One past exchange: user asks, a tool returns a verbose order list, agent replies."""
    orders = [{"order_id": 1000 + i * 10 + k, "status": "delivered",
               "items": [{"sku": f"SKU-{k}{j}", "qty": 1, "price": 9.5} for j in range(3)]}
              for k in range(3)]
    return [
        ("user", f"Can you check my orders from week {i}?"),
        ("tool", json.dumps(orders, indent=2)),
        ("assistant", f"All 3 orders from week {i} were delivered."),
    ]

def build(turns):
    history = [m for i in range(1, turns + 1) for m in make_turn(i)]
    return {
        "system": SYSTEM,
        "tools": TOOLS,
        "retrieved docs": "\n".join(DOCS),
        "history": "\n".join(f"{role}: {text}" for role, text in history),
        "user message": "My order 1042 hasn't arrived. Can I get a refund?",
    }

def report(parts):
    used = 0
    print(f"{'part':<16}{'chars':>7}{'~tokens':>9}{'% window':>10}")
    for name, text in parts.items():
        t = est_tokens(text)
        used += t
        print(f"{name:<16}{len(text):>7}{t:>9}{t / WINDOW:>10.1%}")
    print(f"{'output reserve':<16}{'':>7}{OUTPUT_RESERVE:>9}{OUTPUT_RESERVE / WINDOW:>10.1%}")
    free = WINDOW - used - OUTPUT_RESERVE
    print(f"{'free':<16}{'':>7}{free:>9}{free / WINDOW:>10.1%}")
    return free

# Turn 3 of the chat: how is the window spent?
report(build(turns=3))
```

**Output:**

```text
part              chars  ~tokens  % window
system              488      122      1.5%
tools              1009      253      3.2%
retrieved docs     1578      395      4.9%
history            3200      800     10.0%
user message         49       13      0.2%
output reserve              1000     12.5%
free                        5417     67.7%
```

**Để ý:** mới 3 lượt mà history (800) đã tốn hơn cả system, tools và docs cộng lại (770). Câu hỏi thật của khách chỉ có 13 token.

## 3. Lượt 30: history nuốt cả window

**Input.** Vẫn cuộc chat đó, 27 lượt sau. Các phần khác của prompt không đổi.

**Code.** Thêm:

```python
# Turn 30 of the same chat
print()
free = report(build(turns=30))
print("fits" if free >= 0 else f"OVER BUDGET by {-free} tokens")
tool = sum(est_tokens(t) for i in range(1, 31) for r, t in make_turn(i) if r == "tool")
print(f"tool results inside history: ~{tool} tokens")
```

**Output:**

```text
part              chars  ~tokens  % window
system              488      122      1.5%
tools              1009      253      3.2%
retrieved docs     1578      395      4.9%
history           32051     8013    100.2%
user message         49       13      0.2%
output reserve              1000     12.5%
free                       -1796    -22.4%
OVER BUDGET by 1796 tokens
tool results inside history: ~7260 tokens
```

**Để ý:** riêng history đã lớn hơn cả window. Khoảng 90% trong đó (7.260 trên 8.013) là JSON tool result in thụt lề. Agent đã gói nội dung đó vào một câu trả lời ngắn.

## 4. Cho prompt vừa ngân sách: giữ các lượt mới nhất

Các phần cố định luôn nằm lại. History lấy phần chỗ còn lại, xếp từ lượt mới nhất ngược về trước.

```mermaid
flowchart LR
  A["Prompt lượt 30<br/>history ~8.013 token"] -- "chỗ cho history:<br/>8000 − 1000 − 783 = 6.217" --> B["Giữ lượt 30, 29, … 8<br/>~6.146 token"]
  A -- "bỏ lượt 1..7" --> C["Bị bỏ<br/>~1.867 token"]
  B --> D["còn trống: 71 token<br/>giữ cho câu trả lời: 1.000"]
```

**Code.** Thêm:

```python
def fit(turns):
    """Fixed parts always stay. History keeps the newest turns that still fit."""
    parts = build(turns)
    fixed = sum(est_tokens(t) for k, t in parts.items() if k != "history")
    room = WINDOW - OUTPUT_RESERVE - fixed
    kept = []
    for i in range(turns, 0, -1):                       # newest first
        turn = "\n".join(f"{r}: {t}" for r, t in make_turn(i))
        if est_tokens("\n".join([turn] + kept)) > room:
            break
        kept.insert(0, turn)
    parts["history"] = "\n".join(kept)
    print(f"\nkept turns {turns - len(kept) + 1}..{turns}, dropped 1..{turns - len(kept)}")
    report(parts)

fit(turns=30)
```

**Output:**

```text
kept turns 8..30, dropped 1..7
part              chars  ~tokens  % window
system              488      122      1.5%
tools              1009      253      3.2%
retrieved docs     1578      395      4.9%
history           24582     6146     76.8%
user message         49       13      0.2%
output reserve              1000     12.5%
free                          71      0.9%
```

**Để ý:** 1.000 token dành cho câu trả lời vẫn còn nguyên, và còn dư 71 token. Đổi lại, lượt 1 tới 7 biến mất hoàn toàn, kể cả những gì khách đã nói ở đó.

## Lỗi hay gặp: quên chừa chỗ cho output

Nếu chỉ so prompt với kích thước window, hàm kiểm tra sẽ báo "vừa" cho tới lúc câu trả lời bị cắt ngang.

```python
def fits_wrong(parts):
    used = sum(est_tokens(t) for t in parts.values())
    return used <= WINDOW, WINDOW - used     # BUG: no room kept for the answer

for turns in (24, 26):
    ok, left = fits_wrong(build(turns))
    print(f"turn {turns}: fits={ok}, tokens left for the answer: {left}")
```

**Output:**

```text
turn 24: fits=True, tokens left for the answer: 807
turn 26: fits=True, tokens left for the answer: 273
```

**Cách sửa:** trừ `OUTPUT_RESERVE` trước khi so, giống cách `report()` và `fit()` đang làm. Ở lượt 26, model chỉ còn 273 token để giải thích chuyện hoàn tiền, và câu trả lời dừng giữa chừng.

## Tóm tắt

- Đếm mọi phần của prompt, kể cả tools và history. Số ước lượng thì ghi rõ là ước lượng.
- Trong chat với agent, history phình ra sau mỗi lượt, và tool result chiếm phần lớn.
- Giữ output reserve trước, giữ các phần cố định, rồi lấp history từ lượt mới nhất.

**Thử ngay:** đổi `json.dumps(orders, indent=2)` thành `json.dumps(orders, separators=(",", ":"))`. Đoán xem `fit(turns=30)` giữ được bao nhiêu lượt, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Vì sao user message tốn rất ít token còn history thì tốn nhiều?
2. Window tăng từ 8.000 lên 16.000 token. Chuyện phải cắt history có hết không?
3. Prompt của bạn chủ yếu là tiếng Việt. Ước lượng 4 ký tự một token có an toàn không?

<details><summary>Xem đáp án</summary>

1. User message chỉ là một câu ngắn. History giữ mọi lượt đã qua, mỗi lượt kèm khoảng 240 token JSON từ tool.
2. Không, chỉ đến muộn hơn. Mỗi lượt thêm khoảng 267 token, nên tới lượt 54 lại tràn. Window to hơn chỉ hoãn vấn đề, còn luật ngân sách mới giải quyết được nó.
3. Không. Tokenizer thật thường cắt tiếng Việt thành nhiều token hơn tiếng Anh cùng độ dài, nên luật này đếm thiếu. Hãy chừa dư nhiều hơn, hoặc đếm bằng tokenizer của nhà cung cấp.

</details>

**Có gì mới (2026):** các hướng dẫn gần đây coi context là một "ngân sách chú ý" có hạn. Window càng đầy, model càng dễ sót thông tin ([context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). Với agent chạy dài, một pattern năm 2026 là reset context và chuyển sang một ghi chú bàn giao ngắn, thay vì cắt mãi ([long-running harnesses](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents)).

**Đọc thêm:** khả năng nhớ giảm ra sao khi context dài ra là Phần 2. Tóm tắt lượt cũ thay vì bỏ hẳn là Phần 3. Dọn tool result đã cũ là Phần 4.

*Bài tiếp theo — Phần 2: Context rot: tìm kim đáy bể.*
