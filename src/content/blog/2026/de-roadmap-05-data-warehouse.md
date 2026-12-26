---
title: 'Bronze, Silver, Gold: Build a Three-Layer Warehouse in SQLite'
description: 'Land raw orders in date partitions, dedupe them into a clean table, aggregate daily revenue, then delete the clean layers and rebuild them from raw. Python stdlib only, real output at every step.'
date: 2026-07-31
category: Data
tags: [de-roadmap, warehouse, lakehouse, dbt]
lang: en
translationKey: de-roadmap-05
series: de-roadmap
cover: images/s02-p05-hero.png
part: 5
runnable: true
---

Most warehouses split data into three layers: raw, clean, and business-ready. In this lesson you build all three in SQLite with one small orders dataset. You will also delete two layers on purpose and get them back. You need basic Python and SQL. Part 4's star schema helps but is not required.

## What you will build

Five raw rows go in. Two of them are copies of the same orders. One clean revenue table comes out:

```mermaid
flowchart LR
  B["bronze_orders<br/>5 rows, all text<br/>1001 sent twice<br/>1002 pending → shipped"]
  S["silver_orders<br/>3 rows, typed<br/>1001 · 1002 · 1003"]
  G["gold_daily_revenue<br/>03-01: 2 orders, 200.0<br/>03-02: 1 order, 45.5"]
  B -- "cast + keep latest per order_id" --> S
  S -- "status = 'shipped', group by day" --> G
```

At the end of the lesson, the script prints this after rebuilding silver and gold from bronze:

```text
bronze_orders        5 rows
silver_orders        3 rows
gold_daily_revenue   2 rows
   ('2026-03-01', 2, 200.0)
   ('2026-03-02', 1, 45.5)
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Bronze** | Rows exactly as they arrived, plus a note of when. Never edited, never rebuilt. |
| **Silver** | Typed and deduplicated: one row means one order. Rebuilt from bronze at any time. |
| **Gold** | Business numbers such as daily revenue. Rebuilt from silver at any time. |
| **Partition** | A slice of a table owned by one value, here the load date. A re-run replaces only its own slice. |

## 1. Bronze: land each night into its own partition

**Input.** Two nightly batches arrive from the shop app. Night 2 re-sends order 1001 and reports that order 1002 has shipped. Then the scheduler retries night 2.

```mermaid
flowchart LR
  N1["night 1 batch<br/>1001 shipped<br/>1002 pending"] -- "2 rows" --> P1["partition 2026-03-01<br/>2 rows"]
  N2["night 2 batch<br/>1001 shipped (re-sent)<br/>1002 shipped<br/>1003 shipped"] -- "3 rows" --> P2["partition 2026-03-02<br/>3 rows"]
  R["retry of night 2"] -- "DELETE slice, insert 3 rows" --> P2
```

**Code.** Save this as `medallion.py`. Every column is `TEXT`, because bronze stores exactly what the source sent.

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.execute("""CREATE TABLE bronze_orders (
  order_id TEXT, customer TEXT, amount TEXT, order_date TEXT, status TEXT,
  _load_date TEXT)""")   # the partition column: which night loaded the row

def land(load_date, rows):
    db.execute("DELETE FROM bronze_orders WHERE _load_date = ?", (load_date,))
    db.executemany("INSERT INTO bronze_orders VALUES (?, ?, ?, ?, ?, ?)",
                   [r + (load_date,) for r in rows])
    print(f"landed {len(rows)} row(s) into partition {load_date}")

def show(sql):
    for row in db.execute(sql):
        print("  ", row)

night1 = [("1001", "C1", "120.00", "2026-03-01", "shipped"),
          ("1002", "C2", "80.00",  "2026-03-01", "pending")]
night2 = [("1001", "C1", "120.00", "2026-03-01", "shipped"),   # re-sent by the source
          ("1002", "C2", "80.00",  "2026-03-01", "shipped"),   # status changed
          ("1003", "C1", "45.50",  "2026-03-02", "shipped")]

land("2026-03-01", night1)
land("2026-03-02", night2)
land("2026-03-02", night2)   # the scheduler retried night 2
show("SELECT _load_date, count(*) FROM bronze_orders GROUP BY _load_date")
```

**Output:**

```text
landed 2 row(s) into partition 2026-03-01
landed 3 row(s) into partition 2026-03-02
landed 3 row(s) into partition 2026-03-02
   ('2026-03-01', 2)
   ('2026-03-02', 3)
```

**Notice:** the retry left partition `2026-03-02` at 3 rows. Without the `DELETE` line it shows 6. SQLite has no real partitions, so a column stands in for one. A warehouse stores each slice as its own folder or file group.

## 2. Silver: one row per order, with real types

**Input.** The 5 bronze rows from step 1.

**Code.** Add to `medallion.py`. `ROW_NUMBER()` numbers each order's copies, newest load first, and we keep number 1.

