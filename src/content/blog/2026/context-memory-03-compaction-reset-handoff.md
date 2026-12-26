---
title: 'Compaction vs Reset-and-Handoff'
description: 'Plant six facts in an 80-turn support chat, then keep the context small three ways: drop old turns, compact them into a summary, or reset and pass a handoff file. A deterministic checker prints which facts each strategy kept.'
date: 2026-12-25
category: AI
tags: [context-memory, compaction, handoff, ai-agents]
lang: en
translationKey: context-memory-03-compaction-reset-handoff
series: context-memory
part: 3
draft: true
---

Part 1 dropped old turns to fit the window. Part 2 showed that facts far back get missed. This post compares two ways to keep them: compact old turns into a summary, or reset the context and pass a handoff file. A checker counts which planted facts survive. You need Part 1's `context_budget.py`.

## What you will build

A script that runs one support chat through four strategies and prints which of six planted facts each one kept:

```text
strategy              turns  carried  context  kept  lost
truncate (Part 1)        40        0     5900   2/6  gate_code, contact, address, signer
compaction, 150 tok      40      150     5248   4/6  gate_code, contact
compaction, 600 tok      40      282     5380   6/6  -
reset + handoff          40      103     5201   6/6  -
truncate (Part 1)       120        0     5890   0/6  gate_code, contact, address, signer, refund, deadline
compaction, 150 tok     120      145     5232   0/6  gate_code, contact, address, signer, refund, deadline
compaction, 600 tok     120      597     1400   0/6  gate_code, contact, address, signer, refund, deadline
reset + handoff         120      103     4119   6/6  -
```

`carried` is the memory passed forward (summary or handoff file). `context` is what the next model call reads. The summaries come from a `MockLLM` with a rule we wrote, so the table tests the measuring script. It does not rank real models.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Planted fact** | A detail the user states once, e.g. "The gate code is 4721.", that the agent needs later. |
| **Facts kept** | How many planted values still appear, character for character, in the next context. |
| **Compaction** | Replace old turns with a model-written summary and keep going in the same context. |
| **Reset** | Start a fresh context that holds only the last few turns. |
| **Handoff file** | A small structured file the agent writes during the work and the next context reads first. |

## 1. Plant six facts and check them

**Input.** 40 turns from Part 1's `make_turn()`. Six user messages get one extra sentence each, at turns 2, 6, 11, 17, 23 and 31.

**Code.** Save as `handoff.py` next to `context_budget.py`:

```python
import contextlib, io, json
with contextlib.redirect_stdout(io.StringIO()):   # Part 1 prints its demo tables on import
    from context_budget import est_tokens, make_turn

# turn -> (key, sentence the user adds, exact value the checker looks for)
FACTS = {
    2:  ("gate_code", "The gate code is 4721.",                    "4721"),
    6:  ("contact",   "Contact me by email only, never by phone.", "email only"),
    11: ("address",   "I moved to flat 3B last month.",            "flat 3B"),
    17: ("signer",    "My neighbour Linh can sign for parcels.",   "Linh"),
    23: ("refund",    "You agreed to refund $18.50 on order 1042.", "$18.50"),
    31: ("deadline",  "I need the replacement before Friday.",     "Friday"),
}

def chat(n_turns):
    """Part 1's support chat; some user messages carry one planted fact."""
    msgs = []
    for i in range(1, n_turns + 1):
        for role, text in make_turn(i):
            if role == "user" and i in FACTS:
                text += " " + FACTS[i][1]
            msgs.append((i, role, text))
    return msgs

def render(msgs):
    return "\n".join(f"{role}: {text}" for _, role, text in msgs)

def facts_kept(context):
    """Deterministic check: which planted values still appear, character for character."""
    return [key for key, _, value in FACTS.values() if value in context]

full = render(chat(40))
print(f"40 turns, ~{est_tokens(full)} tokens of history")
for turn, (key, _, value) in FACTS.items():
    print(f"  turn {turn:>2}  {key:<10} {value!r:<13} {'kept' if value in full else 'LOST'}")
print(f"facts kept: {len(facts_kept(full))}/{len(FACTS)}")
```

