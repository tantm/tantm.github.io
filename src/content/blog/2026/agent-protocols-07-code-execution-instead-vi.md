---
title: 'Cho agent viết code thay vì gọi tool'
description: 'Trả lời cùng một câu hỏi nhiều bước trên shop server Phần 6 theo hai cách: gọi tool trực tiếp, mọi kết quả đi qua context, và để model viết một script gọi MCP tool như hàm Python. Chỉ dùng Python stdlib, in bảng so sánh token.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, code-execution, context-engineering]
lang: vi
translationKey: agent-protocols-07-code-execution-instead
series: agent-protocols
part: 7
draft: true
---

Câu hỏi cần mười lần gọi tool thì model phải đọc mười kết quả. Sang lượt sau, model đọc lại toàn bộ chỗ đó. Nếu model viết một script tự gọi tool, chỉ đáp án cuối quay về. Bài này đo cả hai cách trên shop server. Bạn cần sẵn `server.py` và `client.py` từ Phần 6.

## Bạn sẽ dựng được gì

Cùng một vòng lặp agent trả lời câu "các đơn chưa giao cộng lại là bao nhiêu?" theo hai cách, với shop ngày càng nhiều đơn. Token ước lượng theo luật của series: 4 ký tự là 1 token.

```text
| orders | direct tool calls | code execution | saved |
|---|---|---|---|
| 3 | 1334 tok, 5 turns | 303 tok, 2 turns | 77.3% |
| 23 | 17576 tok, 25 turns | 303 tok, 2 turns | 98.3% |
| 103 | 259497 tok, 105 turns | 303 tok, 2 turns | 99.9% |
```

**Có gì mới (từ cuối 2025):** bài engineering [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp) chỉ ra rằng khi gọi tool trực tiếp, "Every intermediate result must pass through the model". Cách bài đề xuất là "to present MCP servers as code APIs rather than direct tool calls". Trong ví dụ của bài, lượng token giảm "from 150,000 tokens to 2,000 tokens".

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Direct tool call** | Model phát ra một `tools/call`, client chạy rồi nối kết quả vào context. |
| **Context** | Mọi thứ model đọc trong một lượt: prefix, câu hỏi, mọi lời gọi và kết quả trước đó. |
| **Code API** | Kết quả `tools/list` viết lại thành chữ ký hàm để model gọi từ code. |
| **Sandbox** | Môi trường cách ly chạy code của model, giới hạn file, mạng, thời gian và bộ nhớ. |
| **Ước lượng token** | `len(text) // 4`, luật thô từ Phần 6. Tokenizer thật cho số khác, nhưng xu hướng giữ nguyên. |

## 1. Gọi tool trực tiếp: kết quả nào cũng vào context

**Input.** Ba đơn hàng từ Phần 2. Chỉ A-1003 đã giao, nên đáp án là 42.5 + 18.0 = 60.5.

```mermaid
sequenceDiagram
  participant M as model
  participant C as client.py
  participant S as server.py
  M->>C: list_orders
  C->>S: tools/call list_orders
  S-->>C: order_ids [A-1001, A-1002, A-1003]
  C-->>M: nối vào context, 214 tok
  M->>C: get_order A-1001
  S-->>C: shipped, 42.5
  C-->>M: nối vào context, 252 tok
  Note over M,S: A-1002 và A-1003 làm y như vậy
  M->>C: trả lời "Not delivered yet: 60.5", lượt 5 đọc 328 tok
```

**Code.** Trong `server.py`, nâng `SERVER_INFO` lên `"0.7.0"`. Thêm tool `list_orders` phía trên `tools_call()` và định tuyến nó ở hai dòng đầu hàm. Biến `EXTRA_ORDERS` thêm các đơn đã giao để dùng ở Bước 4, nên đáp án vẫn là 60.5:

```python
EXTRA = int(os.environ.get("EXTRA_ORDERS", "0"))  # filler rows for scale tests
for i in range(EXTRA):
    ORDERS[f"A-{2001 + i}"] = {"customer": f"Guest {i + 1}", "total": 10.0,
                              "status": "delivered"}
TOOLS.append({"name": "list_orders",
              "description": "List the id of every order",
              "inputSchema": {"type": "object", "properties": {}}})

def list_orders(params):
    data = {"order_ids": list(ORDERS)}
    return text(json.dumps(data), structuredContent=data, isError=False)

def tools_call(params):
    if params.get("name") == "list_orders":
        return list_orders(params)
```

