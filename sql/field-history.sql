-- سجل تغييرات البيانات اللي مش مالية: مين غيّر إيه وإمتى (طلب حمادة 1 يناير 2027)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات.
--   • بيسجّل أي إضافة أو تعديل أو مسح في: المهام، الممولين وملفاتهم، الحضور، دليل الحسابات، بيانات الموظفين، وتوزيع المرتب.
--   • التعديل بيتسجّل بالقيمة القديمة والجديدة لكل خانة اتغيّرت، وباسم اللي عمله والوقت.
--   • التسجيل بيبدأ من يوم تشغيل الملف. اللي اتغيّر قبل كده مالوش سجل.
--   • الباسوردات والأكواد السرية والصور مابتتسجّلش خالص. والخانة الكبيرة (زي جدول المراحل) بيتكتب عليها «اتغيّرت» بس، لأن المراحل ليها تاريخها جواها.
--   • القراءة للمدير العام بس (الإعدادات ← سلة المحذوفات وسجل التعديلات ← «سجل تغييرات البيانات»).
--   • الحركات المالية ليها سجلها الخاص من قبل كده (trash-audit.sql)، والملف ده مابيلمسهوش.

create table if not exists public.field_log (
  id      bigserial primary key,
  tbl     text not null,
  row_id  text,
  op      text not null,              -- INSERT / UPDATE / DELETE
  changes jsonb,                      -- {"الخانة": {"old": ..., "new": ...}}
  by_name text,
  at      timestamptz not null default now()
);
create index if not exists field_log_row on public.field_log(tbl, row_id, at desc);
create index if not exists field_log_at on public.field_log(at desc);

create or replace function public.field_log_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; ch jsonb := '{}'::jsonb; k text; a jsonb; b jsonb; who text;
begin
  select name into who from app_users where id::text = public.app_uid()::text;
  who := coalesce(who, 'قاعدة البيانات');
  if tg_op = 'INSERT' then
    insert into field_log(tbl, row_id, op, changes, by_name) values (tg_table_name, to_jsonb(new)->>'id', 'INSERT', null, who);
    return new;
  end if;
  o := to_jsonb(old);
  if tg_op = 'DELETE' then
    insert into field_log(tbl, row_id, op, changes, by_name) values (tg_table_name, o->>'id', 'DELETE', null, who);      -- نسخة السطر نفسه في سلة المحذوفات
    return old;
  end if;
  n := to_jsonb(new);
  for k in select jsonb_object_keys(o || n) loop
    continue when k in ('updated_at', 'updated_by', 'stages', 'review_log', 'history', 'logs')
      or k ~* '(^|_)(pass|password|passcode|token|secret|hash|otp|pin|photo|avatar|signature|sig)(_|$)';
    a := o->k; b := n->k;
    if a is distinct from b then
      if length(coalesce(a::text, '')) > 300 then a := to_jsonb('(قيمة طويلة)'::text); end if;
      if length(coalesce(b::text, '')) > 300 then b := to_jsonb('(اتغيّرت، قيمة طويلة)'::text); end if;
      ch := ch || jsonb_build_object(k, jsonb_build_object('old', a, 'new', b));
    end if;
  end loop;
  if ch <> '{}'::jsonb then
    insert into field_log(tbl, row_id, op, changes, by_name) values (tg_table_name, o->>'id', 'UPDATE', ch, who);
  end if;
  return new;
end $$;

do $$
declare t text; r text;
begin
  foreach t in array array['tasks', 'billing_clients', 'taxpayer_files', 'hr_attendance_log', 'chart_accounts', 'app_users', 'pay_people', 'hr_pay_rates'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists field_log on public.%I', t);
      execute format('create trigger field_log after insert or update or delete on public.%I for each row execute function public.field_log_write()', t);
    end if;
  end loop;
  alter table public.field_log enable row level security;
  execute 'drop policy if exists field_log_gm on public.field_log';
  execute 'create policy field_log_gm on public.field_log for select using (public.app_is_gm())';
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.field_log from %I', r);
      execute format('grant select on public.field_log to %I', r);
    end if;
  end loop;
  execute 'revoke all on function public.field_log_write() from public';
end $$;

-- للتأكد
select 'field-history.sql اتشغّل ✓' as result;
