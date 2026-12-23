-- بيانات الفحص الضريبي في صفحة كل ممول: التسجيل في القيمة المضافة والمرتبات وتاريخه، وآخر سنة فحص لكل ضريبة
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد required-exams.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات موجودة.
do $$ begin
  if to_regclass('public.exam_prep') is null then raise exception 'شغّل ملف required-exams.sql الأول، وبعده الملف ده'; end if;
end $$;

alter table public.billing_clients add column if not exists payroll_reg_date date;   -- التسجيل في ضريبة المرتبات. «غير مسجل» = exam_prep.last_exam = na

-- «آخر سنة اتفحصت» يكتبها المدير العام، أو المحاسب المسؤول للممولين بتوعه، لأنها بتحدد السنوات المطلوبة.
-- «المستندات جاهزة» باعتماد المدير العام، أو مراجع الممول بشرط ما يكونش هو اللي رفع الملف. ولو القائمة اتعدلت بعد الاعتماد بترجع «تجهيز».
create or replace function public.exam_prep_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text; was text := ''; ok boolean;
begin
  if tg_op = 'UPDATE' then was := old.stage; end if;
  if not exists (select 1 from taxpayer_files f where f.client_id::text = new.client_id and public.tpf_mine(f.accountant))
     and not public.app_is_gm() and new.last_exam is distinct from (case when tg_op = 'UPDATE' then old.last_exam else '' end) then
    raise exception 'المدير العام أو المحاسب المسؤول عن الممول بس اللي يعدّل آخر سنة اتفحصت';
  end if;
  select u.name into me from app_users u where u.id::text = public.app_uid()::text;
  if tg_op = 'UPDATE' and was = 'ready' and new.stage = 'ready' and new.docs is distinct from old.docs then new.stage := 'docs'; end if;
  if new.stage = 'review' then
    if was <> 'review' then new.sent_by := me; else new.sent_by := old.sent_by; end if;
    new.ok_by := null; new.ok_at := null;
  elsif new.stage = 'ready' then
    if was = 'ready' then
      new.sent_by := old.sent_by; new.ok_by := old.ok_by; new.ok_at := old.ok_at;
    else
      if was <> 'review' then raise exception 'ارفع الملف للمراجع الأول'; end if;
      ok := public.app_is_gm() or (me is distinct from old.sent_by
        and exists (select 1 from tasks t where t.client = new.client_name and t.reviewer = me));
      if not ok then raise exception 'اعتماد الملف للمراجع أو المدير العام بس'; end if;
      new.sent_by := old.sent_by; new.ok_by := me; new.ok_at := now();
    end if;
  else
    new.sent_by := null; new.ok_by := null; new.ok_at := null;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists exam_prep_guard on public.exam_prep;
create trigger exam_prep_guard before insert or update on public.exam_prep for each row execute function public.exam_prep_guard();

-- بيانات الممولين للموقف والفحوصات: + تاريخ المرتبات + الضرايب اللي الممول مش مسجل فيها
create or replace function public.tax_pos_clients() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.app_uid() is null then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id, 'name', b.name, 'legal_entity', b.legal_entity, 'activity_start', b.activity_start, 'vat_reg_date', b.vat_reg_date, 'payroll_reg_date', b.payroll_reg_date,
    'tax_period', coalesce(b.tax_period, 'calendar'), 'period_start', coalesce(b.period_start, ''), 'period_end', coalesce(b.period_end, ''),
    'central_account', coalesce(b.central_account, ''),
    'not_reg', (select coalesce(jsonb_agg(p.tax), '[]'::jsonb) from exam_prep p where p.client_id = b.id::text and p.last_exam = 'na'))
      || case when to_jsonb(b) ? 'name_en' then jsonb_build_object('name_en', coalesce(to_jsonb(b)->>'name_en', '')) else '{}'::jsonb end
    order by b.name), '[]'::jsonb) end
  from billing_clients b;
$$;

-- الحفظ: المدير العام لأي ممول، والمحاسب المسؤول للممولين بتوعه بس. الخانة اللي مش مبعوتة مش بتتغير
create or replace function public.exam_data_save(p_client_id text, p_row jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c billing_clients%rowtype; me text; k text; v text; d date;
begin
  if not (coalesce(public.app_is_gm(), false) or exists (select 1 from taxpayer_files f where f.client_id::text = p_client_id and public.tpf_mine(f.accountant))) then
    raise exception 'بيانات الفحص للمدير العام أو المحاسب المسؤول عن الممول بس';
  end if;
  select * into c from billing_clients where id::text = p_client_id for update;
  if not found then raise exception 'الممول مش موجود'; end if;
  foreach k in array array['activity_start', 'vat_reg_date', 'payroll_reg_date'] loop
    d := nullif(p_row->>k, '')::date;
    if d > (now() at time zone 'Africa/Cairo')::date or d < '1950-01-01' then raise exception 'تاريخ مش منطقي: %', d; end if;
  end loop;
  if p_row ? 'tax_period' and coalesce(p_row->>'tax_period', '') not in ('calendar', 'fiscal') then raise exception 'الفترة الضريبية مش مفهومة'; end if;
  if p_row->>'tax_period' = 'fiscal' and not (coalesce(p_row->>'period_start', '') ~ '^[0-9]{1,2}/[0-9]{1,2}$' and coalesce(p_row->>'period_end', '') ~ '^[0-9]{1,2}/[0-9]{1,2}$') then
    raise exception 'اكتب الفترة المتداخلة بالشكل يوم/شهر'; end if;
  if p_row - 'last' <> '{}'::jsonb then
    update billing_clients set
      activity_start = case when p_row ? 'activity_start' then nullif(p_row->>'activity_start', '')::date else activity_start end,
      vat_reg_date = case when p_row ? 'vat_reg_date' then nullif(p_row->>'vat_reg_date', '')::date else vat_reg_date end,
      payroll_reg_date = case when p_row ? 'payroll_reg_date' then nullif(p_row->>'payroll_reg_date', '')::date else payroll_reg_date end,
      tax_period = coalesce(p_row->>'tax_period', tax_period),
      period_start = coalesce(p_row->>'period_start', period_start),
      period_end = coalesce(p_row->>'period_end', period_end)
    where id::text = p_client_id;
  end if;
  select u.name into me from app_users u where u.id::text = public.app_uid()::text;
  for k, v in select key, value from jsonb_each_text(coalesce(p_row->'last', '{}'::jsonb)) loop
    if k not in ('income', 'vat', 'payroll', 'stamp') then raise exception 'نوع ضريبة مش معروف: %', k; end if;
    insert into exam_prep(id, client_id, client_name, tax, last_exam, updated_by) values (p_client_id || '|' || k, p_client_id, c.name, k, coalesce(v, ''), me)
      on conflict (id) do update set last_exam = excluded.last_exam, updated_by = excluded.updated_by;
  end loop;
end $$;
revoke all on function public.exam_data_save(text, jsonb) from public;
grant execute on function public.exam_data_save(text, jsonb) to anon, authenticated;
grant execute on function public.tax_pos_clients() to anon, authenticated;
notify pgrst, 'reload schema';
