---
title: 'Database: một index biến query chậm thành query nhanh'
description: 'Tìm khách hàng theo email trong 100.000 dòng. Đọc query plan, thêm một index, thấy SCAN đổi thành SEARCH và 2,9 ms còn 0,002 ms. Sau đó xem một thay đổi nhỏ làm index mất tác dụng mà không báo lỗi.'
date: 2026-08-01
category: Developer
tags: [cs-foundations, database, sql]
lang: vi
translationKey: cs-foundations-07
series: cs-foundations
cover: images/s01-p07-hero.png
part: 7
runnable: true
---

Trang đăng nhập cần tìm một khách hàng theo email. Bảng có 100.000 khách mà không có index thì lần đăng nhập nào cũng đọc hết cả bảng. Bài này hỏi database vì sao query chậm, sửa bằng một index, rồi chỉ ra lỗi hay gặp làm hỏng cách sửa đó. Yêu cầu: biết Python và SQL cơ bản.

## Bạn sẽ dựng được gì

Output ở cuối bước 3: cùng một query, cùng một kết quả. Plan đổi từ `SCAN` sang `SEARCH`, mỗi lần tra nhanh hơn hơn 1.000 lần.

```text
rows: 100000
2.918 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
plan: SCAN customers
plan: SEARCH customers USING INDEX idx_email (email=?)
0.002 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Full table scan** | Database đọc từng dòng trong bảng và kiểm tra lần lượt. |
| **Index** | Một bản sao đã sắp xếp của một cột, kèm con trỏ về từng dòng gốc. |
| **B-tree** | Dạng cây dùng để lưu index: chỉ cần đọc vài page là tới được giá trị bất kỳ. |
| **Query plan** | Cách database quyết định chạy một query. Xem bằng `EXPLAIN QUERY PLAN`. |
| **Expression index** | Index trên một giá trị tính ra, ví dụ `lower(email)`. |

## 1. Đo thời gian tra cứu khi chưa có index

**Input.** Bảng `customers` có 100.000 dòng. Một nửa số email được gõ có chữ hoa:

| id | email | city |
|---|---|---|
| 1 | user1@shop.test | Da Nang |
| 2 | User2@Shop.test | Hue |
| 3 | user3@shop.test | Can Tho |
| … | … | … |
| 99999 | user99999@shop.test | Can Tho |

**Code.** Lưu thành file `index_lab.py`. Hàm `timed()` chạy query 100 lần rồi in thời gian trung bình.

```python
import sqlite3, time

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT, city TEXT)")
cities = ["Hanoi", "Da Nang", "Hue", "Can Tho"]
db.executemany(
    "INSERT INTO customers VALUES (?, ?, ?)",
    [(i, f"user{i}@shop.test" if i % 2 else f"User{i}@Shop.test", cities[i % 4])
     for i in range(1, 100_001)],
)

def timed(sql, arg, runs=100):
    start = time.perf_counter()
    for _ in range(runs):
        row = db.execute(sql, (arg,)).fetchone()
    ms = (time.perf_counter() - start) * 1000 / runs
    print(f"{ms:.3f} ms per lookup -> {row}")

LOOKUP = "SELECT * FROM customers WHERE email = ?"
print("rows:", db.execute("SELECT count(*) FROM customers").fetchone()[0])
timed(LOOKUP, "user99999@shop.test")
```

**Output:**

```text
rows: 100000
2.918 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
```

**Để ý:** mất khoảng 3 ms để tìm một dòng. Máy bạn sẽ ra số khác, nhưng con số này tăng theo kích thước bảng. Bảng 10 triệu dòng thì mỗi lần đăng nhập tốn cỡ 300 ms.

## 2. Hỏi database vì sao chậm: SCAN

**Code.** Thêm hàm `plan()` vào cuối `index_lab.py`:

```python
def plan(sql):
    for row in db.execute("EXPLAIN QUERY PLAN " + sql, ("x",)):
        print("plan:", row[3])

plan(LOOKUP)
```

**Output:**

```text
plan: SCAN customers
```

**Để ý:** `SCAN customers` nghĩa là full table scan. Database không có đường nào nhanh hơn, nên phải so email của đủ 100.000 dòng.

## 3. Thêm index: SEARCH

Index lưu mọi email theo thứ tự đã sắp xếp. Database đi xuống theo cây thay vì đọc cả bảng:

```mermaid
flowchart LR
  Q["WHERE email = 'user99999@shop.test'"]
  Q -- "không có index: SCAN" --> S["đọc dòng 1, dòng 2 … dòng 100.000<br/>1 kết quả · 2,918 ms"]
  Q -- "idx_email: SEARCH" --> I["B-tree: root → page giữa → leaf<br/>'user99999@shop.test' → rowid 99999<br/>vài page · 0,002 ms"]
