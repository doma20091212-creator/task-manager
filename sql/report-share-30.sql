-- روابط التقارير: ٣٠ يوم بدل ٩٠ + إلغاء الرابط (نقطة ١٢)
-- • أي رابط جديد بينتهي بعد ٣٠ يوم. الروابط اللي اتبعتت قبل كده مدتها زي ما هي.
-- • كل موظف يشوف الروابط اللي بعتها ويقدر يلغيها، والمدير العام يشوف ويلغي الكل.
-- شغّله بعد report-share.sql. آمن لو اتشغّل أكتر من مرة.

alter table public.report_shares alter column expires_at set default now() + interval '30 days';

create or replace function public.report_share_list() returns table(id text, title text, file_name text, created_by text, created_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, s.file_name, coalesce(u.name, s.created_by), s.created_at, s.expires_at
    from report_shares s left join app_users u on u.id::text = s.created_by
   where s.expires_at > now() and public.app_uid() is not null
     and (public.app_is_gm() or s.created_by = public.app_uid()::text)
   order by s.created_at desc limit 300 $$;

create or replace function public.report_share_revoke(p_id text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if public.app_uid() is null then raise exception 'سجّل الدخول الأول'; end if;
  delete from report_shares where id = p_id and (public.app_is_gm() or created_by = public.app_uid()::text);
  get diagnostics n = row_count;
  return n > 0;
end $$;

revoke all on function public.report_share_list() from public;
revoke all on function public.report_share_revoke(text) from public;
grant execute on function public.report_share_list() to anon, authenticated;
grant execute on function public.report_share_revoke(text) to anon, authenticated;
notify pgrst, 'reload schema';
