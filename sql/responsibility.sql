-- توزيع المسؤولية: مسؤول «الأرشيف وبيانات الممول الإلكترونية»، ومسؤول الالتزامات الضريبية، والمراجع، ومراحل الفحص الأربعة
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد taxpayer-perms.sql و required-exams.sql و obligations.sql. آمن لو اتشغّل أكتر من مرة.
-- لو taxpayer-perms.sql اتشغّل تاني بعده، شغّل الملف ده كمان تاني.
--
-- المهام المفتوحة والفحوصات والإقرارات الموجودة مابتتغيّرش خالص. التوزيع بيمشي على المهام الجديدة بس.
-- client_id = '*' هو الشخص الأساسي لكل الممولين، وأي ممول ليه صف لوحده بيغلب الأساسي.
do $$ begin
  if to_regprocedure('public.tpm_file_lvl(text)') is null then raise exception 'شغّل ملف taxpayer-perms.sql الأول'; end if;
  if to_regclass('public.exam_prep') is null then raise exception 'شغّل ملف required-exams.sql الأول'; end if;
  if to_regclass('public.tax_obligations') is null then raise exception 'شغّل ملف obligations.sql الأول'; end if;
end $$;
alter table public.taxpayer_files add column if not exists reviewer text;

create table if not exists public.resp_roles (
  client_id text not null,                          -- كود الممول، أو '*' للأساسي
  role text not null check (role in ('edata', 'edata_alt', 'ob', 'rev')),
  user_id text not null,
  pw int not null default 0 check (pw between 0 and 2),   -- edata الأساسي بس: باسوردات الممولين 0 مقفولة، 1 رؤية، 2 رؤية وتعديل
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (client_id, role),
  check (client_id = '*' or role in ('edata', 'ob'))      -- المراجع لكل ممول في taxpayer_files.reviewer
);
alter table public.resp_roles enable row level security;
drop policy if exists resp_gm on public.resp_roles;
create policy resp_gm on public.resp_roles for select using (public.app_is_gm());
grant select on public.resp_roles to anon, authenticated;       -- القراءة من resp_list والكتابة من resp_save بس

-- أول مرة بس: الأسماء اللي حددها المدير العام. لو اسم مش موجود بالظبط بيتساب فاضي ويتحدد من الشاشة
do $$ declare rv text; first_time boolean := not exists (select 1 from public.resp_roles); begin
  if not first_time then return; end if;
  insert into public.resp_roles(client_id, role, user_id, updated_by)
  select '*', x.role, min(u.id::text), 'أول تشغيل' from (values ('edata', 'سلمي ايهاب'), ('ob', 'بثينة عبد العزيز'), ('rev', 'حمادة احمد علي')) x(role, nm)
    join public.app_users u on btrim(u.name) = x.nm and u.status = 'approved' group by x.role having count(*) = 1;
  select btrim(u.name) into rv from public.resp_roles r join public.app_users u on u.id::text = r.user_id where r.client_id = '*' and r.role = 'rev';
  if rv is not null then      -- الشخص الواحد مايبقاش محاسب ومراجع: الممولين اللي هو محاسبهم مراجعهم المدير العام
    update public.taxpayer_files set reviewer = rv where btrim(coalesce(accountant, '')) <> rv and btrim(coalesce(reviewer, '')) <> rv;
    update public.taxpayer_files set reviewer = coalesce((select min(name) from public.app_users where is_gm and status = 'approved' and btrim(name) <> rv having count(*) = 1), '')
     where btrim(coalesce(accountant, '')) = rv;
  end if;
end $$;

create or replace function public.resp_who(p_client text, p_role text) returns text
language sql stable security definer set search_path = public as $$
  select r.user_id from resp_roles r join app_users u on u.id::text = r.user_id and u.status = 'approved'
   where r.role = p_role and r.client_id in (p_client, '*') order by r.client_id = '*' limit 1 $$;
create or replace function public.resp_name(p_client text, p_role text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name from app_users where id::text = public.resp_who(p_client, p_role)), '') $$;
-- مراجع الممول، وإلا المراجع الأساسي. ومش بيرجع نفس اسم المحاسب
create or replace function public.resp_reviewer(p_client text, p_acc text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select n from (select 1 o, btrim(f.reviewer) n from taxpayer_files f where f.client_id::text = p_client
                                  union all select 2, public.resp_name('*', 'rev')) x
                    where coalesce(n, '') <> '' and n <> btrim(coalesce(p_acc, '')) and exists (select 1 from app_users u where u.name = n and u.status = 'approved') order by o limit 1), '') $$;

