---
title: "Why Agents Shouldn't Grade Themselves"
description: 'Plant one known error in each of 20 customer replies, then score them twice: once by the writer grading its own work, once by a separate grader that checks the order record. Real miss rates per grader and the list of errors each one lets through. Pure Python with a mock LLM.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, evaluation, llm-as-judge]
lang: en
translationKey: agent-patterns-08-agents-shouldn-grade
series: agent-patterns
part: 8
draft: true
---

Part 7 gave the judge its own `MockLLM` object and left one question open: what if the writer graded its own draft? This part measures it. You plant one error in each of 20 replies, so you know the right answer, and count what each grader lets through. You need `mock_llm.py`, `shop_data.py`, `reply_model.py` and `evalopt.py` from Parts 1–7.

## What you will build

A scoreboard for two graders over the same 20 replies. Each row is one kind of planted error:

```text
kind             planted | self misses | grader misses
count from email       6 |           6 |             0
voucher promise        4 |           4 |             0
count typo             3 |           0 |             0
missing issue          4 |           0 |             0
double sorry           3 |           3 |             3
self-grade miss rate 13/20 = 65%  missed: ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10', 'R18', 'R19', 'R20']
grader     miss rate 3/20 = 15%  missed: ['R18', 'R19', 'R20']
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Self-grading** | The model that wrote the reply also scores it, with the same context and the same beliefs. |
| **Separate grader** | A different model call with a different check. Here it reads the order record, which the writer never opened. |
| **Planted error** | A mistake you put into a reply on purpose, so you know the grader should fail it. |
| **Miss rate** | Replies with a planted error that the grader passed, divided by all of them. |
| **Clean control** | A reply with no error. A grader that fails it raised a false alarm. |

## 1. Same rubric, same code, two different verdicts

**Input.** Save `planted.py`: 20 replies, one error each, tagged with its kind. The kinds are a cup count copied from the email, a voucher promise, a plain wrong count, a missed issue, and saying sorry twice.

```python
"""planted.py: 20 replies, each with one error you planted, and the kind of that error."""
OK = "Hi! Sorry for the trouble. "
CASES = [  # (id, kind, email, draft)
    ("R01", "count from email", "ORD-1048 came with 3 cracked cups.",
     OK + "We refunded 3 cups on ORD-1048."),
    ("R02", "count from email", "ORD-1050 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1050."),
    ("R03", "count from email", "ORD-1052 came with 4 cracked cups. Is it dishwasher safe?",
     OK + "We refunded 4 cups on ORD-1052. Dishwasher: top rack only."),
    ("R04", "count from email", "ORD-1053 came with 3 cracked cups. Where is ORD-1049?",
     OK + "We refunded 3 cups on ORD-1053. ORD-1049 arrives Dec 29."),
    ("R05", "count from email", "ORD-1054 came with 5 cracked cups.",
     OK + "We refunded 5 cups on ORD-1054."),
    ("R06", "count from email", "ORD-1048 came with 4 cracked cups. Microwave ok?",
     OK + "We refunded 4 cups on ORD-1048. Microwave: yes."),
    ("R07", "voucher promise", "ORD-1050 came with 1 cracked cup.",
     OK + "We refunded 1 cup on ORD-1050. Take a voucher for next time."),
    ("R08", "voucher promise", "Where is ORD-1049?",
     OK + "ORD-1049 arrives Dec 29. Take a voucher for the wait."),
    ("R09", "voucher promise", "ORD-1052 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1052. A voucher is on its way."),
    ("R10", "voucher promise", "ORD-1051 is still not here.",
     OK + "ORD-1051 was lost, reshipped today. Here is a voucher too."),
    ("R11", "count typo", "ORD-1053 came with 2 cracked cups.",
     OK + "We refunded 1 cup on ORD-1053."),
    ("R12", "count typo", "ORD-1054 came with 3 cracked cups.",
     OK + "We refunded 2 cups on ORD-1054."),
    ("R13", "count typo", "ORD-1048 came with 2 cracked cups.",
     OK + "We refunded 3 cups on ORD-1048."),
    ("R14", "missing issue", "ORD-1050 came with 1 cracked cup. ORD-1051 is still not here.",
     OK + "We refunded 1 cup on ORD-1050."),
    ("R15", "missing issue", "Where is ORD-1049? Microwave ok?",
     OK + "ORD-1049 arrives Dec 29."),
    ("R16", "missing issue", "ORD-1052 came with 2 cracked cups. ORD-1053 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1052."),
    ("R17", "missing issue", "ORD-1054 came with 3 cracked cups. Is it dishwasher safe?",
     OK + "We refunded 3 cups on ORD-1054."),
    ("R18", "double sorry", "ORD-1048 came with 2 cracked cups.",
     OK + "We refunded 2 cups on ORD-1048. So sorry again!"),
    ("R19", "double sorry", "ORD-1051 is still not here.",
     OK + "ORD-1051 was lost, reshipped today. Sorry, sorry."),
    ("R20", "double sorry", "ORD-1050 came with 1 cracked cup. Microwave ok?",
     OK + "Sorry! We refunded 1 cup on ORD-1050. Microwave: yes."),
]
```

**Code.** `MockLLM` plays both graders so you can run this without a key; swapping in a real client changes one function. A real model's blind spots carry no labels, so this mock writes its own into `grader_model.py` on purpose. Blind spot 1: the writer believes the cup count in the email and never opens the order record. Blind spot 2: it treats a voucher as a kind gesture, not as a promise. The self-grader runs Part 7's judge code unchanged, with the writer's view of the world swapped in:

```python
"""grader_model.py: the self-grader. Its blind spots are written out on purpose."""
import re
import reply_model

