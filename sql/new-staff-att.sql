-- حضور الموظف الجديد بأثر رجعي + تأكيد المدير العام (طلب حمادة 1 يناير 2027)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد payroll.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي حضور متسجّل.
--   • الموظف الجديد (حسابه اتعمل من تاريخ «يشمل الحسابات من» أو بعده) بيسجّل حضوره وانصرافه
--     من تاريخ بدء العمل (pay_people.hire_date) لحد يوم ما حسابه اتعمل على البرنامج (app_users.created_at).
--   • مرة واحدة: الشاشة بتتقفل بعد 7 أيام من أول مرة يفتحها (المدير العام يقدر يغيّر العدد).
--   • الجمعة والإجازات الرسمية والأيام المتسجّلة قبل كده مابتتسجّلش ومابتتغيّرش.
--   • الأيام بتستنى تأكيد المدير العام (nb_days.status = wait). بعد التأكيد بتدخل سجل الحضور (source = backfill)
--     ومسودة مرتب الشهر بتتحسب تاني. اليوم المرفوض بيتعامل زي ما البرنامج بيعامله النهارده.
--   • مرتب الموظف للشهر مايتعتمدش طول ما فيه أيام مستنية التأكيد في الشهر ده.

create table if not exists public.nb_open (user_id text primary key, first_at timestamptz not null default now());
create table if not exists public.nb_days (
  id          bigint generated always as identity primary key,
  user_id     text not null,
  work_date   date not null,
  check_in    time not null,
  check_out   time not null,
  entity      text,                     -- مكان الجهة لو اليوم مأمورية
  office_in   time,                     -- وصول المكتب بعد المأمورية
  notes       text,
  status      text not null default 'wait' check (status in ('wait', 'ok', 'no', 'had')),
  at          timestamptz not null default now(),
  decided_by  text,
  decided_at  timestamptz,
  unique (user_id, work_date)
);
create index if not exists nb_days_wait on public.nb_days (user_id, work_date) where status = 'wait';

-- الإعداد: since = الحسابات اللي اتعملت من التاريخ ده أو بعده، days = مدة الشاشة من أول فتح
insert into public.hr_settings(key, value)
select 'nb_att', jsonb_build_object('since', to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD'), 'days', 7)
where not exists (select 1 from public.hr_settings where key = 'nb_att');

create or replace function public.nb_cfg() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from hr_settings where key = 'nb_att' limit 1), '{}'::jsonb) $$;

-- الفترة: تاريخ بدء العمل ويوم عمل الحساب
create or replace function public.nb_win(p_user text, out hire date, out reg date)
language sql stable security definer set search_path = public as $$
  select p.hire_date, left(nullif(a.created_at::text, ''), 10)::date
    from app_users a left join pay_people p on p.user_id = a.id::text where a.id::text = p_user $$;

-- يوم ماينفعش يتسجّل: جمعة، أو إجازة رسمية، أو متسجّل له حضور قبل كده
create or replace function public.nb_busy(p_user text, p_day date) returns text
language sql stable security definer set search_path = public as $$
  select case when extract(dow from p_day) = 5 then 'fri'
    when exists (select 1 from hr_attendance_log l where left(l.work_date::text, 10) = p_day::text and l.status::text = 'holiday') then 'hol'
    else (select coalesce(nullif(l.status::text, ''), 'present') from hr_attendance_log l where l.employee_id::text = p_user and left(l.work_date::text, 10) = p_day::text limit 1) end $$;

-- ───── الموظف ─────
create or replace function public.nb_state() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); w record; c jsonb := nb_cfg(); f timestamptz; u timestamptz;
begin
  if coalesce(app_is_gm(), false) then return '{"on":false}'; end if;
  select * into w from nb_win(me);
  if w.reg is null or w.reg < coalesce(nullif(c->>'since', '')::date, w.reg) then return '{"on":false}'; end if;
  if w.hire is null then return jsonb_build_object('on', true, 'need_hire', true, 'reg', w.reg); end if;
  if w.hire > w.reg then return '{"on":false}'; end if;
  insert into nb_open(user_id) values (me) on conflict (user_id) do nothing;
  select first_at into f from nb_open where user_id = me;
  u := f + make_interval(days => greatest(1, coalesce((c->>'days')::int, 7)));
  return jsonb_build_object('on', true, 'hire', w.hire, 'reg', w.reg, 'first', f, 'until', u, 'open', now() < u,
    'days', (select coalesce(jsonb_agg(jsonb_build_object('d', g::date, 'busy', nb_busy(me, g::date),
               'req', (select jsonb_build_object('id', x.id, 'i', left(x.check_in::text, 5), 'o', left(x.check_out::text, 5), 'e', x.entity, 'f', left(x.office_in::text, 5), 'n', x.notes, 's', x.status)
                         from nb_days x where x.user_id = me and x.work_date = g::date)) order by g), '[]'::jsonb)
             from generate_series(w.hire, w.reg, interval '1 day') g));
