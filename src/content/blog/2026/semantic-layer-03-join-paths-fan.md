---
title: 'Join Paths and the Fan-Out Trap'
description: 'Teach the Part 2 compiler to find join paths on its own, watch a flat join count one shipping fee twice (165.0 billed instead of 160.0), then detect the one-to-many edge and pre-aggregate the many side so the total comes back to 160.0.'
date: 2026-12-25
category: Data
tags: [semantic-layer, sql, joins, sqlite]
lang: en
translationKey: semantic-layer-03-join-paths-fan
series: semantic-layer
part: 3
draft: true
---

Part 2's compiler only joined a measure's table straight to `orders`. This part lets it walk the join graph by itself, then shows the price: one join multiplies rows and the total grows. You will make the compiler spot that edge and fix the SQL. You need `shop.py`, `model.py` and `compiler.py` from Parts 1–2.

## What you will build

The same metric compiled two ways. The flat join reports 165.0. The safe version reports 160.0, which matches the `total` column the shop stored for its paid orders:

```text
$ python3 fanout.py flat billed customer | tail -1
total billed 165.0
$ python3 fanout.py safe billed customer | tail -1
total billed 160.0
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Join graph** | Entities as nodes, declared joins as edges. The compiler searches it for a path. |
| **Cardinality** | How many rows on each side match: `many_to_one` (item → order) or `one_to_many` (order → items). |
| **Fan-out** | A join along a `one_to_many` edge repeats the "one" row, so any sum over its columns grows. |
| **Pre-aggregation** | Collapse the "many" table to one row per join key before the join, so nothing repeats. |

## 1. Let the compiler find the join path

**Input.** The `join` entries from Part 2. Each one points from a child table to its parent, so one entry gives two edges: child → parent is `many_to_one`, parent → child is `one_to_many`.

```mermaid
flowchart LR
  I["order_items · 5 rows<br/>order 1: mug 20.0, lamp 30.0"] -- "many_to_one<br/>i.order_id = o.id" --> O["orders · 4 rows<br/>order 1: shipping 5.0"]
  R["refunds · 1 row<br/>order 1: 15.0"] -- "many_to_one<br/>r.order_id = o.id" --> O
  O -. "one_to_many<br/>order 1 → 2 item rows" .-> I
  O -. "one_to_many<br/>order 1 → 1 refund row" .-> R
```

First add three entries to `model.py`, right above `if __name__`. Billing wants `billed`: item value plus the shipping fee, paid orders only. This is a different metric from finance's `revenue`.

```python
# Part 3: a measure on orders, a metric across two tables, a dimension on items
MODEL["measures"]["shipping_fee"] = {"entity": "orders", "agg": "SUM",
                                     "expr": "o.shipping", "filter": "o.status = 'paid'"}
MODEL["metrics"]["billed"] = {"expr": "item_value + shipping_fee",
                              "owner": "billing", "version": 1}
MODEL["dimensions"]["sku"] = {"entity": "order_items", "expr": "i.sku"}
```

**Code.** Append to `compiler.py`. A breadth-first search returns the edges from one entity to another:

```python
# Part 3, step 1: the join graph and a path finder
from collections import deque

def edges():
    g = {}
    for child, e in MODEL["entities"].items():
        for parent, on in e.get("join", {}).items():
            g.setdefault(child, []).append((parent, "many_to_one", on))
            g.setdefault(parent, []).append((child, "one_to_many", on))
    return g

def join_path(start, goal):
    g, seen, todo = edges(), {start}, deque([(start, [])])
    while todo:
        node, path = todo.popleft()
        if node == goal:
            return path
        for nxt, kind, on in g.get(node, []):
            if nxt not in seen:
                seen.add(nxt)
                todo.append((nxt, path + [(node, nxt, kind, on)]))
    raise ValueError(f"no join path from {start} to {goal}")
```

Save the check as `paths.py`:

```python
from compiler import join_path

for start, goal in [("order_items", "orders"), ("orders", "order_items"),
                    ("refunds", "order_items")]:
    print(f"{start} -> {goal}")
    for a, b, kind, on in join_path(start, goal):
        print(f"   {a:11} -> {b:11} {kind:11}  ON {on}")
```

**Output** of `python3 paths.py`:

```text
order_items -> orders
   order_items -> orders      many_to_one  ON o.id = i.order_id
orders -> order_items
   orders      -> order_items one_to_many  ON o.id = i.order_id
refunds -> order_items
   refunds     -> orders      many_to_one  ON o.id = r.order_id
   orders      -> order_items one_to_many  ON o.id = i.order_id
