---
title: 'Python cho Data Engineer: job hằng ngày chạy lại bao nhiêu lần cũng được'
description: 'Biến một script dùng một lần, cứ chạy là nhân đôi output, thành job CLI nhận --run-date, mỗi lần chỉ ghi một partition và chạy lại bao nhiêu lần file vẫn y như cũ. Chỉ dùng Python stdlib, có output thật ở từng bước.'
date: 2026-07-29
category: Data
tags: [de-roadmap, python, data-engineer]
lang: vi
translationKey: de-roadmap-03
series: de-roadmap
part: 3
---

Script pipeline nào rồi cũng bị chạy lại: scheduler retry, backfill, hoặc ai đó bấm hai lần. Bài này biến một script mong manh thành job nhận `--run-date` và chỉ ghi đúng một partition. Chạy bao nhiêu lần, file vẫn như nhau. Yêu cầu: biết Python cơ bản và dùng được terminal.

## Bạn sẽ dựng được gì

Cuối bài là một lần backfill hai ngày, sửa số tiền sai của một đơn trong source, rồi backfill lại. Số file và số dòng giữ nguyên. Chỉ có giá trị bị sửa là thay đổi.

```text
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
run_date=2026-03-02: wrote 2 rows to out/order_date=2026-03-02/part.csv
 4 out/order_date=2026-03-01/part.csv
 3 out/order_date=2026-03-02/part.csv
 7 total
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Run date** | Ngày dữ liệu mà một lần chạy chịu trách nhiệm. Đây là tham số, không phải đồng hồ hôm nay. |
| **Partition** | Mỗi run date một thư mục, ví dụ `out/order_date=2026-03-01/`. |
| **Idempotent job** | Chạy hai lần với cùng input thì output y như chạy một lần. |
| **Atomic write** | Ghi ra file tạm rồi đổi tên một phát. Người đọc không bao giờ thấy file dở dang. |
| **Backfill** | Chạy lại job cho các ngày trong quá khứ, thường bằng một vòng lặp. |

## 1. Bản mong manh: chạy lần nào file phình lần đó

**Input.** File `orders.csv` có năm đơn hàng trong hai ngày:

| order_id | order_date | amount |
|---|---|---|
| 1 | 2026-03-01 | 10.0 |
| 2 | 2026-03-01 | 20.0 |
| 3 | 2026-03-01 | 30.0 |
| 4 | 2026-03-02 | 40.0 |
| 5 | 2026-03-02 | 15.0 |

**Code.** Script đầu tay thường trông như thế này. Lưu thành `job_v0.py`:

```python
import csv, os
from datetime import date

today = date.today().isoformat()          # the run date is "discovered"
os.makedirs("out", exist_ok=True)
with open("orders.csv", newline="") as src, open("out/sales.csv", "a", newline="") as dst:
    rows = list(csv.DictReader(src))
    w = csv.writer(dst)
    for r in rows:
        w.writerow([today, r["order_id"], r["amount"]])
print(f"{today}: appended {len(rows)} rows")
```

Chạy hai lần liền, giống như scheduler retry:

```bash
python3 job_v0.py; python3 job_v0.py; wc -l out/sales.csv
```

**Output:**

```text
2026-12-26: appended 5 rows
2026-12-26: appended 5 rows
10 out/sales.csv
```

**Để ý:** 5 đơn hàng thành 10 dòng. Script còn đóng dấu ngày `2026-12-26`, tức ngày chạy. Muốn làm lại ngày 1/3 cũng không được.

## 2. Mỗi lần chạy sở hữu một partition

Hai thay đổi giải quyết cả hai vấn đề. Ngày lấy từ dòng lệnh. Job **ghi đè** partition của chính job thay vì nối thêm vào cuối.

```mermaid
flowchart LR
  A["orders.csv<br/>5 dòng"] -- "--run-date 2026-03-01<br/>3 dòng" --> B["out/order_date=2026-03-01/<br/>part.csv"]
  A -- "--run-date 2026-03-02<br/>2 dòng" --> C["out/order_date=2026-03-02/<br/>part.csv"]
```

**Code.** Lưu thành `job.py`:

```python
import argparse, csv, os, sys
from datetime import date

def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--run-date", required=True, type=date.fromisoformat)
    day = p.parse_args().run_date.isoformat()

    with open("orders.csv", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r["order_date"] == day]

    part = f"out/order_date={day}"            # the slice this run owns
    os.makedirs(part, exist_ok=True)
    tmp = f"{part}/part.csv.tmp"
    with open(tmp, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["order_id", "amount"])
        w.writeheader()
        for r in rows:
            w.writerow({"order_id": r["order_id"], "amount": r["amount"]})
    os.replace(tmp, f"{part}/part.csv")       # swap in one step
    print(f"run_date={day}: wrote {len(rows)} rows to {part}/part.csv")
    return 0

