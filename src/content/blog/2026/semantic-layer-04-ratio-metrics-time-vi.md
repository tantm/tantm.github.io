---
title: 'Metric tỷ lệ và time grain'
description: 'Thêm một metric tỷ lệ (giá trị trung bình mỗi đơn) và ba time grain ngày, tuần, tháng vào compiler của Phần 3. Lấy trung bình các tỷ lệ theo ngày ra 55.00 cho tháng 4; chia tổng cho tổng ở grain tháng mới ra đúng 37.50.'
date: 2026-12-25
category: Data
tags: [semantic-layer, metrics, sql, sqlite]
lang: vi
translationKey: semantic-layer-04-ratio-metrics-time
series: semantic-layer
part: 4
draft: true
---

Phần 3 khép lại bằng một lời cảnh báo: cộng các tổng thì vẫn đúng, còn lấy trung bình của các trung bình thì sai. Phần này thêm metric tỷ lệ AOV (giá trị trung bình mỗi đơn), hỏi theo ngày, tuần hoặc tháng. Bạn sẽ thấy dashboard theo ngày ra số sai, rồi dạy compiler chia ở đúng grain. Cần sẵn các file của Phần 1–3.

## Bạn sẽ dựng được gì

Cùng một metric, hai cách tính giá trị theo tuần hoặc tháng. Cột trái: trung bình các giá trị theo ngày. Cột phải: tổng tiền hàng chia tổng số đơn đã trả. Đây là output của `python3 naive.py`:

```text
grain  period    avg of daily  sum / sum
week   2026-W09         45.00      45.00
week   2026-W10             -          -
week   2026-W13         60.00      60.00
week   2026-W14         55.00      37.50
month  2026-03          50.00      50.00
month  2026-04          55.00      37.50
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Ratio metric** | Metric định nghĩa bằng tử số / mẫu số, ví dụ tiền hàng trên mỗi đơn đã trả. |
| **Time grain** | Độ rộng của khung thời gian dùng để group metric: ngày, tuần hoặc tháng. |
| **Additive measure** | Measure mà giá trị của hai khung cộng lại ra đúng giá trị của khung gộp. `SUM` và `COUNT` thì được, trung bình thì không. |
| **Rollup** | Tính lại metric ở grain thô hơn, từ một bảng đã group sẵn ở grain mịn hơn. |

## 1. Thêm bốn đơn tháng 4 và ba time grain

**Input.** Tháng 3 mỗi ngày chỉ có một đơn, nên lỗi không lộ ra. Bốn đơn tháng 4 sẽ làm lộ nó: ba đơn nhỏ trong cùng một ngày, hai ngày sau có một đơn lớn.

| id | customer | ordered_at | items | tiền hàng |
|---|---|---|---|---|
| 5 | eve | 2026-04-06 | 1 × mug 10.0 | 10.0 |
| 6 | fay | 2026-04-06 | 1 × mug 10.0 | 10.0 |
| 7 | gus | 2026-04-06 | 1 × rug 40.0 | 40.0 |
| 8 | ana | 2026-04-08 | 3 × lamp 30.0 | 90.0 |

**Code.** Lưu thành `april.py`. File này dựng shop của Phần 1 rồi chèn thêm các dòng mới:

```python
from shop import build

def build_more(path="shop.db"):
    db = build(path)
    db.executescript("""
    INSERT INTO orders VALUES
      (5, 'eve', 'paid', '2026-04-06', 5.0, 15.0),
      (6, 'fay', 'paid', '2026-04-06', 5.0, 15.0),
      (7, 'gus', 'paid', '2026-04-06', 5.0, 45.0),
      (8, 'ana', 'paid', '2026-04-08', 0.0, 90.0);
    INSERT INTO order_items VALUES
      (5, 'mug', 1, 10.0), (6, 'mug', 1, 10.0),
      (7, 'rug', 1, 40.0), (8, 'lamp', 3, 30.0);
    """)
    db.commit()
    return db
