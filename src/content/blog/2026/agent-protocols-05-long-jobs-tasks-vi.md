---
title: 'Job dài với Tasks extension'
description: 'Thêm tool export_orders chạy chậm vào MCP server của Phần 4. Server trả về task handle thay vì bắt client chờ, hai bên thương lượng extension io.modelcontextprotocol/tasks, client poll tasks/get tới khi job xong. Chỉ dùng Python stdlib, in trạng thái theo thời gian.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, tasks, extensions]
lang: vi
translationKey: agent-protocols-05-long-jobs-tasks
series: agent-protocols
part: 5
draft: true
---

Có tool chạy mất vài phút. Client không nên giữ một request mở lâu như vậy. Với Tasks extension, server trả ngay một task id, còn client tự hỏi lại kết quả sau. Bài này thêm tool `export_orders` chạy chậm vào shop server. Bạn cần sẵn `server.py` và `client.py` từ Phần 4.

## Bạn sẽ dựng được gì

Client gọi `export_orders` và nhận ngay một handle. Sau đó nó poll `tasks/get` mỗi 500 ms. Lần poll nào cũng in ra job đã chạy tới đâu:

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "export_orders", "arguments": {}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "task", "taskId": "eb99ac2a-0690-483d-a8de-6bd8d3b5b33a", "status": "working", "statusMessage": "exported 0 of 3 orders", "createdAt": "2026-12-26T11:36:08Z", "lastUpdatedAt": "2026-12-26T11:36:08Z", "ttlMs": 60000, "pollIntervalMs": 500, "_meta": "…"}}
…
t=0.5s  working    exported 0 of 3 orders
t=1.0s  working    exported 1 of 3 orders
t=1.5s  working    exported 2 of 3 orders
t=2.0s  completed  exported 3 of 3 orders
result: {'rows': 3, 'total': 133.7}
server exit code: 0
```

**Có gì mới (2026):** [changelog bản 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) đưa tasks ra khỏi core protocol, thành extension chính thức `io.modelcontextprotocol/tasks`. Client giờ poll bằng `tasks/get` thay cho `tasks/result` kiểu chặn chờ, và `tasks/list` bị bỏ.

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Extension** | Phần mở rộng tuỳ chọn, tên dạng `io.modelcontextprotocol/tasks`, khai trong `capabilities.extensions`. |
| **`CreateTaskResult`** | Result của `tools/call` có `resultType: "task"`. Đây là handle trỏ tới job. |
| **`Task`** | Gồm `taskId`, `status`, `statusMessage`, `createdAt`, `lastUpdatedAt`, `ttlMs`, `pollIntervalMs`. |
| **`tasks/get`** | Trả trạng thái task lúc này. Khi đã `completed`, kết quả của tool nằm trong `result`. |
| **Trạng thái kết thúc** | `completed`, `failed` hoặc `cancelled`. Tới đây task không đổi nữa. |

Cấu trúc message lấy từ [spec Tasks bản 2026-07-28](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md) và [trang thương lượng extension](https://modelcontextprotocol.io/extensions/overview#negotiation).

## 1. Server công bố extension, từ chối client không khai

**Input.** Ba đơn hàng của Phần 2 (42.5 + 18.0 + 73.2). Bản export giả vờ mỗi đơn tốn 0,6 giây, nên cả job chạy khoảng 1,8 giây.

**Code.** Trong `server.py`, đổi dòng import như dưới đây và nâng `SERVER_INFO` lên `"0.5.0"`:

```python
import base64, hashlib, hmac, json, os, sys, threading, time, uuid
from datetime import datetime, timezone
```

Đặt đoạn sau phía trên `tools_call()`. Thêm hai dòng đầu vào `tools_call()` để chuyển tên tool mới sang hàm mới, giống cách Phần 4 làm với `cancel_order`:

```python
TASKS_EXT = "io.modelcontextprotocol/tasks"
TASKS = {}                                # taskId -> task, in memory
TOOLS.append({"name": "export_orders",
              "description": "Export every order to a report (slow)",
              "inputSchema": {"type": "object", "properties": {}}})

def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def require_tasks(params):                # opt-in is per request
    if TASKS_EXT not in params["_meta"][CAPS].get("extensions", {}):
        raise RpcError(-32021, "Missing required client capability",
                       {"requiredCapabilities": {"extensions": {TASKS_EXT: {}}}})

def run_export(task):                     # the slow part, on its own thread
    total = 0.0
    for i, o in enumerate(ORDERS.values(), 1):
        time.sleep(0.6)                   # pretend each order takes a while
        total += o["total"]
        task.update(statusMessage=f"exported {i} of {len(ORDERS)} orders",
                    lastUpdatedAt=now())
    data = {"rows": len(ORDERS), "total": round(total, 2)}
    task.update(status="completed", lastUpdatedAt=now(),
                result=text(json.dumps(data), structuredContent=data, isError=False))

