-- ═══════════════════ متابعة منظومة الساب: المواعيد والتحويل و«خصم عدم متابعة الساب» (طلب حمادة 26 ديسمبر 2026) ═══════════════════
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد sap-check.sql وpayroll.sql. آمن لو اتشغّل أكتر من مرة، ومش بيمسح أي بيانات.
--   • التسليم: السبت لحد الساعة ١ الضهر، والتلات لحد ٤ العصر (من متابعة 29/12/2026، واللي قبلها كان ٧ مساءً).
--   • بعد الميعاد المحاسب مايقدرش يعلّم. المدير العام بس يحوّل اللي فاضل لموظف تاني أو لنفس الموظف، وكله بيتقفل الساعة ٦ مساءً.
--   • أي محاسب فاضل عنده ممول واحد أو أكتر عند الميعاد عليه «خصم عدم متابعة الساب» (اتحوّل أو لأ): أول مرة يوم، تاني مرة يوم ونص، وبعدها يومين،
--     والتكرار خلال 6 شهور من المرة اللي قبلها. مفيش خصم لو كان في إجازة أو عطلة اليوم ده. الخصم من 1/1/2027 بس، وجوه حد أجر 5 أيام في الشهر (مادة 37).
--   • الموظف بيكتب رده من صفحة متابعة الساب، والخصم مابيدخلش المرتب غير لما المدير العام يوافق عليه من كشف المرتبات (أو يعفيه بسبب).
--   • إعادة الفتح (طلب حمادة 2 يناير 2027): المدير العام يفتح متابعة أي يوم بعد ميعادها أو بعد القفل، لكل الموظفين أو لموظف واحد، لحد ميعاد
--     بيحدده (آخره 7 أيام)، وبتتقفل لوحدها. الخصم والتأخير في التقييم بيفضلوا محسوبين على الميعاد الأصلي.
--   • الملف بيحدّث 3 دوال في كشف المرتبات (pay_events وpay_data وpay_decide) بنفس اللي في payroll.sql، فأي جزاء قديم بيفضل زي ما هو.

do $$ begin
  if to_regclass('public.sap_check_items') is null then raise exception 'شغّل ملف sap-check.sql الأول'; end if;
  if to_regprocedure('public.pay_events(text,date,date)') is null then raise exception 'شغّل ملف payroll.sql الأول'; end if;
end $$;

-- ───── المواعيد (بتوقيت القاهرة) ─────
create or replace function public.sap_deadline(p_day date) returns timestamptz
language sql stable set search_path = public as $$
  select (p_day + case when p_day < date '2026-12-29' then time '19:00' when extract(dow from p_day) = 6 then time '13:00'
                       when extract(dow from p_day) = 2 then time '16:00' else time '19:00' end) at time zone 'Africa/Cairo' $$;
create or replace function public.sap_close(p_day date) returns timestamptz
language sql stable set search_path = public as $$ select (p_day + time '18:00') at time zone 'Africa/Cairo' $$;

-- ───── أول مرة الممول اتعلّم عليه (التعديل بعد كده مابيغيّرهاش) ─────
alter table public.sap_check_items add column if not exists first_at timestamptz;
update public.sap_check_items set first_at = done_at where first_at is null;
alter table public.sap_check_items alter column first_at set default now();

-- ───── التحويلات: سطر لكل ممول في يوم المتابعة ─────
create table if not exists public.sap_moves (
  check_date date not null references public.sap_checks(check_date) on delete cascade,
  file_id    text not null references public.taxpayer_files(id) on delete cascade,
  from_user  text,                -- المحاسب المسؤول وقت التحويل
  from_name  text,
  to_user    text not null,
  to_name    text,
  by_user    text not null,
  at         timestamptz not null default now(),
  primary key (check_date, file_id)
);
create index if not exists sap_moves_to on public.sap_moves(to_user, check_date);

-- رد الموظف على الخصم قبل قرار المدير العام
create table if not exists public.sap_replies (
  user_id text not null,
  day     date not null,
  reply   text not null,
  at      timestamptz not null default now(),
  primary key (user_id, day)
);

create or replace function public.sap_mv_ok(p_day date, p_file text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from sap_moves m where m.check_date = p_day and m.file_id = p_file and m.to_user = public.app_uid()::text) $$;

