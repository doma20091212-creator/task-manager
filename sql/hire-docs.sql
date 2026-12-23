-- ═══════════════════ مسوغات التعيين ═══════════════════
-- ملف تعيين لكل موظف: المستندات المطلوبة حسب النوع، والموظف يرفعها، والمراجع يقبلها أو يرفضها بسبب.
--   • الموظف بيشوف ملفه هو بس. المدير العام بيشوف الكل، ومعاه اللي يختارهم «مراجعين»، والمراجع مايراجعش ملفه ولا يشوف ملف المدير العام.
--   • الجداول مقفولة على الكل، والقراءة والكتابة من الدوال اللي تحت بس، وكل دالة بتعرف مين اللي داخل من تسجيل الدخول نفسه.
--   • الملفات PDF أو صور JPG بس، ولحد 5 ميجا للمستند الواحد (وشين البطاقة مثلاً مع بعض).
--   • لو الموظف اتشال من البرنامج، ملفه بيفضل محفوظ.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.

create table if not exists public.hire_people (
  user_id text primary key,
  gender  text check (gender in ('m', 'f'))
);
create table if not exists public.hire_docs (
  user_id     text not null,
  doc         text not null,
  status      text not null default 'review' check (status in ('review', 'ok', 'bad', 'waived')),   -- بانتظار المراجعة | مقبول | مرفوض | مش مطلوب منه
  reason      text,
  expires     date,
  uploaded_by text,
  uploaded_at timestamptz,
  reviewed_by text,
  reviewed_at timestamptz,
  primary key (user_id, doc)
);
create table if not exists public.hire_files (
  id      bigint generated always as identity primary key,
  user_id text not null,
  doc     text not null,
  name    text not null,
  type    text not null,
  size    int  not null,
  data    bytea not null,
  foreign key (user_id, doc) references public.hire_docs(user_id, doc) on delete cascade
);
create index if not exists hire_files_doc_idx on public.hire_files (user_id, doc);
create table if not exists public.hire_reviewers (user_id text primary key);

-- من غير أي policy = محدش يقرا الجداول مباشرة
alter table public.hire_people enable row level security;
alter table public.hire_docs enable row level security;
alter table public.hire_files enable row level security;
alter table public.hire_reviewers enable row level security;

create or replace function public.hire_me() returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid()::text;
begin
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  return me;
end $$;

-- مراجع؟ (المدير العام أو اللي هو اختاره)
create or replace function public.hire_can() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app_is_gm(), false) or exists (select 1 from hire_reviewers where user_id = app_uid()::text) $$;

-- يقدر يراجع ملف الموظف ده؟
create or replace function public.hire_may(p_user text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app_is_gm(), false) or (hire_can() and p_user is distinct from app_uid()::text
    and not exists (select 1 from app_users where id::text = p_user and is_gm)) $$;

create or replace function public.hire_json(p_user text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', u.id::text, 'name', u.name, 'status', u.status,
    'gender', (select gender from hire_people where user_id = u.id::text),
    'docs', (select coalesce(jsonb_object_agg(d.doc, jsonb_build_object('status', d.status, 'reason', d.reason, 'expires', d.expires, 'at', d.uploaded_at,
        'files', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'type', f.type, 'size', f.size) order by f.id), '[]'::jsonb)
                    from hire_files f where f.user_id = d.user_id and f.doc = d.doc))), '{}'::jsonb)
      from hire_docs d where d.user_id = u.id::text))
  from app_users u where u.id::text = p_user $$;

-- ملفي أنا، وهل أنا مراجع، وكام مستند مستني مراجعتي، وكام مستند هينتهي خلال شهر
create or replace function public.hire_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := hire_me();
begin
  return jsonb_build_object('me', hire_json(me), 'can', hire_can(),
    'pend', case when hire_can() then (select count(*) from hire_docs d join app_users u on u.id::text = d.user_id
                                        where d.status = 'review' and u.status = 'approved' and hire_may(d.user_id)) else 0 end,
    'soon', case when hire_can() then (select count(*) from hire_docs d join app_users u on u.id::text = d.user_id
                                        where d.status = 'ok' and d.expires <= (now() at time zone 'Africa/Cairo')::date + 30 and u.status = 'approved' and hire_may(d.user_id)) else 0 end);
end $$;

