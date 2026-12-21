-- سلة المحذوفات + سجل التعديلات المالية (نقطة ٦)
-- • أي سطر يتمسح من الجداول المهمة بيتحفظ نسخة منه في سلة المحذوفات ٣٠ يوم، والمدير العام يقدر يرجّعه.
-- • أي تعديل أو مسح في الجداول المالية بيتسجّل: مين، إمتى، وإيه اللي اتغيّر (القيمة القديمة والجديدة).
-- البرنامج نفسه مابيتغيّرش طريقة شغله: المسح بيمسح زي الأول، والنسخة بتتحفظ من قاعدة البيانات لوحدها.
-- باسوردات الممولين (taxpayer_secrets) مش داخلة في السلة عن قصد.
-- آمن لو اتشغّل أكتر من مرة. مابيغيّرش أي بيانات موجودة.

create table if not exists public.trash_rows (
  id bigserial primary key,
  tbl text not null,
  row_id text,
  row jsonb not null,
  deleted_by text,
  deleted_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by text
);
create index if not exists trash_rows_at on public.trash_rows(deleted_at desc);

create table if not exists public.audit_log (
  id bigserial primary key,
  tbl text not null,
  row_id text,
  op text not null,              -- UPDATE / DELETE
  changes jsonb,                 -- {"الخانة": {"old": ..., "new": ...}}
  by_name text,
  at timestamptz not null default now()
);
create index if not exists audit_log_at on public.audit_log(at desc);

alter table public.trash_rows enable row level security;
alter table public.audit_log enable row level security;
drop policy if exists trash_rows_gm on public.trash_rows;
create policy trash_rows_gm on public.trash_rows for select using (public.app_is_gm());
drop policy if exists audit_log_gm on public.audit_log;
create policy audit_log_gm on public.audit_log for select using (public.app_is_gm());
grant select on public.trash_rows, public.audit_log to anon, authenticated;

create or replace function public.app_who() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name from app_users where id::text = public.app_uid()::text), 'قاعدة البيانات') $$;

-- قبل المسح: نسخة في السلة
create or replace function public.trash_keep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into trash_rows(tbl, row_id, row, deleted_by)
  values (tg_table_name, to_jsonb(old)->>'id', to_jsonb(old), public.app_who());
  delete from trash_rows where deleted_at < now() - interval '30 days';
  return old;
end $$;

-- التعديلات المالية: الخانات اللي اتغيّرت بس
create or replace function public.audit_money() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb; ch jsonb := '{}'::jsonb; k text;
begin
  if tg_op = 'UPDATE' then
    n := to_jsonb(new);
    for k in select jsonb_object_keys(o || n) loop
      if k not in ('updated_at', 'updated_by') and (o->k) is distinct from (n->k) then
        ch := ch || jsonb_build_object(k, jsonb_build_object('old', o->k, 'new', n->k));
      end if;
    end loop;
    if ch = '{}'::jsonb then return new; end if;
  end if;
  insert into audit_log(tbl, row_id, op, changes, by_name)
  values (tg_table_name, o->>'id', tg_op, case when tg_op = 'DELETE' then jsonb_build_object('السطر', jsonb_build_object('old', o, 'new', null)) else ch end, public.app_who());
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['tasks','invoices','cash_receipts','employee_disbursements','office_expenses','custody_deposits',
    'professional_fees','tax_position_entries','claims','billing_clients','billing_services','daily_work_logs','hr_attendance_log',
    'achievement_bonuses','hr_payslips','taxpayer_files','chart_accounts','service_offers','procedure_guides'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trash_keep on public.%I', t);
      execute format('create trigger trash_keep before delete on public.%I for each row execute function public.trash_keep()', t);
    end if;
  end loop;
  foreach t in array array['invoices','cash_receipts','employee_disbursements','office_expenses','custody_deposits',
    'professional_fees','tax_position_entries','claims','billing_services','hr_payslips'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists audit_money on public.%I', t);
      execute format('create trigger audit_money after update or delete on public.%I for each row execute function public.audit_money()', t);
    end if;
  end loop;
end $$;

-- ترجيع سطر من السلة (المدير العام بس). لو فيه سطر بنفس الكود موجود، مابيكتبش فوقه.
create or replace function public.trash_restore(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare r trash_rows; n int;
begin
  if not public.app_is_gm() then raise exception 'للمدير العام فقط'; end if;
  select * into r from trash_rows where id = p_id and restored_at is null;
  if r.id is null then return 'مش موجود أو اترجّع قبل كده'; end if;
  execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) on conflict do nothing', r.tbl, r.tbl) using r.row;
  get diagnostics n = row_count;
  if n = 0 then return 'فيه سطر بنفس الكود موجود، ماترجّعش'; end if;
  update trash_rows set restored_at = now(), restored_by = public.app_who() where id = p_id;
  return 'ok';
end $$;

revoke all on function public.trash_restore(bigint) from public;
grant execute on function public.trash_restore(bigint) to anon, authenticated;
