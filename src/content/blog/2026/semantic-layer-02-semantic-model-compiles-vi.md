---
title: 'Semantic model biên dịch ra SQL'
description: 'Mô tả shop của Phần 1 bằng một dict Python gồm entity, dimension và measure, rồi viết compiler khoảng 40 dòng để biến "revenue theo tháng" hay "revenue theo khách" thành SQL. In ra SQL được sinh và kết quả: tháng 3 là 135.0, chia theo khách là 35/40/60.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, sql, sqlite]
lang: vi
translationKey: semantic-layer-02-semantic-model-compiles
series: semantic-layer
part: 2
draft: true
---

Ở Phần 1, một view giúp mọi team cùng đọc ra doanh thu tháng 3 là 135.0. Nhưng view đó chỉ trả lời được "theo tháng". Phần này ghi các luật thành dữ liệu, rồi tự sinh SQL cho bất kỳ lát cắt nào bạn hỏi. Bạn cần file `shop.py` của Phần 1 và Python cơ bản.

## Bạn sẽ dựng được gì

Bạn hỏi một metric kèm danh sách dimension. Một compiler nhỏ viết SQL, chạy nó và in ra các dòng kết quả. Đây là phần cuối output của `python3 ask.py revenue customer`:

```text
SELECT item_value.customer, COALESCE(item_value.item_value, 0) - COALESCE(refund_amount.refund_amount, 0) AS revenue
FROM item_value
LEFT JOIN refund_amount ON refund_amount.customer = item_value.customer
--
('ana', 35.0)
('ben', 40.0)
('dan', 60.0)
```

Không ai viết tay câu SQL đó. Cộng ba dòng lại đúng bằng con số 135.0 đã thống nhất.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Semantic model** | File mô tả các bảng bằng ngôn ngữ nghiệp vụ: bảng nào là gì, join với nhau ra sao, đếm được gì. |
| **Entity** | Một bảng mà model biết tới, có alias ngắn và điều kiện join sang entity khác. |
| **Dimension** | Thứ dùng để cắt số liệu, ví dụ tháng hay khách hàng. Có thể là một cột hoặc một biểu thức. |
| **Measure** | Một phép tổng hợp trên một entity, ví dụ `SUM(qty * unit_price)`, kèm filter riêng. |
| **Metric** | Con số người ta gọi theo tên, ghép từ các measure, ví dụ `item_value - refund_amount`. |

## 1. Ghi shop thành một dict

**Input.** Các luật đã chốt ở Phần 1: tiền hàng của đơn đã trả, trừ tiền hoàn, không tính phí ship, tháng lấy theo ngày đặt đơn. Mỗi luật thành một mục trong dict.

**Code.** Lưu thành `model.py`, đặt cạnh `shop.py`:

```python
MODEL = {
    "entities": {
        "orders":      {"table": "orders",      "alias": "o"},
        "order_items": {"table": "order_items", "alias": "i",
                        "join": {"orders": "o.id = i.order_id"}},
        "refunds":     {"table": "refunds",     "alias": "r",
                        "join": {"orders": "o.id = r.order_id"}},
    },
    "dimensions": {
        "month":    {"entity": "orders", "expr": "substr(o.ordered_at, 1, 7)"},
        "customer": {"entity": "orders", "expr": "o.customer"},
    },
    "measures": {
        "item_value":    {"entity": "order_items", "agg": "SUM",
                          "expr": "i.qty * i.unit_price",
                          "filter": "o.status = 'paid'"},
        "refund_amount": {"entity": "refunds", "agg": "SUM", "expr": "r.amount"},
    },
    "metrics": {
        "revenue": {"expr": "item_value - refund_amount",
                    "owner": "finance", "version": 1},
    },
}

if __name__ == "__main__":
    for part in ("entities", "dimensions", "measures", "metrics"):
        print(f"{part:11} {', '.join(MODEL[part])}")
```

**Output** của `python3 model.py`:

```text
entities    orders, order_items, refunds
dimensions  month, customer
measures    item_value, refund_amount
metrics     revenue
```

**Để ý:** luật "chỉ tính đơn đã trả" nằm ngay trong `item_value`. Luật "không tính phí ship" đúng vì không measure nào đọc `o.shipping`. Người dùng không thể quên hai luật này, vì họ không bao giờ phải viết lại chúng.

