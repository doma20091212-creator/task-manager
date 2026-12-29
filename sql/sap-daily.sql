-- ═══════════════════ المتابعة اليومية لمنظومة الساب + مقارنتها بمتابعة السبت والثلاثاء (طلب حمادة 29 ديسمبر 2026) ═══════════════════
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد sap-check.sql وregulation.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي حاجة في متابعة السبت والثلاثاء.
--   • المدير العام بيبدأ متابعة اليوم بنفسه، فتنزل عند موظف واحد بس (حمادة احمد علي) بكل الممولين المستمرين. لو ما بدأهاش مفيش متابعة اليوم ده، والجمعة إجازة.
--   • الموظف بيعلّم من ساعة البدء لحد الساعة ٦ مساءً بتوقيت القاهرة، وبعدها بتتقفل.
--   • نتيجته مابتظهرش للمحاسبين، ومابيشوفش نتيجتهم. والمقارنة للمدير العام بس.
--   • مالهاش تأثير على التقييم ولا الخصومات.
--   • المتابعتين مابيفتحوش مهام: كل مستند بيترحّل للمدير العام في «تأكيد الحركات»، ومايتسجلش في أي مكان غير لما يأكده. نفس المستند من المتابعتين = حركة واحدة.

do $$ begin
  if to_regclass('public.sap_check_items') is null then raise exception 'شغّل ملف sap-check.sql الأول'; end if;
  if to_regprocedure('public.reg_tell(text,text,text)') is null then raise exception 'شغّل ملف regulation.sql الأول'; end if;
end $$;

-- ───── الموظف المسؤول (صف واحد) ─────
create table if not exists public.sap_day_who (one boolean primary key default true check (one), user_id text not null);
-- بالاسم أول مرة بس، ومن غير فرق بين (أ/ا) و(ة/ه) و(ى/ي). لو مالقاش حساب واحد بالظبط، المدير العام بيختاره من الصفحة
insert into public.sap_day_who(user_id)
  select min(u.id::text) from public.app_users u
   where u.status::text = 'approved' and not coalesce(u.is_gm, false)
     and regexp_replace(translate(btrim(u.name), 'أإآةى', 'اااهي'), '\s+', ' ', 'g') = 'حماده احمد علي'
  having count(*) = 1
on conflict (one) do nothing;

-- ───── الأيام اللي المدير العام بدأها، والممولين اللي كانوا مستمرين وقتها ─────
create table if not exists public.sap_days (
  day        date primary key,
  user_id    text not null,
  user_name  text not null,
  files      text[] not null,
  started_by text not null,
  started_at timestamptz not null default now()
);
create table if not exists public.sap_day_items (
  day      date not null references public.sap_days(day) on delete cascade,
  file_id  text not null references public.taxpayer_files(id) on delete cascade,
  result   text not null check (result in ('none', 'docs')),
  docs     jsonb not null default '[]'::jsonb,
  done_by  text,
  first_at timestamptz not null default now(),
  done_at  timestamptz not null default now(),
  primary key (day, file_id)
);
-- الفروق اللي المدير العام بلّغ عنها
create table if not exists public.sap_day_tells (key text primary key, to_name text, at timestamptz not null default now());

-- الجداول مقفولة خالص، والوصول بالدوال اللي تحت بس
alter table public.sap_day_who enable row level security;
alter table public.sap_days enable row level security;
alter table public.sap_day_items enable row level security;
alter table public.sap_day_tells enable row level security;
do $$ declare t text; r text; begin
  foreach t in array array['sap_day_who', 'sap_days', 'sap_day_items', 'sap_day_tells'] loop
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ميعاد القفل: ٦ مساءً (كان ٣ العصر). لتغييره غيّر الساعة هنا بس، والبرنامج بياخدها من هنا
create or replace function public.sapd_till() returns time
language sql immutable as $$ select time '18:00' $$;
create or replace function public.sapd_close(p_day date) returns timestamptz
language sql stable set search_path = public as $$ select (p_day + sapd_till()) at time zone 'Africa/Cairo' $$;

