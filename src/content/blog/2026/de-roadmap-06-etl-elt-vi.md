---
title: 'ETL vs ELT: mỗi đêm chỉ chép phần đã thay đổi'
description: 'Dựng một job batch chạy hằng đêm, chỉ chép dòng mới và dòng bị sửa, lỡ chạy lại cũng không nhân đôi dữ liệu, không âm thầm mất dòng nào. 40 dòng Python, có output thật ở từng bước.'
date: 2026-08-01
category: Data
tags: [de-roadmap, etl, pipeline, data-engineer]
lang: vi
translationKey: de-roadmap-06
series: de-roadmap
part: 6
runnable: true
---

Mỗi đêm, một pipeline chép đơn hàng hôm qua từ database của app sang warehouse. Bài này dựng một pipeline **chỉ chép những dòng đã thay đổi**. Lỡ chạy hai lần cũng không sao. Yêu cầu: biết Python và SQL cơ bản.

## Bạn sẽ dựng được gì

Output của script ở cuối bài: Đêm 1 chép toàn bộ. Đêm 2 chỉ chép 2 dòng có thay đổi. Lần chạy lại do lỡ tay không làm dữ liệu bị nhân đôi.

```text
window (1970-01-01 00:00 → 2026-03-01 23:59]: loaded 3 row(s)
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
rows in target: 4
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **ETL** | Extract, Transform, Load: làm sạch dữ liệu *trước khi* đưa vào warehouse. |
| **ELT** | Extract, Load, Transform: chép dữ liệu thô vào trước, làm sạch *bên trong* warehouse bằng SQL. |
| **Incremental extract** | Mỗi lần chỉ chép các dòng đã đổi kể từ lần chạy trước. |
| **Watermark** | Một mốc thời gian được lưu lại: "tôi đã chép xong tới đây". |
| **Idempotent load** | Nạp cùng một nhóm dòng hai lần thì bảng vẫn y như nạp một lần. |

## 1. ETL hay ELT: mặc định chọn ELT

Hai cách chỉ khác nhau ở **chỗ làm sạch dữ liệu**.

```mermaid
flowchart LR
  A[(DB của app)] -- "thô: id=1, amount='10.00 USD'" --> B[Warehouse<br/>bảng raw]
  B -- "SQL: amount = 10.0" --> C[Warehouse<br/>bảng clean]
```

Hiện nay ELT là lựa chọn mặc định. Compute của warehouse rẻ, và bản thô giữ lại cho phép làm sạch lại khi phát hiện bug.

Chỉ dùng ETL khi dữ liệu **không được phép nằm ở dạng thô**. Ví dụ: số CCCD phải được che trước khi rời hệ thống nguồn, vì luật bắt buộc như vậy.

## 2. Đêm 1: chép các dòng nằm trong một khung thời gian

**Input.** Bảng source có 3 đơn hàng:

| id | amount | updated_at |
|---|---|---|
| 1 | 10.0 | 2026-03-01 09:00 |
| 2 | 20.0 | 2026-03-01 10:00 |
| 3 | 30.0 | 2026-03-01 11:00 |

**Code.** Lưu thành file `pipeline.py`. Hàm `run()` chép những dòng có `updated_at` nằm trong khung `(watermark, now]`.

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE source (id INTEGER PRIMARY KEY, amount REAL, updated_at TEXT);
CREATE TABLE target (id INTEGER PRIMARY KEY, amount REAL, updated_at TEXT);
INSERT INTO source VALUES
  (1, 10.0, '2026-03-01 09:00'),
  (2, 20.0, '2026-03-01 10:00'),
  (3, 30.0, '2026-03-01 11:00');
""")

def show(table):
    for row in db.execute(f"SELECT * FROM {table} ORDER BY id"):
        print("  ", row)

def run(watermark, now):
    rows = db.execute(
        "SELECT id, amount, updated_at FROM source "
        "WHERE updated_at > ? AND updated_at <= ?", (watermark, now)
    ).fetchall()
    db.executemany("INSERT OR REPLACE INTO target VALUES (?, ?, ?)", rows)
    print(f"window ({watermark} → {now}]: loaded {len(rows)} row(s)")
    return now   # the new watermark, saved only after the load succeeded

# Night 1: nothing loaded yet
wm = run("1970-01-01 00:00", "2026-03-01 23:59")
show("target")
```

**Output:**

```text
window (1970-01-01 00:00 → 2026-03-01 23:59]: loaded 3 row(s)
   (1, 10.0, '2026-03-01 09:00')
   (2, 20.0, '2026-03-01 10:00')
   (3, 30.0, '2026-03-01 11:00')
```

**Để ý:** `run()` trả về `now`. Giá trị đó sẽ là watermark của lần chạy kế tiếp.

## 3. Đêm 2: chỉ phần thay đổi được chép sang

**Input.** Trong ngày 2, đơn số 1 bị sửa và có thêm đơn mới số 4:

```mermaid
flowchart LR
  S["Source sau ngày 2<br/>id=1 amount 99 (sửa 03-02)<br/>id=2 giữ nguyên<br/>id=3 giữ nguyên<br/>id=4 amount 40 (mới 03-02)"]
  S -- "updated_at > 03-01 23:59<br/>→ chỉ id=1, id=4" --> T[(Target)]
```

**Code.** Thêm các dòng sau vào cuối `pipeline.py`:

```python
# During day 2: row 1 is edited, row 4 is created
db.execute("UPDATE source SET amount = 99.0, updated_at = '2026-03-02 08:00' WHERE id = 1")
db.execute("INSERT INTO source VALUES (4, 40.0, '2026-03-02 09:00')")

# Night 2: only the changes travel
wm = run(wm, "2026-03-02 23:59")
show("target")
```

**Output:**

```text
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
   (1, 99.0, '2026-03-02 08:00')
   (2, 20.0, '2026-03-01 10:00')
   (3, 30.0, '2026-03-01 11:00')
   (4, 40.0, '2026-03-02 09:00')
```

**Để ý:** chỉ 2 dòng được chép sang chứ không phải 4. Dòng 1 giờ là `99.0` vì ta lọc theo `updated_at`. Nếu lọc theo cột `created_at` thì lần sửa này sẽ không bao giờ tới warehouse.

## 4. Lỡ chạy lại: dữ liệu không bị nhân đôi

Scheduler sẽ tự retry, người cũng có lúc bấm "run" hai lần. Bước load phải chịu được chuyện đó.

**Code.** Thêm:

```python
# Re-run night 2 by accident: nothing changes
run("2026-03-01 23:59", "2026-03-02 23:59")
print("rows in target:", db.execute("SELECT count(*) FROM target").fetchone()[0])
```

**Output:**

```text
window (2026-03-01 23:59 → 2026-03-02 23:59]: loaded 2 row(s)
rows in target: 4
```

**Để ý:** 2 dòng cũ được nạp lại, nhưng bảng vẫn chỉ có 4 dòng. `INSERT OR REPLACE` ghi đè theo primary key. Nếu dùng `INSERT` thường thì lệnh sẽ báo lỗi, còn với bảng không có key thì mỗi đơn hàng sẽ xuất hiện hai lần.

## Lỗi hay gặp: lưu watermark quá sớm

Nếu lưu watermark **trước khi** load, chỉ cần job crash là mất dữ liệu mà không có lỗi nào báo ra.

<!-- norun -->
```python
def run_wrong(now):
    rows = db.execute("SELECT * FROM source WHERE updated_at > ? AND updated_at <= ?",
                      (saved["wm"], now)).fetchall()
    saved["wm"] = now                      # BUG: saved before the load
    raise ConnectionError("warehouse timeout")
    db.executemany("INSERT OR REPLACE INTO target VALUES (?, ?, ?)", rows)
```

**Output** (đơn số 5 được tạo ngày 03-03):

```text
night 3 failed: warehouse timeout
saved watermark: 2026-03-03 23:59
night 4 will look for rows after it: 0 found → row 5 is never loaded
```

**Cách sửa:** để việc lưu watermark là bước cuối cùng, giống `run()`: load xong rồi mới trả về `now`.

## Tóm tắt

- Mặc định dùng ELT. Chỉ dùng ETL khi dữ liệu thô không được phép đưa vào warehouse.
- Incremental extract là lọc theo `updated_at` trong khung `(watermark, now]`.
- Upsert theo key để chạy lại vẫn an toàn. Chỉ lưu watermark sau khi load thành công.

**Thử ngay:** trước khi chạy, hãy đoán output nếu đổi `INSERT OR REPLACE` thành `INSERT` trong `run()`. Sau đó chạy để kiểm tra.

## Tự kiểm tra

1. Đơn số 2 bị sửa, nhưng app quên cập nhật `updated_at`. Đêm 3 sẽ chép gì?
2. Job bị crash ngày 03-03, watermark được lưu đúng cách. Cần chạy gì để khôi phục?

<details><summary>Xem đáp án</summary>

1. Không chép gì cho đơn số 2. `updated_at` của nó vẫn là `03-01`, nằm ngoài khung, nên warehouse giữ số tiền cũ. Cách xử lý: sửa app, hoặc thêm một job so sánh toàn bộ source với target mỗi tuần.
2. Chỉ cần chạy lại job với đúng khung đó. Watermark vẫn là `03-02 23:59`, và nhờ upsert nên nạp lại không gây hại gì.

</details>

**Đọc thêm:** backfill dữ liệu nhiều tháng sẽ có bài riêng ở phần sau của series. Cách phân loại lỗi nào tự retry, lỗi nào cần người xử lý cũng vậy.

*Bài tiếp theo — Phần 7: Apache Spark: khi pandas không còn đủ.*
