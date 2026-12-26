---
title: 'Hash Index: Turn a One-Second Join into Two Milliseconds'
description: 'Match every order to its customer without a loop inside a loop. Build a hash index once, probe it per row, and watch 32 million checks drop to 16,000. Pure Python, real output at every step.'
date: 2026-07-28
category: Developer
tags: [cs-foundations, dsa, algorithms]
lang: en
translationKey: cs-foundations-03
series: cs-foundations
part: 3
runnable: true
---

![Five data structures on a whiteboard, with the hash map circled in red](images/s01-p03-concept1.png)

A report that matches each order to its customer can take seconds, or milliseconds, for the same data. The difference is one data structure: the hash map. This lesson builds that fast version. You need basic Python: lists, dicts, `for` loops.

## What you will build

At the end you will run this comparison. Each time the data doubles, the nested loop gets about 4 times slower. The hash index only gets 2 times slower.

```text
  rows | nested checks      ms | hash steps    ms
  2000 |     2,024,847      70 |      4,000   0.4
  4000 |     8,048,878     278 |      8,000   0.9
  8000 |    32,205,933    1122 |     16,000   2.2
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Hash map** | Key → hash function → slot. Lookup by key costs about the same at 10 rows or 10 million. Python's `dict` and `set`. |
| **Nested loop join** | For each order, scan the customer list until the id matches. |
| **Hash index** | A dict built once from one list, keyed by the column you join on. |
| **Probe** | One lookup in the index: `by_id[103]`. |
| **O(n·m) vs O(n+m)** | Work grows with *rows × rows* versus *rows + rows*. |

## 1. The slow way: a loop inside a loop

**Input.** Four customers and four orders. Orders 1 and 4 both belong to customer 103.

| customers.id | name | | orders.id | customer_id | amount |
|---|---|---|---|---|---|
| 101 | An | | 1 | 103 | 25.0 |
| 102 | Binh | | 2 | 101 | 10.0 |
| 103 | Chi | | 3 | 104 | 40.0 |
| 104 | Dung | | 4 | 103 | 15.0 |

**Code.** Save as `join.py`. The counter `checks` records every id comparison.

```python
customers = [
    {"id": 101, "name": "An"},
    {"id": 102, "name": "Binh"},
    {"id": 103, "name": "Chi"},
    {"id": 104, "name": "Dung"},
]
orders = [
    {"id": 1, "customer_id": 103, "amount": 25.0},
    {"id": 2, "customer_id": 101, "amount": 10.0},
    {"id": 3, "customer_id": 104, "amount": 40.0},
    {"id": 4, "customer_id": 103, "amount": 15.0},
]

def join_nested(orders, customers):
    out, checks = [], 0
    for o in orders:
        for c in customers:          # scan customers for every order
            checks += 1
            if c["id"] == o["customer_id"]:
                out.append((o["id"], c["name"]))
                break
    return out, checks

rows, checks = join_nested(orders, customers)
print(rows)
print("checks:", checks)
```

**Output:**

```text
[(1, 'Chi'), (2, 'An'), (3, 'Dung'), (4, 'Chi')]
checks: 11
```

**Notice:** 11 checks for 4 orders. Order 1 walked past 101 and 102 before it found 103, and order 4 walked the same path again.

## 2. The fast way: build an index, then probe it

The idea is to pay for one pass over customers, so that each order needs a single lookup.

```mermaid
flowchart LR
  subgraph Nested["Nested loop: order 1 wants 103"]
    O1["order 1"] -- "101? no" --> A1[101]
    O1 -- "102? no" --> A2[102]
    O1 -- "103? yes" --> A3["103 Chi"]
  end
  subgraph Hash["Hash index: order 1 wants 103"]
    O2["order 1"] -- "by_id[103]" --> H["slot → 103 Chi"]
  end
```

**Code.** Add to the end of `join.py`:

```python

def join_hash(orders, customers):
    by_id = {c["id"]: c for c in customers}   # build the index: one pass
    out = [(o["id"], by_id[o["customer_id"]]["name"]) for o in orders]   # probe
    return out, len(customers) + len(orders)

