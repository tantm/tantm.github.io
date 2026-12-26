---
title: 'Xuất ra định dạng trao đổi mở'
description: 'Xuất semantic model của Phần 4 ra một document Apache Ossie, kiểm bằng JSON Schema chính thức, đọc ngược lại rồi biên dịch cả hai bản. SQL sinh ra và các dòng kết quả khớp từng dòng, diff không in gì.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, ossie, json]
lang: vi
translationKey: semantic-layer-05-exporting-open-interchange
series: semantic-layer
part: 5
draft: true
---

Tới giờ model vẫn nằm trong một dict Python mà chỉ compiler của mình đọc được. Phần này ghi nó ra một định dạng mở để tool khác cùng nạp được, rồi đọc ngược lại. Phép thử khá gắt: hai model phải sinh ra cùng SQL và cùng kết quả. Cần sẵn các file của Phần 1–4.

## Bạn sẽ dựng được gì

Một exporter, một bước kiểm schema, một importer và một phép diff. Ba lệnh cuối in ra:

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
  A["model.py · MODEL<br/>3 entity, 5 dimension<br/>4 measure, 3 metric"] -- "export.py" --> B["shop.ossie.json<br/>3 dataset, 2 relationship<br/>0 lỗi schema"]
  B -- "load()" --> C["MODEL dựng lại<br/>0 khác biệt"]
  A -- "ratio.py aov week" --> D["W14: 150.0, 4, 37.5"]
  C -- "OSSIE_FILE=... ratio.py aov week" --> E["W14: 150.0, 4, 37.5"]
  D -. "diff: rỗng" .-> E
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Apache Ossie** | Spec mở dạng YAML/JSON cho semantic model, tên cũ là Open Semantic Interchange. Vẫn đang incubating. |
| **Dataset** | Cách Ossie gọi một bảng, kèm field và metric riêng của bảng đó. |
| **Non-portable dialect** | Biểu thức viết bằng SQL của một engine, đặt cạnh dạng `sql` portable. Tool khác được phép bỏ qua. |
| **Round trip** | Export, import rồi so sánh. Đi một vòng không được mất gì. |

