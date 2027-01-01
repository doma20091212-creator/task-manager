-- ═══════════════════ إيقاف الموظفين ═══════════════════
-- المدير العام يوقف موظف إيقاف كامل (البرنامج كله) أو عن حاجات معينة، بسبب ومدة. الموظف بيشوف هو موقوف عن إيه.
-- السيرفر نفسه بيرفض الحفظ، مش الشاشة بس. الإيقاف اللي له مدة بيترفع لوحده بعد آخر يوم.
--   • في كل إيقاف المدير بيحدد: يشمل إيقاف الراتب ولا لأ. لو نعم، أيام الإيقاف بتتخصم في مسودة المرتب
--     (الأساسي + البدلات) ÷ 26 لكل يوم من يناير 2027 (÷ 30 قبل كده)، وقت الضغط على «إعداد / إعادة حساب المسودات»، وبتظهر جوه «خصومات أخرى».
--   • مهام الالتزامات الضريبية والمهام الدورية بتفضل تنزل باسم المحاسب المسؤول حتى وهو موقوف، عشان المواعيد ماتضيعش.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة ولا بيوقف حد لوحده.

create table if not exists public.hr_suspensions (
  id          bigint generated always as identity primary key,
  employee_id text not null,
  kind        text not null check (kind in ('full', 'partial')),
  items       text[] not null default '{}',   -- new_tasks | cur_tasks | cash | custody | missions | sessions
  pay_stop    boolean not null,               -- يشمل إيقاف الراتب؟
  reason      text not null,
  date_from   date not null,
  date_to     date,                           -- فاضي = لحد ما المدير يرفعه
  created_by  text,
  created_at  timestamptz not null default now(),
  lifted_at   timestamptz,
  lifted_by   text,
  replaced    boolean not null default false  -- اتعدّل: السطر اللي بعده هو المعتمد
);
create index if not exists hr_suspensions_open_idx on public.hr_suspensions(employee_id) where lifted_at is null;
-- القراءة والكتابة من الدوال اللي تحت بس
alter table public.hr_suspensions enable row level security;

create or replace function public.sus_today() returns date language sql stable as $$
  select (now() at time zone 'Africa/Cairo')::date $$;

-- الإيقاف الساري النهارده على موظف (المدير العام مابيتوقفش)
create or replace function public.sus_of(p_uid text) returns public.hr_suspensions
language sql stable security definer set search_path = public as $$
  select s.* from hr_suspensions s join app_users u on u.id::text = s.employee_id
   where s.employee_id = p_uid and s.lifted_at is null and not coalesce(u.is_gm, false)
     and s.date_from <= sus_today() and (s.date_to is null or s.date_to >= sus_today())
   order by s.id desc limit 1 $$;
revoke all on function public.sus_of(text) from public;

create or replace function public.sus_json(s public.hr_suspensions) returns jsonb language sql stable as $$
  select case when s.id is null then null else jsonb_build_object('employee_id', s.employee_id, 'kind', s.kind, 'items', to_jsonb(s.items), 'pay_stop', s.pay_stop,
    'reason', s.reason, 'from', s.date_from, 'to', s.date_to, 'by', s.created_by, 'term', to_jsonb(s)->>'term') end $$;

-- اللي بيظهر للموظف نفسه
create or replace function public.sus_mine() returns jsonb
language sql stable security definer set search_path = public as $$ select sus_json(sus_of(app_uid())) $$;
revoke all on function public.sus_mine() from public;
grant execute on function public.sus_mine() to anon, authenticated;

-- الإيقافات السارية والجاية للمدير العام
create or replace function public.sus_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(sus_json(s) order by s.id), '[]'::jsonb) from hr_suspensions s
   where app_is_gm() and s.lifted_at is null and (s.date_to is null or s.date_to >= sus_today()) $$;
revoke all on function public.sus_list() from public;
grant execute on function public.sus_list() to anon, authenticated;

