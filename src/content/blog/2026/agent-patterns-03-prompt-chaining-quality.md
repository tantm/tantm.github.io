---
title: 'Prompt Chaining with Quality Gates'
description: 'Split one task into model calls (outline, then draft) and put a plain-code check after each one. A failed check sends the errors back for one retry, and a draft that fails twice never goes out. Pure Python with a mock LLM, real pass/fail output.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, prompt-chaining, guardrails]
lang: en
translationKey: agent-patterns-03-prompt-chaining-quality
series: agent-patterns
part: 3
draft: true
---

Some tasks are better as a fixed sequence of model calls than as an open loop. This part chains two calls, outline then draft, and puts a code check between them so a wrong fact stops early. You need `mock_llm.py` from Part 1 and the refund from Part 2.

## What you will build

A chain that writes the refund email for order ORD-1042. The gate rejects an outline that says 6 cups, accepts the retry, and only then lets the draft through:

```text
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
  gate outline: FAIL says 6 cups, facts say 5
  model said: '- Sorry about order ORD-1042\n- We refunded 5 broken cups\n- Thanks for your patience'
  gate outline: PASS
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience!'
  gate draft: PASS
sent: Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience! | model calls: 3
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Prompt chain** | A fixed list of model calls where each output becomes part of the next prompt. |
| **Gate** | Plain code between two steps that returns a list of errors. Empty list means pass. |
| **Facts** | The data you trust, such as the order record. Gates check against this, not against model text. |
| **Blocked** | The chain stopped because a step failed its gate after every retry. Nothing goes out. |

## 1. Without gates, step 1's mistake reaches the customer

**Input.** The facts from Part 2's refund: `ORD-1042`, 5 cups, broken. The model gets two prompts in a row. Save `chain.py`:

```python
"""chain.py: prompt chaining, one model call per step. Reused across the series."""
FACTS = {"order_id": "ORD-1042", "cups": 5, "reason": "broken"}

def outline_prompt(facts, prev):
    return f"Outline a refund email to the customer in exactly 3 bullets. Facts: {facts}"

def draft_prompt(facts, prev):
    return f"Write the email from this outline. Under 60 words.\n{prev}"

STEPS = [("outline", outline_prompt), ("draft", draft_prompt)]

def run_chain(llm, steps, facts):
    out = None
    for name, prompt in steps:
        print(f"step {name}")
        out = llm.complete([{"role": "user", "content": prompt(facts, out)}]).text
    return out
```

**Code.** `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function. The canned replies live in `replies.py` (`OUTLINE_BAD`, `OUTLINE_OK`, `DRAFT_BAD`, `DRAFT_OK`, `DRAFT_6`), one string each. `step1.py`:

```python
from mock_llm import MockLLM
from chain import run_chain, STEPS, FACTS
from replies import OUTLINE_BAD, DRAFT_6

llm = MockLLM(script=[OUTLINE_BAD, DRAFT_6])
email = run_chain(llm, STEPS, FACTS)
print("sent:", email)
```

**Output:**

```text
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 6 cups to your card. Thanks for your patience!'
sent: Hi, sorry about order ORD-1042. We refunded 6 cups to your card. Thanks for your patience!
```

**Notice:** the draft step did its job well. It followed the outline faithfully, and the outline was wrong. In a chain, each step trusts the one before it.

```mermaid
flowchart LR
  F["facts<br/>ORD-1042, 5 cups"] --> O["step 1: outline"]
  O -->|"'We refunded 6 cups'"| D["step 2: draft"]
  D -->|"'We refunded 6 cups<br/>to your card'"| S["sent to customer"]
```

## 2. Gates: small checks that return errors

**Code.** Save `gates.py`. Each gate returns a list of error strings, like `validate()` in Part 2. `check_facts` compares model text with `FACTS`. The other two add shape rules for their step.

