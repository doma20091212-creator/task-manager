-- الإجراءات الإضافية اللي المدير العام بيضيفها من «استيراد الأوزان من Excel» في إعدادات التقييم
-- شغّل الملف ده مرة واحدة في Supabase → SQL Editor بعد rating.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات.
-- الإجراءات نفسها بتتحفظ مع إعدادات التقييم (hr_settings → rating → procs)، والدالة دي بتخلي كل المستخدمين يشوفوها في نموذج المهمة.
create or replace function public.app_procedures() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when app_uid() is null then '[]'::jsonb
              else coalesce((select value->'procs' from hr_settings where key = 'rating'), '[]'::jsonb) end $$;
grant execute on function public.app_procedures() to anon, authenticated;
notify pgrst, 'reload schema';
