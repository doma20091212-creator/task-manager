-- بند جديد في جدول المخالفات والجزاءات في اللائحة (طلب حمادة 26 ديسمبر 2026):
--   «عدم إنجاز المهام المطلوبة في موعدها، على سبيل المثال متابعة منظومة الساب»: يوم، ثم يوم ونصف، ثم يومان، ثم يومان.
-- بيشتغل على آخر نسخة منشورة من اللائحة الداخلية، فأي تعديل اتعمل من شاشة «تعديل ونشر نسخة جديدة» بيفضل زي ما هو.
-- بيعمل نسخة جديدة جوهرية من اللائحة (الموظفين بيوقّعوا تاني). النسخ القديمة وتوقيعاتها مابتتغيّرش. تشغيله مرة تانية مابيعملش حاجة.
do $$
declare d public.reg_docs; t text;
  anchor constant text := '| عدم تسجيل الأعمال في سجل الساعات | إنذار | ربع يوم | نصف يوم | يوم |';
  row_   constant text := '| عدم إنجاز المهام المطلوبة في موعدها، على سبيل المثال متابعة منظومة الساب | يوم | يوم ونصف | يومان | يومان |';
begin
  select * into d from public.reg_docs where code = 'reg' order by version desc limit 1;
  if d.id is null then raise exception 'اللائحة الداخلية مش موجودة. شغّل regulation.sql الأول'; end if;
  t := d.pages::text;
  if position('عدم إنجاز المهام المطلوبة في موعدها' in t) > 0 then raise notice 'البند موجود في آخر نسخة من اللائحة، مفيش حاجة اتغيّرت'; return; end if;
  if position(anchor in t) = 0 then
    raise exception 'مالقيتش سطر «عدم تسجيل الأعمال في سجل الساعات» في جدول الجزاءات، غالباً اتعدّل من الشاشة. ضيف البند من شاشة «تعديل ونشر نسخة جديدة»';
  end if;
  t := replace(t, anchor, anchor || '\n' || row_);
  insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
    values (d.code, d.no, d.title, d.version + 1, true, d.effective, t::jsonb, 'المدير العام');
  raise notice 'اتعملت النسخة % من اللائحة، والموظفين هيوقّعوا عليها تاني', d.version + 1;
end $$;

-- للتأكد: آخر نسخة من اللائحة فيها البند
select version as "نسخة اللائحة", position('عدم إنجاز المهام المطلوبة في موعدها' in pages::text) > 0 as "فيها البند"
  from public.reg_docs where code = 'reg' order by version desc limit 1;
