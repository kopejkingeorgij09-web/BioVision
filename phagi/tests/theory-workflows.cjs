// Local-only browser test. PGlite owns every RPC, including file chunks.
// Recipient checks cover the classroom UI, not server-side file access control.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');
const { forestDatabase, teacher, pupil, peer } = require('./forest-database.cjs');

const site = process.argv[2] || 'http://127.0.0.1:18754/phagi/';
assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(site).hostname), 'Local server required');
const title = 'Сборка рибосомы';
const note = 'Прочитай первую страницу.';
const day = new Date().toISOString().slice(0, 10);
const errors = [];

async function seed({set}) {
  const prior = { id: 'legacy-file', name: 'Прошлый урок.pdf', type: 'application/pdf' };
  const picture = { id: 'legacy-image', name: 'Рисунок.png', type: 'image/png' };
  await set('events/old-lesson', { title: 'На занятии', subject: 'bio', date: day, repeat: 'none',
    to: [pupil.uid], files: [prior, picture], ofiles: { [day]: [prior] } });
  await set('tasks/peer-material', { title: 'Урок второй ученицы', subject: 'bio', kind: 'material',
    to: [peer.uid], createdAt: new Date().toISOString(), files: [{ ...prior, id: 'peer-file', name: 'Другой урок.pdf' }] });
}

async function classroom(browser, db, code, width) {
  const mobile = width === 390;
  const ctx = await browser.newContext({ viewport: {width, height: 844}, serviceWorkers: 'block',
    isMobile: mobile, hasTouch: mobile, colorScheme: mobile ? 'dark' : 'light', reducedMotion: 'reduce' });
  await db.attach(ctx, site);
  await ctx.addInitScript(({code,role}) => {
    localStorage.setItem('ph_code', code);
    localStorage.setItem('ph_role', role);
  }, {code, role: code === teacher ? 'teacher' : 'student'});
  const p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(site, {waitUntil:'domcontentloaded'});
  await p.waitForFunction(isTeacher => typeof S !== 'undefined' && S.assets && S.dl &&
    (isTeacher ? T() && S.people.length >= 2 : S.joined && progressReady()), code === teacher);
  const item = p.locator('#nav [data-v=theory]');
  await item.waitFor({state:'attached'});
  if (!await item.isVisible()) await p.locator('#more-toggle').click();
  await item.click();
  await p.locator('#main .theory').waitFor();
  if (code !== teacher) assert.equal(await p.locator('[data-act=sendpdf]').count(), 0);
  return p;
}

