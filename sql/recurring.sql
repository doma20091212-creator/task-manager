-- ═══════════════════ المهام الدورية ═══════════════════
-- شغّل الملف ده مرة واحدة في Supabase → SQL Editor.
-- recur        : دورية المهمة الأصلية (weekly / monthly / quarterly / semiannual / yearly). فاضي = مهمة عادية.
-- recur_parent : في النسخ اللي بتنزل لوحدها = رقم المهمة الأصلية.
-- recur_last   : بداية آخر فترة اتعملت لها نسخة (عشان النسخة اللي تتحذف ماترجعش تاني).
alter table public.tasks add column if not exists recur text;
alter table public.tasks add column if not exists recur_parent text;
alter table public.tasks add column if not exists recur_last date;

alter table public.tasks drop constraint if exists tasks_recur_check;
alter table public.tasks add constraint tasks_recur_check
  check (recur is null or recur in ('weekly', 'monthly', 'quarterly', 'semiannual', 'yearly'));

create index if not exists tasks_recur_parent_idx on public.tasks (recur_parent);

notify pgrst, 'reload schema';