rows, steps = join_hash(orders, customers)
print(rows)
print("steps:", steps)
```

**Output** (new lines only):

```text
[(1, 'Chi'), (2, 'An'), (3, 'Dung'), (4, 'Chi')]
steps: 8
```

**Notice:** the rows are identical. With 4 rows, 8 steps against 11 checks is barely a win. The gap appears when the data grows.

## 3. Scale up: double the rows, compare the curves

**Input.** Fake data with `n` customers and `n` orders, each order pointing at a random customer. The seed is fixed, so you get the same counts as below.

**Code.** Add:

```python

import random, time

def fake(n):
    random.seed(42)
    cs = [{"id": i, "name": f"c{i}"} for i in range(n)]
    os_ = [{"id": i, "customer_id": random.randrange(n), "amount": 1.0} for i in range(n)]
    return os_, cs

def timed(fn, *args):
    t = time.perf_counter()
    rows, work = fn(*args)
    return rows, work, (time.perf_counter() - t) * 1000

print(f"{'rows':>6} | {'nested checks':>13} {'ms':>7} | {'hash steps':>10} {'ms':>5}")
for n in (2_000, 4_000, 8_000):
    o, c = fake(n)
    r1, w1, t1 = timed(join_nested, o, c)
    r2, w2, t2 = timed(join_hash, o, c)
    assert r1 == r2
    print(f"{n:>6} | {w1:>13,} {t1:>7.0f} | {w2:>10,} {t2:>5.1f}")
```

**Output** (new lines only):

```text
  rows | nested checks      ms | hash steps    ms
  2000 |     2,024,847      70 |      4,000   0.4
  4000 |     8,048,878     278 |      8,000   0.9
  8000 |    32,205,933    1122 |     16,000   2.2
```

**Notice:** at 8,000 rows the nested loop does 32 million checks and the hash index does 16,000. The `assert` passed, so both versions return the same rows. Your milliseconds will differ, but the counts will match exactly.

## Common mistake: building the index inside the loop

The dict is fast only if you build it once. Put the build inside the loop and you pay for a full pass on every order.

```python

def join_hash_wrong(orders, customers):
    out = []
    for o in orders:
        by_id = {c["id"]: c for c in customers}   # BUG: rebuilt for every order
        out.append((o["id"], by_id[o["customer_id"]]["name"]))
    return out, len(orders) * (len(customers) + 1)

o, c = fake(8_000)
for fn in (join_nested, join_hash_wrong, join_hash):
    _, work, ms = timed(fn, o, c)
    print(f"{fn.__name__:<16} work={work:>11,}  {ms:>6.0f} ms")
```

**Output:**

```text
join_nested      work= 32,205,933    1137 ms
join_hash_wrong  work= 64,008,000    1650 ms
join_hash        work=     16,000       2 ms
```

**Fix:** move the `by_id = ...` line above the loop. The broken version is slower than the plain nested loop, because each rebuild walks every customer.

## Recap

- "For each X, find its Y" inside a loop is O(n·m). That pattern is your cue to reach for a hash map.
- Build a dict keyed on the join column once, then probe it per row: O(n+m).
- The index is only fast if you build it outside the loop.

**Try it:** before running, predict the `nested checks` column if every order points at customer `0`. Change `random.randrange(n)` to `0` and check.

## Check yourself

1. Your join takes 1 second at 8,000 rows. Roughly how long at 16,000 rows with the nested loop? With the hash index?
2. You only need to know which order ids are duplicates, not which customer they belong to. Which structure do you use?

<details><summary>See answers</summary>

1. About 4 seconds for the nested loop: twice the rows on each side means four times the checks. About 4–5 ms for the hash index, because the work only doubles.
2. A `set`: a hash map with keys and no values. `if o["id"] in seen` is one probe, and `seen.add(o["id"])` stores it.

</details>

**Read more:** three ideas from the old version of this post get their own lessons later. Database indexes (B-trees) and range queries. Dependency cycles and topological sort. Queues that decouple producers from consumers.

*Next up — Part 4: Big-O by Counting: Double the Input, Read the Ratio.*
