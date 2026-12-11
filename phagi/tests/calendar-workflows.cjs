// Run against the local Phagi server. All cloud calls use isolated browser fixtures.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const { chromium, webkit } = require('playwright');

const site = process.argv[2] || 'http://127.0.0.1:18748/phagi/';
const day = '2026-12-14';
const moved = '2026-12-16';
const movedAgain = '2026-12-17';
const weeklyDay = '2026-12-15';
const weeklyMoved = '2026-12-18';
const weeklyMovedAgain = '2026-12-17';
const mobileMove = '2026-12-19';
const weeklyNext = '2026-12-22';
const owner = 'qa-owner';
const student = 'qa-student';
const one = 'qa-lesson';
const weekly = 'qa-series';
const homework = 'qa-homework';
const personal = 'qa-personal';
const timedTest = 'qa-timed-test';
const file = 'calendar-qa-file';
const stampBase = Date.parse('2026-12-15T12:00:00Z');
const teacherCode = 'QA-TEACHER';
const studentCode = 'QA-STUDENT';
const eventPath = id => `events/${id}`;
const trackPath = (uid, id) => `track/${uid}/items/${id}`;
const col = path => path.slice(0, path.lastIndexOf('/'));

function fixture() {
  const meeting = { title:'Проверка календаря', subject:'bio', date:day, start:'17:20', end:'18:40', repeat:'none',
    note:'Заметка о занятии', link:'https://example.test/lesson', to:[student,owner], skip:[],
    ofiles:{[day]:[{id:file,name:'Материалы.pdf',type:'application/pdf'}]} };
  const recurring = { ...meeting, title:'Повторяющийся урок', date:weeklyDay, repeat:'weekly', until:weeklyNext,
    to:[student], ofiles:{[weeklyDay]:[{id:file,name:'Материалы первого урока.pdf',type:'application/pdf'}]} };
  const tracker = { kind:'lesson', title:meeting.title, date:day, time:'17:20–18:40', stage:0, block:'cell',
    calendarEventId:one, calendarOccurrence:day, points:['Тема занятия'] };
  const docs = new Map();
  const writes = [];
  let revision = 0;
  let rejectMove = false;
  const stamp = () => new Date(stampBase+revision).toISOString();
  function put(p,d) {
    revision++;
    const entry = {p,d:structuredClone(d),t:stamp()};
    docs.set(p,entry);
    return entry;
  }
  put(`people/${student}`,{label:'Ученица QA',joinedAt:day});
  put(`people/${owner}`,{label:'Георгий QA',joinedAt:moved});
  put(eventPath(one),meeting);
  put(eventPath(weekly),recurring);
  put(trackPath(student,one),tracker);
  put(trackPath(owner,one),{...tracker,stage:3});
  put(`data/users/${student}/${personal}`,{kind:'event',title:'Личное событие QA',date:moved,start:'11:05'});
  put(`tasks/${homework}`,{kind:'task',title:'Задание к перенесённому уроку (до пятницы 19:00)',subject:'bio',to:[student],
    due:weeklyMoved,createdAt:day,lesson:{eventId:weekly,date:weeklyDay},studySlot:{from:'21:25',to:'22:15'}});
  put(`tasks/${timedTest}`,{kind:'test',title:'Тест с таймером QA',subject:'bio',to:[student],time:27,
    due:weeklyNext,createdAt:day,studySlot:{from:'13:10',to:'13:37'},q:[{t:'text',text:'Ответьте словом.',acc:['да']}]});
  put(`rsvp/${student}/items/${weekly}`,{occ:{[weeklyDay]:{st:'yes',note:'Смогу присутствовать'}}});

  function canRead(p,uid) {
    if (uid===owner) return true;
    if (p.startsWith('events/')||p.startsWith('tasks/')) return docs.get(p)?.d.to?.includes(uid);
    return !p.startsWith('track/')||p.startsWith(`track/${uid}/`);
  }
  async function route(call) {
    const fn = call.request().url().split('/').pop();
    const args = call.request().postDataJSON() || {};
    const {p_code:code,p_path:path,p_col,p_cols,p_docs,p_since} = args;
    const uid = code===teacherCode ? owner : code===studentCode ? student : null;
    const teacher = uid===owner;
    const headers = {'access-control-allow-origin':'*'};
    const respond = (json,status=200) => call.fulfill({status,headers,json});
    if (!uid) return respond(null);
    if (fn==='ph_login') return respond({id:uid,isOwner:teacher,name:teacher?'Георгий QA':'Ученица QA'});
    if (fn==='ph_list') return respond([...docs.values()].filter(x=>col(x.p)===p_col&&canRead(x.p,uid))
      .map(x=>({id:x.p.split('/').at(-1),data:x.d,t:x.t})));
    if (fn==='ph_get') return respond(canRead(path,uid)?docs.get(path)?.d||null:null);
    if (fn==='ph_sync') return respond({now:stamp(),ch:[...docs.values()].filter(x=>x.t>p_since&&canRead(x.p,uid)
      &&(p_cols.includes(col(x.p))||p_docs.includes(x.p)))});
    if (fn==='ph_update' && teacher && path.startsWith('track/')) {
      const current = {...docs.get(path).d};
      for (const [k,v] of Object.entries(args.p_data)) {
        if (v?.__delete__) delete current[k];
        else current[k]=v;
      }
      return respond(put(path,current).t);
    }
    if (fn==='ph_move_calendar_deadline') {
      writes.push({fn,args});
      if (!teacher) return respond({code:'42501',message:'Forbidden'},403);
      const {p_task,p_from,p_to} = args;
      const task = docs.get(p_task)?.d;
      if (rejectMove) { rejectMove=false; return respond({code:'22023',message:'Проверка сбоя переноса'},400); }
      if (task?.due!==p_from) return respond({code:'22023',message:'Дата уже изменилась'},400);
      return respond({ch:[put(p_task,{...task,due:p_to})]});
    }
    if (fn==='ph_move_calendar_event' || fn==='ph_set_lesson_completed') {
      writes.push({fn,args});
      if (!teacher) return respond({code:'42501',message:'Forbidden'},403);
      const {p_event:id,p_occurrence:occurrence,p_from:from,p_to:to,p_uid,p_done} = args;
      const p = eventPath(id);
      const entry = docs.get(p)?.d;
      if (fn==='ph_move_calendar_event') {
        if (rejectMove) { rejectMove=false; return respond({code:'22023',message:'Проверка сбоя переноса'},400); }
        const previous = entry.repeat==='weekly' ? entry.moves?.[occurrence]||occurrence : entry.date;
        if (from!==previous) return respond({code:'22023',message:'Дата уже изменилась'},400);
        const updated = entry.repeat==='weekly' ? {...entry,moves:{...entry.moves,[occurrence]:to}}
          : {...entry,occurrenceDate:occurrence,date:to};
        const ch = [put(p,updated)];
        for (const [k,{d}] of docs) {
          if (k.startsWith('track/')&&d.calendarEventId===id&&d.calendarOccurrence===occurrence) ch.push(put(k,{...d,date:to}));
        }
        return respond({ch});
      }
      const tracked = [...docs.values()].find(x=>col(x.p)===`track/${p_uid}/items`
        &&x.d.calendarEventId===id&&x.d.calendarOccurrence===occurrence);
      const generatedId = 'cal-'+createHash('md5').update(`${id}:${occurrence}`).digest('hex');
      const k = tracked?.p||trackPath(p_uid,generatedId);
      const d = tracked?.d||{kind:'lesson',title:entry.title,date:entry.moves?.[occurrence]||occurrence,
        stage:0,block:'cell',calendarEventId:id,calendarOccurrence:occurrence};
      if (!tracked&&!p_done) return respond({ch:[]});
      const updated = {...d,stage:p_done?Math.max(1,d.stage):d.stage===1?0:d.stage};
      if (!p_done&&d.stage>1) updated.lessonCompleted=false;
      else delete updated.lessonCompleted;
      return respond({ch:[put(k,updated)]});
    }
    return respond(null);
  }
  return {route,writes,docs,put,rejectNextMove(){rejectMove=true}};
}

