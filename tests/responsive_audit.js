// Responsive audit: every page must fit the screen with no sideways scroll.
// Usage (dev server on :5179): WIDTH=360 node tests/responsive_audit.js
const { chromium } = require('playwright');
const TABS = "summary homebeta typocheck showcase arcs everything title runsvolumes absbatman actionplan boxkeys boxlabels boxmap boxquest boxvisual oversize calendar capfalcon cgc collection conditionentry covercatalog coverchar coverreview credits datafix dfpreview boxday fixmode fandomfix fastcovers toslab audit fixedforgood missingyears notingcd soclose datahealth oldest families dataview dupchecklist duplicates ebaylistingguide ebaypipeline editcomic eraaudit granov history hunting keycatalog lifearchive locationcheck unknownboxes missingcovers nycc opsreference orgpath pulllist recent releasetimeline roulette runs showplanner signings sitemap creators slabbed stats storepreview timeline titlefixes volumeconfirm volumes sellerdash".split(" ");
// Dec 21 (Robert): the full 75-page run is weekly / on demand; a push checks only the pages it touched:
//   ONLY=homebeta,datafix WIDTH=360 node tests/responsive_audit.js
const PAGES = process.env.ONLY ? TABS.filter(t => process.env.ONLY.split(",").map(x => x.trim()).includes(t)) : TABS;
(async () => {
  const W = +(process.env.WIDTH || 360); const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: W, height: 780 }, isMobile: true, hasTouch: true });
  await p.addInitScript(() => sessionStorage.setItem('mc_auth','1'));
  await p.goto(process.env.URL || 'http://localhost:5179/', { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
  const res = [];
  for (const t of PAGES) {
    const errs = []; const h = e => errs.push(e.message); p.on('pageerror', h);
    await p.evaluate(tab => window.dispatchEvent(new CustomEvent('brb:navigate', { detail: { tab } })), t);
    await p.waitForTimeout(1800);
    const r = await p.evaluate(() => {
      const W = window.innerWidth, sw = document.documentElement.scrollWidth;
      const scrollable = el => { for (let a = el.parentElement; a; a = a.parentElement) { const s = getComputedStyle(a); if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && a !== document.body && a !== document.documentElement) return true; } return false; };
      const off = [];
      for (const el of document.querySelectorAll('body *')) {
        const rc = el.getBoundingClientRect(); if (rc.width === 0 || rc.right <= W + 1) continue;
        if (scrollable(el)) continue;
        const kids = [...el.children].some(k => k.getBoundingClientRect().right > W + 1);
        if (kids) continue;     // report the deepest offender only
        off.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0,2).join('.') : ''} w=${Math.round(rc.width)} r=${Math.round(rc.right)} "${(el.innerText||'').replace(/\s+/g,' ').slice(0,40)}"`);
      }
      return { sw, W, off: [...new Set(off)].slice(0, 6) };
    });
    p.off('pageerror', h);
    res.push({ t, ...r, errs: errs.slice(0, 1) });
    console.log(`${r.sw > r.W + 1 ? 'OVERFLOW' : 'ok      '} ${t.padEnd(18)} ${r.sw}/${r.W}${errs.length ? '  ERR ' + errs[0].slice(0,80) : ''}`);
    if (r.sw > r.W + 1) r.off.forEach(o => console.log('      ' + o));
  }
  // Dec 3: the public (no sign-in) pages too — scrolled through so every lazy section renders.
  for (const h of ['wrapped/2026', 'wrapped/2021', 'wrapped-pull', 'wrapped-timeline']) {
    await p.goto((process.env.URL || 'http://localhost:5179/') + '#' + h, { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
    for (let k = 0; k < 30; k++) { await p.mouse.wheel(0, 800); await p.waitForTimeout(60); }
    await p.waitForTimeout(800);
    const r = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, W: window.innerWidth }));
    res.push({ t: '#' + h, ...r });
    console.log(`${r.sw > r.W + 1 ? 'OVERFLOW' : 'ok      '} ${('#' + h).padEnd(18)} ${r.sw}/${r.W}`);
  }
  const bad = res.filter(r => r.sw > r.W + 1); console.log(bad.length ? 'FAIL: ' + bad.length + ' page(s) scroll sideways at ' + W + 'px' : 'PASS: all ' + res.length + ' pages fit ' + W + 'px'); process.exitCode = bad.length ? 1 : 0;
  await b.close();
})();
