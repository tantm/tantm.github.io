---
title: 'Design Patterns: Replace an if/elif Chain with a Strategy Dict'
description: 'Turn two growing if/elif chains for export formats into one dict of functions, then add Markdown export without touching any existing function. Real output and a measured diff at every step.'
date: 2026-08-04
category: Developer
tags: [cs-foundations, design-patterns, architecture]
lang: en
translationKey: cs-foundations-10
series: cs-foundations
cover: images/s01-p10-hero.png
part: 10
---

An export feature starts with one format. Then a second arrives, then a third, and every new one means editing `if/elif` chains in several functions. In this lesson you replace those chains with a **strategy dict**, then add a new format by adding one entry. You need basic Python.

## What you will build

At the end, adding Markdown export leaves every existing function untouched. The script measures it:

```text
export_v1_md.py: 3 hunks, +8 lines, existing functions edited: ['render', 'filename']
export_v3.py: 2 hunks, +7 lines, existing functions edited: none
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Strategy** | Several interchangeable ways to do one job, picked at run time. |
| **Strategy dict** | A dict from a name to a function: `{"csv": to_csv}`. The simplest Strategy in Python. |
| **Dispatch** | Choosing which function to call based on a value such as `fmt`. |
| **Abstraction** | A layer that hides details. It costs reading time now and pays off only if you use it later. |

## 1. The starting point: two chains that must agree

**Input.** Three orders, used through the whole lesson:

| id | customer | total |
|---|---|---|
| 1 | An | 120.0 |
| 2 | Binh | 75.5 |
| 3 | Chi | 300.0 |

**Code.** Save as `export_v1.py`. One chain picks how to render. A second chain picks the file name.

```python
import csv, io, json

orders = [
    {"id": 1, "customer": "An", "total": 120.0},
    {"id": 2, "customer": "Binh", "total": 75.5},
    {"id": 3, "customer": "Chi", "total": 300.0},
]

def render(rows, fmt):
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.DictWriter(buf, fieldnames=rows[0].keys())
        w.writeheader()
        w.writerows(rows)
        return buf.getvalue()
    elif fmt == "json":
        return json.dumps(rows)
    elif fmt == "jsonl":
        return "\n".join(json.dumps(r) for r in rows)
    else:
        raise ValueError(f"unknown format: {fmt}")

def filename(fmt):
    if fmt == "csv":
        return "orders.csv"
    elif fmt == "json":
        return "orders.json"
    elif fmt == "jsonl":
        return "orders.jsonl"
    else:
        raise ValueError(f"unknown format: {fmt}")

for fmt in ["csv", "json", "jsonl"]:
    print(f"--- {filename(fmt)}")
    print(render(orders, fmt).strip())
```

**Output:**

```text
--- orders.csv
id,customer,total
1,An,120.0
2,Binh,75.5
3,Chi,300.0
--- orders.json
[{"id": 1, "customer": "An", "total": 120.0}, {"id": 2, "customer": "Binh", "total": 75.5}, {"id": 3, "customer": "Chi", "total": 300.0}]
--- orders.jsonl
{"id": 1, "customer": "An", "total": 120.0}
{"id": 2, "customer": "Binh", "total": 75.5}
{"id": 3, "customer": "Chi", "total": 300.0}
```

**Notice:** the list of formats is written three times: in `render`, in `filename`, and in the loop. Forget one place and that format half-works.

## 2. One dict replaces both chains

Each format becomes a small function. One dict maps the format name to its function and its file extension.

```mermaid
flowchart LR
  subgraph Before
    A["fmt = 'jsonl'"] --> B{"render: csv? no<br/>json? no<br/>jsonl? yes"}
    A --> C{"filename: csv? no<br/>json? no<br/>jsonl? yes"}
  end
  subgraph After
    D["fmt = 'jsonl'"] -- "EXPORTERS['jsonl']" --> E["(to_jsonl, 'jsonl')"]
    E --> F["orders.jsonl"]
  end
