---
title: 'Local vs Global Search'
description: 'Answer two kinds of question over the same graph: local search starts from an entity and reads its edges and source docs, global search maps over community summaries and reduces the scored points to one answer. Each mode prints its context, a token estimate and the answer, then each is run on the wrong question. Stdlib Python, real output.'
date: 2026-12-25
category: AI
tags: [graphrag, retrieval, knowledge-graph, summarization]
lang: en
translationKey: graphrag-07-local-global-search
series: graphrag
part: 7
draft: true
---

Part 6 split the graph into two communities and summarized each one. Now the graph answers questions. A question about one thing starts from that thing. A question about the whole corpus reads every summary. Here you build both modes, print what each one reads, and watch each fail on the other's question. You need the Part 6 files.

## What you will build

One question of each kind, the mode that fits it, and what that mode costs:

```text
seeds: ['Kestrel']
…
prompt: ~248 tokens, 1 LLM call
model said: The Kestrel battery lasts 70 km [d5]. Amberlune Power supplies it [d1, d10].
…
map ~197 + reduce ~88 = ~285 tokens, 3 LLM calls
model said: Two suppliers serve the bike makers. Amberlune Power supplies Pellinor Cycles (Kestrel) [C0]. Corvane Cells supplies Pellmarsh Cycles (Swift) and Pellinor Cycles (Heron) [C1].
```

## Five terms you need

| Term | Meaning in one line |
|---|---|
| **Local search** | Find the entities a question names, then build the prompt from their edges, their community report and the docs that mention them. |
| **Global search** | Ask every community report the same question, then combine the best answers into one. |
| **Seed entity** | The graph node a local search starts from: a name, or an alias of one, that appears in the question. |
| **Map / reduce** | Map: one LLM call per report returns scored points. Reduce: keep the best points and write one answer from them. |
| **Token estimate** | About 4 characters per token for English text. Good enough to compare two prompts. |

## 1. Part 6's summaries become the global index

**Input.** The two communities and canned summaries from Part 6. Nothing new is extracted.

**Code.** `community_reports()` reruns Part 6 and keeps each summary with its members, so both modes can look them up. Save as `reports.py`:

```python
import json
from kg import build
from communities import label_propagation
from summarize import community_prompt
from mock_llm import MockLLM
from canned_summaries import SUMMARY_REPLIES

def estimate_tokens(text):
    """Rough rule for English: about 4 characters per token."""
    return round(len(text) / 4)

def community_reports():
    """Part 6, kept as data: one report per community, with its members."""
    triples, adj = build()
    llm = MockLLM(SUMMARY_REPLIES)
    reports = []
    for i, members in enumerate(label_propagation(adj)):
        reply = json.loads(llm.complete(community_prompt(triples, set(members))))
        reports.append({"id": f"C{i}", "members": members, **reply})
    return reports

if __name__ == "__main__":
    from corpus import DOCS
    from corpus_more import DOCS2
    raw = " ".join({**DOCS, **DOCS2}.values())
    print(f"raw corpus: 12 docs, ~{estimate_tokens(raw)} tokens")
    for r in community_reports():
        print(f"{r['id']} ~{estimate_tokens(r['summary'])} tokens  {r['title']!r}")
        print(f"   {r['summary']}")
```

**Output** of `python3 reports.py`:

```text
raw corpus: 12 docs, ~242 tokens
C0 ~42 tokens  'Pellinor Cycles and its bikes'
   Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.
C1 ~39 tokens  'Corvane Cells and the Saltmere makers'
   Corvane Cells and Pellmarsh Cycles both build in Saltmere. Pellmarsh makes the Swift, whose battery comes from Corvane Cells, which also supplies the Heron.
```

**Notice:** the two reports hold 81 tokens against 242 for the raw docs. Neither one says how far the Kestrel's battery lasts, because d5's range triple never got past Part 4's schema.

## 2. Local search: start from the Kestrel

**Input.** A question about one product: "How far does the Kestrel battery last, and who supplies it?"

**Code.** A seed is any node whose name or alias from Part 5 appears in the question. The context holds the seed's edges, its community report, and every doc that mentions it under any spelling. The MockLLM plays the model so you can run this with no API key; a real client changes only `complete()`. Save the replies for this part as `canned_answers.py`:

```python
# What a model might return for each call in this part, in order of use.
LOCAL_REPLY = ("The Kestrel battery lasts 70 km [d5]. "
               "Amberlune Power supplies it [d1, d10].")
MAP_REPLIES = [
    '{"points": [{"text": "Pellinor Cycles gets the Kestrel battery from Amberlune Power.", "score": 80}]}',
    '{"points": [{"text": "Pellmarsh Cycles gets the Swift battery from Corvane Cells.", "score": 85}, '
    '{"text": "Corvane Cells also supplies the Heron, a Pellinor Cycles bike.", "score": 70}]}',
]
REDUCE_REPLY = ("Two suppliers serve the bike makers. Amberlune Power supplies Pellinor Cycles "
                "(Kestrel) [C0]. Corvane Cells supplies Pellmarsh Cycles (Swift) and Pellinor "
                "Cycles (Heron) [C1].")
# Wrong mode: the local question through global search, the global question through local search
WRONG_MAP_REPLIES = [
    '{"points": [{"text": "The Kestrel battery comes from Amberlune Power.", "score": 60}]}',
    '{"points": []}',
]
WRONG_REDUCE_REPLY = ("Amberlune Power supplies the Kestrel battery [C0]. "
                      "The reports do not say how far it lasts.")
WRONG_LOCAL_REPLY = ("Pellinor Cycles relies on Amberlune Power for the Kestrel [d1] "
                     "and Corvane Cells for the Heron [d6].")
```

Then save the search as `local_search.py`:

```python
from corpus import DOCS
from corpus_more import DOCS2
from kg import build
from mentions import collect
from cluster import resolve
from reports import community_reports, estimate_tokens
from mock_llm import MockLLM

ALL_DOCS = {**DOCS, **DOCS2}

def local_context(question):
    """Seed = an entity named in the question. Context = its edges, its community, its docs."""
    triples, adj = build()
    clusters = resolve(collect()[1])
    alias = {n: c for c in clusters for n in c}
    seeds = [n for n in sorted(adj) if any(a.lower() in question.lower() for a in alias[n])]
    rels = sorted({t for t in triples if t[0] in seeds or t[2] in seeds},
                  key=lambda t: (int(t[3][1:]), t))
    docs = [d for d, text in ALL_DOCS.items()
            if any(a.lower() in text.lower() for s in seeds for a in alias[s])]
    reports = [r for r in community_reports() if set(seeds) & set(r["members"])]
    lines = ["-- entities --"]
    lines += [f"{s}: neighbours {', '.join(sorted(adj[s]))}" for s in seeds]
    lines += ["-- relationships --"] + [f"[{src}] {s} {r} {o}" for s, r, o, src in rels]
    lines += ["-- community report --"] + [f"[{r['id']}] {r['summary']}" for r in reports]
    lines += ["-- sources --"] + [f"[{d}] {ALL_DOCS[d]}" for d in docs]
    return seeds, "\n".join(lines)

def local_search(question, llm):
    seeds, context = local_context(question)
    prompt = f"Answer from the context only. Cite [doc] ids.\n{context}\nQuestion: {question}"
    return seeds, context, estimate_tokens(prompt), llm.complete(prompt)

if __name__ == "__main__":
    from canned_answers import LOCAL_REPLY
    q = "How far does the Kestrel battery last, and who supplies it?"
    seeds, context, tokens, answer = local_search(q, MockLLM([LOCAL_REPLY]))
    print("seeds:", seeds)
    print(context)
    print(f"prompt: ~{tokens} tokens, 1 LLM call")
    print("model said:", answer)
```

**Output** of `python3 local_search.py`:

```text
seeds: ['Kestrel']
-- entities --
Kestrel: neighbours Amberlune Power, Pellinor Cycles
-- relationships --
[d1] Kestrel battery_from Amberlune Power
[d1] Kestrel made_by Pellinor Cycles
[d3] Kestrel made_by Pellinor Cycles
[d10] Kestrel battery_from Amberlune Power
[d10] Kestrel made_by Pellinor Cycles
-- community report --
[C0] Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.
-- sources --
[d1] The Kestrel is an e-bike from Pellinor Cycles. Its battery pack is supplied by Amberlune Power.
[d3] Pellinor Cycles is a bike company founded by Ilse Marten. The company makes the Kestrel, Heron and Tern.
[d5] Kestrel bike review: the battery lasts 70 km, and the bike folds for city commuting.
[d10] PELLINOR CYCLES says the Kestrel e-bike uses cells from Amberlune Power Co.
prompt: ~248 tokens, 1 LLM call
model said: The Kestrel battery lasts 70 km [d5]. Amberlune Power supplies it [d1, d10].
```

