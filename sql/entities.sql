-- إجراءات التأسيس بالكيان القانوني + دمج إجراءات + نوع الفحص في التقييم
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد rating.sql. آمن لو اتشغّل أكتر من مرة.
-- 1) عمود الكيان القانوني في المهام
-- 2) تحويل المهام القديمة للأسماء الجديدة (الكيان بيفضل فاضي لحد ما المدير العام يحدده)
-- 3) دمج أدلة الإجراءات القديمة في دليل واحد بالاسم الجديد
-- 4) نقل أوزان التقييم للأسماء الجديدة + التقييم بيقرا الكيان ونوع الفحص

alter table public.tasks add column if not exists legal_entity text;

do $$
declare
  m record; g jsonb; base jsonb; k text; arr jsonb; n int;
begin
  for m in select * from (values
      ('اعتماد جمعية عادية ومحضر مجلس إدارة', array['اعتماد جمعية عادية', 'اعتماد محضر مجلس إدارة']),
      ('التصفية والتوقف النهائي ومحو السجل التجاري', array['عمل تصفية للمنشأة', 'التوقف النهائي ومحو السجل التجاري'])) v(new_title, olds)
  loop
    -- المهام
    update public.tasks set title = m.new_title where title = any(m.olds);
    get diagnostics n = row_count;
    raise notice '%: اتحولت % مهمة', m.new_title, n;

    -- الأدلة: الدليل الجديد (لو موجود) + القدام بالترتيب، والبنود المتكررة بتتشال
    if to_regclass('public.procedure_guides') is not null then
      select jsonb_agg(to_jsonb(x) order by array_position(array[m.new_title] || m.olds, x.title)) into g
        from public.procedure_guides x where x.title = m.new_title or x.title = any(m.olds);
      if g is not null and (jsonb_array_length(g) > 1 or g->0->>'title' <> m.new_title) then
        base := g->0;
        foreach k in array array['docs', 'steps', 'closing'] loop
          select coalesce(jsonb_agg(e order by i, o), '[]'::jsonb) into arr from (
            select distinct on (e) e, i, o from (
              select e, i, o from jsonb_array_elements(g) with ordinality r(row, i),
                   jsonb_array_elements(case when jsonb_typeof(row->k) = 'array' then row->k else '[]'::jsonb end) with ordinality a(e, o)) y
            order by e, i, o) z;
          base := jsonb_set(base, array[k], arr);
        end loop;
        base := jsonb_set(base, '{title}', to_jsonb(m.new_title));
        if jsonb_array_length(base->'docs') > 0 and jsonb_array_length(base->'steps') > 0 then base := jsonb_set(base, '{kind}', '"both"'); end if;
        delete from public.procedure_guides where title = m.new_title or title = any(m.olds);
        insert into public.procedure_guides select * from jsonb_populate_record(null::public.procedure_guides, base);
        raise notice '%: اتدمجت % أدلة', m.new_title, jsonb_array_length(g);
      end if;
    end if;

    -- أوزان التقييم: الاسم الجديد بياخد أعلى وزن من القدام لو مالوش وزن
    update public.hr_settings s set value = jsonb_set(s.value, array['weights', m.new_title],
        (select to_jsonb(max((s.value->'weights'->>o)::numeric)) from unnest(m.olds) o where s.value->'weights' ? o))
     where s.key = 'rating' and not (coalesce(s.value->'weights', '{}') ? m.new_title)
       and exists (select 1 from unnest(m.olds) o where s.value->'weights' ? o);
  end loop;
end $$;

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
                 -- الوزن المكتوب يدوي في المهمة (sql/task-weight.sql) — بيتقدّم على وزن الإجراء
                 'weight', j->'weight',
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

grant execute on function public.rating_data(date, date) to anon, authenticated;
notify pgrst, 'reload schema';
