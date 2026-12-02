-- Plain body remains the fallback for existing clients and search.
-- Renderers still rebuild HTML from their allowlist before displaying it.
create function journal_private.valid_body_format(p_document jsonb)
returns boolean language sql immutable strict set search_path = ''
as $$
  select case when jsonb_typeof(p_document) = 'object' then coalesce(
    p_document->'v' = '1'::jsonb
    and jsonb_typeof(p_document->'html') = 'string'
    and (p_document - 'v' - 'html') = '{}'::jsonb
    and octet_length(p_document->>'html') <= 262144
    and p_document->>'html' ~ '[^[:space:]]',
    false
  ) else false end
$$;

revoke all on function journal_private.valid_body_format(jsonb)
from public, anon, authenticated, service_role;

alter table public.journal_entries
  add column body_format jsonb,
  add constraint journal_valid_body_format check (
    body_format is null or (
      deleted_at is null and body ~ '[^[:space:]]'
      and journal_private.valid_body_format(body_format)
    )
  );

-- Replace the signature so PostgREST has one RPC to resolve. Its trailing
-- default distinguishes older clients from clients explicitly clearing format.
drop function public.journal_save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[]);
drop function journal_private.save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[]);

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
  p_removed_attachment_ids uuid[],
  p_body_format jsonb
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
  legacy_body boolean := p_body_format = '"journal-body-format-omitted-v1"'::jsonb;
  entry_body_format jsonb;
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
  if p_body_format is not null and p_body_format <> 'null'::jsonb and not legacy_body then
    if entry_body !~ '[^[:space:]]' or not journal_private.valid_body_format(p_body_format) then
      raise exception 'journal_invalid_body_format';
    end if;
    entry_body_format := p_body_format;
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

    if legacy_body and entry_row.body = entry_body then
      entry_body_format := entry_row.body_format;
    end if;

    update public.journal_entries
      set title = entry_title, body = entry_body, body_format = entry_body_format,
          status = p_status, scheduled_at = p_scheduled_at,
          completed_at = p_completed_at, updated_at = write_time
      where id = p_entry_id
      returning * into entry_row;
  else
    if p_expected_updated_at is not null then
      raise exception 'journal_conflict';
    end if;
    insert into public.journal_entries
      (id, group_id, author_id, author_name, title, body, body_format, status, scheduled_at, completed_at, created_at, updated_at)
    values (p_entry_id, p_group_id, caller, caller_name, entry_title, entry_body, entry_body_format,
      p_status, p_scheduled_at, p_completed_at, write_time, write_time)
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

create or replace function journal_private.delete_entry(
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
    set title = '', body = '', body_format = null, deleted_at = write_time, updated_at = write_time
    where id = p_entry_id
    returning * into entry_row;

  update public.journal_attachments
    set deleted_at = write_time
    where group_id = p_group_id and entry_id = p_entry_id and deleted_at is null;

  return to_jsonb(entry_row);
end
$$;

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
  p_removed_attachment_ids uuid[] default null,
  p_body_format jsonb default '"journal-body-format-omitted-v1"'::jsonb
)
returns jsonb language sql set search_path = ''
as $$ select journal_private.save_entry(
  p_group_id, p_entry_id, p_title, p_body, p_status, p_scheduled_at, p_completed_at, p_attachments,
  p_expected_updated_at, p_removed_attachment_ids, p_body_format
) $$;

revoke all on function
  journal_private.save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[], jsonb),
  public.journal_save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[], jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  journal_private.save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[], jsonb),
  public.journal_save_entry(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, timestamptz, uuid[], jsonb)
to authenticated;

notify pgrst, 'reload schema';
