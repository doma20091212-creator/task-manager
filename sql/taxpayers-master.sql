-- قاعدة بيانات الممولين في التاسك، والبورتال ياخد منها (إضافة - تعديل - إيقاف - حذف)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد sso.sql و taxpayer-files.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيمسح أي بيانات. التغيير الوحيد في الموجود: اسم الممول في «ملف الممول» بيبقى هو نفس اسمه في التاسك.

-- ───── 1) إيميل وموبايل دخول الممول على البورتال ─────
alter table public.billing_clients add column if not exists portal_email text not null default '';
alter table public.billing_clients add column if not exists portal_phone text not null default '';

-- ───── 2) اسم واحد للممول ─────
-- الملف المربوط بممول: اسمه دايماً هو اسم الممول. خانات task_name و portal_name اتشالت من البرنامج، وبتتملي بنفس الاسم لوحدها.
create or replace function public.tpf_one_name() returns trigger
language plpgsql security definer set search_path = public as $$
declare n text;
begin
  if coalesce(new.client_id, '') <> '' then
    select btrim(name) into n from billing_clients where id::text = new.client_id;
    if n is not null and n <> new.approved_name then
      if exists (select 1 from taxpayer_files where approved_name = n and id <> new.id) then
        raise exception 'فيه ملف ممول تاني باسم «%»', n; end if;
      new.approved_name := n;
    end if;
  end if;
  new.task_name := new.approved_name;
  new.portal_name := new.approved_name;
  return new;
end $$;
drop trigger if exists tpf_one_name on public.taxpayer_files;
create trigger tpf_one_name before insert or update on public.taxpayer_files
  for each row execute function public.tpf_one_name();

create or replace function public.client_name_to_file() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update taxpayer_files set approved_name = btrim(new.name) where client_id = new.id::text;
  return null;
end $$;
drop trigger if exists client_name_to_file on public.billing_clients;
create trigger client_name_to_file after update of name on public.billing_clients
  for each row when (old.name is distinct from new.name) execute function public.client_name_to_file();

-- الموجود دلوقتي: نفس القاعدة (بيشغّل التريجر اللي فوق على كل الملفات)
update public.taxpayer_files f set task_name = f.approved_name
 where f.task_name is distinct from f.approved_name or f.portal_name is distinct from f.approved_name
    or exists (select 1 from public.billing_clients c where c.id::text = f.client_id and btrim(c.name) <> f.approved_name);

-- ───── 3) الممولين المحذوفين: عشان البورتال يعرف إن الممول اتحذف (مش بس مش موجود) ─────
create table if not exists public.taxpayer_deleted (
  client_id text primary key, name text not null default '', deleted_by text, deleted_at timestamptz not null default now());
alter table public.taxpayer_deleted enable row level security;   -- من غير policy = بالدوال بس
do $$ declare r text; begin
  foreach r in array array['anon','authenticated'] loop
    continue when not exists(select 1 from pg_roles where rolname = r);
    execute format('revoke all on public.taxpayer_deleted from %I', r);
  end loop;
end $$;

create or replace function public.client_deleted_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    insert into taxpayer_deleted(client_id, name, deleted_by)
      values (old.id::text, old.name, (select name from app_users where id = app_uid()))
      on conflict (client_id) do update set name = excluded.name, deleted_by = excluded.deleted_by, deleted_at = now();
  else   -- اترجّع من السلة
    delete from taxpayer_deleted where client_id = new.id::text;
  end if;
  return null;
end $$;
drop trigger if exists client_deleted_mark on public.billing_clients;
create trigger client_deleted_mark after insert or delete on public.billing_clients
  for each row execute function public.client_deleted_mark();

