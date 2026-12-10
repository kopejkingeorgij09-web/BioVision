// Run against a local build with Playwright installed. Only synthetic, isolated data is used.
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');

async function run() {
  const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
  const browser = await engine.launch(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH} : {});
  try {
    const base = new URL(process.argv[2] || 'http://127.0.0.1:8000/bamboo/');
    assert(['127.0.0.1','localhost','[::1]'].includes(base.hostname), 'Use a local test server');
    const context = await browser.newContext({viewport:{width:1360,height:900}, serviceWorkers:'block'});
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === base.origin || ['data:','blob:'].includes(url.protocol) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    base.hash = '/calendar/week';
    await page.goto(base.href);
    await page.waitForFunction(() => window.B?.calendarView && B.boardData && typeof B.render==='function' && document.querySelector('.ac'));
    const {day,next} = await page.evaluate(() => {
      const day = B.today(), next = B.add(day,1);
      B.saveTask(B.newTask({id:'legacy',title:'Проверка формы',due:day,time:'23:40',est:60,
        subs:[{id:'step',t:'Шаг',done:false}],notes:'До правки',unloadItem:'note',boardLane:'active'}));
      B.put('f_sample',{id:'sample',task:'legacy',name:'sample.txt',type:'text/plain',data:'data:text/plain;base64,QQ=='});
      B.saveTask(B.newTask({id:'undated',title:'Без даты'}));
      B.saveTask(B.newTask({id:'oldRepeat',title:'Старый повтор',due:day,time:'11:00',est:30,rep:{f:'day'}}));
      B.put('e_series',{id:'series',title:'Серия',type:'task',start:day+'T10:00',end:day+'T11:00',
        repeat:{freq:'daily',every:1,count:3},skip:[],alerts:[15]});
      B.calData.toggle({...B.get('e_series'),on:next});
      B.calendarView.selectDate(day);B.acts.acMode({dataset:{v:'day'}});
      return {day,next};
    });
    const form = page.locator('#acEditor');
    const field = name => form.locator('[name="'+name+'"]');
    const closed = () => page.locator('#scrim').waitFor({state:'hidden'});
    const save = async () => {await form.locator('[type=submit]').click();await closed();};
    const cancel = async () => {await page.keyboard.press('Escape');await closed();};
    const open = id => page.locator('.ac-item[data-id="'+id+'"] .ac-open').first().click();

    const column = page.locator('.ac-col[tabindex="0"]');
    const createMenu = page.getByRole('menu',{name:'Добавить запись'});
    async function visibleHour(hour,part=.42) {
      await column.evaluate((node,h)=>{
        const sc=node.closest('.ac-scroll'), hourHeight=node.offsetHeight/24;
        sc.scrollTop=Math.max(0,(h-2)*hourHeight);
      },hour);
      const bounds=await column.boundingBox();
      return [bounds.x+bounds.width/2,bounds.y+bounds.height*(hour+part)/24];
    }
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.mouse.click(...await visibleHour(12),{button:'right'});
    await createMenu.waitFor();
    assert.equal(await createMenu.getByRole('menuitem').count(),2);
    await createMenu.getByRole('menuitem',{name:'Событие'}).click();
    assert.equal(await field('startAt').inputValue(),day+'T12:00');
    await cancel();
    if (await page.evaluate(()=>/^Mac/i.test(navigator.userAgentData?.platform || navigator.platform || ''))) {
      const point=await visibleHour(13);
      await page.keyboard.down('Control');
      await page.mouse.click(...point);
      await page.keyboard.up('Control');
      await createMenu.getByRole('menuitem',{name:'Задача'}).click();
      assert.equal(await field('startAt').inputValue(),day+'T13:00');
      await cancel();
    }
    await column.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+F10');
    await createMenu.getByRole('menuitem',{name:'Задача'}).click();
    assert.equal(await field('startAt').inputValue(),day+'T10:00');
    await cancel();
    const dragStart=await visibleHour(12,.25);
    const box=await column.boundingBox();
    await page.mouse.move(...dragStart);
    await page.mouse.down();
    await page.mouse.move(dragStart[0],dragStart[1]+box.height/24,{steps:10});
    await page.mouse.up();
    assert.equal(await field('startAt').inputValue(),day+'T12:15');
    assert.equal(await field('endAt').inputValue(),day+'T13:15');
    await cancel();

    for (const [title,link] of [['Простая задача',''],['Задача со ссылкой','https://example.org/lesson']]) {
      await page.locator('[data-act=acAdd]').click();
      await page.locator('[role=menuitem][data-kind=task]').click();
      await field('title').fill(title);
      if (link) {await form.locator('summary').first().click();await field('url').fill(link);}
      await save();
      await page.reload();
      await page.locator('.ac-open').filter({hasText:title}).first().click();
      assert.equal(await form.locator('[data-v=task]').getAttribute('aria-pressed'),'true');
      assert.equal(await field('url').inputValue(),link);
      await cancel();
    }

    await page.evaluate(date=>{
      B.calendarView.selectDate(date);
      B.acts.acMode({dataset:{v:'month'}});
    },day);
    const emptyCell=page.locator('.ac-month-day[data-all="'+next+'"]');
    await emptyCell.click({button:'right',position:{x:4,y:4}});
    await createMenu.getByRole('menuitem',{name:'Задача'}).click();
    assert.equal(await field('taskDate').inputValue(),next);
    assert.equal(await field('taskTime').inputValue(),'');
    assert.equal(await field('project').isVisible(),false);
    assert.equal(await field('notes').isVisible(),false);
    await cancel();
    await page.evaluate(()=>B.acts.acMode({dataset:{v:'day'}}));
    await page.locator('[data-act=acAdd]').click();
    await page.locator('[role=menuitem][data-kind=event]').click();
    await field('title').fill('Материалы к семинару');
    await field('startAt').fill(day+'T14:00');
    await field('endAt').fill(day+'T15:40');
    await form.locator('summary').first().click();
    await field('notes').fill('Учебный пример');
    const pdf='file:///Users/Shared/Sample%20reading.pdf';
    await field('url').fill(pdf);
    assert.equal(await form.locator('[data-act=acOpenPDF]').isVisible(),false);
    assert.equal(await form.getByText('Чтобы открыть PDF на другом устройстве, прикрепи сам файл.').isVisible(),true);
    assert.equal(await form.locator('a[href^="file:"]').count(),0);
    await save();
    await page.evaluate(()=>{
      B.openLocalPDF=url=>window.__pdfOpened=url;
    });
    await page.locator('.ac-open').filter({hasText:'Материалы к семинару'}).first().click();
    assert.equal(await field('endAt').inputValue(),day+'T15:40');
    await form.locator('summary').first().click();
    assert.equal(await field('notes').inputValue(),'Учебный пример');
    assert.equal(await field('url').inputValue(),pdf);
    const openPDF=form.getByRole('button',{name:'Открыть PDF на этом Mac'});
    await openPDF.dispatchEvent('click');
    assert.equal(await page.evaluate(()=>window.__pdfOpened),undefined);
    await openPDF.click();
    assert.equal(await page.evaluate(()=>window.__pdfOpened),pdf);
    await cancel();

    await open('legacy');
    assert.equal(await field('endAt').inputValue(),next+'T00:40');
    await field('title').fill('Отменено');
    await form.locator('[data-v=event]').click();
    await cancel();
    assert.equal(await page.evaluate(() => B.task('legacy').title),'Проверка формы');
    await open('legacy');
    await form.locator('[data-v=event]').click();
    await field('title').fill('После смены типа');
    await save();
    await page.reload();
    await page.waitForFunction(() => window.B?.render && document.querySelector('.ac'));
    await open('planner/legacy');
    assert.equal(await form.locator('[data-v=event]').getAttribute('aria-pressed'),'true');
    await form.locator('[data-v=task]').click();
    await form.locator('summary').first().click();
    assert(await form.getByText('sample.txt').isVisible());
    assert.equal(await form.locator('[data-sub=step] [type=text]').inputValue(),'Шаг');
    await save();
    const restored = await page.evaluate(() => ({
      task:B.task('legacy'),board:B.boardData.get('task:legacy'),
      count:B.calendarView.itemsBetween(B.today(),B.today()).filter(e=>e.title==='После смены типа').length
    }));
    assert.equal(restored.count,1);
    assert.equal(restored.task.unloadItem,'note');
    assert.equal(restored.task.est,60);
    assert.equal(restored.board.lane,'active');
    assert.equal(restored.task.subs[0].id,'step');

    await open('legacy');
    await page.evaluate(() => B.updTask('legacy',{notes:'С другого устройства'},true));
    await field('title').fill('Новый заголовок');
    await save();
    assert.equal(await page.evaluate(() => B.task('legacy').notes),'С другого устройства');
    await page.locator('[data-act=acSearch]').click();
    await page.locator('#acQuery').fill('Без даты');
    await page.locator('[data-act=acSearchGo][data-id=undated]').click();
    assert.equal(await field('startAt').inputValue(),'');
    await field('title').fill('По-прежнему без даты');
    await save();
    assert.equal(await page.evaluate(() => B.task('undated').due),'');

    await page.evaluate(date => {B.calendarView.selectDate(date);B.acts.acMode({dataset:{v:'day'}});},next);
    await page.locator('.ac-item[data-id=series][data-on="'+next+'"] .ac-open').first().click();
    await field('title').fill('Второе вхождение');
    await save();
    const changed = await page.evaluate(() => {
      const occurrence = B.calData.events().find(e=>e.title==='Второе вхождение');
      return {master:B.get('e_series'),occurrence,completed:B.calData.done({...occurrence,on:B.calData.dateOf(occurrence.start)})};
    });
    assert.deepEqual(changed.master.skip,[next]);
    assert.deepEqual(changed.occurrence.alerts,[15]);
    assert(changed.completed);
    await page.locator('.ac-item[data-id=oldRepeat][data-on="'+next+'"] .ac-open').first().click();
    assert.equal(await field('startAt').inputValue(),next+'T11:00');
    await field('title').fill('Только день старого повтора');
    await save();
    const oldRepeat = await page.evaluate(({day,next}) => {
      const rows = B.calendarView.itemsBetween(day,next);
      return rows.filter(r=>/Старый повтор|Только день старого повтора/.test(r.title)).map(r=>[r.on,r.title]);
    },{day,next});
    assert.deepEqual(oldRepeat,[[day,'Старый повтор'],[next,'Только день старого повтора']]);

    const links=await page.evaluate(()=>{
      const day=B.today(),first=B.add(day,-3),one=B.add(day,-2),future=B.add(day,-1),shifted=B.add(day,2);
      const series={id:'linked-series',title:'Исходное название',type:'task',start:first+'T09:00',end:first+'T09:45',repeat:{freq:'daily',count:9}};
      B.put('e_'+series.id,series);
      const singleCard=B.boardData.eventId(series,one),laterCard=B.boardData.eventId(series,day);
      for(const card of [singleCard,laterCard])B.boardData.move(B.boardData.get(card),'active');
      return {one,future,shifted,singleCard,laterCard};
    });
    const openOccurrence=async on=>{
      await page.evaluate(date=>{B.calendarView.selectDate(date);B.acts.acMode({dataset:{v:'day'}});},on);
      await page.locator('.ac-item[data-id="linked-series"][data-on="'+on+'"] .ac-open').first().click();
    };
    await openOccurrence(links.one);
    await field('title').fill('Отдельное дело');
    await field('taskDate').fill(links.future);
    await field('taskTime').fill('12:00');
    await save();
    await openOccurrence(links.future);
    await field('scope').selectOption('future');
    await field('title').fill('Новая часть серии');
    await field('taskDate').fill(links.shifted);
    await field('taskTime').fill('15:00');
    await save();
    await page.reload();
    await page.waitForFunction(()=>window.B?.boardData && document.querySelector('.ac'));
    const afterSplit=await page.evaluate(({singleCard,laterCard,future,shifted})=>{
      const project=(id,on)=>{
        const card=B.boardData.get(id);
        return {key:card?.id,title:card?.title,on:card?.on,lane:card?.lane,ref:card?.ref,
          scheduled:B.boardData.all(on).filter(c=>c.id===id).length};
      };
      return {one:project(singleCard,future),later:project(laterCard,B.add(shifted,1)),
        laterDay:B.add(shifted,1)};
    },links);
    for(const [card,key,title,on] of [[afterSplit.one,links.singleCard,'Отдельное дело',links.future],[afterSplit.later,links.laterCard,'Новая часть серии',afterSplit.laterDay]]){
      assert.equal(card.key,key);assert.equal(card.title,title);assert.equal(card.on,on);
      assert.equal(card.lane,'active');assert.equal(card.scheduled,1);
      assert(card.ref && card.ref!=='linked-series');
    }
    assert.notEqual(afterSplit.one.ref,afterSplit.later.ref);
    const openLinked=async ()=>{
      await page.waitForFunction(()=>typeof window.B?.render==='function' && document.querySelector('.ac'));
      await page.evaluate(({laterCard})=>{
        const card=B.boardData.get(laterCard);
        B.calendarView.selectDate(card.on);
        B.acts.acMode({dataset:{v:'day'}});
      },links);
      const ref=await page.evaluate(laterCard=>B.boardData.get(laterCard).ref,links.laterCard);
      await page.locator('.ac-item[data-id="'+ref+'"][data-on="'+afterSplit.laterDay+'"] .ac-open').first().click();
    };
    await openLinked();
    assert.equal(await field('title').inputValue(),'Новая часть серии');
    assert.equal(await field('startAt').inputValue(),afterSplit.laterDay+'T15:00');
    await field('scope').selectOption('one');
    await field('title').fill('Отделено из новой серии');
    await save();
    await page.reload();
    await openLinked();
    assert.equal(await field('title').inputValue(),'Отделено из новой серии');
    assert.equal(await field('startAt').inputValue(),afterSplit.laterDay+'T15:00');
    const again=await page.evaluate(({laterCard})=>{
      const card=B.boardData.get(laterCard);
      return {id:card.id,lane:card.lane,ref:card.ref,count:B.boardData.all(card.on).filter(c=>c.id===laterCard).length};
    },links);
    assert.notEqual(again.ref,afterSplit.later.ref);
    assert.deepEqual({...again,ref:''},{id:links.laterCard,lane:'active',ref:'',count:1});
    await cancel();
    await page.evaluate(()=>{location.hash='#/calendar/day';});
    await page.locator('.ac').waitFor();

    await page.setViewportSize({width:390,height:750});
    await page.evaluate(date => B.acts.acDay({dataset:{d:date}}),day);
    await open('legacy');
    await form.locator('summary').first().click();
    await form.locator('[type=submit]').scrollIntoViewIfNeeded();
    await save();
    assert.deepEqual(errors,[]);
    console.log('PASS calendar editor, cancellation, both storage formats, conversion, history, remote edits, undated records, recurrence and narrow layout');
  } finally {
    await browser.close();
  }
}
run().catch(error => {console.error(error);process.exitCode=1;});
