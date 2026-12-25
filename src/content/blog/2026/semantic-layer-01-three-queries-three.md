---
title: 'Why Three Queries Give Three Revenue Numbers'
description: 'Run three reasonable SQL queries for "March revenue" on a tiny sqlite shop and get 175, 150 and 145. Then trace each gap and write one agreed definition that every team reads as 135.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, sql, sqlite]
lang: en
translationKey: semantic-layer-01-three-queries-three
series: semantic-layer
part: 1
draft: true
---

This series builds a semantic layer: you define each metric once, so every team gets the same number. In this first part, three teams ask for March revenue on the same shop database and get three different answers. You will find where each gap comes from. You need basic SQL and Python.

## What you will build

Three queries, one question, three numbers. Then one shared definition and one number. This is the output of `python3 three_queries.py && python3 agreed.py`:

```text
sales dashboard  March revenue = 175.0
product report   March revenue = 150.0
finance sheet    March revenue = 145.0
sales dashboard  March revenue = 135.0
product report   March revenue = 135.0
finance sheet    March revenue = 135.0
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Metric** | A named number the business tracks, such as revenue or active customers. |
| **Metric definition** | The exact rules behind the number: which rows count, what gets subtracted, which date decides the month. |
| **Metric drift** | The same metric name computed in different ways in different places. |
| **Semantic layer** | One place where definitions live; tools ask it for a metric by name instead of writing their own SQL. |

## 1. A shop with four orders

**Input.** Three small tables. Order 3 was cancelled, and order 1 got a 15.0 refund:

| orders.id | status | shipping | total | items |
|---|---|---|---|---|
| 1 | paid | 5.0 | 55.0 | 2 × mug 10.0, 1 × lamp 30.0 |
| 2 | paid | 5.0 | 45.0 | 1 × rug 40.0 |
| 3 | cancelled | 5.0 | 15.0 | 1 × mug 10.0 |
| 4 | paid | 0.0 | 60.0 | 2 × lamp 30.0 |

**Code.** Save as `shop.py`. Later parts of the series reuse it.

```python
import sqlite3

def build(path="shop.db"):
    db = sqlite3.connect(path)
    db.executescript("""
    DROP TABLE IF EXISTS orders; DROP TABLE IF EXISTS order_items; DROP TABLE IF EXISTS refunds;
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer TEXT, status TEXT,
                         ordered_at TEXT, shipping REAL, total REAL);
    CREATE TABLE order_items (order_id INTEGER, sku TEXT, qty INTEGER, unit_price REAL);
    CREATE TABLE refunds (order_id INTEGER, amount REAL, refunded_at TEXT);
    INSERT INTO orders VALUES
      (1, 'ana', 'paid',      '2026-03-02', 5.0, 55.0),
      (2, 'ben', 'paid',      '2026-03-05', 5.0, 45.0),
      (3, 'chi', 'cancelled', '2026-03-09', 5.0, 15.0),
      (4, 'dan', 'paid',      '2026-03-30', 0.0, 60.0);
    INSERT INTO order_items VALUES
      (1, 'mug', 2, 10.0), (1, 'lamp', 1, 30.0),
      (2, 'rug', 1, 40.0),
      (3, 'mug', 1, 10.0),
      (4, 'lamp', 2, 30.0);
    INSERT INTO refunds VALUES (1, 15.0, '2026-03-20');
    """)
    db.commit()
    return db

if __name__ == "__main__":
    db = build()
    for t in ("orders", "order_items", "refunds"):
        n = db.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
        print(f"{t:12} {n} rows")
```

**Output:**

```text
orders       4 rows
order_items  5 rows
refunds      1 rows
```

**Notice:** `orders.total` already includes shipping. That one column causes half of the trouble below.

## 2. Three teams, three queries

Each team wrote its query on a different day. None of them is wrong on its own terms.

**Code.** Save as `three_queries.py`:

```python
from shop import build

db = build()
MARCH = "ordered_at BETWEEN '2026-03-01' AND '2026-03-31'"

queries = {
    "sales dashboard": f"""
        SELECT SUM(total) FROM orders WHERE {MARCH}""",
    "product report": f"""
        SELECT SUM(i.qty * i.unit_price)
        FROM order_items i JOIN orders o ON o.id = i.order_id
        WHERE o.status = 'paid' AND {MARCH}""",
    "finance sheet": f"""
        SELECT (SELECT SUM(total) FROM orders WHERE status = 'paid' AND {MARCH})
             - (SELECT SUM(amount) FROM refunds
                WHERE refunded_at BETWEEN '2026-03-01' AND '2026-03-31')""",
}

for team, sql in queries.items():
    print(f"{team:16} March revenue = {db.execute(sql).fetchone()[0]}")
```

**Output:**

```text
sales dashboard  March revenue = 175.0
product report   March revenue = 150.0
finance sheet    March revenue = 145.0
```

**Notice:** the three numbers differ by 30.0 on four orders. In a real shop with a million orders, nobody can see by eye which number is "right".

## 3. Trace each gap to one decision

Each query made three silent choices. Lay them side by side:

| Decision | Sales | Product | Finance |
|---|---|---|---|
| Count cancelled orders? | yes | no | no |
| Include shipping? | yes | no | yes |
| Subtract refunds? | no | no | yes |
| Result | 175.0 | 150.0 | 145.0 |

**Code.** Save as `bridge.py`. It walks from the biggest number down, one decision at a time:

```python
from shop import build

db = build()
q = lambda sql: db.execute(sql).fetchone()[0]

