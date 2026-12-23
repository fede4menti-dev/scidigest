# UI test scripts

Serve a fixture copy of the site first:

    SCIDIGEST_IDEA_URL=https://fake-worker.test python design/fixtures/build_fixture_site.py /tmp/fx
    (cd /tmp/fx && python -m http.server 8800)

Then, with Playwright installed:

| Script | What it does |
|---|---|
| `screenshots.js` | Every screen and state at 5 widths, light and dark, plus axe-core results |
| `clickall.js` | Presses every button, link and control on each page (one fresh page per control) and logs errors, broken links, dialogs Esc can't close and controls that do nothing. `PAGES=`, `VP=1280x800`, `SIGNED=1`, `LOG=` |
| `monkey.js` | An impatient user: hundreds of random taps, typing, scrolling, back/forward and resizing in one session. `STEPS=`, `SEED=`, `W=`, `SIGNED=1` |
| `verify.js` | One browser check per item in `design/FIX_LIST.md` |

Idea Check responses are mocked inside the scripts, so nothing calls the real server or costs money.
