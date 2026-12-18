-- حماية البيانات (مراجعة 18 ديسمبر 2026) — شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيمسح ولا بيغيّر أي بيانات، ومش بيقلّل صلاحيات أي حد مسجّل دخول.
--   1) أي طلب من غير تسجيل دخول (حد معاه لينك الموقع بس) مايقدرش يقرا أو يعدّل جداول البرنامج.
--   2) درجة الجودة في المهمة: المدير العام بس اللي يحطها أو يغيّرها.
--   3) دالة client_rename_refs: لما اسم الممول يتغيّر، الاسم الجديد بيتنقل للمهام والفواتير والتوريدات والمطالبات والموقف الضريبي.

-- ───── 1) لازم تسجيل دخول ─────
-- policy من نوع restrictive بتتضاف فوق الصلاحيات الموجودة (AND): اللي مسجّل دخول صلاحياته زي ما هي بالظبط،
-- واللي مش مسجّل دخول بيترفض. الجدول اللي ماكانش عليه RLS خالص بيتقفل على «أي حد مسجّل دخول» (زي ما كان مفتوح للكل).
-- app_users مش في القايمة عشان التسجيل الجديد (طلب الانضمام) بيحصل قبل الدخول.
do $$ declare t text; begin
  foreach t in array array[
    'custody_deposits', 'employee_disbursements', 'office_expenses', 'professional_fees', 'billing_service_types',
    'billing_services', 'invoices', 'cash_receipts', 'claims', 'chart_accounts',
    'tasks', 'procedure_guides', 'daily_work_logs', 'achievement_bonuses',
    'hr_attendance_log', 'hr_payslips', 'hr_pay_rates', 'hr_settings',
    'tax_assignments', 'tax_position_entries'] loop
    continue when to_regclass('public.' || t) is null;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists logged_in on public.%I', t);
      execute format('create policy logged_in on public.%I for all using ((select public.app_uid()) is not null) with check ((select public.app_uid()) is not null)', t);
    end if;
    execute format('drop policy if exists must_login on public.%I', t);
    execute format('create policy must_login on public.%I as restrictive for all using ((select public.app_uid()) is not null) with check ((select public.app_uid()) is not null)', t);
  end loop;
end $$;

-- ───── 2) درجة الجودة للمدير العام بس ─────
-- اللي مش مدير عام لو حاول يغيّرها (حتى من غير البرنامج) بتفضل زي ما هي. من SQL Editor مسموح.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name = 'quality') then
    create or replace function public.tasks_guard_quality() returns trigger
    language plpgsql security definer set search_path = public as $f$
    begin
      if nullif(current_setting('request.headers', true), '') is null or public.app_is_gm() then return new; end if;
      if tg_op = 'INSERT' then new.quality := null;
      elsif new.quality is distinct from old.quality then new.quality := old.quality;
      end if;
      return new;
    end $f$;
    drop trigger if exists tasks_guard_quality on public.tasks;
    create trigger tasks_guard_quality before insert or update on public.tasks
      for each row execute function public.tasks_guard_quality();
  end if;
end $$;

-- ───── 3) تغيير اسم الممول في كل السجلات ─────
-- بيدوّر على كل جدول فيه خانة client أو client_name وبيغيّر الاسم القديم للجديد. يا كله يتغيّر يا مفيش.
-- بيرجّع عدد السجلات اللي اتغيّرت في كل جدول.
create or replace function public.client_rename_refs(p_id text, p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int; res jsonb := '{}'::jsonb;
begin
  if not public.app_is_gm() then raise exception 'تغيير اسم الممول في السجلات للمدير العام بس'; end if;
  p_old := btrim(coalesce(p_old, '')); p_new := btrim(coalesce(p_new, ''));
  if p_old = '' or p_new = '' or p_old = p_new then return res; end if;
  if not exists (select 1 from billing_clients where id = p_id and btrim(name) = p_new) then raise exception 'غيّر اسم الممول الأول'; end if;
  if exists (select 1 from billing_clients where id <> p_id and btrim(name) = p_old) then raise exception 'الاسم القديم متسجّل لممول تاني'; end if;
  for r in select c.table_name, c.column_name from information_schema.columns c
             join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
            where c.table_schema = 'public' and c.column_name in ('client', 'client_name')
              and c.data_type in ('text', 'character varying') and c.table_name not in ('billing_clients', 'notifications') loop
    execute format('update public.%I set %I = $1 where %I = $2', r.table_name, r.column_name, r.column_name) using p_new, p_old;
    get diagnostics n = row_count;
    if n > 0 then res := res || jsonb_build_object(r.table_name, n); end if;
  end loop;
  return res;
end $$;
revoke all on function public.client_rename_refs(text, text, text) from public;
grant execute on function public.client_rename_refs(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- ───── النتيجة: كل جداول البرنامج ولو فيه جدول لسه مفتوح ─────
select c.relname as "الجدول",
       case when not c.relrowsecurity then '⚠️ مفتوح'
            when exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'must_login') then '✓ لازم تسجيل دخول'
            when not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) then '✓ مقفول (بالدوال بس)'
            when exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.permissive = 'PERMISSIVE' and p.qual = 'true') then '⚠️ مفتوح'
            else '✓ محمي' end as "الحالة"
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r'
 order by 2 desc, 1;
