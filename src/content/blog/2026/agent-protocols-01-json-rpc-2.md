---
title: 'JSON-RPC 2.0 over stdio in 30 Lines'
description: 'Write a 25-line JSON-RPC 2.0 echo server, launch it as a subprocess, and print every raw request and response that crosses stdin and stdout. Python stdlib only.'
date: 2026-12-25
category: AI
tags: [agent-protocols, json-rpc, mcp, stdio]
lang: en
translationKey: agent-protocols-01-json-rpc-2
series: agent-protocols
part: 1
draft: true
---

This series builds the 2026 agent protocols yourself with the standard library: JSON-RPC, MCP, A2A agent cards, AG-UI event streams and SKILL.md. Part 1 is the layer under all of them. You will write a JSON-RPC echo server and talk to it through a pipe. You need basic Python.

## What you will build

A client starts `server.py` as a child process. It writes one JSON message per line to the child's stdin and reads replies from its stdout. This is the final output, every byte on the wire:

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

Why bother? **MCP messages are JSON-RPC.** The [MCP spec (2026-07-28)](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) says "MCP uses JSON-RPC to encode messages". Its [stdio transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) uses this same framing. Parts 2–6 put MCP methods on top of this exact server.

**New in 2026:** the 2026-07-28 revision dropped the `initialize` handshake. Every request now carries its protocol version in `_meta` ([changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)), so each line on the wire stands on its own.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Request** | `{"jsonrpc": "2.0", "method": ..., "params": ..., "id": ...}`. Only `jsonrpc` and `method` are required. |
| **Response** | Carries the request's `id` and exactly one of `result` or `error`, never both. |
| **Notification** | A request with no `id` member. The server must not reply. |
| **Error object** | `{"code": <integer>, "message": <string>}`, plus optional `data`. |
| **stdio framing** | One message per line. The message itself must not contain a raw newline. |

All rules come from the [JSON-RPC 2.0 specification](https://www.jsonrpc.org/specification).

## 1. The server: read a line, write a line

**Input.** One request line, piped in from the shell:

```bash
printf '%s\n' '{"jsonrpc": "2.0", "id": 1, "method": "echo", "params": {"text": "hello"}}' | python3 server.py
```

**Code.** Save this as `server.py`. `handle()` turns one line into one reply, or `None` for a notification.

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

**Notice:** two lines show in your terminal, but only the first went to stdout. The `[server]` log went to stderr, which the MCP stdio spec reserves for logs.

## 2. The client: launch the server as a subprocess

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py (child process)
  C->>S: stdin: {"id": 1, "method": "echo", "params": {"text": "hello"}}\n
  S-->>C: stdout: {"id": 1, "result": "hello"}\n
  C->>S: stdin: {"id": 2, ..., "text": "line one\\nline two"}\n
  S-->>C: stdout: {"id": 2, "result": "line one\\nline two"}\n
```

**Code.** Save this as `client.py` next to `server.py`. `call()` numbers each request and checks that the reply carries the same `id`.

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

**Notice:** the text had a real newline, yet each message stayed on one line. `json.dumps` writes it as the two characters `\n`, so the line framing holds.

## 3. Notifications and errors

**Code.** Add these lines to the end of `client.py`:

```python
# Step 3: a notification, a broken line, an unknown method
send(json.dumps({"jsonrpc": "2.0", "method": "log", "params": {"text": "hi"}}))
send('{"jsonrpc": "2.0", "id": 9, "method": ')
print("<--", proc.stdout.readline().strip())
call("shout", text="hello")

proc.stdin.close()                       # EOF = "please shut down"
print("server exit code:", proc.wait())
```

**Output:** the last six lines of the block in "What you will build".

```text
--> {"jsonrpc": "2.0", "method": "log", "params": {"text": "hi"}}
--> {"jsonrpc": "2.0", "id": 9, "method": 
<-- {"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}
--> {"jsonrpc": "2.0", "id": 3, "method": "shout", "params": {"text": "hello"}}
<-- {"jsonrpc": "2.0", "id": 3, "error": {"code": -32601, "message": "Method not found"}}
server exit code: 0
```

**Notice:**

① The notification got no reply. That is why the client uses `send()` and does not read.
② The server could not read the broken line's `id`, so the error carries `"id": null`.
③ Closing stdin ends the `for` loop, and the server exits with code 0.

## Common mistake: a debug `print()` on stdout

Drop `file=sys.stderr` from the last line of `server.py`:

```python
    print(f"[server] handled {line.strip()[:40]}")   # BUG: no file=sys.stderr
```

**Output** (traceback trimmed):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "echo", "params": {"text": "hello"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": "hello"}
--> {"jsonrpc": "2.0", "id": 2, "method": "echo", "params": {"text": "line one\nline two"}}
Traceback (most recent call last):
…
json.decoder.JSONDecodeError: Expecting value: line 1 column 2 (char 1)
```

The client read the log line from request 1 as the reply to request 2. **Fix:** stdout carries protocol messages only; every log goes to stderr. The MCP spec makes this a MUST.

## Recap

- A JSON-RPC message is one JSON object: `jsonrpc`, `method`, optional `params`, and an `id` when you want a reply.
- A response has the same `id` plus `result` or `error`. A notification has no `id` and gets no reply.
- Over stdio: one message per line on stdout, logs on stderr, and EOF on stdin means shut down.

**Try it:** add `"add": lambda p: p["a"] + p["b"]` to `METHODS` and call `call("add", a=2)`. Predict what the client prints, then run it. Then make the server reply with error `-32602` (Invalid params) instead.

## Check yourself

1. The client sends `{"jsonrpc": "2.0", "method": "echo", "params": {"text": "x"}}` with `send()`, then calls `proc.stdout.readline()`. What happens?
2. Why does the parse-error reply use `"id": null` instead of `9`?

<details><summary>See answers</summary>

1. It hangs. With no `id` this is a notification, the server never replies, and `readline()` waits forever.
2. The line was not valid JSON, so the server never read an `id` from it. The spec says the response `id` MUST be null when it cannot be detected.

</details>

**Read more:** JSON-RPC also allows batches, an array of requests in one message. The MCP stdio spec says each message is a single request, notification or response, so this series skips batches.

*Next up — Part 2: Your First MCP Server: tools/list and tools/call.*
