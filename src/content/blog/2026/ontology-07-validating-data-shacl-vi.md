---
title: 'Validate dữ liệu bằng SHACL shape'
description: 'Viết SHACL shape bằng Turtle cho dữ liệu hiệu sách (sh:minCount, sh:maxCount, sh:datatype, sh:class) và kiểm tra bằng một validator nhỏ viết bằng Python stdlib. Output thật là một validation report theo khuôn W3C với năm result, và pySHACL trả về đúng năm result đó.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, shacl, validation, rdf]
lang: vi
translationKey: ontology-07-validating-data-shacl
series: ontology-engineers
part: 7
draft: true
---

Ở Phần 6, OWL gộp hai kệ làm một chứ không từ chối dữ liệu. SHACL làm ngược lại. Shape mô tả dữ liệu đúng phải có hình dạng thế nào, node nào sai sẽ hiện ra trong report. Cần `store.py`, `ttl.py`, `common.py`, `owl.py`, `shop.ttl` và `shelves.ttl` từ Phần 1, 4 và 6.

## Bạn sẽ dựng được gì

Một validator tên `shacl.py`. Validator đọc shape từ file Turtle, kiểm tra dữ liệu hiệu sách cộng hai cuốn sách mới về, rồi in report theo đúng khuôn trong spec của W3C:

```text
ex:BookShape: 7 focus nodes
ex:GenreShape: 2 focus nodes
[ a sh:ValidationReport ;
  sh:conforms false ;
  sh:result [ a sh:ValidationResult ;
              sh:focusNode ex:fantasy ;
              sh:resultPath ex:shelvedOn ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:MaxCountConstraintComponent ;
              sh:sourceShape ex:GenreShape-shelf ;
              sh:resultMessage "2 values, at most 1 allowed"
            ] ,
            …
            [ a sh:ValidationResult ;
              sh:focusNode ex:small_gods ;
              sh:resultPath ex:writtenBy ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:MinCountConstraintComponent ;
              sh:sourceShape ex:BookShape-author ;
              sh:resultMessage "0 values, at least 1 needed"
            ] ] .
```

Có năm result. Mỗi result ghi rõ node nào, property nào và vi phạm luật nào.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Shapes graph / data graph** | Hai tập triple tách riêng: bộ luật (`shapes.ttl`) và dữ liệu cần kiểm tra (`shop.ttl`). |
| **Node shape** | Một nhóm luật cho một loại node. `sh:targetClass ex:Book` cho biết shape áp vào node nào. |
| **Focus node** | Một node mà shape đang kiểm tra, ví dụ `ex:dune` với `BookShape`. |
| **Property shape** | Luật cho các giá trị đi qua một `sh:path`, ví dụ "ít nhất một `writtenBy`, và mỗi giá trị là một `Author`". |
| **Closed-world check** | Chỉ tính các triple đang có. Thiếu fact là thiếu thật, không phải "chưa biết". |

