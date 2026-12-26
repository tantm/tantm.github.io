---
title: 'The Catalog as a Graph: Impact Analysis'
description: 'Turn the model, dashboards, ontology and contract from Parts 2–7 into one lineage graph of 36 nodes and 50 edges, then walk it breadth-first to answer "if orders.status changes, what breaks?". Prints 13 affected nodes with a path for each, and shows table-level lineage raising 7 false alarms.'
date: 2026-12-25
category: Data
tags: [semantic-layer, lineage, data-catalog, graph]
lang: en
translationKey: semantic-layer-08-catalog-as-graph
series: semantic-layer
part: 8
draft: true
---

Part 6 caught a new `status` value at the door. Before you let it in, you need the list of everything it touches. This part collects the lineage that Parts 2–7 already wrote down into one graph. Then a breadth-first search answers "if `orders.status` changes, what breaks?". You need the Part 1–7 files.

## What you will build

One command, one column, every downstream object with the path that reaches it. This is the tail of `python3 impact.py column:orders.status`:

```text
dashboard:sales_customers  orders.status -filter-> item_value -uses-> aov -shows-> sales_customers
dashboard:billing_daily    orders.status -filter-> item_value -uses-> billed -shows-> billing_daily
dashboard:finance_monthly  orders.status -filter-> item_value -uses-> revenue -shows-> finance_monthly
13 affected by column:orders.status
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Data catalog** | One list of every data object you own: tables, columns, metrics, dashboards, with owners. |
| **Lineage edge** | "A feeds B": a column feeds a measure, a metric feeds a dashboard. |
| **Impact analysis** | Follow lineage edges downstream from one changed object to find everything that reads it. |
| **Column-level lineage** | Edges start at single columns, so `orders.status` and `orders.customer` are separate nodes. |
| **Table-level lineage** | Edges start at whole tables, so any change to `orders` reaches everything that reads `orders`. |

## 1. Collect the edges you already have

**Input.** No new metadata. Each file from earlier parts already says what it reads:

| Artifact | From part | Edges it gives |
|---|---|---|
| `MODEL` dimensions and measures | 2–4 | column → dimension, column → measure (`expr`, `filter`, `join`) |
| `MODEL` metrics | 2–4 | measure → metric |
| `dashboards.py` (new, below) | 8 | metric → dashboard, dimension → dashboard |
| Order and Customer properties, action rules | 7 | column → property → action |
| `orders.contract.json` | 6 | column → contract |

First add one metric to `model.py`, right above `if __name__`. It is the only metric that never reads `status`:

```python
# Part 8: one metric that never reads status
MODEL["metrics"]["refunded"] = {"expr": "refund_amount", "owner": "finance", "version": 1}
```

Save the dashboards as `dashboards.py`. Each panel is one metric sliced by one dimension, the same pairs `metrics.py` used in Part 7:

```python
# Part 8: each dashboard is a list of (metric, dimension) panels
DASHBOARDS = {
    "finance_monthly": [("revenue", "month"), ("refunded", "month")],
    "sales_customers": [("revenue", "customer"), ("aov", "month")],
    "billing_daily":   [("billed", "day")],
    "refunds_watch":   [("refunded", "customer")],
}
```

**Code.** Save as `catalog.py`. It finds every `alias.column` in the model's expressions, filters and join keys. Part 7's preconditions are Python lambdas, so their reads are registered by hand:

```python
import json, re
from collections import Counter
from compiler import measures_of
from dashboards import DASHBOARDS
from model import MODEL

ALIAS = {e["alias"]: n for n, e in MODEL["entities"].items()}

# Part 7's preconditions are Python lambdas the catalog cannot read,
# so the team registers what each property and action reads.
PROPERTIES = {"Order.status": ["orders.status"], "Order.customer": ["orders.customer"],
              "Order.items": ["order_items.qty", "order_items.unit_price"],
              "Order.refunded": ["refunds.amount"], "Customer.name": ["orders.customer"]}
