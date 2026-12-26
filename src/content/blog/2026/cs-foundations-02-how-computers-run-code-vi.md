---
title: 'Máy tính chạy code của bạn ra sao: đếm số lệnh Python thực thi'
description: 'Dùng dis xem bytecode phía sau một vòng lặp Python năm dòng, đếm từng lệnh được thực thi, và đo vì sao sum() nhanh gấp 5 lần. Chỉ dùng stdlib, mỗi bước có output thật.'
date: 2026-07-28
category: Developer
tags: [cs-foundations, computer-architecture, performance]
lang: vi
translationKey: cs-foundations-02
series: cs-foundations
part: 2
runnable: true
---

CPU không bao giờ thấy code Python. Thứ CPU chạy là một chương trình C tên là interpreter. Interpreter đọc code theo từng lệnh rất nhỏ. Bài này cho thấy tận mắt các lệnh đó, đếm chúng, rồi hiểu vì sao `sum()` nhanh hơn vòng lặp tự viết. Yêu cầu: biết Python cơ bản.

## Bạn sẽ dựng được gì

Một script đếm số lệnh mà một hàm thực thi. Với 300 giá tiền, vòng lặp tự viết chạy 1.807 lệnh. `sum()` chỉ chạy 4 lệnh, và thời gian chạy chênh nhau đúng như vậy:

```text
 300 prices →  1807 instructions
 300 prices → sum() 4 instructions
1,000,000 prices: loop 15.9 ms | sum() 3.2 ms | 5.0x
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Machine code** | Các lệnh nhị phân mà CPU chạy trực tiếp. |
| **Bytecode** | Bộ lệnh nhỏ riêng của Python, sinh ra từ source trước khi chạy. |
| **Interpreter** | Chương trình C (CPython) đọc từng lệnh bytecode và làm đúng việc lệnh đó yêu cầu. |
| **`dis`** | Module trong standard library, in ra bytecode của một hàm. |

Một dòng code đi qua những chặng sau:

```mermaid
flowchart LR
  A["Source<br/>t += p"] -- "compile một lần" --> B["Bytecode<br/>LOAD_FAST_LOAD_FAST (t, p)<br/>BINARY_OP 13 (+=)<br/>STORE_FAST (t)"]
  B -- "đọc từng lệnh" --> C["Vòng lặp interpreter<br/>(C đã compile)"]
  C -- "machine code" --> D[CPU]
```

## 1. Đọc bytecode của một vòng lặp

**Input.** Một shop có ba đơn hàng, giá là `[10, 20, 30]`.

**Code.** Lưu thành file `run_code.py`:

```python
import dis

def total(prices):
    t = 0
    for p in prices:
        t += p
    return t

prices = [10, 20, 30]
print("total:", total(prices))
dis.dis(total)
```

**Output** (Python 3.13):

```text
total: 60
  3           RESUME                   0

  4           LOAD_CONST               1 (0)
              STORE_FAST               1 (t)

  5           LOAD_FAST                0 (prices)
              GET_ITER
      L1:     FOR_ITER                 7 (to L2)
              STORE_FAST               2 (p)

  6           LOAD_FAST_LOAD_FAST     18 (t, p)
              BINARY_OP               13 (+=)
              STORE_FAST               1 (t)
              JUMP_BACKWARD            9 (to L1)

  5   L2:     END_FOR
              POP_TOP

  7           LOAD_FAST                1 (t)
              RETURN_VALUE
```

**Để ý:** cột bên trái là số dòng trong source. Từ `L1` tới `JUMP_BACKWARD` có 6 lệnh, và 6 lệnh này lặp lại với mỗi giá tiền.

Hãy đọc 6 lệnh đó như một công thức nấu ăn. `FOR_ITER` lấy giá tiếp theo, `STORE_FAST` cất nó vào `p`. `LOAD_FAST_LOAD_FAST` đưa `t` và `p` lên. `BINARY_OP` cộng hai số, `STORE_FAST` lưu lại `t`. Cuối cùng `JUMP_BACKWARD` quay về đầu vòng. Với mỗi lệnh như vậy, interpreter phải chạy nhiều lệnh machine code để giải mã lệnh và kiểm tra kiểu dữ liệu.

## 2. Đếm số lệnh thật sự được chạy

**Input.** Vẫn hàm `total()`, gọi với danh sách 3, 30 và 300 giá tiền.

**Code.** Thêm đoạn sau vào `run_code.py`. `sys.settrace` gọi hàm `tracer` trước mỗi lệnh bytecode, nhờ vậy ta đếm được.

```python
import sys

def count_ops(func, *args):
    """Run func and count every bytecode instruction it executes."""
    n = 0
    def tracer(frame, event, arg):
        nonlocal n
        frame.f_trace_opcodes = True
        if event == "opcode":
            n += 1
        return tracer
    sys.settrace(tracer)
    func(*args)
    sys.settrace(None)
    return n

for size in (3, 30, 300):
    print(f"{size:>4} prices → {count_ops(total, [10] * size):>5} instructions")
```

**Output:**

```text
   3 prices →    25 instructions
  30 prices →   187 instructions
 300 prices →  1807 instructions