```

**Code.** Thêm:

```python
db.execute("CREATE INDEX idx_email ON customers(email)")
plan(LOOKUP)
timed(LOOKUP, "user99999@shop.test")
```

**Output:**

```text
plan: SEARCH customers USING INDEX idx_email (email=?)
0.002 ms per lookup -> (99999, 'user99999@shop.test', 'Can Tho')
```

**Để ý:** plan giờ ghi rõ tên index và cột được dùng: `(email=?)`. Dòng trả về vẫn y hệt, chỉ có đường đi tới nó là khác.

## Lỗi hay gặp: bọc hàm quanh cột đã có index

Đăng nhập phải không phân biệt hoa thường, nên có người sửa query thành `lower(email) = ?`. Index vẫn còn đó, nhưng database không dùng được nữa:

```mermaid
flowchart LR
  Q1["WHERE email = ?"] -- "khớp giá trị đã lưu → SEARCH" --> I["idx_email lưu<br/>'User99998@Shop.test'<br/>'user99999@shop.test'"]
  Q2["WHERE lower(email) = ?"] -- "index không có giá trị lower() → SCAN 100.000 dòng" --> T[(customers)]
```

```python
# Login must ignore case, so someone "cleans up" the WHERE clause
LOWER = "SELECT * FROM customers WHERE lower(email) = ?"
plan(LOWER)
timed(LOWER, "user99998@shop.test")
```

**Output:**

```text
plan: SCAN customers
7.414 ms per lookup -> (99998, 'User99998@Shop.test', 'Hue')
```

**Để ý:** plan quay về `SCAN`, còn chậm hơn cả lúc chưa có index (7,4 ms so với 2,9 ms). Lý do: giờ `lower()` phải chạy trên từng dòng.

**Cách sửa:** tạo index trên đúng biểu thức mà query dùng.

```python
# Fix: index the expression the query actually uses
db.execute("CREATE INDEX idx_email_lower ON customers(lower(email))")
plan(LOWER)
timed(LOWER, "user99998@shop.test")
```

```text
plan: SEARCH customers USING INDEX idx_email_lower (<expr>=?)
0.002 ms per lookup -> (99998, 'User99998@Shop.test', 'Hue')
```

Cách khác là chuyển email về chữ thường ngay lúc lưu, rồi giữ nguyên query `email = ?`.

## Tóm tắt

- Query chậm thì chạy `EXPLAIN QUERY PLAN` trước. Thủ phạm thường gặp là `SCAN` trên bảng lớn.
- Index trên cột dùng để lọc biến `SCAN` thành `SEARCH`: đọc vài page thay vì đọc mọi dòng.
- Bọc hàm quanh cột thì index thường không thấy cột đó nữa. Hãy index biểu thức, hoặc làm sạch dữ liệu lúc lưu.

**Thử ngay:** đoán plan của `SELECT * FROM customers WHERE city = ?`. Sau đó thêm `plan(...)` cho query này để kiểm tra.

## Tự kiểm tra

1. Bạn tra một email không tồn tại. Khi chưa có index, database phải đọc bao nhiêu dòng?
2. Query dùng `WHERE trim(email) = ?`. `idx_email` có giúp được không?

<details><summary>Xem đáp án</summary>

1. Cả 100.000 dòng. Scan không dừng sớm được, vì dòng khớp có thể nằm ở cuối bảng. Có index thì tra trượt cũng nhanh như tra trúng.
2. Không. Plan in ra `SCAN customers`, cùng lý do với `lower()`. Hãy trim email trước khi lưu, hoặc tạo index trên `trim(email)`.

</details>

**Đọc thêm:** các bài sau sẽ nói về index nhiều cột (thứ tự cột quan trọng ra sao) và cái giá mỗi index bắt mọi lệnh insert phải trả. Transaction, isolation level và connection pool cũng có bài riêng.

*Tiếp theo — Phần 8: Concurrency: bán 5 món, bộ đếm chỉ ghi 1.*
