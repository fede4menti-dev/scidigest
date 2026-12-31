# SciDigest launch kit

Everything needed to publish SciDigest in the places where new apps and websites get listed. The
link to share everywhere is **https://scidigest.pages.dev**. Never share the old github.io link: it
contains your GitHub username (it now just redirects to the new address).

Screenshots and images are in `launch/assets/`:

| File | Use it for |
|---|---|
| `thumbnail-240.png` | Product Hunt thumbnail, directory logos |
| `social-card-1200x630.png` | Link previews, Product Hunt gallery cover, social posts |
| `desktop-1-home.png` … `desktop-4-digest-dark.png` (1270×760) | Product Hunt gallery, Hacker News, directories |
| `phone-1-home.png` … `phone-5-paper-dark.png` (1170×2532) | App stores, Reddit, Instagram stories |

To retake them after a redesign: `node design/audit/launch_shots.js`.

---

## 1. Before you post anywhere (15 minutes)

1. **Set a monthly spending limit in the Anthropic Console** (console.anthropic.com → Settings → Limits),
   for example $20. This is the only limit that no bug can get past. On top of it, SciDigest already
   stops itself: Idea Check pauses once it has spent $5 in a month (repository variable
   `IDEA_MONTHLY_BUDGET_USD`), allows 30 checks a day for the whole site and 2 per account, and the daily
   digest costs about $0.30 a day (about $9 a month) with a $4 cap per run.
2. **Get a free OpenAlex API key** (openalex.org → sign up → API key). Add it as the repository secret
   `OPENALEX_API_KEY`, then run *Actions → Deploy idea checker → Run workflow*. Without it, OpenAlex
   often refuses requests from Cloudflare's shared servers, and Idea Check searches only Europe PMC.
3. **Make a separate email address for the project** (a free Gmail like `scidigest.app@…`). Some
   directories require an email. Using a project address keeps your personal one private.
4. **Decide what name to show.** Product Hunt and Hacker News show your profile name. Use a display name
   you're happy to be public, or post from a project account.
5. **Don't link the GitHub repository** in listings if you want to stay anonymous: its address contains
   your username.

---

## 2. Where to publish (in this order)

| # | Where | Cost | Effort | Why |
|---|---|---|---|---|
| 1 | Imperial: Felix, I, Science, your tutor, society group chats | Free | Low | Your first real users and honest feedback |
| 2 | Reddit (r/SideProject, r/scicomm, r/GradSchool, r/InternetIsBeautiful) | Free | Low | Students and science fans |
| 3 | Product Hunt | Free | Medium | The main launch site for new apps |
| 4 | Hacker News (Show HN) | Free | Low | Technical audience, lots of traffic if it catches on |
| 5 | AlternativeTo, Indie Hackers, BetaList | Free | Low | Directories that keep sending visitors |
| 6 | Microsoft Store, via PWABuilder | Free | Medium | A real store listing for Windows |
| 7 | Google Play, via PWABuilder | $25 once | Medium | Optional: only if you want an Android store listing |
| 8 | Zenodo (citable DOI) | Free | Low | Something you can put on a CV |

Skip directories that charge to list you, and the Apple App Store ($99 a year, and it needs the iPhone
app built on a Mac).

---

## 3. Ready-to-paste text

### Short descriptions

- **Name:** SciDigest
- **Tagline (60 characters max):** New research papers, explained simply, every morning
- **One line:** SciDigest picks the most important new research every day and explains it in plain language.
- **Categories:** Education, Science, News, Productivity
- **Tags:** science, research papers, students, plain language, AI summaries, study tools

### Long description (directories, stores)

SciDigest picks the most important new research papers every day, from Nature, Science, Cell, NEJM,
The Lancet and about 40 other journals plus arXiv, and explains each one in plain language that a
science student can follow. A fresh digest is ready at 8am in your time zone.

- Choose your topics, and how many papers you want each day.
- Every summary keeps the honest caveats ("in mice", "small trial", "not yet peer reviewed") and is
  clearly labelled as AI-written, next to the authors' own abstract and a link to the original paper.
- Cite any paper in APA, MLA, Harvard, Vancouver or Chicago, or export it to Zotero, Mendeley or EndNote.
- Idea Check: describe a research idea and get a report on related published work, an honest review of
  the question and a starter project plan sized to your level.
- Save papers, search everything published so far, read offline, and install it on your phone or laptop.

Free, with no ads and no tracking.

### Product Hunt

- **Link:** https://scidigest.pages.dev
- **Thumbnail:** `thumbnail-240.png`
- **Gallery:** `social-card-1200x630.png`, then `desktop-2-paper.png`, `desktop-3-idea-check.png`,
  `desktop-1-home.png`, `desktop-4-digest-dark.png`
- **Topics:** Education, Science, Productivity
- **Pricing:** Free
- **First comment (as the maker):**

