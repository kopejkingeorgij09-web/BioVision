const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const site = process.argv[2] || 'http://127.0.0.1:18754/phagi/';

(async () => {
  const browser = await chromium.launch({executablePath:process.env.PHAGI_CHROME});
  try {
    const context = await browser.newContext({serviceWorkers:'allow'});
    const page = await context.newPage();
    await page.goto(site, {waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/phagi/sw.js'));
    const assets = await page.evaluate(() => Array.from(document.querySelectorAll('script[src], link[rel=stylesheet]'))
      .map(node => node.src || node.href)
      .filter(url => /\/forest\/(vector-trees|vector-grove|scene|progress|forest)\.(js|css)\?/.test(url)));
    assert.equal(assets.length, 5);
    const read = () => page.evaluate(async urls => Promise.all(urls.map(async url => (await fetch(url)).status)), assets);
    assert.ok((await read()).every(code => code === 200));
    await context.setOffline(true);
    assert.ok((await read()).every(code => code === 200));
    const uncached = await page.evaluate(async () => {
      const firstPartyRaster = 'forest/art/glade.webp';
      const otherApp = '../bamboo/';
      return Promise.all([firstPartyRaster, otherApp].map(url => fetch(url).then(response => !response.ok, () => true)));
    });
    assert.deepEqual(uncached, [true, true]);
    console.log('PASS Phagi worker installation, vector scenery cached offline, previous raster and unrelated Bamboo path outside Phagi cache');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
