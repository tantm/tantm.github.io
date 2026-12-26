---
title: 'Data Contracts that Catch Breaking Changes'
description: 'Write a contract for the orders CSV that feeds the shop, then check each new file against it with 40 lines of stdlib Python. A renamed column and a new status value drop March revenue from 135.0 to 95.0 without an error; the contract check stops that file first and labels each change as breaking or safe.'
date: 2026-12-25
category: Data
tags: [semantic-layer, data-contracts, odcs, csv]
lang: en
translationKey: semantic-layer-06-data-contracts-catch
series: semantic-layer
part: 6
draft: true
---

Parts 1–5 made the metric definition safe. This part protects the data underneath it. The orders table now arrives as a CSV from another team, and one ordinary-looking release changes March revenue without a single error. You will write a contract for that file and check every new file against it before loading. You need the Part 1–5 files.

## What you will build

A checker that reads the contract and the file, and a classifier that compares two contract versions. On the new upstream file they print:

```text
$ python3 contract.py orders.contract.json orders_v2.csv
contract shop-orders 1.0.0  file orders_v2.csv
  ERROR column customer: missing from file
  ERROR row 2 status: 'settled' not in ['paid', 'cancelled']
  note  column customer_name: not in contract, ignored
  note  column currency: not in contract, ignored
FAIL 2 errors, 2 notes
$ python3 classify.py orders.contract.json orders.contract.v2.json
BREAKING customer: column removed
BREAKING status: new values ['settled']
safe     currency: column added
safe     customer_name: column added
2 breaking, 2 safe: 1.0.0 -> 1.1.0 needs a major version
```

```mermaid
flowchart LR
  V2["orders_v2.csv<br/>customer → customer_name<br/>ben: status settled"] -- "load.py, no check" --> M["March revenue 95.0<br/>was 135.0<br/>customer = None"]
  V2 -- "contract.py" --> C["FAIL · 2 errors"]
  C -- "load skipped" --> K["dashboard keeps 135.0"]
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Data contract** | A file the producer and the consumers agree on: which columns, which types, which may be empty, which values are allowed. |
| **Breaking change** | A change after which a file can fail the old contract, so existing consumers may compute something wrong. |
| **Safe change** | A change after which every new file still passes the old contract, such as an added column. |
| **ODCS** | Open Data Contract Standard, a YAML/JSON format for data contracts maintained by the Bitol project. |

What's new (2026): [ODCS v3.2.0](https://github.com/bitol-io/open-data-contract-standard/releases/tag/v3.2.0), released on 8 September 2026, added allowed-value lists (`enum`) and measure/dimension roles to properties. The contract below uses that version and passes its official JSON Schema.

## 1. Load the upstream CSV and get 135.0

**Input.** The order service exports `orders_v1.csv`. It holds the same four orders as Part 1:

```text
id,customer,status,ordered_at,shipping,total
1,ana,paid,2026-03-02,5.0,55.0
2,ben,paid,2026-03-05,5.0,45.0
3,chi,cancelled,2026-03-09,5.0,15.0
4,dan,paid,2026-03-30,0.0,60.0
```

**Code.** Save as `load.py`. It builds the Part 1 shop for items and refunds, then replaces `orders` with the CSV rows:

```python
import csv
from shop import build

COLUMNS = ["id", "customer", "status", "ordered_at", "shipping", "total"]

def load(path, db_path="shop.db"):
    db = build(db_path)                       # items and refunds from Part 1
    db.execute("DELETE FROM orders")
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            db.execute("INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?)",
                       [row.get(c) for c in COLUMNS])   # a missing column becomes NULL
    db.commit()
    return db
```

The runner `report.py` compiles `revenue` with Part 3's `compile_safe`:

```python
import sys
from compiler import compile_safe
from load import load

db = load(sys.argv[1])
for by in ("month", "customer"):
    rows = [(r[0], r[-1]) for r in db.execute(compile_safe("revenue", [by]))]
    print(f"revenue by {by:8} {rows}")
