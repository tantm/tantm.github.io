---
title: 'Working memory: scratchpad và luật dọn'
description: 'Thay tool result cũ bằng placeholder ngắn, giữ fact cần dùng trong scratchpad, rồi in kích thước context theo từng lượt cho mỗi luật dọn. Một mock model cho thấy dọn quá tay sẽ hỏng ra sao: keep-last-1 phải gọi lại tool, keep-last-0 thì mọi câu trả lời đều hỏng.'
date: 2026-12-25
category: AI
tags: [context-memory, working-memory, tool-results, ai-agents]
lang: vi
translationKey: context-memory-04-working-memory-scratchpad
series: context-memory
part: 4
draft: true
runnable: true
---

Phần 3 giữ fact qua một lần reset. Bài này chỉ làm việc trong một context. Thứ chiếm chỗ nhiều nhất trong đó là tool result cũ. Bài này dọn chúng theo một luật, chép vài mã đơn sẽ cần vào scratchpad nhỏ, rồi đo xem luật quá chặt thì hỏng ở đâu. Cần file `context_budget.py` của Phần 1.

## Bạn sẽ dựng được gì

Một script chạy đoạn chat hỗ trợ 30 lượt của Phần 1 qua năm luật dọn. Với mỗi luật, script in kích thước context, số lần gọi model và số câu trả lời hỏng:

```text
policy                    peak  read, all calls  calls  refetch  failed
no clearing               8114           149452     35        0       0
keep last 3               2087            51428     37        2       0
keep last 1               1693            39438     40        5       0
keep last 0               1369            28564     40        5      35
keep last 1 + scratchpad  1961            39332     35        0       0
```

`peak` là context lớn nhất mà một lần gọi phải đọc. `read, all calls` cộng input của mọi lần gọi. `refetch` đếm số lần model gọi lại `list_orders` cho dữ liệu đã lấy rồi. `failed` đếm câu trả lời sai hoặc rỗng. Mọi con số đều là ước lượng theo luật 4 ký tự một token của Phần 1.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Working memory** | Những gì agent đang giữ trong lúc làm một việc, nằm ngay trong context hiện tại. |
| **Clearing policy** | Luật sửa history trước mỗi lần gọi model, ví dụ "chỉ giữ 3 tool result mới nhất". |
| **Placeholder** | Dòng ngắn đặt vào chỗ tool result đã dọn, ghi đó là gì và lấy lại bằng cách nào. |
| **Scratchpad** | Vài dòng agent tự ghi lại để dùng sau. Tool result bị dọn thì các dòng này vẫn ở lại. |
| **Refetch** | Gọi lại cùng một tool vì kết quả lần trước đã bị dọn. |

## 1. Kích thước context theo lượt khi chưa dọn gì

**Input.** Đoạn chat của Phần 1. Mỗi lượt gồm một câu hỏi, một danh sách đơn hàng JSON in đẹp từ `list_orders`, và một câu trả lời một dòng. Mỗi lượt gọi model một lần. History được dùng tối đa 6.000 token, giống Phần 3.

**Code.** Lưu thành `scratchpad.py`, đặt cạnh `context_budget.py`:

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

**Để ý:** mỗi lượt thêm khoảng 267 token, trong đó 242 token là tool result. Tới lượt 23 thì vượt giới hạn, dù agent đã tóm mỗi danh sách thành một câu trả lời một dòng.

## 2. Dọn tool result cũ, chỉ giữ 3 cái mới nhất

**Input.** Vẫn đoạn chat đó. Trước mỗi lần gọi, mọi tool result trừ 3 cái mới nhất bị thay bằng placeholder.

**Code.** Thêm vào `scratchpad.py`:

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
  title "Token history theo lượt (trên: không dọn, dưới: giữ 3 cái mới nhất)"
  x-axis "lượt" ["1", "5", "10", "15", "20", "25", "30"]
  y-axis "~token" 0 --> 8500
  line [267, 1334, 2668, 4004, 5341, 6677, 8013]
  line [267, 884, 1095, 1308, 1522, 1736, 1949]
