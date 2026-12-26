---
title: 'Toán tối thiểu cho ML: tự viết gradient descent để fit một đường thẳng'
description: 'Fit một đường thẳng qua 5 điểm dữ liệu bằng gradient descent tự viết, khoảng 40 dòng Python thuần. Vector, dot product và đạo hàm xuất hiện đúng chỗ code cần, có output thật ở từng bước.'
date: 2026-07-28
category: AI
tags: [ai-roadmap, math, ml]
lang: vi
translationKey: ai-roadmap-02
series: ai-roadmap
cover: images/s03-p02-hero.png
part: 2
---

Model nào cũng học theo cùng một cách, từ đường thẳng tới LLM: đoán, đo sai bao nhiêu, rồi bước xuống dốc. Bài này viết vòng lặp đó bằng tay, chỉ dùng Python thuần, không cần thư viện. Yêu cầu: biết Python cơ bản, không cần nền toán đại học.

## Bạn sẽ dựng được gì

Một script bắt đầu từ một dự đoán rất tệ rồi tự tìm ra đường thẳng nằm sau 5 điểm dữ liệu. Phần cuối output trông như sau:

```text
step   0  w= 0.000  b= 0.000  loss=57.0000
step   1  w= 2.500  b= 0.700  loss=1.9400
step   2  w= 2.040  b= 0.580  loss=0.0932
…
step 300  w= 2.001  b= 0.998  loss=0.0000
orders if open 6 hours: 13.0
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Vector** | Một dãy số, ví dụ `[2, 1]`. |
| **Dot product** | Nhân hai vector theo từng vị trí rồi cộng lại: `[2, 1]·[3, 4] = 6 + 4 = 10`. |
| **Loss** | Một con số cho biết model sai nhiều hay ít. Bằng 0 là đúng hoàn toàn. |
| **Gradient** | Độ dốc của loss theo từng tham số: phía nào là lên dốc, và dốc cỡ nào. |
| **Learning rate** | Độ dài mỗi bước khi đi xuống dốc. |

## 1. Chấm điểm một dự đoán bằng dot product

**Input.** Một cửa hàng nhỏ ghi lại số giờ mở cửa và số đơn hàng nhận được trong ngày:

| số giờ mở cửa (x) | số đơn (y) |
|---|---|
| 1 | 3 |
| 2 | 5 |
| 3 | 7 |
| 4 | 9 |
| 5 | 11 |

Model là một đường thẳng: `orders = w * hours + b`. Train model nghĩa là đi tìm `w` và `b`.

**Code.** Lưu thành file `model.py`. Giá trị dự đoán là dot product của `[x, 1]` với `[w, b]`. Loss là mean squared error, và nó cũng là một dot product: vector sai số nhân với chính nó.

```python
# hours a shop stays open (x) -> orders that day (y)
xs = [1, 2, 3, 4, 5]
ys = [3, 5, 7, 9, 11]

def dot(a, b):
    return sum(ai * bi for ai, bi in zip(a, b))

def predict(x, w, b):
    return dot([x, 1], [w, b])      # w*x + b*1

def loss(w, b):
    errors = [predict(x, w, b) - y for x, y in zip(xs, ys)]
    return dot(errors, errors) / len(xs)   # mean squared error

print("dot([2, 1], [3, 4]) =", dot([2, 1], [3, 4]))
print("start w=0, b=0 -> loss", loss(0, 0))
for w in [0, 1, 2, 3, 4]:
    print(f"w={w}, b=1 -> loss {loss(w, 1)}")
```

**Output:**

```text
dot([2, 1], [3, 4]) = 10
start w=0, b=0 -> loss 57.0
w=0, b=1 -> loss 44.0
w=1, b=1 -> loss 11.0
w=2, b=1 -> loss 0.0
w=3, b=1 -> loss 11.0
w=4, b=1 -> loss 44.0
```

Vẽ năm giá trị loss này lên sẽ thấy một thung lũng:

```mermaid
xychart-beta
  title "Loss theo từng giá trị w, giữ b = 1"
  x-axis "w" ["0", "1", "2", "3", "4"]
  y-axis "loss" 0 --> 50
  line [44, 11, 0, 11, 44]
```

**Để ý:** loss thấp nhất ở `w=2` và tăng dần về hai phía. Training chính là đi tìm đáy thung lũng này mà không phải thử hết mọi giá trị.

## 2. Tìm xem phía nào là xuống dốc

Có 2 tham số thì đã khó vẽ hết mọi dự đoán. Model thật có tới hàng tỷ tham số. Vì vậy chỉ cần hỏi một câu tại chỗ: nhích `w` thêm một chút thì loss tăng hay giảm? Tỷ lệ đó là **đạo hàm** (derivative). Gộp đạo hàm theo `w` và theo `b` lại thành gradient.

**Code.** Thêm vào `model.py`. Hàm đầu đo độ dốc bằng cách nhích thử. Hàm thứ hai dùng công thức, và công thức đó lại là một dot product.

```python
def slope_by_nudging(w, b, h=0.0001):
    dw = (loss(w + h, b) - loss(w, b)) / h
    db = (loss(w, b + h) - loss(w, b)) / h
    return dw, db

def gradient(w, b):
    errors = [predict(x, w, b) - y for x, y in zip(xs, ys)]
    dw = 2 * dot(errors, xs) / len(xs)
    db = 2 * sum(errors) / len(xs)
    return dw, db

