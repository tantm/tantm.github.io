---
title: 'Exporting to an Open Interchange Format'
description: 'Export the Part 4 semantic model to an Apache Ossie document, check it against the official JSON Schema, read it back and compile both versions. The compiled SQL and the result rows match line for line, and diff prints nothing.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, ossie, json]
lang: en
translationKey: semantic-layer-05-exporting-open-interchange
series: semantic-layer
part: 5
draft: true
---

So far the model lives in a Python dict that only our compiler can read. This part writes it to an open format that other tools can load, then reads it back. The test is strict: both models must compile to identical SQL and rows. You need the Part 1–4 files.

## What you will build

An exporter, a schema check, an importer and a diff. The last three commands print this:

```text
$ python3 validate.py shop.ossie.json
shop.ossie.json: 0 schema errors
$ python3 roundtrip.py
no differences
0 differences across 15 model objects
$ bash compare.sh
== revenue month: 10 lines, diff:
   (empty)
== billed customer: 14 lines, diff:
   (empty)
== aov week: 11 lines, diff:
   (empty)
```

```mermaid
flowchart LR
  A["model.py · MODEL<br/>3 entities, 5 dimensions<br/>4 measures, 3 metrics"] -- "export.py" --> B["shop.ossie.json<br/>3 datasets, 2 relationships<br/>0 schema errors"]
  B -- "load()" --> C["MODEL rebuilt<br/>0 differences"]
  A -- "ratio.py aov week" --> D["W14: 150.0, 4, 37.5"]
  C -- "OSSIE_FILE=... ratio.py aov week" --> E["W14: 150.0, 4, 37.5"]
  D -. "diff: empty" .-> E
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Apache Ossie** | An open YAML/JSON spec for semantic models, formerly Open Semantic Interchange. Still incubating. |
| **Dataset** | Ossie's name for one table, with its fields and its own metrics. |
| **Non-portable dialect** | An expression in one engine's SQL, kept next to the portable `sql` form. Other tools may ignore it. |
| **Round trip** | Export, import, compare. Nothing may change on the way. |

What's new (2026): Open Semantic Interchange moved to the Apache Software Foundation as [Apache Ossie](https://ossie.apache.org/) (incubating) in July 2026. This post follows the [core spec](https://github.com/apache/ossie/blob/main/core-spec/spec.md) as read on 26 December 2026 (version `0.3.0.dev0`, commit `f756246`). That version is unreleased and still has breaking changes, so pin it.

## 1. Map each model part to an Ossie section

**Input.** The `MODEL` dict from Part 4. Every part has a home in the spec, except three of our own keys.

```mermaid
flowchart LR
  E["entities · orders, alias o"] --> D["datasets · name orders, source orders"]
  J["join · o.id = i.order_id"] --> R["relationships · order_items.order_id to orders.id, ManyToOne"]
  M["measures · shipping_fee = SUM o.shipping, paid"] --> DM["dataset metrics · SUM(shipping) FILTER (WHERE status = 'paid')"]
  T["metrics · aov = item_value / paid_orders"] --> MM["model metrics · 1.0 * AGG(...) / NULLIF(AGG(...), 0)"]
  X["alias, owner, version"] --> N["nonportable_extensions · vendor SHOP_COMPILER"]
```

**Code.** Save as `ossie.py`. Inside a dataset, the spec wants bare column names, so the alias goes. Any expression that uses an sqlite-only function, or reaches into another table, goes to a `SQLITE` dialect entry instead of `sql`:

```python
import json, re

VERSION = "0.3.0.dev0"
VENDOR = "SHOP_COMPILER"                      # our compiler, in the extension area
SQLITE_ONLY = re.compile(r"\b(strftime|date|substr)\(")

def expression(sql, alias):
    own = re.sub(rf"\b{alias}\.", "", sql)    # inside a dataset: bare column names
    if SQLITE_ONLY.search(own) or re.search(r"\b[a-z_]+\.\w", own):
        return {"nonportable_dialects": [{"dialect": "SQLITE", "expression": own}]}
    return {"sql": own}

