// Press every visible button/link/control on every page, one per fresh page, like a curious user.
// Records JS errors, 4xx responses, stuck dialogs, horizontal overflow, and controls that do nothing visible.
const {chromium} = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8800/';
const PAGES = (process.env.PAGES || 'index.html,reports/2026-12-21.html,reports/2026-12-20.html#p1,reports/weekly-2026-12-20.html,search.html,saved.html,idea.html,privacy.html,credits.html').split(',');
const VP = (process.env.VP || '390x844').split('x').map(Number);
const SIGNED = process.env.SIGNED === '1';
const report = JSON.parse(fs.readFileSync('' + require('path').join(__dirname, '../../tests/fixtures') + '/idea_report.json'));
report.starter_plan = {hypothesis: 'H', design: 'D', steps: ['a', 'b'], data_and_tools: 'x', skills: 'y', first_step: 'z', who_to_ask: 'w'};
report.context = {level: 'undergraduate', time: 'term', paper: null}; report.builds_on = '';
const out = [];
const note = (pg, ctl, what) => { out.push(`${pg} | ${ctl} | ${what}`); fs.appendFileSync(process.env.LOG || 'click.log', `${pg} | ${ctl} | ${what}\n`); };

async function newPage(browser) {
  const ctx = await browser.newContext({viewport: {width: VP[0], height: VP[1]}, isMobile: VP[0] < 800, hasTouch: VP[0] < 800, acceptDownloads: true});
  await ctx.addInitScript(([si]) => {
    try {
      if (localStorage.getItem('ck')) return; localStorage.setItem('ck', '1');
      localStorage.setItem('scidigest-v1', JSON.stringify({updated: 1, saved: {'https://doi.org/10.1/x': {h: 'A saved paper', u: 'https://doi.org/10.1/x', c: 'A. (2026). T. J.', t: 'Neuroscience', j: 'Nature', d: 'Dec 2, 2026', r: 'reports/2026-12-21.html#p2', at: 1}},
        ideas: [{q: 'Does exercise improve memory?', kw: ['exercise memory'], verdict: 'partly researched', novelty: 5, overall: 6, at: 1}]}));
      if (si) localStorage.setItem('scidigest-account', JSON.stringify({token: 't', email: 'r@example.com', lastSync: Date.now()}));
    } catch (e) {}
  }, [SIGNED]);
  await ctx.route('https://fake-worker.test/**', r => {
    const u = r.request().url(), h = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*'};
    if (r.request().method() === 'OPTIONS') return r.fulfill({status: 204, headers: h});
    const j = b => r.fulfill({status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(b)});
    if (u.endsWith('/me')) return j({email: 'r@example.com', checks: {free_left: 2, credits: 0}});
    if (u.includes('/me/data')) return j({data: null, updated: 0});
    if (u.endsWith('/check')) return j({...report, sample: !SIGNED});
    if (u.includes('/auth/')) return r.fulfill({status: 401, contentType: 'application/json', headers: h, body: '{"error":"Wrong email or password."}'});
    return j({});
  });
  await ctx.route(/upload\.wikimedia|europepmc\.org\/articles/, r => r.abort());
  const p = await ctx.newPage();
  await p.clock.install({time: new Date('2026-12-21T10:00:00Z')});
  return {ctx, p};
}

(async () => {
  let browser = await chromium.launch({args: ['--disable-dev-shm-usage']});
  const ensure = async () => { if (!browser.isConnected()) browser = await chromium.launch({args: ['--disable-dev-shm-usage']}); };
  for (const pg of PAGES) {
    await ensure();
    let {ctx, p} = await newPage(browser);
    await p.goto(BASE + pg); await p.waitForTimeout(400);
    const n = await p.evaluate(() => {
      const els = [...document.querySelectorAll('button, a[href], summary, input[type=checkbox], input[type=radio], select, label.opt')];
      els.forEach((e, i) => e.setAttribute('data-ck', i));
      return els.length;
    });
    await ctx.close();
    for (let i = 0; i < n; i++) {
      try {
      await ensure();
      ({ctx, p} = await newPage(browser));
      const errs = []; p.on('pageerror', e => errs.push(e.message));
      const bad = []; p.on('response', r => { if (r.url().startsWith(BASE) && r.status() >= 400) bad.push(r.status() + ' ' + r.url().replace(BASE, '')); });
      await p.goto(BASE + pg); await p.waitForTimeout(400);
      await p.evaluate(() => { const els = [...document.querySelectorAll('button, a[href], summary, input[type=checkbox], input[type=radio], select, label.opt')]; els.forEach((e, i) => e.setAttribute('data-ck', i)); });
      const el = p.locator(`[data-ck="${i}"]`);
      let desc = '?';
      try {
        desc = await el.evaluate(e => (e.tagName + ' ' + ((e.getAttribute('aria-label') || e.textContent || e.value || e.getAttribute('href') || '').trim().replace(/\s+/g, ' ').slice(0, 40))));
        const vis = await el.isVisible();
        if (!vis) { await ctx.close(); continue; }
        const href = await el.getAttribute('href');
        if (href && /^https?:/.test(href) && !href.startsWith(BASE)) { await ctx.close(); continue; }   // external link: skip
        const before = await p.evaluate(() => document.body.innerText.length + '|' + location.href + '|' + document.querySelectorAll('dialog[open]').length + '|' + (document.querySelector('.toast') || {}).textContent);
        const tag = await el.evaluate(e => e.tagName);
        if (tag === 'SELECT') { const opts = await el.evaluate(s => [...s.options].map(x => x.value)); await el.selectOption(opts[opts.length - 1]); }
        else await el.click({timeout: 2500});
        await p.waitForTimeout(450);
        // double-press for good measure
        if (tag === 'BUTTON' && await el.isVisible().catch(() => false)) { await el.click({timeout: 800}).catch(() => {}); await p.waitForTimeout(250); }
        const after = await p.evaluate(() => document.body.innerText.length + '|' + location.href + '|' + document.querySelectorAll('dialog[open]').length + '|' + (document.querySelector('.toast') || {}).textContent);
        const st = await p.evaluate(() => ({ov: document.documentElement.scrollWidth - document.documentElement.clientWidth, t: document.title}));
        if (st.ov > 1) note(pg, desc, `horizontal scroll ${st.ov}px after click`);
        if (st.t.includes('404') || /not found/i.test(st.t)) note(pg, desc, 'landed on a 404 page');
        if (before === after && tag !== 'SELECT' && tag !== 'INPUT') note(pg, desc, 'nothing visible changed');
        // can Escape close whatever opened?
        const dlg = await p.evaluate(() => document.querySelectorAll('dialog[open]').length);
        if (dlg) { await p.keyboard.press('Escape'); await p.waitForTimeout(250); const d2 = await p.evaluate(() => document.querySelectorAll('dialog[open]').length); if (d2) note(pg, desc, 'dialog will not close with Escape'); }
      } catch (e) {
        note(pg, desc, 'click failed: ' + e.message.split('\n')[0].slice(0, 120));
      }
      for (const e of errs) note(pg, desc, 'JS error: ' + e.slice(0, 140));
      for (const b of bad) note(pg, desc, 'HTTP ' + b);
      await ctx.close();
      } catch (e) { note(pg, 'control #' + i, 'page crashed or closed: ' + e.message.split('\n')[0].slice(0, 100)); try { await ctx.close(); } catch (_) {} }
      fs.appendFileSync(process.env.LOG || 'click.log', '');
    }
    console.error('done', pg, n);
  }
  await browser.close();
  console.log([...new Set(out)].join('\n'));
})();
