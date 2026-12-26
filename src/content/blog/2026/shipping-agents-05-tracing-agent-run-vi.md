---
title: 'Trace một lượt chạy agent'
description: 'Bọc agent của Phần 2 để mỗi lần gọi model và gọi tool thành một span đặt tên theo OpenTelemetry GenAI conventions, ghi ra file JSON chỉ bằng Python stdlib. Một script đọc khoảng 30 dòng in file đó thành cây trace kèm thời gian và tổng token.'
date: 2026-12-25
category: AI
tags: [shipping-agents, observability, tracing, opentelemetry]
lang: vi
translationKey: shipping-agents-05-tracing-agent-run
series: shipping-agents
part: 5
draft: true
---

Khi agent chạy chậm hoặc bị crash, một dòng log "done" hay "error" không giúp được gì nhiều. Bạn cần thấy từng lần gọi model, từng lần gọi tool, mỗi lần mất bao lâu và tốn bao nhiêu token. Bài này ghi các thông tin đó thành span trong file JSON rồi in ra dạng cây. Bạn cần các file của Phần 2.

## Bạn sẽ dựng được gì

Cuối bài, `show_trace.py` đọc `trace.json` của lượt bob nhờ "Cancel my order 3." và in ra:

```text
invoke_agent shop-support           1097.0 ms  in=71   out=42
  chat mock-model-1                  324.0 ms  in=12   out=22
  execute_tool check_permission       15.0 ms
  chat mock-model-1                  348.0 ms  in=24   out=12
  execute_tool cancel_order           40.0 ms
  chat mock-model-1                  370.0 ms  in=35   out=8
------------------------------------------------------------------
chat          calls=3  time=1042.0 ms  (95% of run)
execute_tool  calls=2  time=  55.0 ms  (5% of run)
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Span** | Một thao tác có đo giờ: tên, lúc bắt đầu, lúc kết thúc và các attribute. |
| **Trace** | Toàn bộ span của một lượt chạy. Các span này dùng chung một `trace_id`. |
| **Parent span** | Span đang mở lúc span này bắt đầu. Trường `parent_span_id` dựng nên cái cây. |
| **GenAI semantic conventions** | Bộ tên span và tên attribute mà OpenTelemetry thống nhất cho lời gọi model, agent và tool. |
| **Opt-in attribute** | Attribute mà spec dặn chỉ ghi khi bạn chủ động bật, vì nó có thể chứa dữ liệu người dùng. |

## 1. Mỗi lần gọi model, gọi tool ghi ra một span

**Input.** Lượt A của Phần 2: bob muốn huỷ đơn 3. Model gọi `check_permission`, rồi `cancel_order`, rồi trả lời. Spec định nghĩa ba dạng span:

| span | mẫu tên | kind | attribute chính |
|---|---|---|---|
| lượt chạy agent | `invoke_agent {gen_ai.agent.name}` | INTERNAL | `gen_ai.agent.name`, tổng usage |
| gọi model | `chat {gen_ai.request.model}` | CLIENT | `gen_ai.provider.name`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens` |
| gọi tool | `execute_tool {gen_ai.tool.name}` | INTERNAL | `gen_ai.tool.name`, `gen_ai.tool.type` |

**Code.** Lưu tracer thành `tracer.py`. Một stack giữ các span đang mở, span trên đỉnh stack sẽ là parent. Đồng hồ giả chỉ chạy khi các mock "làm việc", nên lần chạy nào thời gian cũng giống nhau. Khi dùng client thật, đổi sang `time.time_ns()`.

```python
import contextlib
import json
import random

class Clock:
    """Fake clock in nanoseconds. The mocks 'take time' by moving it forward."""
    def __init__(self, start=1_767_000_000_000_000_000):
        self.t = start

    def now(self):
        return self.t

    def advance(self, ms):
        self.t += int(ms * 1_000_000)

class Tracer:
    def __init__(self, clock, seed=5):
        self.clock, self.rng = clock, random.Random(seed)
        self.trace_id = f"{self.rng.getrandbits(128):032x}"
        self.stack, self.spans = [], []          # open spans, finished spans

    @contextlib.contextmanager
    def span(self, name, kind, attrs):
        s = {"name": name, "kind": kind, "trace_id": self.trace_id,
             "span_id": f"{self.rng.getrandbits(64):016x}",
             "parent_span_id": self.stack[-1]["span_id"] if self.stack else None,
             "start_time_unix_nano": self.clock.now(), "end_time_unix_nano": None,
             "status": "UNSET", "attributes": dict(attrs)}
        self.stack.append(s)
        try:
            yield s
        except Exception as e:
            s["status"] = "ERROR"
            s["attributes"]["error.type"] = type(e).__name__
            raise
        finally:
            s["end_time_unix_nano"] = self.clock.now()
            self.stack.pop()
            self.spans.append(s)

    def export(self, path):
        with open(path, "w") as f:
            json.dump(self.spans, f, indent=2)
```

