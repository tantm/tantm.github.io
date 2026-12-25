---
title: 'Vì sao ba query cho ba con số doanh thu'
description: 'Chạy ba câu SQL hợp lý cho "doanh thu tháng 3" trên một shop sqlite nhỏ và nhận về 175, 150, 145. Lần ra nguồn gốc từng khoản lệch, rồi viết một định nghĩa chung để team nào đọc cũng ra 135.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, sql, sqlite]
lang: vi
translationKey: semantic-layer-01-three-queries-three
series: semantic-layer
part: 1
draft: true
---

Series này dựng một semantic layer: mỗi metric chỉ định nghĩa một lần, team nào hỏi cũng nhận cùng một con số. Phần 1 bắt đầu từ chuyện quen thuộc. Ba team cùng hỏi doanh thu tháng 3 trên một database và nhận ba đáp án khác nhau. Bài này lần ra từng khoản lệch. Yêu cầu: biết SQL và Python cơ bản.

## Bạn sẽ dựng được gì

Cùng một câu hỏi, ba query cho ba con số. Sau đó là một định nghĩa chung và một con số duy nhất. Đây là output của `python3 three_queries.py && python3 agreed.py`:

```text
sales dashboard  March revenue = 175.0
product report   March revenue = 150.0
finance sheet    March revenue = 145.0
sales dashboard  March revenue = 135.0
product report   March revenue = 135.0
finance sheet    March revenue = 135.0
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Metric** | Một con số có tên mà doanh nghiệp theo dõi, ví dụ doanh thu hay số khách hoạt động. |
| **Metric definition** | Luật chính xác đằng sau con số: dòng nào được tính, trừ đi khoản gì, lấy ngày nào để xếp tháng. |
| **Metric drift** | Cùng một tên metric nhưng mỗi nơi tính một kiểu. |
| **Semantic layer** | Nơi duy nhất giữ các định nghĩa. Công cụ gọi metric theo tên thay vì tự viết SQL. |

## 1. Một shop nhỏ với bốn đơn hàng

**Input.** Ba bảng nhỏ. Đơn 3 đã bị huỷ, đơn 1 có một khoản hoàn 15.0:

| orders.id | status | shipping | total | items |
|---|---|---|---|---|
| 1 | paid | 5.0 | 55.0 | 2 × mug 10.0, 1 × lamp 30.0 |
| 2 | paid | 5.0 | 45.0 | 1 × rug 40.0 |
| 3 | cancelled | 5.0 | 15.0 | 1 × mug 10.0 |
| 4 | paid | 0.0 | 60.0 | 2 × lamp 30.0 |

**Code.** Lưu thành `shop.py`. Các phần sau của series sẽ dùng lại file này.

```python
import sqlite3

def build(path="shop.db"):
    db = sqlite3.connect(path)
    db.executescript("""
    DROP TABLE IF EXISTS orders; DROP TABLE IF EXISTS order_items; DROP TABLE IF EXISTS refunds;
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer TEXT, status TEXT,
                         ordered_at TEXT, shipping REAL, total REAL);
    CREATE TABLE order_items (order_id INTEGER, sku TEXT, qty INTEGER, unit_price REAL);
    CREATE TABLE refunds (order_id INTEGER, amount REAL, refunded_at TEXT);
    INSERT INTO orders VALUES
      (1, 'ana', 'paid',      '2026-03-02', 5.0, 55.0),
      (2, 'ben', 'paid',      '2026-03-05', 5.0, 45.0),
      (3, 'chi', 'cancelled', '2026-03-09', 5.0, 15.0),
      (4, 'dan', 'paid',      '2026-03-30', 0.0, 60.0);
    INSERT INTO order_items VALUES
      (1, 'mug', 2, 10.0), (1, 'lamp', 1, 30.0),
      (2, 'rug', 1, 40.0),
      (3, 'mug', 1, 10.0),
      (4, 'lamp', 2, 30.0);
    INSERT INTO refunds VALUES (1, 15.0, '2026-03-20');
    """)
    db.commit()
    return db

if __name__ == "__main__":
    db = build()
    for t in ("orders", "order_items", "refunds"):
        n = db.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
        print(f"{t:12} {n} rows")
```

**Output:**

```text
orders       4 rows
order_items  5 rows
refunds      1 rows
```

**Để ý:** cột `orders.total` đã cộng sẵn phí ship. Một nửa rắc rối phía dưới bắt nguồn từ cột này.

## 2. Ba team, ba câu query

Mỗi team viết query vào một thời điểm khác nhau. Xét theo cách hiểu của từng team thì không ai sai.

**Code.** Lưu thành `three_queries.py`:

```python
from shop import build

