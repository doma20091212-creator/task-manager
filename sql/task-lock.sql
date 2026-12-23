-- ═══════════════════ قفل المهام بعد الانصراف ═══════════════════
-- أول ما الموظف يسجّل انصرافه، المهام بتتقفل عليه لحد ما يسجّل حضوره اليوم اللي بعده: يشوف القايمة بس.
-- السيرفر نفسه بيرفض الحفظ، مش الشاشة بس. المدير العام مستثنى.
--   • أي محاولة لفتح مهمة وهي مقفولة بتتسجّل بالساعة وبتوصل للمدير العام لوحده، ويقدر يفتح المهام للموظف لباقي اليوم.
--   • التسجيل كل ساعة: مفيش 10 دقايق بعد الانصراف. بدالها لو هينصرف في نص ساعة، البرنامج بيفتحله تسجيلها قبل ما ينصرف (مرة في اليوم).
--   • اللي ما سجّلش انصرافه مش بيتقفل عليه.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد hourly-log.sql (ولو شغّلت hourly-log.sql تاني، شغّل ده بعده).
-- بيشتغل فوراً، وآمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.
-- الإيقاف والتشغيل: الموارد البشرية ← الحضور ← ⚙ المواعيد (للمدير العام).

insert into public.hr_settings(key, value)
select 'task_lock', '{"on":true}'::jsonb where not exists (select 1 from public.hr_settings where key = 'task_lock');

-- يوم كل موظف: المدير فتحله؟ وضغط «سجّل الشغل قبل الانصراف» إمتى؟
create table if not exists public.task_lock_days (
  employee_id text not null,
  day         text not null,
  opened      boolean not null default false,
  opened_by   text,
  opened_at   timestamptz,
  leaving_at  time,
  primary key (employee_id, day)
);
-- المحاولات: سطر لكل موظف ومهمة في اليوم، وفيه عددها وآخر ساعة
create table if not exists public.task_tries (
  id          bigint generated always as identity primary key,
  employee_id text not null,
  day         text not null,
  task_id     text not null default '',      -- فاضي = حاول يضيف مهمة جديدة
  title       text,
  client      text,
  out_at      text,
  n           int not null default 1,
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  unique (employee_id, day, task_id)
);
-- القراءة والكتابة من الدوال اللي تحت بس
alter table public.task_lock_days enable row level security;
alter table public.task_tries enable row level security;

create or replace function public.task_day() returns text language sql stable as $$
  select to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD') $$;