-- ───── إعادة فتح المتابعة بعد الميعاد: سطر لكل الموظفين (*) أو لموظف، لحد until ─────
create table if not exists public.sap_reopens (
  check_date date not null references public.sap_checks(check_date) on delete cascade,
  user_id    text not null,       -- * = كل الموظفين
  until      timestamptz not null,
  by_user    text not null,
  at         timestamptz not null default now(),
  primary key (check_date, user_id)
);
create or replace function public.sap_reopened(p_day date) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_uid() is not null
     and exists (select 1 from sap_reopens o where o.check_date = p_day and o.user_id in ('*', public.app_uid()::text) and o.until > now()) $$;
alter table public.sap_reopens enable row level security;
drop policy if exists sapo_read on public.sap_reopens;
create policy sapo_read on public.sap_reopens for select using (public.app_is_gm() or (public.app_uid() is not null and user_id in ('*', public.app_uid()::text)));

alter table public.sap_moves enable row level security;
alter table public.sap_replies enable row level security;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    continue when not exists (select 1 from pg_roles where rolname = r);
    execute format('revoke insert, update, delete on public.sap_moves, public.sap_reopens from %I', r);
    execute format('grant select on public.sap_reopens to %I', r);
    execute format('revoke all on public.sap_replies from %I', r);
  end loop;
end $$;
drop policy if exists sapm_read on public.sap_moves;
create policy sapm_read on public.sap_moves for select using (public.app_uid() is not null and (public.sap_all() or to_user = public.app_uid()::text or public.sap_file_ok(file_id)));

-- اللي اتحوّله ممول يشوفه ويعلّم عليه في يوم التحويل بس (بالإضافة لصلاحيات sap-check.sql زي ما هي)
drop policy if exists sapi_mv_read on public.sap_check_items;
drop policy if exists sapi_mv_ins on public.sap_check_items;
drop policy if exists sapi_mv_upd on public.sap_check_items;
create policy sapi_mv_read on public.sap_check_items for select using (public.sap_mv_ok(check_date, file_id));
create policy sapi_mv_ins on public.sap_check_items for insert with check (public.sap_mv_ok(check_date, file_id));
create policy sapi_mv_upd on public.sap_check_items for update using (public.sap_mv_ok(check_date, file_id)) with check (public.sap_mv_ok(check_date, file_id));

-- ───── القفل: بعد الميعاد اللي اتحوّله بس، وبعد ٦ مساءً مقفول على الكل (المدير العام يقدر يصحّح) ─────
create or replace function public.sap_item_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare d date := coalesce(new.check_date, old.check_date); f text := coalesce(new.file_id, old.file_id); mv boolean; other boolean;
begin
  if tg_op = 'INSERT' then new.first_at := now();
  elsif tg_op = 'UPDATE' then new.first_at := coalesce(old.first_at, old.done_at); end if;
  if coalesce(public.app_is_gm(), false) then if tg_op = 'DELETE' then return old; end if; return new; end if;
  mv := public.sap_mv_ok(d, f);
  other := exists (select 1 from sap_moves m where m.check_date = d and m.file_id = f and m.to_user is distinct from public.app_uid()::text);
  if other then raise exception 'الممول ده اتحوّل لموظف تاني'; end if;
  if public.sap_reopened(d) then if tg_op = 'DELETE' then return old; end if; return new; end if;      -- المدير العام فتحها تاني
  if now() >= public.sap_close(d) then raise exception 'متابعة منظومة الساب يوم % اتقفلت الساعة ٦ مساءً', d; end if;
  if now() > public.sap_deadline(d) and not mv then
    raise exception 'ميعاد متابعة يوم % خلص الساعة %، والمدير العام بس يقدر يحوّل اللي فاضل', d, to_char(public.sap_deadline(d) at time zone 'Africa/Cairo', 'HH24:MI');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists sap_item_guard on public.sap_check_items;
create trigger sap_item_guard before insert or update or delete on public.sap_check_items for each row execute function public.sap_item_guard();

-- ───── الممولين اللي اتحوّلوا للمستخدم النهارده (أو في يوم اتفتح له تاني)، مع يوزر وباسورد منظومة الساب ─────
create or replace function public.sap_moved_files() returns table (check_date date, id text, code text, name text, task_name text, accountant text, sap_user text, sap_pass text)
language sql stable security definer set search_path = public as $$
  select m.check_date, f.id, f.code, f.approved_name, f.task_name, f.accountant, s.sap_user, s.sap_pass
    from sap_moves m join taxpayer_files f on f.id = m.file_id left join taxpayer_secrets s on s.file_id = f.id
   where public.app_uid() is not null and m.to_user = public.app_uid()::text and (m.check_date = public.reg_day() or public.sap_reopened(m.check_date))
   order by m.check_date desc, f.serial, f.id $$;

