create extension if not exists pgcrypto with schema extensions;
create extension if not exists supabase_vault with schema vault;

create schema notes_student_private;
revoke all on schema notes_student_private from public, anon, authenticated;
grant usage on schema notes_student_private to service_role;

select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'polya_student_login_v1',
  'Stable HMAC key for the separate Polya student sign-in endpoint'
);

create table notes_student_private.invitations (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  account_id uuid not null unique default gen_random_uuid(),
  code_hash text unique check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  check ((code_hash is null) = (used_at is null))
);

create table notes_student_private.attempts (
  source_hash text not null,
  bucket timestamptz not null,
  count integer not null check (count > 0),
  primary key (source_hash, bucket)
);
create index notes_student_attempts_bucket_idx on notes_student_private.attempts (bucket);

alter table notes_student_private.invitations enable row level security;
alter table notes_student_private.attempts enable row level security;
revoke all on all tables in schema notes_student_private from public, anon, authenticated;
grant select, update on notes_student_private.invitations to service_role;
grant select, insert, update, delete on notes_student_private.attempts to service_role;

-- Keep Vault read access in this single unexposed function. The service-only
-- caller receives the derivation for one domain and input, never the Vault key.
create function notes_student_private.derive(domain text, input text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select encode(extensions.hmac(domain || ':' || input, decrypted_secret, 'sha256'), 'hex')
  from vault.decrypted_secrets
  where name = 'polya_student_login_v1';
$$;
revoke all on function notes_student_private.derive(text, text) from public, anon, authenticated;
grant execute on function notes_student_private.derive(text, text) to service_role;

create function public.notes_student_credentials(p_code_hash text, p_invitation_hash text, p_source_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  now_at timestamptz := statement_timestamp();
  bucket_at timestamptz := date_bin(interval '5 minutes', now_at, timestamptz '2000-01-01 00:00:00+00');
  source_key text;
  code_key text;
  account uuid;
  attempted integer;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_source_hash is null or p_source_hash !~ '^[0-9a-f]{64}$'
     or (p_invitation_hash is not null and p_invitation_hash !~ '^[0-9a-f]{64}$') then
    return jsonb_build_object('status', 'denied');
  end if;
  source_key := notes_student_private.derive('source-v1', p_source_hash);
  code_key := notes_student_private.derive('code-v1', p_code_hash);
  if source_key is null or code_key is null then
    raise exception 'Polya student authentication key is missing';
  end if;

  insert into notes_student_private.attempts as a (source_hash, bucket, count)
    values (source_key, bucket_at, 1)
    on conflict (source_hash, bucket) do update set count = a.count + 1 where a.count < 12
    returning count into attempted;
  if attempted is null then
    return jsonb_build_object('status', 'limited');
  end if;
  if attempted = 1 then
    delete from notes_student_private.attempts where bucket < bucket_at - interval '1 hour';
  end if;

  if p_invitation_hash is null then
    select account_id into account from notes_student_private.invitations where code_hash = code_key;
  else
    -- One update atomically claims the invitation. A timed-out client can
    -- retry with the same pair, while a different code cannot replace it.
    begin
      update notes_student_private.invitations
        set code_hash = code_key, used_at = now_at
        where token_hash = p_invitation_hash and used_at is null and expires_at > now_at
        returning account_id into account;
    exception when unique_violation then
      return jsonb_build_object('status', 'unavailable');
    end;
    if account is null then
      select account_id into account from notes_student_private.invitations
        where token_hash = p_invitation_hash and code_hash = code_key;
    end if;
  end if;
  if account is null then
    return jsonb_build_object('status', 'denied');
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'email', 'student-' || account::text || '@polya.invalid',
    'password', 'Ps2!' || notes_student_private.derive('password-v1', account::text)
  );
end;
$$;
revoke all on function public.notes_student_credentials(text, text, text) from public, anon, authenticated;
grant execute on function public.notes_student_credentials(text, text, text) to service_role;
