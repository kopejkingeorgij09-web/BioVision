-- Server-owned rewards. The document API remains available to open copies of Phagi.
create schema ph_forest;
revoke all on schema ph_forest from public, anon, authenticated;

create table ph_forest.balances (
  uid text primary key,
  legacy integer not null default 0 check (legacy >= 0),
  cards integer not null default 0 check (cards >= 0),
  pending integer not null default 0 check (pending >= 0)
);
create table ph_forest.card_claims (
  uid text not null,
  day date not null,
  deck text not null,
  card text not null,
  primary key (uid, day, deck, card)
);
create table ph_forest.test_keys (
  id text primary key,
  questions jsonb not null
);
create table ph_forest.attempts (
  uid text not null,
  task text not null,
  id text not null,
  submission jsonb not null,
  test_key jsonb,
  captured_at timestamptz not null default clock_timestamp(),
  primary key (uid, task, id)
);
create table ph_forest.reviews (
  uid text not null,
  task text not null,
  attempt text not null,
  version text not null,
  grade jsonb not null,
  primary key (uid, task, attempt, version),
  foreign key (uid, task, attempt) references ph_forest.attempts(uid, task, id)
);
create table ph_forest.plants (
  uid text not null,
  event text not null,
  occurrence date not null,
  ordinal integer not null,
  title text not null,
  last_day date not null,
  award_score numeric,
  award_max numeric,
  award_tasks jsonb not null,
  size numeric not null,
  growth_points integer not null default 0,
  primary key (uid, event, occurrence),
  unique (uid, ordinal)
);
create table ph_forest.growth (
  id bigint generated always as identity primary key,
  uid text not null,
  event text not null,
  occurrence date not null,
  points integer not null check (points>=0),
  previous_size numeric not null,
  size numeric not null,
  changed_at timestamptz not null default clock_timestamp(),
  foreign key (uid,event,occurrence) references ph_forest.plants(uid,event,occurrence)
);
alter table ph_forest.growth enable row level security;
alter table ph_forest.balances enable row level security;
alter table ph_forest.card_claims enable row level security;
alter table ph_forest.test_keys enable row level security;
alter table ph_forest.attempts enable row level security;
alter table ph_forest.reviews enable row level security;
alter table ph_forest.plants enable row level security;

create index ph_forest_attempt_request on ph_forest.attempts(uid,task,(submission->>'updatedAt'));
create index ph_forest_tasks_event on public.ph_docs ((data->'lesson'->>'eventId')) where parent='tasks' and not deleted;

-- Keep the old ledgers and submissions fixed until their write hooks exist.
lock table public.ph_docs in share row exclusive mode;

-- Keep the earlier piece of woodland fixed at the balance visible before rollout.
insert into ph_forest.balances(uid, legacy)
select split_part(parent,'/',2), sum(case when id like 'hw-%' then 10 else (
  select count(*) from jsonb_object_keys(case when jsonb_typeof(data->'cards')='object' then data->'cards' else '{}'::jsonb end)
) end)::integer
from public.ph_docs
where parent ~ '^srs/[^/]+/forest$' and not deleted
  and (id ~ '^cards-\d{4}-\d{2}-\d{2}$' or id ~ '^hw-[\w.~:@+-]+$')
  and case when jsonb_typeof(data->'rev')='number' then (data->>'rev')::numeric >= 1
    and trunc((data->>'rev')::numeric)=(data->>'rev')::numeric else false end
 group by split_part(parent,'/',2);

create function ph_forest.doc(p_path text) returns jsonb
language sql stable set search_path = '' as $$
  select data from public.ph_docs where path=p_path and not deleted
$$;

