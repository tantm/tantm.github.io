---
title: 'MCP server đầu tiên: tools/list và tools/call'
description: 'Nâng server JSON-RPC của Phần 1 thành một MCP server stateless theo spec 2026-07-28: một tool tra cứu đơn hàng, khai báo qua tools/list và chạy qua tools/call. Chỉ dùng Python stdlib, in ra mọi message.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, tools, json-rpc]
lang: vi
translationKey: agent-protocols-02-first-mcp-server
series: agent-protocols
part: 2
draft: true
---

MCP server làm hai việc: báo cho client biết nó có những tool nào, rồi chạy tool khi được gọi. Bài này gắn cả hai method vào server của Phần 1. Kết quả là một tool tra đơn hàng mà MCP client nào cũng gọi được. Bạn cần sẵn `server.py` và `client.py` từ Phần 1.

## Bạn sẽ dựng được gì

Vẫn là client chạy server thành subprocess như Phần 1, nhưng giờ hai bên nói MCP. Client xin danh sách tool, gọi tool, rồi cố tình gọi sai hai lần. Hai dòng của request 1 được cắt bớt ở đây, Bước 1 in đủ:

```text
…
tools: ['get_order']
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": {"resultType": "complete", "content": [{"type": "text", "text": "{\"order_id\": \"A-1002\", \"customer\": \"Minh\", \"total\": 18.0, \"status\": \"packing\"}"}], "structuredContent": {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}, "isError": false, "_meta": "…"}}
status: packing
--> {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-9999"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "result": {"resultType": "complete", "content": [{"type": "text", "text": "No order A-9999. Ids look like A-1001."}], "isError": true, "_meta": "…"}}
--> {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 4, "error": {"code": -32602, "message": "Unknown tool: cancel_order"}}
server exit code: 0
```

**Có gì mới (2026):** [bản 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) biến MCP thành stateless và bỏ bước bắt tay `initialize`. Request nào cũng tự mang protocol version và client capabilities trong `_meta`. Result nào cũng có trường `resultType`.

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Tool** | Một hàm có tên do server cung cấp, gồm `name`, `description` và `inputSchema` (JSON Schema). |
| **`tools/list`** | Trả về danh sách tool, kèm hai gợi ý cache là `ttlMs` và `cacheScope`. |
| **`tools/call`** | Chạy một tool. `params` chứa `name` và `arguments`. |
| **`_meta`** | Metadata của request. Bắt buộc có `io.modelcontextprotocol/protocolVersion` và `io.modelcontextprotocol/clientCapabilities`. |
| **`isError`** | `true` nghĩa là tool đã chạy nhưng thất bại. Model đọc text lỗi rồi thử lại được. |

