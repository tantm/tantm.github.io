---
title: 'ML fundamentals: tận mắt thấy overfitting'
description: 'Chia 30 đơn giao hàng giả thành train và test, fit một đường thẳng và một model học thuộc lòng, rồi xem model học thuộc đạt 0.00 trên train nhưng thua trên test. Python thuần, có output thật ở từng bước.'
date: 2026-07-30
category: AI
tags: [ai-roadmap, ml, evals]
lang: vi
translationKey: ai-roadmap-04
series: ai-roadmap
cover: images/s03-p04-hero.png
part: 4
runnable: true
---

Một model đúng tuyệt đối trên dữ liệu train vẫn có thể vô dụng. Bài này cho thấy tận mắt chuyện đó, với khoảng 40 dòng Python thuần. Yêu cầu: biết Python cơ bản. Ý "fit một đường thẳng" ở Phần 2 có ích, nhưng không bắt buộc.

## Bạn sẽ dựng được gì

Một script train hai model trên cùng bộ dữ liệu giao hàng. Script in sai số của từng model trên các dòng đã học và trên các dòng chưa từng thấy:

```text
line      train MAE  2.85 | test MAE  4.00
memorizer train MAE  0.00 | test MAE  4.92
```

Model học thuộc lòng đúng hết trên train nhưng sai nhiều hơn trên test. Đó chính là overfitting.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Train set** | Các dòng model được phép học. |
| **Test set** | Các dòng giấu đi khi train, chỉ dùng để chấm điểm model. |
| **MAE** | Mean absolute error: trung bình model đoán lệch bao nhiêu phút. |
| **Overfitting** | Model học luôn cả nhiễu của dữ liệu train, nên đoán dòng mới kém đi. |
| **Generalization** | Đoán tốt trên dữ liệu chưa từng thấy. Đây là điểm số duy nhất có giá trị. |

## 1. Tạo 30 đơn giao hàng, giấu đi 10 đơn

**Input.** Một shop nhỏ ghi lại quãng đường và thời gian giao của từng đơn. Quy luật thật là `10 + 3 * km` phút, cộng thêm nhiễu ngẫu nhiên do kẹt xe. Model không biết quy luật này và chỉ thấy các dòng dữ liệu.

```mermaid
flowchart LR
  A["30 đơn giao hàng<br/>km=4.8 → 25.4 phút<br/>km=2.9 → 19.2 phút<br/>…"] -- "random.shuffle, seed 7" --> B["train: 20 dòng<br/>model học ở đây"]
  A -- "10 dòng cuối" --> C["test: 10 dòng<br/>giấu tới lúc chấm điểm"]
  B -- "fit" --> M[model]
  M -- "chấm trên train" --> R1["train MAE"]
  C -- "chấm trên test" --> R2["test MAE"]
```

**Code.** Lưu thành file `overfit.py`:

```python
import random

random.seed(7)
rows = []
for i in range(30):
    km = round(random.uniform(1, 10), 1)
    minutes = round(10 + 3 * km + random.gauss(0, 4), 1)   # true rule + noise
    rows.append((km, minutes))

random.shuffle(rows)
train, test = rows[:20], rows[20:]
print("train:", len(train), "rows | test:", len(test), "rows")
for km, minutes in train[:4]:
    print(f"  km={km:<4} minutes={minutes}")
```

**Output:**

```text
train: 20 rows | test: 10 rows
  km=4.8  minutes=25.4
  km=2.9  minutes=19.2
  km=1.7  minutes=19.8
  km=5.1  minutes=23.1
```

**Để ý:** đơn 1.7 km lại giao lâu hơn đơn 2.9 km. Đó là nhiễu. Model tốt sẽ bỏ qua chi tiết này, model kém thì chép theo.

## 2. Model ít tham số: một đường thẳng

**Code.** Thêm vào `overfit.py`. Đường thẳng chỉ học hai con số là intercept và slope, theo công thức least squares.

```python
def mae(model, data):
    return sum(abs(model(km) - minutes) for km, minutes in data) / len(data)

# Simple model: one straight line, 2 numbers learned
n = len(train)
mx = sum(km for km, _ in train) / n
my = sum(m for _, m in train) / n
slope = (sum((km - mx) * (m - my) for km, m in train)
         / sum((km - mx) ** 2 for km, _ in train))
intercept = my - slope * mx
line = lambda km: intercept + slope * km
print(f"line: minutes = {intercept:.1f} + {slope:.2f} * km")
print(f"line      train MAE {mae(line, train):5.2f} | test MAE {mae(line, test):5.2f}")
```

**Output:**

```text
line: minutes = 12.8 + 2.64 * km
line      train MAE  2.85 | test MAE  4.00
```

**Để ý:** quy luật học được `12.8 + 2.64 * km` khá gần quy luật thật `10 + 3 * km`. Sai số train và test chênh nhau khoảng một phút. Mức chênh này là bình thường.

## 3. Model học thuộc lòng: chép đáp án của dòng gần nhất

**Code.** Thêm vào. Với quãng đường bất kỳ, model này trả về đáp án của dòng train gần nhất. Về bản chất, đây là một bảng tra cứu.