**Output:**

```text
40 turns, ~10740 tokens of history
  turn  2  gate_code  '4721'        kept
  turn  6  contact    'email only'  kept
  turn 11  address    'flat 3B'     kept
  turn 17  signer     'Linh'        kept
  turn 23  refund     '$18.50'      kept
  turn 31  deadline   'Friday'      kept
facts kept: 6/6
```

**Notice:** the full history keeps every fact but costs ~10,740 tokens, far over Part 1's room. `facts_kept()` is a plain substring test, so it gives the same answer on every run.

## 2. Compaction: summarise, then summarise the summary

**Input.** An 80-turn chat. When history passes 6,000 tokens, everything except the last 2 turns goes to the summariser, together with the previous summary. The summary may use 150 tokens.

**Code.** `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function, `summarize()`. Its rule is in the docstring. Add to `handoff.py`:

```python

ROOM = 6000        # history tokens allowed (Part 1: 8,000 window - reserve - fixed parts)
KEEP_LAST = 2      # turns that stay verbatim after a compaction or reset

class MockLLM:
    """Plays the model so you can run without a key. Its summary rule, in full:
       drop tool output and assistant replies, write one line per user message,
       put the old summary first, and if over `budget` keep the NEWEST lines that fit."""
    def summarize(self, old_summary, msgs, budget):
        lines = old_summary.splitlines() + [
            f"t{i} user: {text}" for i, role, text in msgs if role == "user"]
        kept = []
        for line in reversed(lines):
            if est_tokens("\n".join([line] + kept)) > budget:
                break
            kept.insert(0, line)
        return "\n".join(kept)

def run_compaction(n_turns, budget, llm=MockLLM(), verbose=False):
    summary, live = "", []
    for i, role, text in chat(n_turns):
        live.append((i, role, text))
        if est_tokens(summary + render(live)) > ROOM:
            before = est_tokens(summary + render(live))
            old = [m for m in live if m[0] <= i - KEEP_LAST]
            live = [m for m in live if m[0] > i - KEEP_LAST]
            summary = llm.summarize(summary, old, budget)
            ctx = summary + "\n" + render(live)
            if verbose:
                print(f"turn {i:>2}: ~{before} -> ~{est_tokens(ctx)} tokens, "
                      f"summary ~{est_tokens(summary)}, "
                      f"facts {len(facts_kept(ctx))} of {sum(t <= i for t in FACTS)} said so far")
    return summary, render(live)        # carried memory, verbatim recent turns

summary, recent = run_compaction(80, budget=150, verbose=True)
ctx = summary + "\n" + recent
print("model said (summary, first 2 lines):")
print("\n".join("  " + l for l in ctx.splitlines()[:2]))
print("lost:", [k for k, _, _ in FACTS.values() if k not in facts_kept(ctx)])
```

**Output:**

```text
turn 23: ~6174 -> ~682 tokens, summary ~150, facts 3 of 5 said so far
turn 43: ~6036 -> ~663 tokens, summary ~142, facts 1 of 6 said so far
turn 63: ~6008 -> ~665 tokens, summary ~144, facts 0 of 6 said so far
model said (summary, first 2 lines):
  t50 user: Can you check my orders from week 50?
  t51 user: Can you check my orders from week 51?
lost: ['gate_code', 'contact', 'address', 'signer', 'refund', 'deadline']
```

```mermaid
flowchart LR
  A["turns 1–23<br/>~6,174 tokens<br/>5 facts said"] -- "compact #1" --> S1["summary ~150 tok<br/>+ 2 live turns<br/>3 of 5 kept"]
  S1 -- "turns 24–43, compact #2" --> S2["summary ~142 tok<br/>1 of 6 kept"]
  S2 -- "turns 44–63, compact #3" --> S3["summary ~144 tok<br/>0 of 6 kept"]
