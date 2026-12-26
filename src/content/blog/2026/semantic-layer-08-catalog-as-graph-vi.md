---
title: 'Catalog dạng đồ thị: phân tích ảnh hưởng'
description: 'Gom model, dashboard, ontology và contract của Phần 2–7 thành một đồ thị lineage 36 node, 50 cạnh, rồi duyệt theo chiều rộng để trả lời "đổi cột orders.status thì vỡ gì?". Script in ra 13 node bị ảnh hưởng kèm đường đi tới từng node, và cho thấy lineage mức bảng báo nhầm thêm 7 node.'
date: 2026-12-25
category: Data
tags: [semantic-layer, lineage, data-catalog, graph]
lang: vi
translationKey: semantic-layer-08-catalog-as-graph
series: semantic-layer
part: 8
draft: true
---

Phần 6 chặn được giá trị `status` mới ngay khi file vừa tới. Nhưng trước khi cho giá trị này vào, bạn cần biết danh sách mọi thứ bị đụng tới. Phần này gom lineage mà Phần 2–7 đã ghi sẵn thành một đồ thị. Sau đó một lượt duyệt theo chiều rộng (BFS) trả lời câu hỏi "đổi `orders.status` thì vỡ gì?". Cần sẵn các file của Phần 1–7.

## Bạn sẽ dựng được gì

Một lệnh, một cột, ra hết các object phía sau kèm đường đi tới từng cái. Đây là phần cuối của `python3 impact.py column:orders.status`:

```text
dashboard:sales_customers  orders.status -filter-> item_value -uses-> aov -shows-> sales_customers
dashboard:billing_daily    orders.status -filter-> item_value -uses-> billed -shows-> billing_daily
dashboard:finance_monthly  orders.status -filter-> item_value -uses-> revenue -shows-> finance_monthly
13 affected by column:orders.status
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Data catalog** | Danh sách mọi object dữ liệu bạn quản lý: bảng, cột, metric, dashboard, kèm người phụ trách. |
| **Cạnh lineage** | "A nuôi B": một cột nuôi một measure, một metric nuôi một dashboard. |
| **Impact analysis** | Đi theo cạnh lineage về phía downstream, từ object bị đổi tới mọi thứ đọc nó. |
| **Lineage mức cột** | Cạnh bắt đầu từ từng cột, nên `orders.status` và `orders.customer` là hai node riêng. |
| **Lineage mức bảng** | Cạnh bắt đầu từ cả bảng, nên đổi bất cứ gì trong `orders` cũng lan tới mọi thứ đọc `orders`. |

## 1. Gom các cạnh đã có sẵn

**Input.** Không cần thêm metadata mới. File nào của các phần trước cũng đã ghi rõ mình đọc gì:

| Artifact | Từ phần | Cạnh lấy ra được |
|---|---|---|
| Dimension và measure trong `MODEL` | 2–4 | cột → dimension, cột → measure (`expr`, `filter`, `join`) |
| Metric trong `MODEL` | 2–4 | measure → metric |
| `dashboards.py` (mới, ở dưới) | 8 | metric → dashboard, dimension → dashboard |
| Property của Order, Customer và rule của action | 7 | cột → property → action |
| `orders.contract.json` | 6 | cột → contract |

Trước hết thêm một metric vào `model.py`, ngay trên dòng `if __name__`. Đây là metric duy nhất không đọc `status`:

```python
# Part 8: one metric that never reads status
MODEL["metrics"]["refunded"] = {"expr": "refund_amount", "owner": "finance", "version": 1}
```

Lưu danh sách dashboard thành `dashboards.py`. Mỗi panel là một metric cắt theo một dimension, đúng các cặp mà `metrics.py` đã dùng ở Phần 7:

```python
# Part 8: each dashboard is a list of (metric, dimension) panels
DASHBOARDS = {
    "finance_monthly": [("revenue", "month"), ("refunded", "month")],
    "sales_customers": [("revenue", "customer"), ("aov", "month")],
    "billing_daily":   [("billed", "day")],
    "refunds_watch":   [("refunded", "customer")],
}
```

**Code.** Lưu thành `catalog.py`. Script tìm mọi `alias.column` trong expression, filter và join key của model. Precondition ở Phần 7 là lambda Python, catalog không đọc được, nên team khai tay các cột mà mỗi rule đọc:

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

**Output** của `python3 catalog.py`:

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

**Để ý:** `item_value` đọc hai cột của `orders` mà công thức `i.qty * i.unit_price` không hề nhắc tới. Một cột là filter `paid`, cột kia là join key cần có để chạm được tới filter đó.

Đây là phần đồ thị quanh `status`, mỗi node ghi giá trị tháng 3 lấy từ Phần 7:

```mermaid
flowchart LR
  S["orders.status<br/>paid · cancelled"] -- "filter: status = 'paid'" --> IV["measure item_value<br/>150.0"]
  S -- "filter" --> SF["measure shipping_fee<br/>10.0"]
  S -- "filter" --> PO["measure paid_orders<br/>3"]
  IV -- "dùng" --> REV["metric revenue<br/>135.0"]
  IV -- "dùng" --> AOV["metric aov<br/>50.0"]
  PO -- "dùng" --> AOV
  IV -- "dùng" --> BIL["metric billed<br/>160.0"]
  SF -- "dùng" --> BIL
  REV -- "hiển thị" --> FM["finance_monthly"]
  AOV -- "hiển thị" --> SC["sales_customers"]
  BIL -- "hiển thị" --> BD["billing_daily"]
  RA["refunds.amount"] -- "expr" --> RM["measure refund_amount<br/>15.0"]
  RM -- "dùng" --> RF["metric refunded<br/>15.0"]
  RF -- "hiển thị" --> RW["refunds_watch"]
  C["orders.customer"] -- "expr" --> DC["dimension customer"]
  DC -- "cắt theo" --> RW
