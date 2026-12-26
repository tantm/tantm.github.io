---
title: 'Ratio Metrics and Time Grains'
description: 'Add a ratio metric (average order value) and day, week and month grains to the Part 3 compiler. Averaging daily ratios reports 55.00 for April; dividing the sums at the month grain gives the right 37.50.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, sql, sqlite]
lang: en
translationKey: semantic-layer-04-ratio-metrics-time
series: semantic-layer
part: 4
draft: true
---

Part 3 ended with a warning: a sum of sums is fine, an average of averages is not. This part adds a ratio metric, average order value, and lets you ask for it by day, week or month. You will see the wrong number a daily dashboard produces, then make the compiler divide at the right grain. You need the Part 1–3 files.

## What you will build

One metric, two ways to get a weekly or monthly value. Left: the average of daily values. Right: total item value divided by total paid orders. This is `python3 naive.py`:

```text
grain  period    avg of daily  sum / sum
week   2026-W09         45.00      45.00
week   2026-W10             -          -
week   2026-W13         60.00      60.00
week   2026-W14         55.00      37.50
month  2026-03          50.00      50.00
month  2026-04          55.00      37.50
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Ratio metric** | A metric defined as numerator / denominator, such as item value per paid order. |
| **Time grain** | The size of the time bucket a metric is grouped by: day, week or month. |
| **Additive measure** | A measure whose values for two buckets can be added to get the combined bucket: `SUM` and `COUNT` are, an average is not. |
| **Rollup** | Recomputing a metric at a coarser grain from a table that was already grouped at a finer one. |

## 1. Add four April orders and three time grains

**Input.** March has one order per day, which hides the problem. Four April orders fix that: three small ones on one day, one large one two days later.

| id | customer | ordered_at | items | item value |
|---|---|---|---|---|
| 5 | eve | 2026-04-06 | 1 × mug 10.0 | 10.0 |
| 6 | fay | 2026-04-06 | 1 × mug 10.0 | 10.0 |
| 7 | gus | 2026-04-06 | 1 × rug 40.0 | 40.0 |
| 8 | ana | 2026-04-08 | 3 × lamp 30.0 | 90.0 |

**Code.** Save as `april.py`. It builds the Part 1 shop, then inserts the new rows:

```python
from shop import build

def build_more(path="shop.db"):
    db = build(path)
    db.executescript("""
    INSERT INTO orders VALUES
      (5, 'eve', 'paid', '2026-04-06', 5.0, 15.0),
      (6, 'fay', 'paid', '2026-04-06', 5.0, 15.0),
      (7, 'gus', 'paid', '2026-04-06', 5.0, 45.0),
      (8, 'ana', 'paid', '2026-04-08', 0.0, 90.0);
    INSERT INTO order_items VALUES
      (5, 'mug', 1, 10.0), (6, 'mug', 1, 10.0),
      (7, 'rug', 1, 40.0), (8, 'lamp', 3, 30.0);
    """)
    db.commit()
    return db
```

Add to `model.py`, right above `if __name__`. One template per grain turns `o.ordered_at` into a dimension. The ratio metric names its two parts instead of an expression:

```python
# Part 4: three time grains, a count measure, a ratio metric
GRAINS = {"day": "date({})", "week": "strftime('%Y-W%W', {})", "month": "substr({}, 1, 7)"}
for g, f in GRAINS.items():
    MODEL["dimensions"][g] = {"entity": "orders", "expr": f.format("o.ordered_at")}
MODEL["measures"]["paid_orders"] = {"entity": "orders", "agg": "COUNT",
                                    "expr": "o.id", "filter": "o.status = 'paid'"}
MODEL["metrics"]["aov"] = {"type": "ratio", "numerator": "item_value",
                           "denominator": "paid_orders", "owner": "sales", "version": 1}
```

Save the check as `grains.py`:

```python
from april import build_more
from model import MODEL

dims = ", ".join(MODEL["dimensions"][g]["expr"] for g in ("day", "week", "month"))
sql = f"SELECT o.id, o.status, {dims} FROM orders o ORDER BY o.id"
for row in build_more().execute(sql):
    print(row)
