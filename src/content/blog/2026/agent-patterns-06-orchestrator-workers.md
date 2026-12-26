---
title: 'Orchestrator–Workers'
description: 'One model reads each customer email and writes a plan whose subtasks depend on that email. Workers run the subtasks in parallel and one call merges the results. Compared with a fixed chain: the same 16 calls, half the wall time, and no missed refund. Pure Python with a mock LLM, real output.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, orchestrator-workers, planning]
lang: en
translationKey: agent-patterns-06-orchestrator-workers
series: agent-patterns
part: 6
draft: true
---

Part 5 sent the same question to three voters. Here each email needs different work, and nobody knows how much until the email is read. So one model, the orchestrator, writes the plan first. Workers run the plan in parallel, and the orchestrator merges their results into one reply. You need `mock_llm.py` and `fanout.py` from Parts 1–5.

## What you will build

Four customer emails, handled two ways. A fixed chain runs the same 3 steps for every email. The orchestrator plans 1 to 3 subtasks per email:

```text
email  needed | chain: done calls  wall | orch: done calls  wall
E1          1 |           1     4  1.0s |          1     3  0.5s
E2          2 |           2     4  1.0s |          2     4  0.5s
E3          3 |           3     4  1.0s |          3     5  0.5s
E4          2 |           1     4  1.0s |          2     4  0.5s
total         |                16  4.0s |               16  2.0s
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Orchestrator** | The model that reads the input, writes the plan, and later merges the results. |
| **Subtask** | One job in the plan: a worker name and a target, such as `refund ORD-1050`. |
| **Worker** | A model call that does one subtask and sees nothing else. |
| **Fixed chain** | Steps written in code before any input arrives, as in Part 3. Every input gets the same steps. |

## 1. The orchestrator writes a different plan for each email

**Input.** Save `shop_data.py`: four emails plus the order facts. Workers trust these facts over the email text, the same rule as Part 3's gates.

```python
"""shop_data.py: four customer emails and the order facts workers trust."""
EMAILS = {
    "E1": "Two cups in ORD-1048 arrived cracked. I want my money back.",
    "E2": "ORD-1049 has not arrived yet. Also, can the cups go in the microwave?",
    "E3": "ORD-1050 came with 1 cracked cup, ORD-1051 is still not here, "
          "and is the glaze dishwasher safe?",
    "E4": "Both ORD-1052 and ORD-1053 arrived broken. Refund please.",
}
ORDERS = {
    "ORD-1048": {"broken": 2, "status": "delivered"},
    "ORD-1049": {"broken": 0, "status": "in transit, arrives Dec 29"},
    "ORD-1050": {"broken": 1, "status": "delivered"},
    "ORD-1051": {"broken": 0, "status": "lost, reshipped today"},
    "ORD-1052": {"broken": 2, "status": "delivered"},
    "ORD-1053": {"broken": 2, "status": "delivered"},
    "ORD-1054": {"broken": 3, "status": "delivered"},
}
FAQ = {"microwave": "yes, microwave safe", "dishwasher": "top rack only"}
LEDGER = []          # every refund a worker issues lands here
```

**Code.** `MockLLM` plays every model so you can run this without a key; swapping in a real client changes one function. Its replies come from `orchestrator_model.py`, the way Part 4's router read `router_model.py`. The fake planner makes one subtask per order and issue it finds in each clause:

```python
"""orchestrator_model.py: the fake planner, workers and merger that MockLLM replays."""
import json, re
from shop_data import FAQ, ORDERS

KEYWORDS = {"refund": ["cracked", "broken", "money back", "refund"],
            "shipping": ["not arrived", "not here", "where"],
            "product": list(FAQ)}

def plan_policy(messages):
    """Fake planner: one subtask per (order, issue) it finds in each clause."""
    email = messages[-1]["content"].split("Email:", 1)[1]
    plan = []
    for clause in re.split(r"[.,?]\s+", email):
        for worker, kws in KEYWORDS.items():
            hits = [k for k in kws if k in clause.lower()]
            targets = hits if worker == "product" else re.findall(r"ORD-\d{4}", clause)
            for t in targets if hits else []:
                plan.append({"id": f"s{len(plan) + 1}", "worker": worker, "target": t})
    return json.dumps(plan)

def worker_policy(messages):
    """Fake worker: reads its one subtask and the facts, answers in one line."""
    sub = json.loads(messages[-1]["content"].split("Subtask:", 1)[1])
    t = sub["target"]
    if sub["worker"] == "refund":
        return json.dumps({"refund": t, "cups": ORDERS[t]["broken"]})
    if sub["worker"] == "shipping":
        return f"{t} is {ORDERS[t]['status']}."
    return f"{t.capitalize()}: {FAQ[t]}."

