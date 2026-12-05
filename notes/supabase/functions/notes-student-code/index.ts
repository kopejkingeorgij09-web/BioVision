const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const json = { 'Content-Type': 'application/json' };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const url = Deno.env.get('SUPABASE_URL')!;
const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceHeaders = { apikey: service, Authorization: 'Bearer ' + service, ...json };
const encoder = new TextEncoder();
const serviceError = () => reply({ message: 'Сервис входа временно недоступен. Попробуй позже.' }, 503);
const rateLimit = () => reply({ message: 'Слишком много попыток. Попробуй позже.' }, 429);
const badFormat = () => reply({ message: 'Проверь формат личного кода или приглашения.' }, 400);
const badCredentials = () => reply({ message: 'Личный код или приглашение не подошли.' }, 401);

async function body(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > 1024) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    let input = '', size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(input + decoder.decode());
      size += value.byteLength;
      if (size > 1024) { await reader.cancel(); return null; }
      input += decoder.decode(value, { stream: true });
    }
  } catch { return null; }
  finally { reader.releaseLock(); }
}

async function sha256(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function signIn(email: string, password: string) {
  return fetch(url + '/auth/v1/token?grant_type=password', {
    method: 'POST', headers: { ...json, apikey: anon }, body: JSON.stringify({ email, password }),
  });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return reply({ message: 'Метод недоступен.' }, 405);
  try {
    const input = await body(request);
    if (typeof input?.code !== 'string') return badFormat();
    const code = input.code.normalize('NFKC').trim();
    const size = Array.from(code).length;
    if (size < 20 || size > 100 || /[\0\uD800-\uDFFF]/u.test(code)) return badFormat();
    const invitation = typeof input.invitation === 'string' ? input.invitation.trim().replace(/-/g, '').toLowerCase() : '';
    if (input.invitation != null && !/^[a-f0-9]{64}$/.test(invitation)) return badFormat();

    const ip = request.headers.get('cf-connecting-ip')?.trim() ?? '';
    const source = /^[0-9a-f:.]{2,45}$/i.test(ip) ? ip.toLowerCase() : 'unattributed';
    const [codeHash, inviteHash, sourceHash] = await Promise.all([
      sha256(code), invitation ? sha256(invitation) : null, sha256(source),
    ]);
    const lookup = await fetch(url + '/rest/v1/rpc/notes_student_credentials', {
      method: 'POST', headers: serviceHeaders,
      body: JSON.stringify({ p_code_hash: codeHash, p_invitation_hash: inviteHash, p_source_hash: sourceHash }),
    });
    if (!lookup.ok) return serviceError();
    const credentials = await lookup.json();
    if (credentials.status === 'limited') return rateLimit();
    if (credentials.status === 'unavailable') return reply({ message: 'Выбери другой личный код.' }, 409);
    if (credentials.status === 'denied') return badCredentials();
    if (credentials.status !== 'ok' || typeof credentials.email !== 'string' || typeof credentials.password !== 'string') return serviceError();

    const { email, password } = credentials;
    let response = await signIn(email, password);
    if (response.status === 400 && (await response.json().catch(() => null))?.error_code === 'invalid_credentials') {
      const created = await fetch(url + '/auth/v1/admin/users', {
        method: 'POST', headers: serviceHeaders,
        body: JSON.stringify({ email, password, email_confirm: true, app_metadata: { notes_access_code: true, notes_student: true } }),
      });
      // A retry or a second device can create the same reserved identity first.
      if (!created.ok && ![409, 422].includes(created.status)) return serviceError();
      response = await signIn(email, password);
    }
    if (response.status === 429) return rateLimit();
    if (!response.ok) return serviceError();
    return reply(await response.json());
  } catch { return serviceError(); }
});
