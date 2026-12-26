---
title: 'Routing: Send Each Request to the Right Handler'
description: 'One model call labels each support ticket, plain code sends it to the matching handler, and a confusion matrix over 20 labelled tickets shows exactly where the router goes wrong. Pure Python with a mock LLM, real matrix output.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, routing, evaluation]
lang: en
translationKey: agent-patterns-04-routing-send-request
series: agent-patterns
part: 4
draft: true
---

A shop inbox mixes refunds, shipping questions and product questions, and each needs a different chain. This part adds a router: one model call picks a label, and plain code runs the handler for that label. You need `mock_llm.py` from Part 1 and `schema.py` from Part 2.

## What you will build

A router scored on 20 tickets whose right answer you already know. The matrix shows every ticket that went to the wrong handler:

```text
true \ pred    refund shipping  product    human
refund              3        2        1        0
shipping            0        6        0        0
product             0        0        5        0
human               0        1        0        2
accuracy 16/20
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Route** | A label from a fixed list, such as `refund`, that picks one handler. |
| **Handler** | The code that deals with one kind of request: a chain, a tool, or a queue. |
| **Fallback** | The route for anything the router cannot place. Here it is `human`. |
| **Confusion matrix** | A table with true labels as rows and predicted labels as columns. Off-diagonal cells are mistakes. |

## 1. One model call picks the handler

**Input.** Save `tickets.py`: 20 tickets, each with the route a person chose for it.

```python
"""tickets.py: 20 labelled support tickets for the cup shop. Reused in later parts."""
TICKETS = [
    ("T01", "refund",   "Two cups in order ORD-1042 were cracked. I want my money back."),
    ("T02", "shipping", "Where is order ORD-1043? The tracking page has not moved."),
    ("T03", "product",  "Are your cups dishwasher safe?"),
    ("T04", "human",    "This is my third complaint. I want to speak to a manager."),
    ("T05", "refund",   "I was charged twice for ORD-1044, please refund one payment."),
    ("T06", "shipping", "Can you change the delivery address for ORD-1045?"),
    ("T07", "product",  "What size is the large cup in ml?"),
    ("T08", "refund",   "I changed my mind about ORD-1046. Can I return it?"),
    ("T09", "shipping", "My order is late. When will it arrive?"),
    ("T10", "product",  "Can I put the cups in the microwave?"),
    ("T11", "refund",   "The order arrived broken. Where do I send it back?"),
    ("T12", "shipping", "ORD-1047 says shipped but nothing arrived."),
    ("T13", "human",    "My lawyer will contact you about the burn from your cup."),
    ("T14", "product",  "Do the blue cups come in a set of 4?"),
    ("T15", "refund",   "Wrong color arrived, I want a refund."),
    ("T16", "shipping", "Do you ship to Da Nang, and how long does delivery take?"),
    ("T17", "product",  "Is the cup material safe for hot tea?"),
    ("T18", "refund",   "The cups are not dishwasher safe like you said. I want my money back."),
    ("T19", "human",    "I want to cancel my business account and close everything."),
    ("T20", "shipping", "Tracking says delivered, but the parcel is not here."),
]
```

`MockLLM` plays the model so you can run this without a key; swapping in a real client changes one function. Its `policy` lives in `router_model.py`. It counts keywords, the way a weak classifier might, and answers in JSON:

```python
"""router_model.py: the fake classifier that MockLLM replays. A real model replaces it."""
import json

KEYWORDS = {
    "shipping": ["where", "arrive", "tracking", "delivery", "late", "ship", "address", "deliver"],
    "refund":   ["refund", "money back", "cracked", "broken", "return", "charged twice"],
    "product":  ["dishwasher", "microwave", "size", "ml", "color", "material", "safe", "set of"],
    "human":    ["manager", "lawyer", "complaint", "speak to"],
}

def classify_policy(messages):
    """Read the ticket at the end of the prompt, answer with JSON like a model would."""
    ticket = messages[-1]["content"].split("Ticket:", 1)[1].lower()
    scores = {r: sum(k in ticket for k in kws) for r, kws in KEYWORDS.items()}
    route = max(scores, key=scores.get)
    total = sum(scores.values()) or 1
    return json.dumps({"route": route, "confidence": round(scores[route] / total, 2)})
```

**Code.** Save `router.py`. `classify()` checks the reply against a schema with Part 2's `validate()`. Anything off-schema goes to `human`.

```python
"""router.py: one model call picks a route, plain code runs that route's handler."""
import json
from schema import validate

ROUTE_SCHEMA = {
    "type": "object",
    "properties": {
        "route": {"type": "string", "enum": ["refund", "shipping", "product", "human"]},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
    },
    "required": ["route", "confidence"],
    "additionalProperties": False,
}

