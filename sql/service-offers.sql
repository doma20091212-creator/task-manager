-- عروض الخدمات: عرض خدمة جديدة يقدمها المكتب للممول (المدير العام فقط)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد billing.sql و security.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيعدّل أي جدول موجود: جدول جديد بس.

create sequence if not exists public.service_offer_seq;
create table if not exists public.service_offers (
  id text primary key,
  offer_no text not null unique
    default ('SRV-' || to_char(current_date,'YYYY') || '-' || lpad(nextval('public.service_offer_seq')::text,4,'0')),
  client_id text,                                -- فاضي لو ممول جديد لسه مش متسجل
  client_name text not null,
  offer_date date not null default current_date,
  valid_until date,                              -- صلاحية العرض
  start_date date,                               -- تاريخ البدء المقترح
  intro text default '',                         -- المقدمة
  items jsonb not null default '[]'::jsonb,      -- [{code, title, scope, frequency, amount}]
  show_fees boolean not null default true,       -- إظهار الأتعاب المقترحة في العرض
  notes text default '',                         -- الشروط والملاحظات
  status text not null default 'draft' check (status in ('draft','sent','accepted','rejected')),
  status_at timestamptz,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists service_offers_client_idx on public.service_offers(client_name);

-- المدير العام فقط (نفس سياسة الفواتير والمطالبات)
alter table public.service_offers enable row level security;
drop policy if exists gm_only on public.service_offers;
create policy gm_only on public.service_offers for all using (public.app_is_gm()) with check (public.app_is_gm());

notify pgrst, 'reload schema';