-- ───── التحويل (المدير العام بس، بعد الميعاد ولحد ٦ مساءً) ─────
create or replace function public.sap_move(p_day date, p_files text[], p_to text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); t record; r record; n int := 0; names text := ''; by_acc jsonb := '{}'::jsonb; k text; dl text;
begin
  if p_day is distinct from reg_day() then raise exception 'التحويل بيبقى في نفس يوم المتابعة'; end if;
  if not exists (select 1 from sap_checks where check_date = p_day) then raise exception 'مفيش متابعة اليوم ده'; end if;
  dl := to_char(sap_deadline(p_day) at time zone 'Africa/Cairo', 'HH24:MI');
  if now() <= sap_deadline(p_day) then raise exception 'ميعاد المتابعة لسه ماخلصش (الساعة %)', dl; end if;
  if now() >= sap_close(p_day) then raise exception 'المتابعة اتقفلت الساعة ٦ مساءً'; end if;
  select u.id::text id, u.name into t from app_users u where u.id::text = p_to and u.status = 'approved';
  if not found then raise exception 'اختار الموظف'; end if;
  if coalesce(array_length(p_files, 1), 0) = 0 then raise exception 'اختار الممولين'; end if;
  for r in select f.id, f.approved_name nm, btrim(coalesce(f.accountant, '')) acc,
                  (select u.id::text from app_users u where btrim(u.name) = btrim(f.accountant) order by u.id limit 1) acc_id
             from taxpayer_files f
            where f.id = any(p_files) and btrim(coalesce(f.file_status, '')) = 'مستمر'
              and not exists (select 1 from sap_check_items i where i.check_date = p_day and i.file_id = f.id)
            order by f.serial, f.id loop
    insert into sap_moves(check_date, file_id, from_user, from_name, to_user, to_name, by_user) values (p_day, r.id, r.acc_id, r.acc, t.id, t.name, me)
      on conflict (check_date, file_id) do update set to_user = excluded.to_user, to_name = excluded.to_name, by_user = excluded.by_user, at = now();
    n := n + 1; names := names || case when n > 1 then '، ' else '' end || r.nm;
    if r.acc_id is not null then by_acc := jsonb_set(by_acc, array[r.acc_id], to_jsonb(coalesce((by_acc->>r.acc_id)::int, 0) + 1)); end if;
  end loop;
  if n = 0 then raise exception 'الممولين دول اتعلّم عليهم خلاص أو مش مستمرين'; end if;
  perform reg_tell(me, t.id, 'اتحوّلك متابعة منظومة الساب يوم ' || p_day || ' لـ ' || n || ' ممول: ' || names || '. افتح «متابعة منظومة الساب» وخلّصها قبل الساعة ٦ مساءً النهارده، بعدها بتتقفل.');
  for k in select jsonb_object_keys(by_acc) loop
    continue when k = t.id;
    perform reg_tell(me, k, 'ماخلصتش متابعة منظومة الساب يوم ' || p_day || ' قبل الساعة ' || dl || '، واتحوّل ' || (by_acc->>k) || ' ممول لـ ' || t.name || '.'
      || case when p_day >= pay_start() then ' وعليك «خصم عدم متابعة الساب» حسب جدول الجزاءات في اللائحة. تقدر تكتب ردك من صفحة «متابعة منظومة الساب» قبل قرار المدير العام.' else '' end);
  end loop;
  if by_acc ? t.id then
    perform reg_tell(me, t.id, case when p_day >= pay_start() then 'ميعاد المتابعة كان الساعة ' || dl || '، وعليك «خصم عدم متابعة الساب» حسب جدول الجزاءات في اللائحة. تقدر تكتب ردك من نفس الصفحة قبل قرار المدير العام.' else 'ميعاد المتابعة كان الساعة ' || dl || '.' end);
  end if;
  return jsonb_build_object('n', n);
end $$;

