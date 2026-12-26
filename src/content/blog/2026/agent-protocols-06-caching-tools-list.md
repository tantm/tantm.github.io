---
title: 'Caching tools/list and Prompt-Cache Hits'
description: 'Cache the Part 5 shop server''s tools/list for exactly ttlMs, then hash the prompt prefix built from it. A stable tool order keeps the hash identical across replicas, a set-ordered list breaks it. Python stdlib only, cache hits and misses printed per turn.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, caching, prompt-caching]
lang: en
translationKey: agent-protocols-06-caching-tools-list
series: agent-protocols
part: 6
draft: true
---

An agent sends its tool list to the model on every turn. Two caches can save that work. The client skips `tools/list` while the answer is fresh, and the model provider reuses a prompt prefix it has seen before. You will make both hit. You need `server.py` and `client.py` from Part 5.

## What you will build

Four agent turns, each served by a different server replica. The tool list goes into the prompt prefix, and a mock prompt cache keyed by the prefix hash counts the hits. The first run lets a `set` decide the tool order, the second sorts the tools:

```text
TOOL_ORDER = set
turn 1  replica 1  prefix 895edfcdbde6  MISS  first tool get_order
turn 2  replica 2  prefix 4464b36c7677  MISS  first tool export_orders
turn 3  replica 3  prefix 3560ef2df792  MISS  first tool cancel_order
turn 4  replica 4  prefix 895edfcdbde6  HIT   first tool get_order
1 of 4 turns hit, 143 of 572 prefix tokens cached

TOOL_ORDER = sorted
turn 1  replica 1  prefix 3560ef2df792  MISS  first tool cancel_order
turn 2  replica 2  prefix 3560ef2df792  HIT   first tool cancel_order
turn 3  replica 3  prefix 3560ef2df792  HIT   first tool cancel_order
turn 4  replica 4  prefix 3560ef2df792  HIT   first tool cancel_order
3 of 4 turns hit, 429 of 572 prefix tokens cached
```

**New in 2026:** the [2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) makes `ttlMs` and `cacheScope` required on `tools/list` and the other list results. It also says servers SHOULD return tools "in a deterministic order" to improve LLM prompt cache hit rates.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **`ttlMs`** | Milliseconds the client MAY treat a result as fresh, like HTTP `max-age`. `0` or absent means stale at once. |
| **`cacheScope`** | `"public"`: anyone may share the cached copy. `"private"`: only the same authorization context. |
| **Cache key** | The method plus the params that change the result, such as `cursor`. |
| **Prompt prefix** | The bytes at the start of a model request: tool definitions first, then the system text. |
| **Prefix hash** | A SHA-256 of those bytes. Same hash, same prefix, so a provider cache can reuse it. |

Field rules come from the [caching page of the 2026-07-28 spec](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching).

## 1. Cache tools/list for exactly ttlMs

**Input.** The server has answered `ttlMs: 300000, cacheScope: "public"` since Part 2. A fake clock jumps to 0, 60, 299 and 301 seconds, so you do not wait five minutes:

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: t=0s · tools/list
  S-->>C: 3 tools · ttlMs 300000 · cacheScope public
  Note over C: fresh until t=300s
  Note over C: t=60s and t=299s · served from cache, no request
  C->>S: t=301s · stale, tools/list again
  S-->>C: 3 tools · ttlMs 300000
```

**Code.** In `server.py`, bump `SERVER_INFO` to `"0.6.0"`. In `client.py`, add `os` to the imports, set the client version to `"0.6.0"`, and replace the `proc = subprocess.Popen(...)` block with two helpers. One server process stands for one replica:

```python
next_id, proc = 0, None

def start(seed=0):                        # one server process = one replica
    global proc
    env = {**os.environ, "PYTHONHASHSEED": str(seed)}
    proc = subprocess.Popen([sys.executable, "server.py"], text=True, env=env,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL)

def stop():
    proc.stdin.close()
    return proc.wait()
```

Replace everything after `call()` with:

```python
class ListCache:
    def __init__(self, clock=time.monotonic):
        self.clock, self.store = clock, {}

    def get(self, method, **params):
        key = (method, params.get("cursor"))  # method + params that change the result
        entry = self.store.get(key)
        if entry and self.clock() < entry["fresh_until"]:
            left = entry["fresh_until"] - self.clock()
            print(f"  {method}: HIT  (fresh for {left:.0f} s more)")
            return entry["result"]
        res = call(method, quiet=True, **params)["result"]
        ttl = max(res.get("ttlMs", 0), 0)     # absent or negative means 0
        self.store[key] = {"result": res, "fresh_until": self.clock() + ttl / 1000}
        print(f"  {method}: MISS (fetched, ttlMs {ttl}, cacheScope {res['cacheScope']})")
        return res

