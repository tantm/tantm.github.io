---
title: 'Concurrency: Five Sales, Counter Says One'
description: 'Five threads each record one sale and the shared counter ends at 1. Reproduce the lost update on demand, fix it with one Lock, then shrink the lock so the fix costs nothing. Real output at every step.'
date: 2026-08-02
category: Developer
tags: [cs-foundations, concurrency, performance]
lang: en
translationKey: cs-foundations-08
series: cs-foundations
cover: images/s01-p08-hero.png
part: 8
---

Five checkouts each record one sale, and the shop's counter ends at 1. In this lesson you reproduce that lost update every time, fix it with one `Lock`, then make the fix cheap. You need basic Python and the idea of a thread from Part 5.

## What you will build

The last three lines of the script: the race, the slow fix, the fast fix.

```text
sold: 1 (expected 5), took 0.01s
sold: 5 (expected 5), took 0.05s
sold: 5 (expected 5), took 0.01s
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Race condition** | The result depends on which thread happens to run first. |
| **Lost update** | Two threads read the same old value, and one write erases the other. |
| **Lock** | Only one thread at a time may run the code inside `with lock:`. |
| **Critical section** | The lines that must run as one unit: here, read the counter and write it back. |

## 1. Reproduce the race: 5 sales, counter says 1

**Input.** The counter `sold` starts at 0. Five threads, `t1` to `t5`, each record one sale.

**Code.** Save this as `shop.py`. The `time.sleep(0.01)` between read and write forces a thread switch at the worst moment. In production a database call or a log write plays that role.

```python
import threading, time

sold = 0   # shared counter: items sold today

def checkout(name):
    global sold
    seen = sold            # 1. read
    time.sleep(0.01)       # 2. pause: printing a receipt, a DB call...
    sold = seen + 1        # 3. write
    print(f"{name}: read {seen}, wrote {seen + 1}")

def run(target):
    global sold
    sold = 0
    start = time.perf_counter()
    threads = [threading.Thread(target=target, args=(f"t{i}",)) for i in range(1, 6)]
    for t in threads: t.start()
    for t in threads: t.join()
    print(f"sold: {sold} (expected 5), took {time.perf_counter() - start:.2f}s")

run(checkout)
```

**Output:**

```text
t1: read 0, wrote 1
t2: read 0, wrote 1
t3: read 0, wrote 1
t4: read 0, wrote 1
t5: read 0, wrote 1
sold: 1 (expected 5), took 0.01s
```

**Notice:** every thread read `0`. Four sales vanished, and no error was raised. The order of the `t` lines can change between runs. The final `1` does not.

Here is what happened between two of the threads:

```mermaid
sequenceDiagram
  participant T1 as t1
  participant S as sold
  participant T2 as t2
  T1->>S: read, gets 0
  T2->>S: read, gets 0
  Note over T1,T2: both sleep 10 ms
  T1->>S: write 0 + 1 = 1
  T2->>S: write 0 + 1 = 1, t1's sale is lost
```

Without the sleep, the same bug happens maybe once in a million runs. Tests pass, and production loses sales every week. The sleep does not create the bug. It only widens a gap that is always there, so you can see it on every run.

## 2. Fix it with one lock

**Code.** Add this to the end of `shop.py`. The whole read, pause, write now sits inside `with lock:`.

```python
# --- Step 2: one lock around read-pause-write ---
lock = threading.Lock()

def checkout_locked(name):
    global sold
    with lock:                 # one thread at a time inside this block
        seen = sold
        time.sleep(0.01)
        sold = seen + 1
    print(f"{name}: read {seen}, wrote {seen + 1}")

run(checkout_locked)
```

**Output** (new lines only):

```text
t1: read 0, wrote 1
t2: read 1, wrote 2
t3: read 2, wrote 3
t4: read 3, wrote 4
t5: read 4, wrote 5
sold: 5 (expected 5), took 0.05s
```

**Notice:** each thread now reads the value the previous one wrote. The count is right, but the run took 5 times longer, because the threads now sleep one after another.

## 3. Shrink the lock: correct and fast

A lock that covers slow work turns parallel threads into a queue. The receipt does not touch `sold`, so it does not need the lock. Only the read and the write must stay together, and that part takes microseconds.

```mermaid
flowchart LR
  A["Step 2: wide lock<br/>receipt + update inside<br/>5 x 10 ms in a row"] -- "sold 5, 0.05s" --> R[Result]
  B["Step 3: narrow lock<br/>receipt outside, in parallel<br/>only sold += 1 inside"] -- "sold 5, 0.01s" --> R
```

**Code.** Add:

```python
# --- Step 3: slow work outside the lock, only the update inside ---
def checkout_narrow(name):
    global sold
    time.sleep(0.01)           # receipt: no shared data, runs in parallel
    with lock:
        sold += 1              # read and write together, microseconds

run(checkout_narrow)
```

**Output** (new lines only):

```text
sold: 5 (expected 5), took 0.01s
```

**Notice:** the count is still 5 and the time is back to 0.01s. Keep slow I/O outside the lock.

## Common mistake: locking only the write

It looks safe, because the line that changes `sold` is inside the lock.

```python
def checkout_wrong(name):
    global sold
    seen = sold
    time.sleep(0.01)
    with lock:                 # BUG: the lock covers only the write
        sold = seen + 1

run(checkout_wrong)
```

**Output:**

```text
sold: 1 (expected 5), took 0.01s
```

**Fix:** the read must sit inside the same `with lock:` as the write. A stale value read outside the lock stays stale.

## Recap

- `x = x + 1` across threads is three steps: read, compute, write. Another thread can run between them.
- Put the read and the write inside one `with lock:`.
- Keep the lock narrow: slow work such as I/O goes outside it.

**Try it:** change `range(1, 6)` to `range(1, 21)` in `run()`. Predict the three `sold` lines and the three times, then run it.

## Check yourself

1. You delete the `time.sleep(0.01)` from step 1 and the counter shows 5. Is the bug fixed?
2. Your shop runs as 3 separate processes, each with its own `lock`. Does step 3 still count correctly?

<details><summary>See answers</summary>

1. No. The thread switch between read and write becomes rare, not impossible. The sleep only made it happen every time.
2. No. A `threading.Lock` lives inside one process. Each process has its own `sold` and its own lock. To count across processes, let one shared place do the read and write in one step, such as a database `UPDATE ... SET sold = sold + 1`.

</details>

**Read more:** async/await versus threads versus processes, Python's GIL, and deadlock between two locks each get their own lesson later in the series.

*Next up — Part 9: Find the Commit That Broke It: a Test Plus git bisect run.*
