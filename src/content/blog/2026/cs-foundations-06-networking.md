---
title: 'See an HTTP Request Byte by Byte'
description: 'Start a local web server, send it a request by hand through a raw socket, and read every byte that comes back. Then see what a 404 and a keep-alive connection look like on the wire. Python standard library only, no internet needed.'
date: 2026-07-31
category: Developer
tags: [cs-foundations, networking, http]
lang: en
translationKey: cs-foundations-06
series: cs-foundations
cover: images/s01-p06-hero.png
part: 6
---

Browsers and HTTP libraries hide the request from you. In this lesson you will type one by hand, send it through a socket, and read the reply byte by byte. Then a 404 and a reused connection will stop being magic. You need basic Python. Everything runs on your own machine.

## What you will build

One script, `peek.py`. It starts a web server on `localhost`, sends it raw bytes, and prints what comes back. The last lines show one connection carrying two requests:

```text
b'GET /orders.json HTTP/1.1' -> b'HTTP/1.0 200 OK'
b'GET /nope.json HTTP/1.1' -> b'HTTP/1.0 404 File not found'
b'POST /orders.json HTTP/1.1' -> b"HTTP/1.0 501 Unsupported method ('POST')"
port 8765: 1 response(s) on 1 connection, b'HTTP/1.0 200 OK'
port 8766: 2 response(s) on 1 connection, b'HTTP/1.1 200 OK'
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Socket** | A two-way pipe of bytes between two programs. Here, between your script and the server. |
| **Request line** | The first line you send: method, path, version. `GET /orders.json HTTP/1.1`. |
| **Status line** | The first line the server sends back: version, code, reason. `HTTP/1.0 200 OK`. |
| **Header** | One `Name: value` line after the first line. A blank line ends the headers. |
| **Keep-alive** | The server keeps the connection open after a response, so the next request skips the setup. |

## 1. Send a request by hand and read the reply

**Input.** One file to serve, `site/orders.json`, with two orders:

```json
[{"id": 1, "amount": 10.0}, {"id": 2, "amount": 20.0}]
```

The bytes travel like this:

```mermaid
sequenceDiagram
  participant C as peek.py
  participant S as http.server :8765
  C->>S: GET /orders.json HTTP/1.1, Host: localhost, blank line
  S-->>C: HTTP/1.0 200 OK, Content-Length: 54, blank line
  S-->>C: 54 bytes of JSON
  S--xC: close connection
```

**Code.** Save as `peek.py`. The server runs in a background thread, and `send()` writes raw bytes to it.

```python
import functools, json, os, socket, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

# A folder with one file to serve
os.makedirs("site", exist_ok=True)
with open("site/orders.json", "w") as f:
    json.dump([{"id": 1, "amount": 10.0}, {"id": 2, "amount": 20.0}], f)

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):   # keep the terminal quiet
        pass

def start(port, handler):
    app = functools.partial(handler, directory="site")
    server = ThreadingHTTPServer(("127.0.0.1", port), app)
    threading.Thread(target=server.serve_forever, daemon=True).start()

def send(port, raw):
    with socket.create_connection(("127.0.0.1", port), timeout=2) as s:
        s.sendall(raw)
        data = b""
        while chunk := s.recv(4096):   # read until the server closes
            data += chunk
    return data

def show(label, data):
    print(label)
    for line in data.splitlines(keepends=True):
        print("  ", line)

start(8765, Handler)
request = b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\n\r\n"
show("REQUEST", request)
show("RESPONSE", send(8765, request))
```

**Output:**

```text
REQUEST
   b'GET /orders.json HTTP/1.1\r\n'
   b'Host: localhost\r\n'
   b'\r\n'
RESPONSE
   b'HTTP/1.0 200 OK\r\n'
   b'Server: SimpleHTTP/0.6 Python/3.13.12\r\n'
   b'Date: Sat, 26 Dec 2026 11:27:06 GMT\r\n'
   b'Content-type: application/json\r\n'
   b'Content-Length: 54\r\n'
   b'Last-Modified: Sat, 26 Dec 2026 11:27:06 GMT\r\n'
   b'\r\n'
   b'[{"id": 1, "amount": 10.0}, {"id": 2, "amount": 20.0}]'
