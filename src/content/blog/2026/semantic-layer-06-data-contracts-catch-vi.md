---
title: 'Data contract bắt thay đổi phá vỡ'
description: 'Viết contract cho file CSV orders mà shop nhận từ team khác, rồi kiểm mỗi file mới bằng khoảng 40 dòng Python stdlib. Một cột đổi tên và một giá trị status mới kéo doanh thu tháng 3 từ 135.0 xuống 95.0 mà không báo lỗi; bước kiểm contract chặn file đó lại và gắn nhãn từng thay đổi là breaking hay safe.'
date: 2026-12-25
category: Data
tags: [semantic-layer, data-contracts, odcs, csv]
lang: vi
translationKey: semantic-layer-06-data-contracts-catch
series: semantic-layer
part: 6
draft: true
---

Phần 1–5 đã giữ cho định nghĩa metric đúng. Phần này giữ phần dữ liệu nằm bên dưới nó. Bảng orders giờ do một team khác gửi sang dưới dạng CSV. Chỉ một bản release trông rất bình thường cũng đủ làm doanh thu tháng 3 đổi số mà không ai hay. Bạn sẽ viết contract cho file đó và kiểm mỗi file mới trước khi nạp. Cần sẵn các file của Phần 1–5.

## Bạn sẽ dựng được gì

Một checker đọc contract và file dữ liệu, cộng một classifier so hai version contract. Chạy trên file mới của upstream, hai script in ra:

```text
$ python3 contract.py orders.contract.json orders_v2.csv
contract shop-orders 1.0.0  file orders_v2.csv
  ERROR column customer: missing from file
  ERROR row 2 status: 'settled' not in ['paid', 'cancelled']
  note  column customer_name: not in contract, ignored
  note  column currency: not in contract, ignored
FAIL 2 errors, 2 notes
$ python3 classify.py orders.contract.json orders.contract.v2.json
BREAKING customer: column removed
BREAKING status: new values ['settled']
safe     currency: column added
safe     customer_name: column added
2 breaking, 2 safe: 1.0.0 -> 1.1.0 needs a major version
```

```mermaid
flowchart LR
  V2["orders_v2.csv<br/>customer → customer_name<br/>ben: status settled"] -- "load.py, không kiểm" --> M["doanh thu tháng 3: 95.0<br/>trước đó 135.0<br/>customer = None"]
  V2 -- "contract.py" --> C["FAIL · 2 lỗi"]
  C -- "bỏ qua bước nạp" --> K["dashboard giữ 135.0"]
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Data contract** | File mà bên gửi và bên dùng dữ liệu cùng thống nhất: có cột nào, kiểu gì, cột nào không được rỗng, giá trị nào được phép. |
| **Breaking change** | Thay đổi khiến file mới có thể trượt contract cũ, nên bên dùng hiện tại có thể tính sai. |
| **Safe change** | Thay đổi mà mọi file mới vẫn qua được contract cũ, ví dụ thêm một cột. |
| **ODCS** | Open Data Contract Standard, định dạng YAML/JSON cho data contract do dự án Bitol duy trì. |

Có gì mới (2026): [ODCS v3.2.0](https://github.com/bitol-io/open-data-contract-standard/releases/tag/v3.2.0) ra ngày 8/9/2026, thêm danh sách giá trị được phép (`enum`) và vai trò measure/dimension cho property. Contract trong bài dùng đúng version này và qua được JSON Schema chính thức của nó.

## 1. Nạp CSV từ upstream, ra 135.0

**Input.** Order service xuất file `orders_v1.csv`, gồm đúng bốn đơn hàng của Phần 1:

```text
id,customer,status,ordered_at,shipping,total
1,ana,paid,2026-03-02,5.0,55.0
2,ben,paid,2026-03-05,5.0,45.0
3,chi,cancelled,2026-03-09,5.0,15.0
4,dan,paid,2026-03-30,0.0,60.0
```

**Code.** Lưu thành `load.py`. Script dựng shop của Phần 1 để lấy items và refunds, rồi thay bảng `orders` bằng các dòng trong CSV:

```python
import csv
from shop import build

COLUMNS = ["id", "customer", "status", "ordered_at", "shipping", "total"]

