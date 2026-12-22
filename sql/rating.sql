-- تقييم المحاسبين اليومي + محاسب الشهر
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيغيّر أي بيانات موجودة: عمود جديد (الجودة) في المهام + دالتين بس.
-- التقييم نفسه بيتحسب في الصفحة من الحضور والمهام والأعمال اليومية الموجودة أصلًا.

-- تقييم جودة الإنجاز % اللي المدير العام بيكتبه في «تقييم واعتماد» — بيتحفظ هنا لكل مهمة حتى لو مالهاش مكافأة
alter table public.tasks add column if not exists quality numeric;

-- بيانات التقييم لفترة: لأي حد داخل على البرنامج (كل المحاسبين بيشوفوا الترتيب)
-- بترجّع الأرقام اللازمة بس (مش مواعيد الحضور نفسها): التأخير والانصراف بدري بالدقايق
create or replace function public.rating_data(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  w jsonb; st int; en int; gr int; res jsonb; q jsonb := '{}'::jsonb;
begin
  if app_uid() is null then raise exception 'غير مسموح'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'الفترة غير صحيحة'; end if;

  select value into w from hr_settings where key = 'work';
  w  := coalesce(w, '{"start":"10:00","end":"18:00","grace":15}'::jsonb);
  st := split_part(w->>'start', ':', 1)::int * 60 + split_part(w->>'start', ':', 2)::int;
  en := split_part(w->>'end', ':', 1)::int * 60 + split_part(w->>'end', ':', 2)::int;
  gr := coalesce(nullif(w->>'grace', '')::int, 0);

  -- جودة المحاسب من جدول المكافآت (للمهام القديمة اللي اتقيّمت قبل عمود الجودة)
  begin
    select coalesce(jsonb_object_agg(task_id, quality), '{}'::jsonb) into q from (
      select to_jsonb(b)->>'task_id' task_id, max((to_jsonb(b)->>'quality')::numeric) quality
        from achievement_bonuses b
       where to_jsonb(b)->>'quality' is not null and coalesce(to_jsonb(b)->>'share_role', 'accountant') <> 'reviewer'
       group by 1) x;
  exception when others then q := '{}'::jsonb;
  end;

  select jsonb_build_object(
    'settings', (select value from hr_settings where key = 'rating'),
    'users', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role) order by u.name), '[]')
                from app_users u where u.status = 'approved' and not coalesce(u.is_gm, false)),
    'att', (select coalesce(jsonb_agg(jsonb_build_object(
                'emp', a.employee_id, 'd', left(a.work_date::text, 10), 's', a.status,
                'late', case when a.status = 'present' and nullif(a.check_in::text, '') is not null then
                          greatest(0, extract(hour from a.check_in::text::time)::int * 60 + extract(minute from a.check_in::text::time)::int - st) end,
                'early', case when a.status = 'present' and nullif(a.check_out::text, '') is not null then
                          greatest(0, en - (extract(hour from a.check_out::text::time)::int * 60 + extract(minute from a.check_out::text::time)::int)) end)), '[]')
              from hr_attendance_log a where a.work_date::date between p_from and p_to),
    'logs', (select coalesce(jsonb_agg(jsonb_build_object('emp', l.employee_id, 'd', left(l.work_date::text, 10), 'm', l.minutes)), '[]')
               from daily_work_logs l where l.work_date::date between p_from and p_to),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object(
                 'id', j->>'id', 'title', j->>'title', 'who', j->>'assignee',
                 -- الكيان القانوني أو نوع الفحص (ليهم وزن خاص لو متحدد)
                 'variant', coalesce(nullif(j->>'legal_entity', ''), case j->'exam'->>'method' when 'regular' then 'حسابات منتظمة'
                              when 'estimated' then 'تقديري' when 'taysir' then 'تيسيرات' end),
                 'created', left(j->>'created_date', 10), 'due', left(j->>'due_date', 10), 'done', left(j->>'completed_date', 10),
                 'quality', coalesce(q->(j->>'id'), j->'quality'),
                 'returns', (select count(*) from jsonb_array_elements(case when jsonb_typeof(j->'review_log') = 'array' then j->'review_log' else '[]' end) e
                              where e->>'action' = 'return'))), '[]')
                from (select to_jsonb(t) j from tasks t) t
               where coalesce(j->>'assignee', '') <> ''
                 and left(coalesce(j->>'created_date', ''), 10) <= p_to::text
                 and (nullif(left(coalesce(j->>'completed_date', ''), 10), '') is null and coalesce(j->>'status', '') <> 'مكتمل'
                      or left(coalesce(j->>'completed_date', ''), 10) >= p_from::text))
  ) || jsonb_build_object('grace', gr) into res;
  return res;
end $$;

-- حفظ إعدادات التقييم (المدير العام فقط)
create or replace function public.rating_save_settings(p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app_is_gm() then raise exception 'المدير العام بس اللي يعدّل إعدادات التقييم'; end if;
  update hr_settings set value = p_value where key = 'rating';
  if not found then insert into hr_settings(key, value) values ('rating', p_value); end if;
end $$;

grant execute on function public.rating_data(date, date) to anon, authenticated;
grant execute on function public.rating_save_settings(jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
