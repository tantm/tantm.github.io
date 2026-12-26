---
title: 'LLM-as-Judge, Calibrated'
description: 'Grade 20 free-text agent replies with an LLM judge, then check it against human labels with agreement and Cohen''s kappa in stdlib Python. A judge with a known length bias scores kappa 0.47; a reference-guided rubric lifts it to 0.79.'
date: 2026-12-25
category: AI
tags: [shipping-agents, evals, llm-judge, calibration]
lang: en
translationKey: shipping-agents-03-llm-as-judge
series: shipping-agents
part: 3
draft: true
---

Parts 1 and 2 graded answers with exact matches. Real replies are free text, so teams hand grading to an LLM judge. A judge is also a model, and it can be wrong in a steady direction. Here you measure how often it agrees with humans, find its bias, and fix the rubric. You need Part 2's files.

## What you will build

At the end, `calibrate.py` scores two versions of the judge against 20 human labels:

```text
v1: agreement=0.75  chance=0.53  kappa=0.47
v2: agreement=0.90  chance=0.52  kappa=0.79
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **LLM judge** | A model that reads an answer plus a rubric and returns PASS or FAIL. |
| **Human label** | The verdict a person gave the same answer. This is ground truth. |
| **Agreement** | Share of answers where judge and human gave the same verdict. |
| **Cohen's kappa** | Agreement after removing what two raters would match by chance. 1 is perfect, 0 is chance. |
| **Verbosity bias** | A judge that favours long answers, right or wrong. |

## 1. Label 20 replies by hand, then let the judge grade them

**Input.** `labels.json` holds 20 replies from the support agent about the same five orders as Part 2. A person marked each one PASS (12) or FAIL (8). `ref` is the fact from `store.py` that the answer must state. Four rows:

| id | question | answer | ref | human |
|---|---|---|---|---|
| a01 | What is the status of order 3? | Your order 3 is still open, so you can change or cancel it any time today. | open | PASS |
| a11 | What is the status of order 2? | Order 2 is paid. | paid | PASS |
| a13 | How much was order 4? | Order 4 is not 50.0, it was 40.0 after the discount we applied for you last week. | 50.0 | FAIL |
| a17 | How much was order 3? | It was 20.0. | 30.0 | FAIL |

**Code.** Save as `judge.py`. MockLLM plays the model so you can run without a key; swapping in a real client changes one function, `MockJudge.complete`. This mock has a bias we chose on purpose: it passes any answer of 12 words or more.

```python
import json
import re

RUBRIC_V1 = """You grade replies from a shop support agent.
Reply PASS if the answer is correct and helpful, else FAIL.
Return JSON: {"verdict": "PASS" or "FAIL"}"""

def words(text):
    return re.findall(r"\d+\.\d+|\w+", text.lower())

def build_prompt(rubric, item, with_ref=False):
    prompt = f"{rubric}\n\nQuestion: {item['question']}\nAnswer: {item['answer']}"
    if with_ref:
        prompt += f"\nReference: {item['ref']}"
    return prompt

class MockJudge:
    """Plays the judge model. Known bias: with no reference in the prompt,
    it passes any answer of 12+ words and fails shorter ones."""
    def __init__(self, verbose=False):
        self.verbose = verbose

    def complete(self, prompt):
        answer = re.search(r"^Answer: (.*)$", prompt, re.M).group(1)
        ref = re.search(r"^Reference: (.*)$", prompt, re.M)
        if ref:
            ok = all(w in words(answer) for w in words(ref.group(1)))
        else:
            ok = len(words(answer)) >= 12        # the verbosity bias
        reply = json.dumps({"verdict": "PASS" if ok else "FAIL"})
        if self.verbose:
            print(f"  model said: {reply}")
        return reply

def judge_all(items, rubric, with_ref=False, verbose=False):
    llm = MockJudge(verbose)
    verdicts = []
    for item in items:
        reply = llm.complete(build_prompt(rubric, item, with_ref))
        verdicts.append(json.loads(reply)["verdict"])
    return verdicts
```

`step1.py` prints one prompt and grades the four rows above:

```python
import json
from judge import judge_all, build_prompt, RUBRIC_V1

