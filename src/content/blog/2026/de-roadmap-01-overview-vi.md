---
title: 'Lộ trình Data Engineer: pipeline đầu tiên, từ file CSV lộn xộn đến một câu trả lời'
description: 'Bài mở đầu series: nạp file CSV 6 dòng lộn xộn vào SQLite, làm sạch, rồi trả lời "doanh thu theo nước" với khoảng 35 dòng Python. Sau đó xem từng bước được học tiếp ở phần nào.'
date: 2026-07-27
category: Data
tags: [de-roadmap, data-engineer, career]
lang: vi
translationKey: de-roadmap-01
series: de-roadmap
part: 1
cover: images/de-roadmap.png
---

Việc của Data Engineer là biến file lộn xộn thành bảng mà người khác tin được. Bài đầu tiên này dựng một pipeline nhỏ nhất nhưng có thật: CSV thô vào, ra bảng sạch và một câu trả lời. Cuối bài là bản đồ các phần còn lại. Yêu cầu: Python 3 và SQL cơ bản.

## Bạn sẽ dựng được gì

Một cửa hàng xuất ra 6 dòng đơn hàng. Có một dòng bị trùng, một dòng thiếu số tiền, một dòng gõ nước thành `vn `. Pipeline của bạn vẫn in ra đúng doanh thu theo nước:

```text
revenue by country:
   ('SG', 2, 65.0)
   ('VN', 2, 80.0)
```

Pipeline nào trong series này cũng đi qua ba chặng như nhau:

```mermaid
flowchart LR
  A["orders.csv<br/>6 dòng, toàn text<br/>1002 bị trùng, 1004 thiếu tiền"] -- "csv.DictReader<br/>→ giữ nguyên 6 dòng" --> B["raw_orders<br/>6 dòng"]
  B -- "DISTINCT, TRIM, CAST<br/>bỏ dòng thiếu tiền" --> C["clean_orders<br/>4 dòng"]
  C -- "GROUP BY country" --> D["câu trả lời<br/>SG 65.0, VN 80.0"]
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Pipeline** | Đoạn code đưa dữ liệu từ nguồn tới nơi người ta dùng, lần chạy nào cũng làm y như nhau. |
| **Raw layer** | Bản chép nguyên xi từ nguồn, giữ lại để sau này dựng lại mọi thứ. |
| **Clean layer** | Mỗi đơn hàng thật chỉ có một dòng, đúng kiểu dữ liệu, đúng chính tả. |
| **Re-runnable** | Chạy pipeline hai lần cho kết quả y như chạy một lần. |

## 1. Đưa file thô vào, không sửa gì

**Input.** Lưu nội dung sau thành `orders.csv`. Đơn 1002 bị xuất hai lần. Đơn 1004 không có số tiền.

```text
order_id,country,amount,ordered_at
1001,VN,50.00,2026-03-01
1002,vn ,30.00,2026-03-01
1002,vn ,30.00,2026-03-01
1003,SG,25.00,2026-03-02
1004,VN,,2026-03-02
1005,SG,40.00,2026-03-02
```

**Code.** Lưu thành `pipeline.py`. Script chép mọi dòng vào SQLite dưới dạng text, không sửa gì cả.

```python
import csv, sqlite3

db = sqlite3.connect("shop.db")
db.executescript("""
DROP TABLE IF EXISTS raw_orders;
CREATE TABLE raw_orders (order_id TEXT, country TEXT, amount TEXT, ordered_at TEXT);
""")

with open("orders.csv", newline="") as f:
    rows = [tuple(r.values()) for r in csv.DictReader(f)]
db.executemany("INSERT INTO raw_orders VALUES (?, ?, ?, ?)", rows)
db.commit()

def show(sql):
    for row in db.execute(sql):
        print("  ", row)

print("raw_orders:", len(rows), "rows")
show("SELECT * FROM raw_orders")
```

**Output:**

```text
raw_orders: 6 rows
   ('1001', 'VN', '50.00', '2026-03-01')
   ('1002', 'vn ', '30.00', '2026-03-01')
   ('1002', 'vn ', '30.00', '2026-03-01')
   ('1003', 'SG', '25.00', '2026-03-02')
   ('1004', 'VN', '', '2026-03-02')
   ('1005', 'SG', '40.00', '2026-03-02')
```

**Để ý:** dòng trùng và dấu cách thừa trong `'vn '` vẫn còn nguyên. Raw layer giữ lại bằng chứng. Phần 5 sẽ nâng nó thành lớp bronze đúng nghĩa.

## 2. Dựng bảng sạch

**Code.** Thêm đoạn này vào cuối `pipeline.py`:

```python
db.executescript("""
DROP TABLE IF EXISTS clean_orders;
CREATE TABLE clean_orders AS
SELECT DISTINCT
  CAST(order_id AS INTEGER)     AS order_id,
  UPPER(TRIM(country))          AS country,
  CAST(amount AS REAL)          AS amount,
  ordered_at
FROM raw_orders
WHERE amount <> '';
""")
print("clean_orders:", db.execute("SELECT count(*) FROM clean_orders").fetchone()[0], "rows")
show("SELECT * FROM clean_orders ORDER BY order_id")
```

**Output:**

```text
clean_orders: 4 rows
   (1001, 'VN', 50.0, '2026-03-01')
   (1002, 'VN', 30.0, '2026-03-01')
   (1003, 'SG', 25.0, '2026-03-02')
   (1005, 'SG', 40.0, '2026-03-02')
```

**Để ý:** 6 dòng còn 4. `DISTINCT` bỏ bản trùng của 1002, còn `WHERE` loại đơn 1004. Làm thật thì nên ghi log dòng bị loại, đừng để nó biến mất. Phần 12 bàn kỹ chuyện này.

## 3. Trả lời câu hỏi, rồi chạy lại lần nữa

**Code.** Thêm ba dòng cuối:

```python
print("revenue by country:")
show("""SELECT country, count(*) AS orders, sum(amount) AS revenue
        FROM clean_orders GROUP BY country ORDER BY country""")
