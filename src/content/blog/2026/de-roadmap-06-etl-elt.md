---
title: 'ETL vs ELT: Copy Only What Changed, Every Night'
description: 'Build a nightly batch load that copies only new and edited rows, survives an accidental re-run, and never silently loses data. 40 lines of Python, real output at every step.'
date: 2026-08-01
category: Data
tags: [de-roadmap, etl, pipeline, data-engineer]
lang: en
translationKey: de-roadmap-06
series: de-roadmap
part: 6
runnable: true
---

Every night, a pipeline copies yesterday's orders from the app database into the warehouse. By the end of this lesson you will have built one that copies **only the rows that changed**. Running it twice by mistake will be safe. You need basic Python and SQL.

## What you will build

Here is what you will run at the end. Night 1 copies everything. Night 2 copies only the 2 rows that changed. The accidental re-run doubles nothing.

```text
window (1970-01-01 00:00 → 2026-03-01 23:59]: loaded 3 row(s)
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
rows in target: 4
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **ETL** | Extract, Transform, Load: clean the data *before* it reaches the warehouse. |
| **ELT** | Extract, Load, Transform: copy raw data first, clean it *inside* the warehouse with SQL. |
| **Incremental extract** | Copy only the rows changed since the last run. |
| **Watermark** | A saved timestamp: "I have copied everything up to here." |
| **Idempotent load** | Loading the same rows twice gives the same table as loading them once. |

## 1. ETL or ELT: pick ELT by default

The only difference is **where the cleaning happens**.

```mermaid
flowchart LR
  A[(App DB)] -- "raw: id=1, amount='10.00 USD'" --> B[Warehouse<br/>raw table]
  B -- "SQL: amount = 10.0" --> C[Warehouse<br/>clean table]
```

ELT is the usual default. Warehouse compute is cheap, and the raw copy lets you re-clean later when you find a bug.

Use ETL only when data **must not land raw**. Example: masking ID-card numbers before they leave the source, because the law requires it.

## 2. Night 1: copy rows inside a time window

**Input.** The source table has 3 orders:

| id | amount | updated_at |
|---|---|---|
| 1 | 10.0 | 2026-03-01 09:00 |
| 2 | 20.0 | 2026-03-01 10:00 |
| 3 | 30.0 | 2026-03-01 11:00 |

**Code.** Save this as `pipeline.py`. The `run()` function copies rows whose `updated_at` falls inside the window `(watermark, now]`.

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE source (id INTEGER PRIMARY KEY, amount REAL, updated_at TEXT);
CREATE TABLE target (id INTEGER PRIMARY KEY, amount REAL, updated_at TEXT);
INSERT INTO source VALUES
  (1, 10.0, '2026-03-01 09:00'),
  (2, 20.0, '2026-03-01 10:00'),
  (3, 30.0, '2026-03-01 11:00');
""")

def show(table):
    for row in db.execute(f"SELECT * FROM {table} ORDER BY id"):
        print("  ", row)

def run(watermark, now):
    rows = db.execute(
        "SELECT id, amount, updated_at FROM source "
        "WHERE updated_at > ? AND updated_at <= ?", (watermark, now)
    ).fetchall()
    db.executemany("INSERT OR REPLACE INTO target VALUES (?, ?, ?)", rows)
    print(f"window ({watermark} → {now}]: loaded {len(rows)} row(s)")
    return now   # the new watermark, saved only after the load succeeded

# Night 1: nothing loaded yet
wm = run("1970-01-01 00:00", "2026-03-01 23:59")
show("target")
```

**Output:**

```text
window (1970-01-01 00:00 → 2026-03-01 23:59]: loaded 3 row(s)
   (1, 10.0, '2026-03-01 09:00')
   (2, 20.0, '2026-03-01 10:00')
   (3, 30.0, '2026-03-01 11:00')
```

**Notice:** `run()` returns `now`. That value becomes the next watermark.

## 3. Night 2: only the changes travel

**Input.** During day 2, someone edits order 1 and a new order 4 arrives:

```mermaid
flowchart LR
  S["Source after day 2<br/>id=1 amount 99 (edited 03-02)<br/>id=2 unchanged<br/>id=3 unchanged<br/>id=4 amount 40 (new 03-02)"]
  S -- "updated_at > 03-01 23:59<br/>→ only id=1, id=4" --> T[(Target)]
```

**Code.** Add these lines to the end of `pipeline.py`:

```python
# During day 2: row 1 is edited, row 4 is created
db.execute("UPDATE source SET amount = 99.0, updated_at = '2026-03-02 08:00' WHERE id = 1")
db.execute("INSERT INTO source VALUES (4, 40.0, '2026-03-02 09:00')")

# Night 2: only the changes travel
wm = run(wm, "2026-03-02 23:59")
show("target")
```

**Output:**

```text
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
   (1, 99.0, '2026-03-02 08:00')
   (2, 20.0, '2026-03-01 10:00')
   (3, 30.0, '2026-03-01 11:00')
   (4, 40.0, '2026-03-02 09:00')
```

**Notice:** 2 rows moved, not 4. Row 1 now shows `99.0`, because we filter on `updated_at`. If we filtered on a `created_at` column, the edit would never arrive.

## 4. Re-run by accident: nothing doubles

Schedulers retry. People click "run" twice. Your load must survive that.

**Code.** Add:

```python
# Re-run night 2 by accident: nothing changes
run("2026-03-01 23:59", "2026-03-02 23:59")
print("rows in target:", db.execute("SELECT count(*) FROM target").fetchone()[0])
```

**Output:**

```text
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
rows in target: 4
```

**Notice:** the same 2 rows loaded again, yet the table still has 4 rows. `INSERT OR REPLACE` overwrites by primary key. A plain `INSERT` would fail here, or in a table without a key, store duplicate orders.

## Common mistake: saving the watermark too early

If you save the watermark **before** the load, a crash loses data with no error.

<!-- norun -->
```python
def run_wrong(now):
    rows = db.execute("SELECT * FROM source WHERE updated_at > ? AND updated_at <= ?",
                      (saved["wm"], now)).fetchall()
    saved["wm"] = now                      # BUG: saved before the load
    raise ConnectionError("warehouse timeout")
    db.executemany("INSERT OR REPLACE INTO target VALUES (?, ?, ?)", rows)
```

**Output** (order 5 was created on 03-03):

```text
night 3 failed: warehouse timeout
saved watermark: 2026-03-03 23:59
night 4 will look for rows after it: 0 found → row 5 is never loaded
```

**Fix:** save the watermark as the last step, as `run()` does by returning `now` after the load.

## Recap

- ELT by default. Use ETL only when raw data must not land.
- Incremental extract = filter on `updated_at` inside the window `(watermark, now]`.
- Upsert by key so re-runs are safe. Save the watermark only after the load succeeds.

**Try it:** before running, predict the output if you change `INSERT OR REPLACE` to `INSERT` in `run()`. Then run it and check.

## Check yourself

1. Order 2 is edited, but the app forgets to update `updated_at`. What does night 3 copy?
2. Your job crashed on 03-03 and the watermark was saved correctly. What do you run to recover?

<details><summary>See answers</summary>

1. Nothing for order 2. Its `updated_at` is still `03-01`, outside the window, so the warehouse keeps the old amount. Fix the app, or add a weekly full compare of source and target.
2. Just run the job again with the same window. The watermark still says `03-02 23:59`, and the upsert makes a repeated load harmless.

</details>

**Read more:** backfilling months of history and sorting failures into "retry" versus "wake a human" each get their own lesson later in the series.

*Next up — Part 7: Apache Spark: When Pandas Isn't Enough.*
