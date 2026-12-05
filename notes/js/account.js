import { cloudEnabled, identity, signIn, signInByCode, signOut, studentCode } from './cloud.js';
import { studentEdition } from './config.js';
import { choose, labelled, message, report } from './ui.js';
import { button, element } from './text.js';

export const accountLabel = () => {
  const user = identity();
  if (!user) return studentEdition ? 'Войти по коду' : 'Войти';
  return studentEdition || user.app_metadata?.notes_access_code ? 'Аккаунт по коду' : user.email;
};

export function createAccountDialog({ changeAccount, settle, syncCenter, offerLocalCopy }) {
  function studentAccount(create = false) {
    choose(create ? 'Создать аккаунт' : 'Войти по коду', (dialog, close, signal) => {
      const form = element('form');
      const code = element('input');
      code.type = 'password';
      code.autocomplete = create ? 'new-password' : 'current-password';
      code.required = true;
      const invitation = element('input');
      const repeat = element('input');
      const description = element('p', create
        ? 'Вставь одноразовое приглашение и придумай личный код из 20–100 символов. Например, несколько случайных слов. Сохрани код, он понадобится на других устройствах.'
        : 'Используй один и тот же личный код на планшете, ноутбуке и телефоне.', 'muted');
      const status = element('p', undefined, 'muted');
      status.setAttribute('role', 'status');
      form.append(description);
      if (create) {
        invitation.type = 'password';
        invitation.autocomplete = 'off';
        invitation.required = true;
        repeat.type = 'password';
        repeat.autocomplete = 'new-password';
        repeat.required = true;
        form.append(labelled('Одноразовое приглашение', invitation));
      }
      form.append(labelled('Личный код', code));
      if (create) form.append(labelled('Повтори личный код', repeat));
      const visibility = element('input');
      visibility.type = 'checkbox';
      visibility.onchange = () => { code.type = repeat.type = visibility.checked ? 'text' : 'password'; };
      const actions = element('div', undefined, 'dialog-actions');
      const submit = element('button', create ? 'Создать аккаунт' : 'Войти по коду', 'primary');
      submit.type = 'submit';
      actions.append(button(create ? 'У меня уже есть аккаунт' : 'Создать аккаунт', () => studentAccount(!create)),
        button('Закрыть', close), submit);
      form.append(labelled('Показать личный код', visibility), status, actions);
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        if (create && studentCode(code.value) !== studentCode(repeat.value)) {
          status.textContent = 'Коды не совпадают.';
          repeat.focus();
          return;
        }
        const codeValue = code.value;
        const invitationValue = create ? invitation.value : undefined;
        for (const control of form.elements) control.disabled = true;
        status.textContent = create ? 'Создаю аккаунт…' : 'Вхожу…';
        try {
          await settle();
          await signInByCode(codeValue, invitationValue);
          code.value = repeat.value = invitation.value = '';
          if (!signal.aborted) close();
          await changeAccount();
          await offerLocalCopy();
        } catch (error) {
          if (signal.aborted) report(error);
          else status.textContent = error.message;
        } finally {
          for (const control of form.elements) control.disabled = false;
        }
      };
      dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); }, { signal });
      dialog.append(form);
    });
  }

  function codeAccount() {
    choose('Войти или создать аккаунт по коду', (dialog, close) => {
      const form = element('form');
      const code = element('input');
      code.type = 'password';
      code.required = true;
      code.autocomplete = 'current-password';
      code.placeholder = 'Персональный код';
      const description = element('p', 'Введи выданный код. При первом входе появится аккаунт. Используй тот же код на всех устройствах.', 'muted');
      const submit = element('button', 'Войти по коду', 'primary');
      submit.type = 'submit';
      form.append(description, labelled('Код доступа', code), submit, button('Войти по почте', emailAccount), button('Закрыть', close));
      form.onsubmit = async event => {
        event.preventDefault();
        submit.disabled = true;
        try { await settle(); await signInByCode(code.value); close(); await changeAccount(); }
        catch (error) { description.textContent = error.message; }
        finally { submit.disabled = false; }
      };
      dialog.append(form);
    });
  }

  function account() {
    if (!cloudEnabled) return message('Облачный проект пока не настроен');
    if (identity()) {
      choose('Аккаунт', (dialog, close) => {
        dialog.append(element('p', accountLabel()), button('Между устройствами', syncCenter));
        dialog.append(button('Выйти', async () => {
          close();
          try { await settle(); await signOut(); await changeAccount(); } catch (error) { report(error); }
        }));
      });
      return;
    }
    if (studentEdition) studentAccount();
    else codeAccount();
  }

  function emailAccount() {
    choose('Вход по почте', (dialog, close) => {
      const form = element('form');
      const email = element('input'), password = element('input');
      email.type = 'email'; email.required = true; email.autocomplete = 'username';
      password.type = 'password'; password.required = true; password.minLength = 6; password.autocomplete = 'current-password';
      const description = element('p', 'Войди с одним аккаунтом на всех устройствах. Заметки без входа хранятся в отдельной локальной библиотеке.', 'muted');
      const actions = element('div', undefined, 'dialog-actions');
      const login = element('button', 'Войти', 'primary');
      const signup = element('button', 'Создать аккаунт');
      login.type = signup.type = 'submit';
      actions.append(button('Войти по коду', codeAccount), button('Закрыть', close), signup, login);
      form.append(description, labelled('Почта', email), labelled('Пароль', password), actions);
      form.onsubmit = async event => {
        event.preventDefault();
        login.disabled = signup.disabled = true;
        try {
          await settle();
          if (await signIn(email.value, password.value, event.submitter === signup)) {
            close();
            await changeAccount();
          } else description.textContent = 'Подтверди почту по ссылке из письма и войди.';
        } catch (error) { description.textContent = error.message; }
        finally { login.disabled = signup.disabled = false; }
      };
      dialog.append(form);
    });
  }
  return account;
}