-- إيقاف جديد أو تعديل الحالي (القديم بيفضل محفوظ في الجدول)
create or replace function public.sus_set(p_user text, p_kind text, p_items text[], p_reason text, p_from date, p_to date, p_pay_stop boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  me text; it text[] := '{}';
begin
  if not coalesce(app_is_gm(), false) then raise exception 'الإيقاف للمدير العام بس'; end if;
  if not exists (select 1 from app_users where id::text = p_user and status = 'approved' and not coalesce(is_gm, false)) then raise exception 'الموظف ده ماينفعش يتوقف'; end if;
  if p_kind is null or p_kind not in ('full', 'partial') then raise exception 'اختار نوع الإيقاف'; end if;
  if p_kind = 'partial' then
    select coalesce(array_agg(k order by o), '{}') into it
      from unnest(array['new_tasks', 'cur_tasks', 'cash', 'custody', 'missions', 'sessions']) with ordinality a(k, o) where k = any(p_items);
    if cardinality(it) = 0 then raise exception 'اختار موقوف عن إيه'; end if;
  end if;
  if p_pay_stop is null then raise exception 'حدد: الإيقاف يشمل إيقاف الراتب ولا لأ'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'اكتب سبب الإيقاف'; end if;
  if length(p_reason) > 300 then raise exception 'السبب طويل قوي'; end if;
  if p_from is null then raise exception 'اكتب بداية الإيقاف'; end if;
  if p_to is not null and p_to < greatest(p_from, sus_today()) then raise exception 'نهاية الإيقاف لازم تكون بعد بدايته ومن النهارده'; end if;
  select name into me from app_users where id::text = app_uid();
  perform pg_advisory_xact_lock(hashtext('sus:' || p_user));
  -- اللي خلصت مدته بيفضل زي ما هو عشان أيامه تتحسب في المرتب
  update hr_suspensions set lifted_at = now(), lifted_by = me, replaced = true
   where employee_id = p_user and lifted_at is null and (date_to is null or date_to >= sus_today());
  insert into hr_suspensions(employee_id, kind, items, pay_stop, reason, date_from, date_to, created_by)
  values (p_user, p_kind, it, p_pay_stop, btrim(p_reason), p_from, p_to, me);
end $$;
revoke all on function public.sus_set(text, text, text[], text, date, date, boolean) from public;
grant execute on function public.sus_set(text, text, text[], text, date, date, boolean) to anon, authenticated;

create or replace function public.sus_lift(p_user text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(app_is_gm(), false) then raise exception 'رفع الإيقاف للمدير العام بس'; end if;
  update hr_suspensions set lifted_at = now(), lifted_by = (select name from app_users where id::text = app_uid())
   where employee_id = p_user and lifted_at is null and (date_to is null or date_to >= sus_today());
end $$;
revoke all on function public.sus_lift(text) from public;
grant execute on function public.sus_lift(text) to anon, authenticated;

-- ───── القفل على الحفظ من السيرفر ─────
-- من SQL Editor، أو طلب من غير مستخدم، بيعدّي زي الأول.

-- الإيقاف الكامل: مفيش أي حفظ في أي جدول، حتى الحضور والانصراف والدخول على البوابة من هنا
create or replace function public.sus_full_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(current_setting('request.headers', true), '') is not null and (sus_of(app_uid())).kind = 'full' then
    raise exception 'أنت موقوف عن العمل، والبرنامج مقفول لحد ما الإيقاف يترفع';
  end if;
  return null;
end $$;

do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'p')
              and c.relname not in ('app_users', 'app_secrets', 'app_sessions', 'hr_suspensions', 'trash_rows', 'audit_log') loop
    execute format('drop trigger if exists a_0_sus on public.%I', t);
    execute format('create trigger a_0_sus before insert or update or delete on public.%I for each statement execute function public.sus_full_guard()', t);
  end loop;
end $$;

-- المهام: محدش يسند مهمة جديدة لموقوف، والموقوف عن مهامه الحالية مايعدّلش فيها
create or replace function public.sus_tasks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me text := app_uid(); s public.hr_suspensions; n jsonb; o jsonb; my text;
begin
  if nullif(current_setting('request.headers', true), '') is null then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' then
    o := to_jsonb(old); s := sus_of(me);
    if 'cur_tasks' = any(s.items) then
      select u.name into my from app_users u where u.id::text = me;
      if o->>'assignee' = my then raise exception 'أنت موقوف عن تنفيذ مهامك الحالية'; end if;
    end if;
    if tg_op = 'DELETE' then return old; end if;
  end if;
  n := to_jsonb(new);
  if coalesce(n->>'assignee', '') <> '' and (o is null or n->>'assignee' is distinct from o->>'assignee')
     and coalesce(n->>'tax_kind', '') = '' and coalesce(n->>'recur_parent', '') = '' and coalesce(n->>'oblig', '') = '' then
    select (x.s).* into s from (select sus_of(u.id::text) as s from app_users u where u.name = n->>'assignee' and u.status = 'approved' limit 1) x;
    if s.kind = 'full' or 'new_tasks' = any(s.items) then
      raise exception '% موقوف عن استلام مهام جديدة', n->>'assignee';
    end if;
  end if;
  return new;
end $$;

-- إذن صرف النقدية، والعهدة (الإيداعات والصرف المستقل اللي من غير رقم إذن)
create or replace function public.sus_money_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s public.hr_suspensions; r jsonb := to_jsonb(coalesce(new, old));
begin
  if nullif(current_setting('request.headers', true), '') is null then return coalesce(new, old); end if;
  s := sus_of(app_uid());
  if tg_table_name = 'employee_disbursements' and coalesce(r->>'voucher_no', '') <> '' then
    if 'cash' = any(s.items) then raise exception 'أنت موقوف عن إذن صرف النقدية'; end if;
  elsif 'custody' = any(s.items) then raise exception 'أنت موقوف عن العهدة'; end if;
  return coalesce(new, old);
end $$;

-- حضور المأمورية
create or replace function public.sus_mission_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text := app_uid(); o jsonb;
begin
  if nullif(current_setting('request.headers', true), '') is null then return new; end if;
  if tg_op = 'UPDATE' then o := to_jsonb(old); end if;
  if new.employee_id::text = me and coalesce((to_jsonb(new)->>'is_mission')::boolean, false) and not coalesce((o->>'is_mission')::boolean, false)
     and 'missions' = any((sus_of(me)).items) then
    raise exception 'أنت موقوف عن المأموريات';
  end if;
  return new;
end $$;

do $$ begin
  if to_regclass('public.tasks') is not null then
    drop trigger if exists a_0_sus_row on public.tasks;
    create trigger a_0_sus_row before insert or update or delete on public.tasks for each row execute function public.sus_tasks_guard();
  end if;
  if to_regclass('public.employee_disbursements') is not null then
    drop trigger if exists a_0_sus_row on public.employee_disbursements;
    create trigger a_0_sus_row before insert or update or delete on public.employee_disbursements for each row execute function public.sus_money_guard();
  end if;
  if to_regclass('public.custody_deposits') is not null then
    drop trigger if exists a_0_sus_row on public.custody_deposits;
    create trigger a_0_sus_row before insert or update or delete on public.custody_deposits for each row execute function public.sus_money_guard();
  end if;
  if to_regclass('public.hr_attendance_log') is not null then
    drop trigger if exists a_0_sus_row on public.hr_attendance_log;
    create trigger a_0_sus_row before insert or update on public.hr_attendance_log for each row execute function public.sus_mission_guard();
  end if;
end $$;

-- ───── إيقاف الراتب ─────
-- أيام الإيقاف اللي شامل الراتب في شهر (YYYY-MM). يوم رفع الإيقاف مش محسوب، واليوم المتسجّل غياب مش بيتخصم مرتين.
-- من يناير 2027: أيام عمل من غير الجمعة والشهر كله = 26 (قيمة اليوم ÷ 26). قبل كده أيام تقويم والشهر كله = 30.
create or replace function public.sus_pay_days(p_uid text, p_month text) returns int
language plpgsql stable security definer set search_path = public as $$
declare a date := (p_month || '-01')::date; b date := (a + interval '1 month - 1 day')::date; n int; ab int;
begin
  with d as (
    select g::date as day from generate_series(a, b, interval '1 day') g
     where (p_month < '2027-01' or extract(dow from g) <> 5) and exists (select 1 from hr_suspensions s where s.employee_id = p_uid and s.pay_stop and not s.replaced
                    and g::date >= s.date_from and (s.date_to is null or g::date <= s.date_to)
                    and (s.lifted_at is null or g::date < (s.lifted_at at time zone 'Africa/Cairo')::date)))
  select count(*), count(*) filter (where exists (select 1 from hr_attendance_log l where l.employee_id::text = p_uid
           and left(l.work_date::text, 10) = d.day::text and l.status::text = 'absent')) into n, ab from d;
  if p_month >= '2027-01' then n := least(n, 26); elsif n > b - a then n := 30; end if;
  return greatest(0, n - ab);
end $$;
revoke all on function public.sus_pay_days(text, text) from public;

alter table public.hr_payslips add column if not exists sus_days int not null default 0;
alter table public.hr_payslips add column if not exists sus_deduction numeric(12,2) not null default 0;

-- الشاشة بتطلب إعادة الحساب بإنها تبعت sus_days = -1 لمسودات الشهر (بصلاحيات المستخدم العادية على المرتبات).
-- الاسم بيبدأ بـ a عشان يشتغل قبل أي حساب للصافي.
create or replace function public.sus_payslip() returns trigger
language plpgsql security definer set search_path = public as $$
declare d int; v numeric;
begin
  if new.sus_days is distinct from -1 then return new; end if;
  if new.status::text <> 'draft' then new.sus_days := old.sus_days; return new; end if;
  d := sus_pay_days(new.employee_id::text, new.month::text);
  v := round((coalesce(new.base, 0) + coalesce(new.allowances, 0)) / (case when new.month::text >= '2027-01' then 26.0 else 30.0 end) * d, 2);
  new.other_deductions := greatest(0, coalesce(new.other_deductions, 0) - coalesce(old.sus_deduction, 0)) + v;
  new.sus_days := d; new.sus_deduction := v;
  return new;
end $$;
drop trigger if exists a_1_sus_pay on public.hr_payslips;
create trigger a_1_sus_pay before update on public.hr_payslips for each row execute function public.sus_payslip();

-- الدوال الداخلية مش متاحة من برّه
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.sus_of(text) from anon, authenticated;
    revoke all on function public.sus_pay_days(text, text) from anon, authenticated;
    revoke all on public.hr_suspensions from anon, authenticated;
  end if;
end $$;

notify pgrst, 'reload schema';
