-- قفل الفحوصات القديمة (25 ديسمبر 2026): شغّل الملف كله مرة واحدة في Supabase ← SQL Editor، بعد required-exams.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيمسح ولا بيغيّر أي بيانات. اللي بيتغيّر:
--   1) المدير العام بس يقدر يقفل فحص قديم على طول لو مكتوب «خلص فين»، من غير ورقة عمل وتقرير.
--   2) الفحص ده مستنداته وورقة العمل والتقرير بيتكمّلوا وهو مقفول، والمحاسب يقدر يكمّلهم لحد ما التقرير يخلص.
-- باقي الفحوصات: القفل زي ما هو (ورقة عمل، ثم تقرير فحص، ثم اعتماد المراجع).

-- فحص قديم المدير العام قفله على طول، ومكتوب خلص فين. الورق بيتكمّل بعد القفل
create or replace function public.exam_old_ok(ex jsonb) returns boolean language sql immutable as $$
  select coalesce(ex->'late'->>'at', '') <> '' and coalesce(ex->'result'->>'ended', '') <> '' $$;
create or replace function public.exam_close_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb := to_jsonb(new); o jsonb; ex jsonb; ox jsonb; log jsonb; rev text; last_ok int := 0; last_other int := 0; x record;
begin
  if coalesce(new.title, '') !~ 'فحص|مكافحة التهرب' or btrim(new.title) = 'إدراج فحص لغرض استكمال الموقف الضريبي' then return new; end if;
  if public.app_uid() is null then return new; end if;                      -- تشغيل من SQL Editor
  ex := coalesce(nullif(n->'exam', 'null'::jsonb), '{}'::jsonb);
  if tg_op = 'INSERT' then
    if new.status = 'مكتمل' and not public.app_is_gm() then raise exception 'مهمة الفحص ما تتقفلش غير بورقة عمل وتقرير فحص معتمد من المراجع'; end if;
    return new;                                                              -- المدير العام: استيراد الفحوصات القديمة وسلة المحذوفات
  end if;
  o := to_jsonb(old); ox := coalesce(nullif(o->'exam', 'null'::jsonb), '{}'::jsonb);
  -- علامة «فحص قديم اتقفل من غير ورق» (exam.late) للمدير العام بس
  if ex->'late' is distinct from ox->'late' and not public.app_is_gm() then raise exception 'قفل الفحص القديم من غير ورقة عمل وتقرير للمدير العام بس'; end if;
  -- بعد الرفع للمراجع مفيش تعديل في ورقة العمل أو التقرير أو النتيجة غير لو المراجع رجّعها
  if (old.status in ('بانتظار المراجعة', 'بانتظار الاعتماد') and new.status in ('بانتظار المراجعة', 'بانتظار الاعتماد', 'مكتمل')
      and (ex->'ws' is distinct from ox->'ws' or ex->'report' is distinct from ox->'report' or ex->'result' is distinct from ox->'result') and ox ? 'report')
     or (old.status = 'مكتمل' and new.status = 'مكتمل' and ox ? 'ws' and not public.app_is_gm()
      and not (ox ? 'late' and coalesce(ox->'report'->>'at', '') = '')      -- الفحص القديم: ورقه بيتكمّل وهو مقفول لحد ما التقرير يخلص
      and (ex->'ws' is distinct from ox->'ws' or ex->'report' is distinct from ox->'report')) then
    raise exception 'ورقة العمل وتقرير الفحص مقفولين بعد الرفع للمراجع. لازم المهمة ترجع للتعديل الأول';
  end if;
  if new.status <> 'مكتمل' or old.status = 'مكتمل' then return new; end if;
  if public.app_is_gm() and ex->'late' is distinct from ox->'late' and public.exam_old_ok(ex) then return new; end if;      -- المدير العام بيقفل فحص قديم
  if coalesce(ex->'ws'->>'done', '') = '' then raise exception 'مهمة الفحص ما تتقفلش غير لما ورقة عمل الفحص تكمل'; end if;
  if coalesce(ex->'report'->>'at', '') = '' then raise exception 'مهمة الفحص ما تتقفلش غير بتقرير فحص من المحاسب'; end if;
  rev := btrim(coalesce(n->>'reviewer', ''));
  if rev = '' then raise exception 'حدد مراجع لمهمة الفحص الأول'; end if;
  if rev = btrim(coalesce(n->>'assignee', '')) then raise exception 'المراجع لازم يكون شخص تاني غير المحاسب'; end if;
  -- لو المدير العام هو نفسه المراجع: اعتماده النهائي هو اعتماد المراجع
  if public.app_is_gm() and exists (select 1 from app_users u where u.id::text = public.app_uid()::text and u.name = rev) then return new; end if;
  log := case when jsonb_typeof(n->'review_log') = 'array' then n->'review_log' else '[]'::jsonb end;
  for x in select e, i from jsonb_array_elements(log) with ordinality as l(e, i) loop
    if x.e->>'action' = 'approve' and x.e->>'by' = rev then last_ok := x.i;
    elsif x.e->>'action' in ('submit', 'return') then last_other := x.i; end if;
  end loop;
  if last_ok = 0 or last_ok < last_other then raise exception 'تقرير الفحص لسه ما اعتمدوش المراجع (%)', rev; end if;
  return new;
end $$;
do $$ begin
  if to_regclass('public.exam_prep') is null then raise exception 'شغّل ملف required-exams.sql الأول'; end if;
end $$;
drop trigger if exists exam_close_guard on public.tasks;
create trigger exam_close_guard before insert or update on public.tasks for each row execute function public.exam_close_guard();
notify pgrst, 'reload schema';
select 'تمام ✓ قفل الفحوصات القديمة اشتغل' as "النتيجة";
