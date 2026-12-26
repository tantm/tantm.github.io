---
title: 'Đường join và bẫy fan-out'
description: 'Cho compiler của Phần 2 tự tìm đường join, xem một phép join phẳng cộng phí ship hai lần (billed ra 165.0 thay vì 160.0), rồi phát hiện cạnh one-to-many và pre-aggregate phía "many" để tổng quay về 160.0.'
date: 2026-12-25
category: Data
tags: [semantic-layer, sql, joins, sqlite]
lang: vi
translationKey: semantic-layer-03-join-paths-fan
series: semantic-layer
part: 3
draft: true
---

Compiler ở Phần 2 chỉ biết join bảng của measure thẳng vào `orders`. Phần này cho nó tự đi trên join graph, và bạn sẽ thấy cái giá phải trả: một phép join nhân dòng lên làm tổng bị phình. Sau đó bạn dạy compiler nhận ra cạnh nguy hiểm và tự sửa SQL. Cần sẵn `shop.py`, `model.py` và `compiler.py` của Phần 1–2.

## Bạn sẽ dựng được gì

Cùng một metric, biên dịch theo hai cách. Bản join phẳng ra 165.0. Bản an toàn ra 160.0, khớp với cột `total` mà shop lưu cho các đơn đã trả:

```text
$ python3 fanout.py flat billed customer | tail -1
total billed 165.0
$ python3 fanout.py safe billed customer | tail -1
total billed 160.0
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Join graph** | Entity là đỉnh, các join đã khai báo là cạnh. Compiler tìm đường đi trên đồ thị này. |
| **Cardinality** | Mỗi bên khớp bao nhiêu dòng: `many_to_one` (item → order) hoặc `one_to_many` (order → items). |
| **Fan-out** | Join theo cạnh `one_to_many` làm dòng phía "one" bị lặp lại, nên mọi phép cộng trên cột của nó đều tăng. |
| **Pre-aggregation** | Gom bảng phía "many" về một dòng cho mỗi join key trước khi join, để không dòng nào bị lặp. |

## 1. Cho compiler tự tìm đường join

**Input.** Các mục `join` từ Phần 2. Mỗi mục trỏ từ bảng con lên bảng cha, nên một mục cho ra hai cạnh. Chiều con → cha là `many_to_one`, chiều cha → con là `one_to_many`.

```mermaid
flowchart LR
  I["order_items · 5 dòng<br/>đơn 1: mug 20.0, lamp 30.0"] -- "many_to_one<br/>i.order_id = o.id" --> O["orders · 4 dòng<br/>đơn 1: ship 5.0"]
  R["refunds · 1 dòng<br/>đơn 1: 15.0"] -- "many_to_one<br/>r.order_id = o.id" --> O
  O -. "one_to_many<br/>đơn 1 → 2 dòng item" .-> I
  O -. "one_to_many<br/>đơn 1 → 1 dòng refund" .-> R
```

Trước tiên thêm ba mục vào `model.py`, ngay trên dòng `if __name__`. Team billing cần `billed`: tiền hàng cộng phí ship, chỉ tính đơn đã trả. Đây là metric khác với `revenue` của finance.

```python
# Part 3: a measure on orders, a metric across two tables, a dimension on items
MODEL["measures"]["shipping_fee"] = {"entity": "orders", "agg": "SUM",
                                     "expr": "o.shipping", "filter": "o.status = 'paid'"}
MODEL["metrics"]["billed"] = {"expr": "item_value + shipping_fee",
                              "owner": "billing", "version": 1}
MODEL["dimensions"]["sku"] = {"entity": "order_items", "expr": "i.sku"}
```

**Code.** Thêm vào cuối `compiler.py`. Hàm tìm kiếm theo chiều rộng (BFS) trả về các cạnh đi từ entity này sang entity kia:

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

Lưu đoạn kiểm tra thành `paths.py`:

```python
from compiler import join_path

for start, goal in [("order_items", "orders"), ("orders", "order_items"),
                    ("refunds", "order_items")]:
    print(f"{start} -> {goal}")
    for a, b, kind, on in join_path(start, goal):
        print(f"   {a:11} -> {b:11} {kind:11}  ON {on}")
```

**Output** của `python3 paths.py`:

```text
order_items -> orders
   order_items -> orders      many_to_one  ON o.id = i.order_id
orders -> order_items
   orders      -> order_items one_to_many  ON o.id = i.order_id
refunds -> order_items
   refunds     -> orders      many_to_one  ON o.id = r.order_id
   orders      -> order_items one_to_many  ON o.id = i.order_id
