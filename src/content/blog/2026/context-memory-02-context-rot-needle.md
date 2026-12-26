---
title: 'Context Rot: Needle in a Haystack'
description: 'Hide one fact inside a long chat history, ask for it back at four context lengths and five depths, and print a recall grid. A mock model with a stated decay formula runs without a key; one function swaps in a real model.'
date: 2026-12-25
category: AI
tags: [context-memory, context-rot, evals, ai-agents]
lang: en
translationKey: context-memory-02-context-rot-needle
series: context-memory
part: 2
draft: true
---

Part 1 made the prompt fit. Fitting is not the same as being read. This post builds a needle-in-a-haystack test: hide one fact in a long chat, ask for it back, and print recall by context length and position. You need Part 1's `context_budget.py` and basic Python.

## What you will build

A test script that asks 1,000 questions and prints a recall grid. Rows are context sizes, columns are where the fact sits:

```text
  tokens   d=0.0  d=0.25   d=0.5  d=0.75   d=1.0    mean
    1884    100%     98%     98%     98%     98%     98%
    8030    100%     92%     88%     92%     98%     94%
   32093     84%     82%     70%     80%     90%     81%
  128215     60%     42%     34%     42%     46%     45%
```

These numbers come from a `MockLLM` whose decay **we** wrote as a formula (step 2). The grid proves the test script works. It says nothing about any real model. Step 4 runs the same grid against a real one.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Needle** | One short fact planted in the context, e.g. "The gate code is 4721." |
| **Haystack** | The long, unrelated text around the needle. Here: Part 1's order-chat history. |
| **Depth** | Where the needle sits: 0.0 = first message, 1.0 = last message. |
| **Recall** | Share of trials where the answer contains the exact planted value. |
| **Context rot** | Recall dropping as the context gets longer, even though the fact is still there. |

## 1. Plant a needle in Part 1's chat

**Input.** 30 turns from Part 1's `make_turn()`: question, order JSON, reply. One extra user message holds a gate code, placed at depth 0.0, 0.5 and 1.0.

```mermaid
flowchart LR
  A["turns 1–15<br/>45 messages<br/>~4,000 tokens"] --> N["needle, message 46<br/>'The gate code is 4721.'"]
  N --> B["turns 16–30<br/>45 messages<br/>~4,000 tokens"]
  B --> Q["question<br/>'What is the gate code?'"]
  Q -- "~8,030 tokens in" --> M["model"]
  M -- "answer must contain 4721" --> S["score: hit / miss"]
```

**Code.** Save as `needle.py` next to `context_budget.py`:

```python
import contextlib, io, math, random
with contextlib.redirect_stdout(io.StringIO()):   # Part 1 prints its demo tables on import
    from context_budget import est_tokens, make_turn

QUESTION = "What is the gate code?"

def haystack(n_turns, depth, code):
    """Part 1 chat history with one needle line at `depth` (0.0 = start, 1.0 = end)."""
    lines = [f"{r}: {t}" for i in range(1, n_turns + 1) for r, t in make_turn(i)]
    pos = round(depth * len(lines))
    lines.insert(pos, f"user: Please leave parcels at the side gate. The gate code is {code}.")
    return "\n".join(lines), pos

for depth in (0.0, 0.5, 1.0):
    text, pos = haystack(n_turns=30, depth=depth, code="4721")
    print(f"depth {depth:.1f}: ~{est_tokens(text)} tokens, needle is message {pos + 1} of 91")
```

**Output:**

```text
depth 0.0: ~8030 tokens, needle is message 1 of 91
depth 0.5: ~8030 tokens, needle is message 46 of 91
depth 1.0: ~8030 tokens, needle is message 91 of 91
```

**Notice:** the token count is the same at every depth. Only the position changes, so any difference in recall comes from position alone. Token counts use Part 1's 4-characters rule, so they are estimates.

## 2. A mock model with a decay you can read

**Input.** The same haystack at 30 turns (~8k tokens) and 480 turns (~128k tokens), needle in the middle.

