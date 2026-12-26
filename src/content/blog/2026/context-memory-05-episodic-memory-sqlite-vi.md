---
title: 'Episodic memory bằng SQLite'
description: 'Lưu những gì đã xảy ra ở các phiên trước vào một file SQLite, chấm điểm từng ký ức bằng recency × importance × relevance, rồi in top 3 cho câu hỏi mới. Tắt decay thì địa chỉ cũ thắng, và agent giao hàng nhầm căn hộ.'
date: 2026-12-25
category: AI
tags: [context-memory, episodic-memory, sqlite, ai-agents]
lang: vi
translationKey: context-memory-05-episodic-memory-sqlite
series: context-memory
part: 5
draft: true
---

Phần 4 ghi chú trong một context. Bài này giữ ghi chú cả sau khi phiên kết thúc. Bạn sẽ ghi các episode vào một file SQLite, chấm điểm chúng ở phiên mới, rồi chỉ gửi top 3 cho model. Cần module `sqlite3` có sẵn của Python và file `context_budget.py` của Phần 1.

## Bạn sẽ dựng được gì

Một phiên mới hỏi một câu. Script chấm điểm năm ký ức cũ, giữ lại ba, rồi model trả lời dựa trên ba ký ức này:

```text
half_life = 14  (memory block ~42 tokens)
id  age  recency  import.  relev.  score  text
 5    5    0.781      0.7    0.67  0.364  I moved. Ship orders to flat 7C, River Road now.
 3   40    0.138      0.9    0.33  0.041  Order 1140 arrived damaged, refund opened.
 1   57    0.059      0.8    0.67  0.032  Ship my orders to flat 3B, Hill Street.
model said: {"text": "I will ship your new order to flat 7C, River Road."}
```

Cột `age` tính bằng ngày. Các cột còn lại được giải thích ở bước 2.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Episode** | Một việc đã xảy ra ở phiên trước, lưu thành một dòng ngắn kèm thời điểm. |
| **Episodic memory** | Kho episode sống lâu hơn một phiên, được tra lại khi phiên sau bắt đầu. |
| **Importance** | Điểm 1–10 chấm lúc ghi episode: 1 là chuyện phiếm, 10 là không được quên. |
| **Recency decay** | Trọng số giảm một nửa sau mỗi `half_life` ngày, nên episode cũ nặng ký ít hơn. |
| **Top-k recall** | Chấm điểm mọi episode theo câu hỏi mới, chỉ đưa `k` cái cao nhất vào prompt. |

## 1. Bốn phiên ghi episode vào `memory.db`

**Input.** Một khách hàng, bốn phiên trong 55 ngày. Mỗi phiên để lại một hoặc hai dòng:

| session | day | episode |
|---|---|---|
| 1 | 3 | Ship my orders to flat 3B, Hill Street. |
| 1 | 3 | Thanks, have a nice weekend! |
| 2 | 20 | Order 1140 arrived damaged, refund opened. |
| 3 | 41 | Contact me by email only, never by phone. |
| 4 | 55 | I moved. Ship orders to flat 7C, River Road now. |

**Code.** MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm là `rate()`. Ở đây mock trả lần lượt năm điểm importance soạn sẵn. Lưu thành `episodic.py`:

```python
import json, sqlite3

DAY = 86400
START = 1_780_000_000          # fixed clock so the output is the same every run

class MockLLM:
    """Plays the model so you can run without a key. It replays importance
       ratings written in advance, one per call, in order."""
    def __init__(self, replies):
        self.replies = list(replies)
    def rate(self, text):
        out = {"importance": self.replies.pop(0)}
        print(f"model said: {json.dumps(out)}")
        return out["importance"]

def open_db(path="memory.db"):
    db = sqlite3.connect(path)
    db.execute("""CREATE TABLE IF NOT EXISTS episodes (
        id INTEGER PRIMARY KEY, session INTEGER, ts INTEGER,
        text TEXT, importance INTEGER)""")
    return db

def remember(db, llm, session, day, text):
    imp = llm.rate(text)                                   # 1 = chit-chat, 10 = must not forget
    db.execute("INSERT INTO episodes (session, ts, text, importance) VALUES (?, ?, ?, ?)",
               (session, START + day * DAY, text, imp))
    db.commit()

# four past sessions with one customer: (session, day, what happened)
SESSIONS = [
    (1,  3, "Ship my orders to flat 3B, Hill Street."),
    (1,  3, "Thanks, have a nice weekend!"),
    (2, 20, "Order 1140 arrived damaged, refund opened."),
    (3, 41, "Contact me by email only, never by phone."),
    (4, 55, "I moved. Ship orders to flat 7C, River Road now."),
]

if __name__ == "__main__":
    db = open_db()
    db.execute("DELETE FROM episodes")                     # clean start for the demo
    llm = MockLLM([8, 1, 9, 7, 7])
    for session, day, text in SESSIONS:
        remember(db, llm, session, day, text)
    print()
    for row in db.execute("SELECT id, session, (ts - ?) / ?, importance, text FROM episodes", (START, DAY)):
        print("id {} session {} day {:>2} importance {:>2}  {}".format(*row))
```

**Output** khi chạy `python3 episodic.py`:

```text
model said: {"importance": 8}
model said: {"importance": 1}
model said: {"importance": 9}
model said: {"importance": 7}
model said: {"importance": 7}

id 1 session 1 day  3 importance  8  Ship my orders to flat 3B, Hill Street.
id 2 session 1 day  3 importance  1  Thanks, have a nice weekend!
id 3 session 2 day 20 importance  9  Order 1140 arrived damaged, refund opened.
id 4 session 3 day 41 importance  7  Contact me by email only, never by phone.
id 5 session 4 day 55 importance  7  I moved. Ship orders to flat 7C, River Road now.
```

**Để ý:** importance chỉ chấm một lần lúc ghi, không chấm lại mỗi lần tra. Địa chỉ cũ được 8 điểm, địa chỉ mới chỉ 7. Người chấm thật cũng dễ chấm lệch như vậy.

## 2. Phiên mới lấy ra top 3

**Input.** Ngày 60, một process mới. Từ bốn phiên trước, thứ duy nhất còn lại là file. Câu hỏi: "Where should you ship my new order?". Công thức điểm:

```text
score      = recency × importance × relevance
recency    = 0.5 ** (age_days / half_life)        half_life = 14 days
importance = rating / 10
relevance  = share of the question's words that also appear in the episode
```

Relevance ở đây chỉ là stub đếm từ trùng, khá thô. Phần 8 sẽ thay bằng BM25. Ba thừa số nhân với nhau, nên episode có relevance bằng 0 thì điểm bằng 0, dù importance cao đến đâu.

```mermaid
flowchart LR
  S1["phiên 1, ngày 3<br/>'flat 3B', importance 8"] --> DB[("memory.db<br/>5 episode")]
  S2["phiên 2, ngày 20<br/>'đơn 1140 hỏng', importance 9"] --> DB
  S4["phiên 4, ngày 55<br/>'flat 7C', importance 7"] --> DB
  Q["phiên 5, ngày 60<br/>'Giao đơn mới tới đâu?'"] --> R["chấm cả 5<br/>giữ top 3"]
  DB --> R
  R -- "~42 token" --> M["model<br/>'giao tới flat 7C'"]
```

**Code.** Lưu thành `recall.py`, đặt cạnh `episodic.py`:

```python
import re
from episodic import DAY, START, open_db

STOP = {"a", "an", "the", "to", "my", "our", "us", "we", "you", "should", "where", "is", "of", "from", "and"}

def words(text):
    """Lower-case words, stop words removed, trailing 's' cut: 'Orders' -> 'order'."""
    return {w.rstrip("s") for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP}

def relevance(query, text):
    q = words(query)
    return len(q & words(text)) / len(q)          # share of query words the memory contains

def recency(age_days, half_life):
    return 1.0 if half_life is None else 0.5 ** (age_days / half_life)

def recall(db, query, now_day, k=3, half_life=14):
    """score = recency x importance x relevance, highest first."""
    rows = []
    for id_, ts, text, imp in db.execute("SELECT id, ts, text, importance FROM episodes"):
        age = (START + now_day * DAY - ts) / DAY
        r, i, v = recency(age, half_life), imp / 10, relevance(query, text)
        rows.append((r * i * v, id_, age, r, i, v, text))
    return sorted(rows, reverse=True)[:k]

def show(rows):
    print(f"{'id':>2} {'age':>4} {'recency':>8} {'import.':>8} {'relev.':>7} {'score':>6}  text")
    for score, id_, age, r, i, v, text in rows:
        print(f"{id_:>2} {age:>4.0f} {r:>8.3f} {i:>8.1f} {v:>7.2f} {score:>6.3f}  {text}")

QUESTION = "Where should you ship my new order?"

db = open_db()                                     # a new process: only the file carries memory
print(f"new session, day 60: {QUESTION!r}")
print(f"query words: {sorted(words(QUESTION))}\n")
show(recall(db, QUESTION, now_day=60))
```

**Output** khi chạy `python3 recall.py`:

```text
new session, day 60: 'Where should you ship my new order?'
query words: ['new', 'order', 'ship']

id  age  recency  import.  relev.  score  text
 5    5    0.781      0.7    0.67  0.364  I moved. Ship orders to flat 7C, River Road now.
 3   40    0.138      0.9    0.33  0.041  Order 1140 arrived damaged, refund opened.
 1   57    0.059      0.8    0.67  0.032  Ship my orders to flat 3B, Hill Street.
```

**Để ý:** episode 1 và 5 khớp câu hỏi như nhau (0.67). Recency quyết định thứ hạng: episode 5 ngày tuổi còn 0.781 trọng số, episode 57 ngày tuổi chỉ còn 0.059. Câu chào (id 2) và luật chỉ liên lạc qua email (id 4) không có từ nào trùng câu hỏi, nên được 0 điểm và bị loại.

## 3. Tắt decay thì địa chỉ cũ thắng

**Input.** Vẫn file đó, vẫn câu hỏi đó, nhưng đặt `half_life=None` nên recency của mọi episode đều là 1.0. Mock model đọc khối memory từ trên xuống và lấy địa chỉ xuất hiện đầu tiên.

```mermaid
xychart-beta
  title "Trọng số recency theo tuổi, tính bằng ngày (đường cong: half_life 14, đường thẳng: không decay)"
  x-axis "tuổi, ngày" ["0", "5 (id 5)", "14", "28", "40 (id 3)", "57 (id 1)"]
  y-axis "recency" 0 --> 1.1
  line [1.0, 0.781, 0.5, 0.25, 0.138, 0.059]
  line [1.0, 1.0, 1.0, 1.0, 1.0, 1.0]
```

Đường đi xuống là `half_life = 14`. Đường nằm ngang ở mức 1.0 là không decay.

**Code.** Thêm vào `recall.py`:

```python
import contextlib, io, json
with contextlib.redirect_stdout(io.StringIO()):   # Part 1 prints its demo tables on import
    from context_budget import est_tokens

def memory_block(rows):
    return "Memories, most useful first:\n" + "\n".join(f"- {r[-1]}" for r in rows)

def answer(block):
    """MockLLM rule: read memories top to bottom, use the first address found."""
    m = re.search(r"flat \w+, \w+ \w+", block)
    out = {"text": f"I will ship your new order to {m.group()}." if m else "Which address should I use?"}
    print(f"model said: {json.dumps(out)}")

for half_life in (14, None):
    rows = recall(db, QUESTION, now_day=60, half_life=half_life)
    block = memory_block(rows)
    print(f"\nhalf_life = {half_life}  (memory block ~{est_tokens(block)} tokens)")
    show(rows)
    answer(block)
```

**Output:**

