---
title: 'Design pattern: thay chuỗi if/elif bằng một strategy dict'
description: 'Gom hai chuỗi if/elif chọn định dạng export thành một dict chứa các hàm, rồi thêm export Markdown mà không sửa hàm cũ nào. Có output thật và đo diff ở từng bước.'
date: 2026-08-04
category: Developer
tags: [cs-foundations, design-patterns, architecture]
lang: vi
translationKey: cs-foundations-10
series: cs-foundations
cover: images/s01-p10-hero.png
part: 10
---

Tính năng export thường bắt đầu với một định dạng. Rồi thêm cái thứ hai, cái thứ ba, và mỗi lần thêm lại phải sửa chuỗi `if/elif` ở nhiều hàm. Bài này thay các chuỗi đó bằng một **strategy dict**, sau đó thêm định dạng mới chỉ bằng một entry. Yêu cầu: biết Python cơ bản.

## Bạn sẽ dựng được gì

Cuối bài, thêm export Markdown mà không phải sửa hàm cũ nào. Script đo lại đúng điều đó:

```text
export_v1_md.py: 3 hunks, +8 lines, existing functions edited: ['render', 'filename']
export_v3.py: 2 hunks, +7 lines, existing functions edited: none
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Strategy** | Nhiều cách làm cùng một việc, thay thế được cho nhau, chọn lúc chạy. |
| **Strategy dict** | Một dict ánh xạ tên sang hàm: `{"csv": to_csv}`. Cách viết Strategy gọn nhất trong Python. |
| **Dispatch** | Chọn hàm để gọi dựa vào một giá trị, ví dụ `fmt`. |
| **Abstraction** | Một lớp che bớt chi tiết. Bắt người đọc trả giá ngay, chỉ có lời khi về sau thật sự dùng tới. |

## 1. Điểm xuất phát: hai chuỗi if phải luôn khớp nhau

**Input.** Ba đơn hàng, dùng xuyên suốt bài:

| id | customer | total |
|---|---|---|
| 1 | An | 120.0 |
| 2 | Binh | 75.5 |
| 3 | Chi | 300.0 |

**Code.** Lưu thành `export_v1.py`. Chuỗi thứ nhất chọn cách render. Chuỗi thứ hai chọn tên file.

```python
import csv, io, json

orders = [
    {"id": 1, "customer": "An", "total": 120.0},
    {"id": 2, "customer": "Binh", "total": 75.5},
    {"id": 3, "customer": "Chi", "total": 300.0},
]

def render(rows, fmt):
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.DictWriter(buf, fieldnames=rows[0].keys())
        w.writeheader()
        w.writerows(rows)
        return buf.getvalue()
    elif fmt == "json":
        return json.dumps(rows)
    elif fmt == "jsonl":
        return "\n".join(json.dumps(r) for r in rows)
    else:
        raise ValueError(f"unknown format: {fmt}")

def filename(fmt):
    if fmt == "csv":
        return "orders.csv"
    elif fmt == "json":
        return "orders.json"
    elif fmt == "jsonl":
        return "orders.jsonl"
    else:
        raise ValueError(f"unknown format: {fmt}")

for fmt in ["csv", "json", "jsonl"]:
    print(f"--- {filename(fmt)}")
    print(render(orders, fmt).strip())
```

**Output:**

```text
--- orders.csv
id,customer,total
1,An,120.0
2,Binh,75.5
3,Chi,300.0
--- orders.json
[{"id": 1, "customer": "An", "total": 120.0}, {"id": 2, "customer": "Binh", "total": 75.5}, {"id": 3, "customer": "Chi", "total": 300.0}]
--- orders.jsonl
{"id": 1, "customer": "An", "total": 120.0}
{"id": 2, "customer": "Binh", "total": 75.5}
{"id": 3, "customer": "Chi", "total": 300.0}
```

**Để ý:** danh sách định dạng bị viết ba lần: trong `render`, trong `filename` và trong vòng lặp. Quên một chỗ là định dạng đó chạy được một nửa.

## 2. Một dict thay cho cả hai chuỗi

Mỗi định dạng thành một hàm nhỏ. Một dict nối tên định dạng với hàm render và đuôi file của nó.

```mermaid
flowchart LR
  subgraph Trước
    A["fmt = 'jsonl'"] --> B{"render: csv? không<br/>json? không<br/>jsonl? đúng"}
    A --> C{"filename: csv? không<br/>json? không<br/>jsonl? đúng"}
  end
  subgraph Sau
    D["fmt = 'jsonl'"] -- "EXPORTERS['jsonl']" --> E["(to_jsonl, 'jsonl')"]
    E --> F["orders.jsonl"]
  end
