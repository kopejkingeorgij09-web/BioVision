import { button, element } from './text.js';
import { choose } from './ui.js';

const time = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' });

export function showSyncCenter({ state, sync, account, copyLocal, backup, offline }) {
  choose('Между устройствами', (dialog, close) => {
    const { scope, accountLabel } = state();
    const local = scope === 'local';
    dialog.append(element('p', local ? 'Локальная библиотека этого устройства' : accountLabel));
    if (local) {
      dialog.append(element('p', 'Войди в один аккаунт на обоих устройствах. Затем здесь можно скопировать в него локальные конспекты.', 'muted'),
        button('Войти в аккаунт', account, 'primary'));
    } else {
      const facts = element('div', undefined, 'sync-facts');
      const stamp = element('p');
      const queue = element('p');
      const feedback = element('p', undefined, 'muted');
      feedback.setAttribute('role', 'status');
      function status() {
        const now = state();
        stamp.textContent = 'Последняя синхронизация · ' + (now.lastSync ? time.format(now.lastSync) : 'ещё не завершена');
        queue.textContent = 'Ожидают отправки · ' + now.records.filter(item => item.pending).length;
        feedback.textContent = !now.online ? 'Нет подключения. Правки останутся на устройстве до выхода в сеть.' : now.error || '';
      }
      status();
      facts.append(stamp, queue, feedback);
      const update = button('Синхронизировать сейчас', async () => {
        update.disabled = true;
        feedback.textContent = 'Синхронизация…';
        try { await sync(); } finally { if (feedback.isConnected) { status(); update.disabled = false; } }
      }, 'primary');
      dialog.append(facts, update, button('Скопировать локальную библиотеку', copyLocal));
    }
    dialog.append(button('Сохранить вложения для офлайн', offline), button('Резервная копия', backup), button('Закрыть', close));
  });
}
