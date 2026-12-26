---
title: 'Discovery và thương lượng phiên bản'
description: 'Thêm server/discover vào MCP server của Phần 2, từ chối protocol version không hỗ trợ bằng lỗi -32022, rồi cho client tự chọn version chung và gửi lại. Chỉ dùng Python stdlib, in ra mọi message.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, versioning, json-rpc]
lang: vi
translationKey: agent-protocols-03-discovery-version-negotiation
series: agent-protocols
part: 3
draft: true
---

MCP giờ không còn bước bắt tay. Vậy client biết server nói được version nào bằng cách nào? Bài này thêm `server/discover` vào shop server của Phần 2, cho server từ chối version lạ, và dạy client tự gỡ lỗi đó. Bạn cần sẵn `server.py` và `client.py` từ Phần 2.

## Bạn sẽ dựng được gì

Client hỏi server là ai. Sau đó nó gửi một request còn ghim version cũ, đọc lỗi trả về, rồi gửi lại bằng version cả hai bên cùng hiểu. Request 1 và trường `content` đã được cắt bớt:

```text
…
versions: ['2026-07-28'] | capabilities: ['tools']
instructions: Look up shop orders by id, like A-1001.
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2026-07-28"], "requested": "2025-11-25"}}}
retry: 2025-11-25 -> 2026-07-28
--> {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "result": {"resultType": "complete", "content": […], "structuredContent": {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}, "isError": false, "_meta": "…"}}
status: packing
server exit code: 0
```

**Có gì mới (2026):** [changelog bản 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) thêm `server/discover`, server nào cũng MUST cài. Lệch version thì server trả `UnsupportedProtocolVersionError`, mã `-32022` (các bản draft trước dùng `-32004`).

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **`server/discover`** | Trả về version, capabilities và danh tính của server. Không có param nào ngoài `_meta`. |
| **`supportedVersions`** | Các protocol version server chấp nhận. Client chọn một cái cho các request sau. |
| **`capabilities`** | Server có gì, ghi thành key: `tools`, `resources`, `prompts`, `extensions`. |
| **`-32022`** | `UnsupportedProtocolVersionError`. Trường `data` chứa `supported` và `requested`. |
| **Stateless / legacy** | Stateless: mỗi request tự mang `_meta` (từ 2026-07-28). Legacy: bắt tay bằng `initialize` (2025-11-25 trở về trước). |

Cấu trúc message lấy từ [trang discover](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) và [trang versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) của spec.

## 1. Hỏi server là ai

**Input.** Một request `server/discover` với `_meta` như mọi khi, không thêm gì khác.

**Code.** Trong `server.py`, nâng `SERVER_INFO` lên `"0.3.0"`, rồi thay dòng `METHODS`:

```python
SUPPORTED_VERSIONS = ["2026-07-28"]

def server_discover(params):
    return {"supportedVersions": SUPPORTED_VERSIONS,
            "capabilities": {"tools": {}},
            "instructions": "Look up shop orders by id, like A-1001.",
            "ttlMs": 3600000, "cacheScope": "public"}

METHODS = {"server/discover": server_discover,
           "tools/list": tools_list, "tools/call": tools_call}
```

Trong `client.py`, hàm `call()` nhận thêm tham số `version`. Sửa chữ ký hàm và dòng `_meta`, thêm `PV` ngay dưới `META`:

```python
PV = "io.modelcontextprotocol/protocolVersion"

def call(method, raw=False, version="2026-07-28", **params):
    ...
    params["_meta"] = {**META, PV: version}   # sent on every request
```

Xoá mọi dòng sau hàm `call()` và thay bằng:

```python
d = call("server/discover", raw=True)["result"]
print("versions:", d["supportedVersions"], "| capabilities:", list(d["capabilities"]))
print("instructions:", d["instructions"])

proc.stdin.close()
print("server exit code:", proc.wait())
```

