---
title: 'Procedural memory: lưu cách làm đã thành công'
description: 'Sau một lần chạy đã được kiểm chứng, lưu các tool call chạy được thành một skill file Markdown có tên, rồi nạp lại cho việc tương tự lần sau. Lần 1 mất 9 lượt gọi model và 3 lỗi tool, lần 2 còn 6 lượt và không lỗi nào. Dòng when chặn skill khi gặp việc không khớp.'
date: 2026-12-25
category: AI
tags: [context-memory, procedural-memory, agent-skills, ai-agents]
lang: vi
translationKey: context-memory-07-procedural-memory-saving
series: context-memory
part: 7
draft: true
---

Phần 6 lưu điều đang đúng. Bài này lưu cách làm một việc. Chạy xong một lần thành công, agent ghi các tool call thành một skill file. Lần sau gặp việc tương tự thì nạp file đó ra dùng. Cần `memory.db` của Phần 6 và `context_budget.py` của Phần 1.

## Bạn sẽ dựng được gì

Hai lần hoàn tiền cho đơn bị hỏng. Lần đầu agent tự mò đường. Lần hai đi theo skill mà lần đầu để lại:

```text
       model calls tool errors  ~input tokens  verify
run 1            9           3           1879  True
run 2            6           0           1763  True
```

`model calls` đếm mọi lần model trả lời, tính cả lần cuối báo `done`. `~input tokens` là tổng kích thước prompt ước lượng của mọi lượt gọi.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Procedural memory** | Những gì agent biết cách làm, lưu thành các bước chứ không phải fact. |
| **Skill** | Một file Markdown có tên, mô tả, điều kiện áp dụng và các bước đánh số. |
| **Trace** | Danh sách cặp `(tool call, kết quả)` của một lần chạy, có cả lỗi. |
| **Verifier** | Bước kiểm tra sau khi chạy: refund và tin nhắn có thật sự được tạo không? |
| **Precondition** | Dòng `when:`. Skill chỉ dùng được khi điều kiện này đúng với việc mới. |

## 1. Lần 1: agent thử sai rồi mới tìm ra đường

**Input.** Yêu cầu "Order 1171 arrived damaged. Please refund it and let me know." Có năm tool: `get_order`, `read_policy`, `create_refund`, `get_facts` và `notify`. `get_facts` đọc các dòng hiện hành trong bảng fact của Phần 6, ở đó `customer.contact` là `email`.

**Code.** MockLLM đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm là `next()`. Mock trả lần lượt chín phản hồi soạn sẵn, trong đó có ba lỗi mà model thật hay mắc. Lưu thành `procedural.py` cạnh `memory.db`:

```python
import contextlib, io, json, sqlite3
with contextlib.redirect_stdout(io.StringIO()):     # Part 1 prints its demo tables on import
    from context_budget import est_tokens

ORDERS = {1171: {"status": "damaged", "days_since_delivery": 4, "total": 38.0},
          1184: {"status": "damaged", "days_since_delivery": 2, "total": 21.5},
          1190: {"status": "late", "days_since_delivery": 1, "total": 12.0}}
POLICY = {"refunds": "Damaged items: full refund of the order total within 30 days "
                     "of delivery. Late items: a voucher, no refund.",
          "shipping": "Standard delivery takes 3 to 5 working days."}
REFUNDS, SENT = {}, []

def get_facts(subject):                              # Part 6's fact table, current rows only
    db = sqlite3.connect("memory.db")
    return dict(db.execute("SELECT attribute, value FROM facts WHERE subject=?"
                           " AND valid_to IS NULL", (subject,)).fetchall())

def call_tool(name, **a):
    if name == "get_order":
        return {"order_id": a["order_id"], **ORDERS[a["order_id"]]}
    if name == "read_policy":
        if a["topic"] not in POLICY:
            return {"error": f"unknown topic {a['topic']!r}, try: {', '.join(POLICY)}"}
        return {"text": POLICY[a["topic"]]}
    if name == "create_refund":
        if "amount" not in a:
            return {"error": "missing argument: amount"}
        rid = f"R-{len(REFUNDS) + 1}"
        REFUNDS[rid] = a
        return {"refund_id": rid}
    if name == "get_facts":
        return get_facts(a["subject"])
    if name == "notify":
        if a["channel"] != get_facts("customer")["contact"]:
            return {"error": f"customer.contact is {get_facts('customer')['contact']!r}"}
        SENT.append(a)
        return {"sent": a["channel"]}

SYSTEM = ("You are the support agent for a small online shop. Use tools to act. "
          "Tools: get_order(order_id), read_policy(topic), create_refund(order_id, "
          "amount, reason), get_facts(subject), notify(channel, text). "
          "Reply {\"done\": ...} when the task is finished.")

class MockLLM:
    """Plays the model so you can run without a key. It replays tool calls
       written in advance, one per step, in order."""
    def __init__(self, replies):
        self.replies = list(replies)
    def next(self, prompt):
        out = self.replies.pop(0)
        print(f"model said: {json.dumps(out)}")
        return out

def run(task, llm, skill=""):
    """Agent loop: send prompt, run the tool the model picked, append the result."""
    history, trace, tokens = [], [], 0
    while True:
        prompt = "\n".join([SYSTEM, skill, "Task: " + task, *history])
        tokens += est_tokens(prompt)                 # input tokens of this model call
        call = llm.next(prompt)
        if "done" in call:
            return trace, len(trace) + 1, tokens
        result = call_tool(call["tool"], **call["args"])
        print(f"   -> {json.dumps(result)}")
        trace.append((call, result))
        history += [json.dumps(call), json.dumps(result)]

def verify(order_id):
    """Did the run do the job? A refund for this order and a message that went out."""
    return (any(r["order_id"] == order_id for r in REFUNDS.values())
            and any(str(order_id) in m["text"] for m in SENT))

T = lambda tool, **args: {"tool": tool, "args": args}
TASK1 = "Order 1171 arrived damaged. Please refund it and let me know."
run1 = MockLLM([
    T("get_order", order_id=1171),
    T("read_policy", topic="refund"),                # wrong topic name
    T("read_policy", topic="refunds"),
    T("create_refund", order_id=1171, reason="damaged"),      # forgot the amount
    T("create_refund", order_id=1171, amount=38.0, reason="damaged"),
    T("notify", channel="phone", text="Refund R-1 of 38.0 opened for order 1171."),
    T("get_facts", subject="customer"),
    T("notify", channel="email", text="Refund R-1 of 38.0 opened for order 1171."),
    {"done": "Refund R-1 opened, customer emailed."},
])
trace1, steps1, tokens1 = run(TASK1, run1)
errors1 = sum("error" in r for _, r in trace1)
print(f"\nrun 1: {steps1} model calls, {errors1} tool errors, ~{tokens1} input tokens,"
      f" verify={verify(1171)}")
```

**Output** khi chạy `python3 procedural.py`:

```text
model said: {"tool": "get_order", "args": {"order_id": 1171}}
   -> {"order_id": 1171, "status": "damaged", "days_since_delivery": 4, "total": 38.0}
model said: {"tool": "read_policy", "args": {"topic": "refund"}}
   -> {"error": "unknown topic 'refund', try: refunds, shipping"}
model said: {"tool": "read_policy", "args": {"topic": "refunds"}}
   -> {"text": "Damaged items: full refund of the order total within 30 days of delivery. Late items: a voucher, no refund."}
model said: {"tool": "create_refund", "args": {"order_id": 1171, "reason": "damaged"}}
   -> {"error": "missing argument: amount"}
model said: {"tool": "create_refund", "args": {"order_id": 1171, "amount": 38.0, "reason": "damaged"}}
   -> {"refund_id": "R-1"}
model said: {"tool": "notify", "args": {"channel": "phone", "text": "Refund R-1 of 38.0 opened for order 1171."}}
   -> {"error": "customer.contact is 'email'"}
model said: {"tool": "get_facts", "args": {"subject": "customer"}}
   -> {"contact": "email", "ship_to": "flat 7C, River Road"}
model said: {"tool": "notify", "args": {"channel": "email", "text": "Refund R-1 of 38.0 opened for order 1171."}}
   -> {"sent": "email"}
model said: {"done": "Refund R-1 opened, customer emailed."}

run 1: 9 model calls, 3 tool errors, ~1879 input tokens, verify=True
```

**Để ý:** ba lượt gọi bị lỗi: sai tên topic, thiếu tham số, gửi nhầm kênh. Lần nào agent cũng tự sửa được. `verify()` kiểm tra refund và email đã gửi, chứ không tin câu `done` của model.

## 2. Lưu các lượt gọi chạy được thành skill

**Input.** Trace chín lượt và kết quả của verifier. Luật gồm ba ý. Chỉ lưu lần chạy đã qua verify. Chỉ giữ lượt gọi thành công. Giá trị nào đã xuất hiện ở bước trước thì đổi thành placeholder.