```python
"""gates.py: plain-code checks between chain steps. Each returns a list of errors."""
import re

BANNED = ("free", "voucher", "discount")      # promises the shop never made

def check_facts(text, facts):
    errors = []
    if facts["order_id"] not in text:
        errors.append(f"order id {facts['order_id']} is missing")
    for n in re.findall(r"(\d+) (?:\w+ )?cups", text):
        if int(n) != facts["cups"]:
            errors.append(f"says {n} cups, facts say {facts['cups']}")
    return errors

def check_outline(text, facts):
    bullets = [line for line in text.splitlines() if line.startswith("- ")]
    errors = [] if len(bullets) == 3 else [f"expected 3 bullets, got {len(bullets)}"]
    return errors + check_facts(text, facts)

def check_draft(text, facts):
    errors = check_facts(text, facts)
    words = len(text.split())
    if words > 60:
        errors.append(f"{words} words, limit is 60")
    errors += [f"promises '{w}'" for w in BANNED if w in text.lower()]
    return errors

GATES = {"outline": check_outline, "draft": check_draft}
```

**Input** (`step2.py`): the five canned texts, each run through its gate.

```python
from chain import FACTS
from gates import check_outline, check_draft
from replies import OUTLINE_BAD, OUTLINE_OK, DRAFT_BAD, DRAFT_OK

for name, gate, text in [("OUTLINE_BAD", check_outline, OUTLINE_BAD),
                         ("OUTLINE_OK", check_outline, OUTLINE_OK),
                         ("DRAFT_BAD", check_draft, DRAFT_BAD),
                         ("DRAFT_OK", check_draft, DRAFT_OK),
                         ("one-line outline", check_outline, "ORD-1042: refund 5 cups")]:
    errors = gate(text, FACTS)
    print(f"{name:17}", "FAIL " + "; ".join(errors) if errors else "PASS")
```

**Output:**

```text
OUTLINE_BAD       FAIL says 6 cups, facts say 5
OUTLINE_OK        PASS
DRAFT_BAD         FAIL promises 'free'; promises 'voucher'
DRAFT_OK          PASS
one-line outline  FAIL expected 3 bullets, got 0
```

**Notice:** `DRAFT_BAD` has the right facts but promises a voucher nobody approved. Facts alone are not enough, so the draft gate also checks for promises. None of these checks needs a model, which keeps them cheap and repeatable.

## 3. Run the chain with a gate after every step

**Code.** Append `run_gated_chain()` to `chain.py`. On a failure it adds the model's text and a `Fix:` message with the errors, then calls again. If every try fails, it returns `None`.

```python
def run_gated_chain(llm, steps, facts, gates, max_retries=1):
    out = None
    for name, prompt in steps:
        print(f"step {name}")
        messages = [{"role": "user", "content": prompt(facts, out)}]
        for attempt in range(1 + max_retries):
            out = llm.complete(messages).text
            errors = gates[name](out, facts)
            if not errors:
                print(f"  gate {name}: PASS")
                break
            print(f"  gate {name}: FAIL {'; '.join(errors)}")
            messages += [{"role": "assistant", "content": out},
                         {"role": "user", "content": "Fix: " + "; ".join(errors)}]
        else:
            print(f"  BLOCKED at {name} after {attempt + 1} tries")
            return None
    return out
```

**Input** (`step3.py`): run A starts with the wrong outline. Run B keeps sending the voucher draft. The scripted mock ignores the `Fix:` line; a real model would read it.

```python
from mock_llm import MockLLM
from chain import run_gated_chain, STEPS, FACTS
from gates import GATES
from replies import OUTLINE_BAD, OUTLINE_OK, DRAFT_BAD, DRAFT_OK

print("== run A: the gate catches 6 cups, the retry fixes it")
llm = MockLLM(script=[OUTLINE_BAD, OUTLINE_OK, DRAFT_OK])
print("sent:", run_gated_chain(llm, STEPS, FACTS, GATES), "| model calls:", llm.calls)

print("== run B: the draft keeps promising a voucher")
llm = MockLLM(script=[OUTLINE_OK, DRAFT_BAD, DRAFT_BAD])
print("sent:", run_gated_chain(llm, STEPS, FACTS, GATES), "| model calls:", llm.calls)
```

**Output:**

