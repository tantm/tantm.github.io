---
title: 'Parallel Fan-Out and Voting'
description: 'Send each ticket to three classifiers at once with concurrent.futures, take a majority vote, and measure both sides: 18/20 right instead of 16/20, at the wall time of the slowest voter. Pure Python with a mock LLM and fixed latencies, so every number repeats.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, parallelization, voting]
lang: en
translationKey: agent-patterns-05-parallel-fan-out
series: agent-patterns
part: 5
draft: true
---

Part 4's router sent 4 of 20 tickets to the wrong handler. This part asks three classifiers at the same time and lets them vote. Voting buys accuracy, and running the calls in parallel keeps the wait close to one call. You need `mock_llm.py`, `router.py` and `tickets.py` from Parts 1–4.

## What you will build

A scoreboard over the same 20 tickets. Each voter has a fixed mock latency, so these numbers come out the same on every run:

```text
strategy          right  wrong to human  calls      wall
voter A alone     16/20      4        0     20      2.0s
voter B alone     17/20      3        0     20      4.0s
voter C alone     17/20      2        1     20      6.0s
vote, sequential  18/20      1        1     60     12.0s
vote, parallel    18/20      1        1     60      6.0s
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Fan-out** | Sending one request to several workers at once, instead of one after another. |
| **Voter** | One worker that answers the same question. Here each voter is a classifier with its own prompt. |
| **Quorum** | How many voters must agree before the answer counts. Here it is 2 of 3. |
| **Wall time** | Time on the clock from request to answer. Parallel calls overlap, so wall time is less than their sum. |

## 1. Three calls in the time of the slowest one

**Input.** Save `voters.py`. Voter A is Part 4's classifier. B and C count different keywords, the way two other prompts would miss different tickets. `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function. The latencies are fixed: A 0.1 s, B 0.2 s, C 0.3 s.

```python
"""voters.py: three fake classifiers, like three prompts with different blind spots."""
import json
from mock_llm import MockLLM
from router_model import KEYWORDS as KEYWORDS_A      # Part 4's classifier

KEYWORDS_B = {        # a refund-first prompt: checks money words before anything else
    "refund":   ["refund", "money", "broken", "cracked", "send it back", "wrong", "charged"],
    "shipping": ["delivery", "delivered", "arrive", "late", "ship", "address"],
    "product":  ["dishwasher", "size", "material", "set of"],
    "human":    ["manager", "lawyer", "complaint"],
}
KEYWORDS_C = {        # an escalation-first prompt: looks for angry or legal tickets first
    "human":    ["manager", "lawyer", "complaint", "cancel", "account"],
    "product":  ["dishwasher", "microwave", "ml", "material", "safe", "set of", "color"],
    "refund":   ["refund", "money back", "cracked", "broken", "return", "charged twice"],
    "shipping": ["where", "tracking", "delivery", "ship", "address", "parcel"],
}

def keyword_policy(keywords):
    """Build a MockLLM policy that counts keywords and answers with route JSON."""
    def policy(messages):
        ticket = messages[-1]["content"].split("Ticket:", 1)[1].lower()
        scores = {r: sum(k in ticket for k in kws) for r, kws in keywords.items()}
        route = max(scores, key=scores.get)
        total = sum(scores.values()) or 1
        return json.dumps({"route": route, "confidence": round(scores[route] / total, 2)})
    return policy

def make_voters(latency=None):
    """Three MockLLMs with fixed latencies, so every timing below is reproducible."""
    latency = latency or {"A": 0.1, "B": 0.2, "C": 0.3}
    keywords = {"A": KEYWORDS_A, "B": KEYWORDS_B, "C": KEYWORDS_C}
    return {n: MockLLM(policy=keyword_policy(keywords[n]), latency=s, name=n, verbose=False)
            for n, s in latency.items()}
```

**Code.** Save `fanout.py`. `ask_all()` submits every call to a thread pool first, then waits for all of them. `majority()` returns the top answer only when the quorum agrees. Otherwise the ticket goes to `human`, the same fallback as Part 4.

```python
"""fanout.py: send one request to several models at once, then vote. Reused in later parts."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, wait

def ask_all(voters, fn, timeout=None):
    """Run fn(llm) for every voter in parallel. Return {name: answer} for calls done in time."""
    pool = ThreadPoolExecutor(max_workers=len(voters))
    futures = {name: pool.submit(fn, llm) for name, llm in voters.items()}
    done, _ = wait(futures.values(), timeout=timeout)
    pool.shutdown(wait=False, cancel_futures=True)      # do not wait for late calls
    return {name: f.result() for name, f in futures.items() if f in done}

def majority(answers, quorum=2, fallback="human"):
    """The most common answer if at least `quorum` voters agree, else the fallback."""
    if not answers:
        return fallback
    top, n = Counter(answers.values()).most_common(1)[0]
    return top if n >= quorum else fallback
```