def export(model):
    ents, text = model["entities"], json.dumps(model)
    ds = {}
    for n, e in ents.items():
        cols = sorted(set(re.findall(rf"\b{e['alias']}\.(\w+)", text)) - set(model["dimensions"]))
        ds[n] = {"name": n, "source": e["table"],
                 "fields": [{"name": c, "expression": {"sql": c}} for c in cols],
                 "metrics": [], "nonportable_extensions":
                     [{"vendor_name": VENDOR, "data": {"alias": e["alias"]}}]}
    for d, x in model["dimensions"].items():
        ds[x["entity"]]["fields"].append({"name": d,
            "expression": expression(x["expr"], ents[x["entity"]]["alias"]),
            "dimension": {"is_time": bool(SQLITE_ONLY.search(x["expr"]))}})
    for m, x in model["measures"].items():
        sql = f"{x['agg']}({x['expr']})" + (f" FILTER (WHERE {x['filter']})" if "filter" in x else "")
        ds[x["entity"]]["metrics"].append({"name": m,
            "expression": expression(sql, ents[x["entity"]]["alias"])})
    rels = []
    for child, e in ents.items():
        for parent, on in e.get("join", {}).items():
            to_col, from_col = re.fullmatch(r"\w+\.(\w+) = \w+\.(\w+)", on).groups()
            rels.append({"name": f"{child}_to_{parent}", "from": child, "to": parent,
                         "from_columns": [from_col], "to_columns": [to_col],
                         "cardinality": "ManyToOne"})
    metrics = []
    for name, x in model["metrics"].items():
        sql = (f"1.0 * {x['numerator']} / NULLIF({x['denominator']}, 0)"
               if x.get("type") == "ratio" else x["expr"])
        for m, mx in model["measures"].items():
            sql = re.sub(rf"\b{m}\b", f"AGG({mx['entity']}.{m})", sql)
        metrics.append({"name": name, "expression": {"sql": sql}, "nonportable_extensions":
            [{"vendor_name": VENDOR, "data": {"owner": x["owner"], "version": x["version"]}}]})
    return {"version": VERSION, "name": "shop", "datasets": list(ds.values()),
            "relationships": rels, "metrics": metrics}
```

The runner `export.py` writes `shop.ossie.json` and prints one line per object:

```python
import json
from model import MODEL
from ossie import export

doc = export(MODEL)
with open("shop.ossie.json", "w") as f:
    json.dump(doc, f, indent=2)

def show(where, obj):
    e = obj["expression"]
    form, sql = ("sql", e["sql"]) if "sql" in e else ("SQLITE", e["nonportable_dialects"][0]["expression"])
    print(f"{where:31} {form:6} {sql}")

for d in doc["datasets"]:
    for kind in ("fields", "metrics"):
        for obj in d[kind]:
            show(f"{d['name']}.{kind}.{obj['name']}", obj)
for obj in doc["metrics"]:
    show(f"metrics.{obj['name']}", obj)
for r in doc["relationships"]:
    print(f"{r['name']:31} {r['from']}.{r['from_columns'][0]} -> {r['to']}.{r['to_columns'][0]}")
```

**Output** of `python3 export.py`:

```text
orders.fields.id                sql    id
orders.fields.ordered_at        sql    ordered_at
orders.fields.shipping          sql    shipping
orders.fields.status            sql    status
orders.fields.month             SQLITE substr(ordered_at, 1, 7)
orders.fields.customer          sql    customer
orders.fields.day               SQLITE date(ordered_at)
orders.fields.week              SQLITE strftime('%Y-W%W', ordered_at)
orders.metrics.shipping_fee     sql    SUM(shipping) FILTER (WHERE status = 'paid')
orders.metrics.paid_orders      sql    COUNT(id) FILTER (WHERE status = 'paid')
order_items.fields.order_id     sql    order_id
order_items.fields.qty          sql    qty
order_items.fields.unit_price   sql    unit_price
order_items.fields.sku          sql    sku
order_items.metrics.item_value  SQLITE SUM(qty * unit_price) FILTER (WHERE o.status = 'paid')
refunds.fields.amount           sql    amount
refunds.fields.order_id         sql    order_id
refunds.metrics.refund_amount   sql    SUM(amount)
metrics.revenue                 sql    AGG(order_items.item_value) - AGG(refunds.refund_amount)
metrics.billed                  sql    AGG(order_items.item_value) + AGG(orders.shipping_fee)
metrics.aov                     sql    1.0 * AGG(order_items.item_value) / NULLIF(AGG(orders.paid_orders), 0)
order_items_to_orders           order_items.order_id -> orders.id
refunds_to_orders               refunds.order_id -> orders.id
```

**Notice:** `item_value` is the only measure left as sqlite text. The spec says a `FILTER` predicate may only use fields of the aggregate's own dataset, and `status` lives on `orders`. I found no core construct for a filter across a join, so the exporter does not pretend. `SQLITE` is not in the spec's dialect catalog. The field is free text, so that is allowed.

## 2. Check the file against the official schema

**Input.** `shop.ossie.json`, plus `bad.ossie.json`: a copy with `cardinality` written as `many_to_one` and the `sql` removed from `aov`.

**Code.** The spec ships a JSON Schema (draft 2020-12). This step needs one library: `pip install jsonschema`, then `curl -sSLO https://raw.githubusercontent.com/apache/ossie/main/core-spec/ossie-schema.json`. Save as `validate.py`:

