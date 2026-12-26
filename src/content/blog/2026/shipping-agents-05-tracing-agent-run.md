---
title: 'Tracing an Agent Run'
description: 'Wrap the Part 2 agent so every model call and tool call becomes a span named after the OpenTelemetry GenAI conventions, written to a JSON file with stdlib Python. A 30-line reader turns the file into a trace tree with durations and token totals.'
date: 2026-12-25
category: AI
tags: [shipping-agents, observability, tracing, opentelemetry]
lang: en
translationKey: shipping-agents-05-tracing-agent-run
series: shipping-agents
part: 5
draft: true
---

When an agent run is slow or crashes, a log line saying "done" or "error" is not enough. You need to see each model call and each tool call, how long it took and how many tokens it used. Here you record that as spans in a JSON file and print it as a tree. You need Part 2's files.

## What you will build

At the end, `show_trace.py` reads `trace.json` from bob's "Cancel my order 3." run and prints:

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

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Span** | One timed operation: a name, a start and end time, and attributes. |
| **Trace** | All spans of one run. They share one `trace_id`. |
| **Parent span** | The span that was open when this one started. `parent_span_id` builds the tree. |
| **GenAI semantic conventions** | OpenTelemetry's agreed span names and attribute keys for model, agent and tool calls. |
| **Opt-in attribute** | An attribute the spec says to record only when you turn it on, because it may hold user data. |

## 1. Write one span per model call and per tool call

**Input.** Run A from Part 2: bob asks to cancel order 3, the model calls `check_permission`, then `cancel_order`, then answers. The spec gives three span shapes:

| span | name pattern | kind | key attributes |
|---|---|---|---|
| agent run | `invoke_agent {gen_ai.agent.name}` | INTERNAL | `gen_ai.agent.name`, usage sums |
| model call | `chat {gen_ai.request.model}` | CLIENT | `gen_ai.provider.name`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens` |
| tool call | `execute_tool {gen_ai.tool.name}` | INTERNAL | `gen_ai.tool.name`, `gen_ai.tool.type` |

**Code.** Save the tracer as `tracer.py`. A stack holds the open spans, so the top of the stack becomes the parent. A fake clock moves forward when the mocks "work", which keeps durations the same on every run. With a real client, use `time.time_ns()` instead.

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

`agent.py` does not change. Save `traced.py`, which wraps the model and the tools from outside. MockLLM plays the model so you can run without a key; swapping in a real client changes one function. A real response also carries real token counts, so the 4-characters-per-token estimate goes away.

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

`step1.py` runs A and prints the first finished span:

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
  A["agent.py<br/>run_tool_agent, unchanged"] -- "3 model calls" --> L["TracedLLM"]
  A -- "2 tool calls" --> T["traced_tools"]
  L -- "3 chat spans" --> R["Tracer<br/>stack of open spans"]
  T -- "2 execute_tool spans" --> R
  R -- "+ 1 invoke_agent span" --> J["trace.json<br/>6 spans, 1 trace_id"]
  J --> S["show_trace.py"]
```

**Notice:** the first span written is a chat span, not the agent span. Spans are saved when they end, and the root ends last. Its `parent_span_id` points at the agent span that was still open.

## 2. Read the file back as a tree

**Input.** `trace.json` from step 1. The reader uses only this file, the way a tracing backend sees your run.

**Code.** Save as `show_trace.py`:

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

**Output** of `python3 show_trace.py trace.json`:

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
    T2 --> C3["chat · 370 ms<br/>in=35 out=8 · stop"]
  end
```

**Notice:** input tokens grow 12, 24, 35. Each turn resends the whole history, so a long run pays for its early turns again and again. The model takes 95% of the time; speeding up the tools would barely help.

## 3. A crashed run still leaves a trace

**Input.** A script that asks about order 9, which does not exist. `check_permission` raises `KeyError`.

**Code.** Save as `step3.py`:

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

**Output** of `python3 step3.py && python3 show_trace.py trace_bad.json`:

```text
agent crashed: KeyError 9
invoke_agent shop-support            339.0 ms  in=12   out=22  ERROR KeyError
  chat mock-model-1                  324.0 ms  in=12   out=22
  execute_tool check_permission       15.0 ms  ERROR KeyError
------------------------------------------------------------------
chat          calls=1  time= 324.0 ms  (96% of run)
execute_tool  calls=1  time=  15.0 ms  (4% of run)
```

**Notice:** the error sits on the tool span and on the agent span above it. The `finally` blocks in `Tracer.span` and `traced_run` are what got this file written after the crash.

**What's new (2026):** the GenAI conventions now live in their own [semantic-conventions-genai repo](https://github.com/open-telemetry/semantic-conventions-genai). Every span used here, `invoke_agent` included, is still marked Development, so names may change. Keep attribute keys in one module.

## Common mistake: summing tokens over every span

The spec defines `gen_ai.usage.input_tokens` on the agent span as the sum of its model calls. Add up all spans and you count each token twice. Save as `mistake.py`:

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

**Fix:** sum only `chat` spans, or read the total from the `invoke_agent` span. Never mix the two.

## Recap

- Wrap the model and the tools from outside. `agent.py` stayed the same, and each call became a span with a parent.
- Use the spec's names: `invoke_agent`, `chat`, `execute_tool`, `gen_ai.usage.*`. Any backend that reads OpenTelemetry GenAI spans can then group your data.
- End spans in `finally`, so a crash still leaves a trace.

**Try it:** trace run B from Part 2 (no permission check). Predict the span count, the root's `in=` total and the share of time spent in `chat` before you run `show_trace.py`.

## Check yourself

1. Why is the first span in `trace.json` a chat span and not `invoke_agent`?
2. A run takes 6 s and the tree shows 5.7 s in `chat` spans. Where would you look first to make it faster?
3. Why are `gen_ai.tool.call.arguments` and `gen_ai.tool.call.result` opt-in?

<details><summary>See answers</summary>

1. Spans are written when they end. The agent span opens first but closes last, after all its children.
2. The model calls: fewer turns, a shorter history, or a faster model. Everything else takes 0.3 s, so tools are not the bottleneck.
3. They can carry user data such as names, order details or documents. A trace store is often kept longer and seen by more people than the app's own database.

</details>

**Read more:** the spec's [agent span page](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/registry/spans/gen_ai.invoke_agent.internal.md) lists every attribute and its requirement level. Sending these spans to a collector over OTLP is a topic for another post. Cutting the token and time costs this tree shows is Part 10.

*Next up — Part 6: Prompt Injection from a Web Page.*
