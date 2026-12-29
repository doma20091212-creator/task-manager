-- ═══════════════════ بديل الموظف الموقوف أو اللي ساب المكتب ═══════════════════
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد suspension.sql و messages.sql و payroll.sql و responsibility.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بينقل ولا بيغيّر أي حاجة لوحده: النقل بيحصل لما المدير العام يأكد من الموظفون ← «إيقاف».
--   • الإيقاف: مؤقت، أو دائم، أو ترك المكتب. كل حاجة مفتوحة باسم الموظف لازم ياخد المدير فيها قرار قبل ما الإيقاف يتأكد.
--   • البديل بيوصله رسالة، وبيسجّل «استلمت» أو يسأل. ولما الإيقاف المؤقت يخلص، المدير يقرر إيه يرجع لصاحبه.
--   • أي مكافأة لموظف موقوف أو ساب المكتب، أو على مهمة اتحولت منه، مابتبقاش مستحقة ولا بتدخل المرتب غير لما المدير يأكد عليها.
do $$ begin
  if to_regprocedure('public.sus_set(text,text,text[],text,date,date,boolean)') is null then raise exception 'شغّل ملف suspension.sql الأول'; end if;
  if to_regclass('public.msg_messages') is null then raise exception 'شغّل ملف messages.sql الأول'; end if;
  if to_regclass('public.pay_people') is null then raise exception 'شغّل ملف payroll.sql الأول'; end if;
  if to_regclass('public.resp_roles') is null then raise exception 'شغّل ملف responsibility.sql الأول'; end if;
end $$;

alter table public.hr_suspensions add column if not exists term text not null default 'temp' check (term in ('temp', 'perm', 'left'));
create or replace function public.sus_json(s public.hr_suspensions) returns jsonb language sql stable as $$
  select case when s.id is null then null else jsonb_build_object('employee_id', s.employee_id, 'kind', s.kind, 'items', to_jsonb(s.items), 'pay_stop', s.pay_stop,
    'reason', s.reason, 'from', s.date_from, 'to', s.date_to, 'by', s.created_by, 'term', to_jsonb(s)->>'term') end $$;

-- النسخ الجديدة من المهمة الدورية بتنزل باسم مين، من غير ما اسم اللي عمل المهمة القديمة يتغيّر: {"a": المحاسب, "r": المراجع}
alter table public.tasks add column if not exists recur_to jsonb;

create table if not exists public.staff_moves (
  id         bigint generated always as identity primary key,
  user_id    text not null,                -- صاحب الشغل
  user_name  text not null,
  term       text not null check (term in ('temp', 'perm', 'left', 'back')),      -- back = شغل راجع لصاحبه
  date_from  date,
  date_to    date,
  by_id      text not null,
  by_name    text not null,
  created_at timestamptz not null default now(),
  closed_at  timestamptz                   -- المدير قرر إيه يرجع وإيه يفضل
);
create table if not exists public.staff_move_items (
  id        bigint generated always as identity primary key,
  move_id   bigint not null references public.staff_moves(id) on delete cascade,
  kind      text not null,                 -- task | review | stage | recur | recur_rev | resp | resp_rev | assign | assign_rev | role | fin | fin_rev | sapday | job
  ref       text not null,
  label     text not null default '',
  client    text not null default '',
  from_id   text not null,
  from_name text not null,
  to_id     text not null,
  to_name   text not null,
  state     text not null default 'moved' check (state in ('moved', 'back', 'stay', 'done')),
  at        timestamptz not null default now(),
  got_at    timestamptz,
  ask       text,
  ask_at    timestamptz,
  answer    text,
  answer_at timestamptz
);
create index if not exists staff_move_items_to on public.staff_move_items (to_id, move_id);
create index if not exists staff_move_items_ref on public.staff_move_items (kind, ref);
alter table public.staff_moves enable row level security;                        -- القراءة والكتابة من الدوال اللي تحت بس
alter table public.staff_move_items enable row level security;

