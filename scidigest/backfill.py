"""Give a topic to published papers that don't have one (digests made before topics existed,
or a paper the ranker returned without a valid topic). Runs as part of each --site run."""
from __future__ import annotations

import json
import re
from pathlib import Path

from .taxonomy import TOPIC_IDS, TOPICS, prompt_list, topic_name

# Keyword fallback for runs without AI. Checked in order; first match wins.
KEYWORDS = [
    ("astronomy", r"astro|cosmo|galax|planet|stellar|\bstars?\b|telescope|pulsar|black hole"),
    ("climate", r"climate|atmospher|carbon cycle|biogeochem|sustainab|environmental|ocean and atmos|emission"),
    ("earth_water", r"geolog|seism|earthquake|volcan|hydrolog|ocean|glacier|limnolog|hazard"),
    ("materials", r"material|nano|polymer|perovskite|semiconductor|metallurg|battery|catalys"),
    ("chemistry", r"chemi|molecul(e|ar) synthesis|organic synthesis|spectroscop"),
    ("physics", r"physic|quantum|optic|photon|laser|condensed matter|fluid|plasma|particle"),
    ("math_stats", r"mathemat|statist|topolog|algebra|geometr|probabil"),
    ("computing", r"comput|machine learning|artificial intelligence|\bai\b|algorithm|cyber|data science"),
    ("applied_tech", r"robot|biomedical eng|bioengineer|biotech|control system|energy science"),
    ("core_engineering", r"engineer|aerospace|civil|electrical|mechanical"),
    ("behavioral", r"psycholog|behaviou?ral science|cognit|mental health|psychiatr"),
    ("therapeutics", r"pharmac|drug|nursing|dentist|public health|epidemiolog|global health|vaccin"),
    ("clinical", r"medicine|clinical|oncolog|cancer|cardio|neurolog|alzheimer|infectious|disease|trial"),
    ("ecology", r"ecolog|conservation|biodivers|zoolog|plant|entomolog|insect|moth|bioinformatic|animal behaviou?r"),
    ("cell_molecular", r"cell biol|molecular|genetic|genom|biochem|structural biol"),
    ("organismal", r"neuro|immun|microbi|virolog|physiolog|developmental|evolution|palaeo|paleo|anthropolog"),
    ("social_economic", r"econom|financ|sociolog|politic|policy|educat|geograph"),
    ("resources", r"agricultur|forestry|food|veterinar|crop|water resource"),
]


def guess_topic(field: str, headline: str = "", journal: str = "") -> str | None:
    text = f"{field} | {headline} | {journal}".lower()
    for tid, pattern in KEYWORDS:
        if re.search(pattern, text):
            return tid
    return None


def _ai_topics(papers: list[dict]) -> list[str | None]:
    from . import ai
    schema = {
        "type": "object",
        "properties": {"topics": {"type": "array", "items": {"type": "string", "enum": TOPIC_IDS}}},
        "required": ["topics"],
        "additionalProperties": False,
    }
    listing = "\n".join(f"[{i}] {p['field']} | {p['journal']} | {p['headline']}" for i, p in enumerate(papers))
    data = ai.ask_json_cheap(
        "Assign each research paper to the single closest topic id from this list:\n" + prompt_list(),
        f"Return one topic id per paper, in order ({len(papers)} papers).\n\n{listing}",
        schema, effort="low", max_tokens=4000)
    topics = data.get("topics", [])
    return [topics[i] if i < len(topics) and topics[i] in TOPICS else None for i in range(len(papers))]


def backfill_topics(site: Path, use_ai: bool, log=print) -> int:
    """Tag untagged papers in every published digest. Returns how many were tagged."""
    data = site / "data"
    if not data.exists():
        return 0
    files, missing = {}, []
    for f in data.glob("*.json"):
        if f.stem in ("index", "latest", "topics", "search", "storylines"):
            continue
        d = json.loads(f.read_text(encoding="utf-8"))
        files[f] = d
        missing += [p for p in d["papers"] if p.get("category") not in TOPICS]
    if not missing:
        return 0
    guesses = [None] * len(missing)
    if use_ai:
        try:
            guesses = _ai_topics(missing)
        except Exception as exc:
            log(f"  ! topic backfill with AI failed ({exc}); using keyword matching")
    for p, g in zip(missing, guesses):
        tid = g or guess_topic(p["field"], p["headline"], p["journal"])
        if tid:
            p["category"], p["category_name"] = tid, topic_name(tid)
            p.setdefault("editors_pick", True)
    for f, d in files.items():
        f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    done = sum(1 for p in missing if p.get("category") in TOPICS)
    log(f"  gave topics to {done} older paper(s)")
    return done