```

**Notice:** the whole request is 3 lines of text, each ending in `\r\n`. `Content-Length: 54` matches the body exactly: the JSON is 54 bytes. We asked for `HTTP/1.1`, yet the server answered `HTTP/1.0`. Step 3 shows why that matters.

## 2. Change one line, get a different status

**Input.** The same server. Three requests that differ only in the first line.

**Code.** Add to `peek.py`:

```python
# Same server, three different requests: print only the first line back
for first_line in [b"GET /orders.json HTTP/1.1",
                   b"GET /nope.json HTTP/1.1",
                   b"POST /orders.json HTTP/1.1"]:
    reply = send(8765, first_line + b"\r\nHost: localhost\r\n\r\n")
    print(first_line, "->", reply.split(b"\r\n")[0])
```

**Output:**

```text
b'GET /orders.json HTTP/1.1' -> b'HTTP/1.0 200 OK'
b'GET /nope.json HTTP/1.1' -> b'HTTP/1.0 404 File not found'
b'POST /orders.json HTTP/1.1' -> b"HTTP/1.0 501 Unsupported method ('POST')"
```

**Notice:** the first digit says who has to act. `404` is a `4xx`: the client asked for a path that does not exist, so the client must change. `501` is a `5xx`: the server cannot handle `POST`, so the server must change. Retrying either one unchanged gives the same answer.

## 3. Two requests on one connection

**Input.** The same two requests, written back to back on one socket. We send them to two servers: the default one on port 8765, and one set to `HTTP/1.1` on port 8766.

```mermaid
sequenceDiagram
  participant C as peek.py
  participant A as :8765 HTTP/1.0
  participant B as :8766 HTTP/1.1
  C->>A: GET /orders.json, then GET /orders.json
  A-->>C: 200 OK, 54 bytes
  A--xC: close, second request ignored
  C->>B: GET /orders.json, then GET /orders.json + Connection: close
  B-->>C: 200 OK, 54 bytes
  B-->>C: 200 OK, 54 bytes
  B--xC: close, because the client asked
```

**Code.** Add:

```python
# Two requests written back to back on ONE connection
two = (b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\n\r\n"
       b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")

class KeepAlive(Handler):
    protocol_version = "HTTP/1.1"   # default is "HTTP/1.0": one request, then close

start(8766, KeepAlive)
for port in (8765, 8766):
    reply = send(port, two)
    print(f"port {port}: {reply.count(b' 200 OK')} response(s) on 1 connection,",
          reply.split(b"\r\n")[0])
```

**Output:**

```text
port 8765: 1 response(s) on 1 connection, b'HTTP/1.0 200 OK'
port 8766: 2 response(s) on 1 connection, b'HTTP/1.1 200 OK'
```

**Notice:** the `HTTP/1.0` server dropped the second request without any error. The `HTTP/1.1` server answered both on the same connection. The client found where response 1 ends by counting `Content-Length` bytes. Reusing a connection skips a new TCP setup, which is why HTTP clients keep connection pools.

## Common mistake: forgetting the blank line

Headers end only at an empty line. Leave it out and the server keeps waiting for more headers.

```python
# BUG: no blank line after the last header
try:
    send(8765, b"GET /orders.json HTTP/1.1\r\nHost: localhost\r\n")
except TimeoutError as e:
    print("client:", type(e).__name__, e)
```

**Output** (after 2 seconds):

```text
client: TimeoutError timed out
```

**Fix:** end the headers with `\r\n\r\n`. A request that hangs with no status code often means the server never saw the end of the headers.

## Recap

- An HTTP request is plain text on a socket: request line, headers, blank line, optional body.
- The status line's first digit tells you who must change: `4xx` the client, `5xx` the server.
- With keep-alive, one connection carries many requests, and `Content-Length` marks where each body ends.

**Try it:** on port 8766, send a single request without `Connection: close`. Before running, predict what `send()` does. Then run it and check.

## Check yourself

1. A reply starts with `HTTP/1.1 503 Service Unavailable`. Whose side should act first?
2. On a keep-alive connection, how does the client know the first response is complete?
3. Why did port 8765 answer only one of the two requests?

<details><summary>See answers</summary>

1. The server's side. `5xx` means the server failed. A client may retry later, but nothing in its own request is wrong.
2. It reads the headers, finds `Content-Length: 54`, and reads exactly 54 more bytes. Anything after that belongs to the next response.
3. `http.server` speaks `HTTP/1.0` by default. It closes the connection after one response, so the second request's bytes are never read.

</details>

**Read more:** before these bytes can flow, DNS turns a name into an IP and TLS wraps the socket for HTTPS. Each gets its own lesson later in the series.

*Next up — Part 7: Databases: Make a Slow Query Fast with One Index.*
