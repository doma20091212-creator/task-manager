-- صلاحيات الممولين: لكل موظف، لكل ممول هو مسؤول عنه، المدير العام بيحدد يشوف إيه ويعدّل إيه
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد taxpayer-files.sql و tax-position.sql و exam-data.sql و sap-check.sql.
-- آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات. لو الملفات دي اتشغّلت تاني بعده، شغّله هو كمان تاني عشان القفل يرجع.
--
-- المستويات: 0 مقفول، 1 رؤية، 2 رؤية وتعديل. اللي مش متحدد له حاجة بيفضل زي ما كان قبل الملف ده بالظبط.
-- client_id = '*' هو الأساسي لكل ممولين الموظف، وأي ممول ليه صف لوحده بيغلب الأساسي في البنود المكتوبة فيه.
-- الصلاحية بتشتغل على ممول الموظف له علاقة بيه بس: محاسبه المسؤول، أو مراجع أو منفّذ لمهمة عنده.
-- الأتعاب والمطالبات والتحصيل وكشف الحساب مش هنا عن قصد: للمدير العام بس.
do $$ begin
  if to_regclass('public.taxpayer_secrets') is null then raise exception 'شغّل ملف taxpayer-files.sql الأول'; end if;
  if to_regclass('public.tax_position_entries') is null then raise exception 'شغّل ملف tax-position.sql الأول'; end if;
  if to_regprocedure('public.exam_data_save(text,jsonb)') is null then raise exception 'شغّل ملف exam-data.sql الأول'; end if;
  if to_regprocedure('public.sap_files()') is null then raise exception 'شغّل ملف sap-check.sql الأول'; end if;
end $$;

create table if not exists public.taxpayer_perms (
  user_id text not null,
  client_id text not null,                          -- كود الممول، أو '*' للأساسي
  perms jsonb not null default '{}'::jsonb,         -- {"pos": 2, "settle": 1, ...}
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (user_id, client_id)
);
alter table public.taxpayer_perms enable row level security;
drop policy if exists tpm_gm on public.taxpayer_perms;
create policy tpm_gm on public.taxpayer_perms for select using (public.app_is_gm());
grant select on public.taxpayer_perms to anon, authenticated;      -- الكتابة من الدالة tpm_save بس

-- البنود وأعلى مستوى لكل بند
create or replace function public.tpm_max(p_key text) returns int language sql immutable as $$
  select case when p_key in ('pos', 'settle', 'req', 'cycle', 'amt', 'sap', 'file', 'sapw', 'einv', 'tok') then 2
              when p_key in ('sess', 'ob', 'tasks') then 1 end $$;
-- البنود اللي أساسها للمحاسب المسؤول بس: المراجع أو صاحب مهمة بياخدها لو اتفتحت له على الممول نفسه
create or replace function public.tpm_acc_key(p_key text) returns boolean language sql immutable as $$
  select p_key in ('sap', 'file', 'sapw', 'einv', 'tok', 'tasks') $$;

create or replace function public.tpm_is_acc(p_user text, p_client text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from taxpayer_files f join app_users u on u.id::text = p_user
                  where f.client_id::text = p_client and btrim(coalesce(f.accountant, '')) <> '' and btrim(f.accountant) = btrim(u.name)) $$;
create or replace function public.tpm_is_task(p_user text, p_client text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from billing_clients b join tasks t on t.client = b.name join app_users u on u.id::text = p_user
                  where b.id::text = p_client and (t.assignee = u.name or t.reviewer = u.name)) $$;

