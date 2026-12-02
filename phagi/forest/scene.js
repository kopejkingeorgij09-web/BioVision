window.PhagiForest = (() => {
  'use strict';

  const LEAF = '<path d="M20 4c-8 0-14 4-14 10a5 5 0 0 0 5 5c6 0 10-6 9-15ZM4 21c3-5 7-9 12-12"/>';
  const TREES = '<path d="m7 3 5 8H9l4 6H2l4-6H3l4-8Zm0 14v4m11-16 4 7h-2l3 5h-8m3 0v4"/>';
  const PETRI = '<circle cx="12" cy="12" r="9"/><path d="M8 9h.01m7 5h.01M9 16h.01m7-8h.01"/>';
  const icon = paths => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
  const POINTS_PER_PLANT = 8;
  const spots = [
    [34,78], [67,78], [51,69], [19,65], [46,88], [82,67],
    [24,87], [69,62], [15,76], [75,88], [43,64], [60,91],
    [89,78], [41,77], [55,83], [59,65], [31,67], [79,73],
    [13,88], [48,61], [66,86], [34,92], [54,74], [83,87],
    [24,72], [89,70], [53,93], [72,72], [31,82], [92,88]
  ];
  const PLANT_ORDER = ['spruce','pine','birch','spruce','flowers','pine','oak','spruce',
    'pine','rowan','spruce','flowers','pine','birch','oak','pine'];
  const PLANTS = {
    spruce: { name: 'Ель', size: 1.05 },
    pine: { name: 'Сосна', size: 1.17 },
    birch: { name: 'Берёза', size: 1 },
    oak: { name: 'Дуб', size: .83 },
    rowan: { name: 'Рябина', size: .69 },
    flowers: { name: 'Лесные цветы', size: .29 },
    fir: { name: 'Пихта' },
    sprout: { name: 'Росток' }
  };
  const SPECIES = {
    birch: { rarity: 'Обычная', threshold: 60, range: 'От 60%, ниже 70%' },
    pine: { rarity: 'Необычная', threshold: 70, range: 'От 70%, ниже 80%' },
    spruce: { rarity: 'Редкая', threshold: 80, range: 'От 80%, ниже 90%' },
    fir: { rarity: 'Очень редкая', threshold: 90, range: 'От 90 до 100% включительно' }
  };
  const SOURCE = {
    test: 'Тесты', written: 'Письменные работы', ungraded: 'Проверено без оценки',
    auto: 'Автопроверка', teacher: 'Оценка учителя'
  };
  const STATUS = {
    passed: 'Зачтено', revision: 'На доработке', pending: 'На проверке', assigned: 'Ожидает сдачи'
  };
  const number = new Intl.NumberFormat('ru-RU');
  const plural = new Intl.PluralRules('ru-RU');
  const plantsWord = {one:'растение',few:'растения',many:'растений'};
  const pointsWord = {one:'балл',few:'балла',many:'баллов'};
  const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const calendar = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', year:'numeric', timeZone:'UTC'});
  const format = n => number.format(n);
  const pct = n => percent.format(Number(n)) + '%';
  const date = day => {
    const value = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(day) : NaN;
    return Number.isFinite(value) ? calendar.format(value) : '';
  };
  const portrait = (type, context) => {
    const species = Object.hasOwn(PLANTS, type) ? type : 'sprout';
    return window.PhagiVectorTrees.svg(species, 'phagi-' + context + '-' + species);
  };
  const html = value => String(value ?? '').replace(/[&<>"']/g, c => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]
  ));
  const plantName = plant => PLANTS[plant.species]?.name || PLANTS.sprout.name;
  const rarityName = plant => plant.legacy ? 'Прежний лес' : SPECIES[plant.species]?.rarity || 'Нейтральный росток';

  function legacyPlants(points) {
    return Array.from({length:Math.ceil(points / POINTS_PER_PLANT)}, (_, index) => {
      const plot = Math.floor(index / spots.length), slot = index % spots.length;
      const [oldX,oldY] = spots[slot], species = PLANT_ORDER[slot % PLANT_ORDER.length];
      const growth = .56 + .44 * Math.min(1, (points-index*POINTS_PER_PLANT)/POINTS_PER_PLANT);
      const oldSize = ((oldY-60)*.64+17) * PLANTS[species].size * growth * (1+((slot*13)%7-3)*.035);
      const x = ((plot%2 ? 100-oldX : oldX)-51)*.18, depth = (oldY-73)*.29;
      // Preserve the placement grid of each former clearing from the default camera.
      const offset = Math.sqrt(plot)*10, heading = plot*2.399963;
      return {id:'legacy-'+index,legacy:true,species,
        size:Math.max(.26,oldSize*.042),x:-.89*x-.454*depth+Math.cos(heading)*offset,
        z:.454*x-.89*depth+Math.sin(heading)*offset};
    });
  }

  function controls(mode) {
    return '<div class="forest-modes" role="group" aria-label="Режим мотивации">' +
      '<button id="motivation-bacteria" type="button" data-act="motivation" data-mode="bacteria" aria-pressed="' +
      (mode==='bacteria') + '">' + icon(PETRI) + 'Бактерии</button>' +
      '<button id="motivation-forest" type="button" data-act="motivation" data-mode="forest" aria-pressed="' +
      (mode==='forest') + '">' + icon(TREES) + 'Лес</button></div>';
  }

  function catalog() {
    return '<details class="forest-catalog" data-k="forest-catalog" data-forest-catalog><summary>Растения и редкость</summary><ul>' +
      Object.entries(SPECIES).map(([species, info]) =>
        '<li>' + portrait(species, 'catalog') +
        '<span><strong>' + PLANTS[species].name + '</strong><span class="forest-rarity" data-species="' + species + '">' +
        info.rarity + '</span><small>' + info.range + '</small></span></li>'
      ).join('') + '<li>' + portrait('sprout', 'catalog') + '<span><strong>Росток</strong>' +
      '<span class="forest-rarity">Нейтральный</span><small>Проверено без оценки</small></span></li></ul></details>';
  }

  function render(_progress, _selected = 0, compact = false) {
    const heading = compact ? '<h2>Мой лес</h2>' : '<h1>Мой лес</h1>';
    return '<section class="forest-page' + (compact ? ' forest-page-compact' : '') + '" data-forest-page>' +
      '<div class="forest-scene">' +
        '<div class="forest-landscape" data-forest-stage></div>' +
        '<div class="forest-heading"><div>' + heading + '<p data-forest-age></p></div>' +
          '<div class="forest-score">' + icon(LEAF) + '<span data-forest-score>…</span></div></div>' +
        '<span class="forest-tooltip" role="tooltip" hidden></span>' +
        '<div class="forest-camera">' +
          '<label title="Масштаб леса"><span aria-hidden="true">−</span><input type="range" min="0" max="100" step="1" ' +
            'aria-label="Масштаб леса" data-forest-zoom><span aria-hidden="true">+</span></label>' +
          '<button type="button" data-forest-expand aria-label="Развернуть сцену" aria-pressed="false" title="Развернуть сцену">' +
            icon('<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11 0h5v-5"/>') + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="forest-caption"><p class="forest-hint" data-forest-hint role="status"></p>' + (compact ?
        '<button class="btn ghost sm" type="button" data-act="go" data-v="forest">Открыть лес <span aria-hidden="true">→</span></button>' : '') + '</div>' +
      '<details class="forest-list" data-k="forest-list-' + (compact ? 'preview' : 'full') +
        '" data-forest-list hidden><summary>Растения в лесу <small data-forest-total></small></summary><ul></ul></details>' +
      (compact ? '' : catalog() + '<div class="forest-links">' +
      '<button class="btn" type="button" data-act="go" data-v="cards">К карточкам</button>' +
      '<button class="btn ghost" type="button" data-act="go" data-v="tasks">К заданиям</button></div>') +
    '</section>';
  }

  function taskResults(plant, canOpen) {
    if (!plant.tasks?.length) return '';
    return '<h3>Комплект ДЗ</h3><ul class="forest-task-list">' + plant.tasks.map(task => {
      const title = html(task.title || 'Задание');
      const name = canOpen
        ? '<button type="button" data-forest-task="' + html(task.id) + '">' + title + '</button>' : '<strong>' + title + '</strong>';
      const grade = task.score != null && Number(task.max) > 0
        ? ' · ' + format(task.score) + ' из ' + format(task.max) : '';
      const source = task.source ? ' · ' + html(SOURCE[task.source]) : '';
      return '<li>' + name + '<small>' + html(STATUS[task.status] || '') + grade + source + '</small></li>';
    }).join('') + '</ul>';
  }

  function details(plant, actions) {
    const row = (label, value) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>';
    const when = date(plant.day), kind = SPECIES[plant.species];
    const current = plant.currentPct, awarded = plant.awardPct;
    const whenAwarded = awarded != null && (current == null || Number(current) !== Number(awarded));
    const lesson = actions.onLesson && plant.eventId
      ? '<button class="btn ghost sm" type="button" data-forest-lesson>Открыть занятие</button>' : '';
    let content;
    if (plant.legacy) {
      content = '<p>Растение из прежнего леса, выращено на накопленные баллы.</p>';
    } else {
      const score = current == null ? (plant.complete ? 'Проверено без оценки' : 'Комплект в работе') : pct(current);
      content = '<p class="forest-lesson-name">' + html(plant.title || 'Занятие') + (when ? '<small>' + when + '</small>' : '') + '</p>' + lesson +
        '<dl class="forest-facts">' +
        row('Текущий результат', score) +
        (plant.source && plant.source !== 'ungraded' ? row('Источник результата', html(SOURCE[plant.source])) : '') +
        (!plant.complete && current != null ? row('Комплект', 'В работе') : '') +
        (whenAwarded ? row('Результат при получении редкости', pct(awarded)) : '') +
        row('Порог породы', kind ? kind.threshold + '%' : 'Проверено без оценки') +
        row('Рост от повторений', format(plant.growthPoints ?? 0) + ' ' + (pointsWord[plural.select(plant.growthPoints ?? 0)] || 'баллов') +
          (plant.growthAdded > 0 ? ' · +' + pct(plant.growthAdded * 100) + ' от размера взрослого дерева' : '')) +
        '</dl>' + taskResults(plant, Boolean(actions.onTask));
    }
    return '<div class="forest-dialog-head">' + portrait(plant.species, 'dialog') + '<div><h2 id="forest-plant-title">' +
      plantName(plant) + '</h2><span class="forest-rarity" data-species="' + html(plant.species) + '">' + rarityName(plant) +
      '</span></div><button class="btn ghost sm" type="button" data-forest-close autofocus>Закрыть</button></div>' + content;
  }

  let active;
  const cameras = new WeakMap();

  function closePlant(state, restore = true) {
    const target = restore ? state.returnTo : null;
    state.selected = null;
    state.returnTo = null;
    state.dialog.close();
    if (target?.isConnected) target.focus({preventScroll:true});
  }
  function showPlant(state, id, returnTo) {
    const plant = state.plants.get(id);
    if (!plant) return;
    state.selected = id;
    state.returnTo = returnTo;
    if (!state.dialog) {
      const dialog = document.createElement('dialog');
      dialog.id = 'forest-plant-dialog';
      dialog.className = 'forest-plant-dialog';
      dialog.setAttribute('aria-labelledby', 'forest-plant-title');
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        closePlant(state);
      });
      let backdropPointer = false;
      dialog.addEventListener('pointerdown', event => {
        const rect = dialog.getBoundingClientRect();
        backdropPointer = event.target === dialog &&
          (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom);
      });
      dialog.addEventListener('click', event => {
        if (event.target === dialog && backdropPointer) { backdropPointer = false;closePlant(state);return; }
        if (event.target.closest('[data-forest-close]')) { closePlant(state);return; }
        const task = event.target.closest('[data-forest-task]');
        if (task || event.target.closest('[data-forest-lesson]')) {
          const selected = state.plants.get(state.selected);
          closePlant(state, false);
          if (task) state.actions.onTask?.(task.dataset.forestTask);
          else state.actions.onLesson?.(selected);
        }
      });
      document.body.append(dialog);
      state.dialog = dialog;
    }
    state.detailSignature = details(plant, state.actions);
    state.dialog.innerHTML = state.detailSignature;
    state.tooltip.hidden = true;
    returnTo?.focus({preventScroll:true});
    state.dialog.showModal();
  }

  function expand(state, expanded) {
    state.expanded = expanded;
    state.stage.parentElement.classList.toggle('forest-scene-expanded', expanded);
    document.body.classList.toggle('forest-scene-open', expanded);
    const label = expanded ? 'Свернуть сцену' : 'Развернуть сцену';
    state.expand.setAttribute('aria-pressed', String(expanded));
    state.expand.setAttribute('aria-label', label);
    state.expand.title = label;
    state.expand.innerHTML = expanded
      ? icon('<path d="M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5"/>')
      : icon('<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>');
  }

  function attach(page) {
    const stage = page.querySelector('[data-forest-stage]');
    const state = {page,stage,plants:new Map(),actions:{}, zoom:page.querySelector('[data-forest-zoom]'),
      expand:page.querySelector('[data-forest-expand]'),tooltip:page.querySelector('.forest-tooltip'),
      list:page.querySelector('[data-forest-list]'), abort:new AbortController()};
    const options = {signal:state.abort.signal};
    state.zoom.addEventListener('input', () => state.grove?.setZoom(Number(state.zoom.value)), options);
    state.expand.addEventListener('click', () => expand(state, !state.expanded), options);
    state.list.addEventListener('click', event => {
      const button = event.target.closest('[data-forest-plant]');
      if (button) showPlant(state, button.dataset.forestPlant, button);
    }, options);
    document.addEventListener('keydown', event => {
      if (!state.expanded || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        expand(state, false);
        state.expand.focus();
      }
      if (event.key !== 'Tab') return;
      const controls = [state.stage.querySelector('svg[data-renderer]'),state.zoom,state.expand];
      if (!state.list.hidden) {
        controls.push(state.list.querySelector('summary'));
        if (state.list.open) controls.push(...state.list.querySelectorAll('button'));
      }
      const focusable = controls.filter(Boolean),index = focusable.indexOf(document.activeElement);
      const next = index < 0 ? (event.shiftKey ? focusable.length-1 : 0)
        : (index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
      event.preventDefault();
      focusable[next]?.focus();

    }, {capture:true,...options});
    return state;
  }

  function updateList(state, plants) {
    const list = state.list.querySelector('ul');
    const focused = document.activeElement?.dataset.forestPlant;
    list.innerHTML = plants.map(plant => '<li><button type="button" data-forest-plant="' + html(plant.id) + '">' +
      '<strong>' + plantName(plant) + ' · ' + rarityName(plant) + '</strong><small>' +
      html(plant.legacy ? 'Прежний лес' : [plant.title || 'Занятие',date(plant.day)].filter(Boolean).join(' · ')) +
      '</small></button></li>').join('');
    state.list.hidden = !plants.length;
    if (focused != null) {
      const button = [...list.querySelectorAll('button')].find(item => item.dataset.forestPlant === focused);
      button?.focus({preventScroll:true});
    }
    if (state.returnTo?.hasAttribute('data-forest-plant')) {
      state.returnTo = [...list.querySelectorAll('button')].find(item => item.dataset.forestPlant === state.selected);
    }
  }

  function sync(root, progress, actions) {
    const page = root.querySelector('[data-forest-page]');
    if (active && (active.page !== page || active.progress !== progress)) {
      if (active.expanded) expand(active, false);
      const camera = active.grove?.getCamera();
      if (camera) cameras.set(active.progress,camera);
      active.grove?.destroy();
      active.abort.abort();
      active.dialog?.remove();
      active = null;
    }
    if (!page || !progress) return;
    const state = active ||= attach(page);
    state.progress = progress;
    state.actions = actions || {};
    const legacy = Math.max(0, Number(progress.legacyPoints) || 0);
    const {ready,error} = progress;
    const pending = Number(progress.pendingPoints) || 0;
    const points = Math.max(0, Number(progress.points) || 0);
    const awarded = Array.isArray(progress.plants) ? progress.plants : [];
    const previous = state.modelInput;
    if (previous?.awarded === awarded && previous.legacy === legacy && previous.ready === ready &&
        previous.pending === pending && previous.points === points && previous.error === error && previous.actions === actions) return;
    state.modelInput = {awarded,legacy,ready,pending,points,error,actions};
    if (state.legacyCache?.points !== legacy) state.legacyCache = {points:legacy,plants:legacyPlants(legacy)};
    const plants = [...state.legacyCache.plants,...awarded];
    state.plants = new Map(plants.map(plant=>[String(plant.id),plant]));
    const count = plants.length;
    const age = count === 0 ? 'Пустая поляна' : count < 8 ? 'Молодая роща' : 'Лесная поляна';
    page.querySelector('[data-forest-age]').textContent = ready ? age : '';
    const score = page.querySelector('[data-forest-score]');
    score.textContent = ready ? format(points) + ' ' + (pointsWord[plural.select(points)] || 'баллов') : '…';
    page.querySelector('[data-forest-total]').textContent = ready && count
      ? format(count) + ' ' + (plantsWord[plural.select(count)] || 'растений') : '';
    const hint = !ready ? (error ? 'Не удалось загрузить лес. Проверьте подключение к интернету.' : 'Загружаем лес…')
      : !awarded.length ? 'Первое дерево вырастет, когда все обязательные задания к одному занятию зачтены.'
      : 'Повторяйте карточки, чтобы растить последнее дерево, у которого есть запас роста.';
    page.querySelector('[data-forest-hint]').textContent = hint + (pending
      ? ' В запасе ' + format(pending) + ' ' + (pointsWord[plural.select(pending)] || 'баллов') + ' за повторения.' : '') + (ready && error ? ' Не удалось обновить лес.' : '');
    const key = JSON.stringify(plants.map(p=>[p.id,p.species,p.day,p.title,p.legacy]));
    if (key !== state.listKey) {
      state.listKey = key;
      updateList(state,plants);
    }
    const selected = state.plants.get(state.selected);
    if (state.dialog?.open && !selected) closePlant(state);
    if (state.dialog?.open && selected) {
      const body = details(selected, state.actions);
      if (body !== state.detailSignature) {
        const focused = document.activeElement?.dataset.forestTask;
        state.detailSignature = body;
        state.dialog.innerHTML = body;
        const buttons = [...state.dialog.querySelectorAll('[data-forest-task]')];
        (buttons.find(button => button.dataset.forestTask === focused) || state.dialog.querySelector('[data-forest-close]'))?.focus();
      }
    }
    const model = {plants};
    if (state.grove) { state.grove.update(model);return; }
    if (!window.PhagiVectorGrove) return;
    state.grove = window.PhagiVectorGrove.mount(state.stage, model, value => {state.zoom.value = value;}, {
      camera:cameras.get(progress),
      label:'Мой лес. Стрелки поворачивают камеру, плюс и минус меняют масштаб. Подробности доступны в списке растений.',
      onPlantHover(id,event) {
        const plant = state.plants.get(id);
        state.stage.style.cursor = plant ? 'pointer' : '';
        state.tooltip.hidden = !plant;
        if (!plant || !event) return;
        const current = plant.currentPct != null ? pct(plant.currentPct) : '';
        const origin = plant.legacy ? '' : plant.title;
        state.tooltip.textContent = [plantName(plant),rarityName(plant),current,origin].filter(Boolean).join(' · ');
        const rect = state.stage.getBoundingClientRect();
        state.tooltip.style.left = Math.max(6, Math.min(event.clientX-rect.left+10, rect.width-state.tooltip.offsetWidth-6)) + 'px';
        state.tooltip.style.top = Math.max(6, event.clientY-rect.top-state.tooltip.offsetHeight-9) + 'px';
      },
      onPlantSelect(id,scene) {showPlant(state,id,scene);}
    });
  }

  function project(id) { return active?.grove?.project(id); }

  function corner(progress) {
    const root = document.getElementById('forest-corner');
    const active = progress?.mode === 'forest';
    root.hidden = !active;
    if (!active) return;
    const value = progress.ready ? format(progress.points) : '…';
    const button = root.querySelector('button');
    const total = button.querySelector('b');
    if (total.textContent !== value) {
      total.textContent = value;
      button.setAttribute('aria-label', `Мой лес, баллы ${value}`);
    }
  }

  let noticeTimer;
  function reward(points, origin) {
    const root = document.getElementById('forest-corner');
    const target = root.querySelector('button');
    const notice = root.querySelector('[role="status"]');
    const end = target.getBoundingClientRect();
    if (root.hidden || !end.width) return;
    const targetX = end.left+end.width/2;
    const targetY = end.top+end.height/2;
    const say = () => {
      notice.textContent = `+${points} · лес тебя не забудет!`;
      notice.classList.add('forest-notice-visible');
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        notice.classList.remove('forest-notice-visible');
        notice.textContent = '';
      }, 2650);
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !target.animate) {
      say();
      return;
    }
    const x = Math.max(42, Math.min(innerWidth-42, origin ? origin.left+origin.width/2 : innerWidth*.5));
    const y = Math.max(50, Math.min(innerHeight-55, origin ? origin.top+origin.height/2 : innerHeight*.57));
    const dx = targetX-x, dy = targetY-y;
    const token = document.createElement('span');
    token.className = 'forest-flight';
    token.setAttribute('aria-hidden', 'true');
    token.innerHTML = `${icon(LEAF)}<b>+${points}</b>`;
    token.style.left = x+'px';
    token.style.top = y+'px';
    document.body.append(token);
    const a = token.animate([
      { transform: 'translate(-50%,-50%) scale(.65)', opacity: 0 },
      { transform: 'translate(-50%,-50%) translateY(-19px) scale(1.1)', opacity: 1, offset: .23 },
      { transform: `translate(-50%,-50%) translate(${dx*.56}px,${dy*.48-45}px) scale(.9)`, opacity: 1, offset: .58 },
      { transform: `translate(-50%,-50%) translate(${dx}px,${dy}px) scale(.23)`, opacity: .18 }
    ], { duration: 720, easing: 'cubic-bezier(.18,.66,.36,1)', fill: 'both' });
    a.onfinish = () => {
      token.remove();
      if (root.hidden) return;
      target.animate([{ transform:'scale(1)' }, { transform:'scale(1.1)' }, { transform:'scale(1)' }], { duration:270 });
      say();
    };
  }

  return { TREES, controls, render, sync, project, corner, reward };
})();