create or replace function public.mv_gm() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  return app_uid()::text;
end $$;
create or replace function public.mv_msg(p_to text, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into msg_messages(from_id, to_id, body) select app_uid()::text, p_to, left(p_body, 2000) where p_to is distinct from app_uid()::text $$;

-- حد مش تبع المكتب: حساب مرفوض أو متشال، أو اسم مكتوب في الشغل من غير حساب خالص (بيتكتب «name:الاسم»)
create or replace function public.mv_nm(p text) returns text language sql stable security definer set search_path = public as $$
  select case when p like 'name:%' then substr(p, 6) else (select name from app_users where id::text = p) end $$;
create or replace function public.mv_out(p text) returns boolean language sql stable security definer set search_path = public as $$
  select mv_nm(p) is not null and not exists (select 1 from app_users where name = mv_nm(p) and status in ('approved', 'pending')) $$;

-- ───── كل حاجة مفتوحة باسم الموظف ─────
create or replace function public.mv_inv_of(p_user text) returns table (k text, ref text, l text, c text, cid text, st text, due text)
language plpgsql stable security definer set search_path = public as $$
declare nm text;
begin
  nm := mv_nm(p_user);
  if nm is null then raise exception 'الموظف مش موجود'; end if;
  -- المهام: sent = سلّمها ومستنية المراجعة أو الاعتماد
  return query select case when t.status in ('بانتظار المراجعة', 'بانتظار الاعتماد') then 'sent' else 'task' end, t.id::text, coalesce(nullif(t.tax_label, ''), t.title), t.client,
      (select b.id::text from billing_clients b where b.name = t.client limit 1), t.status, t.due_date::text from tasks t where t.assignee = nm and t.status <> 'مكتمل';
  return query select 'review'::text, t.id::text, coalesce(nullif(t.tax_label, ''), t.title), t.client, (select b.id::text from billing_clients b where b.name = t.client limit 1), t.status, t.due_date::text
     from tasks t where t.reviewer = nm and t.status not in ('مكتمل', 'بانتظار الاعتماد');
  -- مراحل فحص متحددة له قدام، غير المرحلة اللي معاه دلوقتي (دي بتتنقل مع المهمة نفسها)
  return query select 'stage'::text, p.key || '|' || s.i || '|' || t.id, t.title, t.client, (select b.id::text from billing_clients b where b.name = t.client limit 1), p.key, null::text
     from tasks t cross join lateral jsonb_each(case when jsonb_typeof(t.exam->'people') = 'object' then t.exam->'people' else '{}'::jsonb end) p cross join (values (0), (1)) s(i)
    where t.status <> 'مكتمل' and p.value->>s.i = nm
      and not (case s.i when 0 then t.assignee else t.reviewer end = nm and p.key = case when t.exam->'people' ? exam_part(t.exam) then exam_part(t.exam) else 'main' end);
  return query select x.k, t.id::text, t.title, t.client, (select b.id::text from billing_clients b where b.name = t.client limit 1), t.recur, null::text
     from tasks t cross join lateral (values ('recur', coalesce(t.recur_to->>'a', t.assignee), t.assignee), ('recur_rev', coalesce(t.recur_to->>'r', t.reviewer), t.reviewer)) x(k, n, own)
    where t.recur is not null and t.recur_parent is null and x.n = nm and (t.status = 'مكتمل' or x.own <> nm);      -- المفتوحة بتتنقل بنفسها، ونسخها بتنزل باسم اللي بقت معاه
  return query select x.k, f.client_id::text, coalesce(b.name, f.approved_name), coalesce(b.name, f.approved_name), f.client_id::text, null::text, null::text
     from taxpayer_files f left join billing_clients b on b.id::text = f.client_id::text cross join lateral (values ('resp', f.accountant), ('resp_rev', f.reviewer)) x(k, n)
    where f.client_id is not null and btrim(coalesce(x.n, '')) = nm;
  return query select z.k, z.cid, b.name, b.name, z.cid, null::text, null::text
     from (select 'assign' k, client_id::text cid from tax_assignments where accountant = nm union select 'assign', client_id from tax_obligations where accountant = nm
           union select 'assign_rev', client_id::text from tax_assignments where reviewer = nm union select 'assign_rev', client_id from tax_obligations where reviewer = nm) z
     join billing_clients b on b.id::text = z.cid;
  return query select 'role'::text, r.role || '|' || r.client_id, coalesce(b.name, ''), coalesce(b.name, ''), nullif(r.client_id, '*'), r.role, null::text
     from resp_roles r left join billing_clients b on b.id::text = r.client_id where r.user_id = p_user;
  if to_regclass('public.fin_resp') is not null then
    return query select case when r.owner_id = p_user then 'fin' else 'fin_rev' end, r.client_id::text, b.name, b.name, r.client_id::text,
        (select count(*)::text from claims q where q.client_id::text = r.client_id and q.status = 'open'), null::text
       from fin_resp r join billing_clients b on b.id::text = r.client_id where p_user in (r.owner_id, coalesce(r.reviewer_id, ''));
  end if;
  if to_regclass('public.sap_day_who') is not null then
    return query select 'sapday'::text, '1'::text, ''::text, ''::text, null::text, null::text, null::text from sap_day_who w where w.user_id = p_user;
  end if;
  if to_regclass('public.data_jobs') is not null then
    return query select 'job'::text, j.id::text, j.title, ''::text, null::text, null::text, j.due::text from data_jobs j where j.user_id = p_user and j.status = 'open';
  end if;
  -- دول محتاجين قرار، ومابيتنقلوش لحد
  if to_regclass('public.perm_requests') is not null then
    return query select 'perm'::text, q.id::text, q.reason, ''::text, null::text, q.kind, q.day::text from perm_requests q where q.user_id = p_user and q.status = 'wait';
    return query select 'item'::text, i.id::text, ''::text, ''::text, null::text, i.kind, null::text from reg_items i where i.user_id = p_user and i.returned_at is null;
  end if;
end $$;

-- الجرد + اللي محتاجه ترتيب البدايل: مين موقوف ومين في إجازة النهارده
create or replace function public.mv_inv(p_user text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare off jsonb := '{}'::jsonb; r record; d date := sus_today();
begin
  perform mv_gm();
  for r in select u.id::text id, sus_of(u.id::text) s from app_users u where u.status = 'approved' and not coalesce(u.is_gm, false) loop
    if (r.s).id is not null and ((r.s).kind = 'full' or 'new_tasks' = any((r.s).items)) then off := off || jsonb_build_object(r.id, jsonb_build_object('w', 'sus', 'to', (r.s).date_to)); end if;
  end loop;
  if to_regclass('public.perm_requests') is not null then
    for r in select q.user_id id, max(q.day_to) t from perm_requests q where q.kind = 'absent' and q.status = 'ok' and d between q.day and q.day_to group by q.user_id loop
      if not off ? r.id then off := off || jsonb_build_object(r.id, jsonb_build_object('w', 'leave', 'to', r.t)); end if;
    end loop;
  end if;
  for r in select distinct l.employee_id::text id from hr_attendance_log l where left(l.work_date::text, 10) = d::text and l.status::text = 'leave' loop
    if not off ? r.id then off := off || jsonb_build_object(r.id, jsonb_build_object('w', 'leave', 'to', d)); end if;
  end loop;
  return jsonb_build_object('rows', (select coalesce(jsonb_agg(to_jsonb(q) order by q.k, q.due nulls last, q.l), '[]'::jsonb) from mv_inv_of(p_user) q), 'off', off);
end $$;

-- ناس مش تبع المكتب ولسه باسمهم حاجة مفتوحة
create or replace function public.mv_ghosts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform mv_gm();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'n', d.n, 't', d.t) order by d.n desc), '[]'::jsonb)
    from (select distinct on (mv_nm(g.id)) g.id, mv_nm(g.id) as name, q.n, q.t from (select u.id::text id from app_users u where u.status not in ('approved', 'pending') and mv_out(u.id::text)
          union select 'name:' || z.n from (select assignee n from tasks where status <> 'مكتمل' union select reviewer from tasks where status <> 'مكتمل' union select btrim(accountant) from taxpayer_files union select btrim(reviewer) from taxpayer_files) z
            where coalesce(btrim(z.n), '') <> '' and not exists (select 1 from app_users where name = z.n)) g
    cross join lateral (select count(*) filter (where v.k not in ('item', 'perm')) n, count(*) filter (where v.k = 'task') t from mv_inv_of(g.id) v) q where q.n > 0 order by mv_nm(g.id), q.n desc) d);