```

**Output** của lần chạy `python3 pipeline.py` thứ hai, đã cắt các dòng dữ liệu mẫu:

```text
raw_orders: 6 rows
clean_orders: 4 rows
revenue by country:
   ('SG', 2, 65.0)
   ('VN', 2, 80.0)
```

**Để ý:** chạy lần hai vẫn là 6 dòng raw chứ không phải 12. Bảng nào cũng bị xoá rồi dựng lại, nên retry không nhân đôi được gì. Phần 3 và Phần 6 giữ được tính chất này cho job chạy mỗi đêm.

## Lỗi hay gặp: lấy số thẳng từ bảng raw

Cách nhanh là bỏ qua bảng sạch:

```python
for row in db.execute("""SELECT country, count(*), sum(amount)
        FROM raw_orders GROUP BY country ORDER BY country"""):
    print("  ", row)
```

**Output:**

```text
   ('SG', 2, 65.0)
   ('VN', 2, 50.0)
   ('vn ', 2, 60.0)
```

Việt Nam bị tách làm hai nhóm, đơn 1002 bị tính hai lần, đơn 1004 trống tiền cũng được đếm. **Cách sửa:** báo cáo chỉ đọc từ bảng sạch.

## Bản đồ: mỗi bước học tiếp ở phần nào

Các phần sau lấy đúng script 35 dòng này và nâng từng chặng một.

```mermaid
flowchart LR
  A["Giai đoạn A, Phần 2–4<br/>truy vấn 6 dòng cho chuẩn<br/>khách mua nhiều nhất mỗi nước"] --> B["Giai đoạn B, Phần 5–8<br/>cùng job đó chạy mỗi đêm<br/>chỉ chép dòng đã đổi"]
  B --> C["Giai đoạn C, Phần 9–12<br/>hàng triệu dòng, event mỗi giây<br/>test bắt được đơn 1004"]
  C --> D["Giai đoạn D, Phần 13–14<br/>ai chịu trách nhiệm clean_orders<br/>tốn bao nhiêu tiền"]
```

| Phần | Tiêu đề | Học xong bạn làm được |
|---|---|---|
| 2 | SQL cho Data Engineer: tìm khách mua nhiều nhất ở mỗi nước | xếp hạng trong từng nhóm bằng JOIN, CTE và window function |
| 3 | Python cho Data Engineer: job hằng ngày chạy lại bao nhiêu lần cũng được | chạy job theo ngày, chạy bao nhiêu lần file vẫn y nguyên |
| 4 | Data modeling: biến sáu bảng của app thành một star schema | rút câu truy vấn doanh thu từ 5 join xuống 2 |
| 5 | Bronze, silver, gold: dựng warehouse ba lớp bằng SQLite | xoá các lớp sạch rồi dựng lại từ raw |
| 6 | ETL vs ELT: mỗi đêm chỉ chép phần đã thay đổi | chỉ nạp dòng mới và dòng bị sửa, chạy lại vẫn an toàn |
| 7 | Apache Spark: khi pandas không còn đủ | xử lý dữ liệu quá lớn cho một máy |
| 8 | Orchestration với Airflow: viết DAG tử tế | lên lịch và retry job mà không cần bạn thức canh |
| 9 | Data Lake & Lakehouse: Parquet, Iceberg, Delta | lưu bảng dưới dạng file mà vẫn có đảm bảo như warehouse |
| 10 | Nền tảng streaming với Kafka | chuyển event ngay khi nó xảy ra |
| 11 | Stream processing: Flink và bạn bè | tính toán theo window trên event đang chạy |
| 12 | Data quality & testing: tin được pipeline của mình | chặn dòng xấu trước khi tới báo cáo |
| 13 | Governance, catalog & hạ tầng cho data team | biết ai được đọc bảng nào, bảng đó từ đâu ra |
| 14 | Tư duy như một Senior Data Engineer | cân trade-off giữa chi phí, rủi ro và thời gian của team |

## Tóm tắt

- Pipeline có ba chặng: đưa dữ liệu thô vào, làm sạch, trả lời.
- Giữ nguyên bản raw. Báo cáo chỉ đọc bảng sạch.
- Xoá rồi dựng lại giúp pipeline nhỏ này chạy lại bao nhiêu lần cũng an toàn.

**Thử ngay:** thêm dòng `1006,sg,15.00,2026-03-02` vào file CSV. Đoán trước kết quả của SG rồi mới chạy.

## Tự kiểm tra

1. Vì sao bước 1 lưu `amount` kiểu `TEXT` chứ không phải `REAL`?
2. Tuần sau nguồn gửi lại đơn 1002 với số tiền `35.00`. `DISTINCT` xử lý dòng này thế nào?

<details><summary>Xem đáp án</summary>

1. Để raw layer là bản chép nguyên xi. Ô trống hay giá trị kiểu `'30 USD'` cứ vào như vậy, bước làm sạch mới quyết định xử lý ra sao.
2. Giữ cả hai dòng, vì `amount` khác nhau. Đơn 1002 khi đó bị tính hai lần. Phần 5 dạy cách chỉ giữ dòng mới nhất cho mỗi `order_id`.

</details>

**Đọc thêm:** Data Engineer khác Data Analyst và Data Scientist ở đâu, kèm bảng kỹ năng theo từng cấp, sẽ có bài riêng về nghề ở phần sau của series.

*Tiếp theo — Phần 2: SQL cho Data Engineer: tìm khách mua nhiều nhất ở mỗi nước.*