**Code.** `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function. Its recall probability is a formula we picked, shaped like the published pattern: longer is worse, and the middle is worse than the edges.

p(L, d) = exp(−L / 200,000) × (1 − 0.5 × m × L / 128,000), with m = 1 − |2d − 1|

Add to `needle.py`:

```python
class MockLLM:
    """Plays the model so you can run without a key. Its recall is a formula we chose:
       p(L, d) = exp(-L / 200_000) * (1 - 0.5 * m * L / 128_000),  m = 1 - |2d - 1|
       L = context tokens, d = needle depth (0..1), m = 1 in the middle, 0 at the edges."""
    def __init__(self, seed=0):
        self.rng = random.Random(seed)

    def recall_p(self, L, d):
        m = 1 - abs(2 * d - 1)
        return math.exp(-L / 200_000) * (1 - 0.5 * m * min(L, 128_000) / 128_000)

    def ask(self, context, question):
        L = est_tokens(context) + est_tokens(question)
        start = context.find("The gate code is ")
        if start < 0:
            return "I can't find a gate code."
        d = start / len(context)
        if self.rng.random() < self.recall_p(L, d):
            return context[start:start + 21]            # "The gate code is 4721"
        return f"The gate code is {self.rng.randint(1000, 9999)}"   # confident and wrong

llm = MockLLM(seed=1)
for n_turns in (30, 480):
    text, _ = haystack(n_turns, depth=0.5, code="4721")
    L = est_tokens(text)
    print(f"~{L:>6} tokens  p={llm.recall_p(L, 0.5):.2f}  model said: {llm.ask(text, QUESTION)}")
```

**Output:**

```text
~  8030 tokens  p=0.93  model said: The gate code is 4721
~128483 tokens  p=0.26  model said: The gate code is 2033
```

**Notice:** on a miss the mock does not say "I don't know". It gives a wrong code in the same confident sentence, the way real failures often look. One call per length tells you nothing yet; you need many trials.

## 3. Sweep length × depth and print the curve

**Input.** 4 lengths (2k, 8k, 32k, 128k tokens) × 5 depths × 50 trials, each trial with a fresh random code.

**Code.** Add:

```python
LENGTHS = [2_000, 8_000, 32_000, 128_000]      # target context sizes in tokens
DEPTHS = [0.0, 0.25, 0.5, 0.75, 1.0]
TRIALS = 50
TURN_TOKENS = 267                               # one Part 1 turn ≈ 267 tokens

def run_grid(ask, lengths=LENGTHS, depths=DEPTHS, trials=TRIALS):
    rng = random.Random(42)
    print(f"{'tokens':>8}" + "".join(f"{'d=' + str(d):>8}" for d in depths) + f"{'mean':>8}")
    for target in lengths:
        n_turns = max(1, round(target / TURN_TOKENS))
        row = []
        for d in depths:
            hits = 0
            for _ in range(trials):
                code = str(rng.randint(1000, 9999))
                text, _ = haystack(n_turns, d, code)
                answer = ask(text, QUESTION)
                hits += code in answer                  # exact value, not "gate code"
            row.append(hits / trials)
        L = est_tokens(haystack(n_turns, 0.5, "0000")[0])
        print(f"{L:>8}" + "".join(f"{r:>8.0%}" for r in row) + f"{sum(row) / len(row):>8.0%}")

run_grid(MockLLM(seed=7).ask)
```

**Output:**

```text
  tokens   d=0.0  d=0.25   d=0.5  d=0.75   d=1.0    mean
    1884    100%     98%     98%     98%     98%     98%
    8030    100%     92%     88%     92%     98%     94%
   32093     84%     82%     70%     80%     90%     81%
  128215     60%     42%     34%     42%     46%     45%
```

```mermaid
xychart-beta
  title "MockLLM recall, 50 trials per point (upper: needle at start, lower: middle)"
  x-axis "context tokens" ["~2k", "~8k", "~32k", "~128k"]
  y-axis "recall %" 0 --> 100
  line [100, 100, 84, 60]
  line [98, 88, 70, 34]