-- رجوع عن التحويل: لو اللي استلم لسه ماعلّمش على الممول
create or replace function public.sap_unmove(p_day date, p_file text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); m sap_moves;
begin
  if now() >= sap_close(p_day) then raise exception 'المتابعة اتقفلت الساعة ٦ مساءً'; end if;
  select * into m from sap_moves where check_date = p_day and file_id = p_file;
  if m.file_id is null then return; end if;
  if exists (select 1 from sap_check_items i where i.check_date = p_day and i.file_id = p_file) then raise exception 'الممول ده اتعلّم عليه خلاص'; end if;
  delete from sap_moves where check_date = p_day and file_id = p_file;
  perform reg_tell(me, m.to_user, 'اتلغى تحويل متابعة منظومة الساب يوم ' || p_day || ' لممول: ' || coalesce((select approved_name from taxpayer_files where id = p_file), p_file) || '.');
end $$;

-- ───── إعادة الفتح والقفل (المدير العام بس) ─────
create or replace function public.sap_reopen(p_day date, p_user text, p_until timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); r record; u text := coalesce(nullif(btrim(coalesce(p_user, '')), ''), '*'); t text;
begin
  if not exists (select 1 from sap_checks where check_date = p_day) then raise exception 'مفيش متابعة اليوم ده'; end if;
  if now() <= least(sap_deadline(p_day), sap_close(p_day)) then raise exception 'المتابعة لسه مفتوحة، وميعادها ماخلصش'; end if;
  if p_until is null or p_until <= now() then raise exception 'اختار ميعاد قفل لسه ماجاش'; end if;
  if p_until > now() + interval '7 days' then raise exception 'آخر ميعاد للقفل بعد 7 أيام من دلوقتي'; end if;
  if u <> '*' and not exists (select 1 from app_users a where a.id::text = u and a.status = 'approved' and not coalesce(a.is_gm, false)) then raise exception 'اختار الموظف'; end if;
  insert into sap_reopens(check_date, user_id, until, by_user) values (p_day, u, p_until, me)
    on conflict (check_date, user_id) do update set until = excluded.until, by_user = excluded.by_user, at = now();
  t := to_char(p_until at time zone 'Africa/Cairo', 'YYYY-MM-DD') || ' الساعة ' || to_char(p_until at time zone 'Africa/Cairo', 'HH24:MI');
  -- الرسالة للموظف المختار، أو لكل موظف لسه فاضل عنده ممولين في اليوم ده
  for r in select a.id::text id from app_users a
            where a.status = 'approved' and not coalesce(a.is_gm, false)
              and (a.id::text = u or (u = '*' and exists (
                select 1 from taxpayer_files f left join sap_moves m on m.check_date = p_day and m.file_id = f.id
                 where btrim(coalesce(f.file_status, '')) = 'مستمر' and not exists (select 1 from sap_check_items i where i.check_date = p_day and i.file_id = f.id)
                   and case when m.to_user is not null then m.to_user = a.id::text else btrim(f.accountant) = btrim(a.name) end))) loop
    perform reg_tell(me, r.id, 'المدير العام فتح متابعة منظومة الساب يوم ' || p_day || ' تاني لحد ' || t || '. افتح «متابعة منظومة الساب» وخلّص اللي فاضل.');
  end loop;
end $$;

create or replace function public.sap_reopen_end(p_day date, p_user text) returns void
language plpgsql security definer set search_path = public as $$
begin perform reg_gm(); delete from sap_reopens where check_date = p_day and user_id = coalesce(nullif(btrim(coalesce(p_user, '')), ''), '*'); end $$;

-- ───── أيام الخصم لموظف: يوم متابعة عدّى ميعاده وفيه ممول من ممولينه ما اتعلّمش عليه قبل الميعاد ─────
create or replace function public.sap_pen_days(p_user text, p_from date, p_to date) returns table (day date, files int, reply text)
language sql stable security definer set search_path = public as $$
  select c.check_date, count(*)::int, (select r.reply from sap_replies r where r.user_id = p_user and r.day = c.check_date)
    from sap_checks c
    join app_users u on u.id::text = p_user and u.status = 'approved' and not coalesce(u.is_gm, false)
    join taxpayer_files f on btrim(coalesce(f.file_status, '')) = 'مستمر' and btrim(coalesce(f.accountant, '')) <> '' and btrim(f.accountant) = btrim(u.name)
   where c.check_date between p_from and p_to and now() > public.sap_deadline(c.check_date)
     and not exists (select 1 from sap_check_items i where i.check_date = c.check_date and i.file_id = f.id and coalesce(i.first_at, i.done_at) <= public.sap_deadline(c.check_date))
     and not exists (select 1 from hr_attendance_log l where left(l.work_date::text, 10) = c.check_date::text
                        and (l.status::text = 'holiday' or (l.employee_id::text = p_user and l.status::text = 'leave')))
   group by c.check_date $$;

