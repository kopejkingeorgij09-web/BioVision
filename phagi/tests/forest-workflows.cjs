// Run from a local checkout with Playwright, PGlite and a static HTTP server.
// The browser's RPCs go to disposable PostgreSQL fixtures under the anon role.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { forestDatabase, teacher, pupil, peer } = require('./forest-database.cjs');

const site = process.argv[2] || 'http://127.0.0.1:18748/phagi/';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(site).hostname), 'use a local Phagi server');
const screenshots = process.env.PHAGI_FOREST_SCREENSHOT_DIR;
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
const offsetDay = (from, offset) => {
  const date = new Date(from + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const secondOccurrence = offsetDay(day, 7);
const movedDay = offsetDay(day, 1);
const series = 'forest-series';
const mixed = 'mixed-lesson';
const neutral = 'neutral-lesson';
const old = 'older-lesson';
const decks = ['warmup-deck', 'race-deck', 'recover-deck'];
const now = () => new Date().toISOString();
const subPath = id => `subs/${pupil.uid}/items/${id}`;
const gradePath = id => `grades/${pupil.uid}/items/${id}`;
const written = (title, eventId, date = day) => ({ kind: 'task', title, subject: 'bio',
  max: 100, to: [pupil.uid], createdAt: now(), ...(eventId ? { lesson: { eventId, date } } : {}) });
const quiz = (title, eventId, date, points = 95) => ({ ...written(title, eventId, date), kind: 'test',
  q: [{ t: 'text', text: 'Первый ответ', acc: ['ель'], pts: points },
      { t: 'text', text: 'Второй ответ', acc: ['берёза'], pts: 100 - points }] });
const event = (title, date = day, repeat = 'none') => ({ title, date, repeat, start: '14:00',
  end: '15:00', to: [pupil.uid], subject: 'bio', createdAt: now() });

async function seedOld({ set }) {
  const earlier = offsetDay(day, -14);
  await set('events/' + old, event('Прошлое занятие', earlier));
  await set('tasks/old-work', written('Прошлая проверенная работа', old, earlier));
  await set(subPath('old-work'), { status: 'submitted', text: 'Старый ответ', updatedAt: earlier + 'T12:00:00Z' }, pupil.code);
  await set(gradePath('old-work'), { score: 93, returnedAt: earlier + 'T13:00:00Z' });
  await set(`srs/${pupil.uid}/forest/hw-old-work`, { rev: 1, op: 'old', t: earlier, points: 10 }, pupil.code);
  await set(`srs/${pupil.uid}/forest/cards-${earlier}`, { rev: 1, op: 'old',
    cards: { 'old-deck/first': true } }, pupil.code);
}

async function seedAssignments(db) {
  await db.set('events/' + series, event('Еженедельное занятие', day, 'weekly'));
  await db.set('events/' + mixed, event('Экосистема леса'));
  await db.set('events/' + neutral, event('Лес без оценки'));
  await db.set('tasks/mixed-quiz', quiz('Тест экосистемы', mixed, day));
  await db.set('tasks/mixed-written', written('Письменная работа экосистемы', mixed));
  await db.set('tasks/mixed-material', { ...written('Материалы к уроку', mixed), kind: 'material' });
  await db.set('tasks/mixed-draft', { ...written('Черновая работа', mixed), draft: true });
  await db.set('tasks/neutral-written', written('Короткий ответ без отметки', neutral));
  await db.set('tasks/standalone', written('Самостоятельная работа'));
  await db.set('tasks/series-first', quiz('Тест первой недели', series, day, 59.99));
  await db.set('tasks/series-second', quiz('Тест второй недели', series, secondOccurrence, 74));
  await db.set('tasks/timed-empty', { ...quiz('Пустой тест по таймеру'), time: 1 });
  await db.set('tasks/timed-partial', { ...quiz('Частичный тест по таймеру'), time: 1 });
  for (const id of decks) {
    await db.set('decks/' + id, { title: id, subject: 'bio', to: [pupil.uid, peer.uid],
      cards: [{ i: 'first', f: 'Вопрос', b: 'Ответ' }] });
  }
}

async function eventually(fn, label, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 75));
  } while (Date.now() < end);
  assert.fail(label);
}

