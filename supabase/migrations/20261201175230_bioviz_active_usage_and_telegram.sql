-- The new dashboard includes records sent by the active-visit client.
-- Older counters stay available to old clients during rollout.
alter table bv_personal.accounts add column telegram text
  check (telegram is null or telegram ~ '^@[A-Za-z0-9_]{1,32}$');
alter table bv_usage.metrics add column format smallint not null default 1;
create index bv_usage_active_day on bv_usage.metrics(day) where format = 2;

create function public.bv_personal_telegram(p_code text, p_set boolean, p_handle text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid;
  handle text := nullif(btrim(p_handle), '');
begin
  if p_code is null or char_length(p_code) not between 12 and 128
     or exists (select 1 from public._bv_who(p_code) where role = 'admin') then
    raise exception 'denied' using errcode = '42501';
  end if;
  select id into account_id from bv_personal.accounts
    where code_hash = encode(extensions.digest('bioviz-personal-v1:' || p_code, 'sha256'), 'hex');
  if account_id is null then raise exception 'denied' using errcode = '42501'; end if;
  if p_set then
    if handle is not null and handle !~ '^@[A-Za-z0-9_]{1,32}$' then
      raise exception 'Invalid Telegram handle' using errcode = '22023';
    end if;
    update bv_personal.accounts set telegram = handle where id = account_id;
    return handle;
  end if;
  return (select telegram from bv_personal.accounts where id = account_id);
end;
$$;

create function public.bv_active_usage_push(p_code text, p_device text, p_items jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  device_hash text;
begin
  if p_code is not null and p_code <> '' then
    if char_length(p_code) not between 12 and 128
       or exists (select 1 from public._bv_who(p_code) where role = 'admin') then
      raise exception 'denied' using errcode = '42501';
    end if;
    select id into owner_id from bv_personal.accounts
      where code_hash = encode(extensions.digest('bioviz-personal-v1:' || p_code, 'sha256'), 'hex');
    if owner_id is null then raise exception 'denied' using errcode = '42501'; end if;
  end if;
  -- Reuse the existing batch validation, quotas, per-device lock and monotonic revisions.
  perform public.bv_activity_push(p_code, p_device, p_items);
  device_hash := encode(extensions.digest('bioviz-usage-v1:' || p_device, 'sha256'), 'hex');
  update bv_usage.metrics m set format = 2
  from jsonb_to_recordset(p_items) as input(stream text, day date, key text, rev bigint)
  where m.device = device_hash and m.scope = coalesce(owner_id::text, 'guest')
    and m.stream = input.stream and m.day = input.day and m.key = input.key
    and m.rev = input.rev and m.format = 1;
  return true;
end;
$$;

create function public.bv_active_usage_report(p_code text, p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  days integer := greatest(1, least(90, coalesce(p_days,30)));
  result jsonb;
begin
  if not exists (select 1 from public._bv_who(p_code) where role = 'admin') then
    raise exception 'denied' using errcode = '42501';
  end if;
  with source as (
    select m.*, a.telegram,
      case when m.owner is null then 'g:' || m.device else 'p:' || m.owner::text end as visitor
    from bv_usage.metrics m left join bv_personal.accounts a on a.id = m.owner
    where m.format = 2 and m.day >= current_date - (days - 1)
  ), totals as (
    select visitor, key, kind, section, max(label) label, sum(views) views,
      round(sum(seconds),1) seconds, max(last_at) last_at, max(telegram) telegram
    from source group by visitor, key, kind, section
  ), page_counts as (
    select visitor, key, count(distinct (day, p.value)) pages
    from source cross join lateral jsonb_array_elements_text(pages) p(value)
    group by visitor, key
  )
  select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('pages', coalesce(p.pages,0))
    order by t.last_at desc),'[]'::jsonb)
    into result from totals t left join page_counts p using(visitor,key);
  return jsonb_build_object('rows', result, 'days', days);
end;
$$;

revoke all on function public.bv_personal_telegram(text,boolean,text),
  public.bv_active_usage_push(text,text,jsonb), public.bv_active_usage_report(text,integer) from public;
grant execute on function public.bv_personal_telegram(text,boolean,text),
  public.bv_active_usage_push(text,text,jsonb), public.bv_active_usage_report(text,integer) to anon, authenticated;
