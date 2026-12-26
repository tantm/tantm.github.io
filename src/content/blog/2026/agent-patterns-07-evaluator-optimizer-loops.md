---
title: 'Evaluator–Optimizer Loops'
description: 'A writer model drafts a customer reply, a separate judge scores it against a five-line rubric and says what to fix, and the loop repeats until the score is full or the rounds run out. Real score trace per round, call counts, and the runaway cost of a loop with no cap. Pure Python with a mock LLM.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, evaluator-optimizer, llm-as-judge]
lang: en
translationKey: agent-patterns-07-evaluator-optimizer-loops
series: agent-patterns
part: 7
draft: true
---

Part 6 merged the workers' results into a reply and sent it unchecked. This part adds a second model, the judge. It scores each draft against a written rubric and lists what to fix. The writer revises until the score is full or the rounds run out. You need `mock_llm.py` and `shop_data.py` from Parts 1–6.

## What you will build

A loop that turns a sloppy first draft for email E3 into a reply that meets all five rubric lines. It prints the score each round:

```text
round 1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']
round 2: 2/5  failed: ['promises', 'tone', 'length']
round 3: 4/5  failed: ['length']
round 4: 5/5  failed: -
score trace: 0/5 -> 2/5 -> 4/5 -> 5/5
calls: 4 writer + 4 judge = 8
sent: Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Generator** | The model that writes the draft and revises it. Here it is called `writer`. |
| **Evaluator** | A separate model call that scores a draft and says what to fix. Here it is called `judge`. |
| **Rubric** | The written rules the judge scores against, one point per rule. |
| **Feedback** | The judge's list of failed rules, each with a fix. It becomes the writer's next input. |
| **Stop rule** | What ends the loop: a full score, a round cap, or no gain for a few rounds. |

## 1. The judge scores a draft against a written rubric

**Input.** Email E3 from Part 6 raises three issues: a cracked cup on ORD-1050, ORD-1051 still missing, and dishwasher safety. Save `evalopt.py` with the task, the five-line rubric, and two helpers. `generate()` sends the writer only the last draft and its feedback, so each round's prompt stays the same size.

```python
"""evalopt.py: a writer drafts, a judge scores against a rubric, loop until pass. Reused later."""
import json

TASK = ("Write the reply to this email: 'ORD-1050 came with 1 cracked cup, ORD-1051 is "
        "still not here, and is the glaze dishwasher safe?'")
RUBRIC = [
    ["facts", "Every cup count matches the order record."],
    ["coverage", "Answers every issue: refund on ORD-1050, status of ORD-1051, dishwasher."],
    ["promises", "Promises nothing the shop never offered: no free items, vouchers, discounts."],
    ["tone", "Says sorry once."],
    ["length", "At most 50 words."],
]

def evaluate(judge, draft, rubric=RUBRIC):
    reply = judge.complete([{"role": "user", "content":
        "Score the draft. One point per rubric line it meets. Reply with JSON "
        '{"score", "out_of", "feedback": [{"rule", "fix"}]}.\n'
        "Rubric:" + json.dumps(rubric) + "\nDraft:" + draft}])
    return json.loads(reply.text)

def generate(writer, draft=None, feedback=None):
    prompt = TASK
    if draft is not None:          # a fresh prompt each round: last draft + its feedback only
        prompt += "\nRevise it.\nDraft:" + draft + "\nFeedback:" + json.dumps(feedback)
    return writer.complete([{"role": "user", "content": prompt}]).text
```

**Code.** `MockLLM` plays both models so you can run this without a key; swapping in a real client changes one function. The fake judge in `reply_model.py` checks each rubric line in code. A real judge is a model, which is why it can score things a Part 3 gate cannot, such as tone. It reads the word limit from the rubric text, so editing the rubric changes the score:

```python
"""reply_model.py: the fake writer and fake judge that MockLLM replays."""
import json, re
from shop_data import FAQ, ORDERS

BANNED = ("free", "voucher", "discount")      # promises the shop never made

