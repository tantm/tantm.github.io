---
title: 'Khi server cần hỏi lại: input_required'
description: 'Thêm tool cancel_order vào MCP server của Phần 3: server dừng lại hỏi người dùng xác nhận, client trả lời rồi gửi lại, sau đó ký requestState để client không sửa được. Chỉ dùng Python stdlib, in ra từng vòng hỏi đáp.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, elicitation, json-rpc]
lang: vi
translationKey: agent-protocols-04-server-ask-input
series: agent-protocols
part: 4
draft: true
---

Có những tool chỉ nên chạy khi người dùng đồng ý. MCP server giờ là stateless, không giữ request mở để chờ được. Nó trả lời "tôi cần thêm thông tin", và client gọi lại lần nữa. Bài này thêm tool `cancel_order` biết hỏi trước khi làm. Bạn cần sẵn `server.py` và `client.py` từ Phần 3.

## Bạn sẽ dựng được gì

Client gọi `cancel_order`. Server hỏi lý do huỷ, một người dùng giả trả lời, client gửi lại request. Trước đó, một lần gửi lại có state giả mạo bị từ chối. Dòng dài đã cắt bằng `…`:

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

**Có gì mới (2026):** [changelog bản 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) bỏ kiểu server tự gửi request sang client (`elicitation/create`, `sampling/createMessage`, `roots/list`). Thay vào đó là [Multi Round-Trip Requests](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr): server trả `resultType: "input_required"`, client gửi `inputResponses` trong lần gọi lại.

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **`InputRequiredResult`** | Result có `resultType: "input_required"`. Chỉ được trả cho `tools/call`, `prompts/get`, `resources/read`. |
| **`inputRequests`** | Map từ một key do server đặt tới request client phải xử lý, ví dụ `elicitation/create`. |
| **`inputResponses`** | Câu trả lời của client, giữ đúng các key đó, nằm trong `params` của lần gọi lại. |
| **`requestState`** | Chuỗi opaque client phải gửi trả nguyên vẹn. Server stateless "nhớ" nhờ chuỗi này. |
| **Form elicitation** | `elicitation/create` với `mode: "form"` và một `requestedSchema` phẳng. Câu trả lời gồm `action` và `content`. |

Cấu trúc message lấy từ [trang MRTR](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr), [trang tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) và [trang elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation) của spec.

## 1. Server hỏi trước, chưa làm gì

**Input.** Đơn `A-1002` (Minh, 18.0, `packing`) trong bảng của Phần 2. Chỉ đơn đang `packing` mới huỷ được.

```mermaid
flowchart LR
  R["tools/call cancel_order A-1002"] --> P{"đang packing?"}
  P -- "A-1001 đã shipped" --> E0["isError: không huỷ được"]
  P -- "đúng" --> C{"client khai elicitation?"}
  C -- "clientCapabilities {}" --> E1["-32021"]
  C -- "có" --> A{"có inputResponses.confirm?"}
  A -- "chưa có" --> Q["input_required, form + requestState"]
  A -- "accept, kèm reason" --> OK["cancelled, hoàn 18.0"]
  A -- "decline" --> K["Giữ lại A-1002"]
```

**Code.** Trong `server.py`, thêm `base64` vào dòng import và nâng `SERVER_INFO` lên `"0.4.0"`. Đặt đoạn sau phía trên `tools_call()`, rồi thêm hai dòng đầu để `tools_call()` chuyển tên tool mới sang hàm mới:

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

`handle()` giữ nguyên. Hàm này ghi `"resultType": "complete"` trước, nên khi tool tự trả `resultType` thì `**result` sẽ ghi đè lên.

Trong `client.py`, đổi `clientCapabilities` trong `META` thành `{"elicitation": {"form": {}}}` và version thành `"0.4.0"`. Xoá mọi dòng sau hàm `call()` và thay bằng:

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

**Để ý:** câu trả lời nằm trong `result`, tức là một kết quả bình thường. Đơn vẫn đang `packing`. Số tiền hoàn 18.0 mà server vừa báo giờ chỉ còn nằm trong `requestState`.

## 2. Client trả lời rồi gửi lại

```mermaid
sequenceDiagram
  participant U as MockUser
  participant C as client.py
  participant S as server.py
  C->>S: id 1 · tools/call cancel_order A-1002
  S-->>C: input_required · confirm = elicitation/create · requestState eyJv…
  C->>U: form "Cancel A-1002 for Minh and refund 18.0?"
  U-->>C: accept · reason "ordered by mistake"
  C->>S: id 2 · giữ nguyên name + arguments · inputResponses.confirm · requestState eyJv…
  S-->>C: complete · status cancelled · hoàn 18.0
```

**Code.** `MockUser` đóng vai người ngồi điền form, để script chạy một mạch không cần ai gõ phím. Client thật sẽ dựng form từ `requestedSchema`. Trong `client.py`, thay lời gọi của Bước 1 bằng:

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

**Output** (request 1 và reply của nó giống Bước 1, đã cắt):

```text
…
form: Cancel A-1002 for Minh and refund 18.0?
user said: {"action": "accept", "content": {"reason": "ordered by mistake"}}
--> {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "inputResponses": {"confirm": {"action": "accept", "content": {"reason": "ordered by mistake"}}}, "requestState": "eyJvcmRlcl9pZCI6ICJBLTEwMDIiLCAicmVmdW5kIjogMTguMH0=", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 2, "result": {"resultType": "complete", "content": [{"type": "text", "text": "{\"order_id\": \"A-1002\", \"status\": \"cancelled\", \"refund\": 18.0, \"reason\": \"ordered by mistake\"}"}], "structuredContent": {"order_id": "A-1002", "status": "cancelled", "refund": 18.0, "reason": "ordered by mistake"}, "isError": false, "_meta": "…"}}
result: {'order_id': 'A-1002', 'status': 'cancelled', 'refund': 18.0, 'reason': 'ordered by mistake'}
server exit code: 0
```