const nav = async (page, view) => {
  const end = page.locator('.rv-top [data-act=endreview]');
  if (await end.isVisible()) await end.click();
  const item = page.locator(`#nav [data-v="${view}"]`);
  const back = page.locator('#main .back[data-act=go][data-v=tasks]').first();
  if (!(await item.isVisible()) && await back.isVisible()) await back.click();
  await item.click();
};
async function openTask(page, id) {
  if (await page.evaluate(id => S.view === 'task' && S.taskId === id, id)) return;
  if (await page.locator(`#main [data-act="open"][data-id="${id}"]`).count() === 0) await nav(page, 'tasks');
  await page.locator(`#main [data-act="open"][data-id="${id}"]`).first().click();
  await page.waitForFunction(id => S.view === 'task' && S.taskId === id, id);
}
const sync = page => page.evaluate(() => PHCLOUD.sync());
const scene = page => page.locator('[data-forest-stage] svg[data-renderer=svg]').first();
async function shot(locator, name, width) {
  if (!screenshots) return;
  for (let attempt = 0; ; attempt++) {
    try { return await locator.screenshot({ path: path.join(screenshots, `${name}-${width}.png`) }); }
    catch (error) { if (attempt === 2 || !error.message.includes('not attached')) throw error; }
  }
}
const plantDialog = page => page.locator('#forest-plant-dialog');
const snapshotPlant = ({ id, species, size, growthPoints, x, z }) => ({ id, species, size, growthPoints, x, z });
const plantPosition = ({ id, x, z }) => ({ id, x, z });
const fromLesson = (state, id, key = day) => state.plants.find(plant => plant.eventId === id && plant.occurrenceKey === key);

async function openPlant(page, id) {
  const list = page.locator('[data-forest-list]').first();
  if (await list.evaluate(node => node instanceof HTMLDetailsElement && !node.open)) await list.locator('summary').click();
  const button = id ? list.locator(`[data-forest-plant="${id}"]`) : list.locator('[data-forest-plant]').first();
  await button.focus();
  await button.press('Enter');
  await plantDialog(page).waitFor({ state: 'visible' });
  return button;
}

async function showCard(page, id) {
  await nav(page, 'cards');
  await page.locator('[data-act=cardstab][data-v=decks]').click();
  await page.locator(`[data-act=deck][data-id="${id}"]`).click();
  await page.locator('[data-act=study][data-all]').click();
  await page.locator('#showbtn').click();
}
const rate = (page, value) => page.locator(`[data-act=rate][data-g="${value}"]`).click();

async function submitQuiz(page, id, values) {
  await openTask(page, id);
  for (const [i, text] of values.entries()) await page.locator(`#ta-${id}-${i}`).fill(text);
  await page.locator('[data-act=submittest]').click();
  if (values.length < 2) await page.locator('#dlgbox [data-dact=send]').click();
  await page.locator('.rs').waitFor();
}
async function submitWritten(page, id, text) {
  await openTask(page, id);
  await page.locator('#ans-' + id).fill(text);
  await page.locator('[data-act=submit]').click();
}

async function submitByClock(page, db, id, value) {
  await openTask(page, id);
  await page.locator('[data-act=starttest]').click();
  await page.locator('[role=timer]').waitFor();
  if (value) await page.locator(`#ta-${id}-0`).fill(value);
  const start = Date.parse((await db.get(subPath(id))).startedAt);
  await page.clock.setFixedTime(new Date(start + 62000));
  await page.locator('.rs').waitFor();
  await page.clock.setFixedTime(new Date());
  return db.get(subPath(id));
}

async function addToLesson(page, db) {
  const title = 'Дополнительная обязательная работа';
  await openTask(page, 'mixed-written');
  await page.locator(`#main [data-act=occ][data-id="${mixed}"]`).click();
  await page.locator('#dlgbox [data-dact=addhw]').click();
  await page.locator('#dlgbox [name=title]').fill(title);
  await page.locator('#dlgbox [name=body]').fill('Добавьте короткий пример.');
  await page.locator('#dlgbox [name=max]').fill('100');
  await page.locator('#dlgbox [data-dact=save]').click();
  await page.getByText('Задание создано', { exact: true }).waitFor();
  const call = db.calls.findLast(x => x.fn === 'ph_set' && x.args.p_data?.title === title);
  assert.deepEqual(call.args.p_data.lesson, { eventId: mixed, date: day });
  return call.args.p_path.split('/').pop();
}

