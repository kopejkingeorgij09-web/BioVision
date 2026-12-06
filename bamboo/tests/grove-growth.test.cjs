const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Inspect the same wood segments and textured organs consumed by both renderers.
const context = {window:{}, document:{baseURI:'https://example.test/bamboo/'}, URL};
const source = fs.readFileSync(path.join(__dirname,'../js/focus-grove.js'),'utf8');
vm.runInNewContext(source.replace('  window.FocusGrove={','  window.buildPlant=buildPlant;window.normalized=normalized;window.pickPlot=pickPlot;\n  window.FocusGrove={'),context);
const {buildPlant,FocusGrove} = context.window;
function organs(species,progress,index=0,active=true,detail=2){
  const cards=[],wood=[],needles=[];
  const mesh = {card:(point,along,across,tile)=>cards.push({point,along,across,tile}),limb:(...segment)=>wood.push(segment),
    needle:(point,dir,length,width)=>needles.push({point,dir,length,width})};
  buildPlant(mesh,{id:'plot-a',species,size:1,active,progress},index,true,true,detail);
  return {cards,wood,needles};
}

test('a newly planted tree germinates before a crown forms',()=>{
  assert.deepEqual([0,.06,.20,.42,.73,1].map(p=>FocusGrove.growthStage(p).id),
    ['seed','germination','seedling','sapling','young','mature']);
  const seed=organs('spruce',0), sprout=organs('spruce',.14), seedling=organs('spruce',.30);
  assert.ok(seed.wood.length>0 && seed.cards.every(o=>o.tile===24),'seed coat and wing');
  assert.ok(sprout.wood.length>seed.wood.length,'radicle and hypocotyl emerge');
  assert.ok(seedling.cards.filter(o=>o.tile===16).length>=5,'radiating cotyledons');
  assert.ok(seedling.needles.length>=15,'first solitary needles');
  assert.ok(seedling.cards.every(o=>o.tile>=16),'no adult boughs on the seedling');
  const oak=organs('oak',.31);
  assert.ok(oak.cards.some(o=>o.tile===18),'first true oak leaves');
  assert.ok(oak.cards.every(o=>o.tile!==16 && o.tile!==17),'acorn cotyledons remain below ground');
  assert.ok(organs('maple',.31).cards.some(o=>o.tile===20));
  assert.ok(organs('birch',.31).cards.some(o=>o.tile===19));
});

test('the spruce sapling carries foliage along the leader and whorls across the stem',()=>{
  for(const sp of ['spruce','blue-spruce','serbian-spruce']){
    const {cards,wood,needles}=organs(sp,.55);
    const tip=Math.max(...wood.map(s=>s[1][1]));
    assert.ok(needles.filter(n=>n.point[1]>tip*.76).length>25,'terminal shoot');
    assert.ok(needles.some(n=>n.point[1]>tip*.3&&n.point[1]<tip*.7&&Math.hypot(n.point[0],n.point[2])>.04),'lateral shoots');
    assert.ok(cards.every(c=>c.tile!==0&&c.tile!==29),'no photographed branch or feather overlay');
    const around=new Set(needles.map(n=>Math.floor((Math.atan2(n.dir[2],n.dir[0])+Math.PI)*4/Math.PI)));
    assert.ok(around.size>=8&&needles.some(n=>n.dir[1]<-.2)&&needles.some(n=>n.dir[1]>.5),'radial phyllotaxis in 3D');
    assert.ok(needles.every(n=>n.width*2<n.length*.3),'narrow needle silhouette');
  }
});

test('finishing a session keeps the same deterministic mature geometry, including outer plots',()=>{
  for(const species of ['spruce','pine','oak','birch','willow'])for(const index of [0,18,130]){
    assert.deepEqual(organs(species,1,index,true,1),organs(species,1,index,false,1),species+' at '+index);
  }
});


test('unopened lateral buds cannot create detached sprays above the young oak',()=>{
  const {cards,wood}=organs('oak',.55);
  const tip=Math.max(...wood.flatMap(([a,b])=>[a[1],b[1]]));
  assert.ok(cards.length>0 && cards.every(o=>o.point[1]<=tip+.01));
});


test('a saved planting keeps its plot when selected, filtered or active',()=>{
  const {normalized,pickPlot}=context.window,first={id:'first',progress:.53,species:'spruce',x:3.7,z:-1.8};
  const next={id:'second',species:'blue-spruce',x:3.7,z:-6.0,progress:1};
  const all=normalized({plants:[first,next],active:first});
  assert.deepEqual(Array.from(all.plants,p=>p.id),['second']);
  assert.equal(all.growing.id,first.id);
  assert.deepEqual(Array.from(all.focusPoint).filter((_,i)=>i!==1),[3.7,-1.8]);
  const solo=normalized({plants:[first],selectedId:first.id});
  assert.deepEqual(solo.focusPoint,all.focusPoint);
  const camera={angle:0,tilt:.16,distance:3};
  const rect={left:0,top:0,width:600,height:400};
  assert.equal(pickPlot(all,camera,rect,300,200).id,first.id,'front tree wins');
  const place=normalized({plants:[],placing:true});
  const hit=pickPlot(place,camera,rect,300,330);
  assert.equal(hit.kind,'ground');
  assert.ok(Number.isFinite(hit.x)&&Number.isFinite(hit.z));
  assert.equal(pickPlot({...place,placing:false},camera,rect,300,330),null);
  const pending=normalized({plants:[{...first,pending:true}],selectedId:first.id});
  assert.equal(pickPlot(pending,camera,rect,300,200).id,first.id);
});
