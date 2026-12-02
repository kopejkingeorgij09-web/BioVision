import { createClient } from './vendor/supabase-2.120.0.js';

const BUCKET = 'journal-media';
const PAGE_SIZE = 200;
const MEDIA_URL_LIFETIME = 600;
const MEDIA_PURGE_PAGE_SIZE = 30;
const MEDIA_PURGE_MAX_BATCHES = 4;
const ACCESS_MODES = {
  create: 'journal_create',
  join: 'journal_join',
  recover: 'journal_recover',
};

const MIME_BY_EXTENSION = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v',
};

export const MEDIA_TYPES = Object.freeze([...new Set(Object.values(MIME_BY_EXTENSION))]);
export const MEDIA_MAX_BYTES = 50 * 1024 * 1024;
export const MEDIA_MAX_COUNT = 12;

export function mediaType(file) {
  if (MEDIA_TYPES.includes(file.type)) return file.type;
  const extension = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase();
  return Object.hasOwn(MIME_BY_EXTENSION, extension) ? MIME_BY_EXTENSION[extension] : '';
}

const MESSAGES = {
  journal_invalid_code: 'Проверьте код. Используйте латинские буквы и цифры.',
  journal_code_taken: 'Этот код уже используется. Выберите другой.',
  journal_invalid_name: 'Проверьте имя и название группы.',
  journal_rate_limited: 'Слишком много попыток. Попробуйте чуть позже.',
  journal_forbidden: 'У вас нет доступа к этому действию.',
  journal_conflict: 'Запись уже изменилась. Откройте свежую версию и повторите действие.',
  journal_invalid_entry: 'Проверьте название, дату и время записи.',
  journal_invalid_body_format: 'Сократите подробности или количество форматирования и ссылок.',
  journal_invalid_attachment: 'Проверьте формат и размер вложений. На запись можно добавить до 12 файлов по 50 МБ.',
  journal_upload_missing: 'Вложение ещё не загрузилось. Попробуйте снова.',
  journal_invalid_recovery: 'Проверьте код восстановления. Он должен отличаться от кода приглашения.',
  journal_code_unknown: 'Код не найден. Проверьте его и попробуйте снова.',
  journal_session_missing: 'Войдите в журнал ещё раз.',
  journal_save_uncertain: 'Связь прервалась. Обновите журнал, чтобы увидеть, сохранилась ли запись.',
  journal_setup_required: 'Для создания группы нужен действующий код настройки.',
  journal_invalid_setup: 'Проверьте код настройки группы.',
  anonymous_provider_disabled: 'Вход в журнал пока не настроен.',
  access_denied: 'Код не подошёл. Проверьте его и попробуйте снова.',
  invalid_input: 'Проверьте заполненные поля и попробуйте снова.',
  rate_limited: 'Слишком много попыток. Попробуйте чуть позже.',
  over_request_rate_limit: 'Слишком много попыток. Попробуйте чуть позже.',
  over_email_send_rate_limit: 'Слишком много попыток. Попробуйте чуть позже.',
  session_not_found: 'Сеанс закончился. Войдите в журнал ещё раз.',
  bad_jwt: 'Сеанс закончился. Войдите в журнал ещё раз.',
};

class JournalDataError extends Error {
  constructor(issue, fallback = 'Нет связи с журналом. Проверьте интернет и попробуйте снова.') {
    const code = [issue?.message, issue?.code, issue?.error].find(value => Object.hasOwn(MESSAGES, value))
      ?? issue?.code ?? issue?.message ?? 'journal_connection';
    super(Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : fallback, { cause: issue });
    this.name = 'JournalDataError';
    this.code = code;
  }
}

function dataOf({ data, error }, fallback) {
  if (error) throw new JournalDataError(error, fallback);
  return data;
}

function uncertainResult(result) {
  const status = Number(result.status || result.error?.statusCode || 0);
  return status === 0 || status === 408 || status >= 500;
}

function sameMoment(first, second) {
  return (!first && !second) || Date.parse(first) === Date.parse(second);
}