```

**Notice:** each round feeds the old summary back in with new turns, and the budget stays the same. Old lines get squeezed out, so loss adds up round after round. A real summariser fails differently, for example by rewriting "4721" as "a gate code". The same checker catches both.

## 3. Reset and hand off: write facts down when they appear

**Input.** The same 80 turns. This time the system prompt says: "When the user gives a detail you will need later, call `save_note`." Each call writes one key into `handoff.json`. When history passes 6,000 tokens, the context is reset to the handoff file plus the last 2 turns.

**Code.** The mock replays the tool calls a model would send. Add:

```python

# The system prompt tells the model: "When the user gives a detail you will need
# later, call save_note." The mock replays the tool calls a model would send.
NOTE_CALLS = {turn: {"tool": "save_note", "key": key, "value": sentence}
              for turn, (key, sentence, _) in FACTS.items()}

def run_handoff(n_turns, calls=NOTE_CALLS, verbose=False):
    handoff = {"goal": "Resolve the customer's delivery and refund issues.",
               "notes": {}, "session": 1}
    live = []
    for i, role, text in chat(n_turns):
        live.append((i, role, text))
        if role == "user" and i in calls:
            call = calls[i]
            if verbose:
                print(f"turn {i:>2} model said: {json.dumps(call)}")
            handoff["notes"][call["key"]] = call["value"]       # written to handoff.json
        if est_tokens(json.dumps(handoff) + render(live)) > ROOM:
            before = est_tokens(json.dumps(handoff) + render(live))
            live = [m for m in live if m[0] > i - KEEP_LAST]      # reset: drop the rest
            handoff["session"] += 1
            ctx = json.dumps(handoff, indent=1) + "\n" + render(live)
            if verbose:
                print(f"turn {i:>2} RESET: ~{before} -> ~{est_tokens(ctx)} tokens, "
                      f"facts {len(facts_kept(ctx))} of {sum(t <= i for t in FACTS)} said so far")
    return json.dumps(handoff, indent=1), render(live)

handoff, recent = run_handoff(80, verbose=True)
print(handoff)
```

**Output:**

```text
turn  2 model said: {"tool": "save_note", "key": "gate_code", "value": "The gate code is 4721."}
…
turn 23 model said: {"tool": "save_note", "key": "refund", "value": "You agreed to refund $18.50 on order 1042."}
turn 23 RESET: ~6015 -> ~378 tokens, facts 5 of 5 said so far
turn 31 model said: {"tool": "save_note", "key": "deadline", "value": "I need the replacement before Friday."}
turn 44 RESET: ~6008 -> ~381 tokens, facts 6 of 6 said so far
turn 65 RESET: ~6231 -> ~624 tokens, facts 6 of 6 said so far
{
 "goal": "Resolve the customer's delivery and refund issues.",
 "notes": {
  "gate_code": "The gate code is 4721.",
  …
 },
 "session": 4
}
```

```mermaid
flowchart LR
  T["turns 2, 6, 11,<br/>17, 23, 31"] -- "save_note x6" --> H["handoff.json<br/>~103 tokens<br/>6 notes"]
  H -- "read first" --> S2["session 2<br/>turn 23, ~378 tok"]
  H -- "read first" --> S3["session 3<br/>turn 44, ~381 tok"]
  H -- "read first" --> S4["session 4<br/>turn 65, ~624 tok"]
  S4 -- "facts kept" --> R["6 of 6"]
```

**Notice:** the notes are written at the turn where the fact appears, while it is still in context. A reset throws away the chat but never touches the file. Here the mock calls `save_note` for every fact. A real model can skip one, and the checker will show it.

## 4. Compare all strategies at 40 and 120 turns

**Input.** The same chat at 40 and 120 turns. Truncation from Part 1, compaction with a 150- and a 600-token summary, and reset with handoff.

**Code.** Add:

```python

def run_truncate(n_turns):
    """Part 1's fit(): keep the newest whole turns that fit in ROOM."""
    msgs, kept = chat(n_turns), []
    for i in range(n_turns, 0, -1):
        turn = [m for m in msgs if m[0] == i]
        if est_tokens(render(turn + kept)) > ROOM:
            break
        kept = turn + kept
    return "", render(kept)                # carries nothing