```mermaid
flowchart LR
  I["order_items (i)<br/>measure item_value<br/>SUM(qty × unit_price)<br/>đơn đã trả = 150.0"] -- "o.id = i.order_id" --> O["orders (o)<br/>dim: month, customer"]
  R["refunds (r)<br/>measure refund_amount<br/>SUM(amount) = 15.0"] -- "o.id = r.order_id" --> O
  I -. "item_value" .-> M["metric revenue<br/>150.0 − 15.0 = 135.0"]
  R -. "refund_amount" .-> M
```

## 2. Biên dịch một measure

**Input.** Tên measure và các dimension cần group: `item_value` theo `month`.

**Code.** Lưu thành `compiler.py`. Hàm này tìm mọi alias mà query nhắc tới, join các entity tương ứng, rồi thêm filter và `GROUP BY`:

```python
import re
from model import MODEL

ALIAS = {e["alias"]: name for name, e in MODEL["entities"].items()}

def entities_in(*exprs):
    return {ALIAS[a] for x in exprs for a in re.findall(r"\b(\w+)\.", x) if a in ALIAS}

def compile_measure(name, by):
    m = MODEL["measures"][name]
    base = MODEL["entities"][m["entity"]]
    dims = [MODEL["dimensions"][d]["expr"] for d in by]
    cols = [f"{expr} AS {d}" for d, expr in zip(by, dims)]
    cols.append(f"{m['agg']}({m['expr']}) AS {name}")
    sql = f"SELECT {', '.join(cols)}\nFROM {base['table']} {base['alias']}"
    for other in sorted(entities_in(*dims, m.get("filter", "")) - {m["entity"]}):
        t = MODEL["entities"][other]
        sql += f"\nJOIN {t['table']} {t['alias']} ON {base['join'][other]}"
    if "filter" in m:
        sql += f"\nWHERE {m['filter']}"
    if by:
        sql += f"\nGROUP BY {', '.join(by)}"
    return sql
```

Thêm một file chạy nhỏ là `ask.py`, nhận tên và dimension từ dòng lệnh:

```python
import sys
import compiler
from shop import build

name, by = sys.argv[1], sys.argv[2:]
kind = "metric" if name in compiler.MODEL["metrics"] else "measure"
sql = getattr(compiler, f"compile_{kind}")(name, by)
print(sql)
print("--")
for row in build().execute(sql):
    print(row)
```

**Output** của `python3 ask.py item_value month`:

```text
SELECT substr(o.ordered_at, 1, 7) AS month, SUM(i.qty * i.unit_price) AS item_value
FROM order_items i
JOIN orders o ON o.id = i.order_id
WHERE o.status = 'paid'
GROUP BY month
--
('2026-03', 150.0)
```

**Để ý:** compiler join thêm `orders` vì hai lý do. Biểu thức `month` và filter `paid` đều dùng alias `o`. Con số 150.0 trùng với product report ở Phần 1, có điều lần này model tự viết SQL.

## 3. Biên dịch metric từ hai measure

**Input.** `revenue` theo `month`. Metric này cần hai measure, mỗi measure nằm ở một bảng khác nhau.

**Code.** Thêm vào cuối `compiler.py`. Mỗi measure thành một CTE riêng, group theo cùng các dimension. Sau đó các CTE được join với nhau trên chính các dimension đó:

```python
def compile_metric(name, by):
    expr = MODEL["metrics"][name]["expr"]
    used = [m for m in MODEL["measures"] if re.search(rf"\b{m}\b", expr)]
    ctes = [f"{m} AS (\n{compile_measure(m, by)}\n)" for m in used]
    for m in used:
        expr = re.sub(rf"\b{m}\b", f"COALESCE({m}.{m}, 0)", expr)
    first = used[0]
    cols = [f"{first}.{d}" for d in by] + [f"{expr} AS {name}"]
    sql = f"WITH {', '.join(ctes)}\nSELECT {', '.join(cols)}\nFROM {first}"
    for m in used[1:]:
        on = " AND ".join(f"{m}.{d} = {first}.{d}" for d in by) or "1 = 1"
        sql += f"\nLEFT JOIN {m} ON {on}"
    return sql
```

**Output** của `python3 ask.py revenue month`:

```text
WITH item_value AS (
SELECT substr(o.ordered_at, 1, 7) AS month, SUM(i.qty * i.unit_price) AS item_value
FROM order_items i
JOIN orders o ON o.id = i.order_id
WHERE o.status = 'paid'
GROUP BY month
), refund_amount AS (
SELECT substr(o.ordered_at, 1, 7) AS month, SUM(r.amount) AS refund_amount
FROM refunds r
JOIN orders o ON o.id = r.order_id
GROUP BY month
)
SELECT item_value.month, COALESCE(item_value.item_value, 0) - COALESCE(refund_amount.refund_amount, 0) AS revenue
FROM item_value
LEFT JOIN refund_amount ON refund_amount.month = item_value.month
--
('2026-03', 135.0)
```