```text
…
half_life = 14  (memory block ~42 tokens)
id  age  recency  import.  relev.  score  text
 5    5    0.781      0.7    0.67  0.364  I moved. Ship orders to flat 7C, River Road now.
 3   40    0.138      0.9    0.33  0.041  Order 1140 arrived damaged, refund opened.
 1   57    0.059      0.8    0.67  0.032  Ship my orders to flat 3B, Hill Street.
model said: {"text": "I will ship your new order to flat 7C, River Road."}

half_life = None  (memory block ~42 tokens)
id  age  recency  import.  relev.  score  text
 1   57    1.000      0.8    0.67  0.533  Ship my orders to flat 3B, Hill Street.
 5    5    1.000      0.7    0.67  0.467  I moved. Ship orders to flat 7C, River Road now.
 3   40    1.000      0.9    0.33  0.300  Order 1140 arrived damaged, refund opened.
model said: {"text": "I will ship your new order to flat 3B, Hill Street."}
```

**Để ý:** hai lần chạy gửi cùng ba dòng, cùng khoảng 42 token. Chỉ thứ tự là khác. Không có decay, importance cao hơn đẩy flat 3B lên đầu. Model thật có thể vẫn nhận ra câu "I moved", nhưng khi đó đúng hay sai là nhờ may.

## Lỗi hay gặp: quên `commit()`

```python
from episodic import MockLLM, open_db, START, DAY

def remember_no_commit(db, llm, session, day, text):
    """BUG: the INSERT stays in an open transaction that no other connection can see."""
    db.execute("INSERT INTO episodes (session, ts, text, importance) VALUES (?, ?, ?, ?)",
               (session, START + day * DAY, text, llm.rate(text)))

db = open_db("mistake.db")
remember_no_commit(db, MockLLM([6]), 5, 59, "Gift wrap the next order, please.")
print("this session sees:", db.execute("SELECT COUNT(*) FROM episodes").fetchone()[0])
print("next session sees:", open_db("mistake.db").execute("SELECT COUNT(*) FROM episodes").fetchone()[0])
```

**Output:**

```text
model said: {"importance": 6}
this session sees: 1
next session sees: 0
```

**Cách sửa:** gọi `db.commit()` sau mỗi lần ghi, hoặc bọc phần ghi trong `with db:`. Module `sqlite3` của Python tự mở transaction khi gặp `INSERT`. Phiên đang ghi vẫn thấy dòng vừa thêm nên test vẫn qua. Process thoát là dòng đó bị rollback.

## Tóm tắt

- Mỗi episode là một dòng ngắn có thời điểm và điểm importance, lưu trong file sống lâu hơn phiên.
- Điểm = recency × importance × relevance. Chỉ `k` episode cao nhất được vào prompt.
- Không có decay, một episode cũ importance cao sẽ thắng episode mới hơn đã thay thế thông tin cũ.

**Thử ngay:** đặt `half_life=200` ở lệnh gọi của bước 2. Đoán xem địa chỉ nào đứng đầu rồi mới chạy.

## Tự kiểm tra

1. Episode 3 (importance 9) lọt top 3, còn episode 4 (importance 7, mới hơn) thì không. Vì sao?
2. Vì sao chấm importance lúc ghi, không chấm lúc tra?
3. Decay đẩy flat 3B xuống cuối nhưng vẫn gửi nó đi. Làm gì để bỏ hẳn dòng này?

<details><summary>Xem đáp án</summary>

1. Episode 4 không có từ nào trùng câu hỏi, nên relevance bằng 0. Trong phép nhân, chỉ cần một thừa số bằng 0 là cả điểm bằng 0.
2. Mỗi lần chấm tốn một lần gọi model. Chấm lúc ghi thì mỗi episode trả một lần. Chấm lúc tra thì câu hỏi mới nào cũng phải trả lại cho mọi episode.
3. Lưu "địa chỉ" thành một fact, giá trị mới ghi đè giá trị cũ. Đó là semantic memory, Phần 6.

</details>

**Đọc thêm:** công thức ba thừa số lấy từ bài báo [Generative Agents](https://arxiv.org/abs/2304.03442). Bài báo chuẩn hoá ba điểm rồi cộng lại. Thay phần đếm từ trùng bằng một cách xếp hạng thật là Phần 8 (BM25).

*Bài tiếp theo — Phần 6: Semantic memory: fact, trùng lặp, mâu thuẫn.*