ACTION_READS = {"refund_order": ["Order.status", "Order.refunded", "Order.items"],
                "cancel_order": ["Order.status", "Order.refunded"]}

def columns(sql):
    return sorted({f"{ALIAS[a]}.{c}" for a, c in re.findall(r"\b(\w+)\.(\w+)", sql)
                   if a in ALIAS})

def lineage():
    edges = []                                   # (upstream, downstream, how)
    for d, x in MODEL["dimensions"].items():
        edges += [(f"column:{c}", f"dimension:{d}", "expr") for c in columns(x["expr"])]
    for m, x in MODEL["measures"].items():
        for part in ("expr", "filter"):
            edges += [(f"column:{c}", f"measure:{m}", part) for c in columns(x.get(part, ""))]
        home = MODEL["entities"][x["entity"]]
        others = {c.split(".")[0] for c in columns(x["expr"] + " " + x.get("filter", ""))}
        for other in others - {x["entity"]}:
            edges += [(f"column:{c}", f"measure:{m}", "join") for c in columns(home["join"][other])]
    for name in MODEL["metrics"]:
        edges += [(f"measure:{m}", f"metric:{name}", "uses") for m in measures_of(name)]
    for board, panels in DASHBOARDS.items():
        for metric, dim in panels:
            edges += [(f"metric:{metric}", f"dashboard:{board}", "shows"),
                      (f"dimension:{dim}", f"dashboard:{board}", "slices")]
    for prop, cols in PROPERTIES.items():
        edges += [(f"column:{c}", f"property:{prop}", "reads") for c in cols]
    for action, props in ACTION_READS.items():
        edges += [(f"property:{p}", f"action:{action}", "checks") for p in props]
    contract = json.load(open("orders.contract.json"))
    for p in contract["schema"][0]["properties"]:
        edges.append((f"column:orders.{p['name']}", f"contract:{contract['id']}", "governs"))
    return sorted(set(edges))

if __name__ == "__main__":
    edges = lineage()
    nodes = {n for a, b, _ in edges for n in (a, b)}
    print(f"{len(nodes)} nodes, {len(edges)} edges")
    print("nodes by kind:", dict(Counter(n.split(":")[0] for n in sorted(nodes))))
    print("edges into measure:item_value")
    for a, b, how in edges:
        if b == "measure:item_value":
            print(f"   {a:30} --{how}-->")
```

**Output** of `python3 catalog.py`:

```text
36 nodes, 50 edges
nodes by kind: {'action': 2, 'column': 11, 'contract': 1, 'dashboard': 4, 'dimension': 5, 'measure': 4, 'metric': 4, 'property': 5}
edges into measure:item_value
   column:order_items.order_id    --join-->
   column:order_items.qty         --expr-->
   column:order_items.unit_price  --expr-->
   column:orders.id               --join-->
   column:orders.status           --filter-->
```

**Notice:** `item_value` reads two columns of `orders` that its own formula never shows. One is the `paid` filter, the other is the join key it needs to reach that filter.

Here is the part of the graph around `status`, with each node's March value from Part 7:

```mermaid
flowchart LR
  S["orders.status<br/>paid · cancelled"] -- "filter: status = 'paid'" --> IV["measure item_value<br/>150.0"]
  S -- "filter" --> SF["measure shipping_fee<br/>10.0"]
  S -- "filter" --> PO["measure paid_orders<br/>3"]
  IV -- "uses" --> REV["metric revenue<br/>135.0"]
  IV -- "uses" --> AOV["metric aov<br/>50.0"]
  PO -- "uses" --> AOV
  IV -- "uses" --> BIL["metric billed<br/>160.0"]
  SF -- "uses" --> BIL
  REV -- "shows" --> FM["finance_monthly"]
  AOV -- "shows" --> SC["sales_customers"]
  BIL -- "shows" --> BD["billing_daily"]
  RA["refunds.amount"] -- "expr" --> RM["measure refund_amount<br/>15.0"]
  RM -- "uses" --> RF["metric refunded<br/>15.0"]
  RF -- "shows" --> RW["refunds_watch"]
  C["orders.customer"] -- "expr" --> DC["dimension customer"]
  DC -- "slices" --> RW