def load(path, db_path="shop.db"):
    db = build(db_path)                       # items and refunds from Part 1
    db.execute("DELETE FROM orders")
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            db.execute("INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?)",
                       [row.get(c) for c in COLUMNS])   # a missing column becomes NULL
    db.commit()
    return db
```

Runner `report.py` biên dịch `revenue` bằng `compile_safe` của Phần 3:

```python
import sys
from compiler import compile_safe
from load import load

db = load(sys.argv[1])
for by in ("month", "customer"):
    rows = [(r[0], r[-1]) for r in db.execute(compile_safe("revenue", [by]))]
    print(f"revenue by {by:8} {rows}")
```

**Output** của `python3 report.py orders_v1.csv`:

```text
revenue by month    [('2026-03', 135.0)]
revenue by customer [('ana', 35.0), ('ben', 40.0), ('chi', 0), ('dan', 60.0)]
```

**Để ý:** 135.0 đúng là con số đã thống nhất ở Phần 1. Model và compiler giữ nguyên, chỉ nguồn của `orders` là đổi.

## 2. Upstream ra v2, con số tự đổi

**Input.** Team order phát hành `orders_v2.csv`. Họ đổi tên `customer` thành `customer_name`, thêm cột `currency`. Một cổng thanh toán mới thì ghi đơn của ben là `settled`:

```text
id,customer_name,status,ordered_at,shipping,total,currency
1,ana,paid,2026-03-02,5.0,55.0,EUR
2,ben,settled,2026-03-05,5.0,45.0,EUR
3,chi,cancelled,2026-03-09,5.0,15.0,EUR
4,dan,paid,2026-03-30,0.0,60.0,EUR
```

**Code.** Không cần code mới. Job chạy đêm vẫn gọi đúng lệnh cũ: `python3 report.py orders_v2.csv`.

**Output:**

```text
revenue by month    [('2026-03', 95.0)]
revenue by customer [(None, 95.0)]
```

**Để ý:** không lỗi, không cảnh báo. 40.0 của ben biến mất vì `item_value` lọc `status = 'paid'`. Còn customer thành `None` hết vì `row.get` điền NULL cho cột không còn trong file.

## 3. Kiểm file theo contract trước khi nạp

**Input.** Contract `orders.contract.json`, viết theo khung ODCS v3.2.0. Mỗi property có `logicalType`. `required` nghĩa là không được rỗng, còn `enum` liệt kê các giá trị được phép:

```json
{
  "apiVersion": "v3.2.0",
  "kind": "DataContract",
  "id": "shop-orders",
  "name": "orders",
  "version": "1.0.0",
  "status": "active",
  "schema": [{
    "name": "orders",
    "physicalName": "orders.csv",
    "properties": [
      {"name": "id",         "logicalType": "integer", "required": true, "primaryKey": true},
      {"name": "customer",   "logicalType": "string",  "required": true},
      {"name": "status",     "logicalType": "string",  "required": true,
       "enum": [{"value": "paid"}, {"value": "cancelled"}]},
      {"name": "ordered_at", "logicalType": "date",    "required": true},
      {"name": "shipping",   "logicalType": "number",  "required": true},
      {"name": "total",      "logicalType": "number",  "required": true}
    ]
  }]
}
```

**Code.** Lưu thành `contract.py`. Script kiểm bốn thứ: cột, kiểu, giá trị rỗng và giá trị được phép. Cột thừa chỉ được ghi chú:

```python
import csv, json, sys
from datetime import date

PARSE = {"integer": int, "number": float, "string": str, "date": date.fromisoformat}

def properties(path):
    doc = json.load(open(path))
    return doc, {p["name"]: p for p in doc["schema"][0]["properties"]}

def check(contract_path, csv_path):
    doc, props = properties(contract_path)
    errors, notes = [], []
    with open(csv_path, newline="") as f:
        reader = csv.DictReader(f)
        header = reader.fieldnames
        for name in props:
            if name not in header:
                errors.append(f"column {name}: missing from file")
        for name in header:
            if name not in props:
                notes.append(f"column {name}: not in contract, ignored")
        for n, row in enumerate(reader, start=1):
            for name, p in props.items():
                value = row.get(name)
                if value is None:
                    continue                              # already reported above
                if value == "":
                    if p.get("required"):
                        errors.append(f"row {n} {name}: empty, contract says required")
                    continue
                try:
                    PARSE[p["logicalType"]](value)
                except ValueError:
                    errors.append(f"row {n} {name}: {value!r} is not {p['logicalType']}")
                allowed = [e["value"] for e in p.get("enum", [])]
                if allowed and value not in allowed:
                    errors.append(f"row {n} {name}: {value!r} not in {allowed}")
    return doc, errors, notes