def export_orders(params):
    require_tasks(params)
    task = {"taskId": str(uuid.uuid4()), "status": "working",
            "statusMessage": f"exported 0 of {len(ORDERS)} orders",
            "createdAt": now(), "lastUpdatedAt": now(),
            "ttlMs": 60000, "pollIntervalMs": 500}
    TASKS[task["taskId"]] = task          # stored before we answer
    threading.Thread(target=run_export, args=(task,), daemon=True).start()
    return {"resultType": "task", **task}
```

Trong `server_discover()`, khai báo extension:

```python
            "capabilities": {"tools": {},
                             "extensions": {TASKS_EXT: {}}},
```

Trong `client.py`, đổi version thành `"0.5.0"`, bỏ `base64` khỏi dòng import. Thay toàn bộ phần sau `call()` bằng:

```python
d = call("server/discover")["result"]
print("server extensions:", d["capabilities"]["extensions"])
call("tools/call", name="export_orders", arguments={})

proc.stdin.close()
print("server exit code:", proc.wait())
```

**Output** (`python3 client.py`, capability vẫn như Phần 4):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {"_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "complete", "supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}, "extensions": {"io.modelcontextprotocol/tasks": {}}}, "instructions": "Look up shop orders by id, like A-1001.", "ttlMs": 3600000, "cacheScope": "public", "_meta": "…"}}
server extensions: {'io.modelcontextprotocol/tasks': {}}
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "export_orders", "arguments": {}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32021, "message": "Missing required client capability", "data": {"requiredCapabilities": {"extensions": {"io.modelcontextprotocol/tasks": {}}}}}}
server exit code: 0
```

**Để ý:** server hiểu Tasks, nhưng client chưa hề nói nó hiểu. Spec cấm server trả task cho client như vậy (MUST NOT). Vì thế tool này trả lỗi `-32021`, và `data` ghi rõ extension còn thiếu.

## 2. Nhận task handle thay vì kết quả

**Input.** Vòng đời mà handle sẽ đi qua. Job export không hỏi gì người dùng nên không ghé `input_required`:

```mermaid
stateDiagram-v2
  [*] --> working: tools/call trả taskId eb99…
  working --> working: xong 1/3 đơn, rồi 2/3
  working --> input_required: cần điền form
  input_required --> working: tasks/update
  working --> completed: rows 3, total 133.7
  working --> failed: lỗi JSON-RPC
  working --> cancelled: tasks/cancel
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

**Code.** Trong `client.py`, khai extension trong `META`:

```python
        "io.modelcontextprotocol/clientCapabilities": {
            "elicitation": {"form": {}},
            "extensions": {"io.modelcontextprotocol/tasks": {}}}}
```

Thay các lệnh gọi của Bước 1 bằng một lệnh gọi in dạng thô:

```python
r = call("tools/call", raw=True, name="export_orders", arguments={})
print("resultType:", r["result"]["resultType"], "| status:", r["result"]["status"])
```

**Output:**

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "export_orders", "arguments": {}, "_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": {"name": "shop-client", "version": "0.5.0"}, "io.modelcontextprotocol/clientCapabilities": {"elicitation": {"form": {}}, "extensions": {"io.modelcontextprotocol/tasks": {}}}}}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "task", "taskId": "e7f83bc2-f76c-4be2-9a3a-9b3338cbb756", "status": "working", "statusMessage": "exported 0 of 3 orders", "createdAt": "2026-12-26T11:36:16Z", "lastUpdatedAt": "2026-12-26T11:36:16Z", "ttlMs": 60000, "pollIntervalMs": 500, "_meta": {"io.modelcontextprotocol/serverInfo": {"name": "shop-server", "version": "0.5.0"}}}}
resultType: task | status: working
server exit code: 0
```

**Để ý:** reply về chỉ sau vài mili giây, còn việc export vẫn chạy trong một thread. Task đã nằm trong `TASKS` trước khi reply được ghi ra. Spec đòi `tasks/get` với id đó phải dùng được ngay.

## 3. Poll tasks/get tới khi job xong

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · tools/call export_orders
  S-->>C: resultType "task" · taskId eb99… · pollIntervalMs 500
  Note over C: ngủ 500 ms
  C->>S: id 2 · tasks/get eb99…
  S-->>C: working · "exported 0 of 3 orders"
  C->>S: id 3, 4 · tasks/get eb99…
  S-->>C: working · "1 of 3", rồi "2 of 3"
  C->>S: id 5 · tasks/get eb99…
  S-->>C: completed · result.structuredContent rows 3, total 133.7
```

**Code.** Trong `server.py`, thêm handler và đăng ký nó trong `METHODS`:

```python
def tasks_get(params):
    require_tasks(params)
    task = TASKS.get(params.get("taskId"))
    if task is None:
        raise RpcError(-32602, "Failed to retrieve task: Task not found")
    return dict(task)                     # handle() adds resultType "complete"

METHODS = {"server/discover": server_discover,
           "tools/list": tools_list, "tools/call": tools_call,
           "tasks/get": tasks_get}
```

Trong `client.py`, thêm `time` vào dòng import. Cho `call()` thêm tham số `quiet=False`, bật lên thì bỏ qua cả hai dòng `print`. Rồi thay lệnh gọi của Bước 2:

```python
TERMINAL = ("completed", "failed", "cancelled")