```

**Notice:** `refunds` has no join to `order_items`, yet the search found a route through `orders`. The second hop of that route is `one_to_many`.

## 2. Compile one flat query and get the wrong total

**Input.** `billed` by `customer`. Its two measures live on `order_items` and `orders`.

**Code.** Append to `compiler.py`. It starts at `orders`, follows the path to every table it needs, and puts each filter inside its own `CASE WHEN`. The `tables` and `exprs` arguments stay empty until step 4:

```python
# Part 3, step 2: one flat query that follows the join paths
def measures_of(metric):
    expr = MODEL["metrics"][metric]["expr"]
    return [m for m in MODEL["measures"] if re.search(rf"\b{m}\b", expr)]

def agg_sql(name, expr=None):
    m = MODEL["measures"][name]
    x = expr or m["expr"]
    if "filter" in m:
        x = f"CASE WHEN {m['filter']} THEN {x} END"
    return f"{m['agg']}({x}) AS {name}"

def joined(metric, by):
    ents = {MODEL["measures"][n]["entity"] for n in measures_of(metric)}
    return ents | {MODEL["dimensions"][d]["entity"] for d in by}

def compile_flat(metric, by, root="orders", tables=None, exprs=None):
    tables, exprs = tables or {}, exprs or {}
    names = measures_of(metric)
    dims = [f"{MODEL['dimensions'][d]['expr']} AS {d}" for d in by]
    aggs = [agg_sql(n, exprs.get(n)) for n in names]
    need = joined(metric, by)
    base = MODEL["entities"][root]
    sql = f"SELECT {', '.join(dims + aggs)}\nFROM {base['table']} {base['alias']}"
    for ent in sorted(need - {root}):
        for _, b, _, on in join_path(root, ent):
            t = MODEL["entities"][b]
            sql += f"\nLEFT JOIN {tables.get(b, t['table'])} {t['alias']} ON {on}"
    if by:
        sql += f"\nGROUP BY {', '.join(by)}"
    expr = MODEL["metrics"][metric]["expr"]
    for n in names:
        expr = re.sub(rf"\b{n}\b", f"COALESCE({n}, 0)", expr)
    return f"SELECT *, {expr} AS {metric} FROM (\n{sql}\n)"
```

The runner `fanout.py` takes a mode (`flat` or `safe`), a metric and dimensions:

```python
import sys
import compiler
from shop import build

mode, metric, by = sys.argv[1], sys.argv[2], sys.argv[3:]
sql = getattr(compiler, f"compile_{mode}")(metric, by)
print(sql)
print("--")
rows = build().execute(sql).fetchall()
for row in rows:
    print(row)
print("total", metric, sum(r[-1] for r in rows))
```

**Output** of `python3 fanout.py flat billed customer`:

```text
SELECT *, COALESCE(item_value, 0) + COALESCE(shipping_fee, 0) AS billed FROM (
SELECT o.customer AS customer, SUM(CASE WHEN o.status = 'paid' THEN i.qty * i.unit_price END) AS item_value, SUM(CASE WHEN o.status = 'paid' THEN o.shipping END) AS shipping_fee
FROM orders o
LEFT JOIN order_items i ON o.id = i.order_id
GROUP BY customer
)
--
('ana', 50.0, 10.0, 60.0)
('ben', 40.0, 5.0, 45.0)
('chi', None, None, 0)
('dan', 60.0, 0.0, 60.0)
total billed 165.0
```

**Notice:** ana paid 5.0 shipping, but the query says 10.0. Her order has two item rows, so the join copied the order row twice, and `SUM(o.shipping)` read 5.0 two times.

## 3. Detect the one-to-many edge

**Input.** The same request. For each measure, look at the path from its own table to every other joined table.

**Code.** Append to `compiler.py`, and save the runner as `detect.py`:

```python
# Part 3, step 3: which measure crosses a one-to-many edge?
def fan_outs(metric, by):
    found = []
    for n in measures_of(metric):
        home = MODEL["measures"][n]["entity"]
        for ent in sorted(joined(metric, by) - {home}):
            for a, b, kind, _ in join_path(home, ent):
                if kind == "one_to_many":
                    found.append((n, a, b))
    return found
```

```python
import sys
from compiler import fan_outs

metric, by = sys.argv[1], sys.argv[2:]
for measure, one, many in fan_outs(metric, by):
    print(f"FAN-OUT {measure}: {one} -> {many} is one_to_many")
```

**Output** of `python3 detect.py billed customer` and `python3 detect.py revenue customer`:

```text
FAN-OUT shipping_fee: orders -> order_items is one_to_many
FAN-OUT item_value: orders -> refunds is one_to_many
FAN-OUT refund_amount: orders -> order_items is one_to_many
```

**Notice:** `item_value` is safe in `billed`, because its path to `orders` is `many_to_one`. In `revenue`, both measures are at risk, since each one walks into the other's "many" table.

## 4. Pre-aggregate the many side

**Input.** The fan-out list from step 3. For each "many" table, sum its own measures per join key first. Then the join meets one row per order.

```mermaid
flowchart LR
  subgraph F["flat join: 165.0"]
    A1["order 1 · mug 20.0 · ship 5.0"]
    A2["order 1 · lamp 30.0 · ship 5.0"]
    A1 & A2 --> AS["ana: items 50.0, ship 10.0"]
  end
  subgraph P["pre-aggregated: 160.0"]
    B1["items by order_id<br/>order 1 → 50.0"] --> B2["order 1 · 50.0 · ship 5.0"]
    B2 --> BS["ana: items 50.0, ship 5.0"]
  end