if __name__ == "__main__":
    doc, errors, notes = check(sys.argv[1], sys.argv[2])
    print(f"contract {doc['id']} {doc['version']}  file {sys.argv[2]}")
    for e in errors:
        print("  ERROR", e)
    for x in notes:
        print("  note ", x)
    print("FAIL" if errors else "PASS", f"{len(errors)} errors, {len(notes)} notes")
    sys.exit(1 if errors else 0)
```

Đặt bước kiểm ngay trước bước nạp, để file trượt contract không bao giờ tới được `report.py`:

```bash
python3 contract.py orders.contract.json orders_v1.csv && python3 report.py orders_v1.csv
python3 contract.py orders.contract.json orders_v2.csv && python3 report.py orders_v2.csv
```

**Output:**

```text
contract shop-orders 1.0.0  file orders_v1.csv
PASS 0 errors, 0 notes
revenue by month    [('2026-03', 135.0)]
revenue by customer [('ana', 35.0), ('ben', 40.0), ('chi', 0), ('dan', 60.0)]
contract shop-orders 1.0.0  file orders_v2.csv
  ERROR column customer: missing from file
  ERROR row 2 status: 'settled' not in ['paid', 'cancelled']
  note  column customer_name: not in contract, ignored
  note  column currency: not in contract, ignored
FAIL 2 errors, 2 notes
```

**Để ý:** mỗi lỗi ghi rõ cột, dòng và luật bị vi phạm. Bên gửi đọc là biết sửa, khỏi phải hỏi lại. `currency` chỉ là ghi chú, vì pipeline cũ bỏ qua nó và không có gì phía sau bị đổi.

## 4. Gắn nhãn từng thay đổi trước khi phát hành

**Input.** Lẽ ra team order phải công bố contract mới kèm file mới. `make_v2.py` viết ra bản đề xuất của họ:

```python
import json

doc = json.load(open("orders.contract.json"))
props = doc["schema"][0]["properties"]
doc["version"] = "1.1.0"                                  # upstream calls it a minor change
props[1]["name"] = "customer_name"                        # rename
props[2]["enum"].append({"value": "settled"})             # new status from the payment provider
props.append({"name": "currency", "logicalType": "string", "required": False})
json.dump(doc, open("orders.contract.v2.json", "w"), indent=2)
```

Nhãn của mỗi thay đổi chỉ dựa vào một câu hỏi:

```mermaid
flowchart TD
  Q{"Mọi file hợp lệ theo v2<br/>có qua được v1 không?"} -- "có" --> S["safe · tăng minor version<br/>thêm currency<br/>thêm customer_name"]
  Q -- "không" --> B["BREAKING · tăng major version<br/>bỏ customer<br/>status thêm settled"]
```

**Code.** Lưu thành `classify.py`. Script duyệt các property cũ và hỏi câu đó cho từng thay đổi:

```python
import sys
from contract import properties

def changes(old, new):
    for name, p in old.items():
        q = new.get(name)
        if q is None:
            yield "BREAKING", f"{name}: column removed"
            continue
        if p["logicalType"] != q["logicalType"]:
            yield "BREAKING", f"{name}: type {p['logicalType']} -> {q['logicalType']}"
        if p.get("required") and not q.get("required"):
            yield "BREAKING", f"{name}: may now be empty"
        if not p.get("required") and q.get("required"):
            yield "safe    ", f"{name}: now always filled"
        a = {e["value"] for e in p.get("enum", [])}
        b = {e["value"] for e in q.get("enum", [])}
        if a and (not b or b - a):
            yield "BREAKING", f"{name}: new values {sorted(b - a) or 'any'}"
        if b and a - b:
            yield "safe    ", f"{name}: values dropped {sorted(a - b)}"
    for name in sorted(new.keys() - old.keys()):
        yield "safe    ", f"{name}: column added"

old_doc, old = properties(sys.argv[1])
new_doc, new = properties(sys.argv[2])
found = list(changes(old, new))
for kind, text in found:
    print(kind, text)
