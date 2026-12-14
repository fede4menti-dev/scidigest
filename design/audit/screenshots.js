// Screenshots of every screen and state at 5 viewports x 2 themes, plus axe-core results.
//   BASE=http://localhost:8800/ OUT=design/ui-audit/before AXE=path/to/axe.min.js node design/audit/screenshots.js
// Serve the fixture site (design/fixtures/build_fixture_site.py) built with SCIDIGEST_IDEA_URL=https://fake-worker.test.
const {chromium} = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:8800/';
const OUT = process.env.OUT || 'design/ui-audit/before';
const AXE = process.env.AXE ? fs.readFileSync(process.env.AXE, 'utf8') : null;
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const VIEWPORTS = [[390, 844], [768, 1024], [1280, 800], [1440, 900], [1920, 1080]];
const NOW = new Date('2026-12-21T10:00:00Z');
fs.mkdirSync(OUT, {recursive: true});

const report = JSON.parse(fs.readFileSync(path.join(__dirname, '../../tests/fixtures/idea_report.json')));
const strong = {...report, verdict: 'already well researched', novelty_score: 2, overall_score: 7,
  summary: 'Several randomised trials and two meta-analyses already test aerobic exercise against memory outcomes in adults over 60; the effect is small but consistent.',
  starter_plan: {hypothesis: 'Walking 30 minutes a day improves delayed recall in adults over 65 within 12 weeks.', design: 'Reanalysis of an existing public cohort with activity tracker data.',
    steps: ['Read the 3 closest trials', 'Request access to the cohort data', 'Define the recall outcome', 'Run a mixed-effects model', 'Write up the result'],
    data_and_tools: 'UK Biobank accelerometer data, R', skills: 'Basic statistics, R', first_step: 'Read the top-ranked trial', who_to_ask: 'A cognitive ageing research group'},
  builds_on: '', context: {level: 'undergraduate', time: 'term', paper: null}};
strong.related = Array.from({length: 8}, (_, i) => ({...report.related[0], title: `Aerobic exercise and memory in older adults: trial ${i + 1}`, cited_by: 900 - i * 90,
  relevance: i < 3 ? 'directly addresses it' : i < 6 ? 'closely related' : 'useful background', how_it_relates: 'Same population (adults over 60) and outcome (delayed recall); tests aerobic exercise for 6 months.'}));
const none = {...strong, verdict: 'little prior research found', novelty_score: 9, related: [],
  summary: 'The search found no papers that test this exact question. That means nothing turned up in the retrieved results, not that nobody has done it.'};

// [name, path, setup(page, ctx)] ; setup runs before the screenshot
const STATES = [
  ['home', 'index.html', null],
  ['home-first-visit', 'index.html', null, {fresh: true}],
  ['digest-3-papers', 'reports/2026-12-20.html', null],
  ['digest-40-papers', 'reports/2026-12-21.html', null],
  ['digest-40-show-all', 'reports/2026-12-21.html', async p => { await p.click('.morebox .listbtn'); }],
  ['paper-open-long-title-latex', 'reports/2026-12-20.html#p1', null],
  ['paper-reading-mode', 'reports/2026-12-21.html#start', null],
  ['weekly-review', 'reports/weekly-2026-12-13.html', null],
  ['search-empty', 'search.html', null],
  ['search-results', 'search.html', async p => { await p.fill('input[type=search], #q', 'cancer'); await p.waitForTimeout(500); }],
  ['search-no-results', 'search.html', async p => { await p.fill('input[type=search], #q', 'zzqqxx'); await p.waitForTimeout(500); }],
  ['saved-empty', 'saved.html', null],
  ['saved-populated', 'saved.html', null, {saved: true}],
  ['idea-signed-out', 'idea.html', null],
  ['idea-signed-in-empty', 'idea.html', null, {signedIn: true}],
  ['idea-running', 'idea.html', async p => { await p.fill('#question', 'Does daily walking improve memory in adults over 65?'); await p.click('#go'); await p.waitForTimeout(600); }, {signedIn: true, mock: 'slow'}],
  ['idea-result-strong-prior-work', 'idea.html', async p => { await p.fill('#question', 'Does daily walking improve memory in adults over 65?'); await p.click('#go'); await p.waitForSelector('.result .panel'); }, {signedIn: true, mock: 'strong'}],
  ['idea-result-nothing-similar', 'idea.html', async p => { await p.fill('#question', 'Do octopuses dream about chess when kept with humans?'); await p.click('#go'); await p.waitForSelector('.result .panel'); }, {signedIn: true, mock: 'none'}],
  ['idea-error-rate-limit', 'idea.html', async p => { await p.fill('#question', 'Does daily walking improve memory in adults over 65?'); await p.click('#go'); await p.waitForSelector('#error:not(.hidden)'); }, {signedIn: true, mock: 'ratelimit'}],
  ['idea-error-openalex-outage', 'idea.html', async p => { await p.fill('#question', 'Does daily walking improve memory in adults over 65?'); await p.click('#go'); await p.waitForSelector('#error:not(.hidden)'); }, {signedIn: true, mock: 'outage'}],
  ['idea-sample-report', 'idea.html', async p => { await p.locator('.examples button').first().click(); await p.waitForSelector('.result .panel'); }, {mock: 'sample'}],
  ['settings', 'index.html', async p => { await p.locator('[data-open-settings]:visible').first().click(); await p.waitForTimeout(300); }],
  ['cite-dialog', 'reports/2026-12-20.html#p1', async p => { await p.click('#p1 [data-act=cite]'); await p.waitForTimeout(200); }],
  ['legal-privacy', 'privacy.html', null],
];