`agent.py` giữ nguyên. Lưu file `traced.py`, file này bọc model và tool từ bên ngoài. MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm. Response thật có sẵn số token, nên không cần ước lượng 4 ký tự một token như ở đây.

```python
import json
from agent import run_tool_agent
from mock_llm import ScriptedLLM
from store import make_tools
from tracer import Clock, Tracer

AGENT, MODEL = "shop-support", "mock-model-1"
TOOL_MS = {"check_permission": 15, "cancel_order": 40, "delete_order": 35}

def tokens(obj):                                 # rough: 4 characters per token
    return max(1, len(json.dumps(obj)) // 4)

class TracedLLM:
    """Wraps any llm with .next(history): one chat span per model call."""
    def __init__(self, llm, tracer, clock):
        self.llm, self.tracer, self.clock = llm, tracer, clock

    def next(self, history):
        attrs = {"gen_ai.operation.name": "chat", "gen_ai.provider.name": "mock",
                 "gen_ai.request.model": MODEL}
        with self.tracer.span(f"chat {MODEL}", "CLIENT", attrs) as s:
            n_in = tokens(history)
            self.clock.advance(300 + 2 * n_in)   # bigger prompt, slower call
            reply = self.llm.next(history)
            s["attributes"].update({
                "gen_ai.usage.input_tokens": n_in,
                "gen_ai.usage.output_tokens": tokens(reply),
                "gen_ai.response.finish_reasons":
                    ["stop" if "answer" in reply else "tool_calls"]})
        return reply

def traced_tools(tools, tracer, clock):
    """Same tools, each call wrapped in an execute_tool span."""
    def wrap(name, fn):
        def call(**args):
            attrs = {"gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": name,
                     "gen_ai.tool.type": "function",
                     "gen_ai.tool.call.arguments": json.dumps(args)}   # opt-in
            with tracer.span(f"execute_tool {name}", "INTERNAL", attrs) as s:
                clock.advance(TOOL_MS[name])
                result = fn(**args)
                s["attributes"]["gen_ai.tool.call.result"] = json.dumps(result)
            return result
        return call
    return {name: wrap(name, fn) for name, fn in tools.items()}

def traced_run(script, task, path="trace.json"):
    clock = Clock()
    tracer = Tracer(clock)
    tools, _ = make_tools()
    llm = TracedLLM(ScriptedLLM(script, verbose=False), tracer, clock)
    attrs = {"gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": AGENT,
             "gen_ai.agent.invocation.root": True, "gen_ai.request.model": MODEL,
             "gen_ai.conversation.id": "conv-0001"}
    try:
        with tracer.span(f"invoke_agent {AGENT}", "INTERNAL", attrs) as root:
            try:
                answer, _ = run_tool_agent(llm, task, traced_tools(tools, tracer, clock))
            finally:                             # usage on the root = sum of chat spans
                chats = [s for s in tracer.spans
                         if s["attributes"]["gen_ai.operation.name"] == "chat"]
                for k in ("gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens"):
                    root["attributes"][k] = sum(s["attributes"][k] for s in chats)
    finally:
        tracer.export(path)                      # written even if the run crashed
    return answer
```

`step1.py` chạy lượt A và in span đầu tiên trong file:

```python
import json
from runs import RUNS
from traced import traced_run

answer = traced_run(RUNS["A"], "Cancel my order 3.", "trace.json")
spans = json.load(open("trace.json"))
print("answer:", answer)
print("spans written:", len(spans))
print(json.dumps(spans[0], indent=2))
```

**Output:**