Tạo file `mock_llm.py`. MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm `reply()`:

```python
class MockLLM:                            # plays the model, no API key needed
    def __init__(self, replies):
        self.replies = list(replies)      # scripted replies, in order

    def reply(self, prompt):              # a real client sends prompt here
        return self.replies.pop(0)
```

Trong `client.py`, thêm `from mock_llm import MockLLM` dưới phần import và đặt version client là `"0.7.0"`. Giữ nguyên mọi thứ tới hết `fingerprint()`. Thay đoạn từ `class MockPromptCache` trở xuống bằng:

```python
def tokens(text):                         # rough: 4 characters per token
    return len(text) // 4

def run(question, llm, prefix):
    context, used = [prefix, "user: " + question], 0
    for turn in range(1, 1000):
        prompt = "\n".join(context)      # the whole history, every turn
        said = llm.reply(prompt)
        used += tokens(prompt) + tokens(said)
        print(f"turn {turn}  input {tokens(prompt):>5} tok  model said: {said[:60]}")
        msg = json.loads(said)
        if "answer" in msg:
            return msg["answer"], turn, used
        r = call("tools/call", quiet=True, name=msg["tool"],
                 arguments=msg["arguments"])["result"]
        context += ["model: " + said, "tool: " + r["content"][0]["text"]]

QUESTION = "What do the orders that are not delivered yet add up to?"
start()
tools = ListCache().get("tools/list")["tools"]
llm = MockLLM([
    '{"tool": "list_orders", "arguments": {}}',
    '{"tool": "get_order", "arguments": {"order_id": "A-1001"}}',
    '{"tool": "get_order", "arguments": {"order_id": "A-1002"}}',
    '{"tool": "get_order", "arguments": {"order_id": "A-1003"}}',
    '{"answer": "Not delivered yet: 60.5"}'])
answer, turns, used = run(QUESTION, llm, prompt_prefix(tools))
print(f"answer: {answer} | {turns} turns, {used} tokens")
stop()
```

**Output:**

```text
turn 1  input   189 tok  model said: {"tool": "list_orders", "arguments": {}}
turn 2  input   214 tok  model said: {"tool": "get_order", "arguments": {"order_id": "A-1001"}}
turn 3  input   252 tok  model said: {"tool": "get_order", "arguments": {"order_id": "A-1002"}}
turn 4  input   290 tok  model said: {"tool": "get_order", "arguments": {"order_id": "A-1003"}}
turn 5  input   328 tok  model said: {"answer": "Not delivered yet: 60.5"}
answer: Not delivered yet: 60.5 | 5 turns, 1334 tokens
```

**Để ý:** mỗi đơn làm input tăng khoảng 38 token, và lượt 5 trả tiền cho tất cả chỗ đó thêm lần nữa. Model chỉ cần một con số, nhưng phải đọc trọn từng đơn.

## 2. Biến tools/list thành hàm Python

**Code.** Thêm hai hàm phụ phía trên `QUESTION`. `as_function()` bọc một tool trong một lệnh `tools/call`. `api_doc()` là thứ model đọc thay cho JSON schema:

```python
def as_function(tool):                    # one MCP tool -> one Python function
    def fn(**arguments):
        r = call("tools/call", quiet=True, name=tool["name"],
                 arguments=arguments)["result"]
        if r.get("isError"):
            raise RuntimeError(r["content"][0]["text"])
        return r["structuredContent"]
    return fn

def api_doc(tools):                       # what the model reads instead of schemas
    lines = [f"def {t['name']}({', '.join(t['inputSchema']['properties'])}) -> dict:"
             f"  # {t['description']}" for t in tools]
    return "\n".join(lines)
```

Thay đoạn từ `QUESTION = ...` trở xuống bằng:

```python
start()
tools = ListCache().get("tools/list")["tools"]
print(api_doc(tools))
get_order = as_function(next(t for t in tools if t["name"] == "get_order"))
print("get_order(order_id='A-1002') ->", get_order(order_id="A-1002"))
print(f"schemas {tokens(prompt_prefix(tools))} tok, api doc {tokens(api_doc(tools))} tok")
stop()
```

