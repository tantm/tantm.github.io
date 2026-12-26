---
title: 'Big-O bằng cách đếm: nhân đôi input, đọc tỷ lệ'
description: 'Đếm số bước code chạy, nhân đôi input rồi đọc Big-O ngay từ tỷ lệ: x4 là bậc hai, x2 là tuyến tính. 40 dòng Python, máy nào chạy cũng ra cùng con số.'
date: 2026-07-29
category: Developer
tags: [cs-foundations, algorithms, performance]
lang: vi
translationKey: cs-foundations-04
series: cs-foundations
cover: images/s01-p04-hero.png
part: 4
runnable: true
---

Không cần học thuộc các đường cong Big-O. Bạn chỉ cần đếm số bước code chạy, nhân đôi input rồi nhìn tỷ lệ. Bài này làm thử với một đoạn kiểm tra quen thuộc: "bỏ qua các order đã xử lý". Cần biết Python cơ bản và đã đọc Phần 3 (set, hash map).

## Bạn sẽ dựng được gì

Một script 40 dòng đếm số bước của ba cách làm cùng một việc. Mỗi lần `n` tăng gấp đôi, script in ra số bước tăng bao nhiêu lần:

```text
steps_with_list
n= 8000  steps=24,002,000  vs previous n: x4.00
steps_with_set
n= 8000  steps=     8,000  vs previous n: x2.00
steps_with_sort
n= 8000  steps=    93,181  vs previous n: x2.19
```

x4 là bậc hai, x2 là tuyến tính, nhỉnh hơn x2 một chút là `n log n`. Bài đếm bước chứ không bấm giờ, nên laptop nào chạy cũng ra đúng các số này.

## 4 thuật ngữ cần biết

| Thuật ngữ | Nghĩa |
|---|---|
| **n** | Kích thước input sẽ lớn dần trên production. Ở đây là số order. |
| **Step** | Một đơn vị việc được đếm: một lần so sánh hoặc một lần tra hash. |
| **Tỷ lệ nhân đôi** | Số bước ở 2n chia cho số bước ở n. |
| **Big-O** | Nhóm tăng trưởng mà tỷ lệ chỉ ra: x2 là O(n), x4 là O(n²). |

Cả phương pháp gói trong một bảng:

| n gấp đôi thì số bước | Big-O | n tăng 100 lần, việc tăng |
|---|---|---|
| x1 | O(1) | không đổi |
| khoảng x2,2 | O(n log n) | khoảng 700 lần |
| x2 | O(n) | 100 lần |
| x4 | O(n²) | 10.000 lần |

## 1. Đếm bước của một lần chạy nhỏ

**Input.** Có 6 order, các order số chẵn đã xử lý xong:

| order_ids | processed |
|---|---|
| 0, 1, 2, 3, 4, 5 | 0, 2, 4 (kiểu list) |

**Code.** Lưu thành `bigo.py`. Với list, `oid in processed` sẽ quét từ đầu danh sách. Ta viết hẳn vòng quét đó ra để đếm từng lần so sánh.

```python
def make_orders(n):
    order_ids = list(range(n))                        # orders 0 .. n-1
    processed = [i for i in order_ids if i % 2 == 0]  # every even order is done
    return order_ids, processed

def steps_with_list(order_ids, processed):
    steps = 0
    for oid in order_ids:          # outer loop: n orders
        for p in processed:        # what `oid in processed` does on a list
            steps += 1
            if p == oid:
                break
    return steps

order_ids, processed = make_orders(6)
print("orders:   ", order_ids)
print("processed:", processed)
print("steps:    ", steps_with_list(order_ids, processed))
```

**Output:**

```text
orders:    [0, 1, 2, 3, 4, 5]
processed: [0, 2, 4]
steps:     15
```

**Để ý:** 6 order tốn 15 bước. Order lẻ nào cũng quét hết 3 id mà không thấy. Một con số đứng riêng chưa nói được gì, bước sau mới đem các con số ra so.

## 2. Nhân đôi n, đọc tỷ lệ

**Code.** Thêm vào cuối `bigo.py`:

```python
def double_test(fn):
    print(fn.__name__)
    prev = None
    for n in (1_000, 2_000, 4_000, 8_000):
        steps = fn(*make_orders(n))
        ratio = f"x{steps / prev:.2f}" if prev else "-"
        print(f"n={n:>5}  steps={steps:>10,}  vs previous n: {ratio}")
        prev = steps

double_test(steps_with_list)
```

**Output** (in sau các dòng của bước 1):

```text
steps_with_list
n= 1000  steps=   375,250  vs previous n: -
n= 2000  steps= 1,500,500  vs previous n: x4.00
n= 4000  steps= 6,001,000  vs previous n: x4.00
n= 8000  steps=24,002,000  vs previous n: x4.00
```

**Để ý:** order gấp đôi thì việc gấp bốn, lần nào cũng vậy. Đó là O(n²). Nhìn code chỉ thấy một vòng loop, vòng thứ hai nằm khuất trong chữ `in`.

