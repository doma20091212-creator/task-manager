-- سطر مادة 10 في جدول المخالفات والجزاءات (طلب حمادة 1 يناير 2027)
-- شغّل الملف ده بعد reg-leave.sql. آمن لو اتشغّل أكتر من مرة.
--   • بيضيف تحت سطر «التأخر أكثر من 15 دقيقة وحتى ساعة» سطر التأخير حتى 15 دقيقة بعد ما مرات السماح في الشهر تخلص.
--   • نسخة صياغة بس (مش جوهرية): مادة 10 نفسها موجودة في النسخة اللي الموظفين بيوقّعوا عليها، والسطر ده بيوضحها في الجدول.
--     اللي وقّع مش هيوقّع تاني، وموافقاته على الصفحات بتتنقل. واللي لسه ماوقّعش هيوقّع على النسخة دي.
do $$
declare d public.reg_docs; p jsonb; md text; pages jsonb := '[]'::jsonb; v bigint;
  anchor constant text := '| التأخر أكثر من 15 دقيقة وحتى ساعة دون عذر | إنذار | ربع يوم | نصف يوم | يوم |';
  row_   constant text := '| التأخر حتى 15 دقيقة بعد استنفاد مرات السماح الثلاث في الشهر (مادة 10)، ويُحتسب تكراره خلال الشهر نفسه | إنذار | خصم أجر دقائق التأخير | خصم أجر دقائق التأخير | خصم أجر دقائق التأخير |';
begin
  select * into d from public.reg_docs where code = 'reg' order by version desc limit 1;
  if d.id is null then raise exception 'اللائحة الداخلية مش موجودة. شغّل regulation.sql الأول'; end if;
  if position('بعد استنفاد مرات السماح' in d.pages::text) > 0 then raise notice 'السطر موجود في آخر نسخة من اللائحة، مفيش حاجة اتغيّرت'; return; end if;
  if position('ما يعادل دقائق تأخيره' in d.pages::text) = 0 then raise exception 'مادة 10 الجديدة مش في آخر نسخة. شغّل reg-leave.sql الأول'; end if;
  if position(anchor in d.pages::text) = 0 then raise exception 'مالقيتش سطر «التأخر أكثر من 15 دقيقة وحتى ساعة» في جدول الجزاءات، غالباً اتعدّل من الشاشة. ضيف السطر من شاشة «تعديل ونشر نسخة جديدة»'; end if;
  for p in select x from jsonb_array_elements(d.pages) x loop
    md := replace(p->>'md', anchor, anchor || E'\n' || row_);
    pages := pages || jsonb_build_array(jsonb_set(p, '{md}', to_jsonb(md)));
  end loop;
  insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
    values (d.code, d.no, d.title, d.version + 1, false, d.effective, pages, 'المدير العام') returning id into v;
  insert into public.reg_pages(user_id, doc_id, page, at) select user_id, v, page, at from public.reg_pages where doc_id = d.id;
  raise notice 'اتعملت النسخة % من اللائحة (صياغة بس، محدش هيوقّع تاني)', d.version + 1;
end $$;

-- للتأكد
select version as "نسخة اللائحة", major as "جوهرية", position('بعد استنفاد مرات السماح' in pages::text) > 0 as "سطر مادة 10 في الجدول"
  from public.reg_docs where code = 'reg' order by version desc limit 1;
