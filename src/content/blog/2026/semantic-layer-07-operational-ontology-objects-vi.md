---
title: 'Ontology vận hành: object, link, action'
description: 'Mô tả shop thành các object Order và Customer nối với nhau bằng link, rồi chỉ cho sửa dữ liệu qua action như refund_order: mỗi action có precondition, một edit và một dòng audit. Chạy bốn action, hai cái bị chặn, doanh thu tháng 3 của Phần 1–4 đi từ 135.0 xuống 65.0 và mọi thay đổi đều có trong lịch sử sửa.'
date: 2026-12-25
category: Data
tags: [semantic-layer, ontology, audit-log, sqlite]
lang: vi
translationKey: semantic-layer-07-operational-ontology-objects
series: semantic-layer
part: 7
draft: true
---

Phần 1–6 giúp việc đọc dữ liệu shop luôn ra đúng số. Phần này lo chiều ngược lại: việc ghi. Nhân viên support hoàn tiền một đơn, metric doanh thu phải giảm đúng số đó, và phải biết ai đã làm. Bạn sẽ mô tả shop thành object và link, rồi chỉ cho sửa qua action. Cần sẵn các file của Phần 1–4.

## Bạn sẽ dựng được gì

Hai nhân viên support chạy bốn action. Hai cái qua được precondition, hai cái bị chặn, và lần thử nào cũng nằm trong lịch sử sửa:

```text
$ python3 history.py
#1 2026-12-26 13:11:50 sam  refund_order(amount=10.0)  Order 2  applied  refunded 0 -> 10.0
#2 2026-12-26 13:11:50 sam  refund_order(amount=5.0)   Order 3  BLOCKED  failed: order is paid
#3 2026-12-26 13:11:50 kim  refund_order(amount=40.0)  Order 1  BLOCKED  failed: refunds <= item value
#4 2026-12-26 13:11:50 kim  cancel_order()             Order 4  applied  status paid -> cancelled
```

Metric `revenue` của Phần 2 đọc chính các bảng này, nên doanh thu tháng 3 tụt từ 135.0 xuống 65.0 mà không phải sửa query nào.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Object type** | Một khái niệm nghiệp vụ có key và property, ví dụ Order, dựng trên một hoặc vài bảng. |
| **Link** | Quan hệ có tên giữa hai object type, ví dụ Customer → orders. |
| **Action** | Cách duy nhất được phép để sửa object: có tên, tham số, precondition và đúng một edit. |
| **Precondition** | Điều kiện kiểm trên object hiện tại trước khi edit. Trượt một điều kiện là không ghi gì cả. |
| **Lịch sử sửa (edit history)** | Log chỉ ghi thêm, lưu mọi lần gọi action: ai, lúc nào, trên object nào, đổi gì. |

## 1. Mô tả Order và Customer thành object

**Input.** Shop của Phần 1: bốn đơn hàng, năm dòng item, một khoản hoàn 15.0 cho đơn 1. Shop không có bảng customers, chỉ có cột `customer` trong `orders`.

**Code.** Lưu thành `ontology.py`. Mỗi object type gồm một key và một câu SQL làm nguồn. `Order` có thêm hai property tính sẵn là `items` và `refunded`, để các rule đọc thẳng mà không phải tự viết join:

```python
import sqlite3

OBJECTS = {
    "Customer": {"key": "name",
                 "source": "SELECT DISTINCT customer AS name FROM orders"},
    "Order":    {"key": "id",
                 "source": """SELECT o.id, o.customer, o.status, o.ordered_at,
                    (SELECT SUM(qty * unit_price) FROM order_items i
                      WHERE i.order_id = o.id) AS items,
                    (SELECT COALESCE(SUM(amount), 0) FROM refunds r
                      WHERE r.order_id = o.id) AS refunded
                    FROM orders o"""},
    "Refund":   {"key": "id",
                 "source": "SELECT rowid AS id, order_id, amount, refunded_at FROM refunds"},
}

# link name -> (target type, property here, property there)
LINKS = {
    "Customer": {"orders":   ("Order",    "name", "customer")},
    "Order":    {"customer": ("Customer", "customer", "name"),
                 "refunds":  ("Refund",   "id", "order_id")},
}

def open_db(path="shop.db"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    return db

def find(db, kind, prop, value):
    sql = f"SELECT * FROM ({OBJECTS[kind]['source']}) WHERE {prop} = ?"
    return [dict(r) for r in db.execute(sql, [value])]

def get(db, kind, key):
    found = find(db, kind, OBJECTS[kind]["key"], key)
    return found[0] if found else None

def follow(db, kind, obj, link):
    target, here, there = LINKS[kind][link]
    return find(db, target, there, obj[here])
```

