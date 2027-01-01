"""Storylines: link papers about the same thing across days, with no AI and no cost.

Each paper becomes a small bag of words (headline, original title, key terms, topic). Papers whose word
bags are similar enough (TF-IDF cosine) are linked, so a reader can follow a subject over time: the
earlier paper that started it, and the later ones that followed. The result is stored in
data/storylines.json and shown on each paper as "Part of a storyline".
"""
from __future__ import annotations

import math
import re
from collections import Counter, defaultdict

STOP = set("""
about above after again against also among another because been before being below between both could
does doing down during each effect effects even every from further have having here into itself just
less made make many more most much must only other over same should show shows shown some such than
that their them then there these they this those through under until very were what when where which
while whose will with within without would your study studies paper papers research researchers results
using used uses based find finds found new novel first high higher low lower large small may might can
help helps helped make makes made people patients cells cell data model models human humans
cancer drug drugs genetic gene genes variant variants quantum trial trials risk disease diseases protein
proteins brain mice mouse treatment therapy species climate energy light time years early rate rates
change changes level levels system systems method methods""".split())
WORD = re.compile(r"[a-z][a-z0-9\-]{3,}")

MIN_SIM = 0.26        # how alike two papers must be to count as the same storyline
MAX_LINKS = 4


def _tokens(p: dict) -> Counter:
    text = " ".join([p.get("headline", ""), p.get("original_title", "")]).lower()
    words = [w.strip("-") for w in WORD.findall(text)]
    c = Counter(w for w in words if w not in STOP and len(w) > 3)
    for t in p.get("key_terms") or []:                       # key terms matter most
        for w in WORD.findall(str(t.get("term", "")).lower()):
            if w not in STOP:
                c[w] += 2
    if p.get("category"):
        c["topic:" + p["category"]] += 1
    return c


def _when(a: dict, b: dict) -> str:
    """Is b earlier or later than a? Publication date, then edition date; 'same' if both match."""
    ka, kb = (a["pub"], a["d"]), (b["pub"], b["d"])
    return "earlier" if kb < ka else "later" if kb > ka else "same"


def build(days: list[dict], key_fn) -> dict[str, list[dict]]:
    """days: daily digests (any order). key_fn(paper) -> stable paper key.
    Returns {paper key: [{k, h, r, d, when}]} with up to MAX_LINKS related papers, most similar first.
    'when' is 'earlier' or 'later' relative to the paper."""
    papers: dict[str, dict] = {}
    for d in sorted(days, key=lambda x: x["date"]):
        ident = d.get("id") or d["date"]
        for p in d.get("papers", []):
            k = key_fn(p)
            if k in papers:
                continue
            papers[k] = {"p": p, "r": f"reports/{ident}.html#p{p['rank']}", "d": d["date"],
                         "pub": str(p.get("published") or d["date"])[:10]}
    keys = list(papers)
    toks = {k: _tokens(papers[k]["p"]) for k in keys}
    df = Counter(w for k in keys for w in toks[k])
    n = max(1, len(keys))
    vec = {}
    for k in keys:
        v = {w: (1 + math.log(c)) * math.log((n + 1) / (df[w] + 0.5)) for w, c in toks[k].items() if df[w] < n * 0.3}
        norm = math.sqrt(sum(x * x for x in v.values())) or 1.0
        vec[k] = {w: x / norm for w, x in v.items()}
    index = defaultdict(list)
    for k in keys:
        for w in vec[k]:
            index[w].append(k)
    links: dict[str, list[tuple[float, str]]] = defaultdict(list)
    for a in keys:
        scores, shared = defaultdict(float), Counter()
        for w, x in vec[a].items():
            if w.startswith("topic:"):
                continue
            for b in index[w]:
                if b != a:
                    scores[b] += x * vec[b][w]
                    shared[b] += 1
        for b, s in scores.items():
            s += 0.05 * (papers[a]["p"].get("category") == papers[b]["p"].get("category"))
            if s >= MIN_SIM and shared[b] >= 2:          # one shared word alone is not a storyline
                links[a].append((s, b))
    out = {}
    for a, lst in links.items():
        lst.sort(reverse=True)
        out[a] = [{"k": b, "h": papers[b]["p"]["headline"], "r": papers[b]["r"], "d": papers[b]["d"],
                   "when": _when(papers[a], papers[b])}
                  for s, b in lst[:MAX_LINKS]]
    return out