```

Thêm vào `model.py`, ngay trên dòng `if __name__`. Mỗi grain có một template biến `o.ordered_at` thành dimension. Metric tỷ lệ không ghi biểu thức, chỉ khai tên hai phần tử số và mẫu số:

```python
# Part 4: three time grains, a count measure, a ratio metric
GRAINS = {"day": "date({})", "week": "strftime('%Y-W%W', {})", "month": "substr({}, 1, 7)"}
for g, f in GRAINS.items():
    MODEL["dimensions"][g] = {"entity": "orders", "expr": f.format("o.ordered_at")}
MODEL["measures"]["paid_orders"] = {"entity": "orders", "agg": "COUNT",
                                    "expr": "o.id", "filter": "o.status = 'paid'"}
MODEL["metrics"]["aov"] = {"type": "ratio", "numerator": "item_value",
                           "denominator": "paid_orders", "owner": "sales", "version": 1}
```

Lưu đoạn kiểm tra thành `grains.py`:

```python
from april import build_more
from model import MODEL

dims = ", ".join(MODEL["dimensions"][g]["expr"] for g in ("day", "week", "month"))
sql = f"SELECT o.id, o.status, {dims} FROM orders o ORDER BY o.id"
for row in build_more().execute(sql):
    print(row)
```

**Output** của `python3 grains.py`:

```text
(1, 'paid', '2026-03-02', '2026-W09', '2026-03')
(2, 'paid', '2026-03-05', '2026-W09', '2026-03')
(3, 'cancelled', '2026-03-09', '2026-W10', '2026-03')
(4, 'paid', '2026-03-30', '2026-W13', '2026-03')
(5, 'paid', '2026-04-06', '2026-W14', '2026-04')
(6, 'paid', '2026-04-06', '2026-W14', '2026-04')
(7, 'paid', '2026-04-06', '2026-W14', '2026-04')
(8, 'paid', '2026-04-08', '2026-W14', '2026-04')
```

**Để ý:** `%W` tính tuần bắt đầu từ thứ Hai, nên đơn 5–8 cùng rơi vào tuần 14. Đơn 1 và 2 cùng tuần 9.

## 2. Biên dịch một tỷ lệ ở grain ngày

**Input.** `aov` theo `day`. Tử số nằm ở `order_items`, mẫu số nằm ở `orders`.

**Code.** Thêm vào cuối `compiler.py`. Tỷ lệ thành một biểu thức metric bình thường, nên `compile_safe` của Phần 3 lo phần join. `1.0 *` ép phép chia số thực, còn `NULLIF` biến mẫu số bằng 0 thành NULL:

```python
# Part 4, step 2: a ratio divides last, after both sums at the requested grain
def ratio_expr(m):
    return f"1.0 * {m['numerator']} / NULLIF({m['denominator']}, 0)"

for m in MODEL["metrics"].values():
    if m.get("type") == "ratio":
        m["expr"] = ratio_expr(m)
```

Runner `ratio.py`:

```python
import sys
from april import build_more
from compiler import compile_safe

metric, by = sys.argv[1], sys.argv[2:]
sql = compile_safe(metric, by)
print(sql)
print("--")
for row in build_more().execute(sql):
    print(row)
```

**Output** của `python3 ratio.py aov day`:

```text
SELECT *, 1.0 * COALESCE(item_value, 0) / NULLIF(COALESCE(paid_orders, 0), 0) AS aov FROM (
SELECT date(o.ordered_at) AS day, SUM(CASE WHEN o.status = 'paid' THEN i.item_value END) AS item_value, COUNT(CASE WHEN o.status = 'paid' THEN o.id END) AS paid_orders
FROM orders o
LEFT JOIN (SELECT i.order_id, SUM(i.qty * i.unit_price) AS item_value FROM order_items i GROUP BY i.order_id) i ON o.id = i.order_id
GROUP BY day
)
--
('2026-03-02', 50.0, 1, 50.0)
('2026-03-05', 40.0, 1, 40.0)
('2026-03-09', None, 0, None)
('2026-03-30', 60.0, 1, 60.0)
('2026-04-06', 60.0, 3, 20.0)
('2026-04-08', 90.0, 1, 90.0)
```

**Để ý:** bước kiểm tra fan-out của Phần 3 vẫn chạy. `order_items` đã pre-aggregate trước, nên đơn 1 chỉ tính đúng một lần. Ngày 9/3 chỉ có một đơn bị huỷ, nên `aov` ra NULL và query không lỗi.

## 3. Đổi grain rồi so sánh

**Input.** Sáu dòng theo ngày ở trên. Nhiều dashboard lưu sẵn bảng này, rồi hiện giá trị theo tuần bằng `AVG(aov)`. Semantic layer thì biên dịch lại `aov` ở grain tuần.

```mermaid
flowchart LR
  subgraph N["trung bình các tỷ lệ ngày: 55.00"]
    N1["06/4 · 60.0 / 3 = 20.0"] --> NA["(20.0 + 90.0) / 2"]
    N2["08/4 · 90.0 / 1 = 90.0"] --> NA
  end
  subgraph S["tổng / tổng: 37.50"]
    S1["06/4 · 60.0, 3 đơn"] --> SA["(60.0 + 90.0) / (3 + 1)"]
    S2["08/4 · 90.0, 1 đơn"] --> SA
  end
