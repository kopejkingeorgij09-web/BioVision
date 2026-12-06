const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function journal(){
  const docs={},today='2026-12-01', now=new Date(today+'T12:00:00').getTime();
  let parent='';
  function start(id,stamp,minutes,species,title=''){
    const at=new Date(stamp).getTime(),total=minutes*60000;
    const timer={id,title,total,until:at+total,running:true,species,phase:'work'};
    docs['focusop_'+id]={id,parent,at,timer};
    parent=id;
  }
  start('previous','2026-11-24T11:00:00',120,'spruce');
  start('old','2026-11-30T09:00:00',10,undefined,'До появления леса');
  start('unfinished','2026-11-30T10:00:00',60,'spruce');
  start('rated','2026-11-30T10:10:00',25,'spruce','Глава <6>');
  start('overnight','2026-12-01T00:10:00',45,'aspen');
  docs.focusdepth_rated={value:4};
  docs.focusdepth_overnight={value:5};
  docs.focusbuy_extra={id:'extra',at:new Date('2026-11-30T17:00:00').getTime(),day:'2026-11-30',kind:'seedling',item:'spruce'};
  class Clock extends Date{
    constructor(...args){super(...(args.length?args:[now]));}
    static now(){return now;}
  }
  const context={Date:Clock,location:{hash:'#/board/focus'},addEventListener(){},setInterval(){},
    document:{addEventListener(){},querySelector(){return null;}},
    localStorage:{getItem:key=>key==='bamboo-docs'?JSON.stringify(docs):null}};
  context.window=context;
  vm.createContext(context);
  const load=name=>vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',name),'utf8'),context);
  load('core.js');
  const B=context.B;
  Object.assign(B,{acts:{},inputs:{},icon:()=>'',render(){},boardData:{all:()=>[]}});
  load('grove-ledger.js');
  load('focus.js');
  B.acts.focusGroveScope({dataset:{scope:'day'}});
  return B;
}

test('the day journal counts legacy sessions, handles the 04:00 cutoff, and distinguishes purchases and interruptions',()=>{
  const B=journal(), current=B.focus.render();
  assert.match(current,/Сегодня, 1 декабря/);
  assert.match(current,/В этот день сеансов и посадок пока нет/);
  assert.match(current,/Последний сеанс · 30 ноя/);
  B.acts.focusGroveDay({dataset:{day:'2026-11-30'}});
  const day=B.focus.render();
  assert.match(day,/<dt>В фокусе<\/dt><dd>1 ч 30 мин<\/dd>/);
  assert.match(day,/<dt>Сеансов<\/dt><dd>4<\/dd>/);
  assert.match(day,/<dt>Деревьев<\/dt><dd>3<\/dd>/);
  assert.match(day,/<dt>Глубина<\/dt><dd>4,5/);
  assert.match(day,/Глава &lt;6&gt;/);
  assert.match(day,/Посадка за монеты/);
  assert.match(day,/Сеанс прерван/);
  assert.match(day,/До появления леса/);
  assert.match(day,/00:55/);
  assert.match(day,/aria-pressed="true" aria-label="пн, 30 ноя, 1 ч 30 мин"/);
});

test('weeks cross month boundaries and returning to days keeps the selection',()=>{
  const B=journal();
  assert.match(B.focus.render(),/data-day="2026-11-24" aria-label="Предыдущая неделя"/);
  assert.match(B.focus.render(),/aria-label="Следующая неделя" disabled/);
  B.acts.focusGroveDay({dataset:{day:'2026-11-24'}});
  const week=B.focus.render();
  assert.match(week,/23 ноя – 29 ноя/);
  assert.match(week,/data-day="2026-12-01" aria-label="Следующая неделя"/);
  assert.match(week,/<dt>В фокусе<\/dt><dd>2 ч<\/dd>/);
  assert.doesNotMatch(week,/<dt>Глубина/);
  B.acts.focusGroveScope({dataset:{scope:'all'}});
  assert.match(B.focus.render(),/<small>В фокусе<\/small><b>3 ч 30 мин/);
  B.acts.focusGroveScope({dataset:{scope:'day'}});
  assert.match(B.focus.render(),/aria-pressed="true" aria-label="вт, 24 ноя/);
  for(const invalid of ['2026-12-04','2026-11-31','']){
    const el={value:invalid,validity:{valid:true}};
    B.inputs.focusGroveDate(el,{type:'change'});
    assert.equal(el.value,'2026-11-24');
  }
  B.inputs.focusGroveDate({value:'2026-11-29',validity:{valid:true}},{type:'change'});
  assert.match(B.focus.render(),/data-day="2026-12-01" aria-label="Следующая неделя"/);
});
