---
title: "Tool Schemas the Model Can't Misuse"
description: 'Give each tool a JSON Schema, check every call against it before the tool runs, and send precise errors back so the model fixes its own arguments on the next turn. Pure Python validator, the Part 1 loop unchanged, real transcript output.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, tool-use, json-schema]
lang: en
translationKey: agent-patterns-02-tool-schemas-model
series: agent-patterns
part: 2
draft: true
---

In Part 1 the loop ran whatever arguments the model wrote. This part puts a gate in front of each tool: a JSON Schema, a 43-line validator, and error messages the model can act on. You need the `agent.py` and `mock_llm.py` files from Part 1.

## What you will build

The model's first `refund` call has two wrong arguments. The gate rejects it before any stock changes, names both problems, and the model gets it right on turn 2:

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

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Tool spec** | Name, description and `input_schema` you send to the model so it knows how to call a tool. |
| **JSON Schema** | A JSON description of valid data: types, required fields, allowed values, ranges. |
| **Validation error** | One line saying which field is wrong and why, such as `cups: expected integer`. |
| **Silent misuse** | A bad call that runs without crashing and leaves wrong data behind. |

## 1. Without a schema, bad arguments run silently

**Input.** The shop from Part 1 sold 82 cups. Now a customer returns some. Save `shop.py` with a `refund` tool and the spec the model will see:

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

**Code** (`step1.py`): one good call and two bad ones, straight to the function.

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

**Notice:** nothing crashed, so Part 1's `try/except` never fired. The shop now holds 84.5 cups, and the log has a refund on an order that does not exist. A crash at least shows up in the log. Silent misuse does not, and that is what a schema stops.

## 2. A validator that names every broken field

**Code.** Save `schema.py`. It covers the subset of JSON Schema that tool arguments need: `type`, `required`, `additionalProperties`, `enum`, `minimum`, `maximum` and `pattern`. Later parts import it unchanged.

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

**Input** (`step2.py`): four argument sets a model might write.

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

**Notice:** each line starts with the field name and says what was expected. The validator collects every error instead of stopping at the first, so one retry can fix them all. The last case shows a Python trap: without the `bool` check, `True` would pass as the integer 1.

## 3. Put the gate in front of the tool, keep the loop

The gate sits between the tool call and the tool body. The arrows show both paths from this run:

```mermaid
flowchart LR
  M["model<br/>tool call"] -->|"order_id: '1042'<br/>cups: '5'"| V{"validate()"}
  V -->|"2 errors"| E["tool message<br/>error: order_id ...; cups ..."]
  E -->|"turn 2"| M
  V -->|"0 errors<br/>ORD-1042, cups 5"| R["refund()<br/>stock 82 to 87"]
  R -->|"refunded 5 cups"| M
```

**Code** (`step3.py`). `checked()` raises `ValueError` on bad input, and Part 1's loop already turns exceptions into tool messages. So `run_agent` stays as it was. In a real API call, you would pass `REFUND_SPEC` as the tool definition. `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function. This fake model fixes only the fields that the error message names.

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

The same run as a sequence, with the payload on each arrow:

```mermaid
sequenceDiagram
  participant L as run_agent
  participant M as MockLLM
  participant G as checked(refund)
  L->>M: task: order 1042, 5 broken cups
  M-->>L: refund(order_id "1042", cups "5")
  L->>G: same args
  G-->>L: error: order_id pattern, cups type
  L->>M: transcript ends with the error
  M-->>L: refund(order_id "ORD-1042", cups 5)
  L->>G: same args
  G-->>L: refunded 5 cups, stock now 87
  L->>M: transcript ends with the result
  M-->>L: end_turn: "Done: 5 cups refunded"
```

**Notice:** stock goes from 82 to 87 once. The failed first call never reached `refund()`, so nothing needs undoing.

## Common mistake: an error message the model cannot act on

The gate below still blocks the bad call, but it only says `invalid arguments`. `mistake.py` reuses `policy` and `task` from `step3.py`:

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

**Fix:** put the field name, the expected value and the received value in the error, as `checked()` does. The mock is strict on purpose, but a real model faces the same problem: an error with no field name gives it nothing to change.

## Recap

- A tool spec tells the model how to call; a validator makes sure it did. Send the first, enforce the second.
- Validate before the tool body runs, so a bad call leaves no half-written state.
- Collect every error and name the field in each one. That turns a failed call into a one-turn fix.

**Try it:** in `step3.py`, set `FIRST_TRY["reason"]` to `"brokn"` and add `"reason": "broken"` to `FIXES`. Predict how many turns the run takes, then check.

## Check yourself

1. Why does `checked()` validate before calling `refund()`, instead of `refund()` checking its own inputs halfway through?
2. Your tool spec is already sent to the model. Why validate at all?
3. In the Try it variant, three fields are wrong. Why does the fix still take one retry?

<details><summary>See answers</summary>

1. `refund()` changes stock on its first line. Checking afterwards would mean undoing a write. A gate in front of the body keeps the tool simple and the state clean.
2. The schema guides the model but does not bind it. Models still send strings for numbers or invent fields, as step 2 shows. The validator is the only part you control.
3. `validate()` returns all errors in one list, so the model sees all three at once. Stopping at the first error would cost one turn per field.

</details>

**Read more:** the appendix on tool design in Anthropic's [guide to building agents](https://www.anthropic.com/engineering/building-effective-agents) recommends shaping tool arguments so mistakes are hard to make. The full vocabulary of `type`, `enum` and `pattern` is at [json-schema.org](https://json-schema.org/). Chaining several model calls with a check between each is Part 3.

*Next up — Part 3: Prompt Chaining with Quality Gates.*