`reset.py` dựng lại các bảng của Phần 1 và thêm bảng `edits` rỗng. `browse.py` đi qua hai link:

```python
# reset.py
from shop import build

db = build()
db.executescript("""
DROP TABLE IF EXISTS edits;
CREATE TABLE edits (seq INTEGER PRIMARY KEY, at TEXT, actor TEXT, action TEXT,
                    target TEXT, result TEXT, detail TEXT);
""")
print("shop.db rebuilt, edit history empty")
```

```python
# browse.py
from ontology import open_db, get, follow

db = open_db()
ben = get(db, "Customer", "ben")
print("Customer", ben)
for o in follow(db, "Customer", ben, "orders"):
    print("  orders ->", o)
order = get(db, "Order", 1)
print("Order 1 customer ->", follow(db, "Order", order, "customer"))
print("Order 1 refunds  ->", follow(db, "Order", order, "refunds"))
```

**Output** của `python3 reset.py && python3 browse.py`:

```text
shop.db rebuilt, edit history empty
Customer {'name': 'ben'}
  orders -> {'id': 2, 'customer': 'ben', 'status': 'paid', 'ordered_at': '2026-03-05', 'items': 40.0, 'refunded': 0}
Order 1 customer -> [{'name': 'ana'}]
Order 1 refunds  -> [{'id': 1, 'order_id': 1, 'amount': 15.0, 'refunded_at': '2026-03-20'}]
```

**Để ý:** `Customer` không có bảng riêng. Object type cho nó một key và các link, còn bảng thì giữ nguyên.

```mermaid
flowchart LR
  C1["Customer ben"] -- "orders" --> O2["Order 2 · paid<br/>items 40.0 · đã hoàn 0"]
  C2["Customer ana"] -- "orders" --> O1["Order 1 · paid<br/>items 50.0 · đã hoàn 15.0"]
  O1 -- "refunds" --> R1["Refund 1 · 15.0<br/>2026-03-20"]
  O1 -- "customer" --> C2
```

## 2. Định nghĩa refund_order thành action

**Input.** Sam bên support muốn hoàn 10.0 cho đơn 2 của ben.

**Code.** Lưu thành `actions.py`. Mỗi action ghi rõ object type, liệt kê precondition theo cặp (tên rule, hàm kiểm), và trả về một câu SQL edit. Hàm `run` kiểm điều kiện, sửa dữ liệu rồi ghi dòng audit trong cùng một transaction:

```python
from ontology import get

ACTIONS = {
    "refund_order": {
        "object": "Order",
        "preconditions": [
            ("order is paid",         lambda o, p: o["status"] == "paid"),
            ("amount is positive",    lambda o, p: p["amount"] > 0),
            ("refunds <= item value", lambda o, p: o["refunded"] + p["amount"] <= o["items"]),
        ],
        "edit": lambda o, p, at: ("INSERT INTO refunds VALUES (?, ?, ?)",
                                  [o["id"], p["amount"], at[:10]]),
    },
    "cancel_order": {
        "object": "Order",
        "preconditions": [
            ("order is paid",  lambda o, p: o["status"] == "paid"),
            ("no refunds yet", lambda o, p: o["refunded"] == 0),
        ],
        "edit": lambda o, p, at: ("UPDATE orders SET status = 'cancelled' WHERE id = ?",
                                  [o["id"]]),
    },
}

def run(db, actor, name, key, at, **params):
    a = ACTIONS[name]
    before = get(db, a["object"], key)
    failed = [rule for rule, ok in a["preconditions"] if not ok(before, params)]
    if failed:
        result, detail = "BLOCKED", "failed: " + ", ".join(failed)
    else:
        db.execute(*a["edit"](before, params, at))
        after = get(db, a["object"], key)
        result = "applied"
        detail = ", ".join(f"{k} {before[k]} -> {after[k]}"
                           for k in before if before[k] != after[k])
    call = name + "(" + ", ".join(f"{k}={v}" for k, v in params.items()) + ")"
    db.execute("INSERT INTO edits (at, actor, action, target, result, detail)"
               " VALUES (?, ?, ?, ?, ?, ?)",
               [at, actor, call, f"{a['object']} {key}", result, detail])
    db.commit()                      # the edit and its audit row land together
    return result, detail
```

