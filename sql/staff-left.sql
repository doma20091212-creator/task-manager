-- الموظفون السابقون (طلب حمادة 1 يناير 2027)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد payroll.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي موظف لوحده.
--   • «نقل للموظفين السابقين» = الحساب بيتقفل (status = rejected زي «إزالة» القديمة بالظبط)، ومعاه تاريخ ترك المكتب والسبب في staff_left.
--     الموظف السابق مايقدرش يدخل البرنامج، ومش مطلوب منه حضور ولا توقيع لائحة، ومش بيظهر في أي قايمة للموظفين الحاليين.
--     مهامه ومرتباته وحضوره وتوقيعاته بتفضل محفوظة باسمه.
--   • مايتنقلش قبل ما مرتب شهر ترك المكتب يتحسب (لو ليه مرتب متسجّل).
--   • «رجوع للعمل» بيفتح حسابه تاني (status = approved).
--   • الموظفين اللي اتشالوا قبل كده بيظهروا في القايمة، وتاريخ تركهم = آخر يوم حضور ليهم لحد ما المدير يعدّله.

create table if not exists public.staff_left (
  user_id    text primary key,
  left_date  date not null,
  reason     text,
  note       text,
  by_id      text,
  by_name    text,
  at         timestamptz not null default now(),
  back_at    timestamptz,                  -- رجع للعمل
  back_by    text
);

-- مين يقدر: المدير العام، أو اللي معاه صلاحية الموظفين على موظف عادي
create or replace function public.staff_may(p_user text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app_is_gm(), false) or (coalesce(app_can('employees'), false)
         and exists (select 1 from app_users u where u.id::text = p_user and u.role = 'worker' and not coalesce(u.is_gm, false))) $$;

create or replace function public.staff_leave(p_user text, p_date date, p_reason text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); u record; nm text; m text := to_char(p_date, 'YYYY-MM');
begin
  if not staff_may(p_user) then raise exception 'مش مسموح'; end if;
  select * into u from app_users where id::text = p_user;
  if u.id is null or u.status <> 'approved' then raise exception 'الموظف ده مش من الموظفين الحاليين'; end if;
  if coalesce(u.is_gm, false) then raise exception 'المدير العام مايتنقلش للسابقين'; end if;
  if u.id::text = me then raise exception 'مش مسموح'; end if;
  if p_date is null then raise exception 'اكتب تاريخ ترك المكتب'; end if;
  if p_date > (now() at time zone 'Africa/Cairo')::date + 60 then raise exception 'تاريخ ترك المكتب بعيد قوي'; end if;
  -- مرتب آخر شهر لازم يكون اتحسب، لو الموظف ليه مرتب متسجّل
  if exists (select 1 from hr_pay_rates r where r.employee_id::text = p_user and coalesce(r.base, 0) > 0)
     and not exists (select 1 from hr_payslips s where s.employee_id::text = p_user and s.month::text = m) then
    raise exception 'احسب مرتب شهر % للموظف الأول من «المرتبات»، وبعدها انقله للسابقين', m;
  end if;
  select name into nm from app_users where id::text = me;
  insert into staff_left(user_id, left_date, reason, note, by_id, by_name)
    values (p_user, p_date, nullif(btrim(coalesce(p_reason, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), me, nm)
    on conflict (user_id) do update set left_date = excluded.left_date, reason = excluded.reason, note = excluded.note,
      by_id = excluded.by_id, by_name = excluded.by_name, at = now(), back_at = null, back_by = null;
  update app_users set status = 'rejected' where id::text = p_user;
end $$;

-- تعديل تاريخ ترك المكتب أو السبب (وكمان للي اتشالوا قبل كده)
create or replace function public.staff_left_set(p_user text, p_date date, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); nm text;
begin
  if not staff_may(p_user) then raise exception 'مش مسموح'; end if;
  if not exists (select 1 from app_users where id::text = p_user and status = 'rejected') then raise exception 'الموظف ده مش من السابقين'; end if;
  if p_date is null then raise exception 'اكتب تاريخ ترك المكتب'; end if;
  select name into nm from app_users where id::text = me;
  insert into staff_left(user_id, left_date, reason, by_id, by_name) values (p_user, p_date, nullif(btrim(coalesce(p_reason, '')), ''), me, nm)
    on conflict (user_id) do update set left_date = excluded.left_date, reason = excluded.reason, back_at = null, back_by = null;
end $$;

create or replace function public.staff_back(p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_me();
begin
  if not staff_may(p_user) then raise exception 'مش مسموح'; end if;
  if not exists (select 1 from app_users where id::text = p_user and status = 'rejected') then raise exception 'الموظف ده مش من السابقين'; end if;
  update app_users set status = 'approved' where id::text = p_user;
  update staff_left set back_at = now(), back_by = me where user_id = p_user;
end $$;

-- القايمة: اللي اتنقلوا + اللي اتشالوا قبل كده (حساب مقفول وليه شغل أو حضور أو مرتب، مش طلب تسجيل اترفض)
create or replace function public.staff_former_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(app_is_gm(), false) or coalesce(app_can('employees'), false)) then raise exception 'مش مسموح'; end if;
  return (select coalesce(jsonb_agg(x order by x->>'left' desc nulls last, x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('id', u.id::text, 'name', u.name, 'role', u.role, 'email', u.email,
      'hire', (select p.hire_date from pay_people p where p.user_id = u.id::text),
      'left', coalesce(l.left_date, (select max(left(a.work_date::text, 10))::date from hr_attendance_log a where a.employee_id::text = u.id::text)),
      'set', l.user_id is not null, 'reason', l.reason, 'note', l.note, 'by', l.by_name, 'at', l.at,
      'docs', (select coalesce(jsonb_agg(jsonb_build_object('code', z.code, 'title', z.title, 'sign', z.id, 'item', null) order by z.no), '[]'::jsonb)
                 from (select distinct on (s.code, coalesce(s.item_id, 0)) s.id, s.code, d.title, d.no from reg_signs s join reg_docs d on d.id = s.doc_id
                        where s.user_id = u.id::text order by s.code, coalesce(s.item_id, 0), s.id desc) z)) x
      from app_users u left join staff_left l on l.user_id = u.id::text and l.back_at is null
     where u.status = 'rejected' and not coalesce(u.is_gm, false)
       and (l.user_id is not null
            or exists (select 1 from hr_attendance_log a where a.employee_id::text = u.id::text)
            or exists (select 1 from hr_payslips s where s.employee_id::text = u.id::text)
            or exists (select 1 from pay_people p where p.user_id = u.id::text)
            or exists (select 1 from tasks t where t.assignee = u.name))) q);
end $$;

-- ───── الصلاحيات ─────
do $$ declare f text; r text; begin
  alter table public.staff_left enable row level security;
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.staff_left from %I', r); end if;
  end loop;
  execute 'revoke all on function public.staff_may(text) from public';
  foreach f in array array['staff_leave(text, date, text, text)', 'staff_left_set(text, date, text)', 'staff_back(text)', 'staff_former_list()'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute 'grant execute on function public.' || f || ' to ' || r; end if;
    end loop;
  end loop;
end $$;

-- للتأكد
select to_regprocedure('public.staff_leave(text, date, text, text)') is not null as "نقل للسابقين",
       (select count(*) from public.app_users where status = 'rejected') as "حسابات مقفولة";