async function publishFromPreparation(page, db) {
  const title = 'Занятие из подготовки';
  await nav(page, 'cal');
  await page.locator('.study-tools summary').click();
  await page.locator('[data-act=preparelesson]').click();
  await page.locator('#dlgbox [name=title]').fill(title);
  await page.locator('#dlgbox [name=date]').fill(day);
  await page.locator(`#dlgbox [name=to][value="${pupil.uid}"]`).check();
  await page.locator('#dlgbox [name=q]').fill('? Назовите хвойное\n= ель\n* 65\n\n? Назовите лиственное\n= берёза\n* 35');
  await page.locator('#dlgbox [data-dact=preview]').click();
  await page.getByRole('heading', { name: title }).waitFor();
  await page.locator('#dlgbox [data-dact=publish]').click();
  await page.getByText('Урок опубликован', { exact: true }).waitFor();
  const { args: { p_bundle: bundle } } = db.calls.findLast(x => x.fn === 'ph_publish_lesson');
  const taskId = bundle.batch + '-test';
  assert.deepEqual((await db.get('tasks/' + taskId)).lesson, { eventId: bundle.eventId, date: day });
  return { eventId: bundle.eventId, taskId };
}

async function inspectGrade(page, db, id, score, comment, queue = false) {
  const expected = await db.get(subPath(id));
  await eventually(async () => {
    await sync(page);
    return page.evaluate(({ uid, id, stamp }) => S.subs[uid]?.[id]?.updatedAt === stamp,
      { uid: pupil.uid, id, stamp: expected.updatedAt });
  }, 'teacher receives the current submission before editing a score');
  if (queue) {
    await nav(page, 'home');
    await page.locator(`[data-act="openanswer"][data-id="${id}"][data-uid="${pupil.uid}"]`).first().click();
  } else {
    await openTask(page, id);
  }
  const gradeButton = `[data-act=grade][data-id="${id}"][data-uid="${pupil.uid}"]`;
  await page.locator(`${gradeButton}:enabled`).waitFor();
  await page.locator(`#sc-${id}-${pupil.uid}`).fill(score == null ? '' : String(score));
  await page.locator(`#fb-${id}-${pupil.uid}`).fill(comment);
  await page.locator(gradeButton).click();
  const grade = await eventually(async () => {
    const result = await db.get(gradePath(id));
    return result?.feedback === comment && result;
  }, 'teacher grade committed to PostgreSQL');
  assert.equal(grade.score, score);
}

async function app(browser, db, { width, dark, touch, role, disableWebGL = false, errors }) {
  const context = await browser.newContext({ viewport: { width, height: 895 }, colorScheme: dark ? 'dark' : 'light',
    hasTouch: touch, isMobile: touch, serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId: 'Europe/Moscow' });
  await db.attach(context, site);
  await context.addInitScript(({ disableWebGL, role }) => {
    localStorage.setItem('ph_code', role);
    if (disableWebGL) {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return /webgl/.test(type) ? null : getContext.call(this, type, ...args);
      };
    }
  }, { disableWebGL, role });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.stack));
  page.on('requestfailed', request => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED' &&
        new URL(request.url()).origin === new URL(site).origin) {
      errors.push(`${request.failure()?.errorText} ${request.url()}`);
    }
  });
  await page.goto(site, { waitUntil: 'domcontentloaded' });
  if (role === teacher) {
    await page.waitForFunction(() => typeof S !== 'undefined' && T() && S.assets && S.people.length >= 2 && S.events.length >= 3);
  } else {
    await page.waitForFunction(() => typeof S !== 'undefined' && S.joined && S.forest?.ready && S.subs[meId()] && progressReady());
  }
  return { context, page };
}