end $$;

-- ───── نقل بند واحد من شخص لشخص. false = البند ما بقاش باسمه (خلص أو اتنقل) ─────
create or replace function public.mv_put(p_kind text, p_ref text, p_from text, p_to text) returns boolean
language plpgsql security definer set search_path = public as $$
declare a text; b text; me text; x text; y text; i int; n int := 0; m int; e jsonb; o record;
begin
  a := mv_nm(p_from); select name into b from app_users where id::text = p_to and status = 'approved';
  select name into me from app_users where id::text = app_uid()::text;
  if a is null or b is null then raise exception 'الموظف مش موجود'; end if;
  if p_kind in ('task', 'review') then
    select t.id, t.client, coalesce(nullif(t.tax_label, ''), t.title) l, t.assignee, t.reviewer, t.status into o from tasks t where t.id::text = p_ref for update;
    if o.id is null or o.status = 'مكتمل' or a is distinct from (case p_kind when 'task' then o.assignee else o.reviewer end) then return false; end if;
    if b = (case p_kind when 'task' then o.reviewer else o.assignee end) then
      raise exception '% %، ماينفعش يكون المحاسب والمراجع نفس الشخص: % (%)', b, case p_kind when 'task' then 'هو مراجع المهمة' else 'هو محاسب المهمة' end, o.l, o.client; end if;
    if p_kind = 'task' then update tasks set assignee = b, updated_date = sus_today() where id = o.id;
    else update tasks set reviewer = b, updated_date = sus_today() where id = o.id; end if;
    return true;
  elsif p_kind in ('recur', 'recur_rev') then
    y := case p_kind when 'recur' then 'a' else 'r' end;
    select t.id, t.assignee, t.reviewer, t.recur_to into o from tasks t where t.id::text = p_ref and t.recur is not null for update;
    if o.id is null or coalesce(o.recur_to->>y, case y when 'a' then o.assignee else o.reviewer end) is distinct from a then return false; end if;
    if b = coalesce(o.recur_to->>(case y when 'a' then 'r' else 'a' end), case y when 'a' then o.reviewer else o.assignee end) then raise exception '% محاسب ومراجع في نفس المهمة الدورية', b; end if;
    e := coalesce(o.recur_to, '{}'::jsonb) - y;
    if b is distinct from (case y when 'a' then o.assignee else o.reviewer end) then e := e || jsonb_build_object(y, b); end if;
    update tasks set recur_to = nullif(e, '{}'::jsonb) where id = o.id;
    return true;
  elsif p_kind = 'stage' then
    x := split_part(p_ref, '|', 1); i := split_part(p_ref, '|', 2)::int; y := substr(p_ref, length(x) + 4);
    select t.id, t.exam, t.client, t.status into o from tasks t where t.id::text = y for update;
    if o.id is null or o.status = 'مكتمل' or o.exam->'people'->x->>i is distinct from a then return false; end if;
    if o.exam->'people'->x->>(1 - i) = b then raise exception '% محاسب ومراجع في نفس مرحلة الفحص: %', b, o.client; end if;
    update tasks set exam = jsonb_set(exam, array['people', x, i::text], to_jsonb(b)) where id = o.id;
    return true;
  elsif p_kind in ('resp', 'resp_rev') then
    select btrim(coalesce(f.accountant, '')) a, btrim(coalesce(f.reviewer, '')) r, f.approved_name nm into o from taxpayer_files f where f.client_id::text = p_ref for update;
    if not found or a is distinct from (case p_kind when 'resp' then o.a else o.r end) then return false; end if;
    if b = (case p_kind when 'resp' then o.r else o.a end) then raise exception '% هو %: %', b, case p_kind when 'resp' then 'مراجع الممول' else 'محاسب الممول' end, o.nm; end if;
    if p_kind = 'resp' then update taxpayer_files set accountant = b, updated_by = me, updated_at = now() where client_id::text = p_ref;
    else update taxpayer_files set reviewer = b, updated_by = me, updated_at = now() where client_id::text = p_ref; end if;
    return true;
  elsif p_kind in ('assign', 'assign_rev') then
    if exists (select 1 from (select accountant, reviewer from tax_assignments where client_id::text = p_ref union all select accountant, reviewer from tax_obligations where client_id = p_ref) z
                where case p_kind when 'assign' then z.accountant = a and z.reviewer = b else z.reviewer = a and z.accountant = b end) then
      raise exception '% محاسب ومراجع في نفس الالتزام: %', b, (select name from billing_clients where id::text = p_ref); end if;
    if p_kind = 'assign' then
      update tax_assignments set accountant = b where client_id::text = p_ref and accountant = a; get diagnostics n = row_count;
      update tax_obligations set accountant = b where client_id = p_ref and accountant = a; get diagnostics m = row_count;
    else
      update tax_assignments set reviewer = b where client_id::text = p_ref and reviewer = a; get diagnostics n = row_count;
      update tax_obligations set reviewer = b where client_id = p_ref and reviewer = a; get diagnostics m = row_count;
    end if;
    return n + m > 0;
  elsif p_kind = 'role' then
    x := split_part(p_ref, '|', 1); y := substr(p_ref, length(x) + 2);
    if y = '*' and x in ('edata', 'edata_alt') and exists (select 1 from resp_roles where client_id = '*' and role = case x when 'edata' then 'edata_alt' else 'edata' end and user_id = p_to) then
      raise exception '% هو نفسه مسؤول الأرشيف أو بديله', b; end if;
    update resp_roles set user_id = p_to, pw = 0, updated_by = me, updated_at = now() where client_id = y and role = x and user_id = p_from;      -- الباسوردات بتبدأ مقفولة للشخص الجديد
    return found;
  elsif p_kind in ('fin', 'fin_rev') then
    select r.owner_id, r.reviewer_id into o from fin_resp r where r.client_id::text = p_ref for update;
    if not found or p_from is distinct from (case p_kind when 'fin' then o.owner_id else o.reviewer_id end) then return false; end if;
    if p_to = (case p_kind when 'fin' then o.reviewer_id else o.owner_id end) then raise exception '% مسؤول ومراجع مالي لنفس الممول: %', b, (select name from billing_clients where id::text = p_ref); end if;
    if p_kind = 'fin' then update fin_resp set owner_id = p_to, updated_by = me, updated_at = now() where client_id::text = p_ref;
    else update fin_resp set reviewer_id = p_to, updated_by = me, updated_at = now() where client_id::text = p_ref; end if;
    return true;
  elsif p_kind = 'sapday' then
    update sap_day_who set user_id = p_to where user_id = p_from; return found;
  elsif p_kind = 'job' then
    update data_jobs set user_id = p_to, user_name = b where id::text = p_ref and status = 'open' and user_id = p_from; return found;
  end if;
  raise exception 'بند مش معروف: %', p_kind;
