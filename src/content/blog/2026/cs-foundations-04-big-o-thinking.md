---
title: 'Big-O by Counting: Double the Input, Read the Ratio'
description: 'Count the steps your code takes, double the input, and read the Big-O straight from the ratio: x4 means quadratic, x2 means linear. 40 lines of Python, same numbers on every machine.'
date: 2026-07-29
category: Developer
tags: [cs-foundations, algorithms, performance]
lang: en
translationKey: cs-foundations-04
series: cs-foundations
cover: images/s01-p04-hero.png
part: 4
runnable: true
---

You do not need to memorize Big-O curves. Count the steps your code takes, double the input, and look at the ratio. This lesson shows you how, using a small "skip orders we already processed" check. You need basic Python and Part 3 (sets and hash maps).

## What you will build

A 40-line script that counts steps for three versions of the same job and prints how the count grows each time `n` doubles:

```text
steps_with_list
n= 8000  steps=24,002,000  vs previous n: x4.00
steps_with_set
n= 8000  steps=     8,000  vs previous n: x2.00
steps_with_sort
n= 8000  steps=    93,181  vs previous n: x2.19
```

x4 means quadratic, x2 means linear, a bit over x2 means `n log n`. We count steps instead of timing them, so you get the same numbers on any laptop.

## Four terms you need

| Term | Meaning in one line |
|---|---|
| **n** | The size of the input that grows in production, here the number of orders. |
| **Step** | One unit of work we count: one comparison or one hash probe. |
| **Doubling ratio** | steps at 2n divided by steps at n. |
| **Big-O** | The growth class the ratio points to: x2 is O(n), x4 is O(n²). |

The whole method fits in one table:

| Ratio when n doubles | Big-O | n grows 100x, work grows |
|---|---|---|
| x1 | O(1) | not at all |
| about x2.2 | O(n log n) | about 700x |
| x2 | O(n) | 100x |
| x4 | O(n²) | 10,000x |

## 1. Count the steps of one small run

**Input.** Six orders. Every even order is already processed:

| order_ids | processed |
|---|---|
| 0, 1, 2, 3, 4, 5 | 0, 2, 4 (a list) |

**Code.** Save as `bigo.py`. `oid in processed` on a list scans it from the start, so we write that scan out and count each comparison.

```python
def make_orders(n):
    order_ids = list(range(n))                        # orders 0 .. n-1
    processed = [i for i in order_ids if i % 2 == 0]  # every even order is done
    return order_ids, processed

def steps_with_list(order_ids, processed):
    steps = 0
    for oid in order_ids:          # outer loop: n orders
        for p in processed:        # what `oid in processed` does on a list
            steps += 1
            if p == oid:
                break
    return steps

order_ids, processed = make_orders(6)
print("orders:   ", order_ids)
print("processed:", processed)
print("steps:    ", steps_with_list(order_ids, processed))
```

**Output:**

```text
orders:    [0, 1, 2, 3, 4, 5]
processed: [0, 2, 4]
steps:     15
```

**Notice:** 15 steps for 6 orders. Each odd order scans all 3 processed ids and finds nothing. One count tells you little; the next step compares counts.

## 2. Double n and read the ratio

**Code.** Add to the end of `bigo.py`:

```python
def double_test(fn):
    print(fn.__name__)
    prev = None
    for n in (1_000, 2_000, 4_000, 8_000):
        steps = fn(*make_orders(n))
        ratio = f"x{steps / prev:.2f}" if prev else "-"
        print(f"n={n:>5}  steps={steps:>10,}  vs previous n: {ratio}")
        prev = steps

double_test(steps_with_list)
```

**Output** (after the lines from step 1):

```text
steps_with_list
n= 1000  steps=   375,250  vs previous n: -
n= 2000  steps= 1,500,500  vs previous n: x4.00
n= 4000  steps= 6,001,000  vs previous n: x4.00
n= 8000  steps=24,002,000  vs previous n: x4.00
```

**Notice:** twice the orders, four times the work, every time. That is O(n²). The code has one visible loop; the second one hides inside `in`.

## 3. Swap the list for a set

