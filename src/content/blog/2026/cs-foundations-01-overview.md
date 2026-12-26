---
title: 'CS Foundations in 10 Minutes: Follow One Order Through Every Layer'
description: 'One 40-line Python script takes a coffee order from source code to bytecode, into a process, across an HTTP socket and into a database, printing real output at each layer. Then a map of which later part goes deeper on each one.'
date: 2026-07-27
category: Developer
tags: [cs-foundations, career, learning]
lang: en
translationKey: cs-foundations-01
series: cs-foundations
part: 1
cover: images/cs-foundations-map.png
---

Every bug you will debug lives in one of a few layers under your framework. In this first lesson you follow one coffee order through four of them with a single script: code, process, network, database. You need basic Python on Linux (step 2 reads `/proc`).

## What you will build

One script, `trace_order.py`, built in four steps. These lines from its output show the same order at every layer:

```text
9 bytecode instructions: RESUME LOAD_FAST LOAD_CONST BINARY_SUBSCR LOAD_FAST LOAD_CONST BINARY_SUBSCR BINARY_OP RETURN_VALUE
server listening on fd 3 -> socket:
reply: b'HTTP/1.0 201 Created'
stored row: (1, 'coffee', 2, 3.5)
by id   -> SEARCH orders USING INTEGER PRIMARY KEY (rowid=?)
by item -> SCAN orders
```

```mermaid
flowchart LR
  A["Source<br/>qty * price"] -- "9 bytecode instructions" --> B["Process<br/>pid, fd 0-2 terminal"]
  B -- "fd 3 socket<br/>128 bytes POST /orders" --> C["HTTP server<br/>201 Created"]
  C -- "INSERT (1, 'coffee', 2, 3.5)" --> D[("SQLite<br/>orders")]
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Bytecode** | The small instructions Python compiles your source into before running it. |
| **Process** | A running program: its own memory, an ID (pid) and a table of open files. |
| **File descriptor (fd)** | A small integer the OS hands you for each open file, terminal or socket. |
| **Query plan** | The database's chosen route to the rows: `SEARCH` with an index, `SCAN` without. |

## 1. Code: see the instructions Python runs

**Input.** One order: `{"id": 1, "item": "coffee", "qty": 2, "price": 3.5}`.

**Code.** Save this as `trace_order.py`:

```python
import dis

order = {"id": 1, "item": "coffee", "qty": 2, "price": 3.5}

def order_total(o):
    return o["qty"] * o["price"]

print("total:", order_total(order))
ops = list(dis.get_instructions(order_total))
print(len(ops), "bytecode instructions:", " ".join(i.opname for i in ops))
```

**Output** (Python 3.13):

```text
total: 7.0
9 bytecode instructions: RESUME LOAD_FAST LOAD_CONST BINARY_SUBSCR LOAD_FAST LOAD_CONST BINARY_SUBSCR BINARY_OP RETURN_VALUE
```

**Notice:** one line of source became 9 instructions. Each `o["..."]` lookup costs three of them (`LOAD_FAST LOAD_CONST BINARY_SUBSCR`).

## 2. Process: ask the OS what you hold

**Code.** Add to `trace_order.py`. On Linux, `/proc/self/fd` lists this process's open file descriptors.

```python
import os

def open_fds():
    out = {}
    for fd in sorted(os.listdir("/proc/self/fd"), key=int):
        try:
            out[int(fd)] = os.readlink(f"/proc/self/fd/{fd}")
        except FileNotFoundError:
            pass   # the fd listdir itself used, already closed
    return out

print("pid:", os.getpid())
for fd, target in open_fds().items():
    print(f"  fd {fd} -> {target}")
```

**Output:**

```text
pid: 2163040
  fd 0 -> /dev/pts/19
  fd 1 -> /dev/pts/19
  fd 2 -> /dev/pts/19
```

**Notice:** before you open anything, the process already holds 3 fds: stdin, stdout and stderr, all pointing at your terminal. Your pid and pts number will differ.

## 3. Network: send the order as raw bytes

**Input.** The same order, serialized to JSON and sent over a socket to a tiny shop server running on `127.0.0.1`.

```mermaid
sequenceDiagram
  participant C as Client socket
  participant S as Shop server (fd 3)
  participant D as SQLite
  C->>S: POST /orders, Content-Length 51, body {"id": 1, ...}
  S->>D: INSERT (1, 'coffee', 2, 3.5)
  S-->>C: HTTP/1.0 201 Created
```

**Code.** Add:

```python
import json, socket, sqlite3, threading
from http.server import HTTPServer, BaseHTTPRequestHandler

db = sqlite3.connect(":memory:", check_same_thread=False)
db.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, item TEXT, qty INT, price REAL)")

class Shop(BaseHTTPRequestHandler):
    def do_POST(self):
        o = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        db.execute("INSERT INTO orders VALUES (:id, :item, :qty, :price)", o)
        self.send_response(201)
        self.send_header("Content-Length", "0")
        self.end_headers()
    def log_message(self, *args):
        pass   # keep the terminal quiet

server = HTTPServer(("127.0.0.1", 0), Shop)
threading.Thread(target=server.serve_forever, daemon=True).start()
print("server listening on fd 3 ->", open_fds()[3][:7])