db = build()
MARCH = "ordered_at BETWEEN '2026-03-01' AND '2026-03-31'"

queries = {
    "sales dashboard": f"""
        SELECT SUM(total) FROM orders WHERE {MARCH}""",
    "product report": f"""
        SELECT SUM(i.qty * i.unit_price)
        FROM order_items i JOIN orders o ON o.id = i.order_id
        WHERE o.status = 'paid' AND {MARCH}""",
    "finance sheet": f"""
        SELECT (SELECT SUM(total) FROM orders WHERE status = 'paid' AND {MARCH})
             - (SELECT SUM(amount) FROM refunds
                WHERE refunded_at BETWEEN '2026-03-01' AND '2026-03-31')""",
}

for team, sql in queries.items():
    print(f"{team:16} March revenue = {db.execute(sql).fetchone()[0]}")
```

**Output:**

```text
sales dashboard  March revenue = 175.0
product report   March revenue = 150.0
finance sheet    March revenue = 145.0
```

**Để ý:** chỉ bốn đơn hàng mà ba con số đã lệch nhau tới 30.0. Shop thật có cả triệu đơn thì không ai nhìn bằng mắt mà biết số nào "đúng".

## 3. Mỗi khoản lệch là một quyết định

Mỗi query đã ngầm chọn ba điều. Đặt cạnh nhau sẽ thấy rõ:

| Quyết định | Sales | Product | Finance |
|---|---|---|---|
| Tính đơn bị huỷ? | có | không | không |
| Cộng phí ship? | có | không | có |
| Trừ tiền hoàn? | không | không | có |
| Kết quả | 175.0 | 150.0 | 145.0 |

**Code.** Lưu thành `bridge.py`. Script đi từ con số lớn nhất xuống, mỗi dòng bỏ đi một khoản:

```python
from shop import build

db = build()
q = lambda sql: db.execute(sql).fetchone()[0]

gross      = q("SELECT SUM(total) FROM orders")
cancelled  = q("SELECT SUM(total) FROM orders WHERE status = 'cancelled'")
shipping   = q("SELECT SUM(shipping) FROM orders WHERE status = 'paid'")
refunded   = q("SELECT SUM(amount) FROM refunds")

print(f"all order totals           {gross:6}   <- sales dashboard")
print(f"- cancelled order 3        {-cancelled:6}")
print(f"= paid order totals        {gross - cancelled:6}")
print(f"- refund on order 1        {-refunded:6}")
print(f"= paid minus refunds       {gross - cancelled - refunded:6}   <- finance sheet")
print(f"paid order totals          {gross - cancelled:6}")
print(f"- shipping on paid orders  {-shipping:6}")
print(f"= paid item value          {gross - cancelled - shipping:6}   <- product report")
```

**Output:**

```text
all order totals            175.0   <- sales dashboard
- cancelled order 3         -15.0
= paid order totals         160.0
- refund on order 1         -15.0
= paid minus refunds        145.0   <- finance sheet
paid order totals           160.0
- shipping on paid orders   -10.0
= paid item value           150.0   <- product report
```

**Để ý:** mỗi khoản lệch ứng với đúng một luật nghiệp vụ. Không query nào có bug, nên sửa SQL cũng không giải quyết được. Phải có người quyết định.

```mermaid
flowchart LR
  A["mọi đơn<br/>175.0"] -- "bỏ đơn huỷ<br/>−15.0" --> B["đơn đã trả<br/>160.0"]
  B -- "bỏ phí ship<br/>−10.0" --> C["tiền hàng<br/>150.0"]
  B -- "trừ tiền hoàn<br/>−15.0" --> D["finance<br/>145.0"]
  C -- "trừ tiền hoàn<br/>−15.0" --> E["số đã thống nhất<br/>135.0"]
```

## 4. Thống nhất một lần, ghi lại, mọi nơi cùng đọc

Người chịu trách nhiệm chốt một nhánh: **tiền hàng của đơn đã trả, trừ tiền hoàn, không tính phí ship, tháng tính theo ngày đặt đơn.** Ta viết các luật này một lần trong một view, kèm tên owner và số version.

**Code.** Lưu thành `agreed.py`:

```python
from shop import build

