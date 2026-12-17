-- الدخول الموحّد بين نظام المهام وبوابة المستندات (زرار التنقل بين الموقعين)
-- شغّل الملف ده بعد security.sql في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة.
-- الفكرة: الموقع اللي انت داخل عليه بيطلع كود لمرة واحدة (صالح 5 دقايق)، والموقع التاني بيصرفه ويفتح نفس الحساب.

create table if not exists public.app_sso_codes (
  code_hash text primary key, user_id text not null, target text not null check (target in ('portal','tasks')),
  return_url text not null default '', expires_at timestamptz not null);
create table if not exists public.app_sso_link (
  id int primary key default 1 check (id = 1), key_hash text not null, updated_at timestamptz not null default now());
alter table public.app_sso_codes enable row level security;   -- من غير أي policy = محدش يقرأه
alter table public.app_sso_link enable row level security;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated'] loop
    continue when not exists(select 1 from pg_roles where rolname=r);
    execute format('revoke all on public.app_sso_codes, public.app_sso_link from %I', r);
  end loop;
end $$;

create or replace function public.app_sso_hash(p text) returns text language sql immutable as $$
  select encode(sha256(convert_to(p,'UTF8')),'hex') $$;
create or replace function public.app_sso_random() returns text language sql volatile as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;

-- 1) نظام المهام: كود للمستخدم الداخل حالياً، عشان يفتح بيه البوابة
create or replace function public.app_sso_issue(p_return_url text default '') returns text
language plpgsql security definer set search_path = public as $$
declare me text := app_uid(); c text := app_sso_random();
begin
  if me is null then return null; end if;
  delete from app_sso_codes where expires_at < now();
  insert into app_sso_codes values (app_sso_hash(c), me, 'portal', left(coalesce(p_return_url,''), 300), now() + interval '5 minutes');
  return c;
end $$;

-- 2) سيرفر البوابة: يصرف الكود ويعرف مين صاحبه.
--    المدير العام بس: البوابة تقدر تطلب معاه مفتاح الربط اللي بتستخدمه في الاتجاه العكسي.
create or replace function public.app_sso_redeem(p_code text, p_need_key boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s record; u record; k text;
begin
  delete from app_sso_codes where code_hash = app_sso_hash(p_code) and target = 'portal' returning * into s;
  if not found or s.expires_at < now() then return null; end if;
  select id, email, is_gm into u from app_users where id = s.user_id and status = 'approved';
  if not found then return null; end if;
  if p_need_key and u.is_gm then
    k := app_sso_random();
    insert into app_sso_link values (1, app_sso_hash(k), now())
      on conflict (id) do update set key_hash = excluded.key_hash, updated_at = now();
  end if;
  return jsonb_build_object('email', lower(trim(u.email)), 'is_gm', u.is_gm, 'return_url', s.return_url, 'key', k,
    'sole_gm', u.is_gm and (select count(*) = 1 from app_users where is_gm and status = 'approved'));
end $$;

-- 3) سيرفر البوابة (بمفتاح الربط): كود لحساب نظام المهام المقابل.
--    مالك البوابة ← المدير العام. باقي الموظفين بالبريد، ومستحيل يفتحوا حساب المدير العام.
create or replace function public.app_sso_from_portal(p_key text, p_email text, p_owner boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ids text[]; c text := app_sso_random();
begin
  if not exists (select 1 from app_sso_link where key_hash = app_sso_hash(p_key)) then
    return jsonb_build_object('error', 'not_linked'); end if;
  if p_owner then
    select array_agg(id) into ids from app_users where is_gm and status = 'approved';
    if coalesce(cardinality(ids), 0) > 1 then
      select array_agg(id) into ids from app_users where is_gm and status = 'approved' and lower(trim(email)) = lower(trim(p_email));
    end if;
  else
    select array_agg(id) into ids from app_users where not is_gm and status = 'approved' and lower(trim(email)) = lower(trim(p_email));
  end if;
  if coalesce(cardinality(ids), 0) <> 1 then return jsonb_build_object('error', 'no_account'); end if;
  delete from app_sso_codes where expires_at < now();
  insert into app_sso_codes values (app_sso_hash(c), ids[1], 'tasks', '', now() + interval '5 minutes');
  return jsonb_build_object('code', c);
end $$;

-- 4) نظام المهام: يصرف كود جاي من البوابة ويبدأ جلسة عادية (زي app_login)
create or replace function public.app_sso_login(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s record; t text := app_sso_random();
begin
  delete from app_sso_codes where code_hash = app_sso_hash(p_code) and target = 'tasks' returning * into s;
  if not found or s.expires_at < now() then return null; end if;
  if not exists (select 1 from app_users where id = s.user_id and status = 'approved') then return null; end if;
  insert into app_sessions (token_hash, user_id, expires_at) values (app_sso_hash(t), s.user_id, now() + interval '30 days');
  return jsonb_build_object('id', s.user_id, 'token', t);
end $$;

-- البريد بقى هو الرابط بين الحسابين، فتغييره للمدير العام فقط
-- (من غير كده أي موظف يقدر يحط بريد زميله ويدخل البوابة بحسابه).
create or replace function public.app_guard_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email and nullif(current_setting('request.headers', true), '') is not null and not app_is_gm() then
    raise exception 'تغيير البريد للمدير العام فقط'; end if;
  return new;
end $$;
drop trigger if exists app_guard_email on public.app_users;
create trigger app_guard_email before update on public.app_users for each row execute function public.app_guard_email();

grant execute on function public.app_sso_issue(text), public.app_sso_redeem(text, boolean),
  public.app_sso_from_portal(text, text, boolean), public.app_sso_login(text) to public;
notify pgrst, 'reload schema';