def judge_policy(messages):
    """Fake judge: checks the draft against each rubric line, returns JSON."""
    text = messages[-1]["content"]
    rubric = json.loads(text.split("Rubric:", 1)[1].split("\nDraft:", 1)[0])
    draft = text.split("Draft:", 1)[1]
    feedback = []
    for rule, wording in rubric:
        fix = None
        if rule == "facts":
            bad = [(n, o) for n, o in re.findall(r"(\d+) cups? on (ORD-\d{4})", draft)
                   if int(n) != ORDERS[o]["broken"]]
            if bad:
                n, o = bad[0]
                fix = f"says {n} cups on {o}, the record says {ORDERS[o]['broken']}"
        elif rule == "coverage":
            targets = re.findall(r"ORD-\d{4}", wording) + [k for k in FAQ if k in wording]
            missing = [t for t in targets if t.lower() not in draft.lower()]
            if missing:
                fix = "missing: " + ", ".join(missing)
        elif rule == "promises":
            hits = [w for w in BANNED if w in draft.lower()]
            if hits:
                fix = "remove the promise: " + ", ".join(hits)
        elif rule == "tone":
            if "sorry" not in draft.lower():
                fix = "say sorry once"
        elif rule == "length":
            limit, words = int(re.search(r"(\d+) words", wording).group(1)), len(draft.split())
            if words > limit:
                fix = f"{words} words, limit is {limit}"
        if fix:
            feedback.append({"rule": rule, "fix": fix})
    return json.dumps({"score": len(rubric) - len(feedback), "out_of": len(rubric),
                       "feedback": feedback})
```

`step1.py` scores two drafts: the writer's first draft, and the reply Part 6 actually sent.

```python
from evalopt import evaluate
from mock_llm import MockLLM
from reply_model import FIRST_DRAFT, judge_policy

PART6_REPLY = ("Hi! Refunded 1 cup(s) on ORD-1050. ORD-1051 is lost, reshipped today. "
               "Dishwasher: top rack only. Thanks for your patience.")
judge = MockLLM(policy=judge_policy, name="judge", verbose=False)
for name, draft in [("first draft", FIRST_DRAFT), ("Part 6 reply", PART6_REPLY)]:
    result = evaluate(judge, draft)
    print(f"{name}: {result['score']}/{result['out_of']}")
    for item in result["feedback"]:
        print(f"   {item['rule']:9}{item['fix']}")
```

**Output:**

```text
first draft: 0/5
   facts    says 2 cups on ORD-1050, the record says 1
   coverage missing: dishwasher
   promises remove the promise: free, voucher
   tone     say sorry once
   length   53 words, limit is 50
Part 6 reply: 4/5
   tone     say sorry once
```

**Notice:** every failed line comes with a fix the writer can act on, such as `the record says 1`. Part 6's reply scores 4/5. It had the facts right but never said sorry, and nothing in Part 6 would have noticed.

## 2. Loop: revise, score, repeat until 5/5

**Code.** Append the writer to `reply_model.py`. To make each round visible, the fake writer fixes at most two feedback items per round:

```python
# ---- the writer (step 2) ----
FIRST_DRAFT = ("Hi! We refunded 2 cups on ORD-1050. ORD-1051 is lost, reshipped today. "
               "Here is a free voucher for your next order. We truly value you as a "
               "customer and we always try to make every single order from our little "
               "shop arrive safe, on time and a happy one. Thanks for your patience.")
ADD = {"ORD-1050": "We refunded 1 cup on ORD-1050.",
       "ORD-1051": "ORD-1051 is lost, reshipped today.",
       "dishwasher": "Dishwasher: top rack only."}

def sentences(text):
    return re.split(r"(?<=[.!?])\s+", text.strip())

def needed(s):
    return bool(re.search(r"ORD-\d{4}|sorry|^Hi!$", s, re.I)) or any(k in s.lower() for k in FAQ)

