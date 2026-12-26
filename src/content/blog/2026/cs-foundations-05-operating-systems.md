---
title: 'Too Many Open Files: Cause a File-Descriptor Leak, Then Fix It'
description: 'Make a small Python service crash with "Too many open files" in under a second, find the leaked files through /proc, and fix it with one `with` statement. Linux and the Python standard library only.'
date: 2026-07-30
category: Developer
tags: [cs-foundations, os, linux]
lang: en
translationKey: cs-foundations-05
series: cs-foundations
cover: images/s01-p05-hero.png
part: 5
---

A service runs fine for days, then starts failing with `Too many open files`. In this lesson you will cause that crash on purpose, find the leaked files from outside the process, and fix the code. You need basic Python and a Linux shell.

## What you will build

A tiny order handler, run twice. The leaky version dies at order 18. The fixed version handles all 100 orders and never holds more than 3 files open.

```text
order 18: [Errno 24] Too many open files: 'orders/order-018.json'
...
handled 100 orders, open fds: 3
total amount: 50500.0
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **File descriptor (fd)** | A small integer the kernel hands your process for each open file, socket or pipe. |
| **`/proc/<pid>/fd`** | A folder Linux keeps for every process: one entry per open fd, pointing at the real file. |
| **Soft limit** | The maximum number of fds this process may hold. `ulimit -n` prints it. |
| **`EMFILE` (errno 24)** | The error `open()` returns when the process already holds as many fds as the limit allows. |

## 1. Count your fds and lower the ceiling

A real server's limit is often 1024 or higher, so a leak takes hours to hit it. We set it to 20 so the crash arrives in under a second.

**Code.** Save as `shop.py`:

```python
import os, resource, json

def open_fds():
    return len(os.listdir("/proc/self/fd")) - 1   # minus the fd listdir itself uses

# Lower the soft limit so the incident happens in seconds, not days
soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
resource.setrlimit(resource.RLIMIT_NOFILE, (20, hard))
print("soft limit:", resource.getrlimit(resource.RLIMIT_NOFILE)[0])
print("open fds at start:", open_fds())

# 100 small order files, one per order
os.makedirs("orders", exist_ok=True)
for i in range(1, 101):
    with open(f"orders/order-{i:03}.json", "w") as f:
        json.dump({"id": i, "amount": i * 10.0}, f)
```

**Output:**

```text
soft limit: 20
open fds at start: 3
```

**Notice:** a fresh process already holds 3 fds: stdin, stdout and stderr (fd 0, 1, 2). That leaves room for 17 more.

## 2. Leak one fd per order until the process crashes

**Input.** Each order opens one file. The handler keeps a reference to it, so the kernel never gets the fd back:

```mermaid
flowchart LR
  P["shop.py<br/>limit = 20 fds"] --> A["fd 0, 1, 2<br/>stdin, stdout, stderr"]
  P --> B["fd 3 … 19<br/>order-001 … order-017<br/>(read, never closed)"]
  P -- "open order-018.json" --> C["no free fd<br/>Errno 24, EMFILE"]
```

**Code.** Add to the end of `shop.py`:

```python
# --- step 2: a handler that forgets to close ---
pending = []                     # e.g. results kept for a retry queue

def handle_leaky(order_id):
    f = open(f"orders/order-{order_id:03}.json")
    pending.append(f)            # the file object stays alive, so its fd stays open
    return json.load(f)["amount"]

try:
    for i in range(1, 101):
        handle_leaky(i)
        if i % 5 == 0:
            print(f"handled {i:2} orders, open fds: {open_fds()}")
except OSError as e:
    print(f"order {i}: {e}")