def orchestrator_policy(messages):
    """The same fake model plans first and merges last."""
    text = messages[-1]["content"]
    if "Results:" not in text:
        return plan_policy(messages)
    results = json.loads(text.split("Results:", 1)[1])
    return "Hi! " + " ".join(results[k] for k in sorted(results)) + " Thanks for your patience."
```

Start `orchestrator.py` with the planning call. The prompt asks for a JSON list, and `plan()` parses it:

```python
"""orchestrator.py: one model plans subtasks, workers run them in parallel, one call merges."""
import json
from fanout import ask_all
from mock_llm import MockLLM
from orchestrator_model import KEYWORDS, worker_policy
from shop_data import LEDGER

def plan(llm, email):
    reply = llm.complete([{"role": "user", "content":
        "Split this email into subtasks. Reply with a JSON list of "
        '{"id", "worker": "refund|shipping|product", "target"}.\nEmail:' + email}])
    return json.loads(reply.text)
```

`step1.py` asks for a plan for each email:

```python
from mock_llm import MockLLM
from orchestrator import plan
from orchestrator_model import orchestrator_policy
from shop_data import EMAILS

planner = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=False)
for eid, email in EMAILS.items():
    subtasks = plan(planner, email)
    print(f"{eid} -> {len(subtasks)} subtask(s)")
    for s in subtasks:
        print(f"   {s['id']} {s['worker']:9}{s['target']}")
```

**Output:**

```text
E1 -> 1 subtask(s)
   s1 refund   ORD-1048
E2 -> 2 subtask(s)
   s1 shipping ORD-1049
   s2 product  microwave
E3 -> 3 subtask(s)
   s1 refund   ORD-1050
   s2 shipping ORD-1051
   s3 product  dishwasher
E4 -> 2 subtask(s)
   s1 refund   ORD-1052
   s2 refund   ORD-1053
```

**Notice:** no line of code fixes the number of subtasks. E1 gets one, E3 gets three, and E4 gets two refunds because it names two orders. That count is the decision a fixed chain cannot make.

## 2. Workers run in parallel, one call merges

**Code.** Finish `orchestrator.py`. Each worker gets one subtask and nothing else. `finish()` is plain code that records the refund in `LEDGER`, so a model never writes money moves itself. `orchestrate()` reuses Part 5's `ask_all()`, keyed by subtask id instead of voter name.

```python
WORKERS = {name: MockLLM(policy=worker_policy, latency=0.3, name=name, verbose=False)
           for name in KEYWORDS}

def finish(worker, reply):
    """Plain code applies side effects. Only the refund worker has one."""
    if worker != "refund":
        return reply
    r = json.loads(reply)
    LEDGER.append((r["refund"], r["cups"]))
    return f"Refunded {r['cups']} cup(s) on {r['refund']}."

def run_subtask(sub):
    reply = WORKERS[sub["worker"]].complete([{"role": "user", "content":
        "Do only this subtask. Subtask:" + json.dumps(sub)}])
    return finish(sub["worker"], reply.text)

def merge(llm, results):
    return llm.complete([{"role": "user", "content":
        "Write one reply that covers every result. Results:" + json.dumps(results)}]).text

def orchestrate(planner, email):
    subtasks = plan(planner, email)
    results = ask_all({s["id"]: s for s in subtasks}, run_subtask)   # Part 5's fan-out
    return subtasks, results, merge(planner, results)
```

**Input** (`step2.py`): E3, the email with three issues. The orchestrator is verbose, so you see both of its replies.

```python
import time
from mock_llm import MockLLM
from orchestrator import WORKERS, orchestrate
from orchestrator_model import orchestrator_policy
from shop_data import EMAILS, LEDGER

planner = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=True)
t0 = time.perf_counter()
subtasks, results, reply = orchestrate(planner, EMAILS["E3"])
for sid, r in sorted(results.items()):
    print(f"worker {sid}: {r}")
print(f"ledger: {LEDGER}")
calls = planner.calls + sum(w.calls for w in WORKERS.values())
print(f"calls: {calls} | wall: {time.perf_counter() - t0:.1f}s")
```

**Output:**

```text
  orchestrator said: '[{"id": "s1", "worker": "refund", "target": "ORD-1050"}, {"id": "s2", "worker": "shipping", "target": "ORD-1051"}, {"id": "s3", "worker": "product", "target": "dishwasher"}]'
  orchestrator said: 'Hi! Refunded 1 cup(s) on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.'