**Notice:** "70 km" reaches the prompt only through d5's raw text. The graph has no edge for it. The doc mentions the seed, though, so it comes along. d10 matches because Part 5 made "PELLINOR CYCLES" and "Kestrel e-bike" aliases.

```mermaid
flowchart LR
  Q["question<br/>'...Kestrel battery...'"] -- "alias match" --> S["seed: Kestrel"]
  S -- "5 relationships<br/>d1, d3, d10" --> P["prompt<br/>~248 tokens"]
  S -- "member of C0" --> P
  S -- "4 docs mention it<br/>d1, d3, d5, d10" --> P
  P -- "1 LLM call" --> A["70 km [d5]<br/>Amberlune Power [d1, d10]"]
```

## 3. Global search: map over reports, reduce to one answer

**Input.** A question about the whole corpus, naming no entity: "Which battery suppliers do the bike makers in this corpus rely on?"

**Code.** Map sends each report to the model on its own and gets back points scored 0 to 100. Reduce drops zero scores, sorts the rest, and asks for one answer. Save as `global_search.py`:

```python
import json
from reports import community_reports, estimate_tokens
from mock_llm import MockLLM

def global_search(question, llm, top=5, verbose=True):
    """Map: one call per community report returns scored points.
    Reduce: keep points with score > 0, best first, and write one answer from them."""
    points, map_tokens = [], 0
    for r in community_reports():
        prompt = (f"Using only this report, list points that help answer the question, "
                  f'each with a score 0-100. JSON: {{"points": [...]}}\n'
                  f"[{r['id']}] {r['title']}: {r['summary']}\nQuestion: {question}")
        map_tokens += estimate_tokens(prompt)
        got = json.loads(llm.complete(prompt))["points"]
        if verbose:
            print(f"map {r['id']}: ~{estimate_tokens(prompt)} tokens -> {len(got)} point{'s' * (len(got) != 1)}")
        points += [(p["score"], r["id"], p["text"]) for p in got]
    kept = sorted((p for p in points if p[0] > 0), reverse=True)[:top]
    context = "\n".join(f"[{cid}] ({score}) {text}" for score, cid, text in kept)
    prompt = f"Combine these points into one answer. Cite [community] ids.\n{context}\nQuestion: {question}"
    answer = llm.complete(prompt)
    calls = len(llm.prompts)
    return context, map_tokens, estimate_tokens(prompt), calls, answer

if __name__ == "__main__":
    from canned_answers import MAP_REPLIES, REDUCE_REPLY
    q = "Which battery suppliers do the bike makers in this corpus rely on?"
    context, map_t, red_t, calls, answer = global_search(q, MockLLM(MAP_REPLIES + [REDUCE_REPLY]))
    print("-- reduce context --")
    print(context)
    print(f"map ~{map_t} + reduce ~{red_t} = ~{map_t + red_t} tokens, {calls} LLM calls")
    print("model said:", answer)
```

**Output** of `python3 global_search.py`:

```text
map C0: ~99 tokens -> 1 point
map C1: ~98 tokens -> 2 points
-- reduce context --
[C1] (85) Pellmarsh Cycles gets the Swift battery from Corvane Cells.
[C0] (80) Pellinor Cycles gets the Kestrel battery from Amberlune Power.
[C1] (70) Corvane Cells also supplies the Heron, a Pellinor Cycles bike.
map ~197 + reduce ~88 = ~285 tokens, 3 LLM calls
model said: Two suppliers serve the bike makers. Amberlune Power supplies Pellinor Cycles (Kestrel) [C0]. Corvane Cells supplies Pellmarsh Cycles (Swift) and Pellinor Cycles (Heron) [C1].
```

**Notice:** the answer needs both communities, and each map call saw only one. Map cost grows with the number of reports, not with the question.

