const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const repo = path.join(__dirname, '../..');
const artifacts = process.env.FOREST_ARTIFACTS;
const sunny = new Date('2026-06-18T13:15:00Z');
const origin = 'http://forest-scene.test';
const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const hasPlantName = (page, name) => page.locator('#forest-plant-title').textContent().then(title => assert.equal(title, name));
function visiblePoint(page, id, behind) {
  return page.evaluate(({ id, behind }) => {
    const plant = document.querySelector(`[data-forest-object="${CSS.escape(id)}"]`);
    if (!plant) return null;
    const rect = plant.getBoundingClientRect();
    for (let row = 2; row < 20; row++) {
      for (let column = 2; column < 20; column++) {
        const x = rect.x + rect.width * column / 20;
        const y = rect.y + rect.height * row / 20;
        const hits = document.elementsFromPoint(x, y).map(el => el.closest('[data-forest-object]')?.getAttribute('data-forest-object'))
          .filter(Boolean);
        if (hits[0] === id && (!behind || hits.includes(behind))) return {x, y};
      }
    }
    return null;
  }, {id, behind});
}

function recordedSessions() {
  const docs = {};
  ['birch', 'pine', 'spruce', 'fir', 'pine', 'birch'].forEach((species, index) => {
    const id = 'view-' + index;
    const at = sunny.getTime() - (8 - index) * 86400000;
    const total = (30 + index * 13) * 60000;
    docs['focusop_' + id] = {id, parent:index ? 'view-' + (index - 1) : '', at,
      timer:{id, total, until:at + total, running:true, species, phase:'work'}};
    docs['focusdepth_' + id] = {value:4};
  });
  return docs;
}
const studyPlants = [
  {id:'birch', species:'birch', awardPct:65, size:.62, x:3.2, z:-2.7},
  {id:'pine', species:'pine', awardPct:74, size:.76, x:1.75, z:-.45},
  {id:'spruce', species:'spruce', awardPct:86, size:.88, x:0, z:0},
  {id:'fir', species:'fir', awardPct:95, size:1.15, x:-3, z:.12},
  {id:'sprout', species:'sprout', awardPct:null, size:.29, x:-.15, z:-3.7},
  {id:'pine2', species:'pine', awardPct:79, size:1.02, x:-3.45, z:3.7}
].map(plant => ({...plant, currentPct:plant.awardPct, day:'2026-12-01', title:'Урок биологии', eventId:'lesson-show',
  complete:true, growthPoints:4, source:plant.awardPct == null ? 'ungraded' : 'test',
  tasks:[{id:'homework-test', title:'Тест к занятию', status:'passed', score:plant.awardPct, max:100}]}));

