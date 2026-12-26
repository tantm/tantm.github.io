---
title: 'Where Your Tokens Go: a Context Budget'
description: 'Count the tokens in every part of an agent prompt with a stdlib estimate, print a budget table, and trim old chat turns before the window overflows. One Python file, real output at every step.'
date: 2026-12-25
category: AI
tags: [context-memory, context-window, tokens, ai-agents]
lang: en
translationKey: context-memory-01-where-tokens-go
series: context-memory
part: 1
draft: true
runnable: true
---

This series decides what belongs in an agent's context window and why, measured with real numbers. Part 1 answers the first question: where do the tokens go? You will print a budget table for every part of a prompt and trim history before it overflows. You need basic Python.

## What you will build

At turn 30 of a support chat, the prompt no longer fits. Your script drops the 7 oldest turns and keeps the answer's reserve intact:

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

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Token** | The unit a model reads and bills: a word, part of a word, or a symbol. |
| **Context window** | The maximum tokens per request, input and output together. |
| **Output reserve** | Tokens you keep free so the model has room to answer. |
| **Context budget** | A plan for how many tokens each part of the prompt may use. |
| **Tool result** | The text a tool returns (often JSON) that goes back into the prompt. |

## 1. Estimate tokens without a tokenizer

**Input.** Three strings an agent sees: an English question, the same question in Vietnamese, and a small JSON tool result.

**Code.** Save this as `context_budget.py`. It uses only the standard library.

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

**Notice:** every number here is an **approximation**, labelled with `~`. Real tokenizers usually cut Vietnamese and JSON into more pieces than this rule assumes. Keep about 20% headroom, and use your provider's token-counting endpoint when you need exact numbers.

## 2. Turn 3: print where the window goes

**Input.** A pretend model with an 8,000-token window. The prompt has five parts, and 1,000 tokens are reserved for the answer:

| Part | Content |
|---|---|
| system | Rules for a shop support agent |
| tools | JSON schemas of `get_order`, `list_orders`, `create_refund` |
| retrieved docs | 3 policy snippets: refunds, shipping, lost parcels |
| history | Past turns. Each turn: question → order-list JSON → short reply |
| user message | "My order 1042 hasn't arrived. Can I get a refund?" |

**Code.** Add this to `context_budget.py`:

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

**Notice:** after only 3 turns, history (800) already costs more than system, tools and docs together (770). The user's actual question is 13 tokens.

## 3. Turn 30: history eats the window

**Input.** The same chat, 27 turns later. Nothing else in the prompt changed.

**Code.** Add:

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

**Notice:** history alone is larger than the whole window. About 90% of it (7,260 of 8,013) is pretty-printed tool JSON that the agent already summarised in one line.

## 4. Fit the budget: keep the newest turns

The fixed parts stay. History gets whatever room is left, filled from the newest turn backwards.

```mermaid
flowchart LR
  A["Turn 30 prompt<br/>history ~8,013 tokens"] -- "room for history:<br/>8000 − 1000 − 783 = 6,217" --> B["Keep turns 30, 29, … 8<br/>~6,146 tokens"]
  A -- "drop turns 1..7" --> C["Dropped<br/>~1,867 tokens"]
  B --> D["free: 71 tokens<br/>answer reserve: 1,000"]
```

**Code.** Add:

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

**Notice:** the 1,000-token reserve is untouched, and 71 tokens are still free. Turns 1 to 7 are gone completely, including anything the user said there.

## Common mistake: forgetting the output reserve

A check that compares the prompt with the window size says "fits" right until the answer gets cut off.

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

**Fix:** subtract `OUTPUT_RESERVE` before you compare, as `report()` and `fit()` do. At turn 26 the model has 273 tokens to write a refund explanation, and the reply stops halfway.

## Recap

- Count every part of the prompt, including tools and history. Label estimates as estimates.
- In agent chats, history grows every turn, and tool results make up most of it.
- Reserve output tokens first, keep the fixed parts, and fill history from the newest turn.

**Try it:** change `json.dumps(orders, indent=2)` to `json.dumps(orders, separators=(",", ":"))`. Predict how many turns `fit(turns=30)` keeps, then run it.

## Check yourself

1. Why does the user message cost so little while history costs so much?
2. The window grows from 8,000 to 16,000 tokens. Does the trimming problem go away?
3. Your prompt is mostly Vietnamese text. Is the 4-chars-per-token estimate safe?

<details><summary>See answers</summary>

1. The user message is one short sentence. History keeps every past turn, and each turn carries about 240 tokens of tool JSON.
2. No, it only arrives later. Each turn adds about 267 tokens, so turn 54 overflows again. A bigger window delays the problem; a budget policy solves it.
3. No. Real tokenizers usually split Vietnamese into more tokens than English of the same length, so the rule undercounts. Keep more headroom, or count with the provider's tokenizer.

</details>

**What's new (2026):** guides now treat context as a finite attention budget, because recall gets worse as the window fills ([context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). For long-running agents, a 2026 pattern resets the context and passes a short handoff note instead of trimming forever ([long-running harnesses](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents)).

**Read more:** how recall drops as context grows is Part 2. Summarising old turns instead of dropping them is Part 3. Clearing stale tool results is Part 4.

*Next up — Part 2: Context Rot: Needle in a Haystack.*