```mermaid
flowchart LR
  T["trace lần 1<br/>8 tool call, 3 lỗi"] --> V{"verify(1171)"}
  V -- "False" --> R["không lưu"]
  V -- "True" --> G["generalise()<br/>bỏ 3 lượt lỗi<br/>1171 → {order_id}<br/>38.0 → {order.total}"]
  G --> S["skills/refund-damaged-order.md<br/>5 bước, ~130 token"]
  S -- "đơn 1184: trùng 4 từ" --> R2["lần 2<br/>6 lượt gọi, 0 lỗi"]
```

**Code.** Model đặt tên, viết mô tả và điều kiện áp dụng. Phần các bước do code tự sinh. Thêm vào `procedural.py`:

```python
import os, re

def generalise(task, trace):
    """Keep the calls that worked, drop repeats, turn values seen earlier into {placeholders}."""
    known = {"order_id": int(re.search(r"\d+", task).group())}
    steps, seen = [], set()
    for call, result in trace:
        if "error" in result:
            continue                                 # a failed try is not part of the recipe
        args = {}
        for k, v in call["args"].items():
            for name, val in sorted(known.items(), key=lambda kv: -len(str(kv[1]))):
                if v == val:
                    v = "{" + name + "}"
                elif isinstance(v, str):
                    v = v.replace(str(val), "{" + name + "}")
            args[k] = v
        line = f"{call['tool']}(" + ", ".join(f"{k}={json.dumps(v)}" for k, v in args.items()) + ")"
        if line not in seen:
            seen.add(line)
            steps.append(line)
        prefix = {"get_order": "order.", "get_facts": "customer."}.get(call["tool"], "")
        known.update({prefix + k: v for k, v in result.items() if k not in ("order_id", "text")})
    return steps

def save_skill(task, trace, ok, meta):
    if not ok:
        print("save refused: the run did not pass verify()")
        return None
    steps = generalise(task, trace)
    body = "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1))
    text = (f"---\nname: {meta['name']}\ndescription: {meta['description']}\n"
            f"when: {meta['when']}\nlearned_from: {len(trace) + 1} calls, verified\n---\n"
            f"# Steps\n{body}\n")
    os.makedirs("skills", exist_ok=True)
    path = f"skills/{meta['name']}.md"
    open(path, "w").write(text)
    return path

writer = MockLLM([{"name": "refund-damaged-order",
                   "description": "Refund an order that arrived damaged and tell the customer.",
                   "when": "order.status == damaged and order.days_since_delivery <= 30"}])
meta = writer.next("Name this procedure, say when to use it, and its precondition.")
print()
save_skill(TASK1, trace1[:3], False, meta)        # a run that stopped after 3 calls
path = save_skill(TASK1, trace1, verify(1171), meta)
print(f"saved {path}\n")
print(open(path).read())
```

**Output:**

```text
…
model said: {"name": "refund-damaged-order", "description": "Refund an order that arrived damaged and tell the customer.", "when": "order.status == damaged and order.days_since_delivery <= 30"}

save refused: the run did not pass verify()
saved skills/refund-damaged-order.md

---
name: refund-damaged-order
description: Refund an order that arrived damaged and tell the customer.
when: order.status == damaged and order.days_since_delivery <= 30
learned_from: 9 calls, verified
---
# Steps
1. get_order(order_id="{order_id}")
2. read_policy(topic="refunds")
3. create_refund(order_id="{order_id}", amount="{order.total}", reason="{order.status}")
4. get_facts(subject="customer")
5. notify(channel="{customer.contact}", text="Refund {refund_id} of {order.total} opened for order {order_id}.")
```

**Để ý:** `"email"` đã thành `{customer.contact}` vì giá trị này lấy từ `get_facts`. Nếu khách đổi sang điện thoại, skill vẫn gửi đúng kênh. Lần chạy bị ngắt giữa chừng thì không được lưu gì cả.

## 3. Lần 2: nạp skill, xong việc với ít lượt hơn

**Input.** Yêu cầu mới "Order 1184 arrived damaged, refund please." và thư mục `skills/`.

**Code.** `find_skill()` chỉ quét phần frontmatter và cần ít nhất 3 từ trùng. Skill được gắn vào mọi prompt của lần 2. Thêm vào `procedural.py`:

```python
def words(text):
    return set(re.findall(r"[a-z]+", text.lower()))

def find_skill(task, folder="skills"):
    """Pick the skill whose name + description share the most words with the task."""
    best, best_score = None, 0
    for f in sorted(os.listdir(folder)):
        text = open(os.path.join(folder, f)).read()
        head = text.split("---")[1]                  # frontmatter only: cheap to scan
        score = len(words(task) & words(head))
        print(f"skill {f}: {score} shared words")
        if score > best_score:
            best, best_score = text, score
    return best if best_score >= 3 else None

TASK2 = "Order 1184 arrived damaged, refund please."
skill = find_skill(TASK2)
print(f"loaded skill: ~{est_tokens(skill)} tokens\n")
run2 = MockLLM([                                     # the model follows the 5 steps
    T("get_order", order_id=1184),
    T("read_policy", topic="refunds"),
    T("create_refund", order_id=1184, amount=21.5, reason="damaged"),
    T("get_facts", subject="customer"),
    T("notify", channel="email", text="Refund R-2 of 21.5 opened for order 1184."),
    {"done": "Refund R-2 opened, customer emailed."},
])
trace2, steps2, tokens2 = run(TASK2, run2, skill="Skill you can follow:\n" + skill)
errors2 = sum("error" in r for _, r in trace2)
print(f"\n{'':<6}{'model calls':>12}{'tool errors':>12}{'~input tokens':>15}  verify")
print(f"{'run 1':<6}{steps1:>12}{errors1:>12}{tokens1:>15}  {verify(1171)}")
print(f"{'run 2':<6}{steps2:>12}{errors2:>12}{tokens2:>15}  {verify(1184)}")
```

**Output:**

```text
skill refund-damaged-order.md: 4 shared words
loaded skill: ~130 tokens

model said: {"tool": "get_order", "args": {"order_id": 1184}}
   -> {"order_id": 1184, "status": "damaged", "days_since_delivery": 2, "total": 21.5}
model said: {"tool": "read_policy", "args": {"topic": "refunds"}}
   -> {"text": "Damaged items: full refund of the order total within 30 days of delivery. Late items: a voucher, no refund."}
model said: {"tool": "create_refund", "args": {"order_id": 1184, "amount": 21.5, "reason": "damaged"}}
   -> {"refund_id": "R-2"}
model said: {"tool": "get_facts", "args": {"subject": "customer"}}
   -> {"contact": "email", "ship_to": "flat 7C, River Road"}
model said: {"tool": "notify", "args": {"channel": "email", "text": "Refund R-2 of 21.5 opened for order 1184."}}
   -> {"sent": "email"}
model said: {"done": "Refund R-2 opened, customer emailed."}

       model calls tool errors  ~input tokens  verify
run 1            9           3           1879  True
run 2            6           0           1763  True
```

**Để ý:** số lượt gọi giảm từ 9 xuống 6, nhưng token chỉ giảm từ 1879 xuống 1763. Skill ~130 token đi kèm mọi lượt gọi. Việc càng dài thì skill càng có lợi, còn việc ngắn thì có khi tốn thêm.

## Lỗi hay gặp: đem skill chạy lại cho một việc không khớp

Đơn giao trễ cũng trùng 3 từ với skill, nên `find_skill()` vẫn nạp nó. Chạy lại các bước mà không hỏi model thì đơn trễ cũng được hoàn tiền, dù policy ghi rõ đơn trễ chỉ được voucher. Lưu thành `mistake.py`:

```python
import contextlib, io, re, json
with contextlib.redirect_stdout(io.StringIO()):     # run procedural.py quietly, keep its functions
    from procedural import *

def fill(arg, known):
    if re.fullmatch(r"\{[\w.]+\}", arg):            # a whole placeholder keeps its type
        return known[arg[1:-1]]
    return re.sub(r"\{([\w.]+)\}", lambda m: str(known[m.group(1)]), arg)

def holds(cond, known):
    """'order.status == damaged' or 'order.days_since_delivery <= 30'"""
    key, op, want = cond.split()
    have = known[key]
    return have == want if op == "==" else float(have) <= float(want)

def replay(skill, task, check=False):
    """Run the saved steps without asking the model."""
    known = {"order_id": int(re.search(r"\d+", task).group())}
    for line in re.findall(r"^\d+\. (.+)$", skill, re.M):
        tool, raw = re.match(r"(\w+)\((.*)\)", line).groups()
        args = {k: fill(json.loads(v), known) for k, v in re.findall(r'(\w+)=("[^"]*")', raw)}
        result = call_tool(tool, **args)
        print(f"  {tool}{args} -> {json.dumps(result)}")
        prefix = {"get_order": "order.", "get_facts": "customer."}.get(tool, "")
        known.update({prefix + k: v for k, v in result.items() if k not in ("order_id", "text")})
        if check and tool == "get_order":
            when = re.search(r"^when: (.+)$", skill, re.M).group(1)
            ok = all(holds(c, known) for c in when.split(" and "))
            print(f"  check when: {when} -> {ok}")
            if not ok:
                print("  skill does not apply, hand the task back to the model")
                return

TASK3 = "Order 1190 arrived late, refund please."
skill = find_skill(TASK3)
print("blind replay:")
replay(skill, TASK3)
print("\nreplay with the when check:")
replay(skill, TASK3, check=True)
```