async function setup(browser, width, options = {}) {
  const context = await browser.newContext({viewport:{width,height:width < 500 ? 844 : 900},
    deviceScaleFactor:1, isMobile:!!options.mobile, hasTouch:!!options.mobile, colorScheme:options.theme || 'light',
    reducedMotion:'reduce', serviceWorkers:'block'});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(({docs, fallback}) => {
    if (location.hostname !== 'forest-scene.test') return;
    localStorage.setItem('bamboo-docs', JSON.stringify(docs));
    if (fallback) {
      const native = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...arguments_) {
        if (type.startsWith('webgl')) return null;
        return native.call(this, type, ...arguments_);
      };
    }
  }, {docs:recordedSessions(), fallback:!!options.fallback});
  await page.clock.setFixedTime(sunny);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/phagi/scene-fixture') return route.fulfill({contentType:'text/html; charset=utf-8', body:
      '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">' +
      '<style>body{margin:12px auto;width:calc(100% - 24px);max-width:1180px;--text:#20291f;--line:#c2cbb8;--card:#f5f7ef;--soft:#ecf0e2;--muted:#415146;--accent:#185c48;font:15px system-ui}*{box-sizing:border-box}[hidden]{display:none!important}dialog{border:1px solid var(--line);border-radius:16px;background:var(--card);color:var(--text)}@media(prefers-color-scheme:dark){body{background:#121c17;--text:#eff4e8;--muted:#a9b5aa;--line:#485347;--card:#243027;--soft:#29372c;--accent:#b4edce}}</style>' +
      '<link rel=stylesheet href="/phagi/forest/forest.css"><main></main>' +
      '<script src="/phagi/forest/vector-trees.js"></script><script src="/phagi/forest/vector-grove.js"></script><script src="/phagi/forest/scene.js"></script>'});
    if (options.baseline && url.pathname === '/bamboo/js/focus-grove.js') {
      return route.fulfill({contentType:'application/javascript; charset=utf-8', body:options.baseline});
    }
    const pathname = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    return route.fulfill({path:path.join(repo, pathname)}).catch(() => route.abort());
  });
  return {context, page, errors};
}
async function capture(locator, name) {
  return locator.screenshot(artifacts ? {path:path.join(artifacts,name + '.png')} : {});
}
async function bamboo(browser, width, baseline) {
  const {context, page, errors} = await setup(browser,width,{mobile:width < 500,baseline});
  try {
    await page.goto(origin + '/bamboo/#/board/focus/studio');
    const canvas = page.locator('[data-focus-grove] canvas');
    await canvas.waitFor();
    assert.equal(await canvas.getAttribute('data-renderer'),'webgl');
    await page.waitForLoadState('networkidle');
    await frame(page);
    const count = await page.evaluate(() => B.focus.planting.model().trees.length);
    assert.equal(count,6);
    const result = await capture(canvas, 'zov-lesa-' + width + (baseline ? '-before' : ''));
    await page.evaluate(() => {location.hash = '#/today';});
    await canvas.waitFor({state:'detached'});
    await page.evaluate(() => {location.hash = '#/board/focus/studio';});
    await canvas.waitFor();
    assert.deepEqual(errors,[]);
    return result;
  } finally {await context.close();}
}
async function fixture(page, plants, compact = false, legacyPoints = 0) {
  await page.goto(origin + '/phagi/scene-fixture');
  await page.evaluate(({plants,compact,legacyPoints}) => {
    const main = document.querySelector('main');
    window.testProgress = {ready:true, plants, points:legacyPoints, legacyPoints, pendingPoints:0};
    window.testRoutes = {
      onLesson: plant => {window.openedLesson = plant.eventId;},
      onTask: id => {window.openedTask = id;}
    };
    main.innerHTML = PhagiForest.render(testProgress,0,compact);
    PhagiForest.sync(main,testProgress,testRoutes);
  }, {plants,compact,legacyPoints});
  await page.waitForLoadState('networkidle');
  await frame(page);
  return page.locator('[data-forest-stage] svg[data-renderer=svg]');
}
async function phagi(browser, width, options = {}) {
  const {context,page,errors} = await setup(browser,width,options);
  try {
    const plants = options.overlap ? [
      {...studyPlants[0], size:.85, x:0, z:0},
      {...studyPlants[3], size:.85, x:-Math.sin(2.67)*2, z:Math.cos(2.67)*2}
    ] : studyPlants;
    const drawing = await fixture(page,plants, !!options.compact, options.legacy ? 12 : 0);
    assert.equal(await drawing.getAttribute('data-renderer'),'svg');
    assert.equal(await page.locator('.forest-scene img, .forest-scene image, .forest-scene canvas').count(), 0);
    assert.ok(await drawing.locator('path').count() > 0);
    assert.ok(await drawing.locator('linearGradient, radialGradient').count() > 0);
    assert.ok(await page.locator('.forest-scene').evaluate(node => [node, ...node.querySelectorAll('*')]
      .every(el => !getComputedStyle(el).backgroundImage.includes('url('))));
    const overlay = page.locator('.forest-scene .forest-heading');
    assert.match(await overlay.textContent(), /Мой лес/);
    const heading = await overlay.getByRole('heading').boundingBox();
    const sceneBox = await drawing.boundingBox();
    assert.ok(heading.x >= sceneBox.x && heading.y >= sceneBox.y);
    assert.ok(heading.x + heading.width <= sceneBox.x + sceneBox.width);
    assert.ok(heading.y < sceneBox.y + sceneBox.height * .45);
    assert.ok(await overlay.locator('[data-forest-score]').isVisible());
    if (!options.overlap) {
      await capture(drawing,'phagi-vector-' + width + (options.fallback ? '-webgl-off' : '') + (options.compact ? '-preview' : ''));
    }
    const expected = options.overlap ? 'Пихта' : 'Ель';
    const treeId = options.overlap ? 'fir' : 'spruce';
    const point = await visiblePoint(page, treeId, options.overlap ? 'birch' : undefined);
    assert.ok(point, 'scene has a visible SVG silhouette for ' + expected);
    if (options.mobile) await page.touchscreen.tap(point.x,point.y);
    else {
      await page.mouse.move(point.x,point.y);
      await frame(page);
      const tooltip = page.locator('.forest-tooltip');
      assert.ok(await tooltip.isVisible());
      assert.match(await tooltip.textContent(),new RegExp(expected));
      await page.mouse.click(point.x,point.y);
    }
    await hasPlantName(page,expected);
    assert.match(await page.locator('#forest-plant-dialog').textContent(),/Урок биологии/);
    assert.equal(await page.locator('#forest-plant-dialog').isVisible(),true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#forest-plant-dialog').isVisible(),false);
    assert.equal(await drawing.evaluate(node => node === document.activeElement),true);
    if (!options.overlap) {
      const zoom = page.locator('[data-forest-zoom]');
      const previousZoom = Number(await zoom.inputValue());
      if (options.mobile) {
        const {x,y,width,height} = await drawing.boundingBox();
        const cx = x + width*.5, cy = y + height*.54;
        const cdp = await context.newCDPSession(page);
        const first = {x:cx-28,y:cy,id:1}, second = {x:cx+28,y:cy,id:2};
        const touch = (type,touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
        await touch('touchStart',[first]);
        await touch('touchStart',[first,second]);
        await touch('touchMove',[{...first,x:cx-50},{...second,x:cx+50}]);
        await touch('touchEnd',[]);
      } else {
        await drawing.press('=');
        const position = await page.evaluate(id=>PhagiForest.project(id),treeId);
        const {x,y,width,height} = await drawing.boundingBox();
        await page.mouse.move(x+width*.52,y+height*.36);
        await page.mouse.down();
        await page.mouse.move(x+width*.6,y+height*.42,{steps:4});
        await page.mouse.up();
        assert.notDeepEqual(await page.evaluate(id=>PhagiForest.project(id),treeId),position);
      }
      assert.ok(Number(await zoom.inputValue()) > previousZoom);
      assert.equal(await page.locator('#forest-plant-dialog').isVisible(),false);
    }
    await page.locator('[data-forest-list] summary').click();
    const focus = page.locator('[data-forest-plant="' + treeId + '"]');
    await focus.focus();
    await page.keyboard.press('Enter');
    await hasPlantName(page,expected);
    assert.match(await page.locator('#forest-plant-dialog').textContent(),/Комплект ДЗ/);
    await page.keyboard.press('Escape');
    assert.equal(await focus.evaluate(node => node === document.activeElement),true);
    await focus.press('Enter');
    await page.locator('[data-forest-task]').click();
    assert.equal(await page.evaluate(() => window.openedTask),'homework-test');
    const expand = page.locator('[data-forest-expand]');
    await expand.click();
    assert.equal(await page.locator('.forest-scene-expanded').count(),1);
    assert.equal(await page.locator('[data-forest-list]').isVisible(),true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.forest-scene-expanded').count(),0);
    const before = await page.evaluate(() => PhagiForest.project('birch'));
    await page.evaluate(() => {
      testProgress.plants = testProgress.plants.map(plant => plant.id === 'birch' ? {...plant, species:'fir', awardPct:94} : plant);
      PhagiForest.sync(document.querySelector('main'),testProgress,testRoutes);
    });
    const after = await page.evaluate(() => PhagiForest.project('birch'));
    assert.deepEqual([after.footX, after.footY], [before.footX, before.footY],
      'substituting species keeps world placement and camera');
    if (options.legacy) {
      await page.locator('[data-forest-plant="legacy-0"]').click();
      assert.match(await page.locator('#forest-plant-dialog').textContent(),/Растение из прежнего леса, выращено на накопленные баллы/);
      await page.keyboard.press('Escape');
    }
    if (!options.compact) {
      await page.locator('[data-forest-catalog] summary').click();
      assert.match(await page.locator('[data-forest-catalog]').textContent(),/От 90 до 100% включительно/);
      const artwork = page.locator('[data-forest-catalog] svg.forest-vector-tree');
      await artwork.last().scrollIntoViewIfNeeded();
      assert.equal(await artwork.count(),5);
      assert.ok(await artwork.evaluateAll(nodes => nodes.every(node=>node.getBoundingClientRect().width > 0 && node.querySelector('path, use'))));
      if (artifacts && width === 1180 && !options.overlap) await capture(page.locator('[data-forest-catalog]'),'phagi-forest-catalog');
    }
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
async function extraFrames(browser) {
  const {context,page,errors} = await setup(browser,1180);
  try {
    let drawing = await fixture(page,[]);
    assert.match(await page.locator('[data-forest-hint]').textContent(),/Первое дерево вырастет/);
    await capture(drawing,'phagi-clearing-empty');
    const dense = Array.from({length:56},(_,i) => {
      const angle = i*2.399963+2.042, radius = 2.85*Math.sqrt(i);
      return {...studyPlants[i%studyPlants.length],id:'dense-'+i,x:radius*Math.cos(angle),z:radius*Math.sin(angle)};
    });
    drawing = await fixture(page,dense);
    assert.match(await page.locator('[data-forest-total]').textContent(),/56 растений/);
    await capture(drawing,'phagi-forest-dense');
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
(async () => {
  if (artifacts) await fs.mkdir(artifacts,{recursive:true});
  const baseline = process.env.FOREST_BASE_RENDERER && await fs.readFile(process.env.FOREST_BASE_RENDERER,'utf8');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--enable-unsafe-swiftshader']});
  try {
    for (const width of [390,1180]) {
      const updated = await bamboo(browser,width);
      if (baseline) assert.ok(updated.equals(await bamboo(browser,width,baseline)),
        'Bamboo clearing pixels stay unchanged at width ' + width);
      await phagi(browser,width,{mobile:width < 500,legacy:width===1180,theme:width < 500 ? 'dark' : 'light'});
    }
    await phagi(browser,390,{mobile:true,compact:true,fallback:true});
    await phagi(browser,1180,{overlap:true});
    await phagi(browser,1180,{overlap:true,fallback:true,compact:true});
    if (artifacts) await extraFrames(browser);
    console.log('Passed original Bamboo clearing, stable placement, overlap depth, hover, touch, pinch and drag, SVG with WebGL disabled, catalog and keyboard controls.');
  } finally {await browser.close();}
})().catch(err => {console.error(err);process.exitCode=1;});