Script dòng lệnh `act.py`:

```python
import sys
from datetime import datetime
from actions import run
from ontology import open_db

actor, name, key, *args = sys.argv[1:]
params = {k: float(v) for k, v in (a.split("=") for a in args)}
at = datetime.now().isoformat(sep=" ", timespec="seconds")
result, detail = run(open_db(), actor, name, int(key), at, **params)
print(f"{name} Order {key}: {result}  {detail}")
```

**Output** của `python3 act.py sam refund_order 2 amount=10`:

```text
refund_order Order 2: applied  refunded 0 -> 10.0
```

**Để ý:** phần detail là diff của object Order chứ không phải diff của bảng. Edit thêm một dòng vào refunds, còn object hiện ra thành `refunded 0 -> 10.0`.

## 3. Chặn action sai và in lịch sử sửa

**Input.** Thêm ba lần thử nữa. Sam hoàn tiền cho đơn 3 đã huỷ. Kim hoàn 40.0 cho đơn 1, đơn này có 50.0 tiền hàng và đã hoàn 15.0. Sau đó Kim huỷ đơn 4 của dan.

```bash
python3 act.py sam refund_order 3 amount=5
python3 act.py kim refund_order 1 amount=40
python3 act.py kim cancel_order 4
```

**Output:**

```text
refund_order Order 3: BLOCKED  failed: order is paid
refund_order Order 1: BLOCKED  failed: refunds <= item value
cancel_order Order 4: applied  status paid -> cancelled
```

**Code.** `history.py` in log ra:

```python
from ontology import open_db

for e in open_db().execute("SELECT * FROM edits ORDER BY seq"):
    print(f"#{e['seq']} {e['at']} {e['actor']:4} {e['action']:26} "
          f"{e['target']:8} {e['result']:8} {e['detail']}")
```

**Output** của `python3 history.py`:

```text
#1 2026-12-26 13:11:50 sam  refund_order(amount=10.0)  Order 2  applied  refunded 0 -> 10.0
#2 2026-12-26 13:11:50 sam  refund_order(amount=5.0)   Order 3  BLOCKED  failed: order is paid
#3 2026-12-26 13:11:50 kim  refund_order(amount=40.0)  Order 1  BLOCKED  failed: refunds <= item value
#4 2026-12-26 13:11:50 kim  cancel_order()             Order 4  applied  status paid -> cancelled
```

**Để ý:** log giữ cả lần thử bị chặn, kèm tên rule đã chặn nó. Nếu cho qua, khoản 40.0 của Kim sẽ đẩy đơn 1 lên 55.0 tiền hoàn trên 50.0 tiền hàng.

```mermaid
flowchart LR
  A["refund_order<br/>Order 2, amount 10.0"] --> P{"3 precondition"}
  P -- "qua hết" --> E["edit: INSERT refunds<br/>(2, 10.0)"]
  E --> L["edits #1 applied<br/>refunded 0 -> 10.0"]
  L --> M["doanh thu tháng 3<br/>135.0 -> 125.0"]
  B["refund_order<br/>Order 3, amount 5.0"] --> Q{"đơn đã paid?"}
  Q -- "chưa, đã huỷ" --> L2["edits #2 BLOCKED<br/>không ghi gì"]
```

## 4. Metric của Phần 1–4 đổi theo