```

**Để ý:** `refunds` không có join nào sang `order_items`, nhưng compiler vẫn tìm ra đường vòng qua `orders`. Bước thứ hai của đường đó là `one_to_many`.

## 2. Gộp thành một query phẳng và nhận tổng sai

**Input.** `billed` theo `customer`. Hai measure của nó nằm ở `order_items` và `orders`.

**Code.** Thêm vào cuối `compiler.py`. Hàm bắt đầu từ `orders`, đi theo đường join tới mọi bảng cần dùng, và bọc filter của từng measure trong `CASE WHEN` riêng. Hai tham số `tables` và `exprs` để trống, tới bước 4 mới dùng:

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

File chạy `fanout.py` nhận chế độ (`flat` hoặc `safe`), tên metric và các dimension:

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

**Output** của `python3 fanout.py flat billed customer`:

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

**Để ý:** ana chỉ trả 5.0 tiền ship, nhưng query báo 10.0. Đơn của ana có hai dòng item. Phép join chép dòng order thành hai bản, nên `SUM(o.shipping)` đọc số 5.0 hai lần.

## 3. Phát hiện cạnh one-to-many

**Input.** Vẫn câu hỏi đó. Với mỗi measure, xét đường đi từ bảng của chính nó tới từng bảng khác có mặt trong query.

**Code.** Thêm vào cuối `compiler.py`, và lưu file chạy thành `detect.py`:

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

**Output** của `python3 detect.py billed customer` và `python3 detect.py revenue customer`:

```text
FAN-OUT shipping_fee: orders -> order_items is one_to_many
FAN-OUT item_value: orders -> refunds is one_to_many
FAN-OUT refund_amount: orders -> order_items is one_to_many
```

**Để ý:** trong `billed`, `item_value` an toàn vì đường từ nó tới `orders` là `many_to_one`. Trong `revenue` thì cả hai measure đều dính, vì measure nào cũng phải đi vào bảng "many" của measure kia.

## 4. Pre-aggregate phía "many"

**Input.** Danh sách fan-out ở bước 3. Với mỗi bảng phía "many", cộng các measure của chính nó theo join key trước. Khi join, mỗi đơn chỉ còn gặp đúng một dòng.

```mermaid
flowchart LR
  subgraph F["join phẳng: 165.0"]
    A1["đơn 1 · mug 20.0 · ship 5.0"]
    A2["đơn 1 · lamp 30.0 · ship 5.0"]
    A1 & A2 --> AS["ana: hàng 50.0, ship 10.0"]
  end
  subgraph P["pre-aggregate: 160.0"]
    B1["items theo order_id<br/>đơn 1 → 50.0"] --> B2["đơn 1 · 50.0 · ship 5.0"]
    B2 --> BS["ana: hàng 50.0, ship 5.0"]
  end
```

**Code.** Thêm vào cuối `compiler.py`. Nếu một dimension nằm ngay trên bảng "many", như `sku`, thì không thể cộng gộp nó đi được. Gặp trường hợp này, compiler từ chối chứ không đoán:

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

**Output** của `python3 fanout.py safe billed customer`:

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

Còn `python3 fanout.py safe billed sku` thì báo lỗi:

```text
Traceback (most recent call last):
…
ValueError: shipping_fee cannot be split by sku: order_items repeats it
```

**Để ý:** ana giờ là 55.0, đúng bằng `orders.total` của đơn 1. Filter `paid` vẫn chạy, vì nó đọc `o.status` ở ngoài subquery.

## Lỗi hay gặp: vá bằng DISTINCT

Cách vá nhanh mà nhiều người thử là `SUM(DISTINCT o.shipping)`. Lưu thành `mistake.py`:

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

**Cách sửa:** đáp án đúng là 10.0. Đơn 1 và đơn 2 cùng trả 5.0 tiền ship, và `DISTINCT` đã gộp hai số đó làm một. DISTINCT bỏ các giá trị trùng nhau, chứ không bỏ các dòng bị lặp. Hãy pre-aggregate theo join key.

## Tóm tắt

- Một join khai báo cho ra hai cạnh. Đi theo `many_to_one` thì an toàn, đi theo `one_to_many` thì dòng bị lặp.
- Measure nào có đường đi qua cạnh `one_to_many` sẽ bị đếm dư trong query phẳng.
- Cộng bảng "many" theo join key rồi mới join. Nếu câu hỏi cắt theo cột của chính bảng đó thì từ chối.

**Thử ngay:** chạy `python3 fanout.py flat revenue customer`, rồi đổi sang `safe`. Đoán trước hai con số tổng. Một trong hai số đó bạn đã gặp ở lỗi của Phần 1.

## Tự kiểm tra

1. Với `billed` theo `customer`, vì sao `shipping_fee` bị gắn cờ còn `item_value` thì không?
2. Khi pre-aggregate, query ngoài cộng lại `i.item_value` thêm một lần. Nếu measure là `AVG(i.unit_price)` thì cách này còn đúng không?

<details><summary>Xem đáp án</summary>

1. `item_value` nằm ở `order_items`. Đường tới `orders` là `many_to_one`: mỗi dòng item chỉ gặp đúng một đơn. `shipping_fee` nằm ở `orders`, đường sang `order_items` là `one_to_many`, nên dòng của đơn 1 xuất hiện hai lần.
2. Không. Tổng của các tổng theo đơn vẫn là tổng chung, nhưng trung bình của các trung bình thì không phải trung bình chung. Measure không cộng dồn được cần cách xử lý riêng.

</details>

**Đọc thêm:** measure không cộng dồn được (trung bình, tỷ lệ, đếm distinct) là chủ đề tiếp theo. Phần 4 biên dịch metric tỷ lệ và đổi time grain.

*Bài tiếp theo — Phần 4: Metric tỷ lệ và time grain.*
