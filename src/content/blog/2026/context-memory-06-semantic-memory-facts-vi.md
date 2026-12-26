---
title: 'Semantic memory: fact, trùng lặp, mâu thuẫn'
description: 'Biến các episode của Phần 5 thành các dòng (subject, attribute, value, valid_from) trong SQLite, bỏ fact trùng, và đóng giá trị cũ khi hai fact mâu thuẫn. Bảng fact đi từ sáu dòng với ba địa chỉ xuống còn một địa chỉ hiện hành, địa chỉ cũ vẫn giữ làm lịch sử.'
date: 2026-12-25
category: AI
tags: [context-memory, semantic-memory, sqlite, ai-agents]
lang: vi
translationKey: context-memory-06-semantic-memory-facts
series: context-memory
part: 6
draft: true
---

Ở Phần 5, tắt decay là địa chỉ cũ thắng. Bài này lưu địa chỉ thành một fact thay vì một episode chờ xếp hạng. Bạn sẽ trích fact từ `memory.db` của Phần 5, bỏ fact trùng, rồi xử lý mâu thuẫn theo ngày. Cần `episodic.py` và `memory.db` của Phần 5, cùng `context_budget.py` của Phần 1.

## Bạn sẽ dựng được gì

Cùng bảy fact trích ra, lưu kiểu ngây thơ và lưu có hai luật:

```text
naive: every extracted fact
id  subject    attribute value                  from   to  ep
 3  customer   contact   email                    41    -  4
 5  customer   contact   Email                    61    -  6
 1  customer   ship_to   flat 3B, Hill Street      3    -  1
 4  customer   ship_to   flat 7C, River Road      55    -  5
 6  customer   ship_to   Flat 7C, River Road      62    -  7
 2  order 1140 status    damaged, refund opened   20    -  3

after dedupe + contradiction check
id  subject    attribute value                  from   to  ep
 3  customer   contact   email                    41    -  4
 1  customer   ship_to   flat 3B, Hill Street      3   55  1
 4  customer   ship_to   flat 7C, River Road      55    -  5
 2  order 1140 status    damaged, refund opened   20    -  3
```

Cột `from` là `valid_from`, cột `to` là `valid_to`, đều tính bằng ngày. Dấu gạch nghĩa là fact vẫn đang đúng. Cột `ep` là episode sinh ra fact đó.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Semantic memory** | Những gì agent biết là đúng ở hiện tại, lưu dạng fact chứ không lưu dạng sự kiện. |
| **Fact** | Một dòng `(subject, attribute, value, valid_from)`, ví dụ `customer · ship_to · flat 7C · day 55`. |
| **Duplicate** | Fact mới có value trùng một fact hiện hành, sau khi bỏ qua chữ hoa và dấu câu. |
| **Contradiction** | Hai fact hiện hành cùng subject và attribute nhưng khác value. |
| **History** | Các fact không còn hiệu lực. `valid_to` ghi ngày chúng hết đúng. |

## 1. Trích fact từ bảy episode, lưu hết

**Input.** Năm episode của Phần 5, thêm hai phiên mới hơn (ngày 61 và ngày 62). Mỗi episode được gửi cho model, model trả về một danh sách `[subject, attribute, value]`.

**Code.** MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm là `extract()`. Mock trả lần lượt bảy danh sách fact soạn sẵn. Lưu thành `facts.py` cạnh `episodic.py`:

```python
import json
from episodic import DAY, START, open_db, remember, MockLLM as Rater

class MockLLM:
    """Plays the model so you can run without a key. It replays fact lists
       written in advance, one list per episode, in order."""
    def __init__(self, replies):
        self.replies = list(replies)
    def extract(self, text):
        out = self.replies.pop(0)                  # each fact: [subject, attribute, value]
        print(f"model said: {json.dumps(out)}")
        return out

db = open_db()                                     # Part 5's file, 5 episodes
if db.execute("SELECT COUNT(*) FROM episodes").fetchone()[0] == 5:
    rater = Rater([5, 4])                          # two newer sessions, added once
    remember(db, rater, 5, 61, "Email only please, no phone calls.")
    remember(db, rater, 6, 62, "Yes, flat 7C, River Road is the right address.")

db.execute("""CREATE TABLE IF NOT EXISTS facts (
    id INTEGER PRIMARY KEY, subject TEXT, attribute TEXT, value TEXT,
    valid_from INTEGER, valid_to INTEGER, episode INTEGER)""")

C = "customer"
llm = MockLLM([
    [[C, "ship_to", "flat 3B, Hill Street"]],
    [],                                            # small talk: no fact
    [["order 1140", "status", "damaged, refund opened"]],
    [[C, "contact", "email"]],
    [[C, "ship_to", "flat 7C, River Road"]],
    [[C, "contact", "Email"]],
    [[C, "ship_to", "Flat 7C, River Road"]],
])
extracted = []                                     # (episode id, day said, fact)
for ep, ts, text in db.execute("SELECT id, ts, text FROM episodes ORDER BY ts").fetchall():
    for fact in llm.extract(text):
        extracted.append((ep, (ts - START) // DAY, fact))

def insert(db, ep, day, s, a, v, valid_to=None):
    db.execute("INSERT INTO facts (subject, attribute, value, valid_from, valid_to, episode)"
               " VALUES (?, ?, ?, ?, ?, ?)", (s, a, v, day, valid_to, ep))

def rebuild(db, add, items):
    db.execute("DELETE FROM facts")                # facts are derived, so rebuild from episodes
    for ep, day, (s, a, v) in items:
        add(db, ep, day, s, a, v)
    db.commit()

def show(db, title):
    print(f"\n{title}")
    print(f"{'id':>2}  {'subject':<10} {'attribute':<9} {'value':<22} {'from':>4} {'to':>4}  ep")
    for id_, s, a, v, f, t, ep in db.execute(
            "SELECT * FROM facts ORDER BY subject, attribute, valid_from, id"):
        print(f"{id_:>2}  {s:<10} {a:<9} {v:<22} {f:>4} {'-' if t is None else t:>4}  {ep}")

def current(db, s, a):
    return [v for (v,) in db.execute("SELECT value FROM facts WHERE subject=? AND attribute=?"
                                     " AND valid_to IS NULL", (s, a))]

rebuild(db, insert, extracted)                     # naive: store everything the model said
show(db, "naive: every extracted fact")
print("\ncurrent customer.ship_to:", current(db, C, "ship_to"))
```

**Output** khi chạy `python3 facts.py`:

```text
model said: {"importance": 5}
model said: {"importance": 4}
model said: [["customer", "ship_to", "flat 3B, Hill Street"]]
model said: []
model said: [["order 1140", "status", "damaged, refund opened"]]
model said: [["customer", "contact", "email"]]
model said: [["customer", "ship_to", "flat 7C, River Road"]]
model said: [["customer", "contact", "Email"]]
model said: [["customer", "ship_to", "Flat 7C, River Road"]]

naive: every extracted fact
id  subject    attribute value                  from   to  ep
 3  customer   contact   email                    41    -  4
 5  customer   contact   Email                    61    -  6
 1  customer   ship_to   flat 3B, Hill Street      3    -  1
 4  customer   ship_to   flat 7C, River Road      55    -  5
 6  customer   ship_to   Flat 7C, River Road      62    -  7
 2  order 1140 status    damaged, refund opened   20    -  3

current customer.ship_to: ['flat 3B, Hill Street', 'flat 7C, River Road', 'Flat 7C, River Road']
```

**Để ý:** hai dòng đầu là của bộ chấm importance ở Phần 5, chỉ hiện ở lần chạy đầu tiên. Bảng có ba dòng `ship_to` và cả ba đều đang "hiện hành". Prompt nào dựng từ bảng này cũng sẽ mang cả hai địa chỉ.

