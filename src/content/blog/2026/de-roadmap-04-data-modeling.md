---
title: 'Data Modeling: Turn Six App Tables into a Star Schema'
description: 'Reshape a small normalized shop database into one fact table and two dimensions in sqlite, then watch the same revenue question drop from 5 joins to 2. Real output at every step.'
date: 2026-07-30
category: Data
tags: [de-roadmap, data-modeling, warehouse, sql]
lang: en
translationKey: de-roadmap-04
series: de-roadmap
part: 4
runnable: true
---

An app database is built for small, fast writes, so analysts have to join many tables for a single question. In this lesson you turn six shop tables into a star schema: one fact table and two dimensions. You need the SQL `JOIN` and `GROUP BY` from Part 2.

## What you will build

The question is "revenue by city and category". Asked of the app tables, it needs 5 joins. Asked of the star schema, it needs 2, and the numbers match:

```text
OLTP query, joins: 5
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
…
star query, joins: 2
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
same answer: True
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **OLTP** | The app's database: many small writes, each fact stored in exactly one place (normalized). |
| **OLAP** | The analytics side: few writers, many large reads that group and sum. |
| **Fact table** | One row per business event, holding the numbers you add up (quantity, amount). |
| **Dimension table** | One wide row per thing you filter or group by (customer, product). |
| **Grain** | The sentence "one row in the fact table = one ___". |

## 1. Ask the question of the app tables

**Input.** Six normalized tables. Each arrow is one join, labelled with a real row:

```mermaid
flowchart LR
  OI["order_items<br/>101 · product 1 · 2 × 3.0"] -- "order_id 101" --> O["orders<br/>101 · customer 1 · 03-01"]
  O -- "customer_id 1" --> CU["customers<br/>1 · An · city 1"]
  CU -- "city_id 1" --> CI["cities<br/>1 · Hanoi"]
  OI -- "product_id 1" --> P["products<br/>1 · Latte · category 1"]
  P -- "category_id 1" --> CA["categories<br/>1 · Coffee"]
```

**Code.** Save this as `model.py`:

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE cities      (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE categories  (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE customers   (id INTEGER PRIMARY KEY, name TEXT, city_id INT);
CREATE TABLE products    (id INTEGER PRIMARY KEY, name TEXT, category_id INT);
CREATE TABLE orders      (id INTEGER PRIMARY KEY, customer_id INT, ordered_at TEXT);
CREATE TABLE order_items (order_id INT, product_id INT, qty INT, unit_price REAL);

INSERT INTO cities     VALUES (1, 'Hanoi'), (2, 'Da Nang');
INSERT INTO categories VALUES (1, 'Coffee'), (2, 'Tea');
INSERT INTO customers  VALUES (1, 'An', 1), (2, 'Binh', 2), (3, 'Chi', 1);
INSERT INTO products   VALUES (1, 'Latte', 1), (2, 'Espresso', 1), (3, 'Green tea', 2);
INSERT INTO orders     VALUES (101, 1, '2026-03-01'), (102, 2, '2026-03-01'),
                              (103, 3, '2026-03-02');
INSERT INTO order_items VALUES
  (101, 1, 2, 3.0), (101, 3, 1, 2.5),
  (102, 2, 3, 2.0),
  (103, 1, 1, 3.0), (103, 3, 2, 2.5);
""")

def show(sql):
    for row in db.execute(sql):
        print("  ", row)

# Revenue by city and category, straight from the app tables
oltp_sql = """
SELECT ci.name AS city, ca.name AS category, SUM(oi.qty * oi.unit_price) AS revenue
FROM order_items oi
JOIN orders     o  ON o.id  = oi.order_id
JOIN customers  cu ON cu.id = o.customer_id
JOIN cities     ci ON ci.id = cu.city_id
JOIN products   p  ON p.id  = oi.product_id
JOIN categories ca ON ca.id = p.category_id
GROUP BY city, category ORDER BY city, category
"""
print("OLTP query, joins:", oltp_sql.count("JOIN"))
show(oltp_sql)
```

**Output:**

```text
OLTP query, joins: 5
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
```

**Notice:** the answer is correct, but 5 of the 8 lines in the query are joins. Every analyst repeats them for every question.

## 2. Flatten the lookups into two dimensions

**Code.** Add to the end of `model.py`. Each dimension pre-joins a chain of lookup tables once:

```python
# Dimensions: one wide row per customer and per product
db.executescript("""
CREATE TABLE dim_customer AS
SELECT cu.id AS customer_key, cu.name AS customer, ci.name AS city
FROM customers cu JOIN cities ci ON ci.id = cu.city_id;

CREATE TABLE dim_product AS
SELECT p.id AS product_key, p.name AS product, ca.name AS category
FROM products p JOIN categories ca ON ca.id = p.category_id;
""")
print("dim_customer:"); show("SELECT * FROM dim_customer")
print("dim_product:");  show("SELECT * FROM dim_product")
```

**Output:**