**Output:**

```text
def cancel_order(order_id) -> dict:  # Cancel an order that has not shipped yet
def export_orders() -> dict:  # Export every order to a report (slow)
def get_order(order_id) -> dict:  # Get the status and total of one order
def list_orders() -> dict:  # List the id of every order
get_order(order_id='A-1002') -> {'order_id': 'A-1002', 'customer': 'Minh', 'total': 18.0, 'status': 'packing'}
schemas 174 tok, api doc 70 tok
```

**Để ý:** trên đường truyền, đây vẫn là `tools/call` bình thường. Chỉ phần model đọc là đổi: 70 token chữ ký hàm so với 174 token schema.

## 3. Chạy script của model, chỉ trả về đáp án

```mermaid
flowchart LR
  M["model"] -->|"một script, 3 dòng"| X["sandbox: run_code"]
  X -->|"list_orders()"| S["server.py"]
  S -->|"3 id"| X
  X -->|"get_order() x3"| S
  S -->|"3 đơn, nằm lại trong sandbox"| X
  X -->|"result 60.5, 4 ký tự"| M
```

**Code.** Trong `run()`, chèn nhánh này phía trên dòng `r = call(...)`:

```python
        if "code" in msg:                 # NEW: one script instead of N calls
            out = run_code(msg["code"])
            print(f"        sandbox returned {len(out)} chars: {out[:40]}")
            context += ["model: " + said, "sandbox: " + out]
            continue
```

Thay đoạn code Bước 2 từ `start()` trở xuống bằng:

```python
def run_code(code):                       # exec() is NOT a sandbox, see below
    printed = []
    env = {"__builtins__": {"sum": sum, "len": len, "round": round,
                            "print": lambda *a: printed.append(" ".join(map(str, a)))}}
    env.update({t["name"]: as_function(t) for t in tools})
    exec(code, env)
    return "\n".join(printed + [str(env.get("result"))])  # only this goes back

SCRIPT = """ids = list_orders()["order_ids"]
orders = [get_order(order_id=i) for i in ids]
result = sum(o["total"] for o in orders if o["status"] != "delivered")"""
CODE_SYSTEM = "Call these functions from Python. Put the final value in `result`."

def direct_replies(ids):                  # what a tool-calling model emits
    return ([json.dumps({"tool": "list_orders", "arguments": {}})] +
            [json.dumps({"tool": "get_order", "arguments": {"order_id": i}})
             for i in ids] +
            [json.dumps({"answer": "Not delivered yet: 60.5"})])

def code_replies():                       # what a code-writing model emits
    return [json.dumps({"code": SCRIPT}),
            json.dumps({"answer": "Not delivered yet: 60.5"})]

def compare(extra):
    global tools
    os.environ["EXTRA_ORDERS"] = str(extra)
    start()
    tools = ListCache().get("tools/list")["tools"]
    ids = as_function(next(t for t in tools if t["name"] == "list_orders"))()["order_ids"]
    print(f"--- direct tool calls, {len(ids)} orders")
    d = run(QUESTION, MockLLM(direct_replies(ids)), prompt_prefix(tools))
    print(f"--- code execution, {len(ids)} orders")
    c = run(QUESTION, MockLLM(code_replies()), api_doc(tools) + "\n" + CODE_SYSTEM)
    stop()
    return len(ids), d, c

QUESTION = "What do the orders that are not delivered yet add up to?"
n, d, c = compare(0)
print(f"\n| mode | turns | tokens | answer |\n|---|---|---|---|")
print(f"| direct tool calls | {d[1]} | {d[2]} | {d[0]} |")
print(f"| code execution | {c[1]} | {c[2]} | {c[0]} |")
```

**Output:**

```text
--- direct tool calls, 3 orders
…
turn 5  input   328 tok  model said: {"answer": "Not delivered yet: 60.5"}
--- code execution, 3 orders
turn 1  input   102 tok  model said: {"code": "ids = list_orders()[\"order_ids\"]\norders = [get_
        sandbox returned 4 chars: 60.5
turn 2  input   150 tok  model said: {"answer": "Not delivered yet: 60.5"}

| mode | turns | tokens | answer |
|---|---|---|---|
| direct tool calls | 5 | 1334 | Not delivered yet: 60.5 |
| code execution | 2 | 303 | Not delivered yet: 60.5 |
```

