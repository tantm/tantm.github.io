---
title: 'Tìm commit làm hỏng code: một test và git bisect run'
description: 'Tuần trước tổng tiền giỏ hàng còn đúng, hôm nay đã sai, ở giữa có 8 commit. Viết một unittest, giao cho git bisect run, và để Git chỉ ra commit lỗi sau 3 bước. Bước nào cũng có output thật.'
date: 2026-08-03
category: Developer
tags: [cs-foundations, git, testing, career]
lang: vi
translationKey: cs-foundations-09
series: cs-foundations
cover: images/s01-p09-hero.png
part: 9
---

Tuần trước tổng tiền giỏ hàng còn đúng. Hôm nay nó sai, và ở giữa có 8 commit. Bài này viết một test rồi để Git tự đi tìm commit thủ phạm: chỉ cần checkout 3 lần thay vì 8. Yêu cầu: biết Python cơ bản và đã từng `git commit`.

## Bạn sẽ dựng được gì

Cuối bài, một lệnh duy nhất chạy test trên 3 trong 8 commit rồi in ra thủ phạm:

```text
785d43c2afd4a09738806af2b7f379ce649210c4 is the first bad commit
commit 785d43c2afd4a09738806af2b7f379ce649210c4
Author: dev <dev@example.com>
Date:   Thu Mar 5 10:00:00 2026 +0000

    Refactor total to index tuples
```

## Năm thuật ngữ cần biết

| Thuật ngữ | Nghĩa |
|---|---|
| **Regression** | Thứ trước đây chạy đúng, giờ không đúng nữa. |
| **Commit good / bad** | Commit mà test pass / fail. |
| **`git bisect`** | Tìm kiếm nhị phân trên lịch sử: checkout commit ở giữa, hỏi "good hay bad?", rồi bỏ đi một nửa. |
| **`git bisect run`** | Vẫn cách tìm đó, nhưng Git tự chạy lệnh của bạn và đọc exit code thay vì hỏi bạn. |
| **Exit code** | Con số chương trình trả về khi kết thúc. Với bisect, `0` là good, `1` tới `127` là bad, riêng `125` nghĩa là "bỏ qua". |

## 1. Dựng lịch sử có một bug giấu bên trong

**Input.** Một repo dùng xong bỏ, gồm 8 commit. Commit số 5 là một lần "refactor vô hại" nhưng lại bỏ mất phép nhân với số lượng. Tác giả và ngày giờ được cố định, nên máy bạn sẽ ra đúng các hash như dưới đây.

```mermaid
flowchart LR
  c1["9141719<br/>Add cart total<br/>GOOD"] --> c2[12758c8] --> c3[f56efb6] --> c4[bdbb47d] --> c5["785d43c<br/>Refactor total<br/>mất qty"] --> c6[58a1b89] --> c7[7e2b526] --> c8["f485f15<br/>main<br/>BAD"]
```

**Code.** Lưu thành `make_repo.sh` trong một thư mục trống, rồi chạy `bash make_repo.sh`.

```bash
# make_repo.sh: build a throwaway repo with 8 commits, fixed author and dates
set -e
rm -rf shop && mkdir shop && cd shop && git init -q -b main
export GIT_AUTHOR_NAME=dev GIT_AUTHOR_EMAIL=dev@example.com
export GIT_COMMITTER_NAME=dev GIT_COMMITTER_EMAIL=dev@example.com
n=0
commit() {  # commit "message": one commit per day, fixed timestamp
  n=$((n+1))
  export GIT_AUTHOR_DATE="2026-03-0${n}T10:00:00Z" GIT_COMMITTER_DATE="2026-03-0${n}T10:00:00Z"
  git add -A && git commit -qm "$1"
}

cat > cart.py <<'PY'
def total(items):
    return sum(price * qty for _name, price, qty in items)
PY
commit "Add cart total"

echo "# shop" > README.md;                         commit "Add README"
echo "CURRENCY = 'USD'" >> cart.py;                commit "Add currency constant"
printf 'def money(cents):\n    return f"{cents / 100:.2f}"\n' >> cart.py
commit "Add money formatter"

# commit 5: the "harmless refactor" that drops qty
sed -i 's/return sum(price \* qty for _name, price, qty in items)/return sum(item[1] for item in items)/' cart.py
commit "Refactor total to index tuples"

echo "Run: python3 cart.py" >> README.md;          commit "Document usage"
printf 'FREE_SHIPPING_CENTS = 5000\n' >> cart.py;  commit "Add free shipping threshold"
sed -i 's/# shop/# Shop/' README.md;               commit "Fix README title"
git log --oneline
```