-- ───── الصلاحيات ماشية مع الدور ─────
create or replace function public.resp_lvl(p_user text, p_client text, p_key text) returns int
language plpgsql stable security definer set search_path = public as $$
declare v int; b int; mine boolean;
begin
  if p_key in ('ob', 'amt') then
    return case when public.resp_who(p_client, 'ob') = p_user then public.tpm_max(p_key) end; end if;
  if p_key not in ('file', 'sap', 'sapw', 'einv', 'tok') then return null; end if;
  mine := coalesce(public.resp_who(p_client, 'edata') = p_user, false) or coalesce(public.resp_who('*', 'edata_alt') = p_user, false);
  if not mine then return null; end if;
  v := case when p_key in ('file', 'sap') then 2 else (select nullif(pw, 0) from resp_roles where client_id = '*' and role = 'edata') end;
  if v is null or not public.tpm_is_acc(p_user, p_client) then return v; end if;
  select (perms->>p_key)::int into b from taxpayer_perms where user_id = p_user and client_id = '*';     -- هو كمان المحاسب المسؤول: الأعلى من الاتنين
  return greatest(v, coalesce(b, case when p_key = 'einv' then 1 else 2 end));
end $$;

-- زي taxpayer-perms.sql بالظبط، وزيادة عليها الدور: المتحدد على الممول نفسه، ثم الدور، ثم الأساسي
create or replace function public.tpm_lvl(p_client text, p_key text) returns int
language plpgsql stable security definer set search_path = public as $$
declare uid text := public.app_uid()::text; own int; base int; acc boolean; r int;
begin
  if uid is null or p_client is null or coalesce(public.app_is_gm(), false) then return null; end if;
  select max((perms->>p_key)::int) filter (where client_id = p_client), max((perms->>p_key)::int) filter (where client_id = '*')
    into own, base from taxpayer_perms where user_id = uid and client_id in (p_client, '*');
  r := public.resp_lvl(uid, p_client, p_key);
  if r is not null then return coalesce(own, r); end if;
  if own is null and base is null then return null; end if;
  acc := public.tpm_is_acc(uid, p_client);
  if not acc and own is null and public.tpm_acc_key(p_key) then return null; end if;
  if not acc and not public.tpm_is_task(uid, p_client) and public.resp_who(p_client, 'edata') is distinct from uid
     and public.resp_who('*', 'edata_alt') is distinct from uid and public.resp_who(p_client, 'ob') is distinct from uid then return null; end if;
  if not acc and own is null and not public.tpm_is_task(uid, p_client) then return null; end if;
  return coalesce(own, base);
end $$;

