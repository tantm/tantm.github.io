---
title: 'Data modeling: biến sáu bảng của app thành một star schema'
description: 'Đổi một database bán hàng đã chuẩn hoá thành một fact table và hai dimension trong sqlite, rồi xem cùng một câu hỏi doanh thu giảm từ 5 join xuống 2. Có output thật ở từng bước.'
date: 2026-07-30
category: Data
tags: [de-roadmap, data-modeling, warehouse, sql]
lang: vi
translationKey: de-roadmap-04
series: de-roadmap
part: 4
runnable: true
---

Database của app sinh ra để phục vụ những lần ghi nhỏ và nhanh. Vì vậy, muốn trả lời một câu hỏi phân tích, analyst phải join rất nhiều bảng. Bài này đổi sáu bảng của một quán bán đồ uống thành star schema: một fact table và hai dimension. Yêu cầu: biết `JOIN` và `GROUP BY` ở Phần 2.

## Bạn sẽ dựng được gì

Câu hỏi xuyên suốt bài là "doanh thu theo thành phố và nhóm sản phẩm". Hỏi trên các bảng của app thì cần 5 join. Hỏi trên star schema thì chỉ cần 2, và kết quả giống hệt:

```text
OLTP query, joins: 5
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
…
star query, joins: 2
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
same answer: True
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **OLTP** | Database của app: nhiều lần ghi nhỏ, mỗi thông tin chỉ nằm ở đúng một chỗ (đã chuẩn hoá). |
| **OLAP** | Phía phân tích: ít người ghi, nhiều câu đọc lớn để group và cộng. |
| **Fact table** | Mỗi dòng là một sự kiện nghiệp vụ, chứa các con số cần cộng (số lượng, số tiền). |
| **Dimension table** | Mỗi dòng mô tả đầy đủ một đối tượng dùng để lọc hoặc group (khách hàng, sản phẩm). |
| **Grain** | Câu trả lời cho "một dòng trong fact table = một ___". |

## 1. Hỏi thẳng trên các bảng của app

**Input.** Sáu bảng đã chuẩn hoá. Mỗi mũi tên là một join, kèm một dòng dữ liệu thật:

```mermaid
flowchart LR
  OI["order_items<br/>101 · sản phẩm 1 · 2 × 3.0"] -- "order_id 101" --> O["orders<br/>101 · khách 1 · 03-01"]
  O -- "customer_id 1" --> CU["customers<br/>1 · An · thành phố 1"]
  CU -- "city_id 1" --> CI["cities<br/>1 · Hanoi"]
  OI -- "product_id 1" --> P["products<br/>1 · Latte · nhóm 1"]
  P -- "category_id 1" --> CA["categories<br/>1 · Coffee"]
```

**Code.** Lưu thành file `model.py`:

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE cities      (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE categories  (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE customers   (id INTEGER PRIMARY KEY, name TEXT, city_id INT);
CREATE TABLE products    (id INTEGER PRIMARY KEY, name TEXT, category_id INT);
CREATE TABLE orders      (id INTEGER PRIMARY KEY, customer_id INT, ordered_at TEXT);
CREATE TABLE order_items (order_id INT, product_id INT, qty INT, unit_price REAL);

INSERT INTO cities     VALUES (1, 'Hanoi'), (2, 'Da Nang');
INSERT INTO categories VALUES (1, 'Coffee'), (2, 'Tea');
INSERT INTO customers  VALUES (1, 'An', 1), (2, 'Binh', 2), (3, 'Chi', 1);
INSERT INTO products   VALUES (1, 'Latte', 1), (2, 'Espresso', 1), (3, 'Green tea', 2);
INSERT INTO orders     VALUES (101, 1, '2026-03-01'), (102, 2, '2026-03-01'),
                              (103, 3, '2026-03-02');
INSERT INTO order_items VALUES
  (101, 1, 2, 3.0), (101, 3, 1, 2.5),
  (102, 2, 3, 2.0),
  (103, 1, 1, 3.0), (103, 3, 2, 2.5);
""")

def show(sql):
    for row in db.execute(sql):
        print("  ", row)

# Revenue by city and category, straight from the app tables
oltp_sql = """
SELECT ci.name AS city, ca.name AS category, SUM(oi.qty * oi.unit_price) AS revenue
FROM order_items oi
JOIN orders     o  ON o.id  = oi.order_id
JOIN customers  cu ON cu.id = o.customer_id
JOIN cities     ci ON ci.id = cu.city_id
JOIN products   p  ON p.id  = oi.product_id
JOIN categories ca ON ca.id = p.category_id
GROUP BY city, category ORDER BY city, category
"""
print("OLTP query, joins:", oltp_sql.count("JOIN"))
show(oltp_sql)
```

