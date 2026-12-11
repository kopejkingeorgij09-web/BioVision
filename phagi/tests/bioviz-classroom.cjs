// Run against a local Phagi server. The student and all RPC responses are fixtures.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const site = process.argv[2] || 'http://127.0.0.1:18754/phagi/';
const base = new URL(site);
const student = 'atlas-fixture';

async function fixture(browser, width) {
  const context = await browser.newContext({
    viewport: {width, height:850}, serviceWorkers:'block', colorScheme:width < 700 ? 'dark' : 'light'
  });
  await context.addInitScript(() => {
    localStorage.setItem('ph_role','student');
    localStorage.setItem('ph_code','fixture-atlas');
  });
  // A local python http.server can reset requests when multiple tabs reload at once.
  // Fetch static dependencies once per context, retrying only connection resets.
  const assets = new Map();
  await context.route('**/*', async route => {
    const req = route.request(), url = req.url();
    if (new URL(url).origin !== base.origin) return route.abort();
    if (!['script','stylesheet'].includes(req.resourceType())) return route.continue();
    if (!assets.has(url)) assets.set(url,route.fetch({maxRetries:3, maxRedirects:0}));
    return route.fulfill({response:await assets.get(url)});
  });
  await context.route('**/rest/v1/rpc/*', route => {
    const req = route.request(), action = req.url().split('/').pop();
    const payload = req.postDataJSON() || {};
    const values = {
      ph_login:{id:student, isOwner:false, name:'Ученица'},
      ph_list:payload.p_col === 'people' ? [{id:student, data:{label:'Ученица'}, t:new Date().toISOString()}] : [],
      ph_sync:{ch:[], now:new Date().toISOString()}, ph_profiles:{}
    };
    return route.fulfill({json:values[action] ?? null, headers:{'access-control-allow-origin':'*'}});
  });
  return context;
}

// Walk actual links and player controls, without invoking Atlas methods or model.draw directly.
// The events are synchronous, so a single browser round trip covers all 50 diagrams.
function checkCatalogue() {
  const root = document.querySelector('#atlas');
  const get = selector => root.querySelector(selector);
  const all = selector => Array.from(root.querySelectorAll(selector));
  const check = (ok, message) => {
    if (!ok) throw Error(location.hash + ' ' + message);
  };
  const fit = () => check(document.documentElement.scrollWidth <= innerWidth+1, 'horizontal overflow');
  const folders = all('[data-topic]').map(a => a.dataset.topic);
  const seen = new Set(), legacy = [];
  let diagrams = 0, frames = 0;
  check(folders.length === 8 && new Set(folders).size === 8, 'expected eight distinct folders');
  fit();
  for (const folder of folders) {
    get('[data-topic="'+folder+'"]').click();
    check(location.hash === '#topic-'+folder, 'wrong folder');
    fit();
    const cards = all('.atlas-cards article a').map(a => ({
      hash:a.hash, title:a.querySelector('b').textContent, diagram:!!a.querySelector('.atlas-thumb svg')
    }));
    check(cards.length, 'empty folder');
    for (const {hash, title, diagram} of cards) {
      check(!seen.has(hash), 'duplicate link '+hash);
      seen.add(hash);
      if (!diagram) {
        legacy.push(hash.slice(1));
        continue;
      }
      get('.atlas-cards a[href$="'+hash+'"]').click();
      check(location.hash === hash && get('.model-player h2')?.textContent === title, 'wrong model '+title);
      check(get('.model-tools a')?.href.startsWith('https://'), 'missing source');
      const steps = all('[data-step]');
      check(steps.length >= 3, 'too few steps');
      const states = new Set();
      for (const [i, button] of steps.entries()) {
        button.click();
        const figure = get('.model-figure'), note = get('.model-note');
        check(button.getAttribute('aria-pressed') === 'true' && all('[data-step][aria-pressed=true]').length === 1,
          'wrong active step '+i);
        check(note.querySelector('h3').textContent.trim() && note.querySelector('p').textContent.trim(), 'empty note '+i);
        check(figure.getAttribute('aria-label')?.includes(note.querySelector('h3').textContent), 'unlabelled figure '+i);
        check(figure.getBoundingClientRect().width > 0 && figure.querySelector('path,circle,rect,ellipse'), 'empty SVG '+i);
        check(!/NaN|undefined|Infinity/.test(figure.innerHTML), 'invalid SVG '+i);
        check(get('[data-prev]').disabled === (i === 0), 'wrong previous button state');
        const layout = get('.model-layout');
        check(layout.clientWidth + 1 >= layout.scrollWidth, 'clipped controls '+i);
        const box = figure.getBoundingClientRect();
        for (const text of figure.querySelectorAll('text')) {
          const label = text.getBoundingClientRect();
          check(label.left >= box.left-2 && label.right <= box.right+2 &&
            label.top >= box.top-2 && label.bottom <= box.bottom+2, 'clipped text '+i+' '+text.textContent);
        }
        states.add(figure.innerHTML);
        frames++;
        fit();
      }
      check(states.size === steps.length, 'duplicate frames');
      get('[data-next]').click();
      check(get('[data-prev]').disabled, 'restart did not return to first frame');
      diagrams++;
      get('.atlas-trail a[href$="#topic-'+folder+'"]').click();
    }
    get('.atlas-trail a[href="?bio=viz"]').click();
  }
  return {diagrams, frames, legacy:legacy.sort()};
}

