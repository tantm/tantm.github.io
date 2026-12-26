---
title: 'Taxonomy, thesaurus, ontology: mỗi loại trả lời được gì'
description: 'Đặt catalog hiệu sách ở Phần 1 dưới ba mức từ vựng (cây thể loại, nhãn kiểu SKOS, class có domain và range), rồi hỏi cả ba cùng bốn câu. Bảng output thật cho thấy mức nào trả lời được câu nào.'
date: 2026-12-25
category: Data
tags: [ontology-engineers, knowledge-graph, skos, taxonomy]
lang: vi
translationKey: ontology-02-taxonomy-thesaurus-ontology
series: ontology-engineers
part: 2
draft: true
---

Taxonomy, thesaurus và ontology hay bị dùng lẫn cho nhau. Thực ra chúng khác nhau, và chỗ khác đó lộ ra thành câu trả lời sai. Bài này lắp từng mức vào hiệu sách ở Phần 1 rồi hỏi bốn câu. Cần có sẵn `store.py` và `facts.csv` từ Phần 1.

## Bạn sẽ dựng được gì

File `compare.py` hỏi cùng bốn câu trên ba phiên bản của catalog:

```text
question                      taxonomy  thesaurus   ontology
Q1 books under 'fiction'             6          6          6
Q2 books for 'sci-fi'                0          2          2
Q3 is small_gods a Book?            no         no        yes
Q4 how many Persons?                 0          0          5
expected: 6 books, 2 books, yes, 5 persons
```

Không mức nào báo lỗi. Mức nào thiếu từ vựng vẫn trả lời như thường, chỉ là ra 0 hoặc "no".

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Taxonomy** | Cây khái niệm. Mỗi node con trỏ lên node cha bằng `broader`. |
| **Thesaurus** | Taxonomy cộng thêm các từ người dùng hay gõ: một `prefLabel`, bao nhiêu `altLabel` cũng được, và các liên kết `related`. Các tên này lấy từ SKOS, chuẩn của W3C. |
| **Ontology** | Thêm class và luật cho các mối nối: `subClassOf`, `domain`, `range`. Phần mềm tự suy ra được fact không ai ghi. |
| **domain / range** | `writtenBy domain Book` nghĩa là subject của `writtenBy` là một Book. `range Author` nghĩa là object là một Author. |
| **Layer** | Danh sách triple nạp thêm lên trên 30 fact gốc. Mức trên giữ nguyên mọi thứ của mức dưới. |

## 1. Taxonomy trả lời được "dưới fiction có gì"

**Input.** 30 fact của Phần 1, một cuốn sách mới chưa ai gán type, và ba layer. Lưu thành `levels.py`:

```python
import contextlib, io
from store import TripleStore, load_csv

NEW_ARRIVAL = [                       # a new book, typed by nobody
    ("small_gods", "writtenBy", "terry_pratchett"),
    ("small_gods", "hasGenre", "fantasy"),
]

TAXONOMY = [                          # a tree: child --broader--> parent
    ("science_fiction", "broader", "speculative_fiction"),
    ("fantasy", "broader", "speculative_fiction"),
    ("speculative_fiction", "broader", "fiction"),
]

THESAURUS = TAXONOMY + [              # same tree, plus words people type
    ("science_fiction", "prefLabel", "Science fiction"),
    ("science_fiction", "altLabel", "sci-fi"),
    ("science_fiction", "altLabel", "SF"),
    ("fantasy", "prefLabel", "Fantasy"),
    ("fantasy", "altLabel", "sword and sorcery"),
    ("science_fiction", "related", "fantasy"),
]

ONTOLOGY = THESAURUS + [              # plus meaning for classes and links
    ("Book", "subClassOf", "Work"),
    ("Author", "subClassOf", "Person"),
    ("writtenBy", "domain", "Book"),
    ("writtenBy", "range", "Author"),
    ("hasGenre", "domain", "Book"),
    ("hasGenre", "range", "Genre"),
]

def build(layer):
    """facts.csv + the new arrival + one layer of vocabulary."""
    kb = TripleStore()
    with contextlib.redirect_stdout(io.StringIO()):   # hide load_csv's line
        load_csv(kb, "facts.csv")
    for t in NEW_ARRIVAL + layer:
        kb.add(*t)
    return kb
```

```mermaid
flowchart BT
  SF["science_fiction<br/>alt: sci-fi, SF"] -- broader --> SPEC[speculative_fiction]
  FA["fantasy<br/>alt: sword and sorcery"] -- broader --> SPEC
  SPEC -- broader --> FIC[fiction]
  SF -. related .- FA
  DU[dune, foundation] -- hasGenre --> SF
  HB[the_hobbit, good_omens,<br/>american_gods, small_gods] -- hasGenre --> FA
```

**Code.** Mở đầu file `ask.py` bằng một hàm đi xuống theo cây:

```python
from store import match

def under(kb, concept):
    """The concept plus everything below it, following broader upwards."""
    found, todo = {concept}, [concept]
    while todo:
        parent = todo.pop()
        for child, _, _ in match(kb, p="broader", o=parent):
            if child not in found:
                found.add(child)
                todo.append(child)
    return found

def books_in(kb, concept):
    return sorted({s for g in under(kb, concept)
                   for s, _, _ in match(kb, p="hasGenre", o=g)})
```

`step1.py` hỏi dữ liệu phẳng và taxonomy:

```python
from levels import build, TAXONOMY
from ask import under, books_in

flat = build([])
tax = build(TAXONOMY)
print("flat     fiction books:", books_in(flat, "fiction"))
print("taxonomy under fiction:", sorted(under(tax, "fiction")))
print("taxonomy fiction books:", books_in(tax, "fiction"))
```

**Output:**

```text
flat     fiction books: []
taxonomy under fiction: ['fantasy', 'fiction', 'science_fiction', 'speculative_fiction']
taxonomy fiction books: ['american_gods', 'dune', 'foundation', 'good_omens', 'small_gods', 'the_hobbit']
```

**Để ý:** không cuốn nào có `hasGenre fiction`, nên dữ liệu phẳng không tìm thấy gì. Thêm ba triple `broader` là ra đủ sáu cuốn.

## 2. Thesaurus hiểu được chữ khách gõ vào

**Code.** Thêm vào `ask.py` hàm tra nhãn:

```python
def concept_for(kb, term):
    """Turn what a person typed into a concept id, via prefLabel/altLabel."""
    term = term.strip().lower()
    for p in ("prefLabel", "altLabel"):
        for s, _, label in match(kb, p=p):
            if label.lower() == term:
                return s
    return term if term in kb.spo else None      # maybe they typed the id

def search(kb, term):
    concept = concept_for(kb, term)
    return books_in(kb, concept) if concept else []
```

`step2.py`:

```python
from levels import build, TAXONOMY, THESAURUS
from ask import search

tax = build(TAXONOMY)
the = build(THESAURUS)
for term in ["sci-fi", "SF", "Fantasy"]:
    print(f"{term!r:10} taxonomy: {search(tax, term)}")
    print(f"{'':10} thesaurus: {search(the, term)}")
```

**Output:**

```text
'sci-fi'   taxonomy: []
           thesaurus: ['dune', 'foundation']
'SF'       taxonomy: []
           thesaurus: ['dune', 'foundation']
'Fantasy'  taxonomy: ['american_gods', 'good_omens', 'small_gods', 'the_hobbit']
           thesaurus: ['american_gods', 'good_omens', 'small_gods', 'the_hobbit']
```

**Để ý:** taxonomy chỉ trả lời được khi khách tình cờ gõ đúng id nội bộ. Nhãn mới là thứ nối cây khái niệm với chữ người thật dùng.

## 3. Ontology biết một node thuộc loại gì

Chưa ai ghi `small_gods type Book`. Ontology vẫn tự suy ra được, nhờ hai triple của nó:

```mermaid
flowchart LR
  SG[small_gods] -- "writtenBy" --> TP[terry_pratchett]
  SG -. "writtenBy domain Book ⇒ type" .-> B[Book]
  B -. "subClassOf" .-> W[Work]
  TP -. "type (có sẵn)" .-> A[Author]
  A -. "subClassOf" .-> P[Person]
```

**Code.** Thêm phần xác định type vào `ask.py`:

```python
def types_of(kb, node):
    """Stated types, plus types implied by domain/range, closed over subClassOf."""
    types = {o for _, _, o in match(kb, s=node, p="type")}
    for _, p, _ in match(kb, s=node):            # node is the subject of p
        types |= {c for _, _, c in match(kb, s=p, p="domain")}
    for _, p, _ in match(kb, o=node):            # node is the object of p
        types |= {c for _, _, c in match(kb, s=p, p="range")}
    todo = list(types)
    while todo:
        for _, _, parent in match(kb, s=todo.pop(), p="subClassOf"):
            if parent not in types:
                types.add(parent)
                todo.append(parent)
    return types

def all_of(kb, cls):
    nodes = set(kb.spo) | set(kb.osp)
    return sorted(n for n in nodes if cls in types_of(kb, n))
```

`step3.py`:

```python
from levels import build, THESAURUS, ONTOLOGY
from ask import types_of, all_of

the = build(THESAURUS)
ont = build(ONTOLOGY)
for kb, name in [(the, "thesaurus"), (ont, "ontology")]:
    print(f"{name}: small_gods types = {sorted(types_of(kb, 'small_gods'))}")
    print(f"{name}: Books   = {all_of(kb, 'Book')}")
    print(f"{name}: Persons = {all_of(kb, 'Person')}")
```

**Output:**