Các từ vựng lấy từ [SHACL Recommendation](https://www.w3.org/TR/shacl/) của W3C. Mục 4 liệt kê các constraint component dùng trong bài.

## 1. Viết luật thành shape bằng Turtle

**Input.** File `shapes.ttl`. Sách phải có tác giả thuộc class `Author` và đúng một năm xuất bản kiểu số nguyên. Mỗi thể loại nằm trên tối đa một kệ.

```turtle
@prefix ex: <http://example.org/shop/> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

ex:BookShape a sh:NodeShape ;
    sh:targetClass ex:Book ;
    sh:property ex:BookShape-author, ex:BookShape-year .

ex:BookShape-author sh:path ex:writtenBy ;
    sh:minCount 1 ;
    sh:class ex:Author .

ex:BookShape-year sh:path ex:publishedIn ;
    sh:minCount 1 ;
    sh:maxCount 1 ;
    sh:datatype xsd:integer .

ex:GenreShape a sh:NodeShape ;
    sh:targetClass ex:Genre ;
    sh:property ex:GenreShape-shelf .

ex:GenreShape-shelf sh:path ex:shelvedOn ;
    sh:maxCount 1 .
```

File shape ngoài thực tế thường viết `sh:property [ sh:path … ]`, tức là dùng blank node. Parser của Phần 4 không nhận blank node, nên ở đây mỗi property shape có tên riêng. Spec cho phép cách này: subject nào có `sh:path` cũng là một property shape.

```mermaid
flowchart LR
  BS["ex:BookShape<br/>targetClass ex:Book"] -- "sh:property" --> PA["BookShape-author<br/>path writtenBy<br/>minCount 1, class Author"]
  BS -- "sh:property" --> PY["BookShape-year<br/>path publishedIn<br/>minCount 1, maxCount 1, datatype integer"]
  GS["ex:GenreShape<br/>targetClass ex:Genre"] -- "sh:property" --> PS["GenreShape-shelf<br/>path shelvedOn<br/>maxCount 1"]
  BS -. "các focus node" .-> F1["dune, foundation, the_hobbit,<br/>good_omens, american_gods"]
  GS -. "các focus node" .-> F2["fantasy, science_fiction"]
```

**Code.** Bắt đầu file `shacl.py`. Shape cũng chỉ là triple, nên `read_shapes` dùng lại `match` của Phần 1. `instances` đi theo `rdfs:subClassOf`, vì spec coi instance của class con cũng là instance của class cha.

```python
from store import match
from ttl import RDF_TYPE, PREFIXES, Literal, short

SH = "http://www.w3.org/ns/shacl#"
SUBCLASS = "http://www.w3.org/2000/01/rdf-schema#subClassOf"
PREFIXES[SH] = "sh:"                                  # print sh:path, not <...>
CONSTRAINTS = ["minCount", "maxCount", "datatype", "class"]

def values(g, s, p):
    return sorted(g.spo.get(s, {}).get(p, ()), key=str)

def read_shapes(sg):
    """Node shapes, their targets, and their property shapes, from the shapes graph."""
    shapes = []
    for node, _, _ in sorted(match(sg, p=RDF_TYPE, o=SH + "NodeShape")):
        props = []
        for ps in values(sg, node, SH + "property"):
            rules = {}
            for c in CONSTRAINTS:
                for v in values(sg, ps, SH + c):
                    rules[c] = int(v.value) if c.endswith("Count") else v
            props.append({"id": ps, "path": values(sg, ps, SH + "path")[0], "rules": rules})
        shapes.append({"id": node, "targets": values(sg, node, SH + "targetClass"),
                       "props": props})
    return shapes

def subclasses(dg, cls):
    """cls plus every class below it via rdfs:subClassOf in the data graph."""
    found, todo = {cls}, [cls]
    while todo:
        for sub, _, _ in match(dg, p=SUBCLASS, o=todo.pop()):
            if sub not in found:
                found.add(sub)
                todo.append(sub)
    return found

def instances(dg, cls):
    return {s for c in subclasses(dg, cls) for s, _, _ in match(dg, p=RDF_TYPE, o=c)}
```

`step1.py` in ra những gì đọc được:

```python
from common import load
from shacl import read_shapes
from ttl import short

sg = load("shapes.ttl")
print(f"shapes graph: {len(sg)} triples")
for shape in read_shapes(sg):
    print(short(shape["id"]), "targets", ", ".join(short(t) for t in shape["targets"]))
    for ps in shape["props"]:
        rules = ", ".join(f"{k} {v if isinstance(v, int) else short(v)}"
                          for k, v in ps["rules"].items())
        print(f"  {short(ps['id']):22}path {short(ps['path']):16}{rules}")
```

**Output:**

```text
shapes graph: 16 triples
ex:BookShape targets ex:Book
  ex:BookShape-author   path ex:writtenBy    minCount 1, class ex:Author
  ex:BookShape-year     path ex:publishedIn  minCount 1, maxCount 1, datatype xsd:integer
ex:GenreShape targets ex:Genre
  ex:GenreShape-shelf   path ex:shelvedOn    maxCount 1
```

**Để ý:** 16 triple thành hai shape và ba nhóm luật. Lúc đọc shape, validator chưa hề nhìn vào dữ liệu.

## 2. Kiểm tra dữ liệu hiệu sách: không có result nào

**Code.** Thêm `check` và `validate` vào `shacl.py`. `check` chạy bốn constraint trên một focus node. Result nào cũng giữ đủ các trường mà một result của W3C cần có.

```python
def check(dg, focus, ps):
    """Yield (constraint, value or None, message) for each failure on one focus node."""
    vals, rules = values(dg, focus, ps["path"]), ps["rules"]
    if "minCount" in rules and len(vals) < rules["minCount"]:
        yield "minCount", None, f"{len(vals)} values, at least {rules['minCount']} needed"
    if "maxCount" in rules and len(vals) > rules["maxCount"]:
        yield "maxCount", None, f"{len(vals)} values, at most {rules['maxCount']} allowed"
    for v in vals:
        dt = rules.get("datatype")
        if dt and not (isinstance(v, Literal) and v.datatype == dt):
            yield "datatype", v, f"value is not {short(dt)}"
        cls = rules.get("class")
        if cls and (isinstance(v, Literal) or v not in instances(dg, cls)):
            yield "class", v, f"value is not an instance of {short(cls)}"

def validate(dg, sg, log=print):
    """Closed world: only the triples in dg count. Returns a list of results."""
    results = []
    for shape in read_shapes(sg):
        focus = sorted({n for t in shape["targets"] for n in instances(dg, t)}, key=str)
        log(f"{short(shape['id'])}: {len(focus)} focus nodes")
        for node in focus:
            for ps in shape["props"]:
                for c, v, msg in check(dg, node, ps):
                    results.append({"focusNode": node, "resultPath": ps["path"], "value": v,
                                    "sourceShape": ps["id"], "constraint": c, "message": msg})
    return sorted(results, key=lambda r: (str(r["focusNode"]), str(r["resultPath"]), r["constraint"]))
```

`step2.py`:

```python
from common import load
from shacl import validate

dg = load("shop.ttl")
sg = load("shapes.ttl")
results = validate(dg, sg)
print(f"results: {len(results)}")
```

**Output:**

```text
ex:BookShape: 5 focus nodes
ex:GenreShape: 2 focus nodes
results: 0
```

**Để ý:** có bảy focus node và không result nào. Sách nào trong `shop.ttl` cũng có tác giả và một năm kiểu số nguyên, thể loại nào cũng chỉ có một kệ.

## 3. Kiểm tra sách mới về: report đầy đủ

**Input.** `arrivals.ttl` thêm hai cuốn sách. Thêm cả `shelves.ttl` từ Phần 6, file này xếp `fantasy` lên kệ thứ hai:

```turtle
@prefix ex: <http://example.org/shop/> .

ex:small_gods a ex:Book ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn "1992" .
ex:mort a ex:Book ;
    ex:writtenBy ex:discworld ;
    ex:hasGenre ex:fantasy ;
    ex:publishedIn 1987, 1988 .
```

**Code.** Thêm `report` vào `shacl.py`. Hàm này in các result thành Turtle, dùng đúng tên property trong spec.

```python
def report(results):
    """Print the results as a W3C-style sh:ValidationReport in Turtle."""
    print("[ a sh:ValidationReport ;")
    print(f"  sh:conforms {'false' if results else 'true'}" + (" ;" if results else " ] ."))
    for i, r in enumerate(results):
        lines = ["a sh:ValidationResult",
                 f"sh:focusNode {short(r['focusNode'])}",
                 f"sh:resultPath {short(r['resultPath'])}"]
        if r["value"] is not None:
            lines.append(f"sh:value {short(r['value'])}")
        lines += ["sh:resultSeverity sh:Violation",
                  f"sh:sourceConstraintComponent sh:{r['constraint'][0].upper()}"
                  f"{r['constraint'][1:]}ConstraintComponent",
                  f"sh:sourceShape {short(r['sourceShape'])}",
                  f'sh:resultMessage "{r["message"]}"']
        head = "  sh:result [ " if i == 0 else "            [ "
        print(head + (" ;\n" + " " * 14).join(lines))
        print("            ]" + (" ," if i < len(results) - 1 else " ] ."))
```

`step3.py`:

```python
from common import load
from shacl import validate, report

dg = load("shop.ttl", "arrivals.ttl", "shelves.ttl")
sg = load("shapes.ttl")
report(validate(dg, sg))
```

**Output** (result đầu và cuối đã in ở mục "Bạn sẽ dựng được gì"):

```text
[ a sh:ValidationReport ;
  sh:conforms false ;
  sh:result …   (ex:fantasy, đã in ở trên)
            [ a sh:ValidationResult ;
              sh:focusNode ex:mort ;
              sh:resultPath ex:publishedIn ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:MaxCountConstraintComponent ;
              sh:sourceShape ex:BookShape-year ;
              sh:resultMessage "2 values, at most 1 allowed"
            ] ,
            [ a sh:ValidationResult ;
              sh:focusNode ex:mort ;
              sh:resultPath ex:writtenBy ;
              sh:value ex:discworld ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:ClassConstraintComponent ;
              sh:sourceShape ex:BookShape-author ;
              sh:resultMessage "value is not an instance of ex:Author"
            ] ,
            [ a sh:ValidationResult ;
              sh:focusNode ex:small_gods ;
              sh:resultPath ex:publishedIn ;
              sh:value "1992"^^xsd:string ;
              sh:resultSeverity sh:Violation ;
              sh:sourceConstraintComponent sh:DatatypeConstraintComponent ;
              sh:sourceShape ex:BookShape-year ;
              sh:resultMessage "value is not xsd:integer"
            ] ,
            …   (ex:small_gods minCount, đã in ở trên)
```

```mermaid
flowchart LR
  SG[ex:small_gods] -- "writtenBy: 0 giá trị" --> R1["minCount 1: vi phạm"]
  SG -- "publishedIn: 1992 là chuỗi" --> R2["datatype xsd:integer: vi phạm"]
  M[ex:mort] -- "writtenBy: ex:discworld, không có type" --> R3["class ex:Author: vi phạm"]
  M -- "publishedIn: 1987, 1988" --> R4["maxCount 1: vi phạm"]
  FA[ex:fantasy] -- "shelvedOn: shelf_b, shelf_c" --> R5["maxCount 1: vi phạm"]
```

**Để ý:** result của `sh:class` và `sh:datatype` có `sh:value`, chính là giá trị sai. Result về số lượng thì không có, vì không có giá trị riêng lẻ nào sai. Chạy pySHACL 0.40.2 (`pip install pyshacl`) trên cùng các file cũng ra đúng năm result này.

## 4. Cùng dữ liệu, chạy OWL trước: SHACL vẫn báo lỗi

**Code.** `step4.py` chạy năm luật OWL của Phần 6 trên cùng store, rồi validate lại:

```python
import contextlib, io
from common import load, edges
from owl import closure, conflicts, SAME
from shacl import validate
from ttl import short

kb = load("shop.ttl", "arrivals.ttl", "shelves.ttl")
sg = load("shapes.ttl")
before = validate(kb, sg, log=lambda _: None)
with contextlib.redirect_stdout(io.StringIO()):
    derived = closure(kb)                             # Part 6: all five OWL rules
print(f"OWL   derived {derived} facts, conflicts: {conflicts(kb) or 'none'}")
edges(kb, p=SAME)
after = validate(kb, sg, log=lambda _: None)
print(f"SHACL before OWL: {len(before)} results, after OWL: {len(after)} results")
for r in after:
    print(f"  {short(r['focusNode']):15}{r['constraint']:10}{r['message']}")
```

**Output:**

```text
OWL   derived 4 facts, conflicts: none
  ex:shelf_b owl:sameAs ex:shelf_c
  ex:shelf_c owl:sameAs ex:shelf_b
SHACL before OWL: 5 results, after OWL: 5 results
  ex:fantasy     maxCount  2 values, at most 1 allowed
  ex:mort        maxCount  2 values, at most 1 allowed
  ex:mort        class     value is not an instance of ex:Author
  ex:small_gods  datatype  value is not xsd:integer
  ex:small_gods  minCount  0 values, at least 1 needed
```

```mermaid
flowchart LR
  IN["fantasy shelvedOn shelf_b, shelf_c<br/>small_gods không có writtenBy"] --> O["Luật OWL, open world"]
  IN --> S["SHACL shape, closed world"]
  O -- "prp-fp" --> OA["shelf_b sameAs shelf_c<br/>thiếu tác giả = chưa biết<br/>conflicts: none"]
  S -- "maxCount, minCount" --> SA["2 trong 5 result<br/>sh:conforms false"]
```

**Để ý:** OWL không thấy gì sai. OWL gộp hai kệ và coi tác giả bị thiếu là chưa biết. SHACL đếm được hai IRI khác nhau trên `shelvedOn` và không tác giả nào, nên báo cả hai lỗi, kể cả sau khi đã gộp kệ.

## Lỗi hay gặp: target không khớp node nào

Trong `typo_shapes.ttl` lỡ viết thêm chữ "s": `sh:targetClass ex:Books ;`. `mistake.py` kiểm tra lại đúng hai cuốn sách mới:

```python
from common import load
from shacl import validate, report

dg = load("shop.ttl", "arrivals.ttl")
sg = load("typo_shapes.ttl")                  # targetClass ex:Books, not ex:Book
report(validate(dg, sg))
```

**Output:**

```text
ex:BookShape: 0 focus nodes
ex:GenreShape: 2 focus nodes
[ a sh:ValidationReport ;
  sh:conforms true ] .
```

**Cách sửa:** trong pipeline của bạn, coi 0 focus node là thất bại. Dữ liệu vẫn sai như cũ. Không node nào có type `ex:Books`, nên `BookShape` không kiểm tra gì, và theo spec thì `sh:conforms true` vẫn đúng. pySHACL cũng trả về `True`.

## Tóm tắt

- Shape cũng là triple. Target chọn các focus node, mỗi property shape kiểm tra giá trị trên một path.
- Report có một result cho mỗi luật bị vi phạm, kèm `sh:focusNode`, `sh:resultPath`, và `sh:value` nếu luật kiểm tra từng giá trị.
- OWL thêm fact và theo open world. SHACL chỉ kiểm tra những triple nhận vào, nên thiếu tác giả là lỗi.

**Thử ngay:** thêm `ex:discworld a ex:Author .` vào `arrivals.ttl`. Đoán trước `step3.py` sẽ in bao nhiêu result, rồi mới chạy.

## Tự kiểm tra

1. `ex:mort` có hai năm, cả hai đều là số nguyên. Vì sao có một result `maxCount` mà không có result `datatype`?
2. Sau bước 4, store đã có `shelf_b sameAs shelf_c`. Vì sao `maxCount` của `fantasy` vẫn lỗi?
3. Thêm vào dữ liệu `ex:discworld a ex:Novelist` và `ex:Novelist rdfs:subClassOf ex:Author`. Result `sh:class` có mất không?

<details><summary>Xem đáp án</summary>

1. `datatype` kiểm tra riêng từng giá trị, mà 1987 và 1988 đều là số nguyên. `maxCount` đếm số giá trị, và hai là thừa một.
2. SHACL đếm các term khác nhau trong data graph. SHACL không đọc `owl:sameAs`, nên vẫn thấy hai IRI.
3. Có. `instances` đi theo `rdfs:subClassOf` trong data graph, nên `discworld` tính là `Author`. Report còn 4 result.

</details>

**Đọc thêm:** pySHACL có thể chạy suy luận RDFS trước khi validate (`inference='rdfs'`). Khi nạp thêm `ex:writtenBy rdfs:range ex:Author`, pySHACL suy ra `discworld` là `Author` và report còn 4 result. Vì vậy cần chọn rõ là validate dữ liệu gốc hay dữ liệu đã suy luận. SHACL 1.2 (Core, Rules và các phần khác) năm 2026 vẫn là Working Draft của W3C ([Data Shapes WG](https://www.w3.org/groups/wg/data-shapes/activity/2026/)). Phần 8 gắn nguồn và độ tin cậy cho từng phát biểu.

*Bài tiếp theo — Phần 8: Nói về một phát biểu: RDF 1.2.*