-- on: القاعدة شغالة على الموظف ده؟  lock: المهام مقفولة عليه دلوقتي؟  opened: المدير فتحله النهارده؟  out: ساعة الانصراف
create or replace function public.task_gate_of(p_uid text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o text; op boolean;
begin
  if p_uid is null or not coalesce((select (value->>'on')::boolean from hr_settings where key = 'task_lock' limit 1), false)
     or exists (select 1 from app_users where id::text = p_uid and is_gm) then
    return '{"lock":false,"opened":false}';
  end if;
  select left(l.check_out::text, 5) into o from hr_attendance_log l
   where l.employee_id::text = p_uid and left(l.work_date::text, 10) = task_day() and l.check_out is not null limit 1;
  op := o is not null and coalesce((select d.opened from task_lock_days d where d.employee_id = p_uid and d.day = task_day()), false);
  return jsonb_build_object('on', true, 'lock', o is not null and not op, 'opened', op, 'out', o);
end $$;
revoke all on function public.task_gate_of(text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.task_gate_of(text) from anon, authenticated; end if;
end $$;

create or replace function public.task_gate() returns jsonb
language sql stable security definer set search_path = public as $$ select task_gate_of(app_uid()) $$;
revoke all on function public.task_gate() from public;
grant execute on function public.task_gate() to anon, authenticated;

create or replace function public.task_lock_set(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  update hr_settings set value = value || jsonb_build_object('on', coalesce(p_on, false)) where key = 'task_lock';
end $$;
revoke all on function public.task_lock_set(boolean) from public;
grant execute on function public.task_lock_set(boolean) to anon, authenticated;

-- المدير يفتح المهام لموظف لباقي اليوم، أو يقفلها تاني
create or replace function public.task_open_set(p_user text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  if not exists (select 1 from app_users where id::text = p_user) then raise exception 'الموظف مش موجود'; end if;
  insert into task_lock_days(employee_id, day, opened, opened_by, opened_at) values (p_user, task_day(), coalesce(p_on, false), app_uid(), now())
  on conflict (employee_id, day) do update set opened = excluded.opened, opened_by = excluded.opened_by, opened_at = excluded.opened_at;
end $$;
revoke all on function public.task_open_set(text, boolean) from public;
grant execute on function public.task_open_set(text, boolean) to anon, authenticated;

-- الموظف حاول يفتح مهمة وهي مقفولة. الساعة من السيرفر، ولو المهام مش مقفولة عليه مابيتسجّلش حاجة
create or replace function public.task_try(p_task text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := app_uid(); g jsonb := task_gate_of(app_uid()); j jsonb;
begin
  if not (g->>'lock')::boolean then return g; end if;
  if coalesce(p_task, '') <> '' then
    select to_jsonb(t) into j from tasks t where t.id::text = p_task;
    if j is null then return g; end if;
  end if;
  insert into task_tries as x (employee_id, day, task_id, title, client, out_at)
  values (me, task_day(), coalesce(p_task, ''), j->>'title', j->>'client', g->>'out')
  on conflict (employee_id, day, task_id) do update set n = x.n + 1, last_at = now(), out_at = excluded.out_at;
  return g || jsonb_build_object('at', now());
end $$;
revoke all on function public.task_try(text) from public;
grant execute on function public.task_try(text) to anon, authenticated;

-- آخر المحاولات، للمدير العام بس
create or replace function public.task_tries_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.last_at desc), '[]'::jsonb) from (
    select t.id, t.employee_id, u.name, t.day, t.day = task_day() as today, t.task_id, t.title, t.client, t.out_at, t.n, t.last_at,
           t.day = task_day() and coalesce(d.opened, false) as opened
      from task_tries t left join app_users u on u.id::text = t.employee_id
      left join task_lock_days d on d.employee_id = t.employee_id and d.day = t.day
     where app_is_gm() order by t.last_at desc limit 40) q $$;
revoke all on function public.task_tries_list() from public;
grant execute on function public.task_tries_list() to anon, authenticated;

-- «سجّل الشغل قبل الانصراف»: بيفتح تسجيل الساعة الحالية 10 دقايق، مرة واحدة في اليوم
create or replace function public.task_leaving() returns void
language plpgsql security definer set search_path = public as $$
declare me text := app_uid();
begin
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  if not exists (select 1 from hr_attendance_log l where l.employee_id::text = me and left(l.work_date::text, 10) = task_day()
                  and l.status::text = 'present' and l.check_out is null) then raise exception 'مفيش حضور مفتوح النهارده'; end if;
  insert into task_lock_days as x (employee_id, day, leaving_at) values (me, task_day(), (now() at time zone 'Africa/Cairo')::time(0))
  on conflict (employee_id, day) do update set leaving_at = excluded.leaving_at where x.leaving_at is null;
  if not found then raise exception 'فتحت تسجيل ما قبل الانصراف النهارده قبل كده'; end if;
end $$;
revoke all on function public.task_leaving() from public;
grant execute on function public.task_leaving() to anon, authenticated;

-- ───── القفل على الحفظ من السيرفر ─────
-- من SQL Editor، أو طلب من غير مستخدم، بيعدّي زي الأول. وكمان التعديل اللي بييجي لوحده من جدول تاني (مش من الموظف على المهمة).
create or replace function public.task_out_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare g jsonb;
begin
  if nullif(current_setting('request.headers', true), '') is not null and pg_trigger_depth() = 1 then
    g := task_gate_of(app_uid());
    if (g->>'lock')::boolean then raise exception 'المهام مقفولة: سجّلت انصرافك الساعة %', to_char((g->>'out')::time, 'FMHH12:MI') || case when (g->>'out')::time < '12:00' then ' ص' else ' م' end; end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists a_1_out on public.tasks;
create trigger a_1_out before insert or update or delete on public.tasks
  for each row execute function public.task_out_guard();

-- ───── التسجيل كل ساعة: نفس دالة hourly-log.sql ومعاها قفل الانصراف ─────
create or replace function public.hw_calc(p_uid text, p_now timestamp) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  cfg jsonb := coalesce((select value::jsonb from hr_settings where key = 'hourly' limit 1), '{}'::jsonb);
  w int := coalesce((cfg->>'window')::int, 10); g int := coalesce((cfg->>'grace')::int, 10);
  d text := to_char(p_now, 'YYYY-MM-DD');
  m int := extract(hour from p_now)::int * 60 + extract(minute from p_now)::int;
  wk jsonb := coalesce((select value::jsonb from hr_settings where key = 'work' limit 1), '{}'::jsonb);
  ws int := extract(epoch from coalesce(nullif(wk->>'start', ''), '10:00')::time)::int / 60; we int := extract(epoch from coalesce(nullif(wk->>'end', ''), '18:00')::time)::int / 60;
  fst boolean := false; r record; res jsonb; os int; co int; h int; a int; b int; op boolean; nx int; md text; tg jsonb; lv int;
begin
  res := jsonb_build_object('from', cfg->>'from', 'day', d, 'window', w, 'open', false,
                            'sec', m * 60 + floor(extract(second from p_now))::int);
  if p_uid is null or not coalesce((cfg->>'on')::boolean, false) or d < coalesce(cfg->>'from', '9999') then
    return res || '{"mode":"off"}';
  end if;
  if exists (select 1 from app_users where id::text = p_uid and is_gm) then return res || '{"mode":"exempt"}'; end if;

  select l.status::text as status, l.check_in::text::time as ci, l.check_out::text::time as co, l.is_mission, l.office_in into r
    from hr_attendance_log l where l.employee_id::text = p_uid and left(l.work_date::text, 10) = d limit 1;
  if not found or r.status <> 'present' or r.ci is null then return res || '{"mode":"none"}'; end if;

  -- قفل المهام بعد الانصراف: التسجيل بيقفل فوراً، ولو المدير فتحله النهارده بيرجع ساعة بساعة كأنه لسه ما انصرفش
  tg := task_gate_of(p_uid);
  if (tg->>'lock')::boolean then return res || '{"mode":"left"}'; end if;
  if (tg->>'opened')::boolean then r.co := null; end if;

  if r.is_mission and r.office_in is null then
    return res || jsonb_build_object('mode', 'mission', 'open', true, 'a', extract(hour from r.ci)::int * 60 + extract(minute from r.ci)::int, 'b', m);
  end if;

  os := (select extract(hour from t)::int * 60 + extract(minute from t)::int from (select case when r.is_mission then r.office_in else r.ci end as t) x);
  if r.co is null then
    md := 'office'; h := m / 60 * 60; b := h + 60; fst := r.is_mission and os >= h; op := fst or m >= b - w; nx := case when op then b else b - w end;
    -- ضغط «سجّل الشغل قبل الانصراف»: الساعة الحالية بتفتح له 10 دقايق، مرة واحدة في اليوم
    select extract(hour from t.leaving_at)::int * 60 + extract(minute from t.leaving_at)::int into lv from task_lock_days t where t.employee_id = p_uid and t.day = d;
    if not op and lv is not null and m >= lv and m < lv + 10 then op := true; b := m; nx := lv + 10; end if;
  else
    md := 'left'; co := extract(hour from r.co)::int * 60 + extract(minute from r.co)::int;
    -- انصرف على رأس الساعة بالظبط: الساعة الأخيرة هي اللي قبلها
    h := case when co % 60 = 0 and co > os then co - 60 else co / 60 * 60 end;
    b := co; fst := r.is_mission and os >= h; op := m >= co and m < co + g; nx := co + g;
  end if;
  a := greatest(h, os);
  return res || jsonb_build_object('mode', md, 'open', op and b > a, 'a', a, 'b', b, 'next', nx, 'first', fst, 'required', not fst and least(b, we) - greatest(a, ws) >= 15,
    'logged', exists (select 1 from daily_work_logs l where l.employee_id::text = p_uid and left(l.work_date::text, 10) = d
                       and nullif(l.time_from::text, '')::time >= make_time(a / 60, a % 60, 0) and b > a
                       and extract(hour from nullif(l.time_from::text, '')::time) * 60 + extract(minute from nullif(l.time_from::text, '')::time) < b));
end $$;
revoke all on function public.hw_calc(text, timestamp) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.hw_calc(text, timestamp) from anon, authenticated; end if;
end $$;

notify pgrst, 'reload schema';