```text
answer: Order 3 cancelled.
spans written: 6
{
  "name": "chat mock-model-1",
  "kind": "CLIENT",
  "trace_id": "5bc8fbbcbde5c0994164d8399f767c45",
  "span_id": "d76d4330f1446bea",
  "parent_span_id": "b0c11fdecb91ce37",
  "start_time_unix_nano": 1767000000000000000,
  "end_time_unix_nano": 1767000000324000000,
  "status": "UNSET",
  "attributes": {
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": "mock",
    "gen_ai.request.model": "mock-model-1",
    "gen_ai.usage.input_tokens": 12,
    "gen_ai.usage.output_tokens": 22,
    "gen_ai.response.finish_reasons": [
      "tool_calls"
    ]
  }
}
```

```mermaid
flowchart LR
  A["agent.py<br/>run_tool_agent, giữ nguyên"] -- "3 lần gọi model" --> L["TracedLLM"]
  A -- "2 lần gọi tool" --> T["traced_tools"]
  L -- "3 span chat" --> R["Tracer<br/>stack các span đang mở"]
  T -- "2 span execute_tool" --> R
  R -- "+ 1 span invoke_agent" --> J["trace.json<br/>6 span, 1 trace_id"]
  J --> S["show_trace.py"]
```

**Để ý:** span ghi ra đầu tiên là span chat, không phải span của agent. Tracer chỉ lưu span lúc span kết thúc, mà root thì kết thúc sau cùng. `parent_span_id` của nó trỏ tới span agent lúc đó vẫn đang mở.

## 2. Đọc file lại thành cây

**Input.** File `trace.json` từ bước 1. Script đọc chỉ dùng file này, giống cách một tracing backend nhìn thấy lượt chạy của bạn.

**Code.** Lưu thành `show_trace.py`:

```python
import json
import sys

spans = json.load(open(sys.argv[1] if len(sys.argv) > 1 else "trace.json"))
children = {}
for s in spans:
    children.setdefault(s["parent_span_id"], []).append(s)

def ms(s):
    return (s["end_time_unix_nano"] - s["start_time_unix_nano"]) / 1e6

def show(s, depth=0):
    a = s["attributes"]
    line = f"{'  ' * depth}{s['name']:<{34 - 2 * depth}}{ms(s):8.1f} ms"
    if "gen_ai.usage.input_tokens" in a:
        line += f"  in={a['gen_ai.usage.input_tokens']:<4} out={a['gen_ai.usage.output_tokens']}"
    if s["status"] == "ERROR":
        line += f"  ERROR {a['error.type']}"
    print(line)
    for c in sorted(children.get(s["span_id"], []), key=lambda c: c["start_time_unix_nano"]):
        show(c, depth + 1)

for root in children[None]:
    show(root)
    by_op = {}
    for s in spans:
        op = s["attributes"]["gen_ai.operation.name"]
        n, t = by_op.get(op, (0, 0.0))
        by_op[op] = (n + 1, t + ms(s))
    print("-" * 66)
    for op in ("chat", "execute_tool"):
        n, t = by_op.get(op, (0, 0.0))
        print(f"{op:<13} calls={n}  time={t:6.1f} ms  ({t / ms(root):.0%} of run)")
```

**Output** của `python3 show_trace.py trace.json`:

```text
invoke_agent shop-support           1097.0 ms  in=71   out=42
  chat mock-model-1                  324.0 ms  in=12   out=22
  execute_tool check_permission       15.0 ms
  chat mock-model-1                  348.0 ms  in=24   out=12
  execute_tool cancel_order           40.0 ms
  chat mock-model-1                  370.0 ms  in=35   out=8
------------------------------------------------------------------
chat          calls=3  time=1042.0 ms  (95% of run)
execute_tool  calls=2  time=  55.0 ms  (5% of run)
```

```mermaid
flowchart TB
  subgraph R["invoke_agent shop-support · 1097 ms · in=71 out=42"]
    direction LR
    C1["chat · 324 ms<br/>in=12 out=22"] --> T1["check_permission · 15 ms<br/>allowed: true"]
    T1 --> C2["chat · 348 ms<br/>in=24 out=12"]
    C2 --> T2["cancel_order · 40 ms<br/>ok: true"]
    T2 --> C3["chat · 370 ms<br/>in=35 out=8 · dừng"]
  end
```

**Để ý:** input token tăng dần 12, 24, 35. Mỗi lượt đều gửi lại toàn bộ history, nên lượt chạy càng dài thì càng trả tiền lại cho các lượt đầu. Model chiếm 95% thời gian, có làm tool nhanh hơn cũng gần như không đổi gì.

## 3. Agent crash vẫn để lại trace

**Input.** Một script hỏi về đơn 9, đơn này không tồn tại. `check_permission` ném `KeyError`.