```

## 2. Walk downstream from one column

**Input.** The upstream team wants to add `settled` to `orders.status`, the change Part 6 labelled breaking. Who has to hear about it?

**Code.** Save as `impact.py`. It is a plain breadth-first search over the edges, pointed downstream. The first path that reaches a node is the shortest, so that is the one it keeps:

```python
import sys
from collections import deque
from catalog import lineage

def impact(start, edges):
    down = {}
    for a, b, how in edges:
        down.setdefault(a, []).append((b, how))
    paths, todo = {start: start.split(':')[1]}, deque([start])
    while todo:                                  # breadth-first: shortest path wins
        node = todo.popleft()
        for nxt, how in down.get(node, []):
            if nxt not in paths:
                paths[nxt] = f"{paths[node]} -{how}-> {nxt.split(':')[1]}"
                todo.append(nxt)
    del paths[start]
    return paths

if __name__ == "__main__":
    start = sys.argv[1]
    hit = impact(start, lineage())
    for node, path in hit.items():
        print(f"{node:26} {path}")
    print(f"{len(hit)} affected by {start}")
```

**Output** of `python3 impact.py column:orders.status`:

```text
contract:shop-orders       orders.status -governs-> shop-orders
measure:item_value         orders.status -filter-> item_value
measure:paid_orders        orders.status -filter-> paid_orders
measure:shipping_fee       orders.status -filter-> shipping_fee
property:Order.status      orders.status -reads-> Order.status
metric:aov                 orders.status -filter-> item_value -uses-> aov
metric:billed              orders.status -filter-> item_value -uses-> billed
metric:revenue             orders.status -filter-> item_value -uses-> revenue
action:cancel_order        orders.status -reads-> Order.status -checks-> cancel_order
action:refund_order        orders.status -reads-> Order.status -checks-> refund_order
dashboard:sales_customers  orders.status -filter-> item_value -uses-> aov -shows-> sales_customers
dashboard:billing_daily    orders.status -filter-> item_value -uses-> billed -shows-> billing_daily
dashboard:finance_monthly  orders.status -filter-> item_value -uses-> revenue -shows-> finance_monthly
13 affected by column:orders.status
```

**Notice:** the list is sorted by distance, so direct readers come first. `refunds_watch` is missing even though it slices by `customer`, a column of the same table.

## 3. Check the prediction against a real file

**Input.** Part 6's `orders_v2b.csv`: the v1 file with only ben's status changed to `settled`. Load it with Part 6's `load.py`, render every dashboard, and compare with v1.

**Code.** Save as `verify.py`:

```python
from catalog import lineage
from compiler import compile_safe
from dashboards import DASHBOARDS
from impact import impact
from load import load

def render(csv_path):
    db = load(csv_path)
    return {board: [[(tuple(r)[0], tuple(r)[-1]) for r in db.execute(compile_safe(m, [d]))]
                    for m, d in panels]
            for board, panels in DASHBOARDS.items()}

hit = impact("column:orders.status", lineage())
before, after = render("orders_v1.csv"), render("orders_v2b.csv")
for board, panels in DASHBOARDS.items():
    said = "affected" if f"dashboard:{board}" in hit else "safe    "
    moved = [f"{m} by {d}" for (m, d), x, y in zip(panels, before[board], after[board]) if x != y]
    print(f"{board:16} predicted {said}  moved: {', '.join(moved) or '-'}")
