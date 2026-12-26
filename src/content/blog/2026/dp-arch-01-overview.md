---
title: 'The Data Platform Architecture Map'
description: 'Pick a data platform architecture from five numbers: data volume, freshness, query load, team size and budget. One fictional bakery chain, a 40-line scoring script with real output, and a map of the 14 parts in this series.'
date: 2026-07-28
category: Architecture
tags: [dp-architectures, data-platform, architecture, data-engineer]
lang: en
translationKey: dp-arch-01
series: dp-architectures
part: 1
cover: images/dp-arch-map.png
---

No data platform architecture is best everywhere. The right one is the one that fits your numbers. This lesson turns five numbers about one company into a decision table that names an architecture. You will reuse the table in every later part of the series. You need basic Python.

## What you will build

A script that checks six architecture schools against one fictional company: a chain of 40 bakeries. Its last line names the pick.

```text
option                   scale fresh query  team  cost  verdict
Small data (P8)             ok    ok    ok    ok    ok  pass
Classic warehouse (P2)      ok    ok    ok    ok    ok  pass
Lakehouse (P3)              ok    ok    ok    NO    NO  out
…
pick: Small data (P8)
```

## Four words you need

| Term | Meaning in one line |
|---|---|
| **Architecture school** | A family of designs, such as warehouse, lakehouse or streaming. |
| **Freshness** | How old the newest data on a report may be: a day, an hour, a minute. |
| **Hard limit** | A number the design cannot break, such as "needs at least 3 engineers". |
| **Decision table** | One row per option, one column per limit, `ok` or `NO` in each cell. |

## 1. Write the company down as numbers

**Input.** The bakery chain, as its managers describe it:

| Question | Answer |
|---|---|
| How much data? | 0.3 TB of history, about 0.2 TB more per year |
| How fresh must reports be? | Hourly is fine for sales and stock |
| Who queries? | 25 staff on dashboards, about 10 at the same time |
| Who runs it? | 2 engineers, one team |
| Budget? | $2,000 per month |

**Code.** Save this as `pick.py`:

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

**Notice:** we size for 3 years ahead. Even then, 0.9 TB fits on one server.

## 2. Check each school against the numbers

**Input.** Each school has hard limits. The values below are rules of thumb for this lesson. They are illustrative, and real benchmarks vary. Each later part explains where its numbers come from.

```mermaid
flowchart LR
  C["Bakery<br/>0.9 TB, 60 min<br/>10 queries, 2 engineers<br/>$2000/month"] --> S{"5 checks:<br/>scale, fresh, query,<br/>team, cost"}
  S -- "all ok" --> P["Small data $300<br/>Classic warehouse $1500"]
  S -- "team NO: needs 3 to 8<br/>cost NO: $2500 to $8000" --> O["Lakehouse, Streaming,<br/>Real-time OLAP, Data mesh"]
  P -- "cheapest = simplest" --> W["pick: Small data"]
```

**Code.** Replace the last line `summary(company)` with:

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

**Notice:** scale, freshness and query load pass for every school. The bakery's choice is decided by its team and its budget.

## 3. Change one number, watch the pick move

Shop managers now want sold-out items on a screen **within 1 minute**.

**Code.** Add to the end of `pick.py`:

```python
# Shop managers ask: "show sold-out items within 1 minute"
print()
decide({**company, "freshness_min": 1})

# The price of that minute: 2 more engineers and a bigger budget
print()
decide({**company, "freshness_min": 1, "engineers": 4, "budget_usd_month": 5000})
```

**Output** (the first table from step 2 is cut):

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

**Notice:** "nothing passes" is a useful answer. It tells the managers that one minute costs 2 more engineers and $3,000 more a month. Now they can decide whether 15 minutes is good enough.

## Common mistake: ranking by power

The tempting shortcut is to pick the school that handles the most data with the freshest results. Add this to the end of `pick.py`:

```python
# Wrong: rank schools by power alone (biggest scale, then freshest data)
name, max_tb, fresh, max_q, eng, teams, usd = max(options, key=lambda o: (o[1], -o[2]))
print()
print("best on paper:", name)
print(f"it needs {eng} engineers and ${usd}/month, "
      f"the bakery has {company['engineers']} and ${company['budget_usd_month']}")
```

**Output** (last lines):

```text
best on paper: Streaming, Kappa (P4)
it needs 4 engineers and $4000/month, the bakery has 2 and $2000
```

**Fix:** check the hard limits first, then pick the cheapest option that passes, as `decide()` does.

## The map of this series

Each part takes one school, explains its limits, and puts it through the same table.

```mermaid
flowchart TB
  N["Your numbers"] --> F["Where data lives<br/>P2 warehouse, P3 lakehouse"]
  N -- "fresh under 1 min" --> L["P4 streaming, P5 real-time OLAP<br/>P6 CDC"]
  N -- "4+ domain teams, or under 2 TB,<br/>or many customer tenants" --> O["P7 mesh, P8 small data<br/>P9 multi-tenant"]
  N -- "regulators, AI use, cost cap,<br/>legacy system" --> X["P10 regulated, P11 AI-ready<br/>P12 cost, P13 migration"]
  F & L & O & X --> D["P14 decision framework"]
```

| Part | Title | What you get from it |
|---|---|---|
| 1 | The Data Platform Architecture Map | This decision table |
| 2 | The Classic Data Warehouse, Still Undefeated | When one warehouse is enough for BI |
| 3 | Lake, Warehouse, Lakehouse: the Convergence | Cheap storage at scale that stays trustworthy |
| 4 | Lambda vs Kappa: Batch & Streaming Architectures | One or two code paths for fresh data |
| 5 | Real-time Analytics: the OLAP Serving Layer | Sub-second queries for many users |
| 6 | Event-Driven Data: CDC & the Outbox | Copy changes the moment they happen |
| 7 | Data Mesh: Promise, Price, Reality | When domain teams should own data |
| 8 | The Small Data Architecture | Why one server often wins |
| 9 | Multi-tenant Analytics | One platform serving many customers |
| 10 | Data Platforms in Regulated Industries | Adding audit, privacy and residency |
| 11 | The AI-Ready Data Platform | Data that models and agents can use |
| 12 | Architecting for Cost: FinOps Patterns | Cost as a design input |
| 13 | Migration Architectures | Moving schools without stopping the business |
| 14 | Choosing Your Architecture | The full framework, all columns |

## Recap

- Describe the company as numbers first: data in 3 years, freshness, queries at once, engineers, budget.
- Check hard limits, then take the cheapest school that passes.
- When nothing passes, the table shows which requirement to negotiate.

**Try it:** set `"engineers": 3` and `"budget_usd_month": 3000` with the original freshness. Predict the pick, then run it.

## Check yourself

1. The bakery grows to 40 TB in 3 years and nothing else changes. Which row flips first?
2. Why does `decide()` pick the cheapest passing option rather than the one with the highest limits?

<details><summary>See answers</summary>

1. Small data fails `scale` (limit 2 TB). The classic warehouse still passes and becomes the pick.
2. Every extra capability costs engineers and money to run. If the cheap option already meets all limits, the extra power buys nothing.

</details>

**Read more:** compliance (personal data, residency, audit) is a sixth column that can veto any row. Part 10 adds it. Why each school was invented and the cost of switching later belong to Parts 2 to 13.

*Next up — Part 2: The Classic Data Warehouse, Still Undefeated.*
