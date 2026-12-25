---
title: 'Golden-Set Evals: pass@k vs pass^k'
description: 'Run a flaky agent 5 times on each of 10 golden cases, then compute pass@k and pass^k from the same run table. Stdlib Python, seeded so every number is reproducible.'
date: 2026-12-25
category: AI
tags: [shipping-agents, evals, agents, reliability]
lang: en
translationKey: shipping-agents-01-golden-set-evals
series: shipping-agents
part: 1
draft: true
---

This series turns a demo agent into a production agent: evals, tracing, injection defense, permissions, sandboxing, human approval and cost. Part 1 answers one question: how often does your agent get it right? You will run 10 test cases 5 times each and read two numbers from one table. You need basic Python.

## What you will build

At the end, `evals.py` prints this. One run table, two metrics, and they disagree a lot.

```text
 k   pass@k   pass^k
 1     0.64     0.64
 2     0.77     0.51
 3     0.84     0.45
 4     0.88     0.42
 5     0.90     0.40
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Golden set** | A fixed list of inputs with known correct answers. |
| **Trial** | One run of the agent on one case, graded pass or fail. |
| **n, c** | Trials you ran on a case (n), and how many passed (c). |
| **pass@k** | Chance that **at least one** of k trials passes. |
| **pass^k** | Chance that **all** k trials pass. Read it "pass hat k". |

## 1. One run is a coin toss

**Input.** `golden.json` holds 10 questions about a small shop. The first three:

| id | question | expected |
|---|---|---|
| c01 | How many orders are in the shop? | 5 |
| c02 | Total amount of all orders? | 150.0 |
| c03 | Which customer placed order 3? | bob |

**Code.** The agent needs a model. MockLLM plays the model so you can run this without a key; swapping in a real client changes one function. Each question has a hidden success rate, and a seeded `random.Random` decides each answer. Save as `mock_llm.py`:

```python
import random

# How often the "model" gets each question right. A real model has no such
# table; we write it down so the flakiness is visible and reproducible.
SKILL = {"c01": 1.0, "c02": 1.0, "c03": 0.95, "c04": 0.9, "c05": 0.85,
         "c06": 0.7, "c07": 0.6, "c08": 0.5, "c09": 0.3, "c10": 0.0}
WRONG = {"c01": "4", "c02": "140.0", "c03": "alice", "c04": "3", "c05": "40.0",
         "c06": "3", "c07": "25.0", "c08": "alice", "c09": "30.0", "c10": "2"}

class MockLLM:
    """Plays the model so you can run without an API key."""
    def __init__(self, seed):
        self.rng = random.Random(seed)          # same seed -> same answers

    def complete(self, case):
        ok = self.rng.random() < SKILL[case["id"]]
        return case["expected"] if ok else WRONG[case["id"]]
```

The agent itself, `agent.py`, is tiny for now:

```python
def run_agent(llm, case, verbose=False):
    answer = llm.complete(case).strip()
    if verbose:
        print(f"{case['id']} model said: {answer!r}")
    return answer
```

Now grade one pass over the golden set, twice, with two seeds. Save as `run_once.py`:

```python
import json
from mock_llm import MockLLM
from agent import run_agent

golden = json.load(open("golden.json"))

def grade(case, answer):
    return answer == case["expected"]

for seed in (1, 2):
    llm = MockLLM(seed)
    passed = sum(grade(c, run_agent(llm, c, verbose=(seed == 1))) for c in golden)
    print(f"seed={seed}: {passed}/10 passed")
```

**Output:**

```text
c01 model said: '5'
c02 model said: '150.0'
c03 model said: 'bob'
…
c10 model said: '2'
seed=1: 7/10 passed
seed=2: 6/10 passed
```

**Notice:** same agent, same cases, 7/10 then 6/10. A single run cannot tell you whether a prompt change helped or you got lucky.

## 2. Run every case 5 times: the run table

```mermaid
flowchart LR
  G["golden.json<br/>10 cases"] -- "c06: open orders?" --> A["agent × 5<br/>seed=41"]
  A -- "'2','3','3','2','2'" --> R["grade vs '2'"]
  R -- "✓ ✗ ✗ ✓ ✓ → n=5, c=3" --> T["run table"]
  T --> M["pass@k · pass^k"]
```

**Code.** Save as `evals.py`. One seed covers the whole run, so the table is the same every time you run it.

```python
import json
from math import comb
from mock_llm import MockLLM
from agent import run_agent

golden = json.load(open("golden.json"))

def grade(case, answer):
    return answer == case["expected"]

def run_table(golden, n=5, seed=41):
    llm = MockLLM(seed)                      # one seed for the whole run
    return {c["id"]: [grade(c, run_agent(llm, c)) for _ in range(n)]
            for c in golden}

def print_table(table):
    for cid, trials in table.items():
        marks = " ".join("✓" if t else "✗" for t in trials)
        print(f"{cid}  {marks}   c={sum(trials)}/{len(trials)}")

if __name__ == "__main__":
    table = run_table(golden)
    print_table(table)
