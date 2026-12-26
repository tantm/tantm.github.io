---
title: 'Operational Ontology: Objects, Links, Actions'
description: 'Model the shop as Order and Customer objects joined by links, then change it only through actions such as refund_order, each with preconditions, one edit and an audit row. Four actions run, two are blocked, and March revenue from Parts 1–4 moves from 135.0 to 65.0 with every change traced in the edit history.'
date: 2026-12-25
category: Data
tags: [semantic-layer, ontology, audit-log, sqlite]
lang: en
translationKey: semantic-layer-07-operational-ontology-objects
series: semantic-layer
part: 7
draft: true
---

Parts 1–6 made reading the shop safe. This part makes writing to it safe. A support agent refunds an order, and the revenue metric has to move by exactly that amount, with a record of who did it. You will describe the shop as objects and links, and allow changes only through actions. You need the Part 1–4 files.

## What you will build

Two support agents run four actions. Two pass their preconditions, two are blocked, and every attempt lands in the edit history:

```text
$ python3 history.py
#1 2026-12-26 13:11:50 sam  refund_order(amount=10.0)  Order 2  applied  refunded 0 -> 10.0
#2 2026-12-26 13:11:50 sam  refund_order(amount=5.0)   Order 3  BLOCKED  failed: order is paid
#3 2026-12-26 13:11:50 kim  refund_order(amount=40.0)  Order 1  BLOCKED  failed: refunds <= item value
#4 2026-12-26 13:11:50 kim  cancel_order()             Order 4  applied  status paid -> cancelled
```

The Part 2 metric `revenue` reads the same tables, so March drops from 135.0 to 65.0, and no query changed.

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Object type** | A business thing with a key and properties, such as Order, built on top of one or more tables. |
| **Link** | A named relation between two object types, such as Customer → orders. |
| **Action** | The only allowed way to change objects: a name, its parameters, preconditions and one edit. |
| **Precondition** | A rule checked against the current object before the edit; if one fails, nothing is written. |
| **Edit history** | An append-only log of every action attempt: who, when, on which object, and what changed. |

## 1. Describe Order and Customer as objects

**Input.** The Part 1 shop: four orders, five item rows, one 15.0 refund on order 1. The shop has no customers table, only a `customer` column on `orders`.

**Code.** Save as `ontology.py`. Each object type is a key plus a SQL source. `Order` gets two derived properties, `items` and `refunded`, so rules can read them without writing joins:

```python
import sqlite3

OBJECTS = {
    "Customer": {"key": "name",
                 "source": "SELECT DISTINCT customer AS name FROM orders"},
    "Order":    {"key": "id",
                 "source": """SELECT o.id, o.customer, o.status, o.ordered_at,
                    (SELECT SUM(qty * unit_price) FROM order_items i
                      WHERE i.order_id = o.id) AS items,
                    (SELECT COALESCE(SUM(amount), 0) FROM refunds r
                      WHERE r.order_id = o.id) AS refunded
                    FROM orders o"""},
    "Refund":   {"key": "id",
                 "source": "SELECT rowid AS id, order_id, amount, refunded_at FROM refunds"},
}

# link name -> (target type, property here, property there)
LINKS = {
    "Customer": {"orders":   ("Order",    "name", "customer")},
    "Order":    {"customer": ("Customer", "customer", "name"),
                 "refunds":  ("Refund",   "id", "order_id")},
}

def open_db(path="shop.db"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    return db

def find(db, kind, prop, value):
    sql = f"SELECT * FROM ({OBJECTS[kind]['source']}) WHERE {prop} = ?"
    return [dict(r) for r in db.execute(sql, [value])]

def get(db, kind, key):
    found = find(db, kind, OBJECTS[kind]["key"], key)
    return found[0] if found else None

def follow(db, kind, obj, link):
    target, here, there = LINKS[kind][link]
    return find(db, target, there, obj[here])
```

`reset.py` rebuilds the Part 1 tables and adds an empty `edits` table. `browse.py` walks two links:

```python
# reset.py
from shop import build

db = build()
db.executescript("""
DROP TABLE IF EXISTS edits;
CREATE TABLE edits (seq INTEGER PRIMARY KEY, at TEXT, actor TEXT, action TEXT,
                    target TEXT, result TEXT, detail TEXT);
""")
print("shop.db rebuilt, edit history empty")
```

```python
# browse.py
from ontology import open_db, get, follow

db = open_db()
ben = get(db, "Customer", "ben")
print("Customer", ben)
for o in follow(db, "Customer", ben, "orders"):
    print("  orders ->", o)
order = get(db, "Order", 1)
print("Order 1 customer ->", follow(db, "Order", order, "customer"))
print("Order 1 refunds  ->", follow(db, "Order", order, "refunds"))
```