async function send(browser, db, files) {
  const p = await classroom(browser, db, teacher, 1180);
  const input = p.locator('#theory-files');
  const dialog = p.locator('#dlg');
  const publish = dialog.locator('[data-dact=publish]');
  const topic = dialog.locator('[name=title]');
  const reject = async text => {
    await publish.click();
    await dialog.locator('[role=alert]').filter({hasText:text}).waitFor();
    assert.ok(await dialog.isVisible());
    assert.equal(db.calls.filter(({fn,args}) => fn === 'ph_set' && /^(files|tasks)\//.test(args.p_path)).length, 0,
      'Rejected submissions must leave no files or assignments behind');
  };
  await p.locator('#main [data-act=sendpdf]').click();
  await reject('Выбери PDF');
  await input.setInputFiles(files);
  assert.equal(await topic.inputValue(), 'Рибосома');
  await topic.fill('  ');
  await reject('Укажи тему');
  await topic.fill(title);
  await reject('Выбери получателей');
  await dialog.locator(`[name=to][value="${pupil.uid}"]`).check();
  await input.setInputFiles([files[0], {...files[1], buffer: Buffer.from('not a PDF')}]);
  await reject('только PDF');
  await input.setInputFiles({...files[0], name:'Схема.txt', mimeType:'text/plain'});
  await reject('только PDF');
  await input.setInputFiles({...files[0], buffer:Buffer.concat([files[0].buffer, Buffer.alloc(20*1024*1024)])});
  await reject('больше 20 МБ');
  await input.setInputFiles(files);
  await dialog.locator('[name=body]').fill(note);
  await dialog.locator('[name=model]').selectOption('g-elongation');
  // Lose a chunk of the second file. Retry should reuse both IDs and skip the first file.
  let firstChunks = 0;
  db.fault('before', (fn,args) => fn === 'ph_set' && /^files\/.*~0$/.test(args.p_path) && ++firstChunks === 2);
  await publish.click();
  await dialog.locator('[role=alert]').filter({hasText:'Ошибка отправки'}).waitFor();
  assert.equal(db.calls.some(({fn,args}) => fn === 'ph_set' && args.p_path.startsWith('tasks/')), false);
  await publish.click();
  await dialog.waitFor({state:'hidden'});
  await p.locator('.pdf-row').filter({hasText:title}).nth(1).waitFor();
  const writes = db.calls.filter(({fn,args}) => fn === 'ph_set' && args.p_path.startsWith('tasks/'));
  assert.equal(writes.length, 1);
  const material = await db.get(writes[0].args.p_path);
  assert.deepEqual(material.to, [pupil.uid]);
  assert.equal(material.kind,'material');
  assert.equal(material.title,title);
  assert.equal(material.body,note);
  assert.deepEqual(material.links,[new URL('?bio=viz#g-elongation',site).href]);
  assert.equal(material.subject,'bio');
  assert.ok(!material.due && material.max == null);
  assert.deepEqual(material.files.map(f=>f.name), files.map(f=>f.name));
  const uploaded = db.calls.filter(({fn,args})=>fn === 'ph_set' && /^files\/.*~0$/.test(args.p_path));
  assert.deepEqual(uploaded.map(call=>call.args.p_path), [0,1,1].map(n=>'files/'+material.files[n].id+'~0'));
  await p.context().close();
}

async function receive(browser, db, files) {
  const p = await classroom(browser, db, pupil.code, 390);
  const rows = p.locator('.pdf-row:visible');
  await p.locator('#phage-brand img').waitFor();
  const search = p.locator('#pdf-search');
  await rows.filter({hasText:title}).nth(1).waitFor();
  await rows.filter({hasText:'Прошлый урок.pdf'}).waitFor();
  assert.equal(await rows.count(),3,'Previous lesson PDFs appear once, excluding images and unrelated materials');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1), 'Mobile PDF list overflows');
  await search.fill(' СБОРКА ');
  assert.equal(await rows.count(),2);
  await search.fill('нет такого материала');
  await p.locator('#pdf-empty').waitFor();
  assert.equal(await rows.count(),0);
  for (const file of files) {
    await search.fill(file.name.toLowerCase());
    assert.equal(await rows.count(),1);
    await rows.locator('a').click();
    await p.locator('#vw').waitFor();
    assert.equal(await p.locator('#vwname').textContent(),file.name);
    // Rendering and downloads work without third-party scripts.
    await p.locator('#vw .pg[data-rendered=true] canvas').first().waitFor();
    await p.waitForFunction(()=>VW.blob !== null);
    const [download] = await Promise.all([p.waitForEvent('download'),p.locator('#vwdl').click()]);
    assert.equal(download.suggestedFilename(),file.name);
    assert.deepEqual(await readFile(await download.path()),file.buffer);
    await p.locator('#vw [data-vw=close]').click();
  }
  await search.clear();
  assert.equal(await rows.count(),3);
  await rows.filter({hasText:title}).first().locator('[data-act=open]').click();
  await p.locator('#main').getByText(note,{exact:true}).waitFor();
  await p.locator('[data-act=atlasmodel]').click();
  await p.locator('.model-player').waitFor();
  assert.equal(new URL(p.url()).hash,'#g-elongation');
  await p.goBack();
  await p.locator('#main').getByText(note,{exact:true}).waitFor();
  await p.context().close();

  const other = await classroom(browser, db, peer.code, 390);
  await other.locator('.pdf-row').filter({hasText:'Другой урок.pdf'}).waitFor();
  assert.equal(await other.locator('.pdf-row').count(),1);
  assert.equal(await other.locator('#main').getByText(title).count(),0);
  await other.context().close();
}

(async()=>{
  const db = await forestDatabase(seed);
  let browser;
  try {
    browser = await chromium.launch(process.env.PHAGI_CHROME ? {executablePath:process.env.PHAGI_CHROME} : {});
    const fixture = await browser.newPage();
    const files = [];
    for (const name of ['Рибосома.pdf','Субъединицы.PDF']) {
      await fixture.setContent('<h1>'+name+'</h1>');
      files.push({name, mimeType:'application/pdf', buffer:await fixture.pdf()});
    }
    await fixture.close();
    await send(browser, db, files);
    await receive(browser, db, files);
    assert.deepEqual(db.errors,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS theory PDF: validation, interrupted upload and retry, delivery, lesson files, recipient UI, search and byte-for-byte downloads');
  } finally {
    await browser?.close();
    await db.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
