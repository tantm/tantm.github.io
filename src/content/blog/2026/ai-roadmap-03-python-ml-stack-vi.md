---
title: 'Python ML stack: cùng seed, cùng điểm số, chạy bao nhiêu lần cũng vậy'
description: 'Dựng một project ML chạy lại được trước khi cài numpy: venv, file requirements ghim version, và pipeline nhỏ load → split → model → evaluate cho output giống hệt nhau từng byte qua mỗi lần chạy. Chỉ dùng stdlib, có output thật ở từng bước.'
date: 2026-07-29
category: AI
tags: [ai-roadmap, python, ml]
lang: vi
translationKey: ai-roadmap-03
series: ai-roadmap
cover: images/s03-p03-hero.png
part: 3
---

Trước khi học numpy, pandas hay scikit-learn, bạn cần một project mà điểm số in ra là đáng tin. Bài này dựng một model churn nhỏ, **chạy lần nào cũng ra đúng một accuracy**. Máy khác cùng version Python cũng ra đúng số đó. Yêu cầu: biết Python cơ bản và dùng được terminal.

## Bạn sẽ dựng được gì

Một thư mục gồm virtual environment, file requirements và `pipeline.py` khoảng 40 dòng. Chạy hai lần, hai output giống nhau tới từng byte:

```text
identical
4086cd8aeb1f5875  run1.txt
4086cd8aeb1f5875  run2.txt
```

```mermaid
flowchart LR
  A["customers.csv<br/>10 dòng"] -- "shuffle với SEED=42" --> B["train: 7 dòng<br/>test: id 3, 4, 8"]
  B -- "chỉ dùng dòng train" --> C["centroid<br/>0: (19.0, 1.0)<br/>1: (4.33, 4.33)"]
  C -- "dự đoán 3 dòng test" --> D["accuracy 2/3 = 0.67"]
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **venv** | Thư mục package Python riêng của một project, để các project không làm hỏng nhau. |
| **requirements.txt** | Danh sách package kèm version chính xác mà project cần, mỗi dòng một package. |
| **Seed** | Con số khởi đầu của bộ sinh số ngẫu nhiên. Cùng seed thì ra cùng dãy số "ngẫu nhiên". |
| **Train / test split** | Học trên một phần dữ liệu, đo trên phần model chưa từng thấy. |
| **Reproducible** | Cùng code, cùng dữ liệu, cùng môi trường thì ra cùng output. |

## 1. Tạo project và môi trường riêng

**Input.** Thư mục rỗng `churn/` có đúng một file dữ liệu `customers.csv`. Mỗi dòng là một khách hàng: số lượt ghé trong tháng, số ticket hỗ trợ, và khách đó đã rời đi hay chưa.

```text
id,visits,tickets,churned
1,22,0,0
2,3,4,1
3,18,1,0
4,5,3,1
5,25,0,0
6,4,5,1
7,9,3,0
8,14,1,1
9,20,1,0
10,6,4,1
```

**Code.** Chạy các lệnh sau trong `churn/`:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -c "import sys; print(sys.version.split()[0], sys.prefix != sys.base_prefix)"
python -m pip freeze > requirements.txt
wc -l requirements.txt
```

**Output:**

```text
3.13.12 True
0 requirements.txt
```

**Để ý:** `True` nghĩa là Python đang chạy từ `.venv`, không phải Python của hệ thống. File requirements có 0 dòng vì pipeline bên dưới chỉ dùng thư viện chuẩn. Cứ commit file này. Hôm nào cài package, `pip freeze` sẽ ghi vào đó.

## 2. Đọc dữ liệu và chia train/test bằng seed cố định

**Code.** Lưu thành `pipeline.py`:

```python
import csv
import random

SEED = 42          # one place, first lines of the file
TEST_SHARE = 0.3

# 1. Load: every value arrives as a string, so convert on purpose
with open("customers.csv", newline="") as f:
    rows = [{k: int(v) for k, v in r.items()} for r in csv.DictReader(f)]

# 2. Split with a private, seeded random generator
rng = random.Random(SEED)
ids = [r["id"] for r in rows]
rng.shuffle(ids)
n_test = round(len(ids) * TEST_SHARE)
test_ids = set(ids[:n_test])
train = [r for r in rows if r["id"] not in test_ids]
test = [r for r in rows if r["id"] in test_ids]
print("train ids:", sorted(r["id"] for r in train))
print("test ids: ", sorted(r["id"] for r in test))
```

**Output:**

```text
train ids: [1, 2, 5, 6, 7, 9, 10]
test ids:  [3, 4, 8]
```

**Để ý:** `random.Random(SEED)` là bộ sinh số riêng của script này. Không thư viện nào khác chạm vào nó được, nên lần nào cũng đúng 3 khách đó rơi vào tập test.

## 3. Học trên train, chấm điểm trên test

Model ở đây chỉ có hai bước mà vẫn "học". Lấy trung bình feature của từng nhóm trên các dòng train. Dòng test nào gần trung bình của nhóm nào thì gán nhãn nhóm đó.

**Code.** Thêm vào cuối `pipeline.py`:

```python
# 3. Feature + model: one centroid per class, learned from train only
def features(r):
    return (r["visits"], r["tickets"])

def centroid(group):
    xs = [features(r) for r in group]
    return tuple(round(sum(col) / len(col), 2) for col in zip(*xs))

centroids = {label: centroid([r for r in train if r["churned"] == label])
             for label in (0, 1)}
print("centroids:", centroids)

def predict(r):
    x = features(r)
    dist = {label: sum((a - b) ** 2 for a, b in zip(x, c))
            for label, c in centroids.items()}
    return min(dist, key=dist.get)

# 4. Evaluate on rows the model never saw
hits = 0
for r in test:
    p = predict(r)
    hits += p == r["churned"]
    print(f"  id={r['id']} visits={r['visits']} tickets={r['tickets']} "
          f"-> predicted {p}, actual {r['churned']}")
print(f"accuracy: {hits}/{len(test)} = {hits / len(test):.2f}")
```

**Output:**

```text
train ids: [1, 2, 5, 6, 7, 9, 10]
test ids:  [3, 4, 8]
centroids: {0: (19.0, 1.0), 1: (4.33, 4.33)}
  id=3 visits=18 tickets=1 -> predicted 0, actual 0
  id=4 visits=5 tickets=3 -> predicted 1, actual 1
  id=8 visits=14 tickets=1 -> predicted 0, actual 1
accuracy: 2/3 = 0.67
```

**Để ý:** khách số 8 ghé nhiều, ít phàn nàn, vậy mà vẫn bỏ đi. Model đoán sai khách này. Đó là cái sai thật. Bạn chỉ dám gọi nó là "thật" khi con số không tự nhảy giữa các lần chạy.

## 4. Chứng minh: chạy hai lần, một output

**Code.**

```bash
python pipeline.py > run1.txt
python pipeline.py > run2.txt
cmp run1.txt run2.txt && echo "identical"
sha256sum run1.txt run2.txt | cut -c1-16,65-
```

**Output:**

```text
identical
4086cd8aeb1f5875  run1.txt
4086cd8aeb1f5875  run2.txt
```

**Để ý:** `cmp` không in gì khi hai file khớp nhau, nên chữ `identical` là do `&&` in ra. Hai hash bằng nhau là bằng chứng để dán vào pull request.

## Lỗi hay gặp: shuffle bằng bộ sinh số dùng chung

Bỏ dòng `rng` rồi gọi thẳng `random.shuffle` trông có vẻ vô hại:

```python
ids = [r["id"] for r in rows]
random.shuffle(ids)        # BUG: global generator, no seed
```

**Output** (cùng một file, chạy ba lần):

```text
accuracy: 1/3 = 0.33
accuracy: 2/3 = 0.67
accuracy: 2/3 = 0.67
```

```mermaid
flowchart LR
  P["pipeline.py"] -- "random.Random(42)" --> S["lần 1: 0.67<br/>lần 2: 0.67<br/>hash 4086cd8a… cả hai lần"]
  P -- "random.shuffle, không seed" --> U["lần 1: 0.33<br/>lần 2: 0.67<br/>lần 3: 0.67"]
```

**Cách sửa:** tạo một `random.Random(SEED)` ở đầu file, truyền nó cho mọi bước cần ngẫu nhiên. Khi đó điểm số đổi thì chỉ có thể do code hoặc dữ liệu đổi, không phải do may rủi.

## Bước tiếp theo: stack thật, vẫn kỷ luật cũ

Mỗi mảnh stdlib ở trên đều có bản tương ứng trong thư viện. Cài chúng trong venv và ghim version ngay:

```bash
python -m pip install numpy==2.5.5 pandas==3.1.2 scikit-learn==1.10.0
python -m pip freeze > requirements.txt
```

| Trong bài này | Khi dùng thư viện |
|---|---|
| `csv.DictReader` + `int(v)` | `pandas.read_csv("customers.csv")` |
| `random.Random(42).shuffle` | `train_test_split(..., random_state=42)` |
| tuple và `zip` | mảng `numpy` |
| vòng lặp tính centroid | `sklearn.neighbors.NearestCentroid` |

Đổi xong thì chạy lại bài kiểm tra hai lần. Hash vẫn khớp nghĩa là project vẫn reproducible.

## Tóm tắt

- Mỗi project một venv. Cài package xong là chạy `pip freeze > requirements.txt`.
- Một bộ sinh số có seed, tạo ở đầu file, dùng cho mọi bước ngẫu nhiên.
- Bằng chứng là chạy hai lần, `cmp` khớp, hash trùng. Câu "máy em chạy được" không tính.

**Thử ngay:** đổi `TEST_SHARE` thành `0.5`. Đoán trước sẽ in ra bao nhiêu test id, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Bạn đặt `SEED = 7`. Lần chạy 1 và lần chạy 2 còn khớp nhau không? Accuracy còn là 0.67 không?
2. Đồng nghiệp clone repo về và ra điểm số khác. Bạn so hai thứ gì trước?

<details><summary>Xem đáp án</summary>

1. Hai lần chạy vẫn khớp nhau, vì seed vẫn cố định. Accuracy thì có thể đổi, vì seed khác chọn ra các dòng test khác. Với seed 7, test id là `[2, 4, 9]` và accuracy là `3/3 = 1.00`.
2. Trước hết là version Python và `requirements.txt`, sau đó là seed và file dữ liệu. Phần lớn trường hợp "cùng code mà khác điểm" là do khác version package hoặc khác file CSV.

</details>

**Đọc thêm:** vectorization trong numpy, nghi thức soi dữ liệu bẩn bằng pandas, và kỷ luật dùng notebook sẽ có bài riêng. Pipeline của scikit-learn để chặn leakage cũng vậy.

*Tiếp theo — Phần 4: ML fundamentals: tận mắt thấy overfitting.*