db = build()
db.executescript("""
DROP VIEW IF EXISTS metric_revenue;
CREATE VIEW metric_revenue AS
-- Revenue = item value of paid orders, minus refunds, without shipping.
-- Month = month the order was placed. Owner: finance. Version 1.
SELECT o.month, o.items - COALESCE(r.refunds, 0) AS revenue
FROM (SELECT substr(o.ordered_at, 1, 7) AS month,
             SUM(i.qty * i.unit_price) AS items
      FROM orders o JOIN order_items i ON i.order_id = o.id
      WHERE o.status = 'paid' GROUP BY month) o
LEFT JOIN (SELECT substr(o.ordered_at, 1, 7) AS month, SUM(r.amount) AS refunds
           FROM refunds r JOIN orders o ON o.id = r.order_id
           GROUP BY month) r ON r.month = o.month;
""")

for team in ("sales dashboard", "product report", "finance sheet"):
    value = db.execute(
        "SELECT revenue FROM metric_revenue WHERE month = '2026-03'").fetchone()[0]
    print(f"{team:16} March revenue = {value}")
```

**Output:**

```text
sales dashboard  March revenue = 135.0
product report   March revenue = 135.0
finance sheet    March revenue = 135.0
```

**Để ý:** không team nào còn tự viết `SUM(...)`. Họ gọi `metric_revenue` theo tên. View là dạng semantic layer nhỏ nhất có thể. Muốn cắt theo khách hàng hay theo sản phẩm thì lại phải viết thêm view, và Phần 2 sẽ giải quyết chuyện này.

**Có gì mới (2026):** MetricFlow, engine đứng sau semantic layer của dbt, chuyển sang giấy phép Apache 2.0 từ bản 0.209.0 ([thông báo](https://www.getdbt.com/blog/open-source-metricflow-governed-metrics)). Nhóm Open Semantic Interchange trở thành [Apache Ossie](https://ossie.apache.org/) (incubating) từ tháng 7/2026. Đây là một định dạng mở để các công cụ trao đổi định nghĩa metric.

## Lỗi hay gặp: gom mọi thứ vào một câu join

Lối tắt dễ bị cám dỗ là join cả items lẫn refunds trong một query.

```python
wrong = db.execute("""
    SELECT SUM(i.qty * i.unit_price) - SUM(COALESCE(r.amount, 0))
    FROM orders o
    JOIN order_items i ON i.order_id = o.id
    LEFT JOIN refunds r ON r.order_id = o.id
    WHERE o.status = 'paid'""").fetchone()[0]
```

**Output** (lưu thành `mistake.py`, script in thêm các dòng sau khi join của đơn 1):

```text
one-query revenue = 120.0
rows for order 1: [(1, 'mug', 15.0), (1, 'lamp', 15.0)]
```

**Cách sửa:** đơn 1 có hai dòng item, nên khoản hoàn duy nhất của nó bị lặp hai lần. Hãy cộng tiền hoàn trong một subquery riêng, như `metric_revenue` đang làm. Phần 3 sẽ chỉ cách tự động phát hiện lỗi này.

## Tóm tắt

- Chữ "doanh thu" giấu ít nhất ba quyết định: đơn huỷ, phí ship, tiền hoàn.
- Số lệch nhau thường do luật khác nhau. Lần từng khoản lệch về đúng một luật trước khi sửa SQL.
- Ghi luật đã thống nhất ra một chỗ, có owner. Mọi công cụ chỉ đọc định nghĩa ở chỗ này.

**Thử ngay:** giả sử shop quyết định tính cả phí ship vào doanh thu. Đoán con số tháng 3 mới trước khi sửa view, rồi chạy `agreed.py` để kiểm tra.

## Tự kiểm tra

1. Shop hoàn thêm 5.0 cho đơn 2 vào ngày 2/4. Query nào đổi con số tháng 3? `metric_revenue` cho tháng 3 ra bao nhiêu?
2. Team product muốn xem doanh thu theo từng SKU. Vì sao một view thôi là không đủ?

<details><summary>Xem đáp án</summary>

1. Finance sheet không đổi, vì nó lọc tiền hoàn theo `refunded_at` trong tháng 3. `metric_revenue` giảm còn 130.0, vì nó ghi tiền hoàn vào tháng đặt đơn. Chuyện ghi vào tháng nào cũng là một quyết định cần viết ra.
2. Doanh thu theo SKU cần `GROUP BY` khác và cần cách chia tiền hoàn cho từng dòng hàng. Dùng view thì mỗi lát cắt lại phải viết một view mới, và drift bắt đầu lại từ đầu. Semantic model định nghĩa measure một lần rồi tự sinh SQL cho từng lát cắt.

</details>

**Đọc thêm:** metric tỷ lệ như giá trị đơn trung bình, và time grain như tuần, tháng, có bài riêng ở Phần 4.

*Bài tiếp theo — Phần 2: Semantic model biên dịch ra SQL.*
