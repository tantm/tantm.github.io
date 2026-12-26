---
title: 'Community Detection and Summaries'
description: 'Turn the resolved graph from Part 5 into weighted edges, split it into communities with a deterministic label propagation, score the split with modularity, and let a MockLLM write one summary per community. 11 nodes become 2 communities at modularity 0.369, and a check flags the one summary that strays. Stdlib Python, real output.'
date: 2026-12-25
category: AI
tags: [graphrag, community-detection, knowledge-graph, summarization]
lang: en
translationKey: graphrag-06-community-detection-summaries
series: graphrag
part: 6
draft: true
---

Part 5 left one clean graph: 11 entities, no duplicates. A question like "what are the main groups of companies here?" needs no single path. It needs the graph cut into groups, each with a short summary. Here you find those groups, score the cut, and summarize each one. You need the Part 5 files.

## What you will build

Two communities, a score for the split, and one summary per community with a check on what it names:

```text
C0 (7): Amberlune Power, Heron, Ilse Marten, Kestrel, Pellinor Cycles, Port Ellery, Tern
C1 (4): Corvane Cells, Pellmarsh Cycles, Saltmere, Swift
modularity: 0.369
…
C0 'Pellinor Cycles and its bikes': 12 facts in, cites ['d1', 'd2', 'd3', 'd9']
C1 'Corvane Cells and the Saltmere makers': 5 facts in, cites ['d4', 'd11', 'd12']
  FLAG summary names 'Heron', which is not in C1
```

## Four terms you need

| Term | Meaning in one line |
|---|---|
| **Community** | A group of nodes with many edges inside the group and few edges to the rest. |
| **Label propagation** | Each node starts with its own label, then keeps taking the label its neighbours carry most, until nothing changes. |
| **Modularity** | A score for a split: the share of edge weight inside communities, minus what a random graph would put there. Above 0.3 is a clear split. |
| **Community summary** | A short text an LLM writes from the facts inside one community. Global questions read these instead of raw triples. |

The whole run, with the counts from the outputs below:

```mermaid
flowchart LR
  T["Part 5 triples<br/>23 raw"] -- "gates + rewrite, 18 kept" --> G["kg.py<br/>11 nodes, 12 edges"]
  G -- "weighted adjacency" --> L["label_propagation()<br/>3 rounds"]
  L -- "C0: 7 nodes, C1: 4 nodes" --> Q["modularity()<br/>0.369"]
  L -- "12 + 5 inside facts" --> M["MockLLM<br/>2 summaries"]
  M -- "1 name outside C1" --> F["FLAG Heron"]
```

## 1. Turn resolved triples into a weighted graph

**Input.** The 23 triples the MockLLM wrote for d1 to d12, and the clusters from Part 5. Part 4's gates run first, so `ceo_of`, `none` and the d5 copy are gone.

**Code.** An edge's weight is the number of docs that state a fact between the two nodes. Save as `kg.py`:

```python
from collections import defaultdict
from corpus import DOCS
from corpus_more import DOCS2
from validate import SCHEMA
from mentions import collect
from cluster import resolve, rewrite

ALL_DOCS = {**DOCS, **DOCS2}

def clean(triples):
    """Part 4's gates for d1-d12: known relation, a real name, both names in the source doc."""
    return [(s, r, o, src) for s, r, o, src in triples
            if r in SCHEMA["relations"] and o != "none"
            and s in ALL_DOCS[src] and o in ALL_DOCS[src]]

def build():
    """Resolved triples -> undirected graph. Edge weight = number of docs that state it."""
    raw, seen = collect()
    triples = rewrite(clean(raw), resolve(seen))
    adj = defaultdict(lambda: defaultdict(int))
    for s, _, o, _ in set(triples):
        adj[s][o] += 1
        adj[o][s] += 1
    return triples, {n: dict(nb) for n, nb in adj.items()}

if __name__ == "__main__":
    triples, adj = build()
    edges = sorted({tuple(sorted((a, b))): w for a in adj for b, w in adj[a].items()}.items())
    print(len(triples), "triples ->", len(adj), "nodes,", len(edges), "edges")
    for (a, b), w in edges:
        print(f"  {w}  {a} -- {b}")
```