function sameBodyFormat(first, second) {
  if (first == null || second == null) return first == null && second == null;
  return first.v === second.v && first.html === second.html;
}

function couldBeRecoveryCode(code) {
  const candidate = typeof code === 'string' ? code.trim() : '';
  return candidate.length <= 90 && /^[a-z0-9]{24,64}$/i.test(candidate.replaceAll('-', ''));
}

function entryMatches(row, entry, previousVersion) {
  return row && !row.deleted_at && row.updated_at !== previousVersion &&
    row.title === entry.title && row.body === entry.body && row.status === entry.status &&
    sameBodyFormat(row.body_format, entry.body_format) &&
    sameMoment(row.scheduled_at, entry.scheduled_at) && sameMoment(row.completed_at, entry.completed_at);
}

export class JournalData {
  constructor({ url, key, accessFunction = '' }) {
    this.client = createClient(url, key, {
      auth: {
        detectSessionInUrl: false,
        storageKey: 'biovision-journal-auth-v1',
      },
    });
    this.accessFunction = accessFunction;
    this.media = this.client.storage.from(BUCKET);
    this.mediaUrls = new Map();
    this.mediaPurges = new Map();
  }

  async session() {
    const result = await this.client.auth.getSession();
    if (result.error?.name === 'AuthSessionMissingError') return null;
    return dataOf(result)?.session ?? null;
  }

  async initialize() {
    const session = await this.session();
    if (!session) return { userId: null, memberships: [] };
    const memberships = dataOf(await this.client.rpc('journal_memberships'));
    return { userId: session.user.id, memberships: memberships ?? [] };
  }

  async access(mode, details, { recoverOnUnknown = false } = {}) {
    if (!Object.hasOwn(ACCESS_MODES, mode)) throw new TypeError('Unknown journal access mode');
    try {
      return await this.accessOnce(mode, details);
    } catch (error) {
      const unknownCode = error.code === 'journal_code_unknown' || error.code === 'access_denied';
      if (mode === 'join' && recoverOnUnknown && unknownCode && couldBeRecoveryCode(details.code)) {
        return this.accessOnce('recover', details);
      }
      throw error;
    }
  }

  async accessOnce(mode, { groupName, memberName, code, recoveryCode, setupCode }) {
    let activeSession = await this.session();
    if (!activeSession && this.accessFunction) {
      const body = { mode, groupName, memberName, code, recoveryCode: mode === 'recover' ? code : recoveryCode, setupCode };
      const result = await this.client.functions.invoke(this.accessFunction, { body });
      if (result.error) {
        const detail = result.error.context instanceof Response
          ? await result.error.context.clone().json().catch(() => null)
          : null;
        throw new JournalDataError(detail ?? result.error, 'Не удалось войти в журнал. Попробуйте снова.');
      }
      if (!result.data?.membership) throw new JournalDataError({ code: 'journal_code_unknown' });
      const { access_token, refresh_token, membership } = result.data;
      const { user } = dataOf(await this.client.auth.setSession({ access_token, refresh_token }));
      return { ...membership, user_id: user.id };
    }

    if (!activeSession) {
      activeSession = dataOf(await this.client.auth.signInAnonymously()).session;
    }
    if (!activeSession) throw new JournalDataError({ code: 'journal_session_missing' });

    const args = { p_code: code, p_member_name: memberName };
    if (mode === 'create') {
      args.p_group_name = groupName;
      args.p_recovery_code = recoveryCode ?? null;
      args.p_setup_code = setupCode ?? null;
    }
    const membership = dataOf(await this.client.rpc(ACCESS_MODES[mode], args));
    if (!membership) throw new JournalDataError({ code: 'journal_code_unknown' });
    return { ...membership, user_id: activeSession.user.id };
  }

  async listTable(table, groupId) {
    const rows = [];
    let cursor = '';
    while (true) {
      let request = this.client.from(table).select('*').eq('group_id', groupId)
        .is('deleted_at', null).order('id').limit(PAGE_SIZE);
      if (cursor) request = request.gt('id', cursor);
      const page = dataOf(await request);
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
      cursor = page.at(-1).id;
    }
  }

