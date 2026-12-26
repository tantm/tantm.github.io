---
title: 'Working Memory: a Scratchpad with a Clearing Policy'
description: 'Replace old tool results with short placeholders, keep the facts in a scratchpad, and print context size per turn for each policy. A mock model shows what breaks when you clear too much: refetches at keep-last-1, every answer failed at keep-last-0.'
date: 2026-12-25
category: AI
tags: [context-memory, working-memory, tool-results, ai-agents]
lang: en
translationKey: context-memory-04-working-memory-scratchpad
series: context-memory
part: 4
draft: true
runnable: true
---

Part 3 kept facts across a reset. This post stays inside one context. Old tool results are the biggest thing in it. You will clear them on a rule, keep what matters in a small scratchpad, and measure what breaks when the rule is too strict. You need Part 1's `context_budget.py`.

## What you will build

A script that runs Part 1's 30-turn support chat under five policies and prints context size, model calls and failures:

```text
policy                    peak  read, all calls  calls  refetch  failed
no clearing               8114           149452     35        0       0
keep last 3               2087            51428     37        2       0
keep last 1               1693            39438     40        5       0
keep last 0               1369            28564     40        5      35
keep last 1 + scratchpad  1961            39332     35        0       0
```

`peak` is the largest context one call reads. `read, all calls` adds up every call's input. `refetch` counts calls to `list_orders` the model had already made once. `failed` counts answers that are wrong or empty. All numbers are estimates from Part 1's 4-characters-per-token rule.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Working memory** | What the agent holds during one task, inside the current context. |
| **Clearing policy** | A rule that edits history before each model call, e.g. "keep the newest 3 tool results". |
| **Placeholder** | The short line left where a cleared result was, saying what it was and how to get it back. |
| **Scratchpad** | A few lines the agent writes for itself. They stay in context when tool results are cleared. |
| **Refetch** | Calling the same tool again because its earlier result was cleared. |

## 1. Context size per turn, with no clearing

**Input.** Part 1's chat: each turn is a question, a pretty-printed order list from `list_orders` and a one-line reply. One model call per turn. The room for history is 6,000 tokens, as in Part 3.

**Code.** Save as `scratchpad.py` next to `context_budget.py`:

```python
import contextlib, io, json
with contextlib.redirect_stdout(io.StringIO()):   # Part 1 prints its demo tables on import
    from context_budget import est_tokens, make_turn

ROOM = 6000        # history tokens allowed (same as Part 3)

def run(n_turns, policy=None):
    """Part 1's chat, one model call per turn. Returns ~tokens the model reads at each turn."""
    history, sizes = [], []
    for i in range(1, n_turns + 1):
        for role, text in make_turn(i):
            history.append({"turn": i, "role": role, "text": text, "week": i if role == "tool" else None})
        if policy:
            policy(history)                      # edit history before the model reads it
        sizes.append(est_tokens("\n".join(f"{m['role']}: {m['text']}" for m in history)))
    return sizes

sizes = run(30)
tool = sum(est_tokens(t) for r, t in make_turn(1) if r == "tool")
print(f"one tool result: ~{tool} tokens")
for t in (1, 5, 10, 15, 20, 23, 25, 30):
    flag = "  OVER ROOM" if sizes[t - 1] > ROOM else ""
    print(f"turn {t:>2}: ~{sizes[t - 1]:>5} tokens{flag}")
```

**Output:**

```text
one tool result: ~242 tokens
turn  1: ~  267 tokens
turn  5: ~ 1334 tokens
turn 10: ~ 2668 tokens
turn 15: ~ 4004 tokens
turn 20: ~ 5341 tokens
turn 23: ~ 6142 tokens  OVER ROOM
turn 25: ~ 6677 tokens  OVER ROOM
turn 30: ~ 8013 tokens  OVER ROOM
```

**Notice:** each turn adds about 267 tokens, and 242 of them are the tool result. The chat passes the room at turn 23, although the agent already put each list into a one-line reply.

## 2. Clear old tool results, keep the newest 3

**Input.** The same chat. Before each call, every tool result except the newest 3 is replaced by a placeholder.

**Code.** Add to `scratchpad.py`:

```python
def placeholder(week):
    return f"[cleared: list_orders week {week}. Call the tool again if you need it.]"

def clear_old_tool_results(keep_last):
    """Clearing policy: keep the newest `keep_last` tool results, replace older ones."""
    def policy(history):
        tools = [m for m in history if m["role"] == "tool"]
        for m in tools[:max(0, len(tools) - keep_last)]:
            m["text"] = placeholder(m["week"])
    return policy

print(f"placeholder: ~{est_tokens(placeholder(5))} tokens\n")
plain, cleared = run(30), run(30, clear_old_tool_results(keep_last=3))
print(f"{'turn':>4}{'no clearing':>13}{'keep last 3':>13}")
for t in (1, 5, 10, 15, 20, 25, 30):
    print(f"{t:>4}{plain[t - 1]:>13}{cleared[t - 1]:>13}")
print(f"peak{max(plain):>13}{max(cleared):>13}")
```

