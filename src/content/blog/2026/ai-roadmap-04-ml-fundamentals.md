---
title: "ML Fundamentals: Catch Overfitting With Your Own Eyes"
description: 'Split 30 fake deliveries into train and test, fit a straight line and a model that memorizes, and watch the memorizer score 0.00 on train and lose on test. Pure Python, real output at every step.'
date: 2026-07-30
category: AI
tags: [ai-roadmap, ml, evals]
lang: en
translationKey: ai-roadmap-04
series: ai-roadmap
cover: images/s03-p04-hero.png
part: 4
runnable: true
---

A model that scores perfectly on its own training data can still be useless. In this lesson you will see that happen with your own eyes, in about 40 lines of plain Python. You need basic Python. Part 2's idea of "fitting a line" helps but is not required.

## What you will build

A script that trains two models on the same delivery data. It prints each model's error on the rows it learned from and on rows it never saw:

```text
line      train MAE  2.85 | test MAE  4.00
memorizer train MAE  0.00 | test MAE  4.92
```

The memorizer is perfect on train and worse on test. That is overfitting.

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Train set** | The rows the model is allowed to learn from. |
| **Test set** | Rows hidden during training, used only to score the model. |
| **MAE** | Mean absolute error: on average, how many minutes the guess is off. |
| **Overfitting** | Learning the noise of the train rows, so new rows get worse answers. |
| **Generalization** | Doing well on rows the model never saw. This is the only score that matters. |

## 1. Make 30 deliveries and hide 10 of them

**Input.** A small shop records delivery distance and delivery time. The real rule is `10 + 3 * km` minutes, plus random traffic noise. The model never sees this rule, only the rows.

```mermaid
flowchart LR
  A["30 deliveries<br/>km=4.8 → 25.4 min<br/>km=2.9 → 19.2 min<br/>…"] -- "random.shuffle, seed 7" --> B["train: 20 rows<br/>model learns here"]
  A -- "last 10 rows" --> C["test: 10 rows<br/>hidden until scoring"]
  B -- "fit" --> M[model]
  M -- "score on train" --> R1["train MAE"]
  C -- "score on test" --> R2["test MAE"]
```

**Code.** Save this as `overfit.py`:

```python
import random

random.seed(7)
rows = []
for i in range(30):
    km = round(random.uniform(1, 10), 1)
    minutes = round(10 + 3 * km + random.gauss(0, 4), 1)   # true rule + noise
    rows.append((km, minutes))

random.shuffle(rows)
train, test = rows[:20], rows[20:]
print("train:", len(train), "rows | test:", len(test), "rows")
for km, minutes in train[:4]:
    print(f"  km={km:<4} minutes={minutes}")
```

**Output:**

```text
train: 20 rows | test: 10 rows
  km=4.8  minutes=25.4
  km=2.9  minutes=19.2
  km=1.7  minutes=19.8
  km=5.1  minutes=23.1
```

**Notice:** the 1.7 km delivery took longer than the 2.9 km one. That is the noise. A good model should ignore it. A bad one copies it.

## 2. A simple model: one straight line

**Code.** Add to `overfit.py`. The line learns only two numbers, the intercept and the slope, using the least-squares formula.

```python
def mae(model, data):
    return sum(abs(model(km) - minutes) for km, minutes in data) / len(data)

# Simple model: one straight line, 2 numbers learned
n = len(train)
mx = sum(km for km, _ in train) / n
my = sum(m for _, m in train) / n
slope = (sum((km - mx) * (m - my) for km, m in train)
         / sum((km - mx) ** 2 for km, _ in train))
intercept = my - slope * mx
line = lambda km: intercept + slope * km
print(f"line: minutes = {intercept:.1f} + {slope:.2f} * km")
print(f"line      train MAE {mae(line, train):5.2f} | test MAE {mae(line, test):5.2f}")
```

**Output:**

```text
line: minutes = 12.8 + 2.64 * km
line      train MAE  2.85 | test MAE  4.00
```

**Notice:** the learned rule `12.8 + 2.64 * km` lands close to the real `10 + 3 * km`. Train and test errors differ by about one minute. That gap is normal.

## 3. A memorizing model: copy the closest row

