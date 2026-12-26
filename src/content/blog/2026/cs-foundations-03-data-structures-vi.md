---
title: 'Hash index: biến phép join mất một giây thành hai mili giây'
description: 'Ghép mỗi đơn hàng với khách hàng của nó mà không cần vòng lặp lồng nhau. Dựng hash index một lần, tra cứu cho từng dòng, và xem 32 triệu phép so sánh rút còn 16.000. Python thuần, có output thật ở từng bước.'
date: 2026-07-28
category: Developer
tags: [cs-foundations, dsa, algorithms]
lang: vi
translationKey: cs-foundations-03
series: cs-foundations
part: 3
runnable: true
---

![Năm cấu trúc dữ liệu trên bảng trắng, hash map được khoanh đỏ](images/s01-p03-concept1.png)

Cùng một bộ dữ liệu, report ghép đơn hàng với khách hàng có thể chạy mất vài giây hoặc vài mili giây. Khác biệt nằm ở một cấu trúc dữ liệu: hash map. Bài này dựng phiên bản nhanh đó. Yêu cầu: biết Python cơ bản (list, dict, vòng `for`).

## Bạn sẽ dựng được gì

Cuối bài bạn sẽ chạy bảng so sánh dưới đây. Mỗi lần dữ liệu tăng gấp đôi, nested loop chậm đi khoảng 4 lần. Hash index chỉ chậm đi 2 lần.

```text
  rows | nested checks      ms | hash steps    ms
  2000 |     2,024,847      70 |      4,000   0.4
  4000 |     8,048,878     278 |      8,000   0.9
  8000 |    32,205,933    1122 |     16,000   2.2
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Hash map** | Key → hash function → slot. Tra theo key tốn gần như nhau dù có 10 dòng hay 10 triệu dòng. Trong Python là `dict` và `set`. |
| **Nested loop join** | Với mỗi đơn hàng, duyệt danh sách khách hàng tới khi gặp đúng id. |
| **Hash index** | Một dict dựng một lần từ một danh sách, key là cột dùng để join. |
| **Probe** | Một lần tra trong index, ví dụ `by_id[103]`. |
| **O(n·m) và O(n+m)** | Khối lượng việc tăng theo *số dòng × số dòng*, so với *số dòng + số dòng*. |

## 1. Cách chậm: vòng lặp trong vòng lặp

**Input.** Bốn khách hàng và bốn đơn hàng. Đơn 1 và đơn 4 cùng thuộc khách 103.

| customers.id | name | | orders.id | customer_id | amount |
|---|---|---|---|---|---|
| 101 | An | | 1 | 103 | 25.0 |
| 102 | Binh | | 2 | 101 | 10.0 |
| 103 | Chi | | 3 | 104 | 40.0 |
| 104 | Dung | | 4 | 103 | 15.0 |

**Code.** Lưu thành file `join.py`. Biến `checks` đếm mỗi lần so sánh id.

```python
customers = [
    {"id": 101, "name": "An"},
    {"id": 102, "name": "Binh"},
    {"id": 103, "name": "Chi"},
    {"id": 104, "name": "Dung"},
]
orders = [
    {"id": 1, "customer_id": 103, "amount": 25.0},
    {"id": 2, "customer_id": 101, "amount": 10.0},
    {"id": 3, "customer_id": 104, "amount": 40.0},
    {"id": 4, "customer_id": 103, "amount": 15.0},
]

def join_nested(orders, customers):
    out, checks = [], 0
    for o in orders:
        for c in customers:          # scan customers for every order
            checks += 1
            if c["id"] == o["customer_id"]:
                out.append((o["id"], c["name"]))
                break
    return out, checks

rows, checks = join_nested(orders, customers)
print(rows)
print("checks:", checks)
```

**Output:**

```text
[(1, 'Chi'), (2, 'An'), (3, 'Dung'), (4, 'Chi')]
checks: 11
```

**Để ý:** 4 đơn hàng mà tốn 11 lần so sánh. Đơn 1 phải đi qua 101 và 102 mới tới 103. Đơn 4 lại đi đúng con đường đó thêm lần nữa.

## 2. Cách nhanh: dựng index một lần rồi tra

Ý tưởng: bỏ công duyệt danh sách khách hàng một lượt. Đổi lại, mỗi đơn hàng chỉ cần tra một lần.

```mermaid
flowchart LR
  subgraph Nested["Nested loop: đơn 1 cần khách 103"]
    O1["đơn 1"] -- "101? sai" --> A1[101]
    O1 -- "102? sai" --> A2[102]
    O1 -- "103? đúng" --> A3["103 Chi"]
  end
  subgraph Hash["Hash index: đơn 1 cần khách 103"]
    O2["đơn 1"] -- "by_id[103]" --> H["slot → 103 Chi"]
  end
```

**Code.** Thêm vào cuối `join.py`:

```python

def join_hash(orders, customers):
    by_id = {c["id"]: c for c in customers}   # build the index: one pass
    out = [(o["id"], by_id[o["customer_id"]]["name"]) for o in orders]   # probe
    return out, len(customers) + len(orders)