```

**Output** of `python3 report.py orders_v1.csv`:

```text
revenue by month    [('2026-03', 135.0)]
revenue by customer [('ana', 35.0), ('ben', 40.0), ('chi', 0), ('dan', 60.0)]
```

**Notice:** 135.0 is the agreed number from Part 1. The model and the compiler did not change. Only the source of `orders` did.

## 2. Upstream ships v2 and the number moves

**Input.** The order team releases `orders_v2.csv`. They renamed `customer` to `customer_name`, added `currency`, and a new payment provider marks ben's order `settled`:

```text
id,customer_name,status,ordered_at,shipping,total,currency
1,ana,paid,2026-03-02,5.0,55.0,EUR
2,ben,settled,2026-03-05,5.0,45.0,EUR
3,chi,cancelled,2026-03-09,5.0,15.0,EUR
4,dan,paid,2026-03-30,0.0,60.0,EUR
```

**Code.** None. The nightly job runs the same command: `python3 report.py orders_v2.csv`.

**Output:**

```text
revenue by month    [('2026-03', 95.0)]
revenue by customer [(None, 95.0)]
```

**Notice:** no error, no warning. Ben's 40.0 vanished because `item_value` filters on `status = 'paid'`, and every customer became `None` because `row.get` filled the missing column with NULL.

## 3. Check the file against a contract before loading

**Input.** The contract, `orders.contract.json`, in ODCS v3.2.0 shape. Each property has a `logicalType`, `required` says it may not be empty, and `enum` lists the allowed values:

```json
{
  "apiVersion": "v3.2.0",
  "kind": "DataContract",
  "id": "shop-orders",
  "name": "orders",
  "version": "1.0.0",
  "status": "active",
  "schema": [{
    "name": "orders",
    "physicalName": "orders.csv",
    "properties": [
      {"name": "id",         "logicalType": "integer", "required": true, "primaryKey": true},
      {"name": "customer",   "logicalType": "string",  "required": true},
      {"name": "status",     "logicalType": "string",  "required": true,
       "enum": [{"value": "paid"}, {"value": "cancelled"}]},
      {"name": "ordered_at", "logicalType": "date",    "required": true},
      {"name": "shipping",   "logicalType": "number",  "required": true},
      {"name": "total",      "logicalType": "number",  "required": true}
    ]
  }]
}
```

**Code.** Save as `contract.py`. It checks four things: columns, types, empty values and allowed values. Extra columns are only notes:

```python
import csv, json, sys
from datetime import date

PARSE = {"integer": int, "number": float, "string": str, "date": date.fromisoformat}

def properties(path):
    doc = json.load(open(path))
    return doc, {p["name"]: p for p in doc["schema"][0]["properties"]}

def check(contract_path, csv_path):
    doc, props = properties(contract_path)
    errors, notes = [], []
    with open(csv_path, newline="") as f:
        reader = csv.DictReader(f)
        header = reader.fieldnames
        for name in props:
            if name not in header:
                errors.append(f"column {name}: missing from file")
        for name in header:
            if name not in props:
                notes.append(f"column {name}: not in contract, ignored")
        for n, row in enumerate(reader, start=1):
            for name, p in props.items():
                value = row.get(name)
                if value is None:
                    continue                              # already reported above
                if value == "":
                    if p.get("required"):
                        errors.append(f"row {n} {name}: empty, contract says required")
                    continue
                try:
                    PARSE[p["logicalType"]](value)
                except ValueError:
                    errors.append(f"row {n} {name}: {value!r} is not {p['logicalType']}")
                allowed = [e["value"] for e in p.get("enum", [])]
                if allowed and value not in allowed:
                    errors.append(f"row {n} {name}: {value!r} not in {allowed}")
    return doc, errors, notes

if __name__ == "__main__":
    doc, errors, notes = check(sys.argv[1], sys.argv[2])
    print(f"contract {doc['id']} {doc['version']}  file {sys.argv[2]}")
    for e in errors:
        print("  ERROR", e)
    for x in notes:
        print("  note ", x)
    print("FAIL" if errors else "PASS", f"{len(errors)} errors, {len(notes)} notes")
    sys.exit(1 if errors else 0)
```

Put the check in front of the load, so a failing file never reaches `report.py`:

```bash
python3 contract.py orders.contract.json orders_v1.csv && python3 report.py orders_v1.csv
python3 contract.py orders.contract.json orders_v2.csv && python3 report.py orders_v2.csv
```

**Output:**

```text
contract shop-orders 1.0.0  file orders_v1.csv
PASS 0 errors, 0 notes
revenue by month    [('2026-03', 135.0)]
revenue by customer [('ana', 35.0), ('ben', 40.0), ('chi', 0), ('dan', 60.0)]
contract shop-orders 1.0.0  file orders_v2.csv
  ERROR column customer: missing from file
  ERROR row 2 status: 'settled' not in ['paid', 'cancelled']
  note  column customer_name: not in contract, ignored
  note  column currency: not in contract, ignored
FAIL 2 errors, 2 notes
```

**Notice:** each error names the column, the row and the rule, so the producer can fix it without asking. `currency` is only a note: the old pipeline ignores it and nothing downstream changes.

## 4. Label each change before it ships

**Input.** The order team should publish a new contract with the new file. `make_v2.py` writes their proposal:

```python
import json

doc = json.load(open("orders.contract.json"))
props = doc["schema"][0]["properties"]
doc["version"] = "1.1.0"                                  # upstream calls it a minor change
props[1]["name"] = "customer_name"                        # rename
props[2]["enum"].append({"value": "settled"})             # new status from the payment provider
props.append({"name": "currency", "logicalType": "string", "required": False})
json.dump(doc, open("orders.contract.v2.json", "w"), indent=2)
```

The rule for each label is one question:

```mermaid
flowchart TD
  Q{"Does every file valid under v2<br/>also pass v1?"} -- "yes" --> S["safe · minor version<br/>currency added<br/>customer_name added"]
  Q -- "no" --> B["BREAKING · major version<br/>customer removed<br/>status gains settled"]