-- ───── 4) حذف ممول: للمدير العام بس، ومرفوض لو عليه أي شغل أو حسابات ─────
-- بيرجّع {"ok": true} أو {"blocked": {"tasks": 3, "invoices": 1}}
create or replace function public.app_taxpayer_delete(p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nm text; t text; w text; n bigint; b jsonb := '{}'::jsonb;
begin
  if not coalesce(app_is_gm(), false) then raise exception 'حذف الممول للمدير العام فقط'; end if;
  select name into nm from billing_clients where id::text = p_id for update;
  if nm is null then raise exception 'الممول غير موجود'; end if;
  foreach t in array array['tasks', 'invoices', 'cash_receipts', 'claims', 'professional_fees', 'tax_position_entries', 'service_offers', 'daily_work_logs'] loop
    select string_agg(case when column_name = 'client_id' then 'client_id::text = $1' else format('btrim(%I::text) = btrim($2)', column_name) end, ' or ')
      into w from information_schema.columns
     where table_schema = 'public' and table_name = t and column_name in ('client', 'client_name', 'client_id');
    continue when w is null;
    execute format('select count(*) from public.%I where %s', t, w) into n using p_id, nm;
    if n > 0 then b := b || jsonb_build_object(t, n); end if;
  end loop;
  if b <> '{}'::jsonb then return jsonb_build_object('blocked', b); end if;
  delete from taxpayer_files where client_id = p_id;
  delete from billing_clients where id::text = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- ───── 5) قايمة الممولين للبورتال (بمفتاح الربط بتاع sso.sql بس). مفيهاش باسوردات ─────
create or replace function public.app_taxpayers_for_portal(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_sso_link where key_hash = app_sso_hash(p_key)) then
    return jsonb_build_object('error', 'not_linked'); end if;
  return jsonb_build_object(
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id::text, 'name', btrim(c.name), 'name_en', btrim(coalesce(to_jsonb(c)->>'name_en', '')), 'active', c.active,
        'whatsapp', btrim(coalesce(to_jsonb(c)->>'report_whatsapp', '')), 'email', lower(btrim(c.portal_email)), 'phone', btrim(c.portal_phone),
        'status', btrim(coalesce(f.file_status, '')), 'accountant', btrim(coalesce(f.accountant, '')),
        'accountant_gm', exists (select 1 from app_users u where u.is_gm and btrim(u.name) = btrim(f.accountant)),
        'accountant_email', coalesce((select case when count(*) = 1 then min(lower(btrim(u.email))) end from app_users u
          where btrim(u.name) = btrim(f.accountant) and btrim(coalesce(f.accountant, '')) <> ''), '')) order by c.name)
        from billing_clients c
        left join lateral (select * from taxpayer_files x where x.client_id = c.id::text order by x.serial limit 1) f on true), '[]'::jsonb),
    'deleted', coalesce((select jsonb_agg(client_id) from taxpayer_deleted), '[]'::jsonb));
end $$;

-- أول ربط: البورتال بيرجّع إيميل وموبايل الدخول اللي عنده، وبيتكتبوا في الخانات الفاضية بس
create or replace function public.app_taxpayers_portal_fill(p_key text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not exists (select 1 from app_sso_link where key_hash = app_sso_hash(p_key)) then
    return jsonb_build_object('error', 'not_linked'); end if;
  update billing_clients c set
      portal_email = case when c.portal_email = '' then left(coalesce(r.email, ''), 254) else c.portal_email end,
      portal_phone = case when c.portal_phone = '' then left(coalesce(r.phone, ''), 20) else c.portal_phone end
    from jsonb_to_recordset(p_rows) as r(id text, email text, phone text)
   where c.id::text = r.id and ((c.portal_email = '' and coalesce(r.email, '') <> '') or (c.portal_phone = '' and coalesce(r.phone, '') <> ''));
  get diagnostics n = row_count;
  return jsonb_build_object('filled', n);
end $$;

revoke all on function public.app_taxpayer_delete(text) from public;
grant execute on function public.app_taxpayer_delete(text) to anon, authenticated;
grant execute on function public.app_taxpayers_for_portal(text), public.app_taxpayers_portal_fill(text, jsonb) to public;
notify pgrst, 'reload schema';

-- للتأكد: عدد الممولين، ولازم آخر رقم يطلع صفر
select (select count(*) from public.billing_clients) as "الممولين",
       (select count(*) from public.taxpayer_files) as "ملفات الممولين",
       (select count(*) from public.taxpayer_files f join public.billing_clients c on c.id::text = f.client_id where btrim(c.name) <> f.approved_name) as "أسماء مختلفة";