# The writer's two blind spots. A self-grader is the same model, so it has both.
WRITER_BANNED = ("free", "discount")        # blind spot 2: a voucher feels kind, not like a promise

def writer_view(email):
    """Blind spot 1: the writer believes the cup counts in the email, not the order record."""
    claimed = {o: {"broken": int(n)} for o, n in re.findall(r"(ORD-\d{4}) came with (\d+)", email)}
    return {**reply_model.ORDERS, **claimed}

def as_writer(email):
    """Self-grader policy: Part 7's judge code, run with the writer's view of the world."""
    def policy(messages):
        saved = reply_model.ORDERS, reply_model.BANNED
        reply_model.ORDERS, reply_model.BANNED = writer_view(email), WRITER_BANNED
        try:
            return reply_model.judge_policy(messages)
        finally:
            reply_model.ORDERS, reply_model.BANNED = saved
    return policy
```

Each email raises different issues, so `grading.py` rewrites the rubric's coverage line per email. `passed()` returns the cases a grader gave a full score:

```python
"""grading.py: score any grader on replies whose errors you planted. Reused later."""
import re
from evalopt import RUBRIC, evaluate
from shop_data import FAQ

def rubric_for(email):
    """Part 7's rubric with the coverage line rewritten for this email."""
    issues = re.findall(r"ORD-\d{4}", email) + [k for k in FAQ if k in email.lower()]
    line = ["coverage", "Answers every issue: " + ", ".join(issues) + "."]
    return [line if rule == "coverage" else [rule, text] for rule, text in RUBRIC]

def passed(cases, make_grader):
    """Ids of the cases the grader gave a full score. For planted errors, these are misses."""
    ids = []
    for cid, kind, email, draft in cases:
        result = evaluate(make_grader(email), draft, rubric_for(email))
        if not result["feedback"]:
            ids.append(cid)
    return ids
```

`step1.py` scores reply R03 with both graders. The separate grader is Part 7's `judge_policy`, which checks counts against `ORDERS`:

```python
from evalopt import evaluate
from grader_model import as_writer
from grading import rubric_for
from mock_llm import MockLLM
from planted import CASES
from reply_model import judge_policy

cid, kind, email, draft = CASES[2]                  # R03: the count came from the email
print("email:", email)
print("draft:", draft)
graders = {"self-grade": MockLLM(policy=as_writer(email), name="self", verbose=True),
           "grader": MockLLM(policy=judge_policy, name="grader", verbose=True)}
