---
title: 'Tool schema để model không gọi sai'
description: 'Gắn cho mỗi tool một JSON Schema, kiểm tra mọi lệnh gọi trước khi tool chạy, rồi trả lỗi thật cụ thể để lượt sau model tự sửa đối số. Validator viết bằng Python thuần, giữ nguyên vòng lặp của Phần 1, có transcript thật.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, tool-use, json-schema]
lang: vi
translationKey: agent-patterns-02-tool-schemas-model
series: agent-patterns
part: 2
draft: true
---

Ở Phần 1, model viết đối số gì thì vòng lặp chạy nấy. Phần này đặt một cổng chặn trước mỗi tool, gồm một JSON Schema, một validator 43 dòng và thông báo lỗi đủ rõ để model tự sửa. Bạn cần sẵn hai file `agent.py` và `mock_llm.py` từ Phần 1.

## Bạn sẽ dựng được gì

Lần đầu gọi `refund`, model viết sai hai đối số. Cổng chặn lại trước khi kho bị đụng tới, chỉ ra cả hai chỗ sai. Sang lượt 2, model gọi đúng:

```text
turn 1
  model said: refund({"order_id": "1042", "cups": "5", "reason": "broken"})
  tool refund -> error: invalid arguments for refund: order_id: '1042' does not match ^ORD-\d{4}$; cups: expected integer, got str '5'
  stop_reason: tool_use
turn 2
  model said: refund({"order_id": "ORD-1042", "cups": 5, "reason": "broken"})
  tool refund -> refunded 5 cups on ORD-1042 (broken), stock now 87
  stop_reason: tool_use
turn 3
  model said: 'Done: 5 cups refunded on ORD-1042.'
  stop_reason: end_turn
answer: Done: 5 cups refunded on ORD-1042.
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Tool spec** | Tên, mô tả và `input_schema` gửi cho model, để model biết cách gọi tool. |
| **JSON Schema** | Bản mô tả dữ liệu hợp lệ bằng JSON: kiểu, field bắt buộc, giá trị được phép, khoảng giá trị. |
| **Validation error** | Một dòng cho biết field nào sai và sai ra sao, ví dụ `cups: expected integer`. |
| **Silent misuse** | Lệnh gọi sai nhưng vẫn chạy trót lọt, để lại dữ liệu sai mà không ai hay. |

## 1. Không có schema, đối số sai vẫn chạy êm

**Input.** Cửa hàng ở Phần 1 đã bán 82 cái cốc. Giờ có khách mang cốc tới trả. Lưu file `shop.py` gồm tool `refund` và spec mà model sẽ nhìn thấy:

```python
"""shop.py: the refund tool and the schema the model is shown."""
STOCK = {"cup": 82}

def refund(order_id, cups, reason):
    STOCK["cup"] += cups                     # returned cups go back on the shelf
    return f"refunded {cups} cups on {order_id} ({reason}), stock now {STOCK['cup']}"

REFUND_SPEC = {
    "name": "refund",
    "description": "Refund returned cups on one order and put them back in stock.",
    "input_schema": {
        "type": "object",
        "properties": {
            "order_id": {"type": "string", "pattern": r"^ORD-\d{4}$"},
            "cups":     {"type": "integer", "minimum": 1, "maximum": 50},
            "reason":   {"type": "string",
                         "enum": ["broken", "wrong_item", "changed_mind"]},
        },
        "required": ["order_id", "cups", "reason"],
        "additionalProperties": False,
    },
}
```

**Code** (`step1.py`): một lệnh gọi đúng và hai lệnh gọi sai, gọi thẳng vào hàm.

```python
from shop import refund, STOCK

