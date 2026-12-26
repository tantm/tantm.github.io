---
title: 'Python for Data Engineers: a Daily Job You Can Safely Re-run'
description: 'Turn a one-off script that doubles its output on every run into a CLI job that takes --run-date, owns one partition, and gives the same files no matter how often it runs. Python stdlib only, real output at every step.'
date: 2026-07-29
category: Data
tags: [de-roadmap, python, data-engineer]
lang: en
translationKey: de-roadmap-03
series: de-roadmap
part: 3
---

A scheduler will run your script again: a retry, a backfill, someone clicking twice. In this lesson you turn a fragile script into a job that takes a `--run-date` and writes exactly one partition. Every run produces the same files. You need basic Python and a terminal.

## What you will build

At the end you run a two-day backfill, fix a wrong amount in the source, and run the backfill again. Files and row counts stay the same. Only the corrected value changes.

```text
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
run_date=2026-03-02: wrote 2 rows to out/order_date=2026-03-02/part.csv
 4 out/order_date=2026-03-01/part.csv
 3 out/order_date=2026-03-02/part.csv
 7 total
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Run date** | The day of data a run is responsible for. It is a parameter, not today's clock. |
| **Partition** | One folder per run date, such as `out/order_date=2026-03-01/`. |
| **Idempotent job** | Running it twice with the same input gives the same output as running it once. |
| **Atomic write** | Write to a temp file, then swap it in with one rename. Readers never see half a file. |
| **Backfill** | Re-running the job for past dates, usually in a loop. |

## 1. The fragile version: every run doubles the file

**Input.** `orders.csv`, five orders over two days:

| order_id | order_date | amount |
|---|---|---|
| 1 | 2026-03-01 | 10.0 |
| 2 | 2026-03-01 | 20.0 |
| 3 | 2026-03-01 | 30.0 |
| 4 | 2026-03-02 | 40.0 |
| 5 | 2026-03-02 | 15.0 |

**Code.** This is how most first scripts look. Save it as `job_v0.py`:

```python
import csv, os
from datetime import date

today = date.today().isoformat()          # the run date is "discovered"
os.makedirs("out", exist_ok=True)
with open("orders.csv", newline="") as src, open("out/sales.csv", "a", newline="") as dst:
    rows = list(csv.DictReader(src))
    w = csv.writer(dst)
    for r in rows:
        w.writerow([today, r["order_id"], r["amount"]])
print(f"{today}: appended {len(rows)} rows")
```

Run it twice, as a scheduler retry would:

```bash
python3 job_v0.py; python3 job_v0.py; wc -l out/sales.csv
```

**Output:**

```text
2026-12-26: appended 5 rows
2026-12-26: appended 5 rows
10 out/sales.csv
```

**Notice:** 5 orders became 10 lines. The script also stamps them `2026-12-26`, the day it ran, so it cannot redo March 1 even if you ask it to.

## 2. One run owns one partition

Two changes fix both problems. The date comes from the command line. The job **replaces** its own partition instead of appending.

```mermaid
flowchart LR
  A["orders.csv<br/>5 rows"] -- "--run-date 2026-03-01<br/>3 rows" --> B["out/order_date=2026-03-01/<br/>part.csv"]
  A -- "--run-date 2026-03-02<br/>2 rows" --> C["out/order_date=2026-03-02/<br/>part.csv"]
```

**Code.** Save as `job.py`:

```python
import argparse, csv, os, sys
from datetime import date

def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--run-date", required=True, type=date.fromisoformat)
    day = p.parse_args().run_date.isoformat()

    with open("orders.csv", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r["order_date"] == day]

    part = f"out/order_date={day}"            # the slice this run owns
    os.makedirs(part, exist_ok=True)
    tmp = f"{part}/part.csv.tmp"
    with open(tmp, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["order_id", "amount"])
        w.writeheader()
        for r in rows:
            w.writerow({"order_id": r["order_id"], "amount": r["amount"]})
    os.replace(tmp, f"{part}/part.csv")       # swap in one step
    print(f"run_date={day}: wrote {len(rows)} rows to {part}/part.csv")
    return 0

