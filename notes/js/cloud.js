import { acknowledge, listHeads, mergeRemote, resolveRemoteConflict, put, read } from './local.js';
import { uploadPythonFile, downloadPythonFile } from './python-files.js';
import { cloudConfig, studentEdition } from './config.js';

const settings = 'biovision-notes-cloud';
function stored(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return null; }
}

function configuration() {
  const custom = stored(settings);
  if (typeof custom?.url !== 'string' || typeof custom.key !== 'string') return cloudConfig;
  if (!custom.url) return custom;
  try {
    const endpoint = new URL(custom.url);
    if (['https:', 'http:'].includes(endpoint.protocol) && !endpoint.username && !endpoint.password &&
        !endpoint.search && !endpoint.hash) return custom;
  } catch { /* Keep the built-in endpoint. */ }
  return cloudConfig;
}

function sessionData(data) {
  if (typeof data?.access_token !== 'string' || !data.access_token || typeof data.user?.id !== 'string' || !data.user.id) return null;
  const absolute = Number(data.expires_at), seconds = Number(data.expires_in);
  const expires_at = absolute > 0 ? absolute : seconds > 0 ? Math.floor(Date.now() / 1000) + seconds : 0;
  return { ...data, expires_at };
}

const config = configuration();
const url = config.url.replace(/\/$/, '');
const sessionKey = settings + ':' + url;
let session = sessionData(stored(sessionKey));
const refreshes = new Map(), syncs = new Map(), downloads = new Map();

let accountRequests = new AbortController();
function setSession(next) {
  if (session?.user.id !== next?.user.id) {
    accountRequests.abort();
    accountRequests = new AbortController();
  }
  session = next;
}
const accountListeners = new Set();
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage || event.key !== sessionKey && event.key !== null) return;
  const previous = session?.user.id;
  setSession(sessionData(stored(sessionKey)));
  if (session?.user.id !== previous) accountListeners.forEach(listener => listener());
});

export function watchAccountChange(listener) {
  accountListeners.add(listener);
  return () => accountListeners.delete(listener);
}

function updateSession(next) {
  setSession(next);
  try {
    if (session) localStorage.setItem(sessionKey, JSON.stringify(session));
    else localStorage.removeItem(sessionKey);
  } catch { /* Offline editing continues if session storage is unavailable. */ }
}

export const identity = () => session?.user ?? null;
export const libraryId = () => session ? url + ':' + session.user.id : 'local';
export const cloudEnabled = Boolean(url && config.key);
export const phagiAvailable = () => !studentEdition && identity()?.id === '5b7c4303-1206-411b-afc1-04ad394b2715';

function assertOwner(owner) {
  if (!session || owner !== libraryId()) throw new Error('Облачный аккаунт изменился');
}

class CloudError extends Error {
  constructor(response, body) {
    super(body?.msg || body?.message || body?.error_description || 'Ответ облака: ' + response.status);
    this.status = response.status;
    this.code = body?.code ?? body?.error ?? body?.statusCode;
  }
}

async function request(path, options = {}) {
  const { token, body, method = 'GET', blob, type = 'application/json', endpoint = url, key = config.key } = options;
  const headers = { apikey: key };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = type;
  const controller = new AbortController();
  const signals = [options.signal, options.accountSignal].filter(Boolean);
  const abort = () => controller.abort();
  for (const signal of signals) {
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new DOMException('Превышено время ожидания', 'TimeoutError')), 90000);
  try {
    const response = await fetch(endpoint + path, {
      method, headers, signal: controller.signal,
      body: body !== undefined && type === 'application/json' && !(body instanceof Blob) ? JSON.stringify(body) : body,
    });
    if (!response.ok) throw new CloudError(response, await response.json().catch(() => null));
    if (blob) return await response.blob();
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(timer);
    for (const signal of signals) signal.removeEventListener('abort', abort);
  }
}

export async function signIn(email, password, create = false) {
  const data = await request(create ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password',
    { method: 'POST', body: { email, password } });
  const next = sessionData(data);
  if (next) updateSession(next);
  return Boolean(next);
}

export const studentCode = code => code.normalize('NFKC').trim();