```

**Code.** Append to `compiler.py`. A dimension that lives on the many table, such as `sku`, cannot be summed away. In that case the compiler refuses instead of guessing:

```python
# Part 3, step 4: collapse the many side to one row per key, then join
def compile_safe(metric, by, root="orders"):
    tables, exprs = {}, {}
    for n, _, b in fan_outs(metric, by):
        for d in by:
            if MODEL["dimensions"][d]["entity"] == b:
                raise ValueError(f"{n} cannot be split by {d}: {b} repeats it")
        t, a = MODEL["entities"][b], MODEL["entities"][b]["alias"]
        key = re.search(rf"\b{a}\.(\w+)", t["join"][root]).group(1)
        own = [m for m in measures_of(metric) if MODEL["measures"][m]["entity"] == b]
        sums = [f"{MODEL['measures'][m]['agg']}({MODEL['measures'][m]['expr']}) AS {m}"
                for m in own]
        tables[b] = (f"(SELECT {a}.{key}, {', '.join(sums)}"
                     f" FROM {t['table']} {a} GROUP BY {a}.{key})")
        exprs.update({m: f"{a}.{m}" for m in own})
    return compile_flat(metric, by, root, tables, exprs)
```

**Output** of `python3 fanout.py safe billed customer`:

```text
SELECT *, COALESCE(item_value, 0) + COALESCE(shipping_fee, 0) AS billed FROM (
SELECT o.customer AS customer, SUM(CASE WHEN o.status = 'paid' THEN i.item_value END) AS item_value, SUM(CASE WHEN o.status = 'paid' THEN o.shipping END) AS shipping_fee
FROM orders o
LEFT JOIN (SELECT i.order_id, SUM(i.qty * i.unit_price) AS item_value FROM order_items i GROUP BY i.order_id) i ON o.id = i.order_id
GROUP BY customer
)
--
('ana', 50.0, 5.0, 55.0)
('ben', 40.0, 5.0, 45.0)
('chi', None, None, 0)
('dan', 60.0, 0.0, 60.0)
total billed 160.0
```

And `python3 fanout.py safe billed sku`:

```text
Traceback (most recent call last):
…
ValueError: shipping_fee cannot be split by sku: order_items repeats it
```

**Notice:** ana is 55.0, the same as `orders.total` for order 1. The `paid` filter still works because it reads `o.status` outside the subquery.

## Common mistake: patching it with DISTINCT

The quick fix people try is `SUM(DISTINCT o.shipping)`. Saved as `mistake.py`:

```python
from shop import build

sql = """SELECT SUM(DISTINCT o.shipping) AS shipping_fee
FROM orders o
JOIN order_items i ON o.id = i.order_id
WHERE o.status = 'paid'"""
print(build().execute(sql).fetchone())
```

**Output:**

```text
(5.0,)
```

**Fix:** the right answer is 10.0, because orders 1 and 2 both paid 5.0 and `DISTINCT` merged them. DISTINCT removes equal values, not repeated rows. Pre-aggregate on the join key instead.

## Recap

- One declared join gives two edges: `many_to_one` is safe to follow, `one_to_many` repeats rows.
- A measure whose path crosses a `one_to_many` edge will be overcounted in a flat join.
- Sum the many table per join key before joining. If the request splits by a column of that table, refuse.

**Try it:** run `python3 fanout.py flat revenue customer`, then `safe`. Predict both totals first. One of them is a number you saw in Part 1's mistake.

## Check yourself

1. Why does `billed` by `customer` flag `shipping_fee` but not `item_value`?
2. Pre-aggregation re-sums `i.item_value` in the outer query. Would that still work if the measure were `AVG(i.unit_price)`?

<details><summary>See answers</summary>

1. `item_value` lives on `order_items`, and its path to `orders` is `many_to_one`: each item row meets exactly one order. `shipping_fee` lives on `orders`, and the path to `order_items` is `one_to_many`, so order 1's row appears twice.
2. No. A sum of per-order sums is the full sum, but an average of averages is not the average. Non-additive measures need their own handling.

</details>

**Read more:** non-additive measures (averages, ratios, distinct counts) come next. Part 4 compiles ratio metrics and changes the time grain.

*Next up — Part 4: Ratio Metrics and Time Grains.*