-- ───── حالة المتابعة: للمدير العام وللموظف المسؤول بس (غيرهم بيرجعله on = false) ─────
create or replace function public.sapd_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid()::text; gm boolean := coalesce(app_is_gm(), false); w record; mine boolean; d sap_days; op boolean;
begin
  select u.id::text id, u.name into w from sap_day_who x join app_users u on u.id::text = x.user_id and u.status::text = 'approved';
  mine := me is not null and me is not distinct from w.id;
  if not gm and not coalesce(mine, false) then return jsonb_build_object('on', false); end if;
  select * into d from sap_days where day = reg_day();
  op := d.day is not null and now() < sapd_close(d.day);
  return jsonb_build_object('on', true, 'gm', gm, 'today', reg_day(), 'open', op, 'close', to_char(sapd_till(), 'HH24:MI'),
    'can_start', gm and d.day is null and w.id is not null and extract(dow from reg_day()) <> 5 and now() < sapd_close(reg_day()),
    'user', case when w.id is null then null else jsonb_build_object('id', w.id, 'name', w.name) end,
    'count', (select count(*) from taxpayer_files f where btrim(coalesce(f.file_status, '')) = 'مستمر'),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'by', x.user_name, 'at', x.started_at, 'n', cardinality(x.files), 'done', i.done, 'docs', i.docs, 'last', i.last) order by x.day desc), '[]'::jsonb)
               from (select * from sap_days where gm or user_id = me order by day desc limit 90) x
               cross join lateral (select count(*) done, coalesce(sum(jsonb_array_length(q.docs)), 0) docs, max(q.first_at) last from sap_day_items q where q.day = x.day) i),
    'files', case when d.day is null or (d.user_id is distinct from me and not gm) then '[]'::jsonb else (
       select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'code', f.code, 'name', f.approved_name, 'task_name', f.task_name,
                'result', i.result, 'docs', i.docs, 'done_at', i.done_at,
                'sap_user', case when op and d.user_id = me then s.sap_user end, 'sap_pass', case when op and d.user_id = me then s.sap_pass end) order by f.serial, f.id), '[]'::jsonb)
         from taxpayer_files f left join taxpayer_secrets s on s.file_id = f.id left join sap_day_items i on i.day = d.day and i.file_id = f.id
        where f.id = any(d.files)) end);
end $$;

-- ───── المدير العام: اختيار الموظف، وبدء متابعة اليوم ─────
create or replace function public.sapd_who_set(p_user text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform reg_gm();
  if not exists (select 1 from app_users where id::text = p_user and status::text = 'approved' and not coalesce(is_gm, false)) then raise exception 'اختار الموظف'; end if;
  insert into sap_day_who(user_id) values (p_user) on conflict (one) do update set user_id = excluded.user_id;
end $$;

create or replace function public.sapd_start() returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); d date := reg_day(); w record; ids text[];
begin
  if extract(dow from d) = 5 then raise exception 'الجمعة إجازة'; end if;
  if now() >= sapd_close(d) then raise exception 'المتابعة اليومية بتتقفل الساعة ٦ مساءً. ابدأها بكرة الصبح'; end if;
  select u.id::text id, u.name into w from sap_day_who x join app_users u on u.id::text = x.user_id and u.status::text = 'approved';
  if w.id is null then raise exception 'اختار الموظف المسؤول الأول'; end if;
  select array_agg(f.id order by f.serial, f.id) into ids from taxpayer_files f where btrim(coalesce(f.file_status, '')) = 'مستمر';
  if ids is null then raise exception 'مفيش ممولين مستمرين'; end if;
  insert into sap_days(day, user_id, user_name, files, started_by) values (d, w.id, w.name, ids, me) on conflict (day) do nothing;
  if not found then return; end if;                       -- اتبدأت قبل كده: مفيش رسالة تانية
  perform reg_tell(me, w.id, 'المتابعة اليومية لمنظومة الساب بدأت النهارده (' || cardinality(ids) || ' ممول). افتح «متابعة منظومة الساب» وخلّصها قبل الساعة ٦ مساءً.');
end $$;