export async function signInByCode(code, invitation) {
  const body = { code: studentEdition ? studentCode(code) : code.toLowerCase().replace(/[\s-]/g, '') };
  let endpoint = 'notes-code';
  if (studentEdition) {
    endpoint = 'notes-student-code';
    const length = Array.from(body.code).length;
    if (length < 20 || length > 100) throw new Error('Код должен содержать от 20 до 100 символов.');
    if (invitation !== undefined) {
      body.invitation = invitation.trim().toLowerCase().replace(/-/g, '');
      if (!/^[a-f0-9]{64}$/.test(body.invitation)) throw new Error('Проверь, что приглашение скопировано целиком.');
    }
  } else if (!/^[a-f0-9]{32}$/.test(body.code)) throw new Error('Проверь формат персонального кода');
  const next = sessionData(await request('/functions/v1/' + endpoint, { method: 'POST', body }));
  if (!next) throw new Error('Не удалось войти по коду');
  updateSession(next);
}

export async function signOut() {
  const token = session?.access_token;
  updateSession(null);
  if (token) void request('/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => {});
}

async function accessToken(owner, rejectedToken) {
  assertOwner(owner);
  const old = session;
  if ((!old.expires_at || old.expires_at * 1000 > Date.now() + 60000) && old.access_token !== rejectedToken) return old.access_token;
  if (!refreshes.has(owner)) {
    const refresh = async () => {
      assertOwner(owner);
      const latest = sessionData(stored(sessionKey));
      if (latest?.user.id === old.user.id && latest.refresh_token !== old.refresh_token &&
          latest.access_token !== rejectedToken && latest.expires_at * 1000 > Date.now() + 60000) {
        updateSession(latest);
        return latest.access_token;
      }
      const refreshToken = latest?.user.id === old.user.id && latest.refresh_token || old.refresh_token;
      if (!refreshToken) throw new Error('Срок сеанса истёк. Войди в аккаунт ещё раз.');
      const renewed = sessionData(await request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: refreshToken },
      }));
      assertOwner(owner);
      if (!renewed || renewed.user.id !== old.user.id) throw new Error('Не удалось обновить сеанс');
      if (session === old) updateSession(renewed);
      return session.access_token;
    };
    const task = globalThis.navigator?.locks ? navigator.locks.request(sessionKey + ':' + old.user.id, refresh) : refresh();
    refreshes.set(owner, task.finally(() => refreshes.delete(owner)));
  }
  return refreshes.get(owner);
}

async function authenticated(owner, path, options) {
  const accountSignal = accountRequests.signal;
  options?.signal?.throwIfAborted();
  let token = await accessToken(owner);
  async function send() {
    assertOwner(owner);
    const result = await request(path, { ...options, token, accountSignal });
    assertOwner(owner);
    return result;
  }
  try { return await send(); }
  catch (error) {
    if (error.status !== 401) throw error;
    token = await accessToken(owner, token);
    return send();
  }
}

export function phagiRequest(body, { query = '', type = 'application/json', blob = false, signal } = {}) {
  return authenticated(libraryId(), '/functions/v1/phagi-notes' + query, {
    method: 'POST', endpoint: 'https://zonrkvsibojyalhnqutd.supabase.co', key: 'sb_publishable_WyJ9PYWg8s4kizqn9E0OJQ_iuDgGdbs',
    type, body, blob, signal,
  });
}

function filePath(library, id, download = false) {
  assertOwner(library);
  return '/storage/v1/object/' + (download ? 'authenticated/' : '') + 'notes-files/' +
    encodeURIComponent(session.user.id) + '/' + encodeURIComponent(id);
}

async function upload(library, item) {
  for (const attachment of item.data.attachments ?? []) {
    const file = await read('files', library, attachment.id);
    // Files absent on this device may already exist remotely (e.g. renaming a
    // notebook never opened here). New local attachments are saved atomically.
    if (!file || file.remote) continue;
    const send = async (id, blob, type) => {
      try {
        await authenticated(library, filePath(library, id), { method: 'POST', body: blob, type });
      } catch (error) {
        if (error.status !== 409 && String(error.code) !== '409' && error.code !== 'Duplicate') throw error;
      }
    };
    if (attachment.storageEncoding === 'base64' || attachment.pythonFile && attachment.pythonEncoding === 'base64') await uploadPythonFile(attachment, file.blob, send);
    else await send(file.id, file.blob, attachment.mime);
    await put('files', { ...file, remote: true });
  }
}