## 2. Bỏ fact trùng

**Input.** Vẫn danh sách `extracted` đó. Fact 5 và 6 lặp lại fact 3 và 4, chỉ khác chữ hoa và dấu phẩy.

**Code.** Thêm vào `facts.py`:

```python
import re

def norm(v):
    return " ".join(re.findall(r"[a-z0-9]+", v.lower()))    # 'Flat 7C, River Road' -> 'flat 7c river road'

def add_dedupe(db, ep, day, s, a, v):
    """Skip a fact whose value matches a current fact for the same subject + attribute."""
    for id_, old in db.execute("SELECT id, value FROM facts WHERE subject=? AND attribute=?"
                               " AND valid_to IS NULL", (s, a)).fetchall():
        if norm(old) == norm(v):
            print(f"duplicate: {s}.{a} = {v!r} (day {day}) matches fact {id_}, skipped")
            return
    insert(db, ep, day, s, a, v)

print()
rebuild(db, add_dedupe, extracted)
show(db, "after dedupe")
print("\ncurrent customer.ship_to:", current(db, C, "ship_to"))
```

**Output:**

```text
…
duplicate: customer.contact = 'Email' (day 61) matches fact 3, skipped
duplicate: customer.ship_to = 'Flat 7C, River Road' (day 62) matches fact 4, skipped

after dedupe
id  subject    attribute value                  from   to  ep
 3  customer   contact   email                    41    -  4
 1  customer   ship_to   flat 3B, Hill Street      3    -  1
 4  customer   ship_to   flat 7C, River Road      55    -  5
 2  order 1140 status    damaged, refund opened   20    -  3

current customer.ship_to: ['flat 3B, Hill Street', 'flat 7C, River Road']
```

**Để ý:** mất hai dòng mà không mất thông tin nào. `ship_to` vẫn còn hai giá trị hiện hành. 3B và 7C là hai địa chỉ khác nhau thật, nên dedupe không chọn giúp được.

## 3. Xử lý mâu thuẫn theo ngày, giữ giá trị cũ

**Input.** Luật gói trong một câu. Cùng subject và attribute mà khác value thì fact nói sau là hiện hành, fact nói trước được gán `valid_to`.

```mermaid
flowchart LR
  E["episode 5, ngày 55<br/>'I moved. Ship orders to flat 7C'"] --> X["extract()<br/>customer · ship_to · flat 7C"]
  X --> K{"customer.ship_to hiện hành?"}
  K -- "chưa có" --> N["thêm, là hiện hành"]
  K -- "'flat 7C' sau norm()<br/>(episode 7)" --> D["trùng: bỏ qua"]
  K -- "'flat 3B, Hill Street'<br/>từ ngày 3" --> C["mâu thuẫn: 55 ≥ 3<br/>đóng fact 1 ở ngày 55<br/>thêm flat 7C"]
```

**Code.** Thêm vào `facts.py`. Hàm `add_fact` thay cho `add_dedupe` và vẫn giữ phần kiểm tra trùng:

```python
def add_fact(db, ep, day, s, a, v):
    """Same value: skip. New value: the one said later is current, the other gets valid_to."""
    for id_, old, since in db.execute("SELECT id, value, valid_from FROM facts WHERE subject=?"
                                      " AND attribute=? AND valid_to IS NULL", (s, a)).fetchall():
        if norm(old) == norm(v):
            print(f"duplicate: {s}.{a} = {v!r} (day {day}) matches fact {id_}, skipped")
            return
        print(f"contradiction: {s}.{a} {old!r} (day {since}) vs {v!r} (day {day})")
        if day >= since:                                     # newer statement wins
            db.execute("UPDATE facts SET valid_to=? WHERE id=?", (day, id_))
            print(f"  -> fact {id_} closed at day {day}, new value is current")
        else:                                                # an old statement arrived late
            insert(db, ep, day, s, a, v, valid_to=since)
            print(f"  -> late arrival stored as history, valid until day {since}")
            return
    insert(db, ep, day, s, a, v)

def as_of(db, s, a, day):
    row = db.execute("SELECT value FROM facts WHERE subject=? AND attribute=? AND valid_from<=?"
                     " AND (valid_to IS NULL OR valid_to>?)", (s, a, day, day)).fetchone()
    return row and row[0]

print()
rebuild(db, add_fact, extracted)
show(db, "after dedupe + contradiction check")
print("\ncurrent customer.ship_to:", current(db, C, "ship_to"))
for day in (30, 60):
    print(f"customer.ship_to as of day {day}: {as_of(db, C, 'ship_to', day)!r}")
```

