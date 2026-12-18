-- الموقف الضريبي للممول + التسوية الضريبية + مذكرة مقابل التأخير
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql و exam.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيغيّر أي بيانات موجودة: خانات جديدة في بيانات الممول + جدول واحد للتسديدات والتقادم والتعديلات + دالتين للإعدادات.

-- بيانات الممول اللي الموقف بيبدأ منها
alter table public.billing_clients add column if not exists activity_start date;               -- بداية النشاط: الدخل والمرتبات والدمغة
alter table public.billing_clients add column if not exists vat_reg_date date;                 -- التسجيل في القيمة المضافة
alter table public.billing_clients add column if not exists tax_period text default 'calendar'; -- calendar = يناير لديسمبر | fiscal = متداخلة
alter table public.billing_clients add column if not exists period_start text default '';       -- 'DD/MM' للفترة المتداخلة
alter table public.billing_clients add column if not exists period_end text default '';         -- 'DD/MM' للفترة المتداخلة

-- كل حركة على الموقف: سداد / سقوط بالتقادم / تعديل يدوي لمقابل التأخير / آخر إقرار مقدم (للبيانات القديمة)
create table if not exists public.tax_position_entries (
  id text primary key,
  client_id text,
  client_name text not null,
  tax text not null,                         -- income | vat | payroll | stamp | مفتاح نوع مضاف من الإعدادات
  period int not null,                       -- سنة نهاية الفترة (2018 = 2018/2017 للفترة المتداخلة)
  kind text not null check (kind in ('payment','prescribed','late_override','return','other')),   -- other = فروق أخرى
  item text default '',                      -- البند: principal | late | art87 | div | divlate | extra ...
  amount numeric(14,2) default 0,
  doc_type text default '',                  -- خصم وإضافة / جمارك / دفعات مقدمة / تصديق ...
  doc_no text default '',
  entry_date date,
  note text default '',
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists tpe_client_idx on public.tax_position_entries(client_name, tax, period);

-- المدير العام كل الممولين. المحاسب والمراجع: الممولين اللي ليهم معاهم مهمة.
-- التعديل اليدوي لمقابل التأخير للمدير العام بس.
create or replace function public.tax_pos_mine(p_client text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_is_gm() or exists (
    select 1 from tasks t join app_users u on u.id = public.app_uid()
     where t.client = p_client and (t.assignee = u.name or t.reviewer = u.name));
$$;
alter table public.tax_position_entries enable row level security;
drop policy if exists tpe_read on public.tax_position_entries;
drop policy if exists tpe_write on public.tax_position_entries;
drop policy if exists tpe_edit on public.tax_position_entries;
drop policy if exists tpe_del on public.tax_position_entries;
create policy tpe_read on public.tax_position_entries for select using (public.tax_pos_mine(client_name));
create policy tpe_write on public.tax_position_entries for insert
  with check (public.tax_pos_mine(client_name) and (kind <> 'late_override' or public.app_is_gm()));
create policy tpe_edit on public.tax_position_entries for update
  using (public.tax_pos_mine(client_name) and (kind <> 'late_override' or public.app_is_gm()))
  with check (public.tax_pos_mine(client_name) and (kind <> 'late_override' or public.app_is_gm()));
create policy tpe_del on public.tax_position_entries for delete
  using (public.tax_pos_mine(client_name) and (kind <> 'late_override' or public.app_is_gm()));

-- البيانات الأساسية للممولين (التواريخ والفترة) لكل حد داخل على البرنامج — من غير الأتعاب
create or replace function public.tax_pos_clients() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.app_uid() is null then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'legal_entity', legal_entity, 'activity_start', activity_start, 'vat_reg_date', vat_reg_date,
    'tax_period', coalesce(tax_period, 'calendar'), 'period_start', coalesce(period_start, ''), 'period_end', coalesce(period_end, ''))
    order by name), '[]'::jsonb) end
  from billing_clients;
$$;

-- الإعدادات: نسب البنك المركزي لكل سنة، قفل التعديل اليدوي، أنواع ضرايب إضافية
create or replace function public.tax_pos_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.app_uid() is null then null else (select value from hr_settings where key = 'tax_position') end;
$$;
create or replace function public.tax_pos_save_settings(p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.app_is_gm() then raise exception 'المدير العام بس اللي يعدّل إعدادات الموقف الضريبي'; end if;
  update hr_settings set value = p_value where key = 'tax_position';
  if not found then insert into hr_settings(key, value) values ('tax_position', p_value); end if;
end $$;

grant execute on function public.tax_pos_mine(text) to anon, authenticated;
grant execute on function public.tax_pos_clients() to anon, authenticated;
grant execute on function public.tax_pos_settings() to anon, authenticated;
grant execute on function public.tax_pos_save_settings(jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