worker s1: Refunded 1 cup(s) on ORD-1050.
worker s2: ORD-1051 is lost, reshipped today.
worker s3: Dishwasher: top rack only.
ledger: [('ORD-1050', 1)]
calls: 5 | wall: 0.5s
```

```mermaid
flowchart LR
  E["E3: 'ORD-1050 came with 1 cracked cup,<br/>ORD-1051 is still not here,<br/>dishwasher safe?'"] --> P["orchestrator: plan<br/>0.1 s"]
  P -->|"s1 refund ORD-1050"| W1["refund worker<br/>0.3 s"]
  P -->|"s2 shipping ORD-1051"| W2["shipping worker<br/>0.3 s"]
  P -->|"s3 product dishwasher"| W3["product worker<br/>0.3 s"]
  W1 -->|"Refunded 1 cup(s)"| M["orchestrator: merge<br/>0.1 s"]
  W2 -->|"lost, reshipped today"| M
  W3 -->|"top rack only"| M
  M -->|"one reply, 5 calls, 0.5 s"| R["customer"]
```

**Notice:** 5 calls, 0.5 s. That is plan 0.1 s, the slowest worker 0.3 s, and merge 0.1 s. Adding a fourth subtask adds a call, but not wall time.

## 3. Compare with a fixed chain

**Code.** Save `chain_fixed.py`. It always runs refund, shipping, then product, one after another. Each step reads the whole email and handles the first issue of its kind.

```python
"""chain_fixed.py: the Part 3 way. The same 3 steps for every email, one after another."""
import json
from mock_llm import MockLLM
from orchestrator import finish, merge
from orchestrator_model import plan_policy, worker_policy

STEPS = ["refund", "shipping", "product"]

def step_policy(worker):
    """Fake fixed step: reads the whole email, handles the first issue of its kind."""
    def policy(messages):
        mine = [s for s in json.loads(plan_policy(messages)) if s["worker"] == worker]
        if not mine:
            return "nothing to do"
        return worker_policy([{"content": "Subtask:" + json.dumps(mine[0])}])
    return policy

STEP_LLMS = {w: MockLLM(policy=step_policy(w), latency=0.3, name=w, verbose=False)
             for w in STEPS}

def run_fixed_chain(merger, email):
    results = {}
    for i, w in enumerate(STEPS, 1):                  # always 3 steps, in this order
        out = STEP_LLMS[w].complete([{"role": "user", "content":
            f"Handle the {w} part of this email. Email:" + email}]).text
        if out != "nothing to do":
            results[f"s{i}"] = finish(w, out)
    return results, merge(merger, results)
```

**Input** (`step3.py`): all four emails through both designs. `needed` is the number of issues a person counted by hand.

```python
import time
from chain_fixed import STEP_LLMS, run_fixed_chain
from mock_llm import MockLLM
from orchestrator import WORKERS, orchestrate
from orchestrator_model import orchestrator_policy
from shop_data import EMAILS

NEEDED = {"E1": 1, "E2": 2, "E3": 3, "E4": 2}         # issues a person counted by hand

def measure(fn, llms, email):
    before = sum(m.calls for m in llms)
    t0 = time.perf_counter()
    results = fn(email)
    return len(results), sum(m.calls for m in llms) - before, time.perf_counter() - t0

boss = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=False)
chain_llms = [boss, *STEP_LLMS.values()]
orch_llms = [boss, *WORKERS.values()]

print(f"{'email':6}{'needed':>7} | {'chain: done':>11}{'calls':>6}{'wall':>6}"
      f" | {'orch: done':>10}{'calls':>6}{'wall':>6}")
tot = [0, 0, 0, 0]
for eid, email in EMAILS.items():
    cd, cc, cw = measure(lambda e: run_fixed_chain(boss, e)[0], chain_llms, email)
    od, oc, ow = measure(lambda e: orchestrate(boss, e)[1], orch_llms, email)
    tot = [tot[0] + cc, tot[1] + cw, tot[2] + oc, tot[3] + ow]
    print(f"{eid:6}{NEEDED[eid]:>7} | {cd:>11}{cc:>6}{cw:>5.1f}s | {od:>10}{oc:>6}{ow:>5.1f}s")
print(f"{'total':13} | {'':>11}{tot[0]:>6}{tot[1]:>5.1f}s | {'':>10}{tot[2]:>6}{tot[3]:>5.1f}s")
```

**Output:**

```text
email  needed | chain: done calls  wall | orch: done calls  wall
E1          1 |           1     4  1.0s |          1     3  0.5s
E2          2 |           2     4  1.0s |          2     4  0.5s
E3          3 |           3     4  1.0s |          3     5  0.5s
E4          2 |           1     4  1.0s |          2     4  0.5s
total         |                16  4.0s |               16  2.0s
```

**Notice:** both designs pay 16 calls in total, but the orchestrator takes 2.0 s instead of 4.0 s. The chain also handled only 1 of 2 issues on E4. Its single refund step refunded ORD-1052 and never looked at ORD-1053. The orchestrator spends 1 call fewer on the simple E1 and 1 call more on E3, because it pays for what the email needs.

## Common mistake: overlapping subtasks, so two workers do the same job

**Input.** One more email, with the refund asked for twice: *"ORD-1054 arrived with 3 cracked cups. Please refund ORD-1054."* `mistake.py` runs the plan straight into the workers:

```python
from fanout import ask_all
from mock_llm import MockLLM
from orchestrator import merge, plan, run_subtask
from orchestrator_model import orchestrator_policy
from shop_data import LEDGER