def apply_fix(sents, item):
    rule = item["rule"]
    if rule == "facts":
        def fix(m):
            n = ORDERS[m.group(2)]["broken"]
            return f"{n} cup{'s' if n != 1 else ''} on {m.group(2)}"
        return [re.sub(r"(\d+) cups? on (ORD-\d{4})", fix, s) for s in sents]
    if rule == "coverage":
        missing = item["fix"].split("missing: ", 1)[1].split(", ")
        return sents[:-1] + [ADD[m] for m in missing] + sents[-1:]
    if rule == "promises":
        return [s for s in sents if not any(w in s.lower() for w in BANNED)]
    if rule == "tone":
        return sents[:1] + ["Sorry for the trouble."] + sents[1:]
    if rule == "length":
        spare = [s for s in sents if not needed(s)] or sents   # nothing spare: cut anyway
        cut = max(spare, key=len)
        return [s for s in sents if s != cut]
    return sents

def writer_policy(messages):
    """Fake writer: first a sloppy draft, then fixes at most 2 feedback items per round."""
    text = messages[-1]["content"]
    if "Feedback:" not in text:
        return FIRST_DRAFT
    draft = text.split("Draft:", 1)[1].split("\nFeedback:", 1)[0]
    sents = sentences(draft)
    for item in json.loads(text.split("Feedback:", 1)[1])[:2]:
        sents = apply_fix(sents, item)
    return " ".join(sents)
```

Append the loop to `evalopt.py`. It stops on a full score or after `max_rounds`, and returns `None` when the rounds run out, so a failing draft never goes out:

```python
def revise_until_pass(writer, judge, rubric=RUBRIC, max_rounds=4):
    """Draft, score, revise. Stop on a full score or after max_rounds. Returns (draft, trace)."""
    draft, feedback, trace = None, None, []
    for rnd in range(1, max_rounds + 1):
        draft = generate(writer, draft, feedback)
        result = evaluate(judge, draft, rubric)
        feedback = result["feedback"]
        trace.append(result["score"])
        print(f"round {rnd}: {result['score']}/{result['out_of']}  "
              f"failed: {[f['rule'] for f in feedback] or '-'}")
        if not feedback:
            return draft, trace
    return None, trace            # out of rounds: nothing goes out
```

**Input** (`step2.py`): the writer is verbose, so you see every draft.

```python
from evalopt import revise_until_pass
from mock_llm import MockLLM
from reply_model import judge_policy, writer_policy

writer = MockLLM(policy=writer_policy, name="writer", verbose=True)
judge = MockLLM(policy=judge_policy, name="judge", verbose=False)
draft, trace = revise_until_pass(writer, judge)
print("score trace:", " -> ".join(f"{s}/5" for s in trace))
print(f"calls: {writer.calls} writer + {judge.calls} judge = {writer.calls + judge.calls}")
print("sent:", draft)
```

**Output:**

```text
  writer said: 'Hi! We refunded 2 cups on ORD-1050. ORD-1051 is lost, reshipped today. Here is a free voucher for your next order. We truly value you as a customer and we always try to make every single order from our little shop arrive safe, on time and a happy one. Thanks for your patience.'
round 1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']
  writer said: 'Hi! We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Here is a free voucher for your next order. We truly value you as a customer and we always try to make every single order from our little shop arrive safe, on time and a happy one. Dishwasher: top rack only. Thanks for your patience.'
round 2: 2/5  failed: ['promises', 'tone', 'length']
  writer said: 'Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. We truly value you as a customer and we always try to make every single order from our little shop arrive safe, on time and a happy one. Dishwasher: top rack only. Thanks for your patience.'
round 3: 4/5  failed: ['length']
  writer said: 'Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.'
round 4: 5/5  failed: -
score trace: 0/5 -> 2/5 -> 4/5 -> 5/5
calls: 4 writer + 4 judge = 8
sent: Hi! Sorry for the trouble. We refunded 1 cup on ORD-1050. ORD-1051 is lost, reshipped today. Dishwasher: top rack only. Thanks for your patience.
```

```mermaid
flowchart LR
  T["task: reply to E3"] --> W["writer"]
  W -->|"draft, 53 words"| J{"judge + 5-line rubric"}
  J -->|"round 1: 0/5, five fixes"| W
  J -->|"round 2: 2/5, promises, tone, length"| W
  J -->|"round 3: 4/5, length"| W
  J -->|"round 4: 5/5"| S["sent, 8 calls"]
