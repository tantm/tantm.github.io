---
title: 'Bronze, silver, gold: dựng warehouse ba lớp bằng SQLite'
description: 'Nạp đơn hàng thô vào từng partition theo ngày, dedupe thành bảng sạch, tổng hợp doanh thu theo ngày, rồi xoá hai lớp sạch và dựng lại từ dữ liệu thô. Chỉ dùng Python stdlib, có output thật ở từng bước.'
date: 2026-07-31
category: Data
tags: [de-roadmap, warehouse, lakehouse, dbt]
lang: vi
translationKey: de-roadmap-05
series: de-roadmap
cover: images/s02-p05-hero.png
part: 5
runnable: true
---

Phần lớn warehouse chia dữ liệu thành ba lớp: thô, sạch và số liệu cho business. Bài này dựng đủ ba lớp trong SQLite với một bảng orders nhỏ. Sau đó ta cố tình xoá hai lớp rồi lấy lại. Yêu cầu: biết Python và SQL cơ bản. Đã đọc star schema ở Phần 4 thì tốt, chưa đọc cũng không sao.

## Bạn sẽ dựng được gì

Đầu vào là 5 dòng thô, trong đó có 2 dòng trùng đơn hàng. Đầu ra là một bảng doanh thu sạch:

```mermaid
flowchart LR
  B["bronze_orders<br/>5 dòng, toàn text<br/>1001 bị gửi 2 lần<br/>1002 pending → shipped"]
  S["silver_orders<br/>3 dòng, đúng kiểu<br/>1001 · 1002 · 1003"]
  G["gold_daily_revenue<br/>03-01: 2 đơn, 200.0<br/>03-02: 1 đơn, 45.5"]
  B -- "cast + giữ bản mới nhất mỗi order_id" --> S
  S -- "status = 'shipped', gom theo ngày" --> G
```

Cuối bài, sau khi dựng lại silver và gold từ bronze, script in ra:

```text
bronze_orders        5 rows
silver_orders        3 rows
gold_daily_revenue   2 rows
   ('2026-03-01', 2, 200.0)
   ('2026-03-02', 1, 45.5)
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Bronze** | Dữ liệu y như lúc nhận, kèm ghi chú nhận lúc nào. Không sửa, không dựng lại. |
| **Silver** | Đã ép kiểu và bỏ trùng: một dòng là một đơn hàng. Dựng lại từ bronze lúc nào cũng được. |
| **Gold** | Số liệu business như doanh thu theo ngày. Dựng lại từ silver lúc nào cũng được. |
| **Partition** | Một lát của bảng, thuộc về một giá trị, ở đây là ngày load. Chạy lại chỉ thay đúng lát của mình. |

## 1. Bronze: mỗi đêm nạp vào partition riêng

**Input.** App bán hàng gửi sang hai batch, mỗi đêm một batch. Đêm 2 gửi lại đơn 1001 và báo đơn 1002 đã giao. Sau đó scheduler retry đêm 2 thêm một lần.

```mermaid
flowchart LR
  N1["batch đêm 1<br/>1001 shipped<br/>1002 pending"] -- "2 dòng" --> P1["partition 2026-03-01<br/>2 dòng"]
  N2["batch đêm 2<br/>1001 shipped (gửi lại)<br/>1002 shipped<br/>1003 shipped"] -- "3 dòng" --> P2["partition 2026-03-02<br/>3 dòng"]
  R["retry đêm 2"] -- "DELETE lát cũ, insert 3 dòng" --> P2
```

**Code.** Lưu thành file `medallion.py`. Cột nào cũng là `TEXT`, vì bronze giữ đúng những gì nguồn gửi sang.

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.execute("""CREATE TABLE bronze_orders (
  order_id TEXT, customer TEXT, amount TEXT, order_date TEXT, status TEXT,
  _load_date TEXT)""")   # the partition column: which night loaded the row

def land(load_date, rows):
    db.execute("DELETE FROM bronze_orders WHERE _load_date = ?", (load_date,))
    db.executemany("INSERT INTO bronze_orders VALUES (?, ?, ?, ?, ?, ?)",
                   [r + (load_date,) for r in rows])
    print(f"landed {len(rows)} row(s) into partition {load_date}")

def show(sql):
    for row in db.execute(sql):
        print("  ", row)

night1 = [("1001", "C1", "120.00", "2026-03-01", "shipped"),
          ("1002", "C2", "80.00",  "2026-03-01", "pending")]
night2 = [("1001", "C1", "120.00", "2026-03-01", "shipped"),   # re-sent by the source
          ("1002", "C2", "80.00",  "2026-03-01", "shipped"),   # status changed
          ("1003", "C1", "45.50",  "2026-03-02", "shipped")]

land("2026-03-01", night1)
land("2026-03-02", night2)
land("2026-03-02", night2)   # the scheduler retried night 2
show("SELECT _load_date, count(*) FROM bronze_orders GROUP BY _load_date")
```

**Output:**

```text
landed 2 row(s) into partition 2026-03-01
landed 3 row(s) into partition 2026-03-02
landed 3 row(s) into partition 2026-03-02
   ('2026-03-01', 2)
   ('2026-03-02', 3)
```

**Để ý:** sau lần retry, partition `2026-03-02` vẫn có 3 dòng. Bỏ dòng `DELETE` đi thì nó thành 6. SQLite không có partition thật nên ta dùng một cột thay thế. Trong warehouse, mỗi lát được lưu thành một folder hoặc một nhóm file riêng.

## 2. Silver: mỗi đơn một dòng, đúng kiểu dữ liệu

**Input.** 5 dòng bronze từ bước 1.

**Code.** Thêm vào `medallion.py`. `ROW_NUMBER()` đánh số các bản của từng đơn, bản load mới nhất là số 1, và ta chỉ giữ số 1.

