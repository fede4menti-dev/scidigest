# Fix list (December 2026 test run)

Found by pressing every control on every page (about 1,900 presses at phone and desktop size), by impatient
"monkey" sessions (random fast taps, typing, back and forward, resizing), and by walking through each task as
a reader would. Items are struck through when done.

## Bugs

1. ~~Share does nothing (and throws an error) when the browser blocks the clipboard. Same risk for Copy citation.~~
2. ~~On a 320px phone at the largest text size, the tab bar labels collide ("Idea CheckSettings").~~
3. ~~The storage notice covers the bottom of the screen and toasts land on top of it.~~
4. ~~Broken-image icons show when a photo fails to load (home picks, search, saved).~~
5. ~~Signed out on Idea Check: tapping a past check in "Your recent checks" does nothing visible.~~
6. ~~Search: going back from a result loses the query (the list resets to everything).~~
7. ~~Offline: opening a page that was never visited silently shows the home page instead of saying you're offline.~~
8. ~~Raw LaTeX in real titles and citations ("$^{229}\mathrm{Th}$"), and a stray `<sup>` tag in one citation.~~
9. ~~Digest titles use ISO dates ("Daily digest for 2026-12-21") that break badly on phones.~~
10. ~~Daily run logs don't show what a run cost when every request was batched.~~

## UI changes

11. ~~Label every AI-written block ("AI summary", with the date), separate from the paper's own text.~~
12. ~~Idea Check result: replace the big "Novelty 9/10" with an honest verdict, and add a clear coverage panel~~
    ~~(what was searched, how many papers were read, what that does and doesn't prove).~~
13. ~~Label the significance dots so they don't read as a quality score.~~
14. ~~Undo for Remove (Saved) and for un-saving a paper.~~
15. ~~Idea Check: a Cancel button while a check runs, and honest progress text.~~
16. ~~Calmer look: fewer gradients and glass effects, flatter cards, a serif reading face for summaries,~~
    ~~and a readable line length.~~

## New features (no running costs)

17. ~~Keyboard shortcuts on digest pages: J and K for the next and previous paper, O to open or close, S to~~
    ~~save, / to search, ? to show the list.~~
18. ~~Reading progress on digest pages ("4 of 20 read") and estimated reading time.~~
19. ~~Search: recent searches, and the query kept in the address so links and Back work.~~
20. ~~Show each paper's abstract as "From the paper" (the pipeline now stores it; no extra AI cost).~~

## Found while fixing (also done)

21. ~~An opened paper without a photo showed its topic twice, as a banner and as a label.~~
22. ~~"Idea Check" was still clipped in the tab bar below 360px wide: it now reads "Ideas" there.~~
23. ~~A very long recent search stretched the search page wider than a phone screen.~~
24. ~~On desktop, an opened paper's Save button sat under the sticky top bar.~~
25. ~~In dark mode, the grey caption of a selected option in Settings was too faint to read.~~

## How it was checked

- Every control pressed (and pressed twice) on every page, at phone and desktop size, signed in and out: no
  JavaScript errors, no broken links, no dialog that Esc can't close.
- 3,300 random fast actions in "monkey" sessions: nothing broke apart from intended pop-ups opening over
  another one (for example a confirmation over Settings).
- One browser check per item above (`verify.js`): 18 of 18 pass.
- axe-core, WCAG 2.2 AA: 40 scans across 10 page states, light and dark, phone and desktop: 0 problems.
- Unit tests: 57 pass.
