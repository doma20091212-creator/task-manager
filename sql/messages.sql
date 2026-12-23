-- ═══════════════════ الرسائل ═══════════════════
-- محادثات خاصة بين أي اتنين في المكتب + محادثة واحدة «المكتب كله».
--   • الرسالة الخاصة مابيقرأهاش من البرنامج غير طرفيها، حتى المدير العام، وحتى لو شغال بصفة موظف.
--     الجداول مقفولة على الكل، والقراءة والكتابة من الدوال اللي تحت بس، وكل دالة بتعرف مين اللي داخل من تسجيل الدخول نفسه.
--   • الرسالة ممكن يبقى معاها مهمة من البرنامج و/أو ملف لحد 5 ميجا.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.

create table if not exists public.msg_messages (
  id         bigint generated always as identity primary key,
  from_id    text not null,
  to_id      text,                       -- فاضي = المكتب كله
  body       text not null default '',
  task       jsonb,                      -- {id, title, client, due} وقت الإرسال
  file_name  text,
  file_type  text,
  file_size  int,
  created_at timestamptz not null default now(),
  read_at    timestamptz                 -- للخاص بس
);
create index if not exists msg_pair_idx on public.msg_messages (least(from_id, to_id), greatest(from_id, to_id), id desc) where to_id is not null;
create index if not exists msg_office_idx on public.msg_messages (id desc) where to_id is null;
create index if not exists msg_unread_idx on public.msg_messages (to_id, from_id) where read_at is null and to_id is not null;

create table if not exists public.msg_files (
  msg_id bigint primary key references public.msg_messages(id) on delete cascade,
  data   bytea not null
);
-- آخر رسالة قراها كل واحد في «المكتب كله»، وآخر مرة كان فاتح البرنامج
create table if not exists public.msg_people (
  user_id text primary key,
  last_id bigint not null default 0,
  last_on timestamptz not null default now()
);

-- من غير أي policy = محدش يقرا الجداول مباشرة
alter table public.msg_messages enable row level security;
alter table public.msg_files enable row level security;
alter table public.msg_people enable row level security;

create or replace function public.msg_me() returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid()::text;
begin
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  return me;
end $$;

