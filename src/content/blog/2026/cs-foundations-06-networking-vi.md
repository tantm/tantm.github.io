---
title: 'Nhìn tận mắt từng byte của một HTTP request'
description: 'Dựng web server ở localhost, tự tay gửi request qua một socket thô và đọc từng byte server trả về. Sau đó xem 404 và keep-alive trông ra sao trên đường truyền. Chỉ dùng Python standard library, không cần internet.'
date: 2026-07-31
category: Developer
tags: [cs-foundations, networking, http]
lang: vi
translationKey: cs-foundations-06
series: cs-foundations
cover: images/s01-p06-hero.png
part: 6
---

Trình duyệt và các thư viện HTTP giấu kín request. Bài này cho bạn tự gõ một request, gửi qua socket và đọc từng byte trả về. Xong bài, 404 hay chuyện dùng lại connection sẽ không còn bí ẩn. Yêu cầu: biết Python cơ bản. Mọi thứ chạy ngay trên máy local.

## Bạn sẽ dựng được gì

Một script `peek.py`. Script bật web server ở `localhost`, gửi byte thô vào và in ra những gì nhận lại. Hai dòng cuối cho thấy một connection chở cả hai request:

```text
b'GET /orders.json HTTP/1.1' -> b'HTTP/1.0 200 OK'
b'GET /nope.json HTTP/1.1' -> b'HTTP/1.0 404 File not found'
b'POST /orders.json HTTP/1.1' -> b"HTTP/1.0 501 Unsupported method ('POST')"
port 8765: 1 response(s) on 1 connection, b'HTTP/1.0 200 OK'
port 8766: 2 response(s) on 1 connection, b'HTTP/1.1 200 OK'
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Socket** | Đường ống byte hai chiều giữa hai chương trình. Ở đây là giữa script `peek.py` và server. |
| **Request line** | Dòng đầu tiên client gửi: method, path, version. Ví dụ `GET /orders.json HTTP/1.1`. |
| **Status line** | Dòng đầu tiên server trả về: version, mã, lý do. Ví dụ `HTTP/1.0 200 OK`. |
| **Header** | Mỗi dòng `Tên: giá trị` sau dòng đầu. Một dòng trống đánh dấu hết header. |
| **Keep-alive** | Server giữ connection mở sau khi trả lời, nên request sau khỏi phải dựng connection lại. |

## 1. Tự gửi request và đọc phản hồi

**Input.** Một file để server phục vụ, `site/orders.json`, gồm hai đơn hàng:

```json
[{"id": 1, "amount": 10.0}, {"id": 2, "amount": 20.0}]
```

Byte đi qua lại như sau:

```mermaid
sequenceDiagram
  participant C as peek.py
  participant S as http.server :8765
  C->>S: GET /orders.json HTTP/1.1, Host: localhost, dòng trống
  S-->>C: HTTP/1.0 200 OK, Content-Length: 54, dòng trống
  S-->>C: 54 byte JSON
  S--xC: đóng connection
```

**Code.** Lưu thành `peek.py`. Server chạy trong một thread nền, còn hàm `send()` ghi byte thô vào socket.

```python
import functools, json, os, socket, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

# A folder with one file to serve
os.makedirs("site", exist_ok=True)
with open("site/orders.json", "w") as f:
    json.dump([{"id": 1, "amount": 10.0}, {"id": 2, "amount": 20.0}], f)

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):   # keep the terminal quiet
        pass

def start(port, handler):
    app = functools.partial(handler, directory="site")
    server = ThreadingHTTPServer(("127.0.0.1", port), app)
    threading.Thread(target=server.serve_forever, daemon=True).start()

def send(port, raw):
    with socket.create_connection(("127.0.0.1", port), timeout=2) as s:
        s.sendall(raw)
        data = b""
        while chunk := s.recv(4096):   # read until the server closes
            data += chunk
    return data

def show(label, data):
    print(label)
    for line in data.splitlines(keepends=True):
        print("  ", line)

start(8765, Handler)
request = b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\n\r\n"
show("REQUEST", request)
show("RESPONSE", send(8765, request))
```

**Output:**

```text
REQUEST
   b'GET /orders.json HTTP/1.1\r\n'
   b'Host: localhost\r\n'
   b'\r\n'
RESPONSE
   b'HTTP/1.0 200 OK\r\n'
   b'Server: SimpleHTTP/0.6 Python/3.13.12\r\n'
   b'Date: Sat, 26 Dec 2026 11:27:06 GMT\r\n'
   b'Content-type: application/json\r\n'
   b'Content-Length: 54\r\n'
   b'Last-Modified: Sat, 26 Dec 2026 11:27:06 GMT\r\n'
   b'\r\n'
   b'[{"id": 1, "amount": 10.0}, {"id": 2, "amount": 20.0}]'