**Output** of `python3 kg.py`:

```text
18 triples -> 11 nodes, 12 edges
  2  Amberlune Power -- Kestrel
  1  Amberlune Power -- Port Ellery
  1  Corvane Cells -- Heron
  2  Corvane Cells -- Saltmere
  1  Corvane Cells -- Swift
  2  Heron -- Pellinor Cycles
  1  Ilse Marten -- Pellinor Cycles
  3  Kestrel -- Pellinor Cycles
  1  Pellinor Cycles -- Port Ellery
  2  Pellinor Cycles -- Tern
  1  Pellmarsh Cycles -- Saltmere
  1  Pellmarsh Cycles -- Swift
```

**Notice:** Kestrel to Pellinor Cycles weighs 3, because d1, d3 and d10 all say it. Without Part 5, d10's "PELLINOR CYCLES" would be a twelfth node with its own edge.

## 2. Label propagation finds two communities

**Code.** Nodes are visited in sorted order, and each reads labels its neighbours already updated this round. A tie keeps the current label if it is among the best, else takes the alphabetically smallest. Same graph, same answer, every run. Save as `communities.py`:

```python
from collections import defaultdict

def label_propagation(adj, max_rounds=20, verbose=False):
    """Every node starts as its own label, then takes the label with the most edge weight
    among its neighbours. Fixed order and tie-break make every run identical."""
    label = {n: n for n in adj}
    for rnd in range(1, max_rounds + 1):
        changed = 0
        for node in sorted(adj):                       # fixed visiting order
            score = defaultdict(int)
            for nb, w in adj[node].items():
                score[label[nb]] += w
            best = max(score.values())
            tied = sorted(l for l, s in score.items() if s == best)
            new = label[node] if label[node] in tied else tied[0]   # keep, else smallest
            if new != label[node]:
                label[node], changed = new, changed + 1
        if verbose:
            print(f"round {rnd}: {changed} labels changed")
        if changed == 0:
            break
    groups = defaultdict(list)
    for n, l in label.items():
        groups[l].append(n)
    return sorted((sorted(g) for g in groups.values()), key=lambda g: (-len(g), g))

def modularity(adj, communities):
    """Q = sum over communities of (inside weight / m) - (degree sum / 2m)^2."""
    m = sum(w for n in adj for w in adj[n].values()) / 2
    q = 0.0
    for c in communities:
        members = set(c)
        inside = sum(w for n in c for nb, w in adj[n].items() if nb in members) / 2
        degree = sum(w for n in c for w in adj[n].values())
        q += inside / m - (degree / (2 * m)) ** 2
    return q

if __name__ == "__main__":
    from kg import build
    _, adj = build()
    comms = label_propagation(adj, verbose=True)
    for i, c in enumerate(comms):
        print(f"C{i} ({len(c)}): {', '.join(c)}")
    print(f"modularity: {modularity(adj, comms):.3f}")
    print(f"one big community: {modularity(adj, [sorted(adj)]):.3f}")
    print(f"every node alone: {modularity(adj, [[n] for n in adj]):.3f}")
```

**Output** of `python3 communities.py`:

```text
round 1: 9 labels changed
round 2: 2 labels changed
round 3: 0 labels changed
C0 (7): Amberlune Power, Heron, Ilse Marten, Kestrel, Pellinor Cycles, Port Ellery, Tern
C1 (4): Corvane Cells, Pellmarsh Cycles, Saltmere, Swift
modularity: 0.369
one big community: 0.000
every node alone: -0.128
```

**Notice:** the two baselines bracket the result. Lumping everything together scores 0, splitting every node scores below 0, and the found split scores 0.369. Heron sits on the border:

```mermaid
flowchart LR
  subgraph C0["C0: 7 nodes"]
    P["Pellinor Cycles"] --- |"3"| K["Kestrel"]
    P --- |"2"| H["Heron"]
    P --- |"2"| Te["Tern"]
    P --- |"1"| I["Ilse Marten"]
    P --- |"1"| PE["Port Ellery"]
    K --- |"2"| A["Amberlune Power"]
    A --- |"1"| PE
  end
  subgraph C1["C1: 4 nodes"]
    CC["Corvane Cells"] --- |"2"| S["Saltmere"]
    CC --- |"1"| Sw["Swift"]
    PM["Pellmarsh Cycles"] --- |"1"| S
    PM --- |"1"| Sw
  end
  H -.-|"1, d6 only"| CC
```

Heron has weight 2 to Pellinor Cycles (d3, d6) and weight 1 to Corvane Cells (d6), so it joins C0. Microsoft's GraphRAG does this step with the [Hierarchical Leiden algorithm](https://microsoft.github.io/graphrag/index/default_dataflow/), which splits large communities again until each is small enough. Label propagation is the simplest version of the same idea.

## 3. One summary per community, with a check

**Input.** Two canned replies. The C1 reply adds a fact that was not in its prompt. Save as `canned_summaries.py`:

```python
# What a model might return for C0 and C1, in order. C1 says one thing too many on purpose.
SUMMARY_REPLIES = [
    '{"title": "Pellinor Cycles and its bikes", '
    '"summary": "Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. '
    'The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.", '
    '"docs": ["d1", "d2", "d3", "d9"]}',
    '{"title": "Corvane Cells and the Saltmere makers", '
    '"summary": "Corvane Cells and Pellmarsh Cycles both build in Saltmere. '
    'Pellmarsh makes the Swift, whose battery comes from Corvane Cells, which also supplies the Heron.", '
    '"docs": ["d4", "d11", "d12"]}',
]
```

**Code.** MockLLM plays the model so you can run this with no API key; a real client changes only `complete()`. The prompt holds only facts with both ends inside the community. `outsiders()` flags any other graph name the summary mentions. Save as `summarize.py`:

```python
import json
from kg import build
from communities import label_propagation
from mock_llm import MockLLM
from canned_summaries import SUMMARY_REPLIES

def community_prompt(triples, members):
    """Only facts with both ends inside the community go into the prompt."""
    facts = sorted({(s, r, o, src) for s, r, o, src in triples if s in members and o in members},
                   key=lambda t: (int(t[3][1:]), t))
    lines = "\n".join(f"- [{src}] {s} {r} {o}" for s, r, o, src in facts)
    return ("Write a title and a 2-sentence summary of this group of entities.\n"
            'Reply with JSON only: {"title": ..., "summary": ..., "docs": [...]}\n'
            f"Facts:\n{lines}")

def outsiders(summary, members, all_nodes):
    """Graph names the summary mentions that are not in this community."""
    return [n for n in sorted(all_nodes - members) if n.split()[0] in summary]

if __name__ == "__main__":
    triples, adj = build()
    llm = MockLLM(SUMMARY_REPLIES, verbose=True)
    for i, c in enumerate(label_propagation(adj)):
        members = set(c)
        prompt = community_prompt(triples, members)
        if i == 0:
            print(prompt)
            print("---")
        report = json.loads(llm.complete(prompt))
        n_facts = prompt.count("\n- ")
        print(f"C{i} {report['title']!r}: {n_facts} facts in, cites {report['docs']}")
        for name in outsiders(report["summary"], members, set(adj)):
            print(f"  FLAG summary names {name!r}, which is not in C{i}")
```

**Output** of `python3 summarize.py`:

```text
Write a title and a 2-sentence summary of this group of entities.
Reply with JSON only: {"title": ..., "summary": ..., "docs": [...]}
Facts:
- [d1] Kestrel battery_from Amberlune Power
- [d1] Kestrel made_by Pellinor Cycles
- [d2] Amberlune Power plant_in Port Ellery
…
- [d10] Kestrel battery_from Amberlune Power
- [d10] Kestrel made_by Pellinor Cycles
---
model said: {"title": "Pellinor Cycles and its bikes", "summary": "Pellinor Cycles, founded by Ilse Marten, makes the Kestrel, Heron and Tern. The Kestrel battery comes from Amberlune Power. Both companies have a plant in Port Ellery.", "docs": ["d1", "d2", "d3", "d9"]}
C0 'Pellinor Cycles and its bikes': 12 facts in, cites ['d1', 'd2', 'd3', 'd9']
model said: {"title": "Corvane Cells and the Saltmere makers", "summary": "Corvane Cells and Pellmarsh Cycles both build in Saltmere. Pellmarsh makes the Swift, whose battery comes from Corvane Cells, which also supplies the Heron.", "docs": ["d4", "d11", "d12"]}
C1 'Corvane Cells and the Saltmere makers': 5 facts in, cites ['d4', 'd11', 'd12']
  FLAG summary names 'Heron', which is not in C1
```