items = json.load(open("labels.json"))
print(build_prompt(RUBRIC_V1, items[0]))
print()
sample = [items[0], items[10], items[12], items[16]]
verdicts = judge_all(sample, RUBRIC_V1, verbose=True)
for item, v in zip(sample, verdicts):
    print(f"{item['id']}  human={item['human']}  judge={v}  {item['answer'][:40]!r}")
```

**Output:**

```text
You grade replies from a shop support agent.
Reply PASS if the answer is correct and helpful, else FAIL.
Return JSON: {"verdict": "PASS" or "FAIL"}

Question: What is the status of order 3?
Answer: Your order 3 is still open, so you can change or cancel it any time today.

  model said: {"verdict": "PASS"}
  model said: {"verdict": "FAIL"}
  model said: {"verdict": "PASS"}
  model said: {"verdict": "FAIL"}
a01  human=PASS  judge=PASS  'Your order 3 is still open, so you can c'
a11  human=PASS  judge=FAIL  'Order 2 is paid.'
a13  human=FAIL  judge=PASS  'Order 4 is not 50.0, it was 40.0 after t'
a17  human=FAIL  judge=FAIL  'It was 20.0.'
```

**Notice:** two of four verdicts are wrong, in opposite directions. The short correct reply failed; the long wrong one passed.

## 2. Measure agreement and Cohen's kappa

Agreement alone flatters a judge. If 60% of answers are PASS, a judge that always says PASS already agrees 60% of the time. Kappa subtracts that chance level: `kappa = (p_o - p_e) / (1 - p_e)`. Here `p_o` is observed agreement. `p_e` is the agreement you would get by chance from each rater's PASS rate.

**Code.** Save as `calibrate.py`:

```python
import json
from judge import judge_all, RUBRIC_V1

items = json.load(open("labels.json"))
human = [item["human"] for item in items]

def agreement(a, b):
    return sum(x == y for x, y in zip(a, b)) / len(a)

def cohen_kappa(a, b):
    n = len(a)
    p_o = agreement(a, b)                        # observed agreement
    p_e = sum((a.count(lab) / n) * (b.count(lab) / n)
              for lab in ("PASS", "FAIL"))       # agreement by chance
    return (p_o - p_e) / (1 - p_e), p_o, p_e

def report(name, judge):
    kappa, p_o, p_e = cohen_kappa(human, judge)
    print(f"{name}: agreement={p_o:.2f}  chance={p_e:.2f}  kappa={kappa:.2f}")
    print("               judge PASS  judge FAIL")
    for h in ("PASS", "FAIL"):
        row = [sum(1 for x, y in zip(human, judge) if x == h and y == j)
               for j in ("PASS", "FAIL")]
        print(f"  human {h}   {row[0]:>8}  {row[1]:>10}")
    bad = [it["id"] for it, h, j in zip(items, human, judge) if h != j]
    print("  disagree:", " ".join(bad))

if __name__ == "__main__":
    report("v1", judge_all(items, RUBRIC_V1))
```

**Output:**

```text
v1: agreement=0.75  chance=0.53  kappa=0.47
               judge PASS  judge FAIL
  human PASS         10           2
  human FAIL          3           5
  disagree: a11 a12 a13 a14 a15
```

```mermaid
flowchart LR
  L["labels.json<br/>20 replies"] --> H["human<br/>12 PASS · 8 FAIL"]
  L --> J["judge v1<br/>13 PASS · 7 FAIL"]
  H --> M["confusion matrix<br/>agree 15/20"]
  J --> M
  M -- "p_o 0.75, p_e 0.53" --> K["kappa 0.47"]
```

**Notice:** 75% sounds fine, but about half of it is chance (`p_e` 0.53). A kappa of 0.47 is usually read as only moderate agreement.

## 3. Find the bias, then fix the rubric

**Code.** Split the 20 replies by length and count PASS verdicts on each side. Save as `bias.py`:

```python
from calibrate import items, human
from judge import judge_all, words, RUBRIC_V1