`step1.py` sends T11, a ticket Part 4 got wrong, to all three voters. It runs them one after another first, then in parallel:

```python
import time
from fanout import ask_all, majority
from router import classify
from tickets import TICKETS
from voters import make_voters

tid, label, text = TICKETS[10]                     # T11, the ticket Part 4 got wrong
voters = make_voters()
ask = lambda llm: classify(llm, text)[0]

t0 = time.perf_counter()
answers = {name: ask(llm) for name, llm in voters.items()}
print(f"sequential {answers} {time.perf_counter() - t0:.1f}s")

t0 = time.perf_counter()
answers = ask_all(voters, ask)
print(f"parallel   {answers} {time.perf_counter() - t0:.1f}s")
print(f"{tid} true={label} vote={majority(answers)}")
```

**Output:**

```text
sequential {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.6s
parallel   {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.3s
T11 true=refund vote=refund
```

**Notice:** sequential time is the sum, 0.1 + 0.2 + 0.3 = 0.6 s. Parallel time is the slowest voter, 0.3 s. Threads are enough here because a model call spends its time waiting on the network, like `time.sleep`.

```mermaid
flowchart LR
  T["T11: 'arrived broken,<br/>where do I send it back?'"] --> A["voter A<br/>0.1 s"]
  T --> B["voter B<br/>0.2 s"]
  T --> C["voter C<br/>0.3 s"]
  A -->|"shipping"| V{"majority()<br/>quorum 2"}
  B -->|"refund"| V
  C -->|"refund"| V
  V -->|"refund, 2 of 3<br/>wall time 0.3 s"| R["refund chain"]
```

## 2. Score the vote on all 20 tickets

**Input** (`step2.py`): every voter alone, then the vote run both ways. `wrong` counts tickets sent to the wrong real handler. `to human` counts tickets sent to a person that a handler could have taken.

```python
import time
from fanout import ask_all, majority
from router import classify
from tickets import TICKETS
from voters import make_voters

voters = make_voters()

def run(name, predict):
    t0 = time.perf_counter()
    calls_before = sum(llm.calls for llm in voters.values())
    preds = [(label, predict(text)) for _, label, text in TICKETS]
    calls = sum(llm.calls for llm in voters.values()) - calls_before
    right = sum(p == t for t, p in preds)
    wrong = sum(p != t and p != "human" for t, p in preds)
    to_human = sum(p == "human" and t != "human" for t, p in preds)
    print(f"{name:17}{right:>3}/20{wrong:>7}{to_human:>9}{calls:>7}"
          f"{time.perf_counter() - t0:>9.1f}s")

def vote_seq(text):
    return majority({n: classify(llm, text)[0] for n, llm in voters.items()})

def vote_par(text):
    return majority(ask_all(voters, lambda llm: classify(llm, text)[0]))

print(f"{'strategy':17}{'right':>6}{'wrong':>7}{'to human':>9}{'calls':>7}{'wall':>10}")
for n, llm in voters.items():
    run(f"voter {n} alone", lambda text, llm=llm: classify(llm, text)[0])
run("vote, sequential", vote_seq)
run("vote, parallel", vote_par)
```

**Output:**

```text
strategy          right  wrong to human  calls      wall
voter A alone     16/20      4        0     20      2.0s
voter B alone     17/20      3        0     20      4.0s
voter C alone     17/20      2        1     20      6.0s
vote, sequential  18/20      1        1     60     12.0s
vote, parallel    18/20      1        1     60      6.0s
```

**Notice:** the vote beats every single voter, 18/20 against 17/20 at best, and wrong handlers drop from 4 to 1. Fan-out cuts wall time from 12.0 s to 6.0 s, but the bill still counts 60 calls. The vote still gets T18 wrong. A and C share a blind spot: `dishwasher safe` looks like a product question to both. Two voters with the same mistake outvote the one that was right.

## 3. Do not let one stuck voter set the pace

The parallel vote waits for the slowest voter. If one call hangs, every ticket waits for it.

**Input** (`step3.py`): voter C now takes 2.0 s per call. Run three tickets with no timeout, then with `timeout=0.5`.

