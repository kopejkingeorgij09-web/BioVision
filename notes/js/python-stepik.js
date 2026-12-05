import { button, element } from './text.js';

const tags = new Set(('article section div span p h1 h2 h3 h4 h5 h6 pre code em i strong b u s del strike mark small sub sup br hr ' +
  'blockquote ul ol li dl dt dd figure figcaption table caption thead tbody tfoot tr th td details summary kbd samp').split(' '));
const drop = new Set('script style noscript base link meta object embed form button input select textarea template svg'.split(' '));
const defined = value => typeof value === 'string';
const list = value => Array.isArray(value) ? value : [];
function webUrl(value, imagesOnly = false) {
  if (!defined(value) || !value.trim()) return null;
  try {
    const url = new URL(value, 'https://stepik.org/');
    return (url.protocol === 'https:' || !imagesOnly && url.protocol === 'http:') && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function link(value, label) {
  const mail = typeof value === 'string' && /^mailto:[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(value);
  const url = mail ? value : webUrl(value);
  if (!url) return element('span', label);
  const a = element('a', label); a.href = url; a.rel = 'noopener noreferrer'; a.target = '_blank'; return a;
}
function math(source, displayMode) {
  const output = element(displayMode ? 'div' : 'span', source, 'formula');
  try { window.katex?.render(source, output, { displayMode, throwOnError: false, trust: false }); }
  catch { output.textContent = source; }
  return output;
}
function richText(source, parseMath) {
  if (!parseMath) return document.createTextNode(source);
  const fragment = document.createDocumentFragment();
  const formulas = /\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let start = 0;
  for (const match of source.matchAll(formulas)) {
    fragment.append(source.slice(start, match.index), math(match[1] ?? match[2] ?? match[3] ?? match[4], match[1] !== undefined || match[3] !== undefined));
    start = match.index + match[0].length;
  }
  fragment.append(source.slice(start)); return fragment;
}
function mime(file) {
  const type = String(file.mime || file.type || '').toLowerCase();
  if (/^image\/(?:png|jpeg|gif|webp|svg\+xml|avif|bmp)$/.test(type)) return type;
  const ext = file.name.split('.').pop().toLowerCase();
  return { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', avif:'image/avif', bmp:'image/bmp' }[ext];
}
export function stepikImages(getFiles, readSavedFile, readStepikVideo) {
  const pending = new Map(), movies = new Map(), blobs = new Set(); let closed = false;
  function show(img, original, mapping) {
    const url = webUrl(original, true);
    if (!url) return;
    const name = mapping && Object.hasOwn(mapping, original) ? mapping[original] : null;
    const file = name && readSavedFile && getFiles().find(entry => entry.name === name);
    if (!file || !mime(file)) { img.src = url; return; }
    if (!pending.has(file.id)) {
      pending.set(file.id, Promise.resolve().then(() => readSavedFile(file.id)).then(bytes => {
        if (closed) return null;
        const src = URL.createObjectURL(new Blob([bytes], { type: mime(file) }));
        blobs.add(src); return src;
      }).catch(() => { pending.delete(file.id); return null; }));
    }
    pending.get(file.id).then(src => { if (!closed) img.src = src || url; });
  }
  function showVideo(player, original, filename) {
    const remote = webUrl(original, true);
    if (!filename || !readStepikVideo) { if (remote) player.src = remote; return; }
    if (!movies.has(filename)) {
      movies.set(filename, Promise.resolve().then(() => readStepikVideo(filename)).then(blob => {
        if (closed || !(blob instanceof Blob)) return null;
        const url = URL.createObjectURL(blob);
        blobs.add(url); return url;
      }).catch(() => { movies.delete(filename); return null; }));
    }
    movies.get(filename).then(local => {
      if (closed) return;
      if (local && remote) player.addEventListener('error', () => { if (!closed) player.src = remote; }, {once:true});
      if (local || remote) player.src = local || remote;
    });
  }
  return { show, showVideo, close() {
    closed = true;
    for (const url of blobs) URL.revokeObjectURL(url);
    blobs.clear(); pending.clear(); movies.clear();
  } };
}
const courseMap = 'https://yandex.ru/map-widget/v1/?um=constructor%3Aa05083973771fa7ce711203f7e9b42b6ad2c451e5d5f16cced50c287bb910c2e&source=constructor';

function interactive(original) {
  const href = webUrl(original, true);
  const sorting = href === 'https://airtucha.github.io/SortVis/';
  const map = href === courseMap;
  const external = link(original, 'Открыть материал отдельно');
  // Android's addJavascriptInterface is visible in every frame. Keep external documents out of that WebView.
  if ((!sorting && !map) || window.NotesAndroid || new URL(href).origin === location.origin) return external;
  const group = element('div', undefined, 'py-stepik-interactive');
  let frame;
  const control = button('Запустить интерактив', () => {
    if (frame) { frame.remove(); frame = null; }
    else {
      frame = element('iframe'); frame.title = sorting ? 'SortVis — визуализация сортировки' : 'Карта курса';
      frame.setAttribute('sandbox', map ? 'allow-scripts allow-same-origin' : 'allow-scripts');
      frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'; autoplay 'none'");
      frame.referrerPolicy = 'no-referrer'; frame.src = href; group.append(frame);
    }
    control.textContent = frame ? 'Закрыть интерактив' : 'Запустить интерактив';
    control.setAttribute('aria-expanded', String(Boolean(frame)));
  });
  control.setAttribute('aria-expanded','false');
  group.append(control, external);
  return group;
}
function html(source, showImage, images, linkOnlyImages = []) {
  const parsed = document.createElement('template'); parsed.innerHTML = defined(source) ? source : '';
  const safeColor = /^(?:#[\da-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\))$/i;
  const relativeColor = /^(?:inherit|initial|unset|revert|currentcolor|transparent)$/i;
  function children(node, target, parseMath, sourceBackground = false) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) { target.append(richText(child.data, parseMath)); continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const name = child.localName;
      if (drop.has(name)) continue;
      if (child.classList.contains('katex') || name === 'math') {
        const tex = child.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
        if (tex) { target.append(math(tex, false)); continue; }
      }
      if (name === 'iframe' || name === 'video' || name === 'audio') {
        const url = child.getAttribute('src') || child.querySelector('source')?.getAttribute('src');
        if (webUrl(url)) target.append(name === 'iframe' ? interactive(url) : link(url, child.getAttribute('title') || 'Открыть запись'));
        continue;
      }
      if (name === 'img') {
        const original = child.getAttribute('src'), url = webUrl(original,true);
        if (!url) continue;
        if (new URL(url).hostname === 'mail.google.com' || list(linkOnlyImages).includes(original) || list(linkOnlyImages).includes(url)) {
          target.append(link(url,child.getAttribute('alt') || 'Открыть исходное изображение'));
          continue;
        }
        const image = element('img'); image.alt = child.getAttribute('alt') || ''; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer';
        for (const k of ['width','height']) if (/^[1-9]\d{0,3}$/.test(child.getAttribute(k) || '')) image.setAttribute(k, child.getAttribute(k));
        showImage(image, child.getAttribute('src'), images); target.append(image); continue;
      }
      if (!tags.has(name) && name !== 'a') { children(child, target, parseMath, sourceBackground); continue; }
      const node = name === 'a' ? link(child.getAttribute('href')) : element(name);
      const align = child.style?.textAlign || child.getAttribute('align');
      if (['left','right','center','justify'].includes(align)) node.style.textAlign = align;
      const color = child.style?.color;
      const background = child.style?.backgroundColor;
      if (background && safeColor.test(background)) node.style.backgroundColor = background;
      const hasBackground = sourceBackground || Boolean(node.style.backgroundColor && !relativeColor.test(background) &&
        !/^rgba\([^)]*,\s*0(?:\.0+)?\)$/i.test(background));
      if (color && safeColor.test(color)) {
        node.style.color = color;
        if (!hasBackground && !relativeColor.test(color) && !/^rgba\(/i.test(color)) {
          // Light themes keep the source color. Dark themes mix it with the editor's light text.
          node.style.color = 'color-mix(in srgb, ' + color + ' 35%, var(--dark-ink-fallback, ' + color + '))';
        }
      }
      if (name === 'td' || name === 'th') for (const k of ['rowspan','colspan']) {
        const v = child.getAttribute(k); if (/^[1-9]\d?$/.test(v || '')) node.setAttribute(k,v);
      }
      if (name === 'ol' && /^-?\d{1,5}$/.test(child.getAttribute('start') || '')) node.start = Number(child.getAttribute('start'));
      children(child,node,parseMath && name !== 'code' && name !== 'pre',hasBackground); target.append(node);
    }
  }
  const fragment = document.createDocumentFragment(); children(parsed.content, fragment, true); return fragment;
}
function plainLabel(markup) {
  const template = document.createElement('template'); template.innerHTML = defined(markup) ? markup : '';
  return template.content.textContent.trim();
}
function selectIndex(labels, value, onChange, description) {
  const sel = element('select'); sel.setAttribute('aria-label',description);
  sel.append(new Option('—', ''));
  labels.forEach((v,i) => sel.append(new Option(v,String(i))));
  sel.value = Number.isInteger(value) ? String(value) : '';
  sel.onchange = () => onChange(sel.value === '' ? null : Number(sel.value));
  return sel;
}
function widgetControls(w, initial, render, save) {
  const box = element('fieldset', undefined, 'py-stepik-draft');
  box.append(element('legend','Черновик ответа'));
  let answer = initial;
  function set(value) { answer = value; save(value); }
  function at(i, value) { const result = Array.from(list(answer)); result[i] = value; set(result); }
  function labeled(field, material) { const label = element('label'); label.append(field,render(material)); return label; }
  function check(type, yes, change) { const f = element('input'); f.type = type; f.checked = yes; f.onchange = change; return f; }
  const group = crypto.randomUUID();
  if (w.availability === 'original_only') return null;
  if (w.type === 'choice') {
    for (const [i,opt] of list(w.options).entries()) {
      const field = check(w.is_multiple_choice ? 'checkbox' : 'radio', w.is_multiple_choice ? list(answer).includes(i) : answer === i, () => {
        if (!w.is_multiple_choice) set(i);
        else set(field.checked ? [...new Set([...list(answer),i])] : list(answer).filter(n => n !== i));
      });
      field.name = group; box.append(labeled(field,opt));
    }
  } else if (w.type === 'matching') {
    const left = list(w.left), right = list(w.right);
    const choices = element('ol');
    right.forEach(label => { const li = element('li'); li.append(render(label)); choices.append(li); });
    box.append(choices);
    const labels = right.map((v,j) => (j+1)+'. '+plainLabel(v));
    const selectors = [];
    left.forEach((label,i) => {
      const field = selectIndex(labels,list(answer)[i],value => {
        const next = Array.from(list(answer));
        if (value !== null) {
          // A right-hand card can occupy one position. Selecting a taken card swaps the two positions.
          let replacement = next[i] ?? null;
          for (let j=0; j<next.length; j++) if (j !== i && next[j] === value) {
            next[j] = replacement;
            if (selectors[j]) selectors[j].value = replacement === null ? '' : String(replacement);
            replacement = null;
          }
        }
        next[i] = value;
        set(next);
      }, 'Соответствие для '+(i+1));
      selectors.push(field);
      const row = element('label'); row.append(render(label),field); box.append(row);
    });
  } else if (w.type === 'table') {
    const table = element('table'), cols = list(w.columns), header = element('tr'), title = element('th');
    title.append(render(w.description || '')); header.append(title);
    cols.forEach(label => { const th = element('th'); th.append(render(label)); header.append(th); }); table.append(header);
    list(w.rows).forEach((label,i) => {
      const tr = element('tr'), name = element('th'); name.append(render(label)); tr.append(name);
      cols.forEach((col,j) => {
        const td = element('td'), field = check(w.is_checkbox ? 'checkbox' : 'radio', w.is_checkbox ? list(list(answer)[i]).includes(j) : list(answer)[i] === j, () => {
          const values = list(list(answer)[i]); at(i,w.is_checkbox ? (field.checked ? [...values,j] : values.filter(v => v !== j)) : j);
        });
        field.name = group+'-'+i; field.setAttribute('aria-label',plainLabel(label)+' · '+plainLabel(col)); td.append(field); tr.append(td);
      });
      table.append(tr);
    });
    box.append(table);
  } else if (w.type === 'fill-blanks') {
    const parts = list(w.components);
    const lineBreak = part => part.type === 'text' && defined(part.text) && /^<br\s*\/?>$/i.test(part.text.trim());
    const matrix = parts.some(lineBreak) && parts.every(part => part.type === 'input' || lineBreak(part));
    let row, rowNumber = 1, column = 0, blank = 0;
    parts.forEach((part,i) => {
      if (part.type === 'text') {
        if (matrix) { row = null; rowNumber++; column = 0; }
        else box.append(render(part.text));
        return;
      }
      blank++;
      if (matrix && !row) {
        row = element('div', undefined, 'py-stepik-matrix-row');
        box.append(row);
      }
      const label = matrix ? 'Строка '+rowNumber+', столбец '+(++column) : 'Пропуск '+blank;
      let field;
      if (Array.isArray(part.options) && part.options.length) {
        field = selectIndex(part.options.map(plainLabel),list(answer)[i],v => at(i,v),label);
      } else {
        field=element('input'); field.type='text'; field.setAttribute('aria-label',label);
        field.value=list(answer)[i] ?? ''; field.oninput=() => at(i,field.value);
      }
      (row || box).append(field);
    });
  } else if (w.type === 'sorting') {
    const options=list(w.options), ordered=element('ol'); box.append(ordered);
    function draw() {
      const values=list(answer);
      const order=values.length === options.length && new Set(values).size === options.length && values.every(v => Number.isInteger(v) && v >= 0 && v < options.length) ? values : options.map((_,i) => i);
      ordered.replaceChildren();
      order.forEach((v,i) => {
        const li=element('li'); li.append(render(options[v]));
        for (const [label,step] of [['Выше',-1],['Ниже',1]]) {
          const target=i+step;
          const control=button(label,() => { const next=[...order]; [next[i],next[target]]=[next[target],next[i]]; set(next); draw(); });
          control.disabled=target<0 || target>=order.length; li.append(control);
        }
        ordered.append(li);
      });
    }
    draw();
  } else if (w.type === 'string' || w.type === 'number') {
    const field = element(w.type === 'number' ? 'input' : 'textarea');
    field.setAttribute('aria-label',w.type === 'number' ? 'Числовой ответ' : 'Текстовый ответ');
    if (w.type === 'number') field.inputMode='decimal';
    field.value = defined(answer) ? answer : ''; field.oninput = () => set(field.value); box.append(field);
  } else return null;
  return box;
}


function hasPublicResources(info) {
  return list(info.public_resources).some(resource => webUrl(resource?.url));
}

export function requiresSolutionPractice(spec) {
  const info = spec?.solutions;
  return Boolean(info && (info.technicalSubmission === true || spec.type === 'code' && info.available !== true
    && hasPublicResources(info)));
}

function solutionSources(spec, render, practice) {
  const info = spec.solutions;
  const box = element('section', undefined, 'py-stepik-solutions');
  if (requiresSolutionPractice(spec)) {
    if (practice?.status !== 'passed' && practice?.status !== 'self_reported') {
      const localMaterial = hasPublicResources(info) || info.available === true && list(info.posts).length > 0;
      box.append(element('p', localMaterial ? 'Напиши свою программу в ячейке решения. Разбор откроется после успешной проверки.'
        : 'Напиши свою программу в ячейке решения. Обсуждение задачи находится на Stepik.'));
      if (info.technicalSubmission === true) box.append(element('p', 'В исходном аккаунте была техническая отправка.'));
      if (practice?.canConfirm) {
        box.append(element('p', 'Отправь свою программу на Stepik и подтверди полученный зачёт.'));
        box.append(button('Stepik принял моё решение', practice.confirm));
      }
      if (webUrl(info.url)) box.append(link(info.url, 'Открыть решения на Stepik'));
      return box;
    }
    box.append(element('p', practice.status === 'passed' ? 'Твоя программа прошла открытую локальную проверку.'
      : 'Ты подтвердил, что Stepik принял эту программу.'));
  }
  if (info.available === true) {
    const posts = list(info.posts);
    if (posts.length) {
      box.append(element('p', 'После сдачи Stepik открыл эти сообщения в исходном аккаунте. Выбери сообщение или отдельно запроси код автора.'));
    } else {
      const status = info.complete === true ? 'В проверенном обсуждении нет сохранённых сообщений авторов курса.'
        : 'Stepik открыл обсуждение в исходном аккаунте. Здесь сохранена только часть сведений о нём.';
      box.append(element('p', status));
    }
    for (const post of posts) {
      if (!post || typeof post !== 'object') continue;
      const item = element('section');
      const heading = element('p');
      const author = post.author_name || 'Автор сообщения';
      heading.append(post.author_url ? link(post.author_url, author) : document.createTextNode(author));
      if (post.role) heading.append(' · ', String(post.role));
      if (post.parent) heading.append(' · ответ в обсуждении');
      item.append(heading);
      if (defined(post.html) && post.html.trim()) {
        const message = element('details');
        const content = render(post.html);
        for (const pre of content.querySelectorAll('pre')) {
          const disclosure = element('details');
          disclosure.append(element('summary', '!ответ — показать фрагмент кода'));
          pre.replaceWith(disclosure);
          disclosure.append(pre);
        }
        message.append(element('summary', 'Прочитать сообщение автора'), content);
        item.append(message);
      }
      if (defined(post.code) && post.code.trim()) {
        const answer = element('details');
        const pre = element('pre'); pre.append(element('code', post.code));
        answer.append(element('summary', '!ответ — показать код автора' + (post.language ? ' · ' + post.language : '')), pre);
        item.append(answer);
      }
      if (post.url) item.append(link(post.url, 'Источник сообщения на Stepik'));
      box.append(item);
    }
  }
  const resources = list(info.public_resources).filter(resource => webUrl(resource?.url));
  if (resources.length) {
    const details = element('details');
    details.append(element('summary', 'Показать ссылки на разбор авторов курса'));
    for (const resource of resources) {
      const row = element('p'); row.append(link(resource.url, resource.title || 'Публичное пояснение к шагу')); details.append(row);
    }
    box.append(details);
  }
  if (webUrl(info.url)) box.append(link(info.url, 'Открыть решения на Stepik'));
  return box;
}

export function renderStepik(spec, answer, save, images, practice, earlier = []) {
  const root=element('article',undefined,'markdown py-stepik');
  const render=value => html(value,images.show,spec.images,spec.linkOnlyImages);
  if (Number.isInteger(spec.position) && spec.position > 0) root.append(element('p', 'Шаг '+spec.position, 'muted'));
  root.append(render(spec.html));
  if (spec.video_url || spec.video_file) {
    const player = element('video');
    player.controls = true; player.preload = 'none'; player.playsInline = true;
    player.setAttribute('aria-label', spec.position ? 'Видео шага '+spec.position : 'Видео урока');
    const poster = webUrl(spec.video_poster || spec.video?.thumbnail, true);
    if (poster) player.poster = poster;
    images.showVideo(player, spec.video_archive_url || spec.video_url, spec.video_file);
    root.append(player);
    if (spec.video_url) root.append(link(spec.video_url,'Открыть видео'));
  }
  const w={ ...spec.widget, type:spec.widget?.type || spec.type };
  if (w.type === 'code') {
    const config = { ...spec.options, ...w };
    const overrides = config.limits || {};
    const languages = [...new Set([...Object.keys(spec.templates || {}), ...Object.keys(overrides)])]
      .filter(id => /^python(?:\d+(?:\.\d+)*)?$/.test(id)).sort((a,b) => a.localeCompare(b,'en',{numeric:true}));
    const groups = new Map();
    for (const id of languages.length ? languages : ['python']) {
      const limit = overrides[id] || {};
      const time = limit.time ?? config.execution_time_limit;
      const memory = limit.memory ?? config.execution_memory_limit;
      const values = [];
      if (Number.isFinite(time) && time > 0) values.push(time + ' с');
      if (Number.isFinite(memory) && memory > 0) values.push(memory + ' МБ');
      if (!values.length) continue;
      const label = values.join(', ');
      if (!groups.has(label)) groups.set(label,[]);
      groups.get(label).push(id === 'python3' ? 'Python 3 (python3)' : id.replace('python','Python ').trim());
    }
    if (groups.size) {
      const entries = Array.from(groups, ([label,names]) => names.join(', ') + ' — ' + label);
      const message = groups.size === 1 ? 'Ограничения проверки Python на Stepik — ' + groups.keys().next().value
        : 'Ограничения проверки на Stepik. ' + entries.join('. ');
      root.append(element('p',message + '.', 'muted py-stepik-limits'));
    }
  }
  const draft=widgetControls(w,answer,render,save);
  if (draft) root.append(draft);
  for (const snapshot of list(earlier)) {
    if (!snapshot?.widget) continue;
    const archive=element('details'), form=widgetControls(snapshot.widget,snapshot.answer,render,()=>{});
    if (form) { form.disabled=true; archive.append(element('summary','Мой черновик до изменения вариантов'),form); root.append(archive); }
  }
  if (w.availability === 'original_only') root.append(element('p','Варианты ответа доступны в ученическом интерфейсе Stepik.'));
  const samples=list(spec.samples);
  if (samples.length && samples.some(pair => Array.isArray(pair))) {
    const details=element('details'), summary=element('summary','Открытые примеры ввода и вывода'); details.append(summary);
    samples.forEach((pair,i) => {
      if (!Array.isArray(pair) || pair.length !== 2) return;
      details.append(element('h4','Пример '+(i+1)),element('strong','Ввод'),element('pre',String(pair[0])),element('strong','Вывод'),element('pre',String(pair[1])));
    });
    root.append(details);
  }
  const feedback = list(spec.historicalFeedback).filter(text => typeof text === 'string' && text.trim());
  if (feedback.length) {
    const details = element('details');
    details.append(element('summary', 'Пояснение к моей прошлой попытке'));
    for (const text of feedback) details.append(element('p', text));
    root.append(details);
  }
  if (spec.solutions && typeof spec.solutions === 'object') root.append(solutionSources(spec, value => html(value,images.show,spec.images,spec.solutions.linkOnlyImages), practice));
  if (spec.url) root.append(link(spec.url,'Открыть шаг на Stepik'));
  return root;
}

export function exampleCommand(source, samples, setup) {
  // Serialize all notebook strings strictly as data, including Unicode, Python syntax and multiline stdin.
  const bytes=new TextEncoder().encode(JSON.stringify(setup ? [source,samples,setup] : [source,samples]));
  let binary=''; for (let i=0;i<bytes.length;i+=16384) binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return 'from stepik_runner import check_examples\nimport base64, json\ncheck_examples(*json.loads(base64.b64decode("'+btoa(binary)+'").decode("utf-8")))';
}
