---
title: 'JSON-RPC 2.0 qua stdio trong 30 dòng'
description: 'Viết một echo server JSON-RPC 2.0 dài 25 dòng, chạy nó như subprocess và in ra từng request, response thô đi qua stdin, stdout. Chỉ dùng Python stdlib.'
date: 2026-12-25
category: AI
tags: [agent-protocols, json-rpc, mcp, stdio]
lang: vi
translationKey: agent-protocols-01-json-rpc-2
series: agent-protocols
part: 1
draft: true
---

Series này tự cài các giao thức agent năm 2026 bằng thư viện chuẩn: JSON-RPC, MCP, A2A agent card, AG-UI event stream và SKILL.md. Phần 1 làm tầng nằm dưới tất cả: một echo server JSON-RPC, nói chuyện với nó qua pipe. Bạn chỉ cần biết Python cơ bản.

## Bạn sẽ dựng được gì

Client khởi động `server.py` thành process con. Mỗi message JSON được ghi thành một dòng vào stdin của process con, còn reply thì đọc từ stdout của nó. Đây là output cuối bài, đủ từng byte đi trên dây:

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "echo", "params": {"text": "hello"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": "hello"}
--> {"jsonrpc": "2.0", "id": 2, "method": "echo", "params": {"text": "line one\nline two"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": "line one\nline two"}
--> {"jsonrpc": "2.0", "method": "log", "params": {"text": "hi"}}
--> {"jsonrpc": "2.0", "id": 9, "method": 
<-- {"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}
--> {"jsonrpc": "2.0", "id": 3, "method": "shout", "params": {"text": "hello"}}
<-- {"jsonrpc": "2.0", "id": 3, "error": {"code": -32601, "message": "Method not found"}}
server exit code: 0
```

Học cái này để làm gì? Vì **message của MCP chính là JSON-RPC**. [Spec MCP (2026-07-28)](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) ghi rõ "MCP uses JSON-RPC to encode messages". [Transport stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) của MCP cũng chia message theo dòng y như bài này. Từ Phần 2 tới Phần 6, ta gắn thêm method MCP lên đúng server này.

**Có gì mới (2026):** bản 2026-07-28 bỏ bước bắt tay `initialize`. Giờ request nào cũng tự mang protocol version trong `_meta` ([changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)), nên mỗi dòng trên dây tự đủ nghĩa.

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Request** | `{"jsonrpc": "2.0", "method": ..., "params": ..., "id": ...}`. Chỉ `jsonrpc` và `method` là bắt buộc. |
| **Response** | Mang đúng `id` của request, và có đúng một trong hai: `result` hoặc `error`. |
| **Notification** | Request không có trường `id`. Server không được trả lời. |
| **Error object** | `{"code": <số nguyên>, "message": <chuỗi>}`, có thể thêm `data`. |
| **stdio framing** | Mỗi dòng là một message. Trong message không được có ký tự xuống dòng thật. |

Các luật trên lấy từ [đặc tả JSON-RPC 2.0](https://www.jsonrpc.org/specification).

## 1. Server: đọc một dòng, ghi một dòng

**Input.** Một dòng request, đưa vào từ shell:

```bash
printf '%s\n' '{"jsonrpc": "2.0", "id": 1, "method": "echo", "params": {"text": "hello"}}' | python3 server.py
```

**Code.** Lưu thành `server.py`. Hàm `handle()` biến một dòng thành một reply, hoặc trả `None` nếu đó là notification.

```python
import json, sys

METHODS = {"echo": lambda params: params["text"]}

def handle(line):
    try:
        msg = json.loads(line)
    except json.JSONDecodeError:
        return {"jsonrpc": "2.0", "id": None,
                "error": {"code": -32700, "message": "Parse error"}}
    if "id" not in msg:
        return None                      # notification: never reply
    reply = {"jsonrpc": "2.0", "id": msg["id"]}
    fn = METHODS.get(msg.get("method"))
    if fn is None:
        reply["error"] = {"code": -32601, "message": "Method not found"}
    else:
        reply["result"] = fn(msg.get("params", {}))
    return reply

for line in sys.stdin:                   # one JSON message per line
    reply = handle(line)
    if reply is not None:
        print(json.dumps(reply), flush=True)
    print(f"[server] handled {line.strip()[:40]}", file=sys.stderr)
```

**Output:**

```text
{"jsonrpc": "2.0", "id": 1, "result": "hello"}
[server] handled {"jsonrpc": "2.0", "id": 1, "method": "e
```

**Để ý:** terminal hiện hai dòng, nhưng chỉ dòng đầu đi ra stdout. Dòng log `[server]` đi ra stderr. Spec stdio của MCP dành riêng stderr cho log.

## 2. Client: chạy server thành subprocess

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py (process con)
  C->>S: stdin: {"id": 1, "method": "echo", "params": {"text": "hello"}}\n
  S-->>C: stdout: {"id": 1, "result": "hello"}\n
  C->>S: stdin: {"id": 2, ..., "text": "line one\\nline two"}\n
  S-->>C: stdout: {"id": 2, "result": "line one\\nline two"}\n
```

**Code.** Lưu thành `client.py`, đặt cạnh `server.py`. Hàm `call()` đánh số từng request, rồi kiểm tra reply có mang cùng `id` không.

```python
import json, subprocess, sys

proc = subprocess.Popen([sys.executable, "server.py"], text=True,
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL)
next_id = 0

def send(line):
    print("-->", line)
    proc.stdin.write(line + "\n")
    proc.stdin.flush()

def call(method, **params):
    global next_id
    next_id += 1
    send(json.dumps({"jsonrpc": "2.0", "id": next_id,
                     "method": method, "params": params}))
    reply = json.loads(proc.stdout.readline())
    print("<--", json.dumps(reply))
    assert reply["id"] == next_id        # match reply to request
    return reply

call("echo", text="hello")
call("echo", text="line one\nline two")
```

**Output** (`python3 client.py`):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "echo", "params": {"text": "hello"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": "hello"}
--> {"jsonrpc": "2.0", "id": 2, "method": "echo", "params": {"text": "line one\nline two"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": "line one\nline two"}
```

**Để ý:** chuỗi thứ hai có ký tự xuống dòng thật, vậy mà message vẫn nằm gọn trên một dòng. `json.dumps` viết nó thành hai ký tự `\n`, nên cách chia theo dòng không bị vỡ.

## 3. Notification và lỗi

**Code.** Thêm mấy dòng này vào cuối `client.py`:

```python
# Step 3: a notification, a broken line, an unknown method
send(json.dumps({"jsonrpc": "2.0", "method": "log", "params": {"text": "hi"}}))
send('{"jsonrpc": "2.0", "id": 9, "method": ')
print("<--", proc.stdout.readline().strip())
call("shout", text="hello")

proc.stdin.close()                       # EOF = "please shut down"
print("server exit code:", proc.wait())
```

**Output:** chính là sáu dòng cuối của khối output ở đầu bài.

```text
--> {"jsonrpc": "2.0", "method": "log", "params": {"text": "hi"}}
--> {"jsonrpc": "2.0", "id": 9, "method": 
<-- {"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}
--> {"jsonrpc": "2.0", "id": 3, "method": "shout", "params": {"text": "hello"}}
<-- {"jsonrpc": "2.0", "id": 3, "error": {"code": -32601, "message": "Method not found"}}
server exit code: 0
```

**Để ý:**

① Notification không nhận được reply nào. Vì thế client gửi nó bằng `send()` và không đọc lại.
② Server không đọc được `id` của dòng hỏng, nên reply lỗi mang `"id": null`.
③ Đóng stdin làm vòng `for` kết thúc, server thoát với mã 0.

## Lỗi hay gặp: `print()` debug ra stdout

Bỏ `file=sys.stderr` ở dòng cuối của `server.py`:

```python
    print(f"[server] handled {line.strip()[:40]}")   # BUG: no file=sys.stderr
```

**Output** (đã cắt bớt traceback):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "echo", "params": {"text": "hello"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": "hello"}
--> {"jsonrpc": "2.0", "id": 2, "method": "echo", "params": {"text": "line one\nline two"}}
Traceback (most recent call last):
…
json.decoder.JSONDecodeError: Expecting value: line 1 column 2 (char 1)
```

Client đọc nhầm dòng log của request 1 thành reply của request 2. **Cách sửa:** stdout chỉ chở message của giao thức, log nào cũng đẩy ra stderr. Spec MCP ghi đây là MUST.

## Tóm tắt

- Một message JSON-RPC là một object JSON: `jsonrpc`, `method`, `params` (có thể bỏ), và `id` khi bạn cần reply.
- Response giữ nguyên `id` của request, kèm `result` hoặc `error`. Notification không có `id` và không được trả lời.
- Qua stdio: mỗi message một dòng trên stdout, log ra stderr, EOF ở stdin nghĩa là tắt server.

**Thử ngay:** thêm `"add": lambda p: p["a"] + p["b"]` vào `METHODS` rồi gọi `call("add", a=2)`. Đoán trước client sẽ in gì, sau đó mới chạy. Xong thì sửa server để trả lỗi `-32602` (Invalid params) thay vào đó.

## Tự kiểm tra

1. Client gửi `{"jsonrpc": "2.0", "method": "echo", "params": {"text": "x"}}` bằng `send()`, rồi gọi `proc.stdout.readline()`. Chuyện gì xảy ra?
2. Vì sao reply lỗi parse lại dùng `"id": null` chứ không phải `9`?

<details><summary>Xem đáp án</summary>

1. Client treo. Message không có `id` nên là notification, server không bao giờ trả lời, `readline()` chờ mãi.
2. Dòng đó không phải JSON hợp lệ, nên server chưa đọc được `id` nào. Spec quy định `id` của response MUST là null khi không xác định được.

</details>

**Đọc thêm:** JSON-RPC còn cho phép batch, tức một mảng nhiều request trong một message. Spec stdio của MCP quy định mỗi message chỉ là một request, notification hoặc response, nên series này bỏ qua batch.

*Bài tiếp theo — Phần 2: MCP server đầu tiên: tools/list và tools/call.*
