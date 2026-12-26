---
title: 'A Semantic Model that Compiles to SQL'
description: 'Describe the shop from Part 1 as a Python dict of entities, dimensions and measures, then write a 40-line compiler that turns "revenue by month" or "revenue by customer" into SQL. Prints the generated SQL and the result: 135.0 for March, split 35/40/60 by customer.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, sql, sqlite]
lang: en
translationKey: semantic-layer-02-semantic-model-compiles
series: semantic-layer
part: 2
draft: true
---

In Part 1 one view gave every team the same March revenue, 135.0. But the view only answers "per month". This part writes the rules down as data, then generates the SQL for any slice you ask for. You need Part 1's `shop.py` and basic Python.

## What you will build

You ask for a metric and a list of dimensions. A small compiler writes the SQL, runs it and prints the rows. This is the tail of `python3 ask.py revenue customer`:

```text
SELECT item_value.customer, COALESCE(item_value.item_value, 0) - COALESCE(refund_amount.refund_amount, 0) AS revenue
FROM item_value
LEFT JOIN refund_amount ON refund_amount.customer = item_value.customer
--
('ana', 35.0)
('ben', 40.0)
('dan', 60.0)
```

Nobody wrote that SQL by hand. The three rows add up to the agreed 135.0.

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Semantic model** | A file that describes tables in business words: what each one is, how they join, what you can count. |
| **Entity** | One table the model knows about, with a short alias and its join to other entities. |
| **Dimension** | Something you slice by, such as month or customer. It is a column or an expression. |
| **Measure** | One aggregation on one entity, such as `SUM(qty * unit_price)`, with its own filter. |
| **Metric** | The number people ask for by name, built from measures, such as `item_value - refund_amount`. |

## 1. Write the shop down as a dict

**Input.** The rules the owners agreed in Part 1: item value of paid orders, minus refunds, no shipping, month of the order date. Each rule becomes one entry.

**Code.** Save as `model.py` next to `shop.py`:

```python
MODEL = {
    "entities": {
        "orders":      {"table": "orders",      "alias": "o"},
        "order_items": {"table": "order_items", "alias": "i",
                        "join": {"orders": "o.id = i.order_id"}},
        "refunds":     {"table": "refunds",     "alias": "r",
                        "join": {"orders": "o.id = r.order_id"}},
    },
    "dimensions": {
        "month":    {"entity": "orders", "expr": "substr(o.ordered_at, 1, 7)"},
        "customer": {"entity": "orders", "expr": "o.customer"},
    },
    "measures": {
        "item_value":    {"entity": "order_items", "agg": "SUM",
                          "expr": "i.qty * i.unit_price",
                          "filter": "o.status = 'paid'"},
        "refund_amount": {"entity": "refunds", "agg": "SUM", "expr": "r.amount"},
    },
    "metrics": {
        "revenue": {"expr": "item_value - refund_amount",
                    "owner": "finance", "version": 1},
    },
}

if __name__ == "__main__":
    for part in ("entities", "dimensions", "measures", "metrics"):
        print(f"{part:11} {', '.join(MODEL[part])}")
```

**Output** of `python3 model.py`:

```text
entities    orders, order_items, refunds
dimensions  month, customer
measures    item_value, refund_amount
metrics     revenue
```

**Notice:** "paid only" sits inside `item_value`, and "no shipping" holds because no measure reads `o.shipping`. No consumer can forget either rule, because consumers never see them.

```mermaid
flowchart LR
  I["order_items (i)<br/>measure item_value<br/>SUM(qty × unit_price)<br/>where paid = 150.0"] -- "o.id = i.order_id" --> O["orders (o)<br/>dims: month, customer"]
  R["refunds (r)<br/>measure refund_amount<br/>SUM(amount) = 15.0"] -- "o.id = r.order_id" --> O
  I -. "item_value" .-> M["metric revenue<br/>150.0 − 15.0 = 135.0"]
  R -. "refund_amount" .-> M
```

## 2. Compile one measure

**Input.** A measure name and the dimensions to group by: `item_value` by `month`.

**Code.** Save as `compiler.py`. It finds every alias the query mentions, joins those entities, then adds the filter and `GROUP BY`:

```python
import re
from model import MODEL

ALIAS = {e["alias"]: name for name, e in MODEL["entities"].items()}

def entities_in(*exprs):
    return {ALIAS[a] for x in exprs for a in re.findall(r"\b(\w+)\.", x) if a in ALIAS}

def compile_measure(name, by):
    m = MODEL["measures"][name]
    base = MODEL["entities"][m["entity"]]
    dims = [MODEL["dimensions"][d]["expr"] for d in by]
    cols = [f"{expr} AS {d}" for d, expr in zip(by, dims)]
    cols.append(f"{m['agg']}({m['expr']}) AS {name}")
    sql = f"SELECT {', '.join(cols)}\nFROM {base['table']} {base['alias']}"
    for other in sorted(entities_in(*dims, m.get("filter", "")) - {m["entity"]}):
        t = MODEL["entities"][other]
        sql += f"\nJOIN {t['table']} {t['alias']} ON {base['join'][other]}"
    if "filter" in m:
        sql += f"\nWHERE {m['filter']}"
    if by:
        sql += f"\nGROUP BY {', '.join(by)}"
    return sql
```

Then a tiny runner, `ask.py`, takes a name and dimensions from the command line:

```python
import sys
import compiler
from shop import build

name, by = sys.argv[1], sys.argv[2:]
kind = "metric" if name in compiler.MODEL["metrics"] else "measure"
sql = getattr(compiler, f"compile_{kind}")(name, by)
print(sql)
print("--")
for row in build().execute(sql):
    print(row)
```

**Output** of `python3 ask.py item_value month`:

```text
SELECT substr(o.ordered_at, 1, 7) AS month, SUM(i.qty * i.unit_price) AS item_value
FROM order_items i
JOIN orders o ON o.id = i.order_id
WHERE o.status = 'paid'
GROUP BY month
--
('2026-03', 150.0)
```

**Notice:** the compiler joined `orders` for two reasons: the `month` expression and the `paid` filter both use alias `o`. This is the product report's 150.0 from Part 1, but this time the model wrote it.

## 3. Compile a metric from two measures

**Input.** `revenue` by `month`. It needs two measures, and each lives on a different table.

**Code.** Add to the end of `compiler.py`. Each measure becomes its own CTE, grouped by the same dimensions. The CTEs are then joined on those dimensions:

```python
def compile_metric(name, by):
    expr = MODEL["metrics"][name]["expr"]
    used = [m for m in MODEL["measures"] if re.search(rf"\b{m}\b", expr)]
    ctes = [f"{m} AS (\n{compile_measure(m, by)}\n)" for m in used]
    for m in used:
        expr = re.sub(rf"\b{m}\b", f"COALESCE({m}.{m}, 0)", expr)
    first = used[0]
    cols = [f"{first}.{d}" for d in by] + [f"{expr} AS {name}"]
    sql = f"WITH {', '.join(ctes)}\nSELECT {', '.join(cols)}\nFROM {first}"
    for m in used[1:]:
        on = " AND ".join(f"{m}.{d} = {first}.{d}" for d in by) or "1 = 1"
        sql += f"\nLEFT JOIN {m} ON {on}"
    return sql
```

**Output** of `python3 ask.py revenue month`:

```text
WITH item_value AS (
SELECT substr(o.ordered_at, 1, 7) AS month, SUM(i.qty * i.unit_price) AS item_value
FROM order_items i
JOIN orders o ON o.id = i.order_id
WHERE o.status = 'paid'
GROUP BY month
), refund_amount AS (
SELECT substr(o.ordered_at, 1, 7) AS month, SUM(r.amount) AS refund_amount
FROM refunds r
JOIN orders o ON o.id = r.order_id
GROUP BY month
)
SELECT item_value.month, COALESCE(item_value.item_value, 0) - COALESCE(refund_amount.refund_amount, 0) AS revenue
FROM item_value
LEFT JOIN refund_amount ON refund_amount.month = item_value.month
--
('2026-03', 135.0)
```

**Notice:** 135.0 matches Part 1's hand-written view. Refunds are summed before they meet the items, so order 1's refund is counted exactly once.

## 4. A new slice, zero new SQL

**Input.** The sales team now wants revenue per customer. In Part 1 that meant a second view. Here it is one word on the command line.

**Code.** No code change:

```bash
python3 ask.py revenue customer
```

**Output** (CTEs cut with `…`):

```text
WITH item_value AS (
SELECT o.customer AS customer, SUM(i.qty * i.unit_price) AS item_value
…
GROUP BY customer
)
SELECT item_value.customer, COALESCE(item_value.item_value, 0) - COALESCE(refund_amount.refund_amount, 0) AS revenue
FROM item_value
LEFT JOIN refund_amount ON refund_amount.customer = item_value.customer
--
('ana', 35.0)
('ben', 40.0)
('dan', 60.0)
```

**Notice:** `chi` is missing because order 3 was cancelled. The `paid` rule held without anyone retyping it.

```mermaid
flowchart LR
  Q["ask: revenue<br/>by customer"] --> A["CTE item_value<br/>ana 50 · ben 40 · dan 60"]
  Q --> B["CTE refund_amount<br/>ana 15"]
  A -- "LEFT JOIN on customer" --> J["item_value − refund_amount"]
  B -- "COALESCE missing → 0" --> J
  J --> R["ana 35 · ben 40 · dan 60<br/>total 135.0"]
```

## Common mistake: keeping the rule in the dashboard

A team thinks "every dashboard already filters to paid orders" and deletes the filter from the measure. Saved as `mistake.py`:

```python
import compiler
from shop import build

del compiler.MODEL["measures"]["item_value"]["filter"]   # "the dashboard filters status"
for row in build().execute(compiler.compile_metric("revenue", ["customer"])):
    print(row)
```

**Output:**

```text
('ana', 35.0)
('ben', 40.0)
('chi', 10.0)
('dan', 60.0)
```

**Fix:** the cancelled order is back as `chi 10.0`, and the total is 145.0 again. Put each business rule in the measure. Every query then gets it, whichever tool sends the query.

## Recap

- A semantic model stores tables, joins, dimensions and measures as data. The SQL is generated on request.
- The compiler builds one subquery per measure, grouped by the requested dimensions, then joins them on those dimensions.
- A new slice is one more argument on the command line. The rules stay in one place.

**Try it:** add a dimension `status` with `"expr": "o.status"` and run `python3 ask.py refund_amount status`. Predict the row first: which status does order 1's refund land under?

## Check yourself

1. Why does `compile_metric` build one CTE per measure instead of one big join over `order_items` and `refunds`?
2. You run `python3 ask.py revenue` with no dimensions. What does the `ON` clause become, and why is that safe here?

<details><summary>See answers</summary>

1. One big join repeats order 1's refund once per item row and gives 120.0, as Part 1's mistake showed. Separate CTEs aggregate each table first, so each refund is summed exactly once.
2. It becomes `ON 1 = 1`. With no `GROUP BY`, each CTE returns a single row, so joining one row to one row cannot multiply anything. The result is 135.0.

</details>

**Read more:** a dimension on `order_items`, such as `sku`, breaks this simple join for refunds. Part 3 finds join paths automatically and catches the row multiplication.

*Next up — Part 3: Join Paths and the Fan-Out Trap.*
