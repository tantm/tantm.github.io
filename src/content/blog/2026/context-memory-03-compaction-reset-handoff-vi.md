---
title: 'Compaction hay reset và bàn giao'
description: 'Cài sáu fact vào một đoạn chat hỗ trợ 80 lượt, rồi giữ context gọn theo ba cách: bỏ lượt cũ, compaction thành bản tóm tắt, hoặc reset kèm file handoff. Một hàm kiểm tra tất định in ra fact nào còn, fact nào mất.'
date: 2026-12-25
category: AI
tags: [context-memory, compaction, handoff, ai-agents]
lang: vi
translationKey: context-memory-03-compaction-reset-handoff
series: context-memory
part: 3
draft: true
---

Phần 1 bỏ lượt cũ cho vừa window. Phần 2 cho thấy fact nằm càng xa càng dễ bị bỏ sót. Bài này so hai cách giữ lại fact: compaction lượt cũ thành bản tóm tắt, hoặc reset context rồi bàn giao qua một file handoff. Một hàm kiểm tra đếm xem fact nào còn sống. Cần file `context_budget.py` của Phần 1.

## Bạn sẽ dựng được gì

Một script cho cùng một đoạn chat hỗ trợ chạy qua bốn chiến lược, rồi in ra mỗi chiến lược giữ được fact nào trong sáu fact đã cài:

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

Cột `carried` là phần bộ nhớ mang sang (bản tóm tắt hoặc file handoff). Cột `context` là thứ lần gọi model kế tiếp sẽ đọc. Bản tóm tắt do một `MockLLM` viết theo luật bài này tự đặt. Vì vậy bảng chỉ kiểm tra script đo, không xếp hạng model thật nào.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Planted fact** | Một chi tiết user nói đúng một lần, ví dụ "The gate code is 4721.", mà về sau agent cần dùng. |
| **Facts kept** | Số giá trị đã cài vẫn còn nguyên từng ký tự trong context kế tiếp. |
| **Compaction** | Thay các lượt cũ bằng bản tóm tắt do model viết, rồi chạy tiếp trên cùng context. |
| **Reset** | Mở một context mới, chỉ giữ vài lượt gần nhất. |
| **Handoff file** | File nhỏ có cấu trúc, agent ghi trong lúc làm, context sau đọc file này đầu tiên. |

## 1. Cài sáu fact và kiểm tra

**Input.** 40 lượt sinh từ `make_turn()` của Phần 1. Sáu user message có thêm một câu, ở các lượt 2, 6, 11, 17, 23 và 31.

**Code.** Lưu thành `handoff.py`, đặt cạnh `context_budget.py`:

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

**Để ý:** history đầy đủ giữ đủ sáu fact nhưng tốn khoảng 10.740 token, vượt xa chỗ trống ở Phần 1. `facts_kept()` chỉ là phép tìm chuỗi con, nên chạy bao nhiêu lần cũng ra cùng một kết quả.

## 2. Compaction: tóm tắt, rồi tóm tắt lại bản tóm tắt

**Input.** Đoạn chat 80 lượt. Khi history vượt 6.000 token, bộ tóm tắt nhận mọi thứ trừ 2 lượt cuối, kèm bản tóm tắt lần trước. Bản tóm tắt dài tối đa 150 token.

**Code.** `MockLLM` đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm là `summarize()`. Luật tóm tắt ghi đủ trong docstring. Thêm vào `handoff.py`:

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
  A["lượt 1–23<br/>~6.174 token<br/>đã nói 5 fact"] -- "compact lần 1" --> S1["tóm tắt ~150 token<br/>+ 2 lượt gần nhất<br/>còn 3/5"]
  S1 -- "lượt 24–43, compact lần 2" --> S2["tóm tắt ~142 token<br/>còn 1/6"]
  S2 -- "lượt 44–63, compact lần 3" --> S3["tóm tắt ~144 token<br/>còn 0/6"]
