-- صلاحيات المدير العام + إخفاء بيانات الإيرادات على مستوى قاعدة البيانات
-- شغّل sql/billing.sql (المحدّث) الأول، وبعده الملف ده، في Supabase → SQL Editor.
-- آمن لو اتشغّل أكتر من مرة.
create extension if not exists pgcrypto;

-- ───── الأدوار: admin = مدير | worker = موظف | is_gm = المدير العام ─────
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid='public.app_users'::regclass and contype='c'
           and pg_get_constraintdef(oid) ilike '%role%' loop
    execute format('alter table public.app_users drop constraint %I', c.conname);
  end loop;
end $$;
-- الواجهة (index.html) بتعتمد على role = admin/worker + عمود is_gm + عمود perms
alter table public.app_users add column if not exists is_gm boolean not null default false;
alter table public.app_users add column if not exists perms jsonb not null default '{}'::jsonb;
-- إصلاح: النسخة القديمة كانت بتغيّر دور المدير العام لـ gm والواجهة مش فاهماه
alter table public.app_users disable trigger user;
update public.app_users set role='admin', is_gm=true where role='gm';
update public.app_users set is_gm=true
 where not exists (select 1 from public.app_users where is_gm)
   and id = (select id from public.app_users where role='admin' and status='approved' order by created_at, id limit 1);
alter table public.app_users enable trigger user;

-- ───── كلمات السر: تتنقل لجدول مقفول ومشفّرة ─────
create table if not exists public.app_secrets (user_id text primary key, pass_hash text not null);
create table if not exists public.app_sessions (token_hash text primary key, user_id text not null, expires_at timestamptz not null);
create table if not exists public.user_permissions (user_id text primary key, pages jsonb not null default '[]'::jsonb);
alter table public.app_secrets enable row level security;   -- من غير أي policy = محدش يقرأه
alter table public.app_sessions enable row level security;
alter table public.user_permissions enable row level security;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated'] loop
    continue when not exists(select 1 from pg_roles where rolname=r);
    execute format('grant select, insert, update, delete on public.user_permissions to %I', r);
    execute format('revoke all on public.app_secrets, public.app_sessions from %I', r);
  end loop;
end $$;

-- ───── مين اللي داخل ─────
create or replace function public.app_token() returns text language sql stable as $$
  select nullif(current_setting('request.headers', true), '')::json->>'x-app-session' $$;
create or replace function public.app_uid() returns text language sql stable security definer set search_path = public, extensions as $$
  select s.user_id from app_sessions s join app_users u on u.id = s.user_id
   where s.token_hash = encode(sha256(convert_to(app_token(),'UTF8')),'hex') and s.expires_at > now() and u.status = 'approved' $$;
create or replace function public.app_is_gm() returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from app_users where id = app_uid() and is_gm) $$;
create or replace function public.app_can(p_page text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select case when u.is_gm then true
                     when p.user_id is not null then p.pages ? p_page
                     else u.role='admin' end
                   from app_users u left join user_permissions p on p.user_id=u.id where u.id = app_uid()), false) $$;

create or replace function public.app_user_json(p_id text) returns jsonb language sql stable security definer set search_path = public as $$
  select (to_jsonb(u) - 'password') || jsonb_build_object('pages', (select pages from user_permissions where user_id=u.id))
    from app_users u where u.id = p_id $$;
revoke execute on function public.app_user_json(text) from public;
do $$ begin revoke execute on function public.app_user_json(text) from anon, authenticated; exception when undefined_object then null; end $$;