```

**Code.** Lưu thành `naive.py`:

```python
from april import build_more
from compiler import compile_safe
from model import GRAINS

db = build_more()
db.execute(f"CREATE TEMP TABLE daily AS {compile_safe('aov', ['day'])}")
show = lambda x: "-" if x is None else f"{x:.2f}"
print(f"{'grain':6} {'period':9} {'avg of daily':>12} {'sum / sum':>10}")
for g in ("week", "month"):
    naive = dict(db.execute(f"SELECT {GRAINS[g].format('day')}, AVG(aov) FROM daily GROUP BY 1"))
    for period, _, _, right in db.execute(compile_safe("aov", [g])):
        print(f"{g:6} {period:9} {show(naive[period]):>12} {show(right):>10}")
```

**Output** của `python3 naive.py`:

```text
grain  period    avg of daily  sum / sum
week   2026-W09         45.00      45.00
week   2026-W10             -          -
week   2026-W13         60.00      60.00
week   2026-W14         55.00      37.50
month  2026-03          50.00      50.00
month  2026-04          55.00      37.50
```

**Để ý:** tháng 3 khớp vì ngày nào của tháng 3 cũng có đúng một đơn đã trả. Sang tháng 4, ngày chỉ có một đơn 90.0 lại nặng ngang ngày có ba đơn. AOV thật là 150.0 / 4 = 37.50.

## 4. Rollup bảng theo ngày mà không lấy trung bình tỷ lệ

**Input.** Bảng lưu sẵn theo ngày đọc rất rẻ, nên đôi khi vẫn cần. Khi đó hãy giữ cả tử số và mẫu số trong bảng, cạnh cột tỷ lệ.

```mermaid
flowchart LR
  O["orders · 8 dòng"] -- "compile_safe aov theo ngày" --> D["daily_aov · 6 dòng<br/>06/4: 60.0, 3, 20.0<br/>08/4: 90.0, 1, 90.0"]
  D -- "cộng từng phần rồi mới chia" --> R["W14: 150.0 / 4 = 37.5"]
  D -. "AVG(aov)" .-> W["W14: 55.0, sai"]
```

**Code.** Thêm vào cuối `compiler.py`. Hàm rollup cộng tử số và mẫu số theo từng khung rồi mới chia. Phần nào không cộng lại được thì từ chối:

```python
# Part 4, step 4: roll a stored daily table up by re-adding its parts
from model import GRAINS
ADDITIVE = {"SUM", "COUNT"}

def compile_rollup(metric, table, grain):
    m = MODEL["metrics"][metric]
    num, den = m["numerator"], m["denominator"]
    for p in (num, den):
        if MODEL["measures"][p]["agg"] not in ADDITIVE:
            raise ValueError(f"{p} uses {MODEL['measures'][p]['agg']}: its parts do not add up")
    return (f"SELECT {GRAINS[grain].format('day')} AS {grain}, "
            f"SUM({num}) AS {num}, SUM({den}) AS {den},\n"
            f"       {ratio_expr({'numerator': f'SUM({num})', 'denominator': f'SUM({den})'})} AS {metric}\n"
            f"FROM {table} GROUP BY {grain}")
