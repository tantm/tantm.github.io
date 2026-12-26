---
title: 'The AI Engineer Roadmap: A Model Is a Function With Numbers You Tune'
description: 'Start the AI Engineer series by training the smallest model there is: one number, five data points, a loss table you print yourself. Then see where the same idea leads, part by part. Plain Python, real output at every step.'
date: 2026-07-27
category: AI
tags: [ai-roadmap, ai-engineer, career, llm]
lang: en
translationKey: ai-roadmap-01
series: ai-roadmap
part: 1
cover: images/ai-roadmap.png
runnable: true
---

Every AI model, from a spam filter to an LLM, is a function with numbers inside that someone tuned. Here you tune one yourself in plain Python, then get a map of the 14 parts. You need basic Python.

## What you will build

A script that tries values for one number, scores each try, and keeps the best:

```text
   w    loss
 0.5  24.892
 1.0  11.102
 1.5   2.812
 2.0   0.022
 2.5   2.732
…
best w: 2.0
cost of a 6 kg parcel: 12.0
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Model** | A function from input to prediction, such as `cost = w * kg`. |
| **Parameter** | A number inside the model that training changes. |
| **Loss** | One number that says how wrong the model is. 0 means perfect. |
| **Training** | Changing parameters until the loss is as small as possible. |

## 1. A model is a function with one number inside

**Input.** A small shop logs parcel weights and what shipping cost:

| weight in kg (x) | cost in $ (y) |
|---|---|
| 1 | 2.1 |
| 2 | 3.9 |
| 3 | 6.2 |
| 4 | 7.8 |
| 5 | 10.1 |

**Code.** Save this as `model.py`. The model is one line, `w * x`. The loss is the mean squared error: square each miss, then average.

```python
# parcel weight in kg (x) -> shipping cost in dollars (y)
xs = [1, 2, 3, 4, 5]
ys = [2.1, 3.9, 6.2, 7.8, 10.1]

def predict(x, w):
    return w * x            # the whole model: one number, w

def loss(w):
    errors = [predict(x, w) - y for x, y in zip(xs, ys)]
    return sum(e * e for e in errors) / len(xs)   # mean squared error

print("w=1 predicts:", [predict(x, 1) for x in xs])
print("real costs  :", ys)
print("loss at w=1 :", round(loss(1), 3))
```

**Output:**

```text
w=1 predicts: [1, 2, 3, 4, 5]
real costs  : [2.1, 3.9, 6.2, 7.8, 10.1]
loss at w=1 : 11.102
```

Here is that one guess as a flow, with the real numbers:

```mermaid
flowchart LR
  A["kg: 1, 2, 3, 4, 5"] -- "w = 1" --> B["predicted: 1, 2, 3, 4, 5"]
  B -- "minus real 2.1 … 10.1" --> C["errors: -1.1, -1.9, -3.2, -3.8, -5.1"]
  C -- "square, then average" --> D["loss 11.102"]
```

**Notice:** every prediction is too low, so `w=1` is too small. The loss turns five misses into one comparable number.

## 2. Try values, keep the best

**Code.** Add to `model.py`. `search()` returns the candidate with the lowest loss.

```python
def search(candidates):
    print("   w    loss")
    for w in candidates:
        print(f"{w:4.1f}  {loss(w):6.3f}")
    best = min(candidates, key=loss)
    print("best w:", best)
    return best

best = search([0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5])
```

**Output** (new lines only):

```text
   w    loss
 0.5  24.892
 1.0  11.102
 1.5   2.812
 2.0   0.022
 2.5   2.732
 3.0  10.942
 3.5  24.652
best w: 2.0
```

Plot the table and you get a valley:

```mermaid
xychart-beta
  title "Loss for each value of w"
  x-axis "w" ["0.5", "1.0", "1.5", "2.0", "2.5", "3.0", "3.5"]
  y-axis "loss" 0 --> 26
  line [24.892, 11.102, 2.812, 0.022, 2.732, 10.942, 24.652]
```

**Notice:** the loss falls, bottoms out at `w=2.0`, then climbs again. Training is the search for the bottom of this valley.

## 3. Zoom in, then use the model

**Code.** Add:

```python
print("--- zoom in ---")
best = search([round(1.8 + i / 10, 1) for i in range(5)])
print("cost of a 6 kg parcel:", round(predict(6, best), 2))
```

**Output** (new lines only):

```text
--- zoom in ---
   w    loss
 1.8   0.478
 1.9   0.140
 2.0   0.022
 2.1   0.124
 2.2   0.446
