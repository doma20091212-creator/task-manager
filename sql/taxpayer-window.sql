-- كل موظف بممولينه بس، ومواعيد استكمال البيانات
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد taxpayer-card.sql و data-jobs.sql و sap-check.sql و responsibility.sql.
-- آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات. لو exam-data.sql أو client-name-en.sql اتشغّلوا تاني بعده، شغّله هو كمان تاني.
--
-- 1) الاستكمال: المدير العام ومسؤول «الأرشيف وبيانات الممول الإلكترونية» الأساسي في توزيع المسؤولية في أي وقت.
--    باقي الموظفين في الميعاد اليومي بس (من 3 لـ 4 العصر، والجمعة مقفول)، أو لو المدير العام فتحله ساعة.
--    اللي فاتح الفورم قبل آخر الميعاد معاه 5 دقايق يحفظ.
-- 2) قاعدة البيانات نفسها بترجّع للموظف مهام وبيانات ممولينه بس، ومعاهم المهام اللي هو منفذها أو مراجعها أو اشتغل عليها.
do $$ begin
  if to_regprocedure('public.resp_who(text,text)') is null then raise exception 'شغّل ملف responsibility.sql الأول'; end if;
  if to_regprocedure('public.tpm_sap_lvl(text,text)') is null then raise exception 'شغّل ملف taxpayer-perms.sql الأول'; end if;
  if to_regprocedure('public.tpf_card_save(text,jsonb)') is null then raise exception 'شغّل ملف taxpayer-card.sql الأول'; end if;
  if to_regclass('public.data_jobs') is null then raise exception 'شغّل ملف data-jobs.sql الأول'; end if;
end $$;

-- ───── 1) الميعاد ─────
create table if not exists public.fill_window (
  id int primary key default 1 check (id = 1),
  t_from time not null default '15:00', t_to time not null default '16:00',
  updated_by text, updated_at timestamptz not null default now(),
  check (t_to > t_from));
insert into public.fill_window(id) values (1) on conflict (id) do nothing;
create table if not exists public.fill_open (user_id text primary key, until timestamptz not null, by_name text);      -- المدير العام فتحله زيادة
alter table public.fill_window enable row level security;      -- القراءة والكتابة بالدوال بس
alter table public.fill_open enable row level security;
revoke all on public.fill_window, public.fill_open from anon, authenticated;