**Output** (`python3 client.py`):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": {"name": "shop-client", "version": "0.3.0"}, "io.modelcontextprotocol/clientCapabilities": {}}}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "complete", "supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}}, "instructions": "Look up shop orders by id, like A-1001.", "ttlMs": 3600000, "cacheScope": "public", "_meta": {"io.modelcontextprotocol/serverInfo": {"name": "shop-server", "version": "0.3.0"}}}}
versions: ['2026-07-28'] | capabilities: ['tools']
instructions: Look up shop orders by id, like A-1001.
server exit code: 0
```

**Để ý:** `"tools": {}` là object rỗng nhưng vẫn có nghĩa "tôi có tool". Thiếu hẳn key mới là "không có". `ttlMs` bằng một giờ, nên client được cache nguyên câu trả lời này.

## 2. Từ chối version server không hiểu

```mermaid
flowchart LR
  R["tools/call, protocolVersion 2025-11-25"] --> F{"method có trong METHODS?"}
  F -- "initialize" --> E0["-32601 Method not found"]
  F -- "tools/call" --> M{"_meta đủ version + capabilities?"}
  M -- "thiếu" --> E1["-32602 Missing _meta"]
  M -- "đủ" --> V{"version nằm trong [2026-07-28]?"}
  V -- "2025-11-25" --> E2["-32022, supported [2026-07-28]"]
  V -- "2026-07-28" --> OK["chạy tool: status packing"]
```

**Code.** `RpcError` cần chỗ chứa `data`. Trong `server.py`:

```python
class RpcError(Exception):
    def __init__(self, code, message, data=None):
        super().__init__(message)
        self.code, self.data = code, data
```

Trong `handle()`, thêm bước kiểm tra version ngay sau bước kiểm tra thiếu `_meta`. Ở nhánh `except`, chép `data` vào reply:

```python
        requested = meta[REQUIRED_META[0]]
        if requested not in SUPPORTED_VERSIONS:
            raise RpcError(-32022, "Unsupported protocol version",
                           {"supported": SUPPORTED_VERSIONS,
                            "requested": requested})
        ...
        reply["error"] = {"code": e.code, "message": str(e)}
        if e.data is not None:
            reply["error"]["data"] = e.data
```

Trong `client.py`, chèn trước hai dòng tắt server một lời gọi từ file config cũ, vẫn ghim version 2025-11-25:

```python
call("tools/call", version="2025-11-25",
     name="get_order", arguments={"order_id": "A-1002"})
```

**Output** (chỉ các dòng mới):

```text
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2026-07-28"], "requested": "2025-11-25"}}}
```

**Để ý:** lỗi này mang sẵn cách sửa. `data.supported` nói rõ client nên gửi version nào. Spec bắt server MUST liệt kê các version đó.

## 3. Chọn version chung rồi gửi lại

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · server/discover · version 2026-07-28
  S-->>C: supportedVersions ["2026-07-28"] · capabilities {tools}
  C->>S: id 2 · tools/call A-1002 · version 2025-11-25
  S-->>C: error -32022 · supported ["2026-07-28"] · requested "2025-11-25"
  Note over C: version chung = 2026-07-28
  C->>S: id 3 · tools/call A-1002 · version 2026-07-28
  S-->>C: resultType "complete" · status "packing"
```

**Code.** Trong `client.py`, thay lời gọi của Bước 2 bằng một hàm bọc, gặp lỗi version thì thử lại đúng một lần:

```python
CLIENT_VERSIONS = ["2026-07-28", "2025-11-25"]   # newest first

def call_negotiated(method, version, **params):
    r = call(method, version=version, **params)
    err = r.get("error", {})
    if err.get("code") != -32022:         # only this code means "wrong version"
        return r
    common = [v for v in CLIENT_VERSIONS if v in err["data"]["supported"]]
    if not common:
        raise SystemExit(f"no common version, server has {err['data']['supported']}")
    print(f"retry: {version} -> {common[0]}")
    return call(method, version=common[0], **params)

r = call_negotiated("tools/call", "2025-11-25",
                    name="get_order", arguments={"order_id": "A-1002"})
print("status:", r["result"]["structuredContent"]["status"])
```