**Output:**

```text
f485f15 Fix README title
7e2b526 Add free shipping threshold
58a1b89 Document usage
785d43c Refactor total to index tuples
bdbb47d Add money formatter
f56efb6 Add currency constant
12758c8 Add README
9141719 Add cart total
```

**Để ý:** không message nào có chữ "bug". Đọc log sẽ không thấy được lỗi. Test thì thấy.

## 2. Viết test phân biệt good với bad

**Input.** Giỏ hàng có 3 món. Tổng đúng là 300 + 400 + 3600 = 4300 cent.

| name | price (cent) | qty |
|---|---|---|
| pen | 150 | 2 |
| notebook | 400 | 1 |
| bag | 1200 | 3 |

**Code.** Lưu thành `test_cart.py` cạnh `make_repo.sh`, tức là **bên ngoài** repo. Nhờ vậy commit cũ nào cũng dùng được file test này.

```python
import sys, unittest
sys.path.insert(0, ".")          # import cart.py from the checked-out commit
from cart import total

class TestTotal(unittest.TestCase):
    def test_quantity_counts(self):
        items = [("pen", 150, 2), ("notebook", 400, 1), ("bag", 1200, 3)]
        self.assertEqual(total(items), 4300)   # 300 + 400 + 3600

unittest.main()
```

Chạy thử trên `main`, sau đó trên commit đầu tiên:

```bash
cd shop
python3 -B ../test_cart.py; echo "exit code: $?"
git switch -q --detach 9141719 && python3 -B ../test_cart.py; echo "exit code: $?"
git switch -q main
```

**Output:**

```text
F
======================================================================
FAIL: test_quantity_counts (__main__.TestTotal.test_quantity_counts)
…
AssertionError: 1750 != 4300
…
FAILED (failures=1)
exit code: 1
.
----------------------------------------------------------------------
Ran 1 test in 0.000s

OK
exit code: 0
```

**Để ý:** `main` trả exit code `1`, commit đầu trả `0`. Bisect chỉ cần đúng cặp số này. Cờ `-B` để Python không tạo thư mục `__pycache__` trong repo.

## 3. Để Git tự tìm: `git bisect run`

**Code.** Đánh dấu đầu bad (`main`) và đầu good (`9141719`), rồi giao test cho Git. Phần `2>/dev/null` giấu báo cáo của unittest để bạn nhìn rõ từng bước của Git.

```bash
git bisect start main 9141719
git bisect run python3 -B ../test_cart.py 2>/dev/null
git bisect reset
```

**Output:**

```text
Bisecting: 3 revisions left to test after this (roughly 2 steps)
[bdbb47d4c4cc89db424e9619bb6c93db78f971bd] Add money formatter
running 'python3' '-B' '../test_cart.py'
Bisecting: 1 revision left to test after this (roughly 1 step)
[58a1b892cbd90f38ec6376e1a1ed42779baa62f3] Document usage
running 'python3' '-B' '../test_cart.py'
Bisecting: 0 revisions left to test after this (roughly 0 steps)
[785d43c2afd4a09738806af2b7f379ce649210c4] Refactor total to index tuples
running 'python3' '-B' '../test_cart.py'
785d43c2afd4a09738806af2b7f379ce649210c4 is the first bad commit
commit 785d43c2afd4a09738806af2b7f379ce649210c4
Author: dev <dev@example.com>
Date:   Thu Mar 5 10:00:00 2026 +0000

    Refactor total to index tuples

 cart.py | 2 +-
 1 file changed, 1 insertion(+), 1 deletion(-)
bisect found first bad commit
```

