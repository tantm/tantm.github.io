---
title: 'Too many open files: tự gây leak file descriptor rồi sửa nó'
description: 'Làm một service Python nhỏ chết vì "Too many open files" trong chưa tới một giây, tìm file bị leak qua /proc, rồi sửa bằng một câu lệnh `with`. Chỉ cần Linux và thư viện chuẩn của Python.'
date: 2026-07-30
category: Developer
tags: [cs-foundations, os, linux]
lang: vi
translationKey: cs-foundations-05
series: cs-foundations
cover: images/s01-p05-hero.png
part: 5
---

Service chạy ổn mấy ngày liền, rồi bỗng báo lỗi `Too many open files`. Trong bài này, bạn sẽ cố tình gây ra lỗi đó, nhìn từ bên ngoài process để tìm file bị leak, rồi sửa code. Yêu cầu: biết Python cơ bản và dùng được shell Linux.

## Bạn sẽ dựng được gì

Một handler xử lý đơn hàng nhỏ, chạy hai lần. Bản bị leak chết ở đơn thứ 18. Bản đã sửa chạy hết 100 đơn và lúc nào cũng chỉ giữ 3 file mở.

```text
order 18: [Errno 24] Too many open files: 'orders/order-018.json'
...
handled 100 orders, open fds: 3
total amount: 50500.0
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **File descriptor (fd)** | Số nguyên nhỏ mà kernel cấp cho process ứng với mỗi file, socket hay pipe đang mở. |
| **`/proc/<pid>/fd`** | Thư mục Linux tạo cho từng process: mỗi fd đang mở là một mục, trỏ tới file thật. |
| **Soft limit** | Số fd tối đa process được giữ cùng lúc. Lệnh `ulimit -n` in ra con số này. |
| **`EMFILE` (errno 24)** | Lỗi `open()` trả về khi process đã giữ đủ số fd mà limit cho phép. |

## 1. Đếm fd và hạ trần xuống

Server thật thường có limit từ 1024 trở lên, nên leak phải mất vài giờ mới chạm trần. Ở đây ta hạ limit xuống 20 để lỗi xuất hiện trong chưa tới một giây.

**Code.** Lưu thành file `shop.py`:

```python
import os, resource, json

def open_fds():
    return len(os.listdir("/proc/self/fd")) - 1   # minus the fd listdir itself uses

# Lower the soft limit so the incident happens in seconds, not days
soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
resource.setrlimit(resource.RLIMIT_NOFILE, (20, hard))
print("soft limit:", resource.getrlimit(resource.RLIMIT_NOFILE)[0])
print("open fds at start:", open_fds())

# 100 small order files, one per order
os.makedirs("orders", exist_ok=True)
for i in range(1, 101):
    with open(f"orders/order-{i:03}.json", "w") as f:
        json.dump({"id": i, "amount": i * 10.0}, f)
```

**Output:**

```text
soft limit: 20
open fds at start: 3
```

**Để ý:** process vừa khởi động đã giữ sẵn 3 fd là stdin, stdout và stderr (fd 0, 1, 2). Vậy chỉ còn chỗ cho 17 fd nữa.

## 2. Mỗi đơn leak một fd, tới khi process chết

**Input.** Mỗi đơn hàng mở một file. Handler giữ lại tham chiếu tới file đó, nên kernel không bao giờ lấy lại được fd:

```mermaid
flowchart LR
  P["shop.py<br/>limit = 20 fd"] --> A["fd 0, 1, 2<br/>stdin, stdout, stderr"]
  P --> B["fd 3 … 19<br/>order-001 … order-017<br/>(đọc xong, không đóng)"]
  P -- "mở order-018.json" --> C["hết fd trống<br/>Errno 24, EMFILE"]
```

**Code.** Thêm vào cuối `shop.py`:

```python
# --- step 2: a handler that forgets to close ---
pending = []                     # e.g. results kept for a retry queue

def handle_leaky(order_id):
    f = open(f"orders/order-{order_id:03}.json")
    pending.append(f)            # the file object stays alive, so its fd stays open
    return json.load(f)["amount"]

try:
    for i in range(1, 101):
        handle_leaky(i)
        if i % 5 == 0:
            print(f"handled {i:2} orders, open fds: {open_fds()}")
except OSError as e:
    print(f"order {i}: {e}")