best w: 2.0
cost of a 6 kg parcel: 12.0
```

**Notice:** the model now prices a 6 kg parcel, a weight it never saw. Learn from known rows, predict new ones.

## 4. The same idea, with more numbers

Real models work the same way, with far more parameters.

**Code.** Add:

```python
print("--- guesses needed, 10 values per parameter ---")
for name, n_params in [("this lesson", 1), ("Part 2 line", 2),
                       ("small network", 1_000), ("small LLM", 1_000_000_000)]:
    if n_params < 10:
        shown = f"{10 ** n_params:,} guesses"
    else:
        shown = f"a {n_params + 1:,}-digit number of guesses"
    print(f"{name:13s} {n_params:>13,} params -> {shown}")
```

**Output** (new lines only):

```text
--- guesses needed, 10 values per parameter ---
this lesson               1 params -> 10 guesses
Part 2 line               2 params -> 100 guesses
small network         1,000 params -> a 1,001-digit number of guesses
small LLM     1,000,000,000 params -> a 1,000,000,001-digit number of guesses
```

**Notice:** each new parameter multiplies the guesses by 10. Part 2 replaces guessing with gradient descent, which asks "which way is downhill?" and moves every parameter at once.

## Common mistake: a range that misses the valley

If the best value sits outside your candidates, the search still answers. It is just wrong.

**Code.** Add:

```python
search([3.0, 4.0, 5.0, 6.0])
```

**Output:**

```text
   w    loss
 3.0  10.942
 4.0  43.862
 5.0  98.782
 6.0  175.702
best w: 3.0
```

**Fix:** if the best value is the first or last candidate, widen the range. The bottom of the valley is past that edge.

## The map: what each part leaves you with

| Part | Title | You leave with |
|---|---|---|
| 1 | The AI Engineer Roadmap: A Model Is a Function With Numbers You Tune | One parameter, tuned by trying values. |
| 2 | The Minimum Math for ML: Fit a Line by Hand with Gradient Descent | A loop that walks downhill by itself. |
| 3 | Python ML Stack: Same Seed, Same Score, Every Run | The same score on every run. |
| 4 | ML Fundamentals: Catch Overfitting With Your Own Eyes | A test split that exposes memorizing. |
| 5 | Deep Learning with PyTorch, Practically | A PyTorch loop, autograd doing gradients. |
| 6 | Transformers & Attention, Demystified | The attention idea behind LLMs. |
| 7 | How LLMs Work: Tokens, Context, Sampling | Tokens, context limits, temperature. |
| 8 | Prompt Engineering as an Engineering Discipline | Versioned, tested prompts. |
| 9 | RAG: Retrieval-Augmented Generation Done Right | Answers from your own documents. |
| 10 | AI Agents: Tool Use, Planning, Orchestration | A model calling tools in a loop. |
| 11 | Fine-tuning & LoRA: When Prompting Isn't Enough | When tuning beats a better prompt. |
| 12 | Evals & Observability for LLM Apps | A test set that proves a change helped. |
| 13 | LLMOps: Serving, Cost & Latency | Cost and latency per request. |
| 14 | Senior AI Engineer: Architecture, Security, Responsibility | A design that resists prompt injection. |

Parts 2–7 explain the model. Parts 8–14 build products on models you did not train: the AI Engineer's day job.

## Recap

- A model is a function with parameters. Here it is `w * x` with one parameter.
- The loss scores a guess. Training searches for the parameters with the lowest loss.
- Trying values works for 1 parameter and fails for millions. Part 2 fixes that.

**Try it:** change the last cost from `10.1` to `15.0`. Predict whether the best `w` moves up or down, then run the search.

## Check yourself

1. At `w=2.5` the loss is 2.732. Are the predictions mostly too high or too low there?
2. Your search returns the last value in the candidate list. What do you do?
3. Why can't an LLM be trained by trying values, as this lesson did?

<details><summary>See answers</summary>

1. Too high. At `w=2.0` the predictions fit well, so a bigger `w` overshoots every real cost.
2. Widen the range past that end and search again. The real minimum is probably outside your list.
3. It has billions of parameters. With 10 values each, the number of guesses has over a billion digits. Gradient descent moves all parameters at once instead.

</details>

**Read more:** how the AI Engineer role differs from Data Scientist and ML Engineer gets its own short lesson later. So does the list of what to skip learning in 2026.

*Next up — Part 2: The Minimum Math for ML: Fit a Line by Hand with Gradient Descent.*