**Output:**

```text
…
contradiction: customer.ship_to 'flat 3B, Hill Street' (day 3) vs 'flat 7C, River Road' (day 55)
  -> fact 1 closed at day 55, new value is current
duplicate: customer.contact = 'Email' (day 61) matches fact 3, skipped
duplicate: customer.ship_to = 'Flat 7C, River Road' (day 62) matches fact 4, skipped

after dedupe + contradiction check
id  subject    attribute value                  from   to  ep
 3  customer   contact   email                    41    -  4
 1  customer   ship_to   flat 3B, Hill Street      3   55  1
 4  customer   ship_to   flat 7C, River Road      55    -  5
 2  order 1140 status    damaged, refund opened   20    -  3

current customer.ship_to: ['flat 7C, River Road']
customer.ship_to as of day 30: 'flat 3B, Hill Street'
customer.ship_to as of day 60: 'flat 7C, River Road'
```

**Để ý:** dòng 1 vẫn nằm trong bảng, với `to = 55`. Giờ chỉ còn một giá trị hiện hành. Dù vậy `as_of` vẫn trả lời được hàng đã giao về đâu vào ngày 30.

```mermaid
flowchart LR
  F1["fact 1: flat 3B, Hill Street<br/>đúng từ ngày 3 → 55"] -- "episode 5, ngày 55" --> F4["fact 4: flat 7C, River Road<br/>đúng từ ngày 55 → nay"]
  Q30["as_of(ngày 30)"] -.-> F1
  Q60["as_of(ngày 60)"] -.-> F4
```

## 4. Chỉ gửi fact hiện hành cho model

**Input.** Câu hỏi của Phần 5: "Where should you ship my new order?". Mock vẫn theo luật cũ: đọc từ trên xuống và lấy địa chỉ đầu tiên gặp được.

**Code.** Thêm vào `facts.py`:

```python
import contextlib, io
with contextlib.redirect_stdout(io.StringIO()):     # Part 1 prints its demo tables on import
    from context_budget import est_tokens

def fact_block(db):
    rows = db.execute("SELECT subject, attribute, value FROM facts WHERE valid_to IS NULL"
                      " ORDER BY subject, attribute").fetchall()
    return "Known facts (current):\n" + "\n".join(f"- {s}.{a}: {v}" for s, a, v in rows)

def answer(block):
    """MockLLM rule from Part 5: read top to bottom, use the first address found."""
    m = re.search(r"flat \w+, \w+ \w+", block)
    out = {"text": f"I will ship your new order to {m.group()}." if m else "Which address should I use?"}
    print(f"model said: {json.dumps(out)}")

block = fact_block(db)
print(f"\n{block}\n(fact block ~{est_tokens(block)} tokens)")
answer(block)
```

**Output:**

```text
…
Known facts (current):
- customer.contact: email
- customer.ship_to: flat 7C, River Road
- order 1140.status: damaged, refund opened
(fact block ~33 tokens)
model said: {"text": "I will ship your new order to flat 7C, River Road."}
```

**Để ý:** block không còn địa chỉ cũ, nên câu trả lời hết phụ thuộc vào thứ tự hay decay. Block cũng nhỏ hơn block ba episode của Phần 5 (~33 token so với ~42).

