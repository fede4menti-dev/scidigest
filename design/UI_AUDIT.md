# SciDigest UI audit (before the overhaul)

## How it was tested

- **Fixtures:** `design/fixtures/build_fixture_site.py` builds a copy of the site with a 3-paper digest, a
  40-paper digest, and a paper with a very long title, 30 authors and LaTeX in its title and summary. Idea Check
  responses are mocked in the screenshot script: strong prior work, nothing similar, rate limit (429), OpenAlex
  outage (503), running (no answer) and a sample report.
- **Screenshots:** `design/audit/screenshots.js` captured 24 states x 5 viewports (390, 768, 1280, 1440, 1920)
  x light and dark = 240 screenshots in `design/ui-audit/before/` (WebP; images wider than 1100px were scaled
  down to keep the repo small).
- **axe-core** (WCAG 2.2 AA and best practice) on every state at 390 and 1280, both themes:
  `design/ui-audit/before/axe-results.json`.
- **Lighthouse** (mobile) on 7 routes: `design/ui-audit/before/lighthouse.md`.

Note: full-page screenshots show the sticky top bar a second time partway down the page. That comes from
how full-page capture works and isn't a bug in the app.

## Issues

Severity follows the brief. **Critical:** misleads the user about what a paper says or about novelty, or
blocks a core task. **Major:** slows reading or confuses. **Minor:** polish.

### Critical

| # | Issue | Where | Evidence |
|---|---|---|---|
| C1 | **AI text isn't labelled where it appears.** Summaries, "Why it matters", "Caveats" and "Why it was picked" read as if they were the paper's own text. The only AI notice is in the footer and Settings. There's no model name or generation date on a card. | Report cards, home picks, search | `paper-open-long-title-latex__*` |
| C2 | **Idea Check shows "Novelty 9/10" in large type next to a green "Little prior research found" chip.** A big novelty score reads as "this is new", which the brief forbids. The caveat sits in small grey text at the very bottom. | Idea result | `idea-result-nothing-similar__*` |
| C3 | **No coverage panel in Idea Check.** What was searched (sources, number of papers reviewed, date range, known limits) is one small grey line after everything else, so a reader can't judge how much "little prior research" is worth. | Idea result | `idea-result-*` |
| C4 | **Raw LaTeX is shown to readers,** for example "$^{229}\mathrm{Th}$". This is in real published data (9 papers since 23 Nov, in original titles and citations), not only the fixture. One citation also shows a literal `<sup>‡</sup>`. | Opened card, references, Cite dialog | `paper-open-long-title-latex__*`; `python -m scidigest.audit` |
| C5 | **The paper's own abstract is never shown.** Readers can't compare the AI summary with what the authors wrote; only the original title is quoted. The pipeline doesn't store the abstract (backend request B1). | Opened card | — |

### Major

| # | Issue | Where |
|---|---|---|
| M1 | **Significance dots (10 dots, AI-estimated) look like a quality rating,** with no visible label; the meaning is only in `aria-label` and a tooltip. | Report cards |
| M2 | **Idea Check running state uses timer-based stage text** ("Planning searches…" changes every 9 s whatever the server is doing), with a spinner and no cancel button. | `idea-running__*` |
| M3 | **The storage notice and the floating tab bar together cover about 190px at the bottom of every phone screen** until the notice is dismissed, hiding card text and actions. | All phone screenshots |
| M4 | **Visual direction conflicts with the brief:** gradient blobs, frosted-glass panels, large rounded cards for everything (24px radius) and card-inside-card (cards inside a panel). Long reading happens in a 16px sans-serif with no line-length limit on wide screens. | Everywhere |
| M5 | **A 40-paper digest has no scan view:** big image cards only, so seeing all 40 means a long scroll. No progress ("12 of 40 read"), no sort, no grouping headers once "Show more" is used. | `digest-40-*` |
| M6 | **Digest titles use ISO dates** ("Daily digest for 2026-12-21") that break awkwardly on phones ("2026-" / "12-21"). | Reports |
| M7 | **Broken-image icons when a photo fails to load:** home picks show the browser's broken-image glyph over the placeholder, and opened cards can show the topic label twice. | `home__*`, `paper-open-*` |
| M8 | **Wikimedia images set a third-party cookie (`WMF-Uniq`),** which contradicts the storage notice ("SciDigest uses no cookies, ads or tracking"). Found by Lighthouse. Needs self-hosted thumbnails (backend request B6). | Every page with photos |
| M9 | **Search has a layout shift of 0.18 CLS** (footer jumps when results render) and some Europe PMC thumbnails are blocked by the browser (`NotSameOrigin`), leaving empty boxes. | `search-results__*` |
| M10 | **Large daily pages are slow on phones:** a 40-paper report has FCP 2.4 s and LCP 5.3 s (Lighthouse mobile), because every summary for every paper is in the HTML and the first image is lazy-loaded. | Reports |
| M11 | **Idea Check input page is a wall of text:** a 5-line description above the box, plus about 90 words of privacy text inside the form. No guidance on what makes a good idea (hypothesis, method, population). | `idea-signed-in-empty__*` |
| M12 | **Idea Check related papers show "cited 900×"** with no date for when the count was fetched, and no similarity measure beyond a three-level relevance label. | Idea result |
| M13 | **No keyboard shortcuts, no command palette, and the reading position isn't kept** between visits (filters are). | Everywhere |
| M14 | **Saved is a plain list:** no search, tags, notes, sorting or bulk actions; saved idea checks only appear on the Idea Check page. | `saved-populated__*` |