end $$;

-- p_days: [{d:'2026-12-19', i:'10:00', o:'18:00', e:'مكان الجهة', f:'12:30', n:'ملاحظة'}]
create or replace function public.nb_save(p_days jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); s jsonb := nb_state(); w record; x jsonb; d date; i time; o time; fo time; e text; n int := 0; b text; st text; g text; nm text;
begin
  if not coalesce((s->>'on')::boolean, false) or s ? 'need_hire' then raise exception 'مفيش أيام متاحة للتسجيل بأثر رجعي'; end if;
  if not coalesce((s->>'open')::boolean, false) then raise exception 'مدة تسجيل الأيام اللي فاتت خلصت. كلّم الإدارة'; end if;
  select * into w from nb_win(me);
  for x in select v from jsonb_array_elements(coalesce(p_days, '[]'::jsonb)) v loop
    d := (x->>'d')::date; i := nullif(x->>'i', '')::time; o := nullif(x->>'o', '')::time; fo := nullif(x->>'f', '')::time;
    e := nullif(btrim(coalesce(x->>'e', '')), '');
    if d is null or i is null or o is null then raise exception 'اكتب الحضور والانصراف لكل يوم'; end if;
    if d < w.hire or d > w.reg then raise exception 'يوم % برّه الفترة المسموحة', d; end if;
    b := nb_busy(me, d);
    if b is not null then raise exception 'يوم % مايتسجّلش (جمعة أو إجازة أو متسجّل قبل كده)', d; end if;
    if o <= i then raise exception 'يوم %: الانصراف لازم يكون بعد الحضور', d; end if;
    if fo is not null and (e is null or fo <= i or fo >= o) then raise exception 'يوم %: وقت وصول المكتب لازم يكون بين الحضور والانصراف في يوم المأمورية', d; end if;
    if length(coalesce(e, '')) > 200 or length(coalesce(x->>'n', '')) > 300 then raise exception 'الكلام طويل قوي'; end if;
    select status into st from nb_days where user_id = me and work_date = d;
    if st is not null and st <> 'wait' then raise exception 'يوم % اتأكد أو اترفض قبل كده', d; end if;
    insert into nb_days(user_id, work_date, check_in, check_out, entity, office_in, notes)
      values (me, d, i, o, e, case when e is null then null else fo end, nullif(btrim(coalesce(x->>'n', '')), ''))
      on conflict (user_id, work_date) do update set check_in = excluded.check_in, check_out = excluded.check_out, entity = excluded.entity,
        office_in = excluded.office_in, notes = excluded.notes, at = now() where nb_days.status = 'wait';
    n := n + 1;
  end loop;
  if n > 0 then
    select name into nm from app_users where id::text = me;
    for g in select id::text from app_users where coalesce(is_gm, false) and status = 'approved' loop
      perform reg_tell(me, g, coalesce(nm, 'موظف جديد') || ' سجّل ' || n || ' يوم حضور بأثر رجعي (من تاريخ بدء العمل لحد تسجيله على البرنامج). راجعها وأكدها من «الحضور والانصراف» ← «تأكيد حضور الموظفين الجدد».');
    end loop;
  end if;
  return nb_state();
end $$;

-- ───── المدير العام ─────
create or replace function public.nb_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform reg_gm();
  return jsonb_build_object('cfg', nb_cfg(), 'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'u', x.user_id, 'name', a.name, 'd', x.work_date,
      'i', left(x.check_in::text, 5), 'o', left(x.check_out::text, 5), 'e', x.entity, 'f', left(x.office_in::text, 5), 'n', x.notes, 's', x.status, 'at', x.at,
      'hire', (nb_win(x.user_id)).hire, 'reg', (nb_win(x.user_id)).reg) order by a.name, x.work_date), '[]'::jsonb)
    from nb_days x left join app_users a on a.id::text = x.user_id
   where x.status = 'wait' or x.decided_at > now() - interval '30 days'));
end $$;

