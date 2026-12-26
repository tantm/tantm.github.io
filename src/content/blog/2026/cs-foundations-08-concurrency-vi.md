---
title: 'Concurrency: bán 5 món, bộ đếm chỉ ghi 1'
description: 'Năm thread, mỗi thread ghi nhận một đơn, vậy mà bộ đếm dùng chung chỉ lên 1. Tái hiện lost update lần nào cũng ra, sửa bằng một Lock, rồi thu hẹp lock để bản sửa không tốn thời gian. Có output thật ở từng bước.'
date: 2026-08-02
category: Developer
tags: [cs-foundations, concurrency, performance]
lang: vi
translationKey: cs-foundations-08
series: cs-foundations
cover: images/s01-p08-hero.png
part: 8
---

Năm quầy thanh toán, mỗi quầy bán một món, nhưng bộ đếm của shop chỉ ghi 1. Bài này cho bạn tái hiện lỗi lost update đó lần nào chạy cũng ra. Sau đó sửa bằng một `Lock`, rồi làm cho bản sửa chạy nhanh. Yêu cầu: biết Python cơ bản và khái niệm thread ở Phần 5.

## Bạn sẽ dựng được gì

Ba dòng cuối của script: lỗi race, bản sửa chậm, bản sửa nhanh.

```text
sold: 1 (expected 5), took 0.01s
sold: 5 (expected 5), took 0.05s
sold: 5 (expected 5), took 0.01s
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Race condition** | Kết quả phụ thuộc vào việc thread nào tình cờ chạy trước. |
| **Lost update** | Hai thread cùng đọc một giá trị cũ, lần ghi sau xoá mất lần ghi trước. |
| **Lock** | Mỗi lúc chỉ một thread được chạy đoạn code nằm trong `with lock:`. |
| **Critical section** | Mấy dòng phải chạy liền một khối: ở đây là đọc bộ đếm rồi ghi lại. |

## 1. Tái hiện lỗi: bán 5 món, bộ đếm ghi 1

**Input.** Bộ đếm `sold` bắt đầu từ 0. Có năm thread, từ `t1` tới `t5`, mỗi thread ghi nhận một đơn.

**Code.** Lưu thành file `shop.py`. Lệnh `time.sleep(0.01)` nằm giữa bước đọc và bước ghi. Nó ép hệ điều hành chuyển sang thread khác đúng lúc tệ nhất. Ngoài production, vai này do một lần gọi database hay ghi log đảm nhận.

```python
import threading, time

sold = 0   # shared counter: items sold today

def checkout(name):
    global sold
    seen = sold            # 1. read
    time.sleep(0.01)       # 2. pause: printing a receipt, a DB call...
    sold = seen + 1        # 3. write
    print(f"{name}: read {seen}, wrote {seen + 1}")

def run(target):
    global sold
    sold = 0
    start = time.perf_counter()
    threads = [threading.Thread(target=target, args=(f"t{i}",)) for i in range(1, 6)]
    for t in threads: t.start()
    for t in threads: t.join()
    print(f"sold: {sold} (expected 5), took {time.perf_counter() - start:.2f}s")

run(checkout)
```

**Output:**

```text
t1: read 0, wrote 1
t2: read 0, wrote 1
t3: read 0, wrote 1
t4: read 0, wrote 1
t5: read 0, wrote 1
sold: 1 (expected 5), took 0.01s
```

**Để ý:** thread nào cũng đọc được `0`. Bốn đơn biến mất mà không có lỗi nào báo ra. Thứ tự các dòng `t` có thể đổi giữa các lần chạy, còn con số `1` cuối cùng thì không.

Đây là chuyện xảy ra giữa hai thread:

```mermaid
sequenceDiagram
  participant T1 as t1
  participant S as sold
  participant T2 as t2
  T1->>S: đọc, được 0
  T2->>S: đọc, được 0
  Note over T1,T2: cả hai ngủ 10 ms
  T1->>S: ghi 0 + 1 = 1
  T2->>S: ghi 0 + 1 = 1, đơn của t1 bị mất
```

Bỏ lệnh sleep đi thì lỗi này có khi một triệu lần chạy mới gặp một lần. Test vẫn xanh, còn production thì tuần nào cũng hụt đơn. Lệnh sleep không sinh ra lỗi. Nó chỉ nới rộng khe hở vốn luôn có sẵn, để lần chạy nào bạn cũng thấy.

## 2. Sửa bằng một lock

**Code.** Thêm đoạn này vào cuối `shop.py`. Cả ba bước đọc, chờ, ghi giờ nằm trong `with lock:`.

```python
# --- Step 2: one lock around read-pause-write ---
lock = threading.Lock()

