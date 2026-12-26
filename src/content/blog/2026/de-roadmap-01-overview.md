---
title: 'The Data Engineer Roadmap: Your First Pipeline, from Messy CSV to One Answer'
description: 'Lesson one of the series: load a 6-row messy CSV into SQLite, clean it, and answer "revenue by country" in about 35 lines of Python. Then see which part of the roadmap deepens each step.'
date: 2026-07-27
category: Data
tags: [de-roadmap, data-engineer, career]
lang: en
translationKey: de-roadmap-01
series: de-roadmap
part: 1
cover: images/de-roadmap.png
---

A Data Engineer turns messy files into tables people can trust. In this first lesson you build the smallest real pipeline: raw CSV in, clean table, one business answer out. Then you see which part of the series grows each step. You need Python 3 and basic SQL.

## What you will build

A shop exports 6 order rows. One row is a duplicate, one has no amount, and one country is typed `vn `. Your pipeline prints the correct revenue per country:

```text
revenue by country:
   ('SG', 2, 65.0)
   ('VN', 2, 80.0)
```

Every pipeline in this series has the same three stages:

```mermaid
flowchart LR
  A["orders.csv<br/>6 rows, all text<br/>1002 twice, 1004 no amount"] -- "csv.DictReader<br/>→ 6 rows, unchanged" --> B["raw_orders<br/>6 rows"]
  B -- "DISTINCT, TRIM, CAST<br/>drop blank amount" --> C["clean_orders<br/>4 rows"]
  C -- "GROUP BY country" --> D["answer<br/>SG 65.0, VN 80.0"]
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Pipeline** | Code that moves data from a source to a place where people use it, the same way every run. |
| **Raw layer** | An exact copy of the source, kept so you can rebuild everything later. |
| **Clean layer** | One row per real thing, with proper types and spelling. |
| **Re-runnable** | Running the pipeline twice gives the same result as running it once. |

## 1. Land the raw file untouched

**Input.** Save this as `orders.csv`. Order 1002 was exported twice. Order 1004 has no amount.

```text
order_id,country,amount,ordered_at
1001,VN,50.00,2026-03-01
1002,vn ,30.00,2026-03-01
1002,vn ,30.00,2026-03-01
1003,SG,25.00,2026-03-02
1004,VN,,2026-03-02
1005,SG,40.00,2026-03-02
```

**Code.** Save this as `pipeline.py`. It copies every row into SQLite as text, with no fixes.

```python
import csv, sqlite3

db = sqlite3.connect("shop.db")
db.executescript("""
DROP TABLE IF EXISTS raw_orders;
CREATE TABLE raw_orders (order_id TEXT, country TEXT, amount TEXT, ordered_at TEXT);
""")

with open("orders.csv", newline="") as f:
    rows = [tuple(r.values()) for r in csv.DictReader(f)]
db.executemany("INSERT INTO raw_orders VALUES (?, ?, ?, ?)", rows)
db.commit()

def show(sql):
    for row in db.execute(sql):
        print("  ", row)

print("raw_orders:", len(rows), "rows")
show("SELECT * FROM raw_orders")
```

**Output:**

```text
raw_orders: 6 rows
   ('1001', 'VN', '50.00', '2026-03-01')
   ('1002', 'vn ', '30.00', '2026-03-01')
   ('1002', 'vn ', '30.00', '2026-03-01')
   ('1003', 'SG', '25.00', '2026-03-02')
   ('1004', 'VN', '', '2026-03-02')
   ('1005', 'SG', '40.00', '2026-03-02')
```

**Notice:** the duplicate and the trailing space in `'vn '` are still there. The raw layer keeps the evidence. Part 5 turns this into a proper bronze layer.

## 2. Build the clean table

**Code.** Add this to the end of `pipeline.py`:

```python
db.executescript("""
DROP TABLE IF EXISTS clean_orders;
CREATE TABLE clean_orders AS
SELECT DISTINCT
  CAST(order_id AS INTEGER)     AS order_id,
  UPPER(TRIM(country))          AS country,
  CAST(amount AS REAL)          AS amount,
  ordered_at
FROM raw_orders
WHERE amount <> '';
""")
print("clean_orders:", db.execute("SELECT count(*) FROM clean_orders").fetchone()[0], "rows")
show("SELECT * FROM clean_orders ORDER BY order_id")
```

**Output:**

```text
clean_orders: 4 rows
   (1001, 'VN', 50.0, '2026-03-01')
   (1002, 'VN', 30.0, '2026-03-01')
   (1003, 'SG', 25.0, '2026-03-02')
   (1005, 'SG', 40.0, '2026-03-02')