```python
import json, sys
from jsonschema import Draft202012Validator

schema = json.load(open("ossie-schema.json"))
doc = json.load(open(sys.argv[1]))
errors = list(Draft202012Validator(schema).iter_errors(doc))
for e in errors:
    print("ERROR", "/".join(map(str, e.absolute_path)), "-", e.message)
print(f"{sys.argv[1]}: {len(errors)} schema errors")
```

**Output** of `python3 validate.py shop.ossie.json; python3 validate.py bad.ossie.json`:

```text
shop.ossie.json: 0 schema errors
ERROR relationships/0/cardinality - 'many_to_one' is not one of ['ManyToOne', 'OneToOne', 'OneToMany']
ERROR metrics/2/expression - {} is not valid under any of the given schemas
bad.ossie.json: 2 schema errors
```

**Notice:** the schema checks shape only. It accepts `AGG(order_items.item_value)` without checking that `item_value` exists. Step 4 checks meaning.

## 3. Read the file back into a MODEL dict

**Input.** `shop.ossie.json` and nothing else. The importer reads the core sections first, and the `SHOP_COMPILER` extension only for alias, owner and version.

**Code.** Append to `ossie.py`. `text_of` puts the alias back in front of every bare column name. The measure regex splits `AGG(expr) FILTER (WHERE ...)` into its three parts:

```python
# Part 5, step 3: read an Ossie document back into the Part 2-4 MODEL dict
def text_of(obj, alias, cols):
    e = obj["expression"]
    sql = e.get("sql") or next(d["expression"] for d in e["nonportable_dialects"]
                               if d["dialect"] == "SQLITE")
    return re.sub(rf"(?<![\w.'])({'|'.join(cols)})\b", rf"{alias}.\1", sql)

def ours(obj):
    return next(x["data"] for x in obj["nonportable_extensions"] if x["vendor_name"] == VENDOR)

def load(path):
    doc = json.load(open(path))
    model = {"entities": {}, "dimensions": {}, "measures": {}, "metrics": {}}
    for d in doc["datasets"]:
        a = ours(d)["alias"]
        cols = [f["name"] for f in d["fields"] if f["expression"].get("sql") == f["name"]]
        model["entities"][d["name"]] = {"table": d["source"], "alias": a}
        for f in d["fields"]:
            if "dimension" in f:
                model["dimensions"][f["name"]] = {"entity": d["name"], "expr": text_of(f, a, cols)}
        for m in d["metrics"]:
            agg, expr, flt = re.fullmatch(r"(\w+)\((.*?)\)(?: FILTER \(WHERE (.*)\))?",
                                          text_of(m, a, cols)).groups()
            model["measures"][m["name"]] = {"entity": d["name"], "agg": agg, "expr": expr,
                                            **({"filter": flt} if flt else {})}
    alias = {n: e["alias"] for n, e in model["entities"].items()}
    for r in doc["relationships"]:
        model["entities"][r["from"]].setdefault("join", {})[r["to"]] = (
            f"{alias[r['to']]}.{r['to_columns'][0]} = {alias[r['from']]}.{r['from_columns'][0]}")
    for m in doc["metrics"]:
        sql = re.sub(r"AGG\(\w+\.(\w+)\)", r"\1", m["expression"]["sql"])
        ratio = re.fullmatch(r"1\.0 \* (\w+) / NULLIF\((\w+), 0\)", sql)
        body = ({"type": "ratio", "numerator": ratio[1], "denominator": ratio[2]}
                if ratio else {"expr": sql})
        model["metrics"][m["name"]] = {**body, **ours(m)}
    return model
```

Save the comparison as `roundtrip.py`:

```python
from model import MODEL
from ossie import load

def diff(a, b, path="MODEL"):
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(a.keys() | b.keys()):
            yield from diff(a.get(k), b.get(k), f"{path}.{k}")
    elif a != b:
        yield f"{path}: {a!r} != {b!r}"

back = load("shop.ossie.json")
changes = list(diff(MODEL, back))
print("\n".join(changes) or "no differences")
print(f"{len(changes)} differences across "
      f"{sum(len(MODEL[k]) for k in MODEL)} model objects")
```

**Output** of `python3 roundtrip.py`:

```text
no differences
0 differences across 15 model objects
```

**Notice:** the `aov` ratio comes back as `type: ratio` because the importer recognises the exact shape `ratio_expr` writes. A ratio written by another tool would come back as a plain expression.

## 4. Compile both models and diff the SQL

**Input.** Add a switch at the end of `model.py`, so every Part 2–4 script can run on the imported model:

```python
# Part 5: build MODEL from an Ossie file instead, when one is given
import os
if os.environ.get("OSSIE_FILE"):
    from ossie import load
    MODEL = load(os.environ["OSSIE_FILE"])
```