def backfill_images(site: Path, days: int = 7, max_lookups: int = 20, log=print, pause: float = 1.0,
                    prewarm_newest: bool = True) -> int:
    """No AI. In the last `days` daily digests: turn links to full-size Wikimedia originals into
    thumbnails, and look up a free-licensed photo for papers that still have none (a few per run,
    politely spaced). Returns how many papers changed."""
    import time
    from .images import COMMONS_ORIGINAL, thumb_url, wikimedia_image

    data = site / "data"
    if not data.exists():
        return 0
    files = sorted(data.glob("????-??-??.json"))[-days:]
    changed, lookups = 0, 0
    in_use = used_images(site)
    for f in reversed(files):                       # newest first
        d = json.loads(f.read_text(encoding="utf-8"))
        dirty = False
        for p in d["papers"]:
            img = p.get("image")
            if img and img.get("kind") == "illustration" and COMMONS_ORIGINAL.match(img.get("url", "")):
                img["url"] = thumb_url(img["url"], None)
                dirty = True
                changed += 1
            elif not img and lookups < max_lookups:
                lookups += 1
                query = p.get("image_query") or p.get("field") or ""
                found = wikimedia_image(query, log=log, fallback=p.get("field", ""), exclude=in_use)
                if found:
                    p["image"] = found
                    in_use.add(found.get("source_url", ""))
                    dirty = True
                    changed += 1
                if pause:
                    time.sleep(pause)
        if dirty:
            f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    if changed:
        log(f"  fixed or added images for {changed} paper(s)")
    if files and prewarm_newest:
        from .images import prewarm
        newest = json.loads(files[-1].read_text(encoding="utf-8"))
        prewarm([p["image"]["url"] for p in newest["papers"]
                 if p.get("image") and "wikimedia.org" in p["image"].get("url", "")], pause=pause, log=log)
    return changed


def audit_images(site: Path, days: int = 60, log=print) -> int:
    """No AI. Re-check published Wikimedia photos against the content rules (no politics, conflict,
    public figures or people) and remove any that fail, so backfill_images can find a replacement."""
    from urllib.parse import unquote
    from .images import allowed_photo, commons_metadata

    data = site / "data"
    if not data.exists():
        return 0
    files = sorted(data.glob("????-??-??.json"))[-days:]
    docs, titles = {}, set()
    for f in files:
        d = json.loads(f.read_text(encoding="utf-8"))
        docs[f] = d
        for p in d["papers"]:
            src = (p.get("image") or {}).get("source_url", "")
            if (p.get("image") or {}).get("kind") == "illustration" and "/wiki/File:" in src:
                titles.add(unquote(src.split("/wiki/", 1)[1]).replace("_", " "))
    if not titles:
        return 0
    try:
        meta = commons_metadata(sorted(titles))
    except Exception as exc:
        log(f"  ! couldn't re-check photos ({exc}); will try next run")
        return 0
    removed = 0
    for f, d in docs.items():
        dirty = False
        for p in d["papers"]:
            img = p.get("image") or {}
            src = img.get("source_url", "")
            if img.get("kind") != "illustration" or "/wiki/File:" not in src:
                continue
            title = unquote(src.split("/wiki/", 1)[1]).replace("_", " ")
            m = meta.get(title)
            # Content rules only; relevance is checked when a photo is first chosen.
            if m is not None and not allowed_photo(title, m):
                log(f"  removed photo '{title[:70]}' from '{p['headline'][:50]}'")
                p["image"] = None
                dirty = True
                removed += 1
        if dirty:
            f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    return removed


def _paper_id(p: dict) -> str:
    return (p.get("doi") or p.get("url") or p.get("original_title") or p.get("headline") or "").lower()


