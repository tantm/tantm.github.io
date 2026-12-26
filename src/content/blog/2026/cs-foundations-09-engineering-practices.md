---
title: 'Find the Commit That Broke It: a Test Plus git bisect run'
description: 'A cart total was right last week and is wrong today, with 8 commits in between. Write one unittest, hand it to git bisect run, and let Git name the bad commit in 3 steps. Real output at every step.'
date: 2026-08-03
category: Developer
tags: [cs-foundations, git, testing, career]
lang: en
translationKey: cs-foundations-09
series: cs-foundations
cover: images/s01-p09-hero.png
part: 9
---

The cart total was right last week. Today it is wrong, and 8 commits landed in between. In this lesson you write one test and let Git find the guilty commit for you, in 3 checkouts instead of 8. You need basic Python and `git commit`.

## What you will build

At the end, one command tests 3 of the 8 commits and prints the culprit:

```text
785d43c2afd4a09738806af2b7f379ce649210c4 is the first bad commit
commit 785d43c2afd4a09738806af2b7f379ce649210c4
Author: dev <dev@example.com>
Date:   Thu Mar 5 10:00:00 2026 +0000

    Refactor total to index tuples
```

## Five words you need

| Term | Meaning in one line |
|---|---|
| **Regression** | Something that used to work and now does not. |
| **Good / bad commit** | A commit where the test passes / fails. |
| **`git bisect`** | Binary search over history: check out the middle commit, ask "good or bad?", halve the range. |
| **`git bisect run`** | Same search, but Git runs your command and reads its exit code instead of asking you. |
| **Exit code** | The number a program returns. `0` means good to bisect, `1` to `127` means bad (except `125`, which means "skip"). |

## 1. Build a history with one hidden bug

**Input.** A throwaway repo with 8 commits. Commit 5 is a "harmless refactor" that stops multiplying by quantity. Fixed author and dates make the hashes identical on your machine.

```mermaid
flowchart LR
  c1["9141719<br/>Add cart total<br/>GOOD"] --> c2[12758c8] --> c3[f56efb6] --> c4[bdbb47d] --> c5["785d43c<br/>Refactor total<br/>qty dropped"] --> c6[58a1b89] --> c7[7e2b526] --> c8["f485f15<br/>main<br/>BAD"]
```

**Code.** Save as `make_repo.sh` in an empty folder, then run `bash make_repo.sh`.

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

**Notice:** none of the messages says "bug". Reading the log will not find it. A test will.

## 2. Write a test that tells good from bad

**Input.** A cart with 3 items. The right total is 300 + 400 + 3600 = 4300 cents.

| name | price (cents) | qty |
|---|---|---|
| pen | 150 | 2 |
| notebook | 400 | 1 |
| bag | 1200 | 3 |

**Code.** Save as `test_cart.py` next to `make_repo.sh`, **outside** the repo. Every old commit can then use it.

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

Run it on `main`, then on the first commit:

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

**Notice:** `main` exits `1` and the first commit exits `0`. That pair of exit codes is all `git bisect run` needs. The `-B` flag stops Python writing a `__pycache__` folder into the repo.

## 3. Let Git search: `git bisect run`

**Code.** Mark the bad end (`main`) and the good end (`9141719`), then hand over the test. `2>/dev/null` hides the unittest report so you can see Git's steps.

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

Each run halves the range of suspects:

```mermaid
flowchart TD
  s0["Suspects: 6 commits between 9141719 (good) and f485f15 (bad)"]
  s0 -- "run 1: bdbb47d exit 0, good" --> s1["Suspects: 785d43c, 58a1b89, 7e2b526"]
  s1 -- "run 2: 58a1b89 exit 1, bad" --> s2["Suspects: 785d43c, 58a1b89"]
  s2 -- "run 3: 785d43c exit 1, bad" --> s3["First bad: 785d43c Refactor total to index tuples"]
```

**Notice:** 3 runs, not 8. With 1,000 commits it would be about 10. `git bisect reset` puts you back on `main`. Confirm the culprit with `git show 785d43c -- cart.py`. The added line is `return sum(item[1] for item in items)`, which sums prices and drops `qty`.

## Common mistake: the test lives only in the newest commit

Commit `test_cart.py` into the repo as a 9th commit, then run `git bisect run python3 -B test_cart.py`. Older commits do not have the file:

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

Python exits `2` for a missing file. Bisect reads `2` as "bad", so it blames "Add README", a commit that never touched `cart.py`. **Fix:** keep the test outside the repo (or copy it into a temp path), so every commit sees the same test.

## Recap

- A regression hunt needs one good commit, one bad commit, and a test whose exit code tells them apart.
- `git bisect run <cmd>` does the binary search: about log2(N) runs for N commits.
- The test must exist, unchanged, at every commit Git checks out. Otherwise exit codes lie.

**Try it:** move the bug to commit 7 by editing `make_repo.sh`. Before running, predict which 3 commits bisect will test. Then run it and check.

## Check yourself

1. Commit `58a1b89` fails to import because of a typo that is unrelated to your bug. How do you tell bisect to skip it?
2. Why does the test belong in the repo after the hunt, even though it had to live outside during the hunt?

<details><summary>See answers</summary>

1. Exit `125` for that case. A syntax error makes Python exit `1`, the same code as a failing test. So catch it in the test: wrap the import in `try: from cart import total` / `except SyntaxError: sys.exit(125)`. Code `125` means "cannot test this one", and bisect picks a neighbour instead. By hand, `git bisect skip` does the same.
2. Committed with the fix, it becomes a regression test. CI then runs it on every change, so the same bug cannot come back unnoticed.

</details>

**Read more:** recovering lost work with `reflog` and choosing which tests to write get their own lessons later. So do code review habits and reading unfamiliar code.

*Next up — Part 10: Design Patterns: Replace an if/elif Chain with a Strategy Dict.*
