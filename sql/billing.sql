-- الفواتير: جدول أتعاب الممولين + الفواتير + التوليد التلقائي
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة.

create table if not exists public.billing_service_types (
  code text primary key, label text not null, sort int not null
);
-- تصنيف فرعي اختياري لبنود الفواتير (مثال: الفحوصات ثم نوع الفحص).
-- الإضافة توافقية مع قاعدة البيانات الموجودة ولا تغيّر الخدمات السابقة.
alter table public.billing_service_types add column if not exists group_code text default 'regular';
insert into public.billing_service_types(code,label,sort) values
  ('income_return','إقرار الدخل السنوي',1),
  ('vat_return','إقرار القيمة المضافة',2),
  ('payroll_return','إقرار المرتبات',3),
  ('e_invoice','الفاتورة الإلكترونية',4),
  ('system_follow','متابعة المنظومة',5),
  ('archiving','أرشفة الملفات',6)
on conflict (code) do update set label = excluded.label, sort = excluded.sort;

insert into public.billing_service_types(code,label,sort,group_code) values
  ('exam_vat','فحص القيمة المضافة',20,'examinations'),
  ('exam_income','فحص ضريبة الدخل',21,'examinations'),
  ('exam_payroll','فحص المرتبات',22,'examinations'),
  ('exam_revenue','فحص الدخل',23,'examinations'),
  ('exam_evasion','مكافحة التهرب الضريبي',24,'examinations'),
  ('tax_consulting','استشارات ضريبية',30,'tax_consulting'),
  ('final_accounts_review','مراجعة الحسابات الختامية',40,'final_accounts'),
  ('other_revenue','إيرادات أخرى',50,'other_revenue')
on conflict (code) do update set label = excluded.label, sort = excluded.sort, group_code = excluded.group_code;

create table if not exists public.billing_clients (
  id text primary key,
  name text not null unique,
  central_account text default '',
  legal_entity text default '',          -- الفردي | الشركات
  active boolean not null default true,
  notes text default '',
  created_at timestamptz not null default now()
);

create table if not exists public.billing_services (
  id text primary key,
  client_id text not null references public.billing_clients(id) on delete cascade,
  service_code text not null references public.billing_service_types(code),
  frequency text not null check (frequency in ('monthly','quarterly','annual','none')),
  amount numeric(12,2) not null default 0 check (amount >= 0),
  billing_month int check (billing_month between 1 and 12),  -- للخدمات السنوية: شهر الاستحقاق
  unique (client_id, service_code)
);

create sequence if not exists public.invoice_seq;
create table if not exists public.invoices (
  id text primary key,
  invoice_no text not null unique
    default ('INV-' || to_char(current_date,'YYYY') || '-' || lpad(nextval('public.invoice_seq')::text,5,'0')),
  client_id text,
  client_name text not null,
  issue_date date not null default current_date,
  period_key text,                 -- مثال 2026-12 (للتوليد التلقائي)
  period_label text default '',
  items jsonb not null default '[]'::jsonb,   -- [{code, description, amount}]
  total numeric(12,2) not null default 0,
  status text not null default 'issued' check (status in ('draft','issued','paid','cancelled')),
  auto boolean not null default false,
  notes text default '',
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists invoices_client_idx on public.invoices(client_id);
create index if not exists invoices_date_idx on public.invoices(issue_date);
-- يمنع تكرار الفاتورة التلقائية لنفس العميل في نفس الشهر
create unique index if not exists invoices_auto_unique on public.invoices(client_id, period_key) where auto;

alter table public.invoices drop constraint if exists invoices_status_check;
alter table public.invoices add constraint invoices_status_check check (status in ('draft','issued','paid','cancelled'));

-- تأكيد المسودات وإصدارها برقم فاتورة حقيقي (RLS: المدير العام فقط)
create or replace function public.confirm_invoices(p_ids text[]) returns integer language plpgsql as $$
declare n int;
begin
  update public.invoices set status='issued', issue_date=current_date,
    invoice_no='INV-' || to_char(current_date,'YYYY') || '-' || lpad(nextval('public.invoice_seq')::text,5,'0')
   where id = any(p_ids) and status='draft';
  get diagnostics n = row_count; return n;
end $$;

-- ما يستحق على العميل في شهر معيّن:
--   شهري → كل شهر | ربع سنوي → أشهر 3 و6 و9 و12 | سنوي → شهر الاستحقاق (الافتراضي 4)
create or replace function public.billing_preview(p_client text, p_month date)
returns jsonb language sql stable as $$
  with m as (select date_trunc('month', p_month)::date as d)
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', s.service_code,
      'description', t.label || ' — ' || case s.frequency
          when 'monthly'   then (array['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'])[extract(month from m.d)::int] || ' ' || extract(year from m.d)::int
          when 'quarterly' then 'الربع ' || (array['الأول','الثاني','الثالث','الرابع'])[extract(month from m.d)::int / 3] || ' ' || extract(year from m.d)::int
          else 'عن سنة ' || (extract(year from m.d)::int - 1) end,
      'amount', s.amount) order by t.sort), '[]'::jsonb)
  from m, public.billing_services s
  join public.billing_service_types t on t.code = s.service_code
  where s.client_id = p_client and s.frequency <> 'none' and s.amount > 0 and (
        s.frequency = 'monthly'
     or (s.frequency = 'quarterly' and extract(month from m.d)::int in (3,6,9,12))
     or (s.frequency = 'annual'    and extract(month from m.d)::int = coalesce(s.billing_month, 4)));
$$;

-- يولّد فواتير شهر p_month لكل العملاء النشطين (آمن للتكرار: مش بيعمل فاتورة مرتين لنفس الشهر)
create or replace function public.generate_invoices(p_month date default current_date)
returns integer language plpgsql as $$
declare
  d date := date_trunc('month', p_month)::date;
  r record; it jsonb; n int := 0; k int;
  label text := (array['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'])[extract(month from d)::int] || ' ' || extract(year from d)::int;
begin
  for r in select id, name from public.billing_clients where active loop
    it := public.billing_preview(r.id, d);
    continue when jsonb_array_length(it) = 0;
    insert into public.invoices(id, invoice_no, client_id, client_name, issue_date, period_key, period_label, items, total, status, auto, created_by)
    values ('INV-' || replace(gen_random_uuid()::text,'-',''), 'مسودة-' || substr(replace(gen_random_uuid()::text,'-',''),1,8), r.id, r.name, d, to_char(d,'YYYY-MM'), label, it,
            (select sum((x->>'amount')::numeric) from jsonb_array_elements(it) x), 'draft', true, 'تلقائي')
    on conflict (client_id, period_key) where auto do nothing;
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return n;
end $$;

-- نفس طريقة الوصول المستخدمة في باقي جداول التطبيق (المفتاح العام)
alter table public.billing_service_types enable row level security;
alter table public.billing_clients enable row level security;
alter table public.billing_services enable row level security;
alter table public.invoices enable row level security;
drop policy if exists billing_service_types_all on public.billing_service_types;
create policy billing_service_types_all on public.billing_service_types for all using (true) with check (true);
-- سياسات الوصول لجداول العملاء والفواتير في sql/security.sql
