---
title: 'Your First MCP Server: tools/list and tools/call'
description: 'Turn the Part 1 JSON-RPC server into a stateless MCP server that follows the 2026-07-28 spec: one order-lookup tool, advertised by tools/list and run by tools/call. Python stdlib only, every message printed.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, tools, json-rpc]
lang: en
translationKey: agent-protocols-02-first-mcp-server
series: agent-protocols
part: 2
draft: true
---

An MCP server tells a client which tools it has, then runs them on request. You will add both methods to the Part 1 server. The result is one order-lookup tool that any MCP client could call. You need the `server.py` and `client.py` from Part 1.

## What you will build

The same subprocess setup as Part 1, now speaking MCP. The client asks for the tool list, calls the tool, and then makes two mistakes on purpose. The request 1 lines are trimmed here; Step 1 shows them:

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

**New in 2026:** the [2026-07-28 revision](https://modelcontextprotocol.io/specification/2026-07-28/changelog) made MCP stateless and dropped the `initialize` handshake. Every request carries its protocol version and client capabilities in `_meta`, and every result carries a `resultType`.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Tool** | A named function the server exposes: `name`, `description`, and an `inputSchema` (JSON Schema). |
| **`tools/list`** | Returns the tools. The result also carries the cache hints `ttlMs` and `cacheScope`. |
| **`tools/call`** | Runs one tool: `params` holds `name` and `arguments`. |
| **`_meta`** | Request metadata. `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities` are required. |
| **`isError`** | `true` means the tool ran and failed. The model reads the text and can retry. |

Field names come from the [tools page of the spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) and the [`_meta` section](https://modelcontextprotocol.io/specification/2026-07-28/basic/index#_meta).

## 1. Advertise one tool with tools/list

**Input.** The shop data the tool will serve, three orders:

| order_id | customer | total | status |
|---|---|---|---|
| A-1001 | Linh | 42.5 | shipped |
| A-1002 | Minh | 18.0 | packing |
| A-1003 | Ha | 73.2 | delivered |

**Code.** Replace `server.py`. The line loop and the parse-error branch are Part 1's. Three things are new: a `_meta` check, an `RpcError` for protocol errors, and the `resultType` plus `serverInfo` that wrap every result.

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

Then replace `client.py`. `call()` from Part 1 now adds `META` to every request. `short()` replaces each `_meta` block with `"…"` so later lines fit on screen; `raw=True` prints the real line.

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

**Notice:** the client sent no handshake first. The version, client name and capabilities ride inside the request itself, and the server names itself inside the result.

## 2. Run the tool with tools/call

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · tools/list · _meta {protocolVersion: "2026-07-28", ...}
  S-->>C: id 1 · resultType "complete" · tools [get_order] · ttlMs 300000
  C->>S: id 2 · tools/call · name "get_order" · arguments {order_id: "A-1002"}
  S-->>C: id 2 · structuredContent {status: "packing", total: 18.0} · isError false
```

**Code.** In `server.py`, add `tools_call` above `METHODS` and register it:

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

At the end of `client.py`:

```python
# Step 2: call the tool the server just advertised
r = call("tools/call", name="get_order", arguments={"order_id": "A-1002"})
print("status:", r["result"]["structuredContent"]["status"])
```

**Output** (last three lines):

```text
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": {"resultType": "complete", "content": [{"type": "text", "text": "{\"order_id\": \"A-1002\", \"customer\": \"Minh\", \"total\": 18.0, \"status\": \"packing\"}"}], "structuredContent": {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}, "isError": false, "_meta": "…"}}
status: packing
```

**Notice:** the order appears twice. `structuredContent` is for code, and the same JSON as a `text` block is for clients that only read `content`, which the spec recommends.

## 3. Two kinds of failure

```mermaid
flowchart LR
  R["tools/call request"] --> M{"_meta has version + capabilities?"}
  M -- "no" --> E1["error -32602: Missing _meta"]
  M -- "yes" --> T{"name == get_order?"}
  T -- "cancel_order" --> E2["error -32602: Unknown tool"]
  T -- "get_order" --> O{"order_id in ORDERS?"}
  O -- "A-9999" --> E3["result, isError true: No order A-9999"]
  O -- "A-1002" --> OK["result, isError false: packing"]
```

**Code.** Add to the end of `client.py`:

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

**Notice:** a bad order id is a `result` with `isError: true`, so its text goes back to the model. An unknown tool name is a JSON-RPC `error`. The spec calls these tool execution errors and protocol errors.

## Common mistake: forgetting `_meta`

Part 1's `call()` had no `_meta`. Delete the `params["_meta"] = META` line and run again:

```python
    # BUG: forgot params["_meta"] = META
```

**Output** (traceback trimmed):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
<-- {"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "Missing _meta: io.modelcontextprotocol/protocolVersion"}}
Traceback (most recent call last):
…
KeyError: 'result'
```

The spec calls a request without the required `_meta` fields malformed, and the server MUST answer `-32602`. **Fix:** put `_meta` on every request, not only the first one. Each request has to stand alone.

## Recap

- `tools/list` returns tool definitions plus `ttlMs` and `cacheScope`. `tools/call` takes `name` and `arguments`.
- Every request carries `protocolVersion` and `clientCapabilities` in `_meta`. Every result carries `resultType`.
- A failure the model can fix is a result with `isError: true`. A broken request is a JSON-RPC error.

**Try it:** call `get_order` with `"order_id": "a-1002"` (lowercase). Predict whether you get `result` or `error`, then run it.

## Check yourself

1. Request 2 omits `_meta`, though request 1 sent it on the same pipe. What does the server reply, and why?
2. A client caches the tool list from request 1. How long can it treat that list as fresh?
3. Why is "No order A-9999" a result and not a JSON-RPC error?

<details><summary>See answers</summary>

1. Error `-32602`, `Missing _meta: ...`. The server keeps no state between requests, so request 1 tells it nothing about request 2.
2. 300000 ms, five minutes, from `ttlMs`.
3. The request itself was valid and the tool ran. The text tells the model how to fix its arguments, and the spec says clients SHOULD pass tool execution errors to the model.

</details>

**Read more:** `server/discover` and the `-32022` unsupported-version error come in Part 3. Paging with `nextCursor`, output schemas and `notifications/tools/list_changed` are left out here.

*Next up — Part 3: Discovery and Version Negotiation.*