rows, steps = join_hash(orders, customers)
print(rows)
print("steps:", steps)
```

**Output** (chỉ phần mới):

```text
[(1, 'Chi'), (2, 'An'), (3, 'Dung'), (4, 'Chi')]
steps: 8
```

**Để ý:** kết quả giống hệt bước 1. Với 4 dòng thì 8 bước so với 11 lần so sánh chưa thấy lợi bao nhiêu. Khoảng cách chỉ lộ ra khi dữ liệu lớn lên.

## 3. Tăng dữ liệu: nhân đôi số dòng và so hai đường cong

**Input.** Dữ liệu giả gồm `n` khách hàng và `n` đơn hàng, mỗi đơn trỏ tới một khách ngẫu nhiên. Seed cố định nên bạn sẽ ra đúng các con số đếm bên dưới.

**Code.** Thêm:

```python

import random, time

def fake(n):
    random.seed(42)
    cs = [{"id": i, "name": f"c{i}"} for i in range(n)]
    os_ = [{"id": i, "customer_id": random.randrange(n), "amount": 1.0} for i in range(n)]
    return os_, cs

def timed(fn, *args):
    t = time.perf_counter()
    rows, work = fn(*args)
    return rows, work, (time.perf_counter() - t) * 1000

print(f"{'rows':>6} | {'nested checks':>13} {'ms':>7} | {'hash steps':>10} {'ms':>5}")
for n in (2_000, 4_000, 8_000):
    o, c = fake(n)
    r1, w1, t1 = timed(join_nested, o, c)
    r2, w2, t2 = timed(join_hash, o, c)
    assert r1 == r2
    print(f"{n:>6} | {w1:>13,} {t1:>7.0f} | {w2:>10,} {t2:>5.1f}")
```

**Output** (chỉ phần mới):

```text
  rows | nested checks      ms | hash steps    ms
  2000 |     2,024,847      70 |      4,000   0.4
  4000 |     8,048,878     278 |      8,000   0.9
  8000 |    32,205,933    1122 |     16,000   2.2
```

**Để ý:** ở 8.000 dòng, nested loop so sánh 32 triệu lần, còn hash index chỉ tốn 16.000 bước. Lệnh `assert` không báo lỗi, tức là hai cách trả về cùng kết quả. Số mili giây trên máy bạn sẽ khác, nhưng số đếm thì trùng khớp.

## Lỗi hay gặp: dựng index bên trong vòng lặp

Dict chỉ nhanh khi được dựng một lần. Đặt lệnh dựng vào trong vòng lặp thì đơn nào cũng phải trả giá một lượt duyệt toàn bộ khách hàng.

```python

def join_hash_wrong(orders, customers):
    out = []
    for o in orders:
        by_id = {c["id"]: c for c in customers}   # BUG: rebuilt for every order
        out.append((o["id"], by_id[o["customer_id"]]["name"]))
    return out, len(orders) * (len(customers) + 1)

o, c = fake(8_000)
for fn in (join_nested, join_hash_wrong, join_hash):
    _, work, ms = timed(fn, o, c)
    print(f"{fn.__name__:<16} work={work:>11,}  {ms:>6.0f} ms")
```

**Output:**

```text
join_nested      work= 32,205,933    1137 ms
join_hash_wrong  work= 64,008,000    1650 ms
join_hash        work=     16,000       2 ms
```

**Cách sửa:** đưa dòng `by_id = ...` lên trên vòng lặp. Bản lỗi còn chậm hơn cả nested loop, vì lần dựng lại nào cũng đi qua hết danh sách khách hàng.

## Tóm tắt

- Gặp "với mỗi X, tìm Y của nó" bằng vòng lặp lồng nhau là O(n·m). Đó là tín hiệu để dùng hash map.
- Dựng một dict theo cột join một lần, rồi tra cho từng dòng: O(n+m).
- Index chỉ nhanh khi được dựng bên ngoài vòng lặp.

**Thử ngay:** trước khi chạy, hãy đoán cột `nested checks` nếu mọi đơn đều trỏ tới khách `0`. Đổi `random.randrange(n)` thành `0` rồi chạy để kiểm tra.

## Tự kiểm tra

1. Phép join mất 1 giây ở 8.000 dòng. Với 16.000 dòng, nested loop mất khoảng bao lâu? Còn hash index?
2. Bạn chỉ cần biết id đơn hàng nào bị trùng, không cần biết khách nào. Bạn dùng cấu trúc gì?

<details><summary>Xem đáp án</summary>

1. Nested loop mất khoảng 4 giây: mỗi bên gấp đôi số dòng thì số lần so sánh gấp bốn. Hash index mất khoảng 4–5 ms, vì khối lượng việc chỉ gấp đôi.
2. Một `set`, tức hash map chỉ có key mà không có value. `if o["id"] in seen` là một lần probe, còn `seen.add(o["id"])` lưu id lại.

</details>

**Đọc thêm:** ba ý trong bản cũ của bài này sẽ có bài riêng ở phần sau. Database index (B-tree) và truy vấn theo khoảng. Vòng phụ thuộc và topological sort. Queue để tách bên sinh dữ liệu khỏi bên xử lý.

*Tiếp theo — Phần 4: Big-O bằng cách đếm: nhân đôi input, đọc tỷ lệ.*