-- الموظف: خصوماته في متابعة الساب (من 1/1/2027) وحالة كل واحد
create or replace function public.sap_my_pens() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('d', e.day, 'n', e.step, 'x', e.days, 's', e.status, 'm', e.mins,
            'reply', (select r.reply from sap_replies r where r.user_id = me and r.day = e.day), 'by', e.by_name, 'at', e.at) order by e.day desc), '[]'::jsonb)
            from pay_events(me, (reg_day() - interval '6 months')::date, reg_day()) e where e.grp = 'sap');
end $$;

create or replace function public.sap_reply(p_day date, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); v text := nullif(btrim(coalesce(p_text, '')), ''); g text;
begin
  if v is null then raise exception 'اكتب ردك'; end if;
  if length(v) > 500 then raise exception 'الرد طويل قوي'; end if;
  if not exists (select 1 from pay_events(me, p_day, p_day) e where e.grp = 'sap' and e.status = 'wait') then raise exception 'مفيش خصم مستني ردك في اليوم ده'; end if;
  insert into sap_replies(user_id, day, reply) values (me, p_day, v) on conflict (user_id, day) do update set reply = excluded.reply, at = now();
  for g in select id::text from app_users where coalesce(is_gm, false) and status = 'approved' loop
    perform reg_tell(me, g, 'رد ' || coalesce((select name from app_users where id::text = me), '') || ' على «خصم عدم متابعة الساب» يوم ' || p_day || ': ' || v);
  end loop;
end $$;