def used_images(site, days: int = 14) -> set:
    """Source pages of every image published in the last `days` daily digests."""
    from .images import image_key
    data = site / "data" if site else None
    if not data or not data.exists():
        return set()
    out = set()
    for f in sorted(data.glob("????-??-??.json"))[-days:]:
        for p in json.loads(f.read_text(encoding="utf-8"))["papers"]:
            k = image_key(p.get("image"))
            if k:
                out.add(k)
    return out


def dedupe_images(site: Path, days: int = 14, log=print) -> int:
    """No AI, no network. Within the last `days` daily digests, a photo stays with the first paper that
    used it (by date, then rank); later, different papers using the same photo lose it, so
    backfill_images can give them a fresh one. The same paper featured again keeps its photo."""
    from .images import image_key
    data = site / "data"
    if not data.exists():
        return 0
    owner: dict = {}
    removed = 0
    for f in sorted(data.glob("????-??-??.json"))[-days:]:          # oldest first
        d = json.loads(f.read_text(encoding="utf-8"))
        dirty = False
        for p in sorted(d["papers"], key=lambda p: p.get("rank", 0)):
            k = image_key(p.get("image"))
            if not k:
                continue
            first = owner.setdefault(k, _paper_id(p))
            if first != _paper_id(p):
                p["image"] = None
                dirty = True
                removed += 1
        if dirty:
            f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    if removed:
        log(f"  removed {removed} duplicate photo(s); fresh ones will be found")
    return removed


# ------------------------------------------------------------------ clearer headlines

HEADLINE_SYSTEM = """You rewrite headlines of science news cards so a student scrolling past gets the
finding in one quick read. For each paper you get its current headline and a plain-language summary.

Rules for each new headline:
- Say what was found as you would tell a friend: a clear subject, an active verb, the result.
  Prefer "X does Y" over a pile of nouns. One idea only, at most 12 words.
- Everyday words. No jargon or abbreviations except ones everybody knows (DNA, AI, MRI, virus).
  No stacked or hyphenated labels like "AI-selected women".
- Interesting through what is concrete or surprising in the result, never through hype words,
  questions or teasers.
- Keep it true: use only what the summary says. Keep "in mice", "in a small trial", "may",
  "linked to" when they apply; never turn a correlation, a model or an early result into a fact.
- If the current headline already follows these rules, return it unchanged.
Example: "AI-selected women benefit from extra MRI after normal mammograms, trial finds"
becomes "AI picks who needs MRI after a clear mammogram, catching cancers earlier"."""


def _ai_headlines(papers: list[dict]) -> list[str]:
    from . import ai
    schema = {
        "type": "object",
        "properties": {"headlines": {"type": "array", "items": {"type": "string"}}},
        "required": ["headlines"],
        "additionalProperties": False,
    }
    listing = "\n\n".join(
        f"[{i}] Current: {p['headline']}\nSummary: {p.get('summary', '')[:900]}\n"
        f"Limitations: {p.get('limitations', '')[:300]}" for i, p in enumerate(papers))
    data = ai.ask_json_cheap(HEADLINE_SYSTEM,
                             f"Return exactly {len(papers)} headlines, in order.\n\n{listing}",
                             schema, effort="low", max_tokens=4000)
    return data.get("headlines", [])