Tên các trường lấy từ [trang tools của spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) và [mục `_meta`](https://modelcontextprotocol.io/specification/2026-07-28/basic/index#_meta).

## 1. Khai báo một tool qua tools/list

**Input.** Dữ liệu cửa hàng mà tool sẽ trả về, gồm ba đơn:

| order_id | customer | total | status |
|---|---|---|---|
| A-1001 | Linh | 42.5 | shipped |
| A-1002 | Minh | 18.0 | packing |
| A-1003 | Ha | 73.2 | delivered |

**Code.** Thay nội dung `server.py`. Vòng đọc từng dòng và nhánh parse error giữ nguyên từ Phần 1. Có ba chỗ mới: kiểm tra `_meta`, class `RpcError` cho protocol error, và phần bọc mọi result bằng `resultType` cùng `serverInfo`.

```python
import json, sys

ORDERS = {"A-1001": {"customer": "Linh", "total": 42.5, "status": "shipped"},
          "A-1002": {"customer": "Minh", "total": 18.0, "status": "packing"},
          "A-1003": {"customer": "Ha", "total": 73.2, "status": "delivered"}}
TOOLS = [{"name": "get_order",
          "description": "Get the status and total of one order",
          "inputSchema": {"type": "object",
                          "properties": {"order_id": {"type": "string"}},
                          "required": ["order_id"]}}]
SERVER_INFO = {"name": "shop-server", "version": "0.2.0"}
REQUIRED_META = ["io.modelcontextprotocol/protocolVersion",
                 "io.modelcontextprotocol/clientCapabilities"]

class RpcError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code

def tools_list(params):
    return {"tools": TOOLS, "ttlMs": 300000, "cacheScope": "public"}

METHODS = {"tools/list": tools_list}

def handle(line):
    try:
        msg = json.loads(line)
    except json.JSONDecodeError:
        return {"jsonrpc": "2.0", "id": None,
                "error": {"code": -32700, "message": "Parse error"}}
    if "id" not in msg:
        return None                       # notification: never reply
    reply = {"jsonrpc": "2.0", "id": msg["id"]}
    fn = METHODS.get(msg.get("method"))
    params = msg.get("params", {})
    meta = params.get("_meta", {})
    try:
        if fn is None:
            raise RpcError(-32601, "Method not found")
        missing = [k for k in REQUIRED_META if k not in meta]
        if missing:                       # stateless: every request says who it is
            raise RpcError(-32602, f"Missing _meta: {missing[0]}")
        result = fn(params)
    except RpcError as e:
        reply["error"] = {"code": e.code, "message": str(e)}
        return reply
    reply["result"] = {"resultType": "complete", **result,
                       "_meta": {"io.modelcontextprotocol/serverInfo": SERVER_INFO}}
    return reply

for line in sys.stdin:                    # one JSON message per line
    reply = handle(line)
    if reply is not None:
        print(json.dumps(reply), flush=True)
    print(f"[server] handled {line.strip()[:40]}", file=sys.stderr)
```

Tiếp theo, thay nội dung `client.py`. Hàm `call()` của Phần 1 giờ tự gắn `META` vào mọi request. Hàm `short()` thay khối `_meta` bằng `"…"` để các dòng sau đọc vừa màn hình. Khi gọi với `raw=True`, client in nguyên dòng thật.

```python
import json, subprocess, sys

proc = subprocess.Popen([sys.executable, "server.py"], text=True,
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL)
META = {"io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": {"name": "shop-client",
                                               "version": "0.2.0"},
        "io.modelcontextprotocol/clientCapabilities": {}}
next_id = 0

def short(msg):                           # hide _meta so lines fit on screen
    s = json.dumps(msg)
    for part in ("params", "result"):
        if "_meta" in msg.get(part, {}):
            s = s.replace(json.dumps(msg[part]["_meta"]), '"…"')
    return s

def call(method, raw=False, **params):
    global next_id
    next_id += 1
    params["_meta"] = META                # sent on every request
    msg = {"jsonrpc": "2.0", "id": next_id, "method": method, "params": params}
    line = json.dumps(msg)
    print("-->", line if raw else short(msg))
    proc.stdin.write(line + "\n")
    proc.stdin.flush()
    reply = json.loads(proc.stdout.readline())
    print("<--", json.dumps(reply) if raw else short(reply))
    assert reply["id"] == next_id         # match reply to request
    return reply

tools = call("tools/list", raw=True)["result"]["tools"]
print("tools:", [t["name"] for t in tools])
```

**Output** (`python3 client.py`):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": {"name": "shop-client", "version": "0.2.0"}, "io.modelcontextprotocol/clientCapabilities": {}}}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "complete", "tools": [{"name": "get_order", "description": "Get the status and total of one order", "inputSchema": {"type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}}], "ttlMs": 300000, "cacheScope": "public", "_meta": {"io.modelcontextprotocol/serverInfo": {"name": "shop-server", "version": "0.2.0"}}}}
tools: ['get_order']
```

**Để ý:** client không bắt tay gì trước. Version, tên client và capabilities nằm ngay trong request, còn server tự xưng tên trong result.

## 2. Chạy tool qua tools/call

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · tools/list · _meta {protocolVersion: "2026-07-28", ...}
  S-->>C: id 1 · resultType "complete" · tools [get_order] · ttlMs 300000
  C->>S: id 2 · tools/call · name "get_order" · arguments {order_id: "A-1002"}
  S-->>C: id 2 · structuredContent {status: "packing", total: 18.0} · isError false
```

**Code.** Trong `server.py`, thêm hàm `tools_call` ngay trên `METHODS` rồi đăng ký nó:

```python
def tools_call(params):
    if params.get("name") != "get_order":
        raise RpcError(-32602, f"Unknown tool: {params.get('name')}")
    oid = params.get("arguments", {}).get("order_id")
    if oid not in ORDERS:                 # tool error: the model can fix this
        return {"content": [{"type": "text",
                             "text": f"No order {oid}. Ids look like A-1001."}],
                "isError": True}
    data = {"order_id": oid, **ORDERS[oid]}
    return {"content": [{"type": "text", "text": json.dumps(data)}],
            "structuredContent": data, "isError": False}

METHODS = {"tools/list": tools_list, "tools/call": tools_call}
```

Thêm vào cuối `client.py`:

```python
# Step 2: call the tool the server just advertised
r = call("tools/call", name="get_order", arguments={"order_id": "A-1002"})
print("status:", r["result"]["structuredContent"]["status"])
```

