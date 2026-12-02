type Mode = "create" | "join" | "recover";
type JsonRecord = Record<string, unknown>;

type AccessRequest = {
  mode: Mode;
  groupName: string;
  memberName: string;
  code: string;
  recoveryCode: string;
  setupCode: string;
};

const pagesOrigin = "https://kopejkingeorgij09-web.github.io";
const localOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;
const allowedOrigins = (Deno.env.get("JOURNAL_ALLOWED_ORIGINS") ?? "")
  .split(",").map((origin) => origin.trim()).filter(Boolean);
const apiUrl = Deno.env.get("SUPABASE_URL") ?? "";
const publicKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const maxBodyBytes = 2_048;
const requestTimeout = 12_000;
const pgErrorCode = /^(?:[A-Z0-9]{5}|PGRST\d{3})$/;

class UpstreamFailure extends Error {
  constructor(readonly status: number, readonly payload: JsonRecord | null) {
    super("Supabase request failed");
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function corsHeaders(origin: string | null) {
  const headers = new Headers({
    "Vary": "Origin",
    "Cache-Control": "no-store",
  });
  if (
    origin &&
    (origin === pagesOrigin || localOrigin.test(origin) || allowedOrigins.includes(origin))
  ) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set(
      "Access-Control-Allow-Headers",
      "authorization, x-client-info, apikey, content-type, x-supabase-client-platform",
    );
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Max-Age", "600");
  }
  return headers;
}

function response(headers: Headers, status: number, payload: JsonRecord) {
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(payload), { status, headers });
}

function failure(headers: Headers, status: number, code: string) {
  return response(headers, status, { error: code, code });
}