```

**Output:**

```text
soft limit: 20
open fds at start: 3
handled  5 orders, open fds: 8
handled 10 orders, open fds: 13
handled 15 orders, open fds: 18
order 18: [Errno 24] Too many open files: 'orders/order-018.json'
```

**Để ý:** cứ mỗi đơn thì số fd tăng đúng một. Đơn 18 cần fd số 20, trong khi limit 20 chỉ cho dùng fd 0 tới 19.

## 3. Tìm file bị leak từ bên ngoài

Trên production, bạn không thể chèn lệnh print vào trước rồi mới điều tra. Cách làm là mở shell thứ hai và nhìn vào process đang chạy.

**Code.** Thêm mấy dòng này vào cuối `shop.py` để process còn sống sau khi lỗi:

```python
# --- step 3: stay alive so we can look from outside ---
import time
print("pid:", os.getpid(), flush=True)
time.sleep(30)
```

Sau đó chạy script ở background và đọc thư mục fd của process:

```bash
python3 shop.py > shop.log &
PID=$!
sleep 1
ls /proc/$PID/fd | wc -l
ls -l /proc/$PID/fd | grep -c 'order-'
ls -lv /proc/$PID/fd | grep -o 'order-.*' | head -3
```

**Output:**

```text
20
17
order-001.json
order-002.json
order-003.json
```

**Để ý:** 17 trên 20 fd đang trỏ vào các file đơn hàng mà code đã đọc xong từ lâu. Việc xong rồi mà file vẫn mở, đó chính là dấu hiệu của leak.

## 4. Sửa bằng `with`

**Code.** Xoá khối step 2 và step 3, thay bằng đoạn này:

```python
# --- step 4: the fix, `with` closes the file even if json.load raises ---
def handle(order_id):
    with open(f"orders/order-{order_id:03}.json") as f:
        return json.load(f)["amount"]

total = 0.0
for i in range(1, 101):
    total += handle(i)
    if i % 25 == 0:
        print(f"handled {i:3} orders, open fds: {open_fds()}")
print("total amount:", total)
```

**Output:**

```text
soft limit: 20
open fds at start: 3
handled  25 orders, open fds: 3
handled  50 orders, open fds: 3
handled  75 orders, open fds: 3
handled 100 orders, open fds: 3
total amount: 50500.0
```

**Để ý:** vẫn limit 20, số đơn gấp năm lần, mà số fd đứng yên ở 3. Đặt hai lần chạy cạnh nhau:

```mermaid
xychart-beta
  title "Số fd đang mở theo số đơn đã xử lý (limit = 20)"
  x-axis "số đơn đã xử lý" [0, 5, 10, 15, 17]
  y-axis "số fd đang mở" 0 --> 22
  line [3, 8, 13, 18, 20]
  line [3, 3, 3, 3, 3]
```

Đường trên là handler bị leak: chạm trần 20 ở đơn 17 và chết ở đơn kế tiếp. Đường dưới là handler dùng `with`: nằm yên ở 3 và chạy tiếp tới đơn 100.

## Lỗi hay gặp: nâng limit để chạy đua với leak

Cách sửa nhanh dễ nghĩ ra nhất là tăng limit. Đổi `20` thành `40` ở bước 1 rồi chạy lại bản bị leak:

```text
handled 30 orders, open fds: 33
handled 35 orders, open fds: 38
order 38: [Errno 24] Too many open files: 'orders/order-038.json'
```

Lỗi chỉ dời từ đơn 18 sang đơn 38, chứ không biến mất. Server bận thật thì cần limit cao hơn. Server bị leak thì phải sửa code.

## Tóm tắt

- Mỗi file hay socket đang mở tốn một fd, và mỗi process có một trần (`ulimit -n`).
- `ls /proc/<pid>/fd | wc -l` đếm số fd. Con số chỉ tăng mà không giảm là leak.
- Đóng tài nguyên bằng `with` (Go có `defer`, Java có try-with-resources). Nâng limit chỉ làm lỗi tới muộn hơn.

**Thử ngay:** ở bước 2, xoá dòng `pending.append(f)`. Đoán trước số fd ở đơn 100 rồi mới chạy. Gợi ý: CPython đóng file ngay khi không còn biến nào tham chiếu tới file đó.

## Tự kiểm tra

1. Service có limit 1024 fd, mỗi request lỗi leak một fd. Tải là 50 request mỗi giây, 2% bị lỗi. Khoảng bao lâu thì service chết?
2. `ls /proc/<pid>/fd | wc -l` ra 900, phần lớn là socket chứ không phải file. Đó có phải leak không?

<details><summary>Xem đáp án</summary>

1. 50 × 2% = 1 fd bị leak mỗi giây, nên khoảng 1021 giây, tức chừng 17 phút sau mỗi lần restart. Restart xong service "khỏe" được đúng 17 phút, bản thân điều đó đã là manh mối.
2. Chưa chắc. Server bận giữ một socket cho mỗi connection đang sống. Vài phút sau đếm lại, lúc traffic vẫn như cũ. Nếu số fd cứ tăng trong khi traffic đứng yên, có chỗ nào đó không đóng connection.

</details>

**Đọc thêm:** các bài sau trong series sẽ nói về OOMKilled và exit code 137, load average so với CPU, SIGTERM và graceful shutdown. Container như một process bị cgroup giới hạn cũng có bài riêng.

*Tiếp theo — Phần 6: Nhìn tận mắt từng byte của một HTTP request.*