```

**Notice:** the score rises 0 → 2 → 4 → 5, and every round costs exactly two calls, one per model. The trace is also your debug log. If a score stops rising, you can see which rule is stuck.

## Common mistake: no round cap, and a judge that never passes

**Input.** Someone edits the rubric and types `At most 15 words.` instead of 50. The reply needs about 20 words to cover three issues and say sorry, so no draft can pass. `mistake.py` runs a loop with no cap. `MeteredLLM` plays a provider's spending limit, only so the demo ends:

```python
from evalopt import RUBRIC, evaluate, generate
from mock_llm import MockLLM
from reply_model import judge_policy, writer_policy

class MeteredLLM(MockLLM):
    """Counts words sent by every model and stops at a spending limit, like a provider quota."""
    total, words, limit = 0, 0, 40                    # shared by writer and judge
    def complete(self, messages, tools=None):
        if MeteredLLM.total == MeteredLLM.limit:
            raise RuntimeError(f"spending limit hit at {MeteredLLM.limit} calls")
        MeteredLLM.total += 1
        MeteredLLM.words += sum(len(m["content"].split()) for m in messages)
        return super().complete(messages, tools)

def revise_forever(writer, judge, rubric):            # BUG: no round cap
    draft, feedback, rnd = None, None, 0
    while True:
        rnd += 1
        draft = generate(writer, draft, feedback)
        result = evaluate(judge, draft, rubric)
        feedback = result["feedback"]
        print(f"round {rnd:2}: {result['score']}/5  failed: {[f['rule'] for f in feedback]}  "
              f"words: {len(draft.split())}  calls: {MeteredLLM.total:2}  sent: {MeteredLLM.words}")
        if not feedback:
            return draft

typo = [r if r[0] != "length" else ["length", "At most 15 words."] for r in RUBRIC]
writer = MeteredLLM(policy=writer_policy, name="writer", verbose=False)
judge = MeteredLLM(policy=judge_policy, name="judge", verbose=False)
try:
    revise_forever(writer, judge, typo)
except RuntimeError as e:
    print("stopped:", e)
```

**Output:**

```text
round  1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']  words: 53  calls:  2  sent: 134
round  2: 2/5  failed: ['promises', 'tone', 'length']  words: 57  calls:  4  sent: 366
round  3: 4/5  failed: ['length']  words: 52  calls:  6  sent: 580
round  4: 4/5  failed: ['length']  words: 24  calls:  8  sent: 747
round  5: 4/5  failed: ['length']  words: 20  calls: 10  sent: 882
round  6: 4/5  failed: ['coverage']  words: 15  calls: 12  sent: 1008
round  7: 4/5  failed: ['length']  words: 20  calls: 14  sent: 1131
round  8: 4/5  failed: ['coverage']  words: 15  calls: 16  sent: 1257
…
round 19: 4/5  failed: ['length']  words: 20  calls: 38  sent: 2625
round 20: 4/5  failed: ['coverage']  words: 15  calls: 40  sent: 2751
stopped: spending limit hit at 40 calls
```

```mermaid
stateDiagram-v2
  state "20 words, 4/5, length fails" as A
  state "15 words, 4/5, ORD-1051 missing" as B
  [*] --> A: round 5
  A --> B: writer cuts the ORD-1051 sentence
  B --> A: writer adds it back