```

**Code.** Save as `export_v2.py`:

```python
import csv, io, json

orders = [
    {"id": 1, "customer": "An", "total": 120.0},
    {"id": 2, "customer": "Binh", "total": 75.5},
    {"id": 3, "customer": "Chi", "total": 300.0},
]

def to_csv(rows):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=rows[0].keys())
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue()

def to_json(rows):
    return json.dumps(rows)

def to_jsonl(rows):
    return "\n".join(json.dumps(r) for r in rows)

# format name -> (render function, file extension)
EXPORTERS = {
    "csv":   (to_csv, "csv"),
    "json":  (to_json, "json"),
    "jsonl": (to_jsonl, "jsonl"),
}

def export(rows, fmt):
    if fmt not in EXPORTERS:
        raise ValueError(f"unknown format: {fmt!r}, pick one of {sorted(EXPORTERS)}")
    render, ext = EXPORTERS[fmt]
    return f"orders.{ext}", render(rows)

for fmt in EXPORTERS:
    name, text = export(orders, fmt)
    print(f"--- {name}")
    print(text.strip())

try:
    export(orders, "xml")
except ValueError as e:
    print("error:", e)
```

**Output:**

```text
--- orders.csv
id,customer,total
1,An,120.0
2,Binh,75.5
3,Chi,300.0
--- orders.json
[{"id": 1, "customer": "An", "total": 120.0}, {"id": 2, "customer": "Binh", "total": 75.5}, {"id": 3, "customer": "Chi", "total": 300.0}]
--- orders.jsonl
{"id": 1, "customer": "An", "total": 120.0}
{"id": 2, "customer": "Binh", "total": 75.5}
{"id": 3, "customer": "Chi", "total": 300.0}
error: unknown format: 'xml', pick one of ['csv', 'json', 'jsonl']
```

**Notice:** the output is identical to step 1. The format list now lives only in `EXPORTERS`, so the loop and the error message read it from there.

## 3. Add Markdown with one function and one entry

A user asks for a Markdown table. Copy `export_v2.py` to `export_v3.py` and add two things.

**Code.** Add this function above `EXPORTERS`:

```python
def to_markdown(rows):
    head = "| " + " | ".join(rows[0]) + " |"
    sep = "|" + "---|" * len(rows[0])
    body = ["| " + " | ".join(str(v) for v in r.values()) + " |" for r in rows]
    return "\n".join([head, sep, *body])
```

Then add one line inside the dict:

```python
    "md":    (to_markdown, "md"),
```

**Output** (last lines of `python3 export_v3.py`):

```text
--- orders.md
| id | customer | total |
|---|---|---|
| 1 | An | 120.0 |
| 2 | Binh | 75.5 |
| 3 | Chi | 300.0 |
error: unknown format: 'xml', pick one of ['csv', 'json', 'jsonl', 'md']
```

Now measure the change. For comparison, `export_v1_md.py` adds the same Markdown format to the step 1 chains. Save as `diffsize.py`:

```python
import ast, difflib

def functions(path):
    tree = ast.parse(open(path).read())
    return {n.name: ast.dump(n) for n in tree.body if isinstance(n, ast.FunctionDef)}

def diff_size(old, new):
    a, b = open(old).read().splitlines(), open(new).read().splitlines()
    diff = [d for d in difflib.unified_diff(a, b, n=0) if d[:3] not in ("---", "+++")]
    hunks = sum(d.startswith("@@") for d in diff)
    added = sum(d.startswith("+") for d in diff)
    fa, fb = functions(old), functions(new)
    touched = [f for f in fa if fa[f] != fb.get(f)]
    print(f"{new}: {hunks} hunks, +{added} lines, existing functions edited: {touched or 'none'}")

