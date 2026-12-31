// Screenshots of the live site for store listings and launch posts.
//   node design/audit/launch_shots.js [https://scidigest.pages.dev/]
// Writes launch/assets/phone-*.png, desktop-*.png and store-desktop-*.png. The thumbnail, social card and
// feature graphic are made from the icon and og-image (see the launch kit); manifest screenshots are
// webp copies of phone-1..3 and desktop-2..3 in scidigest/static.
const {chromium} = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.argv[2] || 'https://scidigest.pages.dev/';
const OUT = path.join(__dirname, '../../launch/assets');
fs.mkdirSync(OUT, {recursive: true});

async function shoot(b, {name, w, h, dpr, scheme = 'light', url, act}) {
  const ctx = await b.newContext({viewport: {width: w, height: h}, deviceScaleFactor: dpr, colorScheme: scheme, isMobile: w < 800, hasTouch: w < 800});
  await ctx.addInitScript(() => { try { localStorage.setItem('scidigest-notice', '1'); } catch (e) {} });
  const p = await ctx.newPage();
  await p.goto(BASE + url, {waitUntil: 'networkidle'});
  await p.waitForTimeout(1200);
  if (act) await act(p);
  await p.waitForTimeout(600);
  await p.screenshot({path: path.join(OUT, name + '.png')});
  await ctx.close();
  console.log('saved', name);
}

(async () => {
  const b = await chromium.launch();
  const openFirst = async p => { await p.locator('[data-today-link]').click(); await p.waitForTimeout(1500); };
  const sample = async p => { await p.locator('.examples button').first().click(); await p.waitForSelector('.result .panel', {timeout: 60000}); await p.locator('.result').scrollIntoViewIfNeeded(); };
  const search = async p => { await p.fill('#q', 'cancer'); await p.waitForTimeout(800); };
  const shots = [
    // Phone, 1170x2532 (iPhone size), for app stores and posts
    {name: 'phone-1-home', w: 390, h: 844, dpr: 3, url: ''},
    {name: 'phone-2-paper', w: 390, h: 844, dpr: 3, url: '', act: openFirst},
    {name: 'phone-3-idea-check', w: 390, h: 844, dpr: 3, url: 'idea.html', act: sample},
    {name: 'phone-4-search', w: 390, h: 844, dpr: 3, url: 'search.html', act: search},
    {name: 'phone-5-paper-dark', w: 390, h: 844, dpr: 3, scheme: 'dark', url: '', act: openFirst},
    // Desktop, 1270x760 (Product Hunt gallery size)
    {name: 'desktop-1-home', w: 1270, h: 760, dpr: 1, url: ''},
    {name: 'desktop-2-paper', w: 1270, h: 760, dpr: 1, url: '', act: openFirst},
    {name: 'desktop-3-idea-check', w: 1270, h: 760, dpr: 1, url: 'idea.html', act: sample},
    {name: 'desktop-4-digest-dark', w: 1270, h: 760, dpr: 1, scheme: 'dark', url: '', act: async p => { await p.locator('a.seeall').first().click(); await p.waitForTimeout(1200); }},
    // Microsoft Store desktop screenshots must be at least 1366x768: 1920x1080
    {name: 'store-desktop-1-home', w: 1920, h: 1080, dpr: 1, url: ''},
    {name: 'store-desktop-2-paper', w: 1920, h: 1080, dpr: 1, url: '', act: openFirst},
    {name: 'store-desktop-3-idea-check', w: 1920, h: 1080, dpr: 1, url: 'idea.html', act: sample},
  ];
  for (const s of shots) { try { await shoot(b, s); } catch (e) { console.log('failed', s.name, e.message.split('\n')[0]); } }
  await b.close();
})();
