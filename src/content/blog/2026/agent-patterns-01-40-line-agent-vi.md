---
title: 'Agent 40 dòng: vòng lặp gọi tool'
description: 'Dựng vòng lặp nằm ở lõi mọi agent: model xin gọi tool, code của bạn chạy tool, kết quả được gửi lại, vòng lặp dừng khi gặp end_turn hoặc chạm giới hạn lượt. Python thuần với mock LLM, không cần API key, có transcript thật.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, tool-use, python]
lang: vi
translationKey: agent-patterns-01-40-line-agent
series: agent-patterns
part: 1
draft: true
---

Series này tự tay dựng các agent pattern chính bằng Python thuần và một mock LLM. Lần lượt là tool loop, routing, orchestrator-workers, vòng evaluator, multi-agent handoff và agent chạy dài. Phần 1 dựng vòng lặp mà mọi pattern đều dùng chung. Chỉ cần biết Python cơ bản, không cần API key.

## Bạn sẽ dựng được gì

File `agent.py` dài 39 dòng. File này giải một bài toán đố bằng cách gọi tool `calc` hai lần, rồi tự dừng:

```text
turn 1
  model said: calc({"expression": "12*7+3"})
  tool calc -> 87
  stop_reason: tool_use
turn 2
  model said: calc({"expression": "87-5"})
  tool calc -> 82
  stop_reason: tool_use
turn 3
  model said: '82 cups were sold.'
  stop_reason: end_turn
answer: 82 cups were sold.
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Tool** | Một hàm bình thường mà model có thể nhờ chạy giúp, ví dụ `calc`. |
| **Tool call** | Yêu cầu từ model: tên tool kèm đối số dạng JSON. Riêng yêu cầu này không chạy gì cả. |
| **Tool result** | Kết quả mà code gửi lại sau khi chạy tool, dưới dạng một message mới. |
| **Stop reason** | Lý do model dừng ở lượt này: `tool_use` (cần gọi tool) hoặc `end_turn` (đã xong). |
| **Transcript** | Danh sách message tính tới lúc này. Model chỉ nhìn thấy đúng danh sách đó. |

## 1. Model: một bản giả phát lại câu trả lời soạn sẵn

**Input.** Cả bài dùng một đề duy nhất: *"Cửa hàng bán 12 hộp, mỗi hộp 7 cái cốc, thêm 3 cốc lẻ. Khách trả lại 5 cốc. Cửa hàng bán được bao nhiêu cốc?"* Trong code, đề vẫn để tiếng Anh.

**Code.** `MockLLM` đóng vai model để bạn chạy được mà không cần key. Muốn thay bằng client thật thì chỉ đổi một hàm là `complete()`. Lưu file này thành `mock_llm.py`. Các phần sau sẽ import lại nguyên file.

```python
"""mock_llm.py: a deterministic stand-in for an LLM API. Reused across the series."""
import json, threading, time
from dataclasses import dataclass, field

@dataclass
class Response:
    text: str = ""
    tool_calls: list = field(default_factory=list)   # [{"id", "name", "args"}]

    @property
    def stop_reason(self):
        return "tool_use" if self.tool_calls else "end_turn"

def say(text):
    return Response(text=text)

def call(name, **args):
    return Response(tool_calls=[{"name": name, "args": args}])

def describe(r):
    if r.tool_calls:
        return ", ".join(f"{c['name']}({json.dumps(c['args'])})" for c in r.tool_calls)
    return repr(r.text)

class MockLLM:
    """Replays a script of replies in order, or asks policy(messages) for each reply."""
    def __init__(self, script=None, policy=None, latency=0.0, name="model", verbose=True):
        self.script, self.policy = list(script or []), policy
        self.latency, self.name, self.verbose = latency, name, verbose
        self.calls = 0
        self._lock = threading.Lock()

    def complete(self, messages, tools=None):
        time.sleep(self.latency)              # pretend network + thinking time
        with self._lock:
            self.calls += 1
            n = self.calls
            if self.policy:
                reply = self.policy(messages)
            elif self.script:
                reply = self.script.pop(0)
            else:
                raise RuntimeError(f"{self.name}: script is empty after {n - 1} call(s)")
        if isinstance(reply, str):
            reply = say(reply)
        for i, c in enumerate(reply.tool_calls):
            c.setdefault("id", f"call_{n}_{i}")
        if self.verbose:
            print(f"  {self.name} said: {describe(reply)}")
        return reply
```

Chạy thử bằng `step1.py`:

```python
from mock_llm import MockLLM, call, say