print(refund(order_id="ORD-1042", cups=5, reason="broken"))
print(refund(order_id="1042", cups=-5, reason="brokn"))
print(refund(order_id="ORD-1042", cups=2.5, reason="broken"))
print("stock:", STOCK)
```

**Output:**

```text
refunded 5 cups on ORD-1042 (broken), stock now 87
refunded -5 cups on 1042 (brokn), stock now 82
refunded 2.5 cups on ORD-1042 (broken), stock now 84.5
stock: {'cup': 84.5}
```

**Để ý:** không lệnh nào crash, nên khối `try/except` của Phần 1 không có dịp chạy. Kho giờ còn 84,5 cái cốc, log lại ghi một lần refund cho đơn không tồn tại. Crash thì ít ra còn hiện trong log. Silent misuse thì không, và schema sinh ra để chặn đúng loại lỗi này.

## 2. Validator chỉ ra từng field bị sai

**Code.** Lưu file `schema.py`. File này chỉ cài phần JSON Schema mà đối số tool cần tới: `type`, `required`, `additionalProperties`, `enum`, `minimum`, `maximum` và `pattern`. Các phần sau sẽ import lại nguyên file.

```python
"""schema.py: a small JSON Schema checker for tool arguments. Reused across the series."""
import re

TYPES = {"string": str, "integer": int, "number": (int, float),
         "boolean": bool, "object": dict, "array": list}

def validate(args, schema):
    """Return a list of error strings. An empty list means the call is valid."""
    if not isinstance(args, dict):
        return [f"arguments must be an object, got {type(args).__name__}"]
    props = schema.get("properties", {})
    errors = [f"{k}: required field is missing"
              for k in schema.get("required", []) if k not in args]
    for key, value in args.items():
        rule = props.get(key)
        if rule is None:
            if schema.get("additionalProperties") is False:
                errors.append(f"{key}: unknown field, allowed: {', '.join(props)}")
            continue
        want = rule.get("type")
        # bool is a subclass of int in Python, so True would pass as an integer
        if want and (not isinstance(value, TYPES[want]) or
                     (isinstance(value, bool) and want != "boolean")):
            errors.append(f"{key}: expected {want}, got {type(value).__name__} {value!r}")
            continue
        if "enum" in rule and value not in rule["enum"]:
            errors.append(f"{key}: {value!r} is not one of {rule['enum']}")
        if "minimum" in rule and value < rule["minimum"]:
            errors.append(f"{key}: {value} is below minimum {rule['minimum']}")
        if "maximum" in rule and value > rule["maximum"]:
            errors.append(f"{key}: {value} is above maximum {rule['maximum']}")
        if "pattern" in rule and not re.search(rule["pattern"], value):
            errors.append(f"{key}: {value!r} does not match {rule['pattern']}")
    return errors

def checked(fn, spec):
    """Wrap a tool so bad arguments raise before the tool body runs."""
    def wrapper(**args):
        errors = validate(args, spec["input_schema"])
        if errors:
            raise ValueError(f"invalid arguments for {spec['name']}: " + "; ".join(errors))
        return fn(**args)
    return wrapper
```

**Input** (`step2.py`): bốn bộ đối số mà model có thể viết ra.

```python
from schema import validate
from shop import REFUND_SPEC

calls = [
    {"order_id": "ORD-1042", "cups": 5, "reason": "broken"},
    {"order_id": "1042", "cups": -5, "reason": "brokn"},
    {"order_id": "ORD-1042", "cups": "5", "note": "box was wet"},
    {"order_id": "ORD-1042", "cups": True, "reason": "broken"},
]
for args in calls:
    print(args)
    for err in validate(args, REFUND_SPEC["input_schema"]) or ["ok"]:
        print("   ", err)
```

**Output:**

```text
{'order_id': 'ORD-1042', 'cups': 5, 'reason': 'broken'}
    ok
{'order_id': '1042', 'cups': -5, 'reason': 'brokn'}
    order_id: '1042' does not match ^ORD-\d{4}$
    cups: -5 is below minimum 1
    reason: 'brokn' is not one of ['broken', 'wrong_item', 'changed_mind']
{'order_id': 'ORD-1042', 'cups': '5', 'note': 'box was wet'}
    reason: required field is missing
    cups: expected integer, got str '5'
    note: unknown field, allowed: order_id, cups, reason
{'order_id': 'ORD-1042', 'cups': True, 'reason': 'broken'}
    cups: expected integer, got bool True