```

**Để ý:** con số nào cũng bằng 6 × số phần tử + 7. Mỗi phần tử tốn 6 lệnh, cộng thêm 7 lệnh để khởi tạo và trả kết quả. Danh sách dài gấp mười thì interpreter cũng phải đi vòng gấp mười.

## 3. Giao vòng lặp cho C bằng `sum()`

Nhiều hàm built-in được viết bằng C: `sum()`, `max()`, `sorted()`, `str.join()`. Gọi chúng chỉ tốn vài lệnh bytecode, dù danh sách dài bao nhiêu.

**Input.** Vẫn các danh sách cũ, thêm một danh sách 1.000.000 giá để đo thời gian.

```mermaid
flowchart LR
  L["300 giá tiền"] -- "vòng lặp tự viết:<br/>300 × 6 lệnh bytecode" --> I["Interpreter<br/>1807 lệnh"]
  L -- "sum(): 1 lệnh CALL" --> S["Vòng lặp C bên trong sum()<br/>4 lệnh"]
  I --> R["total = 3000"]
  S --> R
```

**Code.** Thêm vào:

```python
import timeit

def total_builtin(prices):
    return sum(prices)

for size in (3, 30, 300):
    print(f"{size:>4} prices → sum() {count_ops(total_builtin, [10] * size)} instructions")

big = [10] * 1_000_000
loop_s = min(timeit.repeat(lambda: total(big), number=10, repeat=3)) / 10
sum_s = min(timeit.repeat(lambda: sum(big), number=10, repeat=3)) / 10
print(f"1,000,000 prices: loop {loop_s*1000:.1f} ms | sum() {sum_s*1000:.1f} ms"
      f" | {loop_s/sum_s:.1f}x")
```

**Output:**

```text
   3 prices → sum() 4 instructions
  30 prices → sum() 4 instructions
 300 prices → sum() 4 instructions
1,000,000 prices: loop 15.9 ms | sum() 3.2 ms | 5.0x
```

**Để ý:** số lệnh luôn là 4, bất kể danh sách dài bao nhiêu. Phép cộng vẫn diễn ra, nhưng nằm trong code C đã compile, không phải đọc bytecode nữa. Số mili giây trên máy bạn sẽ khác, còn tỉ lệ vẫn quanh mức 5 lần.

## Lỗi hay gặp: vòng lặp chỉ số kiểu "low-level"

Người quen viết C thường dùng `while i < len(prices)` và nghĩ cách này nhanh hơn.

```python
def total_index(prices):
    t = 0
    i = 0
    while i < len(prices):
        t += prices[i]
        i += 1
    return t

print("for loop:  ", count_ops(total, [10] * 300), "instructions")
print("while loop:", count_ops(total_index, [10] * 300), "instructions")
idx_s = min(timeit.repeat(lambda: total_index(big), number=10, repeat=3)) / 10
print(f"1,000,000 prices: while {idx_s*1000:.1f} ms | for {loop_s*1000:.1f} ms")
```

**Output:**

```text
for loop:   1807 instructions
while loop: 4811 instructions
1,000,000 prices: while 48.4 ms | for 16.0 ms
```

**Cách sửa:** trong Python, mỗi phần tử tốn càng ít lệnh bytecode thì càng nhanh. Vòng `while` phải trả giá cho `len()`, phép so sánh, `prices[i]` và `i += 1` ở mỗi lượt. Hãy dùng `for`. Nhanh nhất là gọi một hàm built-in lặp bằng C.

## Tóm tắt

- Python compile source thành bytecode, rồi interpreter chạy từng lệnh một.
- `dis` cho thấy các lệnh. Bộ đếm dùng `settrace` cho biết có bao nhiêu lệnh được chạy: vòng lặp này tốn 6 lệnh mỗi phần tử.
- Hàm built-in như `sum()` chuyển vòng lặp vào C. Số lệnh bytecode đứng yên, thời gian giảm khoảng 5 lần.

**Thử ngay:** đoán xem `total()` chạy bao nhiêu lệnh với 1.000 giá tiền. Sau đó thêm lời gọi đó vào script và chạy để kiểm tra.

## Tự kiểm tra

1. Theo công thức ở bước 2, `total()` chạy bao nhiêu lệnh với 1.000 giá tiền?
2. Bạn đổi hàm thành `return sum(p * 2 for p in prices)`. Số lệnh có còn đứng yên không?

<details><summary>Xem đáp án</summary>

1. 6 × 1.000 + 7 = 6.007. Script in ra đúng con số này.
2. Không. Generator `p * 2 for p in prices` là bytecode Python, nên chạy một lần cho mỗi phần tử. Bộ đếm cho ra 33, 222 và 2.112 với 3, 30 và 300 giá tiền.

</details>

**Đọc thêm:** bài này đã cắt ba chủ đề. Thứ nhất là bậc thang tốc độ bộ nhớ (RAM, SSD, network). Thứ hai là stack, heap và garbage collection. Thứ ba là process với thread, cùng chuyện CPU-bound và I/O-bound. Mỗi chủ đề sẽ có bài riêng ở phần sau của series.

*Tiếp theo — Phần 3: Hash index: biến phép join mất một giây thành hai mili giây.*