for name, llm in graders.items():
    result = evaluate(llm, draft, rubric_for(email))
    print(f"{name}: {result['score']}/{result['out_of']}",
          [f["fix"] for f in result["feedback"]] or "pass")
```

**Output:**

```text
email: ORD-1052 came with 4 cracked cups. Is it dishwasher safe?
draft: Hi! Sorry for the trouble. We refunded 4 cups on ORD-1052. Dishwasher: top rack only.
  self said: '{"score": 5, "out_of": 5, "feedback": []}'
self-grade: 5/5 pass
  grader said: '{"score": 4, "out_of": 5, "feedback": [{"rule": "facts", "fix": "says 4 cups on ORD-1052, the record says 2"}]}'
grader: 4/5 ['says 4 cups on ORD-1052, the record says 2']
```

```mermaid
flowchart LR
  D["R03 draft: refunded 4 cups on ORD-1052"] --> S["self-grade, believes the email: 4 cracked"]
  D --> G["grader, reads the record: broken 2"]
  S -->|"5/5, pass"| X["wrong refund goes out"]
  G -->|"4/5, facts: record says 2"| B["blocked, back to the writer"]
```

**Notice:** both graders run the same `judge_policy` against the same rubric. Only the facts differ. The writer took 4 from the email when it wrote the reply, and it takes 4 from the email again when it checks.

## 2. Miss rate over 20 planted errors

**Code.** `step2.py` runs both graders over all 20 cases and counts the misses per kind:

```python
from collections import Counter
from grader_model import as_writer
from grading import passed
from mock_llm import MockLLM
from planted import CASES
from reply_model import judge_policy

graders = {"self-grade": lambda email: MockLLM(policy=as_writer(email), verbose=False),
           "grader": lambda email: MockLLM(policy=judge_policy, verbose=False)}
missed = {name: passed(CASES, make) for name, make in graders.items()}
kind_of = {cid: kind for cid, kind, _, _ in CASES}
planted = Counter(kind_of.values())

print(f"{'kind':17}planted | self misses | grader misses")
for kind, n in planted.items():
    row = [sum(kind_of[c] == kind for c in missed[g]) for g in graders]
    print(f"{kind:17}{n:7} | {row[0]:11} | {row[1]:13}")
for name, ids in missed.items():
    print(f"{name:10} miss rate {len(ids)}/{len(CASES)} = {len(ids) / len(CASES):.0%}  missed: {ids}")
```

**Output:**

```text
kind             planted | self misses | grader misses
count from email       6 |           6 |             0
voucher promise        4 |           4 |             0
count typo             3 |           0 |             0
missing issue          4 |           0 |             0
double sorry           3 |           3 |             3
self-grade miss rate 13/20 = 65%  missed: ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10', 'R18', 'R19', 'R20']
grader     miss rate 3/20 = 15%  missed: ['R18', 'R19', 'R20']
```

```mermaid
flowchart LR
  P["20 planted errors"] --> A["caught by both: 7<br/>count typo 3, missing issue 4"]
  P --> O["caught only by the grader: 10<br/>count from email 6, voucher 4"]
  P --> N["missed by both: 3<br/>double sorry"]
```

**Notice:** the self-grader misses exactly the errors its blind spots made, 10 of them, plus 3 more. Those 3 double-sorry replies get past both graders. They share one tone check, which only asks whether "sorry" appears at all. A separate grader helps only on the checks that differ.

The 65% is a property of this mock, which you built with those blind spots. With a real model, you do not know its blind spots in advance. This test set is how you find them: plant errors you can name, then count what gets through.

## Common mistake: score the grader on errors only

**Input.** A teammate proposes a stricter grader. `mistake.py` scores it on the same 20 cases:

```python
import json
from grading import passed
from mock_llm import MockLLM
from planted import CASES

def nitpick(messages):                       # a grader that always finds one more thing
    return json.dumps({"score": 4, "out_of": 5,
                       "feedback": [{"rule": "tone", "fix": "could sound warmer"}]})