llm = MockLLM(script=[
    call("calc", expression="12*7+3"),
    call("calc", expression="87-5"),
    say("82 cups were sold."),
])
for _ in range(3):
    reply = llm.complete([{"role": "user", "content": "How many cups were sold?"}])
    print("  stop_reason:", reply.stop_reason)
```

**Output:**

```text
  model said: calc({"expression": "12*7+3"})
  stop_reason: tool_use
  model said: calc({"expression": "87-5"})
  stop_reason: tool_use
  model said: '82 cups were sold.'
  stop_reason: end_turn
```

**Để ý:** `stop_reason` suy ra trực tiếp từ hình dạng câu trả lời. Có tool call thì là `tool_use`, chỉ có text thì là `end_turn`. API thật cũng báo theo cách này.

Mấy tham số còn lại để dành cho các phần sau. `policy` cho model giả phản ứng theo transcript, `latency` giúp thấy rõ thời gian khi chạy song song, còn `calls` dùng để đếm lượt.

## 2. Tool: máy tính không bao giờ chạy code lạ

**Code.** Mở đầu `agent.py` bằng tool. Tool này parse biểu thức và chỉ chấp nhận số cùng `+ - * /`.

```python
"""agent.py: the tool loop. A model, a dict of tools, a for loop."""
import ast, operator

OPS = {ast.Add: operator.add, ast.Sub: operator.sub,
       ast.Mult: operator.mul, ast.Div: operator.truediv}

def calc(expression):
    """+ - * / on numbers only. Parses the text; never runs it as code."""
    def ev(node):
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in OPS:
            return OPS[type(node.op)](ev(node.left), ev(node.right))
        raise ValueError(f"not allowed: {type(node).__name__}")
    return ev(ast.parse(expression, mode="eval").body)

TOOLS = {"calc": calc}
```

**Input** (`step2.py`): hai biểu thức hợp lệ và một biểu thức có ý đồ xấu.

```python
from agent import calc

print(calc("12*7+3"))
print(calc("87-5"))
try:
    calc("__import__('os').getcwd()")
except ValueError as e:
    print("refused:", e)
```

**Output:**

```text
87
82
refused: not allowed: Call
```

**Để ý:** đối số của tool là chữ do model viết ra, nên phải coi như input từ người dùng. Nếu dùng `eval()` ở đây, lệnh gọi `os` kia đã chạy thật.

## 3. Vòng lặp: chạy tool cho tới khi gặp `end_turn`

Toàn bộ pattern gói gọn trong một hình. Mỗi mũi tên ghi đúng dữ liệu của lần chạy này:

```mermaid
sequenceDiagram
  participant L as run_agent
  participant M as MockLLM
  participant T as calc
  L->>M: transcript (1 msg: đề bài)
  M-->>L: tool_use: calc("12*7+3")
  L->>T: "12*7+3"
  T-->>L: 87
  L->>M: transcript (3 msg, cuối là tool: 87)
  M-->>L: tool_use: calc("87-5")
  L->>T: "87-5"
  T-->>L: 82
  L->>M: transcript (5 msg, cuối là tool: 82)
  M-->>L: end_turn: "82 cups were sold."
```

**Code.** Thêm hàm `run_agent()` vào cuối `agent.py`. Tới đây file dài đúng 39 dòng.

```python
def run_agent(llm, task, tools=TOOLS, max_turns=5):
    messages = [{"role": "user", "content": task}]
    for turn in range(1, max_turns + 1):
        print(f"turn {turn}")
        reply = llm.complete(messages, tools=list(tools))
        messages.append({"role": "assistant", "content": reply.text,
                         "tool_calls": reply.tool_calls})
        if reply.stop_reason == "end_turn":
            print("  stop_reason: end_turn")
            return reply.text, messages
        for c in reply.tool_calls:
            try:
                result = tools[c["name"]](**c["args"])
            except Exception as e:
                result = f"error: {e}"          # the model reads errors too
            print(f"  tool {c['name']} -> {result}")
            messages.append({"role": "tool", "tool_call_id": c["id"],
                             "content": str(result)})
        print("  stop_reason: tool_use")
    print("  stop_reason: max_turns")
    return None, messages
```

**Input** (`step3.py`): vẫn ba câu trả lời soạn sẵn như bước 1, nhưng giờ do vòng lặp điều khiển.

```python
from mock_llm import MockLLM, call, say
from agent import run_agent

task = "A shop sold 12 boxes of 7 cups plus 3 loose cups. 5 cups came back. How many cups were sold?"
llm = MockLLM(script=[
    call("calc", expression="12*7+3"),
    call("calc", expression="87-5"),
    say("82 cups were sold."),
])
answer, messages = run_agent(llm, task)
print("answer:", answer)
print("messages:", len(messages), "| model calls:", llm.calls)
for m in messages:
    print("  ", m["role"], "|", m.get("content") or m.get("tool_calls"))