async function openSession(browser, data, {teacher, width, dark}) {
  const ctx = await browser.newContext({viewport:{width,height:920},timezoneId:'Europe/Moscow',
    colorScheme:dark?'dark':'light',hasTouch:width<500,serviceWorkers:'block'});
  await ctx.route('**/rest/v1/rpc/*',data.route);
  await ctx.addInitScript(({code,role})=>{
    localStorage.setItem('ph_code',code);
    localStorage.setItem('ph_role',role);
    localStorage.setItem('calView','month');
  },{code:teacher?teacherCode:studentCode,role:teacher?'teacher':'student'});
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date(stampBase));
  await page.goto(site,{waitUntil:'domcontentloaded'});
  const ready = () => page.waitForFunction(({teacher,one})=>typeof S!=='undefined' && T()===teacher && (teacher||S.joined)
    && S.events.some(e=>e.id===one),{teacher,one});
  const go = async view => {
    const item = page.locator(`#nav [data-v="${view}"]`);
    await item.waitFor({state:'attached'});
    if (!(await item.isVisible())) await page.locator('#more-toggle').click();
    await item.click();
  };
  const event = (id,date) => page.locator(`.calendar-entry[data-act="occ"][data-id="${id}"][data-d="${date}"]`);
  const cell = date => page.locator(`.calendar-day[data-calendar-date="${date}"] .calendar-number`);
  const close = () => page.locator('#dlg [data-dact="close"]').click();
  const toggle = uid => page.locator(`#dlg input[data-dact="lessondone"][data-uid="${uid}"]`);
  const tracker = id => page.locator(`.route-entry[data-id="${id}"]`);
  await ready();
  return {ctx,page,ready,go,event,cell,close,toggle,tracker};
}