```

**Để ý:** cả request chỉ có 3 dòng chữ, dòng nào cũng kết thúc bằng `\r\n`. `Content-Length: 54` khớp đúng body, vì chuỗi JSON dài 54 byte. Ta gửi `HTTP/1.1` nhưng server trả lời bằng `HTTP/1.0`. Bước 3 sẽ cho thấy chi tiết này quan trọng thế nào.

## 2. Đổi một dòng, nhận status khác

**Input.** Vẫn server cũ. Ba request chỉ khác nhau ở dòng đầu.

**Code.** Thêm vào `peek.py`:

```python
# Same server, three different requests: print only the first line back
for first_line in [b"GET /orders.json HTTP/1.1",
                   b"GET /nope.json HTTP/1.1",
                   b"POST /orders.json HTTP/1.1"]:
    reply = send(8765, first_line + b"\r\nHost: localhost\r\n\r\n")
    print(first_line, "->", reply.split(b"\r\n")[0])
```

**Output:**

```text
b'GET /orders.json HTTP/1.1' -> b'HTTP/1.0 200 OK'
b'GET /nope.json HTTP/1.1' -> b'HTTP/1.0 404 File not found'
b'POST /orders.json HTTP/1.1' -> b"HTTP/1.0 501 Unsupported method ('POST')"
```

**Để ý:** chữ số đầu cho biết bên nào phải sửa. `404` thuộc nhóm `4xx`: client hỏi một path không tồn tại, nên client phải đổi. `501` thuộc nhóm `5xx`: server không xử lý được `POST`, nên phía server phải đổi. Gửi lại y nguyên thì vẫn nhận đúng câu trả lời cũ.

## 3. Hai request trên cùng một connection

**Input.** Hai request viết liền nhau trên một socket. Ta gửi cho hai server: server mặc định ở port 8765 và một server đặt `HTTP/1.1` ở port 8766.

```mermaid
sequenceDiagram
  participant C as peek.py
  participant A as :8765 HTTP/1.0
  participant B as :8766 HTTP/1.1
  C->>A: GET /orders.json, rồi GET /orders.json
  A-->>C: 200 OK, 54 byte
  A--xC: đóng, bỏ qua request thứ hai
  C->>B: GET /orders.json, rồi GET /orders.json + Connection: close
  B-->>C: 200 OK, 54 byte
  B-->>C: 200 OK, 54 byte
  B--xC: đóng, vì client yêu cầu
```

**Code.** Thêm:

```python
# Two requests written back to back on ONE connection
two = (b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\n\r\n"
       b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")

class KeepAlive(Handler):
    protocol_version = "HTTP/1.1"   # default is "HTTP/1.0": one request, then close

start(8766, KeepAlive)
for port in (8765, 8766):
    reply = send(port, two)
    print(f"port {port}: {reply.count(b' 200 OK')} response(s) on 1 connection,",
          reply.split(b"\r\n")[0])
```

**Output:**

```text
port 8765: 1 response(s) on 1 connection, b'HTTP/1.0 200 OK'
port 8766: 2 response(s) on 1 connection, b'HTTP/1.1 200 OK'
```

**Để ý:** server `HTTP/1.0` lặng lẽ bỏ request thứ hai, không báo lỗi gì. Server `HTTP/1.1` trả lời cả hai trên cùng connection. Client biết response 1 kết thúc ở đâu nhờ đếm đủ số byte trong `Content-Length`. Dùng lại connection thì khỏi dựng TCP mới, vì vậy các HTTP client đều có connection pool.

## Lỗi hay gặp: quên dòng trống

Header chỉ kết thúc khi gặp một dòng trống. Thiếu dòng này, server cứ ngồi chờ thêm header.

```python
# BUG: no blank line after the last header
try:
    send(8765, b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\n")
except TimeoutError as e:
    print("client:", type(e).__name__, e)
```

**Output** (sau 2 giây):

```text
client: TimeoutError timed out
```

**Cách sửa:** kết thúc phần header bằng `\r\n\r\n`. Request treo mà không có status code nào thường là do server chưa thấy chỗ hết header.

## Tóm tắt

- HTTP request là chữ thường chạy trên socket: request line, các header, một dòng trống, rồi body nếu có.
- Chữ số đầu của status line cho biết ai phải sửa: `4xx` là client, `5xx` là server.
- Có keep-alive thì một connection chở nhiều request, và `Content-Length` đánh dấu chỗ hết mỗi body.

**Thử ngay:** gửi một request duy nhất tới port 8766 nhưng bỏ `Connection: close`. Đoán trước xem `send()` sẽ làm gì, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Phản hồi bắt đầu bằng `HTTP/1.1 503 Service Unavailable`. Bên nào cần xử lý trước?
2. Trên connection keep-alive, làm sao client biết response đầu tiên đã nhận đủ?
3. Vì sao port 8765 chỉ trả lời một trong hai request?

<details><summary>Xem đáp án</summary>

1. Phía server. `5xx` nghĩa là server gặp sự cố. Client có thể thử lại sau, nhưng request của client không sai gì.
2. Client đọc header, thấy `Content-Length: 54`, rồi đọc đúng 54 byte nữa. Byte nào sau đó thuộc về response kế tiếp.
3. Mặc định `http.server` nói `HTTP/1.0`. Server đóng connection sau một response, nên không bao giờ đọc tới byte của request thứ hai.

</details>

**Đọc thêm:** trước khi các byte này lên đường, DNS phải đổi tên miền thành IP, còn với HTTPS thì TLS bọc socket lại. Mỗi chủ đề sẽ có bài riêng ở phần sau của series.

*Tiếp theo — Phần 7: Database: một index biến query chậm thành query nhanh.*
