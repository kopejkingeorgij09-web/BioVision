// Run with Node and @electric-sql/pglite on NODE_PATH. All roles and rows are local fixtures.
const assert = require('node:assert/strict');
const { forestDatabase, teacher, pupil, peer } = require('./forest-database.cjs');

const q = (answer, pts) => ({t:'text',text:`Вопрос ${answer}`,acc:[answer],pts});
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Moscow' }).format(new Date());
const eventDay = '2026-11-18';
const nextWeek = '2026-11-25';
const movedWeek = '2026-11-27';
const subPath = (uid, id) => `subs/${uid}/items/${id}`;
const gradePath = (uid, id) => `grades/${uid}/items/${id}`;
const forestPath = id => `srs/${pupil.uid}/forest/${id}`;
let stamp = Date.now() - 60 * 60 * 1000;
const token = () => new Date(++stamp).toISOString();
const questions = pct => [q('да',pct),q('нет',100-pct)].filter(question => question.pts>0);
const multiple = (text, ans, pts) => ({t:'multi',text,ans,pts,opts:['Первый','Второй','Третий']});
const event = (id, day = eventDay, others = {}) => ({title:id,date:day,repeat:'none',to:[pupil.uid],...others});
const work = (id, eid, { day = eventDay, pct, ...others }={}) => ({
  kind:pct==null?'task':'test',title:id,to:[pupil.uid],...(eid?{lesson:{eventId:eid,date:day}}:{}),
  ...(pct==null?{max:100}:{q:questions(pct)}),...others,
});