```python
def build_silver():
    db.executescript("""
    DROP TABLE IF EXISTS silver_orders;
    CREATE TABLE silver_orders AS
    SELECT order_id, customer,
           CAST(round(CAST(amount AS REAL) * 100) AS INTEGER) AS amount_cents,
           order_date, status
    FROM (SELECT *, ROW_NUMBER() OVER (
            PARTITION BY order_id ORDER BY _load_date DESC) AS rn
          FROM bronze_orders)
    WHERE rn = 1;""")

build_silver()
show("SELECT * FROM silver_orders ORDER BY order_id")
```

**Output:**

```text
   ('1001', 'C1', 12000, '2026-03-01', 'shipped')
   ('1002', 'C2', 8000, '2026-03-01', 'shipped')
   ('1003', 'C1', 4550, '2026-03-02', 'shipped')
```

**Để ý:** đơn 1002 là `shipped` vì bản load sau được giữ. Số tiền đổi sang cent kiểu integer (`12000`), nên cộng bao nhiêu dòng cũng không dính sai số float.

## 3. Gold: định nghĩa doanh thu ở đúng một chỗ

**Input.** 3 dòng silver từ bước 2.

**Code.** Thêm:

```python
def build_gold():
    db.executescript("""
    DROP TABLE IF EXISTS gold_daily_revenue;
    CREATE TABLE gold_daily_revenue AS
    SELECT order_date, count(*) AS orders, sum(amount_cents) / 100.0 AS revenue
    FROM silver_orders
    WHERE status = 'shipped'          -- the one place "revenue" is defined
    GROUP BY order_date;""")

build_gold()
show("SELECT * FROM gold_daily_revenue ORDER BY order_date")
```

**Output:**

```text
   ('2026-03-01', 2, 200.0)
   ('2026-03-02', 1, 45.5)
```

**Để ý:** dòng `WHERE status = 'shipped'` chính là toàn bộ quy tắc business của "doanh thu". Mọi dashboard đều đọc bảng này nên ra cùng một con số.

## 4. Xoá silver và gold, rồi dựng lại

**Input.** Một lần deploy lỗi làm mất cả hai bảng dẫn xuất. Bronze vẫn còn nguyên.

![Lớp là hợp đồng: bronze là bằng chứng và không bao giờ rebuild; silver và gold dẫn xuất, nên chạy lại là dựng lại được.](images/s02-p05-concept1.png)

**Code.** Thêm:

```python
# A bad deploy drops silver and gold. Rebuild both from bronze.
db.executescript("DROP TABLE silver_orders; DROP TABLE gold_daily_revenue;")
build_silver()
build_gold()
for t in ("bronze_orders", "silver_orders", "gold_daily_revenue"):
    print(f"{t:20} {db.execute(f'SELECT count(*) FROM {t}').fetchone()[0]} rows")
show("SELECT * FROM gold_daily_revenue ORDER BY order_date")
```

**Output:**

```text
bronze_orders        5 rows
silver_orders        3 rows
gold_daily_revenue   2 rows
   ('2026-03-01', 2, 200.0)
   ('2026-03-02', 1, 45.5)
```

**Để ý:** số liệu y hệt bước 3. Chỉ cần giữ bronze cho an toàn. Các lớp phía trên đều tính ra từ bronze, nên bug ở silver chỉ tốn một lần chạy lại và không mất dòng nào.

## Lỗi hay gặp: dashboard đọc thẳng bronze

Có người cần biểu đồ doanh thu gấp nên query luôn bảng thô:

```python
show("""SELECT order_date, count(*), sum(CAST(amount AS REAL))
        FROM bronze_orders WHERE status = 'shipped' GROUP BY order_date""")
```

**Output:**

```text
   ('2026-03-01', 3, 320.0)
   ('2026-03-02', 1, 45.5)
```

Ngày 1/3 ra 320.0 thay vì 200.0, vì đơn 1001 bị cộng hai lần. **Cách sửa:** dashboard chỉ đọc gold. Bronze dành cho pipeline và debug.

## Tóm tắt

- Bronze giữ dữ liệu nhận được dưới dạng text, mỗi ngày load một partition. Chạy lại chỉ thay đúng lát của nó.
- Silver ép kiểu và giữ bản mới nhất của mỗi key. Gold giữ mỗi quy tắc business ở một chỗ.
- Silver và gold luôn dựng lại được từ bronze, nên bronze là lớp duy nhất phải bảo vệ.

**Thử ngay:** đổi `ORDER BY _load_date DESC` thành `ASC` trong `build_silver()`. Đoán trước trạng thái của đơn 1002 và doanh thu ngày 1/3, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Một đồng nghiệp sửa mã khách hàng bị gõ sai ngay lúc nạp vào bronze. Vì sao làm vậy là không ổn?
2. Đêm 2 được retry khi `DELETE` đã chạy nhưng `INSERT` chưa xong. Sau đó bronze chứa gì?

<details><summary>Xem đáp án</summary>

1. Bronze là bằng chứng. Khi số ở gold trông sai, bronze cho biết nguồn gửi sai hay code của mình sai. Việc sửa thuộc về silver, nơi làm sạch là nhiệm vụ chính.
2. Đúng 3 dòng của đêm 2. Lần retry xoá hết những gì đang nằm trong lát `2026-03-02`, dù đang ghi dở, rồi insert lại cả batch.

</details>

**Đọc thêm:** cách đặt tên model (`stg_`, `int_`, `fct_`) và quality gate chặn pipeline sẽ có bài riêng ở phần sau. Incremental model kèm lookback cho dữ liệu đến muộn cũng vậy.

*Tiếp theo — Phần 6: ETL vs ELT: mỗi đêm chỉ chép phần đã thay đổi.*