create function ph_forest.number(p_value jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value)='number' then (p_value #>> '{}')::numeric end
$$;

create function ph_forest.day(p_value text) returns date
language plpgsql immutable strict set search_path = '' set datestyle = 'ISO, YMD' as $$
begin
  if p_value ~ '^\d{4}-\d{2}-\d{2}$' then return p_value::date; end if;
  return null;
exception when datetime_field_overflow or invalid_datetime_format then return null;
end $$;

create function ph_forest.stamp(p_stamp timestamptz) returns text
language sql stable set search_path = '' as $$
  select to_char(p_stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;

create function ph_forest.task(p_uid text,p_task text) returns jsonb
language sql stable set search_path = '' as $$
  select d.data || jsonb_build_object('path',d.path) from public.ph_docs d
  where not d.deleted and d.id=p_task and d.data->'to' ? p_uid
    and (d.parent='tasks' or (d.parent ~ '^assign/[^/]+/tasks$'
      and ph_forest.doc('cfg/main')->'assigners' ? split_part(d.parent,'/',2)))
  order by (d.parent='tasks') desc, d.path limit 1
$$;

create function ph_forest.required(p_task jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_task->>'kind' in ('test','task','homework') and p_task->>'nb' is null
    and p_task->>'status' is distinct from 'draft' and p_task->>'draft' is distinct from 'true'
    and p_task->>'published' is distinct from 'false' and p_task->>'required' is distinct from 'false'
    and p_task->>'optional' is distinct from 'true',false)
$$;

create function ph_forest.occurrence(p_event jsonb,p_task jsonb) returns date
language sql immutable set search_path = '' as $$
  select case when p_event->>'repeat'='weekly' then ph_forest.day(p_task->'lesson'->>'date')
    else ph_forest.day(coalesce(p_event->>'occurrenceDate',p_event->>'date')) end
$$;

create function ph_forest.norm(p_text text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(replace(replace(lower(translate(coalesce(p_text,''),
    'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя')),'ё','е'),',','.'),'[[:space:] ]+',' ','g'))
$$;

create function ph_forest.weight(p_question jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select coalesce(nullif(ph_forest.number(p_question->'pts'),0),1)
$$;

create function ph_forest.correct(p_question jsonb,p_answer jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare given text;
begin
  if p_question->>'t'='text' and jsonb_typeof(p_answer)='string' and jsonb_typeof(p_question->'acc')='array' then
    given := ph_forest.norm(p_answer #>> '{}');
    return given<>'' and exists (
      select 1 from jsonb_array_elements_text(p_question->'acc') answer
      cross join lateral (select ph_forest.norm(answer) expected) n
      where n.expected=given or case when n.expected ~ '^-?\d+(\.\d+)?$' and given ~ '^-?\d+(\.\d+)?$'
        and greatest(length(n.expected),length(given))<1000 then abs(n.expected::numeric-given::numeric)<0.000000001 else false end
    );
  end if;
  if jsonb_typeof(p_question->'ans') is distinct from 'array' then return false; end if;
  if p_question->>'t' not in ('single','multi') then return false; end if;
  if p_question->>'t'='single' and jsonb_typeof(p_answer)='number' then
    return p_question->'ans' @> jsonb_build_array(p_answer);
  end if;
  return p_question->>'t'='multi' and jsonb_typeof(p_answer)='array' and jsonb_array_length(p_question->'ans')>0
    and p_question->'ans' @> p_answer and p_answer @> p_question->'ans';
end $$;

create function ph_forest.assess(p_task jsonb,p_submission jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare maximum numeric; score numeric;
begin
  if p_task->>'kind'='test' and jsonb_typeof(p_task->'q')='array' then
    select sum(ph_forest.weight(q)), sum(case when ph_forest.correct(q,p_submission->'answers'->(ord::integer-1))
      then ph_forest.weight(q) else 0 end) into maximum, score
    from jsonb_array_elements(p_task->'q') with ordinality as questions(q,ord);
    if maximum>0 and score between 0 and maximum then return jsonb_build_object('total',maximum,'auto',score); end if;
    return '{}'::jsonb;
  end if;
  maximum := ph_forest.number(p_task->'max');
  if maximum>0 then return jsonb_build_object('max',maximum); end if;
  return '{}'::jsonb;
end $$;

create function ph_forest.grade_current(p_sub jsonb,p_grade jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_sub->>'status'='submitted' and p_grade->>'returnedAt' is not null and
    case when p_grade->>'attemptId' is not null then p_grade->>'attemptId'=p_sub->>'attemptId'
         when p_sub->>'attemptId' is null then p_grade->>'returnedAt'>=p_sub->>'updatedAt'
         else false end,false)
$$;

-- Score and maximum come from one recorded attempt. Only a deliberate return can pass without a mark.
create function ph_forest.result(p_uid text,p_task_id text,p_task jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare raw_sub jsonb := ph_forest.doc('subs/'||p_uid||'/items/'||p_task_id);
  raw_grade jsonb := ph_forest.doc('grades/'||p_uid||'/items/'||p_task_id);
  snap jsonb; marked_at text; source text; score numeric; maximum numeric;
  state text := 'assigned'; recent boolean := false;
begin
  if raw_sub->>'status'='submitted' then
    state := 'pending';
    select a.submission into snap from ph_forest.attempts a
    where a.uid=p_uid and a.task=p_task_id and a.id=coalesce(raw_sub->>'attemptId','legacy:'||(raw_sub->>'updatedAt'));
    if ph_forest.grade_current(raw_sub,raw_grade) then
      score := ph_forest.number(raw_grade->'score');
      maximum := coalesce(ph_forest.number(raw_grade->'max'),ph_forest.number(snap->'total'),ph_forest.number(snap->'max'));
      if maximum>0 and score between 0 and maximum then source := 'teacher';
      elsif (raw_grade->'score' is null or raw_grade->'score'='null'::jsonb) and nullif(btrim(raw_grade->>'feedback'),'') is not null then
        state := 'passed'; source := 'ungraded'; maximum := null;
      end if;
      if source is not null then
        marked_at := raw_grade->>'returnedAt';
        recent := raw_grade->>'forestReviewed'='true';
      end if;
    end if;
    if source is null and p_task->>'kind'='test' then
      score := ph_forest.number(snap->'auto'); maximum := ph_forest.number(snap->'total');
      if score is not null then source := 'auto'; marked_at := coalesce(raw_sub->>'attemptId',raw_sub->>'updatedAt'); end if;
      recent := source is not null and raw_sub->>'attemptId' is not null;
    end if;
    if maximum>0 and score between 0 and maximum then
      state := case when score*100 >= maximum*60 then 'passed' else 'revision' end;
    elsif source is distinct from 'ungraded' then
      score := null; maximum := null; source := null;
    end if;
  end if;
  return jsonb_build_object('id',p_task_id,'title',p_task->>'title','kind',p_task->>'kind','status',state,
    'score',score,'max',maximum,'source',source,'version',marked_at,'recent',recent);
end $$;

create function ph_forest.bundle(p_uid text,p_event_id text,p_occurrence date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare ev jsonb := ph_forest.doc('events/'||p_event_id); shown date; tasks jsonb; complete boolean; recent boolean;
  test_score numeric; test_max numeric; written_score numeric; written_max numeric;
  score numeric; maximum numeric; source text;
begin
  if ev is not null and ev->'to' ? p_uid and not coalesce(ev->'skip' ? p_occurrence::text,false) then
    shown := public._ph_calendar_day(ev,p_occurrence);
  end if;
  if shown is not null then
    select jsonb_agg(r - 'recent' order by d.id), bool_and(r->>'status'='passed'), bool_or((r->>'recent')::boolean),
      sum(ph_forest.number(r->'score')) filter (where d.data->>'kind'='test'),
      sum(ph_forest.number(r->'max')) filter (where d.data->>'kind'='test' and r->>'score' is not null),
      sum(ph_forest.number(r->'score')) filter (where d.data->>'kind'<>'test'),
      sum(ph_forest.number(r->'max')) filter (where d.data->>'kind'<>'test' and r->>'score' is not null)
    into tasks, complete, recent, test_score, test_max, written_score, written_max
    from public.ph_docs d
    cross join lateral (select ph_forest.result(p_uid,d.id,d.data) r) a
    where not d.deleted and d.parent='tasks' and d.data->'lesson'->>'eventId'=p_event_id
      and d.data->'to' ? p_uid and ph_forest.required(d.data) and ph_forest.occurrence(ev,d.data)=p_occurrence;
  end if;
  if test_max>0 then score := test_score; maximum := test_max; source := 'test';
  elsif written_max>0 then score := written_score; maximum := written_max; source := 'written';
  elsif complete then source := 'ungraded'; end if;
  return jsonb_build_object('title',case when shown is not null then ev->>'title' end,'day',shown,
    'tasks',coalesce(tasks,'[]'::jsonb),'complete',coalesce(complete,false),'recent',coalesce(recent,false),
    'score',score,'max',maximum,'source',source);
end $$;

create function ph_forest.tier(p_score numeric,p_max numeric) returns integer
language sql immutable set search_path = '' as $$
  select case when p_score is null then 0 when p_score*100 >= p_max*90 then 4
    when p_score*100 >= p_max*80 then 3 when p_score*100 >= p_max*70 then 2 else 1 end
$$;

create function ph_forest.base_size(p_score numeric,p_max numeric) returns numeric
language sql immutable set search_path = '' as $$
  select coalesce(0.35 + (p_score/p_max - 0.6) * 0.95, 0.28)
$$;

create function ph_forest.grown_size(p_score numeric,p_max numeric,p_points integer) returns numeric
language sql immutable set search_path = '' as $$
  select least(1, ph_forest.base_size(p_score,p_max) + p_points * coalesce(0.005 + (p_score/p_max - 0.6) * 0.025,0.004))
$$;

create function ph_forest.grow(p_uid text) returns void
language plpgsql volatile set search_path = '' as $$
declare plant ph_forest.plants; queued integer; spent integer; new_size numeric;
begin
  select pending into queued from ph_forest.balances where uid=p_uid;
  while queued>0 loop
    select * into plant from ph_forest.plants where uid=p_uid and size<1 order by ordinal desc limit 1;
    if not found then exit; end if;
    spent := least(queued,greatest(1,ceil((1-ph_forest.grown_size(plant.award_score,plant.award_max,plant.growth_points)) /
      coalesce(0.005 + (plant.award_score/plant.award_max - 0.6) * 0.025,0.004))::integer));
    update ph_forest.plants set size=greatest(size,ph_forest.grown_size(award_score,award_max,growth_points+spent)),
      growth_points=growth_points+spent where uid=p_uid and event=plant.event and occurrence=plant.occurrence returning size into new_size;
    insert into ph_forest.growth(uid,event,occurrence,points,previous_size,size)
      values(p_uid,plant.event,plant.occurrence,spent,plant.size,new_size);
    queued := queued-spent;
  end loop;
  update ph_forest.balances set pending=queued where uid=p_uid and pending is distinct from queued;
end $$;

create function ph_forest.reconcile(p_uid text,p_event text,p_occurrence date,p_may_plant boolean) returns void
language plpgsql volatile set search_path = '' as $$
declare bundle jsonb; plant ph_forest.plants; score numeric; maximum numeric; next_ordinal integer; new_size numeric;
begin
  if p_event is null or p_occurrence is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('phagi-forest:'||p_uid,0));
  bundle := ph_forest.bundle(p_uid,p_event,p_occurrence);
  if bundle->>'complete' is distinct from 'true' then return; end if;
  score := ph_forest.number(bundle->'score'); maximum := ph_forest.number(bundle->'max');
  select * into plant from ph_forest.plants where uid=p_uid and event=p_event and occurrence=p_occurrence;
  if not found then
    if not p_may_plant or bundle->>'recent' is distinct from 'true' then return; end if;
    select coalesce(max(ordinal),0)+1 into next_ordinal from ph_forest.plants where uid=p_uid;
    insert into ph_forest.plants(uid,event,occurrence,ordinal,title,last_day,award_score,award_max,award_tasks,size)
      values(p_uid,p_event,p_occurrence,next_ordinal,coalesce(bundle->>'title',p_event),(bundle->>'day')::date,
        score,maximum,bundle->'tasks',ph_forest.base_size(score,maximum));
  elsif score is not null and (plant.award_score is null or score*plant.award_max>plant.award_score*maximum) then
    update ph_forest.plants set award_score=score,award_max=maximum,award_tasks=bundle->'tasks',
      size=greatest(size,ph_forest.grown_size(score,maximum,plant.growth_points))
      where uid=p_uid and event=p_event and occurrence=p_occurrence returning size into new_size;
    if new_size>plant.size then
      insert into ph_forest.growth(uid,event,occurrence,points,previous_size,size)
        values(p_uid,p_event,p_occurrence,0,plant.size,new_size);
    end if;
  end if;
  perform ph_forest.grow(p_uid);
end $$;

create function ph_forest.deck_card(p_uid text,p_deck text,p_card text) returns boolean
language sql stable set search_path = '' as $$
  with decks as (
    select d.parent, d.data,
      case when d.parent='decks' then 'deckparts'
        when p_deck='mistakes' and d.parent='data/users/'||p_uid then d.parent
        else regexp_replace(d.parent,'/decks$','/dparts') end part_parent
    from public.ph_docs d where not d.deleted and d.id=p_deck and (
      (d.data->'to' ? p_uid and (d.parent='decks' or (d.parent ~ '^assign/[^/]+/decks$'
        and ph_forest.doc('cfg/main')->'assigners' ? split_part(d.parent,'/',2))))
      or (p_deck='mistakes' and d.parent='data/users/'||p_uid and d.data->>'kind'='deck')
    )
  )
  select exists (
    select 1 from decks d where coalesce(d.data->'cards','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('i',p_card))
      or exists (select 1 from public.ph_docs part where part.parent=d.part_parent and not part.deleted
        and part.data->>'kind'='deckpart' and part.data->>'deck'=p_deck
        and ph_forest.number(part.data->'k')>=0 and ph_forest.number(part.data->'k')<ph_forest.number(d.data->'parts')
        and coalesce(part.data->'cards','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('i',p_card)))
  )
$$;

create function ph_forest.record_card(p_uid text,p_deck text,p_card text,p_day date) returns boolean
language plpgsql volatile set search_path = '' as $$
declare server_day date := (clock_timestamp() at time zone 'Europe/Moscow')::date;
begin
  if p_day is null or p_day < server_day-14 or p_day > server_day+1 or not ph_forest.deck_card(p_uid,p_deck,p_card) then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('phagi-forest:'||p_uid,0));
  insert into ph_forest.card_claims(uid,day,deck,card) values (p_uid,p_day,p_deck,p_card) on conflict do nothing;
  if not found then return false; end if;
  insert into ph_forest.balances(uid,cards,pending) values (p_uid,1,1)
    on conflict (uid) do update set cards=ph_forest.balances.cards+1,pending=ph_forest.balances.pending+1;
  perform ph_forest.grow(p_uid);
  return true;
end $$;

create function ph_forest.card_key(p_value text) returns jsonb
language plpgsql immutable strict set search_path = '' as $$
declare parsed jsonb;
begin
  if length(p_value)>500 then return null; end if;
  parsed := p_value::jsonb;
  if jsonb_typeof(parsed)='array' and jsonb_array_length(parsed)=2
    and jsonb_typeof(parsed->0)='string' and jsonb_typeof(parsed->1)='string' then return parsed; end if;
  return null;
exception when invalid_text_representation then return null;
end $$;

-- Keep card-day deduplication across the boundary between the old and new clients.
insert into ph_forest.card_claims(uid,day,deck,card)
select split_part(d.parent,'/',2),claim_day,k->>0,k->>1 from public.ph_docs d
cross join lateral (select ph_forest.day(substring(d.id from 7)) as claim_day) x
cross join lateral jsonb_object_keys(case when jsonb_typeof(d.data->'cards')='object' then d.data->'cards' else '{}'::jsonb end) entry
cross join lateral (select ph_forest.card_key(entry) k) parsed
where d.parent ~ '^srs/[^/]+/forest$' and d.id like 'cards-%' and not d.deleted and claim_day is not null and k is not null
on conflict do nothing;

-- Keep the key and maximum that actually applied to each recorded attempt.
-- For existing submissions, only the task currently on file can be verified.
insert into ph_forest.attempts(uid,task,id,submission,test_key,captured_at)
select split_part(d.parent,'/',2),d.id,'legacy:'||(d.data->>'updatedAt'),
  (d.data - array['auto','total','max','forestCredit','testKey','testVersion']) || ph_forest.assess(t,d.data)
  || jsonb_strip_nulls(jsonb_build_object('testVersion',case when t->>'kind'='test' then coalesce(t->>'updatedAt',t->>'createdAt') end)),t->'q',d.updated_at
from public.ph_docs d cross join lateral (select ph_forest.task(split_part(d.parent,'/',2),d.id) t) x
where d.parent ~ '^subs/[^/]+/items$' and not d.deleted and d.data->>'status'='submitted' and d.data->>'updatedAt' is not null;

insert into ph_forest.reviews(uid,task,attempt,version,grade)
select a.uid,a.task,a.id,g.data->>'returnedAt',g.data || jsonb_build_object('max',coalesce(a.submission->'total',a.submission->'max'))
from ph_forest.attempts a join public.ph_docs g on g.path='grades/'||a.uid||'/items/'||a.task and not g.deleted
where ph_forest.grade_current(a.submission,g.data);

-- Existing linked scores use the same verified snapshot in the journal and the forest.
update public.ph_docs d set data=(d.data-array['auto','total','max','forestCredit']) ||
  jsonb_strip_nulls(jsonb_build_object('auto',a.submission->'auto','total',a.submission->'total','max',a.submission->'max',
    'testVersion',a.submission->'testVersion'))
from ph_forest.attempts a join public.ph_docs t on t.path='tasks/'||a.task and not t.deleted
where d.path='subs/'||a.uid||'/items/'||a.task and not d.deleted and t.data->'lesson'->>'eventId' is not null
  and a.submission->>'auto' is not null and (d.data->'auto' is distinct from a.submission->'auto' or d.data->'total' is distinct from a.submission->'total'
    or d.data->'testVersion' is distinct from a.submission->'testVersion');

update public.ph_docs d set data=d.data || jsonb_build_object('max',r.grade->'max')
from ph_forest.reviews r join public.ph_docs t on t.path='tasks/'||r.task and not t.deleted
where d.path='grades/'||r.uid||'/items/'||r.task and not d.deleted and t.data->'lesson'->>'eventId' is not null
  and r.grade->>'max' is not null and d.data->'max' is distinct from r.grade->'max';

create function ph_forest.test_key(p_questions jsonb) returns text
language plpgsql volatile set search_path = '' as $$
declare key_id text := md5(p_questions::text);
begin
  if p_questions is null then return null; end if;
  insert into ph_forest.test_keys(id,questions) values(key_id,p_questions) on conflict do nothing;
  return key_id;
end $$;

create function ph_forest.before_document() returns trigger
language plpgsql set search_path = '' as $$
declare parts text[] := string_to_array(new.path,'/'); prior jsonb;
  task jsonb; submission jsonb; attempt text; maximum numeric; score numeric; key_id text; questions jsonb; key_version text; grade_request text;
begin
  if new.deleted then return new; end if;
  if parts[1]='srs' and parts[3]='forest' and parts[4] like 'hw-%' then
    -- An old client may still claim +10. Acknowledge the CAS but keep its old woodland fixed.
    return null;
  end if;
  if tg_op='UPDATE' and not old.deleted then prior := old.data; end if;
  if parts[1]='events' and cardinality(parts)=2 and prior is not null
    and prior->>'repeat' is distinct from 'weekly' and new.data->>'repeat' is distinct from 'weekly'
    and (prior->>'date' is distinct from new.data->>'date' or prior->>'occurrenceDate' is not null) then
    new.data := new.data || jsonb_build_object('occurrenceDate', coalesce(prior->>'occurrenceDate',prior->>'date'));
    return new;
  end if;
  if cardinality(parts)<>4 or parts[3]<>'items' then return new; end if;
  if parts[1]='subs' then
    if new.data->>'status'='submitted' and prior->>'status'='submitted' and prior->>'updatedAt'=new.data->>'updatedAt' then
      new.data := prior;
      new.updated_at := old.updated_at;
      return new;
    end if;
    task := ph_forest.task(parts[2],parts[4]);
    if prior->>'status'='submitted' then
      if new.data->>'status'='draft' then
        -- The old version can still withdraw an ungraded, unchanged written response.
        if task->>'kind'='test' or ph_forest.grade_current(prior,ph_forest.doc('grades/'||parts[2]||'/items/'||parts[4]))
          or new.data->>'text' is distinct from prior->>'text' or new.data->>'link' is distinct from prior->>'link'
          or new.data->'files' is distinct from prior->'files' then raise exception 'attempt changed' using errcode='22023'; end if;
      elsif new.data->>'status' is distinct from 'submitted' or task->>'kind'='test' or (task->'lesson'->>'eventId' is not null
        and ph_forest.required(task) and ph_forest.result(parts[2],parts[4],task)->>'status' is distinct from 'revision') then
        raise exception 'attempt changed' using errcode='22023';
      end if;
    end if;
    new.data := new.data - array['attemptId','auto','total','max','forestCredit','testKey','testVersion'];
    if task->>'kind'='test' then
      if prior->>'status'='draft' and prior->>'startedAt' is not null then
        if new.data->>'status'='draft' and new.data->>'startedAt' is distinct from prior->>'startedAt' then
          new.data := prior;
          return new;
        end if;
        new.data := new.data || jsonb_build_object('startedAt',prior->'startedAt');
        select k.id,k.questions,prior->>'testVersion' into key_id,questions,key_version
          from ph_forest.test_keys k where k.id=prior->>'testKey';
      end if;
      if key_id is null and (new.data->>'startedAt' is not null or new.data->>'status'='submitted') then
        questions := task->'q';
        key_version := coalesce(task->>'updatedAt',task->>'createdAt');
        key_id := ph_forest.test_key(questions);
      end if;
      if key_id is not null then
        new.data := new.data || jsonb_build_object('testKey',key_id,'testVersion',key_version);
      end if;
      if questions is not null then task := task || jsonb_build_object('q',questions); end if;
    end if;
    if new.data->>'status' is distinct from 'submitted' then return new; end if;
    if new.data->>'updatedAt' is null then new.data := new.data || jsonb_build_object('updatedAt',ph_forest.stamp(new.updated_at)); end if;
    if task is not null then
      new.data := new.data || ph_forest.assess(task,new.data) || jsonb_build_object('attemptId',gen_random_uuid());
      if task->>'kind'='test' and not (new.data ? 'total') then raise exception 'invalid test key' using errcode='22023'; end if;
    end if;
  elsif parts[1]='grades' then
    new.data := new.data - array['attemptId','max','forestReviewed'];
    if new.data->>'returnedAt' is null then return new; end if;
    submission := ph_forest.doc('subs/'||parts[2]||'/items/'||parts[4]);
    if prior->>'returnedAt'=new.data->>'returnedAt' then
      new.data := (new.data-array['score','feedback']) || jsonb_strip_nulls(jsonb_build_object(
        'attemptId',prior->'attemptId','max',prior->'max','forestReviewed',prior->'forestReviewed',
        'score',prior->'score','feedback',prior->'feedback'));
      return new;
    end if;
    task := ph_forest.task(parts[2],parts[4]);
    if task is null or submission->>'status' is distinct from 'submitted' then return new; end if;
    grade_request := coalesce(new.data->>'reviewRequest',new.data->>'returnedAt');
    if ph_forest.grade_current(submission,prior) and prior->>'reviewRequest'=grade_request
      and ph_forest.number(prior->'score') is not distinct from ph_forest.number(new.data->'score')
      and prior->>'feedback' is not distinct from new.data->>'feedback' then
      new.data := prior;
      return new;
    end if;
    attempt := coalesce(submission->>'attemptId','legacy:'||(submission->>'updatedAt'));
    select coalesce(ph_forest.number(a.submission->'total'),ph_forest.number(a.submission->'max')) into maximum
      from ph_forest.attempts a where (a.uid,a.task,a.id)=(parts[2],parts[4],attempt);
    if maximum is null and task->>'kind'<>'test' then
      if ph_forest.grade_current(submission,prior) then maximum := ph_forest.number(prior->'max'); end if;
      if maximum is null then maximum := ph_forest.number(task->'max'); end if;
    end if;
    score := ph_forest.number(new.data->'score');
    if task->'lesson'->>'eventId' is not null and ph_forest.required(task) and score is null
      and (jsonb_typeof(new.data->'score') not in ('null','number') or nullif(btrim(new.data->>'feedback'),'') is null) then
      raise exception 'missing score or feedback' using errcode='22023';
    end if;
    if score is not null and (score<0 or (maximum is not null and score>maximum) or
      (coalesce(maximum,0)<=0 and task->'lesson'->>'eventId' is not null and ph_forest.required(task))) then
      raise exception 'score outside attempt maximum' using errcode='22023';
    end if;
    -- An old attempt keeps its maximum when the task itself is edited later.
    if submission->>'attemptId' is null then
      -- Legacy grades still compare against the original submission timestamp.
      new.data := new.data || jsonb_build_object('max',maximum);
    else
      new.data := new.data || jsonb_build_object('attemptId',attempt,'max',maximum);
    end if;
    new.data := new.data || jsonb_build_object('returnedAt',ph_forest.stamp(clock_timestamp()),
      'forestReviewed',true,'reviewRequest',grade_request);
  end if;
  return new;
end $$;

create function ph_forest.after_document() returns trigger
language plpgsql set search_path = '' as $$
declare parts text[] := string_to_array(new.path,'/'); prior jsonb; attempt text; task jsonb; ev jsonb; event_id text; key date;
  item record;
begin
  if tg_op='UPDATE' and not old.deleted then prior := old.data; end if;
  if new.data is not distinct from prior then return null; end if;
  if cardinality(parts)=4 and parts[3]='items' and parts[1] in ('subs','grades') then
    task := ph_forest.task(parts[2],parts[4]);
    if parts[1]='subs' and not new.deleted and new.data->>'attemptId' is not null and new.data->>'status'='submitted' then
      insert into ph_forest.attempts(uid,task,id,submission,test_key) values(parts[2],parts[4],new.data->>'attemptId',new.data,
        (select questions from ph_forest.test_keys where id=new.data->>'testKey'))
        on conflict do nothing;
    elsif parts[1]='grades' and not new.deleted and new.data->>'returnedAt' is not null
      and new.data->>'returnedAt' is distinct from prior->>'returnedAt' then
      select coalesce(s->>'attemptId','legacy:'||(s->>'updatedAt')) into attempt
      from (select ph_forest.doc('subs/'||parts[2]||'/items/'||parts[4]) s) t where ph_forest.grade_current(s,new.data);
      insert into ph_forest.reviews(uid,task,attempt,version,grade)
        select a.uid,a.task,a.id,new.data->>'returnedAt',new.data from ph_forest.attempts a
        where (a.uid,a.task,a.id)=(parts[2],parts[4],attempt) on conflict do nothing;
    end if;
    event_id := task->'lesson'->>'eventId';
    if task->>'path'='tasks/'||parts[4] and event_id is not null and ph_forest.required(task) then
      ev := ph_forest.doc('events/'||event_id);
      key := ph_forest.occurrence(ev,task);
      perform ph_forest.reconcile(parts[2],event_id,key,not new.deleted and (
        (parts[1]='subs' and new.data->>'status'='submitted' and new.data->>'attemptId' is distinct from prior->>'attemptId')
        or (parts[1]='grades' and new.data->>'returnedAt' is not null and new.data->>'returnedAt' is distinct from prior->>'returnedAt')
      ));
    end if;
  elsif cardinality(parts)=4 and parts[1]='srs' and parts[3]='forest' and parts[4] like 'cards-%' and not new.deleted then
    key := ph_forest.day(substring(parts[4] from 7));
    if jsonb_typeof(new.data->'cards')='object' then
      for item in select ph_forest.card_key(e.key) pair from jsonb_each(new.data->'cards') e
        where e.value='true'::jsonb and not coalesce(prior->'cards' ? e.key,false) loop
        if item.pair is not null then perform ph_forest.record_card(parts[2],item.pair->>0,item.pair->>1,key); end if;
      end loop;
    end if;
  elsif cardinality(parts)=2 and parts[1]='tasks' then
    if (new.data - array['due','studySlot','updatedAt']) is not distinct from (prior - array['due','studySlot','updatedAt']) then return null; end if;
    -- Task edits can reopen a bundle or let it close by removing a mandatory work.
    for item in
      select distinct recipients.uid, d.data->'lesson'->>'eventId' event_id,
        ph_forest.occurrence(ph_forest.doc('events/'||(d.data->'lesson'->>'eventId')),d.data) key
      from (values (new.data),(prior)) d(data)
      cross join lateral jsonb_array_elements_text(case when jsonb_typeof(d.data->'to')='array' then d.data->'to' else '[]'::jsonb end) recipients(uid)
      where d.data->'lesson'->>'eventId' is not null
      order by 1,2,3
    loop
      perform ph_forest.reconcile(item.uid,item.event_id,item.key,true);
    end loop;
  end if;
  return null;
end $$;

create trigger ph_forest_document_before before insert or update of data,deleted on public.ph_docs
  for each row when (new.path like 'subs/%/items/%' or new.path like 'grades/%/items/%' or new.parent='events' or new.path like 'srs/%/forest/hw-%')
  execute function ph_forest.before_document();
create trigger ph_forest_document_after after insert or update of data,deleted on public.ph_docs
  for each row when (new.path like 'subs/%/items/%' or new.path like 'grades/%/items/%' or new.path like 'srs/%/forest/cards-%' or new.parent='tasks')
  execute function ph_forest.after_document();

create function ph_forest.state(p_uid text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('legacyPoints',coalesce(b.legacy,0),'cardPoints',coalesce(b.cards,0),
    'points',coalesce(b.legacy,0)+coalesce(b.cards,0),'pendingPoints',coalesce(b.pending,0),
    'plants',coalesce((select jsonb_agg(jsonb_build_object(
      'id','homework-'||md5(jsonb_build_array(p.uid,p.event,p.occurrence)::text),'eventId',p.event,
      'occurrenceKey',p.occurrence,'day',coalesce(bundle->>'day',p.last_day::text),
      'title',coalesce(bundle->>'title',p.title),'tasks',bundle->'tasks','awardTasks',p.award_tasks,
      'complete',bundle->'complete','source',bundle->'source','historical',false,'ordinal',p.ordinal,
      'species',(array['sprout','birch','pine','spruce','fir'])[tier+1],
      'rarity',(array['neutral','common','uncommon','rare','very-rare'])[tier+1],
      'threshold',(array[null,60,70,80,90])[tier+1],
      'awardPct',p.award_score*100/p.award_max,'currentPct',ph_forest.number(bundle->'score')*100/ph_forest.number(bundle->'max'),
      'awardScore',p.award_score,'awardMax',p.award_max,'currentScore',bundle->'score','currentMax',bundle->'max',
      'growthPoints',p.growth_points,'size',p.size,
      'growthAdded',greatest(0,p.size-ph_forest.base_size(p.award_score,p.award_max)),
      'x',2.85*sqrt(p.ordinal-1)*cos((p.ordinal-1)*2.399963+2.042),
      'z',2.85*sqrt(p.ordinal-1)*sin((p.ordinal-1)*2.399963+2.042)
    ) order by p.ordinal)
      from ph_forest.plants p
      cross join lateral (select ph_forest.bundle(p_uid,p.event,p.occurrence) bundle,
        ph_forest.tier(p.award_score,p.award_max) tier) result
      where p.uid=p_uid),'[]'::jsonb))
  from (select p_uid uid) profile left join ph_forest.balances b using(uid)
$$;

create function public.ph_forest_state(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w record;
begin
  select * into w from public._ph_who(p_code);
  if w.uid is null then raise exception 'denied' using errcode='42501'; end if;
  return ph_forest.state(w.uid);
end $$;

create function public.ph_forest_card(p_code text,p_deck text,p_card text,p_day text,p_rating integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record; earned boolean := false;
begin
  select * into w from public._ph_who(p_code);
  if w.uid is null then raise exception 'denied' using errcode='42501'; end if;
  if p_rating between 2 and 4 and length(p_deck) between 1 and 200 and length(p_card) between 1 and 200 then
    earned := ph_forest.record_card(w.uid,p_deck,p_card,ph_forest.day(p_day));
  end if;
  return jsonb_build_object('earned',earned,'state',ph_forest.state(w.uid));
end $$;

create function public.ph_forest_attempts(p_code text,p_task text,p_uid text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w record;
begin
  select * into w from public._ph_who(p_code);
  if w.uid is null or (w.lv<>4 and w.uid is distinct from p_uid) then raise exception 'denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(x.row order by x.captured_at desc,x.id) from (
    select a.id,a.captured_at,jsonb_build_object('id',a.id,'submission',a.submission,'questions',a.test_key,
      'reviews',coalesce((select jsonb_agg(r.grade order by r.version desc) from ph_forest.reviews r
        where (r.uid,r.task,r.attempt)=(a.uid,a.task,a.id)),'[]'::jsonb)) row
    from ph_forest.attempts a where (a.uid,a.task)=(p_uid,p_task)
    union all
    select k.id,d.updated_at,jsonb_build_object('id',k.id,'submission',d.data,'questions',k.questions,'draft',true)
    from public.ph_docs d join ph_forest.test_keys k on k.id=d.data->>'testKey'
    where d.path='subs/'||p_uid||'/items/'||p_task and not d.deleted and d.data->>'status'='draft'
  ) x),'[]'::jsonb);
end $$;

create function public.ph_submit_attempt(p_code text,p_task text,p_data jsonb,p_previous text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record; task jsonb; doc_path text; current_doc public.ph_docs; prior jsonb; stamp timestamptz; request_id text;
begin
  select * into w from public._ph_who(p_code);
  if w.uid is null then raise exception 'denied' using errcode='42501'; end if;
  doc_path := 'subs/'||w.uid||'/items/'||p_task;
  if p_task is null or p_task !~ '^[A-Za-z0-9_.~:@+-]{1,200}$' or jsonb_typeof(p_data) is distinct from 'object'
    or p_data->>'status' is distinct from 'submitted' or octet_length(p_data::text)>400000 then
    raise exception 'invalid submission' using errcode='22023';
  end if;
  request_id := p_data->>'updatedAt';
  if request_id is null or length(request_id)>80 then raise exception 'invalid attempt key' using errcode='22023'; end if;
  task := ph_forest.task(w.uid,p_task);
  if task is null or task->>'kind'='material' then raise exception 'denied' using errcode='42501'; end if;
  if task->>'kind'='test' then
    if jsonb_typeof(p_data->'answers') is distinct from 'array' then raise exception 'invalid test answers' using errcode='22023'; end if;
  elsif nullif(btrim(p_data->>'text'),'') is null and nullif(btrim(p_data->>'link'),'') is null and
    not (case when jsonb_typeof(p_data->'files')='array' then jsonb_array_length(p_data->'files')>0 else false end) then
    raise exception 'empty submission' using errcode='22023';
  end if;
  -- Occupy the path while comparing the expected submission. A retry of the same request gets the same attempt.
  insert into public.ph_docs(path,parent,id,deleted) values(doc_path,'subs/'||w.uid||'/items',p_task,true) on conflict do nothing;
  select * into current_doc from public.ph_docs where path=doc_path for update;
  prior := case when not current_doc.deleted then current_doc.data end;
  if prior->>'status'='submitted' and prior->>'updatedAt'=request_id then
    return jsonb_build_object('t',current_doc.updated_at,'data',prior);
  end if;
  if prior->>'updatedAt' is distinct from p_previous or exists (select 1 from ph_forest.attempts a
    where (a.uid,a.task)=(w.uid,p_task) and a.submission->>'updatedAt'=request_id) then
    raise exception 'attempt changed' using errcode='22023';
  end if;
  if prior->>'status'='submitted' and (task->>'kind'='test' or (task->'lesson'->>'eventId' is not null and ph_forest.required(task)
    and ph_forest.result(w.uid,p_task,task)->>'status' is distinct from 'revision')) then
    raise exception 'attempt changed' using errcode='22023';
  end if;
  stamp := clock_timestamp();
  update public.ph_docs set data=p_data,deleted=false,updated_at=stamp where path=doc_path returning * into current_doc;
  return jsonb_build_object('t',current_doc.updated_at,'data',current_doc.data);
end $$;

create function public.ph_retake_task(p_code text,p_task text,p_uid text,p_submitted text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record; task jsonb; doc_path text; submission public.ph_docs; body jsonb; stamp timestamptz;
begin
  select * into w from public._ph_who(p_code);
  if w.uid is null or (w.lv<>4 and w.uid is distinct from p_uid) then raise exception 'denied' using errcode='42501'; end if;
  doc_path := 'subs/'||p_uid||'/items/'||p_task;
  task := ph_forest.task(p_uid,p_task);
  if task is null then raise exception 'denied' using errcode='42501'; end if;
  select * into submission from public.ph_docs where path=doc_path for update;
  if (submission.path is null or submission.deleted or submission.data->>'status'='draft') and exists (
    select 1 from ph_forest.attempts a where (a.uid,a.task)=(p_uid,p_task) and a.submission->>'updatedAt'=p_submitted
  ) then return jsonb_build_object('t',submission.updated_at,'data',submission.data); end if;
  if submission.deleted or submission.data->>'status' is distinct from 'submitted'
    or submission.data->>'updatedAt' is distinct from p_submitted then raise exception 'attempt changed' using errcode='22023'; end if;
  if w.lv<>4 and not ((task->>'kind' is distinct from 'test'
    and not ph_forest.grade_current(submission.data,ph_forest.doc('grades/'||p_uid||'/items/'||p_task)))
    or (task->'lesson'->>'eventId' is not null and ph_forest.result(p_uid,p_task,task)->>'status'='revision')) then
    raise exception 'denied' using errcode='42501';
  end if;
  stamp := clock_timestamp();
  if task->>'kind'<>'test' then
    body := (submission.data - array['auto','total','max','attemptId','forestCredit']) ||
      jsonb_build_object('updatedAt',ph_forest.stamp(stamp),'status','draft');
  end if;
  -- Lock and update grades before the submission trigger takes a per-forest lock.
  update public.ph_docs set data=null,deleted=true,updated_at=stamp where path='grades/'||p_uid||'/items/'||p_task and not deleted;
  update public.ph_docs set data=body,deleted=body is null,updated_at=stamp where path=doc_path;
  return jsonb_build_object('t',stamp,'data',body);
end $$;

create or replace function public.ph_review_answer(p_code text,p_task text,p_uid text,p_submitted text,p_returned text,p_feedback text,p_score numeric) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare submission jsonb; grade jsonb; grade_path text := 'grades/'||p_uid||'/items/'||p_task;
begin
  if (public.ph_login(p_code)->>'isOwner')::boolean is not true then raise exception 'denied' using errcode='42501'; end if;
  select data into submission from public.ph_docs where path='subs/'||p_uid||'/items/'||p_task and not deleted for update;
  if submission->>'status' is distinct from 'submitted' or submission->>'updatedAt' is distinct from p_submitted then
    raise exception 'review changed' using errcode='22023';
  end if;
  select data into grade from public.ph_docs where path=grade_path and not deleted for update;
  if ph_forest.grade_current(submission,grade) and grade->>'reviewPrevious' is not distinct from p_returned
    and ph_forest.number(grade->'score') is not distinct from p_score and grade->>'feedback' is not distinct from p_feedback then return; end if;
  if grade->>'returnedAt' is distinct from p_returned then raise exception 'review changed' using errcode='22023'; end if;
  perform public.ph_set(p_code,grade_path,coalesce(grade-'reviewRequest','{}'::jsonb) || jsonb_build_object(
    'score',p_score,'feedback',p_feedback,'returnedAt',ph_forest.stamp(clock_timestamp()),'reviewPrevious',p_returned));
end $$;

-- A pupil resets an assessed linked attempt through the dedicated, checked RPC.
-- Keep the teacher's old delete operation and all unrelated document paths.
create or replace function public.ph_delete(p_code text,p_path text) returns timestamptz
language plpgsql volatile security definer set search_path = '' as $$
declare who record; parts text[] := string_to_array(p_path,'/'); cur jsonb; task jsonb; stamp timestamptz := clock_timestamp();
begin
  select * into who from public._ph_who(p_code);
  perform public._ph_split(p_path);
  if not public._ph_ok(who.lv,who.uid,p_path,true) then raise exception 'denied' using errcode='42501'; end if;
  if who.lv<>4 and cardinality(parts)=4 and parts[1]='subs' and parts[3]='items' then
    task := ph_forest.task(parts[2],parts[4]);
    if task->'lesson'->>'eventId' is not null and ph_forest.required(task) then
      select data into cur from public.ph_docs where path=p_path and not deleted for update;
      if cur->>'status'='submitted' then raise exception 'attempt changed' using errcode='22023'; end if;
    end if;
  end if;
  update public.ph_docs set data=null,deleted=true,updated_at=stamp where path=p_path;
  return stamp;
end $$;

revoke all on all sequences in schema ph_forest from public, anon, authenticated;
revoke all on all tables in schema ph_forest from public, anon, authenticated;
revoke execute on all functions in schema ph_forest from public, anon, authenticated;
revoke all on function public.ph_forest_state(text), public.ph_forest_card(text,text,text,text,integer),
  public.ph_forest_attempts(text,text,text), public.ph_submit_attempt(text,text,jsonb,text), public.ph_retake_task(text,text,text,text)
  from public;
grant execute on function public.ph_forest_state(text), public.ph_forest_card(text,text,text,text,integer),
  public.ph_forest_attempts(text,text,text), public.ph_submit_attempt(text,text,jsonb,text), public.ph_retake_task(text,text,text,text)
  to anon, authenticated;