### Minor

| # | Issue |
|---|---|
| m1 | axe: the active tab label in the phone tab bar fails contrast in light mode (2.69:1, 10px text). |
| m2 | axe: the floating Save button on an opened card is partly covered by the sticky top bar (target size). |
| m3 | axe: the Cite dialog's scrollable preview isn't keyboard-focusable. |
| m4 | Dates are US style ("Dec 14, 2026"); the brief asks for "14 Dec 2026", with relative time only as a hint. |
| m5 | "Learn more" link text is non-descriptive (Lighthouse SEO). |
| m6 | No monospace for DOIs; no `tabular-nums` in scores and counts. |
| m7 | Feature tiles on the home page repeat the hero copy. |
| m8 | On desktop, the content column is about 740px wide with large empty sides; nothing uses the extra space. |
| m9 | Jargon (preprint, open access, phase 1 trial) is explained only inside Key terms, not on first use in badges. |

Already good: no JavaScript errors in any state; every page scores 100 for accessibility in Lighthouse;
earlier work fixed tap targets, overflow at 320px and heading order; trust data (DOI, journal, date, preprint
badge, image credits and licences, citations) is present on every paper.

## Heuristic review

| Heuristic | Rating | Notes |
|---|---|---|
| 1. Visibility of system status | Weak | Fake stage text in Idea Check (M2); no read progress in digests (M5). |
| 2. Match with the real world | Good | Plain-language headlines; level and time options speak to students. ISO dates in titles (M6). |
| 3. User control and freedom | Fair | No cancel for an idea check; no undo on Remove in Saved. |
| 4. Consistency and standards | Fair | Three card styles (pick, card, item) for one concept (a paper). |
| 5. Error prevention | Good | Character count, minimum length, sample questions. |
| 6. Recognise rather than recall | Fair | No recent searches; topic chips scroll out of view. |
| 7. Flexibility and efficiency | Weak | No keyboard shortcuts or command palette (M13); no scan view (M5). |
| 8. Aesthetic and minimalist design | Weak | Decorative gradients and glass (M4); text walls on Idea Check (M11). |
| 9. Help users recover from errors | Fair | Errors are plain language, but no retry button and no countdown on rate limits. |
| 10. Help and documentation | Fair | Key terms help; no first-use tooltips for jargon (m9). |
| Trust 6.1, AI labelled | **Fails** | C1. |
| Trust 6.2, sources one click away | Passes | DOI link, journal, date and preprint badge on every opened paper. |
| Trust 6.3, never overstate | **Fails** | C2, C3, M1, M12. |

## Top 10 changes, in order of impact

1. **Label all AI text** with a consistent "AI summary" block, showing the model and the generation date, visually separate from the paper's own words (C1; needs B2 for the exact model and date).
2. **Rebuild the Idea Check result** around an honest verdict (icon, text and colour; never "novel"), a coverage panel, ranked prior work with a reason for each, and a "what seems new" column. Drop the big novelty number or demote it (C2, C3, M12).
3. **Render LaTeX with KaTeX** in titles, citations and summaries, and strip stray HTML from citations (C4).
4. **Show the abstract as "From the paper"** next to the AI summary, once the pipeline stores it (C5, B1).
5. **New design system:** a serif reading face at 17 to 18px with a 70-character measure, Inter for the interface, a quiet neutral palette, 4 and 8px radii, no gradients or glass, and dividers instead of cards. Tokens in one file with a contrast-check script (M4, m6).
6. **Scan view and Read view for digests,** with sticky topic headers, sorting, and "12 of 40 read" progress (M5).
7. **Fix the phone bottom edge:** a docked tab bar and a one-line notice that doesn't cover content (M3).
8. **Idea Check running state** with honest copy, a skeleton, and a Cancel button that aborts the request (M2). Real stages need streaming from the Worker (B5).
9. **Performance:** paint the first card's image eagerly, defer the rest of the summaries, and fix the search layout shift (M9, M10).
10. **Keyboard and command palette:** J/K, O, S, / and ?, plus Ctrl+K or ⌘K, and remember the reading position (M13).