async function checkPointer(page, plant, touch) {
  const drawing = scene(page);
  await eventually(async () => {
    try { await drawing.scrollIntoViewIfNeeded(); return true; }
    catch (error) { if (error.message.includes('not attached')) return false; throw error; }
  }, 'SVG settles after entering the forest');
  const point = await page.evaluate(id => PhagiForest.project(id), plant.id);
  assert.ok(point?.height > 0);
  const name = plant.species === 'fir' ? 'Пихта' : 'Берёза';
  const visiblePixel = await page.evaluate(id => {
    const group = document.querySelector(`[data-forest-object="${CSS.escape(id)}"]`);
    if (!group) return null;
    const rect = group.getBoundingClientRect();
    for (let row = 2; row < 20; row++) {
      for (let column = 2; column < 20; column++) {
        const x = rect.x + rect.width * column / 20;
        const y = rect.y + rect.height * row / 20;
        if (document.elementFromPoint(x, y)?.closest('[data-forest-object]') === group) return { x, y };
      }
    }
    return null;
  }, plant.id);
  assert.ok(visiblePixel, `can point at a visible fragment of ${name}`);
  await page.mouse.move(visiblePixel.x, visiblePixel.y);
  const tooltip = page.locator('.forest-tooltip').first();
  await tooltip.waitFor();
  assert.ok((await tooltip.textContent()).includes(name));
  if (touch) await page.touchscreen.tap(visiblePixel.x, visiblePixel.y);
  else await page.mouse.click(visiblePixel.x, visiblePixel.y);
  await plantDialog(page).getByRole('heading', { name, exact: true }).waitFor();
  await plantDialog(page).getByText(plant.title, { exact: false }).first().waitFor();
  await page.keyboard.press('Escape');
  await plantDialog(page).waitFor({ state: 'hidden' });
  assert.ok(await drawing.evaluate(node => document.activeElement === node));
}

async function checkCamera(page, touch) {
  const drawing = scene(page);
  const zoom = page.locator('[data-forest-zoom]').first();
  const previous = Number(await zoom.inputValue());
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    const box = await drawing.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const move = (type, gap) => cdp.send('Input.dispatchTouchEvent', { type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: x-gap, y, id: 1 }, { x: x+gap, y, id: 2 }] });
    await move('touchStart', 22);
    await move('touchMove', 50);
    await move('touchEnd', 0);
    await cdp.detach();
  } else {
    await drawing.focus();
    const projection = await page.evaluate(() => PhagiForest.project('legacy-0'));
    assert.ok(projection);
    await drawing.press('ArrowRight');
    const turned = await page.evaluate(() => PhagiForest.project('legacy-0'));
    assert.ok(turned && Math.abs(turned.x - projection.x) > 1, 'a keyboard turn changes the projected scene');
    await drawing.press('+');
  }
  assert.ok(Number(await zoom.inputValue()) > previous, 'camera zoom responds');
  assert.equal(await plantDialog(page).isVisible(), false);
  const expand = page.locator('[data-forest-expand]').first();
  await expand.click();
  assert.equal(await expand.getAttribute('aria-pressed'), 'true');
  await expand.click();
  assert.equal(await expand.getAttribute('aria-pressed'), 'false');
}