-- ───── للتقييم: زي sap_rating، بس الممول اللي اتحوّل لحد تاني مابيتحسبش للمحاسب الأصلي، وبيتحسب للي استلمه (k = mv) ─────
create or replace function public.sap_rating2(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with b as (
    select c.check_date d, btrim(f.accountant) who, m.to_user, btrim(coalesce(m.to_name, '')) to_name, coalesce(i.first_at, i.done_at) done_at      -- أول مرة: التعديل بعد إعادة الفتح مايخليش اللي خلّص في ميعاده متأخر
      from sap_checks c
      cross join taxpayer_files f
      left join sap_moves m on m.check_date = c.check_date and m.file_id = f.id
      left join sap_check_items i on i.check_date = c.check_date and i.file_id = f.id
     where public.app_uid() is not null and c.check_date between p_from and p_to
       and btrim(coalesce(f.file_status, '')) = 'مستمر' and btrim(coalesce(f.accountant, '')) <> ''),
  x as (
    select d, who, '' k, count(*) n, count(done_at) filter (where to_user is null or to_name = who) done,
           max(done_at) filter (where to_user is null or to_name = who) last, to_char(public.sap_deadline(d) at time zone 'Africa/Cairo', 'HH24:MI') dl
      from b group by d, who
    union all
    select d, to_name, 'mv', count(*), count(done_at), max(done_at), '18:00' from b where to_user is not null and to_name <> '' and to_name <> who group by d, to_name)
  select coalesce(jsonb_agg(jsonb_build_object('d', x.d::text, 'who', x.who, 'k', x.k, 'n', x.n, 'done', x.done, 'dl', x.dl,
           'last', to_char(x.last at time zone 'Africa/Cairo', 'YYYY-MM-DD"T"HH24:MI'))), '[]'::jsonb) from x $$;

-- ───── خانات الجزاءات في كشف المرتبات تقبل «sap» ─────
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'public.pay_penalties'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%absent%' loop
    execute format('alter table public.pay_penalties drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.pay_penalties add constraint pay_penalties_grp_check check (grp in ('late', 'early', 'absent', 'sap'));
alter table public.pay_penalties add constraint pay_penalties_kind_check check (kind in ('late', 'late60', 'early', 'absent', 'sap', 'gwarn', 'lmin'));

-- ───── كشف المرتبات: نفس دوال payroll.sql بعد إضافة خصم الساب ─────
create or replace function public.pay_events(p_user text, p_from date, p_to date)
returns table (day date, grp text, kind text, mins int, step int, days numeric, status text, note text, by_name text, at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare r record; c pay_penalties; last jsonb := '{}'::jsonb; n int; q text;
  tbl constant jsonb := '{"late":[0,0.25,0.5,1],"late60":[0.25,0.5,1,2],"early":[0,0.25,0.5,1],"absent":[0,0.5,1,2],"sap":[1,1.5,2,2],"gwarn":[0,0,0,0],"lmin":[0,0,0,0]}'::jsonb;
begin
  if p_to < pay_start() then return; end if;
  q := 'select x.d, x.g, x.k, x.m, null::text rp from pay_days($1, pay_start(), $2) z
          cross join lateral (values (z.day, ''absent'', ''absent'', 0, z.st = ''absent'' and extract(dow from z.day) <> 5),
                                     (z.day, ''late'', case when z.late > 60 then ''late60'' else ''late'' end, z.late, z.late > 0),
                                     (z.day, ''early'', ''early'', z.early, z.early > 0)) x(d, g, k, m, ok) where x.ok';
  -- خصم عدم متابعة الساب (sql/sap-move.sql): m = عدد الممولين اللي فضلوا بعد الميعاد، وrp = رد الموظف
  if to_regprocedure('public.sap_pen_days(text,date,date)') is not null then
    q := q || ' union all select s.day, ''sap'', ''sap'', s.files, s.reply from sap_pen_days($1, pay_start(), $2) s';
  end if;
  -- سماح التأخير (sql/late-grace.sql): بعد ما مرات السماح في الشهر تخلص، أول تأخير جوه السماح إنذار (gwarn) والباقي بالدقايق (lmin)
  if to_regprocedure('public.pay_grace(text,date,date)') is not null then
    q := q || ' union all select g.day, ''late'', case when g.k = ''w'' then ''gwarn'' else ''lmin'' end, g.mins, null::text from pay_grace($1, pay_start(), $2) g where g.k in (''w'', ''m'')';
  end if;
  for r in execute q || ' order by 1, 2 desc' using p_user, p_to loop
    select * into c from pay_penalties q where q.user_id = p_user and q.day = r.d and q.grp = r.g and q.kind = r.k;   -- لو الحضور اتعدّل والنوع اتغيّر، القرار القديم مايمشيش
    n := case when (last->r.k->>'d')::date + interval '6 months' >= r.d then least(4, (last->r.k->>'n')::int + 1) else 1 end;
    n := least(n, coalesce(c.step, n));      -- اللي الموظف اتبلّغ بيه مايزيدش، ويقل لو مخالفة قبله اتعفى منها
    day := r.d; grp := r.g; kind := r.k; mins := r.m; step := n; days := (tbl->r.k->>(n - 1))::numeric;
    if r.k in ('gwarn', 'lmin') then step := 1; days := case when r.k = 'gwarn' then 0 else round(r.m::numeric / pay_grace_dm(), 6) end; end if;      -- الدقايق: دقايق التأخير ÷ دقايق يوم العمل
    status := coalesce(c.status, 'wait'); note := coalesce(c.note, r.rp); at := c.at; by_name := (select u.name from app_users u where u.id::text = c.by_user);
    if status <> 'waive' then last := last || jsonb_build_object(r.k, jsonb_build_object('d', r.d, 'n', n)); end if;
    if r.d >= p_from then return next; end if;
  end loop;
end $$;

-- قيمة اليوم: من مرتب يناير 2027 المرتب ÷ 26 (طلب حمادة 1 يناير 2027)، وقبل كده ÷ 30. الشهور المعتمدة مابتتغيّرش.
create or replace function public.pay_div(p_month text) returns numeric
language sql immutable as $$ select case when coalesce(p_month, '') >= '2027-01' then 26.0 else 30.0 end $$;
-- أيام العمل (من غير الجمعة) بين يومين، الاتنين محسوبين
create or replace function public.pay_wdays(p_from date, p_to date) returns int
language sql immutable as $$ select count(*)::int from generate_series(p_from, p_to, interval '1 day') g where extract(dow from g) <> 5 $$;

create or replace function public.pay_data(p_user text, p_month text, p_base numeric, p_slip text, p_fix int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a date := (p_month || '-01')::date; b date := least((a + interval '1 month - 1 day')::date, reg_day()); v numeric := coalesce(p_base, 0) / pay_div(p_month); used numeric := 0; x numeric;
  mi int := 0; mr numeric := 0; h date := pay_hire(p_user); pre int := 0; r record; ev jsonb := '[]'::jsonb; lt numeric := 0; pn numeric := 0; sp numeric := 0; un jsonb; ln int; dd jsonb; gr jsonb;
begin
  for r in select * from pay_events(p_user, a, b) loop
    x := case when r.status = 'ok' then least(r.days, 5 - used) else 0 end; used := used + x;
    if r.grp in ('absent', 'sap') then pn := pn + round(x * v, 2); else lt := lt + round(x * v, 2); end if;      -- خصم الساب بيدخل مع الجزاءات (penalty_deduction)
    if r.grp = 'sap' then sp := sp + round(x * v, 2); end if;
    ev := ev || jsonb_build_object('d', r.day, 'g', r.grp, 'k', r.kind, 'm', r.mins, 'n', r.step, 'x', r.days, 's', r.status, 'note', r.note, 'by', r.by_name, 'at', r.at, 'amt', round(x * v, 2), 'cap', r.status = 'ok' and x < r.days);
  end loop;
  -- قبل 1/1/2027 مفيش جزاءات: التأخير بالدقيقة بس
  if a >= pay_att_start() and a < pay_start() then
    select coalesce(sum(z.late), 0) into mi from pay_days(p_user, a, b) z;
    select v / greatest(1, extract(epoch from coalesce(q.w->>'end', '18:00')::time - coalesce(q.w->>'start', '10:00')::time) / 60) into mr
      from (select (select value from hr_settings where key = 'work' limit 1) w) q;
    lt := lt + round(mi * mr, 2);
  end if;
  if h > a and h <= (a + interval '1 month - 1 day')::date then      -- بدأ الشغل في نص الشهر: من يناير 2027 أيام عمل من غير الجمعة (بحد أقصى 26)
    pre := case when pay_div(p_month) = 26 then least(26, pay_wdays(a, h - 1)) else least(30, h - a) end;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('d', z.day, 's', z.st, 'b', z.st = 'absent' and not exists (select 1 from hr_attendance_log l where l.employee_id::text = p_user and left(l.work_date::text, 10) = z.day::text), 'l', z.late, 'e', z.early, 'm', z.mis, 'p', to_jsonb(z.perm), 'i', z.ci, 'o', z.co) order by z.day), '[]'::jsonb) into dd from pay_days(p_user, a, b) z;
  select coalesce(jsonb_agg(z.day order by z.day), '[]'::jsonb) into un from pay_days(p_user, a, b) z where z.st = 'leave' and pay_unpaid(p_user, z.day);
  ln := coalesce(p_fix, jsonb_array_length(un));
  if to_regprocedure('public.pay_grace(text,date,date)') is not null then      -- أيام السماح والتأخير بعدها (sql/late-grace.sql)
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''d'', g.day, ''m'', g.mins, ''k'', g.k, ''n'', g.n) order by g.day), ''[]''::jsonb) from pay_grace($1, $2, $3) g' into gr using p_user, a, b;
  end if;
  return jsonb_build_object('days', dd, 'ev', ev, 'unpaid', un, 'grace', coalesce(gr, '[]'::jsonb), 'miss', pay_missed(p_user, p_month), 'bal', pay_leave_json(p_user, b),
    'tot', jsonb_build_object('late', lt, 'pen', pn, 'sap', sp, 'ln', ln, 'leave', round((ln + pre) * v, 2), 'pre', pre, 'lm', mi, 'lr', mr),
    'bon', (select coalesce(jsonb_agg(jsonb_build_object('k', case when j->>'base_amount' is not null then 'proc' else coalesce(j->>'pay_kind', 'other') end, 'r', j->>'reason', 'n', j->>'notes', 'a', (j->>'amount')::numeric)), '[]'::jsonb)
              from (select to_jsonb(q) j from achievement_bonuses q where q.employee_id::text = p_user) q
             where j->>'status' in ('approved', 'paid') and (j->>'payroll_id' = p_slip or (coalesce(j->>'payroll_id', '') = '' and left(j->>'award_date', 7) = p_month))));