async function exercise(browser, width) {
  const context = await fixture(browser, width);
  const p = await context.newPage(), errors = [], books = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('requestfailed', req => {
    if (new URL(req.url()).origin === base.origin && req.resourceType()==='script') errors.push(req.url()+' '+req.failure()?.errorText);
  });
  p.on('request', req => {
    if (/\/bioviz\/(book-|library\.|reading-desk\.|replication\/|repair\/|microbiology\/)/.test(req.url())) books.push(req.url());
  });
  p.setDefaultTimeout(10000);
  const nav = p.locator('#nav'), tabs = p.locator('.atlas-tabs'), atlas = p.locator('#atlas');
  const search = atlas.getByRole('searchbox');
  const link = hash => atlas.locator('a[href="?bio=viz#'+hash+'"]');
  const step = i => atlas.locator('[data-step="'+i+'"][aria-pressed=true]').waitFor();
  const fit = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1), 'overflow '+p.url());
  const checkRoute = (tab,hash='') => {
    const url = new URL(p.url());
    assert.equal(url.pathname,base.pathname);
    assert.equal(url.searchParams.get('bio'),tab);
    assert.equal(url.hash,hash);
  };
  try {
    await p.goto(site,{waitUntil:'domcontentloaded'});
    await p.locator('#phage-brand img').waitFor();
    await p.locator('.campus-atlas [data-topic=dna]').click();
    await link('g-fork').waitFor();
    checkRoute('viz','#topic-dna');
    await p.goBack();
    await p.locator('.campus-atlas').waitFor();
    await nav.locator('[data-v=bio]').click();
    await search.waitFor();
    checkRoute('viz');
    assert.equal(await tabs.locator('a').count(),2);
    assert.equal(await p.locator('#bv-reader, #bv-shelf, .bv-book, [data-bio=library]').count(),0);
    assert.doesNotMatch(await p.locator('#bv-room').innerText(),/учебники|книги/i);
    assert.equal(await p.locator('script[src*="bioviz/bv.js"]').count(),0);
    const {diagrams, frames, legacy} = await p.evaluate(checkCatalogue);
    assert.equal(diagrams,50);
    assert.equal(legacy.length,31);
    assert.equal(await p.locator('script[src*="bioviz/bv.js"]').count(),0);

    await search.fill('неттакоймодели');
    await atlas.getByText(/Совпадений нет/).waitFor();
    await search.fill('ХЕЛИКАЗА   вилка');
    await link('g-fork').click();
    checkRoute('viz','#g-fork');
    await step(0);
    await p.keyboard.press('ArrowRight'); await step(1);
    await p.keyboard.press('ArrowLeft'); await step(0);
    await atlas.locator('[data-present]').click();
    await p.locator('body.bvfull').waitFor();
    await atlas.locator('[data-present]').click();
    await p.locator('body.bvfull').waitFor({state:'hidden'});
    await atlas.locator('[data-next]').click(); await step(1);
    await atlas.locator('[data-prev]').click(); await step(0);
    await atlas.locator('[data-zoom]').click();
    const zoom = atlas.locator('.model-scroll.zoom');
    await zoom.waitFor();
    assert.ok(await zoom.evaluate(el => el.scrollWidth > el.clientWidth), 'zoom did not enlarge figure');
    await fit();
    await atlas.locator('[data-zoom]').click();
    await p.clock.install();
    await atlas.locator('[data-play]').click();
    await p.clock.fastForward(5600); await step(1);
    await atlas.locator('[data-play]').click();
    await atlas.locator('[data-step="2"]').click();
    await atlas.locator('[data-star="g-fork"]').click();
    await p.goBack(); await search.waitFor();
    assert.equal(await search.inputValue(),'ХЕЛИКАЗА   вилка');
    await p.goForward(); await step(2);
    await p.reload({waitUntil:'domcontentloaded'}); await step(2);
    await atlas.locator('[data-star="g-fork"][aria-pressed=true]').waitFor();
    await atlas.locator('.atlas-trail a[href="?bio=viz"]').click();
    await link('g-fork').waitFor(); // Recently opened
    await link('favorites').click();
    assert.equal(await atlas.locator('.atlas-cards article').count(),1);
    await link('g-fork').waitFor();
    await atlas.locator('[data-star="g-fork"]').click();
    assert.equal(await atlas.locator('.atlas-cards article').count(),0);

    // Book-era links must land in the atlas, without fetching a book or its search index.
    for (const [old,hash] of Object.entries({replication:'g-fork', repair:'topic-dna', microbiology:'topic-micro', library:''})) {
      await p.goto(new URL('?bio='+old+'&mark=legacy#chapter',base).href,{waitUntil:'domcontentloaded'});
      if (old === 'replication') await step(2);
      else await search.waitFor();
      checkRoute('viz',hash ? '#'+hash : '');
      assert.equal(new URL(p.url()).searchParams.has('mark'),false);
      await fit();
    }

    const hostSession = await p.evaluateHandle(() => document);
    await link('topic-human').click();
    await link('heart').click();
    const models = p.locator('#bvhost .classroom-tools select');
    await p.locator('#bvhost #m-heart').waitFor();
    assert.equal(await models.inputValue(),'heart');
    checkRoute('viz','#heart');
    await fit();
    const modules = await p.locator('#bvhost .module').evaluateAll(nodes =>
      nodes.map(m => m.id.slice(2)).filter(id => !['quiz','replication'].includes(id)).sort()
    );
    assert.deepEqual(legacy,modules);
    await models.selectOption('kidney');
    await p.locator('#bvhost #m-kidney').waitFor();
    checkRoute('viz','#kidney');
    await tabs.locator('[data-bio=quiz]').click();
    await p.locator('#bvhost #m-quiz').waitFor();
    checkRoute('quiz');
    await fit();
    await nav.locator('[data-v=cal]').click();
    await p.locator('#bv-room').waitFor({state:'hidden'});
    checkRoute(null);
    await p.goBack(); await p.locator('#bvhost #m-quiz').waitFor();
    assert.equal(await p.evaluate(node=>node===document,hostSession),true);
    await hostSession.dispose();
    assert.deepEqual(books,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS',width,diagrams,'diagrams,',frames,'frames,',legacy.length,'legacy modules, bookmarks, search, history and quiz');
  } catch (e) {
    throw Error(width+'px '+p.url()+' '+errors.join(' | ')+' '+e.message,{cause:e});
  } finally {await context.close();}
}

(async () => {
  const browser = await chromium.launch({...(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{}),headless:true});
  try {
    const failures = [];
    for (const width of [390,1180]) {
      try { await exercise(browser,width); } catch (e) { failures.push(e); }
    }
    if (failures.length) throw new AggregateError(failures,'Atlas checks failed');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