**Output:**

```text
placeholder: ~17 tokens

turn  no clearing  keep last 3
   1          267          267
   5         1334          884
  10         2668         1095
  15         4004         1308
  20         5341         1522
  25         6677         1736
  30         8013         1949
peak         8013         1949
```

```mermaid
xychart-beta
  title "History tokens per turn (upper: no clearing, lower: keep last 3)"
  x-axis "turn" ["1", "5", "10", "15", "20", "25", "30"]
  y-axis "~tokens" 0 --> 8500
  line [267, 1334, 2668, 4004, 5341, 6677, 8013]
  line [267, 884, 1095, 1308, 1522, 1736, 1949]
```

**Notice:** once clearing starts, each turn adds about 43 tokens instead of 267: the user line, a 17-token placeholder and the reply. At turn 30 the context is 1,949 tokens, a quarter of the uncleared one.

## 3. What breaks when you clear too much

**Input.** Five follow-ups point back to an older list. At turn 18 the user asks to refund the first order from week 14. That is order 1140, and only week 14's tool result shows it. Policies: no clearing, keep last 3, 1 and 0.

**Code.** `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function, `act()`. Its rule is in the docstring. Add:

```python
# turn -> week the user points back to: "Please refund the first order from week W."
FOLLOW_UPS = {6: 5, 12: 10, 18: 14, 25: 15, 29: 28}

class MockLLM:
    """Plays the model so you can run without a key. Its rule, in full:
       if the order list for week W is in context, use it; if a placeholder says
       it was cleared, call list_orders again; if there is no trace, guess."""
    def act(self, context, week, kind):
        first = 1000 + week * 10                          # first order id of that week
        seen = f'"order_id": {first},' in context or f"orders {first}," in context
        if kind == "check":
            return {"text": f"All 3 orders from week {week} were delivered." if seen
                    else "I could not read the order list."}
        if seen:
            return {"text": f"Refund opened for order {first}."}
        if placeholder(week) in context:
            return {"tool": "list_orders", "week": week}
        return {"text": f"Refund opened for order {1000 + week}."}   # confident and wrong

    def note(self, tool_text, week):
        ids = ", ".join(str(o["order_id"]) for o in json.loads(tool_text))
        return {"tool": "note", "text": f"week {week}: orders {ids}, all delivered"}

def run_agent(n_turns, policy=None, scratchpad=False, llm=MockLLM(), log=()):
    history, notes = [], []
    stats = {"peak": 0, "read": 0, "calls": 0, "refetch": 0, "failed": 0}

    def call(week, kind):
        if policy:
            policy(history)
        ctx = "\n".join(["scratchpad:"] + notes if notes else []) + "\n" + \
              "\n".join(f"{m['role']}: {m['text']}" for m in history)
        t = est_tokens(ctx)
        stats["peak"], stats["read"], stats["calls"] = max(stats["peak"], t), stats["read"] + t, stats["calls"] + 1
        return llm.act(ctx, week, kind)

    def tool_msg(turn, week):
        history.append({"turn": turn, "role": "tool", "text": make_turn(week)[1][1], "week": week})
        if scratchpad:
            n = llm.note(history[-1]["text"], week)
            notes.append(n["text"])
            if turn in log:
                print(f"turn {turn:>2} model said: {json.dumps(n)}")

    for i in range(1, n_turns + 1):
        history.append({"turn": i, "role": "user", "text": make_turn(i)[0][1], "week": None})
        tool_msg(i, i)
        out = call(i, "check")
        stats["failed"] += "could not" in out["text"]
        history.append({"turn": i, "role": "assistant", "text": out["text"], "week": None})
        if i in FOLLOW_UPS:
            week = FOLLOW_UPS[i]
            history.append({"turn": i, "role": "user", "week": None,
                            "text": f"Please refund the first order from week {week}."})
            out = call(week, "refund")
            if "tool" in out:                         # placeholder seen: fetch again, once
                stats["refetch"] += 1
                if i in log:
                    print(f"turn {i:>2} model said: {json.dumps(out)}")
                tool_msg(i, week)
                out = call(week, "refund")
            if "tool" in out or out["text"] != f"Refund opened for order {1000 + week * 10}.":
                stats["failed"] += 1
            if i in log:
                print(f"turn {i:>2} model said: {out.get('text', out)}")
            history.append({"turn": i, "role": "assistant", "text": out.get("text", ""), "week": None})
    return stats

def table(rows):
    print(f"{'policy':<24}{'peak':>6}{'read, all calls':>17}{'calls':>7}{'refetch':>9}{'failed':>8}")
    for name, s in rows:
        print(f"{name:<24}{s['peak']:>6}{s['read']:>17}{s['calls']:>7}{s['refetch']:>9}{s['failed']:>8}")

print()
run_agent(30, clear_old_tool_results(keep_last=3), log=(12, 18))
print()
table([(f"keep last {k}" if k is not None else "no clearing",
        run_agent(30, clear_old_tool_results(k) if k is not None else None))
       for k in (None, 3, 1, 0)])