```

**Để ý:** mỗi lần compact, bản tóm tắt cũ bị nạp lại cùng các lượt mới, trong khi ngân sách vẫn giữ nguyên. Dòng cũ bị đẩy ra dần, nên mất mát cộng dồn qua từng lần. Bộ tóm tắt thật hỏng theo kiểu khác, chẳng hạn viết "4721" thành "một mã cổng". Hàm kiểm tra vẫn bắt được cả hai kiểu.

## 3. Reset và bàn giao: ghi fact ngay lúc user nói ra

**Input.** Vẫn 80 lượt đó. Lần này system prompt dặn: "When the user gives a detail you will need later, call `save_note`." Mỗi lần gọi ghi một key vào `handoff.json`. Khi history vượt 6.000 token, agent reset context, chỉ giữ file handoff và 2 lượt cuối.

**Code.** Mock phát lại các tool call mà một model sẽ gửi. Thêm vào:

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
  T["lượt 2, 6, 11,<br/>17, 23, 31"] -- "save_note x6" --> H["handoff.json<br/>~103 token<br/>6 ghi chú"]
  H -- "đọc trước tiên" --> S2["phiên 2<br/>lượt 23, ~378 token"]
  H -- "đọc trước tiên" --> S3["phiên 3<br/>lượt 44, ~381 token"]
  H -- "đọc trước tiên" --> S4["phiên 4<br/>lượt 65, ~624 token"]
  S4 -- "fact còn giữ" --> R["6/6"]
```

**Để ý:** ghi chú được viết ngay ở lượt fact xuất hiện, lúc fact còn nằm trong context. Reset xoá đoạn chat nhưng không đụng tới file. Ở đây mock gọi `save_note` cho mọi fact. Model thật có thể bỏ sót một cái, và hàm kiểm tra sẽ chỉ ra ngay.

## 4. So mọi chiến lược ở 40 và 120 lượt

**Input.** Cùng đoạn chat, dài 40 và 120 lượt. Bốn chiến lược: truncate của Phần 1, compaction với bản tóm tắt 150 và 600 token, reset kèm handoff.

**Code.** Thêm vào:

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

**Để ý:** tóm tắt dài hơn chỉ làm mất chậm hơn. Ở 120 lượt, bản tóm tắt 600 token không còn fact nào, còn file handoff 103 token vẫn đủ sáu. Cỡ file handoff tăng theo số fact, không tăng theo số lượt chat.

## Lỗi hay gặp: đợi tới cuối mới viết handoff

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

**Cách sửa:** ghi từng ghi chú ngay ở lượt fact xuất hiện. Tới lúc reset, fact nào đã bị compaction làm rơi thì không cách nào lấy lại.

## Tóm tắt

- Đo bộ nhớ bằng fact cài sẵn và phép kiểm tra đúng giá trị, áp y hệt cho mọi chiến lược.
- Compaction giữ một context chạy liên tục, nhưng ngân sách tóm tắt cố định làm rơi chi tiết cũ qua từng lần.
- Reset kèm handoff giữ được thứ đã ghi lại lúc nó xuất hiện. Chi phí phụ thuộc số fact.

**Thử ngay:** đổi compaction 600 token thành `budget=1200`. Đoán trước hàng 120 lượt còn mấy fact, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Vì sao `facts_kept()` tìm chuỗi con thay vì hỏi model "còn nhớ mã cổng không"?
2. Bản tóm tắt 600 token giữ 6/6 ở 40 lượt. Sao không dùng luôn nó?
3. Khi nào compaction vẫn là lựa chọn tốt hơn?

<details><summary>Xem đáp án</summary>

1. Tìm chuỗi con thì lần nào cũng ra một kết quả, và không bị lừa bởi câu trả lời sai mà tự tin. Phần 2 đã cho thấy kiểu sai đó rất hay gặp.
2. Nó chỉ ổn khi đoạn chat còn ngắn. Ở 120 lượt bản này còn 0/6, vì lần compact nào cũng ép bản tóm tắt cũ thêm một lần nữa.
3. Khi công việc không có fact rõ ràng để ghi, ví dụ một cuộc trò chuyện tự do. Nó cũng hợp khi mấy lượt gần nhất quan trọng hơn chi tiết cũ. Compaction không cần schema, không cần thêm tool.

</details>

**Có gì mới (2026):** bài hướng dẫn về [long-running agents](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents) của Anthropic cho mỗi phiên mới bắt đầu bằng một context trống. Phiên đó đọc progress file, git log và feature list trước tiên. Bài viết nói rõ chỉ compaction thôi thì chưa đủ.

**Đọc thêm:** dọn tool result cũ ngay trong một context, không cần tóm tắt, là Phần 4. Lưu ghi chú qua nhiều phiên kèm điểm recency là Phần 5.

*Bài tiếp theo — Phần 4: Working memory: scratchpad và luật dọn.*
