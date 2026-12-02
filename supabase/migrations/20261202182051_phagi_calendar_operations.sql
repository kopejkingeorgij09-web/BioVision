-- Calendar occurrence keys stay stable when their display dates change. The tracker
-- remains the source of each participant's completion status.
create function public._ph_calendar_day(p_event jsonb, p_occurrence date) returns date
language plpgsql immutable strict set search_path = '' set datestyle = 'ISO, YMD' as $$
declare first_day date := nullif(p_event->>'date','')::date;
begin
  if p_event->>'repeat' = 'weekly' then
    if first_day is null or p_occurrence < first_day or (p_occurrence-first_day) % 7 <> 0
       or p_occurrence > nullif(p_event->>'until','')::date then return null; end if;
    return coalesce(nullif(p_event->'moves'->>to_char(p_occurrence,'YYYY-MM-DD'),'')::date,p_occurrence);
  end if;
  if p_occurrence = coalesce(nullif(p_event->>'occurrenceDate','')::date,first_day) then return first_day; end if;
  return null;
end $$;

create function public._ph_calendar_title(p_title text) returns text
language sql immutable set search_path = '' as $$
  select lower(trim(regexp_replace(coalesce(p_title,''),'[[:space:]]+',' ','g')))
$$;

create function public._ph_calendar_lock_shad(p_event text) returns void
language plpgsql set search_path = '' as $$
declare number_text text := substring(p_event from '^shad-w([1-9][0-9]*)$');
begin
  -- The external SHAD editor locks its own row before its bridge updates Phagi.
  if number_text is not null then
    perform 1 from public.bv_docs where col='shad'
      and id='w'||lpad(number_text,greatest(2,length(number_text)),'0') for update;
  end if;
end $$;

create function public._ph_calendar_track(p_event text, p_ev jsonb, p_occurrence date, p_day date, p_uid text)
returns public.ph_docs language plpgsql set search_path = '' as $$
declare
  track public.ph_docs;
  candidate_paths text[];
  track_col text := 'track/'||p_uid||'/items';
  lesson_title text := public._ph_calendar_title(p_ev->>'title');
begin
  if p_event ~ '^shad-w[1-9][0-9]*$' and p_uid=public._shad_ph_uid() then
    -- A direct Phagi tracker edit can hold this row while waiting for SHAD.
    select * into track from public.ph_docs where path=track_col||'/'||p_event and not deleted for update nowait;
    return track;
  end if;
  select * into track from public.ph_docs
  where parent=track_col and not deleted and data->>'calendarEventId'=p_event
    and data->>'calendarOccurrence'=p_occurrence::text
  order by path limit 1 for update;
  if found or lesson_title='' then return track; end if;

  -- A legacy tracker entry is linkable only when one entry and one calendar
  -- occurrence match for this participant. Existing explicit links take priority.
  select array_agg(legacy.path) into candidate_paths from (
    select path from public.ph_docs
    where parent=track_col and not deleted and data->>'kind' is distinct from 'event'
      and not (data ? 'calendarEventId' or data ? 'shad')
      and data->>'subj' is distinct from 'shad'
      and coalesce(data->>'block','') not in ('sm1','sgr','sin','sm2','sag','sdm','sla')
      and data->>'date'=p_day::text and public._ph_calendar_title(data->>'title')=lesson_title
    order by path limit 2 for update
  ) legacy;
  if cardinality(candidate_paths) is distinct from 1 then return track; end if;
  if exists (
    select 1 from public.ph_docs e
    where e.parent='events' and not e.deleted and e.id !~ '^shad-w[1-9][0-9]*$'
      and coalesce(e.data->'to','[]'::jsonb) ? p_uid
      and public._ph_calendar_title(e.data->>'title')=lesson_title
      and (
        (e.data->>'repeat' is distinct from 'weekly' and e.id<>p_event and e.data->>'date'=p_day::text)
        or (e.data->>'repeat'='weekly' and (e.id<>p_event or p_day<>p_occurrence)
          and public._ph_calendar_day(e.data,p_day)=p_day)
        or (e.data->>'repeat'='weekly' and exists (
          select 1 from jsonb_each_text(coalesce(nullif(e.data->'moves','null'::jsonb),'{}'::jsonb)) m
          where m.value=p_day::text and (e.id<>p_event or m.key<>p_occurrence::text)
        ))
      )
  ) then return track; end if;
  select * into track from public.ph_docs where path=candidate_paths[1];
  return track;
