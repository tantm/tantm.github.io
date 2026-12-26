---
title: 'Procedural Memory: Saving Skills that Worked'
description: 'After a verified run, save the tool calls that worked as a named skill file in Markdown, then load it for the next similar task. Run 1 takes 9 model calls with 3 tool errors, run 2 takes 6 with none, and a when check stops the skill on a task it does not fit.'
date: 2026-12-25
category: AI
tags: [context-memory, procedural-memory, agent-skills, ai-agents]
lang: en
translationKey: context-memory-07-procedural-memory-saving
series: context-memory
part: 7
draft: true
---

Part 6 stored what is true. This post stores how to do something. After a run that worked, the agent saves its tool calls as a skill file, and the next similar task loads it. You need Part 6's `memory.db` and Part 1's `context_budget.py`.

## What you will build

Two refunds for damaged orders. The first run explores. The second follows the skill the first one saved:

```text
       model calls tool errors  ~input tokens  verify
run 1            9           3           1879  True
run 2            6           0           1763  True
```

`model calls` counts every reply from the model, including the final `done`. `~input tokens` adds up the estimated prompt size of every call.

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Procedural memory** | What the agent knows how to do, stored as steps and not as facts. |
| **Skill** | A named Markdown file with a description, a precondition and numbered steps. |
| **Trace** | The list of `(tool call, result)` pairs from one run, errors included. |
| **Verifier** | A check on the world after the run: did the refund and the message happen? |
| **Precondition** | The `when:` line. The skill applies only if it holds for the new task. |

## 1. Run 1: the agent finds the way by trial and error

**Input.** The task "Order 1171 arrived damaged. Please refund it and let me know." Five tools: `get_order`, `read_policy`, `create_refund`, `get_facts` and `notify`. `get_facts` reads the current rows of Part 6's fact table, where `customer.contact` is `email`.

**Code.** `MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function, `next()`. It replays nine replies written in advance, three of them mistakes a real model makes. Save as `procedural.py` next to `memory.db`:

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

**Output** of `python3 procedural.py`:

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

**Notice:** three calls failed: a wrong topic name, a missing argument, and the wrong channel. The agent recovered each time, and `verify()` checks the refund and the email, not the model's `done` text.

## 2. Save the calls that worked as a skill

**Input.** The nine-call trace and the verifier result. The rule: save only a verified run, keep only calls that succeeded, and turn values seen earlier into placeholders.

```mermaid
flowchart LR
  T["run 1 trace<br/>8 tool calls, 3 errors"] --> V{"verify(1171)"}
  V -- "False" --> R["save refused"]
  V -- "True" --> G["generalise()<br/>drop 3 errors<br/>1171 → {order_id}<br/>38.0 → {order.total}"]
  G --> S["skills/refund-damaged-order.md<br/>5 steps, ~130 tokens"]
  S -- "task 1184: 4 shared words" --> R2["run 2<br/>6 calls, 0 errors"]
```

**Code.** The model writes the name, the description and the precondition, and the code writes the steps. Add to `procedural.py`:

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

**Notice:** `"email"` became `{customer.contact}` because the value came from `get_facts`. If the customer switches to phone, the skill still sends to the right channel. The cut-off run saved nothing.

## 3. Run 2: load the skill, finish in fewer calls

**Input.** A new task, "Order 1184 arrived damaged, refund please.", and the `skills/` folder.

**Code.** `find_skill()` scans only the frontmatter and needs at least 3 shared words. The skill goes into every prompt of run 2. Add to `procedural.py`:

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

**Notice:** calls fell from 9 to 6, but tokens fell only from 1879 to 1763. The ~130-token skill rides along in every call, so it pays off on long tasks and costs extra on short ones.

## Common mistake: replaying a skill on a task it does not fit

A late order shares 3 words with the skill, so `find_skill()` loads it. Replaying the steps without asking the model refunds an order the policy says gets a voucher. Save as `mistake.py`:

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
  K["task: Order 1190 arrived late"] -- "3 shared words" --> L["skill loaded"]
  L --> O["get_order<br/>status: late"]
  O -- "blind replay" --> B["create_refund R-3<br/>reason: late, 12.0"]
  O -- "check when:" --> C{"status == damaged?"}
  C -- "False" --> M["hand the task back to the model"]
```

**Fix:** check the `when:` line against fresh data right after the first lookup, and fall back to the model when it fails. The same goes for saving: the verifier gate in `save_skill()` keeps a failed or one-off run out of `skills/`.

## Recap

- Save a skill only after a verifier passes, and keep only the calls that succeeded.
- Placeholders bind each step to data from earlier steps, so the skill works for another order.
- The `when:` line decides whether the skill applies. Word overlap only finds candidates.

**Try it:** change `POLICY["refunds"]` to "Damaged items: refund within 14 days." and the precondition to `<= 14`. Run order 1184 with `days_since_delivery` set to 20. Predict which line stops the replay before you run it.

## Check yourself

1. Why does `generalise()` drop calls whose result has an `error` key?
2. Run 2 costs ~130 tokens more per call. When does the skill save tokens overall?
3. Why is the `done` text from the model not enough to save a skill?

<details><summary>See answers</summary>

1. A failed call taught the agent something, but repeating it wastes a step. The recipe keeps the call that worked, such as `read_policy(topic="refunds")`.
2. When it removes enough calls. Each removed call saves a whole prompt with its history, so the gain grows with the number of steps the skill skips.
3. The model can say done after a silent failure. `verify()` checks the refund table and the sent messages, which is the outcome the next task will rely on.

</details>

**Read more:** [Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) are the production version of this idea. Each skill is a folder with a `SKILL.md`. Its `name` and `description` load at startup, and the body loads only when the skill triggers. Ranking many skills with real search instead of word overlap is Part 8 (BM25).

*Next up — Part 8: BM25 from Scratch.*