```python
def build_silver():
    db.executescript("""
    DROP TABLE IF EXISTS silver_orders;
    CREATE TABLE silver_orders AS
    SELECT order_id, customer,
           CAST(round(CAST(amount AS REAL) * 100) AS INTEGER) AS amount_cents,
           order_date, status
    FROM (SELECT *, ROW_NUMBER() OVER (
            PARTITION BY order_id ORDER BY _load_date DESC) AS rn
          FROM bronze_orders)
    WHERE rn = 1;""")

build_silver()
show("SELECT * FROM silver_orders ORDER BY order_id")
```

**Output:**

```text
   ('1001', 'C1', 12000, '2026-03-01', 'shipped')
   ('1002', 'C2', 8000, '2026-03-01', 'shipped')
   ('1003', 'C1', 4550, '2026-03-02', 'shipped')
```

**Notice:** order 1002 says `shipped`, because the later load won. Money became integer cents (`12000`) so sums never pick up float rounding errors.

## 3. Gold: define revenue once

**Input.** The 3 silver rows from step 2.

**Code.** Add:

```python
def build_gold():
    db.executescript("""
    DROP TABLE IF EXISTS gold_daily_revenue;
    CREATE TABLE gold_daily_revenue AS
    SELECT order_date, count(*) AS orders, sum(amount_cents) / 100.0 AS revenue
    FROM silver_orders
    WHERE status = 'shipped'          -- the one place "revenue" is defined
    GROUP BY order_date;""")

build_gold()
show("SELECT * FROM gold_daily_revenue ORDER BY order_date")
```

**Output:**

```text
   ('2026-03-01', 2, 200.0)
   ('2026-03-02', 1, 45.5)
```

**Notice:** the `WHERE status = 'shipped'` line is the whole business rule for "revenue". Dashboards read this table, so they all get the same number.

## 4. Delete silver and gold, then rebuild them

**Input.** A bad deploy drops both derived tables. Bronze is untouched.

![Layers are contracts: bronze is evidence and never rebuilt; silver and gold are derived, so a re-run restores them.](images/s02-p05-concept1.png)

**Code.** Add:

```python
# A bad deploy drops silver and gold. Rebuild both from bronze.
db.executescript("DROP TABLE silver_orders; DROP TABLE gold_daily_revenue;")
build_silver()
build_gold()
for t in ("bronze_orders", "silver_orders", "gold_daily_revenue"):
    print(f"{t:20} {db.execute(f'SELECT count(*) FROM {t}').fetchone()[0]} rows")
show("SELECT * FROM gold_daily_revenue ORDER BY order_date")
```

**Output:**

```text
bronze_orders        5 rows
silver_orders        3 rows
gold_daily_revenue   2 rows
   ('2026-03-01', 2, 200.0)
   ('2026-03-02', 1, 45.5)
```

**Notice:** same numbers as step 3. Only bronze must be protected. Everything above it is a function of bronze, so a bug in silver costs you one re-run and no data.

## Common mistake: a dashboard that reads bronze

Someone builds a quick revenue chart straight from the raw table:

```python
show("""SELECT order_date, count(*), sum(CAST(amount AS REAL))
        FROM bronze_orders WHERE status = 'shipped' GROUP BY order_date""")
```

**Output:**

```text
   ('2026-03-01', 3, 320.0)
   ('2026-03-02', 1, 45.5)
```

March 1 shows 320.0 instead of 200.0, because order 1001 is counted twice. **Fix:** dashboards read gold only. Bronze is for pipelines and debugging.

## Recap

- Bronze keeps what arrived, as text, in one partition per load date. A re-run replaces its own slice.
- Silver casts types and keeps the latest copy of each key. Gold holds each business rule once.
- Silver and gold can always be rebuilt from bronze, so bronze is the only layer to protect.

**Try it:** change `ORDER BY _load_date DESC` to `ASC` in `build_silver()`. Predict order 1002's status and March 1 revenue, then run it.

## Check yourself

1. A teammate fixes a misspelled customer code while loading into bronze. Why is that a problem?
2. Night 2 is retried after the `DELETE` ran but before the `INSERT` finished. What does bronze hold afterwards?

<details><summary>See answers</summary>

1. Bronze is the evidence. When a gold number looks wrong, bronze tells you whether the source sent bad data or your code broke it. The fix belongs in silver, where cleaning is the job.
2. Exactly the 3 rows of night 2. The retry deletes whatever is in the `2026-03-02` slice, half-written or not, and inserts the full batch again.

</details>

**Read more:** model naming (`stg_`, `int_`, `fct_`) and quality gates that fail the pipeline get their own lessons later. So do incremental models with a late-data lookback.

*Next up — Part 6: ETL vs ELT: Copy Only What Changed, Every Night.*
