---
title: 'Bản đồ các kiến trúc Data Platform'
description: 'Chọn kiến trúc data platform từ năm con số: lượng dữ liệu, độ tươi, tải query, quy mô team và ngân sách. Một chuỗi tiệm bánh hư cấu, một script chấm điểm 40 dòng có output thật, và bản đồ 14 phần của series.'
date: 2026-07-28
category: Architecture
tags: [dp-architectures, data-platform, architecture, data-engineer]
lang: vi
translationKey: dp-arch-01
series: dp-architectures
part: 1
cover: images/dp-arch-map.png
---

Không có kiến trúc data platform nào đúng cho mọi công ty, chỉ có kiến trúc khớp với con số của bạn. Bài này biến năm con số của một công ty thành bảng quyết định. Các phần sau của series đều dùng lại bảng này. Yêu cầu: biết Python cơ bản.

## Bạn sẽ dựng được gì

Một script so sáu trường phái kiến trúc với một công ty hư cấu: chuỗi 40 tiệm bánh. Dòng cuối là kiến trúc được chọn.

```text
option                   scale fresh query  team  cost  verdict
Small data (P8)             ok    ok    ok    ok    ok  pass
Classic warehouse (P2)      ok    ok    ok    ok    ok  pass
Lakehouse (P3)              ok    ok    ok    NO    NO  out
…
pick: Small data (P8)
```

## Bốn thuật ngữ cần biết

| Thuật ngữ | Nghĩa trong một dòng |
|---|---|
| **Trường phái kiến trúc** | Một họ thiết kế, ví dụ warehouse, lakehouse, streaming. |
| **Freshness (độ tươi)** | Dữ liệu mới nhất trên báo cáo được phép cũ tới đâu: một ngày, một giờ, một phút. |
| **Hard limit** | Con số thiết kế không vượt qua được, ví dụ "cần ít nhất 3 engineer". |
| **Bảng quyết định** | Mỗi phương án một dòng, mỗi giới hạn một cột, mỗi ô ghi `ok` hoặc `NO`. |

## 1. Viết công ty ra thành các con số

**Input.** Chuỗi tiệm bánh, theo lời ban quản lý:

| Câu hỏi | Trả lời |
|---|---|
| Có bao nhiêu dữ liệu? | 0,3 TB lịch sử, mỗi năm thêm khoảng 0,2 TB |
| Báo cáo cần tươi tới đâu? | Doanh số và tồn kho cập nhật theo giờ là đủ |
| Ai chạy query? | 25 nhân viên xem dashboard, cùng lúc khoảng 10 người |
| Ai vận hành? | 2 engineer, một team |
| Ngân sách? | 2.000 USD mỗi tháng |

**Code.** Lưu thành file `pick.py`:

```python
# The numbers of one fictional company: a 40-shop bakery chain
company = {
    "data_tb_now": 0.3,        # all history so far
    "growth_tb_year": 0.2,     # new data per year
    "freshness_min": 60,       # most urgent report may be this many minutes old
    "queries_at_once": 10,     # peak: 25 staff on dashboards, ~10 at once
    "engineers": 2,            # people who will run the platform
    "domain_teams": 1,         # teams that would own their own data
    "budget_usd_month": 2000,  # monthly running cost the company accepts
}

def summary(c, years=3):
    tb = c["data_tb_now"] + c["growth_tb_year"] * years
    print(f"in {years} years: {tb:.1f} TB | fresh <= {c['freshness_min']} min | "
          f"{c['queries_at_once']} queries at once | {c['engineers']} engineers | "
          f"${c['budget_usd_month']}/month")
    return tb

summary(company)
```

**Output:**

```text
in 3 years: 0.9 TB | fresh <= 60 min | 10 queries at once | 2 engineers | $2000/month
```

**Để ý:** dung lượng tính cho 3 năm tới. Dù vậy, 0,9 TB vẫn nằm gọn trên một server.

## 2. Đem từng trường phái ra so với các con số

**Input.** Mỗi trường phái có vài hard limit. Các giá trị bên dưới chỉ là ước lượng để minh hoạ, số đo thực tế sẽ khác. Phần riêng của từng trường phái sẽ giải thích con số.

```mermaid
flowchart LR
  C["Tiệm bánh<br/>0,9 TB, 60 phút<br/>10 query, 2 engineer<br/>2000 USD/tháng"] --> S{"5 phép kiểm:<br/>scale, fresh, query,<br/>team, cost"}
  S -- "đều ok" --> P["Small data 300 USD<br/>Classic warehouse 1500 USD"]
  S -- "team NO: cần 3 tới 8 người<br/>cost NO: 2500 tới 8000 USD" --> O["Lakehouse, Streaming,<br/>Real-time OLAP, Data mesh"]
  P -- "rẻ nhất = đơn giản nhất" --> W["chọn: Small data"]
```