async function mouseDrag(page, source, target, {cancel=false,button='right',afterPress,beforeRelease}={}) {
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  assert.ok(from&&to,'source and destination are visible');
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
  await page.mouse.down({button});
  if (afterPress) await afterPress(from,to);
  await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:10});
  if (beforeRelease) await beforeRelease();
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up({button});
}

async function checkStage(session, title, regex, date) {
  const row = session.tracker(one).filter({hasText:title});
  await row.filter({has:session.page.locator('.route-state').filter({hasText:regex})})
    .filter({has:session.page.locator(`time[datetime="${date}"]`)}).waitFor();
}

async function assertDayOnly(target) {
  await target.waitFor();
  const labels = await target.evaluate(el=>[el.innerText,el.title,el.getAttribute('aria-label')].filter(Boolean).join('\n'));
  assert.doesNotMatch(labels,/\b\d{1,2}:\d{2}\b/);
}

async function assertDateForm(page,date) {
  const dateInput=page.locator('#dlg input[type="date"][name="date"]');
  await dateInput.waitFor();
  assert.equal(await dateInput.inputValue(),date);
  assert.equal(await page.locator('#dlg input[type="time"], #dlg input[name="time"]').count(),0);
}

async function check(browser) {
  const server = fixture();
  const admin = await openSession(browser,server,{teacher:true,width:1180,dark:true});
  const learner = await openSession(browser,server,{teacher:false,width:390,dark:false});
  try {
    await admin.go('cal');
    await learner.go('cal');
    const old = admin.event(one,day);
    await old.waitFor();
    await assertDayOnly(old);
    await assertDayOnly(learner.event(one,day));
    const deadline = admin.page.locator(`.calendar-entry[data-id="${homework}"]`);
    await assertDayOnly(deadline);
    assert.match(await deadline.innerText(),/\(до пятницы\)/);
    assert.match(await deadline.innerText(),/ДЗ/);

    await admin.page.locator('.study-head [data-act="pwnew"]').click();
    await assertDateForm(admin.page,weeklyDay);
    await admin.page.locator('#dlg [data-dact="prepare"]').click();
    await assertDateForm(admin.page,weeklyDay);
    await admin.page.locator('#dlg [data-dact="cancel"]').click();

    await learner.event(personal,moved).click();
    await assertDayOnly(learner.page.locator('#dlg'));
    assert.match(await learner.page.locator('#dlg').innerText(),/16 декабря.*Личное событие/);
    await learner.page.locator('#dlg [data-dact="edit"]').click();
    await assertDateForm(learner.page,moved);
    await learner.page.locator('#dlg [data-dact="cancel"]').click();

    assert.equal(await old.and(admin.page.locator('.lesson-done')).count(),0,'one completed recipient leaves the shared entry open');
    await mouseDrag(admin.page,old,admin.cell(day));
    await mouseDrag(admin.page,old,admin.page.locator('.planner-toolbar h2'));
    await mouseDrag(admin.page,old,admin.cell(moved),{cancel:true});
    await mouseDrag(learner.page,learner.event(one,day),learner.cell(moved));
    await mouseDrag(learner.page,learner.event(one,day),learner.cell(moved),{button:'left'});
    assert.equal(server.writes.length,0,'only a valid teacher drag can move an event');

    server.rejectNextMove();
    const failed = admin.page.waitForResponse(r=>r.url().endsWith('/ph_move_calendar_event')&&!r.ok());
    await mouseDrag(admin.page,old,admin.cell(moved));
    await failed;
    await old.waitFor();
    await mouseDrag(admin.page,old,admin.cell(moved));
    const movedLesson = admin.event(one,moved);
    await movedLesson.waitFor();
    assert.equal(await movedLesson.getAttribute('data-occ'),day);
    assert.equal(await old.count(),0);
    assert.deepEqual(server.writes.at(-1),{fn:'ph_move_calendar_event',args:{p_code:teacherCode,p_event:one,p_occurrence:day,p_from:day,p_to:moved}});

    await mouseDrag(admin.page,admin.event(weekly,weeklyDay),admin.cell(weeklyMoved));
    await admin.event(weekly,weeklyMoved).waitFor();
    assert.equal(await admin.event(weekly,weeklyMoved).getAttribute('data-occ'),weeklyDay);
    assert.equal(await admin.event(weekly,weeklyDay).count(),0);
    await admin.event(weekly,weeklyNext).waitFor();
    await admin.event(weekly,weeklyMoved).click();
    assert.match(await admin.page.locator('#dlg').innerText(),/Задание к перенесённому уроку \(до пятницы\)/);
    assert.doesNotMatch(await admin.page.locator('#dlg').innerText(),/19:00/);
    assert.match(server.docs.get(`tasks/${homework}`).d.title,/\(до пятницы 19:00\)$/);
    assert.match(await admin.page.locator('#dlg').innerText(),/Материалы первого урока\.pdf/);
    assert.match(await admin.page.locator('#dlg').innerText(),/Смогу присутствовать/);
    await admin.close();
    await admin.page.getByRole('button',{name:'Неделя',exact:true}).click();
    const weeklyEntry = admin.page.locator(`.planner-event[data-id="${weekly}"][data-d="${weeklyMoved}"]`);
    await assertDayOnly(weeklyEntry);
    await assertDayOnly(admin.page.locator(`.planner-event[data-id="${homework}"]`));
    const emptyDay = admin.page.locator(`.planner-agenda[data-calendar-date="${weeklyMovedAgain}"] h2`);
    await mouseDrag(admin.page,weeklyEntry,emptyDay);
    await admin.page.locator(`.planner-event[data-id="${weekly}"][data-d="${weeklyMovedAgain}"]`).waitFor();
    await admin.page.getByRole('button',{name:'Месяц',exact:true}).click();
    await admin.event(weekly,weeklyMovedAgain).waitFor();

    await movedLesson.click();
    await assertDayOnly(admin.page.locator('#dlg'));
    assert.match(await admin.page.locator('#dlg').innerText(),/16 декабря/);
    assert.doesNotMatch(await admin.page.locator('#dlg').innerText(),/время не указано/i);
    assert.match(await admin.page.locator('#dlg').innerText(),/Заметка о занятии/);
    assert.equal(await admin.page.locator('#dlg a[href="https://example.test/lesson"]').count(),1);
    assert.match(await admin.page.locator('#dlg').innerText(),/Материалы\.pdf/);
    assert.equal(await admin.toggle(student).isChecked(),false);
    assert.equal(await admin.toggle(owner).isChecked(),true);
    await admin.toggle(student).check();
    await admin.page.waitForFunction(()=>document.querySelector('.calendar-entry.lesson-done[data-id="qa-lesson"]')!==null);
    assert.match(await movedLesson.locator('.calendar-entry-title').evaluate(el=>getComputedStyle(el).textDecorationLine),/line-through/);
    assert.deepEqual(server.writes.at(-1),{fn:'ph_set_lesson_completed',args:{p_code:teacherCode,p_event:one,p_occurrence:day,p_uid:student,p_done:true}});
    await admin.page.locator('#dlg [data-dact="edit"]').click();
    await assertDateForm(admin.page,moved);
    await admin.page.locator('#dlg [data-dact="cancel"]').click();
    await learner.event(one,moved).and(learner.page.locator('.lesson-done')).waitFor({timeout:15000});
    await learner.event(one,moved).click();
    assert.equal(await learner.toggle(student).count(),0);
    assert.match(await learner.page.locator('#dlg').innerText(),/Заметка о занятии/);
    await learner.close();

    await learner.page.locator(`.calendar-entry[data-id="${timedTest}"]`).click();
    const lessonDetails=learner.page.locator('#main .sheet').filter({has:learner.page.getByRole('heading',{name:'Тест с таймером QA',exact:true})});
    await assertDayOnly(lessonDetails);
    assert.match(await lessonDetails.innerText(),/22 дек\S*/);
    await learner.page.getByRole('heading',{name:'Тест на время: 27 минут',exact:true}).waitFor();

    await admin.go('track');
    await admin.page.locator('#study-tkuid').selectOption(student);
    await checkStage(admin,'Проверка календаря',/Занятие прошло/,moved);
    await admin.page.locator('#study-tkuid').selectOption(owner);
    await checkStage(admin,'Проверка календаря',/Карточки выучены/,moved);
    await learner.go('track');
    await checkStage(learner,'Проверка календаря',/Занятие прошло/,moved);
    await assertDayOnly(learner.tracker(one));
    await learner.tracker(one).click();
    await assertDayOnly(learner.page.locator('#dlg'));
    assert.match(await learner.page.locator('#dlg').innerText(),/16 декабря/);
    await learner.close();

    await admin.go('cal');
    await movedLesson.click();
    await admin.toggle(owner).uncheck();
    await admin.page.waitForFunction(()=>!document.querySelector('.calendar-entry.lesson-done[data-id="qa-lesson"]'));
    assert.equal(server.docs.get(trackPath(owner,one)).d.stage,3,'clearing lesson completion preserves later work');
    await admin.toggle(student).uncheck();
    await admin.close();
    await learner.go('cal');
    await learner.page.waitForFunction(()=>!document.querySelector('.calendar-entry.lesson-done[data-id="qa-lesson"]'),null,{timeout:15000});
    await admin.page.reload({waitUntil:'domcontentloaded'});
    await admin.ready();
    await admin.go('cal');
    await movedLesson.click();
    assert.equal(await admin.toggle(owner).isChecked(),false);
    assert.equal(await admin.toggle(student).isChecked(),false);
    assert.match(await admin.page.locator('#dlg').innerText(),/Материалы\.pdf/);
    await admin.close();
    await admin.go('track');
    await admin.page.locator('#study-tkuid').selectOption(owner);
    await checkStage(admin,'Проверка календаря',/Карточки выучены.*занятие не отмечено/,moved);
    await admin.page.locator('#study-tkuid').selectOption(student);
    await checkStage(admin,'Проверка календаря',/Не начато/,moved);
    await admin.tracker(one).click();
    await admin.page.locator('#dlg [data-dact="st"][data-v="1"]').click();
    await admin.page.locator('#dlg [data-dact="save"]').click();
    await learner.event(one,moved).and(learner.page.locator('.lesson-done')).waitFor({timeout:15000});

    await checkStage(admin,'Проверка календаря',/Занятие прошло/,moved);
    await admin.tracker(one).click();
    const stalePath = trackPath(student,one);
    await assertDateForm(admin.page,moved);
    assert.equal(await admin.page.locator('#dlg input[name="date"]').getAttribute('readonly'),'');
    const currentEvent=server.docs.get(eventPath(one)).d;
    server.put(eventPath(one),{...currentEvent,date:movedAgain});
    server.put(stalePath,{...server.docs.get(stalePath).d,date:movedAgain,stage:2});
    await admin.page.locator('#dlg textarea[name="note"]').fill('Уточнение из открытой карточки');
    await admin.page.locator('#dlg [data-dact="save"]').click();
    await admin.page.locator('#dlg').waitFor({state:'hidden'});
    assert.equal(server.docs.get(stalePath).d.date,movedAgain);
    assert.equal(server.docs.get(stalePath).d.stage,2);
    assert.equal(server.docs.get(stalePath).d.note,'Уточнение из открытой карточки');
    assert.equal(server.docs.get(stalePath).d.time,'17:20–18:40','editing a lesson preserves the stored legacy time');

    await admin.page.setViewportSize({width:390,height:920});
    await admin.go('cal');
    await admin.event(weekly,weeklyMovedAgain).click();
    await admin.page.locator('#dlg [data-dact="move"]').click();
    await admin.page.locator('#dlg input[name="day"]').fill(mobileMove);
    await admin.page.locator('#dlg [data-dact="save"]').click();
    await admin.toggle(student).waitFor();
    await admin.toggle(student).check();
    await admin.event(weekly,mobileMove).and(admin.page.locator('.lesson-done')).waitFor();
    await admin.close();
    assert.equal(await admin.event(weekly,weeklyNext).and(admin.page.locator('.lesson-done')).count(),0);
    await learner.event(weekly,mobileMove).and(learner.page.locator('.lesson-done')).waitFor({timeout:15000});
    await learner.go('track');
    const newTrack = learner.page.locator('.route-entry').filter({hasText:'Повторяющийся урок'});
    await newTrack.waitFor();
    assert.equal(await newTrack.locator('time').getAttribute('datetime'),mobileMove);
    assert.match(await newTrack.locator('.route-state').innerText(),/Занятие прошло/);
  } finally {
    await Promise.all([admin.ctx.close(),learner.ctx.close()]);
  }
}

