---
title: 'Routing: chuyển request đến đúng handler'
description: 'Một lần gọi model gắn nhãn cho mỗi ticket hỗ trợ, code thường chuyển ticket đến handler tương ứng, rồi confusion matrix trên 20 ticket có sẵn đáp án chỉ rõ router sai ở đâu. Python thuần với mock LLM, có output matrix thật.'
date: 2026-12-25
category: AI
tags: [agent-patterns, agents, routing, evaluation]
lang: vi
translationKey: agent-patterns-04-routing-send-request
series: agent-patterns
part: 4
draft: true
---

Hộp thư của shop lẫn lộn đủ loại: xin refund, hỏi giao hàng, hỏi về sản phẩm. Mỗi loại cần một chain riêng. Phần này thêm một router: một lần gọi model chọn nhãn, code thường chạy handler của nhãn đó. Bạn cần `mock_llm.py` của Phần 1 và `schema.py` của Phần 2.

## Bạn sẽ dựng được gì

Một router chấm trên 20 ticket đã biết trước đáp án. Matrix cho thấy từng ticket bị chuyển nhầm handler:

```text
true \ pred    refund shipping  product    human
refund              3        2        1        0
shipping            0        6        0        0
product             0        0        5        0
human               0        1        0        2
accuracy 16/20
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Route** | Một nhãn trong danh sách cố định, ví dụ `refund`, dùng để chọn handler. |
| **Handler** | Đoạn code lo một loại request: có thể là chain, tool hoặc hàng đợi. |
| **Fallback** | Route nhận mọi thứ router không xếp được. Ở đây là `human`. |
| **Confusion matrix** | Bảng có hàng là nhãn đúng, cột là nhãn router đoán. Ô nằm ngoài đường chéo là lỗi. |

## 1. Một lần gọi model chọn handler

**Input.** Lưu `tickets.py`: 20 ticket, mỗi ticket kèm route do người chọn sẵn.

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

`MockLLM` đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm. Phần `policy` nằm trong `router_model.py`. Hàm này đếm từ khoá, giống một bộ phân loại kém, rồi trả lời bằng JSON:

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

**Code.** Lưu `router.py`. Hàm `classify()` kiểm câu trả lời theo schema bằng `validate()` của Phần 2. Sai schema thì chuyển cho `human`.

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

`step1.py` cho bốn ticket đầu tiên đi qua router:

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

**Để ý:** model chỉ viết ra một nhãn. Dict `HANDLERS` mới quyết định đoạn code nào chạy. Vì vậy model không thể gọi handler nào nằm ngoài danh sách.

```mermaid
flowchart LR
  T["T01: 'cốc bị nứt,<br/>muốn hoàn tiền'"] --> C["classify()<br/>1 lần gọi model"]
  C -->|"route: refund, 1.0"| R["refund chain"]
  C -.->|"shipping"| S["gửi trạng thái giao hàng"]
  C -.->|"product"| P["trả lời FAQ"]
  C -.->|"JSON hoặc nhãn sai"| H["hàng đợi cho người"]
```

## 2. Chấm router trên 20 ticket có đáp án

Bốn câu trả lời đúng chưa chứng minh được gì. Hãy chấm router trên đủ 20 ticket.

**Code.** Lưu `evaluate.py`. File này đếm từng cặp `(đúng, đoán)`:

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

**Input** (`step2.py`): chạy hết các ticket, in các ticket sai trước.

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

**Để ý:** hàng `refund` chứa 3 trên 4 lỗi. Nhìn accuracy thì thấy 80%. Nhìn matrix thì thấy ticket refund có chữ liên quan giao hàng bị trả lời bằng thông tin tracking. Đó là chỗ cần thêm ví dụ vào prompt.

## 3. Ticket không chắc thì chuyển cho người

**Code.** Thêm `pick_route()` vào cuối `router.py`. Confidence dưới `min_conf` thì ticket đi vào fallback.

```python
def pick_route(llm, ticket, min_conf=0.5):
    """Like classify(), but an unsure model hands the ticket to a person."""
    route, conf = classify(llm, ticket)
    return ("human", conf) if conf < min_conf else (route, conf)
```

**Input** (`step3.py`): cùng 20 ticket, chạy qua cả hai router.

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
  Q -->|"T11 shipping 0.67<br/>T18 product 0.67"| W["sai handler: còn 2"]
  Q -->|"T15 shipping 0.33<br/>T19 shipping 0.0"| H["hàng đợi cho người"]
  H -->|"T19 vốn là human"| OK["accuracy 16 lên 17"]
```

**Để ý:** ngưỡng chặn được hai lỗi mà model không chắc. T11 và T18 sai với confidence 0.67 nên vẫn lọt qua. Ngưỡng chỉ bắt được lỗi khi model còn phân vân. Lỗi mà model tự tin thì chỉ matrix mới cho bạn thấy.

## Lỗi hay gặp: nhánh mặc định đoán bừa

Model trả về một nhãn không có trong danh sách: `"returns"`. `mistake.py`:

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

**Cách sửa:** kiểm nhãn theo `enum` trong `ROUTE_SCHEMA`, nhãn lạ thì đẩy vào fallback. Nhánh mặc định trỏ vào một handler thật sẽ giấu lỗi đi. Khách vẫn nhận được câu trả lời, chỉ là câu trả lời sai.

## Tóm tắt

- Router là một lần gọi model trả về một nhãn trong danh sách cố định. Code thường ánh xạ nhãn sang handler.
- Chấm router trên các ticket có đáp án bằng confusion matrix. Từng hàng cho biết loại request nào bị lạc và lạc về đâu.
- Nhãn sai và confidence thấp đi vào fallback. Lỗi mà model tự tin thì phải sửa bằng prompt hoặc ví dụ tốt hơn.

**Thử ngay:** chạy `step3.py` với `pick_route(..., min_conf=0.7)`. Đoán trước `wrong handler` và `to a person` ra bao nhiêu, rồi mới chạy.

## Tự kiểm tra

1. Vì sao model chỉ trả về nhãn mà không gọi thẳng handler như một tool?
2. Accuracy tăng từ 16/20 lên 17/20. Vì sao ở đây nên theo dõi `wrong handler` hơn?
3. Sao không đặt luôn `min_conf=0.99` cho an toàn?

<details><summary>Xem đáp án</summary>

1. Code kiểm nhãn theo danh sách cố định trước khi chạy bất cứ thứ gì. Code routing dễ test, và model không chọn được handler nào ngoài danh sách.
2. Ticket nằm trong hàng đợi chỉ tốn của nhân viên vài phút. Còn ticket refund mà nhận về thông tin tracking thì làm phật lòng khách. Hai loại lỗi này nặng nhẹ khác nhau, nhưng accuracy tính chúng như nhau.
3. Confidence do model tự báo chỉ là tín hiệu thô. Nhiều câu trả lời đúng vẫn ra dưới 0.99. Hàng đợi sẽ đầy những ticket mà router đã xếp đúng. Hãy chọn ngưỡng dựa trên matrix.

</details>

**Đọc thêm:** routing là workflow thứ hai trong [bài hướng dẫn dựng agent](https://www.anthropic.com/engineering/building-effective-agents) của Anthropic. Chuyển cả cuộc hội thoại từ agent này sang agent khác là nội dung của Phần 9. Gửi một request cho nhiều worker cùng lúc là Phần 5.

*Bài tiếp theo — Phần 5: Fan-out song song và bỏ phiếu.*