```

**Output:**

```text
turn 12 model said: Refund opened for order 1100.
turn 18 model said: {"tool": "list_orders", "week": 14}
turn 18 model said: Refund opened for order 1140.

policy                    peak  read, all calls  calls  refetch  failed
no clearing               8114           149452     35        0       0
keep last 3               2087            51428     37        2       0
keep last 1               1693            39438     40        5       0
keep last 0               1369            28564     40        5      35
```

**Notice:** keep-last-3 still holds week 10 at turn 12, but week 14 is gone at turn 18, so the model calls `list_orders` again. Keep-last-1 refetches on all 5 follow-ups. Keep-last-0 clears even the result the model just asked for, so all 35 answers fail. Fewer tokens is not the goal if nothing gets answered.

## 4. Write a note when the result arrives

**Input.** Keep last 1, plus a scratchpad. When a tool result arrives, the model writes one line with the order ids. Notes are never cleared.

```mermaid
flowchart LR
  T["turn 14: list_orders<br/>week 14, ~242 tok"] -- "note, ~12 tok" --> S["scratchpad<br/>'week 14: orders 1140, 1141, 1142'"]
  T -- "turn 15: cleared" --> P["placeholder<br/>~17 tok"]
  Q["turn 18: refund first<br/>order from week 14"] --> S
  S -- "no refetch" --> A["Refund opened<br/>for order 1140"]
```

**Code.** Add:

```python
print()
s = run_agent(30, clear_old_tool_results(keep_last=1), scratchpad=True, log=(5, 18))
note = MockLLM().note(make_turn(5)[1][1], 5)["text"]
print(f"one note: ~{est_tokens(note)} tokens, 30 notes: ~{est_tokens(chr(10).join(['scratchpad:'] + [note] * 30))} tokens")
print()
table([("no clearing",              run_agent(30)),
       ("keep last 3",              run_agent(30, clear_old_tool_results(3))),
       ("keep last 1",              run_agent(30, clear_old_tool_results(1))),
       ("keep last 0",              run_agent(30, clear_old_tool_results(0))),
       ("keep last 1 + scratchpad", s)])
```

**Output:**

```text
turn  5 model said: {"tool": "note", "text": "week 5: orders 1050, 1051, 1052, all delivered"}
turn 18 model said: {"tool": "note", "text": "week 18: orders 1180, 1181, 1182, all delivered"}
turn 18 model said: Refund opened for order 1140.
one note: ~12 tokens, 30 notes: ~356 tokens

policy                    peak  read, all calls  calls  refetch  failed
no clearing               8114           149452     35        0       0
keep last 3               2087            51428     37        2       0
keep last 1               1693            39438     40        5       0
keep last 0               1369            28564     40        5      35
keep last 1 + scratchpad  1961            39332     35        0       0
```

**Notice:** the scratchpad costs about 12 tokens per list instead of 242, and the 5 refetches disappear. The note is written in the call that reads the fresh result, which is why the policy must keep at least the newest one.

## Common mistake: deleting results without a placeholder

```python
def delete_old_tool_results(keep_last):
    """BUG: old tool results vanish with no placeholder, so nothing says they existed."""
    def policy(history):
        tools = [m for m in history if m["role"] == "tool"]
        for m in tools[:max(0, len(tools) - keep_last)]:
            history.remove(m)
    return policy

print()
s = run_agent(30, delete_old_tool_results(keep_last=3), log=(18, 25))
print(f"refetch: {s['refetch']}, failed: {s['failed']}")
```

**Output:**

```text
turn 18 model said: Refund opened for order 1014.
turn 25 model said: Refund opened for order 1015.
refetch: 0, failed: 2
```

**Fix:** always leave a placeholder that names the tool and its input. With no trace left, the mock does not know a list ever existed. It gives a confident wrong id instead of calling the tool again.

## Recap

- Tool results are most of an agent's history; clearing old ones keeps the context flat.
- Clearing too much shows up as refetches first, then as failed answers.
- A placeholder says what was cleared; a scratchpad keeps the few facts you will need later.

**Try it:** set `FOLLOW_UPS[25] = 23` and run `keep last 3` again. Predict the refetch count before you run it.

## Check yourself

1. Why does keep-last-1 read fewer tokens in total than keep-last-3, even with 5 refetches?
2. Why is keep-last-0 worse than no clearing?
3. When would you rather refetch than keep a note?

<details><summary>See answers</summary>

1. Most calls carry two fewer full tool results, about 450 tokens each time. That saving is larger than the 3 extra calls the refetches add. The extra calls still cost latency, which the token count does not show.
2. The newest tool result is cleared before the model reads it, so no answer is grounded and the refetch is cleared too.
3. When the data changes quickly, such as order status or stock, so an old note would be stale. A refetch also fits when the tool is cheap and has no side effects.

</details>

**What's new (2026):** the Claude API runs this policy server-side as [context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing): it clears old tool results past a threshold you set.

**Read more:** clearing changes the prompt prefix, so it interacts with prompt caching (Part 12). Keeping notes across sessions with recency scores is Part 5.

*Next up — Part 5: Episodic Memory in SQLite.*