async function setupContext(ctx, opts) {
  await ctx.addInitScript(([o]) => {
    try {
      if (localStorage.getItem('fx-init')) return;
      localStorage.setItem('fx-init', '1');
      if (!o.fresh) {
        const st = {consent: 1, updated: 1};
        if (o.saved) st.saved = {
          'https://doi.org/10.1103/PhysRevLett.137.123001': {h: 'Thorium nuclear clock measured precisely enough to test whether a fundamental constant of nature drifts over time', u: 'https://doi.org/10.1103/PhysRevLett.137.123001', c: 'Surname1, A. (2026). Title. Physical Review Letters.', t: 'Physics & Astronomy', j: 'Physical Review Letters', d: 'Dec 20, 2026', r: 'reports/2026-12-20.html#p1', at: 2},
          'x2': {h: 'A short saved paper', u: 'https://doi.org/10.1/x', c: 'A. (2026). T. J.', t: 'Neuroscience', j: 'Nature', d: 'Dec 2, 2026', r: 'reports/2026-12-21.html#p2', at: 1}};
        localStorage.setItem('scidigest-v1', JSON.stringify(st));
      }
      if (o.signedIn) localStorage.setItem('scidigest-account', JSON.stringify({token: 't', email: 'reader@example.com', lastSync: Date.now()}));
    } catch (e) {}
  }, [opts]);
  await ctx.route('https://fake-worker.test/**', async route => {
    const url = route.request().url(), hdr = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*'};
    const json = (status, body) => route.fulfill({status, contentType: 'application/json', headers: hdr, body: JSON.stringify(body)});
    if (route.request().method() === 'OPTIONS') return route.fulfill({status: 204, headers: hdr});
    if (url.endsWith('/me')) return json(200, {email: 'reader@example.com', checks: {free_left: 2, credits: 0}});
    if (url.includes('/me/data')) return json(200, {data: null, updated: 0});
    if (url.endsWith('/check')) {
      const m = opts.mock;
      if (m === 'slow') return new Promise(() => {});                 // never answers: the running state
      if (m === 'ratelimit') return json(429, {error: 'Limit reached: 10 checks per hour. Please try again later.'});
      if (m === 'outage') return json(503, {error: "The paper databases couldn't be searched right now. Please try again in a few minutes."});
      if (m === 'none') return json(200, {...none, quota: {free_left: 1, credits: 0}});
      if (m === 'sample') return json(200, {...strong, sample: true, cached: true});
      return json(200, {...strong, quota: {free_left: 1, credits: 0}});
    }
    return json(200, {});
  });
}

(async () => {
  const browser = await chromium.launch();
  const axeResults = [];
  for (const scheme of ['light', 'dark']) for (const [w, h] of VIEWPORTS) for (const [name, url, setup, opts = {}] of STATES) {
    if (ONLY && !ONLY.test(name)) continue;
    const ctx = await browser.newContext({viewport: {width: w, height: h}, colorScheme: scheme, isMobile: w < 800, hasTouch: w < 800});
    await setupContext(ctx, opts);
    const p = await ctx.newPage();
    await p.clock.install({time: NOW});
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    try {
      await p.goto(BASE + url, {waitUntil: 'load'});
      await p.waitForTimeout(350);
      if (setup) await setup(p);
      await p.waitForTimeout(250);
      const file = `${name}__${w}x${h}__${scheme}.jpg`;
      const full = await p.evaluate(() => document.documentElement.scrollHeight);
      await p.screenshot({path: path.join(OUT, file), type: 'jpeg', quality: 55, fullPage: full <= 6000,
        ...(full > 6000 ? {clip: {x: 0, y: 0, width: w, height: 6000}, fullPage: true} : {})});
      if (AXE && (w === 390 || w === 1280)) {
        await p.evaluate(AXE);
        const r = await p.evaluate(() => axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']}));
        axeResults.push({state: name, viewport: `${w}x${h}`, scheme, violations: r.violations.map(v => ({id: v.id, impact: v.impact, nodes: v.nodes.length, example: v.nodes[0].target.join(' '), summary: (v.nodes[0].failureSummary || '').split('\n').slice(1, 2).join(' ')}))});
      }
      if (errors.length) axeResults.push({state: name, viewport: `${w}x${h}`, scheme, jsErrors: errors});
    } catch (e) {
      console.log('FAILED', name, w, scheme, e.message.split('\n')[0]);
    }
    await ctx.close();
  }
  await browser.close();
  if (AXE) fs.writeFileSync(path.join(OUT, 'axe-results.json'), JSON.stringify(axeResults, null, 1));
  console.log('done', fs.readdirSync(OUT).filter(f => f.endsWith('.jpg')).length, 'screenshots');
})();