```

**Output:**

```text
soft limit: 20
open fds at start: 3
handled  5 orders, open fds: 8
handled 10 orders, open fds: 13
handled 15 orders, open fds: 18
order 18: [Errno 24] Too many open files: 'orders/order-018.json'
```

**Notice:** the count climbs by exactly one per order. Order 18 needs fd number 20, and the limit is 20 (fds 0 to 19).

## 3. Find the leaked files from outside

In production you cannot add print statements first. You look at the process from a second shell.

**Code.** Add these lines to the end of `shop.py` so the process stays alive after the crash:

```python
# --- step 3: stay alive so we can look from outside ---
import time
print("pid:", os.getpid(), flush=True)
time.sleep(30)
```

Then run it in the background and read its fd folder:

```bash
python3 shop.py > shop.log &
PID=$!
sleep 1
ls /proc/$PID/fd | wc -l
ls -l /proc/$PID/fd | grep -c 'order-'
ls -lv /proc/$PID/fd | grep -o 'order-.*' | head -3
```

**Output:**

```text
20
17
order-001.json
order-002.json
order-003.json
```

**Notice:** 17 of the 20 fds point at order files the code finished reading long ago. Files that are still open after their work is done are the signature of a leak.

## 4. Fix it with `with`

**Code.** Delete the step 2 and step 3 blocks and add this instead:

```python
# --- step 4: the fix, `with` closes the file even if json.load raises ---
def handle(order_id):
    with open(f"orders/order-{order_id:03}.json") as f:
        return json.load(f)["amount"]

total = 0.0
for i in range(1, 101):
    total += handle(i)
    if i % 25 == 0:
        print(f"handled {i:3} orders, open fds: {open_fds()}")
print("total amount:", total)
```

**Output:**

```text
soft limit: 20
open fds at start: 3
handled  25 orders, open fds: 3
handled  50 orders, open fds: 3
handled  75 orders, open fds: 3
handled 100 orders, open fds: 3
total amount: 50500.0
```

**Notice:** same limit of 20, five times more orders, and the count never moves from 3. Both runs side by side:

```mermaid
xychart-beta
  title "Open fds vs orders handled (limit = 20)"
  x-axis "orders handled" [0, 5, 10, 15, 17]
  y-axis "open fds" 0 --> 22
  line [3, 8, 13, 18, 20]
  line [3, 3, 3, 3, 3]
```

Top line: the leaky handler reaches the ceiling of 20 at order 17 and crashes on the next one. Bottom line: the `with` handler stays at 3 and keeps going to order 100.

## Common mistake: raising the limit to outrun the leak

The tempting quick fix is a bigger limit. Change `20` to `40` in step 1 and run the leaky version again:

```text
handled 30 orders, open fds: 33
handled 35 orders, open fds: 38
order 38: [Errno 24] Too many open files: 'orders/order-038.json'
```

The crash moved from order 18 to order 38. It did not go away. A busy server may need a higher limit. A leaking one needs a code fix.

## Recap

- Every open file or socket costs one fd, and each process has a ceiling (`ulimit -n`).
- `ls /proc/<pid>/fd | wc -l` counts fds. A count that only ever grows is a leak.
- Close resources with `with` (Go: `defer`, Java: try-with-resources). A bigger limit only delays the crash.

**Try it:** in step 2, delete the line `pending.append(f)`. Predict the fd count at order 100 before you run it. Hint: CPython closes a file the moment nothing refers to it.

## Check yourself

1. Your service has a limit of 1024 fds and leaks one per failed request. 2% of requests fail, at 50 requests per second. Roughly when does it crash?
2. `ls /proc/<pid>/fd | wc -l` shows 900, and most entries are sockets, not files. Is that a leak?

<details><summary>See answers</summary>

1. 50 × 2% = 1 leaked fd per second, so about 1021 seconds, roughly 17 minutes after a restart. A restart that "fixes" the service for 17 minutes is a clue in itself.
2. Not necessarily. A busy server holds one socket per live connection. Take the count again a few minutes later at the same traffic. If it keeps climbing while traffic stays flat, something is not closing its connections.

</details>

**Read more:** later lessons in this series cover OOMKilled and exit code 137, load average versus CPU, and SIGTERM with graceful shutdown. Containers as cgroup-limited processes get a lesson too.

*Next up — Part 6: See an HTTP Request Byte by Byte.*