end $$;

create or replace function public.mv_free(p_user text) returns void
language plpgsql stable security definer set search_path = public as $$
declare s public.hr_suspensions := sus_of(p_user);
begin
  if not exists (select 1 from app_users where id::text = p_user and status = 'approved') then raise exception 'اختار البديل'; end if;
  if s.kind = 'full' or 'new_tasks' = any(s.items) then raise exception '% موقوف، اختار حد تاني', (select name from app_users where id::text = p_user); end if;
end $$;
create or replace function public.mv_what(n int) returns text language sql immutable as $$
  select case when n = 1 then 'مهمة واحدة' when n = 2 then 'مهمتين' when n between 3 and 10 then n || ' مهام' else n || ' مهمة' end $$;

-- ───── تأكيد الإيقاف ونقل الشغل مرة واحدة: يا كله يتنفذ يا مفيش حاجة ─────
-- p = {"user", "sus": {"term", "kind", "items": [], "reason", "from", "to", "pay"} أو null لو موقوف بالفعل,
--      "items": [{"k", "ref", "to"}], "keep": ["k:ref"], "perms": [{"id", "ok", "note"}]}
create or replace function public.mv_apply(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g text := mv_gm(); gn text; u text := p->>'user'; un text; s jsonb := nullif(p->'sus', 'null'::jsonb); cur public.hr_suspensions; x jsonb; i record; mv bigint; n int := 0; lost int := 0; its text[]; scope text; kd text; bad int; smp text; r record; tr text;
begin
  select name into gn from app_users where id::text = g;
  select name into un from app_users where id::text = u and status = 'approved' and not coalesce(is_gm, false);
  if un is null and mv_out(u) then un := mv_nm(u); s := null; cur.kind := 'full'; cur.term := 'left'; cur.date_from := sus_today(); end if;      -- مش تبع المكتب: مفيش إيقاف، شغله بيتوزع بس
  if un is null then raise exception 'الموظف ده ماينفعش يتوقف'; end if;
  perform pg_advisory_xact_lock(hashtext('mv:' || u));
  if s is not null then
    tr := coalesce(s->>'term', 'temp');
    if tr not in ('temp', 'perm', 'left') then raise exception 'اختار نوع الإيقاف'; end if;
    select coalesce(array_agg(v), '{}') into its from jsonb_array_elements_text(coalesce(nullif(s->'items', 'null'::jsonb), '[]'::jsonb)) v;
    if tr <> 'temp' then s := s || jsonb_build_object('kind', 'full', 'to', null); its := '{}'; end if;
    if tr = 'left' then s := s || '{"pay": true}'::jsonb; end if;        -- مفيش مرتب بعد يوم ترك المكتب
    perform sus_set(u, s->>'kind', its, s->>'reason', (s->>'from')::date, nullif(s->>'to', '')::date, (s->>'pay')::boolean);
    update hr_suspensions set term = tr where id = (select max(id) from hr_suspensions where employee_id = u);
  end if;
  if cur.kind is null then select * into cur from hr_suspensions where employee_id = u and lifted_at is null and (date_to is null or date_to >= sus_today()) order by id desc limit 1; end if;
  if cur.kind is null then raise exception 'الموظف مش موقوف'; end if;

  for x in select * from jsonb_array_elements(coalesce(p->'perms', '[]'::jsonb)) loop
    if not exists (select 1 from perm_requests where id = (x->>'id')::bigint and user_id = u) then raise exception 'طلب الإذن مش موجود'; end if;
    perform perm_decide((x->>'id')::bigint, (x->>'ok')::boolean, x->>'note');
  end loop;

  if jsonb_array_length(coalesce(p->'items', '[]'::jsonb)) > 0 then
    for x in select distinct jsonb_build_object('to', q->>'to') from jsonb_array_elements(p->'items') q loop
      if x->>'to' = u then raise exception 'البديل لازم يكون شخص تاني'; end if; perform mv_free(x->>'to'); end loop;
    select id into mv from staff_moves where user_id = u and term <> 'back' and closed_at is null order by id desc limit 1;
    if mv is null then insert into staff_moves(user_id, user_name, term, by_id, by_name) values (u, un, cur.term, g, gn) returning id into mv; end if;
    update staff_moves set term = cur.term, date_from = cur.date_from, date_to = cur.date_to, by_id = g, by_name = gn where id = mv;
    -- البيانات الأول من الجرد (قبل ما حاجة تتغيّر)، والمهام قبل مراحل الفحص
    for i in select q.*, w.v->>'to' to_id, t.name to_name, w.v->>'k' as wk from jsonb_array_elements(p->'items') w(v)
               join mv_inv_of(u) q on q.k = w.v->>'k' and q.ref = w.v->>'ref' join app_users t on t.id::text = w.v->>'to'
              order by case q.k when 'task' then 0 when 'sent' then 0 when 'review' then 1 else 2 end loop
      if i.k in ('perm', 'item') then raise exception 'البند ده مابيتنقلش'; end if;
      kd := case i.k when 'sent' then 'task' else i.k end;
      if mv_put(kd, i.ref, u, i.to_id) then
        n := n + 1;
        update staff_move_items o set to_id = i.to_id, to_name = i.to_name, got_at = null, at = now(), ask = null, ask_at = null, answer = null, answer_at = null
          from staff_moves m where m.id = o.move_id and m.closed_at is null and m.term <> 'back' and o.state = 'moved' and o.to_id = u and o.kind = kd and o.ref = i.ref;      -- كان عنده أصلًا كبديل لحد تاني
        insert into staff_move_items(move_id, kind, ref, label, client, from_id, from_name, to_id, to_name) values (mv, kd, i.ref, coalesce(i.l, ''), coalesce(i.c, ''), u, un, i.to_id, i.to_name);
      else lost := lost + 1; end if;
    end loop;
  end if;

  -- مفيش حاجة تفضل من غير قرار
  scope := case when cur.kind = 'full' or 'cur_tasks' = any(cur.items) then 'all' when 'new_tasks' = any(cur.items) then 'new' else '' end;
  if scope <> '' then
    select count(*), min(coalesce(nullif(q.l, ''), q.k)) into bad, smp from mv_inv_of(u) q
     where not (coalesce(p->'keep', '[]'::jsonb) ? (q.k || ':' || q.ref)) and (scope = 'all' or q.k in ('recur', 'recur_rev', 'resp', 'resp_rev', 'assign', 'assign_rev', 'role'));
    if bad > 0 then raise exception 'فيه حاجات لسه مفتوحة باسمه من غير قرار (%)، زي: %. حدّث الصفحة وكمّل', bad, smp; end if;
  end if;

  if n > 0 then
    for r in select o.to_id, count(*) filter (where o.kind = 'task') t, count(*) filter (where o.kind <> 'task') e from staff_move_items o where o.move_id = mv and o.got_at is null and o.at = now() group by o.to_id loop
      perform mv_msg(r.to_id, 'اتحوّل ليك شغل ' || un || case when r.t > 0 then ': ' || mv_what(r.t::int) else '' end || case when r.e > 0 then case when r.t > 0 then '، ومعاهم مسؤوليات تانية' else ': مسؤوليات' end else '' end
        || case when cur.term = 'temp' and cur.date_to is not null then '، لحد يوم ' || to_char(cur.date_to, 'DD/MM/YYYY') else '' end || '. افتح «شغل محوّل ليك» في مهامي، شوف وصل لفين في كل مهمة، وسجّل الاستلام.');
    end loop;
  end if;
  perform bonus_sweep();
  return jsonb_build_object('id', mv, 'n', n, 'lost', lost);
end $$;

-- ───── اللي عند البديل، ومتابعة المدير ─────
create or replace function public.mv_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid()::text; gm boolean := coalesce(app_is_gm(), false);
begin
  if me is null then return null; end if;
  return jsonb_build_object('mine', (select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('term', m.term, 'to', m.date_to, 'from', m.date_from, 'by', m.by_name, 'who', m.user_name) order by i.id), '[]'::jsonb)
      from staff_move_items i join staff_moves m on m.id = i.move_id where i.to_id = me and i.state = 'moved' and m.closed_at is null and (i.got_at is null or m.term = 'temp' or i.got_at > now() - interval '14 days')),
    'moves', case when gm then (select coalesce(jsonb_agg(to_jsonb(m) || jsonb_build_object(
        'over', not mv_out(m.user_id) and not exists (select 1 from hr_suspensions s where s.employee_id = m.user_id and s.lifted_at is null and (s.date_to is null or s.date_to >= sus_today())),
        'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.id), '[]'::jsonb) from staff_move_items i where i.move_id = m.id)) order by m.id desc), '[]'::jsonb)
      from staff_moves m where m.closed_at is null and m.term <> 'back') end);
end $$;

create or replace function public.mv_got(p_ids bigint[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update staff_move_items set got_at = now() where id = any(p_ids) and to_id = app_uid()::text and got_at is null and state = 'moved';
  get diagnostics n = row_count; return n;
end $$;
create or replace function public.mv_ask(p_id bigint, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare i record; t text := left(btrim(coalesce(p_text, '')), 500);
begin
  if t = '' then raise exception 'اكتب سؤالك'; end if;
  update staff_move_items set ask = t, ask_at = now(), answer = null, answer_at = null where id = p_id and to_id = app_uid()::text and state = 'moved' returning * into i;
  if i.id is null then raise exception 'البند ده مش عندك'; end if;
  perform mv_msg(m.by_id, 'سؤال عن شغل ' || m.user_name || ' المحوّل، ' || i.label || case when i.client not in ('', i.label) then ' (' || i.client || ')' else '' end || ': ' || t) from staff_moves m where m.id = i.move_id;
end $$;
create or replace function public.mv_answer(p_id bigint, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare i record; t text := left(btrim(coalesce(p_text, '')), 500);
begin
  perform mv_gm(); if t = '' then raise exception 'اكتب الرد'; end if;
  update staff_move_items set answer = t, answer_at = now() where id = p_id and ask is not null returning * into i;
  if i.id is null then raise exception 'مفيش سؤال على البند ده'; end if;
  perform mv_msg(i.to_id, 'رد على سؤالك في ' || i.label || ': ' || t);
end $$;

-- تغيير البديل بعد التأكيد
create or replace function public.mv_swap(p_ids bigint[], p_to text) returns int
language plpgsql security definer set search_path = public as $$
declare i record; n int := 0; nm text;
begin
  perform mv_gm(); perform mv_free(p_to);
  select name into nm from app_users where id::text = p_to;
  for i in select o.*, m.user_name who from staff_move_items o join staff_moves m on m.id = o.move_id where o.id = any(p_ids) and o.state = 'moved' and m.closed_at is null and o.to_id <> p_to order by o.id for update of o loop
    if i.from_id = p_to then raise exception 'ده صاحب الشغل نفسه'; end if;
    if mv_put(i.kind, i.ref, i.to_id, p_to) then
      update staff_move_items set to_id = p_to, to_name = nm, got_at = null, at = now(), ask = null, ask_at = null, answer = null, answer_at = null where id = i.id; n := n + 1;
    else update staff_move_items set state = 'done' where id = i.id; end if;
  end loop;
  if n > 0 then perform mv_msg(p_to, 'اتحوّل ليك شغل ' || (select min(m.user_name) from staff_move_items o join staff_moves m on m.id = o.move_id where o.id = any(p_ids)) || '. افتح «شغل محوّل ليك» في مهامي وسجّل الاستلام.'); end if;
  return n;
end $$;

-- الموظف رجع: all = اللي مفتوح يرجع له، finish = المهام تفضل مع البديل لحد ما تخلص والباقي يرجع، pick = اللي في p_ids بس يرجع
create or replace function public.mv_return(p_move bigint, p_mode text, p_ids bigint[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare g text := mv_gm(); m public.staff_moves; i record; bk bigint; n int := 0; st int := 0; err text[] := '{}';
begin
  select * into m from staff_moves where id = p_move and closed_at is null and term <> 'back' for update;
  if m.id is null then raise exception 'الشغل ده اتقفل قبل كده'; end if;
  if p_mode is null or p_mode not in ('all', 'finish', 'pick') then raise exception 'اختار إيه يرجع'; end if;
  if not exists (select 1 from app_users where id::text = m.user_id and status = 'approved') then raise exception 'حساب الموظف مش شغال'; end if;
  if (sus_of(m.user_id)).id is not null then raise exception 'ارفع الإيقاف الأول'; end if;
  insert into staff_moves(user_id, user_name, term, by_id, by_name) values (m.user_id, m.user_name, 'back', g, (select name from app_users where id::text = g)) returning id into bk;
  for i in select * from staff_move_items where move_id = m.id and state = 'moved' order by case kind when 'task' then 0 when 'review' then 1 else 2 end, id loop
    if (p_mode = 'finish' and i.kind = 'task') or (p_mode = 'pick' and not i.id = any(coalesce(p_ids, '{}'))) then
      update staff_move_items set state = 'stay' where id = i.id; st := st + 1; continue; end if;
    begin
      if mv_put(i.kind, i.ref, i.to_id, i.from_id) then
        update staff_move_items set state = 'back' where id = i.id; n := n + 1;
        insert into staff_move_items(move_id, kind, ref, label, client, from_id, from_name, to_id, to_name) values (bk, i.kind, i.ref, i.label, i.client, i.to_id, i.to_name, i.from_id, i.from_name);
      else update staff_move_items set state = 'done' where id = i.id; end if;
    exception when raise_exception then                              -- تعارض محاسب ومراجع مثلًا: يفضل مع البديل والمدير يعرف
      update staff_move_items set state = 'stay' where id = i.id; st := st + 1; err := err || sqlerrm;
    end;
  end loop;
  update staff_moves set closed_at = now() where id = m.id;
  if n = 0 then delete from staff_moves where id = bk;
  else perform mv_msg(m.user_id, 'شغلك رجع لك. افتح «شغل محوّل ليك» في مهامي، شوف البديل وصل لفين، وسجّل الاستلام.'); end if;
  for i in select distinct to_id from staff_move_items where move_id = m.id and state = 'back' loop perform mv_msg(i.to_id, 'شغل ' || m.user_name || ' رجع له. شكرًا.'); end loop;
  return jsonb_build_object('back', n, 'stay', st, 'errors', to_jsonb(err));
end $$;

-- ═══════════════════ مكافأة الموقوف أو اللي ساب المكتب: مفيش صرف من غير تأكيد ═══════════════════
-- hold: wait مستنية قرار، hold موقوفة لحد ما يرجع، no مش هتتصرف، ok اتأكدت. الموقوفة بتفضل «محتملة»، فمابتدخلش أي مرتب.
alter table public.achievement_bonuses add column if not exists hold text check (hold in ('wait', 'hold', 'no', 'ok'));
alter table public.achievement_bonuses add column if not exists hold_pct numeric(5,2);        -- نصيبه بعد التقسيم
alter table public.achievement_bonuses add column if not exists hold_amount numeric(12,2);    -- القيمة الأصلية للمكافأة الثابتة
create table if not exists public.bonus_decisions (
  id bigint generated always as identity primary key, bonus_id text not null, employee_name text, reason text, amount numeric, action text not null, note text, to_name text, pct numeric, by_name text, at timestamptz not null default now());
alter table public.bonus_decisions enable row level security;

create or replace function public.bonus_need(p_emp text, p_task text, p_base numeric, p_role text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u record; s public.hr_suspensions; i record;
begin
  select id::text id, name, status into u from app_users where id::text = p_emp;
  if u.id is not null and u.status <> 'approved' then return jsonb_build_object('w', 'left', 'id', u.id, 'name', u.name); end if;
  s := sus_of(p_emp);
  if s.id is not null then return jsonb_build_object('w', case s.term when 'left' then 'left' else 'sus' end, 'id', u.id, 'name', u.name, 'term', s.term, 'from', s.date_from, 'to', s.date_to); end if;
  if p_base is not null then       -- مهمة اتحولت: صاحبها الأول اشتغل فيها، والمكافأة بقت باسم البديل
    select o.from_id, o.from_name, o.at, m.term into i from staff_move_items o join staff_moves m on m.id = o.move_id
     where o.kind = case p_role when 'reviewer' then 'review' else 'task' end and o.ref = p_task and o.state <> 'back' and m.term <> 'back' and o.from_id <> p_emp order by o.id desc limit 1;
    if i.from_id is not null then return jsonb_build_object('w', 'move', 'id', i.from_id, 'name', i.from_name, 'term', i.term, 'from', (i.at at time zone 'Africa/Cairo')::date); end if;
  end if;
  return null;
end $$;

create or replace function public.bonus_hold() returns trigger
language plpgsql security definer set search_path = public as $$
declare sys boolean := coalesce(current_setting('app.bonus_hold', true), '') = '1'; st text;
begin
  if tg_op = 'INSERT' then
    if not sys then new.hold := null; new.hold_pct := null; new.hold_amount := null; end if;
  else
    if not sys then new.hold := old.hold; new.hold_pct := old.hold_pct; new.hold_amount := old.hold_amount; end if;
    if old.status = 'paid' then return new; end if;
    if new.payroll_id is not null and new.payroll_id is not distinct from old.payroll_id then      -- في مرتب معتمد: ثابتة
      select p.status::text into st from hr_payslips p where p.id = new.payroll_id;
      if st in ('approved', 'paid') then return new; end if;
    end if;
    if new.employee_id is distinct from old.employee_id then new.hold := null; new.hold_pct := null; new.hold_amount := null; end if;
  end if;
  if new.base_amount is not null and new.quality is null then new.hold := null; new.hold_pct := null; return new; end if;      -- لسه ما اتقيّمتش
  if new.hold is null and new.status in ('approved', 'paid') and bonus_need(new.employee_id::text, new.task_id::text, new.base_amount, new.share_role::text) is not null then new.hold := 'wait'; end if;
  if new.hold in ('wait', 'hold', 'no') then
    new.status := 'potential'; new.payroll_id := null;
    if new.hold = 'no' then new.amount := 0; end if;
  elsif new.hold = 'ok' and new.hold_pct is not null and (new.base_amount is not null or (not sys and new.pay_kind is not null and tg_op = 'UPDATE' and new.amount is distinct from old.amount)) then
    new.amount := round(new.amount * new.hold_pct / 100, 2);
  end if;
  return new;
end $$;
drop trigger if exists zz_bonus_hold on public.achievement_bonuses;      -- الاسم بالحروف بعد حساب القيمة من الجودة
create trigger zz_bonus_hold before insert or update on public.achievement_bonuses for each row execute function public.bonus_hold();

-- المستحق اللي اتعتمد قبل الإيقاف ولسه ما اتصرفش: بيطلع من مسودة المرتب ويستنى التأكيد
create or replace function public.bonus_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare ids text[];
begin
  select coalesce(array_agg(u.id::text), '{}') into ids from app_users u where (u.status = 'approved' and (sus_of(u.id::text)).id is not null) or u.status = 'rejected';
  if cardinality(ids) = 0 then return; end if;
  update achievement_bonuses b set reason = b.reason where b.employee_id = any(ids) and b.status = 'approved' and b.hold is null
     and (b.payroll_id is null or exists (select 1 from hr_payslips p where p.id = b.payroll_id and p.status = 'draft'));
  update hr_payslips p set bonus = q.v from (select x.id, coalesce((select sum(b.amount) from achievement_bonuses b where b.payroll_id = x.id and b.status = 'approved'), 0) v from hr_payslips x
     where x.employee_id = any(ids) and x.status = 'draft') q where q.id = p.id and p.bonus is distinct from q.v;
end $$;

create or replace function public.bonus_holds() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform mv_gm(); perform bonus_sweep();
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'emp', b.employee_id, 'name', b.employee_name, 'reason', b.reason, 'task', b.task_id, 'hold', b.hold, 'role', case when b.base_amount is not null then b.share_role end,
      'kind', b.pay_kind, 'amount', case when b.base_amount is not null then round(b.base_amount * b.quality / 100, 2) else coalesce(b.hold_amount, b.amount) end, 'day', b.award_date,
      'done', (select t.completed_date from tasks t where t.id::text = b.task_id), 'need', bonus_need(b.employee_id::text, b.task_id::text, b.base_amount, b.share_role::text),
      'alt', (select o.to_id from staff_move_items o where o.from_id = b.employee_id::text and o.kind in ('task', 'review') order by (o.ref = b.task_id) desc nulls last, (o.kind = 'task') desc, o.id desc limit 1),
      'note', (select d.note from bonus_decisions d where d.bonus_id = b.id order by d.id desc limit 1)) order by b.hold desc, b.created_at) from achievement_bonuses b where b.hold in ('wait', 'hold', 'no')), '[]'::jsonb);
end $$;

-- pay = تتصرف لصاحبها، hold = تستنى، no = مش هتتصرف (بسبب)، split = p_pct% لصاحبها والباقي لـ p_to
create or replace function public.bonus_decide(p_id text, p_action text, p_note text default null, p_to text default null, p_pct numeric default null) returns void
language plpgsql security definer set search_path = public as $$
declare g text := mv_gm(); b public.achievement_bonuses; tot numeric; mine numeric; nt text := nullif(btrim(coalesce(p_note, '')), ''); tn text; gn text;
begin
  select * into b from achievement_bonuses where id = p_id for update;
  if b.id is null or coalesce(b.hold, 'ok') = 'ok' then raise exception 'المكافأة دي مش مستنية قرار'; end if;
  select name into gn from app_users where id::text = g;
  tot := case when b.base_amount is not null then round(b.base_amount * b.quality / 100, 2) else coalesce(b.hold_amount, b.amount) end;
  perform set_config('app.bonus_hold', '1', true);
  if p_action = 'pay' then update achievement_bonuses set hold = 'ok', hold_pct = null, status = 'approved', amount = tot where id = b.id;
  elsif p_action = 'hold' then update achievement_bonuses set hold = 'hold', hold_pct = null, amount = tot where id = b.id;
  elsif p_action = 'no' then
    if nt is null then raise exception 'اكتب السبب'; end if;
    update achievement_bonuses set hold = 'no', hold_pct = null, hold_amount = tot where id = b.id;
  elsif p_action = 'split' then
    if p_pct is null or p_pct < 0 or p_pct >= 100 then raise exception 'النسبة من 0 لحد 99'; end if;
    select name into tn from app_users where id::text = p_to and status = 'approved';
    if tn is null or p_to = b.employee_id::text then raise exception 'اختار هتتقسم مع مين'; end if;
    mine := round(tot * p_pct / 100, 2);
    update achievement_bonuses set hold = 'ok', hold_pct = p_pct, hold_amount = tot, status = 'approved', amount = case when base_amount is null then mine else amount end where id = b.id;
    insert into achievement_bonuses(id, employee_id, employee_name, reason, task_id, procedure_no, amount, status, award_date, created_by, notes, hold)
    values ('BON-' || replace(gen_random_uuid()::text, '-', ''), p_to, tn, 'نصيب من مكافأة: ' || b.reason, b.task_id, b.procedure_no, tot - mine, 'approved', sus_today(), gn, '', 'ok');
  else raise exception 'اختار القرار'; end if;
  perform set_config('app.bonus_hold', '', true);
  insert into bonus_decisions(bonus_id, employee_name, reason, amount, action, note, to_name, pct, by_name) values (b.id, b.employee_name, b.reason, tot, p_action, nt, tn, p_pct, gn);
end $$;

do $$ declare f text; t text; r text; begin
  foreach t in array array['staff_moves', 'staff_move_items', 'bonus_decisions'] loop
    execute format('drop trigger if exists a_0_sus on public.%I', t);
    execute format('create trigger a_0_sus before insert or update or delete on public.%I for each statement execute function public.sus_full_guard()', t);
    execute format('revoke all on public.%I from public', t);
  end loop;
  foreach f in array array['mv_nm(text)', 'mv_out(text)', 'mv_gm()', 'mv_msg(text,text)', 'mv_inv_of(text)', 'mv_put(text,text,text,text)', 'mv_free(text)', 'mv_what(int)', 'bonus_need(text,text,numeric,text)', 'bonus_hold()', 'bonus_sweep()',
      'mv_inv(text)', 'mv_ghosts()', 'mv_apply(jsonb)', 'mv_state()', 'mv_got(bigint[])', 'mv_ask(bigint,text)', 'mv_answer(bigint,text)', 'mv_swap(bigint[],text)', 'mv_return(bigint,text,bigint[])', 'bonus_holds()', 'bonus_decide(text,text,text,text,numeric)'] loop
    execute 'revoke all on function public.' || f || ' from public';
  end loop;
  foreach r in array array['anon', 'authenticated'] loop
    continue when not exists (select 1 from pg_roles where rolname = r);
    foreach t in array array['staff_moves', 'staff_move_items', 'bonus_decisions'] loop execute format('revoke all on public.%I from %I', t, r); end loop;
    foreach f in array array['mv_nm(text)', 'mv_out(text)', 'mv_gm()', 'mv_msg(text,text)', 'mv_inv_of(text)', 'mv_put(text,text,text,text)', 'mv_free(text)', 'mv_what(int)', 'bonus_need(text,text,numeric,text)', 'bonus_hold()', 'bonus_sweep()'] loop
      execute 'revoke all on function public.' || f || ' from ' || r; end loop;
    foreach f in array array['mv_inv(text)', 'mv_ghosts()', 'mv_apply(jsonb)', 'mv_state()', 'mv_got(bigint[])', 'mv_ask(bigint,text)', 'mv_answer(bigint,text)', 'mv_swap(bigint[],text)', 'mv_return(bigint,text,bigint[])', 'bonus_holds()', 'bonus_decide(text,text,text,text,numeric)'] loop
      execute 'grant execute on function public.' || f || ' to ' || r; end loop;
  end loop;
end $$;
notify pgrst, 'reload schema';
select 'تمام: بديل الموظف الموقوف وتأكيد مكافأته جاهزين' as "النتيجة";