Mỗi lần chạy, danh sách nghi phạm giảm một nửa:

```mermaid
flowchart TD
  s0["Nghi phạm: 6 commit nằm giữa 9141719 (good) và f485f15 (bad)"]
  s0 -- "lần 1: bdbb47d exit 0, good" --> s1["Nghi phạm: 785d43c, 58a1b89, 7e2b526"]
  s1 -- "lần 2: 58a1b89 exit 1, bad" --> s2["Nghi phạm: 785d43c, 58a1b89"]
  s2 -- "lần 3: 785d43c exit 1, bad" --> s3["Bad đầu tiên: 785d43c Refactor total to index tuples"]
```

**Để ý:** chỉ 3 lần chạy chứ không phải 8. Với 1.000 commit thì khoảng 10 lần. `git bisect reset` đưa bạn về lại `main`. Muốn chắc chắn thì xem `git show 785d43c -- cart.py`. Dòng được thêm vào là `return sum(item[1] for item in items)`: nó cộng giá tiền và bỏ mất `qty`.

## Lỗi hay gặp: test chỉ có ở commit mới nhất

Giả sử bạn commit `test_cart.py` vào repo thành commit thứ 9, rồi chạy `git bisect run python3 -B test_cart.py`. Các commit cũ không có file này:

```text
[785d43c2afd4a09738806af2b7f379ce649210c4] Refactor total to index tuples
running 'python3' '-B' 'test_cart.py'
python3: can't open file '/home/you/demo/shop/test_cart.py': [Errno 2] No such file or directory
…
[12758c8aa8462719cae8ba8b34605b2ed7e0cad6] Add README
running 'python3' '-B' 'test_cart.py'
python3: can't open file '/home/you/demo/shop/test_cart.py': [Errno 2] No such file or directory
12758c8aa8462719cae8ba8b34605b2ed7e0cad6 is the first bad commit
```

Python trả exit code `2` khi không tìm thấy file. Bisect hiểu `2` là "bad" nên đổ lỗi cho "Add README", một commit chưa hề đụng tới `cart.py`. **Cách sửa:** để test ở ngoài repo (hoặc copy ra một đường dẫn tạm), để commit nào cũng chạy cùng một test.

## Tóm tắt

- Muốn truy regression thì cần một commit good, một commit bad, và một test có exit code phân biệt được hai bên.
- `git bisect run <cmd>` làm phần tìm kiếm nhị phân: N commit thì mất khoảng log2(N) lần chạy.
- Test phải có mặt và giữ nguyên ở mọi commit mà Git checkout. Nếu không, exit code sẽ nói sai.

**Thử ngay:** sửa `make_repo.sh` để bug nằm ở commit số 7. Trước khi chạy, hãy đoán bisect sẽ test 3 commit nào. Sau đó chạy để kiểm tra.

## Tự kiểm tra

1. Commit `58a1b89` không import được vì một lỗi gõ nhầm, chẳng liên quan gì tới bug bạn đang tìm. Làm sao bảo bisect bỏ qua nó?
2. Trong lúc tìm, test phải nằm ngoài repo. Vậy tại sao tìm xong lại nên đưa test vào repo?

<details><summary>Xem đáp án</summary>

1. Cho lệnh trả exit code `125` trong trường hợp đó. Lỗi cú pháp làm Python trả `1`, trùng với mã của test fail. Vì vậy hãy bắt lỗi ngay trong test: bọc lệnh import bằng `try: from cart import total` / `except SyntaxError: sys.exit(125)`. Mã `125` nghĩa là "commit này không test được", và bisect sẽ chọn commit bên cạnh. Làm tay thì dùng `git bisect skip`.
2. Commit cùng bản sửa lỗi, nó trở thành regression test. CI chạy nó ở mọi thay đổi, nên bug cũ không thể quay lại mà không ai biết.

</details>

**Đọc thêm:** cứu commit bị mất bằng `reflog` và chọn loại test nào đáng viết sẽ có bài riêng ở phần sau. Thói quen code review và cách đọc code lạ cũng vậy.

*Tiếp theo — Phần 10: Design pattern: thay chuỗi if/elif bằng một strategy dict.*
