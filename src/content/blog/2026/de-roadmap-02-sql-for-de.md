---
title: 'SQL for Data Engineers: Find the Top Customer in Each Country'
description: 'Answer one real business question with JOIN, then a CTE, then a window function, on a 5-row SQLite table. Real output at every step, in about 60 lines of Python.'
date: 2026-07-28
category: Data
tags: [de-roadmap, sql, database]
lang: en
translationKey: de-roadmap-02
series: de-roadmap
cover: images/s02-p02-hero.png
part: 2
---

A manager asks: "Who is our top-spending customer in each country?" You will answer with three SQL tools, one per step: JOIN, CTE, window function. You need basic SELECT, WHERE and GROUP BY, plus Python 3. SQLite ships with Python, so you install nothing.

## What you will build

This is the final answer your query prints: one row per country, with the top customer and their paid total.

```text
country | name | total
SG | Chloe | 25.0
VN | Binh | 70.0
```

Each step shrinks the data until only the answer is left:

```mermaid
flowchart LR
  A["orders: 5 rows<br/>customers: 3 rows"] -- "JOIN + status = 'paid'<br/>→ 4 rows" --> B["paid"]
  B -- "GROUP BY customer<br/>→ 3 rows" --> C["totals<br/>Binh 70, An 50, Chloe 25"]
  C -- "RANK() per country<br/>keep rnk = 1" --> D["answer: 2 rows<br/>SG Chloe, VN Binh"]
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **JOIN** | Glue two tables together on a matching key, such as `orders.customer_id = customers.id`. |
| **CTE** | A named sub-query written with `WITH name AS (...)`. Later steps read it like a table. |
| **Window function** | Computes over a group of rows but keeps every row, unlike `GROUP BY`. |
| **PARTITION BY** | Splits rows into groups for a window function. Here: one group per country. |

## 1. JOIN: put a name and a country on each order

**Input.** Two small tables. Order 105 was cancelled.

| orders.id | customer_id | amount | status |
|---|---|---|---|
| 101 | 1 | 50.0 | paid |
| 102 | 2 | 30.0 | paid |
| 103 | 2 | 40.0 | paid |
| 104 | 3 | 25.0 | paid |
| 105 | 1 | 60.0 | cancelled |

| customers.id | name | country |
|---|---|---|
| 1 | An | VN |
| 2 | Binh | VN |
| 3 | Chloe | SG |

**Code.** Save this as `top_customer.py`. The `show()` helper prints any query as a small table.

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, country TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, amount REAL, status TEXT);
INSERT INTO customers VALUES (1, 'An', 'VN'), (2, 'Binh', 'VN'), (3, 'Chloe', 'SG');
INSERT INTO orders VALUES
  (101, 1, 50.0, 'paid'),
  (102, 2, 30.0, 'paid'),
  (103, 2, 40.0, 'paid'),
  (104, 3, 25.0, 'paid'),
  (105, 1, 60.0, 'cancelled');
""")

def show(sql):
    cur = db.execute(sql)
    print(" | ".join(d[0] for d in cur.description))
    for row in cur:
        print(" | ".join(str(v) for v in row))

# Step 1: put the customer's name and country next to each paid order
show("""
SELECT o.id, c.name, c.country, o.amount
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.status = 'paid'
ORDER BY o.id
""")
```

**Output:**

```text
id | name | country | amount
101 | An | VN | 50.0
102 | Binh | VN | 30.0
103 | Binh | VN | 40.0
104 | Chloe | SG | 25.0
```

**Notice:** 4 rows, not 5. Order 105 is gone because of `status = 'paid'`. Without that filter An would total 110 and win VN by mistake.

## 2. CTE: name the join, then total it per customer

**Code.** Add this to the end of `top_customer.py`. The join from step 1 now has a name, `paid`, and the next query reads it like a table.

```python
# Step 2: name the join, then total it per customer
show("""
WITH paid AS (
  SELECT c.name, c.country, o.amount
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  WHERE o.status = 'paid'
)
SELECT name, country, SUM(amount) AS total
FROM paid
GROUP BY name, country
ORDER BY country, total DESC
""")
```

**Output:**

```text
name | country | total
Chloe | SG | 25.0
Binh | VN | 70.0
An | VN | 50.0
```

**Notice:** Binh's two orders (30 + 40) became one row of 70. We now have one row per customer, but nothing says who is first in each country yet.

## 3. Window function: rank inside each country

**Code.** Add one more step. `totals` is the query from step 2. `ranked` adds a rank that restarts for every country.

```python
# Step 3: rank customers inside each country
show("""
WITH paid AS (
  SELECT c.name, c.country, o.amount
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  WHERE o.status = 'paid'
),
totals AS (
  SELECT name, country, SUM(amount) AS total
  FROM paid
  GROUP BY name, country
),
ranked AS (
  SELECT name, country, total,
         RANK() OVER (PARTITION BY country ORDER BY total DESC) AS rnk
  FROM totals
)
SELECT * FROM ranked ORDER BY country, rnk
""")
```

**Output:**

```text
name | country | total | rnk
Chloe | SG | 25.0 | 1
Binh | VN | 70.0 | 1
An | VN | 50.0 | 2
```

**Notice:** all 3 rows are still here. A window function adds a column and drops nothing. The rank starts again at 1 for VN because of `PARTITION BY country`.

Now replace the last line with `SELECT country, name, total FROM ranked WHERE rnk = 1 ORDER BY country`:

```text
country | name | total
SG | Chloe | 25.0
VN | Binh | 70.0
```

**Notice:** that is the answer from the top of the page. The filter `rnk = 1` works only because `ranked` is its own CTE.

## Common mistake: filtering on the rank in the same SELECT

It looks shorter to do everything in one query:

```python
show("""
SELECT name, country, SUM(amount) AS total,
       RANK() OVER (PARTITION BY country ORDER BY SUM(amount) DESC) AS rnk
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.status = 'paid' AND rnk = 1
GROUP BY name, country
""")
```

**Output:**

```text
Traceback (most recent call last):
  …
sqlite3.OperationalError: misuse of aliased window function rnk
```

**Fix:** `WHERE` runs before window functions are computed, so the rank does not exist yet. Compute it in a CTE, then filter in the outer query, as step 3 does.

## Recap

- JOIN brings the columns together. Filter bad rows, such as cancelled orders, at this step.
- CTEs give each step a name, so the query reads from top to bottom.
- `RANK() OVER (PARTITION BY ...)` ranks within groups and keeps every row. Filter the rank one level up.

**Try it:** change order 101 to `70.0`, so An and Binh tie. Predict how many VN rows `rnk = 1` returns, then run it. Next, swap `RANK()` for `ROW_NUMBER()` and predict again.

## Check yourself

1. Why does step 1 filter on `status = 'paid'` before totalling, and not after?
2. Why can't `GROUP BY country` with `MAX(total)` replace the window function?
3. Your SQLite raises `near "(": syntax error` on `OVER (`. What is the likely cause?

<details><summary>See answers</summary>

1. After `SUM()` the status is gone: An's row would already be 110. Rows must be filtered before they are added up.
2. `MAX(total)` gives you 70 for VN but not the name that owns it. The window function keeps the whole row, so you get the name and the total together.
3. The SQLite library is older than 3.25, the version that added window functions. Check with `python3 -c "import sqlite3; print(sqlite3.sqlite_version)"`.

</details>

**Read more:** join fan-out (totals that double), `NOT IN` with NULLs, running totals and `LAG`, and conditional aggregation with `FILTER` each get their own lesson later.

*Next up — Part 3: Python for Data Engineers: a Daily Job You Can Safely Re-run.*