**Code.** Lưu thành `step3.py`:

```python
from traced import traced_run

BAD = [{"tool": "check_permission",                    # order 9 does not exist
        "args": {"user": "bob", "action": "cancel", "order_id": 9}},
       {"answer": "Order 9 cancelled."}]
try:
    traced_run(BAD, "Cancel my order 9.", "trace_bad.json")
except KeyError as e:
    print("agent crashed: KeyError", e)
```

**Output** của `python3 step3.py && python3 show_trace.py trace_bad.json`:

```text
agent crashed: KeyError 9
invoke_agent shop-support            339.0 ms  in=12   out=22  ERROR KeyError
  chat mock-model-1                  324.0 ms  in=12   out=22
  execute_tool check_permission       15.0 ms  ERROR KeyError
------------------------------------------------------------------
chat          calls=1  time= 324.0 ms  (96% of run)
execute_tool  calls=1  time=  15.0 ms  (4% of run)
```

**Để ý:** lỗi nằm ở span tool và ở cả span agent phía trên. Sau crash vẫn có file là nhờ các khối `finally` trong `Tracer.span` và `traced_run`.

**Có gì mới (2026):** GenAI conventions giờ nằm ở repo riêng là [semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai). Mọi span dùng trong bài, kể cả `invoke_agent`, vẫn ở trạng thái Development nên tên còn có thể đổi. Hãy gom tên attribute vào một module.

## Lỗi hay gặp: cộng token trên mọi span

Spec định nghĩa `gen_ai.usage.input_tokens` trên span agent là tổng của các lần gọi model bên dưới. Cộng hết mọi span thì mỗi token bị tính hai lần. Lưu thành `mistake.py`:

```python
import json

spans = json.load(open("trace.json"))
key = "gen_ai.usage.input_tokens"
wrong = sum(s["attributes"].get(key, 0) for s in spans)
right = sum(s["attributes"][key] for s in spans
            if s["attributes"]["gen_ai.operation.name"] == "chat")
print("sum over every span:", wrong)
print("sum over chat spans:", right)
```

**Output:**

```text
sum over every span: 142
sum over chat spans: 71
```

**Cách sửa:** chỉ cộng các span `chat`, hoặc đọc thẳng tổng trên span `invoke_agent`. Đừng trộn hai cách.

## Tóm tắt

- Bọc model và tool từ bên ngoài. `agent.py` không đổi một dòng, mà lần gọi nào cũng thành span có parent.
- Dùng đúng tên trong spec: `invoke_agent`, `chat`, `execute_tool`, `gen_ai.usage.*`. Backend nào đọc được OpenTelemetry GenAI span cũng gom được dữ liệu của bạn.
- Đóng span trong `finally`, để agent crash vẫn còn trace.

**Thử ngay:** trace lượt B của Phần 2 (bỏ qua bước kiểm quyền). Đoán trước số span, tổng `in=` ở root và phần trăm thời gian của `chat`, rồi mới chạy `show_trace.py`.

## Tự kiểm tra

1. Vì sao span đầu tiên trong `trace.json` là span chat chứ không phải `invoke_agent`?
2. Một lượt chạy mất 6 s, cây trace cho thấy 5,7 s nằm trong các span `chat`. Muốn chạy nhanh hơn thì xem chỗ nào trước?
3. Vì sao `gen_ai.tool.call.arguments` và `gen_ai.tool.call.result` là opt-in?

<details><summary>Xem đáp án</summary>

1. Tracer ghi span lúc span kết thúc. Span agent mở đầu tiên nhưng đóng sau cùng, sau mọi span con.
2. Các lần gọi model: giảm số lượt, rút ngắn history, hoặc chọn model nhanh hơn. Mọi thứ còn lại chỉ tốn 0,3 s nên tool không phải nút thắt.
3. Hai attribute này có thể chứa dữ liệu người dùng như tên, chi tiết đơn hàng hay tài liệu. Kho trace thường lưu lâu hơn và có nhiều người xem hơn database của chính ứng dụng.

</details>

**Đọc thêm:** [trang span agent](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/registry/spans/gen_ai.invoke_agent.internal.md) trong spec liệt kê mọi attribute và mức bắt buộc của từng cái. Gửi các span này về collector qua OTLP sẽ là chủ đề của một bài khác. Cắt giảm token và thời gian mà cây trace chỉ ra là Phần 10.

*Bài tiếp theo — Phần 6: Prompt injection từ trang web.*