```

**Output** of `python3 grains.py`:

```text
(1, 'paid', '2026-03-02', '2026-W09', '2026-03')
(2, 'paid', '2026-03-05', '2026-W09', '2026-03')
(3, 'cancelled', '2026-03-09', '2026-W10', '2026-03')
(4, 'paid', '2026-03-30', '2026-W13', '2026-03')
(5, 'paid', '2026-04-06', '2026-W14', '2026-04')
(6, 'paid', '2026-04-06', '2026-W14', '2026-04')
(7, 'paid', '2026-04-06', '2026-W14', '2026-04')
(8, 'paid', '2026-04-08', '2026-W14', '2026-04')
```

**Notice:** `%W` starts weeks on Monday, so orders 5–8 share week 14. Orders 1 and 2 share week 9.

## 2. Compile a ratio at the day grain

**Input.** `aov` by `day`. Its numerator lives on `order_items`, its denominator on `orders`.

**Code.** Append to `compiler.py`. The ratio becomes an ordinary metric expression, so `compile_safe` from Part 3 handles the joins. `1.0 *` forces real division, and `NULLIF` turns a zero denominator into NULL:

```python
# Part 4, step 2: a ratio divides last, after both sums at the requested grain
def ratio_expr(m):
    return f"1.0 * {m['numerator']} / NULLIF({m['denominator']}, 0)"

for m in MODEL["metrics"].values():
    if m.get("type") == "ratio":
        m["expr"] = ratio_expr(m)
```

The runner `ratio.py`:

```python
import sys
from april import build_more
from compiler import compile_safe

metric, by = sys.argv[1], sys.argv[2:]
sql = compile_safe(metric, by)
print(sql)
print("--")
for row in build_more().execute(sql):
    print(row)
```

**Output** of `python3 ratio.py aov day`:

```text
SELECT *, 1.0 * COALESCE(item_value, 0) / NULLIF(COALESCE(paid_orders, 0), 0) AS aov FROM (
SELECT date(o.ordered_at) AS day, SUM(CASE WHEN o.status = 'paid' THEN i.item_value END) AS item_value, COUNT(CASE WHEN o.status = 'paid' THEN o.id END) AS paid_orders
FROM orders o
LEFT JOIN (SELECT i.order_id, SUM(i.qty * i.unit_price) AS item_value FROM order_items i GROUP BY i.order_id) i ON o.id = i.order_id
GROUP BY day
)
--
('2026-03-02', 50.0, 1, 50.0)
('2026-03-05', 40.0, 1, 40.0)
('2026-03-09', None, 0, None)
('2026-03-30', 60.0, 1, 60.0)
('2026-04-06', 60.0, 3, 20.0)
('2026-04-08', 90.0, 1, 90.0)
```

**Notice:** Part 3's fan-out check still runs. `order_items` is pre-aggregated, so order 1 counts as exactly one paid order. March 9 has only a cancelled order, so its `aov` is NULL and the query does not fail.

## 3. Change the grain and compare

**Input.** The six daily rows above. A common dashboard stores them, then shows the weekly value as `AVG(aov)`. The semantic layer instead compiles `aov` again at the week grain.

```mermaid
flowchart LR
  subgraph N["average of daily ratios: 55.00"]
    N1["04-06 · 60.0 / 3 = 20.0"] --> NA["(20.0 + 90.0) / 2"]
    N2["04-08 · 90.0 / 1 = 90.0"] --> NA
  end
  subgraph S["sum / sum: 37.50"]
    S1["04-06 · 60.0, 3 orders"] --> SA["(60.0 + 90.0) / (3 + 1)"]
    S2["04-08 · 90.0, 1 order"] --> SA
  end
```

**Code.** Save as `naive.py`:

```python
from april import build_more
from compiler import compile_safe
from model import GRAINS

db = build_more()
db.execute(f"CREATE TEMP TABLE daily AS {compile_safe('aov', ['day'])}")
show = lambda x: "-" if x is None else f"{x:.2f}"
print(f"{'grain':6} {'period':9} {'avg of daily':>12} {'sum / sum':>10}")
for g in ("week", "month"):
    naive = dict(db.execute(f"SELECT {GRAINS[g].format('day')}, AVG(aov) FROM daily GROUP BY 1"))
    for period, _, _, right in db.execute(compile_safe("aov", [g])):
        print(f"{g:6} {period:9} {show(naive[period]):>12} {show(right):>10}")
```

**Output** of `python3 naive.py`:

```text
grain  period    avg of daily  sum / sum
week   2026-W09         45.00      45.00
week   2026-W10             -          -
week   2026-W13         60.00      60.00
week   2026-W14         55.00      37.50
month  2026-03          50.00      50.00
month  2026-04          55.00      37.50
```

**Notice:** March agrees because every March day has exactly one paid order. In April, one day with a single 90.0 order gets the same weight as a day with three orders. Real AOV is 150.0 / 4 = 37.50.

## 4. Roll a daily table up without averaging ratios

**Input.** Sometimes you do want a stored daily table, because it is cheap to read. Then keep both parts in it, next to the ratio.

```mermaid
flowchart LR
  O["orders · 8 rows"] -- "compile_safe aov by day" --> D["daily_aov · 6 rows<br/>04-06: 60.0, 3, 20.0<br/>04-08: 90.0, 1, 90.0"]
  D -- "SUM parts, then divide" --> R["W14: 150.0 / 4 = 37.5"]
  D -. "AVG(aov)" .-> W["W14: 55.0, wrong"]