**Code.** Add. For any distance, this model returns the answer of the nearest training row. It is a lookup table with extra steps.

```python
# Memorizing model: copy the answer of the closest training row
def memorizer(km):
    nearest = min(train, key=lambda row: abs(row[0] - km))
    return nearest[1]

print(f"memorizer train MAE {mae(memorizer, train):5.2f} | test MAE {mae(memorizer, test):5.2f}")
```

**Output:**

```text
memorizer train MAE  0.00 | test MAE  4.92
```

**Notice:** 0.00 on train, because every training row finds itself. On the hidden rows it is almost a minute worse than the line. It memorized the noise along with the pattern.

## 4. Turn the knob from memorizing to averaging

**Code.** Add. Instead of copying 1 neighbor, average the `k` closest ones. `k=1` is the memorizer. `k=20` averages every training row, so it predicts the same number for every distance.

```python
# Turn the knob: average the k closest training rows
def knn(k):
    def predict(km):
        closest = sorted(train, key=lambda row: abs(row[0] - km))[:k]
        return sum(m for _, m in closest) / k
    return predict

print(" k | train MAE | test MAE | gap")
for k in (1, 3, 5, 10, 20):
    tr, te = mae(knn(k), train), mae(knn(k), test)
    print(f"{k:2} | {tr:9.2f} | {te:8.2f} | {te - tr:4.2f}")
```

**Output:**

```text
 k | train MAE | test MAE | gap
 1 |      0.00 |     4.92 | 4.92
 3 |      2.90 |     4.65 | 1.75
 5 |      3.02 |     4.68 | 1.66
10 |      3.18 |     5.40 | 2.23
20 |      5.71 |     7.65 | 1.94
```

```mermaid
xychart-beta
  title "MAE by k (lower line: train, upper line: test)"
  x-axis "k neighbors" ["1", "3", "5", "10", "20"]
  y-axis "MAE (minutes)" 0 --> 8
  line [0.00, 2.90, 3.02, 3.18, 5.71]
  line [4.92, 4.65, 4.68, 5.40, 7.65]
```

**Notice:** two failures sit at the two ends. At `k=1` train is perfect and the gap is huge: overfitting. At `k=20` both errors are high: underfitting, the model is too simple to see that distance matters.

## Common mistake: picking the model by train score

**Code.** Add. This compares three models and keeps the one with the lowest error, once on train and once on test.

```python
models = {"line": line, "memorizer": memorizer, "knn k=5": knn(5)}
best_on_train = min(models, key=lambda name: mae(models[name], train))   # BUG
best_on_test = min(models, key=lambda name: mae(models[name], test))
print("picked by train MAE:", best_on_train)
print("picked by test MAE: ", best_on_test)
```

**Output:**

```text
picked by train MAE: memorizer
picked by test MAE:  line
```

**Fix:** judge models only on rows they did not learn from. Train error always rewards the model that memorizes best.

## Recap

- Split first. The test rows stay hidden until you score.
- Read train and test error side by side. A big gap means overfitting. Both high means underfitting.
- Treat a perfect train score as a warning sign.

**Try it:** change `random.gauss(0, 4)` to `random.gauss(0, 0.5)` (almost no noise). Predict first: does the memorizer still lose to the line? Then run it.

## Check yourself

1. A model scores train MAE 0.4 and test MAE 9.1. What is the diagnosis?
2. Why does `k=20` give the same answer for 1 km and 10 km?
3. You try 50 settings of `k` and keep the one with the best test MAE. Is that test number still honest?

<details><summary>See answers</summary>

1. Overfitting. The model learned the train rows, including their noise, and does not generalize. Use a simpler model or get more data.
2. With 20 training rows, `k=20` averages all of them for every query. Distance no longer changes the answer, which is underfitting.
3. No. Picking among 50 tries by test score slowly fits the test set by hand. Keep a separate validation set (or cross-validation) for tuning, and score the test set once at the end.

</details>

**Read more:** starting from a dumb baseline, precision versus recall and the decision threshold, and cross-validation each get their own lesson later in the series. Leakage, which fakes a healthy train/test gap, is covered in Part 3.

*Next up — Part 5: Deep Learning with PyTorch, Practically.*