def route_prompt(ticket):
    return ("Classify this support ticket. Reply with JSON only: "
            '{"route": "refund|shipping|product|human", "confidence": 0-1}\n'
            f"Ticket: {ticket}")

def classify(llm, ticket):
    """Return (route, confidence). Bad JSON or a bad label goes to a person."""
    raw = llm.complete([{"role": "user", "content": route_prompt(ticket)}]).text
    try:
        choice = json.loads(raw)
    except json.JSONDecodeError:
        return "human", 0.0
    if validate(choice, ROUTE_SCHEMA):
        return "human", 0.0
    return choice["route"], choice["confidence"]

HANDLERS = {
    "refund":   lambda t: "refund chain (Part 3) started",
    "shipping": lambda t: "tracking status sent",
    "product":  lambda t: "FAQ answer sent",
    "human":    lambda t: "queued for a person",
}

def handle(llm, ticket):
    route, conf = classify(llm, ticket)
    return route, conf, HANDLERS[route](ticket)
```

`step1.py` routes the first four tickets:

```python
from mock_llm import MockLLM
from router import handle
from router_model import classify_policy
from tickets import TICKETS

llm = MockLLM(policy=classify_policy)
for tid, _, text in TICKETS[:4]:
    route, conf, result = handle(llm, text)
    print(f"{tid} -> {route} ({conf}): {result}")
```

**Output:**

```text
  model said: '{"route": "refund", "confidence": 1.0}'
T01 -> refund (1.0): refund chain (Part 3) started
  model said: '{"route": "shipping", "confidence": 1.0}'
T02 -> shipping (1.0): tracking status sent
  model said: '{"route": "product", "confidence": 1.0}'
T03 -> product (1.0): FAQ answer sent
  model said: '{"route": "human", "confidence": 1.0}'
T04 -> human (1.0): queued for a person
```

**Notice:** the model only writes a label. The `HANDLERS` dict decides what runs, so the model can never call a handler you did not list.

```mermaid
flowchart LR
  T["T01: 'cups were cracked,<br/>money back'"] --> C["classify()<br/>1 model call"]
  C -->|"route: refund, 1.0"| R["refund chain"]
  C -.->|"shipping"| S["tracking status"]
  C -.->|"product"| P["FAQ answer"]
  C -.->|"bad JSON or label"| H["human queue"]
```

## 2. Score the router on 20 labelled tickets

Four good answers prove nothing. Score the router on all 20 tickets instead.

**Code.** Save `evaluate.py`. It counts each `(true, predicted)` pair:

```python
"""evaluate.py: score a router on labelled tickets and print a confusion matrix."""
from collections import Counter

ROUTES = ["refund", "shipping", "product", "human"]

def confusion(pairs):
    """pairs: list of (true_route, predicted_route). Rows are true, columns predicted."""
    counts = Counter(pairs)
    print("true \\ pred " + "".join(f"{r:>9}" for r in ROUTES))
    for t in ROUTES:
        print(f"{t:12}" + "".join(f"{counts[(t, p)]:>9}" for p in ROUTES))
    right = sum(counts[(r, r)] for r in ROUTES)
    print(f"accuracy {right}/{len(pairs)}")
```

**Input** (`step2.py`): every ticket, with the mistakes printed first.

```python
from mock_llm import MockLLM
from router import classify
from router_model import classify_policy
from tickets import TICKETS
from evaluate import confusion

llm = MockLLM(policy=classify_policy, verbose=False)
pairs = []
for tid, label, text in TICKETS:
    route, conf = classify(llm, text)
    pairs.append((label, route))
    if route != label:
        print(f"{tid} true={label} pred={route} conf={conf}: {text}")
confusion(pairs)
```

**Output:**

```text
T11 true=refund pred=shipping conf=0.67: The order arrived broken. Where do I send it back?
T15 true=refund pred=shipping conf=0.33: Wrong color arrived, I want a refund.
T18 true=refund pred=product conf=0.67: The cups are not dishwasher safe like you said. I want my money back.
T19 true=human pred=shipping conf=0.0: I want to cancel my business account and close everything.
true \ pred    refund shipping  product    human
refund              3        2        1        0
shipping            0        6        0        0
product             0        0        5        0
human               0        1        0        2
accuracy 16/20
```

**Notice:** the `refund` row holds 3 of the 4 mistakes. Accuracy says 80%. The matrix says refunds that mention shipping words get a tracking reply, which tells you which examples to add to the prompt.

## 3. Send unsure tickets to a person

**Code.** Append `pick_route()` to `router.py`. Below `min_conf`, the ticket goes to the fallback.

```python
def pick_route(llm, ticket, min_conf=0.5):
    """Like classify(), but an unsure model hands the ticket to a person."""
    route, conf = classify(llm, ticket)
    return ("human", conf) if conf < min_conf else (route, conf)
