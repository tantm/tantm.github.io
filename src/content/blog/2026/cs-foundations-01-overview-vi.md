---
title: 'Nền tảng CS trong 10 phút: theo một đơn hàng đi qua từng tầng'
description: 'Một script Python 40 dòng đưa một đơn cà phê từ source code thành bytecode, chạy trong một process, đi qua HTTP socket rồi vào database, có output thật ở từng tầng. Cuối bài là bản đồ chỉ phần nào học kỹ tầng nào.'
date: 2026-07-27
category: Developer
tags: [cs-foundations, career, learning]
lang: vi
translationKey: cs-foundations-01
series: cs-foundations
part: 1
cover: images/cs-foundations-map.png
---

Bug khó thường nằm ở các tầng bên dưới framework. Bài đầu tiên này dùng một script duy nhất để theo một đơn cà phê đi qua bốn tầng: code, process, network, database. Cần biết Python cơ bản và chạy trên Linux (bước 2 đọc `/proc`).

## Bạn sẽ dựng được gì

Một script `trace_order.py`, viết dần qua bốn bước. Mấy dòng output dưới đây cho thấy cùng một đơn hàng ở từng tầng:

```text
9 bytecode instructions: RESUME LOAD_FAST LOAD_CONST BINARY_SUBSCR LOAD_FAST LOAD_CONST BINARY_SUBSCR BINARY_OP RETURN_VALUE
server listening on fd 3 -> socket:
reply: b'HTTP/1.0 201 Created'
stored row: (1, 'coffee', 2, 3.5)
by id   -> SEARCH orders USING INTEGER PRIMARY KEY (rowid=?)
by item -> SCAN orders
```

```mermaid
flowchart LR
  A["Source<br/>qty * price"] -- "9 lệnh bytecode" --> B["Process<br/>pid, fd 0-2 là terminal"]
  B -- "fd 3 là socket<br/>gửi 128 byte POST /orders" --> C["HTTP server<br/>201 Created"]
  C -- "INSERT (1, 'coffee', 2, 3.5)" --> D[("SQLite<br/>bảng orders")]
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Bytecode** | Các lệnh nhỏ Python dịch từ source ra trước khi chạy. |
| **Process** | Một chương trình đang chạy, có memory riêng, có mã số (pid) và một bảng file đang mở. |
| **File descriptor (fd)** | Con số nhỏ OS cấp cho mỗi file, terminal hay socket được mở. |
| **Query plan** | Đường database chọn để tìm dòng: `SEARCH` khi có index, `SCAN` khi không. |

## 1. Code: xem Python chạy những lệnh gì

**Input.** Một đơn hàng: `{"id": 1, "item": "coffee", "qty": 2, "price": 3.5}`.

**Code.** Lưu thành `trace_order.py`:

```python
import dis

order = {"id": 1, "item": "coffee", "qty": 2, "price": 3.5}

def order_total(o):
    return o["qty"] * o["price"]

print("total:", order_total(order))
ops = list(dis.get_instructions(order_total))
print(len(ops), "bytecode instructions:", " ".join(i.opname for i in ops))
```

**Output** (Python 3.13):

```text
total: 7.0
9 bytecode instructions: RESUME LOAD_FAST LOAD_CONST BINARY_SUBSCR LOAD_FAST LOAD_CONST BINARY_SUBSCR BINARY_OP RETURN_VALUE
```

**Để ý:** một dòng source thành 9 lệnh. Mỗi lần tra `o["..."]` tốn ba lệnh (`LOAD_FAST LOAD_CONST BINARY_SUBSCR`).

## 2. Process: hỏi OS xem mình đang giữ gì

**Code.** Thêm vào `trace_order.py`. Trên Linux, thư mục `/proc/self/fd` liệt kê các file descriptor process đang mở.

```python
import os

def open_fds():
    out = {}
    for fd in sorted(os.listdir("/proc/self/fd"), key=int):
        try:
            out[int(fd)] = os.readlink(f"/proc/self/fd/{fd}")
        except FileNotFoundError:
            pass   # the fd listdir itself used, already closed
    return out

print("pid:", os.getpid())
for fd, target in open_fds().items():
    print(f"  fd {fd} -> {target}")
