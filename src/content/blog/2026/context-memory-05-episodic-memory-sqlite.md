---
title: 'Episodic Memory in SQLite'
description: 'Store what happened in past sessions in a SQLite file, score each memory by recency × importance × relevance, and print the top 3 for a new question. Turning decay off makes an old address win, and the agent ships to the wrong flat.'
date: 2026-12-25
category: AI
tags: [context-memory, episodic-memory, sqlite, ai-agents]
lang: en
translationKey: context-memory-05-episodic-memory-sqlite
series: context-memory
part: 5
draft: true
---

Part 4 kept notes inside one context. This post keeps them after the session ends. You will write episodes to a SQLite file, score them in a new session, and send only the top 3 to the model. You need Python's built-in `sqlite3` and Part 1's `context_budget.py`.

## What you will build

A new session asks one question. The script scores five old memories, keeps three, and the model answers from them:

```text
half_life = 14  (memory block ~42 tokens)
id  age  recency  import.  relev.  score  text
 5    5    0.781      0.7    0.67  0.364  I moved. Ship orders to flat 7C, River Road now.
 3   40    0.138      0.9    0.33  0.041  Order 1140 arrived damaged, refund opened.
 1   57    0.059      0.8    0.67  0.032  Ship my orders to flat 3B, Hill Street.
model said: {"text": "I will ship your new order to flat 7C, River Road."}
```

`age` is in days. The other columns are explained in step 2.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Episode** | One thing that happened in a past session, stored as a short line with a timestamp. |
| **Episodic memory** | The store of episodes that outlives a session and is searched at the start of the next one. |
| **Importance** | A 1–10 rating given when the episode is written: 1 is small talk, 10 must not be forgotten. |
| **Recency decay** | A weight that halves every `half_life` days, so old episodes count for less. |
| **Top-k recall** | Score every episode for the new question and put only the best `k` into the prompt. |

## 1. Four sessions write episodes to `memory.db`

**Input.** One customer, four past sessions over 55 days. Each session leaves one or two lines:

| session | day | episode |
|---|---|---|
| 1 | 3 | Ship my orders to flat 3B, Hill Street. |
| 1 | 3 | Thanks, have a nice weekend! |
| 2 | 20 | Order 1140 arrived damaged, refund opened. |
| 3 | 41 | Contact me by email only, never by phone. |
| 4 | 55 | I moved. Ship orders to flat 7C, River Road now. |

**Code.** `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function, `rate()`. Here it replays five importance ratings written in advance. Save as `episodic.py`:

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

**Output** of `python3 episodic.py`:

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

**Notice:** importance is rated once, when the episode is written, not at every recall. The old address (8) is rated higher than the new one (7), and that is a realistic mistake for a rater to make.

## 2. A new session recalls the top 3

**Input.** Day 60, a new process. Nothing from sessions 1–4 is left in memory except the file. The question is "Where should you ship my new order?". The score:

```text
score      = recency × importance × relevance
recency    = 0.5 ** (age_days / half_life)        half_life = 14 days
importance = rating / 10
relevance  = share of the question's words that also appear in the episode
```

Relevance is a crude word-overlap stub. Part 8 replaces it with BM25. Because the three factors multiply, an episode with zero relevance scores zero, however important it is.

```mermaid
flowchart LR
  S1["session 1, day 3<br/>'flat 3B', importance 8"] --> DB[("memory.db<br/>5 episodes")]
  S2["session 2, day 20<br/>'order 1140 damaged', importance 9"] --> DB
  S4["session 4, day 55<br/>'flat 7C', importance 7"] --> DB
  Q["session 5, day 60<br/>'Where should you ship my new order?'"] --> R["score all 5<br/>keep top 3"]
  DB --> R
  R -- "~42 tokens" --> M["model<br/>'ship to flat 7C'"]
```

**Code.** Save as `recall.py` next to `episodic.py`:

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

**Output** of `python3 recall.py`:

```text
new session, day 60: 'Where should you ship my new order?'
query words: ['new', 'order', 'ship']

id  age  recency  import.  relev.  score  text
 5    5    0.781      0.7    0.67  0.364  I moved. Ship orders to flat 7C, River Road now.
 3   40    0.138      0.9    0.33  0.041  Order 1140 arrived damaged, refund opened.
 1   57    0.059      0.8    0.67  0.032  Ship my orders to flat 3B, Hill Street.
```

**Notice:** episodes 1 and 5 match the question equally (0.67). Recency decides: 5 days old keeps 0.781 of its weight, 57 days old keeps 0.059. Small talk (id 2) and the email rule (id 4) share no words with the question, so they score 0 and stay out.

## 3. Turn decay off and the old address wins

**Input.** The same file and question, with `half_life=None`, so every recency is 1.0. The mock model reads the memory block top to bottom and uses the first address it finds.

```mermaid
xychart-beta
  title "Recency weight by age in days (curve: half_life 14, flat: no decay)"
  x-axis "age, days" ["0", "5 (id 5)", "14", "28", "40 (id 3)", "57 (id 1)"]
  y-axis "recency" 0 --> 1.1
  line [1.0, 0.781, 0.5, 0.25, 0.138, 0.059]
  line [1.0, 1.0, 1.0, 1.0, 1.0, 1.0]
```

The falling line is `half_life = 14`. The flat line at 1.0 is no decay.

**Code.** Add to `recall.py`:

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

**Notice:** both runs send the same three lines and the same ~42 tokens. Only the order changes. Without decay the higher importance of the old episode puts flat 3B first. A real model might still spot "I moved", but then the answer depends on luck.

## Common mistake: forgetting `commit()`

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

**Fix:** call `db.commit()` after each write, or wrap writes in `with db:`. Python's `sqlite3` opens a transaction on `INSERT`, so the writing session sees its own row and tests pass. When the process exits, the row is rolled back.

## Recap

- An episode is one short line with a timestamp and an importance rating, stored in a file that outlives the session.
- Score = recency × importance × relevance. Only the top `k` go into the prompt.
- Without decay, an old high-importance episode beats a newer one that replaced it.

**Try it:** set `half_life=200` in the step 2 call. Predict which address comes first before you run it.

## Check yourself

1. Episode 3 (importance 9) is in the top 3, but episode 4 (importance 7, newer) is not. Why?
2. Why rate importance when writing instead of at recall time?
3. Decay pushes flat 3B down but still sends it. What would remove it for good?

<details><summary>See answers</summary>

1. Episode 4 shares no words with the question, so its relevance is 0. In a product, one zero factor makes the whole score zero.
2. Rating costs one model call. At write time you pay once per episode. At recall time you would pay once per episode for every new question.
3. Storing "address" as a fact that the new value overwrites. That is semantic memory, Part 6.

</details>

**Read more:** the three-factor score comes from the [Generative Agents](https://arxiv.org/abs/2304.03442) paper, which adds the three after normalising them. Replacing word overlap with real ranking is Part 8 (BM25).

*Next up — Part 6: Semantic Memory: Facts, Duplicates, Contradictions.*