```text
thesaurus: small_gods types = []
thesaurus: Books   = ['american_gods', 'dune', 'foundation', 'good_omens', 'the_hobbit']
thesaurus: Persons = []
ontology: small_gods types = ['Book', 'Work']
ontology: Books   = ['american_gods', 'dune', 'foundation', 'good_omens', 'small_gods', 'the_hobbit']
ontology: Persons = ['frank_herbert', 'isaac_asimov', 'jrr_tolkien', 'neil_gaiman', 'terry_pratchett']
```

**Để ý:** file CSV không hề có chữ "Person". Cả năm người đều đến từ một triple `Author subClassOf Person`.

## 4. Hỏi đủ bốn câu ở cả ba mức

**Code.** `compare.py` chạy bốn câu hỏi trên ba bản build:

```python
from levels import build, TAXONOMY, THESAURUS, ONTOLOGY
from ask import books_in, search, types_of, all_of

QUESTIONS = [
    ("Q1 books under 'fiction'", lambda kb: len(books_in(kb, "fiction"))),
    ("Q2 books for 'sci-fi'",    lambda kb: len(search(kb, "sci-fi"))),
    ("Q3 is small_gods a Book?", lambda kb: "yes" if "Book" in types_of(kb, "small_gods") else "no"),
    ("Q4 how many Persons?",     lambda kb: len(all_of(kb, "Person"))),
]
levels = [("taxonomy", build(TAXONOMY)), ("thesaurus", build(THESAURUS)),
          ("ontology", build(ONTOLOGY))]

print(f"{'question':27}" + "".join(f"{name:>11}" for name, _ in levels))
for q, ask in QUESTIONS:
    print(f"{q:27}" + "".join(f"{ask(kb):>11}" for _, kb in levels))
print("expected: 6 books, 2 books, yes, 5 persons")
```

**Output:**

```text
question                      taxonomy  thesaurus   ontology
Q1 books under 'fiction'             6          6          6
Q2 books for 'sci-fi'                0          2          2
Q3 is small_gods a Book?            no         no        yes
Q4 how many Persons?                 0          0          5
expected: 6 books, 2 books, yes, 5 persons
```

**Để ý:** ô nào sai cũng trông như một câu trả lời hợp lệ. Báo cáo dựng trên thesaurus sẽ đếm ra 0 người trong hiệu sách, và không có gì cảnh báo cả.

## Lỗi hay gặp: tưởng domain là bước kiểm tra

Gõ nhầm, `writtenBy` bị gắn vào một thể loại thay vì một cuốn sách. Nhiều người nghĩ ontology sẽ chặn fact này. `mistake.py`:

```python
from levels import build, ONTOLOGY
from ask import types_of, all_of

ont = build(ONTOLOGY)
print("before:", len(all_of(ont, "Book")), "books")
ont.add("fantasy", "writtenBy", "neil_gaiman")     # typo: meant american_gods
print("after: ", len(all_of(ont, "Book")), "books")
print("fantasy types:", sorted(types_of(ont, "fantasy")))
```

**Output:**

```text
before: 6 books
after:  7 books
fantasy types: ['Book', 'Genre', 'Work']
```

**Cách sửa:** coi `domain` và `range` là luật sinh thêm fact, không phải bước kiểm tra. Muốn chặn dữ liệu sai thì cần một bước validate riêng, như SHACL shape ở Phần 7.

## Tóm tắt

- Taxonomy trả lời câu hỏi về phân cấp: cái gì nằm dưới cái gì.
- Thesaurus thêm các từ người dùng gõ vào, nên search và gắn tag chạy đúng.
- Ontology gán nghĩa cho class và mối nối, nên phần mềm tự suy ra được fact không ai ghi. Nhưng nó vẫn không kiểm tra dữ liệu giúp bạn.

**Thử ngay:** sửa `search` cho nó đi thêm một bước theo `related`. Đoán trước `'sci-fi'` sẽ trả về mấy cuốn rồi mới chạy.

## Tự kiểm tra

1. Vì sao Q1 ra 6 ở cả ba mức?
2. Ở thesaurus, `search(the, "speculative fiction")` trả về gì?
3. Bỏ `("Author", "subClassOf", "Person")` khỏi ontology thì Q4 in ra gì?

<details><summary>Xem đáp án</summary>

1. Mức nào cũng có đúng ba triple `broader` đó. Thesaurus và ontology đều dựng chồng lên taxonomy.
2. `[]`. `speculative_fiction` không có nhãn nào, còn chữ gõ vào có dấu cách ở chỗ id dùng dấu gạch dưới.
3. `0`. Luật `range` vẫn biến năm nhà văn thành Author, nhưng không còn gì nối Author với Person.

</details>

**Đọc thêm:** [SKOS Reference](https://www.w3.org/TR/skos-reference/) của W3C định nghĩa `broader`, `prefLabel`, `altLabel` và `related`. [RDF Schema](https://www.w3.org/TR/rdf-schema/) định nghĩa `subClassOf`, `domain` và `range`. Phần 3 sẽ biến `types_of` thành một bộ suy luận forward chaining dùng chung.

*Bài tiếp theo — Phần 3: Tự cài suy luận RDFS.*