end $$;

create or replace function public.pay_decide(p_user text, p_day date, p_grp text, p_do text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); e record; r text := nullif(btrim(coalesce(p_note, '')), ''); mo text := to_char(p_day, 'YYYY-MM'); w text; old pay_penalties;
begin
  if p_do is null or p_do not in ('ok', 'waive', 'wait') then raise exception 'اختار القرار'; end if;
  if length(r) > 500 then raise exception 'الكلام طويل قوي'; end if;
  if p_do = 'waive' and r is null then raise exception 'اكتب سبب الإعفاء'; end if;
  perform pg_advisory_xact_lock(hashtext('pay:' || p_user));
  if exists (select 1 from hr_payslips where employee_id::text = p_user and month::text = mo and status::text <> 'draft') then raise exception 'مرتب الشهر ده اتعتمد. رجّعه مسودة الأول'; end if;
  select * into e from pay_events(p_user, p_day, p_day) x where x.grp = p_grp;
  if e.day is null then raise exception 'المخالفة دي مابقتش موجودة، حدّث الصفحة'; end if;
  select * into old from pay_penalties where user_id = p_user and day = p_day and grp = p_grp;
  delete from pay_penalties where user_id = p_user and day = p_day and grp = p_grp;
  select * into e from pay_events(p_user, p_day, p_day) x where x.grp = p_grp;   -- رقم المرة من جديد
  if p_do <> 'wait' then
    insert into pay_penalties(user_id, day, grp, kind, mins, step, days, status, note, by_user) values (p_user, p_day, p_grp, e.kind, e.mins, e.step, e.days, p_do, r, me);
  end if;
  w := case e.kind when 'absent' then 'غياب بدون إذن' when 'early' then 'انصراف مبكر ' || e.mins || ' دقيقة بدون إذن'
         when 'sap' then 'عدم إنجاز متابعة منظومة الساب في موعدها (' || e.mins || ' ممول)'
         when 'gwarn' then 'تأخير ' || e.mins || ' دقيقة بعد ما مرات السماح في الشهر خلصت' when 'lmin' then 'تأخير ' || e.mins || ' دقيقة بعد ما مرات السماح في الشهر خلصت'
         else 'تأخير ' || e.mins || ' دقيقة بدون إذن' end || ' يوم ' || p_day;
  if p_do = 'ok' and old.status is distinct from 'ok' then
    perform reg_tell(me, p_user, w || ': ' || case when e.kind = 'sap' then 'خصم عدم متابعة الساب، ' else '' end
      || case when e.kind = 'lmin' then 'خصم أجر ' || e.mins || ' دقيقة' else case e.days when 0 then 'إنذار' when 0.25 then 'خصم أجر ربع يوم' when 0.5 then 'خصم أجر نصف يوم' when 1 then 'خصم أجر يوم' when 1.5 then 'خصم أجر يوم ونصف' else 'خصم أجر يومين' end end
      || case when e.kind = 'sap' then ' حسب جدول الجزاءات في اللائحة.' else ' حسب جدول الجزاءات في اللائحة. لك أن تتظلم إلى المدير العام خلال 7 أيام.' end);
  elsif p_do <> 'ok' and old.status = 'ok' then perform reg_tell(me, p_user, w || ': اتلغى الجزاء.');
  end if;
  update hr_payslips set pay_calc = -1 where employee_id::text = p_user and month::text = mo and status::text = 'draft';
end $$;
-- ───── الصلاحيات ─────
do $$ declare f text; r text; begin
  foreach f in array array['sap_deadline(date)', 'sap_close(date)', 'sap_mv_ok(date, text)', 'sap_moved_files()', 'sap_move(date, text[], text)', 'sap_unmove(date, text)', 'sap_reopened(date)', 'sap_reopen(date, text, timestamptz)', 'sap_reopen_end(date, text)', 'sap_my_pens()', 'sap_reply(date, text)', 'sap_rating2(date, date)', 'sap_pen_days(text, date, date)', 'sap_item_guard()'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      continue when not exists (select 1 from pg_roles where rolname = r);
      if f ~ '^sap_(pen_days|item_guard)\(' then execute format('revoke all on function public.%s from %I', f, r);
      else execute format('grant execute on function public.%s to %I', f, r); end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- للتأكد: مواعيد المتابعة الجاية
select d::date as "يوم المتابعة", to_char(public.sap_deadline(d::date) at time zone 'Africa/Cairo', 'HH24:MI') as "آخر ميعاد", '18:00' as "القفل"
  from generate_series(current_date, current_date + 7, interval '1 day') d where extract(dow from d) in (2, 6);