```text
dim_customer:
   (1, 'An', 'Hanoi')
   (2, 'Binh', 'Da Nang')
   (3, 'Chi', 'Hanoi')
dim_product:
   (1, 'Latte', 'Coffee')
   (2, 'Espresso', 'Coffee')
   (3, 'Green tea', 'Tea')
```

**Notice:** `'Hanoi'` is now stored twice. That repetition is deliberate. A warehouse trades a little storage for fewer joins.

## 3. Pick the grain and build the fact table

Before writing the fact table, finish the sentence: **one row = one order line.** That is the finest detail the source has, so any coarser report can still be summed from it.

**Code.** Add:

```python
# Fact: grain = one row per order line
db.execute("""
CREATE TABLE fact_sales AS
SELECT o.ordered_at AS sale_date, o.customer_id AS customer_key,
       oi.product_id AS product_key, oi.qty AS quantity,
       oi.qty * oi.unit_price AS amount
FROM order_items oi JOIN orders o ON o.id = oi.order_id
""")
print("fact_sales:"); show("SELECT * FROM fact_sales")
```

**Output:**

```text
fact_sales:
   ('2026-03-01', 1, 1, 2, 6.0)
   ('2026-03-01', 1, 3, 1, 2.5)
   ('2026-03-01', 2, 2, 3, 6.0)
   ('2026-03-02', 3, 1, 1, 3.0)
   ('2026-03-02', 3, 3, 2, 5.0)
```

**Notice:** 5 order lines in, 5 fact rows out. `amount` is already computed, so later queries just `SUM` it.

## 4. Ask the same question of the star

**Input.** The new shape: one fact in the middle, each dimension one join away.

```mermaid
flowchart LR
  C["dim_customer<br/>1 · An · Hanoi"] -- "customer_key 1" --- F["fact_sales<br/>03-01 · cust 1 · prod 1<br/>qty 2 · amount 6.0"]
  F -- "product_key 1" --- P["dim_product<br/>1 · Latte · Coffee"]
```

**Code.** Add:

```python
# The same question, asked of the star
star_sql = """
SELECT c.city, p.category, SUM(f.amount) AS revenue
FROM fact_sales f
JOIN dim_customer c ON c.customer_key = f.customer_key
JOIN dim_product  p ON p.product_key  = f.product_key
GROUP BY c.city, p.category ORDER BY c.city, p.category
"""
print("star query, joins:", star_sql.count("JOIN"))
show(star_sql)
print("same answer:", db.execute(oltp_sql).fetchall() == db.execute(star_sql).fetchall())
```

**Output:**

```text
star query, joins: 2
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
same answer: True
```

**Notice:** the query now reads like the question: *revenue* by *city* and *category*. A new question such as "revenue by product per day" is still at most 2 joins.

## Common mistake: mixing two grains in one fact

Someone adds the order total to each line row "so it is handy".

```python
# Mixed grain: each line row also carries its whole order's total
db.execute("""
CREATE TABLE fact_mixed AS
SELECT oi.order_id, oi.qty * oi.unit_price AS amount,
       (SELECT SUM(x.qty * x.unit_price) FROM order_items x
        WHERE x.order_id = oi.order_id) AS order_total
FROM order_items oi
""")
print("fact_mixed:"); show("SELECT * FROM fact_mixed")
show("SELECT SUM(amount), SUM(order_total) FROM fact_mixed")
```

**Output:**

```text
fact_mixed:
   (101, 6.0, 8.5)
   (101, 2.5, 8.5)
   (102, 6.0, 6.0)
   (103, 3.0, 8.0)
   (103, 5.0, 8.0)
   (22.5, 39.0)
```

**Fix:** true revenue is 22.5, but `SUM(order_total)` says 39.0 with no error. Keep one grain per fact table. Put order-level numbers in a separate fact at order grain.

## Recap

- OLTP normalizes so each write touches one row. OLAP accepts repetition so each question needs few joins.
- Declare the grain first, at the finest level the source supports.
- A star schema is one fact (events and numbers) plus dimensions (things to group by), each one join away.

**Try it:** add a `dim_date` with columns `sale_date` and `weekday`. Predict how many joins "revenue by weekday and category" needs, then run it.

## Check yourself

1. A manager wants "revenue by product". Why would a fact at grain "one row per order" fail?
2. Customer Binh moves to Hanoi and you update `dim_customer`. What happens to last month's "revenue by city"?

<details><summary>See answers</summary>

1. An order row has no single product. Order 101 holds a Latte and a Green tea, and that detail is gone once lines are summed into the order.
2. Binh's old sales now count under Hanoi, so last month's report changes. Keeping history in a dimension is called SCD Type 2, covered in its own lesson.

</details>

**Read more:** surrogate keys and slowly changing dimensions (SCD Type 1 and 2) get their own lesson. So do snapshot facts and a workflow from business questions to a star.

*Next up — Part 5: Bronze, Silver, Gold: Build a Three-Layer Warehouse in SQLite.*
