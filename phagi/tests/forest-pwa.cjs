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
    const read = () => page.evaluate(async () => {
      const prefix='../bamboo/';
      const version='?v=20261202-phagi-forest';
      const assets=[prefix+'js/focus-grove.js'+version,
        ...['boughs.webp','clouds.webp','crowns.webp','ground.jpg','ridges.webp'].map(name=>prefix+'focus/scenes/grove-'+name+version),
        'forest/scene.js?v=2','forest/progress.js?v=2','forest/art/fir.webp','forest/art/seedling.webp'];
      return Promise.all(assets.map(async url=>[url,(await fetch(url)).status]));
    });
    assert.ok((await read()).every(([,code])=>code===200));
    await context.setOffline(true);
    assert.ok((await read()).every(([,code])=>code===200));
    const blocked=await page.evaluate(()=>fetch('../bamboo/').then(()=>false,()=>true));
    assert.ok(blocked);
    console.log('PASS Phagi worker installation, shared renderer + five textures and artwork cached offline, unrelated Bamboo path outside Phagi cache');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