```

**Notice:** 6 rows became 4. `DISTINCT` removed the copy of 1002, and the `WHERE` dropped 1004. In real work you would log that dropped row instead of losing it. That is the topic of Part 12.

## 3. Answer the question, then run it again

**Code.** Add the last three lines:

```python
print("revenue by country:")
show("""SELECT country, count(*) AS orders, sum(amount) AS revenue
        FROM clean_orders GROUP BY country ORDER BY country""")
```

**Output** of a second `python3 pipeline.py`, sample rows trimmed:

```text
raw_orders: 6 rows
clean_orders: 4 rows
revenue by country:
   ('SG', 2, 65.0)
   ('VN', 2, 80.0)
```

**Notice:** the second run still says 6 raw rows, not 12. Each table is dropped and rebuilt, so a retry cannot double anything. Parts 3 and 6 make this hold for a job that runs every night.

## Common mistake: answering from the raw table

The quick way skips the clean layer:

```python
for row in db.execute("""SELECT country, count(*), sum(amount)
        FROM raw_orders GROUP BY country ORDER BY country"""):
    print("  ", row)
```

**Output:**

```text
   ('SG', 2, 65.0)
   ('VN', 2, 50.0)
   ('vn ', 2, 60.0)
```

Vietnam splits into two groups, order 1002 counts twice, and the empty 1004 counts as an order. **Fix:** reports read the clean table only.

## The map: where each step goes next

The rest of the series takes this 35-line script and grows one stage at a time.

```mermaid
flowchart LR
  A["Stage A, Parts 2–4<br/>query 6 rows well<br/>top customer per country"] --> B["Stage B, Parts 5–8<br/>same job every night<br/>only changed rows move"]
  B --> C["Stage C, Parts 9–12<br/>millions of rows, events per second<br/>tests catch order 1004"]
  C --> D["Stage D, Parts 13–14<br/>who owns clean_orders<br/>what it costs"]
```

| Part | Title | You will be able to |
|---|---|---|
| 2 | SQL for Data Engineers: Find the Top Customer in Each Country | rank rows inside groups with JOIN, CTE and a window function |
| 3 | Python for Data Engineers: a Daily Job You Can Safely Re-run | run a job per date, as often as you like, with the same files |
| 4 | Data Modeling: Turn Six App Tables into a Star Schema | cut a revenue query from 5 joins to 2 |
| 5 | Bronze, Silver, Gold: Build a Three-Layer Warehouse in SQLite | delete the clean layers and rebuild them from raw |
| 6 | ETL vs ELT: Copy Only What Changed, Every Night | load only new and edited rows, safe to re-run |
| 7 | Apache Spark: When Pandas Isn't Enough | process data too big for one machine |
| 8 | Orchestration with Airflow: DAGs Done Right | schedule and retry jobs without you awake |
| 9 | Data Lake & Lakehouse: Parquet, Iceberg, Delta | store tables as files with warehouse guarantees |
| 10 | Streaming Foundations with Kafka | move events as they happen |
| 11 | Stream Processing: Flink & Friends | compute over windows of live events |
| 12 | Data Quality & Testing: Trust Your Pipelines | stop bad rows before reports see them |
| 13 | Governance, Catalog & Infra for Data Teams | know who can read a table and where it came from |
| 14 | Thinking Like a Senior Data Engineer | choose trade-offs on cost, risk and team time |

## Recap

- A pipeline has three stages: land raw, clean, answer.
- Keep the raw copy untouched. Reports read only the clean table.
- Drop-and-rebuild makes this small pipeline safe to re-run.

**Try it:** add the row `1006,sg,15.00,2026-03-02` to the CSV. Predict the answer for SG before you run it.

## Check yourself

1. Why does step 1 store `amount` as `TEXT` instead of `REAL`?
2. The source sends 1002 again next week with amount `35.00`. What does `DISTINCT` do with it?

<details><summary>See answers</summary>

1. So the raw layer is an exact copy. A blank or a value like `'30 USD'` lands as is, and the clean step decides what to do with it.
2. It keeps both rows, because they differ in `amount`. Order 1002 is then counted twice. Keeping only the latest row per `order_id` is what Part 5 teaches.

</details>

**Read more:** how the role differs from analyst and data scientist, and a skills-by-level table, will get their own career post later in the series.

*Next up — Part 2: SQL for Data Engineers: Find the Top Customer in Each Country.*
