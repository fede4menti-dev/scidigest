# Lighthouse (mobile, local server) before the overhaul

Served by a local Python server, so the text-compression and cache-policy findings don't apply to GitHub Pages.

| Route | Performance | Accessibility | Best practices | SEO | FCP | LCP | CLS | TBT |
|---|---|---|---|---|---|---|---|---|
| index | 89 | 100 | 79 | 92 | 1.1 s | 3.7 s | 0.013 | 20 ms |
| search | 81 | 100 | 75 | 92 | 0.9 s | 3.6 s | 0.181 | 130 ms |
| saved | 100 | 100 | 100 | 92 | 0.9 s | 1.7 s | 0.006 | 0 ms |
| idea | 99 | 100 | 100 | 92 | 0.9 s | 1.9 s | 0.056 | 0 ms |
| reports/2026-12-21 | 77 | 100 | 79 | 92 | 2.4 s | 5.3 s | 0.011 | 10 ms |
| reports/weekly-2026-12-13 | 95 | 100 | 79 | 92 | 1.8 s | 2.8 s | 0.01 | 10 ms |
| privacy | 100 | 100 | 100 | 100 | 0.9 s | 1.9 s | 0.01 | 0 ms |