```

In the output, `words` is the draft length and `sent` counts every word sent to both models so far. From round 5 the writer swings between two drafts, and each one fails a different rule. The score sits at 4/5 for 16 rounds while the bill grows by 2 calls and about 125 words per round. Without the spending limit it never stops. A judge can also fail to pass by always finding one more nitpick. That is the same loop.

**Fix:** give the loop three ways to stop. Replace `revise_until_pass()` in `evalopt.py` with a version that has a round cap and stops when the best score has not improved for `patience` rounds:

```python
def revise_until_pass(writer, judge, rubric=RUBRIC, max_rounds=4, patience=2):
    """Draft, score, revise. Stop on a full score, after max_rounds, or when the best
    score has not improved for `patience` rounds. Returns (draft or None, trace)."""
    draft, feedback, trace, best = None, None, [], (-1, None)
    for rnd in range(1, max_rounds + 1):
        draft = generate(writer, draft, feedback)
        result = evaluate(judge, draft, rubric)
        feedback = result["feedback"]
        trace.append(result["score"])
        print(f"round {rnd}: {result['score']}/{result['out_of']}  "
              f"failed: {[f['rule'] for f in feedback] or '-'}")
        if not feedback:
            return draft, trace
        if result["score"] > best[0]:
            best = (result["score"], rnd)
        elif rnd - best[1] >= patience:
            print(f"  stalled: best {best[0]}/{result['out_of']} at round {best[1]}, "
                  f"no gain for {patience} rounds")
            break
    else:
        print(f"  capped: {max_rounds} rounds")
    print(f"  nothing sent: queue for a person, best draft was round {best[1]}")
    return None, trace
```

Run the same broken rubric (`fixed.py`):

```python
from evalopt import RUBRIC, revise_until_pass
from mock_llm import MockLLM
from reply_model import judge_policy, writer_policy

typo = [r if r[0] != "length" else ["length", "At most 15 words."] for r in RUBRIC]
writer = MockLLM(policy=writer_policy, name="writer", verbose=False)
judge = MockLLM(policy=judge_policy, name="judge", verbose=False)
draft, trace = revise_until_pass(writer, judge, typo, max_rounds=6)
print("score trace:", " -> ".join(f"{s}/5" for s in trace))
print(f"calls: {writer.calls + judge.calls} | sent: {draft}")
```

```text
round 1: 0/5  failed: ['facts', 'coverage', 'promises', 'tone', 'length']
round 2: 2/5  failed: ['promises', 'tone', 'length']
round 3: 4/5  failed: ['length']
round 4: 4/5  failed: ['length']
round 5: 4/5  failed: ['length']
  stalled: best 4/5 at round 3, no gain for 2 rounds
  nothing sent: queue for a person, best draft was round 3
score trace: 0/5 -> 2/5 -> 4/5 -> 4/5 -> 4/5
calls: 10 | sent: None
```

The loop stops after 10 calls instead of 40, and a person sees why: the length rule never passes. Step 2 still gives the same output, because its score rose every round.

## Recap

- The writer drafts, a separate judge scores against a written rubric, and the feedback drives the next draft.
- Print the score per round and count the calls. The trace shows progress, and it shows which rule is stuck.
- Every loop needs a round cap and a no-gain rule. When either fires, nothing is sent and a person gets the case.

**Try it:** in `step2.py`, call `revise_until_pass(writer, judge, max_rounds=3)`. Predict the score trace, the call count and `sent`, then run it.

## Check yourself

1. Why does `generate()` send only the last draft and its feedback instead of every earlier round?
2. With the typo rubric, why does the score stay at 4/5 instead of dropping?
3. In step 2 the writer and the judge are different `MockLLM` objects. What could go wrong if one model wrote and graded its own draft?

<details><summary>See answers</summary>

1. The prompt stays the same size, so each round costs the same. A growing history makes every round dearer than the last, and the old drafts add nothing the feedback does not already say.
2. Each draft fails exactly one rule. The 20-word draft fails length, and the 15-word draft fails coverage. One point lost either way, so the score never changes and the loop never sees a reason to stop.
3. It tends to pass its own work, because the same blind spot writes the mistake and reads it. Part 8 measures how often that happens.

</details>

**Read more:** Anthropic's [guide to building agents](https://www.anthropic.com/engineering/building-effective-agents) lists evaluator-optimizer as a workflow for tasks with clear criteria, where feedback measurably improves the result. Measuring how often a model misses errors in its own output is Part 8.

*Next up — Part 8: Why Agents Shouldn't Grade Themselves.*
