create function journal_private.rotate_recovery_code(p_group_id uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := journal_private.session_user_id();
  next_hash bytea := journal_private.code_hash(p_code, 24);
begin
  if journal_private.member_role(p_group_id) is distinct from 'owner' then
    raise exception 'journal_forbidden' using errcode = '42501';
  end if;
  if next_hash is null then
    raise exception 'journal_invalid_recovery';
  end if;

  update journal_private.groups
    set recovery_hash = next_hash
    where id = p_group_id
      and invite_hash is distinct from next_hash;
  if not found then
    raise exception 'journal_invalid_recovery';
  end if;

  return journal_private.membership(p_group_id, caller);
exception when unique_violation then
  raise exception 'journal_code_taken';
end
$$;

create function public.journal_rotate_recovery_code(p_group_id uuid, p_code text)
returns jsonb language sql set search_path = ''
as $$ select journal_private.rotate_recovery_code(p_group_id, p_code) $$;

revoke all on function
  journal_private.rotate_recovery_code(uuid, text),
  public.journal_rotate_recovery_code(uuid, text)
from public, anon, authenticated, service_role;
grant execute on function
  journal_private.rotate_recovery_code(uuid, text),
  public.journal_rotate_recovery_code(uuid, text)
to authenticated;

notify pgrst, 'reload schema';