**Output** (ba dòng cuối):

```text
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": {"resultType": "complete", "content": [{"type": "text", "text": "{\"order_id\": \"A-1002\", \"customer\": \"Minh\", \"total\": 18.0, \"status\": \"packing\"}"}], "structuredContent": {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}, "isError": false, "_meta": "…"}}
status: packing
```

**Để ý:** đơn hàng xuất hiện hai lần. `structuredContent` dành cho code đọc. Bản JSON y hệt trong khối `text` dành cho client chỉ đọc `content`, đúng như spec khuyên.

## 3. Hai kiểu thất bại

```mermaid
flowchart LR
  R["request tools/call"] --> M{"_meta có version + capabilities?"}
  M -- "không" --> E1["error -32602: Missing _meta"]
  M -- "có" --> T{"name là get_order?"}
  T -- "cancel_order" --> E2["error -32602: Unknown tool"]
  T -- "get_order" --> O{"order_id có trong ORDERS?"}
  O -- "A-9999" --> E3["result, isError true: No order A-9999"]
  O -- "A-1002" --> OK["result, isError false: packing"]
```

**Code.** Thêm vào cuối `client.py`:

```python
# Step 3: a wrong order id, then a tool that does not exist
call("tools/call", name="get_order", arguments={"order_id": "A-9999"})
call("tools/call", name="cancel_order", arguments={"order_id": "A-1002"})

proc.stdin.close()                        # EOF = "please shut down"
print("server exit code:", proc.wait())
```

**Output:**

```text
--> {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-9999"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "result": {"resultType": "complete", "content": [{"type": "text", "text": "No order A-9999. Ids look like A-1001."}], "isError": true, "_meta": "…"}}
--> {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 4, "error": {"code": -32602, "message": "Unknown tool: cancel_order"}}
server exit code: 0
```

**Để ý:** mã đơn sai vẫn trả về `result`, chỉ là có `isError: true`, nên text lỗi được chuyển cho model. Tên tool không tồn tại thì thành `error` của JSON-RPC. Spec gọi hai loại này là tool execution error và protocol error.

## Lỗi hay gặp: quên `_meta`

Hàm `call()` ở Phần 1 không có `_meta`. Thử xoá dòng `params["_meta"] = META` rồi chạy lại:

```python
    # BUG: forgot params["_meta"] = META
```

**Output** (đã cắt bớt traceback):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
<-- {"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "Missing _meta: io.modelcontextprotocol/protocolVersion"}}
Traceback (most recent call last):
…
KeyError: 'result'
```

Theo spec, request thiếu các trường `_meta` bắt buộc là request hỏng, và server MUST trả `-32602`. **Cách sửa:** gắn `_meta` vào mọi request chứ không chỉ request đầu. Mỗi request phải tự đủ thông tin.

## Tóm tắt

- `tools/list` trả về định nghĩa tool kèm `ttlMs` và `cacheScope`. `tools/call` nhận `name` và `arguments`.
- Request nào cũng mang `protocolVersion` và `clientCapabilities` trong `_meta`. Result nào cũng có `resultType`.
- Lỗi mà model tự sửa được thì trả về result có `isError: true`. Request hỏng thì trả về error của JSON-RPC.

**Thử ngay:** gọi `get_order` với `"order_id": "a-1002"` (chữ thường). Đoán trước xem bạn nhận `result` hay `error`, rồi mới chạy.

## Tự kiểm tra

1. Request 2 không có `_meta`, dù request 1 trên cùng pipe đã gửi đủ. Server trả lời gì, vì sao?
2. Client cache danh sách tool lấy từ request 1. Danh sách đó được coi là còn mới trong bao lâu?
3. Vì sao "No order A-9999" là result chứ không phải error của JSON-RPC?

<details><summary>Xem đáp án</summary>

1. Error `-32602`, `Missing _meta: ...`. Server không giữ state giữa các request, nên request 1 không cho nó biết gì về request 2.
2. 300000 ms, tức năm phút, theo `ttlMs`.
3. Bản thân request hợp lệ và tool đã chạy. Text lỗi chỉ cho model cách sửa arguments. Spec cũng nói client SHOULD chuyển tool execution error cho model.

</details>

**Đọc thêm:** `server/discover` và lỗi `-32022` (version không hỗ trợ) nằm ở Phần 3. Bài này chưa nói tới phân trang bằng `nextCursor`, output schema và `notifications/tools/list_changed`.

*Bài tiếp theo — Phần 3: Discovery và thương lượng phiên bản.*