create or replace function public.app_login(p_login text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u record; t text;
begin
  for u in select a.id, a.status, s.pass_hash from app_users a join app_secrets s on s.user_id=a.id
            where lower(a.email)=lower(p_login) or lower(a.name)=lower(p_login) loop
    if crypt(p_password, u.pass_hash) = u.pass_hash then
      if u.status <> 'approved' then return jsonb_build_object('user', jsonb_build_object('status', u.status)); end if;
      t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      delete from app_sessions where expires_at < now();
      insert into app_sessions values (encode(sha256(convert_to(t,'UTF8')),'hex'), u.id, now() + interval '30 days');
      return jsonb_build_object('token', t, 'user', app_user_json(u.id));
    end if;
  end loop;
  return null;
end $$;
create or replace function public.app_me() returns jsonb language sql stable security definer set search_path = public as $$
  select app_user_json(app_uid()) $$;
create or replace function public.app_logout() returns void language sql security definer set search_path = public as $$
  delete from app_sessions where token_hash = encode(sha256(convert_to(app_token(),'UTF8')),'hex') $$;
create or replace function public.app_change_password(p_old text, p_new text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(p_new) < 6 then return false; end if;
  update app_secrets set pass_hash = crypt(p_new, gen_salt('bf'))
   where user_id = app_uid() and crypt(p_old, pass_hash) = pass_hash;
  return found;
end $$;

-- AFTER (مش BEFORE) عشان insert ... on conflict do nothing مايقدرش يغيّر كلمة سر حد
create or replace function public.app_store_password() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if coalesce(new.password,'') <> '' then
    insert into app_secrets values (new.id, crypt(new.password, gen_salt('bf')))
      on conflict (user_id) do update set pass_hash = excluded.pass_hash;
    update app_users set password = '' where id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists app_store_password on public.app_users;
create trigger app_store_password after insert or update of password on public.app_users
  for each row execute function public.app_store_password();

create or replace function public.app_guard_users() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text := app_uid(); gm boolean := app_is_gm();
begin
  -- من SQL Editor (مفيش طلب API) مسموح بكل حاجة
  if nullif(current_setting('request.headers', true), '') is null then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if exists(select 1 from app_users where lower(email)=lower(new.email)) then raise exception 'هذا البريد مسجل بالفعل'; end if;
    if not gm and (new.is_gm or new.perms <> '{}'::jsonb) then raise exception 'غير مسموح'; end if;
    return new;
  end if;
  if gm then return coalesce(new, old); end if;
  if old.is_gm and old.id is distinct from me then raise exception 'غير مسموح'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.id is distinct from old.id or new.role is distinct from old.role
     or new.is_gm is distinct from old.is_gm or new.perms is distinct from old.perms then raise exception 'تغيير الدور للمدير العام فقط'; end if;
  if old.id = me and new.status is distinct from old.status then raise exception 'غير مسموح'; end if;
  if coalesce(new.password,'') <> '' and new.password is distinct from old.password and old.id is distinct from me then
    raise exception 'غير مسموح'; end if;
  return new;
end $$;
drop trigger if exists app_guard_users on public.app_users;
create trigger app_guard_users before insert or update or delete on public.app_users
  for each row execute function public.app_guard_users();

insert into public.app_secrets
  select id, crypt(password, gen_salt('bf')) from public.app_users where coalesce(password,'') <> ''
  on conflict (user_id) do update set pass_hash = excluded.pass_hash;
update public.app_users set password = '' where coalesce(password,'') <> '';

-- ───── RLS: نمسح أي policy قديمة (كانت مفتوحة للكل) ونحط الجديدة ─────
do $$ declare t text; p record; begin
  foreach t in array array['app_users','app_secrets','app_sessions','user_permissions','billing_clients','billing_services',
                           'invoices','cash_receipts','professional_fees','notifications'] loop
    continue when to_regclass('public.'||t) is null;
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname='public' and tablename=t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
  end loop;

  -- بيانات الإيرادات: المدير العام فقط
  foreach t in array array['billing_services','invoices','cash_receipts','professional_fees'] loop
    continue when to_regclass('public.'||t) is null;
    execute format('create policy gm_only on public.%I for all using (public.app_is_gm()) with check (public.app_is_gm())', t);
  end loop;

  if to_regclass('public.notifications') is not null then
    update public.notifications set action_type='revenue' where title ~ '(فاتور|فواتير|ممولين|توريد)';
    create policy notif_read on public.notifications for select using (app_uid() is not null and (action_type is distinct from 'revenue' or app_is_gm()));
    create policy notif_add on public.notifications for insert with check (app_uid() is not null);
  end if;
end $$;

create policy gm_only on public.user_permissions for all using (public.app_is_gm()) with check (public.app_is_gm());
create policy clients_read on public.billing_clients for select using (public.app_uid() is not null);
create policy clients_gm on public.billing_clients for all using (public.app_is_gm()) with check (public.app_is_gm());

create policy users_read on public.app_users for select using (public.app_uid() is not null);
create policy users_add on public.app_users for insert with check (
  (role='worker' and status='pending') or public.app_is_gm() or (role='worker' and public.app_can('employees')));
create policy users_edit on public.app_users for update using (
  id = public.app_uid() or public.app_can('employees') or public.app_can('approvals'));
create policy users_del on public.app_users for delete using (public.app_can('employees') or public.app_can('approvals'));

-- ───── تشغيل توليد المسودات تلقائياً أول كل شهر ─────
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('monthly-invoices', '0 3 1 * *', 'select public.generate_invoices(current_date)');
exception when others then
  raise notice 'pg_cron غير متاح: % — المسودات هتتولد تلقائياً أول ما المدير العام يدخل', sqlerrm;
end $$;

-- مين المدير العام دلوقتي؟ لتغييره:
--   update public.app_users set is_gm = (email='EMAIL');
select name, email, role, is_gm, status from public.app_users where role = 'admin';
