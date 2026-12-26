---
title: 'When the Server Needs to Ask: input_required'
description: 'Give the Part 3 MCP server a cancel_order tool that stops to ask the user for confirmation, have the client answer and retry, then sign requestState so a client cannot rewrite it. Python stdlib only, every round trip printed.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, elicitation, json-rpc]
lang: en
translationKey: agent-protocols-04-server-ask-input
series: agent-protocols
part: 4
draft: true
---

Some tools should not run until a person says yes. A stateless MCP server cannot hold a call open and wait, so it answers "I need input" and the client calls again. You will add a `cancel_order` tool that asks first. You need `server.py` and `client.py` from Part 3.

## What you will build

The client calls `cancel_order`, the server asks for a reason, a stand-in user answers, and the client retries. A forged retry is rejected first. Long lines are trimmed with `…`:

```text
…
<-- {"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "Invalid requestState: bad signature"}}
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": {"resultType": "input_required", "inputRequests": {"confirm": …}, "requestState": "eyJvcmRlcl9pZCI6ICJBLTEwMDIiLCAicmVmdW5kIjogMTguMCwgImV4cCI6IDE3OTgyODQ3NDR9.11f960f3dbb5bc94234a2f7de07f83bb", "_meta": "…"}}
form: Cancel A-1002 for Minh and refund 18.0?
user said: {"action": "accept", "content": {"reason": "ordered by mistake"}}
…
result: {'order_id': 'A-1002', 'status': 'cancelled', 'refund': 18.0, 'reason': 'ordered by mistake'}
server exit code: 0
```

**New in 2026:** the [2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) replaces server-initiated requests (`elicitation/create`, `sampling/createMessage`, `roots/list`) with [Multi Round-Trip Requests](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr). The server returns `resultType: "input_required"`, and the client sends `inputResponses` on a retry.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **`InputRequiredResult`** | A result with `resultType: "input_required"`. Allowed only on `tools/call`, `prompts/get`, `resources/read`. |
| **`inputRequests`** | A map from a server-chosen key to a request the client must fulfil, such as `elicitation/create`. |
| **`inputResponses`** | The client's answers, under the same keys, sent in `params` of the retry. |
| **`requestState`** | An opaque string the client echoes back unchanged. It is how a stateless server remembers. |
| **Form elicitation** | `elicitation/create` with `mode: "form"` and a flat `requestedSchema`. The answer has `action` and `content`. |

Shapes come from the [MRTR page](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr), the [tools page](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) and the [elicitation page](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation).

## 1. The server asks instead of acting

**Input.** Order `A-1002` (Minh, 18.0, `packing`) from the Part 2 table. Only a `packing` order can be cancelled.

```mermaid
flowchart LR
  R["tools/call cancel_order A-1002"] --> P{"status packing?"}
  P -- "A-1001 shipped" --> E0["isError: cannot be cancelled"]
  P -- "yes" --> C{"client has elicitation?"}
  C -- "clientCapabilities {}" --> E1["-32021"]
  C -- "yes" --> A{"inputResponses.confirm?"}
  A -- "none" --> Q["input_required, form + requestState"]
  A -- "accept, reason" --> OK["cancelled, refund 18.0"]
  A -- "decline" --> K["Kept A-1002"]
```

**Code.** In `server.py`, add `base64` to the imports and bump `SERVER_INFO` to `"0.4.0"`. Put this above `tools_call()`, and route the new name in its first two lines:

```python
TOOLS.append({"name": "cancel_order",
              "description": "Cancel an order that has not shipped yet",
              "inputSchema": TOOLS[0]["inputSchema"]})
CAPS = REQUIRED_META[1]

def pack(state):                          # Step 3 signs this
    return base64.urlsafe_b64encode(json.dumps(state).encode()).decode()

def unpack(blob):
    return json.loads(base64.urlsafe_b64decode(blob))

def text(msg, **extra):
    return {"content": [{"type": "text", "text": msg}], **extra}

def cancel_order(params):
    oid = params.get("arguments", {}).get("order_id")
    if ORDERS.get(oid, {}).get("status") != "packing":
        return text(f"{oid} cannot be cancelled.", isError=True)
    if "elicitation" not in params["_meta"][CAPS]:
        raise RpcError(-32021, "Server requires the elicitation capability for this request",
                       {"requiredCapabilities": {"elicitation": {}}})
    answer = params.get("inputResponses", {}).get("confirm")
    if answer is None or "requestState" not in params:   # ask, keep nothing
        o = ORDERS[oid]
        return {"resultType": "input_required",
                "inputRequests": {"confirm": {
                    "method": "elicitation/create",
                    "params": {"mode": "form",
                               "message": f"Cancel {oid} for {o['customer']} and refund {o['total']}?",
                               "requestedSchema": {"type": "object",
                                   "properties": {"reason": {"type": "string",
                                       "enum": ["ordered by mistake", "too slow"]}},
                                   "required": ["reason"]}}}},
                "requestState": pack({"order_id": oid, "refund": o["total"]})}
    state = unpack(params["requestState"])  # round 2: state comes back
    if state["order_id"] != oid:
        raise RpcError(-32602, "requestState does not match this request")
    if answer["action"] != "accept":
        return text(f"Kept {oid}: user chose {answer['action']}.", isError=False)
    ORDERS[oid]["status"] = "cancelled"
    data = {"order_id": oid, "status": "cancelled", "refund": state["refund"],
            "reason": answer["content"]["reason"]}
    return text(json.dumps(data), structuredContent=data, isError=False)

def tools_call(params):
    if params.get("name") == "cancel_order":
        return cancel_order(params)
    ...                                   # the get_order code stays
```

