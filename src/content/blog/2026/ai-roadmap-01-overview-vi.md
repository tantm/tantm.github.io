---
title: 'Lộ trình AI Engineer: model là một hàm có những con số bạn chỉnh'
description: 'Mở đầu series AI Engineer bằng cách tự train model nhỏ nhất có thể: một con số, năm điểm dữ liệu, một bảng loss bạn tự in ra. Sau đó xem ý tưởng này dẫn tới đâu qua từng phần. Python thuần, có output thật ở từng bước.'
date: 2026-07-27
category: AI
tags: [ai-roadmap, ai-engineer, career, llm]
lang: vi
translationKey: ai-roadmap-01
series: ai-roadmap
part: 1
cover: images/ai-roadmap.png
runnable: true
---

Mọi model AI, từ bộ lọc spam tới LLM, đều là một hàm chứa vài con số người ta đã chỉnh sẵn. Bài này tự tay chỉnh một con số như vậy bằng Python thuần, rồi xem bản đồ 14 phần của series. Chỉ cần Python cơ bản.

## Bạn sẽ dựng được gì

Một script thử nhiều giá trị cho một con số, chấm điểm từng lần thử, rồi giữ lại giá trị tốt nhất:

```text
   w    loss
 0.5  24.892
 1.0  11.102
 1.5   2.812
 2.0   0.022
 2.5   2.732
…
best w: 2.0
cost of a 6 kg parcel: 12.0
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa |
|---|---|
| **Model** | Một hàm nhận input, trả ra dự đoán, ví dụ `cost = w * kg`. |
| **Parameter** | Con số trong model mà training sẽ thay đổi. |
| **Loss** | Một con số cho biết model sai bao nhiêu. Bằng 0 là khớp hoàn toàn. |
| **Training** | Đổi parameter cho tới khi loss nhỏ nhất có thể. |

## 1. Model là một hàm có một con số bên trong

**Input.** Một shop nhỏ ghi cân nặng từng gói hàng và phí ship:

| cân nặng kg (x) | phí ship $ (y) |
|---|---|
| 1 | 2.1 |
| 2 | 3.9 |
| 3 | 6.2 |
| 4 | 7.8 |
| 5 | 10.1 |

**Code.** Lưu thành `model.py`. Cả model chỉ có một dòng `w * x`. Loss là mean squared error: bình phương từng lần lệch, rồi lấy trung bình.

```python
# parcel weight in kg (x) -> shipping cost in dollars (y)
xs = [1, 2, 3, 4, 5]
ys = [2.1, 3.9, 6.2, 7.8, 10.1]

def predict(x, w):
    return w * x            # the whole model: one number, w

def loss(w):
    errors = [predict(x, w) - y for x, y in zip(xs, ys)]
    return sum(e * e for e in errors) / len(xs)   # mean squared error

print("w=1 predicts:", [predict(x, 1) for x in xs])
print("real costs  :", ys)
print("loss at w=1 :", round(loss(1), 3))
```

**Output:**

```text
w=1 predicts: [1, 2, 3, 4, 5]
real costs  : [2.1, 3.9, 6.2, 7.8, 10.1]
loss at w=1 : 11.102
```

Lần đoán đó vẽ thành luồng, kèm số thật:

```mermaid
flowchart LR
  A["kg: 1, 2, 3, 4, 5"] -- "w = 1" --> B["dự đoán: 1, 2, 3, 4, 5"]
  B -- "trừ phí thật 2.1 … 10.1" --> C["lệch: -1.1, -1.9, -3.2, -3.8, -5.1"]
  C -- "bình phương, lấy trung bình" --> D["loss 11.102"]
```

**Để ý:** dự đoán nào cũng thấp hơn thực tế, nghĩa là `w=1` còn nhỏ. Loss gom năm lần lệch thành một con số để so sánh.

## 2. Thử nhiều giá trị, giữ cái tốt nhất

**Code.** Thêm vào `model.py`. Hàm `search()` trả về giá trị có loss thấp nhất.

```python
def search(candidates):
    print("   w    loss")
    for w in candidates:
        print(f"{w:4.1f}  {loss(w):6.3f}")
    best = min(candidates, key=loss)
    print("best w:", best)
    return best

best = search([0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5])
```

**Output** (chỉ các dòng mới):

```text
   w    loss
 0.5  24.892
 1.0  11.102
 1.5   2.812
 2.0   0.022
 2.5   2.732
 3.0  10.942
 3.5  24.652
best w: 2.0
```

Vẽ bảng này lên sẽ thấy một thung lũng:

```mermaid
xychart-beta
  title "Loss theo từng giá trị w"
  x-axis "w" ["0.5", "1.0", "1.5", "2.0", "2.5", "3.0", "3.5"]
  y-axis "loss" 0 --> 26
  line [24.892, 11.102, 2.812, 0.022, 2.732, 10.942, 24.652]
```

**Để ý:** loss giảm dần, chạm đáy ở `w=2.0`, rồi tăng lại. Training chính là đi tìm đáy của thung lũng này.

## 3. Thu hẹp khoảng thử, rồi dùng model

**Code.** Thêm:

```python
print("--- zoom in ---")
best = search([round(1.8 + i / 10, 1) for i in range(5)])
print("cost of a 6 kg parcel:", round(predict(6, best), 2))
```

**Output** (chỉ các dòng mới):

```text
--- zoom in ---
   w    loss
 1.8   0.478
 1.9   0.140
 2.0   0.022
 2.1   0.124
 2.2   0.446