**Để ý:** lần gọi lại có `id` mới và gửi lại đầy đủ `name`, `arguments`. Spec bắt `id` MUST khác, vì request đầu đã kết thúc. `max_rounds` cũng cần: server MAY hỏi thêm vòng nữa.

## 3. Ký requestState để client không sửa được

**Input.** Một client đổi số tiền hoàn thành 999.0 rồi gửi `accept` mà chưa từng hiện form cho ai. Trong `client.py`, thêm `base64` vào dòng import và đặt đoạn này phía trên dòng `user = MockUser(...)`:

```python
# a buggy or hostile client rewrites the state it must never touch
forged = base64.urlsafe_b64encode(json.dumps(
    {"order_id": "A-1002", "refund": 999.0}).encode()).decode()
r = call("tools/call", name="cancel_order", arguments={"order_id": "A-1002"},
         inputResponses={"confirm": {"action": "accept",
                                     "content": {"reason": "too slow"}}},
         requestState=forged)
```

**Output** khi chạy với server của Bước 2 (chỉ in reply):

```text
<-- {"jsonrpc": "2.0", "id": 1, "result": {"resultType": "complete", "content": [{"type": "text", "text": "{\"order_id\": \"A-1002\", \"status\": \"cancelled\", \"refund\": 999.0, \"reason\": \"too slow\"}"}], "structuredContent": {"order_id": "A-1002", "status": "cancelled", "refund": 999.0, "reason": "too slow"}, "isError": false, "_meta": "…"}}
```

**Code.** Spec coi `requestState` là input do kẻ tấn công kiểm soát. Nếu chuỗi này ảnh hưởng tới nghiệp vụ, server MUST bảo vệ tính toàn vẹn của nó. Trong `server.py`, thêm `hashlib, hmac, os, time` vào dòng import, rồi thay `pack()` và `unpack()`:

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

**Output** (vẫn client đó, server đã ký, luồng đúng chạy ngay sau):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "inputResponses": {"confirm": {"action": "accept", "content": {"reason": "too slow"}}}, "requestState": "eyJvcmRlcl9pZCI6ICJBLTEwMDIiLCAicmVmdW5kIjogOTk5LjB9", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "Invalid requestState: bad signature"}}
…
result: {'order_id': 'A-1002', 'status': 'cancelled', 'refund': 18.0, 'reason': 'ordered by mistake'}
server exit code: 0
```

**Để ý:** client làm đúng luật không phải sửa dòng nào, vì nó chưa bao giờ đọc bên trong state. Spec còn khuyên gắn state với người dùng đã xác thực. Demo một người dùng này bỏ qua bước đó.

## Lỗi hay gặp: quên khai elicitation

Dùng client của Bước 2, nhưng `clientCapabilities` vẫn để `{}` như Phần 3:

```python
        "io.modelcontextprotocol/clientCapabilities": {}}   # forgot elicitation
```

**Output** (dòng `print` cuối đã sửa để in lỗi):

```text
--> {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "cancel_order", "arguments": {"order_id": "A-1002"}, "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 1, "error": {"code": -32021, "message": "Server requires the elicitation capability for this request", "data": {"requiredCapabilities": {"elicitation": {}}}}}
result: {'code': -32021, 'message': 'Server requires the elicitation capability for this request', 'data': {'requiredCapabilities': {'elicitation': {}}}}
server exit code: 0
```

Server MUST NOT gửi `elicitation/create` khi client chưa khai capability đó, nên nó trả lỗi `-32021`. **Cách sửa:** gửi `"elicitation": {"form": {}}` trong mọi request. Client stateless phải khai capability ở từng request một.

## Tóm tắt

- Tool cần người xác nhận thì trả `resultType: "input_required"` kèm `inputRequests` và `requestState`. Lúc này chưa có gì bị huỷ.
- Client trả lời từng key trong `inputResponses`, gửi lại `requestState` y nguyên, và dùng `id` mới cho lần gọi lại.
- `requestState` đi một vòng qua client rồi mới quay về. Hãy ký và đặt hạn dùng trước khi tin con số nằm trong đó.

**Thử ngay:** đổi câu trả lời thành `MockUser([{"action": "decline"}])` và in `r["result"]["content"][0]["text"]`. Đoán trước dòng chữ in ra và trạng thái của A-1002, rồi mới chạy.

## Tự kiểm tra

1. Client gửi `inputResponses` nhưng quên `requestState`. Server này trả về gì?
2. `server/discover` có được trả `input_required` không?
3. Vì sao lần gọi lại phải dùng JSON-RPC `id` mới?

<details><summary>Xem đáp án</summary>

1. Một `input_required` mới với đúng form cũ. Spec nói thiếu input thì server SHOULD hỏi lại, đừng trả lỗi.
2. Không. Chỉ `tools/call`, `prompts/get` và `resources/read` được trả, mọi request khác thì server MUST NOT.
3. Request đầu đã xong khi nhận được result. Lần gọi lại là một request độc lập, có khi do một server instance khác xử lý.

</details>

**Đọc thêm:** URL-mode elicitation lo các luồng kiểu OAuth diễn ra ngoài client. `sampling/createMessage` hỏi model của client thay vì hỏi người dùng. Cả hai chạy cùng vòng lặp này nên bài không nhắc thêm. Result chỉ có `requestState` (dùng khi server quá tải) cũng để dành.

*Bài tiếp theo — Phần 5: Job dài với Tasks extension.*
