-- استكمال البيانات: خانة «غير منطبق» + ميعاد بداية وقف التقارير الناقصة
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيعدّل ولا بيمسح أي بيانات موجودة: جدول جديد + 3 دوال.
-- من غير الملف ده التنبيهات بتظهر عادي، بس «غير منطبق» مش بتشتغل والتقارير مش بتقف.

create table if not exists public.data_na (
  kind text not null,                 -- نوع السجل: task | exam | ret | client | inv ...
  rec_id text not null,
  field text not null,
  reason text not null,
  by_name text not null default '',
  at timestamptz not null default now(),
  primary key (kind, rec_id, field)
);
alter table public.data_na enable row level security;
-- مفيش سياسات ولا صلاحيات مباشرة على الجدول: القراءة والكتابة بالدوال تحت بس.
revoke all on public.data_na from anon, authenticated;

create table if not exists public.data_check_cfg (
  id int primary key default 1 check (id = 1),
  block_from date                     -- التقارير الناقصة بتقف من اليوم ده. فاضي = تنبيه بس
);
alter table public.data_check_cfg enable row level security;
revoke all on public.data_check_cfg from anon, authenticated;
-- أسبوع تنبيه من يوم تشغيل الملف، وبعده الوقف
insert into public.data_check_cfg(id, block_from)
values (1, (now() at time zone 'Africa/Cairo')::date + 7) on conflict (id) do nothing;

-- المدير العام بيشوف الكل. غيره مابيشوفش اللي يخص الماليات والمرتبات.
create or replace function public.data_check_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is null then return null; end if;
  return jsonb_build_object(
    'from', (select block_from from data_check_cfg where id = 1),
    'na', coalesce((select jsonb_agg(jsonb_build_object('k', kind, 'i', rec_id, 'f', field, 'r', reason, 'by', by_name, 'at', at) order by at desc)
                      from data_na where app_is_gm() or kind in ('task', 'exam', 'ret', 'client')), '[]'::jsonb));
end $$;

-- p_on = true: علّم «غير منطبق» بسبب. false: ارجع عنها.
-- المدير العام لأي سجل. المحاسب والمراجع لمهامهم هم بس.
create or replace function public.data_na_set(p_kind text, p_ids text[], p_field text, p_reason text, p_on boolean) returns int
language plpgsql security definer set search_path = public as $$
declare me text; n int;
begin
  if app_uid() is null then raise exception 'سجّل دخول الأول'; end if;
  select name into me from app_users where id::text = app_uid();
  if coalesce(array_length(p_ids, 1), 0) = 0 or coalesce(p_kind, '') = '' or coalesce(p_field, '') = '' then raise exception 'بيانات ناقصة'; end if;
  if not app_is_gm() then
    if p_kind not in ('task', 'exam', 'ret') or exists (
      select 1 from unnest(p_ids) x
       where not exists (select 1 from tasks t where t.id::text = x and (t.assignee = me or t.reviewer = me))) then
      raise exception 'غير مصرّح لك بهذا الإجراء';
    end if;
  end if;
  if p_on then
    if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'اكتب السبب'; end if;
    insert into data_na(kind, rec_id, field, reason, by_name)
    select distinct left(p_kind, 20), x, left(p_field, 40), left(trim(p_reason), 300), coalesce(me, '') from unnest(p_ids) x
    on conflict (kind, rec_id, field) do update set reason = excluded.reason, by_name = excluded.by_name, at = now();
  else
    delete from data_na where kind = p_kind and field = p_field and rec_id = any(p_ids);
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.data_check_from_set(p_from date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app_is_gm() then raise exception 'للمدير العام فقط'; end if;
  update data_check_cfg set block_from = p_from where id = 1;
end $$;

revoke all on function public.data_check_state() from public;
revoke all on function public.data_na_set(text, text[], text, text, boolean) from public;
revoke all on function public.data_check_from_set(date) from public;
grant execute on function public.data_check_state() to anon, authenticated;
grant execute on function public.data_na_set(text, text[], text, text, boolean) to anon, authenticated;
grant execute on function public.data_check_from_set(date) to anon, authenticated;
notify pgrst, 'reload schema';