async function checkSecondaryInputs(browser) {
  const server = fixture();
  const admin = await openSession(browser,server,{teacher:true,width:1180,dark:true});
  const learner = await openSession(browser,server,{teacher:false,width:390,dark:false});
  const {page} = admin;
  const moveBar = page.locator('.calendar-move-bar');
  const deadline = (session,date) => session.page.locator(`[data-calendar-date="${date}"] .calendar-entry[data-id="${homework}"]`);
  const makeEvent = (name,point,button=2) => page.evaluate(({name,x,y,button})=>{
    const source = document.elementFromPoint(x,y);
    if (!source) throw Error('Pointer test coordinates outside the calendar');
    const EventType = name==='contextmenu' ? MouseEvent : PointerEvent;
    source.dispatchEvent(new EventType(name,{bubbles:true,cancelable:true,pointerType:'mouse',
      pointerId:window.calendarTestPointer,button,buttons:0,clientX:x,clientY:y}));
  },{name,x:point.x+point.width/2,y:point.y+point.height/2,button});
  try {
    await admin.go('cal');
    await learner.go('cal');
    await page.evaluate(()=>document.addEventListener('pointerdown',event=>{
      window.calendarTestPointer=event.pointerId;
    },true));
    const original = admin.event(one,day);
    await original.waitFor();
    await original.click();
    await page.getByRole('heading',{name:'Проверка календаря'}).waitFor();
    await admin.close();
    assert.equal(server.writes.length,0,'ordinary primary click opens details');

    await page.keyboard.down('Control');
    try { await mouseDrag(page,original,admin.cell(moved),{button:'left'}); }
    finally { await page.keyboard.up('Control'); }
    const movedLesson = admin.event(one,moved);
    await movedLesson.waitFor();
    assert.equal(server.writes.length,1,'Control+press on a Mac-style secondary gesture moves the lesson once');

    await movedLesson.click({button:'right'});
    await moveBar.waitFor();
    assert.equal(server.writes.length,1,'a secondary click waits for a destination');
    await page.keyboard.press('Escape');
    await moveBar.waitFor({state:'hidden'});
    await movedLesson.click({button:'right'});
    await moveBar.waitFor();
    await admin.cell(movedAgain).click();
    const pickedLesson = admin.event(one,movedAgain);
    await pickedLesson.waitFor();
    await moveBar.waitFor({state:'hidden'});
    assert.equal(server.writes.length,2,'a normal click can complete a secondary-click date selection');
    assert.equal(await page.locator('#dlg').evaluate(d=>d.open),false,'a selected date does not open the new-event dialog');

    const tapSource = await pickedLesson.boundingBox();
    assert.ok(tapSource);
    await makeEvent('contextmenu',tapSource);
    await moveBar.waitFor();
    await admin.cell(mobileMove).click();
    const tapMovedLesson = admin.event(one,mobileMove);
    await tapMovedLesson.waitFor();
    assert.equal(server.writes.length,3,'a standalone OS context-menu gesture can select a date');

    await mouseDrag(page,tapMovedLesson,admin.cell(moved),{
      afterPress:async (_,to)=>{
        await makeEvent('pointermove',to,-1);
        await page.evaluate(async()=>{render();await new Promise(requestAnimationFrame)});
      },
      beforeRelease:()=>page.locator(`[data-calendar-date="${moved}"].calendar-drop-target`).waitFor()
    });
    await movedLesson.waitFor();
    assert.equal(server.writes.length,4,'an anomalous buttons=0 event and a redraw do not abandon the held drag');

    await movedLesson.scrollIntoViewIfNeeded();
    const press = await movedLesson.boundingBox();
    assert.ok(press);
    await page.mouse.move(press.x+press.width/2,press.y+press.height/2);
    await page.mouse.down({button:'right'});
    await makeEvent('pointercancel',press);
    await page.mouse.up({button:'right'});
    await moveBar.waitFor();
    assert.equal(server.writes.length,4,'an interrupted gesture needs a confirmed date');
    await admin.cell(day).click();
    await original.waitFor();
    assert.equal(server.writes.length,5,'an interrupted gesture can continue through date selection');

    const oldDeadline = deadline(admin,weeklyMoved);
    await oldDeadline.waitFor();
    assert.notEqual(await oldDeadline.getAttribute('data-calendar-move'),null);
    await mouseDrag(learner.page,deadline(learner,weeklyMoved),learner.cell(mobileMove));
    assert.equal(server.writes.length,5,'student cannot move a homework deadline');
    server.rejectNextMove();
    const failed = page.waitForResponse(r=>r.url().endsWith('/ph_move_calendar_deadline')&&!r.ok());
    await mouseDrag(page,oldDeadline,admin.cell(mobileMove));
    await failed;
    await oldDeadline.waitFor();
    await mouseDrag(page,oldDeadline,admin.cell(mobileMove));
    await deadline(admin,mobileMove).waitFor();
    await deadline(learner,mobileMove).waitFor({timeout:15000});
    assert.deepEqual(server.writes.at(-1),{fn:'ph_move_calendar_deadline',args:{p_code:teacherCode,p_task:`tasks/${homework}`,p_from:weeklyMoved,p_to:mobileMove}});
    assert.deepEqual(server.docs.get(`tasks/${homework}`).d.lesson,{eventId:weekly,date:weeklyDay},'moving a deadline preserves the lesson link');
    await deadline(admin,mobileMove).click();
    const taskDetails=page.locator('#main .sheet').filter({has:page.getByRole('heading',{name:'Задание к перенесённому уроку (до пятницы)',exact:true})});
    await assertDayOnly(taskDetails);
    assert.match(await taskDetails.innerText(),/19 дек\S*/);
  } finally {
    await Promise.all([admin.ctx.close(),learner.ctx.close()]);
  }
}