**Để ý:** script vẫn gửi bốn request `tools/call`, nhưng ba đơn hàng nằm lại bên trong `run_code()`. Chỉ `60.5` quay về model. Với ba đơn, một phần chênh lệch đến từ API doc ngắn hơn schema.

**Chạy trong sandbox thật.** `exec()` với builtins bị cắt bớt chỉ là bản demo, không phải cách ly. Bài engineering nêu rõ: "Running agent-generated code requires a secure execution environment". Hãy dùng container hoặc VM không có mạng, có giới hạn thời gian và bộ nhớ.

## 4. Shop đông đơn hơn thì chênh lệch ra sao

**Code.** Thêm `contextlib, io` vào phần import. Thay đoạn từ `n, d, c = compare(0)` trở xuống bằng:

```python
print("| orders | direct tool calls | code execution | saved |")
print("|---|---|---|---|")
for extra in (0, 20, 100):
    with contextlib.redirect_stdout(io.StringIO()):   # hide the per-turn lines
        n, d, c = compare(extra)
    print(f"| {n} | {d[2]} tok, {d[1]} turns | {c[2]} tok, {c[1]} turns "
          f"| {100 * (d[2] - c[2]) / d[2]:.1f}% |")
```

**Output:** chính là bảng ở đầu bài.

**Để ý:** chi phí gọi trực tiếp tăng nhanh hơn số đơn, vì lượt nào cũng đọc lại mọi kết quả cũ. Code execution đứng yên ở 303 token, vì script dài như nhau dù có 3 hay 103 đơn.

## Lỗi hay gặp: quên lệnh print debug trong script

Trong lúc tự kiểm tra, model thêm dòng `for o in orders: print(o)` vào script. Chạy riêng chế độ code với 23 đơn:

```text
turn 1  input   102 tok  model said: {"code": "ids = list_orders()[\"order_ids\"]\norders = [get_
        sandbox returned 1932 chars: {'order_id': 'A-1001', 'customer': 'Linh
turn 2  input   650 tok  model said: {"answer": "Not delivered yet: 60.5"}
code execution, 23 orders: 2 turns, 821 tokens
```

Script in ra cái gì thì cái đó quay lại context. **Cách sửa:** dặn model chỉ trả về `result`, và giới hạn số ký tự mà `run_code()` trả lại.

## Tóm tắt

- Gọi tool trực tiếp thì kết quả nào cũng vào context và nằm đó qua mọi lượt sau.
- Viết lại `tools/list` thành hàm, để model viết một script, rồi chỉ trả về giá trị cuối.
- Code do model viết cần sandbox thật, và thứ gì script in ra cũng tốn context lần nữa.

**Thử ngay:** đổi vòng lặp thành `for extra in (500,):`. Đoán trước số token của code execution với 503 đơn rồi mới chạy.

## Tự kiểm tra

1. Ở Bước 1, model chỉ viết một câu trả lời ngắn. Vì sao lượt 5 vẫn tốn hơn lượt 1?
2. Model phát cả ba lệnh `get_order` trong cùng một lượt. Chi phí mà Bước 4 đo có biến mất không?
3. Tool nào trong `api_doc()` sẽ làm `as_function()` hiện tại bị lỗi, vì sao?

<details><summary>Xem đáp án</summary>

1. Input của lượt 5 chứa prefix cộng mọi lời gọi và kết quả trước đó: 328 token so với 189.
2. Chỉ một phần. Số lượt giảm nên lịch sử bị đọc lại ít lần hơn, nhưng cả ba kết quả vẫn vào context.
3. `export_orders`. Tool này trả về task handle của Phần 5, không có `structuredContent`, nên script phải poll `tasks/get`.

</details>

**Đọc thêm:** bài này bỏ qua chuyện model tìm đúng tool giữa hàng trăm tool. Cũng bài engineering đó gợi ý sinh một cây thư mục tool để model đọc khi cần. Việc giữ state và lưu script dùng lại giữa các lần chạy cũng chưa bàn ở đây.

*Bài tiếp theo — Phần 8: MCP Apps: tool trả về giao diện.*
