-- مصفوفة هام وعاجل في تقرير المهام
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات موجودة.
-- 1) خانة «هام وعاجل» في المهمة: فاضية = تلقائي حسب القواعد، أو q1 هام وعاجل / q2 هام وغير عاجل / q3 عاجل وغير هام / q4 غير هام وغير عاجل
alter table public.tasks add column if not exists eisenhower text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_eisenhower_chk') then
    alter table public.tasks add constraint tasks_eisenhower_chk check (eisenhower is null or eisenhower in ('q1', 'q2', 'q3', 'q4'));
  end if;
end $$;

-- 2) قواعد المصفوفة: كل المستخدمين يقروها، والمدير العام بس يغيّرها
create or replace function public.app_matrix() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when app_uid() is null then null else (select value from hr_settings where key = 'matrix') end $$;

create or replace function public.matrix_save(p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app_is_gm() then raise exception 'المدير العام بس اللي يعدّل قواعد المصفوفة'; end if;
  update hr_settings set value = p_value where key = 'matrix';
  if not found then insert into hr_settings(key, value) values ('matrix', p_value); end if;
end $$;

grant execute on function public.app_matrix() to anon, authenticated;
grant execute on function public.matrix_save(jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
