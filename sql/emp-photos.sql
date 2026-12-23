-- ═══════════════════ صور الموظفين ═══════════════════
-- صورة أو أفاتار لكل حساب، بتتحفظ مرتين: صغيرة (جنب الاسم) ومكبّرة (لما حد يفتحها).
--   • الجدول مقفول على الكل، والقراءة من الدوال اللي تحت بس، ولازم تسجيل دخول.
--   • الإضافة والتغيير والمسح للمدير العام بس.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.

create table if not exists public.emp_photos (
  user_id    text primary key,
  thumb      bytea not null,
  photo      bytea not null,
  updated_at timestamptz not null default now()
);
alter table public.emp_photos enable row level security;   -- من غير أي policy = محدش يقرا الجدول مباشرة

-- الصور الصغيرة لكل الموظفين الشغالين
create or replace function public.emp_photos_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(p.user_id, replace(encode(p.thumb, 'base64'), E'\n', '')), '{}'::jsonb)
    from emp_photos p join app_users u on u.id::text = p.user_id
   where u.status = 'approved' and app_uid() is not null $$;

-- الصورة المكبّرة لموظف واحد
create or replace function public.emp_photo_get(p_user text) returns text
language sql stable security definer set search_path = public as $$
  select replace(encode(p.photo, 'base64'), E'\n', '')
    from emp_photos p join app_users u on u.id::text = p.user_id
   where p.user_id = p_user and u.status = 'approved' and app_uid() is not null $$;

-- حفظ الصورة، أو مسحها لو p_photo فاضي
create or replace function public.emp_photo_set(p_user text, p_thumb text default null, p_photo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t bytea; f bytea;
begin
  if not coalesce(app_is_gm(), false) then raise exception 'صور الموظفين للمدير العام بس'; end if;
  if p_photo is null then delete from emp_photos where user_id = p_user; return; end if;
  if not exists (select 1 from app_users where id::text = p_user and status = 'approved') then raise exception 'الموظف ده مش موجود'; end if;
  if length(p_photo) > 400000 or length(coalesce(p_thumb, '')) > 60000 then raise exception 'الصورة كبيرة قوي'; end if;
  t := decode(coalesce(p_thumb, ''), 'base64'); f := decode(p_photo, 'base64');
  if substring(t from 1 for 3) <> '\xffd8ff'::bytea or substring(f from 1 for 3) <> '\xffd8ff'::bytea then raise exception 'الملف ده مش صورة'; end if;
  insert into emp_photos(user_id, thumb, photo) values (p_user, t, f)
    on conflict (user_id) do update set thumb = excluded.thumb, photo = excluded.photo, updated_at = now();
end $$;

-- لو الحساب اتمسح خالص، صورته بتتمسح معاه
create or replace function public.emp_photo_drop() returns trigger
language plpgsql security definer set search_path = public as $$
begin delete from emp_photos where user_id = old.id::text; return null; end $$;
drop trigger if exists emp_photo_drop on public.app_users;
create trigger emp_photo_drop after delete on public.app_users for each row execute function public.emp_photo_drop();

do $$ declare f text; r text; begin
  revoke all on function public.emp_photo_drop() from public;
  foreach f in array array['emp_photos_list()', 'emp_photo_get(text)', 'emp_photo_set(text, text, text)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      continue when not exists (select 1 from pg_roles where rolname = r);
      execute format('grant execute on function public.%s to %I', f, r);
      execute format('revoke all on public.emp_photos from %I', r);
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