```

**Output:**

```text
turn 1
  model said: calc({"expression": "12*7+3"})
  tool calc -> 87
  stop_reason: tool_use
turn 2
  model said: calc({"expression": "87-5"})
  tool calc -> 82
  stop_reason: tool_use
turn 3
  model said: '82 cups were sold.'
  stop_reason: end_turn
answer: 82 cups were sold.
messages: 6 | model calls: 3
   user | A shop sold 12 boxes of 7 cups plus 3 loose cups. 5 cups came back. How many cups were sold?
   assistant | [{'name': 'calc', 'args': {'expression': '12*7+3'}, 'id': 'call_1_0'}]
   tool | 87
   assistant | [{'name': 'calc', 'args': {'expression': '87-5'}, 'id': 'call_2_0'}]
   tool | 82
   assistant | 82 cups were sold.
```

**Để ý:** 3 lần gọi model, 6 message. Mỗi tool result là một message riêng, mang theo `tool_call_id` để model biết kết quả nào ứng với yêu cầu nào. Vòng lặp không hề biết "cốc" là gì, chỉ kiểm tra stop reason.

## Lỗi hay gặp: chạy tool xong nhưng quên gửi kết quả lại

Model dưới đây sẽ trả lời ngay khi transcript có tool result. Vòng lặp lỗi vẫn chạy tool, nhưng chỉ giữ kết quả trong một biến cục bộ:

```python
from mock_llm import MockLLM, call, say
from agent import TOOLS

def policy(messages):                       # answers once it sees a tool result
    last = messages[-1]
    if last["role"] == "tool":
        return say(f"{last['content']} cups were sold.")
    return call("calc", expression="12*7+3-5")

def run_agent_wrong(llm, task, max_turns=5):
    messages = [{"role": "user", "content": task}]
    for turn in range(1, max_turns + 1):
        reply = llm.complete(messages)
        if reply.stop_reason == "end_turn":
            return reply.text
        for c in reply.tool_calls:
            result = TOOLS[c["name"]](**c["args"])   # BUG: never appended

answer = run_agent_wrong(MockLLM(policy=policy), "How many cups were sold?")
print("answer after 5 turns:", answer)
```

**Output:**

```text
  model said: calc({"expression": "12*7+3-5"})
  model said: calc({"expression": "12*7+3-5"})
  model said: calc({"expression": "12*7+3-5"})
  model said: calc({"expression": "12*7+3-5"})
  model said: calc({"expression": "12*7+3-5"})
answer after 5 turns: None
```

**Cách sửa:** append kết quả vào `messages` như `run_agent()` đang làm. Với cùng `policy` đó, vòng lặp đúng xong sau 2 lượt và in ra `answer: 82 cups were sold.`. Thiếu `max_turns` thì bản lỗi sẽ quay mãi, tới khi hoá đơn API buộc phải dừng.

## Tóm tắt

- Agent là một vòng lặp: gọi model, chạy tool mà nó yêu cầu, append kết quả, lặp lại tới khi gặp `end_turn`.
- Model chỉ thấy transcript. Kết quả nào không append vào thì với model coi như chưa từng xảy ra.
- Coi đối số tool là input không tin được, và luôn chặn vòng lặp bằng `max_turns`.

**Thử ngay:** đoán output của `step3.py` khi gọi `run_agent(llm, task, max_turns=2)`. Sau đó chạy thử và xem `answer` nhận giá trị gì.

## Tự kiểm tra

1. Model gọi `calc("2/0")`. Lượt sau model thấy gì, và vì sao như vậy tốt hơn để chương trình crash?
2. `run_agent` trả về `messages` cùng với câu trả lời. Danh sách đó dùng để làm gì?

<details><summary>Xem đáp án</summary>

1. Một tool message có nội dung `error: division by zero`. Khối `try/except` biến lỗi thành kết quả, nên model đọc lỗi rồi thử một lệnh gọi khác.
2. Transcript là toàn bộ trí nhớ của agent, cũng là log debug tốt nhất hiện có. Các phần sau sẽ chấm điểm transcript, lưu xuống đĩa và chuyển cho agent khác.

</details>

**Đọc thêm:** bài hướng dẫn [dựng agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic cũng định nghĩa agent như vậy: model gọi tool trong một vòng lặp. Kiểm tra cấu trúc đối số trước khi chạy tool là nội dung của Phần 2.

*Bài tiếp theo — Phần 2: Tool schema để model không gọi sai.*