```

**Output:**

```text
pid: 2163040
  fd 0 -> /dev/pts/19
  fd 1 -> /dev/pts/19
  fd 2 -> /dev/pts/19
```

**Để ý:** chưa mở gì mà process đã giữ sẵn 3 fd. Đó là stdin, stdout và stderr, cả ba đều trỏ vào terminal. Số pid và số pts sẽ khác trên mỗi máy.

## 3. Network: gửi đơn hàng dưới dạng byte thô

**Input.** Vẫn đơn hàng đó, đổi sang JSON rồi gửi qua socket tới một shop server nhỏ chạy ở `127.0.0.1`.

```mermaid
sequenceDiagram
  participant C as Client socket
  participant S as Shop server (fd 3)
  participant D as SQLite
  C->>S: POST /orders, Content-Length 51, body {"id": 1, ...}
  S->>D: INSERT (1, 'coffee', 2, 3.5)
  S-->>C: HTTP/1.0 201 Created
```

**Code.** Thêm:

```python
import json, socket, sqlite3, threading
from http.server import HTTPServer, BaseHTTPRequestHandler

db = sqlite3.connect(":memory:", check_same_thread=False)
db.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, item TEXT, qty INT, price REAL)")

class Shop(BaseHTTPRequestHandler):
    def do_POST(self):
        o = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        db.execute("INSERT INTO orders VALUES (:id, :item, :qty, :price)", o)
        self.send_response(201)
        self.send_header("Content-Length", "0")
        self.end_headers()
    def log_message(self, *args):
        pass   # keep the terminal quiet

server = HTTPServer(("127.0.0.1", 0), Shop)
threading.Thread(target=server.serve_forever, daemon=True).start()
print("server listening on fd 3 ->", open_fds()[3][:7])