## Lỗi hay gặp: ai ghi sau thì thắng

Fact được dựng lại từ episode, nên episode có thể tới sai thứ tự. Ví dụ một đợt backfill nạp lại episode 1 sau cùng. Luật dưới đây cứ thấy fact mới là đóng fact hiện hành. Lưu thành `mistake.py`:

```python
import contextlib, io
with contextlib.redirect_stdout(io.StringIO()):     # run facts.py quietly, keep its functions
    from facts import *

def add_last_write_wins(db, ep, day, s, a, v):
    """BUG: whatever arrives last becomes current, whatever day it was said."""
    for id_, old in db.execute("SELECT id, value FROM facts WHERE subject=? AND attribute=?"
                               " AND valid_to IS NULL", (s, a)).fetchall():
        if norm(old) == norm(v):
            return
        db.execute("UPDATE facts SET valid_to=? WHERE id=?", (day, id_))
    insert(db, ep, day, s, a, v)

late = extracted[1:] + extracted[:1]                # a backfill re-imports episode 1 last
for add in (add_last_write_wins, add_fact):
    with contextlib.redirect_stdout(io.StringIO()):
        rebuild(db, add, late)
    print(add.__name__)
    for v, f, t in db.execute("SELECT value, valid_from, valid_to FROM facts"
                              " WHERE attribute='ship_to' ORDER BY id"):
        print(f"  {v:<22} from {f:>2} to {t}")
```

**Output:**

```text
add_last_write_wins
  flat 7C, River Road    from 55 to 3
  flat 3B, Hill Street   from  3 to None
add_fact
  flat 7C, River Road    from 55 to None
  flat 3B, Hill Street   from  3 to 55
```

**Cách sửa:** so `valid_from` thay vì thứ tự tới, như `add_fact` đang làm. Bản lỗi đưa 3B về lại hiện hành, và còn ghi một dòng 7C kết thúc trước khi bắt đầu (55 tới 3).

## Tóm tắt

- Fact là `(subject, attribute, value, valid_from)`. Episode kể chuyện đã xảy ra, fact nói điều đang đúng.
- Dedupe so value đã chuẩn hoá, và chỉ so với fact hiện hành.
- Mâu thuẫn thì đóng fact cũ bằng `valid_to`. Dòng cũ vẫn còn, nên truy vấn `as_of` vẫn chạy.

**Thử ngay:** thêm một episode ngày 90 "I moved back to flat 3B, Hill Street." với fact `[C, "ship_to", "flat 3B, Hill Street"]`. Đoán trước bảng sẽ có mấy dòng `ship_to` và dòng nào hiện hành, rồi mới chạy.

## Tự kiểm tra

1. Vì sao bước kiểm tra trùng bỏ qua các dòng history?
2. Luật mâu thuẫn hợp với `ship_to`. Attribute nào sẽ bị nó làm hỏng?
3. Vì sao đóng fact cũ mà không xoá hẳn?

<details><summary>Xem đáp án</summary>

1. Giả sử ngày 90 khách chuyển về lại 3B. Nếu so cả history, fact mới sẽ bị coi là trùng fact 1, và 7C vẫn là hiện hành.
2. Attribute có nhiều giá trị đúng cùng lúc, như `phone` hay `allergy`. Số điện thoại thứ hai không phải mâu thuẫn. Hãy đánh dấu mỗi attribute là một giá trị hay nhiều giá trị trước khi áp luật.
3. Hoàn tiền và câu hỏi hỗ trợ hay hỏi về quá khứ, kiểu "đơn 1140 giao về đâu?". Bước kiểm tra fact tới muộn cũng cần `valid_from` của dòng cũ.

</details>

**Đọc thêm:** cặp `valid_from` và `valid_to` chính là ý tưởng của temporal table trong SQL. Xếp hạng fact và episode bằng search thật nằm ở Phần 8 (BM25).

*Bài tiếp theo — Phần 7: Procedural memory: lưu cách làm đã thành công.*