def wait_task(task):                      # poll until a terminal status
    t0, polls = time.monotonic(), 0
    while task["status"] not in TERMINAL:
        time.sleep(task.get("pollIntervalMs", 1000) / 1000)
        task = call("tasks/get", quiet=polls > 0, taskId=task["taskId"])["result"]
        polls += 1
        print(f"t={time.monotonic() - t0:.1f}s  {task['status']:<9}  {task['statusMessage']}")
    return task

r = call("tools/call", name="export_orders", arguments={})
res = r["result"]
if res["resultType"] == "task":           # a handle, not the answer yet
    res = wait_task(res)["result"]
print("result:", res["structuredContent"])
```

**Output** (đã cắt các dòng của lệnh gọi tool):

```text
…
--> {"jsonrpc": "2.0", "id": 2, "method": "tasks/get", "params": {"taskId": "eb99ac2a-0690-483d-a8de-6bd8d3b5b33a", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": {"resultType": "complete", "taskId": "eb99ac2a-0690-483d-a8de-6bd8d3b5b33a", "status": "working", "statusMessage": "exported 0 of 3 orders", "createdAt": "2026-12-26T11:36:08Z", "lastUpdatedAt": "2026-12-26T11:36:08Z", "ttlMs": 60000, "pollIntervalMs": 500, "_meta": "…"}}
t=0.5s  working    exported 0 of 3 orders
t=1.0s  working    exported 1 of 3 orders
t=1.5s  working    exported 2 of 3 orders
t=2.0s  completed  exported 3 of 3 orders
result: {'rows': 3, 'total': 133.7}
server exit code: 0
```

**Để ý:** `tasks/get` trả `resultType: "complete"`. Đó là result bình thường của chính method này, chỉ reply của `tools/call` mới mang `"task"`. Client đọc lại `pollIntervalMs` ở mỗi lần poll, vì server có thể đổi giá trị này (MAY).

## Lỗi hay gặp: tưởng handle là kết quả

Một client viết cho Phần 4 gọi tool rồi đọc kết quả ngay:

```python
r = call("tools/call", name="export_orders", arguments={})
print("result:", r["result"]["structuredContent"])   # BUG: assumes the answer is here
```

**Output:**

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "export_orders", "arguments": {}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "task", "taskId": "4e4b0950-42ce-4c1f-b628-458f1e533d17", "status": "working", "statusMessage": "exported 0 of 3 orders", "createdAt": "2026-12-26T11:35:49Z", "lastUpdatedAt": "2026-12-26T11:35:49Z", "ttlMs": 60000, "pollIntervalMs": 500, "_meta": "…"}}
Traceback (most recent call last):
  …
KeyError: 'structuredContent'
```

Server tự quyết theo từng request có tạo task hay không. Cùng một tool có thể trả về một trong hai dạng. **Cách sửa:** lần nào cũng rẽ nhánh theo `resultType`, như Bước 3. Client đã khai extension thì phải xử lý được cả hai dạng (MUST).

## Tóm tắt

- Hai bên cùng opt-in qua `capabilities.extensions`: server khai trong `server/discover`, client khai trong `clientCapabilities` của từng request.
- `tools/call` chạy lâu sẽ trả `resultType: "task"` kèm `taskId`. Task được lưu trước khi reply đi ra.
- Client poll `tasks/get` theo `pollIntervalMs` tới khi gặp `completed`, `failed` hoặc `cancelled`, rồi đọc `result`.

**Thử ngay:** sau dòng `print("result: …")`, thêm `call("tasks/get", taskId="A-1002")`. Đoán trước mã lỗi và message, rồi mới chạy.

## Tự kiểm tra

1. Job export chạy xong nhưng result của tool có `isError: true`. Task là `completed` hay `failed`?
2. Client khai extension trong `tools/call` nhưng quên khai trong `tasks/get`. Server trả về gì?
3. Vì sao server phải lưu task trước khi reply?

<details><summary>Xem đáp án</summary>

1. `completed`, và result có `isError: true` nằm trong `result`. `failed` chỉ dành cho lỗi JSON-RPC, lỗi đó nằm trong `error`.
2. `-32021`. Opt-in tính theo từng request. Spec bắt server trả lỗi này cho `tasks/get` từ client không khai extension (MUST).
3. Client có thể poll ngay khi cầm id trong tay. Spec đòi `tasks/get` với `taskId` vừa trả phải tìm thấy task. Nhờ vậy client không phải đoán task đã tồn tại chưa.

</details>

**Đọc thêm:** task cũng có thể dừng ở `input_required` và nhận câu trả lời qua `tasks/update`, giống vòng lặp của Phần 4 nhưng diễn ra giữa chừng job. Bài cũng bỏ qua `tasks/cancel`, `notifications/tasks` đẩy qua `subscriptions/listen`, và header `Mcp-Name` để định tuyến trên HTTP. Kho lưu task bền, sống sót qua lần restart, cũng để dành.

*Bài tiếp theo — Phần 6: Cache tools/list và prompt cache.*