```

**Code.** Save as `classify.py`. It walks the old properties and asks that question per change:

```python
import sys
from contract import properties

def changes(old, new):
    for name, p in old.items():
        q = new.get(name)
        if q is None:
            yield "BREAKING", f"{name}: column removed"
            continue
        if p["logicalType"] != q["logicalType"]:
            yield "BREAKING", f"{name}: type {p['logicalType']} -> {q['logicalType']}"
        if p.get("required") and not q.get("required"):
            yield "BREAKING", f"{name}: may now be empty"
        if not p.get("required") and q.get("required"):
            yield "safe    ", f"{name}: now always filled"
        a = {e["value"] for e in p.get("enum", [])}
        b = {e["value"] for e in q.get("enum", [])}
        if a and (not b or b - a):
            yield "BREAKING", f"{name}: new values {sorted(b - a) or 'any'}"
        if b and a - b:
            yield "safe    ", f"{name}: values dropped {sorted(a - b)}"
    for name in sorted(new.keys() - old.keys()):
        yield "safe    ", f"{name}: column added"

old_doc, old = properties(sys.argv[1])
new_doc, new = properties(sys.argv[2])
found = list(changes(old, new))
for kind, text in found:
    print(kind, text)
major = lambda v: int(v.split(".")[0])
breaking = sum(k == "BREAKING" for k, _ in found)
bumped = major(new_doc["version"]) > major(old_doc["version"])
print(f"{breaking} breaking, {len(found) - breaking} safe:",
      f"{old_doc['version']} -> {new_doc['version']}",
      "ok" if bumped or not breaking else "needs a major version")
```

**Output** of `python3 make_v2.py && python3 classify.py orders.contract.json orders.contract.v2.json`, then `python3 contract.py orders.contract.v2.json orders_v2.csv`:

```text
BREAKING customer: column removed
BREAKING status: new values ['settled']
safe     currency: column added
safe     customer_name: column added
2 breaking, 2 safe: 1.0.0 -> 1.1.0 needs a major version
contract shop-orders 1.1.0  file orders_v2.csv
PASS 0 errors, 0 notes
```

**Notice:** a rename shows up as one breaking removal plus one safe addition, because that is what an old consumer sees. The file passes its own new contract, so producer-side checks alone would not catch this.

## Common mistake: checking only the header

A quick check compares column names and stops there. Saved as `mistake.py`, run on `orders_v2b.csv`: the v1 file with only ben's status changed to `settled`:

```python
import csv, sys
from contract import properties

_, props = properties(sys.argv[1])
header = next(csv.reader(open(sys.argv[2])))
missing = [n for n in props if n not in header]
print("header check:", "OK" if not missing else f"missing {missing}")
```

**Output** of `python3 mistake.py orders.contract.json orders_v2b.csv && python3 report.py orders_v2b.csv`:

```text
header check: OK
revenue by month    [('2026-03', 95.0)]
revenue by customer [('ana', 35.0), ('ben', 0), ('chi', 0), ('dan', 60.0)]
```

**Fix:** a new value in a filtered column changes the metric just as much as a missing column does. Check the values in every row, as `contract.py` does. It reports `row 2 status: 'settled' not in ['paid', 'cancelled']` for this file.

## Recap

- A metric can be defined perfectly and still move, because the data under it changed shape or meaning.
- Check each file against the contract before loading it: columns, types, empty values, allowed values. Fail loudly and keep the last good number.
- A change is safe only if every new file still passes the old contract. Removed columns, new allowed values and relaxed `required` are breaking.

**Try it:** change dan's `ordered_at` in `orders_v1.csv` to `30/03/2026`. Predict the line `contract.py` prints, then run it.

## Check yourself

1. Why is adding `settled` to the allowed values breaking, while removing `cancelled` would be safe?
2. `classify.py` reports 0 breaking changes between two contracts. Can a file still change the metric?

<details><summary>See answers</summary>

1. With `settled`, a file can contain a value the old consumers never handle, and `item_value` drops it. Without `cancelled`, every new file still passes the old list, so old consumers see nothing new.
2. Yes. The contract only checks shape and allowed values. A file with ben's order missing, or with all totals doubled, passes. Row counts and value ranges need quality checks, which ODCS lists under `quality`.

</details>

**Read more:** quality rules such as row counts, freshness SLAs and contract tests in CI are left out here. Part 8 follows a changed column through the catalog to find every metric it breaks.

*Next up — Part 7: Operational Ontology: Objects, Links, Actions.*
