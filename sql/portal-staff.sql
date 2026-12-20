-- قائمة الموظفين للبوابة (زرار «استيراد الموظفين من نظام المهام» في صفحة المشرفين)
-- شغّل الملف ده بعد sso.sql في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة.
-- البوابة بتطلبها بمفتاح الربط بس (نفس مفتاح sso.sql)، فمحدش من برّه يقدر يشوف القائمة.
-- بترجع الموظفين المعتمدين (من غير المدير العام): الاسم والبريد والموبايل والدور. مفيش كلمات سر.

create or replace function public.app_staff_for_portal(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_sso_link where key_hash = app_sso_hash(p_key)) then
    return jsonb_build_object('error', 'not_linked'); end if;
  return jsonb_build_object('staff', coalesce((
    select jsonb_agg(jsonb_build_object('name', trim(name), 'email', lower(trim(email)),
                                        'phone', coalesce(phone, ''), 'role', role) order by name)
      from app_users where status = 'approved' and not is_gm and coalesce(trim(email), '') <> ''), '[]'::jsonb));
end $$;

grant execute on function public.app_staff_for_portal(text) to public;
notify pgrst, 'reload schema';