if __name__ == "__main__":
    sys.exit(main())
```

Chạy cùng một ngày hai lần, rồi xem trên đĩa có gì:

```bash
python3 job.py --run-date 2026-03-01
python3 job.py --run-date 2026-03-01
find out -type f | sort
cat out/order_date=2026-03-01/part.csv
```

**Output:**

```text
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
out/order_date=2026-03-01/part.csv
order_id,amount
1,10.0
2,20.0
3,30.0
```

**Để ý:** lần chạy thứ hai ghi lại đúng 3 dòng vào đúng file cũ. Trên đĩa chỉ có một file, không sót file `.tmp` nào, vì `os.replace` đã đổi tên file tạm vào chỗ.

## 3. Backfill, sửa source, backfill lại

**Input.** Đầu tiên backfill cả hai ngày. Sau đó shop sửa đơn số 2 từ `20.0` thành `25.0` trong `orders.csv`, rồi chạy lại đúng vòng lặp đó.

**Code.**

```bash
for d in 2026-03-01 2026-03-02; do python3 job.py --run-date $d; done
wc -l out/*/part.csv
sed -i 's/^2,2026-03-01,20.0/2,2026-03-01,25.0/' orders.csv
for d in 2026-03-01 2026-03-02; do python3 job.py --run-date $d; done
wc -l out/*/part.csv
cat out/order_date=2026-03-01/part.csv
```

**Output** (vòng lặp đầu được cắt bớt vì in ra y hệt):

```text
…
run_date=2026-03-01: wrote 3 rows to out/order_date=2026-03-01/part.csv
run_date=2026-03-02: wrote 2 rows to out/order_date=2026-03-02/part.csv
 4 out/order_date=2026-03-01/part.csv
 3 out/order_date=2026-03-02/part.csv
 7 total
order_id,amount
1,10.0
2,25.0
3,30.0
```

**Để ý:** trước và sau đều là 7 dòng (5 dòng dữ liệu cộng 2 dòng header). Lần chạy lại lấy được `25.0` mà không thêm dòng nào. Vậy sửa dữ liệu sai chỉ là "chạy lại ngày đó".

## Lỗi hay gặp: ghi thẳng vào file thật

Bỏ qua file tạm thì một lần crash giữa chừng sẽ để lại partition trông vẫn bình thường nhưng thiếu dòng.

```python
import csv

path = "out/order_date=2026-03-01/part.csv"
with open(path, "w", newline="") as f:       # BUG: writes the real file in place
    w = csv.writer(f)
    w.writerow(["order_id", "amount"])
    w.writerow(["1", "10.0"])
    raise MemoryError("killed halfway")      # the node runs out of memory
```

**Output** (dòng cuối của traceback, rồi tới nội dung file trên đĩa):

```text
MemoryError: killed halfway
order_id,amount
1,10.0
```

**Cách sửa:** ghi ra `part.csv.tmp` rồi `os.replace`, như `job.py` đang làm. Khi đó crash không đụng tới file cũ. Chạy lại `--run-date 2026-03-01` là đủ 3 dòng trở lại.

## Tóm tắt

- Run date là tham số truyền vào. Đừng đọc nó từ đồng hồ bên trong job.
- Mỗi lần chạy ghi đè đúng partition được giao. Kiểu nối thêm (append) chính là thứ làm hỏng việc chạy lại.
- Ghi ra file tạm rồi đổi tên, để crash không bao giờ để lại nửa partition.

**Thử ngay:** sửa `job.py` để mở thẳng `part.csv` với mode `"a"`, bỏ `os.replace`. Đoán tổng `wc -l` sau khi chạy vòng lặp ở bước 3 hai lần, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Scheduler gọi `python3 job.py --run-date 2026-03-32`. Chuyện gì xảy ra, và vì sao scheduler cần biết?
2. Đơn số 6 của ngày `2026-03-01` tới trễ, vào ngày 5/3. Cần chạy lệnh gì?

<details><summary>Xem đáp án</summary>

1. `argparse` từ chối ngày này: `invalid fromisoformat value: '2026-03-32'`, và process thoát với exit code `2`. Exit code khác 0 là tín hiệu để scheduler đánh dấu lần chạy thất bại rồi retry hoặc báo động.
2. `python3 job.py --run-date 2026-03-01`. Partition đó được dựng lại với 4 dòng, ngày 2/3 không bị đụng tới.

</details>

**Đọc thêm:** các bài sau của series sẽ nói về khoá version environment bằng lockfile và parse có type ở biên input. Test trên dữ liệu fixture nhỏ và lộ trình pandas → Arrow → DuckDB → Spark cũng có bài riêng.

*Tiếp theo — Phần 4: Data modeling: biến sáu bảng của app thành một star schema.*
