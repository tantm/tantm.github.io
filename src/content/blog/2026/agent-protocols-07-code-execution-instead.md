---
title: 'Code Execution Instead of Tool Calls'
description: 'Answer one multi-step question against the Part 6 shop server twice: as direct tool calls, where every result passes through the context, and as one model-written script that calls the MCP tools as Python functions. Python stdlib only, token table printed.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, code-execution, context-engineering]
lang: en
translationKey: agent-protocols-07-code-execution-instead
series: agent-protocols
part: 7
draft: true
---

A question that needs ten tool calls makes the model read ten tool results, and it rereads all of them on every later turn. If the model writes one script that calls the tools itself, only the final answer comes back. You will measure both on the shop server. You need `server.py` and `client.py` from Part 6.

## What you will build

One agent loop answers "what do the orders not delivered yet add up to?" both ways, for a growing shop. Tokens use the series' rule of 4 characters per token:

```text
| orders | direct tool calls | code execution | saved |
|---|---|---|---|
| 3 | 1334 tok, 5 turns | 303 tok, 2 turns | 77.3% |
| 23 | 17576 tok, 25 turns | 303 tok, 2 turns | 98.3% |
| 103 | 259497 tok, 105 turns | 303 tok, 2 turns | 99.9% |
```

**New since late 2025:** the engineering post [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp) says "Every intermediate result must pass through the model" with direct tool calls. Its fix is "to present MCP servers as code APIs rather than direct tool calls". In its example, that cut token usage "from 150,000 tokens to 2,000 tokens".

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Direct tool call** | The model emits one `tools/call`, the client runs it and appends the result to the context. |
| **Context** | Everything the model reads on a turn: prefix, question, and every earlier call and result. |
| **Code API** | The `tools/list` result rendered as function signatures the model can call from code. |
| **Sandbox** | An isolated place that runs the model's code with limits on files, network, time and memory. |
| **Token estimate** | `len(text) // 4`, the rough rule from Part 6. Real tokenizers differ, the trend does not. |

## 1. Direct tool calls: every result enters the context

**Input.** The three orders from Part 2. Only A-1003 is delivered, so the answer is 42.5 + 18.0 = 60.5.

```mermaid
sequenceDiagram
  participant M as model
  participant C as client.py
  participant S as server.py
  M->>C: list_orders
  C->>S: tools/call list_orders
  S-->>C: order_ids [A-1001, A-1002, A-1003]
  C-->>M: appended to context, 214 tok
  M->>C: get_order A-1001
  S-->>C: shipped, 42.5
  C-->>M: appended, 252 tok
  Note over M,S: A-1002 and A-1003 the same way
  M->>C: answer "Not delivered yet: 60.5", turn 5 reads 328 tok
```

**Code.** In `server.py`, bump `SERVER_INFO` to `"0.7.0"`, then add a `list_orders` tool above `tools_call()` and route it in its first two lines. `EXTRA_ORDERS` adds delivered filler orders for Step 4, so the answer stays 60.5:

```python
EXTRA = int(os.environ.get("EXTRA_ORDERS", "0"))  # filler rows for scale tests
for i in range(EXTRA):
    ORDERS[f"A-{2001 + i}"] = {"customer": f"Guest {i + 1}", "total": 10.0,
                              "status": "delivered"}
TOOLS.append({"name": "list_orders",
              "description": "List the id of every order",
              "inputSchema": {"type": "object", "properties": {}}})

def list_orders(params):
    data = {"order_ids": list(ORDERS)}
    return text(json.dumps(data), structuredContent=data, isError=False)

def tools_call(params):
    if params.get("name") == "list_orders":
        return list_orders(params)
```

Create `mock_llm.py`. `MockLLM` plays the model so you can run this without a key; swapping in a real client only changes `reply()`:

```python
class MockLLM:                            # plays the model, no API key needed
    def __init__(self, replies):
        self.replies = list(replies)      # scripted replies, in order

    def reply(self, prompt):              # a real client sends prompt here
        return self.replies.pop(0)
```

In `client.py`, add `from mock_llm import MockLLM` under the imports and set the client version to `"0.7.0"`. Keep everything down to `fingerprint()`, and replace the lines from `class MockPromptCache` down with:

```python
def tokens(text):                         # rough: 4 characters per token
    return len(text) // 4

def run(question, llm, prefix):
    context, used = [prefix, "user: " + question], 0
    for turn in range(1, 1000):
        prompt = "\n".join(context)      # the whole history, every turn
        said = llm.reply(prompt)
        used += tokens(prompt) + tokens(said)
        print(f"turn {turn}  input {tokens(prompt):>5} tok  model said: {said[:60]}")
        msg = json.loads(said)
        if "answer" in msg:
            return msg["answer"], turn, used
        r = call("tools/call", quiet=True, name=msg["tool"],
                 arguments=msg["arguments"])["result"]
        context += ["model: " + said, "tool: " + r["content"][0]["text"]]

QUESTION = "What do the orders that are not delivered yet add up to?"
start()
tools = ListCache().get("tools/list")["tools"]
llm = MockLLM([
    '{"tool": "list_orders", "arguments": {}}',
    '{"tool": "get_order", "arguments": {"order_id": "A-1001"}}',
    '{"tool": "get_order", "arguments": {"order_id": "A-1002"}}',
    '{"tool": "get_order", "arguments": {"order_id": "A-1003"}}',
    '{"answer": "Not delivered yet: 60.5"}'])
answer, turns, used = run(QUESTION, llm, prompt_prefix(tools))
print(f"answer: {answer} | {turns} turns, {used} tokens")
stop()
```