major = lambda v: int(v.split(".")[0])
breaking = sum(k == "BREAKING" for k, _ in found)
bumped = major(new_doc["version"]) > major(old_doc["version"])
print(f"{breaking} breaking, {len(found) - breaking} safe:",
      f"{old_doc['version']} -> {new_doc['version']}",
      "ok" if bumped or not breaking else "needs a major version")
```

**Output** của `python3 make_v2.py && python3 classify.py orders.contract.json orders.contract.v2.json`, sau đó là `python3 contract.py orders.contract.v2.json orders_v2.csv`:

```text
BREAKING customer: column removed
BREAKING status: new values ['settled']
safe     currency: column added
safe     customer_name: column added
2 breaking, 2 safe: 1.0.0 -> 1.1.0 needs a major version
contract shop-orders 1.1.0  file orders_v2.csv
PASS 0 errors, 0 notes
```

**Để ý:** đổi tên hiện ra thành một lần xoá cột (breaking) cộng một lần thêm cột (safe), vì bên dùng cũ thấy đúng như vậy. File mới qua được contract mới của chính nó, nên nếu chỉ bên gửi tự kiểm thì sẽ không bắt được lỗi này.

## Lỗi hay gặp: chỉ kiểm dòng header

Cách kiểm nhanh là so tên cột rồi dừng. Lưu thành `mistake.py`, chạy trên `orders_v2b.csv`: file v1, chỉ đổi status của ben thành `settled`:

```python
import csv, sys
from contract import properties

_, props = properties(sys.argv[1])
header = next(csv.reader(open(sys.argv[2])))
missing = [n for n in props if n not in header]
print("header check:", "OK" if not missing else f"missing {missing}")
```

**Output** của `python3 mistake.py orders.contract.json orders_v2b.csv && python3 report.py orders_v2b.csv`:

```text
header check: OK
revenue by month    [('2026-03', 95.0)]
revenue by customer [('ana', 35.0), ('ben', 0), ('chi', 0), ('dan', 60.0)]
```

**Sửa:** một giá trị mới trong cột dùng để lọc cũng làm metric đổi y như mất cột. Hãy kiểm giá trị ở từng dòng như `contract.py`. Với file này nó báo `row 2 status: 'settled' not in ['paid', 'cancelled']`.

## Tóm tắt

- Metric định nghĩa chuẩn tới đâu vẫn có thể đổi số, vì dữ liệu bên dưới đổi hình dạng hoặc đổi nghĩa.
- Kiểm mỗi file theo contract trước khi nạp: cột, kiểu, giá trị rỗng, giá trị được phép. Trượt thì báo to và giữ con số đúng gần nhất.
- Thay đổi chỉ safe khi mọi file mới vẫn qua contract cũ. Bỏ cột, thêm giá trị được phép, nới `required` đều là breaking.

**Thử ngay:** trong `orders_v1.csv`, đổi `ordered_at` của dan thành `30/03/2026`. Đoán trước dòng `contract.py` sẽ in, rồi mới chạy.

## Tự kiểm tra

1. Vì sao thêm `settled` vào danh sách giá trị được phép là breaking, còn bỏ `cancelled` lại là safe?
2. `classify.py` báo 0 breaking change giữa hai contract. File mới có còn làm metric đổi được không?

<details><summary>Xem đáp án</summary>

1. Có `settled`, file mới có thể chứa giá trị mà bên dùng cũ chưa từng xử lý, và `item_value` bỏ nó đi. Bỏ `cancelled` thì mọi file mới vẫn nằm trong danh sách cũ, bên dùng cũ không thấy gì lạ.
2. Còn. Contract chỉ kiểm hình dạng và giá trị được phép. File thiếu đơn của ben, hoặc có total bị nhân đôi, vẫn qua. Số dòng và khoảng giá trị cần quality check, ODCS để chúng trong mục `quality`.

</details>

**Đọc thêm:** quality rule như số dòng, SLA về độ mới của dữ liệu và chạy contract test trong CI chưa bàn ở bài này. Phần 8 lần theo một cột bị đổi qua catalog để tìm mọi metric bị vỡ.

*Bài tiếp theo — Phần 7: Ontology vận hành: object, link, action.*
