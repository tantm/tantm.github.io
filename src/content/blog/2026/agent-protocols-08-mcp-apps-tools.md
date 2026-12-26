---
title: 'MCP Apps: Tools that Return UI'
description: 'Link a show_order tool on the Part 7 shop server to a ui:// resource, serve its static HTML with resources/read, and write a host preview that runs it in a sandboxed iframe. Python stdlib only, every payload printed.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, mcp-apps, ui]
lang: en
translationKey: agent-protocols-08-mcp-apps-tools
series: agent-protocols
part: 8
draft: true
---

A tool result is text, so the user sees a JSON blob. With the MCP Apps extension a tool also points at an HTML template, and the host draws it in a sandbox. You will give the shop server an order card. You need `server.py` and `client.py` from Part 7, plus a browser.

## What you will build

The client plays the host. It calls `show_order`, reads the UI template the tool points at, and writes `preview.html`. The model still gets plain text:

```text
model reads: {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}
wrote preview.html: 2872 bytes, CSP default, sandbox=1 iframe
server exit code: 0
```

Open `preview.html` in a browser. The text inside the sandboxed card:

```text
A-1002 | Minh | packing | 18
```

**New in 2026:** MCP Apps became the first official MCP extension, marked Stable on [2026-01-26](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/). Field names in this post come from the [spec file in the ext-apps repo](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) and the [overview page](https://modelcontextprotocol.io/extensions/apps/overview).

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **`io.modelcontextprotocol/ui`** | The extension id. A host that renders apps lists it with `"mimeTypes": ["text/html;profile=mcp-app"]`. |
| **UI resource** | An HTML template served like any resource. Its URI MUST start with `ui://`. |
| **`_meta.ui.resourceUri`** | The field on a tool that points at its UI resource. |
| **View** | The HTML running inside the host's iframe. It talks to the host with JSON-RPC over `postMessage`. |
| **`ui/notifications/tool-result`** | The message that hands the tool result to the View. |

## 1. Link a tool to a UI resource

**Input.** Order A-1002 from Part 2: Minh, 18.0, packing. One host renders apps, the other only reads text.

**Code.** In `server.py`, bump `SERVER_INFO` to `"0.8.0"` and add this block above `tools_call()`. `ui_ok()` reads the capabilities of this request only, since the server keeps no state:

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

Route it at the top of `tools_call()`, reusing `get_order`:

```python
    if params.get("name") == "show_order":    # same data, the host draws it
        params = {**params, "name": "get_order"}
```

In `client.py`, keep everything down to the end of `ListCache`, set the client version to `"0.8.0"`, and replace the rest with:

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

**Notice:** both hosts get a `show_order` tool, but only the one that declared the extension sees `resourceUri`. The spec says servers SHOULD check client capabilities before they register UI-enabled tools.

**Unclear in the spec:** the MCP Apps text shows the host declaring the extension inside an `initialize` request. The 2026-07-28 core dropped `initialize`, so this post puts it under `extensions` in the `_meta` client capabilities, as Part 5 did for tasks. Check the ext-apps repo for an update before you rely on it.

## 2. Serve the template with resources/read

**Input.** The template and the data travel apart:

```mermaid
flowchart LR
  S["server.py"] -->|"resources/read: 1025 chars of HTML, ttlMs 3600000"| H["host"]
  S -->|"tools/call: structuredContent {A-1002, Minh, 18.0, packing}"| H
  H -->|"HTML into a sandboxed iframe"| V["View"]
  H -->|"ui/notifications/tool-result"| V
```

Save the template as `order_card.html` next to `server.py`. It holds no order data, only a handshake and a listener:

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

**Code.** In `server.py`, add both functions above `tools_call()`. A server that declares `resources` must also answer `resources/list`, and the 2026-07-28 core requires `ttlMs` and `cacheScope` on both results:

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

Add `"resources": {}` to the capabilities in `server_discover()`, and register both methods in `METHODS`:

```python
           "resources/list": resources_list, "resources/read": resources_read}
```

In `client.py`, insert these lines above the final `print`:

```python
# Step 2: fetch the UI template the tool points at
uri = tool["_meta"]["ui"]["resourceUri"]
item = call("resources/read", uri=uri)["result"]["contents"][0]
print(item["mimeType"], "|", len(item["text"]), "chars of HTML")
```

**Output** (the HTML in `text` trimmed):

```text
--> {"jsonrpc": "2.0", "id": 3, "method": "resources/read", "params": {"uri": "ui://shop-server/order-card", "_meta": "…"}}
<-- {"jsonrpc": "2.0", "id": 3, "result": {"resultType": "complete", "contents": [{"uri": "ui://shop-server/order-card", "mimeType": "text/html;profile=mcp-app", "text": "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>Order card</title>\n…</script></body></html>\n", "_meta": {"ui": {"prefersBorder": true}}}], "ttlMs": 3600000, "cacheScope": "public", "_meta": "…"}}
text/html;profile=mcp-app | 1025 chars of HTML
```

**Notice:** the template is cacheable for an hour because it never changes per order. No `_meta.ui.csp` is set, so the host must use the spec's restrictive default.

## 3. Act as the host: write a sandboxed preview

```mermaid
sequenceDiagram
  participant H as host (client.py)
  participant S as server.py
  participant V as View (sandboxed iframe)
  H->>S: tools/call show_order {order_id: "A-1002"}
  S-->>H: content text + structuredContent {status: "packing"}
  H->>S: resources/read ui://shop-server/order-card
  S-->>H: 1025 chars, text/html#59;profile=mcp-app
  V->>H: ui/initialize {protocolVersion: "2026-01-26"}
  H-->>V: result {hostInfo: preview-host}
  V->>H: ui/notifications/initialized
  H-->>V: ui/notifications/tool-input {order_id: "A-1002"}
  H-->>V: ui/notifications/tool-result {structuredContent}
```

**Code.** Insert above the final `print` in `client.py`. `render()` checks the URI and MIME type and adds the spec's default CSP. The page it writes has a script that plays the host's side of the diagram:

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

**Output:** the last three lines are the block in "What you will build". The card in the browser reads `A-1002 | Minh | packing | 18`.

**Notice:** the total shows `18`, not `18.0`. The View drew the number with JavaScript, while the model read the Python JSON in `content`. The spec says tools MUST return a meaningful `content` array even when a UI is available.

**The sandbox is the host's job.** `sandbox="allow-scripts"` gives the View an opaque origin, so it cannot read the host page or its cookies. The spec goes further for web hosts: they MUST put a sandbox proxy iframe on a different origin between the host and the View. This one-iframe preview skips that.

## Common mistake: `text/html` without the profile

Change the `mimeType` in `resources_read()` to plain `"text/html"` and run again:

```text
model reads: {"order_id": "A-1002", "customer": "Minh", "total": 18.0, "status": "packing"}
Traceback (most recent call last):
…
ValueError: not an MCP App: text/html
```

The tool call worked, so the model still got its text. The host refused to render, because the spec says the `mimeType` MUST be `text/html;profile=mcp-app`. **Fix:** copy that exact string into one constant and use it everywhere.

## Recap

- A tool links its UI with `_meta.ui.resourceUri`, a `ui://` URI. Only hosts that declare `io.modelcontextprotocol/ui` should see it.
- The server returns static HTML from `resources/read` with `mimeType: "text/html;profile=mcp-app"`. Data comes later through `ui/notifications/tool-result`.
- The host renders the View in a sandboxed iframe with a strict CSP. The model still reads `content`.

**Try it:** add `"csp": {"connectDomains": ["https://api.example.com"]}` under `_meta.ui` in `resources_read()`. Predict which line of `render()` stops you, then run it.

## Check yourself

1. Why does `order_card.html` contain no order data, when the server has it?
2. A host never declared `io.modelcontextprotocol/ui`. What does it show for `show_order`?
3. Which message must the View send before the host may send it `tool-result`?

<details><summary>See answers</summary>

1. The template is cached for an hour and shared by every order. Data arrives per call in `structuredContent`, through `ui/notifications/tool-result`.
2. The plain text from `content`. Its `tools/list` had no `_meta.ui`, so the host never fetched the template.
3. `ui/notifications/initialized`, after the `ui/initialize` handshake. The spec says the host MUST NOT send anything to the View before that.

</details>

**Read more:** this post skips app-only tools (`"visibility": ["app"]`) that a View calls through the host. Also left out: `ui/message`, display modes, the `csp` and `permissions` fields, and the double-iframe proxy with its `ui/notifications/sandbox-*` messages.

*Next up — Part 9: A2A: Two Agents Talking.*