-- المستوى المتحدد للمستخدم الحالي على البند، أو null = زي النظام القديم
create or replace function public.tpm_lvl(p_client text, p_key text) returns int
language plpgsql stable security definer set search_path = public as $$
declare uid text := public.app_uid()::text; own int; base int; acc boolean;
begin
  if uid is null or p_client is null or coalesce(public.app_is_gm(), false) then return null; end if;
  select max((perms->>p_key)::int) filter (where client_id = p_client), max((perms->>p_key)::int) filter (where client_id = '*')
    into own, base from taxpayer_perms where user_id = uid and client_id in (p_client, '*');
  if own is null and base is null then return null; end if;
  acc := public.tpm_is_acc(uid, p_client);
  if not acc and own is null and public.tpm_acc_key(p_key) then return null; end if;
  if not acc and not public.tpm_is_task(uid, p_client) then return null; end if;
  return coalesce(own, base);
end $$;
create or replace function public.tpm_cid(p_name text) returns text
language sql stable security definer set search_path = public as $$ select id::text from billing_clients where name = p_name order by id::text limit 1 $$;

-- ───── الموقف الضريبي والتسوية ─────
-- «سقطت بالتقادم» بتتشاف كمان لصاحب «الفحوصات المطلوبة»، لأنها بتشيل السنة من المطلوب
create or replace function public.tpm_pos_ok(p_name text, p_kind text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare c text; pos int; stl int; old int;
begin
  if coalesce(public.app_is_gm(), false) then return true; end if;
  if p_write and p_kind = 'late_override' then return false; end if;
  c := public.tpm_cid(p_name); pos := public.tpm_lvl(c, 'pos'); stl := public.tpm_lvl(c, 'settle');
  if pos is null or stl is null then
    old := case when public.tax_pos_mine(p_name) then 2 else 0 end; pos := coalesce(pos, old); stl := coalesce(stl, old);
  end if;
  if p_write then return pos = 2 or (pos = 1 and stl = 2 and p_kind in ('payment', 'other')); end if;
  return pos >= 1 or (p_kind = 'prescribed' and coalesce(public.tpm_lvl(c, 'req'), case when public.exam_prep_mine(c) then 2 else 0 end) >= 1);
end $$;
drop policy if exists tpe_read on public.tax_position_entries;
drop policy if exists tpe_write on public.tax_position_entries;
drop policy if exists tpe_edit on public.tax_position_entries;
drop policy if exists tpe_del on public.tax_position_entries;
create policy tpe_read on public.tax_position_entries for select using (public.tpm_pos_ok(client_name, kind, false));
create policy tpe_write on public.tax_position_entries for insert with check (public.tpm_pos_ok(client_name, kind, true));
create policy tpe_edit on public.tax_position_entries for update using (public.tpm_pos_ok(client_name, kind, true)) with check (public.tpm_pos_ok(client_name, kind, true));
create policy tpe_del on public.tax_position_entries for delete using (public.tpm_pos_ok(client_name, kind, true));

-- ───── الفحوصات المطلوبة وبيانات الفحص ─────
create or replace function public.tpm_file_lvl(p_client text) returns int
language sql stable security definer set search_path = public as $$
  select case when public.app_is_gm() then 2 else coalesce(public.tpm_lvl(p_client, 'file'),
    case when public.tpm_is_acc(public.app_uid()::text, p_client) then 2 else 0 end) end $$;
create or replace function public.tpm_file_edit(p_client text) returns boolean
language sql stable security definer set search_path = public as $$ select public.tpm_file_lvl(p_client) >= 2 $$;
create or replace function public.tpm_req_ok(p_client text, p_write boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.tpm_lvl(p_client, 'req'), case when public.exam_prep_mine(p_client) then 2 else 0 end) >= case when p_write then 2 else 1 end
      or (not p_write and public.tpm_file_lvl(p_client) >= 1) $$;
drop policy if exists exp_read on public.exam_prep;
drop policy if exists exp_ins on public.exam_prep;
drop policy if exists exp_upd on public.exam_prep;
create policy exp_read on public.exam_prep for select using (public.tpm_req_ok(client_id, false));
create policy exp_ins on public.exam_prep for insert with check (public.tpm_req_ok(client_id, true));
create policy exp_upd on public.exam_prep for update using (public.tpm_req_ok(client_id, true)) with check (public.tpm_req_ok(client_id, true));

-- آخر سنة فحص وبيانات الفحص: بصلاحية «ملف الممول» بدل المحاسب المسؤول. بنبدّل الشرط بس جوه الدالتين الموجودين
do $$ declare fn regprocedure; src text; arg text; was text := 'public.tpf_mine(f.accountant)'; begin
  foreach fn in array array['public.exam_prep_guard()'::regprocedure, 'public.exam_data_save(text,jsonb)'::regprocedure] loop
    src := pg_get_functiondef(fn); arg := case when fn = 'public.exam_prep_guard()'::regprocedure then 'new.client_id' else 'p_client_id' end;
    continue when position('tpm_file_edit' in src) > 0;
    if position(was in src) = 0 then raise exception 'شغّل آخر نسخة من exam-data.sql الأول (%)', fn; end if;
    execute replace(src, was, 'public.tpm_file_edit(' || arg || ')');
  end loop;
end $$;

-- ───── ملف الممول وبيانات الدخول ─────
create or replace function public.tpm_sec_lvl(p_file text, p_key text) returns int
language sql stable security definer set search_path = public as $$
  select case when public.app_is_gm() then 2 else coalesce((
    select coalesce(public.tpm_lvl(f.client_id::text, p_key), case when public.tpf_mine(f.accountant) then case when p_key = 'einv' then 1 else 2 end else 0 end)
      from taxpayer_files f where f.id = p_file), 0) end $$;
create or replace function public.tpm_sec_can(p_file text, p_min int, p_all boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_all then least(public.tpm_sec_lvl(p_file, 'sapw'), public.tpm_sec_lvl(p_file, 'einv'), public.tpm_sec_lvl(p_file, 'tok'))
              else greatest(public.tpm_sec_lvl(p_file, 'sapw'), public.tpm_sec_lvl(p_file, 'einv'), public.tpm_sec_lvl(p_file, 'tok')) end >= p_min $$;

drop policy if exists tpf_read on public.taxpayer_files;
create policy tpf_read on public.taxpayer_files for select using (public.app_is_gm() or public.tpm_file_lvl(client_id::text) >= 1
  or (client_id is null and public.tpf_mine(accountant)) or public.tpm_sec_can(id, 1, false));
-- الصف كامل بيتقري لو البنود التلاتة مفتوحين. لو بند مقفول بيتقري من tps_mine والبند المقفول بيرجع فاضي
drop policy if exists tps_read on public.taxpayer_secrets;
drop policy if exists tps_ins on public.taxpayer_secrets;
drop policy if exists tps_upd on public.taxpayer_secrets;
create policy tps_read on public.taxpayer_secrets for select using (public.tpm_sec_can(file_id, 1, true));
create policy tps_ins on public.taxpayer_secrets for insert with check (public.tpm_sec_can(file_id, 2, false));
create policy tps_upd on public.taxpayer_secrets for update using (public.tpm_sec_can(file_id, 2, false)) with check (public.tpm_sec_can(file_id, 2, false));

-- التعديل للباسوردات بس، وكل باسورد بصلاحية بنده. اليوزرات للمدير العام
create or replace function public.tps_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare o public.taxpayer_secrets%rowtype;
begin
  if public.app_is_gm() then return new; end if;
  if tg_op = 'UPDATE' then
    o := old; if new.file_id is distinct from old.file_id then raise exception 'مينفعش تنقل بيانات الدخول لممول تاني'; end if;
  end if;
  if nullif(new.sap_user, '') is distinct from nullif(o.sap_user, '') or nullif(new.einv_user, '') is distinct from nullif(o.einv_user, '') then
    raise exception 'اليوزر يعدّله المدير العام بس';
  end if;
  if nullif(new.sap_pass, '') is distinct from nullif(o.sap_pass, '') and public.tpm_sec_lvl(new.file_id, 'sapw') < 2 then raise exception 'مش مسموح لك تعدّل باسورد منظومة الساب'; end if;
  if nullif(new.einv_pass, '') is distinct from nullif(o.einv_pass, '') and public.tpm_sec_lvl(new.file_id, 'einv') < 2 then raise exception 'مش مسموح لك تعدّل باسورد الفاتورة الإلكترونية'; end if;
  if nullif(new.token_pass, '') is distinct from nullif(o.token_pass, '') and public.tpm_sec_lvl(new.file_id, 'tok') < 2 then raise exception 'مش مسموح لك تعدّل باسورد التوكن'; end if;
  return new;
end $$;

create or replace function public.tps_mine() returns table (file_id text, sap_user text, sap_pass text, einv_user text, einv_pass text, token_pass text)
language sql stable security definer set search_path = public as $$
  select s.file_id, case when l.a >= 1 then s.sap_user end, case when l.a >= 1 then s.sap_pass end,
         case when l.b >= 1 then s.einv_user end, case when l.b >= 1 then s.einv_pass end, case when l.c >= 1 then s.token_pass end
    from taxpayer_secrets s, lateral (select public.tpm_sec_lvl(s.file_id, 'sapw') a, public.tpm_sec_lvl(s.file_id, 'einv') b, public.tpm_sec_lvl(s.file_id, 'tok') c) l
   where public.app_uid() is not null and greatest(l.a, l.b, l.c) >= 1 $$;
-- بيحفظ الخانات المبعوتة بس، والباقي بيفضل زي ما هو. المنع نفسه في tps_guard
create or replace function public.tps_save(p_file text, p_row jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me text;
begin
  if public.app_uid() is null or not coalesce(public.tpm_sec_can(p_file, 2, false), false) then raise exception 'مش مسموح لك تعدّل بيانات الدخول'; end if;
  select name into me from app_users where id::text = public.app_uid()::text;
  update taxpayer_secrets s set
    sap_user = case when p_row ? 'sap_user' then nullif(btrim(p_row->>'sap_user'), '') else s.sap_user end,
    sap_pass = case when p_row ? 'sap_pass' then nullif(btrim(p_row->>'sap_pass'), '') else s.sap_pass end,
    einv_user = case when p_row ? 'einv_user' then nullif(btrim(p_row->>'einv_user'), '') else s.einv_user end,
    einv_pass = case when p_row ? 'einv_pass' then nullif(btrim(p_row->>'einv_pass'), '') else s.einv_pass end,
    token_pass = case when p_row ? 'token_pass' then nullif(btrim(p_row->>'token_pass'), '') else s.token_pass end,
    updated_by = me, updated_at = now() where s.file_id = p_file;
  if not found then
    insert into taxpayer_secrets(file_id, sap_user, sap_pass, einv_user, einv_pass, token_pass, updated_by, updated_at)
    values (p_file, nullif(btrim(p_row->>'sap_user'), ''), nullif(btrim(p_row->>'sap_pass'), ''), nullif(btrim(p_row->>'einv_user'), ''),
            nullif(btrim(p_row->>'einv_pass'), ''), nullif(btrim(p_row->>'token_pass'), ''), me, now());
  end if;
end $$;

-- ───── متابعة منظومة الساب ─────
create or replace function public.tpm_sap_lvl(p_file text, p_key text) returns int
language sql stable security definer set search_path = public as $$
  select case when public.app_is_gm() then 2 else coalesce((
    select coalesce(public.tpm_lvl(f.client_id::text, p_key), case when public.sap_all() or public.tpf_mine(f.accountant) then 2 else 0 end)
      from taxpayer_files f where f.id = p_file), 0) end $$;
create or replace function public.sap_file_ok(p_file text) returns boolean
language sql stable security definer set search_path = public as $$ select public.tpm_sap_lvl(p_file, 'sap') >= 1 $$;
create or replace function public.sap_file_edit(p_file text) returns boolean
language sql stable security definer set search_path = public as $$ select public.tpm_sap_lvl(p_file, 'sap') >= 2 $$;
create or replace function public.sap_files() returns table (id text, code text, name text, task_name text, accountant text, sap_user text, sap_pass text)
language sql stable security definer set search_path = public as $$
  select f.id, f.code, f.approved_name, f.task_name, f.accountant, case when l.p >= 1 then s.sap_user end, case when l.p >= 1 then s.sap_pass end
    from taxpayer_files f left join taxpayer_secrets s on s.file_id = f.id, lateral (select public.tpm_sap_lvl(f.id, 'sapw') p) l
   where btrim(coalesce(f.file_status, '')) = 'مستمر' and public.sap_file_ok(f.id)
   order by f.serial, f.id $$;
drop policy if exists sapi_ins on public.sap_check_items;
drop policy if exists sapi_upd on public.sap_check_items;
drop policy if exists sapi_del on public.sap_check_items;
create policy sapi_ins on public.sap_check_items for insert with check (public.sap_file_edit(file_id));
create policy sapi_upd on public.sap_check_items for update using (public.sap_file_edit(file_id)) with check (public.sap_file_edit(file_id));
create policy sapi_del on public.sap_check_items for delete using (public.sap_file_edit(file_id));

-- ───── الحفظ على المهام: ورقة العمل والتقرير والمستندات، ومبالغ الإقرارات ─────
create or replace function public.tpm_tasks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb := to_jsonb(new); o jsonb := to_jsonb(old); c text; k text; hit boolean := false;
begin
  if public.app_uid() is null or coalesce(public.app_is_gm(), false) then return new; end if;
  c := public.tpm_cid(new.client);
  if n->'tax_data' is distinct from o->'tax_data' and public.tpm_lvl(c, 'amt') < 2 then
    raise exception 'مبالغ الإقرارات والسداد للممول ده مقفولة عليك. اطلب من المدير العام يفتحها'; end if;
  foreach k in array array['ws', 'report', 'result', 'sent'] loop hit := hit or n->'exam'->k is distinct from o->'exam'->k; end loop;
  if hit and public.tpm_lvl(c, 'cycle') < 2 then raise exception 'دورة الفحص للممول ده مقفولة عليك. اطلب من المدير العام يفتحها'; end if;
  return new;
end $$;
drop trigger if exists tpm_tasks_guard on public.tasks;
create trigger tpm_tasks_guard before update on public.tasks for each row execute function public.tpm_tasks_guard();

-- المحاسب المسؤول اتغيّر: اللي كان مفتوح للمحاسب القديم على الممول ده بصفته محاسبه بيتشال
create or replace function public.tpm_acc_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.client_id is null or (btrim(coalesce(new.accountant, '')) = btrim(coalesce(old.accountant, '')) and new.client_id is not distinct from old.client_id) then return null; end if;
  update taxpayer_perms p set perms = p.perms - array['sap', 'file', 'sapw', 'einv', 'tok', 'tasks'] from app_users u
   where p.user_id = u.id::text and btrim(u.name) = btrim(coalesce(old.accountant, '')) and p.client_id = old.client_id::text;
  delete from taxpayer_perms where perms = '{}'::jsonb and client_id = old.client_id::text;
  return null;
end $$;
drop trigger if exists tpm_acc_changed on public.taxpayer_files;
create trigger tpm_acc_changed after update on public.taxpayer_files for each row execute function public.tpm_acc_changed();

-- ───── القراءة والحفظ من البرنامج ─────
-- ممولين الموظف وعلاقته بكل ممول والمتحدد له. الموظف بيقرا بتاعه هو بس
create or replace function public.tpm_list(p_user text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid text := public.app_uid()::text; nm text; r jsonb;
begin
  if uid is null then raise exception 'سجّل دخولك الأول'; end if;
  if p_user is not null and p_user <> uid and not coalesce(public.app_is_gm(), false) then raise exception 'صلاحيات الممولين للمدير العام بس'; end if;
  uid := coalesce(p_user, uid);
  select name into nm from app_users where id::text = uid; if nm is null then raise exception 'الموظف مش موجود'; end if;
  with a as (select distinct f.client_id::text id from taxpayer_files f where f.client_id is not null and btrim(coalesce(f.accountant, '')) <> '' and btrim(f.accountant) = btrim(nm)),
       t as (select client, bool_or(assignee = nm) k, bool_or(reviewer = nm) v from tasks where assignee = nm or reviewer = nm group by client)
  select jsonb_build_object('base', coalesce((select perms from taxpayer_perms where user_id = uid and client_id = '*'), '{}'::jsonb),
    'rows', coalesce(jsonb_agg(jsonb_build_object('id', b.id::text, 'name', b.name, 'acc', a.id is not null, 'task', coalesce(t.k, false), 'rev', coalesce(t.v, false),
      'p', coalesce(p.perms, '{}'::jsonb)) order by b.name), '[]'::jsonb)) into r
    from billing_clients b left join a on a.id = b.id::text left join t on t.client = b.name
    left join taxpayer_perms p on p.user_id = uid and p.client_id = b.id::text
   where a.id is not null or t.client is not null;
  return r;
end $$;

-- p_rows = [{"id": "*" أو كود الممول, "p": {"pos": 2}}]: كل المتحدد للموظف بيتبدل باللي مبعوت
create or replace function public.tpm_save(p_user text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text; x jsonb; k text; v jsonb;
begin
  if not coalesce(public.app_is_gm(), false) then raise exception 'صلاحيات الممولين للمدير العام بس'; end if;
  if not exists (select 1 from app_users where id::text = p_user and not coalesce(is_gm, false)) then raise exception 'اختار موظف'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'بيانات مش مفهومة'; end if;
  select name into me from app_users where id::text = public.app_uid()::text;
  delete from taxpayer_perms where user_id = p_user;
  for x in select * from jsonb_array_elements(p_rows) loop
    if x->>'id' is distinct from '*' and not exists (select 1 from billing_clients where id::text = x->>'id') then raise exception 'ممول مش موجود'; end if;
    for k, v in select * from jsonb_each(coalesce(x->'p', '{}'::jsonb)) loop
      if public.tpm_max(k) is null then raise exception 'بند مش معروف: %', k; end if;
      if v::text !~ '^[0-2]$' or v::text::int > public.tpm_max(k) then raise exception 'مستوى مش صحيح: % = %', k, v; end if;
    end loop;
    if coalesce(x->'p', '{}'::jsonb) <> '{}'::jsonb then
      insert into taxpayer_perms(user_id, client_id, perms, updated_by) values (p_user, x->>'id', x->'p', me);
    end if;
  end loop;
  return public.tpm_list(p_user);
end $$;

do $$ declare f text; begin
  foreach f in array array['tpm_is_acc(text,text)', 'tpm_is_task(text,text)', 'tpm_list(text)', 'tpm_save(text,jsonb)', 'tps_mine()', 'tps_save(text,jsonb)'] loop
    execute 'revoke all on function public.' || f || ' from public';
  end loop;
  foreach f in array array['tpm_max(text)', 'tpm_acc_key(text)', 'tpm_lvl(text,text)', 'tpm_cid(text)', 'tpm_pos_ok(text,text,boolean)', 'tpm_file_lvl(text)', 'tpm_file_edit(text)', 'tpm_req_ok(text,boolean)',
    'tpm_sec_lvl(text,text)', 'tpm_sec_can(text,int,boolean)', 'tpm_sap_lvl(text,text)', 'sap_file_ok(text)', 'sap_file_edit(text)', 'sap_files()',
    'tpm_list(text)', 'tpm_save(text,jsonb)', 'tps_mine()', 'tps_save(text,jsonb)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;
notify pgrst, 'reload schema';