create or replace function public.fill_always(p_uid text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(exists (select 1 from app_users where id::text = p_uid and is_gm) or public.resp_who('*', 'edata') = p_uid, false) $$;
-- p_grace: دقايق السماح بعد آخر الميعاد
create or replace function public.fill_ok(p_uid text, p_grace int default 0) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare n timestamp := now() at time zone 'Africa/Cairo'; w fill_window%rowtype; g interval := make_interval(mins => p_grace);
begin
  if p_uid is null then return false; end if;
  if public.fill_always(p_uid) then return true; end if;
  if exists (select 1 from fill_open where user_id = p_uid and until + g > now()) then return true; end if;
  select * into w from fill_window where id = 1;
  return found and extract(dow from n) <> 5 and n >= n::date + w.t_from and n < n::date + w.t_to + g;
end $$;

create or replace function public.fill_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid text := public.app_uid()::text; gm boolean := coalesce(public.app_is_gm(), false); w fill_window%rowtype;
begin
  if uid is null then return null; end if;
  select * into w from fill_window where id = 1;
  return jsonb_build_object('from', to_char(w.t_from, 'HH24:MI'), 'to', to_char(w.t_to, 'HH24:MI'), 'now', now(), 'always', coalesce(public.resp_who('*', 'edata'), ''),
    'open', coalesce((select jsonb_object_agg(user_id, until) from fill_open where until > now() and (gm or user_id = uid)), '{}'::jsonb));
end $$;

create or replace function public.fill_set(p_from text, p_to text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  if coalesce(p_from, '') !~ '^([01]\d|2[0-3]):[0-5]\d$' or coalesce(p_to, '') !~ '^([01]\d|2[0-3]):[0-5]\d$' or p_to <= p_from then raise exception 'ساعة النهاية لازم تكون بعد البداية'; end if;
  update fill_window set t_from = p_from::time, t_to = p_to::time, updated_by = (select name from app_users where id::text = public.app_uid()::text), updated_at = now() where id = 1;
  return public.fill_state();
end $$;
-- ساعة زيادة من دلوقتي لموظف، أو قفلها
create or replace function public.fill_open_set(p_user text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  if not exists (select 1 from app_users where id::text = p_user and status = 'approved') then raise exception 'الموظف مش موجود'; end if;
  if coalesce(p_on, false) then
    insert into fill_open(user_id, until, by_name) values (p_user, now() + interval '1 hour', (select name from app_users where id::text = public.app_uid()::text))
      on conflict (user_id) do update set until = excluded.until, by_name = excluded.by_name;
  else delete from fill_open where user_id = p_user; end if;
  return public.fill_state();
end $$;

-- القفل على الحفظ نفسه: خانات الوثيقة، وبيانات الفحص، والبيانات الناقصة المتحوّلة للموظف.
-- من SQL Editor أو من البورتال (من غير مستخدم) بيعدّي زي الأول.
create or replace function public.fill_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb := to_jsonb(new); o jsonb := '{}'; k text; hit boolean := false; uid text := public.app_uid()::text;
begin
  if uid is null then return new; end if;
  if tg_op = 'UPDATE' then o := to_jsonb(old); end if;
  if tg_table_name = 'exam_prep' then      -- حفظ تجهيز الفحص بيبعت السنة القديمة معاه، وده مش استكمال
    if tg_op = 'INSERT' then select to_jsonb(e) into o from exam_prep e where e.id = new.id; end if;
    hit := coalesce(n->>'last_exam', '') <> coalesce(o->>'last_exam', '');
  elsif tg_table_name = 'data_jobs' then hit := n->>'status' = 'done' and o->>'status' = 'open';
  else foreach k in array tg_argv loop hit := hit or n->k is distinct from o->k; end loop; end if;
  if hit and not public.fill_ok(uid, 5) then
    raise exception 'استكمال البيانات مقفول دلوقتي. ميعاده كل يوم شغل من % لحد %',
      (select ltrim(to_char(t_from, 'HH12:MI'), '0') || case when t_from < '12:00' then ' ص' else ' م' end from fill_window),
      (select ltrim(to_char(t_to, 'HH12:MI'), '0') || case when t_to < '12:00' then ' ص' else ' م' end from fill_window);
  end if;
  return new;
end $$;
drop trigger if exists a_fill_guard on public.taxpayer_files;
create trigger a_fill_guard before update on public.taxpayer_files for each row execute function public.fill_guard('card');
drop trigger if exists a_fill_guard on public.billing_clients;
create trigger a_fill_guard before update on public.billing_clients for each row
  execute function public.fill_guard('activity_start', 'vat_reg_date', 'payroll_reg_date', 'tax_period', 'period_start', 'period_end');
drop trigger if exists a_fill_guard on public.exam_prep;
create trigger a_fill_guard before insert or update on public.exam_prep for each row execute function public.fill_guard();
drop trigger if exists a_fill_guard on public.data_jobs;
create trigger a_fill_guard before update on public.data_jobs for each row execute function public.fill_guard();

-- ───── 2) كل موظف بممولينه ─────
create or replace function public.own_all() returns boolean
language sql stable security definer set search_path = public as $$ select public.fill_always(public.app_uid()::text) $$;
create or replace function public.own_me() returns text
language sql stable security definer set search_path = public as $$ select name from app_users where id::text = public.app_uid()::text $$;
-- p_kind: own = محاسبه أو مراجعه في ملفه أو اتفتحله صلاحية عليه لوحده · ob = مسؤول التزاماته · sap = بيتابع منظومة الساب بتاعته
create or replace function public.own_ids(p_kind text) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare uid text := public.app_uid()::text; me text := btrim(coalesce(public.own_me(), '')); r text[]; m text[];
begin
  if uid is null or me = '' then return '{}'; end if;
  if p_kind = 'own' then
    select array_agg(id) into r from (
      select client_id::text id from taxpayer_files where client_id is not null and me in (btrim(coalesce(accountant, '')), btrim(coalesce(reviewer, '')))
      union select p.client_id from taxpayer_perms p where p.user_id = uid and p.client_id <> '*' and exists (select 1 from jsonb_each_text(p.perms) e where e.value >= '1')) q;
  elsif p_kind = 'ob' then
    if exists (select 1 from resp_roles where role = 'ob' and user_id = uid) then
      select array_agg(b.id::text) into r from billing_clients b where public.resp_who(b.id::text, 'ob') = uid; end if;
  elsif p_kind = 'sap' then
    select array_agg(f.client_id::text) into r from taxpayer_files f where f.client_id is not null and public.tpm_sap_lvl(f.id, 'sap') >= 1;
    if to_regclass('public.sap_moves') is not null then
      execute 'select array_agg(f.client_id::text) from sap_moves m join taxpayer_files f on f.id = m.file_id where m.to_user::text = $1 and f.client_id is not null' into m using uid;
      r := coalesce(r, '{}') || coalesce(m, '{}');
    end if;
  end if;
  return coalesce(r, '{}');
end $$;
-- أسماء الممولين زي ما هي مكتوبة في المهام
create or replace function public.own_names(p_kind text) returns text[]
language sql stable security definer set search_path = public as $$
  with i as (select unnest(public.own_ids(p_kind)) id), n as (
    select b.name nm from billing_clients b join i on i.id = b.id::text
    union select unnest(array[f.approved_name, f.task_name, f.portal_name]) from taxpayer_files f join i on i.id = f.client_id::text)
  select coalesce(array_agg(nm), '{}') from n where btrim(coalesce(nm, '')) <> '' $$;
create or replace function public.own_job_ids(p_kinds text[]) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct rec_id), '{}') from data_jobs where status = 'open' and user_id = public.app_uid()::text and kind = any(p_kinds) $$;
-- كل الممولين اللي الموظف له شغل عليهم: اسم الممول لازم يظهر له حتى لو عليه مهمة واحدة عنده
create or replace function public.own_seen() returns text[]
language sql stable security definer set search_path = public as $$
  select public.own_ids('own') || public.own_ids('ob') || public.own_ids('sap') || public.own_job_ids(array['client', 'start'])
      || coalesce((select array_agg(distinct b.id::text) from billing_clients b join tasks t on t.client = b.name where public.own_me() in (t.assignee, t.reviewer)), '{}') $$;