  async list(groupId) {
    const [entries, attachments] = await Promise.all([
      this.listTable('journal_entries', groupId),
      this.listTable('journal_attachments', groupId),
    ]);
    return { entries, attachments };
  }

  async findEntry(groupId, entryId) {
    return this.client.from('journal_entries').select('*').eq('group_id', groupId)
      .eq('id', entryId).maybeSingle();
  }

  async cleanPending(uploads) {
    if (!uploads.length) return;
    // These are the current save's uploads, which have no attachment record.
    await this.media.remove(uploads.map(item => item.path)).catch(() => null);
  }

  purgeDeletedMedia(groupId) {
    const active = this.mediaPurges.get(groupId);
    if (active) {
      active.recheck = true;
      return active.task;
    }

    const purge = { recheck: false };
    purge.task = this.drainMediaPurge(groupId, purge).finally(() => this.mediaPurges.delete(groupId));
    this.mediaPurges.set(groupId, purge);
    return purge.task;
  }

  async drainMediaPurge(groupId, purge) {
    let previousPaths = new Set();
    for (let batch = 0; batch < MEDIA_PURGE_MAX_BATCHES; batch += 1) {
      purge.recheck = false;
      const pending = dataOf(await this.client.rpc('journal_pending_media_purge', { p_group_id: groupId }));
      const paths = (pending ?? []).map(item => item.path);
      if (paths.length && paths.some(path => !previousPaths.has(path))) {
        for (const path of paths) this.mediaUrls.delete(path);
        // Bulk removal uses a Storage operation whose policy permits only deleted records.
        dataOf(await this.media.remove(paths), 'Не удалось очистить удалённые вложения.');
        previousPaths = new Set(paths);
      } else if (paths.length) {
        return;
      }
      if (paths.length < MEDIA_PURGE_PAGE_SIZE && !purge.recheck) return;
    }
  }

  async save(groupId, entry, { newFiles = [], removedAttachments = [], onProgress = () => {} } = {}) {
    const session = await this.session();
    if (!session) throw new JournalDataError({ code: 'journal_session_missing' });

    const entryId = entry.id ?? globalThis.crypto.randomUUID();
    const expectedVersion = entry.updated_at ?? null;
    const removedIds = removedAttachments.map(item => typeof item === 'string' ? item : item.id);
    const updates = {
      title: entry.title.trim(),
      body: (entry.body ?? '').trim(),
      body_format: entry.body_format ?? null,
      status: entry.status,
      scheduled_at: entry.scheduled_at || null,
      completed_at: entry.completed_at || null,
    };
    if (newFiles.length > MEDIA_MAX_COUNT) throw new JournalDataError({ code: 'journal_invalid_attachment' });

    const uploads = Array.from(newFiles, file => {
      const mime_type = mediaType(file);
      if (!mime_type || !file.size || file.size > MEDIA_MAX_BYTES) {
        throw new JournalDataError({ code: 'journal_invalid_attachment' });
      }
      const id = globalThis.crypto.randomUUID();
      return {
        file,
        metadata: {
          id, path: `${groupId}/${session.user.id}/${id}`,
          name: file.name, size: file.size, mime_type,
        },
      };
    });

    let completed = 0;
    const attempted = [];
    onProgress({ completed, total: uploads.length });
    // A bounded batch keeps uploads fast on mobile without starting all videos at once.
    for (let offset = 0; offset < uploads.length; offset += 3) {
      const outcomes = await Promise.allSettled(uploads.slice(offset, offset + 3).map(async ({ file, metadata }) => {
        attempted.push(metadata);
        const content = file.type === metadata.mime_type ? file : file.slice(0, file.size, metadata.mime_type);
        dataOf(await this.media.upload(metadata.path, content, { contentType: metadata.mime_type, upsert: false }),
          `Не удалось загрузить файл «${metadata.name}».`);
        completed += 1;
        onProgress({ completed, total: uploads.length });
      }));
      const failure = outcomes.find(item => item.status === 'rejected');
      if (failure) {
        await this.cleanPending(attempted);
        throw failure.reason;
      }
    }

    const result = await this.client.rpc('journal_save_entry', {
      p_group_id: groupId,
      p_entry_id: entryId,
      p_title: updates.title,
      p_body: updates.body,
      p_body_format: updates.body_format,
      p_status: updates.status,
      p_scheduled_at: updates.scheduled_at,
      p_completed_at: updates.completed_at,
      p_attachments: attempted,
      p_removed_attachment_ids: removedIds,
      p_expected_updated_at: expectedVersion,
    });
    if (!result.error) return result.data;

    if (uncertainResult(result)) {
      const saved = await this.findEntry(groupId, entryId);
      if (!saved.error && entryMatches(saved.data, updates, expectedVersion)) {
        if (!attempted.length && !removedIds.length) return saved.data;
        const media = await this.client.from('journal_attachments').select('id,path')
          .eq('group_id', groupId).eq('entry_id', entryId).is('deleted_at', null);
        if (!media.error) {
          const paths = new Set(media.data.map(item => item.path));
          const activeIds = new Set(media.data.map(item => item.id));
          if (attempted.every(item => paths.has(item.path)) && removedIds.every(id => !activeIds.has(id))) {
            return saved.data;
          }
        }
      }
      throw new JournalDataError({ code: 'journal_save_uncertain' });
    }

    await this.cleanPending(attempted);
    return dataOf(result, 'Не удалось сохранить запись. Попробуйте снова.');
  }

