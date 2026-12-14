# Backend changes the UI overhaul would need

The overhaul is frontend-only. These items need changes to the pipeline or the Worker, so they need the
owner's approval first. Nothing here has been changed.

| # | Request | Why the UI needs it | Where | Cost or risk |
|---|---|---|---|---|
| B1 | Store each paper's abstract in the daily JSON (it is already fetched) | Show the paper's own words as "From the paper" next to the AI summary (audit C5) | `scidigest/publish.py` `day_json` | Larger JSON files, no AI cost. Check the abstract's licence: most publishers allow showing abstracts, but this should be confirmed |
| B2 | Store the model name and the generation time with each summary | Label each AI block with the model and date (brief 6.1) | `publish.py`, `ai.py` | None |
| B3 | Flag retracted papers (Crossref `update-to` / Retraction Watch data) | "Retracted" banner (brief 6.3) | Pipeline enrichment step | One more Crossref field per paper |
| B4 | Fetch citation counts with a fetch date (OpenAlex) | Show counts as plain numbers with "as of" dates in Library and reader | Pipeline | Free API calls; counts for new papers are usually 0, so of limited use in daily digests |
| B5 | Stream Idea Check progress (search started, papers found, report writing) from the Worker, and return the total number of works matched by OpenAlex | Real stage display and "searched 2,400 works" in the verdict (brief 7.2) | `worker/src/index.js`, `checker.js` | Moderate change: streaming response or a job ID plus polling |
| B6 | Download and self-host image thumbnails during the daily run | Wikimedia sets a third-party cookie (audit M8), which contradicts the privacy notice | Pipeline (images step) | Repo grows by about 2 MB a day unless old thumbnails are pruned |
| B7 | "Not interested" signal that tunes future digests | Brief 7.1 | Would need per-user ranking, which the shared daily digest doesn't have today | Large change; suggest a device-only filter instead |
| B8 | Optional Idea Check fields: field of study and year range | Brief 7.2 input | `checker.js` search parameters | Small change; also changes the cache key |
| B9 | Store "what seems new" as its own list in the Idea Check report | The right-hand column of the result layout. Today the closest data is `gaps` | `REPORT_SCHEMA` in `checker.js` | Changes the prompt and schema, so needs a test run |
