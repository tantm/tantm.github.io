---
title: 'Semantic Memory: Facts, Duplicates, Contradictions'
description: 'Turn Part 5''s episodes into (subject, attribute, value, valid_from) rows in SQLite, skip duplicates, and close the older value when two facts disagree. The fact table goes from six rows and three addresses to one current address, with the old one kept as history.'
date: 2026-12-25
category: AI
tags: [context-memory, semantic-memory, sqlite, ai-agents]
lang: en
translationKey: context-memory-06-semantic-memory-facts
series: context-memory
part: 6
draft: true
---

In Part 5, turning decay off made the old address win. This post stores the address as a fact instead of a ranked episode. You will extract facts from Part 5's `memory.db`, skip duplicates, and resolve a contradiction by date. You need Part 5's `episodic.py` and `memory.db`, plus Part 1's `context_budget.py`.

## What you will build

The same seven extracted facts, stored naively and then with two rules:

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

`from` is `valid_from` and `to` is `valid_to`, both in days. A dash means the fact is still current. `ep` is the episode it came from.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Semantic memory** | What the agent knows to be true now, stored as facts and not as events. |
| **Fact** | One row: `(subject, attribute, value, valid_from)`, for example `customer · ship_to · flat 7C · day 55`. |
| **Duplicate** | A new fact whose value matches a current fact once case and punctuation are ignored. |
| **Contradiction** | Two current facts with the same subject and attribute but different values. |
| **History** | Facts that are no longer current. `valid_to` says when they stopped being true. |

## 1. Extract facts from seven episodes, store them all

**Input.** Part 5's five episodes plus two newer sessions (day 61 and day 62). Each episode goes to the model, which returns a list of `[subject, attribute, value]`.

**Code.** `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function, `extract()`. It replays seven fact lists written in advance. Save as `facts.py` next to `episodic.py`:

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

**Output** of `python3 facts.py`:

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

**Notice:** the first two lines come from Part 5's importance rater and appear on the first run only. The table has three rows for `ship_to` and all three look current, so any prompt built from it carries both addresses.

## 2. Skip duplicates

**Input.** The same `extracted` list. Facts 5 and 6 repeat facts 3 and 4 with different capitals and commas.

**Code.** Add to `facts.py`:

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

**Notice:** two rows are gone and nothing was lost. `ship_to` still has two current values. 3B and 7C are two different addresses, and dedupe cannot choose between them.

## 3. Resolve the contradiction by date, keep the old value

**Input.** The rule in one line: same subject and attribute, different value, so the fact said later is current and the earlier one gets `valid_to`.

```mermaid
flowchart LR
  E["episode 5, day 55<br/>'I moved. Ship orders to flat 7C'"] --> X["extract()<br/>customer · ship_to · flat 7C"]
  X --> K{"current customer.ship_to?"}
  K -- "none" --> N["insert as current"]
  K -- "'flat 7C' after norm()<br/>(episode 7)" --> D["duplicate: skip"]
  K -- "'flat 3B, Hill Street'<br/>since day 3" --> C["contradiction: 55 ≥ 3<br/>close fact 1 at day 55<br/>insert flat 7C"]
```

**Code.** Add to `facts.py`. `add_fact` replaces `add_dedupe` and keeps its duplicate check:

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

**Notice:** row 1 is still in the table with `to = 55`. Only one value is current now, but `as_of` can still answer where orders went on day 30.

```mermaid
flowchart LR
  F1["fact 1: flat 3B, Hill Street<br/>valid day 3 → 55"] -- "episode 5, day 55" --> F4["fact 4: flat 7C, River Road<br/>valid day 55 → now"]
  Q30["as_of(day 30)"] -.-> F1
  Q60["as_of(day 60)"] -.-> F4
```

## 4. Send only current facts to the model

**Input.** The question from Part 5: "Where should you ship my new order?". The same mock rule reads top to bottom and uses the first address it finds.

**Code.** Add to `facts.py`:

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

**Notice:** the block holds no old address, so the answer no longer depends on order or decay. It is also smaller than Part 5's three-episode block (~33 tokens against ~42).

## Common mistake: last write wins

Facts are rebuilt from episodes, so episodes can arrive out of order. A backfill re-imports episode 1 after the others. This rule closes whatever is current. Save as `mistake.py`:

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

**Fix:** compare `valid_from` instead of arrival order, as `add_fact` does. The buggy run made 3B current again and wrote a 7C row that ends before it starts (55 to 3).

## Recap

- A fact is `(subject, attribute, value, valid_from)`. Episodes say what happened. Facts say what is true now.
- Dedupe compares normalised values against current facts only.
- A contradiction closes the older fact with `valid_to`. The row stays, so `as_of` queries still work.

**Try it:** add a day 90 episode "I moved back to flat 3B, Hill Street." with the fact `[C, "ship_to", "flat 3B, Hill Street"]`. Predict how many `ship_to` rows the table has, and which are current, before you run it.

## Check yourself

1. Why does the duplicate check skip the history rows?
2. The contradiction rule suits `ship_to`. Which attribute would it damage?
3. Why close the old fact instead of deleting it?

<details><summary>See answers</summary>

1. Say the customer moves back to 3B on day 90. A check against history would call it a duplicate of fact 1 and leave 7C current.
2. An attribute with several true values at once, such as `phone` or `allergy`. A second phone number is not a contradiction. Mark each attribute as single-valued or multi-valued before applying the rule.
3. Refunds and support questions ask about the past: "where did order 1140 go?". The late-arrival check also needs the older row's `valid_from`.

</details>

**Read more:** `valid_from` and `valid_to` is the same idea as temporal tables in SQL. Ranking facts and episodes with real search is Part 8 (BM25).

*Next up — Part 7: Procedural Memory: Saving Skills that Worked.*