create or replace function public.hire_get(p_user text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_user is distinct from hire_me() and not hire_may(p_user) then raise exception 'ملف التعيين ده مش متاح ليك'; end if;
  return hire_json(p_user);
end $$;

-- كل الموظفين للمراجع. اللي اتشال من البرنامج بيظهر لو ليه ملف محفوظ
create or replace function public.hire_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform hire_me();
  if not hire_can() then raise exception 'ملفات التعيين للمراجعين بس'; end if;
  return jsonb_build_object(
    'people', (select coalesce(jsonb_agg(hire_json(u.id::text) order by u.name), '[]'::jsonb) from app_users u
                where not coalesce(u.is_gm, false) and hire_may(u.id::text)
                  and (u.status = 'approved' or exists (select 1 from hire_docs d where d.user_id = u.id::text))),
    'reviewers', case when app_is_gm() then (select coalesce(jsonb_agg(user_id), '[]'::jsonb) from hire_reviewers) else '[]'::jsonb end);
end $$;

-- النوع: الموظف بيحدده لنفسه أول مرة بس، وبعدها المراجع اللي يغيّره
create or replace function public.hire_gender(p_user text, p_gender text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := hire_me();
begin
  if p_gender is null or p_gender not in ('m', 'f') then raise exception 'اختار ذكر أو أنثى'; end if;
  if not hire_may(p_user) and (p_user is distinct from me or exists (select 1 from hire_people where user_id = me and gender is not null)) then
    raise exception 'النوع متسجل قبل كده، المدير بس اللي يغيّره'; end if;
  if not exists (select 1 from app_users where id::text = p_user) then raise exception 'الموظف ده مش موجود'; end if;
  insert into hire_people(user_id, gender) values (p_user, p_gender) on conflict (user_id) do update set gender = excluded.gender;
  return hire_json(p_user);
end $$;

-- رفع مستند. p_files = [{"name": "...", "data": "base64"}]، وبيحل محل اللي قبله
create or replace function public.hire_put(p_user text, p_doc text, p_files jsonb, p_expires date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := hire_me(); hr boolean := hire_may(p_user); d public.hire_docs; f jsonb; b bytea; total int := 0; t text;
begin
  if p_user is distinct from me and not hr then raise exception 'ملف التعيين ده مش متاح ليك'; end if;
  if not exists (select 1 from app_users where id::text = p_user and status = 'approved') then raise exception 'الموظف ده مش موجود'; end if;
  if p_doc is null or p_doc <> all (array['id', 'birth', 'degree', 'criminal', 'work_card', 'insurance', 'medical', 'photos', 'cv', 'syndicate',
      'military', 'military_card', 'public_service', 'contract', 's1', 'start', 'secrecy', 'custody']) then raise exception 'المستند ده مش معروف'; end if;
  if not hr and p_doc in ('contract', 's1', 'start', 'secrecy', 'custody') then raise exception 'المستند ده بيجهزه المكتب'; end if;
  select * into d from hire_docs where user_id = p_user and doc = p_doc for update;
  if not hr and d.status = 'waived' then raise exception 'المستند ده مش مطلوب منك'; end if;
  if not hr and d.status = 'ok' and (d.expires is null or d.expires > (now() at time zone 'Africa/Cairo')::date + 60) then raise exception 'المستند ده اتقبل خلاص'; end if;
  if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 then raise exception 'اختار الملف الأول'; end if;
  if jsonb_array_length(p_files) > 6 then raise exception '6 ملفات بالكتير للمستند الواحد'; end if;
  if length(p_files::text) > 7200000 then raise exception 'حجم الملفات أكبر من 5 ميجا'; end if;

  insert into hire_docs as x (user_id, doc, status, expires, uploaded_by, uploaded_at, reviewed_by, reviewed_at)
    values (p_user, p_doc, case when hr then 'ok' else 'review' end, p_expires, me, now(), case when hr then me end, case when hr then now() end)
    on conflict (user_id, doc) do update set status = excluded.status, reason = null, expires = excluded.expires, uploaded_by = excluded.uploaded_by,
      uploaded_at = excluded.uploaded_at, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;
  delete from hire_files where user_id = p_user and doc = p_doc;
  for f in select * from jsonb_array_elements(p_files) loop
    b := decode(coalesce(f->>'data', ''), 'base64'); total := total + octet_length(b);
    t := case when substring(b from 1 for 4) = '\x25504446'::bytea then 'application/pdf' when substring(b from 1 for 3) = '\xffd8ff'::bytea then 'image/jpeg' end;
    if t is null then raise exception 'الملف لازم يكون PDF أو صورة'; end if;
    if total > 5 * 1024 * 1024 then raise exception 'حجم الملفات أكبر من 5 ميجا'; end if;
    insert into hire_files(user_id, doc, name, type, size, data)
      values (p_user, p_doc, left(coalesce(nullif(btrim(f->>'name'), ''), 'ملف'), 150), t, octet_length(b), b);
  end loop;
  return hire_json(p_user);
end $$;

-- قبول أو رفض بسبب. المرفوض بيوصل للموظف كرسالة خاصة من المراجع (لو messages.sql متشغّل)
create or replace function public.hire_review(p_user text, p_doc text, p_ok boolean, p_reason text default null, p_expires date default null, p_title text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := hire_me(); r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not hire_may(p_user) then raise exception 'المراجعة دي مش متاحة ليك'; end if;
  if p_ok is null then raise exception 'اختار قبول أو رفض'; end if;
  if not p_ok and r is null then raise exception 'اكتب سبب الرفض'; end if;
  if length(r) > 500 then raise exception 'السبب طويل قوي'; end if;
  if not exists (select 1 from hire_files where user_id = p_user and doc = p_doc) then raise exception 'المستند ده لسه ما اترفعش'; end if;
  update hire_docs set status = case when p_ok then 'ok' else 'bad' end, reason = case when not p_ok then r end,
    expires = case when p_ok then p_expires else expires end, reviewed_by = me, reviewed_at = now() where user_id = p_user and doc = p_doc;
  if not p_ok and p_user <> me and to_regclass('public.msg_messages') is not null then
    execute 'insert into public.msg_messages(from_id, to_id, body) values ($1, $2, $3)'
      using me, p_user, 'مسوغات التعيين: «' || left(coalesce(nullif(btrim(p_title), ''), 'مستند'), 100) || '» محتاج يترفع تاني. السبب: ' || r;
  end if;
  return hire_json(p_user);
end $$;

-- «مش مطلوب منه» (زي برنت التأمينات لحد عمره ما اشتغل)، أو ترجيعه مطلوب
create or replace function public.hire_waive(p_user text, p_doc text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := hire_me();
begin
  if not hire_may(p_user) then raise exception 'المراجعة دي مش متاحة ليك'; end if;
  if exists (select 1 from hire_files where user_id = p_user and doc = p_doc) then raise exception 'المستند ده مرفوع بالفعل'; end if;
  if p_on then
    insert into hire_docs(user_id, doc, status, reviewed_by, reviewed_at) values (p_user, p_doc, 'waived', me, now())
      on conflict (user_id, doc) do update set status = 'waived', reviewed_by = me, reviewed_at = now();
  else delete from hire_docs where user_id = p_user and doc = p_doc and status = 'waived'; end if;
  return hire_json(p_user);
end $$;

-- الملف نفسه: لصاحبه وللمراجع بس
create or replace function public.hire_file(p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := hire_me();
begin
  return (select replace(encode(f.data, 'base64'), E'\n', '') from hire_files f where f.id = p_id and (f.user_id = me or hire_may(f.user_id)));
end $$;

-- المدير العام يختار مين يراجع معاه
create or replace function public.hire_reviewers_set(p_users text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(app_is_gm(), false) then raise exception 'المدير العام بس اللي يحدد المراجعين'; end if;
  delete from hire_reviewers where user_id <> all (coalesce(p_users, '{}'));
  insert into hire_reviewers select u.id::text from app_users u where u.id::text = any (p_users) and u.status = 'approved' on conflict do nothing;
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['hire_me()', 'hire_can()', 'hire_may(text)', 'hire_json(text)', 'hire_state()', 'hire_get(text)', 'hire_list()', 'hire_gender(text, text)',
                           'hire_put(text, text, jsonb, date)', 'hire_review(text, text, boolean, text, date, text)', 'hire_waive(text, text, boolean)', 'hire_file(bigint)', 'hire_reviewers_set(text[])'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      continue when not exists (select 1 from pg_roles where rolname = r);
      if f ~ '^hire_(me|can|may|json)\(' then execute format('revoke all on function public.%s from %I', f, r);
      else execute format('grant execute on function public.%s to %I', f, r); end if;
      execute format('revoke all on public.hire_people, public.hire_docs, public.hire_files, public.hire_reviewers from %I', r);
    end loop;
  end loop;
  -- الموقوف إيقاف كامل مابيرفعش ولا بيراجع (لو suspension.sql متشغّل)
  if to_regprocedure('public.sus_full_guard()') is not null then
    drop trigger if exists a_0_sus on public.hire_docs;
    create trigger a_0_sus before insert or update or delete on public.hire_docs for each statement execute function public.sus_full_guard();
  end if;
end $$;

notify pgrst, 'reload schema';
