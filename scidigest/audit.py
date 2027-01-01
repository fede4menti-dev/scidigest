"""Accuracy checks for published papers, without AI.

Each check looks for a way a summary card can mislead or look sloppy:
- the headline drops a caveat the summary has (mice, cells, models, small or early studies, preprints)
- the headline states a cause when the summary only reports a link
- numbers in the headline that the summary never mentions
- grammar slips like "a effect", doubled words, headlines that are too long
- broken metadata: DOI, year, citation, image credit

`audit_paper` returns a list of problems (empty = fine). `audit_site` runs it over every digest file.
The pipeline uses `needs_headline_fix` to send flagged headlines back to the AI for a rewrite.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

# Caveats: (words in the summary that show the limit, words in the headline that keep it)
CAVEATS = {
    "animal study": (r"\b(mice|mouse|murine|rats?|rodents?|zebrafish|primates?|monkeys?|macaques?|pigs?|dogs?|"
                     r"fruit fl(?:y|ies)|drosophila|worms?|c\. elegans|yeast)\b",
                     r"\b(mice|mouse|murine|rats?|rodents?|animals?|zebrafish|primates?|monkeys?|macaques?|pigs?|dogs?|"
                     r"fl(?:y|ies)|drosophila|worms?|yeast|lab)\b"),
    "cells or tissue only": (r"\b(in vitro|cell cultures?|cultured cells|organoids?|petri)\b",
                             r"\b(cells?|in vitro|organoids?|lab|tissue|dish)\b"),
    "computer model": (r"\b(simulations?|computer models?|modell?ing study|climate models?)\b",
                       r"\b(models?|simulations?|simulated|suggests?|could|may|might|predicts?|projects?)\b"),
}
# The summary must present the animal or cell work as THE study, not as background
MAIN_STUDY = r"\b(in|using|used|tested|studied|treated|gave|fed|experiments? (?:in|on|with))\s+(?:\w+\s+){0,3}"

CAUSAL = r"\b(causes?|caused|cures?|cured|prevents?|prevented|reverses?|reversed|eliminates?|proves?|proved)\b"
CORRELATIONAL = r"\b(linked|associated|association|correlat\w*|observational|tied to)\b"
HEDGES = (r"\b(may|might|could|would|probably|likely|expected|suggests?|linked|associated|early|small|preliminary|"
          r"in mice|in rats|in cells|models?|trial)\b")
HUMANS = r"\b(patients|participants|people|adults|children|women|men|humans?|volunteers)\b"
REAL_WORLD = (r"\b(observations?|observed|measurements?|measured|records?|satellite|field data|surveys?|built|prototype|"
              r"tested|tests|experiments?|lab|printed|fabricated|made)\b")
VOWEL_SOUND = re.compile(r"\b[aA] ([aeiouAEIOU][\w-]*)")
# Vowel letters that sound like consonants: "a one-off", "a unique", "a European", "a uterus"
CONSONANT_SOUND = ("one", "once", "uni", "use", "usu", "uter", "ura", "uro", "ubiq", "eu", "ewe", "ute", "uk", "u-", "u.")
DOUBLED = re.compile(r"\b(\w+) \1\b", re.I)
NUMBER = re.compile(r"(?<![\w.])(\d+(?:[.,]\d+)?)(?:\s?(%|percent|fold|times))?")
WORD_NUMBERS = {"double": ["double", "twice", "two", "2", "100%", "doubl"], "doubles": ["double", "twice", "2", "doubl"],
                "triples": ["triple", "three", "3"], "halves": ["half", "halv", "50"], "half": ["half", "halv", "50"]}


def _has(pattern: str, text: str) -> bool:
    return re.search(pattern, text or "", re.I) is not None


def _mentions_number(num: str, text: str) -> bool:
    plain = num.replace(",", "")
    variants = {num, plain}
    try:
        f = float(plain)
        variants |= {f"{f:g}", str(int(f)) if f == int(f) else plain}
    except ValueError:
        pass
    return any(re.search(rf"(?<![\d.]){re.escape(v)}(?![\d])", text) for v in variants)


def audit_paper(p: dict) -> list[str]:
    problems = []
    head = p.get("headline", "") or ""
    summary = " ".join(str(p.get(k, "") or "") for k in ("summary", "why_it_matters"))
    caveat_text = summary + " " + str(p.get("limitations", "") or "")

    for name, (in_summary, in_head) in CAVEATS.items():
        m = re.search(in_summary, summary, re.I)
        if not m or _has(in_head, head):
            continue
        # only when the animal/cell/model work is the study itself, near the start of the summary
        first = summary[:420]
        if name == "animal study" and not re.search(MAIN_STUDY + in_summary, first, re.I) and not re.search(in_summary, first[:200], re.I):
            continue
        if name != "animal study" and not re.search(in_summary, first, re.I):
            continue
        if name == "computer model" and (_has(HEDGES, head) or _has(REAL_WORLD, first) or _has(REAL_WORLD, head)):
            continue                     # hedged already, or the models sit beside real-world data
        if _has(HUMANS, first):          # human evidence in the same study makes the caveat less important
            continue
        problems.append(f"headline drops the caveat: {name}")

    if (_has(CAUSAL, head) and _has(CORRELATIONAL, caveat_text) and not _has(r"\b(trial|randomi[sz]ed)\b", caveat_text)
            and not _has(r"\b(theorem|conjecture|proof|mathematic\w*)\b", caveat_text)):
        problems.append("headline states a cause, summary only reports a link")

    for num, unit in NUMBER.findall(head):
        if len(num) == 4 and num.startswith(("19", "20")):       # a year
            continue
        if not _mentions_number(num, caveat_text + " " + str(p.get("original_title", ""))):
            problems.append(f"headline number {num}{(' ' + unit) if unit else ''} not found in the summary")
    for w, forms in WORD_NUMBERS.items():
        if re.search(rf"\b{w}\b", head, re.I) and not any(f in caveat_text.lower() for f in forms):
            problems.append(f"headline says '{w}' but the summary gives no such figure")

    if p.get("preprint") and not _has(r"\b(preprint|not (yet )?peer[- ]reviewed|peer review)\b", caveat_text):
        problems.append("preprint without a 'not yet peer reviewed' caveat")

    for text, where in ((head, "headline"), (str(p.get("summary", "")), "summary")):
        for m in VOWEL_SOUND.finditer(text):
            if not m.group(1).lower().startswith(CONSONANT_SOUND):
                problems.append(f"grammar in {where}: '{text[max(0, m.start() - 10):m.end() + 6].strip()}'")
                break
        for m in DOUBLED.finditer(text):
            if m.group(1).lower() not in ("that", "had", "is", "very", "bye", "so"):
                problems.append(f"doubled word in {where}: '{m.group(0)}'")
    n = len(head.split())
    if n > 16:
        problems.append(f"headline too long ({n} words)")
    if n < 4:
        problems.append(f"headline too short ({n} words)")

    doi = p.get("doi") or ""
    if doi and not re.match(r"^10\.\d{4,9}/\S+$", doi):
        problems.append(f"malformed DOI {doi!r}")
    url = p.get("url") or ""
    if not url.startswith(("https://", "http://")):
        problems.append("missing or invalid link to the paper")
    pub = str(p.get("published") or "")
    cite = p.get("citation") or ""
    if pub[:4].isdigit() and f"({pub[:4]})" not in cite and pub[:4] not in cite:
        problems.append(f"citation year doesn't match publication year {pub[:4]}")
    if p.get("journal") and p["journal"].lower() not in cite.lower() and "arxiv" not in p["journal"].lower():
        problems.append("citation doesn't name the journal")
    img = p.get("image")
    if img and not (img.get("credit") and img.get("license")):
        problems.append("image without credit or licence")
    if not (p.get("summary") or "").strip() or not (p.get("why_it_matters") or "").strip():
        problems.append("missing summary text")
    return problems


def needs_headline_fix(problems: list[str]) -> bool:
    """Problems an AI headline rewrite can fix."""
    return any(x.startswith(("headline drops", "headline states", "headline number", "headline says",
                             "grammar in headline", "doubled word in headline", "headline too long")) for x in problems)


def digest_files(site: Path):
    for f in sorted((site / "data").glob("*.json")):
        if f.stem not in ("index", "latest", "topics", "search", "storylines"):
            yield f


def audit_site(site: Path) -> dict:
    """{file stem: [(rank, headline, [problems])]} for every paper with a problem, plus totals."""
    out, total, flagged = {}, 0, 0
    for f in digest_files(site):
        d = json.loads(f.read_text(encoding="utf-8"))
        rows = []
        for p in d.get("papers", []):
            total += 1
            probs = audit_paper(p)
            if probs:
                flagged += 1
                rows.append((p.get("rank"), p.get("headline", ""), probs))
        if rows:
            out[f.stem] = rows
    return {"total": total, "flagged": flagged, "files": out}


if __name__ == "__main__":       # python -m scidigest.audit public
    import sys
    from collections import Counter
    r = audit_site(Path(sys.argv[1] if len(sys.argv) > 1 else "public"))
    kinds = Counter(re.sub(r"[:'(].*", "", x).strip() for rows in r["files"].values() for _, _, ps in rows for x in ps)
    print(f"{r['flagged']} of {r['total']} papers flagged")
    for k, n in kinds.most_common():
        print(f"  {n:4d}  {k}")
    if "-v" in sys.argv:
        for stem, rows in r["files"].items():
            for rank, head, ps in rows:
                print(f"{stem} #{rank}: {head}\n      " + "\n      ".join(ps))


def fix_articles(text: str) -> str:
    """'a effect' -> 'an effect' (keeps 'a unique', 'a one-off', 'a European')."""
    def sub(m):
        word = m.group(1)
        if word.lower().startswith(CONSONANT_SOUND):
            return m.group(0)
        return ("An " if m.group(0)[0] == "A" else "an ") + word
    return VOWEL_SOUND.sub(sub, text or "")


TEXT_FIELDS = ("headline", "summary", "why_it_matters", "limitations", "previous_headline")


def fix_grammar_site(site: Path) -> int:
    """Fixes 'a' before vowel sounds in every published paper. Returns how many fields changed."""
    changed = 0
    for f in digest_files(site):
        d = json.loads(f.read_text(encoding="utf-8"))
        n = 0
        for p in d.get("papers", []):
            for k in TEXT_FIELDS:
                if isinstance(p.get(k), str):
                    new = fix_articles(p[k])
                    if new != p[k]:
                        p[k] = new
                        n += 1
        if n:
            f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
            changed += n
    return changed
