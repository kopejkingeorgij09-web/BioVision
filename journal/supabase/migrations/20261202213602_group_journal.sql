create schema journal_private;
revoke all on schema journal_private from public, anon, authenticated;
grant usage on schema journal_private to authenticated, service_role;

create table journal_private.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_hash bytea not null unique,
  recovery_hash bytea unique,
  created_at timestamptz not null default now()
);

create table journal_private.members (
  group_id uuid not null references journal_private.groups on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  role text not null check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index journal_member_by_user on journal_private.members (user_id, group_id);

create table journal_private.bootstrap_codes (
  code_hash bytea primary key check (length(code_hash) = 32),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table journal_private.access_attempts (
  attempt_key text primary key,
  started_at timestamptz not null,
  attempts integer not null
);

create index journal_attempts_by_start on journal_private.access_attempts (started_at);

create table public.journal_entries (
  id uuid primary key,
  group_id uuid not null references journal_private.groups on delete cascade,
  author_id uuid not null,
  author_name text not null,
  title text not null,
  body text not null,
  status text not null check (status in ('planned', 'done')),
  scheduled_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (group_id, id),
  constraint journal_valid_entry_time check (
    (status = 'planned' and scheduled_at is not null and completed_at is null)
    or (status = 'done' and completed_at is not null)
  )
);

create index journal_active_entries_by_date
  on public.journal_entries (group_id, scheduled_at desc, completed_at desc, id)
  where deleted_at is null;

create table public.journal_attachments (
  id uuid primary key,
  group_id uuid not null,
  entry_id uuid not null,
  path text not null unique,
  name text not null,
  mime_type text not null,
  size bigint not null check (size between 1 and 52428800),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (group_id, entry_id) references public.journal_entries (group_id, id) on delete cascade
);

create index journal_attachments_by_entry on public.journal_attachments (group_id, entry_id);

alter table journal_private.groups enable row level security;
alter table journal_private.members enable row level security;
alter table journal_private.access_attempts enable row level security;
alter table journal_private.bootstrap_codes enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_attachments enable row level security;

revoke all on all tables in schema journal_private from public, anon, authenticated;
revoke all on public.journal_entries, public.journal_attachments from public, anon, authenticated;
grant select on public.journal_entries, public.journal_attachments to authenticated;

create function journal_private.code_hash(p_code text, p_minimum integer)
returns bytea language sql immutable set search_path = ''
as $$
  select case
    when length(p_code) <= 95
      and btrim(p_code) collate "C" ~ '^[A-Za-z0-9-]+$'
      and length(replace(btrim(p_code), '-', '')) between p_minimum and 64
    then sha256(convert_to(upper(replace(btrim(p_code), '-', '') collate "C"), 'UTF8'))
    else null
  end
$$;

create function journal_private.session_user_id()
returns uuid language sql stable security definer set search_path = ''
as $$
  select case
    when auth.jwt()->'app_metadata'->>'journal_access' = 'true' then auth.uid()
    when auth.jwt()->>'is_anonymous' = 'true'
      and not exists (select 1 from journal_private.bootstrap_codes) then auth.uid()
  end
$$;

create function journal_private.member_role(p_group_id uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select member.role
  from journal_private.members as member
  where member.group_id = p_group_id
    and member.user_id = (select journal_private.session_user_id())
$$;

create function journal_private.membership(p_group_id uuid, p_user_id uuid)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'group_id', journal_group.id,
    'group_name', journal_group.name,
    'member_name', member.name,
    'role', member.role
  )
  from journal_private.members as member
  join journal_private.groups as journal_group on journal_group.id = member.group_id
  where member.group_id = p_group_id and member.user_id = p_user_id
$$;

-- An atomic counter across sessions handled by an Edge Function, or per Auth user
-- for direct RPC calls. Rejected requests do not extend a window.
create function journal_private.allow_attempt(p_key text, p_limit integer)
returns boolean language plpgsql set search_path = ''
as $$
declare
  attempt_time timestamptz := clock_timestamp();
  accepted integer;
begin
  insert into journal_private.access_attempts as access_attempt (attempt_key, started_at, attempts)
  values (p_key, attempt_time, 1)
  on conflict (attempt_key) do update
  set started_at = case
      when access_attempt.started_at <= attempt_time - interval '15 minutes' then attempt_time
      else access_attempt.started_at
    end,
    attempts = case
      when access_attempt.started_at <= attempt_time - interval '15 minutes' then 1
      else access_attempt.attempts + 1
    end
  where access_attempt.started_at <= attempt_time - interval '15 minutes'
    or access_attempt.attempts < p_limit
  returning 1 into accepted;

  return accepted is not null;
end
$$;

create function journal_private.auth_preflight(
  p_action text, p_code text, p_client_key text, p_setup_code text
)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  attempt_hash bytea;
begin
  if p_action is null or p_action not in ('create', 'join', 'recover')
    or p_client_key is null or p_client_key collate "C" !~ '^[a-f0-9]{64}$' then
    return 'invalid';
  end if;

  if not journal_private.allow_attempt('edge:' || p_client_key, 20) then
    return 'limited';
  end if;

  -- Sample maintenance keeps stale keys bounded without locking every auth call.
  if random() < 0.02 then
    delete from journal_private.access_attempts where started_at < now() - interval '1 day';
  end if;

  if p_action = 'create' then
    return case
      when journal_private.code_hash(p_code, 16) is not null and exists (
        select 1 from journal_private.bootstrap_codes
        where code_hash = journal_private.code_hash(p_setup_code, 24) and consumed_at is null
      ) then 'ok'
      else 'invalid'
    end;
  end if;

  attempt_hash := journal_private.code_hash(p_code, case when p_action = 'recover' then 24 else 16 end);
  if exists (
    select 1 from journal_private.groups as journal_group
    where (p_action = 'join' and journal_group.invite_hash = attempt_hash)
      or (p_action = 'recover' and journal_group.recovery_hash = attempt_hash)
  ) then
    return 'ok';
  end if;

  return 'invalid';
end
$$;

create function journal_private.create_group(
  p_group_name text, p_member_name text, p_code text, p_recovery_code text, p_setup_code text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := journal_private.session_user_id();
  group_name text := btrim(p_group_name);
  member_name text := btrim(p_member_name);
  share_hash bytea := journal_private.code_hash(p_code, 16);
  owner_hash bytea := journal_private.code_hash(p_recovery_code, 24);
  new_group uuid;
begin
  if caller is null then
    raise exception 'journal_forbidden' using errcode = '42501';
  end if;
  if group_name is null or length(group_name) not between 1 and 80
    or member_name is null or length(member_name) not between 1 and 80 then
    raise exception 'journal_invalid_name';
  end if;
  if share_hash is null then
    raise exception 'journal_invalid_code';
  end if;
  if p_recovery_code is not null and (owner_hash is null or owner_hash = share_hash) then
    raise exception 'journal_invalid_recovery';
  end if;

  if auth.jwt()->'app_metadata'->>'journal_access' = 'true' then
    update journal_private.bootstrap_codes
      set consumed_at = clock_timestamp()
      where code_hash = journal_private.code_hash(p_setup_code, 24) and consumed_at is null;
    if not found then
      raise exception 'journal_invalid_setup';
    end if;
  end if;

  insert into journal_private.groups (name, invite_hash, recovery_hash)
  values (group_name, share_hash, owner_hash)
  returning id into new_group;

  insert into journal_private.members (group_id, user_id, name, role)
  values (new_group, caller, member_name, 'owner');

  return journal_private.membership(new_group, caller);
exception when unique_violation then
  raise exception 'journal_code_taken';
end
$$;

create function journal_private.enter_group(p_code text, p_member_name text, p_recover boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := journal_private.session_user_id();
  member_name text := btrim(p_member_name);
  supplied_hash bytea := journal_private.code_hash(p_code, case when p_recover then 24 else 16 end);
  matched_group uuid;
begin
  if caller is null then
    raise exception 'journal_forbidden' using errcode = '42501';
  end if;
  if member_name is null or length(member_name) not between 1 and 80 then
    raise exception 'journal_invalid_name';
  end if;
  if not journal_private.allow_attempt('user:' || caller::text, 12) then
    raise exception 'journal_rate_limited';
  end if;

  select id into matched_group from journal_private.groups
  where (p_recover and recovery_hash = supplied_hash)
    or (not p_recover and invite_hash = supplied_hash)
  for share;

  if matched_group is null then
    return null;
  end if;

  insert into journal_private.members as member (group_id, user_id, name, role)
  values (matched_group, caller, member_name, case when p_recover then 'owner' else 'member' end)
  on conflict (group_id, user_id) do update
    set name = excluded.name,
        role = case when p_recover then 'owner' else member.role end;

  return journal_private.membership(matched_group, caller);
end
$$;

create function journal_private.list_memberships()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(journal_private.membership(member.group_id, member.user_id)
    order by member.joined_at, member.group_id), '[]'::jsonb)
  from journal_private.members as member
  where member.user_id = (select journal_private.session_user_id())
$$;

create function journal_private.rotate_code(p_group_id uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := journal_private.session_user_id();
  next_hash bytea := journal_private.code_hash(p_code, 16);
begin
  if journal_private.member_role(p_group_id) is distinct from 'owner' then
    raise exception 'journal_forbidden' using errcode = '42501';
  end if;
  if next_hash is null then
    raise exception 'journal_invalid_code';
  end if;

  update journal_private.groups
    set invite_hash = next_hash
    where id = p_group_id and recovery_hash is distinct from next_hash;
  if not found then
    raise exception 'journal_invalid_recovery';
  end if;

  return journal_private.membership(p_group_id, caller);
exception when unique_violation then
  raise exception 'journal_code_taken';
end
$$;

create function journal_private.save_entry(
  p_group_id uuid,
  p_entry_id uuid,
  p_title text,
  p_body text,
  p_status text,
  p_scheduled_at timestamptz,
  p_completed_at timestamptz,
  p_attachments jsonb,
  p_expected_updated_at timestamptz,
  p_removed_attachment_ids uuid[]
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := journal_private.session_user_id();
  caller_name text;
  caller_role text;
  entry_row public.journal_entries%rowtype;
  entry_title text := btrim(p_title);
  entry_body text := coalesce(p_body, '');
  write_time timestamptz;
  attachments jsonb := coalesce(p_attachments, '[]'::jsonb);
  attachment jsonb;
  attachment_id uuid;
  attachment_path text;
  attachment_name text;
  attachment_mime text;
  attachment_size bigint;
  actual_metadata jsonb;
begin
  select name, role into caller_name, caller_role
  from journal_private.members where group_id = p_group_id and user_id = caller;
  if caller_role is null then
    raise exception 'journal_forbidden' using errcode = '42501';
  end if;
  if p_entry_id is null or entry_title is null or length(entry_title) not between 1 and 160
    or length(entry_body) > 10000
    or p_status is null or p_status not in ('planned', 'done')
    or (p_status = 'planned' and (p_scheduled_at is null or p_completed_at is not null))
    or (p_status = 'done' and p_completed_at is null)
    or (p_scheduled_at is not null and not isfinite(p_scheduled_at))
    or (p_completed_at is not null and not isfinite(p_completed_at)) then
    raise exception 'journal_invalid_entry';
  end if;
  if jsonb_typeof(attachments) <> 'array' then
    raise exception 'journal_invalid_attachment';
  end if;
  if jsonb_array_length(attachments) > 12 or coalesce(cardinality(p_removed_attachment_ids), 0) > 12 then
    raise exception 'journal_invalid_attachment';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('journal-entry:' || p_entry_id::text, 0));
  write_time := clock_timestamp();

  select * into entry_row from public.journal_entries where id = p_entry_id for update;
  if found then
    if entry_row.group_id <> p_group_id or (entry_row.author_id <> caller and caller_role <> 'owner') then
      raise exception 'journal_forbidden' using errcode = '42501';
    end if;
    if entry_row.deleted_at is not null or p_expected_updated_at is distinct from entry_row.updated_at then
      raise exception 'journal_conflict';
    end if;

    update public.journal_entries
      set title = entry_title, body = entry_body, status = p_status, scheduled_at = p_scheduled_at,
          completed_at = p_completed_at, updated_at = write_time
      where id = p_entry_id
      returning * into entry_row;
  else
    if p_expected_updated_at is not null then
      raise exception 'journal_conflict';
    end if;
    insert into public.journal_entries
      (id, group_id, author_id, author_name, title, body, status, scheduled_at, completed_at, created_at, updated_at)
    values (p_entry_id, p_group_id, caller, caller_name, entry_title, entry_body, p_status,
      p_scheduled_at, p_completed_at, write_time, write_time)
    returning * into entry_row;
  end if;

  update public.journal_attachments
    set deleted_at = write_time
    where group_id = p_group_id and entry_id = p_entry_id and deleted_at is null
      and id = any(p_removed_attachment_ids);

  if jsonb_array_length(attachments) + (
    select count(*) from public.journal_attachments
    where group_id = p_group_id and entry_id = p_entry_id and deleted_at is null
  ) > 12 then
    raise exception 'journal_invalid_attachment';
  end if;

  for attachment in select value from jsonb_array_elements(attachments) loop
    attachment_id := (attachment->>'id')::uuid;
    attachment_path := attachment->>'path';
    attachment_name := btrim(attachment->>'name');
    attachment_mime := attachment->>'mime_type';
    attachment_size := (attachment->>'size')::bigint;
    if attachment_id is null
      or attachment_path is distinct from p_group_id::text || '/' || caller::text || '/' || attachment_id::text
      or attachment_name is null or length(attachment_name) not between 1 and 255
      or attachment_mime is null or attachment_size is null or attachment_size not between 1 and 52428800 then
      raise exception 'journal_invalid_attachment';
    end if;

    select metadata into actual_metadata from storage.objects
    where bucket_id = 'journal-media' and name = attachment_path and owner_id = caller::text;

    if not found then
      raise exception 'journal_upload_missing';
    end if;
    if actual_metadata->>'mimetype' is distinct from attachment_mime
      or actual_metadata->>'size' is distinct from attachment_size::text then
      raise exception 'journal_invalid_attachment';
    end if;

    insert into public.journal_attachments
      (id, group_id, entry_id, path, name, mime_type, size, created_at)
    values
      (attachment_id, p_group_id, p_entry_id, attachment_path, attachment_name, attachment_mime, attachment_size, write_time);
  end loop;

  return to_jsonb(entry_row);
exception when invalid_text_representation or numeric_value_out_of_range or unique_violation then
  raise exception 'journal_invalid_attachment';
end
$$;

create function journal_private.delete_entry(
  p_group_id uuid, p_entry_id uuid, p_expected_updated_at timestamptz
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := journal_private.session_user_id();
  caller_role text := journal_private.member_role(p_group_id);
  entry_row public.journal_entries%rowtype;
  write_time timestamptz;
begin
  if caller_role is null or p_entry_id is null then
    raise exception 'journal_forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('journal-entry:' || p_entry_id::text, 0));
  select * into entry_row from public.journal_entries where id = p_entry_id and group_id = p_group_id for update;

  if not found or (entry_row.author_id <> caller and caller_role <> 'owner') then
    raise exception 'journal_forbidden' using errcode = '42501';
  end if;
  if entry_row.deleted_at is not null then
    return to_jsonb(entry_row);
  end if;
  if p_expected_updated_at is distinct from entry_row.updated_at then
    raise exception 'journal_conflict';
  end if;

  write_time := clock_timestamp();
  update public.journal_entries
    set title = '', body = '', deleted_at = write_time, updated_at = write_time
    where id = p_entry_id
    returning * into entry_row;

  update public.journal_attachments
    set deleted_at = write_time
    where group_id = p_group_id and entry_id = p_entry_id and deleted_at is null;

  return to_jsonb(entry_row);
end
$$;

create function journal_private.is_own_upload_path(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case
    when p_path collate "C" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then split_part(p_path, '/', 2) = (select journal_private.session_user_id())::text
      and journal_private.member_role(split_part(p_path, '/', 1)::uuid) is not null
    else false
  end
$$;

create function journal_private.can_remove_upload(p_path text, p_owner_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(p_owner_id = (select journal_private.session_user_id())::text
    and journal_private.is_own_upload_path(p_path)
    and not exists (select 1 from public.journal_attachments where path = p_path), false)
$$;

create function journal_private.can_read_upload(p_path text, p_owner_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.journal_attachments as attachment
    join public.journal_entries as entry on entry.id = attachment.entry_id
      and entry.group_id = attachment.group_id
    where attachment.path = p_path and attachment.deleted_at is null and entry.deleted_at is null
      and journal_private.member_role(attachment.group_id) is not null
  ) or journal_private.can_remove_upload(p_path, p_owner_id)
$$;

create policy journal_read_entries on public.journal_entries for select to authenticated
  using (journal_private.member_role(group_id) is not null);

create policy journal_read_attachment_metadata on public.journal_attachments for select to authenticated
  using (
    journal_private.member_role(group_id) is not null
    and exists (
      select 1 from public.journal_entries as entry
      where entry.id = journal_attachments.entry_id and entry.group_id = journal_attachments.group_id
        and entry.deleted_at is null
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('journal-media', 'journal-media', false, 52428800, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'
]);

-- Restrictive rules cover this bucket even if another feature has broad permissive
-- Storage policies. Requests for the project's other buckets keep their original rules.
create policy journal_storage_select on storage.objects for select to authenticated
  using (bucket_id = 'journal-media');
create policy journal_storage_select_guard on storage.objects as restrictive for select to public
  using (bucket_id <> 'journal-media' or journal_private.can_read_upload(name, owner_id));

create policy journal_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'journal-media');
create policy journal_storage_insert_guard on storage.objects as restrictive for insert to public
  with check (
    bucket_id <> 'journal-media'
    or (owner_id = (select auth.uid())::text and journal_private.is_own_upload_path(name))
  );

create policy journal_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'journal-media');
create policy journal_storage_delete_guard on storage.objects as restrictive for delete to public
  using (bucket_id <> 'journal-media' or journal_private.can_remove_upload(name, owner_id));

create policy journal_storage_update_guard on storage.objects as restrictive for update to public
  using (bucket_id <> 'journal-media')
  with check (bucket_id <> 'journal-media');

-- The Data API exposes small invoker wrappers. Privileged implementations are
-- confined to journal_private, which must stay outside the API's exposed schemas.
create function public.journal_auth_preflight(
  p_action text, p_code text, p_client_key text, p_setup_code text default null
)
returns text language sql set search_path = ''
as $$ select journal_private.auth_preflight(p_action, p_code, p_client_key, p_setup_code) $$;

create function public.journal_create(
  p_group_name text, p_member_name text, p_code text, p_recovery_code text default null,
  p_setup_code text default null
)
returns jsonb language sql set search_path = ''
as $$ select journal_private.create_group(p_group_name, p_member_name, p_code, p_recovery_code, p_setup_code) $$;

create function public.journal_join(p_code text, p_member_name text)
returns jsonb language sql set search_path = ''
as $$ select journal_private.enter_group(p_code, p_member_name, false) $$;

create function public.journal_recover(p_code text, p_member_name text)
returns jsonb language sql set search_path = ''
as $$ select journal_private.enter_group(p_code, p_member_name, true) $$;

create function public.journal_memberships()
returns jsonb language sql stable set search_path = ''
as $$ select journal_private.list_memberships() $$;

create function public.journal_rotate_code(p_group_id uuid, p_code text)
returns jsonb language sql set search_path = ''
as $$ select journal_private.rotate_code(p_group_id, p_code) $$;

create function public.journal_save_entry(
  p_group_id uuid,
  p_entry_id uuid,
  p_title text,
  p_body text,
  p_status text,
  p_scheduled_at timestamptz,
  p_completed_at timestamptz,
  p_attachments jsonb default '[]'::jsonb,
  p_expected_updated_at timestamptz default null,
  p_removed_attachment_ids uuid[] default null
)
returns jsonb language sql set search_path = ''
as $$ select journal_private.save_entry(
  p_group_id, p_entry_id, p_title, p_body, p_status, p_scheduled_at, p_completed_at, p_attachments,
  p_expected_updated_at, p_removed_attachment_ids
) $$;

create function public.journal_delete_entry(
  p_group_id uuid, p_entry_id uuid, p_expected_updated_at timestamptz default null
)
returns jsonb language sql set search_path = ''
as $$ select journal_private.delete_entry(p_group_id, p_entry_id, p_expected_updated_at) $$;

revoke all on all functions in schema journal_private from public, anon, authenticated, service_role;
grant execute on function journal_private.auth_preflight(text, text, text, text) to service_role;

grant execute on function
  journal_private.member_role(uuid),
  journal_private.create_group(text, text, text, text, text),
  journal_private.enter_group(text, text, boolean),
  journal_private.list_memberships(),
  journal_private.rotate_code(uuid, text),
  journal_private.save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[]),
  journal_private.delete_entry(uuid, uuid, timestamptz)
to authenticated;

grant execute on function
  journal_private.is_own_upload_path(text),
  journal_private.can_remove_upload(text, text),
  journal_private.can_read_upload(text, text)
to public;

revoke all on function
  public.journal_auth_preflight(text, text, text, text),
  public.journal_create(text, text, text, text, text),
  public.journal_join(text, text),
  public.journal_recover(text, text),
  public.journal_memberships(),
  public.journal_rotate_code(uuid, text),
  public.journal_save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[]),
  public.journal_delete_entry(uuid, uuid, timestamptz)
from public, anon, authenticated, service_role;

grant execute on function public.journal_auth_preflight(text, text, text, text) to service_role;
grant execute on function
  public.journal_create(text, text, text, text, text),
  public.journal_join(text, text),
  public.journal_recover(text, text),
  public.journal_memberships(),
  public.journal_rotate_code(uuid, text),
  public.journal_save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[]),
  public.journal_delete_entry(uuid, uuid, timestamptz)
to authenticated;

alter publication supabase_realtime add table public.journal_entries, public.journal_attachments;