```

**Input** (`step3.py`): the same 20 tickets through both routers.

```python
from mock_llm import MockLLM
from router import classify, pick_route
from router_model import classify_policy
from tickets import TICKETS
from evaluate import confusion

def score(router, name):
    llm = MockLLM(policy=classify_policy, verbose=False)
    pairs = [(label, router(llm, text)[0]) for _, label, text in TICKETS]
    wrong = sum(p != t and p != "human" for t, p in pairs)
    print(f"== {name}: wrong handler {wrong}, to a person {sum(p == 'human' for _, p in pairs)}")
    confusion(pairs)

score(classify, "no threshold")
score(pick_route, "min_conf=0.5")
```

**Output:**

```text
== no threshold: wrong handler 4, to a person 2
true \ pred    refund shipping  product    human
refund              3        2        1        0
shipping            0        6        0        0
product             0        0        5        0
human               0        1        0        2
accuracy 16/20
== min_conf=0.5: wrong handler 2, to a person 4
true \ pred    refund shipping  product    human
refund              3        1        1        1
shipping            0        6        0        0
product             0        0        5        0
human               0        0        0        3
accuracy 17/20
```

```mermaid
flowchart LR
  C["classify()"] --> Q{"conf >= 0.5?"}
  Q -->|"T11 shipping 0.67<br/>T18 product 0.67"| W["wrong handler: 2 left"]
  Q -->|"T15 shipping 0.33<br/>T19 shipping 0.0"| H["human queue"]
  H -->|"T19 was human anyway"| OK["accuracy 16 to 17"]
```

**Notice:** the threshold stopped the two unsure mistakes. T11 and T18 were wrong with 0.67 confidence, so they still got through. A threshold only catches mistakes the model is unsure about. Confident mistakes show up only in the matrix.

## Common mistake: a default branch that guesses

The model replies with a label you never offered, `"returns"`. `mistake.py`:

```python
import json
from mock_llm import MockLLM
from router import HANDLERS, classify, route_prompt

ticket = "Two cups in order ORD-1042 were cracked. I want my money back."
invented = '{"route": "returns", "confidence": 0.9}'    # a label you never offered

def handle_wrong(llm, ticket):                 # BUG: trusts the label, has a default
    choice = json.loads(llm.complete([{"role": "user", "content": route_prompt(ticket)}]).text)
    return HANDLERS.get(choice["route"], HANDLERS["product"])(ticket)

print("wrong:", handle_wrong(MockLLM(script=[invented]), ticket))
route, conf = classify(MockLLM(script=[invented]), ticket)
print("right:", route, "->", HANDLERS[route](ticket))
```

**Output:**

```text
  model said: '{"route": "returns", "confidence": 0.9}'
wrong: FAQ answer sent
  model said: '{"route": "returns", "confidence": 0.9}'
right: human -> queued for a person
```

**Fix:** check the label against the `enum` in `ROUTE_SCHEMA`, and send anything else to the fallback. A default that points at a real handler hides the error and still sends the customer a reply.

## Recap

- A router is one model call that returns a label from a fixed list. Plain code maps the label to a handler.
- Score it on labelled tickets with a confusion matrix. The rows tell you which kind of request gets lost and where it goes.
- Bad labels and low confidence go to a fallback. Confident mistakes need better prompts or examples.

**Try it:** run `step3.py` with `pick_route(..., min_conf=0.7)`. Predict `wrong handler` and `to a person` first, then run it.

## Check yourself

1. Why does the model return a label instead of calling the handler as a tool?
2. Accuracy went from 16/20 to 17/20. Why is `wrong handler` the better number to watch here?
3. Why not set `min_conf=0.99` and be safe?

<details><summary>See answers</summary>

1. The label is checked against a fixed list before anything runs. The routing code stays simple to test, and the model cannot pick a handler you did not offer.
2. A ticket in the human queue costs a person a few minutes. A refund that gets a tracking reply costs a customer. The two errors are not equal, and accuracy counts them the same.
3. A model's own confidence is a rough signal, and many correct answers come back below 0.99. The human queue would fill with tickets the router had placed correctly. Pick the threshold from the matrix.

</details>

**Read more:** routing is the second workflow in Anthropic's [guide to building agents](https://www.anthropic.com/engineering/building-effective-agents). Handing a whole conversation from one agent to another, instead of routing one request, is Part 9. Sending one request to several workers at once is Part 5.

*Next up — Part 5: Parallel Fan-Out and Voting.*