`handle()` needs no change. It writes `"resultType": "complete"` first, and `**result` overwrites it when the tool returns its own.

In `client.py`, set `clientCapabilities` in `META` to `{"elicitation": {"form": {}}}` and the version to `"0.4.0"`. Replace everything after `call()` with:

```python
r = call("tools/call", name="cancel_order", arguments={"order_id": "A-1002"})
print("resultType:", r["result"]["resultType"])

proc.stdin.close()
print("server exit code:", proc.wait())
```

**Output** (`python3 client.py`):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "input_required", "inputRequests": {"confirm": {"method": "elicitation/create", "params": {"mode": "form", "message": "Cancel A-1002 for Minh and refund 18.0?", "requestedSchema": {"type": "object", "properties": {"reason": {"type": "string", "enum": ["ordered by mistake", "too slow"]}}, "required": ["reason"]}}}}, "requestState": "eyJvcmRlcl9pZCI6ICJBLTEwMDIiLCAicmVmdW5kIjogMTguMH0=", "_meta": "…"}}
resultType: input_required
server exit code: 0
```

**Notice:** the reply sits under `result`, so it is a normal answer. The order is still `packing`, and the quoted refund of 18.0 now lives only inside `requestState`.

## 2. The client answers and retries

```mermaid
sequenceDiagram
  participant U as MockUser
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · tools/call cancel_order A-1002
  S-->>C: input_required · confirm = elicitation/create · requestState eyJv…
  C->>U: form "Cancel A-1002 for Minh and refund 18.0?"
  U-->>C: accept · reason "ordered by mistake"
  C->>S: id 2 · same name + arguments · inputResponses.confirm · requestState eyJv…
  S-->>C: complete · status cancelled · refund 18.0
```

**Code.** `MockUser` plays the person at the form so the script runs unattended. A real client draws a form from `requestedSchema` instead. Replace the Step 1 call in `client.py`:

```python
class MockUser:                           # stands in for the person at the form
    def __init__(self, answers):
        self.answers = list(answers)

    def answer(self, request):
        print("form:", request["params"]["message"])
        a = self.answers.pop(0)
        print("user said:", json.dumps(a))
        return a

def call_tool(name, arguments, user, max_rounds=3):
    extra = {}
    for _ in range(max_rounds):
        r = call("tools/call", name=name, arguments=arguments, **extra)
        res = r.get("result", {})
        if res.get("resultType", "complete") != "input_required":
            return r
        extra = {"inputResponses": {key: user.answer(req)
                 for key, req in res.get("inputRequests", {}).items()}}
        if "requestState" in res:
            extra["requestState"] = res["requestState"]   # echo it, never parse it
    raise SystemExit(f"server still asking after {max_rounds} rounds")

user = MockUser([{"action": "accept", "content": {"reason": "ordered by mistake"}}])
r = call_tool("cancel_order", {"order_id": "A-1002"}, user)
print("result:", r["result"]["structuredContent"])
```

**Output** (request 1 and its reply are the Step 1 lines, trimmed):

```text
…
form: Cancel A-1002 for Minh and refund 18.0?
user said: {"action": "accept", "content": {"reason": "ordered by mistake"}}
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "inputResponses": {"confirm": {"action": "accept", "content": {"reason": "ordered by mistake"}}}, "requestState": "eyJvcmRlcl9pZCI6ICJBLTEwMDIiLCAicmVmdW5kIjogMTguMH0=", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": {"resultType": "complete", "content": [{"type": "text", "text": "{\"order_id\": \"A-1002\", \"status\": \"cancelled\", \"refund\": 18.0, \"reason\": \"ordered by mistake\"}"}], "structuredContent": {"order_id": "A-1002", "status": "cancelled", "refund": 18.0, "reason": "ordered by mistake"}, "isError": false, "_meta": "…"}}
result: {'order_id': 'A-1002', 'status': 'cancelled', 'refund': 18.0, 'reason': 'ordered by mistake'}
server exit code: 0
```

**Notice:** the retry has a new `id` and repeats `name` and `arguments` in full. The spec says the `id` MUST differ, because the first request is already finished. `max_rounds` matters too: a server MAY ask again.

## 3. Sign requestState so the client cannot rewrite it

**Input.** A client that swaps the refund to 999.0 and sends an `accept` without ever showing a form. In `client.py`, add `base64` to the imports and put this above the `user = MockUser(...)` line:

```python
# a buggy or hostile client rewrites the state it must never touch
forged = base64.urlsafe_b64encode(json.dumps(
    {"order_id": "A-1002", "refund": 999.0}).encode()).decode()