**Output** of `python3 reset.py && python3 browse.py`:

```text
shop.db rebuilt, edit history empty
Customer {'name': 'ben'}
  orders -> {'id': 2, 'customer': 'ben', 'status': 'paid', 'ordered_at': '2026-03-05', 'items': 40.0, 'refunded': 0}
Order 1 customer -> [{'name': 'ana'}]
Order 1 refunds  -> [{'id': 1, 'order_id': 1, 'amount': 15.0, 'refunded_at': '2026-03-20'}]
```

**Notice:** `Customer` has no table of its own. The object type gives it a key and links, and the tables stay as they are.

```mermaid
flowchart LR
  C1["Customer ben"] -- "orders" --> O2["Order 2 · paid<br/>items 40.0 · refunded 0"]
  C2["Customer ana"] -- "orders" --> O1["Order 1 · paid<br/>items 50.0 · refunded 15.0"]
  O1 -- "refunds" --> R1["Refund 1 · 15.0<br/>2026-03-20"]
  O1 -- "customer" --> C2
```

## 2. Define refund_order as an action

**Input.** Sam from support wants to refund 10.0 on ben's order 2.

**Code.** Save as `actions.py`. Each action names its object type, lists its preconditions as (rule, check) pairs, and returns one SQL edit. `run` checks, edits, and writes the audit row in the same transaction:

```python
from ontology import get

ACTIONS = {
    "refund_order": {
        "object": "Order",
        "preconditions": [
            ("order is paid",         lambda o, p: o["status"] == "paid"),
            ("amount is positive",    lambda o, p: p["amount"] > 0),
            ("refunds <= item value", lambda o, p: o["refunded"] + p["amount"] <= o["items"]),
        ],
        "edit": lambda o, p, at: ("INSERT INTO refunds VALUES (?, ?, ?)",
                                  [o["id"], p["amount"], at[:10]]),
    },
    "cancel_order": {
        "object": "Order",
        "preconditions": [
            ("order is paid",  lambda o, p: o["status"] == "paid"),
            ("no refunds yet", lambda o, p: o["refunded"] == 0),
        ],
        "edit": lambda o, p, at: ("UPDATE orders SET status = 'cancelled' WHERE id = ?",
                                  [o["id"]]),
    },
}

def run(db, actor, name, key, at, **params):
    a = ACTIONS[name]
    before = get(db, a["object"], key)
    failed = [rule for rule, ok in a["preconditions"] if not ok(before, params)]
    if failed:
        result, detail = "BLOCKED", "failed: " + ", ".join(failed)
    else:
        db.execute(*a["edit"](before, params, at))
        after = get(db, a["object"], key)
        result = "applied"
        detail = ", ".join(f"{k} {before[k]} -> {after[k]}"
                           for k in before if before[k] != after[k])
    call = name + "(" + ", ".join(f"{k}={v}" for k, v in params.items()) + ")"
    db.execute("INSERT INTO edits (at, actor, action, target, result, detail)"
               " VALUES (?, ?, ?, ?, ?, ?)",
               [at, actor, call, f"{a['object']} {key}", result, detail])
    db.commit()                      # the edit and its audit row land together
    return result, detail
```

The command line, `act.py`:

```python
import sys
from datetime import datetime
from actions import run
from ontology import open_db

actor, name, key, *args = sys.argv[1:]
params = {k: float(v) for k, v in (a.split("=") for a in args)}
at = datetime.now().isoformat(sep=" ", timespec="seconds")
result, detail = run(open_db(), actor, name, int(key), at, **params)
print(f"{name} Order {key}: {result}  {detail}")
```

**Output** of `python3 act.py sam refund_order 2 amount=10`:

```text
refund_order Order 2: applied  refunded 0 -> 10.0
```

**Notice:** the detail is a diff of the Order object, not of a table. The edit inserted a refunds row, and the object shows it as `refunded 0 -> 10.0`.

## 3. Block bad actions and print the history

**Input.** Three more attempts. Sam refunds cancelled order 3. Kim refunds 40.0 on order 1, which has 50.0 of items and 15.0 already refunded, then cancels dan's order 4.

```bash
python3 act.py sam refund_order 3 amount=5
python3 act.py kim refund_order 1 amount=40
python3 act.py kim cancel_order 4
```

**Output:**

```text
refund_order Order 3: BLOCKED  failed: order is paid
refund_order Order 1: BLOCKED  failed: refunds <= item value
cancel_order Order 4: applied  status paid -> cancelled
```

**Code.** `history.py` prints the log:

```python
from ontology import open_db

for e in open_db().execute("SELECT * FROM edits ORDER BY seq"):
    print(f"#{e['seq']} {e['at']} {e['actor']:4} {e['action']:26} "
          f"{e['target']:8} {e['result']:8} {e['detail']}")
```