```

**Code.** Lưu thành `export_v2.py`:

```python
import csv, io, json

orders = [
    {"id": 1, "customer": "An", "total": 120.0},
    {"id": 2, "customer": "Binh", "total": 75.5},
    {"id": 3, "customer": "Chi", "total": 300.0},
]

def to_csv(rows):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=rows[0].keys())
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue()

def to_json(rows):
    return json.dumps(rows)

def to_jsonl(rows):
    return "\n".join(json.dumps(r) for r in rows)

# format name -> (render function, file extension)
EXPORTERS = {
    "csv":   (to_csv, "csv"),
    "json":  (to_json, "json"),
    "jsonl": (to_jsonl, "jsonl"),
}

def export(rows, fmt):
    if fmt not in EXPORTERS:
        raise ValueError(f"unknown format: {fmt!r}, pick one of {sorted(EXPORTERS)}")
    render, ext = EXPORTERS[fmt]
    return f"orders.{ext}", render(rows)

for fmt in EXPORTERS:
    name, text = export(orders, fmt)
    print(f"--- {name}")
    print(text.strip())

try:
    export(orders, "xml")
except ValueError as e:
    print("error:", e)
```

**Output:**

```text
--- orders.csv
id,customer,total
1,An,120.0
2,Binh,75.5
3,Chi,300.0
--- orders.json
[{"id": 1, "customer": "An", "total": 120.0}, {"id": 2, "customer": "Binh", "total": 75.5}, {"id": 3, "customer": "Chi", "total": 300.0}]
--- orders.jsonl
{"id": 1, "customer": "An", "total": 120.0}
{"id": 2, "customer": "Binh", "total": 75.5}
{"id": 3, "customer": "Chi", "total": 300.0}
error: unknown format: 'xml', pick one of ['csv', 'json', 'jsonl']
```

**Để ý:** output giống hệt bước 1. Danh sách định dạng giờ chỉ nằm ở `EXPORTERS`. Vòng lặp và câu báo lỗi đều lấy danh sách từ dict này.

## 3. Thêm Markdown: một hàm và một entry

Người dùng muốn xuất bảng Markdown. Chép `export_v2.py` thành `export_v3.py` rồi thêm hai thứ.

**Code.** Thêm hàm này phía trên `EXPORTERS`:

```python
def to_markdown(rows):
    head = "| " + " | ".join(rows[0]) + " |"
    sep = "|" + "---|" * len(rows[0])
    body = ["| " + " | ".join(str(v) for v in r.values()) + " |" for r in rows]
    return "\n".join([head, sep, *body])
```

Rồi thêm một dòng vào dict:

```python
    "md":    (to_markdown, "md"),
```

**Output** (mấy dòng cuối khi chạy `python3 export_v3.py`):

```text
--- orders.md
| id | customer | total |
|---|---|---|
| 1 | An | 120.0 |
| 2 | Binh | 75.5 |
| 3 | Chi | 300.0 |
error: unknown format: 'xml', pick one of ['csv', 'json', 'jsonl', 'md']
```

Giờ đo xem thay đổi lớn cỡ nào. Để so sánh, `export_v1_md.py` là bản thêm cùng định dạng Markdown vào hai chuỗi if của bước 1. Lưu script đo thành `diffsize.py`:

```python
import ast, difflib

def functions(path):
    tree = ast.parse(open(path).read())
    return {n.name: ast.dump(n) for n in tree.body if isinstance(n, ast.FunctionDef)}

def diff_size(old, new):
    a, b = open(old).read().splitlines(), open(new).read().splitlines()
    diff = [d for d in difflib.unified_diff(a, b, n=0) if d[:3] not in ("---", "+++")]
    hunks = sum(d.startswith("@@") for d in diff)
    added = sum(d.startswith("+") for d in diff)
    fa, fb = functions(old), functions(new)
    touched = [f for f in fa if fa[f] != fb.get(f)]
    print(f"{new}: {hunks} hunks, +{added} lines, existing functions edited: {touched or 'none'}")

diff_size("export_v1.py", "export_v1_md.py")
diff_size("export_v2.py", "export_v3.py")
```

**Output:**

```text
export_v1_md.py: 3 hunks, +8 lines, existing functions edited: ['render', 'filename']
export_v3.py: 2 hunks, +7 lines, existing functions edited: none
```

```mermaid
flowchart LR
  N["Định dạng mới: md"] --> V1["Bản chuỗi if<br/>sửa render (+5)<br/>sửa filename (+2)<br/>sửa list trong vòng lặp"]
  N --> V3["Bản dict<br/>thêm to_markdown (+6)<br/>thêm entry (+1)"]
  V1 -- "2 hàm đã test bị sửa" --> R1["test lại csv, json, jsonl"]
  V3 -- "0 hàm bị sửa" --> R3["chỉ test md"]