```

**Để ý:** dòng lỗi nào cũng mở đầu bằng tên field và nói rõ giá trị mong đợi. Validator gom hết lỗi chứ không dừng ở lỗi đầu tiên, nên model sửa một lần là đủ. Trường hợp cuối là một bẫy của Python: thiếu đoạn kiểm tra `bool` thì `True` sẽ lọt qua như số nguyên 1.

## 3. Đặt cổng trước tool, giữ nguyên vòng lặp

Cổng nằm giữa tool call và thân hàm của tool. Hình dưới vẽ cả hai nhánh trong lần chạy này:

```mermaid
flowchart LR
  M["model<br/>tool call"] -->|"order_id: '1042'<br/>cups: '5'"| V{"validate()"}
  V -->|"2 lỗi"| E["tool message<br/>error: order_id ...; cups ..."]
  E -->|"lượt 2"| M
  V -->|"0 lỗi<br/>ORD-1042, cups 5"| R["refund()<br/>kho 82 lên 87"]
  R -->|"refunded 5 cups"| M
```

**Code** (`step3.py`). `checked()` raise `ValueError` khi đối số sai. Vòng lặp của Phần 1 vốn đã biến exception thành tool message, nên `run_agent` không phải sửa dòng nào. Khi gọi API thật, bạn truyền `REFUND_SPEC` vào làm định nghĩa tool. `MockLLM` đóng vai model để bạn chạy được mà không cần key; thay bằng client thật chỉ đổi một hàm. Model giả ở đây chỉ sửa những field có tên trong thông báo lỗi.

```python
from mock_llm import MockLLM, call, say
from agent import run_agent
from schema import checked
from shop import refund, REFUND_SPEC

FIRST_TRY = {"order_id": "1042", "cups": "5", "reason": "broken"}
FIXES = {"order_id": "ORD-1042", "cups": 5}

def policy(messages):
    """Fake model: fixes only the fields the last error message names."""
    last = messages[-1]
    if last["role"] == "user":
        return call("refund", **FIRST_TRY)
    if last["content"].startswith("error:"):
        args = dict(messages[-2]["tool_calls"][0]["args"])
        for field, good in FIXES.items():
            if f"{field}:" in last["content"]:
                args[field] = good
        return call("refund", **args)
    return say("Done: 5 cups refunded on ORD-1042.")

task = "Order 1042 came back with 5 broken cups. Refund them."
if __name__ == "__main__":
    tools = {"refund": checked(refund, REFUND_SPEC)}
    answer, messages = run_agent(MockLLM(policy=policy), task, tools=tools)
    print("answer:", answer)
```

**Output:**

```text
turn 1
  model said: refund({"order_id": "1042", "cups": "5", "reason": "broken"})
  tool refund -> error: invalid arguments for refund: order_id: '1042' does not match ^ORD-\d{4}$; cups: expected integer, got str '5'
  stop_reason: tool_use
turn 2
  model said: refund({"order_id": "ORD-1042", "cups": 5, "reason": "broken"})
  tool refund -> refunded 5 cups on ORD-1042 (broken), stock now 87
  stop_reason: tool_use
turn 3
  model said: 'Done: 5 cups refunded on ORD-1042.'
  stop_reason: end_turn
answer: Done: 5 cups refunded on ORD-1042.
```

Vẫn lần chạy đó, vẽ dạng sequence, trên mỗi mũi tên là dữ liệu thật:

```mermaid
sequenceDiagram
  participant L as run_agent
  participant M as MockLLM
  participant G as checked(refund)
  L->>M: task: đơn 1042, 5 cốc vỡ
  M-->>L: refund(order_id "1042", cups "5")
  L->>G: nguyên đối số đó
  G-->>L: error: order_id sai pattern, cups sai kiểu
  L->>M: transcript, cuối là lỗi
  M-->>L: refund(order_id "ORD-1042", cups 5)
  L->>G: nguyên đối số đó
  G-->>L: refunded 5 cups, stock now 87
  L->>M: transcript, cuối là kết quả
  M-->>L: end_turn: "Done: 5 cups refunded"