Có gì mới (2026): tháng 7/2026, Open Semantic Interchange chuyển về Apache Software Foundation thành [Apache Ossie](https://ossie.apache.org/) (incubating). Bài này bám theo [core spec](https://github.com/apache/ossie/blob/main/core-spec/spec.md) đọc ngày 26/12/2026 (version `0.3.0.dev0`, commit `f756246`). Bản này chưa release và còn thay đổi phá vỡ, nên hãy ghim version.

## 1. Mỗi phần của model về đúng mục trong Ossie

**Input.** Dict `MODEL` của Phần 4. Phần nào cũng có chỗ trong spec, trừ ba key riêng của mình.

```mermaid
flowchart LR
  E["entities · orders, alias o"] --> D["datasets · name orders, source orders"]
  J["join · o.id = i.order_id"] --> R["relationships · order_items.order_id tới orders.id, ManyToOne"]
  M["measures · shipping_fee = SUM o.shipping, chỉ đơn paid"] --> DM["metric của dataset · SUM(shipping) FILTER (WHERE status = 'paid')"]
  T["metrics · aov = item_value / paid_orders"] --> MM["metric của model · 1.0 * AGG(...) / NULLIF(AGG(...), 0)"]
  X["alias, owner, version"] --> N["nonportable_extensions · vendor SHOP_COMPILER"]
```

**Code.** Lưu thành `ossie.py`. Bên trong một dataset, spec muốn tên cột trần, nên alias bị bỏ đi. Biểu thức nào dùng hàm chỉ sqlite mới có, hoặc với sang bảng khác, thì vào mục dialect `SQLITE` thay vì `sql`:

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

File chạy `export.py` ghi ra `shop.ossie.json` và in mỗi object một dòng:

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

**Output** của `python3 export.py`:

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

**Để ý:** `item_value` là measure duy nhất còn ở dạng text sqlite. Spec quy định predicate trong `FILTER` chỉ được dùng field của chính dataset chứa aggregate. Mà `status` lại nằm ở `orders`. Mình không tìm thấy cấu trúc core nào cho filter đi qua join, nên exporter không giả vờ. `SQLITE` không có trong danh mục dialect của spec. Trường này là text tự do nên vẫn hợp lệ.

## 2. Kiểm file bằng schema chính thức

**Input.** `shop.ossie.json`, kèm `bad.ossie.json`: một bản sao ghi `cardinality` là `many_to_one` và bỏ mất `sql` của `aov`.

**Code.** Spec có sẵn một JSON Schema (draft 2020-12). Bước này cần một thư viện: `pip install jsonschema`, rồi `curl -sSLO https://raw.githubusercontent.com/apache/ossie/main/core-spec/ossie-schema.json`. Lưu thành `validate.py`:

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

**Output** của `python3 validate.py shop.ossie.json; python3 validate.py bad.ossie.json`:

```text
shop.ossie.json: 0 schema errors
ERROR relationships/0/cardinality - 'many_to_one' is not one of ['ManyToOne', 'OneToOne', 'OneToMany']
ERROR metrics/2/expression - {} is not valid under any of the given schemas
bad.ossie.json: 2 schema errors
```

**Để ý:** schema chỉ kiểm hình dạng. Nó chấp nhận `AGG(order_items.item_value)` mà không xem `item_value` có tồn tại hay không. Ý nghĩa thì để bước 4 kiểm.

## 3. Đọc file ngược lại thành dict MODEL

**Input.** Chỉ có `shop.ossie.json`. Importer đọc các mục core trước. Extension `SHOP_COMPILER` chỉ dùng để lấy alias, owner và version.

**Code.** Thêm vào cuối `ossie.py`. `text_of` gắn lại alias trước mọi tên cột trần. Regex của measure tách `AGG(expr) FILTER (WHERE ...)` thành ba phần:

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

Lưu phần so sánh thành `roundtrip.py`:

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

**Output** của `python3 roundtrip.py`:

```text
no differences
0 differences across 15 model objects
```

**Để ý:** tỷ lệ `aov` quay về đúng `type: ratio` vì importer nhận ra chính xác dạng mà `ratio_expr` viết ra. Nếu tỷ lệ do tool khác viết, nó sẽ quay về thành một biểu thức thường.

## 4. Biên dịch cả hai model rồi diff SQL

**Input.** Thêm một công tắc vào cuối `model.py`, để mọi script của Phần 2–4 chạy được trên model vừa import:

```python
# Part 5: build MODEL from an Ossie file instead, when one is given
import os
if os.environ.get("OSSIE_FILE"):
    from ossie import load
    MODEL = load(os.environ["OSSIE_FILE"])
```

**Code.** Lưu thành `compare.sh`. Mỗi câu hỏi chạy `ratio.py` của Phần 4 hai lần:

```bash
for q in "revenue month" "billed customer" "aov week"; do
  python3 ratio.py $q > before.txt
  OSSIE_FILE=shop.ossie.json python3 ratio.py $q > after.txt
  echo "== $q: $(wc -l < after.txt) lines, diff:"
  diff before.txt after.txt && echo "   (empty)"
done
```

**Output** của lần chạy đầu, `bash compare.sh`:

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

**Để ý:** tổng vẫn khớp, ana vẫn là 145.0, nhưng hai cột đổi chỗ cho nhau. Bước 3 so dict, mà so dict thì không quan tâm thứ tự key. Compiler thì có: `measures_of` duyệt `MODEL["measures"]` theo thứ tự chèn, còn importer chèn measure theo từng dataset.

Chỗ cần sửa là compiler. Thêm vào cuối `compiler.py`:

```python
# Part 5: list measures in the order the metric names them, not in dict order
def measures_of(metric):
    expr = MODEL["metrics"][metric]["expr"]
    spots = {m: re.search(rf"\b{m}\b", expr) for m in MODEL["measures"]}
    return sorted((m for m, s in spots.items() if s), key=lambda m: spots[m].start())
```

**Output** của `bash compare.sh` sau khi sửa:

```text
== revenue month: 10 lines, diff:
   (empty)
== billed customer: 14 lines, diff:
   (empty)
== aov week: 11 lines, diff:
   (empty)
```

**Để ý:** `naive.py` và `rollup.py` của Phần 4 vẫn in đúng các con số cũ. Lý do: metric nào của Phần 4 cũng đã nhắc measure theo đúng thứ tự trong dict.

## Lỗi hay gặp: viết công thức portable nhưng sai nghĩa

Có một cách dễ bị cám dỗ để `item_value` thành portable: bỏ alias, rồi bỏ luôn filter mà spec không cho phép. Lưu thành `dropped_filter.py`, đoạn này cho thấy tool chỉ đọc `sql` sẽ tính ra gì:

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

**Cách sửa:** khoản 10.0 chênh lệch là đơn 3 đã huỷ. Luật nào không vừa dạng portable thì giữ trong mục dialect và ghi rõ ra. File hợp lệ mà con số sai còn tệ hơn.

## Tóm tắt

- Dataset, field, relationship và metric chứa gần hết model. Key riêng của mình nằm trong `nonportable_extensions`.
- Hàm chỉ sqlite có và filter đi qua join nằm trong mục dialect `SQLITE`, không nằm ở `sql` portable.
- Round trip chỉ đạt khi SQL biên dịch ra và các dòng kết quả khớp nhau. Dict bằng nhau là chưa đủ.

**Thử ngay:** trong `model.py`, đổi `strftime` của `week` thành `DATE_TRUNC('week', o.ordered_at)`. Đoán trước `export.py` sẽ in dạng nào cho nó, rồi mới chạy. `compare.sh` còn chạy được trên sqlite không?

## Tự kiểm tra

1. Vì sao `refund_amount` xuất ra được dạng `sql` portable còn `item_value` thì không?
2. `validate.py` báo 0 lỗi. Kể một lỗi mà nó không bắt được.
3. Một tool khác import `shop.ossie.json` và bỏ qua mọi mục `SQLITE`. Tool đó mất những dimension nào?

<details><summary>Xem đáp án</summary>

1. `refund_amount` là `SUM(r.amount)` trên chính bảng của nó. `item_value` lọc theo `o.status`, một field của dataset khác, mà `FILTER` trong metric của dataset không được dùng field đó.
2. Tham chiếu tới một metric không tồn tại, ví dụ `AGG(orders.item_value)`. Một lỗi khác là công thức portable mang nghĩa sai, như vụ bỏ filter ở trên.
3. `day`, `week` và `month`. Ba dimension này chỉ có biểu thức sqlite, nên tool bỏ qua `SQLITE` sẽ không thấy time dimension nào.

</details>

**Đọc thêm:** xuất ra YAML, converter của các tool khác và time grain portable bằng `DATE_TRUNC` chưa bàn trong bài này. Phần 6 kiểm chính dữ liệu đầu vào theo một contract.

*Bài tiếp theo — Phần 6: Data contract bắt thay đổi phá vỡ.*
