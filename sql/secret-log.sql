-- سجل إظهار ونسخ باسوردات الممولين (نقطة ٥)
-- كل مرة حد يدوس «إظهار» أو «نسخ» على بيانات دخول ممول، أو يصدّر الملف ببيانات الدخول، بيتسجّل اسمه ووقته.
-- السجل نفسه للمدير العام بس، ومحدش يقدر يعدّله أو يمسحه من البرنامج.
-- آمن لو اتشغّل أكتر من مرة. مابيغيّرش أي بيانات موجودة.

create table if not exists public.secret_views (
  id bigserial primary key,
  file_id text,                -- ملف الممول (taxpayer_files.id)، فاضي لو تصدير لكل الملفات
  field text,                  -- الخانة: sap_pass / einv_pass / token_pass ... أو all
  action text not null,        -- reveal = إظهار، copy = نسخ، export = تصدير
  user_id text,
  user_name text,
  at timestamptz not null default now()
);
alter table public.secret_views enable row level security;
drop policy if exists secret_views_gm on public.secret_views;
create policy secret_views_gm on public.secret_views for select using (public.app_is_gm());
-- مفيش سياسة إضافة أو تعديل أو مسح: الإضافة بالدالة تحت بس.

create or replace function public.log_secret_view(p_file text, p_field text, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare uid text := public.app_uid()::text;
begin
  if uid is null then return; end if;
  if p_action not in ('reveal', 'copy', 'export') then raise exception 'نوع غير معروف'; end if;
  insert into secret_views(file_id, field, action, user_id, user_name)
  values (nullif(p_file, ''), left(coalesce(p_field, ''), 40), p_action, uid, (select name from app_users where id::text = uid));
end $$;

revoke all on function public.log_secret_view(text, text, text) from public;
grant execute on function public.log_secret_view(text, text, text) to anon, authenticated;
grant select on public.secret_views to anon, authenticated;
