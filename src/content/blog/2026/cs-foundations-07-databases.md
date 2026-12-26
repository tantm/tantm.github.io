---
title: 'Databases: Make a Slow Query Fast with One Index'
description: 'Find a customer by email in 100,000 rows. Read the query plan, add one index, watch SCAN turn into SEARCH and 2.9 ms drop to 0.002 ms. Then see the small change that silently undoes it.'
date: 2026-08-01
category: Developer
tags: [cs-foundations, database, sql]
lang: en
translationKey: cs-foundations-07
series: cs-foundations
cover: images/s01-p07-hero.png
part: 7
runnable: true
---

A login page looks up one customer by email. With 100,000 customers and no index, every login reads the whole table. You will ask the database why a query is slow and fix it with one index. Then you will see the common mistake that breaks the fix. You need basic Python and SQL.

## What you will build

Here is the output at the end of step 3. Same query, same answer. The plan changes from `SCAN` to `SEARCH`, and each lookup becomes over 1,000 times faster.

```text
rows: 100000
2.918 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
plan: SCAN customers
plan: SEARCH customers USING INDEX idx_email (email=?)
0.002 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Full table scan** | The database reads every row and checks each one. |
| **Index** | A separate sorted copy of one column, with a pointer back to each row. |
| **B-tree** | The tree shape an index is stored in: a few page reads reach any value. |
| **Query plan** | The database's chosen strategy for a query. `EXPLAIN QUERY PLAN` prints it. |
| **Expression index** | An index on a computed value, such as `lower(email)`. |

## 1. Measure the slow lookup

**Input.** A `customers` table with 100,000 rows. Half the emails were typed with capitals:

| id | email | city |
|---|---|---|
| 1 | user1@shop.test | Da Nang |
| 2 | User2@Shop.test | Hue |
| 3 | user3@shop.test | Can Tho |
| … | … | … |
| 99999 | user99999@shop.test | Can Tho |

**Code.** Save this as `index_lab.py`. The `timed()` helper runs a query 100 times and prints the average time.

```python
import sqlite3, time

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT, city TEXT)")
cities = ["Hanoi", "Da Nang", "Hue", "Can Tho"]
db.executemany(
    "INSERT INTO customers VALUES (?, ?, ?)",
    [(i, f"user{i}@shop.test" if i % 2 else f"User{i}@Shop.test", cities[i % 4])
     for i in range(1, 100_001)],
)

def timed(sql, arg, runs=100):
    start = time.perf_counter()
    for _ in range(runs):
        row = db.execute(sql, (arg,)).fetchone()
    ms = (time.perf_counter() - start) * 1000 / runs
    print(f"{ms:.3f} ms per lookup -> {row}")

LOOKUP = "SELECT * FROM customers WHERE email = ?"
print("rows:", db.execute("SELECT count(*) FROM customers").fetchone()[0])
timed(LOOKUP, "user99999@shop.test")
```

**Output:**

```text
rows: 100000
2.918 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
```

**Notice:** about 3 ms to find one row. Your number will differ, but it grows with the table. At 10 million rows it would be about 300 ms per login.

## 2. Ask the database why: SCAN

**Code.** Add a `plan()` helper to the end of `index_lab.py`:

```python
def plan(sql):
    for row in db.execute("EXPLAIN QUERY PLAN " + sql, ("x",)):
        print("plan:", row[3])

plan(LOOKUP)
```

**Output:**

```text
plan: SCAN customers
```

**Notice:** `SCAN customers` means a full table scan. The database has no faster path, so it compares the email of all 100,000 rows.

## 3. Add an index: SEARCH

The index stores every email in sorted order. The database walks down the tree instead of reading the table:

```mermaid
flowchart LR
  Q["WHERE email = 'user99999@shop.test'"]
  Q -- "no index: SCAN" --> S["read row 1, row 2 … row 100,000<br/>1 match · 2.918 ms"]
  Q -- "idx_email: SEARCH" --> I["B-tree: root → inner page → leaf<br/>'user99999@shop.test' → rowid 99999<br/>a few pages · 0.002 ms"]
```

**Code.** Add:

```python
db.execute("CREATE INDEX idx_email ON customers(email)")
plan(LOOKUP)
timed(LOOKUP, "user99999@shop.test")
```

**Output:**

```text
plan: SEARCH customers USING INDEX idx_email (email=?)
0.002 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
```

**Notice:** the plan now names the index and the column it matched: `(email=?)`. The row returned is identical. Only the path to it changed.

## Common mistake: a function on the indexed column

Login should ignore case, so someone changes the query to `lower(email) = ?`. The index still exists, but the database can no longer use it:

```mermaid
flowchart LR
  Q1["WHERE email = ?"] -- "same values as stored → SEARCH" --> I["idx_email stores<br/>'User99998@Shop.test'<br/>'user99999@shop.test'"]
  Q2["WHERE lower(email) = ?"] -- "index holds no lower() values → SCAN 100,000 rows" --> T[(customers)]
```

```python
# Login must ignore case, so someone "cleans up" the WHERE clause
LOWER = "SELECT * FROM customers WHERE lower(email) = ?"
plan(LOWER)
timed(LOWER, "user99998@shop.test")
```

**Output:**

```text
plan: SCAN customers
7.414 ms per lookup -> (99998, 'User99998@Shop.test', 'Hue')
```

**Notice:** back to `SCAN`, and slower than before the index (7.4 ms vs 2.9 ms), because `lower()` now runs on every row.

**Fix:** index the exact expression the query uses.

```python
# Fix: index the expression the query actually uses
db.execute("CREATE INDEX idx_email_lower ON customers(lower(email))")
plan(LOWER)
timed(LOWER, "user99998@shop.test")
```

```text
plan: SEARCH customers USING INDEX idx_email_lower (<expr>=?)
0.002 ms per lookup -> (99998, 'User99998@Shop.test', 'Hue')
```

Another fix is to lowercase emails when you save them, then keep the plain `email = ?` query.

## Recap

- When a query is slow, run `EXPLAIN QUERY PLAN` first. `SCAN` on a big table is the usual cause.
- An index on the filtered column turns `SCAN` into `SEARCH`: a few page reads instead of every row.
- Wrapping the column in a function hides it from a plain index. Index the expression, or store clean data.

**Try it:** predict the plan for `SELECT * FROM customers WHERE city = ?`. Then add `plan(...)` for it and check.

## Check yourself

1. You look up an email that does not exist. Without the index, how many rows does the database read?
2. A query uses `WHERE trim(email) = ?`. Will `idx_email` help?

<details><summary>See answers</summary>

1. All 100,000. A scan cannot stop early, because a match could be in the last row. With the index, a miss is as fast as a hit.
2. No. The plan prints `SCAN customers`, for the same reason as `lower()`. Trim the email before saving it, or index `trim(email)`.

</details>

**Read more:** later lessons cover indexes on several columns, where column order matters, and what each index costs on every insert. Transactions, isolation levels and connection pools get their own lessons too.

*Next up — Part 8: Concurrency: Five Sales, Counter Says One.*
