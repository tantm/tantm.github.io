---
title: 'MCP Apps: tool trả về giao diện'
description: 'Gắn tool show_order của shop server Phần 7 với một resource ui://, trả HTML tĩnh qua resources/read, rồi ghi một trang host chạy HTML đó trong iframe sandbox. Chỉ dùng Python stdlib, in đủ mọi payload.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, mcp-apps, ui]
lang: vi
translationKey: agent-protocols-08-mcp-apps-tools
series: agent-protocols
part: 8
draft: true
---

Kết quả tool là text, nên người dùng chỉ thấy một cục JSON. Với extension MCP Apps, tool trỏ thêm tới một HTML template, và host vẽ template đó trong sandbox. Bài này làm cho shop server một thẻ đơn hàng. Bạn cần `server.py` và `client.py` từ Phần 7, thêm một trình duyệt.

## Bạn sẽ dựng được gì

Client đóng vai host. Nó gọi `show_order`, đọc UI template mà tool trỏ tới, rồi ghi ra `preview.html`. Model vẫn nhận text như cũ:

```text
model reads: {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}
wrote preview.html: 2872 bytes, CSP default, sandbox=1 iframe
server exit code: 0
```

Mở `preview.html` bằng trình duyệt. Chữ hiện trong thẻ sandbox:

```text
A-1002 | Minh | packing | 18
```