if __name__ == "__main__":
    sys.exit(main())
```

Run the same date twice, then list what is on disk:

```bash
python3 job.py --run-date 2026-03-01
python3 job.py --run-date 2026-03-01
find out -type f | sort
cat out/order_date=2026-03-01/part.csv
```

**Output:**

```text
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
out/order_date=2026-03-01/part.csv
order_id,amount
1,10.0
2,20.0
3,30.0
```

**Notice:** the second run wrote the same 3 rows into the same file. Only one file exists and no `.tmp` is left over, because `os.replace` renamed it into place.

## 3. Backfill, fix the source, backfill again

**Input.** First a backfill of both days. Then the shop corrects order 2 from `20.0` to `25.0` in `orders.csv`, and you re-run the same loop.

**Code.**

```bash
for d in 2026-03-01 2026-03-02; do python3 job.py --run-date $d; done
wc -l out/*/part.csv
sed -i 's/^2,2026-03-01,20.0/2,2026-03-01,25.0/' orders.csv
for d in 2026-03-01 2026-03-02; do python3 job.py --run-date $d; done
wc -l out/*/part.csv
cat out/order_date=2026-03-01/part.csv
```

**Output** (the first loop is cut, it prints the same lines):

```text
…
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
run_date=2026-03-02: wrote 2 rows to out/order_date=2026-03-02/part.csv
 4 out/order_date=2026-03-01/part.csv
 3 out/order_date=2026-03-02/part.csv
 7 total
order_id,amount
1,10.0
2,25.0
3,30.0
```

**Notice:** 7 lines before and after (5 rows plus 2 headers). The re-run picked up `25.0` without adding a row, so fixing bad data is just "run that date again".

## Common mistake: writing the real file in place

Skip the temp file, and a crash halfway leaves a partition that looks fine but is short.

```python
import csv

path = "out/order_date=2026-03-01/part.csv"
with open(path, "w", newline="") as f:       # BUG: writes the real file in place
    w = csv.writer(f)
    w.writerow(["order_id", "amount"])
    w.writerow(["1", "10.0"])
    raise MemoryError("killed halfway")      # the node runs out of memory
```

**Output** (traceback, then the file on disk):

```text
MemoryError: killed halfway
order_id,amount
1,10.0
```

**Fix:** write to `part.csv.tmp` and `os.replace` it, as `job.py` does. A crash then leaves the old file untouched, and re-running `--run-date 2026-03-01` restores all 3 rows.

## Recap

- Take the run date as a parameter. Never read it from the clock inside the job.
- Each run replaces its own partition. Appending is what breaks re-runs.
- Write to a temp file and rename, so a crash never leaves half a partition.

**Try it:** change `os.replace(tmp, ...)` so the job opens `part.csv` with mode `"a"` instead. Predict the `wc -l` total after running the step 3 loop twice, then run it.

## Check yourself

1. The scheduler calls `python3 job.py --run-date 2026-03-32`. What happens, and why does the scheduler care?
2. Order 6 for `2026-03-01` arrives late, on March 5. What do you run?

<details><summary>See answers</summary>

1. `argparse` rejects the date: `invalid fromisoformat value: '2026-03-32'`, and the process exits with code `2`. A non-zero exit code is how the scheduler knows to mark the run failed and retry or alert.
2. `python3 job.py --run-date 2026-03-01`. The partition is rebuilt with 4 rows and March 2 is not touched.

</details>

**Read more:** later lessons cover pinning the environment with a lockfile and typed parsing at the input border. Tests on small fixture data and the pandas → Arrow → DuckDB → Spark path get their own lessons too.

*Next up — Part 4: Data Modeling: Turn Six App Tables into a Star Schema.*