def checkout_locked(name):
    global sold
    with lock:                 # one thread at a time inside this block
        seen = sold
        time.sleep(0.01)
        sold = seen + 1
    print(f"{name}: read {seen}, wrote {seen + 1}")

run(checkout_locked)
```

**Output** (chỉ các dòng mới):

```text
t1: read 0, wrote 1
t2: read 1, wrote 2
t3: read 2, wrote 3
t4: read 3, wrote 4
t5: read 4, wrote 5
sold: 5 (expected 5), took 0.05s
```

**Để ý:** mỗi thread giờ đọc đúng giá trị mà thread trước vừa ghi. Số đếm đã đúng, nhưng thời gian chạy tăng gấp 5. Lý do: các thread phải xếp hàng ngủ lần lượt.

## 3. Thu hẹp lock: vừa đúng vừa nhanh

Việc in hoá đơn không đụng tới `sold`, nên không cần nằm trong lock. Chỉ bước đọc và bước ghi là phải đi liền nhau, và phần này chỉ mất vài micro giây.

```mermaid
flowchart LR
  A["Bước 2: lock rộng<br/>hoá đơn + cập nhật nằm trong<br/>5 x 10 ms nối đuôi"] -- "sold 5, 0.05s" --> R[Kết quả]
  B["Bước 3: lock hẹp<br/>hoá đơn ở ngoài, chạy song song<br/>chỉ sold += 1 nằm trong"] -- "sold 5, 0.01s" --> R
```

**Code.** Thêm vào:

```python
# --- Step 3: slow work outside the lock, only the update inside ---
def checkout_narrow(name):
    global sold
    time.sleep(0.01)           # receipt: no shared data, runs in parallel
    with lock:
        sold += 1              # read and write together, microseconds

run(checkout_narrow)
```

**Output** (chỉ các dòng mới):

```text
sold: 5 (expected 5), took 0.01s
```

**Để ý:** số đếm vẫn là 5, thời gian quay về 0.01s. Việc I/O chậm thì để ngoài lock.

## Lỗi hay gặp: chỉ khoá bước ghi

Nhìn qua thì có vẻ an toàn, vì dòng thay đổi `sold` đã nằm trong lock.

```python
def checkout_wrong(name):
    global sold
    seen = sold
    time.sleep(0.01)
    with lock:                 # BUG: the lock covers only the write
        sold = seen + 1

run(checkout_wrong)
```

**Output:**

```text
sold: 1 (expected 5), took 0.01s
```

**Cách sửa:** bước đọc phải nằm chung một `with lock:` với bước ghi. Giá trị đã đọc ở ngoài lock thì vẫn là giá trị cũ.

## Tóm tắt

- `x = x + 1` giữa nhiều thread thật ra là ba bước: đọc, tính, ghi. Thread khác có thể chen vào giữa.
- Đặt cả bước đọc lẫn bước ghi vào chung một `with lock:`.
- Giữ lock thật hẹp: việc chậm như I/O thì để ra ngoài.

**Thử ngay:** đổi `range(1, 6)` thành `range(1, 21)` trong `run()`. Đoán trước ba dòng `sold` và ba con số thời gian, rồi mới chạy.

## Tự kiểm tra

1. Bạn xoá `time.sleep(0.01)` ở bước 1 và bộ đếm ra 5. Lỗi đã hết chưa?
2. Shop chạy thành 3 process riêng, mỗi process có `lock` của nó. Bước 3 còn đếm đúng không?

<details><summary>Xem đáp án</summary>

1. Chưa. Việc chuyển thread giữa bước đọc và bước ghi chỉ hiếm đi, chứ không mất hẳn. Lệnh sleep chỉ làm lỗi lần nào cũng hiện ra.
2. Không. `threading.Lock` chỉ có tác dụng trong một process. Mỗi process có `sold` riêng và lock riêng. Muốn đếm chung giữa các process, hãy để một chỗ dùng chung làm cả đọc lẫn ghi trong một bước, ví dụ database chạy `UPDATE ... SET sold = sold + 1`.

</details>

**Đọc thêm:** async/await so với thread và process, GIL của Python, và deadlock giữa hai lock sẽ có bài riêng ở phần sau của series.

*Tiếp theo — Phần 9: Tìm commit làm hỏng code: một test và git bisect run.*
