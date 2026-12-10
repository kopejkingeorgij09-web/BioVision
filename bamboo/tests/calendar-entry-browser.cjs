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
      const at=Date.now()-90*60000;
      let parent='';
      for(const [index,card] of [singleCard,laterCard].entries()){
        B.boardData.move(B.boardData.get(card),'active');
        const id='linked-session-'+index,start=at+index*30*60000,total=25*60000;
        B.put('focusop_'+id,{id,parent,at:start,timer:{id,card,title:series.title,mode:'timer',phase:'work',total,running:true,until:start+total}});
        parent=id;
      }
      const live='linked-paused',total=20*60000;
      B.put('focusop_'+live,{id:live,parent,at:Date.now(),timer:{id:live,card:laterCard,title:series.title,mode:'timer',phase:'work',total,left:total,running:false}});
      return {one,future,shifted,singleCard,laterCard,journal:JSON.stringify(B.list('focusop_'))};
    });
    const openOccurrence=async on=>{
      await page.evaluate(date=>{B.calendarView.selectDate(date);B.acts.acMode({dataset:{v:'day'}});},on);
      await page.locator('.ac-item[data-id="linked-series"][data-on="'+on+'"] .ac-open').first().click();
    };
    await openOccurrence(links.one);
    await field('title').fill('Отдельное дело');
    await field('startAt').fill(links.future+'T12:00');
    await field('endAt').fill(links.future+'T12:45');
    await save();
    await openOccurrence(links.future);
    await field('scope').selectOption('future');
    await field('title').fill('Новая часть серии');
    await field('startAt').fill(links.shifted+'T15:00');
    await field('endAt').fill(links.shifted+'T15:45');
    await save();
    await page.reload();
    await page.waitForFunction(()=>window.B?.focusHistory && document.querySelector('.ac'));
    const afterSplit=await page.evaluate(({singleCard,laterCard,future,shifted})=>{
      const project=(id,on)=>{
        const card=B.boardData.get(id);
        return {key:card?.id,title:card?.title,on:card?.on,lane:card?.lane,ref:card?.ref,
          scheduled:B.boardData.all(on).filter(c=>c.id===id).length};
      };
      return {one:project(singleCard,future),later:project(laterCard,B.add(shifted,1)),journal:JSON.stringify(B.list('focusop_')),
        laterDay:B.add(shifted,1),sessions:B.focusHistory.sessions().map(s=>[s.card,s.title,s.minutes])};
    },links);
    for(const [card,key,title,on] of [[afterSplit.one,links.singleCard,'Отдельное дело',links.future],[afterSplit.later,links.laterCard,'Новая часть серии',afterSplit.laterDay]]){
      assert.equal(card.key,key);assert.equal(card.title,title);assert.equal(card.on,on);
      assert.equal(card.lane,'active');assert.equal(card.scheduled,1);
      assert(card.ref && card.ref!=='linked-series');
    }
    assert.notEqual(afterSplit.one.ref,afterSplit.later.ref);
    assert.equal(afterSplit.journal,links.journal);
    assert.deepEqual(afterSplit.sessions,[[links.singleCard,'Исходное название',25],[links.laterCard,'Исходное название',25]]);
    const openLinked=async ()=>{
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
    const again=await page.evaluate(({laterCard,journal})=>{
      const card=B.boardData.get(laterCard);
      return {id:card.id,lane:card.lane,ref:card.ref,count:B.boardData.all(card.on).filter(c=>c.id===laterCard).length,
        untouched:JSON.stringify(B.list('focusop_'))===journal};
    },links);
    assert.notEqual(again.ref,afterSplit.later.ref);
    assert.deepEqual({...again,ref:''},{id:links.laterCard,lane:'active',ref:'',count:1,untouched:true});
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