```

**Code.** Append to `compiler.py`. The rollup sums the numerator and the denominator per bucket, then divides. It refuses parts it cannot add back together:

```python
# Part 4, step 4: roll a stored daily table up by re-adding its parts
from model import GRAINS
ADDITIVE = {"SUM", "COUNT"}

def compile_rollup(metric, table, grain):
    m = MODEL["metrics"][metric]
    num, den = m["numerator"], m["denominator"]
    for p in (num, den):
        if MODEL["measures"][p]["agg"] not in ADDITIVE:
            raise ValueError(f"{p} uses {MODEL['measures'][p]['agg']}: its parts do not add up")
    return (f"SELECT {GRAINS[grain].format('day')} AS {grain}, "
            f"SUM({num}) AS {num}, SUM({den}) AS {den},\n"
            f"       {ratio_expr({'numerator': f'SUM({num})', 'denominator': f'SUM({den})'})} AS {metric}\n"
            f"FROM {table} GROUP BY {grain}")
```

The runner `rollup.py`:

```python
import sys
from april import build_more
from compiler import compile_safe, compile_rollup

db = build_more()
db.execute(f"CREATE TEMP TABLE daily_aov AS {compile_safe('aov', ['day'])}")
sql = compile_rollup("aov", "daily_aov", sys.argv[1])
print(sql)
print("--")
for row in db.execute(sql):
    print(row)
```

**Output** of `python3 rollup.py month`:

```text
SELECT substr(day, 1, 7) AS month, SUM(item_value) AS item_value, SUM(paid_orders) AS paid_orders,
       1.0 * SUM(item_value) / NULLIF(SUM(paid_orders), 0) AS aov
FROM daily_aov GROUP BY month
--
('2026-03', 150.0, 3, 50.0)
('2026-04', 150.0, 4, 37.5)
```

**Notice:** both months had 150.0 of items, but April spread it over four orders. The rollup matches step 3's right column without touching `orders` again.

## Common mistake: integer division

A ratio of two counts looks harmless. Saved as `mistake.py`:

```python
from april import build_more

db = build_more()
for label, top in [("plain", ""), ("1.0 *", "1.0 * ")]:
    sql = f"""SELECT {top}COUNT(CASE WHEN status = 'paid' THEN id END)
                  / COUNT(id) FROM orders"""
    print(f"{label:6} paid_rate = {db.execute(sql).fetchone()[0]}")
```

**Output:**

```text
plain  paid_rate = 0
1.0 *  paid_rate = 0.875
```

**Fix:** sqlite divides two integers as integers, so 7 / 8 becomes 0. Put `1.0 *` in the compiler, as `ratio_expr` does, so no metric author has to remember it.

## Recap

- A ratio metric is stored as two measures and divided last, after both are summed at the requested grain.
- Averaging daily ratios gives a day with one order the same weight as a day with many. The two numbers agree only when every day has the same denominator.
- A stored daily table can be rolled up safely if it keeps the numerator and the denominator, and both are additive.

**Try it:** add a fifth April order in `april.py`: 20.0 of items on 2026-04-08. Predict both April numbers in `naive.py`, then run it.

## Check yourself

1. Why do the two columns agree for week 9 but not week 14?
2. A dashboard table stores only `day` and `aov`. Can you recover April's 37.50 from it?
3. `compile_rollup` refuses a measure with `AVG`. Why is `COUNT(DISTINCT customer)` also unsafe to re-add?

<details><summary>See answers</summary>

1. Week 9 has one paid order on each of its two days, so both days carry equal weight either way. Week 14 has three orders on one day and one on the other.
2. No. 20.0 and 90.0 do not tell you how many orders stood behind each value. You need `paid_orders` per day.
3. A customer who orders on two days is counted once per day. Adding the daily counts counts that customer twice.

</details>

**Read more:** distinct counts and period-to-date metrics need their own rollup rules and are left out here. Part 5 exports this model, ratio metric included, to an open format.

*Next up — Part 5: Exporting to an Open Interchange Format.*
