---
title: 'Long Jobs with the Tasks Extension'
description: 'Add a slow export_orders tool to the Part 4 MCP server that returns a task handle instead of blocking, negotiate the io.modelcontextprotocol/tasks extension, and poll tasks/get until the job completes. Python stdlib only, status printed over time.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, tasks, extensions]
lang: en
translationKey: agent-protocols-05-long-jobs-tasks
series: agent-protocols
part: 5
draft: true
---

Some tools take minutes, and a client should not sit on an open request that long. With the Tasks extension, the server answers at once with a task id and the client polls for the result. You will add a slow `export_orders` tool to the shop server. You need `server.py` and `client.py` from Part 4.

## What you will build

The client calls `export_orders`, gets a handle back right away, then polls `tasks/get` every 500 ms. Each poll prints how far the job got:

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

**New in 2026:** the [2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) moves tasks out of the core protocol into the official extension `io.modelcontextprotocol/tasks`. Polling with `tasks/get` replaces the blocking `tasks/result`, and `tasks/list` is gone.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Extension** | An optional add-on, named like `io.modelcontextprotocol/tasks`, declared under `capabilities.extensions`. |
| **`CreateTaskResult`** | A `tools/call` result with `resultType: "task"`. It is a handle to the job. |
| **`Task`** | `taskId`, `status`, `statusMessage`, `createdAt`, `lastUpdatedAt`, `ttlMs`, `pollIntervalMs`. |
| **`tasks/get`** | Returns the task now. Once `completed`, it carries the tool's result under `result`. |
| **Terminal status** | `completed`, `failed` or `cancelled`. After that the task never changes. |

Shapes come from the [Tasks spec for 2026-07-28](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md) and the [extension negotiation page](https://modelcontextprotocol.io/extensions/overview#negotiation).

## 1. Advertise the extension and refuse clients that skip it

**Input.** The three orders from Part 2 (42.5 + 18.0 + 73.2). The export pretends each order takes 0.6 s, so the job runs about 1.8 s.

**Code.** In `server.py`, change the imports to the line below and bump `SERVER_INFO` to `"0.5.0"`:

```python
import base64, hashlib, hmac, json, os, sys, threading, time, uuid
from datetime import datetime, timezone
```

Put this above `tools_call()`, and route the new name in its first two lines as Part 4 did for `cancel_order`:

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

In `server_discover()`, advertise the extension:

```python
            "capabilities": {"tools": {},
                             "extensions": {TASKS_EXT: {}}},
```

In `client.py`, set the version to `"0.5.0"`, drop `base64` from the imports, and replace everything after `call()` with:

```python
d = call("server/discover")["result"]
print("server extensions:", d["capabilities"]["extensions"])
call("tools/call", name="export_orders", arguments={})

proc.stdin.close()
print("server exit code:", proc.wait())
```

**Output** (`python3 client.py`, capabilities still Part 4's):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {"_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "complete", "supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}, "extensions": {"io.modelcontextprotocol/tasks": {}}}, "instructions": "Look up shop orders by id, like A-1001.", "ttlMs": 3600000, "cacheScope": "public", "_meta": "…"}}
server extensions: {'io.modelcontextprotocol/tasks': {}}
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "export_orders", "arguments": {}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32021, "message": "Missing required client capability", "data": {"requiredCapabilities": {"extensions": {"io.modelcontextprotocol/tasks": {}}}}}}
server exit code: 0
```

**Notice:** the server speaks Tasks, but the client never said it does. The spec says a server MUST NOT return a task to such a client. This tool fails with `-32021` and names the missing extension in `data`.

## 2. Get a task handle instead of an answer

**Input.** The lifecycle the handle will go through. The export never asks for input, so it skips `input_required`:

```mermaid
stateDiagram-v2
  [*] --> working: tools/call returns taskId eb99…
  working --> working: exported 1 of 3, then 2 of 3
  working --> input_required: needs a form
  input_required --> working: tasks/update
  working --> completed: rows 3, total 133.7
  working --> failed: JSON-RPC error
  working --> cancelled: tasks/cancel
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

**Code.** In `client.py`, declare the extension in `META`:

```python
        "io.modelcontextprotocol/clientCapabilities": {
            "elicitation": {"form": {}},
            "extensions": {"io.modelcontextprotocol/tasks": {}}}}
```

Replace the Step 1 calls with one raw call:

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

**Notice:** the reply came back in milliseconds, while the work goes on in a thread. The task is in `TASKS` before the reply is written, because the spec says a `tasks/get` for that id must already work.

## 3. Poll tasks/get until the job ends

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · tools/call export_orders
  S-->>C: resultType "task" · taskId eb99… · pollIntervalMs 500
  Note over C: sleep 500 ms
  C->>S: id 2 · tasks/get eb99…
  S-->>C: working · "exported 0 of 3 orders"
  C->>S: id 3, 4 · tasks/get eb99…
  S-->>C: working · "1 of 3", then "2 of 3"
  C->>S: id 5 · tasks/get eb99…
  S-->>C: completed · result.structuredContent rows 3, total 133.7
```

**Code.** In `server.py`, add the handler and register it in `METHODS`:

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

In `client.py`, add `time` to the imports and give `call()` a `quiet=False` argument that skips both `print` lines. Then replace the Step 2 call:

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

**Output** (the tool call lines are trimmed):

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

**Notice:** `tasks/get` answers with `resultType: "complete"`. It is an ordinary result of its own method, so only the `tools/call` reply says `"task"`. The client re-reads `pollIntervalMs` on every poll, since the server MAY change it.

## Common mistake: reading the handle as the answer

A client written for Part 4 calls the tool and reads the result straight away:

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

The server decides per request whether to make a task, so the same tool may return either shape. **Fix:** branch on `resultType` every time, as Step 3 does. A client that declares the extension MUST handle both.

## Recap

- Both sides opt in through `capabilities.extensions`: the server in `server/discover`, the client in each request's `clientCapabilities`.
- A long `tools/call` returns `resultType: "task"` with a `taskId`. The task is stored before that reply goes out.
- The client polls `tasks/get` at `pollIntervalMs` until `completed`, `failed` or `cancelled`, then reads `result`.

**Try it:** after the `print("result: …")` line, add `call("tasks/get", taskId="A-1002")`. Predict the error code and message, then run it.

## Check yourself

1. The export finishes but the tool result has `isError: true`. Is the task `completed` or `failed`?
2. A client declares the extension on `tools/call` but leaves it out of its `tasks/get`. What comes back?
3. Why must the server store the task before it replies?

<details><summary>See answers</summary>

1. `completed`, with the `isError: true` result under `result`. `failed` is only for a JSON-RPC error, and that error goes under `error`.
2. `-32021`. Opt-in is per request, and the spec says servers MUST return this error for `tasks/get` from a client that did not declare the extension.
3. The client may poll the moment it has the id. The spec says a `tasks/get` for a returned `taskId` must resolve, so the client never has to guess whether the task exists yet.

</details>

**Read more:** a task can also stop at `input_required` and take answers through `tasks/update`, the in-flight cousin of Part 4's loop. Also left out: `tasks/cancel`, push updates through `notifications/tasks` on `subscriptions/listen`, and the `Mcp-Name` header for HTTP routing. So is a durable task store that survives a restart.

*Next up — Part 6: Caching tools/list and Prompt-Cache Hits.*