**Output** of `python3 history.py`:

```text
#1 2026-12-26 13:11:50 sam  refund_order(amount=10.0)  Order 2  applied  refunded 0 -> 10.0
#2 2026-12-26 13:11:50 sam  refund_order(amount=5.0)   Order 3  BLOCKED  failed: order is paid
#3 2026-12-26 13:11:50 kim  refund_order(amount=40.0)  Order 1  BLOCKED  failed: refunds <= item value
#4 2026-12-26 13:11:50 kim  cancel_order()             Order 4  applied  status paid -> cancelled
```

**Notice:** blocked attempts are logged too, with the rule that stopped them. Kim's 40.0 would have pushed order 1 to 55.0 refunded on 50.0 of items.

```mermaid
flowchart LR
  A["refund_order<br/>Order 2, amount 10.0"] --> P{"3 preconditions"}
  P -- "all pass" --> E["edit: INSERT refunds<br/>(2, 10.0)"]
  E --> L["edits #1 applied<br/>refunded 0 -> 10.0"]
  L --> M["revenue March<br/>135.0 -> 125.0"]
  B["refund_order<br/>Order 3, amount 5.0"] --> Q{"order is paid?"}
  Q -- "no, cancelled" --> L2["edits #2 BLOCKED<br/>nothing written"]
```

## 4. The metrics from Parts 1–4 follow

**Input.** `metrics.py` compiles three metrics with Part 3's `compile_safe`. The compiler and model files are unchanged:

```python
from compiler import compile_safe
from ontology import open_db

db = open_db()
for metric, by in [("revenue", "month"), ("revenue", "customer"),
                   ("billed", "month"), ("aov", "month")]:
    rows = [(tuple(r)[0], tuple(r)[-1]) for r in db.execute(compile_safe(metric, [by]))]
    print(f"{metric:7} by {by:8} {rows}")
```

**Output** right after `reset.py`, then after the four actions:

```text
revenue by month    [('2026-03', 135.0)]
revenue by customer [('ana', 35.0), ('ben', 40.0), ('chi', 0), ('dan', 60.0)]
billed  by month    [('2026-03', 160.0)]
aov     by month    [('2026-03', 50.0)]
```

```text
revenue by month    [('2026-03', 65.0)]
revenue by customer [('ana', 35.0), ('ben', 30.0), ('chi', 0), ('dan', 0)]
billed  by month    [('2026-03', 100.0)]
aov     by month    [('2026-03', 45.0)]
```

**Notice:** 135.0 − 10.0 for ben − 60.0 for dan = 65.0. `aov` fell from 150.0 / 3 to 90.0 / 2 because the `paid` filter in Part 2's `item_value` now skips order 4. Each change on the metric matches one applied row in the history.

## Common mistake: writing to the table directly

A quick fix skips the action. Saved as `mistake.py`:

```python
from ontology import open_db

db = open_db()
db.execute("INSERT INTO refunds VALUES (3, 5.0, '2026-12-26')")   # straight to the table
db.commit()
```

**Output** of `python3 mistake.py && python3 metrics.py | head -2 && python3 history.py | wc -l`:

```text
revenue by month    [('2026-03', 60.0)]
revenue by customer [('ana', 35.0), ('ben', 30.0), ('chi', -5.0), ('dan', 0)]
4
```

**Fix:** chi's cancelled order now has negative revenue, and the history still has 4 rows, so nobody can say where the 5.0 came from. Give write access to the action runner only. Dashboards, scripts and people get read access.

## Recap

- Object types and links put business names on top of the tables you already have. Nothing gets copied.
- An action is a name, preconditions and one edit. The edit and its audit row commit together, and blocked attempts are logged as well.
- Metrics read the same tables, so every applied action shows up in the numbers. Every change in the numbers points back to one history row.

**Try it:** run `python3 act.py kim cancel_order 2`. Guess which rule blocks it, then run it.

## Check yourself

1. Sam's refund is dated 2026-12-26, yet March revenue dropped. Why?
2. Why does `cancel_order` require `no refunds yet`?

<details><summary>See answers</summary>

1. Part 2 groups `revenue` by the order's month, and refunds join through `orders`. A metric by refund date would need a different definition and a different name.
2. Cancelling order 1 would set its `item_value` to 0 through the `paid` filter, while its 15.0 refund stays. Ana's revenue would become −15.0, the same kind of error as chi's −5.0 above.

</details>

**Read more:** per-actor permissions, undo through compensating actions, and actions that call outside systems are left out here. Part 8 treats the catalog as a graph to find everything a changed column breaks.

*Next up — Part 8: The Catalog as a Graph: Impact Analysis.*