**Có gì mới (2026):** MCP Apps là extension chính thức đầu tiên của MCP, lên trạng thái Stable ngày [26/01/2026](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/). Tên field trong bài lấy từ [file spec trong repo ext-apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) và [trang overview](https://modelcontextprotocol.io/extensions/apps/overview).

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **`io.modelcontextprotocol/ui`** | Id của extension. Host vẽ được app thì khai báo nó kèm `"mimeTypes": ["text/html;profile=mcp-app"]`. |
| **UI resource** | Một HTML template, trả về như mọi resource khác. URI bắt buộc bắt đầu bằng `ui://`. |
| **`_meta.ui.resourceUri`** | Field trên tool, trỏ tới UI resource của tool đó. |
| **View** | Trang HTML chạy trong iframe của host. Nó nói chuyện với host bằng JSON-RPC qua `postMessage`. |
| **`ui/notifications/tool-result`** | Message host dùng để đưa kết quả tool vào View. |

## 1. Gắn tool với một UI resource

**Input.** Đơn A-1002 từ Phần 2: Minh, 18.0, packing. Một host vẽ được app, host còn lại chỉ đọc text.

**Code.** Trong `server.py`, nâng `SERVER_INFO` lên `"0.8.0"` rồi thêm đoạn này phía trên `tools_call()`. Server không giữ state, nên `ui_ok()` chỉ đọc capabilities của chính request đang xử lý:

```python
UI_EXT = "io.modelcontextprotocol/ui"
APP_MIME = "text/html;profile=mcp-app"   # exact string from the MCP Apps spec
CARD_URI = "ui://shop-server/order-card"
CARD = {"uri": CARD_URI, "name": "order_card",
        "description": "One order as a card", "mimeType": APP_MIME}
TOOLS.append({"name": "show_order",
              "description": "Show one order to the user as a card",
              "inputSchema": TOOLS[0]["inputSchema"],
              "_meta": {"ui": {"resourceUri": CARD_URI}}})

def ui_ok(params):                        # does THIS request's host render apps?
    ext = params["_meta"][CAPS].get("extensions", {}).get(UI_EXT, {})
    return APP_MIME in ext.get("mimeTypes", [])

base_tools_list = tools_list

def tools_list(params):
    res = base_tools_list(params)
    if not ui_ok(params):                 # text-only host: same tools, no UI link
        res["tools"] = [{k: v for k, v in t.items() if k != "_meta"}
                        for t in res["tools"]]
    return res
```

Định tuyến tool mới ở đầu `tools_call()`, dùng lại `get_order`:

```python
    if params.get("name") == "show_order":    # same data, the host draws it
        params = {**params, "name": "get_order"}
```

Trong `client.py`, giữ nguyên mọi thứ tới hết `ListCache`, đổi version client thành `"0.8.0"`, phần còn lại thay bằng:

```python
UI_EXT, APP_MIME = "io.modelcontextprotocol/ui", "text/html;profile=mcp-app"
CAPS = "io.modelcontextprotocol/clientCapabilities"

def show_order_tool():
    tools = call("tools/list", quiet=True)["result"]["tools"]
    return next(t for t in tools if t["name"] == "show_order")

start()
print("text-only host: _meta =", json.dumps(show_order_tool().get("_meta")))
META[CAPS]["extensions"][UI_EXT] = {"mimeTypes": [APP_MIME]}   # opt in
tool = show_order_tool()
print("apps host:", json.dumps(tool))
print("server exit code:", stop())
```

**Output:**

```text
text-only host: _meta = null
apps host: {"name": "show_order", "description": "Show one order to the user as a card", "inputSchema": {"type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}, "_meta": {"ui": {"resourceUri": "ui://shop-server/order-card"}}}
server exit code: 0
```

**Để ý:** cả hai host đều thấy tool `show_order`, nhưng chỉ host đã khai báo extension mới thấy `resourceUri`. Spec ghi server SHOULD kiểm tra capabilities của client trước khi đăng ký tool có UI.

**Chỗ spec chưa rõ:** spec MCP Apps cho host khai báo extension trong request `initialize`. Bản core 2026-07-28 đã bỏ `initialize`, nên bài này đặt nó dưới `extensions` trong client capabilities ở `_meta`, giống cách Phần 5 làm với tasks. Trước khi dùng thật, hãy xem repo ext-apps đã cập nhật chỗ này chưa.

## 2. Trả template qua resources/read

**Input.** Template và dữ liệu đi hai đường riêng:

```mermaid
flowchart LR
  S["server.py"] -->|"resources/read: HTML 1025 ký tự, ttlMs 3600000"| H["host"]
  S -->|"tools/call: structuredContent {A-1002, Minh, 18.0, packing}"| H
  H -->|"nạp HTML vào iframe sandbox"| V["View"]
  H -->|"ui/notifications/tool-result"| V
```

Lưu template thành `order_card.html`, đặt cạnh `server.py`. File này không chứa dữ liệu đơn nào, chỉ có bước bắt tay và một listener:

```html
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Order card</title>
<style>body{font:16px sans-serif;margin:12px} #card{font-weight:bold}</style>
</head><body><div id="card">Waiting for the tool result...</div>
<script>
const post = (msg) => window.parent.postMessage({jsonrpc: "2.0", ...msg}, "*");
window.addEventListener("message", (e) => {
  if (e.source !== window.parent) return;          // only the host may talk
  const m = e.data;
  if (m.id === 1 && m.result)                      // handshake answered
    post({method: "ui/notifications/initialized", params: {}});
  if (m.method === "ui/notifications/tool-result") {
    const o = m.params.structuredContent;          // data arrives, HTML stays fixed
    document.getElementById("card").textContent =
      `${o.order_id} | ${o.customer} | ${o.status} | ${o.total}`;
  }
});
post({id: 1, method: "ui/initialize", params: {protocolVersion: "2026-01-26",
  appInfo: {name: "order-card", version: "0.8.0"}, appCapabilities: {}}});
</script></body></html>
```

**Code.** Trong `server.py`, thêm hai hàm sau phía trên `tools_call()`. Server đã khai báo `resources` thì phải trả lời được cả `resources/list`. Bản core 2026-07-28 cũng bắt buộc có `ttlMs` và `cacheScope` trên cả hai kết quả:

```python
def resources_list(params):
    return {"resources": [CARD], "ttlMs": 3600000, "cacheScope": "public"}

def resources_read(params):
    if params.get("uri") != CARD_URI:
        raise RpcError(-32602, "Resource not found", {"uri": params.get("uri")})
    with open("order_card.html") as f:    # static HTML, no order data inside
        html = f.read()
    return {"contents": [{"uri": CARD_URI, "mimeType": APP_MIME, "text": html,
                          "_meta": {"ui": {"prefersBorder": True}}}],
            "ttlMs": 3600000, "cacheScope": "public"}
```

Thêm `"resources": {}` vào capabilities trong `server_discover()`, rồi đăng ký hai method vào `METHODS`:

```python
           "resources/list": resources_list, "resources/read": resources_read}
```

Trong `client.py`, chèn mấy dòng này phía trên lệnh `print` cuối:

```python
# Step 2: fetch the UI template the tool points at
uri = tool["_meta"]["ui"]["resourceUri"]
item = call("resources/read", uri=uri)["result"]["contents"][0]
print(item["mimeType"], "|", len(item["text"]), "chars of HTML")
```

**Output** (phần HTML trong `text` đã cắt bớt):

```text
--> {"jsonrpc": "2.0", "id": 3, "method": "resources/read", "params": {"uri": "ui://shop-server/order-card", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "result": {"resultType": "complete", "contents": [{"uri": "ui://shop-server/order-card", "mimeType": "text/html;profile=mcp-app", "text": "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>Order card</title>\n…</script></body></html>\n", "_meta": {"ui": {"prefersBorder": true}}}], "ttlMs": 3600000, "cacheScope": "public", "_meta": "…"}}
text/html;profile=mcp-app | 1025 chars of HTML
```

**Để ý:** template được cache một tiếng, vì nó không đổi theo đơn. Không có `_meta.ui.csp`, nên host phải dùng CSP mặc định, loại chặt, do spec quy định.

## 3. Đóng vai host: ghi trang preview có sandbox

```mermaid
sequenceDiagram
  participant H as host (client.py)
  participant S as server.py
  participant V as View (iframe sandbox)
  H->>S: tools/call show_order {order_id: "A-1002"}
  S-->>H: text trong content + structuredContent {status: "packing"}
  H->>S: resources/read ui://shop-server/order-card
  S-->>H: 1025 ký tự, text/html#59;profile=mcp-app
  V->>H: ui/initialize {protocolVersion: "2026-01-26"}
  H-->>V: result {hostInfo: preview-host}
  V->>H: ui/notifications/initialized
  H-->>V: ui/notifications/tool-input {order_id: "A-1002"}
  H-->>V: ui/notifications/tool-result {structuredContent}
```

**Code.** Chèn phía trên lệnh `print` cuối của `client.py`. `render()` kiểm tra URI và MIME type, rồi gắn CSP mặc định của spec vào template. Trang nó ghi ra có một đoạn script đóng phần việc của host trong sơ đồ trên:

```python
# Step 3: act as the host, write a sandboxed preview page
import html
CSP_DEFAULT = ("default-src 'none'; script-src 'self' 'unsafe-inline'; "
               "style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
               "media-src 'self' data:; connect-src 'none';")  # spec default
HOST_PAGE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Host preview</title></head><body>
<p>Host page. The card below runs in a sandboxed iframe.</p>
<iframe id="view" sandbox="allow-scripts" style="width:420px;height:80px"
  srcdoc="{srcdoc}"></iframe>
<script>
const ARGS = {args}, RESULT = {result};
const view = document.getElementById("view");
const send = (msg) => view.contentWindow.postMessage({{jsonrpc: "2.0", ...msg}}, "*");
window.addEventListener("message", (e) => {{
  if (e.source !== view.contentWindow) return;     // only our View
  const m = e.data;
  if (m.method === "ui/initialize")
    send({{id: m.id, result: {{protocolVersion: "2026-01-26", hostCapabilities: {{}},
      hostInfo: {{name: "preview-host", version: "0.8.0"}},
      hostContext: {{displayMode: "inline"}}}}}});
  if (m.method === "ui/notifications/initialized") {{  // now the host may speak
    send({{method: "ui/notifications/tool-input", params: {{arguments: ARGS}}}});
    send({{method: "ui/notifications/tool-result", params: RESULT}});
  }}
}});
</script></body></html>
"""

def render(tool, arguments, path="preview.html"):
    r = call("tools/call", quiet=True, name=tool["name"], arguments=arguments)["result"]
    print("model reads:", r["content"][0]["text"])  # text fallback, always there
    item = call("resources/read", quiet=True,
                uri=tool["_meta"]["ui"]["resourceUri"])["result"]["contents"][0]
    if not item["uri"].startswith("ui://") or item["mimeType"] != APP_MIME:
        raise ValueError(f"not an MCP App: {item['mimeType']}")
    csp = item.get("_meta", {}).get("ui", {}).get("csp")
    if csp is not None:
        raise NotImplementedError("this host only knows the default CSP")
    view = item["text"].replace("<head>", '<head><meta http-equiv='
        f'"Content-Security-Policy" content="{CSP_DEFAULT}">', 1)
    result = {k: r[k] for k in ("content", "structuredContent", "isError")}
    page = HOST_PAGE.format(srcdoc=html.escape(view), args=json.dumps(arguments),
                            result=json.dumps(result))
    with open(path, "w") as f:
        f.write(page)
    print(f"wrote {path}: {len(page)} bytes, CSP default, "
          f"sandbox={page.count('sandbox=')} iframe")

render(tool, {"order_id": "A-1002"})
```

**Output:** ba dòng cuối chính là khối ở mục "Bạn sẽ dựng được gì". Thẻ trong trình duyệt hiện `A-1002 | Minh | packing | 18`.

**Để ý:** tổng tiền hiện `18`, không phải `18.0`. View vẽ con số bằng JavaScript, còn model đọc JSON do Python sinh ra trong `content`. Spec ghi tool MUST trả về mảng `content` có nghĩa, kể cả khi đã có UI.

**Sandbox là việc của host.** `sandbox="allow-scripts"` cho View một origin rỗng (opaque), nên View không đọc được trang host hay cookie của nó. Với host chạy trên web, spec còn đòi hơn thế: host MUST đặt một iframe sandbox proxy ở origin khác, nằm giữa host và View. Bản preview một iframe này bỏ qua bước đó.

## Lỗi hay gặp: ghi `text/html` mà thiếu profile

Đổi `mimeType` trong `resources_read()` thành `"text/html"` rồi chạy lại:

```text
model reads: {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}
Traceback (most recent call last):
…
ValueError: not an MCP App: text/html
```

Lệnh gọi tool vẫn chạy, nên model vẫn có text để đọc. Host thì từ chối vẽ, vì spec ghi `mimeType` MUST là `text/html;profile=mcp-app`. **Cách sửa:** chép đúng chuỗi đó vào một hằng số và chỉ dùng hằng số đó.

## Tóm tắt

- Tool gắn UI bằng `_meta.ui.resourceUri`, giá trị là một URI `ui://`. Chỉ host đã khai báo `io.modelcontextprotocol/ui` mới nên thấy field này.
- Server trả HTML tĩnh qua `resources/read` với `mimeType: "text/html;profile=mcp-app"`. Dữ liệu đến sau, qua `ui/notifications/tool-result`.
- Host vẽ View trong iframe sandbox với CSP chặt. Model vẫn đọc `content`.

**Thử ngay:** thêm `"csp": {"connectDomains": ["https://api.example.com"]}` vào dưới `_meta.ui` trong `resources_read()`. Đoán xem dòng nào của `render()` sẽ chặn bạn, rồi mới chạy.

## Tự kiểm tra

1. Server có sẵn dữ liệu đơn, vậy sao `order_card.html` không chứa dữ liệu nào?
2. Một host chưa từng khai báo `io.modelcontextprotocol/ui`. Host đó hiện gì cho `show_order`?
3. View phải gửi message nào thì host mới được gửi `tool-result` cho nó?

<details><summary>Xem đáp án</summary>

1. Template được cache một tiếng và dùng chung cho mọi đơn. Dữ liệu đến theo từng lần gọi, nằm trong `structuredContent`, qua `ui/notifications/tool-result`.
2. Text trong `content`. Kết quả `tools/list` của host đó không có `_meta.ui`, nên nó không bao giờ tải template.
3. `ui/notifications/initialized`, gửi sau bước bắt tay `ui/initialize`. Spec ghi host MUST NOT gửi gì cho View trước thời điểm đó.

</details>

**Đọc thêm:** bài này bỏ qua tool chỉ dành cho app (`"visibility": ["app"]`), loại tool View gọi thông qua host. Cũng chưa bàn: `ui/message`, display mode, hai field `csp` và `permissions`, và proxy hai lớp iframe cùng các message `ui/notifications/sandbox-*`.

*Bài tiếp theo — Phần 9: A2A: hai agent nói chuyện với nhau.*