```python
# Memorizing model: copy the answer of the closest training row
def memorizer(km):
    nearest = min(train, key=lambda row: abs(row[0] - km))
    return nearest[1]

print(f"memorizer train MAE {mae(memorizer, train):5.2f} | test MAE {mae(memorizer, test):5.2f}")
```

**Output:**

```text
memorizer train MAE  0.00 | test MAE  4.92
```

**Để ý:** trên train đạt 0.00, vì dòng train nào cũng tìm thấy chính mình. Trên các dòng bị giấu, model này lệch nhiều hơn đường thẳng gần một phút. Model đã học thuộc cả nhiễu lẫn quy luật.

## 4. Vặn núm từ học thuộc sang lấy trung bình

**Code.** Thêm vào. Thay vì chép 1 dòng gần nhất, model lấy trung bình `k` dòng gần nhất. `k=1` chính là model học thuộc. `k=20` lấy trung bình mọi dòng train, nên quãng đường nào cũng ra cùng một con số.

```python
# Turn the knob: average the k closest training rows
def knn(k):
    def predict(km):
        closest = sorted(train, key=lambda row: abs(row[0] - km))[:k]
        return sum(m for _, m in closest) / k
    return predict

print(" k | train MAE | test MAE | gap")
for k in (1, 3, 5, 10, 20):
    tr, te = mae(knn(k), train), mae(knn(k), test)
    print(f"{k:2} | {tr:9.2f} | {te:8.2f} | {te - tr:4.2f}")
```

**Output:**

```text
 k | train MAE | test MAE | gap
 1 |      0.00 |     4.92 | 4.92
 3 |      2.90 |     4.65 | 1.75
 5 |      3.02 |     4.68 | 1.66
10 |      3.18 |     5.40 | 2.23
20 |      5.71 |     7.65 | 1.94
```

```mermaid
xychart-beta
  title "MAE theo k (đường dưới: train, đường trên: test)"
  x-axis "số láng giềng k" ["1", "3", "5", "10", "20"]
  y-axis "MAE (phút)" 0 --> 8
  line [0.00, 2.90, 3.02, 3.18, 5.71]
  line [4.92, 4.65, 4.68, 5.40, 7.65]
```

**Để ý:** hai kiểu hỏng nằm ở hai đầu bảng. Ở `k=1`, train hoàn hảo còn khoảng chênh rất lớn: overfitting. Ở `k=20`, cả hai sai số đều cao: underfitting, model quá thô nên không nhận ra quãng đường có ảnh hưởng.

## Lỗi hay gặp: chọn model theo điểm train

**Code.** Thêm vào. Đoạn này so ba model và giữ model có sai số thấp nhất, một lần theo train, một lần theo test.

```python
models = {"line": line, "memorizer": memorizer, "knn k=5": knn(5)}
best_on_train = min(models, key=lambda name: mae(models[name], train))   # BUG
best_on_test = min(models, key=lambda name: mae(models[name], test))
print("picked by train MAE:", best_on_train)
print("picked by test MAE: ", best_on_test)
```

**Output:**

```text
picked by train MAE: memorizer
picked by test MAE:  line
```

**Cách sửa:** chỉ chấm model trên những dòng model chưa học. Sai số train luôn ưu ái model học thuộc giỏi nhất.

## Tóm tắt

- Chia dữ liệu trước tiên. Dòng test được giấu cho tới lúc chấm điểm.
- Đặt sai số train và test cạnh nhau. Chênh lớn là overfitting. Cả hai đều cao là underfitting.
- Điểm train tuyệt đối là dấu hiệu cần cảnh giác.

**Thử ngay:** đổi `random.gauss(0, 4)` thành `random.gauss(0, 0.5)` (gần như không có nhiễu). Đoán trước: model học thuộc có còn thua đường thẳng không? Sau đó chạy để kiểm tra.

## Tự kiểm tra

1. Một model có train MAE 0.4 và test MAE 9.1. Chẩn đoán là gì?
2. Vì sao `k=20` cho cùng một đáp án cho đơn 1 km và đơn 10 km?
3. Bạn thử 50 giá trị `k` và giữ giá trị có test MAE tốt nhất. Con số test đó còn trung thực không?

<details><summary>Xem đáp án</summary>

1. Overfitting. Model đã học thuộc các dòng train, kể cả nhiễu, nên không generalize được. Hãy dùng model ít tham số hơn hoặc thêm dữ liệu.
2. Train chỉ có 20 dòng, nên `k=20` lấy trung bình toàn bộ cho mọi câu hỏi. Quãng đường không còn làm đổi đáp án, đó là underfitting.
3. Không. Chọn giữa 50 lần thử theo điểm test là đang fit test set bằng tay. Hãy giữ một validation set riêng (hoặc dùng cross-validation) để tune, và chỉ chấm test set một lần ở cuối.

</details>

**Đọc thêm:** baseline "đoán bừa", precision và recall cùng ngưỡng quyết định, và cross-validation sẽ có bài riêng ở phần sau của series. Leakage, thứ làm khoảng chênh train/test trông khoẻ mạnh giả tạo, đã nói ở Phần 3.

*Tiếp theo — Phần 5: Deep learning với PyTorch, thực dụng.*