-- ───── الموظف: نتيجة ممول النهارده لحد الساعة ٦ ─────
create or replace function public.sapd_save(p_file text, p_result text, p_docs jsonb default '[]'::jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); d sap_days; v jsonb := case when p_result = 'docs' then coalesce(p_docs, '[]'::jsonb) else '[]'::jsonb end; old jsonb; g text; txt text; was int; cnt int;
begin
  select * into d from sap_days where day = reg_day() for update;
  if d.day is null then raise exception 'المدير العام لسه ما بدأش متابعة النهارده'; end if;
  if d.user_id <> me then raise exception 'المتابعة اليومية مش عندك'; end if;
  if now() >= sapd_close(d.day) then raise exception 'المتابعة اليومية اتقفلت الساعة ٦ مساءً'; end if;
  if not (p_file = any(d.files)) then raise exception 'الممول ده مش في متابعة النهارده'; end if;
  if p_result is null or p_result not in ('none', 'docs') then raise exception 'اختار النتيجة'; end if;
  if jsonb_typeof(v) <> 'array' or length(v::text) > 20000 then raise exception 'بيانات المستندات مش مظبوطة'; end if;
  if p_result = 'docs' and jsonb_array_length(v) = 0 then raise exception 'ضيف مستند واحد على الأقل'; end if;
  select docs into old from sap_day_items where day = d.day and file_id = p_file for update;
  select count(*) into was from sap_day_items where day = d.day and file_id = p_file;
  insert into sap_day_items(day, file_id, result, docs, done_by) values (d.day, p_file, p_result, v, d.user_name)
    on conflict (day, file_id) do update set result = excluded.result, docs = excluded.docs, done_at = now();
  -- رسالة للمدير العام مرتين بس: جلسة قربت (٣ أيام أو أقل)، ولما المتابعة تخلص. الباقي بيستناه في «تأكيد الحركات»
  if p_result = 'docs' and old is distinct from v then
    select string_agg('ميعاد جلسة ' || (x->>'session_date'), '، ') into txt from jsonb_array_elements(v) x
     where x->>'kind' = 'session' and x->>'session_date' ~ '^\d{4}-\d\d-\d\d$' and x->>'session_date' <= to_char(d.day + 3, 'YYYY-MM-DD');
    if txt is not null then
      for g in select id::text from app_users where coalesce(is_gm, false) and status::text = 'approved' loop
        perform reg_tell(me, g, 'المتابعة اليومية للساب، ' || coalesce((select approved_name from taxpayer_files where id = p_file), p_file) || ': ' || txt || '. مستنية تأكيدك في «تأكيد الحركات».');
      end loop;
    end if;
  end if;
  if was = 0 and (select count(*) from sap_day_items where day = d.day) = cardinality(d.files) then
    select coalesce(sum(jsonb_array_length(docs)), 0) into cnt from sap_day_items where day = d.day;
    for g in select id::text from app_users where coalesce(is_gm, false) and status::text = 'approved' loop
      perform reg_tell(me, g, 'المتابعة اليومية للساب خلصت. ' || case when cnt = 0 then 'مفيش مستندات جديدة.' else 'المستندات اللي اتلقت: ' || cnt || '. راجعها في «تأكيد الحركات».' end);
    end loop;
  end if;
end $$;

-- ───── المدير العام: بيانات المقارنة، وتبليغ صاحب الفرق ─────
create or replace function public.sapd_all() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform reg_gm();
  return jsonb_build_object(
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'files', files) order by day), '[]'::jsonb) from sap_days),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'file_id', file_id, 'result', result, 'docs', docs, 'done_at', done_at)), '[]'::jsonb) from sap_day_items),
    'tells', (select coalesce(jsonb_object_agg(key, at), '{}'::jsonb) from sap_day_tells));
end $$;

create or replace function public.sapd_tell(p_key text, p_to text, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); v text := nullif(btrim(coalesce(p_text, '')), ''); w text;
begin
  if v is null then raise exception 'اكتب الرسالة'; end if;
  if length(v) > 1000 or length(coalesce(p_key, '')) not between 1 and 500 then raise exception 'الكلام طويل قوي'; end if;
  select name into w from app_users where id::text = p_to and status::text = 'approved';
  if w is null then raise exception 'اختار الموظف'; end if;
  perform reg_tell(me, p_to, v);
  insert into sap_day_tells(key, to_name) values (p_key, w) on conflict (key) do update set to_name = excluded.to_name, at = now();
end $$;