async function check(browser, width, dark) {
  const db = await forestDatabase(seedOld);
  const errors = [];
  const sessions = [];
  try {
    await seedAssignments(db);
    const start = async (role, options = {}) => {
      const session = await app(browser, db, { width, dark, touch: width === 390, role, errors, ...options });
      sessions.push(session);
      return session.page;
    };
    const student = await start(pupil.code);
    const owner = await start(teacher, { touch: false });
    const first = await db.forest();
    assert.equal(first.legacyPoints, 11);
    assert.ok(!fromLesson(first, old));
    assert.ok(await db.get(gradePath('old-work')));

    await nav(student, 'cards');
    await student.locator('[data-act=cardstab][data-v=lab]').click();
    assert.equal(await student.locator('#motivation-bacteria').getAttribute('aria-pressed'), 'true');
    assert.equal(await student.getByRole('heading', { name: 'Чашка Петри', exact: true }).isVisible(), true);
    await student.locator('#motivation-forest').click();
    await nav(student, 'forest');
    await scene(student).waitFor();
    assert.ok(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const legacyButton = await openPlant(student);
    await plantDialog(student).getByText(/Растение из прежнего леса/).waitFor();
    await student.keyboard.press('Escape');
    assert.equal(await legacyButton.evaluate(el => document.activeElement === el), true);

    await showCard(student, decks[0]);
    await rate(student, 1);
    assert.equal((await db.forest()).cardPoints, 0);
    await student.locator('#showbtn').click();
    await rate(student, 3);
    const savedReview = await eventually(async () => {
      const result = await db.forest();
      return result.pendingPoints === 1 && result;
    }, 'a valid card before the first homework tree becomes pending');
    assert.equal(savedReview.cardPoints, 1);
    assert.equal(savedReview.plants.filter(plant => !plant.historical).length, 0);
    await showCard(student, decks[0]);
    await rate(student, 4);
    assert.equal((await db.forest()).cardPoints, 1);

    // High test results must not make up for unchecked or uncredited written work.
    await submitQuiz(student, 'mixed-quiz', ['ель']);
    assert.equal((await db.get(subPath('mixed-quiz'))).auto, 95);
    assert.ok(!fromLesson(await db.forest(), mixed));

    await openTask(student, 'mixed-written');
    await student.locator('#ans-mixed-written').fill('Работа о смешанном лесе');
    await student.locator('[data-act=draft]').click();
    await eventually(async () => (await db.get(subPath('mixed-written')))?.status === 'draft', 'written draft is saved');
    const writtenSubmission = (fn, args) => fn === 'ph_submit_attempt' && args.p_task === 'mixed-written';
    db.fault('before', writtenSubmission);
    db.fault('before', writtenSubmission);
    await student.locator('[data-act=submit]').click();
    await student.getByText(/Проверьте связь и попробуйте ещё раз/).waitFor();
    assert.equal((await db.get(subPath('mixed-written'))).status, 'draft');
    db.fault('after', writtenSubmission);
    await student.locator('[data-act=submit]').click();
    await eventually(async () => (await db.get(subPath('mixed-written')))?.status === 'submitted', 'lost submit response did not lose answer');
    const submittedHistory = await db.rpc('ph_forest_attempts', { p_code: pupil.code, p_task: 'mixed-written', p_uid: pupil.uid });
    assert.equal(submittedHistory.length, 1);
    assert.ok(!fromLesson(await db.forest(), mixed));

    // The ordinary task form and the queue form both exercise the real grading endpoint.
    await inspectGrade(owner, db, 'mixed-written', 59.99, 'Проверь название породы', true);
    await sync(student);
    await student.getByText('На доработке', { exact: true }).last().waitFor();
    assert.ok(!fromLesson(await db.forest(), mixed));
    await student.locator('[data-act=retryattempt][data-id="mixed-written"]').click();
    await student.locator('#ans-mixed-written').fill('Исправленная работа');
    await student.locator('[data-act=submit]').click();
    await eventually(async () => (await db.get(subPath('mixed-written')))?.text === 'Исправленная работа', 'written correction uses normal submission');
    await inspectGrade(owner, db, 'mixed-written', 60, 'Точный порог');
    const planted = fromLesson(await db.forest(), mixed);
    assert.equal(planted.species, 'fir');
    assert.equal(planted.currentPct, 95);
    assert.equal(planted.complete, true);
    assert.equal(planted.growthPoints, 1);
    assert.equal((await db.forest()).pendingPoints, 0);

    const other = await start(pupil.code);
    const unrelated = await start(peer.code);
    assert.equal((await db.forest(peer.code)).plants.length, 0);
    assert.equal(await db.get(subPath('mixed-written'), peer.code), null);
    await nav(unrelated, 'tasks');
    assert.equal(await unrelated.locator('[data-id="mixed-written"]').count(), 0);
    await nav(unrelated, 'cards');
    await unrelated.locator('[data-act=cardstab][data-v=lab]').click();
    await unrelated.locator('#motivation-forest').click();
    await nav(unrelated, 'forest');
    await scene(unrelated).waitFor();
    assert.equal(await unrelated.locator('[data-forest-list]').isVisible(), false);
    await shot(scene(unrelated), 'phagi-empty', width);

    await Promise.all([showCard(student, decks[1]), showCard(other, decks[1])]);
    db.fault('after', fn => fn === 'ph_forest_card');
    await Promise.all([rate(student, 3), rate(other, 4)]);
    await eventually(async () => (await db.forest()).cardPoints === 2, 'two devices save one repeated card');
    const grown = fromLesson(await db.forest(), mixed);
    assert.equal(grown.id, planted.id);
    assert.equal(grown.growthPoints, 2);
    assert.ok(grown.size > planted.size);
    assert.equal((await db.forest(peer.code)).cardPoints, 0);

    await showCard(student, decks[2]);
    db.fault('before', fn => fn === 'ph_forest_card');
    await rate(student, 3);
    await eventually(() => db.interruptions.some(x => x.fn === 'ph_forest_card' && x.when === 'before'), 'injected card outage');
    await student.reload({ waitUntil: 'domcontentloaded' });
    await eventually(async () => (await db.forest()).cardPoints === 3, 'card outbox persists across reload');

    await submitQuiz(student, 'series-first', ['ель']);
    const firstAttempt = await db.get(subPath('series-first'));
    assert.equal(firstAttempt.auto, 59.99);
    await student.getByText('На доработке', { exact: true }).last().waitFor();
    assert.ok(!fromLesson(await db.forest(), series));
    await student.locator('[data-act=retryattempt][data-id="series-first"]').click();
    await student.locator('#ta-series-first-0').fill('ель');
    await student.locator('[data-act=submittest]').click();
    await student.locator('#dlgbox [data-dact=send]').click();
    await student.locator('.rs').waitFor();
    const selfRetry = await db.get(subPath('series-first'));
    assert.notEqual(selfRetry.updatedAt, firstAttempt.updatedAt);
    await sync(owner);
    await openTask(owner, 'series-first');
    await owner.getByText('Открыть ответы ученицы', { exact: true }).click();
    assert.ok(await owner.getByText('Первый ответ', { exact: true }).last().isVisible());
    await inspectGrade(owner, db, 'series-first', 65, 'Ручная оценка первой попытки');
    assert.equal(fromLesson(await db.forest(), series).species, 'birch');
    const seriesPlant = fromLesson(await db.forest(), series);
    // Teacher still has the explicit control to permit another attempt.
    await owner.locator('[data-act=retake][data-id="series-first"]').click();
    await owner.getByRole('button', { name: 'Разрешить', exact: true }).click();
    await eventually(async () => !(await db.get(subPath('series-first'))), 'previous submission is archived before an authorized retake');
    await sync(student);
    await submitQuiz(student, 'series-first', ['ель', 'берёза']);
    const reassessed = fromLesson(await db.forest(), series);
    assert.equal(reassessed.id, seriesPlant.id);
    assert.deepEqual(plantPosition(reassessed), plantPosition(seriesPlant));
    assert.equal(reassessed.species, 'fir');
    const archive = await db.rpc('ph_forest_attempts', { p_code: pupil.code, p_task: 'series-first', p_uid: pupil.uid });
    assert.ok(archive.some(row => row.submission.updatedAt === firstAttempt.updatedAt));
    assert.ok(archive.some(row => row.submission.updatedAt === selfRetry.updatedAt && row.reviews.some(review => review.score === 65)));
    await student.locator('[data-act=attempthistory]').click();
    await student.getByRole('heading', { name: 'История попыток' }).waitFor();
    const previousAttempt = student.locator('#dlgbox details').filter({ hasText: 'Ручная оценка первой попытки' });
    await previousAttempt.locator('summary').click();
    assert.equal(await previousAttempt.getByText('Ручная оценка первой попытки').isVisible(), true);
    await student.locator('#dlgbox [data-dact=close]').click();

    await inspectGrade(owner, db, 'series-first', 40, 'Нужна новая доработка');
    const lowered = fromLesson(await db.forest(), series);
    assert.equal(lowered.id, seriesPlant.id);
    assert.equal(lowered.species, reassessed.species);
    assert.equal(lowered.size, reassessed.size);
    assert.equal(lowered.currentPct, 40);
    assert.equal(lowered.complete, false);
    await sync(student);
    await student.getByText('На доработке', { exact: true }).last().waitFor();
    await nav(student, 'marks');
    await student.getByText(/Тест первой недели/).first().waitFor();

    await db.rpc('ph_move_calendar_event', { p_code: teacher, p_event: series, p_occurrence: day, p_from: day, p_to: movedDay });
    const moved = fromLesson(await db.forest(), series);
    assert.equal(moved.id, seriesPlant.id);
    assert.deepEqual(plantPosition(moved), plantPosition(seriesPlant));
    assert.equal(moved.day, movedDay);
    await sync(student);
    await submitQuiz(student, 'series-second', ['ель']);
    const next = fromLesson(await db.forest(), series, secondOccurrence);
    assert.equal(next.species, 'pine');
    assert.notEqual(next.id, moved.id);

    await submitWritten(student, 'neutral-written', 'Комментария достаточно');
    await inspectGrade(owner, db, 'neutral-written', null, 'Проверено текстом');
    const sprout = fromLesson(await db.forest(), neutral);
    assert.equal(sprout.complete, true);
    assert.equal(sprout.currentPct, null);
    await student.evaluate(() => S.forest.refresh());
    await nav(student, 'forest');
    await openPlant(student, sprout.id);
    await plantDialog(student).getByText('Проверено без оценки', { exact: true }).first().waitFor();
    await student.keyboard.press('Escape');
    await inspectGrade(owner, db, 'neutral-written', 85, 'Теперь с отметкой');
    const spruce = fromLesson(await db.forest(), neutral);
    assert.equal(spruce.id, sprout.id);
    assert.equal(spruce.species, 'spruce');

    const extra = await addToLesson(owner, db);
    assert.equal(fromLesson(await db.forest(), mixed).complete, false);
    assert.equal(fromLesson(await db.forest(), mixed).id, planted.id);
    await sync(student);
    await submitWritten(student, extra, 'Дополнила комплект');
    await inspectGrade(owner, db, extra, 85, 'Комплект закрыт снова');
    assert.equal(fromLesson(await db.forest(), mixed).complete, true);
    assert.equal(fromLesson(await db.forest(), mixed).id, planted.id);

    await submitWritten(student, 'standalone', 'Обычный ответ без урока');
    assert.equal((await db.get(subPath('standalone'))).status, 'submitted');
    assert.equal((await db.forest()).plants.filter(plant => !plant.historical).length, 4);

    const emptyTimed = await submitByClock(student, db, 'timed-empty');
    assert.equal(emptyTimed.auto, 0);
    assert.ok(emptyTimed.answers.every(answer => !answer));
    const partialTimed = await submitByClock(student, db, 'timed-partial', 'ель');
    assert.equal(partialTimed.auto, 95);

    const prepared = await publishFromPreparation(owner, db);
    await sync(student);
    await submitQuiz(student, prepared.taskId, ['ель']);
    const birch = fromLesson(await db.forest(), prepared.eventId);
    assert.equal(birch.species, 'birch');

    await nav(student, 'forest');
    await scene(student).waitFor();
    await checkPointer(student, birch, width === 390);
    const button = await openPlant(student, lowered.id);
    await plantDialog(student).getByText(/Нужна|текущ|40/i).first().waitFor();
    await plantDialog(student).getByText(/редкость|100/i).first().waitFor();
    await plantDialog(student).locator('[data-forest-close]').click();
    assert.equal(await button.evaluate(el => document.activeElement === el), true);
    const catalog = student.locator('[data-forest-catalog]').first();
    await catalog.locator('summary').click();
    assert.equal(await catalog.locator('svg.forest-vector-tree').count(), 5);
    const route = await openPlant(student, lowered.id);
    await plantDialog(student).locator('[data-forest-lesson]').click();
    await student.locator('#dlgbox').getByText('Еженедельное занятие', { exact: true }).waitFor();
    await student.locator('#dlgbox').getByText(/Зачтено.*0|0.*зачтено/i).first().waitFor();
    await student.keyboard.press('Escape');
    await route.waitFor({ state: 'detached' });
    await nav(student, 'forest');
    await openPlant(student, lowered.id);
    await plantDialog(student).locator('[data-forest-task="series-first"]').click();
    await student.getByRole('heading', { name: 'Тест первой недели' }).waitFor();

    const beforeClockChange = (await db.forest()).plants.map(snapshotPlant);
    await student.clock.setFixedTime(new Date(Date.now() + 90 * 86400000));
    await student.reload({ waitUntil: 'domcontentloaded' });
    await student.waitForFunction(() => S.forest?.ready);
    assert.deepEqual((await db.forest()).plants.map(snapshotPlant), beforeClockChange);
    await student.clock.setFixedTime(new Date());

    await nav(student, 'cards');
    await student.locator('[data-act=cardstab][data-v=lab]').click();
    await scene(student).waitFor();
    await shot(scene(student), 'phagi-preview', width);
    const previewButton = await openPlant(student, lowered.id);
    await plantDialog(student).getByText(/Еженедельное занятие/).first().waitFor();
    await student.keyboard.press('Escape');
    assert.equal(await previewButton.evaluate(el => document.activeElement === el), true);
    await student.locator('#motivation-bacteria').click();
    assert.equal(await student.locator('#forest-corner').isVisible(), false);
    await student.locator('#motivation-forest').click();

    if (screenshots) await capture(browser, student, db, width);
    await nav(student, 'forest');
    await checkCamera(student, width === 390);
    const fallback = await start(pupil.code, { disableWebGL: true });
    await nav(fallback, 'cards');
    await fallback.locator('[data-act=cardstab][data-v=lab]').click();
    await fallback.locator('#motivation-forest').click();
    await nav(fallback, 'forest');
    await scene(fallback).waitFor();
    assert.equal(await fallback.locator('[data-forest-stage] canvas, [data-forest-stage] image, [data-forest-stage] img').count(), 0);
    await checkPointer(fallback, birch, width === 390);
    await shot(scene(fallback), 'phagi-vector-webgl-off', width);
    assert.deepEqual(errors, []);
    assert.deepEqual(db.errors, []);
    console.log(`PASS forest workflows ${width} px (${dark ? 'dark' : 'light'}) against PostgreSQL`);
  } catch (error) {
    for (const { page } of sessions) console.error('Browser fixture',
      await page.evaluate(() => ({ role: T() ? 'teacher' : S.me?.id, view: S.view, task: S.taskId,
        toast: document.querySelector('#toast').textContent })).catch(() => page.url()));
    console.error('RPC errors', db.errors);
    console.error('Page errors', errors);
    throw error;
  } finally {
    await Promise.all(sessions.map(session => session.context.close()));
    await db.close();
  }
}

async function capture(browser, student, db, width) {
  await nav(student, 'forest');
  const phagi = scene(student);
  await phagi.waitFor();
  await shot(phagi, 'phagi', width);
  const plants = (await db.forest()).plants;
  const box = await phagi.boundingBox();
  const original = await browser.newPage({ viewport: { width, height: 895 }, reducedMotion: 'reduce' });
  try {
    await original.route('**/grove-comparison.html', route => route.fulfill({ contentType: 'text/html', body:
      '<meta charset="utf-8"><style>body{margin:0;display:grid;place-items:start center}main{overflow:hidden}</style><main></main><script src="/bamboo/js/focus-grove.js"></script>' }));
    await original.clock.setFixedTime(new Date('2026-06-18T13:15:00Z'));
    await original.goto(new URL('/grove-comparison.html', site).href);
    await original.evaluate(({ plants, width, height }) => {
      const stage = document.querySelector('main');
      stage.style.width = width + 'px';
      stage.style.height = height + 'px';
      FocusGrove.mount(stage, { plants });
    }, { plants: plants.filter(plant => !plant.historical), width: box.width, height: box.height });
    await original.locator('canvas[data-renderer]').waitFor();
    await original.waitForLoadState('networkidle');
    await shot(original.locator('canvas'), 'zov-lesa-same-plants', width);
  } finally {
    await original.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PHAGI_CHROME,
    args: ['--enable-unsafe-swiftshader'] });
  try {
    const sizes = process.env.PHAGI_FOREST_TEST_WIDTH ? [Number(process.env.PHAGI_FOREST_TEST_WIDTH)] : [390, 1180];
    for (const width of sizes) await check(browser, width, width === 390);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
