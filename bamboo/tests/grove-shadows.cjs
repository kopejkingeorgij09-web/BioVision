// Standalone pixel regression. Run with Playwright available and Chromium installed.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({viewport: {width: 800, height: 500}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://grove.test/**', route => {
      const name = new URL(route.request().url()).pathname;
      if (name === '/') return route.fulfill({contentType: 'text/html', body:
        '<meta charset=utf-8><style>*{margin:0}main{width:100vw;height:100vh}</style><main></main><script src="/js/focus-grove.js"></script>'});
      return route.fulfill({path: path.join(__dirname, '..', name)});
    });
    await page.addInitScript(() => {
      const trace = window.trace = {mode: 'normal', draws: []};
      const proto = WebGLRenderingContext.prototype;
      const uniforms = new Map(), locate = proto.getUniformLocation;
      proto.getUniformLocation = function(program, name) {
        const handle = locate.call(this, program, name);
        uniforms.set(handle, name);
        return handle;
      };
      const setFloat = proto.uniform1f;
      proto.uniform1f = function(handle, value) {
        if (trace.mode === 'shadows-off' && uniforms.get(handle) === 'hasShadow') value = 0;
        return setFloat.call(this, handle, value);
      };
      for (const name of ['drawArrays', 'drawElements']) {
        const draw = proto[name];
        proto[name] = function(...args) {
          if (this.getParameter(this.FRAMEBUFFER_BINDING)) {
            trace.draws.push(name);
            if (trace.mode === 'no-vegetation') return;
          }
          return draw.apply(this, args);
        };
      }
    });
    await page.clock.setFixedTime(new Date('2026-12-01T10:44:00Z'));
    await page.goto('http://grove.test/');
    await page.evaluate(() => {
      window.oak = {plants: [{id: 'oak', species: 'oak', size: 2}]};
      window.grove = FocusGrove.mount(document.querySelector('main'), {});
      const canvas = document.querySelector('main canvas');
      for (const [key, count] of [['-', 10], ['ArrowUp', 7], ['ArrowRight', 2]]) {
        for (let i = 0; i < count; i++) canvas.dispatchEvent(new KeyboardEvent('keydown', {key}));
      }
    });
    const canvas = page.locator('main canvas');
    assert.equal(await canvas.getAttribute('data-renderer'), 'webgl');
    await page.waitForLoadState('networkidle');
    async function frame(mode, planted = false) {
      await page.evaluate(async ({mode, planted}) => {
        const settled=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        // The renderer batches model updates until a frame. Render the opposite
        // fixture once to invalidate the cached shadow before measuring this one.
        grove.update(planted ? {} : oak);
        await settled();
        trace.mode = mode;
        trace.draws.length = 0;
        grove.update(planted ? oak : {});
        await settled();
      }, {mode, planted});
      return canvas.screenshot();
    }
    const lit = await frame('shadows-off');
    const emptyMap = await frame('no-vegetation');
    assert.ok(lit.equals(emptyMap), 'an empty light ray casts no rectangular shadow, even beyond the far plane');
    assert.deepEqual(await page.evaluate(() => trace.draws), ['drawArrays'], 'grass and stones share a single shadow batch on the empty clearing');
    assert.ok(!lit.equals(await frame('normal')), 'ground cover shadows are visible');
    const tree = await frame('normal', true);
    assert.deepEqual(await page.evaluate(() => trace.draws), ['drawArrays', 'drawArrays'], 'grass and trees cast shadows');
    assert.ok(!tree.equals(await frame('no-vegetation', true)));
    await page.clock.setFixedTime(new Date('2026-12-01T19:44:00Z'));
    await frame('normal', true);
    assert.deepEqual(await page.evaluate(() => trace.draws), [], 'no directional shadow pass after sunset');
    assert.deepEqual(errors, []);
    console.log('Passed winter clearing, tree and night shadow checks.');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