```

**Để ý:** kho đi từ 82 lên 87 đúng một lần. Lệnh gọi lỗi đầu tiên chưa hề chạm tới `refund()`, nên không có gì phải hoàn tác.

## Lỗi hay gặp: thông báo lỗi mà model không biết sửa gì

Cổng dưới đây vẫn chặn lệnh gọi sai, nhưng chỉ báo đúng hai chữ `invalid arguments`. File `mistake.py` dùng lại `policy` và `task` của `step3.py`:

```python
from mock_llm import MockLLM
from agent import run_agent
from schema import validate
from shop import refund, REFUND_SPEC
from step3 import policy, task

def checked_vague(fn, spec):
    def wrapper(**args):
        if validate(args, spec["input_schema"]):
            raise ValueError("invalid arguments")      # BUG: says nothing useful
        return fn(**args)
    return wrapper

tools = {"refund": checked_vague(refund, REFUND_SPEC)}
answer, _ = run_agent(MockLLM(policy=policy), task, tools=tools, max_turns=3)
print("answer:", answer)
```

**Output:**

```text
turn 1
  model said: refund({"order_id": "1042", "cups": "5", "reason": "broken"})
  tool refund -> error: invalid arguments
  stop_reason: tool_use
turn 2
  model said: refund({"order_id": "1042", "cups": "5", "reason": "broken"})
  tool refund -> error: invalid arguments
  stop_reason: tool_use
turn 3
  model said: refund({"order_id": "1042", "cups": "5", "reason": "broken"})
  tool refund -> error: invalid arguments
  stop_reason: tool_use
  stop_reason: max_turns
answer: None
```

**Cách sửa:** ghi vào lỗi tên field, giá trị mong đợi và giá trị đã nhận, giống như `checked()` đang làm. Model giả ở đây cố tình khắt khe, nhưng model thật cũng gặp đúng vấn đề này. Lỗi không có tên field thì model không biết phải đổi chỗ nào.

## Tóm tắt

- Tool spec chỉ cho model cách gọi, còn validator kiểm tra model có gọi đúng không. Spec thì gửi đi, validator thì bắt buộc chạy.
- Kiểm tra trước khi thân hàm chạy, để lệnh gọi sai không để lại trạng thái ghi dở.
- Gom đủ mọi lỗi, lỗi nào cũng ghi tên field. Nhờ vậy một lần gọi hỏng chỉ tốn thêm một lượt để sửa.

**Thử ngay:** trong `step3.py`, đổi `FIRST_TRY["reason"]` thành `"brokn"` và thêm `"reason": "broken"` vào `FIXES`. Đoán xem lần chạy mất mấy lượt, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Vì sao `checked()` kiểm tra trước khi gọi `refund()`, thay vì để `refund()` tự kiểm tra input ở giữa hàm?
2. Tool spec đã gửi cho model rồi. Vậy còn validate làm gì?
3. Ở biến thể trong phần Thử ngay, có ba field sai. Vì sao vẫn chỉ cần thử lại một lần?

<details><summary>Xem đáp án</summary>

1. Dòng đầu tiên của `refund()` đã sửa kho. Kiểm tra sau đó nghĩa là phải hoàn tác một lần ghi. Đặt cổng trước thân hàm thì tool vẫn gọn và trạng thái vẫn sạch.
2. Schema hướng dẫn model chứ không ràng buộc model. Model vẫn có thể gửi chuỗi thay cho số, hoặc tự bịa thêm field, như bước 2 cho thấy. Validator là phần duy nhất nằm trong tay bạn.
3. `validate()` trả về mọi lỗi trong một danh sách, nên model thấy cả ba lỗi cùng lúc. Nếu dừng ở lỗi đầu tiên, mỗi field sẽ tốn một lượt.

</details>

**Đọc thêm:** phần phụ lục về thiết kế tool trong [bài hướng dẫn dựng agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic khuyên nên thiết kế đối số sao cho model khó gọi sai. Toàn bộ từ khoá như `type`, `enum`, `pattern` có ở [json-schema.org](https://json-schema.org/). Nối nhiều lần gọi model, mỗi chặng có một bước kiểm tra, là nội dung của Phần 3.

*Bài tiếp theo — Phần 3: Prompt chaining có cổng kiểm tra.*
