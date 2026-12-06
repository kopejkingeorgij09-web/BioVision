const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Inspect the same wood segments and textured organs consumed by both renderers.
const context = {window:{}, document:{baseURI:'https://example.test/bamboo/'}, URL};
const source = fs.readFileSync(path.join(__dirname,'../js/focus-grove.js'),'utf8');
vm.runInNewContext(source.replace('  window.FocusGrove={','  window.buildPlant=buildPlant;\n  window.FocusGrove={'),context);
const {buildPlant,FocusGrove} = context.window;
function organs(species,progress,index=0,active=true){
  const cards=[],wood=[];
  const mesh = {card:(point,along,across,tile)=>cards.push({point,along,across,tile}),limb:(...segment)=>wood.push(segment)};
  buildPlant(mesh,{id:'plot-a',species,size:1,active,progress},index,true,true);
  return {cards,wood};
}

test('a newly planted tree germinates before a crown forms',()=>{
  assert.deepEqual([0,.06,.20,.42,.73,1].map(p=>FocusGrove.growthStage(p).id),
    ['seed','germination','seedling','sapling','young','mature']);
  const seed=organs('spruce',0), sprout=organs('spruce',.14), seedling=organs('spruce',.30);
  assert.ok(seed.wood.length>0 && seed.cards.every(o=>o.tile===24),'seed coat and wing');
  assert.ok(sprout.wood.length>seed.wood.length,'radicle and hypocotyl emerge');
  assert.ok(seedling.cards.filter(o=>o.tile===16).length>=15,'cotyledons and spiral needles');
  assert.ok(seedling.cards.every(o=>o.tile>=16),'no adult boughs on the seedling');
  const oak=organs('oak',.31);
  assert.ok(oak.cards.some(o=>o.tile===18),'first true oak leaves');
  assert.ok(oak.cards.every(o=>o.tile!==16 && o.tile!==17),'acorn cotyledons remain below ground');
  assert.ok(organs('maple',.31).cards.some(o=>o.tile===20));
  assert.ok(organs('birch',.31).cards.some(o=>o.tile===19));
});

test('the spruce sapling carries foliage along the leader and whorls across the stem',()=>{
  const {cards,wood}=organs('spruce',.55);
  const tip=Math.max(...wood.map(s=>s[1][1]));
  assert.ok(cards.filter(o=>o.tile===16&&o.point[1]>tip*.7).length>=10);
  assert.ok(cards.some(o=>o.tile===0&&o.point[1]>tip*.35&&o.point[1]<tip*.7));
});

test('finishing a session keeps the same deterministic mature geometry, including outer plots',()=>{
  for(const species of ['spruce','pine','oak','birch','willow'])for(const index of [0,18,130]){
    assert.deepEqual(organs(species,1,index,true),organs(species,1,index,false),species+' at '+index);
  }
});


test('unopened lateral buds cannot create detached sprays above the young oak',()=>{
  const {cards,wood}=organs('oak',.55);
  const tip=Math.max(...wood.flatMap(([a,b])=>[a[1],b[1]]));
  assert.ok(cards.length>0 && cards.every(o=>o.point[1]<=tip+.01));
});
