-- ═══════════════════ تسجيل الشغل كل ساعة داخل المكتب ═══════════════════
-- طول ما الموظف مسجّل حضور المكتب: شغل كل ساعة بيتسجّل في آخر 10 دقايق منها بس (مثلاً ساعة 10–11 بتفتح 10:50 وتقفل 11:00).
-- مفيش أثر رجعي ولا تجميع، والوقت من السيرفر مش من جهاز الموظف. بينطبق على مراحل المهام و«أعمالي اليومية».
--   • المأمورية: التسجيل مفتوح طول المأمورية لنفس اليوم. من وقت تسجيل حضور المكتب بيبقى ساعة بساعة،
--     ما عدا أول ساعة: مفتوحة من وقت وصوله لحد آخرها، ومش بتتحسب عليه لو ماسجّلهاش.
--   • المطلوب تسجيله هو الساعات اللي جوه مواعيد العمل (10 ص – 6 م). قبلها أو بعدها التسجيل متاح بس مش محسوب.
--   • الانصراف في نص ساعة: ليه 10 دقايق بعد الانصراف يسجّل الساعة الأخيرة.
--   • المدير العام مستثنى (يقدر يصلّح أي مرحلة).
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد attendance-mission.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.
-- لو sql/task-lock.sql اتشغّل قبل كده، شغّله تاني بعد الملف ده (بيعدّل دالة hw_calc).
-- بيبدأ من اليوم اللي بعد التشغيل. للإيقاف: update hr_settings set value = value || '{"on":false}' where key = 'hourly';

insert into public.hr_settings(key, value)
select 'hourly', jsonb_build_object('on', true, 'from', to_char((now() at time zone 'Africa/Cairo')::date + 1, 'YYYY-MM-DD'), 'window', 10, 'grace', 10)
 where not exists (select 1 from public.hr_settings where key = 'hourly');

-- ───── مواعيد العمل من 10 ص لـ 6 م (فترة السماح زي ما هي) ─────
-- بتأثر على حساب التأخير في الحضور والتقييم. تتغيّر من الحضور ← ⚙ المواعيد، وتشغيل الملف تاني مابيرجّعهاش.
do $$ begin
  if not exists (select 1 from public.hr_settings where key = 'work') then
    insert into public.hr_settings(key, value) values ('work', '{"start":"10:00","end":"18:00","grace":15}');
  elsif not exists (select 1 from public.hr_settings where key = 'hourly' and value ? 'work_set') then
    update public.hr_settings set value = value || '{"start":"10:00","end":"18:00"}' where key = 'work';
  end if;
  update public.hr_settings set value = value || '{"work_set":true}' where key = 'hourly';
end $$;

-- ───── حالة التسجيل دلوقتي للمستخدم ─────
-- mode: off (لسه مابدأش أو متوقف) | exempt | none (مفيش حضور) | mission | office | left
-- open: التسجيل متاح دلوقتي؟  a,b: بداية ونهاية الساعة بالدقايق من أول اليوم  next: الدقيقة اللي الحالة هتتغيّر فيها
create or replace function public.hw_calc(p_uid text, p_now timestamp) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  cfg jsonb := coalesce((select value::jsonb from hr_settings where key = 'hourly' limit 1), '{}'::jsonb);
  w int := coalesce((cfg->>'window')::int, 10); g int := coalesce((cfg->>'grace')::int, 10);
  d text := to_char(p_now, 'YYYY-MM-DD');
  m int := extract(hour from p_now)::int * 60 + extract(minute from p_now)::int;
  wk jsonb := coalesce((select value::jsonb from hr_settings where key = 'work' limit 1), '{}'::jsonb);
  ws int := extract(epoch from coalesce(nullif(wk->>'start', ''), '10:00')::time)::int / 60; we int := extract(epoch from coalesce(nullif(wk->>'end', ''), '18:00')::time)::int / 60;
  fst boolean := false; r record; res jsonb; os int; co int; h int; a int; b int; op boolean; nx int; md text;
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

  if r.is_mission and r.office_in is null then
    return res || jsonb_build_object('mode', 'mission', 'open', true, 'a', extract(hour from r.ci)::int * 60 + extract(minute from r.ci)::int, 'b', m);
  end if;

  os := (select extract(hour from t)::int * 60 + extract(minute from t)::int from (select case when r.is_mission then r.office_in else r.ci end as t) x);
  if r.co is null then
    md := 'office'; h := m / 60 * 60; b := h + 60; fst := r.is_mission and os >= h; op := fst or m >= b - w; nx := case when op then b else b - w end;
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

create or replace function public.hw_state() returns jsonb
language sql volatile security definer set search_path = public as $$
  select hw_calc(app_uid(), clock_timestamp() at time zone 'Africa/Cairo') $$;
