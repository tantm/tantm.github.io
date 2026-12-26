---
title: 'Context rot: tìm kim đáy bể'
description: 'Giấu một fact trong history chat dài, hỏi lại ở bốn độ dài context và năm vị trí, rồi in bảng recall. Mock model có công thức suy giảm ghi rõ, chạy không cần key; đổi một hàm là chạy với model thật.'
date: 2026-12-25
category: AI
tags: [context-memory, context-rot, evals, ai-agents]
lang: vi
translationKey: context-memory-02-context-rot-needle
series: context-memory
part: 2
draft: true
---

Phần 1 đã làm cho prompt vừa window. Nhưng vừa window chưa chắc model đã đọc kỹ. Bài này dựng một bài test needle-in-a-haystack: giấu một fact trong đoạn chat dài, hỏi lại, rồi in recall theo độ dài và vị trí. Cần file `context_budget.py` của Phần 1 và Python cơ bản.

## Bạn sẽ dựng được gì

Một script hỏi 1.000 câu rồi in bảng recall. Mỗi dòng là một cỡ context, mỗi cột là vị trí đặt fact:

```text
  tokens   d=0.0  d=0.25   d=0.5  d=0.75   d=1.0    mean
    1884    100%     98%     98%     98%     98%     98%
    8030    100%     92%     88%     92%     98%     94%
   32093     84%     82%     70%     80%     90%     81%
  128215     60%     42%     34%     42%     46%     45%
```

Cần nói rõ nguồn của các con số này. Chúng đến từ một `MockLLM` có công thức suy giảm do **bài này** tự viết (bước 2). Bảng này chỉ chứng minh script test chạy đúng, chưa nói gì về model thật nào. Bước 4 chạy đúng bảng đó với model thật.

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Needle** | Một fact ngắn cài vào context, ví dụ "The gate code is 4721." |
| **Haystack** | Đoạn text dài, không liên quan, bao quanh needle. Ở đây là history chat đơn hàng của Phần 1. |
| **Depth** | Vị trí của needle: 0.0 là message đầu tiên, 1.0 là message cuối. |
| **Recall** | Tỉ lệ lần thử mà câu trả lời chứa đúng giá trị đã cài. |
| **Context rot** | Recall giảm khi context dài ra, dù fact vẫn nằm nguyên trong đó. |

## 1. Cài needle vào đoạn chat của Phần 1

**Input.** 30 lượt sinh từ `make_turn()` của Phần 1: câu hỏi, JSON đơn hàng, câu trả lời. Thêm một user message chứa mã cổng, đặt ở depth 0.0, 0.5 và 1.0.

```mermaid
flowchart LR
  A["lượt 1–15<br/>45 message<br/>~4.000 token"] --> N["needle, message 46<br/>'The gate code is 4721.'"]
  N --> B["lượt 16–30<br/>45 message<br/>~4.000 token"]
  B --> Q["câu hỏi<br/>'What is the gate code?'"]
  Q -- "~8.030 token đầu vào" --> M["model"]
  M -- "câu trả lời phải chứa 4721" --> S["chấm: trúng / trượt"]
```

**Code.** Lưu thành `needle.py`, đặt cạnh `context_budget.py`:

```python
import contextlib, io, math, random
with contextlib.redirect_stdout(io.StringIO()):   # Part 1 prints its demo tables on import
    from context_budget import est_tokens, make_turn

QUESTION = "What is the gate code?"

def haystack(n_turns, depth, code):
    """Part 1 chat history with one needle line at `depth` (0.0 = start, 1.0 = end)."""
    lines = [f"{r}: {t}" for i in range(1, n_turns + 1) for r, t in make_turn(i)]
    pos = round(depth * len(lines))
    lines.insert(pos, f"user: Please leave parcels at the side gate. The gate code is {code}.")
    return "\n".join(lines), pos

for depth in (0.0, 0.5, 1.0):
    text, pos = haystack(n_turns=30, depth=depth, code="4721")
    print(f"depth {depth:.1f}: ~{est_tokens(text)} tokens, needle is message {pos + 1} of 91")
```

**Output:**

```text
depth 0.0: ~8030 tokens, needle is message 1 of 91
depth 0.5: ~8030 tokens, needle is message 46 of 91
depth 1.0: ~8030 tokens, needle is message 91 of 91
```

**Để ý:** số token ở mọi depth đều như nhau. Chỉ vị trí thay đổi, nên nếu recall khác nhau thì đó là do vị trí. Số token dùng luật 4 ký tự của Phần 1, nên vẫn là ước lượng.

## 2. Mock model với công thức suy giảm đọc được

**Input.** Cùng haystack đó ở 30 lượt (~8k token) và 480 lượt (~128k token), needle nằm giữa.

**Code.** `MockLLM` đóng vai model để bạn chạy được không cần key; thay bằng client thật chỉ đổi một hàm. Xác suất nhớ của mock là công thức tự chọn, theo dáng mà các nghiên cứu đã mô tả. Context càng dài càng kém, và ở giữa kém hơn ở hai đầu.