async function checkPrimaryDrag(browser) {
  const server = fixture();
  const november = '2026-11-30';
  const december = '2026-12-01';
  const taskDestination = '2026-12-03';
  const finalDestination = '2026-12-04';
  const eventId = 'qa-november-lesson';
  const taskId = 'qa-november-homework';
  const lesson = {eventId,date:november};
  server.put(eventPath(eventId),{title:'Урок из ноября',date:november,subject:'bio',to:[student],
    repeat:'none',skip:[],note:'Карточка открывается обычным нажатием'});
  server.put(`tasks/${taskId}`,{kind:'task',title:'ДЗ из ноября',subject:'bio',to:[student],
    due:november,createdAt:november,lesson});
  const admin = await openSession(browser,server,{teacher:true,width:1180,dark:true});
  const {page} = admin;
  const dateCell = day => page.locator(`.calendar-day[data-calendar-date="${day}"]`);
  const deadline = date => dateCell(date).locator(`.calendar-entry[data-id="${taskId}"]`);
  const preview = page.locator('.calendar-drag-preview');
  const dialog = page.locator('#dlg');
  const moveBar = page.locator('.calendar-move-bar');
  try {
    await admin.go('cal');
    const source = admin.event(eventId,november);
    await source.waitFor();
    assert.ok(await dateCell(november).evaluate(cell=>cell.classList.contains('outside')));
    assert.equal(await dateCell(december).locator('.calendar-entry').count(),0,'destination starts empty');

    await preview.waitFor({state:'hidden'});
    await source.click();
    await page.getByRole('heading',{name:'Урок из ноября'}).waitFor();
    await admin.close();
    assert.equal(await moveBar.isVisible(),false,'an ordinary primary click does not arm date selection');
    assert.equal(server.writes.length,0,'an ordinary primary click does not move an event');

    await mouseDrag(page,source,admin.cell(november),{button:'left'});
    await mouseDrag(page,source,page.locator('.planner-toolbar h2'),{button:'left'});
    await mouseDrag(page,source,dateCell(december),{button:'left',cancel:true});
    await source.waitFor();
    await preview.waitFor({state:'hidden'});
    assert.equal(server.writes.length,0,'same day, outside release, and Escape do not cause writes');
    assert.equal(await dialog.evaluate(d=>d.open),false,'a cancelled drag does not open a dialog');
    assert.equal(await moveBar.isVisible(),false,'a cancelled primary drag does not leave date selection armed');

    await mouseDrag(page,source,dateCell(december),{button:'left',beforeRelease:async()=>{
      await preview.waitFor();
      assert.match(await preview.innerText(),/Урок из ноября/);
      await dateCell(december).and(page.locator('.calendar-drop-target')).waitFor();
      assert.equal(server.writes.length,0,'a preview does not save before release');
    }});
    await admin.event(eventId,december).waitFor();
    await preview.waitFor({state:'hidden'});
    assert.deepEqual(server.writes.at(-1),{fn:'ph_move_calendar_event',args:{p_code:teacherCode,
      p_event:eventId,p_occurrence:november,p_from:november,p_to:december}});
    assert.equal(await dialog.evaluate(d=>d.open),false,'the click generated by a completed drag is consumed');

    await mouseDrag(page,deadline(november),dateCell(taskDestination),{button:'left'});
    await deadline(taskDestination).waitFor();
    assert.deepEqual(server.writes.at(-1),{fn:'ph_move_calendar_deadline',args:{p_code:teacherCode,
      p_task:`tasks/${taskId}`,p_from:november,p_to:taskDestination}});
    assert.deepEqual(server.docs.get(`tasks/${taskId}`).d.lesson,lesson);

    const from = await admin.event(eventId,december).boundingBox();
    const to = await dateCell(finalDestination).boundingBox();
    assert.ok(from&&to);
    await page.evaluate(({from,to})=>{
      const send = (type,box,buttons) => {
        const clientX=box.x+box.width/2,clientY=box.y+box.height/2;
        const element=document.elementFromPoint(clientX,clientY);
        if(!element)throw Error('Pointer test coordinates outside the calendar');
        element.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'mouse',
          pointerId:71,isPrimary:true,button:0,buttons,clientX,clientY}));
      };
      send('pointerdown',from,1);
      send('pointerup',to,0);
    },{from,to});
    await admin.event(eventId,finalDestination).waitFor();
    assert.equal(server.writes.length,3,'pointerup displacement commits once when no pointermove was delivered');
    assert.deepEqual(server.writes.at(-1),{fn:'ph_move_calendar_event',args:{p_code:teacherCode,
      p_event:eventId,p_occurrence:november,p_from:december,p_to:finalDestination}});

    await page.getByRole('button',{name:'Перенести',exact:true}).click();
    await admin.event(eventId,finalDestination).click();
    assert.match(await moveBar.innerText(),/Урок из ноября/);
    await admin.event(one,day).click();
    await admin.event(eventId,day).waitFor();
    await moveBar.waitFor({state:'hidden'});
    assert.equal(await dialog.evaluate(d=>d.open),false,'clicking an occupied destination selects the date without opening the existing event');
    assert.equal(server.writes.length,4,'explicit picking moves the chosen item exactly once');
  } finally { await admin.ctx.close(); }
}

(async()=>{
  const browser = process.env.PHAGI_WEBKIT ? await webkit.launch() : await chromium.launch(process.env.PHAGI_CHROME?{executablePath:process.env.PHAGI_CHROME}:{});
  try {
    await checkPrimaryDrag(browser);
    await check(browser);
    await checkSecondaryInputs(browser);
    console.log('PASS Phagi day-only calendar, inputs, deadlines, timed tests, and trackers (1180 dark, 390 light)');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