**Output:**

```text
OLTP query, joins: 5
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
```

**Để ý:** kết quả đúng, nhưng 5 trên 8 dòng của câu query là join. Câu hỏi nào analyst cũng phải viết lại đủ 5 join đó.

## 2. Gộp các bảng tra cứu thành hai dimension

**Code.** Thêm vào cuối `model.py`. Mỗi dimension join sẵn một chuỗi bảng tra cứu, làm một lần là xong:

```python
# Dimensions: one wide row per customer and per product
db.executescript("""
CREATE TABLE dim_customer AS
SELECT cu.id AS customer_key, cu.name AS customer, ci.name AS city
FROM customers cu JOIN cities ci ON ci.id = cu.city_id;

CREATE TABLE dim_product AS
SELECT p.id AS product_key, p.name AS product, ca.name AS category
FROM products p JOIN categories ca ON ca.id = p.category_id;
""")
print("dim_customer:"); show("SELECT * FROM dim_customer")
print("dim_product:");  show("SELECT * FROM dim_product")
```

**Output:**

```text
dim_customer:
   (1, 'An', 'Hanoi')
   (2, 'Binh', 'Da Nang')
   (3, 'Chi', 'Hanoi')
dim_product:
   (1, 'Latte', 'Coffee')
   (2, 'Espresso', 'Coffee')
   (3, 'Green tea', 'Tea')
```

**Để ý:** chữ `'Hanoi'` giờ xuất hiện hai lần. Lặp như vậy là cố ý: warehouse chấp nhận tốn thêm chút dung lượng để đổi lấy ít join hơn.

## 3. Chốt grain rồi dựng fact table

Trước khi viết fact table, hãy điền vào câu: **một dòng = một dòng đơn hàng (order line).** Đây là mức chi tiết nhỏ nhất mà nguồn có. Báo cáo nào thô hơn cũng cộng lên được từ đây.

**Code.** Thêm:

```python
# Fact: grain = one row per order line
db.execute("""
CREATE TABLE fact_sales AS
SELECT o.ordered_at AS sale_date, o.customer_id AS customer_key,
       oi.product_id AS product_key, oi.qty AS quantity,
       oi.qty * oi.unit_price AS amount
FROM order_items oi JOIN orders o ON o.id = oi.order_id
""")
print("fact_sales:"); show("SELECT * FROM fact_sales")
```

**Output:**

```text
fact_sales:
   ('2026-03-01', 1, 1, 2, 6.0)
   ('2026-03-01', 1, 3, 1, 2.5)
   ('2026-03-01', 2, 2, 3, 6.0)
   ('2026-03-02', 3, 1, 1, 3.0)
   ('2026-03-02', 3, 3, 2, 5.0)
```

**Để ý:** vào 5 order line, ra đúng 5 dòng fact. Cột `amount` đã tính sẵn, query sau chỉ việc `SUM`.

## 4. Hỏi lại câu cũ trên star schema

**Input.** Hình dạng mới: fact nằm giữa, mỗi dimension chỉ cách một join.

```mermaid
flowchart LR
  C["dim_customer<br/>1 · An · Hanoi"] -- "customer_key 1" --- F["fact_sales<br/>03-01 · khách 1 · sản phẩm 1<br/>qty 2 · amount 6.0"]
  F -- "product_key 1" --- P["dim_product<br/>1 · Latte · Coffee"]
```

**Code.** Thêm:

```python
# The same question, asked of the star
star_sql = """
SELECT c.city, p.category, SUM(f.amount) AS revenue
FROM fact_sales f
JOIN dim_customer c ON c.customer_key = f.customer_key
JOIN dim_product  p ON p.product_key  = f.product_key
GROUP BY c.city, p.category ORDER BY c.city, p.category
"""
print("star query, joins:", star_sql.count("JOIN"))
show(star_sql)
print("same answer:", db.execute(oltp_sql).fetchall() == db.execute(star_sql).fetchall())
```

**Output:**

```text
star query, joins: 2
   ('Da Nang', 'Coffee', 6.0)
   ('Hanoi', 'Coffee', 9.0)
   ('Hanoi', 'Tea', 7.5)
same answer: True
```

**Để ý:** câu query giờ đọc lên giống hệt câu hỏi: *doanh thu* theo *thành phố* và *nhóm sản phẩm*. Hỏi câu mới, ví dụ "doanh thu theo sản phẩm mỗi ngày", cũng chỉ tối đa 2 join.

## Lỗi hay gặp: trộn hai grain trong một fact

Có người thêm tổng tiền của cả đơn vào từng dòng order line "cho tiện".

```python
# Mixed grain: each line row also carries its whole order's total
db.execute("""
CREATE TABLE fact_mixed AS
SELECT oi.order_id, oi.qty * oi.unit_price AS amount,
       (SELECT SUM(x.qty * x.unit_price) FROM order_items x
        WHERE x.order_id = oi.order_id) AS order_total
FROM order_items oi
""")
print("fact_mixed:"); show("SELECT * FROM fact_mixed")
show("SELECT SUM(amount), SUM(order_total) FROM fact_mixed")
```

**Output:**

```text
fact_mixed:
   (101, 6.0, 8.5)
   (101, 2.5, 8.5)
   (102, 6.0, 6.0)
   (103, 3.0, 8.0)
   (103, 5.0, 8.0)
   (22.5, 39.0)
```

**Cách sửa:** doanh thu thật là 22.5, nhưng `SUM(order_total)` ra 39.0 mà không báo lỗi gì. Mỗi fact table chỉ giữ một grain. Số liệu cấp đơn hàng thì để ở một fact riêng, grain là một đơn.

## Tóm tắt

- OLTP chuẩn hoá để mỗi lần ghi chỉ chạm một dòng. OLAP chấp nhận lặp dữ liệu để mỗi câu hỏi cần ít join.
- Chốt grain trước tiên, ở mức chi tiết nhỏ nhất mà nguồn hỗ trợ.
- Star schema gồm một fact (sự kiện và con số) cùng các dimension (thứ để group), mỗi dimension cách fact một join.

**Thử ngay:** thêm bảng `dim_date` gồm hai cột `sale_date` và `weekday`. Đoán xem câu "doanh thu theo thứ trong tuần và nhóm sản phẩm" cần mấy join, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Sếp muốn xem "doanh thu theo sản phẩm". Vì sao fact có grain "một dòng = một đơn hàng" không trả lời được?
2. Khách Binh chuyển nhà ra Hà Nội và bạn update `dim_customer`. Báo cáo "doanh thu theo thành phố" của tháng trước sẽ ra sao?

<details><summary>Xem đáp án</summary>

1. Một dòng đơn hàng không gắn với một sản phẩm duy nhất. Đơn 101 có cả Latte lẫn Green tea. Khi đã cộng các order line lên cấp đơn thì chi tiết này mất luôn.
2. Doanh số cũ của Binh chuyển hết sang `'Hanoi'`, nên báo cáo tháng trước ra số khác. Cách giữ lịch sử trong dimension gọi là SCD Type 2, sẽ có bài riêng.

</details>

**Đọc thêm:** surrogate key và slowly changing dimension (SCD Type 1, Type 2) sẽ có bài riêng. Snapshot fact và quy trình đi từ câu hỏi nghiệp vụ tới star schema cũng vậy.

*Tiếp theo — Phần 5: Bronze, silver, gold: dựng warehouse ba lớp bằng SQLite.*