create or replace function public.tpm_list(p_user text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid text := public.app_uid()::text; nm text; r jsonb;
begin
  if uid is null then raise exception 'سجّل دخولك الأول'; end if;
  if p_user is not null and p_user <> uid and not coalesce(public.app_is_gm(), false) then raise exception 'صلاحيات الممولين للمدير العام بس'; end if;
  uid := coalesce(p_user, uid);
  select name into nm from app_users where id::text = uid; if nm is null then raise exception 'الموظف مش موجود'; end if;
  with a as (select distinct f.client_id::text id from taxpayer_files f where f.client_id is not null and btrim(coalesce(f.accountant, '')) <> '' and btrim(f.accountant) = btrim(nm)),
       t as (select client, bool_or(assignee = nm) k, bool_or(reviewer = nm) v from tasks where assignee = nm or reviewer = nm group by client),
       w as (select b.id::text id, coalesce(jsonb_object_agg(k.k, l.v) filter (where l.v is not null), '{}'::jsonb) r
               from billing_clients b cross join unnest(array['file', 'sap', 'sapw', 'einv', 'tok', 'ob', 'amt']) k(k), lateral (select public.resp_lvl(uid, b.id::text, k.k) v) l
              where exists (select 1 from resp_roles where user_id = uid) group by b.id)
  select jsonb_build_object('base', coalesce((select perms from taxpayer_perms where user_id = uid and client_id = '*'), '{}'::jsonb),
    'rows', coalesce(jsonb_agg(jsonb_build_object('id', b.id::text, 'name', b.name, 'acc', a.id is not null, 'task', coalesce(t.k, false), 'rev', coalesce(t.v, false),
      'p', coalesce(p.perms, '{}'::jsonb), 'r', coalesce(w.r, '{}'::jsonb)) order by b.name), '[]'::jsonb)) into r
    from billing_clients b left join a on a.id = b.id::text left join t on t.client = b.name left join w on w.id = b.id::text
    left join taxpayer_perms p on p.user_id = uid and p.client_id = b.id::text
   where a.id is not null or t.client is not null or coalesce(w.r, '{}'::jsonb) <> '{}'::jsonb;
  return r;
end $$;

-- ───── القراءة والحفظ من شاشة «توزيع المسؤولية» ─────
-- الأسماء بس: بتظهر لكل الموظفين عشان يعرفوا مين مسؤول عن إيه، وتتملي لوحدها في المهمة الجديدة
create or replace function public.resp_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.app_uid() is null then raise exception 'سجّل دخولك الأول'; end if;
  return jsonb_build_object(
    'roles', coalesce((select jsonb_agg(jsonb_build_object('id', client_id, 'role', role, 'user', user_id)) from resp_roles), '[]'::jsonb),
    'pw', coalesce((select pw from resp_roles where client_id = '*' and role = 'edata'), 0),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', f.client_id, 'acc', btrim(coalesce(f.accountant, '')), 'rev', btrim(coalesce(f.reviewer, '')))) from taxpayer_files f where f.client_id is not null), '[]'::jsonb));
end $$;

-- p = {"office": {"edata": كود الموظف, "edata_alt": , "ob": , "rev": , "pw": 0}, "rows": [{"id": كود الممول, "acc": الاسم, "rev": الاسم, "edata": كود أو '', "ob": كود أو ''}]}
-- بيغيّر المبعوت بس، ومش بيلمس أي مهمة. الإقرارات والالتزامات اللي كانت على الشخص القديم بتروح للجديد من المهمة الجاية
create or replace function public.resp_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text; k text; v text; x jsonb; c record; old_rev text; new_rev text; was jsonb; a text; b text;
begin
  if not coalesce(public.app_is_gm(), false) then raise exception 'توزيع المسؤولية للمدير العام بس'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'بيانات مش مفهومة'; end if;
  select name into me from app_users where id::text = public.app_uid()::text;
  select coalesce(jsonb_object_agg(id::text, public.resp_name(id::text, 'ob')), '{}'::jsonb) into was from billing_clients;
  old_rev := public.resp_name('*', 'rev');

  for k, v in select key, btrim(coalesce(value, '')) from jsonb_each_text(coalesce(p->'office', '{}'::jsonb)) loop
    if k = 'pw' then continue; end if;
    if k not in ('edata', 'edata_alt', 'ob', 'rev') then raise exception 'دور مش معروف: %', k; end if;
    if v = '' then delete from resp_roles where client_id = '*' and role = k; continue; end if;
    if not exists (select 1 from app_users where id::text = v and status = 'approved') then raise exception 'الموظف مش موجود'; end if;
    insert into resp_roles(client_id, role, user_id, updated_by) values ('*', k, v, me)
      on conflict (client_id, role) do update set user_id = excluded.user_id, updated_by = excluded.updated_by, updated_at = now(),
        pw = case when resp_roles.user_id = excluded.user_id then resp_roles.pw else 0 end;      -- شخص جديد: الباسوردات بتبدأ مقفولة
  end loop;
  if p->'office' ? 'pw' then
    if (p->'office'->>'pw') !~ '^[0-2]$' then raise exception 'مستوى مش صحيح'; end if;
    update resp_roles set pw = (p->'office'->>'pw')::int, updated_by = me, updated_at = now() where client_id = '*' and role = 'edata';
  end if;
  if exists (select 1 from resp_roles x join resp_roles y on x.user_id = y.user_id where x.role = 'edata_alt' and y.role = 'edata' and y.client_id = '*') then
    raise exception 'البديل لازم يكون شخص تاني'; end if;

  new_rev := public.resp_name('*', 'rev');
  if new_rev <> '' and new_rev <> old_rev then
    update taxpayer_files set reviewer = new_rev, updated_by = me, updated_at = now()
     where btrim(coalesce(reviewer, '')) in ('', old_rev) and btrim(coalesce(accountant, '')) <> new_rev;
  end if;

  for x in select * from jsonb_array_elements(coalesce(p->'rows', '[]'::jsonb)) loop
    if not exists (select 1 from billing_clients where id::text = x->>'id') then raise exception 'ممول مش موجود'; end if;
    foreach k in array array['edata', 'ob'] loop
      continue when not x ? k;
      v := btrim(coalesce(x->>k, ''));
      if v = '' then delete from resp_roles where client_id = x->>'id' and role = k; continue; end if;
      if not exists (select 1 from app_users where id::text = v and status = 'approved') then raise exception 'الموظف مش موجود'; end if;
      insert into resp_roles(client_id, role, user_id, updated_by) values (x->>'id', k, v, me)
        on conflict (client_id, role) do update set user_id = excluded.user_id, updated_by = excluded.updated_by, updated_at = now();
    end loop;
    if x ? 'acc' or x ? 'rev' then
      select btrim(coalesce(x->>'acc', accountant, '')), btrim(coalesce(x->>'rev', reviewer, '')) into a, b from taxpayer_files where client_id::text = x->>'id' for update;
      if not found then raise exception 'الممول ده لسه مالوش ملف في دليل الحسابات'; end if;
      foreach v in array array[a, b] loop
        if v <> '' and not exists (select 1 from app_users where name = v) then raise exception 'الموظف مش موجود: %', v; end if; end loop;
      if a <> '' and a = b then raise exception 'المراجع لازم يكون شخص تاني غير المحاسب المسؤول'; end if;
      update taxpayer_files set accountant = nullif(a, ''), reviewer = b, updated_by = me, updated_at = now() where client_id::text = x->>'id';
    end if;
  end loop;

  -- اللي كان متسجل على الشخص القديم في الإقرارات والالتزامات (مش المهام) بيروح للجديد
  for c in select id::text id, was->>(id::text) o, public.resp_name(id::text, 'ob') n from billing_clients loop
    continue when c.o = '' or c.n = '' or c.o = c.n;
    update tax_assignments set accountant = c.n where client_id = c.id and accountant = c.o and coalesce(reviewer, '') <> c.n;
    update tax_obligations set accountant = c.n where client_id = c.id and accountant = c.o and coalesce(reviewer, '') <> c.n;
  end loop;
  if new_rev <> '' and old_rev <> '' and new_rev <> old_rev then
    update tax_assignments set reviewer = new_rev where reviewer = old_rev and coalesce(accountant, '') <> new_rev;
    update tax_obligations set reviewer = new_rev where reviewer = old_rev and coalesce(accountant, '') <> new_rev;
  end if;
  return public.resp_list();
end $$;

-- ───── الإقرارات والالتزامات الجديدة اللي نازلة من غير محاسب ─────
create or replace function public.resp_fill() returns trigger
language plpgsql security definer set search_path = public as $$
declare c text := coalesce(nullif(new.tax_client_id::text, ''), new.oblig->>'client_id');
begin
  if (coalesce(new.tax_kind, '') = '' and new.oblig is null) or c is null then return new; end if;
  if btrim(coalesce(new.assignee, '')) = '' then new.assignee := public.resp_name(c, 'ob'); end if;
  if btrim(coalesce(new.reviewer, '')) = '' and new.assignee <> '' then new.reviewer := public.resp_reviewer(c, new.assignee); end if;
  return new;
end $$;
drop trigger if exists resp_fill on public.tasks;
create trigger resp_fill before insert on public.tasks for each row execute function public.resp_fill();

-- ───── مراحل الفحص الأربعة: exam.people = {"main": [المحاسب، المراجع], "comm": [...]} ─────
-- المرحلة اللي مش مكتوبة على main. الفحص اللي ملهوش people بيمشي زي ما هو من غير أي تغيير.
create or replace function public.exam_part(e jsonb) returns text language sql immutable as $$
  select case when coalesce(e->'ws'->>'done', '') <> '' or coalesce(e->'ws'->>'ended', '') <> '' then 'paper'
    when coalesce(e->>'status', '') not in ('', 'docs', 'optional') then 'comm'
    when e->>'status' = 'optional' or coalesce(e->'sent'->>'date', '') <> '' or coalesce(e->'notice'->>'started', 'false') not in ('', 'false') then 'office'
    when jsonb_typeof(e->'docreq') = 'object' or jsonb_typeof(e->'notice') = 'object' or e->>'status' = 'docs' then 'docs'
    else 'office' end $$;

create or replace function public.exam_people_keep() returns trigger
language plpgsql security definer set search_path = public as $$
declare p jsonb; k text;
begin
  if pg_trigger_depth() > 1 or jsonb_typeof(new.exam) is distinct from 'object' then return new; end if;
  if public.app_uid() is not null and not coalesce(public.app_is_gm(), false) and new.exam->'people' is distinct from old.exam->'people' then      -- التوزيع للمدير العام بس
    new.exam := case when old.exam ? 'people' then new.exam || jsonb_build_object('people', old.exam->'people') else new.exam - 'people' end;
  end if;
  p := new.exam->'people';
  if jsonb_typeof(p) = 'object' and p is not distinct from old.exam->'people' and (new.assignee is distinct from old.assignee or new.reviewer is distinct from old.reviewer) then
    k := public.exam_part(old.exam);                     -- المدير العام غيّر المحاسب أو المراجع من فورم المهمة: التوزيع بيتعدّل معاه
    if not p ? k then k := 'main'; end if;
    new.exam := new.exam || jsonb_build_object('people', p || jsonb_build_object(k, jsonb_build_array(coalesce(new.assignee, ''), coalesce(new.reviewer, ''))));
  end if;
  return new;
end $$;
drop trigger if exists exam_people_keep on public.tasks;
create trigger exam_people_keep before update on public.tasks for each row execute function public.exam_people_keep();

-- المرحلة اتغيّرت: المهمة بتتسلم للمحاسب والمراجع بتوع المرحلة الجديدة. بتتعمل بعد الحفظ عشان المحاسب يقدر يسلّم مهمته لغيره
create or replace function public.exam_people_move() returns trigger
language plpgsql security definer set search_path = public as $$
declare p jsonb := new.exam->'people'; k text; t jsonb; a text; r text;
begin
  if pg_trigger_depth() > 1 or jsonb_typeof(p) is distinct from 'object' then return null; end if;
  if new.status in ('مكتمل', 'بانتظار المراجعة', 'بانتظار الاعتماد') then return null; end if;
  k := public.exam_part(new.exam);
  if k = public.exam_part(coalesce(old.exam, '{}'::jsonb)) and p is not distinct from old.exam->'people' then return null; end if;
  t := coalesce(p->k, p->'main'); a := btrim(coalesce(t->>0, '')); r := btrim(coalesce(t->>1, ''));
  if a = '' or r = '' or a = r or (a = new.assignee and r = new.reviewer) then return null; end if;
  if not exists (select 1 from app_users where name = a and status = 'approved') or not exists (select 1 from app_users where name = r and status = 'approved') then return null; end if;
  begin
    update tasks set assignee = a, reviewer = r where id = new.id;
  exception when others then return null;                -- موقوف عن استلام مهام مثلاً: الحفظ بيكمّل والمهمة تفضل مكانها
  end;
  if a <> new.assignee and to_regclass('public.notifications') is not null then
    begin
      insert into notifications(id, action_type, title, details, actor_name, actor_id, task_id, created_at)
      values ('N-' || replace(gen_random_uuid()::text, '-', ''), 'exam', 'تسليم مرحلة فحص', new.client || ' — ' || new.title || ' | من ' || coalesce(nullif(new.assignee, ''), '—') || ' إلى ' || a || '، والمراجع ' || r,
              (select name from app_users where id::text = public.app_uid()::text), public.app_uid(), new.id, now());
    exception when others then null; end;
  end if;
  return null;
end $$;
drop trigger if exists exam_people_move on public.tasks;
create trigger exam_people_move after update on public.tasks for each row execute function public.exam_people_move();

do $$ declare f text; begin
  foreach f in array array['resp_lvl(text,text,text)', 'resp_list()', 'resp_save(jsonb)', 'tpm_list(text)', 'resp_who(text,text)', 'resp_name(text,text)', 'resp_reviewer(text,text)'] loop
    execute 'revoke all on function public.' || f || ' from public'; end loop;
  foreach f in array array['resp_list()', 'resp_save(jsonb)', 'tpm_list(text)', 'tpm_lvl(text,text)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated'; end loop;
end $$;
notify pgrst, 'reload schema';
select x.l as "الدور", coalesce(u.name, 'لسه ما اتحددش') as "الاسم" from (values ('edata', 'الأرشيف وبيانات الممول الإلكترونية'), ('ob', 'الالتزامات الضريبية'), ('rev', 'المراجع')) x(r, l)
  left join public.resp_roles r on r.client_id = '*' and r.role = x.r left join public.app_users u on u.id::text = r.user_id;
