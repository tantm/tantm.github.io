---
title: 'Python ML Stack: Same Seed, Same Score, Every Run'
description: 'Set up a reproducible ML project before you install numpy: a venv, a pinned requirements file, and a small load → split → model → evaluate pipeline whose output is byte-identical across runs. Stdlib only, real output at every step.'
date: 2026-07-29
category: AI
tags: [ai-roadmap, python, ml]
lang: en
translationKey: ai-roadmap-03
series: ai-roadmap
cover: images/s03-p03-hero.png
part: 3
---

Before numpy, pandas and scikit-learn, you need a project where a score means something. This lesson builds a small churn model that prints **the same accuracy on every run**. Any machine with the same Python gets the same number. You need basic Python and a terminal.

## What you will build

A folder with a virtual environment, a requirements file, and a 40-line `pipeline.py`. Run it twice and the two outputs are byte-identical:

```text
identical
4086cd8aeb1f5875  run1.txt
4086cd8aeb1f5875  run2.txt
```

```mermaid
flowchart LR
  A["customers.csv<br/>10 rows"] -- "shuffle with SEED=42" --> B["train: 7 rows<br/>test: ids 3, 4, 8"]
  B -- "train rows only" --> C["centroids<br/>0: (19.0, 1.0)<br/>1: (4.33, 4.33)"]
  C -- "predict 3 test rows" --> D["accuracy 2/3 = 0.67"]
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **venv** | A private folder of Python packages for one project, so projects do not break each other. |
| **requirements.txt** | The list of exact package versions the project needs, one per line. |
| **Seed** | The starting number for a random generator. Same seed, same "random" numbers. |
| **Train / test split** | Learn from one part of the data, measure on the part the model never saw. |
| **Reproducible** | Same code + same data + same environment gives the same output. |

## 1. Create the project and its environment

**Input.** An empty folder `churn/` with one data file, `customers.csv`. Each row is a customer: monthly visits, support tickets, and whether they left.

```text
id,visits,tickets,churned
1,22,0,0
2,3,4,1
3,18,1,0
4,5,3,1
5,25,0,0
6,4,5,1
7,9,3,0
8,14,1,1
9,20,1,0
10,6,4,1
```

**Code.** Run these inside `churn/`:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -c "import sys; print(sys.version.split()[0], sys.prefix != sys.base_prefix)"
python -m pip freeze > requirements.txt
wc -l requirements.txt
```

**Output:**

```text
3.13.12 True
0 requirements.txt
```

**Notice:** `True` means Python now runs from `.venv`, not from the system. The requirements file has 0 lines because the pipeline below uses only the standard library. It is still worth committing: the day you install a package, `pip freeze` fills it.

## 2. Load the data and split it with a fixed seed

**Code.** Save this as `pipeline.py`:

```python
import csv
import random

SEED = 42          # one place, first lines of the file
TEST_SHARE = 0.3

# 1. Load: every value arrives as a string, so convert on purpose
with open("customers.csv", newline="") as f:
    rows = [{k: int(v) for k, v in r.items()} for r in csv.DictReader(f)]

# 2. Split with a private, seeded random generator
rng = random.Random(SEED)
ids = [r["id"] for r in rows]
rng.shuffle(ids)
n_test = round(len(ids) * TEST_SHARE)
test_ids = set(ids[:n_test])
train = [r for r in rows if r["id"] not in test_ids]
test = [r for r in rows if r["id"] in test_ids]
print("train ids:", sorted(r["id"] for r in train))
print("test ids: ", sorted(r["id"] for r in test))
```

**Output:**

```text
train ids: [1, 2, 5, 6, 7, 9, 10]
test ids:  [3, 4, 8]
```

**Notice:** `random.Random(SEED)` is a generator owned by this script. No other library can move it, so the same 3 customers land in the test set on every run.

## 3. Learn from train, score on test

The model is the simplest one that still learns. Average each class's features on the train rows. Then give each test row the label of the closest average.

**Code.** Add to the end of `pipeline.py`:

```python
# 3. Feature + model: one centroid per class, learned from train only
def features(r):
    return (r["visits"], r["tickets"])

def centroid(group):
    xs = [features(r) for r in group]
    return tuple(round(sum(col) / len(col), 2) for col in zip(*xs))

centroids = {label: centroid([r for r in train if r["churned"] == label])
             for label in (0, 1)}
print("centroids:", centroids)

def predict(r):
    x = features(r)
    dist = {label: sum((a - b) ** 2 for a, b in zip(x, c))
            for label, c in centroids.items()}
    return min(dist, key=dist.get)

# 4. Evaluate on rows the model never saw
hits = 0
for r in test:
    p = predict(r)
    hits += p == r["churned"]
    print(f"  id={r['id']} visits={r['visits']} tickets={r['tickets']} "
          f"-> predicted {p}, actual {r['churned']}")
print(f"accuracy: {hits}/{len(test)} = {hits / len(test):.2f}")
```

**Output:**

```text
train ids: [1, 2, 5, 6, 7, 9, 10]
test ids:  [3, 4, 8]
centroids: {0: (19.0, 1.0), 1: (4.33, 4.33)}
  id=3 visits=18 tickets=1 -> predicted 0, actual 0
  id=4 visits=5 tickets=3 -> predicted 1, actual 1
  id=8 visits=14 tickets=1 -> predicted 0, actual 1
accuracy: 2/3 = 0.67
```

**Notice:** customer 8 visits often and rarely complains, yet left. The model misses it. That is an honest miss, and you can only call it honest if the number does not change by itself.

## 4. Prove it: two runs, one output

**Code.**

```bash
python pipeline.py > run1.txt
python pipeline.py > run2.txt
cmp run1.txt run2.txt && echo "identical"
sha256sum run1.txt run2.txt | cut -c1-16,65-
```

**Output:**

```text
identical
4086cd8aeb1f5875  run1.txt
4086cd8aeb1f5875  run2.txt
```

**Notice:** `cmp` prints nothing when files match, so the word `identical` comes from `&&`. The equal hashes are what you paste into a pull request as proof.

## Common mistake: shuffling with the global generator

It looks harmless to drop the `rng` line and call `random.shuffle` directly:

```python
ids = [r["id"] for r in rows]
random.shuffle(ids)        # BUG: global generator, no seed
```

**Output** (same file, three runs):

```text
accuracy: 1/3 = 0.33
accuracy: 2/3 = 0.67
accuracy: 2/3 = 0.67
```

```mermaid
flowchart LR
  P["pipeline.py"] -- "random.Random(42)" --> S["run 1: 0.67<br/>run 2: 0.67<br/>hash 4086cd8a… twice"]
  P -- "random.shuffle, no seed" --> U["run 1: 0.33<br/>run 2: 0.67<br/>run 3: 0.67"]
```

**Fix:** create one `random.Random(SEED)` at the top and pass it to everything that needs randomness. Then a changed score means changed code or data, never luck.

## Next step: the real stack, same discipline

Each stdlib piece above has a library twin. Install them inside the venv and pin them at once:

```bash
python -m pip install numpy==2.5.5 pandas==3.1.2 scikit-learn==1.10.0
python -m pip freeze > requirements.txt
```

| In this lesson | With the libraries |
|---|---|
| `csv.DictReader` + `int(v)` | `pandas.read_csv("customers.csv")` |
| `random.Random(42).shuffle` | `train_test_split(..., random_state=42)` |
| tuples and `zip` | `numpy` arrays |
| centroid loop | `sklearn.neighbors.NearestCentroid` |

Re-run the two-run check after the swap. If the hashes still match, the project is still reproducible.

## Recap

- One venv per project, and `pip freeze > requirements.txt` after every install.
- One seeded generator, created at the top, used for every random step.
- Two runs, `cmp`, matching hashes: that is your proof, not "it worked on my laptop".

**Try it:** change `TEST_SHARE` to `0.5`. Predict how many test ids print, then run it.

## Check yourself

1. You set `SEED = 7`. Will run 1 and run 2 still match? Will accuracy still be 0.67?
2. A teammate clones the repo and gets a different score. What two things do you compare first?

<details><summary>See answers</summary>

1. The two runs still match each other, because the seed is still fixed. The accuracy can change, because a different seed picks different test rows. With seed 7 the test ids are `[2, 4, 9]` and accuracy is `3/3 = 1.00`.
2. The Python version plus `requirements.txt`, then the seed and data file. Different package versions or a different CSV explain most "same code, different score" reports.

</details>

**Read more:** numpy vectorization, the pandas inspection ritual for dirty data, and notebook discipline each get their own lesson. So do scikit-learn pipelines that prevent leakage.

*Next up — Part 4: ML Fundamentals: Catch Overfitting With Your Own Eyes.*
