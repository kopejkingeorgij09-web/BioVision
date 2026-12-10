const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function tracker(legacy={}){
  const marks=new Map();
  const B={
    views:{},inputs:{},icon:()=>'',esc:s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;'),
    legacyShadProgress:n=>legacy[n],get:key=>marks.get(key),put:(key,val)=>marks.set(key,val)
  };
  const page=vm.createContext({B});
  for(const name of ['shad-catalog','shad-tracker'])
    vm.runInContext(fs.readFileSync('bamboo/js/'+name+'.js','utf8'),page);
  return {B,marks};
}

test('the six folders contain all 97 exact course records and lesson URLs in learning order',()=>{
  const {B}=tracker(), {courses,webinars}=B.shadCatalog;
  const source=JSON.parse(fs.readFileSync('shad/plan.json','utf8')).webs;
  const fields=['n','course','code','title','lessonId'];
  assert.equal(webinars.length,97);
  assert.deepEqual(Object.keys(courses),['m1','ag','gr','la','m2','in']);
  assert.deepEqual(JSON.parse(JSON.stringify(webinars)).sort((a,b)=>a.n-b.n),
    source.map(row=>Object.fromEntries(fields.map(field=>[field,row[field]]))).sort((a,b)=>a.n-b.n));
  assert.equal(new Set(webinars.map(x=>x.n)).size,97);
  assert.equal(new Set(webinars.map(x=>x.lessonId)).size,97);
  assert(webinars.findIndex(x=>x.n===73)<webinars.findIndex(x=>x.n===70));
  assert(webinars.findIndex(x=>x.n===79)<webinars.findIndex(x=>x.n===90));
  const html=B.views.shad.render('');
  assert.equal((html.match(/class="card shad-folder"/g)||[]).length,6);
  for(const key of Object.keys(courses)){
    const course=B.views.shad.render(key);
    assert.match(course,/href="#\/shad".*Все предметы/);
    const links=Array.from(course.matchAll(/href="https:\/\/lms\.profimatika\.ru\/school\/lesson\/(\d+)"/g),m=>Number(m[1]));
    assert.deepEqual(links,Array.from(webinars.filter(row=>row.course===key),row=>row.lessonId));
    assert.doesNotMatch(course,/2026-\d\d-\d\d/);
  }
});

test('both progress marks are independent and an explicit choice wins over late history',()=>{
  const legacy={}, {B,marks}=tracker(legacy);
  const mark=(field,checked)=>B.inputs.shadProgress({dataset:{n:'1',field},checked},{type:'change'});
  const checked=field=>new RegExp('data-n="1" data-field="'+field+'"[^>]+checked').test(B.views.shad.render('m1'));
  assert.equal(checked('watched'),false);
  mark('homework',true);
  assert.equal(checked('homework'),true);
  assert.equal(checked('watched'),false);
  mark('watched',false);
  legacy[1]={watched:true,homework:true};
  assert.equal(checked('watched'),false);
  assert.equal(checked('homework'),true);
  mark('watched',true);
  mark('homework',false);
  assert.equal(checked('watched'),true);
  assert.equal(checked('homework'),false);
  assert.deepEqual([...marks.keys()],['shadProgress_1_homework','shadProgress_1_watched']);
});