-- أي trigger قديم على المهام أو الممولين بيقرا الجدول نفسه (زي ترقيم المهام) لازم يشوف كل الصفوف، مش صفوف الموظف بس
do $$ declare f record; begin
  for f in select distinct p.oid::regprocedure fn from pg_trigger t join pg_proc p on p.oid = t.tgfoid
            where not t.tgisinternal and not p.prosecdef and t.tgrelid in ('public.tasks'::regclass, 'public.billing_clients'::regclass)
              and p.pronamespace = 'public'::regnamespace and p.prosrc ~* '\m(from|join|update)\s+(public\.)?(tasks|billing_clients)\M' loop
    execute format('alter function %s security definer', f.fn);
    execute format('alter function %s set search_path = public, extensions', f.fn);
  end loop;
end $$;

-- policy من نوع restrictive بتتضاف فوق الموجود، وبتقلّل القراءة بس. لو حصلت مشكلة وعايز ترجع زي الأول:
--   drop policy own_tp on public.tasks; drop policy own_tp on public.billing_clients;
drop policy if exists own_tp on public.tasks;
do $$ declare st text := ''; ob text := 'category = ''الالتزامات الضريبية'''; begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name = 'tax_kind') then ob := ob || ' or tax_kind is not null'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name = 'stages' and data_type in ('json', 'jsonb')) then
    st := ' or stages::jsonb @> jsonb_build_array(jsonb_build_object(''by'', (select public.own_me())))'; end if;      -- سجّل عليها شغل قبل كده
  execute $p$create policy own_tp on public.tasks as restrictive for select using ((select public.own_all())
    or assignee = (select public.own_me()) or reviewer = (select public.own_me())
    or client = any ((select public.own_names('own'))::text[])
    or (($p$ || ob || $p$) and client = any ((select public.own_names('ob'))::text[]))
    or (exam is not null and client = any ((select public.own_names('sap'))::text[]))
    or id::text = any ((select public.own_job_ids(array['task', 'exam', 'ret']))::text[])$p$ || st || ')';
end $$;
drop policy if exists own_tp on public.billing_clients;
create policy own_tp on public.billing_clients as restrictive for select
  using ((select public.own_all()) or id::text = any ((select public.own_seen())::text[]));

-- قايمة الممولين اللي الموقف الضريبي والفحوصات بيقروا منها: نفس الفلتر، من غير تغيير باقي الدالة
do $$ declare src text := pg_get_functiondef('public.tax_pos_clients()'::regprocedure); cut text; begin
  if position('own_seen' in src) = 0 then
    cut := regexp_replace(src, 'from (public\.)?billing_clients( b)?\s*;',
      'from (select * from billing_clients where (select public.own_all()) or id::text = any ((select public.own_seen())::text[])) b;', 'i');
    if cut = src then raise exception 'شغّل آخر نسخة من exam-data.sql الأول'; end if;
    execute cut;
  end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['fill_always(text)', 'fill_ok(text,int)', 'fill_state()', 'fill_set(text,text)', 'fill_open_set(text,boolean)', 'own_all()', 'own_me()', 'own_ids(text)', 'own_names(text)', 'own_job_ids(text[])', 'own_seen()'] loop
    execute 'revoke all on function public.' || f || ' from public'; end loop;
  foreach f in array array['fill_state()', 'fill_set(text,text)', 'fill_open_set(text,boolean)', 'own_all()', 'own_me()', 'own_ids(text)', 'own_names(text)', 'own_job_ids(text[])', 'own_seen()'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated'; end loop;
end $$;
notify pgrst, 'reload schema';
select 'يستكمل في أي وقت' as "البند", coalesce(nullif(public.resp_name('*', 'edata'), ''), 'لسه ما اتحددش: اختاره من الممولين ← توزيع المسؤولية') as "القيمة"
union all select 'ميعاد باقي الموظفين', to_char(t_from, 'HH24:MI') || ' - ' || to_char(t_to, 'HH24:MI') from public.fill_window;