function matchesSize(blob, source) {
  return blob instanceof Blob && (!Number.isSafeInteger(source?.size) || source.size === blob.size);
}

export async function attachmentBlob(library, id, source, { signal } = {}) {
  const local = await read('files', library, id);
  signal?.throwIfAborted();
  if (matchesSize(local?.blob, source)) return local.blob;
  if (!session || library !== libraryId()) throw new Error('Вложение ещё не скачано');
  async function download() {
    let blob, remote = true;
    const get = key => authenticated(library, filePath(library, key, true), { blob: true, signal });
    try { blob = (source?.storageEncoding === 'base64' || source?.pythonFile && source.pythonEncoding === 'base64') ? await downloadPythonFile(source, get) : await get(id); }
    catch (error) {
      if (!source?.phagiKey || ![400, 404].includes(error.status)) throw error;
      assertOwner(library);
      blob = await phagiRequest({ action: 'file', key: source.phagiKey }, { blob: true, signal });
      remote = false;
    }
    signal?.throwIfAborted();
    if (!matchesSize(blob, source)) throw new Error('Размер полученного файла отличается от сохранённого');
    await put('files', { library, id, blob, remote });
    return blob;
  }
  // A user-cancellable batch owns its request. Closing it must not interrupt
  // an independent viewer which happens to be displaying the same attachment.
  if (signal) return download();
  const key = JSON.stringify([library, id]);
  if (!downloads.has(key)) downloads.set(key, download().finally(() => downloads.delete(key)));
  return downloads.get(key);
}

async function pull(library, revisions) {
  let cursor = '';
  for (;;) {
    const page = await authenticated(library, '/rest/v1/notes_items?select=id,revision&order=id.asc&limit=200' + cursor);
    const ids = page.filter(row => (revisions.get(row.id) ?? 0) < row.revision).map(row => row.id);
    for (let i = 0; i < ids.length; i += 20) {
      const rows = await authenticated(library, '/rest/v1/notes_items?id=in.(' + ids.slice(i, i + 20).join(',') + ')');
      for (const row of rows) await mergeRemote(library, row);
    }
    if (page.length < 200) return;
    cursor = '&id=gt.' + encodeURIComponent(page.at(-1).id);
  }
}

async function sync(library) {
  const heads = await listHeads(library);
  const revisions = new Map(heads.map(row => [row.id, row.revision]));
  let conflicts = 0, error;
  for (const head of heads) {
    if (!head.pending) continue;
    let item = await read('items', library, head.id);
    if (!item?.pending) continue;
    try {
      // Bound retries on actively edited notes. Further edits remain pending.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!item.deleted) await upload(library, item);
        const response = await authenticated(library, '/rest/v1/rpc/notes_save', { method: 'POST', body: {
          p_id: item.id, p_base: item.revision, p_operation: item.operation, p_data: item.data, p_deleted: item.deleted,
        } });
        if (!response.item) throw new Error('Облако не приняло запись');
        revisions.set(item.id, response.item.revision);
        if (response.saved) {
          await acknowledge(library, item, response.item);
          break;
        }
        const next = await resolveRemoteConflict(library, item, response.item);
        if (!next) break;
        if (next.conflict) conflicts++;
        item = next.record;
      }
    } catch (problem) {
      error ??= problem;
      if (problem instanceof TypeError || problem.name === 'TimeoutError' || problem.status === 401 || library !== libraryId()) {
        return { conflicts, error };
      }
    }
  }
  await pull(library, revisions);
  return { conflicts, error };
}

export function synchronize(library) {
  if (!session || library !== libraryId()) return Promise.resolve({ conflicts: 0 });
  if (!syncs.has(library)) syncs.set(library, sync(library).finally(() => syncs.delete(library)));
  return syncs.get(library);
}
