---
title: 'Cache tools/list và prompt cache'
description: 'Cache tools/list của shop server Phần 5 đúng bằng ttlMs, rồi hash prompt prefix dựng từ danh sách tool. Thứ tự tool ổn định giữ hash y hệt giữa các replica, còn thứ tự theo set làm hash đổi. Chỉ dùng Python stdlib, in cache hit/miss theo từng lượt.'
date: 2026-12-25
category: AI
tags: [agent-protocols, mcp, caching, prompt-caching]
lang: vi
translationKey: agent-protocols-06-caching-tools-list
series: agent-protocols
part: 6
draft: true
---

Lượt nào agent cũng gửi danh sách tool cho model. Có hai lớp cache giúp đỡ tốn công. Client không gọi lại `tools/list` khi kết quả cũ còn tươi. Phía provider thì dùng lại prompt prefix đã gặp. Bài này làm cho cả hai cùng hit. Bạn cần sẵn `server.py` và `client.py` từ Phần 5.

## Bạn sẽ dựng được gì

Agent chạy bốn lượt, mỗi lượt rơi vào một replica server khác nhau. Danh sách tool nằm trong prompt prefix. Một prompt cache giả lấy hash của prefix làm khoá và đếm số lần hit. Lần chạy đầu để `set` quyết định thứ tự tool, lần sau sort tool theo tên:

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

**Có gì mới (2026):** [changelog bản 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) bắt buộc `ttlMs` và `cacheScope` trên result của `tools/list` và các list khác. Changelog cũng khuyên server trả tool "in a deterministic order" (SHOULD) để prompt cache của LLM hit nhiều hơn.

## 5 thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **`ttlMs`** | Số mili giây client có thể coi result là còn tươi (MAY), giống `max-age` của HTTP. `0` hoặc thiếu nghĩa là cũ ngay. |
| **`cacheScope`** | `"public"`: ai cũng có thể dùng chung bản cache. `"private"`: chỉ dùng lại trong cùng authorization context. |
| **Cache key** | Tên method cộng các param làm đổi kết quả, ví dụ `cursor`. |
| **Prompt prefix** | Phần byte đầu của request gửi model: định nghĩa tool trước, system text sau. |
| **Prefix hash** | SHA-256 của phần byte đó. Hash giống nhau nghĩa là prefix giống nhau, nên cache của provider dùng lại được. |

Luật cho hai field lấy từ [trang caching của spec 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching).

## 1. Cache tools/list đúng bằng ttlMs

**Input.** Từ Phần 2, server đã trả `ttlMs: 300000, cacheScope: "public"`. Ta dùng đồng hồ giả nhảy tới giây thứ 0, 60, 299 và 301, khỏi phải ngồi chờ năm phút:

```mermaid
sequenceDiagram
  participant C as client.py
  participant S as server.py
  C->>S: t=0s · tools/list
  S-->>C: 3 tool · ttlMs 300000 · cacheScope public
  Note over C: còn tươi tới t=300s
  Note over C: t=60s và t=299s · lấy từ cache, không gửi request
  C->>S: t=301s · đã cũ, gọi lại tools/list
  S-->>C: 3 tool · ttlMs 300000
```

**Code.** Trong `server.py`, nâng `SERVER_INFO` lên `"0.6.0"`. Trong `client.py`, thêm `os` vào dòng import, đổi version của client thành `"0.6.0"`. Sau đó thay khối `proc = subprocess.Popen(...)` bằng hai hàm dưới đây. Mỗi process server đóng vai một replica:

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

Thay toàn bộ phần sau hàm `call()` bằng:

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

**Để ý:** hai trong bốn lần cần danh sách tool không hề chạm tới server. Client chỉ kiểm tra độ tươi khi thật sự cần dùng. Spec dặn client không nên biến `ttlMs` thành bộ hẹn giờ poll chạy nền (SHOULD NOT).

## 2. Hash prompt prefix trên hai replica

Giả sử server giờ gom tool từ nhiều module và lọc trùng theo tên bằng một `set`. Python random hoá hash của string theo từng process. Vì vậy mỗi replica có thể duyệt cái set đó theo một thứ tự khác.

**Code.** Trong `server.py`, thay hàm `tools_list()`:

```python
def tools_list(params):
    by_name = {t["name"]: t for t in TOOLS}   # merged from modules, deduped
    names = set(by_name)                      # BUG: set order is not stable
    return {"tools": [by_name[n] for n in names],
            "ttlMs": 300000, "cacheScope": "public"}
```

Trong `client.py`, thêm `hashlib` vào dòng import. Thay các dòng từ `fake_now = 0.0` trở xuống bằng:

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

**Để ý:** vẫn ba tool đó, vẫn 573 ký tự, nhưng hash khác nhau. `sort_keys=True` cố định thứ tự key bên trong mỗi tool, còn thứ tự của cả danh sách thì không.

