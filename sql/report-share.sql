-- روابط التقارير المبعوتة على الواتساب / الميل
-- الواتساب ويب والجيميل ما بيسمحوش للموقع يرفق ملف لوحده، فالتقرير بيترفع هنا والرسالة بيتحط فيها رابط
-- اللي يفتح الرابط بيشوف التقرير ويحمّله من غير ما يسجّل دخول. الرابط عشوائي وبينتهي بعد 90 يوم.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة.

create table if not exists public.report_shares (
  id text primary key,
  title text not null default '',
  file_name text not null default '',
  pdf text not null,                       -- الملف base64
  created_by text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days'
);
alter table public.report_shares enable row level security;   -- مفيش وصول مباشر: الدالتين تحت بس

create or replace function public.report_share_put(p_title text, p_name text, p_pdf text) returns text
language plpgsql security definer set search_path = public as $$
declare me text := app_uid(); k text;
begin
  if me is null then raise exception 'سجّل الدخول الأول'; end if;
  if length(coalesce(p_pdf, '')) < 10 or length(p_pdf) > 20000000 then raise exception 'حجم الملف غير مسموح'; end if;
  delete from report_shares where expires_at < now();
  k := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into report_shares (id, title, file_name, pdf, created_by) values (k, coalesce(p_title, ''), coalesce(p_name, 'report.pdf'), p_pdf, me);
  return k;
end $$;

create or replace function public.report_share_get(p_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', title, 'name', file_name, 'pdf', pdf, 'expires', expires_at)
    from report_shares where id = p_id and length(p_id) >= 32 and expires_at > now();
$$;

revoke all on public.report_shares from anon, authenticated;
grant execute on function public.report_share_put(text, text, text) to anon, authenticated;
grant execute on function public.report_share_get(text) to anon, authenticated;
notify pgrst, 'reload schema';