async function main() {
  const db = await forestDatabase(async ({set}) => {
    await set(forestPath(`cards-${localDay}`),{rev:1,op:'old',cards:{'["deck","old"]':true}},pupil.code);
    await set(forestPath('hw-legacy'),{rev:1,op:'old'},pupil.code);
    await set('events/legacy',event('legacy'));
    await set('tasks/legacy',work('legacy','legacy',{pct:95}));
    await set(subPath(pupil.uid,'legacy'),{status:'submitted',answers:['да'],auto:99,total:105,updatedAt:token()},pupil.code);
    await set('events/legacy-multi',event('legacy-multi'));
    await set('tasks/legacy-multi',work('legacy-multi','legacy-multi',{pct:95,q:[multiple('Несколько вариантов',[0,2],100)]}));
    await set(subPath(pupil.uid,'legacy-multi'),{status:'submitted',answers:[[2,0]],auto:0,total:100,updatedAt:token()},pupil.code);
    await set('events/legacy-pending',event('legacy-pending'));
    await set('tasks/legacy-pending',work('legacy-pending','legacy-pending'));
    await set(subPath(pupil.uid,'legacy-pending'),{status:'submitted',text:'Ответ до обновления',updatedAt:token()},pupil.code);
  });
  const {set,get,rpc,forest} = db;
  const plant = async eid => (await forest()).plants.find(p => p.eventId===eid);
  const review = (id, s, score, feedback='', p_returned=null) => rpc('ph_review_answer', {
    p_code:teacher,p_task:id,p_uid:pupil.uid,p_submitted:s.updatedAt,p_returned,p_feedback:feedback,p_score:score,
  });
  const directReview = (id, score, feedback='', extra={}) => set(gradePath(pupil.uid,id),{score,feedback,returnedAt:token(),...extra});
  const submitRequest = (p_task,p_data,p_previous=null,p_code=pupil.code) => rpc('ph_submit_attempt',{p_code,p_task,p_data,p_previous});
  const send = async (id, data, previous=null, code=pupil.code) => (await submitRequest(id,{status:'submitted',updatedAt:token(),...data},previous,code)).data;
  const retake = (id, sub, p_code=pupil.code, p_uid=pupil.uid) => rpc('ph_retake_task',{p_code,p_task:id,p_uid,p_submitted:sub.updatedAt});
  const history = (id, p_code=teacher, p_uid=pupil.uid) => rpc('ph_forest_attempts',{p_code,p_task:id,p_uid});
  const card = (p_card,p_rating=3,p_code=pupil.code,p_deck='deck',p_day=localDay) => rpc('ph_forest_card',{p_code,p_deck,p_card,p_day,p_rating});
  const addEvent = (id, day, extra) => set(`events/${id}`,event(id,day,extra));
  const addWork = (id,eid,options) => set(`tasks/${id}`,work(id,eid,options));
  const legacyClaim = (p_path,p_data,p_rev=null,p_op=null) => rpc('ph_set_if',{p_code:pupil.code,p_path,p_data,p_rev,p_op});
  try {
    assert.deepEqual(await forest(),{legacyPoints:11,cardPoints:0,pendingPoints:0,points:11,plants:[]});
    assert.equal((await get(subPath(pupil.uid,'legacy'))).auto,95);
    assert.equal((await get(subPath(pupil.uid,'legacy-multi'))).auto,100);
    assert.deepEqual((await history('legacy-multi'))[0].submission.answers,[[2,0]]);
    assert.equal(await plant('legacy-multi'),undefined);
    await addWork('legacy','legacy',{pct:80});
    assert.equal((await history('legacy'))[0].submission.auto,95);
    assert.equal(await plant('legacy'),undefined);

    await set('decks/deck',{to:[pupil.uid],cards:['old','pending','same','legacy-new','later','burst','never','compare','compare2'].map(i=>({i}))});
    assert.equal((await card('old')).earned,false);
    assert.equal((await card('pending',1)).earned,false);
    assert.equal((await card('pending',4,peer.code)).earned,false);
    assert.equal((await card('invented')).earned,false);
    assert.equal((await card('pending',4,pupil.code,'deck','2080-01-01')).earned,false);
    assert.equal((await card('pending')).earned,true);
    assert.equal((await card('pending',4)).state.pendingPoints,1);
    assert.equal((await legacyClaim(forestPath('hw-new'),{rev:1,op:'retired'})).ok,true);
    assert.equal(await get(forestPath('hw-new')),null);

    for (const [percent,species] of [[59.99,null],[60,'birch'],[70,'pine'],[80,'spruce'],[90,'fir'],[100,'fir']]) {
      const id=`exact-${percent}`;
      await addEvent(id);
      await addWork(id,id,{pct:percent});
      const body={status:'submitted',answers:['ДА',''],updatedAt:token(),auto:1000,total:1,attemptId:'injected'};
      const saved=await submitRequest(id,body);
      assert.deepEqual(await submitRequest(id,body),saved);
      assert.equal(saved.data.auto,percent);
      assert.equal(saved.data.total,100);
      assert.notEqual(saved.data.attemptId,'injected');
      const tree=await plant(id);
      if(species) {
        assert.equal(tree.species,species);
        assert.equal(tree.awardPct,percent);
      } else {
        assert.equal(tree,undefined);
        await assert.rejects(submitRequest(id,{...body,updatedAt:token()},null),{code:'22023'});
        const reopened=await retake(id,saved.data);
        assert.equal(reopened.data,null);
        assert.deepEqual(await retake(id,saved.data),reopened);
        await assert.rejects(submitRequest(id,body),{code:'22023'});
        assert.equal((await history(id))[0].submission.auto,59.99);
        const second=await send(id,{answers:[]});
        assert.equal(second.auto,0);
        assert.equal((await history(id)).length,2);
      }
    }
    await addEvent('multi');
    await addWork('multi','multi',{pct:95,q:[multiple('Первый вопрос',[0,2],50),multiple('Второй вопрос',[1,2],50)]});
    const partialMulti=await send('multi',{answers:[[0],[2,1]]});
    assert.equal(partialMulti.auto,50);
    assert.equal(await plant('multi'),undefined);
    await retake('multi',partialMulti);
    const completeMulti=await send('multi',{answers:[[2,0],[1,2]]});
    assert.equal(completeMulti.auto,100);
    assert.equal((await plant('multi')).species,'fir');
    assert.equal((await plant('exact-60')).growthPoints,1);
    assert.equal((await forest()).pendingPoints,0);
    const waiting=await get(subPath(pupil.uid,'legacy-pending'));
    await review('legacy-pending',waiting,80,'Проверено после обновления');
    assert.equal((await plant('legacy-pending')).currentPct,80);
    assert.deepEqual((await forest(peer.code)).plants,[]);
    await assert.rejects(history('exact-60',peer.code),{code:'42501'});
    await assert.rejects(forest('bad-code'),{code:'42501'});
    await assert.rejects(set(subPath(peer.uid,'exact-60'),{status:'submitted',answers:['да']},pupil.code),{code:'42501'});
    await assert.rejects(rpc('ph_delete',{p_code:pupil.code,p_path:subPath(pupil.uid,'exact-60')}),{code:'22023'});

    await addEvent('mixed');
    await addWork('mixed-test','mixed',{pct:95});
    await addWork('mixed-written','mixed');
    await addWork('mixed-material','mixed',{kind:'material'});
    await addWork('mixed-draft','mixed',{status:'draft'});
    await addWork('mixed-optional','mixed',{required:false});
    const test=await send('mixed-test',{answers:['да']});
    const written=await send('mixed-written',{text:'Ответ',files:[]});
    assert.equal(await plant('mixed'),undefined);
    await set(gradePath(pupil.uid,'mixed-written'),{notes:{draft:'Заметка'}});
    await assert.rejects(review('mixed-written',written,null,'  '),{code:'22023'});
    assert.equal(await plant('mixed'),undefined);
    await review('mixed-written',written,59.99,'Уточни');
    const draft=await retake('mixed-written',written);
    assert.equal(draft.data.text,'Ответ');
    assert.equal(draft.data.status,'draft');
    const again=await send('mixed-written',{text:'Уточнение',files:[]},draft.data.updatedAt);
    assert.equal(await plant('mixed'),undefined);
    await assert.rejects(review('mixed-written',written,80,'Старый ответ'),{code:'22023'});
    const rawGradeRequest=token();
    await directReview('mixed-written',75,'Готово',{returnedAt:rawGradeRequest});
    await directReview('mixed-written',75,'Готово',{returnedAt:rawGradeRequest});
    assert.equal((await history('mixed-written'))[0].reviews.length,1);
    const mixed=await plant('mixed');
    assert.equal(mixed.currentPct,95);
    assert.equal(mixed.tasks.length,2);
    await addWork('mixed-add','mixed');
    assert.equal((await plant('mixed')).complete,false);
    assert.equal((await plant('mixed')).id,mixed.id);
    const extra=await send('mixed-add',{text:'Готово'});
    await review('mixed-add',extra,null,'Проверено');
    assert.equal((await plant('mixed')).complete,true);
    await addWork('mixed-test','mixed',{pct:93}); // question editing alone preserves the attempt and reward
    assert.equal((await plant('mixed')).currentPct,95);
    assert.equal((await history('mixed-test'))[0].questions[0].pts,95);
    await review('mixed-test',test,60,'Переоценка');
    const down=await plant('mixed');
    assert.equal(down.currentPct,60);
    assert.equal(down.awardPct,95);
    assert.equal(down.size,mixed.size);
    const downGrade=await get(gradePath(pupil.uid,'mixed-test'));
    await review('mixed-test',test,59,'Новые критерии',downGrade.returnedAt);
    await review('mixed-test',test,59,'Новые критерии',downGrade.returnedAt); // response lost
    assert.equal((await history('mixed-test'))[0].reviews.length,2);
    assert.equal((await plant('mixed')).tasks.find(t=>t.id==='mixed-test').status,'revision');
    assert.equal((await plant('mixed')).complete,false);
    assert.equal((await plant('mixed')).awardPct,95);
    const priorHistory=await history('mixed-test');
    await retake('mixed-test',test);
    assert.deepEqual(await history('mixed-test'),priorHistory);
    const fresh=await send('mixed-test',{answers:['да','нет']});
    const improved=await plant('mixed');
    assert.equal(fresh.auto,100);
    assert.equal(improved.awardPct,100);
    assert.deepEqual([improved.id,improved.x,improved.z],[mixed.id,mixed.x,mixed.z]);
    assert.ok(improved.size>mixed.size);

    await addEvent('neutral');
    await addWork('neutral','neutral',{max:null});
    const neutralAttempt=await send('neutral',{text:'Ответ'});
    await review('neutral',neutralAttempt,null,'Проверено без отметки');
    const sprout=await plant('neutral');
    assert.equal(sprout.species,'sprout');
    assert.equal(sprout.source,'ungraded');
    const comment=await get(gradePath(pupil.uid,'neutral'));
    await addWork('neutral','neutral',{max:10});
    await review('neutral',neutralAttempt,8,'Добавлена оценка',comment.returnedAt);
    assert.equal((await plant('neutral')).id,sprout.id);
    assert.equal((await plant('neutral')).species,'spruce');
    assert.equal((await plant('neutral')).currentPct,80);
    const scoreFirst=await get(gradePath(pupil.uid,'neutral'));
    await addWork('neutral','neutral',{max:20});
    await review('neutral',neutralAttempt,9,'Уточнена оценка',scoreFirst.returnedAt);
    assert.equal((await plant('neutral')).currentPct,90);
    assert.equal((await get(gradePath(pupil.uid,'neutral'))).max,10);

    const growth = [];
    for (const [pct, sharedCard] of [[74,'compare'],[79,'compare2']]) {
      const id=`grow-${pct}`;
      await addEvent(id);
      await addWork(id,id,{pct});
      await send(id,{answers:['да']});
      const before=await plant(id);
      await card(sharedCard);
      const after=await plant(id);
      assert.equal(after.growthPoints,1);
      growth.push([before.size,after.size-before.size]);
    }
    assert.ok(growth[1][0]>growth[0][0]&&growth[1][1]>growth[0][1]);
    assert.ok((await plant('grow-79')).growthAdded>0);

    await addEvent('timed');
    const testVersion=token();
    await addWork('timed','timed',{pct:75,time:1,updatedAt:testVersion});
    const startedAt=token();
    await set(subPath(pupil.uid,'timed'),{status:'draft',startedAt,updatedAt:startedAt,draft:{}},pupil.code);
    const active=(await history('timed',pupil.code))[0];
    assert.equal(active.draft,true);
    assert.equal(active.submission.testVersion,testVersion);
    assert.equal(active.questions[0].pts,75);
    await addWork('timed','timed',{pct:95,time:1,updatedAt:token()});
    const secondStart=token();
    await set(subPath(pupil.uid,'timed'),{status:'draft',startedAt:secondStart,updatedAt:secondStart,draft:{}},pupil.code);
    const sameStart=await get(subPath(pupil.uid,'timed'));
    assert.equal(sameStart.startedAt,startedAt);
    assert.equal(sameStart.testKey,active.id);
    const timed=await send('timed',{answers:['да'],startedAt:secondStart},sameStart.updatedAt);
    assert.equal(timed.auto,75);
    assert.equal(timed.startedAt,startedAt);
    assert.equal(timed.testVersion,testVersion);
    assert.equal((await plant('timed')).species,'pine');
    assert.equal((await history('timed')).filter(row=>row.draft).length,0);

    await addEvent('weekly',eventDay,{repeat:'weekly'});
    await addWork('weekly-1','weekly',{pct:65});
    await rpc('ph_publish_lesson',{p_code:teacher,p_bundle:{eventId:'weekly',day:nextWeek,batch:'fixture-forest-weekly',
      to:[pupil.uid],tasks:[{kind:'test',title:'Второй тест',q:questions(95)}]}});
    await send('weekly-1',{answers:['да']});
    await send('fixture-forest-weekly-test',{answers:['да']});
    let weekly=(await forest()).plants.filter(p=>p.eventId==='weekly');
    assert.deepEqual(weekly.map(p=>[p.occurrenceKey,p.species]),[[eventDay,'birch'],[nextWeek,'fir']]);
    const positions=weekly.map(p=>[p.id,p.x,p.z]);
    await rpc('ph_move_calendar_event',{p_code:teacher,p_event:'weekly',p_occurrence:nextWeek,p_from:nextWeek,p_to:movedWeek});
    weekly=(await forest()).plants.filter(p=>p.eventId==='weekly');
    assert.equal(weekly[1].day,movedWeek);
    assert.deepEqual(weekly.map(p=>[p.id,p.x,p.z]),positions);
    const beforeLegacy=(await forest()).legacyPoints;
    const dayDoc=await get(forestPath(`cards-${localDay}`));
    const legacy={rev:2,op:'old-retry',cards:{...dayDoc.cards,'["deck","legacy-new"]':true}};
    assert.equal((await legacyClaim(forestPath(`cards-${localDay}`),legacy,dayDoc.rev,dayDoc.op)).ok,true);
    assert.equal((await card('legacy-new')).earned,false);
    assert.equal((await forest()).legacyPoints,beforeLegacy);
    const [claimed, replay]=await Promise.all([card('same',3), card('same',4)]);
    assert.equal(Number(claimed.earned)+Number(replay.earned),1);

    await addWork('standalone',null,{pct:95});
    const total=(await forest()).plants.length;
    await send('standalone',{answers:['да']});
    assert.equal((await forest()).plants.length,total);
    await assert.rejects(set(subPath(pupil.uid,'standalone'),{status:'draft',updatedAt:token()},pupil.code),{code:'22023'});
    console.log('PASS forest SQL (legacy, fixed snapshots, role isolation, exact thresholds, empty and multiple-answer attempts, both review forms, history and retries, reopen/retake, weighted bundles, growth, card deduplication, weekly moves, publication)');
  } finally { await db.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
