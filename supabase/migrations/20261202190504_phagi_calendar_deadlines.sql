-- Move the displayed deadline by document path. A SHAD homework slot belongs to
-- the Forest plan, whose existing triggers update all tasks linked to that slot.
create function public.ph_move_calendar_deadline(p_code text, p_task text, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' set datestyle = 'ISO, YMD' as $$
declare
  task_path text;
  previous jsonb;
  task_data jsonb;
  event_id text;
  shad_number text;
  mark_id text;
  mark_data jsonb;
  slot jsonb;
  shifted_end date;
  paths text[];
  stamp timestamptz;
begin
  if (select w.lv from public._ph_who(p_code) w) is distinct from 4 then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;
  if p_task ~ '^[A-Za-z0-9._~:@+-]{1,250}$' then
    task_path := 'tasks/'||p_task;
  elsif p_task ~ '^(tasks|assign/[A-Za-z0-9._~:@+-]{1,250}/tasks)/[A-Za-z0-9._~:@+-]{1,250}$' then
    task_path := p_task;
  end if;
  if task_path is null or p_from is null or p_to is null
     or p_from not between date '0001-01-01' and date '9999-12-31'
     or p_to not between date '0001-01-01' and date '9999-12-31' then
    raise exception 'Недопустимый срок задания' using errcode='22023';
  end if;

  -- A Forest write already locks its plan row before updating Phagi tasks.
  -- Take locks in the same order, then recheck the selected task from storage.
  select d.data into previous from public.ph_docs d where d.path=task_path and not d.deleted;
  event_id := previous #>> '{lesson,eventId}';
  if task_path like 'tasks/%' and previous->'to'=jsonb_build_array(public._shad_ph_uid())
     and previous->>'kind' in ('test','task') and coalesce(previous->>'fix','false')<>'true' then
    shad_number := substring(event_id from '^shad-w([1-9][0-9]*)$');
  end if;
  if shad_number is not null then
    mark_id := 'w'||lpad(shad_number,greatest(2,length(shad_number)),'0');
    select d.data into mark_data from public.bv_docs d where d.col='shad' and d.id=mark_id for update;
  end if;
  select d.data into task_data from public.ph_docs d where d.path=task_path and not d.deleted for update;
  if task_data is null or task_data->>'kind'='material'
     or task_data->>'due' is null or task_data->>'due' not in (p_from::text,p_to::text)
     or task_data #>> '{lesson,eventId}' is distinct from event_id
     or task_data->'to' is distinct from previous->'to'
     or task_data->>'kind' is distinct from previous->>'kind'
     or task_data->>'fix' is distinct from previous->>'fix' then
    raise exception 'Срок задания уже изменился. Откройте расписание заново' using errcode='22023';
  end if;

  paths := array[task_path];
  if shad_number is not null then
    slot := mark_data #> '{o,h}';
    if jsonb_typeof(slot) is distinct from 'object'
       or slot->>'date' is distinct from task_data->>'due' then
      raise exception 'Срок задания уже изменился в «Зове леса»' using errcode='22023';
    end if;
    paths := paths || array(select d.path from public.ph_docs d where not d.deleted and (
      (d.parent='tasks' and d.data #>> '{lesson,eventId}'=event_id)
      or d.path in ('events/'||event_id,'track/'||public._shad_ph_uid()||'/items/'||event_id)
    ));
  else
    slot := task_data->'studySlot';
  end if;
  if task_data->>'due'=p_to::text then return public._ph_calendar_changes(paths); end if;

  if jsonb_typeof(slot)='object' then
    slot := slot || jsonb_build_object('date',p_to);
    if nullif(slot->>'endDate','') is not null then
      shifted_end := (slot->>'endDate')::date + (p_to-p_from);
      if shifted_end not between date '0001-01-01' and date '9999-12-31' then
        raise exception 'Недопустимая дата окончания' using errcode='22023';
      end if;
      slot := slot || jsonb_build_object('endDate',shifted_end);
    end if;
  end if;
  stamp := clock_timestamp();
  if shad_number is not null then
    update public.bv_docs set data=jsonb_set(data,'{o,h}',slot), updated_at=stamp
      where col='shad' and id=mark_id;
  else
    task_data := task_data || jsonb_build_object('due',p_to,'updatedAt',
      to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    if jsonb_typeof(slot)='object' then task_data := task_data || jsonb_build_object('studySlot',slot); end if;
    update public.ph_docs set data=task_data, updated_at=stamp where path=task_path;
  end if;
  if (select d.data->>'due' from public.ph_docs d where d.path=task_path and not d.deleted) is distinct from p_to::text then
    raise exception 'Срок задания не синхронизировался' using errcode='40001';
  end if;
  return public._ph_calendar_changes(paths);
end $$;

revoke all on function public.ph_move_calendar_deadline(text,text,date,date) from public, anon, authenticated;
grant execute on function public.ph_move_calendar_deadline(text,text,date,date) to anon, authenticated;
