---
title: 'Discovery and Version Negotiation'
description: 'Add server/discover to the Part 2 MCP server, reject an unsupported protocol version with error -32022, and let the client pick a common version and retry. Python stdlib only, every message printed.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, versioning, json-rpc]
lang: en
translationKey: agent-protocols-03-discovery-version-negotiation
series: agent-protocols
part: 3
draft: true
---

MCP has no handshake now, so how does a client learn which versions a server speaks? You will add `server/discover` to the Part 2 shop server, make it refuse a version it does not know, and teach the client to recover. You need `server.py` and `client.py` from Part 2.

## What you will build

The client asks the server who it is. Then it sends a request pinned to an old version, reads the error, and retries with a version both sides speak. Request 1 and the `content` field are trimmed:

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

**New in 2026:** the [2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) adds `server/discover`, which servers MUST implement. A version mismatch now returns `UnsupportedProtocolVersionError`, code `-32022` (renumbered from `-32004` in earlier drafts).

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **`server/discover`** | Returns the server's versions, capabilities and identity. No params except `_meta`. |
| **`supportedVersions`** | The protocol versions the server accepts. The client picks one for later requests. |
| **`capabilities`** | What the server offers, as keys: `tools`, `resources`, `prompts`, `extensions`. |
| **`-32022`** | `UnsupportedProtocolVersionError`. Its `data` holds `supported` and `requested`. |
| **Stateless / legacy** | Stateless = per-request `_meta` (2026-07-28 on). Legacy = `initialize` handshake (2025-11-25 and earlier). |

Shapes come from the [discover page](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) and the [versioning page](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning).

## 1. Ask the server who it is

**Input.** One `server/discover` request with the usual `_meta`, nothing else.

**Code.** In `server.py`, bump `SERVER_INFO` to `"0.3.0"`, then replace the `METHODS` line:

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

In `client.py`, `call()` now takes a `version` argument. Change its signature and the `_meta` line, and add `PV` under `META`:

```python
PV = "io.modelcontextprotocol/protocolVersion"

def call(method, raw=False, version="2026-07-28", **params):
    ...
    params["_meta"] = {**META, PV: version}   # sent on every request
```

Replace everything after `call()` with:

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

**Notice:** `"tools": {}` is an empty object, yet it still means "I have tools". A missing key means "I don't". The `ttlMs` of one hour lets the client cache this whole answer.

## 2. Refuse a version the server does not speak

```mermaid
flowchart LR
  R["tools/call, protocolVersion 2025-11-25"] --> F{"method known?"}
  F -- "initialize" --> E0["-32601 Method not found"]
  F -- "tools/call" --> M{"_meta has version + capabilities?"}
  M -- "no" --> E1["-32602 Missing _meta"]
  M -- "yes" --> V{"version in [2026-07-28]?"}
  V -- "2025-11-25" --> E2["-32022, supported [2026-07-28]"]
  V -- "2026-07-28" --> OK["run tool: status packing"]
```

**Code.** `RpcError` needs room for `data`. In `server.py`:

```python
class RpcError(Exception):
    def __init__(self, code, message, data=None):
        super().__init__(message)
        self.code, self.data = code, data
```

In `handle()`, right after the missing-`_meta` check, add the version check. In the `except` branch, copy `data` into the reply:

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

In `client.py`, above the shutdown lines, send a call from an old config that still pins 2025-11-25:

```python
call("tools/call", version="2025-11-25",
     name="get_order", arguments={"order_id": "A-1002"})
```

**Output** (new lines only):

```text
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2026-07-28"], "requested": "2025-11-25"}}}
```

**Notice:** the error carries the fix. `data.supported` tells the client exactly what to send next. The spec says the server MUST list those versions.

## 3. Pick a common version and retry

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · server/discover · version 2026-07-28
  S-->>C: supportedVersions ["2026-07-28"] · capabilities {tools}
  C->>S: id 2 · tools/call A-1002 · version 2025-11-25
  S-->>C: error -32022 · supported ["2026-07-28"] · requested "2025-11-25"
  Note over C: common = 2026-07-28
  C->>S: id 3 · tools/call A-1002 · version 2026-07-28
  S-->>C: resultType "complete" · status "packing"
```

**Code.** Replace the Step 2 call in `client.py` with a wrapper that retries once:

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

**Output** (new lines only, `content` trimmed):

```text
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2026-07-28"], "requested": "2025-11-25"}}}
retry: 2025-11-25 -> 2026-07-28
--> {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "result": {"resultType": "complete", "content": […], "structuredContent": {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}, "isError": false, "_meta": "…"}}
status: packing
server exit code: 0
```

**Notice:** the retry is a new request with a new `id`. The server kept nothing from request 2, so request 3 must carry everything again. Calling `server/discover` first is optional. A client may skip it and handle `-32022` inline, as this code does.

## Common mistake: reading `-32022` as "old server"

A client that speaks both eras has to guess whether a server is stateless or legacy. A tempting shortcut treats any error as "legacy" and falls back to `initialize`:

```python
# BUG: any error is read as "old server", so fall back to initialize
r = call("tools/call", version="2025-11-25",
         name="get_order", arguments={"order_id": "A-1002"})
if "error" in r:
    call("initialize", version="2025-11-25", protocolVersion="2025-11-25")
```

**Output** (discover lines trimmed):

```text
…
<-- {"jsonrpc": "2.0", "id": 2, "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2026-07-28"], "requested": "2025-11-25"}}}
--> {"jsonrpc": "2.0", "id": 3, "method": "initialize", "params": {"protocolVersion": "2025-11-25", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "error": {"code": -32601, "message": "Method not found"}}
server exit code: 0
```

A stateless server has no `initialize`, so the client ends up with two errors and no order. **Fix:** `-32022` proves the server is stateless. Retry with a version from `supported`. The [stdio page](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio#backward-compatibility) says fall back to `initialize` only on any other error or a timeout, and never key the fallback to one specific code.

## Recap

- `server/discover` returns `supportedVersions`, `capabilities`, `instructions`, plus `ttlMs` and `cacheScope`.
- An unknown version gets `-32022` with `data.supported` and `data.requested`. The server checks the version on every request.
- The client intersects its own list with `supported` and retries once with a new request.

**Try it:** set `CLIENT_VERSIONS = ["2025-11-25"]`. Predict the last line the client prints and its exit code, then run it.

## Check yourself

1. A request has `protocolVersion: "1900-01-01"` but no `clientCapabilities`. Which error comes back first?
2. On stdio, a dual-era client probes with `server/discover` and gets `-32601`. Stateless or legacy?
3. Why does a server with `"tools": {}` still have tools?

<details><summary>See answers</summary>

1. `-32602`, `Missing _meta: io.modelcontextprotocol/clientCapabilities`. A malformed request fails before its version is read.
2. Legacy. Every 2026-07-28 server MUST implement `server/discover`. An error that is not a known 2026-07-28 error means fall back to `initialize`.
3. The key's presence is the signal. The empty object only means no extra settings, such as `listChanged`.

</details>

**Read more:** extension negotiation through `capabilities.extensions` returns with Tasks in Part 5. The Streamable HTTP rules (the `MCP-Protocol-Version` header, `400 Bad Request`) and `-32021` for a missing client capability are left out here.

*Next up — Part 4: When the Server Needs to Ask: input_required.*