```

## 2. Đi xuôi downstream từ một cột

**Input.** Team upstream muốn thêm giá trị `settled` vào `orders.status`, đúng thay đổi mà Phần 6 đã gắn nhãn breaking. Cần báo cho những ai?

**Code.** Lưu thành `impact.py`. Đây chỉ là BFS bình thường trên các cạnh, đi theo chiều downstream. Đường đầu tiên chạm tới một node luôn là đường ngắn nhất, nên script giữ đường đó:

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

**Output** của `python3 impact.py column:orders.status`:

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

**Để ý:** danh sách xếp theo khoảng cách, node đọc trực tiếp đứng đầu. Không có `refunds_watch`, dù dashboard này cắt theo `customer`, một cột cùng bảng.

## 3. Đối chiếu dự đoán với một file thật

**Input.** File `orders_v2b.csv` của Phần 6: giống hệt file v1, chỉ đơn của ben đổi status thành `settled`. Nạp file bằng `load.py` của Phần 6, render mọi dashboard, rồi so với v1.

**Code.** Lưu thành `verify.py`:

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

**Output** của `python3 verify.py`:

```text
finance_monthly  predicted affected  moved: revenue by month
sales_customers  predicted affected  moved: revenue by customer, aov by month
billing_daily    predicted affected  moved: billed by day
refunds_watch    predicted safe      moved: -
finance_monthly revenue: [('2026-03', 135.0)] -> [('2026-03', 95.0)]
```

**Để ý:** dashboard nào đồ thị đánh dấu thì số đều đổi, còn dashboard được báo an toàn thì giữ nguyên. Trong `finance_monthly` chỉ panel `revenue` đổi, vì đồ thị theo dõi tới mức dashboard chứ chưa tới từng panel.

## Lỗi hay gặp: lineage ở mức bảng

Nhiều catalog bắt đầu bằng lineage mức bảng, vì "dashboard X đọc bảng `orders`" chỉ cần quét query log là có. File `mistake.py` dưới đây gộp mọi node cột về bảng chứa cột đó rồi duyệt lại:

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

**Output** của `python3 mistake.py`:

```text
column-level 13 affected  {'action': 2, 'contract': 1, 'dashboard': 3, 'measure': 3, 'metric': 3, 'property': 1}
table-level  20 affected  {'action': 2, 'contract': 1, 'dashboard': 4, 'dimension': 4, 'measure': 3, 'metric': 3, 'property': 3}
false alarms: dashboard:refunds_watch, dimension:customer, dimension:day, dimension:month, dimension:week, property:Customer.name, property:Order.customer
```

```mermaid
flowchart LR
  subgraph C["mức cột: 13 bị ảnh hưởng"]
    C1["orders.status"] --> C2["3 measure · 3 metric<br/>3 dashboard · 2 action<br/>1 property · 1 contract"]
  end
  subgraph T["mức bảng: 20 bị ảnh hưởng"]
    T1["bảng orders"] --> T2["vẫn 13 node đó"]
    T1 --> T3["+7 báo nhầm<br/>4 dimension thời gian và customer<br/>refunds_watch · 2 property"]
  end
```

**Cách sửa:** giữ node ở mức cột. Ở đây lineage mức bảng không bỏ sót gì, nhưng báo thừa 7 trên 20. Người phụ trách tuần nào cũng nhận cảnh báo nhầm thì sẽ thôi đọc cảnh báo.

## Tóm tắt

- Lineage đã được ghi sẵn từ trước. Model giữ expression, filter và join key. Dashboard, ontology và contract đều liệt kê các cột cần đọc.
- Impact analysis là BFS đi downstream từ node bị đổi. Giữ lại đường đi để mỗi người phụ trách thấy vì sao mình có tên trong danh sách.
- Thu lineage theo từng cột. Cạnh mức bảng đánh dấu mọi thứ đọc bảng đó, và ở ví dụ này 7 trên 20 cảnh báo là sai.

**Thử ngay:** chạy `python3 impact.py column:orders.shipping`. Đoán trước số node bị ảnh hưởng và dashboard duy nhất có trong danh sách, rồi mới chạy.

## Tự kiểm tra

1. Công thức của `item_value` là `i.qty * i.unit_price`. Vậy sao measure này lại phụ thuộc `orders.id`?
2. `refunds_watch` cắt theo `customer`, cột nằm trong `orders`. Thay đổi nào trên `orders` sẽ đưa nó vào danh sách?
3. `verify.py` cho thấy panel `refunded` của `finance_monthly` không đổi. Đồ thị đánh dấu dashboard này có sai không?

<details><summary>Xem đáp án</summary>

1. Filter `paid` của nó đọc `o.status`, nên query nào cũng phải join `order_items` với `orders` theo `o.id = i.order_id`. Nếu `orders.id` đổi kiểu dữ liệu, join đó vỡ.
2. Đổi tên hoặc bỏ cột `orders.customer`, như file v2 ở Phần 6 đã làm. Lệnh `python3 impact.py column:orders.customer` liệt kê `refunds_watch` qua `dimension:customer`.
3. Không sai. Dashboard đó có hiển thị `revenue`, và `revenue` đã đổi. Thêm node panel nằm giữa metric và dashboard thì cảnh báo sẽ chính xác hơn.

</details>

**Đọc thêm:** ở bài này mọi cạnh đều lấy từ metadata ta tự viết. Phần 9 đọc cạnh thẳng từ SQL thuần, cho các view và query dashboard viết tay không có model nào đứng sau.

*Bài tiếp theo — Phần 9: Lineage mức cột từ SQL.*
