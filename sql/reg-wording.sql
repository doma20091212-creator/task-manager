-- تعديل صياغة اللائحة والإقرارات (طلب حمادة 25 ديسمبر 2026)
-- بيشتغل على آخر نسخة منشورة من كل مستند، فأي تعديل اتعمل من شاشة «تعديل ونشر نسخة جديدة» بيفضل زي ما هو.
--   • اسم المكتب: «مكتب المحاسب القانوني حمادة أحمد علي»
--   • مادة 13: شيل العمل الإضافي
--   • «الموظف» بدل «العامل» و«العاملين» و«كل عامل»
-- اللائحة الداخلية: نسخة جديدة جوهرية (الموظفين بيوقّعوا تاني).
-- الإقرارات: نسخة جديدة صياغة بس (الموافقات بتتنقل، ومحدش بيوقّع تاني).
-- النسخ القديمة وتوقيعاتها مابتتغيّرش. تشغيله مرة تانية مابيعملش حاجة.
do $$
declare d public.reg_docs; t text; ttl text; v bigint; n int := 0;
begin
  for d in select distinct on (x.code) x.* from public.reg_docs x order by x.code, x.version desc loop
    t := d.pages::text;
    t := replace(t, 'مكتب حمادة أحمد علي للمحاسبة والمراجعة والضرائب', 'مكتب المحاسب القانوني حمادة أحمد علي');
    t := replace(t, 'سجل الساعات والعمل الإضافي.', 'سجل الساعات.');
    t := replace(t, ' ولا يكون العمل الإضافي إلا بتكليف من الإدارة، ويُحسب أجره وفقاً للقانون.', '');
    t := replace(t, 'للعامل', 'للموظف');
    t := replace(t, 'العامل', 'الموظف');
    t := replace(t, 'كل عامل', 'كل موظف');
    ttl := replace(replace(d.title, 'للعامل', 'للموظف'), 'العامل', 'الموظف');
    if t <> d.pages::text or ttl <> d.title then
      insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
        values (d.code, d.no, ttl, d.version + 1, d.code = 'reg', d.effective, t::jsonb, 'المدير العام') returning id into v;
      if d.code <> 'reg' then
        insert into public.reg_pages(user_id, doc_id, page, at) select user_id, v, page, at from public.reg_pages where doc_id = d.id;
      end if;
      n := n + 1;
    end if;
  end loop;
  raise notice 'اتعمل نسخة جديدة من % مستند', n;
end $$;
