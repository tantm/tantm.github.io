---
title: 'SQL cho Data Engineer: tìm khách mua nhiều nhất ở mỗi nước'
description: 'Trả lời một câu hỏi kinh doanh thật bằng JOIN, rồi CTE, rồi window function, trên bảng SQLite 5 dòng. Có output thật ở từng bước, gói trong khoảng 60 dòng Python.'
date: 2026-07-28
category: Data
tags: [de-roadmap, sql, database]
lang: vi
translationKey: de-roadmap-02
series: de-roadmap
cover: images/s02-p02-hero.png
part: 2
---

Sếp hỏi: "Ở mỗi nước, khách nào chi tiền nhiều nhất?" Bài này trả lời câu đó qua ba bước. Mỗi bước dùng một công cụ SQL: JOIN, CTE, window function. Cần biết SELECT, WHERE, GROUP BY cơ bản và có Python 3. SQLite đi kèm Python nên không phải cài gì thêm.

## Bạn sẽ dựng được gì

Đây là kết quả cuối cùng của query. Mỗi nước một dòng, gồm khách đứng đầu và tổng tiền đã thanh toán.

```text
country | name | total
SG | Chloe | 25.0
VN | Binh | 70.0
```

Qua mỗi bước, dữ liệu gọn dần cho tới khi chỉ còn câu trả lời:

```mermaid
flowchart LR
  A["orders: 5 dòng<br/>customers: 3 dòng"] -- "JOIN + status = 'paid'<br/>→ 4 dòng" --> B["paid"]
  B -- "GROUP BY theo khách<br/>→ 3 dòng" --> C["totals<br/>Binh 70, An 50, Chloe 25"]
  C -- "RANK() theo từng nước<br/>giữ rnk = 1" --> D["kết quả: 2 dòng<br/>SG Chloe, VN Binh"]
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **JOIN** | Ghép hai bảng theo một key khớp nhau, ví dụ `orders.customer_id = customers.id`. |
| **CTE** | Một sub-query có tên, viết bằng `WITH name AS (...)`. Các bước sau đọc nó như đọc một bảng. |
| **Window function** | Tính toán trên một nhóm dòng nhưng giữ lại đủ từng dòng. `GROUP BY` thì gộp mất. |
| **PARTITION BY** | Chia các dòng thành nhóm cho window function. Ở bài này: mỗi nước một nhóm. |

## 1. JOIN: gắn tên và nước của khách vào từng đơn

**Input.** Hai bảng nhỏ. Đơn 105 đã bị huỷ.

| orders.id | customer_id | amount | status |
|---|---|---|---|
| 101 | 1 | 50.0 | paid |
| 102 | 2 | 30.0 | paid |
| 103 | 2 | 40.0 | paid |
| 104 | 3 | 25.0 | paid |
| 105 | 1 | 60.0 | cancelled |

| customers.id | name | country |
|---|---|---|
| 1 | An | VN |
| 2 | Binh | VN |
| 3 | Chloe | SG |

**Code.** Lưu thành file `top_customer.py`. Hàm `show()` in kết quả của một query thành bảng nhỏ.

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, country TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, amount REAL, status TEXT);
INSERT INTO customers VALUES (1, 'An', 'VN'), (2, 'Binh', 'VN'), (3, 'Chloe', 'SG');
INSERT INTO orders VALUES
  (101, 1, 50.0, 'paid'),
  (102, 2, 30.0, 'paid'),
  (103, 2, 40.0, 'paid'),
  (104, 3, 25.0, 'paid'),
  (105, 1, 60.0, 'cancelled');
""")

def show(sql):
    cur = db.execute(sql)
    print(" | ".join(d[0] for d in cur.description))
    for row in cur:
        print(" | ".join(str(v) for v in row))

# Step 1: put the customer's name and country next to each paid order
show("""
SELECT o.id, c.name, c.country, o.amount
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.status = 'paid'
ORDER BY o.id
""")
```

**Output:**

```text
id | name | country | amount
101 | An | VN | 50.0
102 | Binh | VN | 30.0
103 | Binh | VN | 40.0
104 | Chloe | SG | 25.0
```

**Để ý:** còn 4 dòng chứ không phải 5. Đơn 105 bị loại nhờ điều kiện `status = 'paid'`. Thiếu điều kiện này, An sẽ có tổng 110 và đứng đầu VN một cách sai lệch.

## 2. CTE: đặt tên cho phép JOIN rồi cộng tổng theo khách

**Code.** Thêm đoạn sau vào cuối `top_customer.py`. Phép JOIN ở bước 1 giờ có tên là `paid`, và query bên dưới đọc nó như một bảng.

```python
# Step 2: name the join, then total it per customer
show("""
WITH paid AS (
  SELECT c.name, c.country, o.amount
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  WHERE o.status = 'paid'
)
SELECT name, country, SUM(amount) AS total
FROM paid
GROUP BY name, country
ORDER BY country, total DESC
""")
```