```mermaid
flowchart LR
  R1["replica 1"] -->|"get_order, export_orders, cancel_order"| P1["prefix 573 ký tự"]
  R2["replica 2"] -->|"export_orders, get_order, cancel_order"| P2["prefix 573 ký tự"]
  P1 -->|"sha256 895edfcdbde6"| K{"prompt cache"}
  P2 -->|"sha256 4464b36c7677"| K
  K -->|"hai khoá, không dùng lại được"| M["MISS ở lượt 2"]
```

## 3. Sort tool rồi đếm số lần prompt cache hit

**Code.** Trong `server.py`, đặt thứ tự sau một công tắc để tiện so sánh. Mặc định là sort:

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

Trong `client.py`, xoá dòng `print` in chữ `MISS` trong `ListCache.get`. Sau đó thay vòng lặp replica bằng một cache giả và bốn lượt hỏi. `MockPromptCache` đóng vai prompt cache của provider để bạn chạy bài mà không cần key. Bản giả này chỉ là một set chứa các prefix hash, không phải API thật:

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

**Output** (`python3 client.py`; lần chạy `TOOL_ORDER=set` nằm ở đầu bài):

```text
TOOL_ORDER = sorted
turn 1  replica 1  prefix 3560ef2df792  MISS  first tool cancel_order
turn 2  replica 2  prefix 3560ef2df792  HIT   first tool cancel_order
turn 3  replica 3  prefix 3560ef2df792  HIT   first tool cancel_order
turn 4  replica 4  prefix 3560ef2df792  HIT   first tool cancel_order
3 of 4 turns hit, 429 of 572 prefix tokens cached
```

**Để ý:** với `set`, lượt 4 hit chỉ vì replica 1 và 4 tình cờ ra cùng thứ tự. Khi đã sort, replica nào cũng gửi đúng 573 byte như nhau, nên chỉ lượt đầu phải trả giá. Cache thật cũng theo luật này. [Hướng dẫn prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) của một provider dựng prefix theo thứ tự tools, system, rồi messages, và đòi "100 percent identical prompt segments". Cache thật còn bỏ qua prefix ngắn hơn một độ dài tối thiểu, điều mà bản giả này không tính.

## Lỗi hay gặp: nhét đồng hồ vào prefix

Tool đã sort, nhưng system text giờ mở đầu bằng giờ hiện tại (import `datetime` và `timezone` từ module `datetime`):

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

Chỉ một byte thay đổi ở đầu là mọi thứ phía sau mất cache. **Cách sửa:** giữ prefix tĩnh, đưa phần hay đổi như giờ hiện tại vào user message, nằm sau phần đã cache.

## Tóm tắt

- `tools/list` mang `ttlMs` và `cacheScope`. Cache theo method cộng param, chỉ gọi lại khi đã cũ và đang cần.
- Prompt cache so khớp từng byte. Cùng bộ tool mà khác thứ tự là một prefix khác.
- Trả tool theo thứ tự tất định, ở đây là `sorted()`, để replica nào cũng ra cùng một prefix hash.

**Thử ngay:** đổi `ttlMs` thành `0` trong bản `tools_list()` của Bước 1, rồi chạy lại Bước 1. Đoán trước sẽ có bao nhiêu dòng `MISS`, rồi mới chạy.

## Tự kiểm tra

1. Server trả `ttlMs: -5`. Client nên coi danh sách còn tươi trong bao lâu?
2. Client đã cache trang ứng với `cursor: "p2"`. Có thể lấy bản cache đó để trả lời `tools/list` không kèm cursor không?
3. Bạn thêm tool thứ tư là `refund_order` và deploy lên mọi replica. Prompt cache ở lượt kế tiếp ra sao, và các lượt sau đó thì sao?

<details><summary>Xem đáp án</summary>

1. Bằng 0. Spec dặn client bỏ qua `ttlMs` âm và coi như `0` (SHOULD). Đoạn `max(..., 0)` làm đúng việc này.
2. Không. Cursor là một phần của cache key. Spec cấm trả bản cache cho request có param khác (MUST NOT).
3. Một lần MISS, vì định nghĩa tool đổi nên byte của prefix cũng đổi. Các lượt sau hit lại hết, vì mọi replica sort cùng bốn tool.

</details>

**Đọc thêm:** bài bỏ qua `notifications/tools/list_changed` trên stream `subscriptions/listen`, thứ làm bản cache còn tươi mất hiệu lực ngay. Pagination cũng để dành: mỗi trang có `ttlMs` riêng, và mọi trang dùng chung một `cacheScope`. Gateway cache dùng chung mà vẫn tôn trọng `"private"` cũng chưa nói tới.

*Bài tiếp theo — Phần 7: Cho agent viết code thay vì gọi tool.*