**Để ý:** 135.0 khớp với view viết tay ở Phần 1. Tiền hoàn được cộng xong rồi mới gặp tiền hàng, nên khoản hoàn của đơn 1 chỉ bị tính đúng một lần.

## 4. Lát cắt mới, không thêm dòng SQL nào

**Input.** Team sales giờ muốn xem doanh thu theo từng khách. Ở Phần 1, việc này nghĩa là viết thêm một view. Ở đây chỉ cần thêm một chữ trên dòng lệnh.

**Code.** Không sửa code:

```bash
python3 ask.py revenue customer
```

**Output** (phần CTE được cắt bằng `…`):

```text
WITH item_value AS (
SELECT o.customer AS customer, SUM(i.qty * i.unit_price) AS item_value
…
GROUP BY customer
)
SELECT item_value.customer, COALESCE(item_value.item_value, 0) - COALESCE(refund_amount.refund_amount, 0) AS revenue
FROM item_value
LEFT JOIN refund_amount ON refund_amount.customer = item_value.customer
--
('ana', 35.0)
('ben', 40.0)
('dan', 60.0)
```

**Để ý:** không có `chi` vì đơn 3 đã bị huỷ. Luật `paid` vẫn được giữ mà không ai phải gõ lại.

```mermaid
flowchart LR
  Q["hỏi: revenue<br/>theo customer"] --> A["CTE item_value<br/>ana 50 · ben 40 · dan 60"]
  Q --> B["CTE refund_amount<br/>ana 15"]
  A -- "LEFT JOIN theo customer" --> J["item_value − refund_amount"]
  B -- "thiếu thì COALESCE → 0" --> J
  J --> R["ana 35 · ben 40 · dan 60<br/>tổng 135.0"]
```

## Lỗi hay gặp: để luật ở dashboard

Một team nghĩ "dashboard nào cũng lọc đơn đã trả rồi", nên xoá filter khỏi measure. Lưu thành `mistake.py`:

```python
import compiler
from shop import build

del compiler.MODEL["measures"]["item_value"]["filter"]   # "the dashboard filters status"
for row in build().execute(compiler.compile_metric("revenue", ["customer"])):
    print(row)
```

**Output:**

```text
('ana', 35.0)
('ben', 40.0)
('chi', 10.0)
('dan', 60.0)
```

**Cách sửa:** đơn bị huỷ quay lại thành `chi 10.0`, và tổng lại là 145.0. Hãy đặt mỗi luật nghiệp vụ vào measure. Khi đó query nào cũng nhận được luật, dù công cụ nào gửi query.

## Tóm tắt

- Semantic model lưu bảng, join, dimension và measure dưới dạng dữ liệu. SQL chỉ được sinh ra khi có người hỏi.
- Compiler dựng một subquery cho mỗi measure, group theo các dimension được hỏi, rồi join chúng lại trên các dimension đó.
- Muốn lát cắt mới thì thêm một tham số trên dòng lệnh. Các luật vẫn nằm ở một chỗ.

**Thử ngay:** thêm dimension `status` với `"expr": "o.status"` rồi chạy `python3 ask.py refund_amount status`. Đoán trước kết quả: khoản hoàn của đơn 1 sẽ rơi vào status nào?

## Tự kiểm tra

1. Vì sao `compile_metric` dựng mỗi measure một CTE, thay vì một câu join lớn qua cả `order_items` lẫn `refunds`?
2. Chạy `python3 ask.py revenue` mà không truyền dimension nào. Mệnh đề `ON` thành gì, và vì sao trường hợp này vẫn an toàn?

<details><summary>Xem đáp án</summary>

1. Join một lần cả hai bảng sẽ lặp khoản hoàn của đơn 1 theo số dòng item, ra 120.0 như lỗi ở Phần 1. CTE riêng tổng hợp từng bảng trước, nên mỗi khoản hoàn chỉ được cộng đúng một lần.
2. Nó thành `ON 1 = 1`. Không có `GROUP BY` thì mỗi CTE chỉ trả về một dòng. Join một dòng với một dòng thì không nhân lên được. Kết quả là 135.0.

</details>

**Đọc thêm:** dimension nằm trên `order_items`, ví dụ `sku`, sẽ làm phép join một bước này hỏng với refunds. Phần 3 tự tìm đường join và bắt lỗi nhân dòng.

*Bài tiếp theo — Phần 3: Đường join và bẫy fan-out.*
