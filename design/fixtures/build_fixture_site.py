"""Builds a copy of the site with audit fixtures, for screenshots and UI tests (no AI, no network).

    python design/fixtures/build_fixture_site.py OUT_DIR

Adds to a copy of public/:
- 2026-12-20: a 3-paper digest; paper 1 has a very long title, 30 authors and LaTeX in its title and summary
- 2026-12-21: a 40-paper digest (papers pooled from earlier days)
The idea-checker states (strong prior work, nothing similar, rate limit, outage) are mocked in the
screenshot script, because the site itself has no server responses to replay.
"""
import copy
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scidigest.publish import rebuild_site  # noqa: E402


def main(out: Path) -> None:
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "public", out)
    data = out / "data"
    days = sorted(f for f in data.glob("2026-*.json"))
    base = json.loads(days[-1].read_text(encoding="utf-8"))
    pool = []
    for f in reversed(days):
        for p in json.loads(f.read_text(encoding="utf-8"))["papers"]:
            if p["url"] not in {q["url"] for q in pool}:
                pool.append(p)

    def digest(date: str, papers: list[dict]) -> dict:
        d = copy.deepcopy(base)
        d.update(id=date, date=date, period_start=date, period_end=date, title=f"Daily digest for {date}",
                 generated_at=f"{date}T06:00:00+00:00", scanned=400)
        d["papers"] = []
        for i, p in enumerate(papers, 1):
            p = copy.deepcopy(p)
            p["rank"] = i
            p["editors_pick"] = i <= 6
            p["featured_on"] = []
            d["papers"].append(p)
        return d

    three = [copy.deepcopy(p) for p in pool[:3]]
    long_p = three[0]
    long_p["original_title"] = ("Measurement of the $^{229}\\mathrm{Th}$ nuclear clock transition frequency and its "
                                "sensitivity to variations of the fine-structure constant $\\alpha$ using a "
                                "$\\mathrm{CaF}_2$ host crystal at cryogenic temperatures below $10\\,\\mathrm{K}$ "
                                "across a multi-laboratory international collaboration")
    long_p["headline"] = ("Thorium nuclear clock measured precisely enough to test whether a fundamental "
                          "constant of nature drifts over time")
    long_p["authors"] = [f"Author{n} Surname{n}" for n in range(1, 31)]
    long_p["summary"] = (long_p["summary"] + "\nThe team quoted the energy as $E = 8.355\\,\\mathrm{eV}$ and a "
                         "fractional uncertainty below $10^{-12}$.")
    long_p["citation"] = ("Surname1, A., Surname2, A., ... Surname30, A. (2026). " + long_p["original_title"]
                          + ". *Physical Review Letters*, 137, 123001. https://doi.org/10.1103/PhysRevLett.137.123001")
    long_p["journal"] = "Physical Review Letters"
    long_p["doi"] = "10.1103/PhysRevLett.137.123001"
    long_p["url"] = "https://doi.org/10.1103/PhysRevLett.137.123001"
    long_p["preprint"] = False
    long_p["abstract"] = ("We report a measurement of the $^{229}\\mathrm{Th}$ nuclear isomer transition in a "
                          "$\\mathrm{CaF}_2$ crystal with a fractional uncertainty below $10^{-12}$, and use it to bound "
                          "temporal variation of the fine-structure constant $\\alpha$.")

    (data / "2026-12-20.json").write_text(json.dumps(digest("2026-12-20", three), ensure_ascii=False, indent=1), encoding="utf-8")
    (data / "2026-12-21.json").write_text(json.dumps(digest("2026-12-21", pool[3:43]), ensure_ascii=False, indent=1), encoding="utf-8")
    rebuild_site(out)
    print(f"fixture site: {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