**Output:**

```text
turn 1  input   189 tok  model said: {"tool": "list_orders", "arguments": {}}
turn 2  input   214 tok  model said: {"tool": "get_order", "arguments": {"order_id": "A-1001"}}
turn 3  input   252 tok  model said: {"tool": "get_order", "arguments": {"order_id": "A-1002"}}
turn 4  input   290 tok  model said: {"tool": "get_order", "arguments": {"order_id": "A-1003"}}
turn 5  input   328 tok  model said: {"answer": "Not delivered yet: 60.5"}
answer: Not delivered yet: 60.5 | 5 turns, 1334 tokens
```

**Notice:** input grows by about 38 tokens per order, and turn 5 pays for all of them again. The model needed one number, yet it read every order in full.

## 2. Turn tools/list into Python functions

**Code.** Add two helpers above `QUESTION`. `as_function()` wraps one tool in a `tools/call`; `api_doc()` is what the model reads instead of the JSON schemas:

```python
def as_function(tool):                    # one MCP tool -> one Python function
    def fn(**arguments):
        r = call("tools/call", quiet=True, name=tool["name"],
                 arguments=arguments)["result"]
        if r.get("isError"):
            raise RuntimeError(r["content"][0]["text"])
        return r["structuredContent"]
    return fn

def api_doc(tools):                       # what the model reads instead of schemas
    lines = [f"def {t['name']}({', '.join(t['inputSchema']['properties'])}) -> dict:"
             f"  # {t['description']}" for t in tools]
    return "\n".join(lines)
```

Replace the lines from `QUESTION = ...` down with:

```python
start()
tools = ListCache().get("tools/list")["tools"]
print(api_doc(tools))
get_order = as_function(next(t for t in tools if t["name"] == "get_order"))
print("get_order(order_id='A-1002') ->", get_order(order_id="A-1002"))
print(f"schemas {tokens(prompt_prefix(tools))} tok, api doc {tokens(api_doc(tools))} tok")
stop()
```

**Output:**

```text
def cancel_order(order_id) -> dict:  # Cancel an order that has not shipped yet
def export_orders() -> dict:  # Export every order to a report (slow)
def get_order(order_id) -> dict:  # Get the status and total of one order
def list_orders() -> dict:  # List the id of every order
get_order(order_id='A-1002') -> {'order_id': 'A-1002', 'customer': 'Minh', 'total': 18.0, 'status': 'packing'}
schemas 174 tok, api doc 70 tok
```

**Notice:** on the wire it is still a plain `tools/call`. Only what the model reads changed: 70 tokens of signatures against 174 of schemas.

## 3. Run the model's script, return only the answer

```mermaid
flowchart LR
  M["model"] -->|"one script, 3 lines"| X["sandbox: run_code"]
  X -->|"list_orders()"| S["server.py"]
  S -->|"3 ids"| X
  X -->|"get_order() x3"| S
  S -->|"3 orders, stay in the sandbox"| X
  X -->|"result 60.5, 4 chars"| M
```

**Code.** In `run()`, insert this branch above the `r = call(...)` line:

```python
        if "code" in msg:                 # NEW: one script instead of N calls
            out = run_code(msg["code"])
            print(f"        sandbox returned {len(out)} chars: {out[:40]}")
            context += ["model: " + said, "sandbox: " + out]
            continue
```

Replace the Step 2 lines from `start()` down with:

```python
def run_code(code):                       # exec() is NOT a sandbox, see below
    printed = []
    env = {"__builtins__": {"sum": sum, "len": len, "round": round,
                            "print": lambda *a: printed.append(" ".join(map(str, a)))}}
    env.update({t["name"]: as_function(t) for t in tools})
    exec(code, env)
    return "\n".join(printed + [str(env.get("result"))])  # only this goes back

SCRIPT = """ids = list_orders()["order_ids"]
orders = [get_order(order_id=i) for i in ids]
result = sum(o["total"] for o in orders if o["status"] != "delivered")"""
CODE_SYSTEM = "Call these functions from Python. Put the final value in `result`."

def direct_replies(ids):                  # what a tool-calling model emits
    return ([json.dumps({"tool": "list_orders", "arguments": {}})] +
            [json.dumps({"tool": "get_order", "arguments": {"order_id": i}})
             for i in ids] +
            [json.dumps({"answer": "Not delivered yet: 60.5"})])

def code_replies():                       # what a code-writing model emits
    return [json.dumps({"code": SCRIPT}),
            json.dumps({"answer": "Not delivered yet: 60.5"})]

def compare(extra):
    global tools
    os.environ["EXTRA_ORDERS"] = str(extra)
    start()
    tools = ListCache().get("tools/list")["tools"]
    ids = as_function(next(t for t in tools if t["name"] == "list_orders"))()["order_ids"]
    print(f"--- direct tool calls, {len(ids)} orders")
    d = run(QUESTION, MockLLM(direct_replies(ids)), prompt_prefix(tools))
    print(f"--- code execution, {len(ids)} orders")
    c = run(QUESTION, MockLLM(code_replies()), api_doc(tools) + "\n" + CODE_SYSTEM)
    stop()
    return len(ids), d, c

QUESTION = "What do the orders that are not delivered yet add up to?"
n, d, c = compare(0)
print(f"\n| mode | turns | tokens | answer |\n|---|---|---|---|")
print(f"| direct tool calls | {d[1]} | {d[2]} | {d[0]} |")
print(f"| code execution | {c[1]} | {c[2]} | {c[0]} |")
```

**Output:**

```text
--- direct tool calls, 3 orders
…
turn 5  input   328 tok  model said: {"answer": "Not delivered yet: 60.5"}
--- code execution, 3 orders
turn 1  input   102 tok  model said: {"code": "ids = list_orders()[\"order_ids\"]\norders = [get_
        sandbox returned 4 chars: 60.5
turn 2  input   150 tok  model said: {"answer": "Not delivered yet: 60.5"}

| mode | turns | tokens | answer |
|---|---|---|---|
| direct tool calls | 5 | 1334 | Not delivered yet: 60.5 |
| code execution | 2 | 303 | Not delivered yet: 60.5 |
```

**Notice:** the script still made four `tools/call` requests, but the three orders stayed inside `run_code()`. Only `60.5` came back. At three orders, part of the gap is just the shorter API doc.

**Run it in a real sandbox.** `exec()` with trimmed builtins is a demo, not isolation. The engineering post puts it plainly: "Running agent-generated code requires a secure execution environment". Use a container or VM with no network and with time and memory limits.

## 4. Grow the shop and watch the gap

**Code.** Add `contextlib, io` to the imports and replace the lines from `n, d, c = compare(0)` down with:

```python
print("| orders | direct tool calls | code execution | saved |")
print("|---|---|---|---|")
for extra in (0, 20, 100):
    with contextlib.redirect_stdout(io.StringIO()):   # hide the per-turn lines
        n, d, c = compare(extra)
    print(f"| {n} | {d[2]} tok, {d[1]} turns | {c[2]} tok, {c[1]} turns "
          f"| {100 * (d[2] - c[2]) / d[2]:.1f}% |")
```

**Output:** the table at the top of this post.

**Notice:** direct cost grows faster than the order count, because every turn rereads all earlier results. Code execution stays at 303 tokens, since the script is the same length for 3 orders or 103.

## Common mistake: a debug print in the script

The model adds `for o in orders: print(o)` to the script while checking its work. Run the code mode alone with 23 orders:

```text
turn 1  input   102 tok  model said: {"code": "ids = list_orders()[\"order_ids\"]\norders = [get_
        sandbox returned 1932 chars: {'order_id': 'A-1001', 'customer': 'Linh
turn 2  input   650 tok  model said: {"answer": "Not delivered yet: 60.5"}
code execution, 23 orders: 2 turns, 821 tokens
```

Whatever the script prints goes back into the context. **Fix:** tell the model to return only `result`, and cap how many characters `run_code()` may hand back.

## Recap

- With direct tool calls, every result enters the context and stays there for every later turn.
- Render `tools/list` as functions, let the model write one script, and return only the final value.
- Model-written code needs a real sandbox, and anything it prints costs context again.

**Try it:** set the loop to `for extra in (500,):`. Predict the code execution token count for 503 orders before you run it.

## Check yourself

1. Why does turn 5 in Step 1 cost more than turn 1, though the model only wrote a short answer?
2. A model emits all three `get_order` calls in one turn. Does that remove the cost Step 4 measures?
3. Which tool in `api_doc()` would break `as_function()` as written, and why?

<details><summary>See answers</summary>

1. Its input holds the prefix plus every earlier call and result, 328 tokens against 189.
2. Partly. It saves turns, so the history is reread fewer times, but all three results still enter the context.
3. `export_orders`. It returns a Part 5 task handle with no `structuredContent`, so the script would need to poll `tasks/get`.

</details>

**Read more:** this post skips how the model finds the right tools among hundreds. The same engineering post suggests generating a file tree of tools that the model reads on demand. Keeping state and saving reusable scripts between runs are left out too.

*Next up — Part 8: MCP Apps: Tools that Return UI.*
