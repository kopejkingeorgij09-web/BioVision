import { button, element } from './text.js';
import { choose, labelled, message, report, select } from './ui.js';
import { destinations, selectionRoots } from './catalog.js';
import { searchText } from './note-search.js';

export const folderColors = { violet: 'Сиреневый', blue: 'Голубой', green: 'Зелёный', gold: 'Янтарный', rose: 'Розовый' };

export function createLibraryActions({ state, batch, refresh }) {
  function live(input) {
    const ids = new Set([].concat(input).map(item => item.id));
    return state().active.filter(item => ids.has(item.id));
  }

  async function update(records, transform) {
    await batch(records, transform);
    await refresh();
  }

  function move(input) {
    const chosen = selectionRoots(live(input), state().active);
    if (!chosen.length) return;
    const owner = state().scope;
    choose('Переместить в папку', (dialog, close) => {
      const initial = chosen.every(item => item.data.parent === chosen[0].data.parent) ? chosen[0].data.parent : null;
      const picker = select(destinations(chosen, state().active), initial || '', 'Папка назначения');
      const apply = button('Переместить', async () => {
        const records = live(chosen);
        if (state().scope !== owner || !records.length) return close();
        if (!Object.hasOwn(destinations(records, state().active), picker.value)) return message('Эта папка уже недоступна.');
        apply.disabled = true;
        try {
          await update(records, data => ({ ...data, parent: picker.value || null }));
          close(); message('Перемещено в «' + picker.selectedOptions[0].text + '».');
        } catch (error) { report(error); apply.disabled = false; }
      }, 'primary');
      dialog.append(element('p', chosen.length === 1 ? chosen[0].data.title : 'Выбрано объектов · ' + chosen.length),
        labelled('Папка назначения', picker), apply, button('Отмена', close));
    });
  }

  function trash(input) {
    const chosen = selectionRoots(live(input), state().active);
    if (!chosen.length) return;
    const owner = state().scope;
    choose('Переместить в корзину?', (dialog, close) => {
      const apply = button('В корзину', async () => {
        if (state().scope !== owner) return close();
        apply.disabled = true;
        try {
          const at = Date.now();
          await update(live(chosen), data => ({ ...data, trashedAt: at }));
          close(); message('Перемещено в корзину.');
        } catch (error) { report(error); apply.disabled = false; }
      }, 'primary');
      dialog.append(element('p', chosen.map(item => item.data.title).join(', ')),
        element('p', 'Содержимое папок можно восстановить вместе с ними.', 'muted'), apply, button('Отмена', close));
    });
  }

  async function restore(item) {
    const entry = state().trash.find(row => row.id === item.id);
    if (!entry) return;
    try {
      await update([entry], data => {
        const { trashedAt, ...rest } = data;
        if (!state().active.some(row => row.id === rest.parent && row.data.kind === 'folder')) rest.parent = null;
        return rest;
      });
      message('Восстановлено · ' + entry.data.title);
    } catch (error) { report(error); }
  }

  async function favorite(item) {
    const chosen = live(item);
    if (!chosen.length) return;
    try { await update(chosen, data => ({ ...data, favorite: !data.favorite })); }
    catch (error) { report(error); }
  }
  function tag(input) {
    const chosen = live(input);
    if (!chosen.length) return;
    const owner = state().scope;
    choose('Метки', (dialog, close) => {
      const form = element('form');
      const field = element('input');
      field.placeholder = 'Например, семинар, повторить';
      field.required = true;
      field.maxLength = 500;
      const known = new Map();
      for (const item of state().active) {
        for (const tag of item.data.tags ?? []) known.set(searchText(tag), tag);
      }
      const mode = select({ add: 'Добавить', remove: 'Снять' }, 'add', 'Действие с метками');
      const current = [...new Set(chosen.flatMap(item => item.data.tags ?? []))];
      const context = element('p', chosen.length === 1 ? chosen[0].data.title : 'Выбрано объектов · ' + chosen.length);
      const suggestions = element('div', undefined, 'library-actions');
      function parse() {
        return field.value.split(',').map(name => name.trim().normalize('NFC')).filter(Boolean);
      }
      function suggest() {
        suggestions.replaceChildren();
        const options = mode.value === 'add' ? [...known.values()] : current;
        for (const name of options.sort((a, b) => a.localeCompare(b, 'ru')).slice(0, 20)) {
          suggestions.append(button(name, () => {
            const names = new Set(parse());
            names.add(name);
            field.value = [...names].join(', ');
            field.focus();
          }));
        }
      }
      mode.onchange = suggest;
      const apply = element('button', 'Применить', 'primary');
      apply.type = 'submit';
      form.append(context, labelled('Действие с метками', mode), labelled('Метки через запятую', field),
        suggestions, apply, button('Отмена', close));
      form.onsubmit = async event => {
        event.preventDefault();
        if (owner !== state().scope) return close();
        const names = parse();
        if (!names.length || names.some(name => name.length > 60)) return message('Введи метки длиной от 1 до 60 символов.');
        apply.disabled = true;
        try {
          await update(live(chosen), data => {
            const tags = new Map((data.tags ?? []).map(name => [searchText(name), name]));
            for (const name of names) {
              const key = searchText(name);
              if (mode.value === 'remove') tags.delete(key);
              else tags.set(key, known.get(key) || name);
            }
            return { ...data, tags: [...tags.values()] };
          });
          close();
        } catch (error) { report(error); apply.disabled = false; }
      };
      suggest(); dialog.append(form);
    });
  }
  return { move, trash, restore, favorite, tag };
}