**Output:**

```text
skill refund-damaged-order.md: 3 shared words
blind replay:
  get_order{'order_id': 1190} -> {"order_id": 1190, "status": "late", "days_since_delivery": 1, "total": 12.0}
  read_policy{'topic': 'refunds'} -> {"text": "Damaged items: full refund of the order total within 30 days of delivery. Late items: a voucher, no refund."}
  create_refund{'order_id': 1190, 'amount': 12.0, 'reason': 'late'} -> {"refund_id": "R-3"}
  get_facts{'subject': 'customer'} -> {"contact": "email", "ship_to": "flat 7C, River Road"}
  notify{'channel': 'email', 'text': 'Refund R-3 of 12.0 opened for order 1190.'} -> {"sent": "email"}

replay with the when check:
  get_order{'order_id': 1190} -> {"order_id": 1190, "status": "late", "days_since_delivery": 1, "total": 12.0}
  check when: order.status == damaged and order.days_since_delivery <= 30 -> False
  skill does not apply, hand the task back to the model
```

```mermaid
flowchart LR
  K["việc mới: Order 1190 arrived late"] -- "trùng 3 từ" --> L["nạp skill"]
  L --> O["get_order<br/>status: late"]
  O -- "chạy lại mù quáng" --> B["create_refund R-3<br/>reason: late, 12.0"]
  O -- "kiểm tra when:" --> C{"status == damaged?"}
  C -- "False" --> M["trả việc lại cho model"]
```

**Cách sửa:** đối chiếu dòng `when:` với dữ liệu mới ngay sau lượt tra cứu đầu tiên. Sai thì trả việc về cho model. Lúc lưu cũng vậy: cổng verifier trong `save_skill()` chặn lần chạy thất bại hay chỉ dùng một lần khỏi lọt vào `skills/`.

## Tóm tắt

- Chỉ lưu skill khi verifier đã qua, và chỉ giữ những lượt gọi thành công.
- Placeholder buộc mỗi bước vào dữ liệu của bước trước, nhờ vậy skill dùng được cho đơn khác.
- Dòng `when:` quyết định skill có áp dụng hay không. Đếm từ trùng chỉ để tìm ứng viên.

**Thử ngay:** sửa `POLICY["refunds"]` thành "Damaged items: refund within 14 days." và đổi điều kiện thành `<= 14`. Chạy đơn 1184 với `days_since_delivery` bằng 20. Đoán trước dòng nào sẽ dừng việc chạy lại, rồi mới chạy.

## Tự kiểm tra

1. Vì sao `generalise()` bỏ những lượt gọi có khoá `error` trong kết quả?
2. Mỗi lượt gọi ở lần 2 tốn thêm ~130 token. Khi nào skill giúp tiết kiệm token tính tổng?
3. Vì sao câu `done` của model chưa đủ để lưu skill?

<details><summary>Xem đáp án</summary>

1. Lượt lỗi giúp agent học được điều gì đó, nhưng lặp lại nó chỉ phí một bước. Công thức chỉ cần lượt gọi chạy được, ví dụ `read_policy(topic="refunds")`.
2. Khi nó bớt được đủ nhiều lượt gọi. Mỗi lượt bớt được là bớt cả một prompt kèm history, nên skill bỏ qua càng nhiều bước thì càng lời.
3. Model vẫn có thể báo done sau một lỗi im lặng. `verify()` kiểm tra bảng refund và tin nhắn đã gửi, tức đúng kết quả mà việc sau sẽ dựa vào.

</details>

**Đọc thêm:** [Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) là phiên bản chạy thật của ý tưởng này. Mỗi skill là một thư mục có file `SKILL.md`. Phần `name` và `description` được nạp lúc khởi động, còn phần thân chỉ nạp khi skill được kích hoạt. Xếp hạng nhiều skill bằng search thật thay cho đếm từ trùng nằm ở Phần 8 (BM25).

*Bài tiếp theo — Phần 8: BM25 từ con số 0.*