end $$;

create function public._ph_calendar_changes(p_paths text[]) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ch',coalesce(jsonb_agg(jsonb_build_object('p',path,'d',data,'t',updated_at) order by path),'[]'::jsonb))
  from public.ph_docs where path=any(p_paths) and not deleted
$$;

create function public.ph_move_calendar_event(p_code text, p_event text, p_occurrence date, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' set datestyle = 'ISO, YMD' as $$
declare
  event_path text := 'events/'||p_event;
  ev jsonb;
  visible_day date;
  track public.ph_docs;
  uid text;
  shared_shad boolean;
  body jsonb;
  moves jsonb;
  shifted_end date;
  stamp text := to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  paths text[] := array[event_path];
begin
  if (select w.lv from public._ph_who(p_code) w) is distinct from 4 then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;
  if p_event is null or p_event !~ '^[A-Za-z0-9._~:@+-]{1,250}$'
     or p_occurrence is null or p_from is null or p_to is null
     or not isfinite(p_occurrence) or not isfinite(p_from)
     or p_to not between date '0001-01-01' and date '9999-12-31' then
    raise exception 'Недопустимая дата события' using errcode='22023';
  end if;
  perform public._ph_calendar_lock_shad(p_event);
  select data into ev from public.ph_docs where path=event_path and not deleted for update;
  visible_day := public._ph_calendar_day(ev,p_occurrence);
  if visible_day is null or (visible_day<>p_to and visible_day<>p_from) then
    raise exception 'Событие уже изменилось. Откройте расписание заново' using errcode='22023';
  end if;
  if visible_day=p_to then return public._ph_calendar_changes(paths); end if;

  shared_shad := p_event ~ '^shad-w[1-9][0-9]*$' and coalesce(ev->'to','[]'::jsonb) ? public._shad_ph_uid();
  for uid in select distinct value from jsonb_array_elements_text(coalesce(nullif(ev->'to','null'::jsonb),'[]'::jsonb)) order by value loop
    track := public._ph_calendar_track(p_event,ev,p_occurrence,p_from,uid);
    if track.path is not null then
      update public.ph_docs set data=data || jsonb_build_object('date',p_to,'calendarEventId',p_event,
        'calendarOccurrence',p_occurrence,'updatedAt',stamp), updated_at=clock_timestamp()
      where path=track.path;
      paths := array_append(paths,track.path);
    elsif shared_shad and uid=public._shad_ph_uid() then
      raise exception 'Веб отсутствует в трекере ШАДа' using errcode='22023';
    end if;
  end loop;

  -- The existing SHAD tracker trigger moves its event, schedule override and
  -- assignments together. Refresh the event before preserving the occurrence key.
  if shared_shad then
    select data into ev from public.ph_docs where path=event_path and not deleted;
    if ev->>'date' is distinct from p_to::text then
      raise exception 'Дата веба не синхронизировалась' using errcode='40001';
    end if;
    paths := paths || array(select path from public.ph_docs where parent='tasks' and not deleted
      and data #>> '{lesson,eventId}'=p_event);
  end if;
  body := ev || jsonb_build_object('updatedAt',stamp);
  if ev->>'repeat'='weekly' then
    moves := coalesce(nullif(ev->'moves','null'::jsonb),'{}'::jsonb)-p_occurrence::text;
    if p_to<>p_occurrence then moves := moves || jsonb_build_object(p_occurrence::text,p_to); end if;
    body := body || jsonb_build_object('moves',moves);
  else
    body := body || jsonb_build_object('date',p_to,'occurrenceDate',p_occurrence);
    if nullif(ev->>'endDate','') is not null then
      shifted_end := (ev->>'endDate')::date+(p_to-p_from);
      if shifted_end not between date '0001-01-01' and date '9999-12-31' then
        raise exception 'Недопустимая дата окончания' using errcode='22023';
      end if;
      body := body || jsonb_build_object('endDate',shifted_end);
    end if;
  end if;
  update public.ph_docs set data=body, updated_at=clock_timestamp() where path=event_path;
  return public._ph_calendar_changes(paths);
end $$;

create function public.ph_set_lesson_completed(p_code text, p_event text, p_occurrence date, p_uid text, p_done boolean)
returns jsonb language plpgsql security definer set search_path = '' set datestyle = 'ISO, YMD' as $$
declare
  ev jsonb;
  visible_day date;
  track public.ph_docs;
  track_id text;
  track_col text := 'track/'||p_uid||'/items';
  stage integer;
  completed_stage integer;
  body jsonb;
  subject text;
  stamp text := to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if (select w.lv from public._ph_who(p_code) w) is distinct from 4 then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;
  if p_event is null or p_event !~ '^[A-Za-z0-9._~:@+-]{1,250}$' or p_occurrence is null or not isfinite(p_occurrence)
     or p_uid is null or p_uid !~ '^[A-Za-z0-9._~:@+-]{1,250}$' or p_done is null then
    raise exception 'Не указано занятие или участник' using errcode='22023';
  end if;
  perform public._ph_calendar_lock_shad(p_event);
  select data into ev from public.ph_docs where path='events/'||p_event and not deleted for update;
  visible_day := public._ph_calendar_day(ev,p_occurrence);
  if visible_day is null or not (coalesce(ev->'to','[]'::jsonb) ? p_uid)
     or coalesce(ev->'skip','[]'::jsonb) ? p_occurrence::text then
    raise exception 'Занятие недоступно для этого участника' using errcode='22023';
  end if;

  track := public._ph_calendar_track(p_event,ev,p_occurrence,visible_day,p_uid);
  completed_stage := case when p_event ~ '^shad-w[1-9][0-9]*$' and p_uid=public._shad_ph_uid() then 2 else 1 end;
  if track.path is null then
    if completed_stage=2 then raise exception 'Веб отсутствует в трекере ШАДа' using errcode='22023'; end if;
    if not p_done then return public._ph_calendar_changes(array[]::text[]); end if;
    track_id := 'cal-'||md5(p_event||':'||p_occurrence::text);
    subject := case when ev->>'subject'='math' then 'math' else 'bio' end;
    body := jsonb_build_object('kind','lesson','title',ev->>'title','date',visible_day,
      'time',case when coalesce(ev->>'start','')='' then '' else concat_ws('–',ev->>'start',nullif(ev->>'end','')) end,
      'subj',subject,'block',case when subject='math' then 'mvar' else 'prep' end,'points','[]'::jsonb,
      'hw','','due','','note',coalesce(ev->>'note',''),'createdAt',stamp,'stage',completed_stage,
      'calendarEventId',p_event,'calendarOccurrence',p_occurrence,'updatedAt',stamp);
    insert into public.ph_docs(path,parent,id,data) values (track_col||'/'||track_id,track_col,track_id,body)
    on conflict(path) do update set data=excluded.data, deleted=false, updated_at=clock_timestamp()
    where ph_docs.deleted;
    if not found then raise exception 'Запись трекера уже существует. Обновите расписание' using errcode='40001'; end if;
    return public._ph_calendar_changes(array[track_col||'/'||track_id]);
  end if;

  stage := coalesce(nullif(track.data->>'stage','')::integer,0);
  body := (track.data-'lessonCompleted') || jsonb_build_object('calendarEventId',p_event,
    'calendarOccurrence',p_occurrence,'date',visible_day);
  if p_done then body := body || jsonb_build_object('stage',greatest(stage,completed_stage));
  elsif stage=completed_stage then body := body || jsonb_build_object('stage',completed_stage-1);
  elsif stage>completed_stage then body := body || jsonb_build_object('lessonCompleted',false);
  end if;
  if body is distinct from track.data then
    update public.ph_docs set data=body || jsonb_build_object('updatedAt',stamp), updated_at=clock_timestamp()
    where path=track.path;
  end if;
  return public._ph_calendar_changes(array[track.path]);
end $$;

revoke all on function public._ph_calendar_day(jsonb,date), public._ph_calendar_title(text), public._ph_calendar_lock_shad(text),
  public._ph_calendar_track(text,jsonb,date,date,text), public._ph_calendar_changes(text[]) from public, anon, authenticated;
revoke all on function public.ph_move_calendar_event(text,text,date,date,date),
  public.ph_set_lesson_completed(text,text,date,text,boolean) from public, anon, authenticated;
grant execute on function public.ph_move_calendar_event(text,text,date,date,date),
  public.ph_set_lesson_completed(text,text,date,text,boolean) to anon, authenticated;

-- A genuine stage change from the external SHAD tracker supersedes an earlier
-- calendar completion override. A schedule-only change preserves the override.
create or replace function public._shad_track_row(n integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  event_data jsonb;
  shad_data jsonb;
  track_data jsonb;
  track_path text := 'track/'||public._shad_ph_uid()||'/items/shad-w'||n;
  lesson_day text;
  due_day text;
  new_stage integer;
  lesson_time text;
begin
  select data into track_data from public.ph_docs where path=track_path and not deleted;
  if track_data is null then return; end if;
  select data into event_data from public.ph_docs where path='events/shad-w'||n and not deleted;
  select data into shad_data from public.bv_docs where col='shad' and id='w'||lpad(n::text,greatest(2,length(n::text)),'0');
  new_stage := coalesce((shad_data->>'s')::integer,0);
  lesson_day := coalesce(event_data->>'date',track_data->>'date');
  due_day := coalesce(shad_data #>> '{o,h,date}',event_data->>'phw',track_data->>'due','');
  lesson_time := case when coalesce(event_data->>'start','')='' then ''
    else concat_ws('–',event_data->>'start',nullif(event_data->>'end','')) end;
  if (track_data->>'stage')::integer is distinct from new_stage or track_data->>'date' is distinct from lesson_day
     or coalesce(track_data->>'due','') is distinct from due_day or coalesce(track_data->>'time','') is distinct from lesson_time then
    update public.ph_docs set data=(case when (data->>'stage')::integer is distinct from new_stage
      then data-'lessonCompleted' else data end) || jsonb_build_object('stage',new_stage,'date',lesson_day,
      'due',due_day,'time',lesson_time,'updatedAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at=clock_timestamp()
    where path=track_path and not deleted;
  end if;
end $$;

-- Publishing and the teacher's week use the same occurrence identity as the
-- calendar. Keep the display day separate so moved lessons retain their links.
create or replace function public.ph_publish_lesson(p_code text, p_bundle jsonb) returns void
language plpgsql security definer set search_path = '' set datestyle = 'ISO, YMD' as $$
declare
  eid text := p_bundle->>'eventId'; bid text := p_bundle->>'batch'; day text := p_bundle->>'day';
  ev jsonb; part jsonb; tid text; f jsonb := p_bundle->'file'; stamp text := to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if (public.ph_login(p_code)->>'isOwner')::boolean is not true then raise exception 'denied' using errcode='42501'; end if;
  if eid is null or eid !~ '^[a-zA-Z0-9_-]{1,120}$' or bid is null or bid !~ '^[a-zA-Z0-9_-]{12,64}$'
     or day is null or day::date::text<>day then raise exception 'invalid lesson'; end if;
  perform pg_advisory_xact_lock(hashtextextended('events/'||eid,0));
  select data into ev from public.ph_docs where path='events/'||eid and not deleted for update;
  if ev->'lessonPublications' ? bid then return; end if;
  if p_bundle ? 'event' then
    if ev is not null then raise exception 'event exists'; end if;
    ev := p_bundle->'event';
    if ev->>'date' is distinct from day or coalesce(trim(ev->>'title'),'')='' then raise exception 'invalid event'; end if;
    perform public.ph_set(p_code,'events/'||eid,ev || jsonb_build_object('createdAt',stamp,'updatedAt',stamp,'repeat','none'));
  elsif ev is null or coalesce(ev->'to','[]') is distinct from p_bundle->'to'
    or public._ph_calendar_day(ev,day::date) is null
    or coalesce(ev->'skip','[]') ? day then raise exception 'lesson changed'; end if;
  if f is not null and f<>'null'::jsonb then
    if public.ph_get(p_code,'files/'||(f->>'id'))->>'parts' is null then raise exception 'file missing'; end if;
    perform public.ph_update(p_code,'events/'||eid,jsonb_build_object('occFileEdit',
      jsonb_build_object('action','add','day',day,'id',f->>'id','file',f)));
  end if;
  for part in select value from jsonb_array_elements(p_bundle->'tasks') loop
    if part->>'kind' not in ('test','task') then raise exception 'invalid task'; end if;
    tid := bid||'-'||(part->>'kind');
    if public.ph_get(p_code,'tasks/'||tid) is not null then raise exception 'task exists'; end if;
    perform public.ph_set(p_code,'tasks/'||tid,part || jsonb_build_object('to',ev->'to','subject',ev->'subject',
      'lesson',jsonb_build_object('eventId',eid,'date',day),'createdAt',stamp,'updatedAt',stamp));
  end loop;
  perform public.ph_update(p_code,'events/'||eid,jsonb_build_object('lessonPublications',jsonb_build_object(bid,day)));
end $$;

create or replace function public.bv_teaching_week(p_code text,p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' set datestyle = 'ISO, YMD' as $$
declare result jsonb;
begin
  if not coalesce((select w.role='admin' from public._bv_who(p_code) w),false) then
    raise exception 'denied' using errcode='42501';
  end if;
  -- Select the small collections before reading JSON. The same table also contains large PDF chunks.
  with people as materialized (
    select id,data->>'label' as name from public.ph_docs where parent='people' and not deleted
  ), work as materialized (
    select id,data->>'title' as title,data->>'kind' as kind,data->'lesson' as lesson,data->'to' as recipients
    from public.ph_docs where parent='tasks' and not deleted
  ), events as materialized (
    select id,data from public.ph_docs where parent='events' and not deleted
      and not (coalesce(data->'to','[]') ? public._shad_ph_uid())
  ), days as (select p_day+i as day from generate_series(-1,6) i),
  occurrences as (
    select e.id,e.data,d.day,coalesce(nullif(e.data->>'occurrenceDate','')::date,d.day) as occurrence
    from events e join days d on e.data->>'date'=d.day::text
    where e.data->>'repeat' is distinct from 'weekly'
    union all
    select e.id,e.data,d.day,d.day from events e cross join days d
    where e.data->>'repeat'='weekly' and public._ph_calendar_day(e.data,d.day)=d.day
    union all
    select e.id,e.data,d.day,m.key::date from events e cross join days d
    cross join lateral jsonb_each_text(coalesce(nullif(e.data->'moves','null'::jsonb),'{}'::jsonb)) m
    where e.data->>'repeat'='weekly' and m.value=d.day::text and m.key<>m.value
      and public._ph_calendar_day(e.data,m.key::date)=d.day
  ), lessons as (
    select e.id, e.day, e.occurrence, e.data->>'title' as title, e.data->>'start' as start,
      (select string_agg(p.name,', ' order by p.name) from people p where e.data->'to' ? p.id) as names,
      jsonb_array_length(coalesce(e.data->'files','[]')) + jsonb_array_length(coalesce(e.data->'ofiles'->e.occurrence::text,'[]')) as files,
      (select count(*) from work t where t.lesson->>'eventId'=e.id and
        (e.data->>'repeat' is distinct from 'weekly' or t.lesson->>'date'=e.occurrence::text)) as tasks
    from occurrences e where not (coalesce(e.data->'skip','[]') ? e.occurrence::text)
  ), answers as materialized (
    select t.id,t.title,p.id as uid,p.name,
      (select s.data from public.ph_docs s where s.path='subs/'||p.id||'/items/'||t.id and not s.deleted) as sub,
      (select g.data->>'returnedAt' from public.ph_docs g where g.path='grades/'||p.id||'/items/'||t.id and not g.deleted) as returned
    from work t join people p on t.recipients ? p.id where t.kind='task'
  ), reviews as (
    select id,title,uid,name,sub->>'updatedAt' as submitted from answers
    where sub->>'status'='submitted' and (returned is null or returned<sub->>'updatedAt')
  ) select jsonb_build_object('lessons',coalesce((select jsonb_agg(to_jsonb(l) order by day,start,title,occurrence) from lessons l),'[]'),
    'reviews',coalesce((select jsonb_agg(to_jsonb(r) order by submitted,id,uid) from reviews r),'[]')) into result;
  return result;
end $$;