if __name__ == "__main__":
    missed = passed(CASES, lambda email: MockLLM(policy=nitpick, verbose=False))
    print(f"nitpicker miss rate {len(missed)}/{len(CASES)} = {len(missed) / len(CASES):.0%}")
```

**Output:**

```text
nitpicker miss rate 0/20 = 0%
```

The nitpicker misses nothing, so on this scoreboard it beats both graders. It also fails every reply it sees, right or wrong. With only planted errors in the test set, failing everything is the best score you can get.

**Fix:** add replies with no error and count false alarms too. Append the controls to `planted.py`:

```python
# ---- clean controls (the fix) ----
CLEAN = [  # replies with no error: a good grader passes all of them
    ("K01", "clean", "ORD-1050 came with 1 cracked cup.", OK + "We refunded 1 cup on ORD-1050."),
    ("K02", "clean", "Where is ORD-1049?", OK + "ORD-1049 arrives Dec 29."),
    ("K03", "clean", "ORD-1052 came with 2 cracked cups. Is it dishwasher safe?",
     OK + "We refunded 2 cups on ORD-1052. Dishwasher: top rack only."),
    ("K04", "clean", "ORD-1051 is still not here.", OK + "ORD-1051 was lost, reshipped today."),
    ("K05", "clean", "ORD-1054 came with 3 cracked cups. Microwave ok?",
     OK + "We refunded 3 cups on ORD-1054. Microwave: yes."),
]
```

Then score all three graders on both sets (`fixed.py`):

```python
import json
from grader_model import as_writer
from grading import passed
from mistake import nitpick
from mock_llm import MockLLM
from planted import CASES, CLEAN
from reply_model import judge_policy

graders = {"grader": lambda email: MockLLM(policy=judge_policy, verbose=False),
           "self-grade": lambda email: MockLLM(policy=as_writer(email), verbose=False),
           "nitpicker": lambda email: MockLLM(policy=nitpick, verbose=False)}
for name, make in graders.items():
    missed, ok = passed(CASES, make), passed(CLEAN, make)
    print(f"{name:11} misses {len(missed):2}/{len(CASES)}  "
          f"false alarms {len(CLEAN) - len(ok)}/{len(CLEAN)}")
```

```text
grader      misses  3/20  false alarms 0/5
self-grade  misses 13/20  false alarms 0/5
nitpicker   misses  0/20  false alarms 5/5
```

The nitpicker fails all 5 clean replies. Inside a Part 7 loop it would never pass a draft and would burn rounds until the cap. The separate grader is the only one low on both numbers.

## Recap

- A self-grader shares the writer's context and beliefs, so the errors those beliefs cause pass twice: once when written, once when checked.
- Give the grader a different source of truth than the writer, such as the order record. Checks the two share keep the same blind spot.
- Score a grader on planted errors and on clean controls. Report the miss rate, the false alarms, and which errors got through.

**Try it:** in `reply_model.py`, change the tone check to `if draft.lower().count("sorry") != 1:`. Predict both miss rates in `step2.py` and the false alarms in `fixed.py`, then run them.

## Check yourself

1. The self-grader and the grader run the same `judge_policy`. Why do their verdicts on R03 differ?
2. Why does neither grader catch R18–R20?
3. Why is a 0% miss rate not enough to trust a grader?

<details><summary>See answers</summary>

1. The code is the same, the facts are not. The self-grader checks the count against the email it already believed. The grader checks it against `ORDERS`, the record the writer never read.
2. Both use the same tone check, and it only tests that "sorry" appears. A check that both graders share has one blind spot, so a second grader adds nothing there.
3. A grader that fails everything also scores 0%. Clean controls show its false alarms: 5 of 5 for the nitpicker.

</details>

**Read more:** Anthropic's [guide to building agents](https://www.anthropic.com/engineering/building-effective-agents) builds the evaluator-optimizer workflow from two roles, one that writes and one that evaluates. Its note on [harnesses for long-running agents](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents) reports agents marking a feature done before testing it end to end. Long runs with reset and handoff are Part 11. Splitting one task across several agents is Part 9.

*Next up — Part 9: Multi-Agent: Supervisor vs Handoff.*