print("nudging :", [round(v, 2) for v in slope_by_nudging(0, 0)])
print("formula :", gradient(0, 0))
```

**Output** (chỉ các dòng mới):

```text
nudging : [-50.0, -14.0]
formula : (-50.0, -14.0)
```

**Để ý:** cả hai độ dốc đều âm. Loss giảm khi `w` và `b` tăng, nên muốn xuống dốc thì phải tăng cả hai. Công thức cho đúng kết quả của cách nhích thử. Các thư viện như PyTorch tự động tính phần này.

## 3. Đi xuống dốc từng bước một

Mỗi bước dùng lại mọi thứ ở trên. Đây là bước đầu tiên với số liệu thật:

```mermaid
flowchart LR
  A["w=0, b=0"] -- "dự đoán 5 điểm" --> B["sai số<br/>-3, -5, -7, -9, -11"]
  B -- "dot(sai số, sai số) / 5" --> C["loss 57.0"]
  B -- "gradient" --> D["dw=-50, db=-14"]
  D -- "w - 0.05 × dw<br/>b - 0.05 × db" --> E["w=2.5, b=0.7<br/>loss 1.94"]
```

**Code.** Thêm vòng lặp training:

```python
def train(lr, steps, every):
    w, b = 0.0, 0.0
    for step in range(steps + 1):
        if step < 3 or step % every == 0:
            print(f"step {step:3d}  w={w:6.3f}  b={b:6.3f}  loss={loss(w, b):.4f}")
        dw, db = gradient(w, b)
        w, b = w - lr * dw, b - lr * db   # step downhill
    return w, b

w, b = train(lr=0.05, steps=300, every=50)
print("orders if open 6 hours:", round(predict(6, w, b), 2))
```

**Output** (chỉ các dòng mới):

```text
step   0  w= 0.000  b= 0.000  loss=57.0000
step   1  w= 2.500  b= 0.700  loss=1.9400
step   2  w= 2.040  b= 0.580  loss=0.0932
step  50  w= 2.049  b= 0.823  loss=0.0057
step 100  w= 2.021  b= 0.925  loss=0.0010
step 150  w= 2.009  b= 0.968  loss=0.0002
step 200  w= 2.004  b= 0.986  loss=0.0000
step 250  w= 2.002  b= 0.994  loss=0.0000
step 300  w= 2.001  b= 0.998  loss=0.0000
orders if open 6 hours: 13.0
```

**Để ý:** riêng bước đầu đã xoá 97% loss, các bước sau chỉ mài giũa thêm. Script tự tìm ra `w=2, b=1`. Giờ script dự đoán luôn cả một ngày chưa từng có trong dữ liệu.

## Lỗi hay gặp: learning rate quá lớn

Bước dài hơn nghe có vẻ nhanh hơn. Nhưng quá một ngưỡng nào đó, mỗi bước sẽ nhảy qua thung lũng và đáp xuống chỗ cao hơn ở sườn bên kia.

**Code.** Thêm:

```python
print("--- learning rate 0.2 ---")
train(lr=0.2, steps=6, every=1)
```

**Output:**

```text
--- learning rate 0.2 ---
step   0  w= 0.000  b= 0.000  loss=57.0000
step   1  w=10.000  b= 2.800  loss=793.6400
step   2  w=-27.360  b=-7.520  loss=11055.5792
step   3  w=112.048  b=31.120  loss=154011.2743
…
step   6  w=-5714.985  b=-1582.806  loss=416359144.1190
```

**Cách sửa:** nếu loss cứ tăng và `w` đổi dấu sau mỗi bước, hãy giảm learning rate. Thử chia cho 10 trước.

## Tóm tắt

- Giá trị dự đoán là dot product của vector input với vector tham số.
- Gradient chỉ cho từng tham số biết phía nào là xuống dốc. Muốn kiểm tra thì nhích thử.
- Training là một vòng lặp: dự đoán, tính loss, bước ngược hướng gradient. Learning rate quyết định độ dài bước.

**Thử ngay:** đặt `lr=0.01`, đoán loss ở step 300 trước khi chạy. Lớn hơn hay nhỏ hơn so với `0.05`?

## Tự kiểm tra

1. Tại `w=3, b=1`, loss là 11. Độ dốc theo `w` ở đó dương hay âm?
2. Một lần train cho thấy loss giảm đều suốt một tiếng, rồi đột ngột vọt lên những con số khổng lồ. Bạn chỉnh gì đầu tiên?
3. Bước 1 thử từng giá trị `w`. Vì sao model thật lại cần gradient thay vì làm như vậy?

<details><summary>Xem đáp án</summary>

1. Dương. Loss tăng khi `w` đi từ 2 lên 3, nên bước xuống dốc sẽ làm `w` nhỏ lại.
2. Giảm learning rate. Bước quá dài sẽ nhảy vọt qua thung lũng, như lần chạy với 0.2.
3. Model thật có hàng triệu hoặc hàng tỷ tham số, không thể thử hết mọi tổ hợp. Chỉ một lần tính gradient là biết hướng xuống dốc cho mọi tham số cùng lúc.

</details>

**Đọc thêm:** matrix là nhiều dot product chạy cùng lúc, và là lõi của một layer trong neural network. Matrix, cosine similarity cho embedding, và probability khi LLM chọn token tiếp theo sẽ có bài riêng ở phần sau của series.

*Tiếp theo — Phần 3: Python ML stack: cùng seed, cùng điểm số, chạy bao nhiêu lần cũng vậy.*