-- ═════ تأكيد الحركات: مفيش مستند من المتابعتين بيتسجل غير بقرار المدير العام ═════
-- من متابعة ٢٩ ديسمبر ٢٠٢٦. اللي قبلها فضل زي ما هو
create table if not exists public.sap_conf_on (one boolean primary key default true check (one), since timestamptz not null default now());
insert into public.sap_conf_on default values on conflict (one) do nothing;
-- keys = بصمة المستند عند كل طرف. edit = تعديل لسه من غير تأكيد، ok = اتأكد، no = اترفض
create table if not exists public.sap_conf (
  id      bigint generated always as identity primary key,
  file_id text not null references public.taxpayer_files(id) on delete cascade,
  keys    text[] not null check (cardinality(keys) > 0),
  doc     jsonb not null,
  src     text[] not null default '{}',
  status  text not null check (status in ('edit', 'ok', 'no')),
  edited  boolean not null default false,
  reason  text,
  task_id text,
  by_name text,
  at      timestamptz not null default now()
);
create index if not exists sap_conf_file on public.sap_conf(file_id);
alter table public.sap_conf_on enable row level security;
alter table public.sap_conf enable row level security;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.sap_conf_on, public.sap_conf from %I', r); end if;
  end loop;
end $$;

-- المدير العام: كل القرارات. وغيره: قرارات المستندات اللي عنده هو بس (بيبعت بصمتها)
create or replace function public.sapc_state(p_files text[] default '{}', p_keys text[] default '{}') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare gm boolean := coalesce(app_is_gm(), false);
begin
  if app_uid() is null then raise exception 'سجّل دخولك الأول'; end if;
  return jsonb_build_object('since', (select since from sap_conf_on),
    'list', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'file_id', c.file_id, 'keys', case when gm then c.keys else array(select unnest(c.keys) intersect select unnest(p_keys)) end,
                'doc', c.doc, 'src', case when gm then c.src end, 'status', c.status, 'edited', c.edited, 'reason', c.reason, 'task_id', c.task_id, 'at', c.at) order by c.at desc), '[]'::jsonb)
               from sap_conf c where gm or (c.status <> 'edit' and c.file_id = any(p_files) and c.keys && p_keys)));
end $$;

create or replace function public.sapc_put(p_file text, p_keys text[], p_doc jsonb, p_status text, p_src text[], p_edited boolean default false, p_reason text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); v bigint;
begin
  if p_status is null or p_status not in ('edit', 'ok', 'no') then raise exception 'القرار مش مظبوط'; end if;
  if coalesce(cardinality(p_keys), 0) = 0 or jsonb_typeof(p_doc) is distinct from 'object' or length(p_doc::text) > 20000 then raise exception 'بيانات المستند مش مظبوطة'; end if;
  perform pg_advisory_xact_lock(hashtext('sapc|' || p_file));      -- ضغطتين على نفس الحركة = قرار واحد
  if exists (select 1 from sap_conf where file_id = p_file and status <> 'edit' and keys && p_keys) then raise exception 'الحركة دي اتاخد فيها قرار قبل كده'; end if;
  delete from sap_conf where file_id = p_file and status = 'edit' and keys && p_keys;
  insert into sap_conf(file_id, keys, doc, src, status, edited, reason, by_name)
    values (p_file, p_keys, p_doc, coalesce(p_src, '{}'), p_status, coalesce(p_edited, false), nullif(left(btrim(coalesce(p_reason, '')), 500), ''), (select name from app_users where id::text = me))
    returning id into v;
  return v;
end $$;

create or replace function public.sapc_task(p_id bigint, p_task text) returns void
language plpgsql security definer set search_path = public as $$
begin perform reg_gm(); update sap_conf set task_id = p_task where id = p_id and status = 'ok'; end $$;