**Code.** Save as `compare.sh`. It runs Part 4's `ratio.py` twice per question:

```bash
for q in "revenue month" "billed customer" "aov week"; do
  python3 ratio.py $q > before.txt
  OSSIE_FILE=shop.ossie.json python3 ratio.py $q > after.txt
  echo "== $q: $(wc -l < after.txt) lines, diff:"
  diff before.txt after.txt && echo "   (empty)"
done
```

**Output** of the first run, `bash compare.sh`:

```text
== revenue month: 10 lines, diff:
   (empty)
== billed customer: 14 lines, diff:
2c2
< SELECT o.customer AS customer, SUM(CASE WHEN o.status = 'paid' THEN i.item_value END) AS item_value, SUM(CASE WHEN o.status = 'paid' THEN o.shipping END) AS shipping_fee
---
> SELECT o.customer AS customer, SUM(CASE WHEN o.status = 'paid' THEN o.shipping END) AS shipping_fee, SUM(CASE WHEN o.status = 'paid' THEN i.item_value END) AS item_value
8,9c8,9
< ('ana', 140.0, 5.0, 145.0)
< ('ben', 40.0, 5.0, 45.0)
…
```

**Notice:** the totals agree, 145.0 for ana, but the columns swapped. Step 3 compared dicts, which ignores key order. The compiler did not: `measures_of` walked `MODEL["measures"]` in insertion order, and the importer inserts measures dataset by dataset.

The fix belongs in the compiler. Append to `compiler.py`:

```python
# Part 5: list measures in the order the metric names them, not in dict order
def measures_of(metric):
    expr = MODEL["metrics"][metric]["expr"]
    spots = {m: re.search(rf"\b{m}\b", expr) for m in MODEL["measures"]}
    return sorted((m for m, s in spots.items() if s), key=lambda m: spots[m].start())
```

**Output** of `bash compare.sh` after the fix:

```text
== revenue month: 10 lines, diff:
   (empty)
== billed customer: 14 lines, diff:
   (empty)
== aov week: 11 lines, diff:
   (empty)
```

**Notice:** Part 4's `naive.py` and `rollup.py` still print the same numbers, because every Part 4 metric already named its measures in dict order.

## Common mistake: writing a portable formula that means something else

One tempting way to make `item_value` portable: drop the alias, and drop the filter that the spec does not allow. Saved as `dropped_filter.py`, this shows what a tool reading only `sql` would then compute:

```python
from april import build_more

db = build_more()
dropped = "SELECT SUM(qty * unit_price) FROM order_items"
kept = """SELECT SUM(i.qty * i.unit_price) FILTER (WHERE o.status = 'paid')
          FROM order_items i JOIN orders o ON o.id = i.order_id"""
print("filter dropped  item_value =", db.execute(dropped).fetchone()[0])
print("filter kept     item_value =", db.execute(kept).fetchone()[0])
```

**Output:**

```text
filter dropped  item_value = 310.0
filter kept     item_value = 300.0
```

**Fix:** the 10.0 is cancelled order 3. If a rule does not fit the portable form, keep it in a dialect entry and say so. A valid file with a wrong number is worse.

## Recap

- Datasets, fields, relationships and metrics hold most of the model. Our own keys go in `nonportable_extensions`.
- Sqlite-only functions and filters across a join stay in a `SQLITE` dialect entry, not in the portable `sql`.
- The round trip passes only when the compiled SQL and rows match. Equal dicts are not enough.

**Try it:** change `strftime` to `DATE_TRUNC('week', o.ordered_at)` for `week` in `model.py`. Predict which form `export.py` prints for it, then run it. Does `compare.sh` still run on sqlite?

## Check yourself

1. Why does `refund_amount` export as portable `sql` while `item_value` does not?
2. `validate.py` reports 0 errors. Name one mistake it cannot catch.
3. Another tool imports `shop.ossie.json` and ignores every `SQLITE` entry. Which dimensions does it lose?

<details><summary>See answers</summary>

1. `refund_amount` is `SUM(r.amount)` on its own table. `item_value` filters on `o.status`, a field of another dataset, which a dataset metric's `FILTER` may not use.
2. A reference to a metric that does not exist, such as `AGG(orders.item_value)`. Another is a portable formula with the wrong meaning, like the dropped filter above.
3. `day`, `week` and `month`. They only have sqlite expressions, so a tool that skips `SQLITE` sees no time dimension.

</details>

**Read more:** YAML output, other tools' converters and portable time grains with `DATE_TRUNC` are left out here. Part 6 checks the incoming data itself against a contract.

*Next up — Part 6: Data Contracts that Catch Breaking Changes.*
