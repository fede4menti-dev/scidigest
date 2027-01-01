"""Render digests (daily, weekly, monthly) as HTML and Markdown.

Everything is rendered from the digest JSON (see publish.py), so daily pages, review
pages and pages rebuilt later all look the same."""
from __future__ import annotations

import re
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace as NS

from jinja2 import Environment, FileSystemLoader, select_autoescape
from markupsafe import Markup, escape

from .citations import apa

TEMPLATES = Path(__file__).parent / "templates"

# Bump when the privacy policy or terms change; sign-ups record the version accepted.
LEGAL_VERSION = "2026-11-30"
LEGAL_UPDATED = "November 30, 2026"


def build_entries(picks, summaries, free=None, featured=None):
    """Combine ranked articles, their summaries and free copies into report entries."""
    free = free or [None] * len(picks)
    featured = featured or [[] for _ in picks]
    entries = []
    for n, ((article, pick), s, copy, before) in enumerate(zip(picks, summaries, free, featured), start=1):
        entries.append({
            "n": n,
            "article": article,
            "pick": pick,
            "s": s,
            "free": copy,
            "featured_on": before,
            "citation": apa(article),
            "url": f"https://doi.org/{article.doi}" if article.doi else article.link,
        })
    return entries


# ------------------------------------------------------------- formatting

def long_date(d: date) -> str:
    return f"{d:%A} {d.day} {d:%B} {d.year}"


def short_date(d: date, with_year: bool = True) -> str:
    return f"{d.day} {d:%b} {d.year}" if with_year else f"{d.day} {d:%b}"


def iso_to_date(s: str | None) -> date | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).date()
    except ValueError:
        try:
            return date.fromisoformat(s[:10])
        except ValueError:
            return None


def period_label(start: date, end: date) -> str:
    if start.year == end.year and start.month == end.month:
        return f"{start.day} to {short_date(end)}"
    if start.year == end.year:
        return f"{short_date(start, with_year=False)} to {short_date(end)}"
    return f"{short_date(start)} to {short_date(end)}"


def headings(digest: dict) -> tuple[str, str]:
    """(title, subtitle) for the top of a page."""
    kind = digest.get("kind", "daily")
    n = len(digest["papers"])
    if kind == "daily":
        d = date.fromisoformat(digest["date"])
        sub = (f"{n} papers chosen from {digest['scanned']} recent research articles "
               f"in {len(digest['journals'])} journal{'s' if len(digest['journals']) != 1 else ''}")
        return f"{d:%A} {d.day} {d:%B}", sub
    start, end = date.fromisoformat(digest["period_start"]), date.fromisoformat(digest["period_end"])
    span = "week" if kind == "weekly" else "month"
    when = "" if kind == "weekly" else f"{period_label(start, end)} · "   # weekly titles already show the dates
    sub = (f"{when}The {n} most important papers of the {span}, "
           f"from {digest['scanned']} featured in the daily digests")
    return digest["title"], sub


def _group(topic: str | None) -> str:
    from .taxonomy import TOPICS
    return TOPICS[topic]["group"] if topic in TOPICS else ""


def excerpt(summary: str, limit: int = 230) -> str:
    """The opening of the summary, cut at a sentence or word boundary."""
    first = next((p.strip() for p in summary.split("\n") if p.strip()), "")
    if len(first) <= limit:
        return first
    cut = first[:limit]
    end = max(cut.rfind(". "), cut.rfind("? "), cut.rfind("! "))
    return cut[: end + 1] if end >= 60 else cut[: cut.rfind(" ")].rstrip(",;:") + "…"


def _italicize_journal(citation: str, journal: str) -> str:
    i = citation.rfind(journal)  # the journal name comes after the title
    return citation if i < 0 else f"{citation[:i]}*{journal}*{citation[i + len(journal):]}"


def entries_from_json(digest: dict) -> list[dict]:
    is_review = digest.get("kind", "daily") != "daily"
    from .texfmt import tex_to_text
    out = []
    for p in digest["papers"]:
        p = {**p, **{k: tex_to_text(p.get(k)) for k in ("headline", "original_title", "summary", "why_it_matters",
                                                         "limitations", "citation", "reason") if p.get(k)}}
        free = p.get("free_copy")
        pub = iso_to_date(p.get("published"))
        featured = [d for d in (iso_to_date(x) for x in p.get("featured_on") or []) if d]
        if featured:
            dates = ", ".join(short_date(d) for d in featured)
            featured_label = (f"From the daily digest of {dates}" if is_review else f"Also featured on {dates}")
        else:
            featured_label = ""
        out.append({
            "n": p["rank"],
            "article": NS(title=p["original_title"], journal=p["journal"]),
            "pick": {"field": p["field"], "score": p["significance"], "reason": p.get("reason", "")},
            "s": {"headline": p["headline"], "summary": p["summary"], "why_it_matters": p["why_it_matters"],
                  "limitations": p.get("limitations", ""), "key_terms": p.get("key_terms", []),
                  "based_on": p.get("based_on", "abstract")},
            "free": NS(**free) if free else None,
            "citation": _italicize_journal(p["citation"], p["journal"]),
            "url": p["url"],
            "published_label": f"Published {short_date(pub)}" if pub else "Publication date not listed",
            "featured_label": featured_label,
            "image": NS(**p["image"]) if p.get("image") else None,
            "intro": excerpt(p["summary"]),
            "topic": p.get("category") or "",
            "group": _group(p.get("category")),
            "topic_name": p.get("category_name") or p["field"],
            "editors_pick": p.get("editors_pick", True),
            "preprint": p.get("preprint", False),
            "abstract": tex_to_text(p.get("abstract") or ""),
            "cite": {"authors": p.get("authors") or [], "doi": p.get("doi") or "", "year": pub.year if pub else ""},
        })
    return out