**Output** (chỉ các dòng mới, `content` đã cắt):

```text
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2026-07-28"], "requested": "2025-11-25"}}}
retry: 2025-11-25 -> 2026-07-28
--> {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "result": {"resultType": "complete", "content": […], "structuredContent": {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}, "isError": false, "_meta": "…"}}
status: packing
server exit code: 0
```

**Để ý:** lần gửi lại là một request mới, có `id` mới. Server không nhớ gì từ request 2, nên request 3 phải mang đủ thông tin lại từ đầu. Gọi `server/discover` trước là tuỳ chọn. Client có thể bỏ qua và xử lý `-32022` ngay tại chỗ, như đoạn code trên.

## Lỗi hay gặp: tưởng `-32022` là "server đời cũ"

Client nói được cả hai đời protocol phải đoán server là stateless hay legacy. Có một lối tắt dễ dụ: cứ gặp lỗi là coi như legacy, rồi quay về `initialize`:

```python
# BUG: any error is read as "old server", so fall back to initialize
r = call("tools/call", version="2025-11-25",
         name="get_order", arguments={"order_id": "A-1002"})
if "error" in r:
    call("initialize", version="2025-11-25", protocolVersion="2025-11-25")
```

**Output** (đã cắt các dòng discover):

```text
…
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2026-07-28"], "requested": "2025-11-25"}}}
--> {"jsonrpc": "2.0", "id": 3, "method": "initialize", "params": {"protocolVersion": "2025-11-25", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "error": {"code": -32601, "message": "Method not found"}}
server exit code: 0
```

Server stateless không có `initialize`. Kết cục client ôm hai lỗi và không lấy được đơn hàng nào. **Cách sửa:** nhận được `-32022` tức là server đã stateless, hãy gửi lại bằng một version trong `supported`. [Trang stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio#backward-compatibility) chỉ cho quay về `initialize` khi gặp lỗi khác hoặc bị timeout. Spec cũng cấm gắn việc quay về với một mã lỗi cố định.

## Tóm tắt

- `server/discover` trả về `supportedVersions`, `capabilities`, `instructions`, kèm `ttlMs` và `cacheScope`.
- Version lạ thì nhận `-32022`, trong đó có `data.supported` và `data.requested`. Server kiểm tra version ở mọi request.
- Client lấy phần giao giữa danh sách của mình và `supported`, rồi gửi lại một lần bằng request mới.

**Thử ngay:** đặt `CLIENT_VERSIONS = ["2025-11-25"]`. Đoán dòng cuối client in ra và exit code, rồi mới chạy.

## Tự kiểm tra

1. Một request có `protocolVersion: "1900-01-01"` nhưng thiếu `clientCapabilities`. Server trả lỗi nào trước?
2. Trên stdio, client hai đời probe bằng `server/discover` và nhận `-32601`. Server là stateless hay legacy?
3. Vì sao server khai `"tools": {}` vẫn được coi là có tool?

<details><summary>Xem đáp án</summary>

1. `-32602`, `Missing _meta: io.modelcontextprotocol/clientCapabilities`. Request hỏng bị chặn trước khi server kịp đọc version.
2. Legacy. Server nào theo bản 2026-07-28 cũng MUST cài `server/discover`. Lỗi không thuộc nhóm lỗi của bản 2026-07-28 thì quay về `initialize`.
3. Chỉ cần có key là đủ. Object rỗng chỉ có nghĩa là không kèm thiết lập phụ nào, ví dụ `listChanged`.

</details>

**Đọc thêm:** thương lượng extension qua `capabilities.extensions` sẽ quay lại cùng Tasks ở Phần 5. Bài này chưa nói tới luật của Streamable HTTP (header `MCP-Protocol-Version`, `400 Bad Request`) và lỗi `-32021` khi client thiếu capability.

*Bài tiếp theo — Phần 4: Khi server cần hỏi lại: input_required.*