email = "ORD-1054 arrived with 3 cracked cups. Please refund ORD-1054."
boss = MockLLM(policy=orchestrator_policy, latency=0.1, name="orchestrator", verbose=False)

subtasks = plan(boss, email)                      # BUG: two clauses, same job
print("plan:", [(s["id"], s["worker"], s["target"]) for s in subtasks])
results = ask_all({s["id"]: s for s in subtasks}, run_subtask)
print("reply:", merge(boss, results))
print("ledger:", LEDGER)
```

**Output:**

```text
plan: [('s1', 'refund', 'ORD-1054'), ('s2', 'refund', 'ORD-1054')]
reply: Hi! Refunded 3 cup(s) on ORD-1054. Refunded 3 cup(s) on ORD-1054. Thanks for your patience.
ledger: [('ORD-1054', 3), ('ORD-1054', 3)]
```

```mermaid
flowchart LR
  E["'ORD-1054 arrived with 3 cracked cups.<br/>Please refund ORD-1054.'"] --> P["plan: 2 clauses"]
  P -->|"s1 refund ORD-1054"| W1["refund worker"]
  P -->|"s2 refund ORD-1054"| W2["refund worker"]
  W1 -->|"+3 cups"| L["LEDGER: 6 cups refunded<br/>order had 3 broken"]
  W2 -->|"+3 cups"| L
  P -.->|"check_plan drops s2"| F["LEDGER: 3 cups"]
```

The planner made one subtask per clause, and both clauses ask for the same refund. Workers cannot see each other, so each one did the job. The customer got 6 cups refunded for 3 broken ones.

**Fix:** check the plan before any worker runs. Add `check_plan()` to `orchestrator.py` and call it in `orchestrate()`:

```python
def check_plan(subtasks):
    """Each (worker, target) pair may appear once. Drop overlaps before any worker runs."""
    seen, kept = set(), []
    for s in subtasks:
        key = (s["worker"], s["target"])
        if key in seen:
            print(f"  check_plan: drop {s['id']}, overlaps {key}")
            continue
        seen.add(key)
        kept.append(s)
    return kept

def orchestrate(planner, email):
    subtasks = check_plan(plan(planner, email))          # the fix: one line
    results = ask_all({s["id"]: s for s in subtasks}, run_subtask)   # Part 5's fan-out
    return subtasks, results, merge(planner, results)
```

Run the same email through `orchestrate()` (`fixed.py`):

```text
  check_plan: drop s2, overlaps ('refund', 'ORD-1054')
reply: Hi! Refunded 3 cup(s) on ORD-1054. Thanks for your patience.
ledger: [('ORD-1054', 3)]
```

Give each subtask a key it must own alone, here `(worker, target)`. A real planner model makes this mistake too, so put the check in code as well as in the prompt.

## Recap

- The orchestrator decides the subtasks after reading the input. A fixed chain decides them in code before any input arrives.
- Workers each see one subtask and run in parallel, so wall time is plan + slowest worker + merge.
- Subtasks must not overlap. Check the plan in code before dispatch, especially for workers with side effects.

**Try it:** in `step3.py`, add `WORKERS["product"].latency = 0.6` and `STEP_LLMS["product"].latency = 0.6` before the loop. Predict both wall times for E1 and E2, then run it.

## Check yourself

1. E3 has three subtasks at 0.3 s each. Why does the orchestrator finish in 0.5 s instead of 1.1 s?
2. Why did the fixed chain miss ORD-1053 in E4?
3. `check_plan()` already blocks the double refund. Why make `finish()` safe to run twice as well?

<details><summary>See answers</summary>

1. The three workers run at the same time, so they cost 0.3 s together. Add 0.1 s for the plan and 0.1 s for the merge.
2. The chain has one refund step, written in code before any email arrived. Two orders need two refunds, and only the orchestrator can add a second subtask.
3. The plan check only catches overlaps it knows about. A retry after a timeout, or two emails about the same order, can still send the same refund twice. A refund keyed by order id turns the second call into a no-op.

</details>

**Read more:** Anthropic's [guide to building agents](https://www.anthropic.com/engineering/building-effective-agents) describes orchestrator-workers as parallelization where a model picks the subtasks at run time. A plan that fails halfway and has to be rewritten is Part 10. Checking the merged reply against a rubric is Part 7.

*Next up — Part 7: Evaluator–Optimizer Loops.*