revoke all on function public.hw_state() from public;
grant execute on function public.hw_state() to anon, authenticated;

create or replace function public.hw_hm(m int) returns text language sql immutable as $$
  select lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0') $$;

create or replace function public.hw_why(s jsonb) returns text language sql immutable as $$
  select case s->>'mode'
    when 'none' then 'سجّل حضورك الأول عشان تقدر تسجّل الشغل'
    when 'left' then 'سجّلت الانصراف، والتسجيل قفل'
    else 'التسجيل بيفتح في آخر ' || (s->>'window') || ' دقايق من كل ساعة (الجاي ' || hw_hm((s->>'next')::int) || ')، ومفيش تسجيل بأثر رجعي' end $$;

-- مراحل المهمة من الخانة، أو من الملاحظات في المهام القديمة
create or replace function public.hw_stages(p_row jsonb) returns jsonb language plpgsql immutable as $$
declare s jsonb := p_row->'stages'; t text;
begin
  begin
    if jsonb_typeof(s) = 'string' then s := (s #>> '{}')::jsonb; end if;
    if jsonb_typeof(s) = 'array' and jsonb_array_length(s) > 0 then return s; end if;
    t := substring(coalesce(p_row->>'notes', '') from '<!--STAGES_JSON:(.*)-->');
    if t is not null and jsonb_typeof(t::jsonb) = 'array' then return t::jsonb; end if;
  exception when others then null; end;
  return '[]'::jsonb;
end $$;

-- ───── إضافة مرحلة (add)، أو مسح مرحلة سجّلها هو في نفس الساعة وهي لسه مفتوحة (del) ─────
-- بتتنفّذ بصلاحيات المستخدم نفسه، فاللي مالوش يعدّل المهمة مايقدرش يضيف عليها.
create or replace function public.stage_add(p_task text, p_stage jsonb, p_op text default 'add') returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  s jsonb := public.hw_state(); me text; cur jsonb; one jsonb; rowj jsonb; tm int; n int; t text;
begin
  if s->>'mode' in ('off', 'exempt') then raise exception 'حدّث الصفحة وجرّب تاني'; end if;
  if not (s->>'open')::boolean then raise exception '%', public.hw_why(s); end if;
  select u.name into me from public.app_users u where u.id::text = public.app_uid();
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  select to_jsonb(x) into rowj from public.tasks x where x.id::text = p_task for update;
  if rowj is null then raise exception 'المهمة مش موجودة أو مالكش صلاحية عليها'; end if;
  cur := public.hw_stages(rowj);

  if p_op = 'del' then
    select e into one from jsonb_array_elements(cur) e where e->>'sid' = p_stage->>'sid';
    if one is null or one->>'by' is distinct from me or one->>'date' is distinct from s->>'day'
       or (s->>'mode' <> 'mission' and one->>'tf' is distinct from public.hw_hm((s->>'a')::int)) then
      raise exception 'المرحلة دي اتقفلت، ماينفعش تتمسح';
    end if;
    select coalesce(jsonb_agg(e order by o), '[]'::jsonb) into cur from jsonb_array_elements(cur) with ordinality q(e, o) where e->>'sid' is distinct from p_stage->>'sid';
  else
    if btrim(coalesce(p_stage->>'action', '') || coalesce(p_stage->>'documents', '')) = '' then raise exception 'اكتب عملت إيه في الساعة دي'; end if;
    tm := least((s->>'sec')::int / 60, (s->>'b')::int);
    if s->>'mode' = 'mission' and coalesce(p_stage->>'time', '') ~ '^\d{2}:\d{2}$' then
      tm := split_part(p_stage->>'time', ':', 1)::int * 60 + split_part(p_stage->>'time', ':', 2)::int;
      if tm < (s->>'a')::int or tm > (s->>'b')::int then raise exception 'الساعة لازم تكون من بداية المأمورية لحد دلوقتي'; end if;
    end if;
    one := jsonb_build_object('sid', md5(random()::text || clock_timestamp()::text), 'date', s->>'day', 'time', public.hw_hm(least(tm, 1439)),
      'at', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'by', me,
      'action', left(btrim(coalesce(p_stage->>'action', '')), 4000), 'documents', left(btrim(coalesce(p_stage->>'documents', '')), 4000), 'notes', left(btrim(coalesce(p_stage->>'notes', '')), 4000),
      'expense_type', left(btrim(coalesce(p_stage->>'expense_type', '')), 200), 'expense_amount', greatest(0, round(coalesce(nullif(p_stage->>'expense_amount', '')::numeric, 0), 2)),
      'fee_type', left(btrim(coalesce(p_stage->>'fee_type', '')), 200), 'fee_amount', greatest(0, round(coalesce(nullif(p_stage->>'fee_amount', '')::numeric, 0), 2)));
    if s->>'mode' <> 'mission' then one := one || jsonb_build_object('tf', public.hw_hm((s->>'a')::int), 'tt', public.hw_hm((s->>'b')::int)); end if;
    cur := cur || jsonb_build_array(one);
  end if;

  t := btrim(regexp_replace(coalesce(rowj->>'notes', ''), '<!--STAGES_JSON:.*-->', ''), E' \n');
  perform set_config('app.hw_ok', '1', true);
  update public.tasks x set
      stages = (jsonb_populate_record(x, jsonb_build_object('stages', cur))).stages,
      updated_date = (jsonb_populate_record(x, jsonb_build_object('updated_date', s->>'day'))).updated_date,
      notes = case when x.notes like '%<!--STAGES_JSON:%' then t else x.notes end
   where x.id::text = p_task;
  get diagnostics n = row_count;
  perform set_config('app.hw_ok', '', true);
  if n = 0 then raise exception 'مالكش صلاحية على المهمة دي'; end if;
  return cur;
end $$;
revoke all on function public.stage_add(text, jsonb, text) from public;
grant execute on function public.stage_add(text, jsonb, text) to anon, authenticated;

-- ───── قفل المراحل: غير المدير العام مايغيّرش المراحل غير من stage_add ─────
-- مسموح «ترحيل مصروف لحساب الممول» (bill) لأنه مش بيغيّر الشغل المسجّل.
create or replace function public.hw_same(p jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(e - 'bill' - 'bill_amount' order by o), '[]'::jsonb) from jsonb_array_elements(p) with ordinality q(e, o) $$;

create or replace function public.tasks_guard_stages() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := '[]'::jsonb; n jsonb;
begin
  if nullif(current_setting('request.headers', true), '') is null or coalesce(current_setting('app.hw_ok', true), '') = '1' then return new; end if;
  n := hw_same(hw_stages(to_jsonb(new)));
  if tg_op = 'UPDATE' then o := hw_same(hw_stages(to_jsonb(old))); end if;
  if n = o or hw_state()->>'mode' in ('off', 'exempt') then return new; end if;
  raise exception 'المراحل بتتسجّل كل ساعة بس ومابتتعدّلش بعد كده. حدّث الصفحة وجرّب تاني';
end $$;
drop trigger if exists tasks_guard_stages on public.tasks;
create trigger tasks_guard_stages before insert or update on public.tasks
  for each row execute function public.tasks_guard_stages();

-- ───── نفس القاعدة على «أعمالي اليومية» ─────
create or replace function public.daily_guard_hour() returns trigger
language plpgsql security definer set search_path = public as $$
declare s jsonb; j jsonb; k int; f int; t int; me text := app_uid();
begin
  if nullif(current_setting('request.headers', true), '') is null then return coalesce(new, old); end if;
  s := hw_state();
  if s->>'mode' in ('off', 'exempt') then return coalesce(new, old); end if;
  if not (s->>'open')::boolean then raise exception '%', hw_why(s); end if;
  for k in 1..2 loop
    continue when (k = 1 and tg_op = 'INSERT') or (k = 2 and tg_op = 'DELETE');
    j := case when k = 1 then to_jsonb(old) else to_jsonb(new) end;
    f := extract(epoch from (j->>'time_from')::time)::int / 60; t := extract(epoch from (j->>'time_to')::time)::int / 60;
    if j->>'employee_id' is distinct from me then raise exception 'كل واحد بيسجّل شغله بس'; end if;
    if left(j->>'work_date', 10) is distinct from s->>'day' or f is null or t is null or t <= f or f < (s->>'a')::int or t > (s->>'b')::int then
      raise exception '%', case when k = 1 then 'العمل ده اتقفل، ماينفعش يتعدّل أو يتمسح'
        else 'الوقت لازم يكون من ' || hw_hm((s->>'a')::int) || ' إلى ' || hw_hm((s->>'b')::int) || ' النهارده، ومفيش تسجيل بأثر رجعي' end;
    end if;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  if exists (select 1 from daily_work_logs l where l.employee_id::text = me and l.id::text <> j->>'id' and left(l.work_date::text, 10) = s->>'day'
              and extract(epoch from nullif(l.time_from::text, '')::time) / 60 < t and extract(epoch from nullif(l.time_to::text, '')::time) / 60 > f) then
    raise exception 'الوقت ده متسجّل فيه شغل تاني، قسّم الوقت بينهم';
  end if;
  new.minutes := t - f;
  return new;
end $$;
drop trigger if exists daily_guard_hour on public.daily_work_logs;
create trigger daily_guard_hour before insert or update or delete on public.daily_work_logs
  for each row execute function public.daily_guard_hour();

notify pgrst, 'reload schema';