**Notice:** 12 + 5 = 17 of the 18 triples reach a prompt. The missing one is the d6 edge between Heron and Corvane Cells, which crosses communities. The fact is true, but the C1 prompt never contained it, so the model wrote it from somewhere else.

## Common mistake: update every label at once

A natural first version reads the old labels for every node, then switches them all together. Save as `sync_lpa.py`:

```python
from collections import defaultdict
from kg import build
from communities import modularity

def sync_label_propagation(adj, max_rounds=6):
    """Wrong: every node reads the OLD labels, then all switch at once."""
    label = {n: n for n in adj}
    for rnd in range(1, max_rounds + 1):
        old = dict(label)
        for node in sorted(adj):
            score = defaultdict(int)
            for nb, w in adj[node].items():
                score[old[nb]] += w
            best = max(score.values())
            tied = sorted(l for l, s in score.items() if s == best)
            label[node] = old[node] if old[node] in tied else tied[0]
        print(f"round {rnd}: Kestrel={label['Kestrel']!r:18} Pellinor Cycles={label['Pellinor Cycles']!r}")
    groups = defaultdict(list)
    for n, l in label.items():
        groups[l].append(n)
    return list(groups.values())

_, adj = build()
comms = sync_label_propagation(adj)
print(len(comms), "communities, modularity", f"{modularity(adj, comms):.3f}")
```

**Output** of `python3 sync_lpa.py`:

```text
round 1: Kestrel='Pellinor Cycles'  Pellinor Cycles='Kestrel'
round 2: Kestrel='Kestrel'          Pellinor Cycles='Pellinor Cycles'
round 3: Kestrel='Pellinor Cycles'  Pellinor Cycles='Kestrel'
round 4: Kestrel='Kestrel'          Pellinor Cycles='Pellinor Cycles'
round 5: Kestrel='Pellinor Cycles'  Pellinor Cycles='Kestrel'
round 6: Kestrel='Kestrel'          Pellinor Cycles='Pellinor Cycles'
4 communities, modularity -0.289
```

**Notice:** Kestrel and Pellinor Cycles are each other's heaviest neighbour, so they swap labels every round and never settle. The split it stops on scores below "every node alone".

**Fix:** update in place, in a fixed order, as `communities.py` does. Each node then sees the labels its neighbours already took this round, and the run ends in 3 rounds.

## Recap

- Weight each edge by how many docs state it, so repeated facts pull nodes together.
- Label propagation with a fixed order and tie-break gives the same 2 communities every run; modularity 0.369 says the split is real.
- Summarize each community only from its own facts, and flag any name from outside it.

**Try it:** in `communities.py`, before `label_propagation()`, set the Heron to Corvane Cells weight to 3 in both directions, as if two more docs said it. Predict where Heron goes and whether modularity rises, then run it.

## Check yourself

1. Why does "one big community" score exactly 0?
2. What does the Try it print?

<details><summary>See answers</summary>

1. All the edge weight is inside, so the first term is 1. The degree sum is all of 2m, so the second term is also 1. 1 − 1 = 0.
2. Heron moves to C1, which becomes Corvane Cells, Heron, Pellmarsh Cycles, Saltmere, Swift. C0 keeps 6 nodes and modularity rises to 0.395.

</details>

**Read more:** a real corpus needs communities inside communities, so a global answer can pick the right level of detail. That hierarchy is what Leiden adds; this series keeps one level.

*Next up — Part 7: Local vs Global Search.*