  async remove(groupId, entry) {
    const result = await this.client.rpc('journal_delete_entry', {
      p_group_id: groupId,
      p_entry_id: entry.id,
      p_expected_updated_at: entry.updated_at ?? null,
    });
    if (result.error && uncertainResult(result)) {
      const saved = await this.findEntry(groupId, entry.id);
      if (!saved.error && saved.data?.deleted_at) return saved.data;
      throw new JournalDataError({ code: 'journal_save_uncertain' });
    }
    return dataOf(result, 'Не удалось удалить запись. Попробуйте снова.');
  }

  async rotate(groupId, code) {
    return dataOf(await this.client.rpc('journal_rotate_code', { p_group_id: groupId, p_code: code }));
  }

  async rotateRecovery(groupId, code) {
    return dataOf(await this.client.rpc('journal_rotate_recovery_code', { p_group_id: groupId, p_code: code }));
  }

  async signUrl(path, { refresh = false } = {}) {
    const cached = this.mediaUrls.get(path);
    if (!refresh && cached?.until > Date.now()) return cached.url;

    const url = this.media.createSignedUrl(path, MEDIA_URL_LIFETIME)
      .then(result => dataOf(result, 'Не удалось открыть вложение. Попробуйте снова.').signedUrl);
    const pending = { url, until: Date.now() + (MEDIA_URL_LIFETIME - 30) * 1000 };
    this.mediaUrls.set(path, pending);
    try {
      return await url;
    } catch (error) {
      if (this.mediaUrls.get(path) === pending) this.mediaUrls.delete(path);
      throw error;
    }
  }

  subscribe(groupId, onChange, onStatus = () => {}) {
    const channel = this.client.channel(`journal:${groupId}`);
    let listening = true;
    for (const table of ['journal_entries', 'journal_attachments']) {
      for (const event of ['INSERT', 'UPDATE']) {
        channel.on('postgres_changes', { schema: 'public', table, event, filter: `group_id=eq.${groupId}` }, payload => {
          if (!listening) return;
          if (table === 'journal_attachments' && payload.new?.deleted_at) {
            this.mediaUrls.delete(payload.new.path);
          }
          onChange(payload);
        });
      }
    }
    channel.subscribe(status => { if (listening) onStatus(status); });
    return () => {
      listening = false;
      void this.client.removeChannel(channel).catch(() => null);
    };
  }

  onSignOut(callback) {
    this.client.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') {
        this.mediaUrls.clear();
        callback();
      }
    });
  }

  async signOut() {
    dataOf(await this.client.auth.signOut({ scope: 'local' }));
    this.mediaUrls.clear();
  }
}
