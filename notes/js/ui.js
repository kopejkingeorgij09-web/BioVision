import { element } from './text.js';

export const $ = id => document.getElementById(id);
let timer;
let modal;

export function message(text) {
  $('message').textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => { $('message').textContent = ''; }, 6500);
}
export function report(error) { message(error?.message || String(error)); }

export function choose(title, populate) {
  const dialog = $('dialog');
  modal?.abort();
  const session = new AbortController();
  modal = session;
  dialog.addEventListener('close', () => { if (!dialog.open) session.abort(); }, { signal: session.signal });
  const heading = element('h2', title);
  heading.id = 'dialog-heading';
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.replaceChildren(heading);
  populate(dialog, () => dialog.close(), session.signal);
  if (dialog.open) dialog.querySelector('input, select, button')?.focus();
  else dialog.showModal();
}

export function labelled(label, input) {
  const field = element('label');
  field.append(element('span', label), input);
  return field;
}

export function select(choices, value, label) {
  const control = element('select');
  for (const [id, title] of Object.entries(choices)) control.append(new Option(title, id));
  control.value = value;
  control.setAttribute('aria-label', label);
  return control;
}