```text
== run A: the gate catches 6 cups, the retry fixes it
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
  gate outline: FAIL says 6 cups, facts say 5
  model said: '- Sorry about order ORD-1042\n- We refunded 5 broken cups\n- Thanks for your patience'
  gate outline: PASS
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience!'
  gate draft: PASS
sent: Hi, sorry about order ORD-1042. We refunded 5 broken cups to your card. Thanks for your patience! | model calls: 3
== run B: the draft keeps promising a voucher
step outline
  model said: '- Sorry about order ORD-1042\n- We refunded 5 broken cups\n- Thanks for your patience'
  gate outline: PASS
step draft
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups. Here is a free voucher for next time. Thanks for your patience!'
  gate draft: FAIL promises 'free'; promises 'voucher'
  model said: 'Hi, sorry about order ORD-1042. We refunded 5 broken cups. Here is a free voucher for next time. Thanks for your patience!'
  gate draft: FAIL promises 'free'; promises 'voucher'
  BLOCKED at draft after 2 tries
sent: None | model calls: 3
```

Both runs in one picture, with the real payload on each arrow:

```mermaid
flowchart LR
  O["step 1: outline"] -->|"'6 cups'"| G1{"gate outline"}
  G1 -->|"FAIL: says 6, facts say 5"| O
  G1 -->|"PASS: '5 broken cups'"| D["step 2: draft"]
  D --> G2{"gate draft"}
  G2 -->|"run A, PASS"| S["sent"]
  G2 -->|"run B, FAIL: promises 'voucher'"| D
  G2 -->|"run B, 2nd FAIL"| B["BLOCKED<br/>sent: None"]
```

**Notice:** run A caught the wrong number before any draft was written, so the fix cost one cheap outline call. Run B used its retry and stopped. `sent: None` is the gate doing its job.

## Common mistake: checking a step against the step before it

Comparing the draft with the outline feels natural, since the draft is supposed to follow it. `mistake.py`:

```python
import re
from mock_llm import MockLLM
from chain import outline_prompt, draft_prompt, FACTS
from gates import check_draft
from replies import OUTLINE_BAD, DRAFT_6

def check_draft_vs_outline(draft, outline):   # BUG: checks the last step, not the facts
    return [f"{n} from outline is missing" for n in re.findall(r"\b\d+\b", outline)
            if n not in draft]

llm = MockLLM(script=[OUTLINE_BAD, DRAFT_6])
outline = llm.complete([{"role": "user", "content": outline_prompt(FACTS, None)}]).text
draft = llm.complete([{"role": "user", "content": draft_prompt(FACTS, outline)}]).text
print("gate vs outline:", check_draft_vs_outline(draft, outline) or "PASS")
print("gate vs facts:  ", check_draft(draft, FACTS) or "PASS")
```

**Output:**

```text
  model said: '- Sorry about order ORD-1042\n- We refunded 6 cups\n- Thanks for your patience'
  model said: 'Hi, sorry about order ORD-1042. We refunded 6 cups to your card. Thanks for your patience!'
gate vs outline: PASS
gate vs facts:   ['says 6 cups, facts say 5']
```

**Fix:** give every gate the facts, as `check_facts` does. A gate that only compares model text with model text passes a mistake on, as long as both steps repeat it.

## Recap

- A prompt chain is a fixed list of steps. Use it when you know the steps in advance; use the Part 1 loop when the model must choose.
- Put a code gate after each step. Catching an error at the outline costs one short call. Catching it after the draft costs the whole draft.
- Gates check against trusted facts, return every error, and stop the chain when retries run out.

**Try it:** in run B, pass `max_retries=2` and add `DRAFT_OK` as a fourth scripted reply. Predict `sent` and `model calls`, then run it.

## Check yourself

1. Why does the outline gate run before the draft step instead of checking only the final email?
2. `check_draft` already calls `check_facts`. Why keep `check_outline` at all?
3. What should your code do with `sent: None`?

<details><summary>See answers</summary>

1. An error caught at the outline costs one short retry. The same error found in the final email means the draft call was wasted, and you still have to find which step broke.
2. It stops a bad outline before the draft call is spent. It also checks the outline's own shape (3 bullets), which the draft gate cannot see.
3. Treat it as a failed job: log the errors, then queue it for a person or a different path. Do not send a fallback text that skipped the gate.

</details>

**Read more:** prompt chaining with a programmatic check between steps is the first workflow in Anthropic's [guide to building agents](https://www.anthropic.com/engineering/building-effective-agents). Sending each request down a different chain is Part 4.

*Next up — Part 4: Routing: Send Each Request to the Right Handler.*