```

**Để ý:** khi đã bắt đầu dọn, mỗi lượt chỉ thêm khoảng 43 token thay vì 267. Đó là câu hỏi, placeholder 17 token và câu trả lời. Tới lượt 30, context còn 1.949 token, bằng một phần tư so với lúc không dọn.

## 3. Dọn quá tay thì hỏng ở đâu

**Input.** Năm câu hỏi tiếp nối, mỗi câu nhắc lại một danh sách cũ. Ở lượt 18, user nhờ hoàn tiền đơn đầu tiên của tuần 14. Đáp án là đơn 1140, và chỉ tool result của tuần 14 có số này. Bốn luật: không dọn, giữ 3, giữ 1 và giữ 0.

**Code.** MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm là `act()`. Luật của mock ghi đủ trong docstring. Thêm:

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

**Để ý:** giữ 3 thì tới lượt 12 vẫn còn tuần 10, nhưng tới lượt 18 tuần 14 đã bị dọn, nên model phải gọi lại `list_orders`. Giữ 1 thì cả 5 câu tiếp nối đều phải refetch. Giữ 0 thì dọn luôn cả kết quả model vừa xin, nên cả 35 câu trả lời đều hỏng. Ít token mà không trả lời được gì thì cũng vô ích.

## 4. Ghi chú ngay khi kết quả về

**Input.** Giữ 1, thêm scratchpad. Mỗi khi có tool result, model ghi một dòng kèm các mã đơn. Ghi chú không bao giờ bị dọn.

```mermaid
flowchart LR
  T["lượt 14: list_orders<br/>tuần 14, ~242 tok"] -- "ghi chú, ~12 tok" --> S["scratchpad<br/>'week 14: orders 1140, 1141, 1142'"]
  T -- "lượt 15: bị dọn" --> P["placeholder<br/>~17 tok"]
  Q["lượt 18: hoàn tiền đơn<br/>đầu tiên của tuần 14"] --> S
  S -- "không cần refetch" --> A["Đã mở hoàn tiền<br/>cho đơn 1140"]
```

**Code.** Thêm:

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

**Để ý:** mỗi danh sách chỉ tốn khoảng 12 token trong scratchpad thay vì 242, và 5 lần refetch biến mất. Ghi chú được viết ngay trong lần gọi đọc kết quả mới. Vì vậy luật dọn phải giữ lại ít nhất kết quả mới nhất.

## Lỗi hay gặp: xoá kết quả mà không để placeholder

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

**Cách sửa:** luôn để lại placeholder ghi tên tool và input đã gọi. Không còn dấu vết nào thì mock không biết từng có danh sách đó. Mock đưa ra một mã đơn sai rất tự tin, thay vì gọi lại tool.

## Tóm tắt

- Tool result chiếm phần lớn history của agent. Dọn cái cũ giúp context gần như không tăng.
- Dọn quá tay lộ ra trước hết ở số lần refetch, sau đó là câu trả lời hỏng.
- Placeholder cho biết cái gì đã bị dọn. Scratchpad giữ vài fact bạn sẽ cần về sau.

**Thử ngay:** đặt `FOLLOW_UPS[25] = 23` rồi chạy lại `keep last 3`. Đoán số lần refetch trước khi chạy.

## Tự kiểm tra

1. Vì sao giữ 1 đọc tổng cộng ít token hơn giữ 3, dù phải refetch 5 lần?
2. Vì sao giữ 0 còn tệ hơn không dọn?
3. Khi nào nên refetch thay vì giữ ghi chú?

<details><summary>Xem đáp án</summary>

1. Phần lớn các lần gọi mang ít hơn hai tool result đầy đủ, mỗi lần khoảng 450 token. Khoản tiết kiệm này lớn hơn 3 lần gọi thêm do refetch. Nhưng các lần gọi thêm vẫn làm chậm, và số token không cho thấy điều đó.
2. Kết quả mới nhất bị dọn trước khi model kịp đọc. Không câu trả lời nào có căn cứ, và kết quả refetch cũng bị dọn luôn.
3. Khi dữ liệu đổi nhanh, như trạng thái đơn hay tồn kho, ghi chú cũ sẽ sai. Refetch cũng hợp khi tool rẻ và không có side effect.

</details>

**Có gì mới (2026):** Claude API làm sẵn luật này ở phía server với tên [context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing): tool result cũ bị dọn khi context vượt ngưỡng bạn đặt.

**Đọc thêm:** dọn context làm đổi phần prefix của prompt, nên ảnh hưởng tới prompt caching (Phần 12). Giữ ghi chú qua nhiều phiên kèm điểm recency là Phần 5.

*Bài tiếp theo — Phần 5: Episodic memory bằng SQLite.*