-- رجوع للتأكيد: المرفوض، أو اللي اتأكد ومالوش مهمة
create or replace function public.sapc_undo(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform reg_gm();
  delete from sap_conf where id = p_id and task_id is null;
  if not found then raise exception 'الحركة دي اتسجلت على مهمة، فالتعديل بيتعمل من المهمة نفسها'; end if;
end $$;

-- قفل في قاعدة البيانات نفسها: مفيش موظف يقدر يسجّل حركة من متابعة الساب على مهمة، حتى لو فاتح نسخة قديمة من البرنامج
create or replace function public.sapc_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text := '(من متابعة منظومة الساب'; n text := coalesce(to_jsonb(new)->>'notes', ''); o text := '';
begin
  if tg_op = 'UPDATE' then o := coalesce(to_jsonb(old)->>'notes', ''); end if;
  if length(n) - length(replace(n, k, '')) > length(o) - length(replace(o, k, '')) and app_uid() is not null and not coalesce(app_is_gm(), false) then
    raise exception 'المستند ده لازم المدير العام يأكده الأول. حدّث الصفحة وسجّله تاني';
  end if;
  return new;
end $$;
do $$ begin
  if to_regclass('public.tasks') is not null then
    drop trigger if exists a_2_sapc on public.tasks;
    create trigger a_2_sapc before insert or update on public.tasks for each row execute function public.sapc_guard();
  end if;
end $$;

-- مرة واحدة: المهام اللي متابعة ٢٩ ديسمبر ٢٠٢٦ فتحتها قبل ما التأكيد يشتغل بترجع حركات مستنية التأكيد.
-- بس المهمة اللي اتفتحت من الساب يومها ولسه ماحدش اشتغل عليها. نسختها بتتحفظ هنا (وفي سلة المحذوفات). غير كده بتفضل وبتظهر للمدير العام يراجعها
create table if not exists public.sap_conf_back (task_id text primary key, task jsonb not null, at timestamptz not null default now());
alter table public.sap_conf_back enable row level security;
do $$ declare r text; t record; k text := '(من متابعة منظومة الساب'; g boolean; begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.sap_conf_back from %I', r); end if;
  end loop;
  if to_regclass('public.tasks') is null then return; end if;
  -- قفل المواعيد على المتابعة بيتوقف لحظة التصليح بس
  g := exists (select 1 from pg_trigger where tgname = 'sap_item_guard' and tgrelid = 'public.sap_check_items'::regclass);
  if g then alter table public.sap_check_items disable trigger sap_item_guard; end if;
  for t in
    select x.id::text id, to_jsonb(x) j from tasks x
     where x.id::text in (select d->>'exam_task_id' from sap_check_items i cross join lateral jsonb_array_elements(i.docs) d where i.check_date = '2026-12-29' and d ? 'exam_task_id')
       and not exists (select 1 from sap_check_items i cross join lateral jsonb_array_elements(i.docs) d where i.check_date <> '2026-12-29' and d->>'exam_task_id' = x.id::text)
       and not exists (select 1 from sap_conf c where c.task_id = x.id::text)
       and left(to_jsonb(x)->>'created_date', 10) = '2026-12-29' and to_jsonb(x)->>'status' = 'جديد'
       and coalesce(to_jsonb(x)->'stages', '[]'::jsonb) in ('[]'::jsonb, 'null'::jsonb, '""'::jsonb, '"[]"'::jsonb)
       and not exists (select 1 from regexp_split_to_table(coalesce(to_jsonb(x)->>'notes', ''), E'\n') l where position(k in l) = 0)
  loop
    begin
      insert into sap_conf_back(task_id, task) values (t.id, t.j) on conflict (task_id) do nothing;
      delete from tasks where id::text = t.id;
      if found then
        update sap_check_items i set docs = (select jsonb_agg(case when d->>'exam_task_id' = t.id then d - 'exam_task_id' else d end order by n) from jsonb_array_elements(i.docs) with ordinality q(d, n))
         where i.check_date = '2026-12-29' and exists (select 1 from jsonb_array_elements(i.docs) d where d->>'exam_task_id' = t.id);
      end if;
    exception when others then raise notice 'المهمة % فضلت مكانها: %', t.id, sqlerrm;
    end;
  end loop;
  if g then alter table public.sap_check_items enable trigger sap_item_guard; end if;
end $$;

-- ───── الصلاحيات ─────
do $$ declare f text; r text; begin
  foreach f in array array['sapd_till()', 'sapd_close(date)', 'sapd_state()', 'sapd_who_set(text)', 'sapd_start()', 'sapd_save(text, text, jsonb)', 'sapd_all()', 'sapd_tell(text, text, text)',
      'sapc_state(text[], text[])', 'sapc_put(text, text[], jsonb, text, text[], boolean, text)', 'sapc_task(bigint, text)', 'sapc_undo(bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function public.%s to %I', f, r); end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- للتأكد: الموظف المسؤول عن المتابعة اليومية (لو فاضي، اختاره من الصفحة)
select (select u.name from public.sap_day_who w join public.app_users u on u.id::text = w.user_id) as "المتابعة اليومية عند", to_char(public.sapd_till(), 'HH24:MI') as "بتتقفل الساعة",
       (select count(*) from public.sap_conf_back) as "مهام النهارده اللي رجعت للتأكيد";