```

**Output:**

```text
c01  ✓ ✓ ✓ ✓ ✓   c=5/5
c02  ✓ ✓ ✓ ✓ ✓   c=5/5
c03  ✓ ✓ ✓ ✓ ✓   c=5/5
c04  ✓ ✓ ✓ ✓ ✓   c=5/5
c05  ✓ ✓ ✓ ✗ ✓   c=4/5
c06  ✓ ✗ ✗ ✓ ✓   c=3/5
c07  ✓ ✗ ✗ ✗ ✓   c=2/5
c08  ✓ ✗ ✗ ✓ ✗   c=2/5
c09  ✗ ✗ ✓ ✗ ✗   c=1/5
c10  ✗ ✗ ✗ ✗ ✗   c=0/5
```

**Notice:** four cases are solid, one is always wrong, and five are flaky. The single-run score hid that split.

## 3. Two metrics from the same table

Both metrics ask: if I draw k trials at random from the n I ran on a case, what happens?

- **pass@k** = 1 − C(n−c, k) / C(n, k). The fraction is the chance that all k draws are failures, so one minus it is "at least one pass".
- **pass^k** = C(c, k) / C(n, k). The chance that all k draws are passes.

Compute each per case, then average over the 10 cases. At k = 1 both equal c/n.

**Code.** Add these functions to `evals.py` above the `if __name__` block, and add `report(table)` as its last line:

```python
def pass_at_k(n, c, k):
    """P(at least one of k trials passes), k drawn from the n you ran."""
    return 1 - comb(n - c, k) / comb(n, k)

def pass_hat_k(n, c, k):
    """P(all k trials pass), k drawn from the n you ran."""
    return comb(c, k) / comb(n, k)

def report(table, n=5):
    print(" k   pass@k   pass^k")
    for k in range(1, n + 1):
        at = sum(pass_at_k(n, sum(t), k) for t in table.values()) / len(table)
        hat = sum(pass_hat_k(n, sum(t), k) for t in table.values()) / len(table)
        print(f" {k}   {at:6.2f}   {hat:6.2f}")
```

**Output** (after the table):

```text
 k   pass@k   pass^k
 1     0.64     0.64
 2     0.77     0.51
 3     0.84     0.45
 4     0.88     0.42
 5     0.90     0.40
```

One case by hand, c06 with n = 5, c = 3:

```text
c06 (n=5, c=3) k=1: pass@k=0.60  pass^k=0.60
c06 (n=5, c=3) k=2: pass@k=0.90  pass^k=0.30
c06 (n=5, c=3) k=5: pass@k=1.00  pass^k=0.00
```

**Notice:** the gap grows with k. At k = 5 it is 0.90 against 0.40. The first metric rewards an agent that is right *sometimes*. The second rewards one that is right *every time*.

## 4. Pick the metric that matches how the agent is used

| How the agent runs | Report | Why |
|---|---|---|
| Generates 5 drafts, a test or a human picks one | pass@5 = 0.90 | One good draft is enough. |
| Answers a customer once, no retry | pass@1 = 0.64 | Each user sees one trial. |
| Same task runs daily and must never break | pass^5 = 0.40 | A single failure is an incident. |

For a shop assistant that must answer right every day, the honest headline is 0.40.

## Common mistake: pass^k = (pass@1)^k

It looks like a shortcut. It assumes every case fails at the same rate.

```python
from evals import golden, run_table, pass_hat_k

table = run_table(golden)
n, k = 5, 5
p1 = sum(sum(t) for t in table.values()) / (n * len(table))
print(f"pass@1 = {p1:.2f}")
print(f"wrong: pass@1 ** 5           = {p1 ** k:.2f}")
right = sum(pass_hat_k(n, sum(t), k) for t in table.values()) / len(table)
print(f"right: mean of per-case pass^5 = {right:.2f}")
```

**Output:**

```text
pass@1 = 0.64
wrong: pass@1 ** 5           = 0.11
right: mean of per-case pass^5 = 0.40
```

**Fix:** compute pass^k per case from its own c, then average. Real failures cluster on a few hard cases, and the shortcut ignores that.

## Recap

- Run each golden case n times. A single run's score is mostly noise.
- pass@k = 1 − C(n−c,k)/C(n,k): at least one of k passes.
- pass^k = C(c,k)/C(n,k): all k pass.
- Report the metric that matches production: pass@k when retries are allowed, pass^k when every run must work.

**Try it:** set c06's skill to `1.0` in `mock_llm.py`. Predict which of pass@5 and pass^5 moves more, then run `evals.py`. Each trial still makes one random draw, so the other rows stay the same.

## Check yourself

1. A case passed 5 of 5 trials. What are its pass@3 and pass^3?
2. A case passed 0 of 5. Can pass@k ever be above 0 for it?
3. Why can n = 5 not estimate pass^10?

<details><summary>See answers</summary>

1. Both are 1.0. C(0,3) = 0, so pass@3 = 1 − 0; pass^3 = C(5,3)/C(5,3) = 1.
2. No. With c = 0, C(n,k)/C(n,k) = 1, so pass@k = 0 for every k. Retries cannot fix a case the agent never solves.
3. The formula draws k trials from the n you ran, so it needs k ≤ n. Run at least as many trials as the k you want to report.

</details>

**Read more:** the pass@k estimator comes from the [Codex paper](https://arxiv.org/abs/2107.03374). pass^k was introduced in the [τ-bench paper](https://arxiv.org/abs/2406.12045). Part 2 grades the tools the agent called on the way to its answer.

*Next up — Part 2: Trajectory Evals: Check the Path, Not Just the Answer.*
