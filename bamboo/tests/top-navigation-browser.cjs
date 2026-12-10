// Run with Playwright against an isolated local server.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

async function checkDateRollover(browser,base) {
  const context = await browser.newContext({timezoneId:'Europe/Moscow',serviceWorkers:'block'});
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === base.origin || ['data:','blob:'].includes(url.protocol) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    await page.clock.install({time:new Date('2026-12-10T20:59:50Z')});
    await page.clock.pauseAt(new Date('2026-12-10T20:59:58Z'));
    await page.goto(base.href+'#/notes');
    const tab = page.locator('#app-tabs a[href="#/today"]');
    await tab.waitFor();
    assert.equal(await tab.textContent(),'10.12.26');
    assert.match(await tab.getAttribute('aria-label'),/Сегодня, 10 декабря/);
    await tab.focus();
    await page.clock.runFor(2500);
    assert.equal(await tab.textContent(),'11.12.26');
    assert.match(await tab.getAttribute('aria-label'),/Сегодня, 11 декабря/);
    assert.equal(await tab.evaluate(link=>document.activeElement===link),true);
    await tab.press('Enter');
    await page.waitForURL('**/#/today');
    await page.locator('#app-tabs a[href="#/today"][aria-current="page"]').waitFor();
  } finally {await context.close();}
}

async function run(){
  const base = new URL(process.argv[2] || 'http://127.0.0.1:8000/bamboo/');
  assert(['127.0.0.1','localhost','[::1]'].includes(base.hostname));
  const browser = await chromium.launch(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH} : {});
  try {
    await checkDateRollover(browser,base);
    console.log('PASS: local midnight updates the date tab without moving focus');
    for (const width of [1400,390]) {
      const mobile = width===390;
      const context = await browser.newContext({viewport:{width,height:mobile?844:920},hasTouch:mobile,serviceWorkers:'block'});
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.origin === base.origin || ['data:','blob:'].includes(url.protocol) ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base.href+'#/today');
      const nav = page.getByRole('navigation',{name:'Разделы'}), header = page.locator('#topbar');
      const toggle = header.getByRole('button',{name:'Скрыть разделы'});
      const todayTab = nav.locator('a[href="#/today"]');
      await todayTab.waitFor();
      assert.equal(await page.locator('#side,#bottom').count(),0);
      assert.equal(await todayTab.getAttribute('aria-current'),'page');
      assert.ok((await toggle.boundingBox()).height >= 44);
      assert.match(await todayTab.textContent(),/^\d{2}\.\d{2}\.\d{2}$/);
      assert.deepEqual((await nav.getByRole('link').allTextContents()).slice(1),['Заметки','Календарь','Доска','ШАД']);
      const note = await page.evaluate(() => {
        const L = B.notesLibrary, folder = L.createFolder('Исследования');
        const date = B.today();
        B.saveTask(B.newTask({id:'navigation-main',title:'Прочитать главу о сигнальных путях',due:date,time:'11:00'}));
        B.saveTask(B.newTask({id:'navigation-notes',title:'Разобрать записи с практикума',due:date,time:'15:30'}));
        B.editDay(date,day=>{day.top=['navigation-main'];});
        return L.createNote({type:'text',title:'План работы',folderId:folder.id}).id;
      });
      if (process.env.NAV_ARTIFACTS) {
        const file = mobile ? 'top-navigation-mobile.png' : 'top-navigation-desktop.png';
        await page.screenshot({path:path.join(process.env.NAV_ARTIFACTS,file),animations:'disabled'});
      }
      const quick = page.locator('.today-quick .day-new');
      await quick.fill('Черновик быстрого ввода');
      await page.locator('.today-stat').click();
      await page.waitForURL('**/#/today/stats');
      await page.locator('#today-stats').waitFor();
      await todayTab.click();
      await page.waitForURL('**/#/today');
      await quick.waitFor();
      assert.equal(await quick.inputValue(),'Черновик быстрого ввода');
      await page.evaluate(id=>{location.hash='#/notes/'+id;},note);
      const editor = page.locator('.note-editor-input');
      await editor.fill('Текст перед переключением');
      if (mobile) await toggle.tap();
      else await toggle.press('Enter');
      await nav.waitFor({state:'hidden'});
      assert.equal(await header.getByRole('button',{name:'Показать разделы'}).getAttribute('aria-expanded'),'false');
      assert.equal(await editor.textContent(),'Текст перед переключением');
      await page.evaluate(()=>{location.hash='#/today';});
      await page.waitForURL('**/#/today');
      await nav.waitFor({state:'hidden'});
      await page.goBack();
      await page.waitForURL(`**/#/notes/${note}`);
      await editor.waitFor();
      await nav.waitFor({state:'hidden'});
      await page.reload();
      await nav.waitFor();
      await toggle.click();
      await nav.waitFor({state:'hidden'});
      await header.getByRole('button',{name:'Показать разделы'}).click();
      await nav.waitFor();
      assert.equal(await editor.textContent(),'Текст перед переключением');
      await header.getByRole('link',{name:'Поиск'}).click();
      await page.waitForURL('**/#/search');
      await header.locator('a[aria-current=page][href="#/search"]').waitFor();
      await page.goBack();
      await page.waitForURL(`**/#/notes/${note}`);
      await editor.waitFor();
      assert.equal(await editor.textContent(),'Текст перед переключением');
      await page.goForward();
      await page.waitForURL('**/#/search');
      await header.getByRole('link',{name:'Настройки'}).click();
      await page.waitForURL('**/#/settings');
      await header.locator('a[aria-current=page][href="#/settings"]').waitFor();
      await nav.getByRole('link',{name:'Календарь'}).click();
      await page.waitForURL('**/#/calendar');
      await page.locator('.ac-toolbar').waitFor();
      assert.ok((await header.boundingBox()).y>=0);
      await nav.getByRole('link',{name:'ШАД',exact:true}).click();
      await page.waitForURL('**/#/shad');
      await nav.locator('a[aria-current=page][href="#/shad"]').waitFor();
      if (mobile) assert.ok(await nav.evaluate(element=>element.scrollLeft)>0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors,[]);
      await context.close();
    }
    console.log('PASS: navigation, deep links, editor, keyboard and touch at 1400/390 px');
  } finally { await browser.close(); }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
