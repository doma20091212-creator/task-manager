-- ═══════════════════ الحضور إلزامي لاستخدام البرنامج ═══════════════════
-- أي موظف غير المدير العام لازم يسجّل حضوره النهارده (مكتب أو مأمورية) قبل ما يفتح أي صفحة أو يحفظ أي حاجة.
-- بعد الانصراف البرنامج بيفضل مفتوح لحد آخر اليوم. تسجيل الحضور نفسه وتغيير بيانات الدخول مش متأثرين.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. بيشتغل فوراً، وآمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.
-- الإيقاف والتشغيل: الموارد البشرية ← الحضور ← ⚙ المواعيد (للمدير العام).

insert into public.hr_settings(key, value)
select 'att_required', '{"on":true}'::jsonb where not exists (select 1 from public.hr_settings where key = 'att_required');

-- req: القاعدة شغالة على المستخدم ده؟  ok: مسجّل حضور النهارده؟  status: حالة اليوم لو المدير سجّلها (إجازة مثلاً)
create or replace function public.att_gate() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid(); st text;
begin
  if me is null or app_is_gm() or not coalesce((select (value->>'on')::boolean from hr_settings where key = 'att_required' limit 1), false) then
    return '{"req":false,"ok":true}';
  end if;
  select l.status::text into st from hr_attendance_log l
   where l.employee_id::text = me and left(l.work_date::text, 10) = to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD') limit 1;
  return jsonb_build_object('req', true, 'ok', coalesce(st = 'present', false), 'status', st);
end $$;
revoke all on function public.att_gate() from public;
grant execute on function public.att_gate() to anon, authenticated;

create or replace function public.att_required_set(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app_is_gm() then raise exception 'للمدير العام بس'; end if;
  update hr_settings set value = value || jsonb_build_object('on', coalesce(p_on, false)) where key = 'att_required';
end $$;
revoke all on function public.att_required_set(boolean) from public;
grant execute on function public.att_required_set(boolean) to anon, authenticated;

-- ───── القفل على الحفظ من السيرفر ─────
-- من SQL Editor، أو طلب من غير مستخدم، بيعدّي زي الأول (صلاحيات الجداول نفسها زي ما هي).
create or replace function public.att_need() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(current_setting('request.headers', true), '') is not null and not (att_gate()->>'ok')::boolean then
    raise exception 'سجّل حضورك الأول من صفحة «حضوري وانصرافي» عشان تقدر تستخدم البرنامج';
  end if;
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array[
    'tasks', 'daily_work_logs', 'procedure_guides', 'sap_check_items', 'claims', 'service_offers',
    'billing_clients', 'billing_services', 'billing_service_types', 'chart_accounts', 'invoices', 'cash_receipts', 'professional_fees',
    'custody_deposits', 'employee_disbursements', 'office_expenses', 'achievement_bonuses', 'hr_payslips', 'hr_pay_rates',
    'tax_assignments', 'tax_position_entries', 'taxpayer_files', 'taxpayer_lists', 'taxpayer_secrets'] loop
    continue when to_regclass('public.' || t) is null;
    execute format('drop trigger if exists a_att_need on public.%I', t);
    execute format('create trigger a_att_need before insert or update or delete on public.%I for each statement execute function public.att_need()', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
