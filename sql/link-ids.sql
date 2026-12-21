-- الربط بالكود جنب الاسم (نقطة ٤)
-- بيضيف خانات كود جديدة بتتملي لوحدها من الأسماء، والأسماء نفسها مابتتغيّرش وبتفضل للعرض.
--   tasks: assignee_id, reviewer_id, client_id
--   taxpayer_files: accountant_id
-- وبيضيف دالة app_unlinked_names() للمدير العام: الأسماء اللي مش لاقية صاحبها (غلطة كتابة أو اسم اتغيّر).
-- آمن لو اتشغّل أكتر من مرة. مابيمسحش ولا يغيّر أي بيانات موجودة.

alter table public.tasks add column if not exists assignee_id text;
alter table public.tasks add column if not exists reviewer_id text;
alter table public.tasks add column if not exists client_id text;
alter table public.taxpayer_files add column if not exists accountant_id text;

-- الكود من الاسم: لو الاسم ليه صاحب واحد بس
create or replace function public.link_user_id(p_name text) returns text
language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then min(id::text) end from app_users
   where btrim(name) = btrim(coalesce(p_name, '')) and btrim(coalesce(p_name, '')) <> '' $$;
create or replace function public.link_client_id(p_name text) returns text
language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then min(id::text) end from billing_clients
   where btrim(name) = btrim(coalesce(p_name, '')) and btrim(coalesce(p_name, '')) <> '' $$;

create or replace function public.tasks_link_ids() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.assignee_id := public.link_user_id(new.assignee);
  new.reviewer_id := public.link_user_id(new.reviewer);
  new.client_id   := coalesce(public.link_client_id(new.client),
                              case when tg_op = 'UPDATE' and new.client is not distinct from old.client then old.client_id end);
  return new;
end $$;
drop trigger if exists tasks_link_ids on public.tasks;
create trigger tasks_link_ids before insert or update of assignee, reviewer, client on public.tasks
  for each row execute function public.tasks_link_ids();

create or replace function public.tpf_link_ids() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.accountant_id := public.link_user_id(new.accountant);
  return new;
end $$;
drop trigger if exists tpf_link_ids on public.taxpayer_files;
create trigger tpf_link_ids before insert or update of accountant on public.taxpayer_files
  for each row execute function public.tpf_link_ids();

-- تعبئة الكود للسجلات الموجودة (الخانات الجديدة بس)
update public.tasks set assignee_id = public.link_user_id(assignee),
                        reviewer_id = public.link_user_id(reviewer),
                        client_id   = public.link_client_id(client)
 where assignee_id is distinct from public.link_user_id(assignee)
    or reviewer_id is distinct from public.link_user_id(reviewer)
    or client_id is null;
update public.taxpayer_files set accountant_id = public.link_user_id(accountant)
 where accountant_id is distinct from public.link_user_id(accountant);

-- الأسماء اللي مش مربوطة: نوعها والاسم وعدد السجلات
create or replace function public.app_unlinked_names() returns table(kind text, name text, n bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.app_is_gm() then raise exception 'للمدير العام فقط'; end if;
  return query
    select 'المحاسب في المهام'::text, btrim(t.assignee), count(*) from tasks t
     where btrim(coalesce(t.assignee, '')) <> '' and t.assignee_id is null group by 2
    union all
    select 'المراجع في المهام', btrim(t.reviewer), count(*) from tasks t
     where btrim(coalesce(t.reviewer, '')) <> '' and t.reviewer_id is null group by 2
    union all
    select 'الممول في المهام', btrim(t.client), count(*) from tasks t
     where btrim(coalesce(t.client, '')) <> '' and t.client_id is null group by 2
    union all
    select 'المحاسب في ملفات الممولين', btrim(f.accountant), count(*) from taxpayer_files f
     where btrim(coalesce(f.accountant, '')) <> '' and f.accountant_id is null group by 2
    order by 1, 3 desc;
end $$;

revoke all on function public.app_unlinked_names() from public;
grant execute on function public.app_unlinked_names() to anon, authenticated;
grant execute on function public.link_user_id(text) to anon, authenticated;
grant execute on function public.link_client_id(text) to anon, authenticated;