body = json.dumps(order).encode()
request = (b"POST /orders HTTP/1.0\r\nContent-Type: application/json\r\n"
           b"Content-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body)
with socket.create_connection(server.server_address) as s:
    s.sendall(request)
    print(f"sent {len(request)} bytes:")
    print(request)
    print("reply:", s.recv(1024).split(b"\r\n")[0])
```

**Output:**

```text
server listening on fd 3 -> socket:
sent 128 bytes:
b'POST /orders HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: 51\r\n\r\n{"id": 1, "item": "coffee", "qty": 2, "price": 3.5}'
reply: b'HTTP/1.0 201 Created'
```

**Để ý:** socket đang lắng nghe nhận fd 3, số trống kế tiếp sau terminal. Với OS, một kết nối mạng cũng chỉ là thêm một file đang mở. HTTP thực chất là văn bản: phần header, một dòng trống (`\r\n\r\n`), rồi đúng 51 byte body.

## 4. Database: hỏi xem dòng sẽ được tìm bằng cách nào

**Code.** Thêm:

```python
print("stored row:", db.execute("SELECT * FROM orders WHERE id = 1").fetchone())
for label, where in (("by id  ", "id = 1"), ("by item", "item = 'coffee'")):
    plan = db.execute(f"EXPLAIN QUERY PLAN SELECT * FROM orders WHERE {where}").fetchone()
    print(label, "->", plan[3])
```

**Output:**

```text
stored row: (1, 'coffee', 2, 3.5)
by id   -> SEARCH orders USING INTEGER PRIMARY KEY (rowid=?)
by item -> SCAN orders
```

**Để ý:** hai query trả về cùng một dòng nhưng đi hai đường khác nhau. Tìm theo `id` thì dùng key. Tìm theo `item` thì phải đọc hết bảng. Với 1 đơn thì không sao, với một triệu đơn thì chậm.

## Lỗi hay gặp: Content-Length sai

Các tầng tin nhau. Chỉ cần sai một con số trong header là lỗi hiện ra ở tận hai tầng bên dưới. Thử gửi lại request đó nhưng khai 40 byte thay vì 51:

```python
bad = request.replace(b"Content-Length: 51", b"Content-Length: 40")
with socket.create_connection(server.server_address) as s:
    s.sendall(bad)
    print("reply:", s.recv(1024))
print("rows in orders:", db.execute("SELECT count(*) FROM orders").fetchone()[0])
```

**Output** (đã cắt bớt traceback):

```text
Exception occurred during processing of request from ('127.0.0.1', 44450)
…
json.decoder.JSONDecodeError: Unterminated string starting at: line 1 column 39 (char 38)
reply: b''
rows in orders: 1
```

**Cách sửa:** đừng tự gõ con số trong header. Hãy tính nó từ đúng số byte sẽ gửi, như `len(body)` ở bước 3. Phía client chỉ thấy một reply rỗng. Nguyên nhân thật nằm trong log của server.

## Bản đồ: mỗi tầng được học kỹ ở phần nào

| Phần | Bài | Học xong làm được gì |
|---|---|---|
| 2 | [Máy tính chạy code của bạn ra sao: đếm số lệnh Python thực thi](/blog/2026/cs-foundations-02-how-computers-run-code-vi) | Đếm số lệnh bytecode cho mỗi phần tử, hiểu vì sao `sum()` nhanh gấp 5 lần vòng loop tự viết. |
| 3 | [Hash index: biến phép join mất một giây thành hai mili giây](/blog/2026/cs-foundations-03-data-structures-vi) | Thay loop lồng loop bằng tra dict. |
| 4 | [Big-O bằng cách đếm: nhân đôi input, đọc tỷ lệ](/blog/2026/cs-foundations-04-big-o-thinking-vi) | Nhìn số bước tăng thế nào để biết là tuyến tính hay bình phương. |
| 5 | [Too many open files: tự gây leak file descriptor rồi sửa nó](/blog/2026/cs-foundations-05-operating-systems-vi) | Tìm fd bị leak trong `/proc` và sửa bằng `with`. |
| 6 | [Nhìn tận mắt từng byte của một HTTP request](/blog/2026/cs-foundations-06-networking-vi) | Đọc 404 và keep-alive ngay trên socket thô. |
| 7 | [Database: một index biến query chậm thành query nhanh](/blog/2026/cs-foundations-07-databases-vi) | Đổi `SCAN` thành `SEARCH` bằng một index. |
| 8 | [Concurrency: bán 5 món, bộ đếm chỉ ghi 1](/blog/2026/cs-foundations-08-concurrency-vi) | Tái hiện lỗi lost update và sửa bằng lock. |
| 9 | [Tìm commit làm hỏng code: một test và git bisect run](/blog/2026/cs-foundations-09-engineering-practices-vi) | Để Git tự tìm commit lỗi từ một test. |
| 10 | [Design pattern: thay chuỗi if/elif bằng một strategy dict](/blog/2026/cs-foundations-10-design-patterns-vi) | Thêm tính năng mà không sửa function cũ nào. |

Phần 11 và 12 nói về security cơ bản và chặng đường từ đồ án lên production.

## Tóm tắt

- Một dòng Python thành bytecode, chạy trong một process, đi qua mạng dưới dạng byte và nằm lại thành một dòng trong database.
- Với OS, socket, terminal hay file đều là file descriptor.
- Khi có lỗi, trước hết xác định lỗi nằm ở tầng nào, rồi đọc output của tầng đó.

**Thử ngay:** thêm `CREATE INDEX idx_item ON orders(item)` trước bước 4. Đoán trước dòng `by item` sẽ in gì, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Service báo `Too many open files` dù code không mở file nào. Còn thứ gì khác chiếm fd?
2. Ở bước 3, vì sao server nhận fd 3 mà không phải fd 0?

<details><summary>Xem đáp án</summary>

1. Socket. Mỗi kết nối mạng, kể cả kết nối tới database, giữ một fd cho tới khi đóng. Phần 5 chỉ cách tìm ra chúng.
2. OS luôn cấp số nhỏ nhất còn trống. Fd 0, 1 và 2 đã bị stdin, stdout và stderr chiếm.

</details>

**Đọc thêm:** bản cũ của bài này bàn vì sao vẫn cần học nền tảng khi đã có AI assistant, kèm bảng tự chấm điểm sáu trụ kiến thức. Hai ý đó có thể quay lại thành một ghi chú ngắn riêng.

*Tiếp theo — Phần 2: Máy tính chạy code của bạn ra sao: đếm số lệnh Python thực thi.*