```

Runner `rollup.py`:

```python
import sys
from april import build_more
from compiler import compile_safe, compile_rollup

db = build_more()
db.execute(f"CREATE TEMP TABLE daily_aov AS {compile_safe('aov', ['day'])}")
sql = compile_rollup("aov", "daily_aov", sys.argv[1])
print(sql)
print("--")
for row in db.execute(sql):
    print(row)
```

**Output** của `python3 rollup.py month`:

```text
SELECT substr(day, 1, 7) AS month, SUM(item_value) AS item_value, SUM(paid_orders) AS paid_orders,
       1.0 * SUM(item_value) / NULLIF(SUM(paid_orders), 0) AS aov
FROM daily_aov GROUP BY month
--
('2026-03', 150.0, 3, 50.0)
('2026-04', 150.0, 4, 37.5)
```

**Để ý:** cả hai tháng đều có 150.0 tiền hàng, nhưng tháng 4 chia cho bốn đơn. Kết quả rollup khớp cột phải ở bước 3 mà không cần đọc lại bảng `orders`.

## Lỗi hay gặp: chia số nguyên

Tỷ lệ giữa hai phép đếm trông vô hại. Lưu thành `mistake.py`:

```python
from april import build_more

db = build_more()
for label, top in [("plain", ""), ("1.0 *", "1.0 * ")]:
    sql = f"""SELECT {top}COUNT(CASE WHEN status = 'paid' THEN id END)
                  / COUNT(id) FROM orders"""
    print(f"{label:6} paid_rate = {db.execute(sql).fetchone()[0]}")
```

**Output:**

```text
plain  paid_rate = 0
1.0 *  paid_rate = 0.875
```

**Cách sửa:** sqlite chia hai số nguyên ra số nguyên, nên 7 / 8 thành 0. Đặt `1.0 *` sẵn trong compiler như `ratio_expr` đã làm, để người viết metric không phải tự nhớ.

## Tóm tắt

- Metric tỷ lệ lưu thành hai measure và chia ở bước cuối, sau khi đã cộng cả hai ở grain cần hỏi.
- Lấy trung bình các tỷ lệ theo ngày làm ngày một đơn nặng ngang ngày nhiều đơn. Hai cách chỉ ra cùng số khi mọi ngày có cùng mẫu số.
- Bảng lưu sẵn theo ngày vẫn rollup an toàn, miễn là giữ cả tử số lẫn mẫu số và cả hai đều additive.

**Thử ngay:** thêm đơn thứ năm cho tháng 4 trong `april.py`, 20.0 tiền hàng vào ngày 2026-04-08. Đoán trước hai con số tháng 4 trong `naive.py`, rồi mới chạy.

## Tự kiểm tra

1. Vì sao hai cột khớp nhau ở tuần 9 mà lệch ở tuần 14?
2. Một bảng dashboard chỉ lưu `day` và `aov`. Từ bảng đó có lấy lại con số 37.50 của tháng 4 không?
3. `compile_rollup` từ chối measure dùng `AVG`. Vì sao `COUNT(DISTINCT customer)` cũng không cộng lại được?

<details><summary>Xem đáp án</summary>

1. Tuần 9 có hai ngày, mỗi ngày một đơn đã trả, nên tính cách nào hai ngày cũng nặng như nhau. Tuần 14 có một ngày ba đơn và một ngày một đơn.
2. Không. Hai giá trị 20.0 và 90.0 không cho biết đằng sau mỗi giá trị có bao nhiêu đơn. Phải có thêm cột `paid_orders` theo ngày.
3. Một khách mua hàng vào hai ngày khác nhau tính một lần ở mỗi ngày. Cộng số đếm theo ngày lại thì khách đó bị đếm hai lần.

</details>

**Đọc thêm:** distinct count và metric lũy kế từ đầu kỳ (period-to-date) cần quy tắc rollup riêng, bài này chưa bàn. Phần 5 xuất model này ra một định dạng mở, có cả metric tỷ lệ.

*Bài tiếp theo — Phần 5: Xuất ra định dạng trao đổi mở.*