best w: 2.0
cost of a 6 kg parcel: 12.0
```

**Để ý:** model báo phí cho gói 6 kg, cân nặng chưa từng có trong dữ liệu. Học từ dòng đã biết, đoán dòng mới.

## 4. Cùng ý tưởng đó, nhưng nhiều con số hơn

Model thật cũng làm y vậy, với nhiều parameter hơn hẳn.

**Code.** Thêm:

```python
print("--- guesses needed, 10 values per parameter ---")
for name, n_params in [("this lesson", 1), ("Part 2 line", 2),
                       ("small network", 1_000), ("small LLM", 1_000_000_000)]:
    if n_params < 10:
        shown = f"{10 ** n_params:,} guesses"
    else:
        shown = f"a {n_params + 1:,}-digit number of guesses"
    print(f"{name:13s} {n_params:>13,} params -> {shown}")
```

**Output** (chỉ các dòng mới):

```text
--- guesses needed, 10 values per parameter ---
this lesson               1 params -> 10 guesses
Part 2 line               2 params -> 100 guesses
small network         1,000 params -> a 1,001-digit number of guesses
small LLM     1,000,000,000 params -> a 1,000,000,001-digit number of guesses
```

**Để ý:** mỗi parameter thêm vào nhân số lần thử lên 10. Phần 2 thay cách đoán mò bằng gradient descent: hỏi "đường nào là xuống dốc?" rồi dời mọi parameter cùng lúc.

## Lỗi hay gặp: khoảng thử không chứa đáy

Nếu giá trị tốt nhất nằm ngoài danh sách thử, search vẫn trả về một kết quả. Kết quả đó sai.

**Code.** Thêm:

```python
search([3.0, 4.0, 5.0, 6.0])
```

**Output:**

```text
   w    loss
 3.0  10.942
 4.0  43.862
 5.0  98.782
 6.0  175.702
best w: 3.0
```

**Cách sửa:** nếu giá trị tốt nhất là phần tử đầu hoặc cuối danh sách, hãy nới rộng khoảng thử. Đáy thung lũng nằm phía sau mép đó.

## Bản đồ: mỗi phần cho bạn cái gì

| Phần | Tên bài | Làm xong bạn có |
|---|---|---|
| 1 | Lộ trình AI Engineer: model là một hàm có những con số bạn chỉnh | Một parameter, chỉnh bằng cách thử. |
| 2 | Toán tối thiểu cho ML: tự viết gradient descent để fit một đường thẳng | Vòng lặp tự đi xuống dốc. |
| 3 | Python ML stack: cùng seed, cùng điểm số, chạy bao nhiêu lần cũng vậy | Điểm số giống nhau mọi lần chạy. |
| 4 | ML fundamentals: tận mắt thấy overfitting | Tập test vạch mặt model học thuộc. |
| 5 | Deep learning với PyTorch, thực dụng | Vòng lặp PyTorch, autograd tính gradient. |
| 6 | Transformer & attention, giải ảo | Ý tưởng attention phía sau LLM. |
| 7 | LLM hoạt động thế nào: token, context, sampling | Token, giới hạn context, temperature. |
| 8 | Prompt engineering như một kỷ luật kỹ thuật | Prompt có version, có test. |
| 9 | RAG: làm Retrieval-Augmented Generation tử tế | Trả lời từ tài liệu của chính bạn. |
| 10 | AI Agents: tool use, planning, orchestration | Model gọi tool trong một vòng lặp. |
| 11 | Fine-tuning & LoRA: khi prompt không còn đủ | Khi nào tuning thắng một prompt tốt hơn. |
| 12 | Evals & observability cho LLM apps | Tập test chứng minh thay đổi có ích. |
| 13 | LLMOps: serving, cost & latency | Cost và latency của từng request. |
| 14 | Senior AI Engineer: kiến trúc, security, trách nhiệm | Thiết kế chống được prompt injection. |

Phần 2–7 giải thích model chạy thế nào. Phần 8–14 xây sản phẩm trên model người khác đã train, tức việc hằng ngày của AI Engineer.

## Tóm tắt

- Model là một hàm có parameter. Ở bài này là `w * x` với đúng một parameter.
- Loss chấm điểm một lần đoán. Training đi tìm parameter cho loss thấp nhất.
- Thử từng giá trị chạy ổn với 1 parameter, bó tay với hàng triệu. Phần 2 xử lý chuyện đó.

**Thử ngay:** đổi phí ship cuối từ `10.1` thành `15.0`. Đoán `w` tốt nhất tăng hay giảm, rồi chạy search.

## Tự kiểm tra

1. Ở `w=2.5` loss là 2.732. Lúc đó dự đoán phần lớn cao hơn hay thấp hơn thực tế?
2. Search trả về đúng phần tử cuối danh sách thử. Làm gì tiếp?
3. Vì sao không train được LLM bằng cách thử từng giá trị như bài này?

<details><summary>Xem đáp án</summary>

1. Cao hơn. Ở `w=2.0` dự đoán đã khớp, nên `w` lớn hơn sẽ vượt mọi mức phí thật.
2. Nới khoảng thử qua khỏi mép đó rồi search lại. Đáy thật nhiều khả năng nằm ngoài danh sách.
3. LLM có hàng tỷ parameter. Mỗi cái thử 10 giá trị thì số lần thử dài hơn một tỷ chữ số. Gradient descent dời mọi parameter cùng lúc nên không cần thử.

</details>

**Đọc thêm:** AI Engineer khác Data Scientist và ML Engineer ở đâu, và năm 2026 chưa cần học gì, sẽ có bài ngắn riêng.

*Tiếp theo — Phần 2: Toán tối thiểu cho ML: tự viết gradient descent để fit một đường thẳng.*