**Code.** Thay dòng cuối `summary(company)` bằng đoạn sau:

```python
# Rule-of-thumb limits per school (illustrative, not benchmarks)
#  name                      max_tb fresh_min max_queries min_eng min_teams usd_month
options = [
    ("Small data (P8)",             2,  15,      20,  1, 1,  300),
    ("Classic warehouse (P2)",    100,  60,     200,  2, 1, 1500),
    ("Lakehouse (P3)",          10000,  60,     200,  3, 1, 2500),
    ("Streaming, Kappa (P4)",   10000,   1,     200,  4, 1, 4000),
    ("Real-time OLAP (P5)",      1000,   0.1, 10000,  3, 1, 3000),
    ("Data mesh (P7)",          10000,  60,    1000,  8, 4, 8000),
]

def decide(c):
    tb = summary(c)
    print(f"{'option':24}" + "".join(f"{h:>6}" for h in
          ("scale", "fresh", "query", "team", "cost")) + "  verdict")
    passing = []
    for name, max_tb, fresh, max_q, eng, teams, usd in options:
        checks = [tb <= max_tb,
                  fresh <= c["freshness_min"],
                  c["queries_at_once"] <= max_q,
                  c["engineers"] >= eng and c["domain_teams"] >= teams,
                  usd <= c["budget_usd_month"]]
        if all(checks):
            passing.append((usd, name))
        marks = "".join(f"{'ok' if x else 'NO':>6}" for x in checks)
        print(f"{name:24}{marks}  {'pass' if all(checks) else 'out'}")
    # Among the options that pass, the cheapest is also the simplest to run
    print("pick:", min(passing)[1] if passing else "nothing passes, change a number")

decide(company)
```

**Output:**

```text
in 3 years: 0.9 TB | fresh <= 60 min | 10 queries at once | 2 engineers | $2000/month
option                   scale fresh query  team  cost  verdict
Small data (P8)             ok    ok    ok    ok    ok  pass
Classic warehouse (P2)      ok    ok    ok    ok    ok  pass
Lakehouse (P3)              ok    ok    ok    NO    NO  out
Streaming, Kappa (P4)       ok    ok    ok    NO    NO  out
Real-time OLAP (P5)         ok    ok    ok    NO    NO  out
Data mesh (P7)              ok    ok    ok    NO    NO  out
pick: Small data (P8)
```

**Để ý:** cột scale, fresh và query đều `ok` cho mọi trường phái. Thứ quyết định lựa chọn của tiệm bánh là quy mô team và ngân sách.

## 3. Đổi một con số, lựa chọn đổi theo

Giờ các quản lý cửa hàng muốn màn hình báo món đã bán hết **trong vòng 1 phút**.

**Code.** Thêm vào cuối `pick.py`:

```python
# Shop managers ask: "show sold-out items within 1 minute"
print()
decide({**company, "freshness_min": 1})

# The price of that minute: 2 more engineers and a bigger budget
print()
decide({**company, "freshness_min": 1, "engineers": 4, "budget_usd_month": 5000})
```

**Output** (đã cắt bảng đầu tiên của bước 2):

```text
…
in 3 years: 0.9 TB | fresh <= 1 min | 10 queries at once | 2 engineers | $2000/month
option                   scale fresh query  team  cost  verdict
Small data (P8)             ok    NO    ok    ok    ok  out
Classic warehouse (P2)      ok    NO    ok    ok    ok  out
Lakehouse (P3)              ok    NO    ok    NO    NO  out
Streaming, Kappa (P4)       ok    ok    ok    NO    NO  out
Real-time OLAP (P5)         ok    ok    ok    NO    NO  out
Data mesh (P7)              ok    NO    ok    NO    NO  out
pick: nothing passes, change a number

in 3 years: 0.9 TB | fresh <= 1 min | 10 queries at once | 4 engineers | $5000/month
option                   scale fresh query  team  cost  verdict
Small data (P8)             ok    NO    ok    ok    ok  out
Classic warehouse (P2)      ok    NO    ok    ok    ok  out
Lakehouse (P3)              ok    NO    ok    ok    ok  out
Streaming, Kappa (P4)       ok    ok    ok    ok    ok  pass
Real-time OLAP (P5)         ok    ok    ok    ok    ok  pass
Data mesh (P7)              ok    NO    ok    NO    NO  out
pick: Real-time OLAP (P5)
```

**Để ý:** "nothing passes" vẫn là một câu trả lời có ích. Nó cho ban quản lý thấy 1 phút đó tốn thêm 2 engineer và 3.000 USD mỗi tháng. Có giá rồi, họ mới cân nhắc được 15 phút có đủ không.

## Lỗi hay gặp: chọn theo sức mạnh

Lối tắt hay gặp: chọn trường phái chứa nhiều dữ liệu nhất, tươi nhất. Thêm đoạn này vào cuối `pick.py`:

```python
# Wrong: rank schools by power alone (biggest scale, then freshest data)
name, max_tb, fresh, max_q, eng, teams, usd = max(options, key=lambda o: (o[1], -o[2]))
print()
print("best on paper:", name)
print(f"it needs {eng} engineers and ${usd}/month, "
      f"the bakery has {company['engineers']} and ${company['budget_usd_month']}")
```

**Output** (mấy dòng cuối):

```text
best on paper: Streaming, Kappa (P4)
it needs 4 engineers and $4000/month, the bakery has 2 and $2000
```

**Cách sửa:** kiểm hard limit trước, sau đó lấy phương án rẻ nhất trong số qua được, đúng như `decide()` đang làm.

## Bản đồ của series

Mỗi phần đi sâu vào một trường phái và đưa nó qua đúng bảng này.

```mermaid
flowchart TB
  N["Các con số của bạn"] --> F["Dữ liệu nằm ở đâu<br/>P2 warehouse, P3 lakehouse"]
  N -- "cần tươi dưới 1 phút" --> L["P4 streaming, P5 real-time OLAP<br/>P6 CDC"]
  N -- "từ 4 domain team, hoặc dưới 2 TB,<br/>hoặc nhiều khách hàng tenant" --> O["P7 mesh, P8 small data<br/>P9 multi-tenant"]
  N -- "cơ quan quản lý, dùng cho AI,<br/>trần chi phí, hệ thống legacy" --> X["P10 có kiểm soát, P11 sẵn sàng AI<br/>P12 chi phí, P13 migration"]
  F & L & O & X --> D["P14 decision framework"]
```

| Phần | Tiêu đề | Bạn nhận được gì |
|---|---|---|
| 1 | Bản đồ các kiến trúc Data Platform | Bảng quyết định trong bài này |
| 2 | Data Warehouse cổ điển, vẫn chưa bị hạ bệ | Khi nào một warehouse là đủ cho BI |
| 3 | Lake, Warehouse, Lakehouse: cuộc hội tụ | Lưu trữ rẻ, quy mô lớn, vẫn tin được |
| 4 | Lambda vs Kappa: kiến trúc batch & streaming | Một hay hai luồng code cho dữ liệu tươi |
| 5 | Real-time analytics: tầng OLAP serving | Query dưới một giây cho nhiều người dùng |
| 6 | Data hướng sự kiện: CDC & Outbox | Chép thay đổi ngay khi nó xảy ra |
| 7 | Data Mesh: lời hứa, cái giá, thực tế | Khi nào domain team nên tự giữ dữ liệu |
| 8 | Kiến trúc Small Data | Vì sao một server thường là đủ |
| 9 | Analytics multi-tenant | Một platform phục vụ nhiều khách hàng |
| 10 | Data platform trong ngành có kiểm soát | Thêm audit, privacy, residency |
| 11 | Data platform sẵn sàng cho AI | Dữ liệu mà model và agent dùng được |
| 12 | Thiết kế theo chi phí: pattern FinOps | Chi phí là đầu vào của thiết kế |
| 13 | Kiến trúc migration | Đổi trường phái mà không dừng kinh doanh |
| 14 | Chọn kiến trúc: một decision framework | Framework đầy đủ mọi cột |

## Tóm tắt

- Viết công ty ra thành con số trước: dữ liệu sau 3 năm, độ tươi, số query cùng lúc, số engineer, ngân sách.
- Kiểm hard limit, sau đó lấy trường phái rẻ nhất trong số qua được.
- Khi không phương án nào qua, bảng chỉ ra yêu cầu nào cần thương lượng lại.

**Thử ngay:** giữ nguyên độ tươi ban đầu, đặt `"engineers": 3` và `"budget_usd_month": 3000`. Đoán trước kiến trúc được chọn, rồi chạy để kiểm tra.

## Tự kiểm tra

1. Sau 3 năm tiệm bánh có 40 TB, mọi thứ khác giữ nguyên. Dòng nào đổi kết quả trước?
2. Vì sao `decide()` chọn phương án rẻ nhất qua được, mà không chọn phương án có giới hạn cao nhất?

<details><summary>Xem đáp án</summary>

1. Small data trượt cột `scale` (giới hạn 2 TB). Classic warehouse vẫn qua và trở thành lựa chọn.
2. Mỗi năng lực thêm vào đều tốn người và tiền để vận hành. Nếu phương án rẻ đã qua mọi giới hạn thì năng lực dư ra không đem lại gì.

</details>

**Đọc thêm:** compliance (dữ liệu cá nhân, lưu trú dữ liệu, audit) là cột thứ sáu, có thể loại bất kỳ dòng nào. Phần 10 sẽ thêm cột này. Lý do từng trường phái ra đời và cái giá khi đổi về sau nằm ở Phần 2 tới 13.

*Bài tiếp theo — Phần 2: Data Warehouse cổ điển, vẫn chưa bị hạ bệ.*