p(L, d) = exp(−L / 200.000) × (1 − 0,5 × m × L / 128.000), với m = 1 − |2d − 1|

Thêm vào `needle.py`:

```python
class MockLLM:
    """Plays the model so you can run without a key. Its recall is a formula we chose:
       p(L, d) = exp(-L / 200_000) * (1 - 0.5 * m * L / 128_000),  m = 1 - |2d - 1|
       L = context tokens, d = needle depth (0..1), m = 1 in the middle, 0 at the edges."""
    def __init__(self, seed=0):
        self.rng = random.Random(seed)

    def recall_p(self, L, d):
        m = 1 - abs(2 * d - 1)
        return math.exp(-L / 200_000) * (1 - 0.5 * m * min(L, 128_000) / 128_000)

    def ask(self, context, question):
        L = est_tokens(context) + est_tokens(question)
        start = context.find("The gate code is ")
        if start < 0:
            return "I can't find a gate code."
        d = start / len(context)
        if self.rng.random() < self.recall_p(L, d):
            return context[start:start + 21]            # "The gate code is 4721"
        return f"The gate code is {self.rng.randint(1000, 9999)}"   # confident and wrong

llm = MockLLM(seed=1)
for n_turns in (30, 480):
    text, _ = haystack(n_turns, depth=0.5, code="4721")
    L = est_tokens(text)
    print(f"~{L:>6} tokens  p={llm.recall_p(L, 0.5):.2f}  model said: {llm.ask(text, QUESTION)}")
```

**Output:**

```text
~  8030 tokens  p=0.93  model said: The gate code is 4721
~128483 tokens  p=0.26  model said: The gate code is 2033
```

**Để ý:** khi trượt, mock không nói "tôi không biết". Mock đưa ra một mã sai bằng đúng câu văn tự tin như khi trúng, giống cách model thật hay sai. Một lần gọi cho mỗi độ dài thì chưa nói lên được gì, cần chạy nhiều lần.

## 3. Quét độ dài × depth và in đường cong

**Input.** 4 độ dài (2k, 8k, 32k, 128k token) × 5 depth × 50 lần thử. Mỗi lần thử dùng một mã ngẫu nhiên mới.

**Code.** Thêm vào:

```python
LENGTHS = [2_000, 8_000, 32_000, 128_000]      # target context sizes in tokens
DEPTHS = [0.0, 0.25, 0.5, 0.75, 1.0]
TRIALS = 50
TURN_TOKENS = 267                               # one Part 1 turn ≈ 267 tokens

def run_grid(ask, lengths=LENGTHS, depths=DEPTHS, trials=TRIALS):
    rng = random.Random(42)
    print(f"{'tokens':>8}" + "".join(f"{'d=' + str(d):>8}" for d in depths) + f"{'mean':>8}")
    for target in lengths:
        n_turns = max(1, round(target / TURN_TOKENS))
        row = []
        for d in depths:
            hits = 0
            for _ in range(trials):
                code = str(rng.randint(1000, 9999))
                text, _ = haystack(n_turns, d, code)
                answer = ask(text, QUESTION)
                hits += code in answer                  # exact value, not "gate code"
            row.append(hits / trials)
        L = est_tokens(haystack(n_turns, 0.5, "0000")[0])
        print(f"{L:>8}" + "".join(f"{r:>8.0%}" for r in row) + f"{sum(row) / len(row):>8.0%}")

run_grid(MockLLM(seed=7).ask)
```

**Output:**

```text
  tokens   d=0.0  d=0.25   d=0.5  d=0.75   d=1.0    mean
    1884    100%     98%     98%     98%     98%     98%
    8030    100%     92%     88%     92%     98%     94%
   32093     84%     82%     70%     80%     90%     81%
  128215     60%     42%     34%     42%     46%     45%
```

```mermaid
xychart-beta
  title "Recall của MockLLM, 50 lần thử mỗi điểm (trên: needle ở đầu, dưới: ở giữa)"
  x-axis "số token context" ["~2k", "~8k", "~32k", "~128k"]
  y-axis "recall %" 0 --> 100
  line [100, 100, 84, 60]
  line [98, 88, 70, 34]
```

**Để ý:** ở 128k, công thức dự đoán 53% ở hai đầu và 26% ở giữa. Chạy 50 lần ra 60/46% và 34%. Chênh lệch đó là nhiễu do lấy mẫu. Hãy đọc xu hướng theo hàng, đừng soi từng ô.

## 4. Chạy cùng bảng đó với model thật

**Input.** Vẫn là `run_grid()`. Chỉ hàm `ask` thay đổi.

**Code.** Thêm vào. Script in chi phí trước, và chỉ gọi API khi có `ANTHROPIC_API_KEY`. Giá trong code chỉ là ví dụ cho giá input; hãy xem trang giá của nhà cung cấp.