**Output:**

```text
name | country | total
Chloe | SG | 25.0
Binh | VN | 70.0
An | VN | 50.0
```

**Để ý:** hai đơn của Binh (30 + 40) gộp thành một dòng 70. Giờ mỗi khách có đúng một dòng, nhưng chưa có cột nào cho biết ai đứng đầu nước mình.

## 3. Window function: xếp hạng trong từng nước

**Code.** Thêm một bước nữa. `totals` chính là query ở bước 2. `ranked` thêm cột hạng, và hạng đếm lại từ đầu cho mỗi nước.

```python
# Step 3: rank customers inside each country
show("""
WITH paid AS (
  SELECT c.name, c.country, o.amount
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  WHERE o.status = 'paid'
),
totals AS (
  SELECT name, country, SUM(amount) AS total
  FROM paid
  GROUP BY name, country
),
ranked AS (
  SELECT name, country, total,
         RANK() OVER (PARTITION BY country ORDER BY total DESC) AS rnk
  FROM totals
)
SELECT * FROM ranked ORDER BY country, rnk
""")
```

**Output:**

```text
name | country | total | rnk
Chloe | SG | 25.0 | 1
Binh | VN | 70.0 | 1
An | VN | 50.0 | 2
```

**Để ý:** vẫn đủ 3 dòng. Window function chỉ thêm cột, không bỏ dòng nào. Hạng của VN đếm lại từ 1 là nhờ `PARTITION BY country`.

Giờ thay dòng cuối bằng `SELECT country, name, total FROM ranked WHERE rnk = 1 ORDER BY country`:

```text
country | name | total
SG | Chloe | 25.0
VN | Binh | 70.0
```

**Để ý:** đây đúng là kết quả ở đầu bài. Lọc được `rnk = 1` là vì `ranked` đã tách thành một CTE riêng.

## Lỗi hay gặp: lọc theo hạng ngay trong cùng một SELECT

Gom hết vào một query trông có vẻ gọn hơn:

```python
show("""
SELECT name, country, SUM(amount) AS total,
       RANK() OVER (PARTITION BY country ORDER BY SUM(amount) DESC) AS rnk
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.status = 'paid' AND rnk = 1
GROUP BY name, country
""")
```

**Output:**

```text
Traceback (most recent call last):
  …
sqlite3.OperationalError: misuse of aliased window function rnk
```

**Cách sửa:** `WHERE` chạy trước khi SQLite tính window function, nên lúc đó cột hạng chưa tồn tại. Hãy tính hạng trong một CTE rồi lọc ở query bên ngoài, giống bước 3.

## Tóm tắt

- JOIN gom các cột về một chỗ. Loại dòng không hợp lệ, như đơn đã huỷ, ngay ở bước này.
- CTE đặt tên cho từng bước, nên query đọc được từ trên xuống dưới.
- `RANK() OVER (PARTITION BY ...)` xếp hạng trong từng nhóm mà vẫn giữ mọi dòng. Muốn lọc theo hạng thì lọc ở tầng bên ngoài.

**Thử ngay:** đổi đơn 101 thành `70.0` để An và Binh bằng điểm nhau. Đoán xem `rnk = 1` trả về mấy dòng cho VN, rồi chạy để kiểm tra. Sau đó đổi `RANK()` thành `ROW_NUMBER()` và đoán lại.

## Tự kiểm tra

1. Vì sao bước 1 lọc `status = 'paid'` trước khi cộng tổng, chứ không lọc sau?
2. Vì sao `GROUP BY country` kèm `MAX(total)` không thay được window function?
3. SQLite trên máy báo `near "(": syntax error` ở chỗ `OVER (`. Nguyên nhân có thể là gì?

<details><summary>Xem đáp án</summary>

1. Sau `SUM()` thì cột status không còn nữa: dòng của An đã thành 110. Phải lọc dòng trước khi cộng.
2. `MAX(total)` trả về con số 70 của VN, nhưng không cho biết con số đó của ai. Window function giữ nguyên cả dòng, nên có cả tên lẫn tổng tiền.
3. Thư viện SQLite cũ hơn bản 3.25, là bản bắt đầu hỗ trợ window function. Kiểm tra bằng `python3 -c "import sqlite3; print(sqlite3.sqlite_version)"`.

</details>

**Đọc thêm:** các chủ đề sau sẽ có bài riêng ở phần sau. JOIN bị fan-out làm tổng tiền tự nhân đôi. `NOT IN` gặp NULL. Running total và `LAG`. Aggregation có điều kiện bằng `FILTER`.

*Tiếp theo — Phần 3: Python cho Data Engineer: job hằng ngày chạy lại bao nhiêu lần cũng được.*