fake_now = 0.0                            # a clock we can move by hand
cache = ListCache(clock=lambda: fake_now)
start()
for fake_now in (0, 60, 299, 301):
    print(f"t={fake_now:>3}s")
    tools = cache.get("tools/list")["tools"]
print("tools:", [t["name"] for t in tools])
print("server exit code:", stop())
```

**Output:**

```text
t=  0s
  tools/list: MISS (fetched, ttlMs 300000, cacheScope public)
t= 60s
  tools/list: HIT  (fresh for 240 s more)
t=299s
  tools/list: HIT  (fresh for 1 s more)
t=301s
  tools/list: MISS (fetched, ttlMs 300000, cacheScope public)
tools: ['get_order', 'cancel_order', 'export_orders']
server exit code: 0
```

**Notice:** two of four lookups never reached the server. The client checks freshness only when it needs the list. The spec says clients SHOULD NOT turn `ttlMs` into a background polling timer.

## 2. Hash the prompt prefix on two replicas

Suppose the server now merges tools from several modules and dedupes them by name with a `set`. Python randomizes string hashes per process, so each replica may iterate that set in a different order.

**Code.** In `server.py`, replace `tools_list()`:

```python
def tools_list(params):
    by_name = {t["name"]: t for t in TOOLS}   # merged from modules, deduped
    names = set(by_name)                      # BUG: set order is not stable
    return {"tools": [by_name[n] for n in names],
            "ttlMs": 300000, "cacheScope": "public"}
```

In `client.py`, add `hashlib` to the imports and replace the lines from `fake_now = 0.0` down with:

```python
SYSTEM = "You are a shop assistant. Answer with the tools above."

def prompt_prefix(tools):                 # tools first, then system text
    return json.dumps(tools, sort_keys=True) + "\n" + SYSTEM

def fingerprint(text):
    return hashlib.sha256(text.encode()).hexdigest()[:12]

for seed in (1, 2):                       # two replicas behind one URL
    start(seed)
    tools = ListCache().get("tools/list")["tools"]   # fresh worker, empty cache
    prefix = prompt_prefix(tools)
    print(f"replica {seed}: {[t['name'] for t in tools]}")
    print(f"  prefix {len(prefix)} chars, sha256 {fingerprint(prefix)}")
    stop()
```

**Output:**

```text
  tools/list: MISS (fetched, ttlMs 300000, cacheScope public)
replica 1: ['get_order', 'export_orders', 'cancel_order']
  prefix 573 chars, sha256 895edfcdbde6
  tools/list: MISS (fetched, ttlMs 300000, cacheScope public)
replica 2: ['export_orders', 'get_order', 'cancel_order']
  prefix 573 chars, sha256 4464b36c7677
```

**Notice:** same three tools, same 573 characters, different hash. `sort_keys=True` fixes the key order inside each tool, but it cannot fix the order of the list.

```mermaid
flowchart LR
  R1["replica 1"] -->|"get_order, export_orders, cancel_order"| P1["prefix 573 chars"]
  R2["replica 2"] -->|"export_orders, get_order, cancel_order"| P2["prefix 573 chars"]
  P1 -->|"sha256 895edfcdbde6"| K{"prompt cache"}
  P2 -->|"sha256 4464b36c7677"| K
  K -->|"two keys, no reuse"| M["MISS on turn 2"]
```

## 3. Sort the tools and count prompt-cache hits

**Code.** In `server.py`, put the order behind a switch so you can compare. Sorting is the default:

```python
TOOL_ORDER = os.environ.get("TOOL_ORDER", "sorted")

def tools_list(params):
    by_name = {t["name"]: t for t in TOOLS}   # merged from modules, deduped
    names = set(by_name)                      # set order is not stable
    if TOOL_ORDER == "sorted":
        names = sorted(names)                 # same set -> same order, every time
    return {"tools": [by_name[n] for n in names],
            "ttlMs": 300000, "cacheScope": "public"}
```

In `client.py`, delete the `MISS` print in `ListCache.get`, then replace the replica loop with a mock cache and four turns. `MockPromptCache` plays the provider's prompt cache so you can run this without a key. It is a plain set of prefix hashes, not a real API:

```python
class MockPromptCache:                    # plays the provider's prompt cache
    def __init__(self):
        self.seen = set()

    def send(self, prefix, question):     # question comes after the prefix
        h = fingerprint(prefix)
        hit = h in self.seen
        self.seen.add(h)
        return h, hit, len(prefix) // 4   # rough: 4 characters per token