def _env() -> Environment:
    env = Environment(loader=FileSystemLoader(TEMPLATES),
                      autoescape=select_autoescape(["html", "html.j2"]))
    env.filters["md_italics"] = lambda t: Markup(re.sub(r"\*(.+?)\*", r"<em>\1</em>", str(escape(t))))
    return env


def site_context(root: str, active: str = "home") -> dict:
    """Shared by every site page: topics for the Settings panel, the path to the site root,
    which tab is active, and the default idea checker address (SCIDIGEST_IDEA_URL)."""
    import os
    from .taxonomy import TOPICS, as_json
    from datetime import datetime, timezone
    payments = os.environ.get("SCIDIGEST_PAYMENTS", "").strip() == "1"
    email = os.environ.get("SCIDIGEST_CONTACT_EMAIL", "").strip()
    # Without a contact email, "Contact" opens the built-in feedback form (no personal details shown).
    contact_url = f"mailto:{email}" if email else "#feedback"
    return dict(payments=payments, taxonomy=as_json(), topic_names={t: v["name"] for t, v in TOPICS.items()}, root=root,
                active=active, idea_url=os.environ.get("SCIDIGEST_IDEA_URL", "/api").strip(),   # /api = the site's own proxy
                build=datetime.now(timezone.utc).strftime("%-d %b %Y"),
                operator=os.environ.get("SCIDIGEST_OPERATOR", "").strip() or "the SciDigest maintainer",
                contact_url=contact_url, contact_label=email or "the feedback form",
                legal_updated=LEGAL_UPDATED, legal_version=LEGAL_VERSION,
                site_url=(os.environ.get("SCIDIGEST_SITE_URL", "").strip()
                          or "https://scidigest.pages.dev/").rstrip("/") + "/",
                appstore_url=os.environ.get("SCIDIGEST_APPSTORE_URL", "").strip(),
                meta_title="SciDigest: science, explained daily",
                meta_desc=("The most important new research from nearly 40 journals, including Nature, Science, Cell and NEJM, "
                           "explained in plain language every day. Free, no ads, no tracking."),
                meta_path="")


# Storylines for the whole site ({paper url: [related papers]}), set by publish.rebuild_site before the
# report pages are rendered. Empty when a single report is rendered on its own.
STORYLINES: dict = {}


def _context(digest: dict) -> dict:
    from .taxonomy import TOPIC_IDS
    title, subtitle = headings(digest)
    entries = entries_from_json(digest)
    for e in entries:
        e["story"] = [{**l, "date_label": short_date(date.fromisoformat(l["d"]))} for l in STORYLINES.get(e["url"], [])]
    order = {t: i for i, t in enumerate(TOPIC_IDS)}
    others = [e for e in entries if not e["editors_pick"]]
    groups = {}
    for e in sorted(others, key=lambda e: (order.get(e["topic"], 99), -e["pick"]["score"])):
        groups.setdefault(e["topic_name"], []).append(e)
    topics = sorted({(e["topic"], e["topic_name"]) for e in entries if e["topic"]},
                    key=lambda t: order.get(t[0], 99))
    return dict(**site_context(root="../", active="report"), report_id=digest.get("id") or digest["date"], entries=entries, editors=[e for e in entries if e["editors_pick"]],
                by_topic=list(groups.items()), topics=topics, title=title, subtitle=subtitle,
                intro=digest.get("intro", ""), ai=digest["ai_summaries"],
                is_review=digest.get("kind", "daily") != "daily",
                written=_written_label(digest), model_label=_model_label(digest.get("model", "")))


def _written_label(digest: dict) -> str:
    """The date the summaries were written, for the AI label (reviews reuse the dailies' summaries)."""
    d = iso_to_date(digest.get("generated_at"))
    if digest.get("kind", "daily") != "daily":
        return ""
    return short_date(d) if d else ""


def _model_label(model: str) -> str:
    """'claude-sonnet-5-5' -> 'Claude Sonnet 5.5'."""
    if not model:
        return "Claude"
    parts = model.split("-")
    if parts[0] != "claude":
        return model
    name = " ".join(p.capitalize() for p in parts[1:] if not p.isdigit())
    ver = ".".join(p for p in parts[1:] if p.isdigit())
    return f"Claude {name} {ver}".strip()


def html_from_json(digest: dict) -> str:
    ctx = _context(digest)
    first = ctx["entries"][0]["s"]["headline"] if ctx["entries"] else ""
    when = long_date(date.fromisoformat(digest["date"])) if digest.get("kind", "daily") == "daily" else ""
    ctx.update(meta_title=(f"Daily digest, {when} · SciDigest" if when else f"{ctx['title']} · SciDigest"),
               meta_desc=(f"{ctx['subtitle']}. Top pick: {first}" if first else ctx["subtitle"])[:300],
               meta_path=f"reports/{ctx['report_id']}.html")
    return _env().get_template("report.html.j2").render(**ctx)


def markdown_from_json(digest: dict) -> str:
    return _env().get_template("report.md.j2").render(**_context(digest))


def render(digest: dict, out_dir: Path) -> tuple[Path, Path]:
    """Write <out>/science-digest-<id>.html and .md for a digest."""
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = digest.get("id") or digest["date"]
    html_path = out_dir / f"science-digest-{stem}.html"
    md_path = out_dir / f"science-digest-{stem}.md"
    html_path.write_text(html_from_json(digest), encoding="utf-8")
    md_path.write_text(markdown_from_json(digest), encoding="utf-8")
    return html_path, md_path