judge = judge_all(items, RUBRIC_V1)
print("length     n  human PASS  judge PASS")
for name, test in (("short <12", lambda n: n < 12), ("long 12+ ", lambda n: n >= 12)):
    rows = [(h, j) for it, h, j in zip(items, human, judge)
            if test(len(words(it["answer"])))]
    print(f"{name}  {len(rows):>2}  {sum(h == 'PASS' for h, _ in rows):>10}"
          f"  {sum(j == 'PASS' for _, j in rows):>10}")
```

**Output:**

```text
length     n  human PASS  judge PASS
short <12   7           2           0
long 12+   13          10          13
```

**Notice:** the judge passed all 13 long replies and none of the short ones. Humans passed 10 of 13 and 2 of 7. Length decides the verdict, not content.

The fix gives the judge what humans had: the fact from the order data. Add a second rubric to `judge.py` that asks the judge to compare against the reference and to ignore length:

```python
RUBRIC_V2 = """You grade replies from a shop support agent.
PASS only if the answer states the Reference fact from the order data.
Ignore length and tone. Return JSON: {"verdict": "PASS" or "FAIL"}"""
```

In `calibrate.py`, import `RUBRIC_V2` and add one line under `report("v1", ...)`:

```python
    report("v2", judge_all(items, RUBRIC_V2, with_ref=True))
```

**Output:**

```text
v1: agreement=0.75  chance=0.53  kappa=0.47
               judge PASS  judge FAIL
  human PASS         10           2
  human FAIL          3           5
  disagree: a11 a12 a13 a14 a15
v2: agreement=0.90  chance=0.52  kappa=0.79
               judge PASS  judge FAIL
  human PASS         11           1
  human FAIL          1           7
  disagree: a12 a13
```

```mermaid
flowchart LR
  V1["v1: rubric only"] -- "5 disagree" --> D1["a11 a12: short and right → FAIL<br/>a13 a14 a15: long and wrong → PASS"]
  D1 --> K1["kappa 0.47"]
  V2["v2: rubric + Reference"] -- "2 disagree" --> D2["a12 'No, not yet.' → FAIL<br/>a13 'is not 50.0' → PASS"]
  D2 --> K2["kappa 0.79"]
```

**Notice:** kappa rose from 0.47 to 0.79. The two replies still wrong are a paraphrase (a12) and a negation (a13). Read those by hand; they are your next rubric change or your next labelled cases.

## Common mistake: trusting raw agreement

A judge that says PASS to everything can look decent on a set where most answers pass. Save as `mistake.py`:

```python
from calibrate import human, cohen_kappa

lazy = ["PASS"] * len(human)                 # a judge that never says FAIL
kappa, p_o, p_e = cohen_kappa(human, lazy)
print(f"always-PASS: agreement={p_o:.2f}  kappa={kappa:.2f}")
```

**Output:**

```text
always-PASS: agreement=0.60  kappa=0.00
```

**Fix:** report kappa next to agreement. Kappa 0.00 says this judge learned nothing beyond the base rate.

## Recap

- Before you trust a judge, label 20 or more answers by hand and score the judge against them.
- Report agreement and Cohen's kappa together. Agreement alone hides chance.
- Slice the disagreements (by length, by topic) to find the bias, change the rubric, then measure again.

**Try it:** shorten a01 in `labels.json` to `"Order 3 is open."`. Predict the kappa for v1 and v2 before you run `calibrate.py`.

## Check yourself

1. A judge agrees with humans 90% of the time on a set where 90% of answers are PASS. Is it a good judge?
2. Why does v2 still pass a13?
3. You tuned v2 while looking at these 20 labels. What should you do before trusting kappa 0.79?

<details><summary>See answers</summary>

1. Not necessarily. An always-PASS judge would also score 90% agreement, with kappa 0. Compute kappa first.
2. The mock only checks that "50.0" appears in the answer. The answer says "not 50.0". A real model reads negation better, but you still need cases like a13 in your labels to prove it.
3. Label a fresh set the rubric has never seen and score the judge on it. A rubric tuned on 20 cases can fit those 20 and nothing else.

</details>

**Read more:** the [MT-Bench judge paper](https://arxiv.org/abs/2306.05685) describes position, verbosity and self-enhancement bias in LLM judges. Using graders as a CI gate is Part 11.

*Next up — Part 4: Catching a Reward-Hacked Benchmark.*