> Hi Product Hunt! I'm a first-year biochemistry student. I kept missing great research outside my own
> field: papers are hard to find, and harder to read when you're new to a subject.
>
> SciDigest reads about 40 journals and arXiv every day, picks the papers that matter most, and explains
> each one in plain language. I was strict about honesty: summaries keep caveats like "in mice" or
> "small trial", every AI-written part is labelled, and the authors' own abstract sits right next to it.
>
> There's also Idea Check: describe a research idea and it searches the literature, tells you how much is
> already known (without ever claiming something is "novel"), and suggests a starter project for your level.
>
> It's free, with no ads and no tracking. I'd love to hear which topics you'd like added, and whether the
> summaries in your field are accurate.

**Tips:** launches go live at 12:01am Pacific time, which is 8:01am in the UK. Launch on a Tuesday to
Thursday, reply to every comment that day, and tell friends the evening before. Don't ask people to
upvote; ask them to try it and comment.

### Hacker News

- Go to news.ycombinator.com/submit
- **Title:** `Show HN: SciDigest – new research papers, explained in plain language every day`
- **URL:** https://scidigest.pages.dev
- **First comment:**

> I'm a biochemistry student. I built this to keep up with research outside my own field.
>
> How it works: a scheduled job reads about 40 journal feeds and arXiv every afternoon, enriches papers
> with Crossref, Europe PMC and Unpaywall, and has Claude rank them and write the summaries. The prompts
> require keeping hedges ("in mice", "may", "linked to"), and an automatic check flags headlines that
> drop a caveat or add a number that isn't in the summary, which then get rewritten. The site is static,
> works offline as a PWA, and reveals each edition at 8am in the reader's time zone.
>
> Idea Check runs on a small server with a daily limit and a hard monthly spending cap.
>
> No ads, no tracking. I'd really like feedback on how accurate the summaries are in your field.

**Tips:** post on a weekday morning US time (2pm to 4pm UK), and stay around for a couple of hours to
answer questions. Don't ask anyone to upvote: HN penalises that.

### Reddit

Read each subreddit's rules first: some only allow self-promotion on certain days or in a weekly thread.

- **r/SideProject, r/InternetIsBeautiful:**
  Title: *I built a free site that explains the most important new research papers in plain language,
  every morning.* Body: the one-line description, three bullets from the long description, the link,
  and "Feedback very welcome, especially on accuracy."
- **r/scicomm:** lead with the honesty angle. *Building an AI science-news digest that keeps the caveats:
  what do science communicators think?* Ask for criticism; this community gives good feedback.
- **r/GradSchool, r/biology (check rules):** lead with the student use. *A daily 5-minute digest of new
  papers outside your own field, explained simply. Free, no ads.*
- Add 2 or 3 phone screenshots (`phone-1`, `phone-2`, `phone-3`).

### AlternativeTo

alternativeto.net → *Add an app*. Use the long description, screenshots, "Free", platforms "Web" and
"Online", and list it as an alternative to: Feedly, Researcher (app), Semantic Scholar, Elicit.

### Indie Hackers, BetaList

- **Indie Hackers:** indiehackers.com → Products → Add product. Post the "first comment" text above as
  your launch post.
- **BetaList:** betalist.com/submit. Free submissions wait in a queue; don't pay to skip it.

### Microsoft Store (free) and Google Play (optional, $25)

SciDigest is a PWA, so it can be packaged without building a native app.

1. Go to pwabuilder.com and enter `https://scidigest.pages.dev`. The manifest already has the name,
   description, categories, icons, screenshots and shortcuts the stores ask for.
2. **Windows:** create a free Microsoft Partner Center developer account (individual), reserve the name
   "SciDigest", then use PWABuilder's *Package for stores → Windows* with the identity values Partner
   Center shows you. Upload the package with the phone and desktop screenshots, the long description, and
   https://scidigest.pages.dev/privacy.html as the privacy policy.
3. **Android (optional):** PWABuilder *Android* package, then a Google Play developer account ($25 one-time).
   PWABuilder gives you an `assetlinks.json` file: send it to me and I'll add it to the site so the app
   opens without a browser bar.

### Zenodo (a citable DOI, free)

zenodo.org → log in with GitHub → enable the repository → publish a GitHub release (for example
"v1.5"). Zenodo creates a DOI you can list on a CV as software. This shows the repository (and your
username), so do this only when you're happy to be credited by name.

---

## 4. After launch

- **Read feedback:** messages from the site's Contact form are stored on your Cloudflare account:
  dashboard → Storage & Databases → KV → the account-storage namespace → keys starting with `fb:`.
  (There's one test message, "short", from setting it up; delete it.)
- **Watch costs:** the daily digest log ends with "Claude usage this run: … about $0.30". Idea Check stops
  by itself at its monthly budget; to change it, set the repository variable `IDEA_MONTHLY_BUDGET_USD`
  and run *Deploy idea checker*.
- **Turn off the old address (optional):** once nobody uses github.io links, go to the repository's
  Settings → Pages and unpublish the site.