```

**Để ý:** số dòng thêm vào gần như bằng nhau. Cái lợi nằm ở nhánh bên phải của hình: bản dict **không sửa hàm cũ nào**, nên csv, json và jsonl không thể bị hỏng theo.

## Lỗi hay gặp: dựng class hierarchy cho bài toán hai nhánh

Strategy kiểu sách giáo khoa gồm một abstract base class, mỗi định dạng một subclass, thêm một factory. Với hai định dạng không bao giờ tăng thêm, cấu trúc đó chỉ toàn chi phí.

Lưu thành `overbuilt.py`:

```python
import inspect, json
from abc import ABC, abstractmethod

rows = [{"id": 1, "total": 120.0}]

# Over-built: two formats, five classes and functions
class Exporter(ABC):
    @abstractmethod
    def render(self, rows): ...
    @abstractmethod
    def extension(self): ...

class JsonExporter(Exporter):
    def render(self, rows): return json.dumps(rows)
    def extension(self): return "json"

class JsonlExporter(Exporter):
    def render(self, rows): return "\n".join(json.dumps(r) for r in rows)
    def extension(self): return "jsonl"

class ExporterFactory:
    @staticmethod
    def create(fmt):
        return {"json": JsonExporter, "jsonl": JsonlExporter}[fmt]()

def export_classes(rows, fmt):
    e = ExporterFactory.create(fmt)
    return f"orders.{e.extension()}", e.render(rows)

# Enough: two formats, one if
def export_plain(rows, fmt):
    if fmt == "json":
        return "orders.json", json.dumps(rows)
    if fmt == "jsonl":
        return "orders.jsonl", "\n".join(json.dumps(r) for r in rows)
    raise ValueError(f"unknown format: {fmt!r}")

def lines(*objs):
    return sum(len(inspect.getsource(o).splitlines()) for o in objs)

same = all(export_classes(rows, f) == export_plain(rows, f) for f in ["json", "jsonl"])
print("same output:", same)
print("class version:", lines(Exporter, JsonExporter, JsonlExporter, ExporterFactory, export_classes), "lines, 5 names")
print("plain version:", lines(export_plain), "lines, 1 name")
```

**Output:**

```text
same output: True
class version: 18 lines, 5 names
plain version: 6 lines, 1 name
```

**Cách sửa:** có hai nhánh thì cứ giữ `if` thường. Chuyển sang dict khi định dạng thứ ba xuất hiện, hoặc khi một hàm khác bắt đầu lặp lại cùng danh sách đó.

## Tóm tắt

- Cùng một biến được so bằng `if/elif` ở nhiều hàm: đó là dấu hiệu nên dùng strategy dict.
- Mỗi định dạng một entry: tên trỏ tới hàm, kèm những gì khác nhau giữa các định dạng (ở đây là đuôi file).
- Thêm định dạng mới nên là viết thêm code, không phải sửa code đã test. Đo bằng diff để chắc chắn.

**Thử ngay:** đoán xem `export(orders, "CSV")` in ra gì khi chạy với `export_v3.py`. Sau đó chạy để kiểm tra.

## Tự kiểm tra

1. Một định dạng mới cần tên file khác *và* HTTP content type khác. `EXPORTERS` phải đổi gì?
2. Code chỉ có đúng hai định dạng, chưa ai tính thêm cái thứ ba. Bạn giữ bản nào?

<details><summary>Xem đáp án</summary>

1. Mỗi entry thêm một trường, ví dụ `(to_csv, "csv", "text/csv")`, và `export` unpack thêm trường đó. Không cần chuỗi if mới. Nếu tuple dài quá ba trường thì đổi mỗi entry thành một dict nhỏ hoặc dataclass cho dễ đọc.
2. Bản `if` thường. 6 dòng so với 18 dòng, output y hệt. Khi định dạng thứ ba tới thật thì refactor sang dict chỉ mất vài phút.

</details>

**Đọc thêm:** Factory, Observer và Adapter sẽ có bài riêng ở phần sau của series. SOLID và luật "trùng lặp còn rẻ hơn abstraction sai" cũng vậy.

*Tiếp theo — Phần 11: Security cơ bản mọi developer phải có.*
