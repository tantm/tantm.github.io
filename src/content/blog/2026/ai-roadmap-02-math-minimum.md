---
title: 'The Minimum Math for ML: Fit a Line by Hand with Gradient Descent'
description: 'Fit a straight line to 5 data points with gradient descent written in 40 lines of plain Python. Vectors, the dot product and the derivative show up exactly where the code needs them, with real output at every step.'
date: 2026-07-28
category: AI
tags: [ai-roadmap, math, ml]
lang: en
translationKey: ai-roadmap-02
series: ai-roadmap
cover: images/s03-p02-hero.png
part: 2
---

Every model you will train, from a straight line to an LLM, learns the same way: guess, measure how wrong, step downhill. In this lesson you write that loop by hand in plain Python, no libraries. You need basic Python and nothing from a math degree.

## What you will build

A script that starts from a bad guess and finds the line behind 5 data points by itself. Here is the end of its output:

```text
step   0  w= 0.000  b= 0.000  loss=57.0000
step   1  w= 2.500  b= 0.700  loss=1.9400
step   2  w= 2.040  b= 0.580  loss=0.0932
…
step 300  w= 2.001  b= 0.998  loss=0.0000
orders if open 6 hours: 13.0
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Vector** | A list of numbers, such as `[2, 1]`. |
| **Dot product** | Multiply two vectors position by position, then add: `[2, 1]·[3, 4] = 6 + 4 = 10`. |
| **Loss** | One number that says how wrong the model is. 0 means perfect. |
| **Gradient** | The slope of the loss for each parameter: which way is uphill, and how steep. |
| **Learning rate** | How big a step you take downhill each time. |

## 1. Score a guess with a dot product

**Input.** A small shop logs how many hours it stayed open and how many orders came in:

| hours open (x) | orders (y) |
|---|---|
| 1 | 3 |
| 2 | 5 |
| 3 | 7 |
| 4 | 9 |
| 5 | 11 |

The model is a line: `orders = w * hours + b`. Training means finding `w` and `b`.

**Code.** Save this as `model.py`. The prediction is a dot product of `[x, 1]` and `[w, b]`. The loss is the mean squared error, which is also a dot product: the error vector with itself.

```python
# hours a shop stays open (x) -> orders that day (y)
xs = [1, 2, 3, 4, 5]
ys = [3, 5, 7, 9, 11]

def dot(a, b):
    return sum(ai * bi for ai, bi in zip(a, b))

def predict(x, w, b):
    return dot([x, 1], [w, b])      # w*x + b*1

def loss(w, b):
    errors = [predict(x, w, b) - y for x, y in zip(xs, ys)]
    return dot(errors, errors) / len(xs)   # mean squared error

print("dot([2, 1], [3, 4]) =", dot([2, 1], [3, 4]))
print("start w=0, b=0 -> loss", loss(0, 0))
for w in [0, 1, 2, 3, 4]:
    print(f"w={w}, b=1 -> loss {loss(w, 1)}")
```

**Output:**

```text
dot([2, 1], [3, 4]) = 10
start w=0, b=0 -> loss 57.0
w=0, b=1 -> loss 44.0
w=1, b=1 -> loss 11.0
w=2, b=1 -> loss 0.0
w=3, b=1 -> loss 11.0
w=4, b=1 -> loss 44.0
```

Plot those five losses and you get a valley:

```mermaid
xychart-beta
  title "Loss for each w, with b fixed at 1"
  x-axis "w" ["0", "1", "2", "3", "4"]
  y-axis "loss" 0 --> 50
  line [44, 11, 0, 11, 44]
```

**Notice:** the loss is lowest at `w=2`, and it rises on both sides. Training is the search for the bottom of this valley without trying every value.

## 2. Find which way is downhill

With 2 parameters you cannot plot every guess, and a real model has billions. So you ask a local question: if I nudge `w` a tiny bit, does the loss go up or down? That ratio is the **derivative**. Together, the derivatives for `w` and `b` form the gradient.

**Code.** Add to `model.py`. The first function measures the slope by nudging. The second uses the formula, which is a dot product again.

```python
def slope_by_nudging(w, b, h=0.0001):
    dw = (loss(w + h, b) - loss(w, b)) / h
    db = (loss(w, b + h) - loss(w, b)) / h
    return dw, db

def gradient(w, b):
    errors = [predict(x, w, b) - y for x, y in zip(xs, ys)]
    dw = 2 * dot(errors, xs) / len(xs)
    db = 2 * sum(errors) / len(xs)
    return dw, db