## 3. Đổi list thành set

**Code.** Thêm:

```python
def steps_with_set(order_ids, processed):
    seen = set(processed)          # build once
    steps = 0
    for oid in order_ids:
        steps += 1                 # one hash probe per order
        _ = oid in seen
    return steps

double_test(steps_with_set)
```

**Output:**

```text
steps_with_set
n= 1000  steps=     1,000  vs previous n: -
n= 2000  steps=     2,000  vs previous n: x2.00
n= 4000  steps=     4,000  vs previous n: x2.00
n= 8000  steps=     8,000  vs previous n: x2.00
```

**Để ý:** tỷ lệ tụt từ x4 xuống x2. Ở n=8.000, số bước còn 8.000 thay vì 24 triệu. Chỉ đổi đúng một chữ.

```mermaid
flowchart LR
  A["n = 1.000<br/>list: 375.250<br/>set: 1.000"] -- "gấp đôi n" --> B["n = 2.000<br/>list: 1.500.500 (x4)<br/>set: 2.000 (x2)"]
  B -- "gấp đôi n" --> C["n = 4.000<br/>list: 6.001.000 (x4)<br/>set: 4.000 (x2)"]
```

## 4. Đọc code người khác viết: đếm một lần sort

Cách này dùng được cả với code bạn không tự viết. Ở đây ta đếm số lần so sánh mà `sorted()` của Python thực hiện.

**Code.** Thêm:

```python
import random
from functools import cmp_to_key

def steps_with_sort(order_ids, processed):
    shuffled = order_ids[:]
    random.Random(42).shuffle(shuffled)   # same shuffle every run
    steps = 0
    def cmp(a, b):
        nonlocal steps
        steps += 1                        # count every comparison
        return a - b
    sorted(shuffled, key=cmp_to_key(cmp))
    return steps

double_test(steps_with_sort)
```

**Output:**

```text
steps_with_sort
n= 1000  steps=     8,655  vs previous n: -
n= 2000  steps=    19,337  vs previous n: x2.23
n= 4000  steps=    42,626  vs previous n: x2.20
n= 8000  steps=    93,181  vs previous n: x2.19
```

**Để ý:** tỷ lệ nằm hơi trên x2 và giảm dần về 2. Đó là dấu hiệu của `n log n`. Mỗi lần n gấp đôi, phần `log n` chỉ cộng thêm một tầng.

## Lỗi hay gặp: đếm số vòng loop thay vì hỏi n là gì

Người review thấy ba vòng loop lồng nhau liền phán O(n³). Hãy đếm thử trước.

```python
DAYS = 7
def weekly_report(order_ids):
    steps = 0
    for day in range(DAYS):
        for hour in range(24):
            for slot in range(4):
                steps += 1        # fixed 7*24*4 grid, whatever n is
    for oid in order_ids:
        steps += 1                # one pass over orders
    return steps

for n in (1_000, 2_000, 4_000):
    print(f"n={n:>5}  steps={weekly_report(list(range(n))):>6,}")
```

**Output:**

```text
n= 1000  steps= 1,672
n= 2000  steps= 2,672
n= 4000  steps= 4,672
```

**Cách sửa:** hỏi xem input nào lớn dần. Ba vòng lồng nhau chỉ tốn cố định 672 bước. Phần tăng theo n là vòng duyệt order, nên tỷ lệ tiến dần về x2: O(n).

## Tóm tắt

- Đếm bước, nhân đôi n, đọc tỷ lệ: x2 là O(n), x4 là O(n²), nhỉnh hơn x2 là O(n log n).
- Một lần quét ẩn trong loop, như `in` trên list, biến một vòng loop thành O(n²).
- Loop lồng nhau trên một khoảng cố định chỉ tốn hằng số. Chỉ input lớn dần mới đáng tính.

**Thử ngay:** sửa `processed` để mọi order đều nằm trong đó (bỏ điều kiện `% 2`). Đoán số bước của list ở n=1.000 trước khi chạy. Tỷ lệ có còn là x4 không?

## Tự kiểm tra

1. Số bước lần lượt là 500, 1.000, 2.000, 4.000 khi n gấp đôi. Big-O là gì?
2. Một hàm O(n) được gọi một lần cho mỗi order. `double_test` sẽ in tỷ lệ bao nhiêu cho cả job?

<details><summary>Xem đáp án</summary>

1. O(n). Mỗi lần gấp đôi n thì việc cũng gấp đôi, tỷ lệ x2.
2. x4. Gọi n lần, mỗi lần O(n), tổng là O(n²). Code bậc hai hay lọt qua review theo kiểu này: từng lớp nhìn riêng đều tuyến tính.

</details>

**Đọc thêm:** N+1 query vào database và nối chuỗi `+=` trong loop sẽ có bài riêng. Chuyện cố ý chọn O(n²) "chậm hơn" cũng vậy. Đo thời gian bằng profiler là bước sau khi đã đếm.

*Tiếp theo — Phần 5: Too many open files: tự gây leak file descriptor rồi sửa nó.*