STRATEGIES = {
    "truncate (Part 1)":   run_truncate,
    "compaction, 150 tok": lambda n: run_compaction(n, budget=150),
    "compaction, 600 tok": lambda n: run_compaction(n, budget=600),
    "reset + handoff":     run_handoff,
}
print(f"{'strategy':<21}{'turns':>6}{'carried':>9}{'context':>9}{'kept':>6}  lost")
for n in (40, 120):
    for name, run in STRATEGIES.items():
        carried, recent = run(n)
        ctx = carried + "\n" + recent
        kept = facts_kept(ctx)
        lost = [k for k, _, _ in FACTS.values() if k not in kept]
        print(f"{name:<21}{n:>6}{est_tokens(carried):>9}{est_tokens(ctx):>9}{len(kept):>4}/6  {', '.join(lost) or '-'}")
```

**Output:**

```text
strategy              turns  carried  context  kept  lost
truncate (Part 1)        40        0     5900   2/6  gate_code, contact, address, signer
compaction, 150 tok      40      150     5248   4/6  gate_code, contact
compaction, 600 tok      40      282     5380   6/6  -
reset + handoff          40      103     5201   6/6  -
truncate (Part 1)       120        0     5890   0/6  gate_code, contact, address, signer, refund, deadline
compaction, 150 tok     120      145     5232   0/6  gate_code, contact, address, signer, refund, deadline
compaction, 600 tok     120      597     1400   0/6  gate_code, contact, address, signer, refund, deadline
reset + handoff         120      103     4119   6/6  -
```

**Notice:** a bigger summary only delays the loss. At 120 turns the 600-token summary keeps nothing, while the 103-token handoff keeps all six. Its size grows with the number of facts, not the number of turns.

## Common mistake: writing the handoff at the end

```python
def handoff_at_end(n_turns):
    """BUG: notes are written once, at reset time, from what the context still holds."""
    summary, recent = run_compaction(n_turns, budget=150)
    ctx = summary + "\n" + recent
    return {key: s for key, s, value in FACTS.values() if value in ctx}  # mock copies what it sees

notes = handoff_at_end(40)
print(f"notes written: {len(notes)}/6  missing: {[k for k, _, _ in FACTS.values() if k not in notes]}")
```

**Output:**

```text
notes written: 4/6  missing: ['gate_code', 'contact']
```

**Fix:** write each note at the turn the fact appears. By reset time, the facts already compacted away cannot be recovered.

## Recap

- Measure memory with planted facts and an exact-value check, the same way on every strategy.
- Compaction keeps one context going, but a fixed summary budget loses old details round after round.
- Reset-and-handoff keeps what was written down when it appeared, at a cost set by the number of facts.

**Try it:** change the 600-token compaction to `budget=1200`. Predict how many facts the 120-turn row keeps, then run it.

## Check yourself

1. Why is `facts_kept()` a substring check instead of asking a model "is the gate code still known"?
2. The 600-token summary keeps 6/6 at 40 turns. Why not just use it?
3. When is compaction still the better choice?

<details><summary>See answers</summary>

1. A substring check gives the same result every run and cannot be fooled by a confident wrong answer, which Part 2 showed is common.
2. It only works until the chat grows. At 120 turns it keeps 0/6 because every round squeezes the old summary again.
3. When the work has no clear facts to write down, such as a loose conversation. It also fits when recent turns matter more than old details. Compaction needs no schema and no extra tool.

</details>

**What's new (2026):** Anthropic's guide to [long-running agents](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents) starts every session in a fresh context. That session first reads a progress file, the git log and a feature list. The article says compaction alone is not enough.

**Read more:** clearing stale tool results inside one context, without a summary, is Part 4. Storing notes across many sessions with recency scores is Part 5.

*Next up — Part 4: Working Memory: a Scratchpad with a Clearing Policy.*