diff_size("export_v1.py", "export_v1_md.py")
diff_size("export_v2.py", "export_v3.py")
```

**Output:**

```text
export_v1_md.py: 3 hunks, +8 lines, existing functions edited: ['render', 'filename']
export_v3.py: 2 hunks, +7 lines, existing functions edited: none
```

```mermaid
flowchart LR
  N["New format: md"] --> V1["Chains version<br/>edit render (+5)<br/>edit filename (+2)<br/>edit loop list"]
  N --> V3["Dict version<br/>new to_markdown (+6)<br/>new dict entry (+1)"]
  V1 -- "2 tested functions changed" --> R1["re-test csv, json, jsonl"]
  V3 -- "0 functions changed" --> R3["test md only"]
```

**Notice:** the line count is almost the same. The win is at the right of the diagram: the dict version edits **no existing function**, so csv, json and jsonl cannot break.

## Common mistake: a class hierarchy for two cases

The textbook Strategy uses an abstract base class, one subclass per format, and a factory. For two formats that never grow, it is pure cost.

Save as `overbuilt.py`:

```python
import inspect, json
from abc import ABC, abstractmethod

rows = [{"id": 1, "total": 120.0}]

# Over-built: two formats, five classes and functions
class Exporter(ABC):
    @abstractmethod
    def render(self, rows): ...
    @abstractmethod
    def extension(self): ...

class JsonExporter(Exporter):
    def render(self, rows): return json.dumps(rows)
    def extension(self): return "json"

class JsonlExporter(Exporter):
    def render(self, rows): return "\n".join(json.dumps(r) for r in rows)
    def extension(self): return "jsonl"

class ExporterFactory:
    @staticmethod
    def create(fmt):
        return {"json": JsonExporter, "jsonl": JsonlExporter}[fmt]()

def export_classes(rows, fmt):
    e = ExporterFactory.create(fmt)
    return f"orders.{e.extension()}", e.render(rows)

# Enough: two formats, one if
def export_plain(rows, fmt):
    if fmt == "json":
        return "orders.json", json.dumps(rows)
    if fmt == "jsonl":
        return "orders.jsonl", "\n".join(json.dumps(r) for r in rows)
    raise ValueError(f"unknown format: {fmt!r}")

def lines(*objs):
    return sum(len(inspect.getsource(o).splitlines()) for o in objs)

same = all(export_classes(rows, f) == export_plain(rows, f) for f in ["json", "jsonl"])
print("same output:", same)
print("class version:", lines(Exporter, JsonExporter, JsonlExporter, ExporterFactory, export_classes), "lines, 5 names")
print("plain version:", lines(export_plain), "lines, 1 name")
```

**Output:**

```text
same output: True
class version: 18 lines, 5 names
plain version: 6 lines, 1 name
```

**Fix:** keep the plain `if` for two cases. Move to a dict when the third format arrives, or when a second chain starts repeating the same list.

## Recap

- An `if/elif` chain on the same value in several functions is the signal for a strategy dict.
- One dict entry per format: the name maps to a function plus whatever else varies (here, the extension).
- Adding a format should add code, not edit tested code. Measure it with a diff.

**Try it:** predict what `export(orders, "CSV")` prints with `export_v3.py`. Then run it and check.

## Check yourself

1. A new format needs a different file name *and* a different HTTP content type. What changes in `EXPORTERS`?
2. Your code has exactly two formats and no plans for a third. Which version do you keep?

<details><summary>See answers</summary>

1. Each entry gets one more field, for example `(to_csv, "csv", "text/csv")`, and `export` unpacks it. No new chain is needed. If the tuple grows past three fields, a small dict or dataclass per entry reads better.
2. The plain `if`. It is 6 lines against 18, with the same output. The dict refactor takes a few minutes when a third format arrives.

</details>

**Read more:** Factory, Observer and Adapter get their own lessons later in the series. So do SOLID and the rule "duplication beats the wrong abstraction".

*Next up — Part 11: Security Basics Every Developer Ships With.*