gross      = q("SELECT SUM(total) FROM orders")
cancelled  = q("SELECT SUM(total) FROM orders WHERE status = 'cancelled'")
shipping   = q("SELECT SUM(shipping) FROM orders WHERE status = 'paid'")
refunded   = q("SELECT SUM(amount) FROM refunds")

print(f"all order totals           {gross:6}   <- sales dashboard")
print(f"- cancelled order 3        {-cancelled:6}")
print(f"= paid order totals        {gross - cancelled:6}")
print(f"- refund on order 1        {-refunded:6}")
print(f"= paid minus refunds       {gross - cancelled - refunded:6}   <- finance sheet")
print(f"paid order totals          {gross - cancelled:6}")
print(f"- shipping on paid orders  {-shipping:6}")
print(f"= paid item value          {gross - cancelled - shipping:6}   <- product report")
```

**Output:**

```text
all order totals            175.0   <- sales dashboard
- cancelled order 3         -15.0
= paid order totals         160.0
- refund on order 1         -15.0
= paid minus refunds        145.0   <- finance sheet
paid order totals           160.0
- shipping on paid orders   -10.0
= paid item value           150.0   <- product report
```

**Notice:** every gap is one business rule. No query has a bug, so better SQL cannot fix this. People have to decide.

```mermaid
flowchart LR
  A["all orders<br/>175.0"] -- "drop cancelled<br/>−15.0" --> B["paid orders<br/>160.0"]
  B -- "drop shipping<br/>−10.0" --> C["paid items<br/>150.0"]
  B -- "minus refunds<br/>−15.0" --> D["finance<br/>145.0"]
  C -- "minus refunds<br/>−15.0" --> E["agreed<br/>135.0"]
```

## 4. Agree once, write it down, read it everywhere

The owners pick one path: **item value of paid orders, minus refunds, no shipping, month = month the order was placed.** You write those rules once, in one view, with the owner and a version number.

**Code.** Save as `agreed.py`:

```python
from shop import build

db = build()
db.executescript("""
DROP VIEW IF EXISTS metric_revenue;
CREATE VIEW metric_revenue AS
-- Revenue = item value of paid orders, minus refunds, without shipping.
-- Month = month the order was placed. Owner: finance. Version 1.
SELECT o.month, o.items - COALESCE(r.refunds, 0) AS revenue
FROM (SELECT substr(o.ordered_at, 1, 7) AS month,
             SUM(i.qty * i.unit_price) AS items
      FROM orders o JOIN order_items i ON i.order_id = o.id
      WHERE o.status = 'paid' GROUP BY month) o
LEFT JOIN (SELECT substr(o.ordered_at, 1, 7) AS month, SUM(r.amount) AS refunds
           FROM refunds r JOIN orders o ON o.id = r.order_id
           GROUP BY month) r ON r.month = o.month;
""")

for team in ("sales dashboard", "product report", "finance sheet"):
    value = db.execute(
        "SELECT revenue FROM metric_revenue WHERE month = '2026-03'").fetchone()[0]
    print(f"{team:16} March revenue = {value}")
```

**Output:**

```text
sales dashboard  March revenue = 135.0
product report   March revenue = 135.0
finance sheet    March revenue = 135.0
```

**Notice:** no team writes `SUM(...)` any more. They ask for `metric_revenue` by name. A view is the smallest possible semantic layer. It cannot yet slice by customer or by product without another view, which is what Part 2 fixes.

**What's new (2026):** MetricFlow, the engine behind dbt's semantic layer, is Apache 2.0 since version 0.209.0 ([announcement](https://www.getdbt.com/blog/open-source-metricflow-governed-metrics)). The Open Semantic Interchange effort became [Apache Ossie](https://ossie.apache.org/) (incubating) in July 2026, an open format for sharing these definitions between tools.

## Common mistake: one query that joins everything

A tempting shortcut puts items and refunds in one join.

```python
wrong = db.execute("""
    SELECT SUM(i.qty * i.unit_price) - SUM(COALESCE(r.amount, 0))
    FROM orders o
    JOIN order_items i ON i.order_id = o.id
    LEFT JOIN refunds r ON r.order_id = o.id
    WHERE o.status = 'paid'""").fetchone()[0]
```

**Output** (saved as `mistake.py`, which also prints the joined rows for order 1):

```text
one-query revenue = 120.0
rows for order 1: [(1, 'mug', 15.0), (1, 'lamp', 15.0)]
```

**Fix:** order 1 has two item rows, so its single refund appears twice. Sum refunds in their own subquery, as `metric_revenue` does. Part 3 shows how to catch this automatically.

## Recap

- "Revenue" hides at least three decisions: cancelled orders, shipping, refunds.
- Different numbers usually mean different rules. Trace each gap back to one rule before you touch the SQL.
- Write the agreed rules once, with an owner, and make every tool read that one definition.

**Try it:** the shop decides shipping counts as revenue after all. Predict the new March number before you edit the view, then run `agreed.py`.

## Check yourself

1. Order 2 is refunded 5.0 on 2 April. Which query changes its March number, and what does `metric_revenue` show for March?
2. Why is a view alone not enough once the product team wants revenue per SKU?

<details><summary>See answers</summary>

1. The finance sheet does not change, because it filters refunds by `refunded_at` in March. `metric_revenue` drops to 130.0, because it books refunds to the month the order was placed. That timing rule is one more decision to write down.
2. Revenue per SKU needs a different `GROUP BY` and a different way to share refunds out. With views you write a new view per slice, and drift starts again. A semantic model defines the measure once and generates the SQL for each slice.

</details>

**Read more:** ratio metrics such as average order value, and time grains such as week and month, get their own lesson in Part 4.

*Next up — Part 2: A Semantic Model that Compiles to SQL.*