llm = MockPromptCache()
hits = cached = total = 0
print("TOOL_ORDER =", os.environ.get("TOOL_ORDER", "sorted"))
for turn, q in enumerate(["Where is A-1001?", "Total of A-1003?",
                          "Cancel A-1002", "Export all orders"], 1):
    start(seed=turn)                      # each turn lands on another replica
    tools = ListCache().get("tools/list")["tools"]
    stop()
    h, hit, tokens = llm.send(prompt_prefix(tools), q)
    hits, total = hits + hit, total + tokens
    cached += tokens if hit else 0
    print(f"turn {turn}  replica {turn}  prefix {h}  {'HIT ' if hit else 'MISS'}  "
          f"first tool {tools[0]['name']}")
print(f"{hits} of 4 turns hit, {cached} of {total} prefix tokens cached")
```

**Output** (`python3 client.py`; the `TOOL_ORDER=set` run is at the top of this post):

```text
TOOL_ORDER = sorted
turn 1  replica 1  prefix 3560ef2df792  MISS  first tool cancel_order
turn 2  replica 2  prefix 3560ef2df792  HIT   first tool cancel_order
turn 3  replica 3  prefix 3560ef2df792  HIT   first tool cancel_order
turn 4  replica 4  prefix 3560ef2df792  HIT   first tool cancel_order
3 of 4 turns hit, 429 of 572 prefix tokens cached
```

**Notice:** with `set`, turn 4 hits only because replicas 1 and 4 happened to share an order. Sorted, every replica sends the same 573 bytes, so only the first turn pays. Real caches work on the same rule. One provider's [prompt caching guide](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) builds the prefix as tools, then system, then messages. It requires "100 percent identical prompt segments". Real caches also skip prefixes below a minimum length, which this mock ignores.

## Common mistake: a clock inside the prefix

Tools sorted, but the system text now starts with the current time (import `datetime` and `timezone` from `datetime`):

```python
def prompt_prefix(tools):                 # BUG: the clock sits inside the prefix
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    return f"Current time: {now}\n" + json.dumps(tools, sort_keys=True) + "\n" + SYSTEM
```

**Output:**

```text
TOOL_ORDER = sorted
turn 1  replica 1  prefix 74eccd956ed2  MISS  first tool cancel_order
turn 2  replica 2  prefix 573d789b643d  MISS  first tool cancel_order
turn 3  replica 3  prefix 6e7543886827  MISS  first tool cancel_order
turn 4  replica 4  prefix 4b7c38c8db24  MISS  first tool cancel_order
0 of 4 turns hit, 0 of 616 prefix tokens cached
```

One changing byte at the front invalidates everything after it. **Fix:** keep the prefix static and put volatile text such as the time into the user message, after the cached part.

## Recap

- `tools/list` carries `ttlMs` and `cacheScope`. Cache by method plus params, and re-fetch only when stale and needed.
- A prompt cache matches bytes. Same tools in a different order is a different prefix.
- Return tools in a deterministic order, here `sorted()`, so every replica produces the same prefix hash.

**Try it:** set `ttlMs` to `0` in the Step 1 version of `tools_list()` and rerun Step 1. Predict how many `MISS` lines you get before you run it.

## Check yourself

1. A server returns `ttlMs: -5`. How long should the client treat the list as fresh?
2. The client cached the page for `cursor: "p2"`. May it answer a `tools/list` with no cursor from that entry?
3. You add a fourth tool, `refund_order`, and deploy it to every replica. What happens to the prompt cache on the next turn, and after?

<details><summary>See answers</summary>

1. Zero. The spec says clients SHOULD ignore a negative `ttlMs` and treat it as `0`, which is what `max(..., 0)` does.
2. No. The cursor is part of the cache key, and clients MUST NOT serve a cached response for different params.
3. One MISS, because the tool definitions changed and so did the prefix bytes. After that every turn hits again, since all replicas sort the same four tools.

</details>

**Read more:** this post skips `notifications/tools/list_changed` on a `subscriptions/listen` stream, which invalidates a fresh cache entry at once. Pagination is left out too: each page carries its own `ttlMs`, and all pages share one `cacheScope`. So is a shared gateway cache that honours `"private"`.

*Next up — Part 7: Code Execution Instead of Tool Calls.*