def retitle_recent(site: Path, days: int = 10, log=print) -> int:
    """One-time: give recent AI-written digests the clearer headline style (one cheap call per day).
    Reviews and repeat appearances pick up the new headline for the same paper. Returns papers changed."""
    from datetime import date, timedelta
    data = site / "data"
    if not data.exists():
        return 0
    cutoff = (date.today() - timedelta(days=days)).isoformat()
    files = {}
    for f in sorted(data.glob("*.json")):
        if f.stem in ("index", "latest", "topics", "search", "storylines"):
            continue
        files[f] = json.loads(f.read_text(encoding="utf-8"))
    new_titles, changed_files = {}, set()
    for f, d in files.items():
        if d.get("kind", "daily") != "daily" or not d.get("ai_summaries") or d.get("headlines_v", 0) >= 2:
            continue
        if str(d.get("date", "")) < cutoff:
            continue
        papers = [p for p in d["papers"] if p.get("url") not in new_titles]
        try:
            heads = _ai_headlines(papers) if papers else []
        except Exception as exc:
            log(f"  ! headline rewrite for {f.stem} failed ({exc}); keeping the old ones")
            continue
        for p, h in zip(papers, heads):
            h = " ".join(str(h).split()).strip().strip('"')
            if 3 <= len(h.split()) <= 16:
                new_titles[p.get("url")] = h
        d["headlines_v"] = 2
        changed_files.add(f)
    if not new_titles:
        for f in changed_files:
            f.write_text(json.dumps(files[f], ensure_ascii=False, indent=1), encoding="utf-8")
        return 0
    count = 0
    for f, d in files.items():               # dailies, repeats on other days, and reviews
        for p in d["papers"]:
            h = new_titles.get(p.get("url"))
            if h and p.get("headline") != h:
                p.setdefault("previous_headline", p["headline"])
                p["headline"] = h
                count += 1
                changed_files.add(f)
    for f in changed_files:
        f.write_text(json.dumps(files[f], ensure_ascii=False, indent=1), encoding="utf-8")
    log(f"  rewrote {len(new_titles)} headline(s) in a clearer style")
    return count


# ------------------------------------------------------------------ accuracy fixes

FIX_SYSTEM = HEADLINE_SYSTEM + """

These headlines were flagged by an automatic accuracy check. Each paper lists what was flagged.
Fix exactly those problems: put back a caveat that was dropped (for example "in mice", "in cells",
"models suggest"), use only numbers that appear in the summary or original title, say "linked to"
instead of a cause when the study only found a link, fix grammar, and keep it to 15 words or fewer.
If a flag is wrong because the headline is already accurate, return the headline unchanged."""


def fix_flagged_headlines(site: Path, days: int = 14, log=print) -> int:
    """Sends headlines the accuracy audit flags back to the AI once, then keeps a fix only if it passes
    the audit. Applies the new headline to the same paper in every file. Returns papers changed."""
    from datetime import date, timedelta
    from . import ai
    from .audit import audit_paper, digest_files, needs_headline_fix
    cutoff = (date.today() - timedelta(days=days)).isoformat()
    files = {f: json.loads(f.read_text(encoding="utf-8")) for f in digest_files(site)}
    todo = {}
    for f, d in files.items():
        if str(d.get("date", "")) < cutoff or not d.get("ai_summaries", True):
            continue
        for p in d.get("papers", []):
            probs = audit_paper(p)
            if p.get("url") and not p.get("audit_checked") and needs_headline_fix(probs):
                todo.setdefault(p["url"], (p, probs))
    if not todo:
        return 0
    items = list(todo.values())
    schema = {"type": "object", "properties": {"headlines": {"type": "array", "items": {"type": "string"}}},
              "required": ["headlines"], "additionalProperties": False}
    listing = "\n\n".join(
        f"[{i}] Current: {p['headline']}\nFlagged: {'; '.join(probs)}\nOriginal title: {p.get('original_title', '')}\n"
        f"Summary: {p.get('summary', '')[:1200]}\nLimitations: {p.get('limitations', '')[:400]}"
        for i, (p, probs) in enumerate(items))
    try:
        heads = ai.ask_json_cheap(FIX_SYSTEM, f"Return exactly {len(items)} headlines, in order.\n\n{listing}",
                                  schema, effort="low", max_tokens=4000).get("headlines", [])
    except Exception as exc:
        log(f"  ! accuracy fix failed ({exc}); keeping the old headlines")
        return 0
    fixes = {}
    for (p, _), h in zip(items, heads):
        h = " ".join(str(h).split()).strip().strip('"')
        trial = {**p, "headline": h}
        if 3 <= len(h.split()) <= 16 and not needs_headline_fix(audit_paper(trial)):
            fixes[p["url"]] = h
    count = 0
    for f, d in files.items():
        dirty = False
        for p in d.get("papers", []):
            if p.get("url") in todo:
                p["audit_checked"] = 1          # one attempt per paper, so it never costs twice
                dirty = True
                h = fixes.get(p["url"])
                if h and h != p["headline"]:
                    p.setdefault("previous_headline", p["headline"])
                    p["headline"] = h
                    count += 1
        if dirty:
            f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    log(f"  accuracy check: {len(todo)} headline(s) flagged, {len(fixes)} fixed")
    return count