print("finance_monthly revenue:", before["finance_monthly"][0], "->", after["finance_monthly"][0])
```

**Output** of `python3 verify.py`:

```text
finance_monthly  predicted affected  moved: revenue by month
sales_customers  predicted affected  moved: revenue by customer, aov by month
billing_daily    predicted affected  moved: billed by day
refunds_watch    predicted safe      moved: -
finance_monthly revenue: [('2026-03', 135.0)] -> [('2026-03', 95.0)]
```

**Notice:** every dashboard the graph flagged moved, and the one it called safe did not. In `finance_monthly` only the `revenue` panel moved, because the graph tracks dashboards, not single panels.

## Common mistake: lineage at table level

Many catalogs start with table-level lineage, because "dashboard X reads table `orders`" can be read straight from the query log. Saved as `mistake.py`, this collapses every column node to its table and walks again:

```python
from collections import Counter
from catalog import lineage
from impact import impact

def table_level(node):                        # column:orders.status -> table:orders
    return "table:" + node[7:].split(".")[0] if node.startswith("column:") else node

edges = lineage()
coarse = sorted({(table_level(a), table_level(b), how) for a, b, how in edges})
fine = impact("column:orders.status", edges)
rough = impact("table:orders", coarse)
for label, hit in (("column-level", fine), ("table-level ", rough)):
    kinds = Counter(n.split(":")[0] for n in hit)
    print(f"{label} {len(hit):2} affected  {dict(sorted(kinds.items()))}")
print("false alarms:", ", ".join(sorted(set(rough) - set(fine))))
```

**Output** of `python3 mistake.py`:

```text
column-level 13 affected  {'action': 2, 'contract': 1, 'dashboard': 3, 'measure': 3, 'metric': 3, 'property': 1}
table-level  20 affected  {'action': 2, 'contract': 1, 'dashboard': 4, 'dimension': 4, 'measure': 3, 'metric': 3, 'property': 3}
false alarms: dashboard:refunds_watch, dimension:customer, dimension:day, dimension:month, dimension:week, property:Customer.name, property:Order.customer
```

```mermaid
flowchart LR
  subgraph C["column-level: 13 affected"]
    C1["orders.status"] --> C2["3 measures · 3 metrics<br/>3 dashboards · 2 actions<br/>1 property · 1 contract"]
  end
  subgraph T["table-level: 20 affected"]
    T1["table orders"] --> T2["the same 13"]
    T1 --> T3["+7 false alarms<br/>4 time and customer dimensions<br/>refunds_watch · 2 properties"]
  end
```

**Fix:** keep column nodes. Table-level lineage misses nothing here, but it over-reports by 7 of 20. Owners who get false alarms every week stop reading the alerts.

## Recap

- The lineage was already written down. The model holds expressions, filters and join keys. Dashboards, ontology and contract list what they read.
- Impact analysis is a breadth-first search downstream from the changed node. Keep the path, so each owner sees why they are on the list.
- Collect lineage per column. Table-level edges flag every reader of the table, and here 7 of 20 alerts were wrong.

**Try it:** run `python3 impact.py column:orders.shipping`. Predict the number of affected nodes and the one dashboard on the list before you run it.

## Check yourself

1. Why does `item_value` depend on `orders.id`, when its formula is `i.qty * i.unit_price`?
2. `refunds_watch` slices by `customer`, which lives on `orders`. Which change to `orders` would put it on the list?
3. `verify.py` found that the `refunded` panel of `finance_monthly` did not move. Is the graph wrong to flag that dashboard?

<details><summary>See answers</summary>

1. Its `paid` filter reads `o.status`, so every query must join `order_items` to `orders` on `o.id = i.order_id`. If `orders.id` changes type, that join breaks.
2. Renaming or dropping `orders.customer`, as Part 6's v2 file did. `python3 impact.py column:orders.customer` lists `refunds_watch` through `dimension:customer`.
3. No. The dashboard shows `revenue`, which did move. Panel nodes between metric and dashboard would make the warning more precise.

</details>

**Read more:** here every edge came from metadata we wrote by hand. Part 9 reads the edges out of plain SQL, for views and hand-written dashboard queries that have no model behind them.

*Next up — Part 9: Column-Level Lineage from SQL.*