async function readJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.match(/^application\/json(?:\s*;|$)/i)) return null;
  if (!request.body || Number(request.headers.get("content-length")) > maxBodyBytes) return null;

  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBodyBytes);
  let length = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      if (length + chunk.value.length > maxBodyBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function trim(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeCode(value: unknown) {
  const input = trim(value);
  if (!/^[a-z0-9-]{1,90}$/i.test(input)) return "";
  return input.replaceAll("-", "").toUpperCase();
}

function validCode(code: string, minimum: number) {
  return code.length >= minimum && code.length <= 64;
}

function parseAccessRequest(value: unknown): AccessRequest | null {
  if (!isRecord(value)) return null;
  const { mode } = value;
  if (mode !== "create" && mode !== "join" && mode !== "recover") return null;

  const groupName = trim(value.groupName) || "Журнал группы";
  const memberName = trim(value.memberName);
  const code = normalizeCode(value.code);
  const recoveryCode = normalizeCode(value.recoveryCode);
  const setupCode = normalizeCode(value.setupCode);

  if (!memberName || memberName.length > 60 || groupName.length > 80) return null;
  if (mode !== "recover" && !validCode(code, 16)) return null;
  if (mode !== "join" && !validCode(recoveryCode, 24)) return null;
  if (mode === "create" && !validCode(setupCode, 24)) return null;

  return { mode, groupName, memberName, code, recoveryCode, setupCode };
}

async function clientKey(request: Request) {
  // The hosted gateway supplies Cloudflare's connecting IP. Use one shared
  // limit if the edge runtime does not provide it, including in local runs.
  const connectingIp = request.headers.get("cf-connecting-ip")?.trim().toLowerCase();
  const ip = connectingIp && /^[0-9a-f:.]{1,45}$/.test(connectingIp) ? connectingIp : "unknown";
  const input = new TextEncoder().encode(`${serviceKey}\0${ip}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function requestSupabase(
  path: string,
  key: string,
  token: string,
  body: JsonRecord,
  method = "POST",
) {
  const result = await fetch(new URL(path, apiUrl), {
    method,
    headers: {
      "apikey": key,
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(requestTimeout),
  });
  if (!result.ok) {
    const data: unknown = await result.json().catch(() => null);
    throw new UpstreamFailure(result.status, isRecord(data) ? data : null);
  }
  if (method === "DELETE" && result.status === 204) return null;
  return await result.json() as unknown;
}

function serviceRequest(path: string, body: JsonRecord, method = "POST") {
  return requestSupabase(path, serviceKey, serviceKey, body, method);
}

function userRpc(path: string, token: string, args: JsonRecord) {
  return requestSupabase(`/rest/v1/rpc/${path}`, publicKey, token, args);
}

function registerMembership(input: AccessRequest, token: string) {
  const { mode, groupName, memberName, code, recoveryCode, setupCode } = input;
  if (mode === "create") {
    return userRpc("journal_create", token, {
      p_group_name: groupName,
      p_member_name: memberName,
      p_code: code,
      p_recovery_code: recoveryCode,
      p_setup_code: setupCode,
    });
  }
  if (mode === "recover") {
    return userRpc("journal_recover", token, { p_code: recoveryCode, p_member_name: memberName });
  }
  return userRpc("journal_join", token, { p_code: code, p_member_name: memberName });
}

function isMembership(value: unknown): value is JsonRecord {
  return isRecord(value) && typeof value.group_id === "string" &&
    typeof value.group_name === "string" &&
    typeof value.member_name === "string" && (value.role === "member" || value.role === "owner");
}

function confirmedRollback(error: unknown): error is UpstreamFailure {
  return error instanceof UpstreamFailure &&
    [400, 401, 403, 404, 409, 422].includes(error.status) &&
    typeof error.payload?.code === "string" && pgErrorCode.test(error.payload.code);
}

async function removeUser(id: string) {
  try {
    await serviceRequest(`/auth/v1/admin/users/${encodeURIComponent(id)}`, {
      should_soft_delete: false,
    }, "DELETE");
  } catch {
    console.error("Journal could not clean up an unused device account");
  }
}

async function grantAccess(input: AccessRequest, headers: Headers) {
  const email = `journal-${crypto.randomUUID()}@example.invalid`;
  const password = `Aa1!${crypto.randomUUID()}${crypto.randomUUID().slice(0, 12)}`;
  const user = await serviceRequest("/auth/v1/admin/users", {
    email,
    password,
    email_confirm: true,
    app_metadata: { journal_access: true },
  });
  if (!isRecord(user) || typeof user.id !== "string") throw new Error("Missing device account");

  let removeUnboundUser = true;
  try {
    const session = await requestSupabase(
      "/auth/v1/token?grant_type=password",
      publicKey,
      publicKey,
      { email, password },
    );
    if (
      !isRecord(session) || typeof session.access_token !== "string" ||
      typeof session.refresh_token !== "string"
    ) {
      throw new Error("Missing device session");
    }

    // A timeout or invalid response can happen after the transaction commits.
    // Delete the device only when the membership write was rolled back or absent.
    removeUnboundUser = false;
    let membership: unknown;
    try {
      membership = await registerMembership(input, session.access_token);
    } catch (error) {
      const rolledBack = confirmedRollback(error);
      removeUnboundUser = rolledBack;
      if (
        rolledBack && typeof error.payload?.message === "string" &&
        /^journal_[a-z_]{1,60}$/.test(error.payload.message)
      ) {
        return failure(headers, 403, error.payload.message);
      }
      throw error;
    }
    if (membership === null && input.mode !== "create") {
      removeUnboundUser = true;
      return failure(headers, 403, "access_denied");
    }
    if (!isMembership(membership)) throw new Error("Missing journal membership");

    return response(headers, 200, {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      membership,
    });
  } finally {
    if (removeUnboundUser) await removeUser(user.id);
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get("origin");
  const headers = corsHeaders(origin);
  if (origin && !headers.has("Access-Control-Allow-Origin")) {
    return failure(headers, 403, "access_denied");
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") {
    headers.set("Allow", "POST, OPTIONS");
    return failure(headers, 405, "invalid_input");
  }

  const input = parseAccessRequest(await readJson(request));
  if (!input) return failure(headers, 400, "invalid_input");
  if (!apiUrl || !publicKey || !serviceKey) return failure(headers, 503, "server_error");

  try {
    const preflight = await serviceRequest("/rest/v1/rpc/journal_auth_preflight", {
      p_action: input.mode,
      p_code: input.mode === "recover" ? input.recoveryCode : input.code,
      p_client_key: await clientKey(request),
      p_setup_code: input.mode === "create" ? input.setupCode : null,
    });
    if (preflight === "limited") return failure(headers, 429, "rate_limited");
    if (preflight === "invalid") {
      const code = input.mode === "create" ? "journal_invalid_setup" : "access_denied";
      return failure(headers, 403, code);
    }
    if (preflight !== "ok") throw new Error("Unexpected access check result");

    return await grantAccess(input, headers);
  } catch (error) {
    if (error instanceof UpstreamFailure && error.status === 429) {
      return failure(headers, 429, "rate_limited");
    }
    console.error(
      "Journal access request failed",
      error instanceof UpstreamFailure ? error.status : "unexpected response",
    );
    return failure(headers, 502, "server_error");
  }
});