```python
import os

def ask_real(context, question, model="claude-opus-5-5"):
    import anthropic                                    # pip install anthropic
    client = anthropic.Anthropic()                      # reads ANTHROPIC_API_KEY
    msg = client.messages.create(
        model=model, max_tokens=2000, output_config={"effort": "low"},
        messages=[{"role": "user", "content": f"{context}\n\nQuestion: {question} Answer in one line."}],
    )
    return "".join(b.text for b in msg.content if b.type == "text")

def sweep_cost(lengths=LENGTHS, depths=DEPTHS, trials=TRIALS, usd_per_mtok=4.00):
    tokens = sum(est_tokens(haystack(max(1, round(t / TURN_TOKENS)), 0.5, "0000")[0])
                 for t in lengths) * len(depths) * trials
    print(f"{len(lengths) * len(depths) * trials} calls, ~{tokens:,} input tokens, ~${tokens / 1e6 * usd_per_mtok:,.2f}")

sweep_cost()
sweep_cost(lengths=[2_000, 8_000, 32_000], trials=5)
if os.environ.get("ANTHROPIC_API_KEY"):
    run_grid(ask_real, lengths=[2_000, 8_000, 32_000], trials=5)
else:
    print("no ANTHROPIC_API_KEY: skipped the real run")
```

**Output** (chưa đặt key):

```text
1000 calls, ~42,555,500 input tokens, ~$170.22
75 calls, ~1,050,175 input tokens, ~$4.20
no ANTHROPIC_API_KEY: skipped the real run
```

**Để ý:** bảng đầy đủ tốn gấp khoảng 40 lần bảng nhỏ. Nên bắt đầu với 3 độ dài và 5 lần thử. Khi bảng nhỏ trông hợp lý thì mới thêm hàng 128k. Model mạnh hiện nay có thể đạt gần 100% với needle lộ liễu thế này. Muốn thấy rot, hãy làm haystack giống needle hơn: thêm mã khác, địa chỉ khác.

## Lỗi hay gặp: chấm theo câu chữ thay vì theo giá trị

```python
def score_wrong(answer, code):
    return "gate code" in answer            # BUG: a wrong code also says "gate code"

llm = MockLLM(seed=3)
text, _ = haystack(480, 0.5, "4721")
right = wrong = 0
for _ in range(20):
    a = llm.ask(text, QUESTION)
    right += "4721" in a
    wrong += score_wrong(a, "4721")
print(f"exact-value score: {right}/20   'gate code' score: {wrong}/20")
```

**Output:**

```text
exact-value score: 6/20   'gate code' score: 20/20
```

**Cách sửa:** kiểm tra đúng giá trị đã cài, và mỗi lần thử dùng một giá trị ngẫu nhiên mới để model không đoán mò trúng được.

## Tóm tắt

- Bài test needle giữ nguyên độ dài và dời fact đi, hoặc giữ nguyên vị trí và tăng độ dài.
- Đường cong trong bài đến từ công thức tự viết, chỉ dùng để test script. Số thật của bạn đến từ bước 4.
- Chấm đúng giá trị, chạy nhiều lần, và in chi phí trước khi gọi API tính tiền.

**Thử ngay:** trong `recall_p`, đổi `0.5 * m` thành `0.0 * m`. Đoán trước hàng 128k sẽ ra sao, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Vì sao ở bước 1, mọi depth có cùng số token?
2. Hàng 32k cho 70% ở giữa. Giá trị thật có phải 70% không?
3. Một model thật đạt 100% ở mọi ô. Vậy agent của bạn hết lo context rot chưa?

<details><summary>Xem đáp án</summary>

1. Vẫn là 30 lượt đó và needle đó, chỉ vị trí chèn thay đổi. Nhờ vậy vị trí là biến duy nhất.
2. Không hẳn. Công thức cho khoảng 72%, và 50 lần thử lệch vài điểm là chuyện thường. Chạy nhiều lần hơn thì nhiễu hẹp lại.
3. Chưa. Một câu chính xác giữa đống text không liên quan là trường hợp dễ nhất. Context của agent thật có nhiều fact na ná nhau tranh nhau. Hãy dựng lại haystack có mồi nhử rồi mới tin điểm số.

</details>

**Có gì mới (2026):** [hướng dẫn context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) của Anthropic gọi hiện tượng này là context rot. Số token càng tăng, model càng nhớ kém chính xác những gì nằm trong context, nên hãy coi context là tài nguyên có hạn.

**Đọc thêm:** chỗ trũng ở giữa trong công thức của bài theo đúng dáng mà bài [Lost in the Middle](https://arxiv.org/abs/2307.03172) đã báo cáo. Rút gọn fact quan trọng thay vì bỏ hẳn là Phần 3.

*Bài tiếp theo — Phần 3: Compaction hay reset và bàn giao.*