```mermaid
flowchart LR
  Q["whole-corpus question"] --> M0["map C0<br/>~99 tokens"]
  Q --> M1["map C1<br/>~98 tokens"]
  M0 -- "1 point: 80" --> R["reduce<br/>3 points, ~88 tokens"]
  M1 -- "2 points: 85, 70" --> R
  R -- "3rd LLM call" --> A["Amberlune Power [C0]<br/>Corvane Cells [C1]"]
```

Microsoft's GraphRAG documents the same two modes. Its [local search](https://microsoft.github.io/graphrag/query/local_search/) uses entities found from the query as access points. It then adds their relationships, community reports and text chunks until a fixed context window is full. Its [global search](https://microsoft.github.io/graphrag/query/global_search/) maps over community reports, rates each point, and reduces the most important points to a final answer.

## Common mistake: send every question to one mode

Each question goes to the other mode. Save as `wrong_mode.py`:

```python
from mock_llm import MockLLM
from local_search import local_search
from global_search import global_search
from canned_answers import WRONG_MAP_REPLIES, WRONG_REDUCE_REPLY, WRONG_LOCAL_REPLY

LOCAL_Q = "How far does the Kestrel battery last, and who supplies it?"
GLOBAL_Q = "Which battery suppliers do Pellinor Cycles and the other bike makers rely on?"

print("== local question, global search ==")
context, map_t, red_t, calls, answer = global_search(LOCAL_Q, MockLLM(WRONG_MAP_REPLIES + [WRONG_REDUCE_REPLY]))
print(f"'70 km' in context: {'70 km' in context}, ~{map_t + red_t} tokens, {calls} LLM calls")
print("model said:", answer)

print("== global question, local search ==")
seeds, context, tokens, answer = local_search(GLOBAL_Q, MockLLM([WRONG_LOCAL_REPLY]))
print(f"seeds: {seeds}, 'Pellmarsh' in context: {'Pellmarsh' in context}, ~{tokens} tokens")
print("model said:", answer)
```

**Output** of `python3 wrong_mode.py`:

```text
== local question, global search ==
map C0: ~97 tokens -> 1 point
map C1: ~96 tokens -> 0 points
'70 km' in context: False, ~240 tokens, 3 LLM calls
model said: Amberlune Power supplies the Kestrel battery [C0]. The reports do not say how far it lasts.
== global question, local search ==
seeds: ['Pellinor Cycles'], 'Pellmarsh' in context: False, ~326 tokens
model said: Pellinor Cycles relies on Amberlune Power for the Kestrel [d1] and Corvane Cells for the Heron [d6].
```

**Notice:** both answers are true and both are incomplete. Global spends 3 calls and loses the range, which no summary holds. Local starts from Pellinor Cycles and never reaches Pellmarsh Cycles, so the answer sounds complete but leaves out a whole company.

**Fix:** route by question shape. A question that names an entity goes local. A question about "all", "main" or "the corpus" goes global, even if it also names one entity, as `GLOBAL_Q` does.

## Recap

- Local search reads one entity's neighbourhood plus raw docs, so it keeps details the summaries dropped. One LLM call.
- Global search reads every community report, so it sees the whole corpus. One call per report, plus one to reduce.
- The wrong mode still returns a fluent, cited answer, so check that the context could hold the answer at all.

**Try it:** run `python3 -c "from local_search import local_context; print(local_context('Which bikes use Corvane Cells batteries?')[1])"`. Predict the seed, and whether both the Heron and the Swift show up, before you run it.

## Check yourself

1. Why does local search find "70 km" when no triple holds it?
2. What does the Try it print?
3. With 200 communities instead of 2, which mode's cost grows, and by how much?

<details><summary>See answers</summary>

1. Local search also adds every doc that mentions the seed. d5 mentions the Kestrel, so its raw text, including "70 km", goes into the prompt.
2. Seed `Corvane Cells`, neighbours Heron, Saltmere and Swift. Four relationships (d4, d6, d7, d12) and four sources, so both bikes appear. Both are one hop from the seed.
3. Global search: 200 map calls plus one reduce, against 3 calls today. Local cost depends on the seed's neighbourhood, so it barely moves.

</details>

**Read more:** global search here reads one level of communities. With a hierarchy you pick the level per question, trading detail for cost; this series keeps one level.

*Next up — Part 8: Lazy Indexing: Pay at Query Time.*