r = call("tools/call", name="cancel_order", arguments={"order_id": "A-1002"},
         inputResponses={"confirm": {"action": "accept",
                                     "content": {"reason": "too slow"}}},
         requestState=forged)
```

**Output** against the Step 2 server (reply only):

```text
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "complete", "content": [{"type": "text", "text": "{\"order_id\": \"A-1002\", \"status\": \"cancelled\", \"refund\": 999.0, \"reason\": \"too slow\"}"}], "structuredContent": {"order_id": "A-1002", "status": "cancelled", "refund": 999.0, "reason": "too slow"}, "isError": false, "_meta": "…"}}
```

**Code.** The spec treats `requestState` as attacker-controlled input. If it drives business logic, the server MUST protect its integrity. In `server.py`, add `hashlib, hmac, os, time` to the imports and replace `pack()` and `unpack()`:

```python
KEY = os.environ.get("STATE_KEY", "dev-only-key").encode()

def sign(body):
    return hmac.new(KEY, body.encode(), hashlib.sha256).hexdigest()[:32]

def pack(state, ttl=300):                 # signed + expires in 5 minutes
    body = base64.urlsafe_b64encode(json.dumps(
        {**state, "exp": int(time.time()) + ttl}).encode()).decode()
    return f"{body}.{sign(body)}"

def unpack(blob):                         # treat it as attacker input
    body, _, sig = blob.rpartition(".")
    if not hmac.compare_digest(sig, sign(body)):
        raise RpcError(-32602, "Invalid requestState: bad signature")
    state = json.loads(base64.urlsafe_b64decode(body))
    if state["exp"] < time.time():
        raise RpcError(-32602, "Invalid requestState: expired")
    return state
```

**Output** (same client, signed server, honest flow after it):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "inputResponses": {"confirm": {"action": "accept", "content": {"reason": "too slow"}}}, "requestState": "eyJvcmRlcl9pZCI6ICJBLTEwMDIiLCAicmVmdW5kIjogOTk5LjB9", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "Invalid requestState: bad signature"}}
…
result: {'order_id': 'A-1002', 'status': 'cancelled', 'refund': 18.0, 'reason': 'ordered by mistake'}
server exit code: 0
```

**Notice:** the honest client did not change at all, because it never looked inside the state. The spec also suggests binding the state to the user, which this single-user demo skips.

## Common mistake: forgetting to declare elicitation

The client from Step 2, with `clientCapabilities` left at Part 3's `{}`:

```python
        "io.modelcontextprotocol/clientCapabilities": {}}   # forgot elicitation
```

**Output** (the last `print` changed to show the error):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "error": {"code": -32021, "message": "Server requires the elicitation capability for this request", "data": {"requiredCapabilities": {"elicitation": {}}}}}
result: {'code': -32021, 'message': 'Server requires the elicitation capability for this request', 'data': {'requiredCapabilities': {'elicitation': {}}}}
server exit code: 0
```

The server MUST NOT send an `elicitation/create` the client did not declare, so it fails with `-32021` instead. **Fix:** send `"elicitation": {"form": {}}` on every request. Stateless clients declare it per request, every time.

## Recap

- A tool that needs a person returns `resultType: "input_required"` with `inputRequests` and `requestState`. Nothing is cancelled yet.
- The client answers each key in `inputResponses`, echoes `requestState` byte for byte, and retries with a new `id`.
- `requestState` comes back from the client, so sign it and give it an expiry before you trust a number inside it.

**Try it:** change the answer to `MockUser([{"action": "decline"}])` and print `r["result"]["content"][0]["text"]`. Predict the text and the status of A-1002, then run it.

## Check yourself

1. The client sends `inputResponses` but drops `requestState`. What does this server return?
2. Can `server/discover` return `input_required`?
3. Why must the retry use a new JSON-RPC `id`?

<details><summary>See answers</summary>

1. A fresh `input_required` with the same form. The spec says a server SHOULD ask again for missing input rather than fail.
2. No. Only `tools/call`, `prompts/get` and `resources/read` may, and servers MUST NOT send it on any other request.
3. The first request ended when its result arrived. The retry is an independent request, possibly served by another server instance.

</details>

**Read more:** URL-mode elicitation handles OAuth-style flows out of band. `sampling/createMessage` asks the client's model instead of the user. Both use the same loop and are left out here, as is a `requestState`-only result used for load shedding.

*Next up — Part 5: Long Jobs with the Tasks Extension.*