create or replace function public.nb_edit(p_id bigint, p_in text, p_out text, p_entity text, p_office text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i time := nullif(p_in, '')::time; o time := nullif(p_out, '')::time; fo time := nullif(p_office, '')::time; e text := nullif(btrim(coalesce(p_entity, '')), '');
begin
  perform reg_gm();
  if i is null or o is null or o <= i then raise exception 'الانصراف لازم يكون بعد الحضور'; end if;
  if fo is not null and (e is null or fo <= i or fo >= o) then raise exception 'وقت وصول المكتب لازم يكون بين الحضور والانصراف في يوم المأمورية'; end if;
  update nb_days set check_in = i, check_out = o, entity = e, office_in = case when e is null then null else fo end where id = p_id and status = 'wait';
  if not found then raise exception 'اليوم ده اتأكد أو اترفض قبل كده'; end if;
  return nb_list();
end $$;

-- p_do: ok تأكيد، no رفض
create or replace function public.nb_decide(p_ids bigint[], p_do text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); x record; nm text; mis boolean; cnt int := 0; rej int := 0; u text; m text;
begin
  if p_do not in ('ok', 'no') then raise exception 'الخطوة مش معروفة'; end if;
  mis := exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'hr_attendance_log' and column_name = 'mission_entity');
  select name into nm from app_users where id::text = me;
  for x in select n.*, a.name from nb_days n left join app_users a on a.id::text = n.user_id where n.id = any(p_ids) and n.status = 'wait' order by n.user_id, n.work_date for update of n loop
    if p_do = 'no' then
      update nb_days set status = 'no', decided_by = me, decided_at = now() where id = x.id; rej := rej + 1;
    elsif nb_busy(x.user_id, x.work_date) is not null then
      update nb_days set status = 'had', decided_by = me, decided_at = now() where id = x.id;
    else
      insert into hr_attendance_log(employee_id, employee_name, work_date, status, check_in, check_out, notes, source, created_by, updated_at)
        values (x.user_id, x.name, x.work_date, 'present', x.check_in, x.check_out, x.notes, 'backfill', coalesce(nm, 'المدير العام'), now());
      if mis and x.entity is not null then
        execute 'update public.hr_attendance_log set is_mission = true, mission_entity = $1, office_in = $2 where employee_id::text = $3 and left(work_date::text, 10) = $4'
          using x.entity, x.office_in, x.user_id, x.work_date::text;
      end if;
      update nb_days set status = 'ok', decided_by = me, decided_at = now() where id = x.id; cnt := cnt + 1;
    end if;
  end loop;
  -- مسودة مرتب الشهر تتحسب تاني بالأيام المتأكدة
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'hr_payslips' and column_name = 'pay_calc') then
    for u, m in select distinct n.user_id, to_char(n.work_date, 'YYYY-MM') from nb_days n where n.id = any(p_ids) loop
      update hr_payslips set pay_calc = -2 where employee_id::text = u and month::text = m and status::text = 'draft';
    end loop;
  end if;
  for u in select distinct n.user_id from nb_days n where n.id = any(p_ids) and n.decided_by = me and n.decided_at > now() - interval '1 minute' loop
    perform reg_tell(me, u, case when p_do = 'ok' then 'المدير العام أكد أيام الحضور اللي سجّلتها بأثر رجعي، ودخلت سجل حضورك.'
                                 else 'المدير العام رفض يوم أو أكتر من أيام الحضور اللي سجّلتها بأثر رجعي. افتح «حضوري وانصرافي» وشوف الحالة.' end);
  end loop;
  return nb_list();
end $$;

create or replace function public.nb_cfg_set(p_since date, p_days int) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform reg_gm();
  if p_since is null or p_days is null or p_days < 1 or p_days > 60 then raise exception 'اكتب التاريخ وعدد الأيام (من 1 لـ 60)'; end if;
  update hr_settings set value = jsonb_build_object('since', p_since::text, 'days', p_days) where key = 'nb_att';
  return nb_list();
end $$;

-- ───── المرتب مايتعتمدش وفيه أيام مستنية التأكيد ─────
create or replace function public.nb_slip_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status::text = 'draft' and new.status::text <> 'draft'
     and exists (select 1 from nb_days n where n.user_id = new.employee_id::text and n.status = 'wait' and to_char(n.work_date, 'YYYY-MM') = new.month::text) then
    raise exception 'مرتب % فيه أيام حضور بأثر رجعي مستنية تأكيدك. أكدها أو ارفضها من «الحضور والانصراف» الأول', coalesce(new.employee_name::text, '');
  end if;
  return new;
end $$;
drop trigger if exists a_3_nb_slip on public.hr_payslips;
create trigger a_3_nb_slip before update on public.hr_payslips for each row execute function public.nb_slip_guard();

-- ───── الصلاحيات: الجداول من الدوال بس ─────
do $$ declare t text; f text; r text; begin
  foreach t in array array['nb_open', 'nb_days'] loop
    execute format('alter table public.%I enable row level security', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.%I from %I', t, r); end if;
    end loop;
  end loop;
  foreach f in array array['nb_cfg()', 'nb_win(text)', 'nb_busy(text, date)', 'nb_slip_guard()'] loop
    execute 'revoke all on function public.' || f || ' from public';
  end loop;
  foreach f in array array['nb_state()', 'nb_save(jsonb)', 'nb_list()', 'nb_edit(bigint, text, text, text, text)', 'nb_decide(bigint[], text)', 'nb_cfg_set(date, integer)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute 'grant execute on function public.' || f || ' to ' || r; end if;
    end loop;
  end loop;
end $$;

-- للتأكد
select (select value from public.hr_settings where key = 'nb_att') as "الإعداد",
       to_regprocedure('public.nb_state()') is not null as "شاشة الموظف", to_regprocedure('public.nb_decide(bigint[], text)') is not null as "تأكيد المدير";