**Code.** Add:

```python
def steps_with_set(order_ids, processed):
    seen = set(processed)          # build once
    steps = 0
    for oid in order_ids:
        steps += 1                 # one hash probe per order
        _ = oid in seen
    return steps

double_test(steps_with_set)
```

**Output:**

```text
steps_with_set
n= 1000  steps=     1,000  vs previous n: -
n= 2000  steps=     2,000  vs previous n: x2.00
n= 4000  steps=     4,000  vs previous n: x2.00
n= 8000  steps=     8,000  vs previous n: x2.00
```

**Notice:** the ratio dropped from x4 to x2. At n=8,000 that is 8,000 steps instead of 24 million, from changing one word.

```mermaid
flowchart LR
  A["n = 1,000<br/>list: 375,250<br/>set: 1,000"] -- "double n" --> B["n = 2,000<br/>list: 1,500,500 (x4)<br/>set: 2,000 (x2)"]
  B -- "double n" --> C["n = 4,000<br/>list: 6,001,000 (x4)<br/>set: 4,000 (x2)"]
```

## 4. Read an unknown: count a sort

You can use the same test on code you did not write. Here we count the comparisons Python's `sorted()` makes.

**Code.** Add:

```python
import random
from functools import cmp_to_key

def steps_with_sort(order_ids, processed):
    shuffled = order_ids[:]
    random.Random(42).shuffle(shuffled)   # same shuffle every run
    steps = 0
    def cmp(a, b):
        nonlocal steps
        steps += 1                        # count every comparison
        return a - b
    sorted(shuffled, key=cmp_to_key(cmp))
    return steps

double_test(steps_with_sort)
```

**Output:**

```text
steps_with_sort
n= 1000  steps=     8,655  vs previous n: -
n= 2000  steps=    19,337  vs previous n: x2.23
n= 4000  steps=    42,626  vs previous n: x2.20
n= 8000  steps=    93,181  vs previous n: x2.19
```

**Notice:** the ratio sits just above x2 and slowly falls toward 2. That is the `n log n` signature: the `log n` part adds one more level each time n doubles.

## Common mistake: counting loops instead of asking what n is

A reviewer sees three nested loops and calls it O(n³). Count it first.

```python
DAYS = 7
def weekly_report(order_ids):
    steps = 0
    for day in range(DAYS):
        for hour in range(24):
            for slot in range(4):
                steps += 1        # fixed 7*24*4 grid, whatever n is
    for oid in order_ids:
        steps += 1                # one pass over orders
    return steps

for n in (1_000, 2_000, 4_000):
    print(f"n={n:>5}  steps={weekly_report(list(range(n))):>6,}")
```

**Output:**

```text
n= 1000  steps= 1,672
n= 2000  steps= 2,672
n= 4000  steps= 4,672
```

**Fix:** ask which input grows. The triple loop is a fixed 672 steps. Only the single pass over orders grows, so the ratio heads toward x2: O(n).

## Recap

- Count steps, double n, read the ratio: x2 is O(n), x4 is O(n²), a bit over x2 is O(n log n).
- A hidden scan inside a loop, such as `in` on a list, turns one visible loop into O(n²).
- Nested loops over a fixed range cost a constant. Only the input that grows counts.

**Try it:** change `processed` so that *every* order is in it (drop the `% 2` filter). Predict the list count at n=1,000 before you run it. Is the ratio still x4?

## Check yourself

1. Your step counts are 500, 1,000, 2,000, 4,000 as n doubles. What is the Big-O?
2. A function is O(n) and it is called once per order. What ratio would `double_test` show for the whole job?

<details><summary>See answers</summary>

1. O(n). Each doubling doubles the work, ratio x2.
2. x4. n calls times O(n) each is O(n²). This is how quadratic code passes review: each layer looks linear on its own.

</details>

**Read more:** the N+1 database query and string `+=` in a loop get their own lesson. So does shipping the "slower" O(n²) on purpose. Timing with a profiler comes after counting.

*Next up — Part 5: Too Many Open Files: Cause a File-Descriptor Leak, Then Fix It.*