```

**Notice:** at 128k the formula predicts 53% at the edges and 26% in the middle; 50 trials gave 60/46% and 34%. That gap is sampling noise, so read the trend across rows and ignore single cells.

## 4. Run the same grid against a real model

**Input.** The same `run_grid()`. Only the `ask` function changes.

**Code.** Add. It prints the cost first and calls the API only when `ANTHROPIC_API_KEY` is set. The price is an example input rate; check your provider's pricing page.

```python
import os

def ask_real(context, question, model="claude-opus-5-5"):
    import anthropic                                    # pip install anthropic
    client = anthropic.Anthropic()                      # reads ANTHROPIC_API_KEY
    msg = client.messages.create(
        model=model, max_tokens=2000, output_config={"effort": "low"},
        messages=[{"role": "user", "content": f"{context}\n\nQuestion: {question} Answer in one line."}],
    )
    return "".join(b.text for b in msg.content if b.type == "text")

def sweep_cost(lengths=LENGTHS, depths=DEPTHS, trials=TRIALS, usd_per_mtok=4.00):
    tokens = sum(est_tokens(haystack(max(1, round(t / TURN_TOKENS)), 0.5, "0000")[0])
                 for t in lengths) * len(depths) * trials
    print(f"{len(lengths) * len(depths) * trials} calls, ~{tokens:,} input tokens, ~${tokens / 1e6 * usd_per_mtok:,.2f}")

sweep_cost()
sweep_cost(lengths=[2_000, 8_000, 32_000], trials=5)
if os.environ.get("ANTHROPIC_API_KEY"):
    run_grid(ask_real, lengths=[2_000, 8_000, 32_000], trials=5)
else:
    print("no ANTHROPIC_API_KEY: skipped the real run")
```

**Output** (no key set):

```text
1000 calls, ~42,555,500 input tokens, ~$170.22
75 calls, ~1,050,175 input tokens, ~$4.20
no ANTHROPIC_API_KEY: skipped the real run
```

**Notice:** the full grid costs about 40 times the small one. Start with 3 lengths and 5 trials, then add the 128k row once the small grid looks sane. Strong current models may score near 100% on a needle this plain. To see rot, make the haystack similar to the needle (other codes, other addresses).

## Common mistake: scoring the wording instead of the value

```python
def score_wrong(answer, code):
    return "gate code" in answer            # BUG: a wrong code also says "gate code"

llm = MockLLM(seed=3)
text, _ = haystack(480, 0.5, "4721")
right = wrong = 0
for _ in range(20):
    a = llm.ask(text, QUESTION)
    right += "4721" in a
    wrong += score_wrong(a, "4721")
print(f"exact-value score: {right}/20   'gate code' score: {wrong}/20")
```

**Output:**

```text
exact-value score: 6/20   'gate code' score: 20/20
```

**Fix:** check for the exact planted value, and use a new random value each trial so the model cannot guess it.

## Recap

- A needle test holds the length fixed and moves the fact, or holds the position fixed and grows the length.
- This post's curve comes from a formula we wrote. It tests the script. Your real numbers come from step 4.
- Score the exact value, run many trials, and print the cost before you call a paid API.

**Try it:** change `0.5 * m` to `0.0 * m` in `recall_p`. Predict the 128k row before you run it.

## Check yourself

1. Why does every depth in step 1 have the same token count?
2. The 32k row shows 70% in the middle. Is the true value 70%?
3. A real model scores 100% everywhere. Is context rot solved for your agent?

<details><summary>See answers</summary>

1. The same 30 turns and the same needle are used; only the insert position moves. That isolates position as the only variable.
2. Not exactly. The formula gives about 72%, and 50 trials often land a few points off. More trials narrow the noise.
3. No. One exact phrase in unrelated filler is the easiest case. Real agent context has similar facts that compete. Rebuild the haystack with decoys before you trust the score.

</details>

**What's new (2026):** Anthropic's [context engineering guide](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) names this effect context rot. As the token count grows, the model recalls facts from its context less accurately. Treat context as a finite resource.

**Read more:** the middle dip in our formula follows the pattern reported in [Lost in the Middle](https://arxiv.org/abs/2307.03172). Keeping key facts short instead of dropping them is Part 3.

*Next up — Part 3: Compaction vs Reset-and-Handoff.*