body = json.dumps(order).encode()
request = (b"POST /orders HTTP/1.0\r\nContent-Type: application/json\r\n"
           b"Content-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body)
with socket.create_connection(server.server_address) as s:
    s.sendall(request)
    print(f"sent {len(request)} bytes:")
    print(request)
    print("reply:", s.recv(1024).split(b"\r\n")[0])
```

**Output:**

```text
server listening on fd 3 -> socket:
sent 128 bytes:
b'POST /orders HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: 51\r\n\r\n{"id": 1, "item": "coffee", "qty": 2, "price": 3.5}'
reply: b'HTTP/1.0 201 Created'
```

**Notice:** the listening socket took fd 3, the next free number after the terminal. To the OS, a network connection is one more open file. HTTP is just text: headers, a blank line (`\r\n\r\n`), then exactly 51 bytes of body.

## 4. Database: ask how the row will be found

**Code.** Add:

```python
print("stored row:", db.execute("SELECT * FROM orders WHERE id = 1").fetchone())
for label, where in (("by id  ", "id = 1"), ("by item", "item = 'coffee'")):
    plan = db.execute(f"EXPLAIN QUERY PLAN SELECT * FROM orders WHERE {where}").fetchone()
    print(label, "->", plan[3])
```

**Output:**

```text
stored row: (1, 'coffee', 2, 3.5)
by id   -> SEARCH orders USING INTEGER PRIMARY KEY (rowid=?)
by item -> SCAN orders
```

**Notice:** both queries return the same row, but by different routes. Lookup by `id` uses the key. Lookup by `item` reads every row, which is fine for 1 order and slow for a million.

## Common mistake: a wrong Content-Length

The layers trust each other. Change one header number and the failure shows up two layers away. Send the same request claiming 40 bytes instead of 51:

```python
bad = request.replace(b"Content-Length: 51", b"Content-Length: 40")
with socket.create_connection(server.server_address) as s:
    s.sendall(bad)
    print("reply:", s.recv(1024))
print("rows in orders:", db.execute("SELECT count(*) FROM orders").fetchone()[0])
```

**Output** (traceback trimmed):

```text
Exception occurred during processing of request from ('127.0.0.1', 44450)
…
json.decoder.JSONDecodeError: Unterminated string starting at: line 1 column 39 (char 38)
reply: b''
rows in orders: 1
```

**Fix:** never build the header by hand from a guess. Compute it from the bytes you send, as `len(body)` does in step 3. The client saw only an empty reply. The real cause sat in the server's log.

## The map: where each layer goes deeper

| Part | Lesson | What you will be able to do |
|---|---|---|
| 2 | [How Computers Run Your Code: Count the Instructions Python Executes](/blog/2026/cs-foundations-02-how-computers-run-code) | Count bytecode per item and see why `sum()` is 5x faster than your loop. |
| 3 | [Hash Index: Turn a One-Second Join into Two Milliseconds](/blog/2026/cs-foundations-03-data-structures) | Replace a loop inside a loop with a dict lookup. |
| 4 | [Big-O by Counting: Double the Input, Read the Ratio](/blog/2026/cs-foundations-04-big-o-thinking) | Read linear vs quadratic from how a step count grows. |
| 5 | [Too Many Open Files: Cause a File-Descriptor Leak, Then Fix It](/blog/2026/cs-foundations-05-operating-systems) | Find leaked fds in `/proc` and fix them with `with`. |
| 6 | [See an HTTP Request Byte by Byte](/blog/2026/cs-foundations-06-networking) | Read 404s and keep-alive straight off a raw socket. |
| 7 | [Databases: Make a Slow Query Fast with One Index](/blog/2026/cs-foundations-07-databases) | Turn `SCAN` into `SEARCH` with one index. |
| 8 | [Concurrency: Five Sales, Counter Says One](/blog/2026/cs-foundations-08-concurrency) | Reproduce a lost update and fix it with a lock. |
| 9 | [Find the Commit That Broke It: a Test Plus git bisect run](/blog/2026/cs-foundations-09-engineering-practices) | Let Git find the bad commit from one test. |
| 10 | [Design Patterns: Replace an if/elif Chain with a Strategy Dict](/blog/2026/cs-foundations-10-design-patterns) | Add a feature without editing existing functions. |

Parts 11 and 12 cover security basics and the path from school project to production.

## Recap

- One line of Python becomes bytecode, runs inside a process, travels as bytes and lands as a row.
- Sockets, terminals and files are all file descriptors to the OS.
- When something breaks, ask which layer it broke in, then read that layer's output.

**Try it:** add `CREATE INDEX idx_item ON orders(item)` before step 4. Predict the `by item` line, then run it.

## Check yourself

1. Your service fails with `Too many open files` but opens no files. What else uses fds?
2. In step 3, why did the server get fd 3 and not fd 0?

<details><summary>See answers</summary>

1. Sockets. Every network connection, including ones to a database, holds an fd until it is closed. Part 5 shows how to find them.
2. The OS gives the lowest free number. Fds 0, 1 and 2 were already taken by stdin, stdout and stderr.

</details>

**Read more:** the old version of this post argued why fundamentals still matter next to AI assistants and offered a six-pillar self-assessment. Both may return as a short standalone note.

*Next up — Part 2: How Computers Run Your Code: Count the Instructions Python Executes.*
