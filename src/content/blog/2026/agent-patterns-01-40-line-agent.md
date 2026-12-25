---
title: 'A 40-Line Agent: the Tool Loop'
description: 'Build the loop at the heart of every agent: the model asks for a tool, your code runs it, the result goes back, and the loop stops on end_turn or a turn limit. Pure Python with a mock LLM, no API key, real transcript output.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, tool-use, python]
lang: en
translationKey: agent-patterns-01-40-line-agent
series: agent-patterns
part: 1
draft: true
---

This series builds the main agent patterns in plain Python with a mock LLM. It covers the tool loop, routing, orchestrator-workers, evaluator loops, multi-agent handoff and long-running agents. Part 1 builds the loop all of them share. You need basic Python. No API key.

## What you will build

A 39-line `agent.py` that answers a word problem by calling a `calc` tool twice, then stops on its own:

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

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Tool** | A plain function the model may ask you to run, such as `calc`. |
| **Tool call** | The model's request: a tool name plus JSON arguments. It runs nothing by itself. |
| **Tool result** | What your code sends back after running the tool, as a new message. |
| **Stop reason** | Why the model stopped this turn: `tool_use` (wants a tool) or `end_turn` (done). |
| **Transcript** | The list of messages so far. The model sees only this list. |

## 1. The model: a stub that replays replies

**Input.** One task, used for the whole lesson: *"A shop sold 12 boxes of 7 cups plus 3 loose cups. 5 cups came back. How many cups were sold?"*

**Code.** `MockLLM` plays the model so you can run everything without a key. Swapping in a real client means changing one function, `complete()`. Save this as `mock_llm.py`. Later parts import it unchanged.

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

Try it in `step1.py`:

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

**Notice:** `stop_reason` comes from the shape of the reply. Any tool call means `tool_use`; plain text means `end_turn`. Real APIs report it the same way.

The other knobs are for later parts: `policy` lets the fake model react to the transcript, `latency` makes fan-out timing visible, and `calls` counts turns.

## 2. The tool: a calculator that never runs code

**Code.** Start `agent.py` with the tool. It parses the expression and allows only numbers and `+ - * /`.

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

**Input** (`step2.py`): two good expressions and one hostile one.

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

**Notice:** tool arguments are text written by a model, so treat them like user input. `eval()` here would have run the `os` call.

## 3. The loop: run tools until `end_turn`

The whole pattern fits in one picture. Each arrow carries the real payload from this run:

```mermaid
sequenceDiagram
  participant L as run_agent
  participant M as MockLLM
  participant T as calc
  L->>M: transcript (1 msg: the task)
  M-->>L: tool_use: calc("12*7+3")
  L->>T: "12*7+3"
  T-->>L: 87
  L->>M: transcript (3 msgs, ends with tool: 87)
  M-->>L: tool_use: calc("87-5")
  L->>T: "87-5"
  T-->>L: 82
  L->>M: transcript (5 msgs, ends with tool: 82)
  M-->>L: end_turn: "82 cups were sold."
```

**Code.** Append `run_agent()` to `agent.py`. That brings the file to 39 lines.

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

**Input** (`step3.py`): the same three scripted replies, now driven by the loop.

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

**Notice:** 3 model calls, 6 messages. Every tool result is a new message carrying its `tool_call_id`, so the model can match each answer to its request. The loop has no idea what "cups" are. It only checks the stop reason.

## Common mistake: running the tool but not sending the result back

This model gives its answer the moment a tool result shows up in the transcript. The buggy loop runs the tool and keeps the result in a local variable:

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

**Fix:** append the result to `messages`, as `run_agent()` does. With the same `policy`, the real loop finishes in 2 turns with `answer: 82 cups were sold.` Without `max_turns`, the buggy version would spin until your bill stopped it.

## Recap

- An agent is a loop: call the model, run the tools it asks for, append the results, repeat until `end_turn`.
- The model only sees the transcript. A result you do not append never happened.
- Treat tool arguments as untrusted input, and always cap the loop with `max_turns`.

**Try it:** predict the output of `step3.py` with `run_agent(llm, task, max_turns=2)`. Then run it and check what `answer` becomes.

## Check yourself

1. The model calls `calc("2/0")`. What does it see next, and why is that better than crashing?
2. `run_agent` returns `messages` next to the answer. What is that list for?

<details><summary>See answers</summary>

1. A tool message with `error: division by zero`. The `try/except` turns the crash into a result, so the model can read the error and try a different call.
2. The transcript is the agent's whole memory and the best debug log you have. Later parts grade it, save it to disk and hand it to other agents.

</details>

**Read more:** Anthropic's guide on [building agents](https://www.anthropic.com/engineering/building-effective-agents) uses the same definition: a model calling tools in a loop. Checking the shape of tool arguments before running them is Part 2.

*Next up — Part 2: Tool Schemas the Model Can't Misuse.*