print("nudging :", [round(v, 2) for v in slope_by_nudging(0, 0)])
print("formula :", gradient(0, 0))
```

**Output** (new lines only):

```text
nudging : [-50.0, -14.0]
formula : (-50.0, -14.0)
```

**Notice:** both slopes are negative. The loss drops as `w` and `b` grow, so downhill means increasing both. The formula matches the nudge, and libraries such as PyTorch compute it for you automatically.

## 3. Walk downhill, one step at a time

One step uses everything so far. Here is the first step with real numbers:

```mermaid
flowchart LR
  A["w=0, b=0"] -- "predict 5 points" --> B["errors<br/>-3, -5, -7, -9, -11"]
  B -- "dot(errors, errors) / 5" --> C["loss 57.0"]
  B -- "gradient" --> D["dw=-50, db=-14"]
  D -- "w - 0.05 × dw<br/>b - 0.05 × db" --> E["w=2.5, b=0.7<br/>loss 1.94"]
```

**Code.** Add the training loop:

```python
def train(lr, steps, every):
    w, b = 0.0, 0.0
    for step in range(steps + 1):
        if step < 3 or step % every == 0:
            print(f"step {step:3d}  w={w:6.3f}  b={b:6.3f}  loss={loss(w, b):.4f}")
        dw, db = gradient(w, b)
        w, b = w - lr * dw, b - lr * db   # step downhill
    return w, b

w, b = train(lr=0.05, steps=300, every=50)
print("orders if open 6 hours:", round(predict(6, w, b), 2))
```

**Output** (new lines only):

```text
step   0  w= 0.000  b= 0.000  loss=57.0000
step   1  w= 2.500  b= 0.700  loss=1.9400
step   2  w= 2.040  b= 0.580  loss=0.0932
step  50  w= 2.049  b= 0.823  loss=0.0057
step 100  w= 2.021  b= 0.925  loss=0.0010
step 150  w= 2.009  b= 0.968  loss=0.0002
step 200  w= 2.004  b= 0.986  loss=0.0000
step 250  w= 2.002  b= 0.994  loss=0.0000
step 300  w= 2.001  b= 0.998  loss=0.0000
orders if open 6 hours: 13.0
```

**Notice:** the first step removes 97% of the loss, and the rest is slow polishing. The script found `w=2, b=1` on its own, and it now predicts a day it has never seen.

## Common mistake: a learning rate that is too big

A bigger step sounds faster. Past a certain size, every step jumps over the valley and lands higher on the other side.

**Code.** Add:

```python
print("--- learning rate 0.2 ---")
train(lr=0.2, steps=6, every=1)
```

**Output:**

```text
--- learning rate 0.2 ---
step   0  w= 0.000  b= 0.000  loss=57.0000
step   1  w=10.000  b= 2.800  loss=793.6400
step   2  w=-27.360  b=-7.520  loss=11055.5792
step   3  w=112.048  b=31.120  loss=154011.2743
…
step   6  w=-5714.985  b=-1582.806  loss=416359144.1190
```

**Fix:** if the loss grows and `w` flips sign every step, lower the learning rate. Try dividing it by 10 first.

## Recap

- A prediction is a dot product of the input vector and the parameter vector.
- The gradient tells each parameter which way is downhill. You can check it by nudging.
- Training is a loop: predict, compute the loss, step against the gradient. The learning rate sets the step size.

**Try it:** set `lr=0.01` and predict the loss at step 300 before you run it. Bigger or smaller than with `0.05`?

## Check yourself

1. At `w=3, b=1` the loss is 11. Is the slope for `w` positive or negative there?
2. A training run shows the loss falling for an hour, then jumping to huge numbers. What do you change first?
3. Why does a real model need the gradient instead of trying every value of `w`, as step 1 did?

<details><summary>See answers</summary>

1. Positive. The loss rises as `w` moves from 2 to 3, so the downhill step makes `w` smaller.
2. Lower the learning rate. Steps that are too big overshoot the valley, as the 0.2 run shows.
3. A real model has millions or billions of parameters. Trying every combination is impossible, but one gradient computation points all of them downhill at once.

</details>

**Read more:** a matrix runs many dot products at once, and it is the core of a neural network layer. Matrices, cosine similarity for embeddings, and LLM token probabilities each get their own lesson later in the series.

*Next up — Part 3: Python ML Stack: Same Seed, Same Score, Every Run.*
