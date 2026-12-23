// Impatient user: random fast taps, typing, scrolling, back/forward, resizing, in one long session.
const {chromium} = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8800/';
const STEPS = +(process.env.STEPS || 400), SEED = +(process.env.SEED || 7);
let s = SEED; const r = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
const report = JSON.parse(fs.readFileSync('' + require('path').join(__dirname, '../../tests/fixtures') + '/idea_report.json'));
report.starter_plan = {hypothesis: 'H', design: 'D', steps: ['a'], data_and_tools: 'x', skills: 'y', first_step: 'z', who_to_ask: 'w'};
report.context = {level: 'undergraduate', time: 'term', paper: null}; report.builds_on = '';
const issues = new Map(); const note = (k, d) => { const e = issues.get(k) || {n: 0, d}; e.n++; issues.set(k, e); };
(async () => {
  const b = await chromium.launch({args: ['--disable-dev-shm-usage']});
  const w = process.env.W ? +process.env.W : 390;
  const ctx = await b.newContext({viewport: {width: w, height: 800}, isMobile: w < 800, hasTouch: w < 800, acceptDownloads: true});
  if (process.env.SIGNED) await ctx.addInitScript(() => { try { if (!localStorage.getItem('scidigest-account')) localStorage.setItem('scidigest-account', JSON.stringify({token: 't', email: 'r@example.com', lastSync: Date.now()})); } catch (e) {} });
  await ctx.route('https://fake-worker.test/**', async rt => {
    const u = rt.request().url(), h = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*'};
    if (rt.request().method() === 'OPTIONS') return rt.fulfill({status: 204, headers: h});
    const j = (bd, st = 200) => rt.fulfill({status: st, contentType: 'application/json', headers: h, body: JSON.stringify(bd)});
    if (u.endsWith('/me')) return j({email: 'r@example.com', checks: {free_left: 2, credits: 0}});
    if (u.includes('/me/data')) return j({data: null, updated: 0});
    if (u.endsWith('/check')) { await new Promise(x => setTimeout(x, 200 + r() * 1500)); return r() < .2 ? j({error: 'Limit reached.'}, 429) : j({...report, sample: !process.env.SIGNED}); }
    if (u.includes('/auth/')) return j({error: 'Wrong email or password.'}, 401);
    return j({});
  });
  await ctx.route(/upload\.wikimedia|europepmc\.org\/articles/, rt => rt.abort());
  const p = await ctx.newPage();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  p.on('pageerror', e => note('JS error: ' + e.message.slice(0, 120), p.url().replace(BASE, '')));
  p.on('dialog', d => { note('native dialog: ' + d.message().slice(0, 60), ''); d.dismiss(); });
  p.on('response', res => { if (res.url().startsWith(BASE) && res.status() >= 400) note('HTTP ' + res.status() + ' ' + res.url().replace(BASE, ''), p.url()); });
  const pages = ['index.html', 'reports/2026-12-21.html', 'reports/2026-12-20.html', 'search.html', 'saved.html', 'idea.html', 'reports/weekly-2026-12-20.html'];
  await p.goto(BASE + 'index.html');
  for (let i = 0; i < STEPS; i++) {
    const a = r();
    try {
      if (a < .55) {
        const els = await p.$$('button:visible, a[href]:visible, summary:visible, label:visible, select:visible');
        if (!els.length) continue;
        const el = els[Math.floor(r() * els.length)];
        const href = await el.getAttribute('href');
        if (href && /^(https?:|mailto:)/.test(href) && !href.startsWith(BASE)) continue;
        const tag = await el.evaluate(e => e.tagName);
        if (tag === 'SELECT') { const o = await el.evaluate(x => [...x.options].map(y => y.value)); await el.selectOption(o[Math.floor(r() * o.length)]); }
        else await el.click({timeout: 1200, force: r() < .3});
      } else if (a < .65) {
        const t = await p.$('textarea:visible, input[type=search]:visible, input[type=email]:visible, input[type=password]:visible');
        if (t) await t.fill(['', 'a', 'Does sleep affect memory in teens?', '🔬🧪 émoji test ' + 'x'.repeat(50), '<b>bold</b>', '   '][Math.floor(r() * 6)]);
        if (t && r() < .5) await p.keyboard.press('Enter');
      } else if (a < .72) await p.mouse.wheel(0, (r() - .3) * 3000);
      else if (a < .78) await p.goBack({timeout: 2000}).catch(() => {});
      else if (a < .81) await p.goForward({timeout: 2000}).catch(() => {});
      else if (a < .86) await p.keyboard.press(['Escape', 'Tab', 'Enter', ' ', 'j', 'k', '/', 's', '?'][Math.floor(r() * 9)]);
      else if (a < .90) await p.setViewportSize({width: [320, 390, 768, 1280][Math.floor(r() * 4)], height: 800});
      else await p.goto(BASE + pages[Math.floor(r() * pages.length)]);
      await p.waitForTimeout(80 + r() * 250);
      const st = await p.evaluate(() => ({ov: document.documentElement.scrollWidth - document.documentElement.clientWidth, dlg: document.querySelectorAll('dialog[open]').length,
        bodyLocked: getComputedStyle(document.documentElement).overflow === 'hidden' && !document.querySelector('dialog[open]'), empty: document.body.innerText.trim().length < 50, w: innerWidth}));
      if (st.ov > 1) note(`horizontal scroll ${st.ov}px at ${st.w}`, p.url().replace(BASE, ''));
      if (st.dlg > 1) note('two dialogs open at once', p.url().replace(BASE, ''));
      if (st.bodyLocked) note('page scroll locked with no dialog open', p.url().replace(BASE, ''));
      if (st.empty) note('page went blank', p.url().replace(BASE, ''));
    } catch (e) {
      if (!/Timeout|detached|intercepts|not visible|Execution context|navigat|Target closed|outside of the viewport|not attached/.test(e.message)) note('step error: ' + e.message.split('\n')[0].slice(0, 100), p.url().replace(BASE, ''));
    }
  }
  await b.close();
  console.log(`${STEPS} steps, ${issues.size} issue types`);
  for (const [k, e] of [...issues].sort((x, y) => y[1].n - x[1].n)) console.log(String(e.n).padStart(4), k, '|', e.d);
})();