**Input.** `metrics.py` biên dịch ba metric bằng `compile_safe` của Phần 3. File compiler và model giữ nguyên:

```python
from compiler import compile_safe
from ontology import open_db

db = open_db()
for metric, by in [("revenue", "month"), ("revenue", "customer"),
                   ("billed", "month"), ("aov", "month")]:
    rows = [(tuple(r)[0], tuple(r)[-1]) for r in db.execute(compile_safe(metric, [by]))]
    print(f"{metric:7} by {by:8} {rows}")
```

**Output** ngay sau `reset.py`, rồi sau bốn action:

```text
revenue by month    [('2026-03', 135.0)]
revenue by customer [('ana', 35.0), ('ben', 40.0), ('chi', 0), ('dan', 60.0)]
billed  by month    [('2026-03', 160.0)]
aov     by month    [('2026-03', 50.0)]
```

```text
revenue by month    [('2026-03', 65.0)]
revenue by customer [('ana', 35.0), ('ben', 30.0), ('chi', 0), ('dan', 0)]
billed  by month    [('2026-03', 100.0)]
aov     by month    [('2026-03', 45.0)]
```

**Để ý:** 135.0 − 10.0 của ben − 60.0 của dan = 65.0. `aov` giảm từ 150.0 / 3 xuống 90.0 / 2, vì filter `paid` trong `item_value` của Phần 2 giờ bỏ qua đơn 4. Mỗi lần metric đổi đều khớp với đúng một dòng applied trong lịch sử.

## Lỗi hay gặp: ghi thẳng vào bảng

Muốn sửa nhanh thì bỏ qua action. Lưu thành `mistake.py`:

```python
from ontology import open_db

db = open_db()
db.execute("INSERT INTO refunds VALUES (3, 5.0, '2026-12-26')")   # straight to the table
db.commit()
```

**Output** của `python3 mistake.py && python3 metrics.py | head -2 && python3 history.py | wc -l`:

```text
revenue by month    [('2026-03', 60.0)]
revenue by customer [('ana', 35.0), ('ben', 30.0), ('chi', -5.0), ('dan', 0)]
4
```

**Sửa:** đơn đã huỷ của chi giờ có doanh thu âm, còn lịch sử vẫn chỉ 4 dòng, không ai biết 5.0 kia từ đâu ra. Chỉ cấp quyền ghi cho bộ chạy action. Dashboard, script và con người chỉ được đọc.

## Tóm tắt

- Object type và link đặt tên nghiệp vụ lên trên các bảng có sẵn, không phải chép dữ liệu đi đâu.
- Action gồm tên, precondition và một edit. Edit và dòng audit commit cùng nhau, log giữ cả lần thử bị chặn.
- Metric đọc chung các bảng đó, nên action nào đã chạy cũng hiện ra trong con số. Ngược lại, con số đổi thì luôn lần về được một dòng lịch sử.

**Thử ngay:** chạy `python3 act.py kim cancel_order 2`. Đoán trước rule nào sẽ chặn, rồi mới chạy.

## Tự kiểm tra

1. Khoản hoàn của Sam ghi ngày 2026-12-26, vậy sao doanh thu tháng 3 lại giảm?
2. Vì sao `cancel_order` đòi điều kiện `no refunds yet`?

<details><summary>Xem đáp án</summary>

1. Phần 2 nhóm `revenue` theo tháng của đơn hàng, còn refunds join qua `orders`. Muốn tính theo ngày hoàn tiền thì cần một định nghĩa khác, với một tên metric khác.
2. Huỷ đơn 1 thì filter `paid` đưa `item_value` của nó về 0, trong khi khoản hoàn 15.0 vẫn còn. Doanh thu của ana thành −15.0, cùng kiểu lỗi với −5.0 của chi ở trên.

</details>

**Đọc thêm:** phân quyền theo từng người, undo bằng action bù trừ và action gọi sang hệ thống ngoài chưa bàn ở bài này. Phần 8 coi catalog là một đồ thị để tìm mọi thứ bị vỡ khi một cột thay đổi.

*Bài tiếp theo — Phần 8: Catalog dạng đồ thị: phân tích ảnh hưởng.*