```python
import time
from fanout import ask_all, majority
from router import classify
from tickets import TICKETS
from voters import make_voters

voters = make_voters({"A": 0.1, "B": 0.2, "C": 2.0})    # C is stuck: 2 s per call

for timeout in (None, 0.5):
    print(f"== timeout={timeout}")
    for tid, label, text in [TICKETS[0], TICKETS[10], TICKETS[17]]:   # T01, T11, T18
        t0 = time.perf_counter()
        answers = ask_all(voters, lambda llm: classify(llm, text)[0], timeout=timeout)
        print(f"{tid} {answers} vote={majority(answers)} true={label}"
              f" {time.perf_counter() - t0:.1f}s")
```

**Output:**

```text
== timeout=None
T01 {'A': 'refund', 'B': 'refund', 'C': 'refund'} vote=refund true=refund 2.0s
T11 {'A': 'shipping', 'B': 'refund', 'C': 'refund'} vote=refund true=refund 2.0s
T18 {'A': 'product', 'B': 'refund', 'C': 'product'} vote=product true=refund 2.0s
== timeout=0.5
T01 {'A': 'refund', 'B': 'refund'} vote=refund true=refund 0.5s
T11 {'A': 'shipping', 'B': 'refund'} vote=human true=refund 0.5s
T18 {'A': 'product', 'B': 'refund'} vote=human true=refund 0.5s
```

```mermaid
flowchart LR
  T["T18, timeout 0.5 s"] --> A["A: product<br/>0.1 s"]
  T --> B["B: refund<br/>0.2 s"]
  T --> C["C: still running<br/>at 0.5 s"]
  A --> V{"2 answers<br/>1 vs 1"}
  B --> V
  C -.->|"dropped"| V
  V -->|"no quorum"| H["human queue<br/>0.5 s, not 2.0 s"]
```

**Notice:** each ticket now takes 0.5 s instead of 2.0 s. The quorum still needs 2 matching answers, so a split between the two fast voters goes to a person. T18 lands in the human queue instead of the wrong handler. The late call keeps running in the background, because Python cannot kill a thread, so set a timeout on the real client as well.

## Common mistake: calling `.result()` inside the submit loop

`mistake.py` uses a pool, but it collects each answer before it submits the next call:

```python
import time
from concurrent.futures import ThreadPoolExecutor
from router import classify
from tickets import TICKETS
from voters import make_voters

text = TICKETS[10][2]                                # T11
voters = make_voters()

t0 = time.perf_counter()
with ThreadPoolExecutor(max_workers=3) as pool:      # BUG: .result() waits before the next submit
    answers = {n: pool.submit(classify, llm, text).result()[0] for n, llm in voters.items()}
print(f"wrong: {answers} {time.perf_counter() - t0:.1f}s")

t0 = time.perf_counter()
with ThreadPoolExecutor(max_workers=3) as pool:      # submit all first, collect after
    futures = {n: pool.submit(classify, llm, text) for n, llm in voters.items()}
    answers = {n: f.result()[0] for n, f in futures.items()}
print(f"right: {answers} {time.perf_counter() - t0:.1f}s")
```

**Output:**

```text
wrong: {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.6s
right: {'A': 'shipping', 'B': 'refund', 'C': 'refund'} 0.3s
```

**Fix:** submit every call first and call `.result()` afterwards. The answers match, so only a timer catches this bug.

## Recap

- Fan-out runs independent calls at once. Wall time drops to the slowest call, and the number of calls stays the same.
- A majority vote over voters with different blind spots beats each voter alone. Voters that share a blind spot still outvote the right one.
- A timeout caps the wait, and the quorum decides what happens to a ticket that lost a vote.

**Try it:** in `step2.py`, call `majority(..., quorum=3)` inside `vote_par`. Predict `right`, `wrong` and `to human` first, then run it.

## Check yourself

1. Three voters with 0.1, 0.2 and 0.3 s latency. What is the wall time of one parallel vote, and how many calls do you pay for?
2. Why did voting not fix T18?
3. With `timeout=0.5`, T11 lost its correct answer. Why is that still a reasonable trade?

<details><summary>See answers</summary>

1. 0.3 s, the slowest voter. You still pay for 3 calls.
2. Voters A and C make the same mistake on that ticket. A vote only helps when the voters' mistakes are on different tickets, so build voters from different prompts or models.
3. The ticket went to a person, not to the wrong handler. Every ticket also got an answer in 0.5 s instead of 2.0 s. A wrong reply to a customer costs more than a few minutes in the human queue.

</details>

**Read more:** Anthropic's [guide to building agents](https://www.anthropic.com/engineering/building-effective-agents) calls this pattern parallelization. It has two forms: voting (this part) and sectioning, where each worker does a different subtask. Splitting a task into subtasks that a model decides at run time is Part 6.

*Next up — Part 6: Orchestrator–Workers.*
