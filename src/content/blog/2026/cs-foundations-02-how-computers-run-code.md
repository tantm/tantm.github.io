---
title: 'How Computers Run Your Code: Count the Instructions Python Executes'
description: 'Use dis to see the bytecode behind a five-line Python loop, count every instruction it executes, and measure why sum() is 5x faster. Stdlib only, real output at every step.'
date: 2026-07-28
category: Developer
tags: [cs-foundations, computer-architecture, performance]
lang: en
translationKey: cs-foundations-02
series: cs-foundations
part: 2
runnable: true
---

The CPU never sees your Python. It runs a C program, the interpreter, which reads your code one tiny instruction at a time. In this lesson you will look at those instructions and count them. Then you will see why `sum()` beats your own loop. You need basic Python.

## What you will build

A script that counts the instructions a function executes. For 300 prices, your loop runs 1,807 instructions. `sum()` runs 4, and the timing gap follows:

```text
 300 prices →  1807 instructions
 300 prices → sum() 4 instructions
1,000,000 prices: loop 15.9 ms | sum() 3.2 ms | 5.0x
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Machine code** | The binary instructions a CPU executes directly. |
| **Bytecode** | Python's own small instructions, made from your source before it runs. |
| **Interpreter** | A C program (CPython) that reads bytecode and does what each instruction says. |
| **`dis`** | Standard library module that prints a function's bytecode. |

Here is the path one line of your code takes:

```mermaid
flowchart LR
  A["Source<br/>t += p"] -- "compile once" --> B["Bytecode<br/>LOAD_FAST_LOAD_FAST (t, p)<br/>BINARY_OP 13 (+=)<br/>STORE_FAST (t)"]
  B -- "read one by one" --> C["Interpreter loop<br/>(compiled C)"]
  C -- "machine code" --> D[CPU]
```

## 1. Read the bytecode of a loop

**Input.** A shop has three orders priced `[10, 20, 30]`.

**Code.** Save this as `run_code.py`:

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

**Notice:** the left column is the source line number. Between `L1` and `JUMP_BACKWARD` sit 6 instructions, and they repeat once per price.

Read those 6 as a recipe. `FOR_ITER` fetches the next price, `STORE_FAST` puts it in `p`, and `LOAD_FAST_LOAD_FAST` pushes `t` and `p`. Then `BINARY_OP` adds them, `STORE_FAST` saves `t`, and `JUMP_BACKWARD` goes back to the top. For each one, the interpreter runs many machine instructions to decode it and check types.

## 2. Count what actually runs

**Input.** The same `total()`, called on lists of 3, 30 and 300 prices.

**Code.** Add this to `run_code.py`. `sys.settrace` calls our function before every instruction, so we can count them.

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

**Notice:** each count is 6 × size + 7. Six instructions per item, plus 7 for setup and return. Ten times more prices means ten times more trips through the interpreter.

## 3. Hand the loop to C with `sum()`

Many built-ins are written in C: `sum()`, `max()`, `sorted()`, `str.join()`. Calling one costs a few bytecode instructions, no matter how long the list is.

**Input.** The same lists, and one list of 1,000,000 prices for timing.

```mermaid
flowchart LR
  L["300 prices"] -- "your loop:<br/>300 × 6 bytecode steps" --> I["Interpreter<br/>1807 instructions"]
  L -- "sum(): 1 CALL" --> S["C loop inside sum()<br/>4 instructions"]
  I --> R["total = 3000"]
  S --> R
```

**Code.** Add:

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

**Notice:** the count stays at 4 whatever the size. The adding still happens, but inside compiled C, where no bytecode is read. Your milliseconds will differ; the ratio stays near 5x.

## Common mistake: the "low-level" index loop

Coming from C, people often write `while i < len(prices)` and expect it to be faster.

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

**Fix:** in Python, fewer bytecode instructions per item wins. The index loop pays for `len()`, the comparison, `prices[i]` and `i += 1` on every pass. Use `for`, or better, a built-in that loops in C.

## Recap

- Python compiles your source to bytecode; the interpreter executes it one instruction at a time.
- `dis` shows the instructions, and a `settrace` counter shows how many run: 6 per item for this loop.
- Built-ins like `sum()` move the loop into C, so the bytecode count stays flat and the time drops about 5x.

**Try it:** predict the instruction count of `total()` for 1,000 prices, then add that call and run it.

## Check yourself

1. From step 2's formula, how many instructions does `total()` execute for 1,000 prices?
2. You change the function to `return sum(p * 2 for p in prices)`. Does the count still stay flat?

<details><summary>See answers</summary>

1. 6 × 1,000 + 7 = 6,007. The script prints exactly that.
2. No. The generator `p * 2 for p in prices` is Python bytecode, so it runs once per item. The counter shows 33, 222 and 2,112 for 3, 30 and 300 prices.

</details>

**Read more:** three topics were cut from this lesson. The memory-speed ladder (RAM vs SSD vs network) is one. Stack vs heap with garbage collection is another. Processes vs threads, plus CPU-bound vs I/O-bound work, is the third. Each gets its own lesson later in the series.

*Next up — Part 3: Hash Index: Turn a One-Second Join into Two Milliseconds.*
