// Verify each item on design/FIX_LIST.md in a real browser.
const {chromium} = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8800/';
const SHOT = '' + require('path').join(__dirname, 'out/') + ''; fs.mkdirSync(SHOT, {recursive: true});
const res = []; const ok = (n, cond, info = '') => res.push(`${cond ? 'PASS' : 'FAIL'} #${n} ${info}`);
const report = JSON.parse(fs.readFileSync('' + require('path').join(__dirname, '../../tests/fixtures') + '/idea_report.json'));
report.starter_plan = {hypothesis: 'H', design: 'D', steps: ['a'], data_and_tools: 'x', skills: 'y', first_step: 'z', who_to_ask: 'w'};
report.context = {level: 'undergraduate', time: 'term', paper: null}; report.builds_on = '';
async function sess(b, o = {}) {
  const ctx = await b.newContext({viewport: o.vp || {width: 390, height: 844}, isMobile: !o.desktop, hasTouch: !o.desktop, acceptDownloads: true});
  await ctx.addInitScript(([si, st]) => { try { if (!localStorage.getItem('v1')) { localStorage.setItem('v1', 1); if (st) localStorage.setItem('scidigest-v1', JSON.stringify(st)); if (si) localStorage.setItem('scidigest-account', JSON.stringify({token: 't', email: 'r@example.com', lastSync: Date.now()})); } } catch (e) {} }, [!!o.signed, o.state || null]);
  await ctx.route('https://fake-worker.test/**', async r => {
    const u = r.request().url(), h = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*'};
    if (r.request().method() === 'OPTIONS') return r.fulfill({status: 204, headers: h});
    const j = (bd, st = 200) => r.fulfill({status: st, contentType: 'application/json', headers: h, body: JSON.stringify(bd)});
    if (u.endsWith('/me')) return j({email: 'r@example.com', checks: {free_left: 2, credits: 0}});
    if (u.includes('/me/data')) return j({data: null, updated: 0});
    if (u.endsWith('/check')) { if (o.mode === 'slow') return new Promise(() => {}); if (o.mode === 'down') return j({error: "The paper databases couldn't be searched right now."}, 503); return j({...report, sample: !o.signed}); }
    return j({});
  });
  await ctx.route(/upload\.wikimedia|europepmc\.org\/articles/, r => r.abort());
  const p = await ctx.newPage(); await p.clock.install({time: new Date('2026-12-21T10:00:00Z')});
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  return {ctx, p, errs};
}
(async () => {
  const b = await chromium.launch({args: ['--disable-dev-shm-usage']});
  // 1 share with clipboard blocked
  { const {ctx, p, errs} = await sess(b, {desktop: true, vp: {width: 1280, height: 800}});
    await p.goto(BASE + 'reports/2026-12-20.html#p1'); await p.waitForTimeout(400);
    await p.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); document.execCommand = () => false; });
    await p.click('#p1 [data-act=share]'); await p.waitForTimeout(300);
    const v = await p.locator('dialog[open] .copybox').inputValue().catch(() => '');
    ok(1, v.includes('reports/2026-12-20.html#p1') && !errs.length, 'share falls back to a copy box: ' + v.slice(-30) + ' errors=' + errs.length);
    await ctx.close(); }
  // 2 tab bar at 320 xl
  { const {ctx, p} = await sess(b, {vp: {width: 320, height: 640}, state: {size: 'xl', updated: 1}});
    await p.goto(BASE + 'index.html'); await p.waitForTimeout(400);
    const over = await p.evaluate(() => [...document.querySelectorAll('.tabbar a, .tabbar button')].some(a => a.scrollWidth > a.clientWidth + 1));
    await p.screenshot({path: SHOT + '2-tabbar-320-xl.png'});
    ok(2, !over, 'no tab label overflows at 320px, text size XL'); await ctx.close(); }
  // 3 notice small, goes away on toast/scroll
  { const {ctx, p} = await sess(b);
    await p.goto(BASE + 'reports/2026-12-21.html'); await p.waitForTimeout(400);
    const h = await p.locator('.notice.privacy').evaluate(e => e.getBoundingClientRect().height);
    await p.locator('article.card .qsave').first().click(); await p.waitForTimeout(300);
    const gone = await p.locator('.notice.privacy').count();
    ok(3, h < 70 && gone === 0, `notice height ${Math.round(h)}px; gone after a toast: ${gone === 0}`); await ctx.close(); }
  // 4 broken images hidden
  { const {ctx, p} = await sess(b);
    await p.goto(BASE + 'index.html'); await p.waitForTimeout(2600);
    const vis = await p.evaluate(() => [...document.querySelectorAll('.pimg img, .thumb img')].filter(i => i.complete && !i.naturalWidth && getComputedStyle(i).visibility !== 'hidden').length);
    ok(4, vis === 0, 'failed images visible: ' + vis); await ctx.close(); }
  // 5 signed-out history click
  { const {ctx, p} = await sess(b, {state: {updated: 1, ideas: [{q: 'Does exercise improve memory?', verdict: 'partly researched', overall: 6, at: 1}]}});
    await p.goto(BASE + 'idea.html'); await p.waitForTimeout(400);
    await p.locator('.hist').first().click(); await p.waitForTimeout(300);
    ok(5, /Sign in/.test(await p.locator('.toast').textContent().catch(() => '')), 'signed-out history tap explains what to do'); await ctx.close(); }
  // 6 + 19 search back keeps query, recent, did you mean
  { const {ctx, p} = await sess(b);
    await p.goto(BASE + 'search.html'); await p.waitForTimeout(500);
    await p.fill('#q', 'cancer'); await p.waitForTimeout(500);
    const n1 = await p.locator('.item').count();
    await p.locator('.item').first().click(); await p.waitForTimeout(600);
    await p.goBack(); await p.waitForTimeout(700);
    const qv = await p.inputValue('#q'), n2 = await p.locator('.item').count();
    ok(6, qv === 'cancer' && n2 === n1, `back keeps "${qv}" with ${n2}/${n1} results; url ${p.url().replace(BASE, '')}`);
    await p.fill('#q', ''); await p.waitForTimeout(400);
    const recent = await p.locator('#recent .chip').allTextContents();
    await p.fill('#q', 'brian'); await p.waitForTimeout(400);
    await p.fill('#q', 'malarai'); await p.waitForTimeout(400);
    const dym = await p.locator('.empty .linkbtn.inline').textContent().catch(() => '');
    await p.screenshot({path: SHOT + '19-search.png'});
    ok(19, recent.includes('cancer') && dym === 'malaria', `recent=${JSON.stringify(recent)} did-you-mean="${dym}"`); await ctx.close(); }
  // 8 latex
  { const {ctx, p} = await sess(b, {desktop: true, vp: {width: 1280, height: 800}});
    await p.goto(BASE + 'reports/2026-12-20.html#p1'); await p.waitForTimeout(400);
    const txt = await p.locator('main').innerText();
    ok(8, !/\$\^|\\mathrm|\$\\/.test(txt) && txt.includes('²²⁹Th'), 'no raw LaTeX on the page; shows ²²⁹Th'); await ctx.close(); }
  // 9 title
  { const {ctx, p} = await sess(b);
    await p.goto(BASE + 'reports/2026-12-21.html'); await p.waitForTimeout(300);
    ok(9, /^[A-Z][a-z]+day \d+ [A-Z][a-z]+$/.test(await p.locator('h1').innerText()), 'h1 = ' + await p.locator('h1').innerText()); await ctx.close(); }
  // 11 + 20 AI label and abstract
  { const {ctx, p} = await sess(b, {desktop: true, vp: {width: 1280, height: 800}});
    await p.goto(BASE + 'reports/2026-12-20.html#p1'); await p.waitForTimeout(400);
    const lab = await p.locator('#p1 .ailabel').innerText().catch(() => '');
    await p.locator('#p1 details.abstract summary').click(); await p.waitForTimeout(200);
    const abs = await p.locator('#p1 details.abstract p').innerText().catch(() => '');
    await p.locator('#p1 .ailabel').scrollIntoViewIfNeeded(); await p.screenshot({path: SHOT + '11-ailabel.png'});
    ok(11, /AI summary/i.test(lab) && /Claude/.test(lab), lab.slice(0, 110));
    ok(20, abs.includes('CaF₂'), 'abstract shown: ' + abs.slice(0, 60));
    const dl = await p.locator('#p1 .dotwrap .dl').innerText().catch(() => '');
    ok(13, /AI rating/i.test(dl), 'dots labelled: ' + dl); await ctx.close(); }
  // 12 idea verdict + coverage
  { const {ctx, p} = await sess(b, {signed: true, desktop: true, vp: {width: 1280, height: 800}});
    await p.goto(BASE + 'idea.html'); await p.waitForTimeout(400);
    await p.fill('#question', 'Does daily walking improve memory in adults over 65?'); await p.click('#go'); await p.waitForSelector('.result .panel');
    const t = await p.locator('.result').innerText();
    await p.screenshot({path: SHOT + '12-idea.png', fullPage: true});
    ok(12, !/Novelty/i.test(t) && /What was searched/i.test(t) && /Well explored|Partly explored|Little prior work found/.test(t), 'verdict words + coverage, no novelty number'); await ctx.close(); }
  // 15 cancel + retry
  { const {ctx, p, errs} = await sess(b, {signed: true, mode: 'slow'});
    await p.goto(BASE + 'idea.html'); await p.waitForTimeout(400);
    await p.fill('#question', 'Does daily walking improve memory in adults over 65?'); await p.click('#go'); await p.waitForTimeout(1500);
    const tm = await p.locator('#status-time').innerText();
    await p.screenshot({path: SHOT + '15-running.png'});
    await p.click('#cancel'); await p.waitForTimeout(400);
    const after = {status: await p.locator('#status').isVisible(), go: await p.locator('#go').isDisabled(), toast: await p.locator('.toast').textContent().catch(() => '')};
    ok(15, !after.status && !after.go && /cancel/i.test(after.toast) && /\d+ s/.test(tm), `timer "${tm}", cancel -> ${JSON.stringify(after)}`); await ctx.close(); }
  { const {ctx, p} = await sess(b, {signed: true, mode: 'down'});
    await p.goto(BASE + 'idea.html'); await p.waitForTimeout(400);
    await p.fill('#question', 'Does daily walking improve memory in adults over 65?'); await p.click('#go'); await p.waitForTimeout(800);
    ok('15b', await p.locator('#error button:has-text("Try again")').count() === 1, 'outage error has Try again'); await ctx.close(); }
  // 14 undo
  { const {ctx, p} = await sess(b);
    await p.goto(BASE + 'reports/2026-12-21.html'); await p.waitForTimeout(400);
    const q = p.locator('article.card .qsave').first();
    await q.click(); await p.waitForTimeout(200); await q.click(); await p.waitForTimeout(200);
    await p.locator('.toast .undo').click(); await p.waitForTimeout(200);
    const saved1 = await q.getAttribute('aria-pressed');
    await p.goto(BASE + 'saved.html'); await p.waitForTimeout(400);
    await p.locator('.item .acts button:has-text("Remove")').first().click(); await p.waitForTimeout(200);
    const n0 = await p.locator('.item').count();
    await p.locator('.toast .undo').click(); await p.waitForTimeout(200);
    ok(14, saved1 === 'true' && n0 === 0 && await p.locator('.item').count() === 1, `undo unsave -> ${saved1}; undo remove -> ${await p.locator('.item').count()} item`); await ctx.close(); }
  // 17 + 18 keyboard and progress
  { const {ctx, p} = await sess(b, {desktop: true, vp: {width: 1280, height: 800}});
    await p.goto(BASE + 'reports/2026-12-21.html'); await p.waitForTimeout(400);
    const pr0 = await p.locator('#prog-text').innerText();
    await p.keyboard.press('j'); await p.keyboard.press('j'); await p.keyboard.press('o'); await p.waitForTimeout(400);
    const open = await p.locator('article.card.open').getAttribute('id').catch(() => null);
    await p.keyboard.press('j'); await p.waitForTimeout(500);
    const open2 = await p.locator('article.card.open').getAttribute('id').catch(() => null);
    await p.keyboard.press('s'); await p.waitForTimeout(200);
    const saved = await p.locator('article.card.open .qsave').getAttribute('aria-pressed');
    await p.keyboard.press('?'); await p.waitForTimeout(200);
    const help = await p.locator('dialog[open] .keys li').count();
    await p.screenshot({path: SHOT + '17-shortcuts.png'});
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    const pr1 = await p.locator('#prog-text').innerText();
    ok(17, open && open2 && open !== open2 && saved === 'true' && help >= 6, `J,J,O opened ${open}; J moved to ${open2}; S saved=${saved}; ? listed ${help}`);
    ok(18, /0 of/.test(pr0) && /2 of/.test(pr1), `"${pr0}" -> "${pr1}"`);
    await ctx.close(); }
  await b.close();
  console.log(res.join('\n'));
})();
