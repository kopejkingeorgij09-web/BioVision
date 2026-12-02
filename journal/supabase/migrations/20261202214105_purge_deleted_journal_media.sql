create function journal_private.can_purge_upload(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.journal_attachments as attachment
    join public.journal_entries as entry
      on entry.id = attachment.entry_id and entry.group_id = attachment.group_id
    join journal_private.members as member
      on member.group_id = attachment.group_id
      and member.user_id = (select journal_private.session_user_id())
    where attachment.path = p_path and attachment.deleted_at is not null
      and (member.role = 'owner' or member.user_id = entry.author_id)
  )
$$;

create function journal_private.pending_media_purge(p_group_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(
    jsonb_agg(jsonb_build_object('id', pending.id, 'path', pending.path) order by pending.deleted_at, pending.id),
    '[]'::jsonb
  )
  from (
    select attachment.id, attachment.path, attachment.deleted_at
    from public.journal_attachments as attachment
    join storage.objects as stored on stored.bucket_id = 'journal-media' and stored.name = attachment.path
    where attachment.group_id = p_group_id and attachment.deleted_at is not null
      and journal_private.can_purge_upload(attachment.path)
    order by attachment.deleted_at, attachment.id
    limit 30
  ) as pending
$$;

create function public.journal_pending_media_purge(p_group_id uuid)
returns jsonb language sql stable set search_path = ''
as $$ select journal_private.pending_media_purge(p_group_id) $$;

revoke all on function journal_private.can_purge_upload(text) from public, anon, authenticated, service_role;
grant execute on function journal_private.can_purge_upload(text) to public;
revoke all on function
  journal_private.pending_media_purge(uuid), public.journal_pending_media_purge(uuid)
from public, anon, authenticated, service_role;
grant execute on function
  journal_private.pending_media_purge(uuid), public.journal_pending_media_purge(uuid)
to authenticated;

-- The Storage API also needs SELECT for remove(). Grant it for that exact
-- operation only, so tombstones cannot be listed, signed, or downloaded.
alter policy journal_storage_select_guard on storage.objects
  using (
    bucket_id <> 'journal-media'
    or journal_private.can_read_upload(name, owner_id)
    or (
      storage.allow_only_operation('object.delete_many')
      and journal_private.can_purge_upload(name)
    )
  );

alter policy journal_storage_delete_guard on storage.objects
  using (
    bucket_id <> 'journal-media'
    or journal_private.can_remove_upload(name, owner_id)
    or (
      storage.allow_only_operation('object.delete_many')
      and journal_private.can_purge_upload(name)
    )
  );

-- Never reuse an attachment path, including after the object was purged.
alter policy journal_storage_insert_guard on storage.objects
  with check (
    bucket_id <> 'journal-media' or journal_private.can_remove_upload(name, owner_id)
  );