create or replace function public.msg_json(m public.msg_messages, me text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when m.id is null then null else jsonb_build_object('id', m.id, 'from', m.from_id, 'to', m.to_id, 'body', m.body, 'task', m.task, 'at', m.created_at,
    'file', case when m.file_name is not null then jsonb_build_object('name', m.file_name, 'type', m.file_type, 'size', m.file_size) end,
    'read', case when m.from_id <> me then null
                 when m.to_id is not null then (m.read_at is not null)::int
                 else (select count(*)::int from msg_people p join app_users u on u.id::text = p.user_id where u.status = 'approved' and p.user_id <> me and p.last_id >= m.id) end) end $$;

-- قايمة المحادثات: آخر رسالة وعدد اللي ما اتقراش، ومين متصل دلوقتي
create or replace function public.msg_list() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := msg_me(); seen bigint;
begin
  insert into msg_people as p (user_id, last_id) values (me, coalesce((select max(id) from msg_messages where to_id is null), 0))
    on conflict (user_id) do update set last_on = now() where p.last_on < now() - interval '30 seconds';
  select last_id into seen from msg_people where user_id = me;
  return jsonb_build_object(
    'office', jsonb_build_object(
      'last', (select msg_json(m, me) from msg_messages m where m.to_id is null order by m.id desc limit 1),
      'unread', (select count(*) from msg_messages m where m.to_id is null and m.id > seen and m.from_id <> me)),
    'chats', (select coalesce(jsonb_agg(jsonb_build_object('uid', c.other, 'last', msg_json(c.m, me),
                'unread', (select count(*) from msg_messages x where x.to_id = me and x.from_id = c.other and x.read_at is null))), '[]'::jsonb)
              from (select distinct on (o.other) o.other, o.m from (
                      select case when m.from_id = me then m.to_id else m.from_id end as other, m from msg_messages m
                       where m.to_id is not null and me in (m.from_id, m.to_id)) o
                    order by o.other, (o.m).id desc) c),
    'online', (select coalesce(jsonb_agg(user_id), '[]'::jsonb) from msg_people where last_on > now() - interval '100 seconds'));
end $$;

-- رسايل محادثة واحدة، 50 في المرة. p_with فاضي = المكتب كله
create or replace function public.msg_thread(p_with text default null, p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := msg_me();
begin
  return (select coalesce(jsonb_agg(msg_json(m, me) order by m.id), '[]'::jsonb) from (
    select * from msg_messages x
     where (p_before is null or x.id < p_before)
       and case when p_with is null then x.to_id is null
                else x.to_id is not null and least(x.from_id, x.to_id) = least(me, p_with) and greatest(x.from_id, x.to_id) = greatest(me, p_with) end
     order by x.id desc limit 50) m);
end $$;

create or replace function public.msg_read(p_with text, p_upto bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me text := msg_me();
begin
  if p_with is null then
    update msg_people set last_id = least(p_upto, (select max(id) from msg_messages where to_id is null)) where user_id = me and last_id < p_upto;
  else
    update msg_messages set read_at = now() where to_id = me and from_id = p_with and id <= p_upto and read_at is null;
  end if;
end $$;

create or replace function public.msg_send(p_to text, p_body text, p_task text default null, p_file_name text default null, p_file_type text default null, p_file_data text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := msg_me(); t jsonb; f bytea; m public.msg_messages; b text := btrim(coalesce(p_body, ''));
begin
  if p_to is not null and (p_to = me or not exists (select 1 from app_users where id::text = p_to and status = 'approved')) then raise exception 'الموظف ده مش موجود'; end if;
  if length(b) > 4000 then raise exception 'الرسالة طويلة قوي'; end if;
  if coalesce(p_task, '') <> '' then
    select to_jsonb(x) into t from tasks x where x.id::text = p_task;
    if t is null then raise exception 'المهمة مش موجودة'; end if;
    t := jsonb_build_object('id', t->>'id', 'title', coalesce(nullif(t->>'tax_label', ''), t->>'title'), 'client', t->>'client', 'due', left(t->>'due_date', 10));
  end if;
  if p_file_data is not null then
    if length(p_file_data) > 7100000 then raise exception 'الملف أكبر من 5 ميجا'; end if;
    f := decode(p_file_data, 'base64');
    if octet_length(f) = 0 then raise exception 'الملف فاضي'; end if;
    if octet_length(f) > 5 * 1024 * 1024 then raise exception 'الملف أكبر من 5 ميجا'; end if;
  end if;
  if b = '' and t is null and f is null then raise exception 'اكتب الرسالة'; end if;
  insert into msg_messages(from_id, to_id, body, task, file_name, file_type, file_size)
  values (me, p_to, b, t, case when f is not null then left(coalesce(nullif(btrim(p_file_name), ''), 'ملف'), 200) end,
          case when f is not null then left(coalesce(p_file_type, ''), 100) end, octet_length(f)) returning * into m;
  if f is not null then insert into msg_files values (m.id, f); end if;
  return msg_json(m, me);
end $$;

create or replace function public.msg_file(p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := msg_me();
begin
  return (select replace(encode(f.data, 'base64'), E'\n', '') from msg_files f join msg_messages m on m.id = f.msg_id
           where f.msg_id = p_id and (m.to_id is null or me in (m.from_id, m.to_id)));
end $$;

-- البحث في رسايل صاحب الحساب والمكتب كله بس
create or replace function public.msg_find(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := msg_me(); q text := lower(btrim(coalesce(p_q, '')));
begin
  if length(q) < 2 then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(msg_json(m, me) order by m.id desc), '[]'::jsonb) from (
    select * from msg_messages x where (x.to_id is null or me in (x.from_id, x.to_id))
       and position(q in lower(x.body || ' ' || coalesce(x.file_name, '') || ' ' || coalesce(x.task->>'title', '') || ' ' || coalesce(x.task->>'client', ''))) > 0
     order by x.id desc limit 30) m);
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['msg_list()', 'msg_thread(text, bigint)', 'msg_read(text, bigint)', 'msg_send(text, text, text, text, text, text)', 'msg_file(bigint)', 'msg_find(text)',
                           'msg_me()', 'msg_json(public.msg_messages, text)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      continue when not exists (select 1 from pg_roles where rolname = r);
      if f like 'msg_me%' or f like 'msg_json%' then execute format('revoke all on function public.%s from %I', f, r);
      else execute format('grant execute on function public.%s to %I', f, r); end if;
      execute format('revoke all on public.msg_messages, public.msg_files, public.msg_people from %I', r);
    end loop;
  end loop;
  -- الموقوف إيقاف كامل مابيبعتش رسايل (لو suspension.sql متشغّل)
  if to_regprocedure('public.sus_full_guard()') is not null then
    drop trigger if exists a_0_sus on public.msg_messages;
    create trigger a_0_sus before insert or update or delete on public.msg_messages for each statement execute function public.sus_full_guard();
  end if;
end $$;

notify pgrst, 'reload schema';
