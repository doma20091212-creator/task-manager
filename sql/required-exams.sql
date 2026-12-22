-- تقرير الفحوصات الضريبية المطلوبة: مرحلة التجهيز لكل ممول وكل ضريبة + آخر سنة اتفحصت (لو الفحص القديم مش متسجل كمهمة)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد tax-position.sql و taxpayer-files.sql. آمن لو اتشغّل أكتر من مرة.
-- جدول جديد بس، ومش بيغيّر أي بيانات موجودة. بداية النشاط والتسجيل بيتقروا من بيانات الممولين (billing_clients).

create table if not exists public.exam_prep (
  id text primary key,                       -- كود الممول | الضريبة
  client_id text not null,
  client_name text not null,
  tax text not null,                         -- income | vat | payroll | stamp | مفتاح نوع مضاف
  stage text not null default 'none' check (stage in ('none', 'docs', 'ready')),   -- لم يبدأ التجهيز | تجهيز مستندات | المستندات جاهزة
  stage_to int,                              -- آخر سنة كانت مطلوبة وقت التعليم: لو دخلت سنة جديدة «جاهزة» بترجع «تجهيز»
  last_exam text not null default '' check (last_exam ~ '^(|none|na|(19|20)[0-9]{2})$'),   -- سنة | none = لم يُفحص | na = لا ينطبق
  note text not null default '',
  updated_by text,
  updated_at timestamptz not null default now()
);

-- المدير العام كل الممولين. غيره: الممولين اللي ليه معاهم مهمة أو هو المحاسب المسؤول عنهم
create or replace function public.exam_prep_mine(p_client_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_is_gm()
    or exists (select 1 from billing_clients b where b.id::text = p_client_id and public.tax_pos_mine(b.name))
    or exists (select 1 from taxpayer_files f where f.client_id::text = p_client_id and public.tpf_mine(f.accountant)) $$;

alter table public.exam_prep enable row level security;
drop policy if exists exp_read on public.exam_prep;
drop policy if exists exp_ins on public.exam_prep;
drop policy if exists exp_upd on public.exam_prep;
drop policy if exists exp_del on public.exam_prep;
create policy exp_read on public.exam_prep for select using (public.exam_prep_mine(client_id));
create policy exp_ins on public.exam_prep for insert with check (public.exam_prep_mine(client_id));
create policy exp_upd on public.exam_prep for update using (public.exam_prep_mine(client_id)) with check (public.exam_prep_mine(client_id));
create policy exp_del on public.exam_prep for delete using (public.app_is_gm());

-- «آخر سنة اتفحصت» المدير العام بس اللي يكتبها، لأنها بتحدد السنوات المطلوبة
create or replace function public.exam_prep_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.app_is_gm() and new.last_exam is distinct from (case when tg_op = 'UPDATE' then old.last_exam else '' end) then
    raise exception 'المدير العام بس اللي يعدّل آخر سنة اتفحصت';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists exam_prep_guard on public.exam_prep;
create trigger exam_prep_guard before insert or update on public.exam_prep for each row execute function public.exam_prep_guard();

grant select, insert, update, delete on public.exam_prep to anon, authenticated;
grant execute on function public.exam_prep_mine(text) to anon, authenticated;
notify pgrst, 'reload schema';
