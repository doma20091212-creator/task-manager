-- ═══════════════════ كشف المرتبات: الغياب والتأخير والجزاءات والمكافآت ورصيد الإجازات ═══════════════════
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد regulation.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي مرتب متسجّل.
--   • التأخير والانصراف المبكر والغياب بدون إذن بيطلع لهم جزاء مقترح حسب جدول اللائحة، ومفيش جزاء بيدخل المرتب إلا بعد موافقة المدير العام.
--   • الجزاءات من 1/1/2027 بس، وبحد أقصى أجر 5 أيام في الشهر (مادة 37). أجر يوم الغياب نفسه مش جزاء، وبيتخصم زي الأول.
--   • رصيد الإجازات بينزل بعد 6 شهور من تاريخ التعيين: 15 يوم، ثم 21 من السنة التانية، ثم 30 بعد 10 سنين. الإجازة قبل الرصيد أو فوقه بدون أجر.
--   • كل موظف يشوف مرتبه بس، وبعد الاعتماد.
--   • الاحتساب في نص الشهر بيمشي لحد النهارده بس، كأن الشهر خلص دلوقتي، ومعاه المكافآت المتوقعة اللي لسه ما اتعتمدتش (للمدير بس).
--   • من 1/12/2026: يوم الشغل اللي عدّى من غير تسجيل حضور ولا إذن غياب، اليوم بيوم. واللي بدأ الشغل بعد كده بيتحسب له من تاريخ بدء العمل.
--   • التأخير بيتحسب بعد خصم مدة دخول المكتب وفتح الجهاز (⚙ المواعيد). في ديسمبر 2026 بيتخصم بالدقيقة، ومن 1/1/2027 حسب جدول اللائحة.
--   • بعد الاعتماد: الموظف يسجّل «تم الاطلاع»، وبعدها التحويل، وبعدها يأكد «تم الاستلام». كل خطوة بتتسجّل بوقتها.
--   • «انخفض دخلك»: الإجراءات المتأخرة ومكافآتها، والباقي من مكافأة التقييم. للعرض بس، ومش داخل في الصافي.
--   • «خصم عدم متابعة الساب» (sql/sap-move.sql): بيظهر هنا مع الجزاءات لو الملف ده اتشغّل، ويدخل جوه حد الـ5 أيام.
-- لو اتشغّل regulation.sql تاني بعد كده، شغّل الملف ده بعده.

do $$ begin
  if to_regprocedure('public.reg_gm()') is null or to_regclass('public.perm_requests') is null then raise exception 'شغّل ملف regulation.sql الأول'; end if;
end $$;

create table if not exists public.pay_people (user_id text primary key, hire_date date not null, updated_by text, updated_at timestamptz not null default now());
-- قرار المدير في كل مخالفة. اللي مالوش سطر هنا لسه مستني القرار
create table if not exists public.pay_penalties (
  user_id text not null,
  day     date not null,
  grp     text not null check (grp in ('late', 'early', 'absent', 'sap')),
  kind    text not null check (kind in ('late', 'late60', 'early', 'absent', 'sap', 'gwarn', 'lmin')),
  mins    int  not null default 0,
  step    int  not null,
  days    numeric(4,2) not null,          -- الجزاء بالأيام، وصفر = إنذار
  status  text not null check (status in ('ok', 'waive')),
  note    text,                           -- أقوال الموظف، أو سبب الإعفاء
  by_user text not null,
  at      timestamptz not null default now(),
  primary key (user_id, day, grp)
);
-- تفاصيل المرتب زي ما كانت وقت آخر حساب، وبتثبت بعد الاعتماد
create table if not exists public.pay_details (slip_id text primary key, user_id text not null, month text not null, data jsonb not null, at timestamptz not null default now());
-- مكافأة التقييم الكاملة في الشهر، ونتيجة كل موظف وقت الاعتماد: {"id": {"s": المتوسط, "n": أيام التقييم, "l": المستوى}}
create table if not exists public.pay_ratings (month text primary key, full_amount numeric(12,2) not null, people jsonb not null, by_user text not null, at timestamptz not null default now());

-- مراحل المرتب بعد الاعتماد. مفيش سطر = مسودة، أو مرتب اتعتمد قبل المراحل دي
create table if not exists public.pay_flow (
  slip_id text primary key,
  user_id text not null,
  ok_at   timestamptz,      -- اعتماد المدير
  seen_at timestamptz,      -- تم الاطلاع
  sent_at timestamptz,      -- تم التحويل
  got_at  timestamptz,      -- تم الاستلام
  ask     text,             -- آخر استفسار من الموظف قبل الاطلاع
  ask_at  timestamptz
);
alter table public.pay_flow add column if not exists ok_by text;      -- مين اعتمد، لخانة الاعتماد في الكشف الرسمي

alter table public.hr_payslips add column if not exists late_deduction    numeric(12,2) not null default 0;   -- تأخير وانصراف مبكر
alter table public.hr_payslips add column if not exists penalty_deduction numeric(12,2) not null default 0;   -- جزاء الغياب بدون إذن
alter table public.hr_payslips add column if not exists leave_days        int not null default 0;             -- إجازة بدون أجر
alter table public.hr_payslips add column if not exists leave_deduction   numeric(12,2) not null default 0;
alter table public.hr_payslips add column if not exists leave_fix         int;                                -- المدير كتب العدد بإيده
alter table public.hr_payslips add column if not exists pay_calc          int not null default 0;
alter table public.hr_payslips add column if not exists pay_split         boolean not null default false;  -- المرتب متوزّع (أساسي + حافز التزام): الخصم على الإجمالي (pay-split.sql)
-- قيمة اليوم في الخصم = ÷ 26 (÷ 30 قبل يناير 2027) من الأساسي، أو من الإجمالي (أساسي + حافز الالتزام) لو المرتب متوزّع
-- قيمة اليوم: من مرتب يناير 2027 المرتب ÷ 26 (طلب حمادة 1 يناير 2027)، وقبل كده ÷ 30. الشهور المعتمدة مابتتغيّرش.
create or replace function public.pay_div(p_month text) returns numeric
language sql immutable as $$ select case when coalesce(p_month, '') >= '2027-01' then 26.0 else 30.0 end $$;
-- أيام العمل (من غير الجمعة) بين يومين، الاتنين محسوبين
create or replace function public.pay_wdays(p_from date, p_to date) returns int
language sql immutable as $$ select count(*)::int from generate_series(p_from, p_to, interval '1 day') g where extract(dow from g) <> 5 $$;
create or replace function public.pay_dbase(p_base numeric, p_all numeric, p_split boolean) returns numeric
language sql immutable as $$ select coalesce(p_base, 0) + case when coalesce(p_split, false) then coalesce(p_all, 0) else 0 end $$;
-- نوع المكافأة: rating = التقييم الشهري، star = محاسب الشهر. سطر واحد في الشهر لكل موظف
alter table public.achievement_bonuses add column if not exists pay_kind  text;
alter table public.achievement_bonuses add column if not exists pay_month text;
create unique index if not exists achievement_bonuses_pay_once on public.achievement_bonuses (employee_id, pay_month, pay_kind) where pay_kind is not null;

create or replace function public.pay_start() returns date language sql immutable as $$ select date '2027-01-01' $$;

-- ───── رصيد الإجازات ─────
create or replace function public.pay_hire(p_user text) returns date
language sql stable security definer set search_path = public as $$ select hire_date from pay_people where user_id = p_user $$;
create or replace function public.pay_due(p_user text) returns date
language sql stable security definer set search_path = public as $$ select (hire_date + interval '6 months')::date from pay_people where user_id = p_user $$;
-- بداية سنة الرصيد: ذكرى التعيين، أو أول السنة لو تاريخ التعيين مش متسجّل
create or replace function public.pay_year(p_user text, p_day date) returns date
language sql stable security definer set search_path = public as $$
  select coalesce((select case when p_day < hire_date then hire_date else (hire_date + make_interval(years => extract(year from age(p_day, hire_date))::int))::date end
                     from pay_people where user_id = p_user), date_trunc('year', p_day)::date) $$;
-- الرصيد السنوي في اليوم ده. اللي المدير كاتبه بإيده بيمشي بدل الجدول (زي اللي فوق الخمسين). فاضي = لسه ما اتحددش
create or replace function public.pay_quota(p_user text, p_day date) returns int
language sql stable security definer set search_path = public as $$
  select case when p_day < pay_due(p_user) then 0 else coalesce((select days from perm_quota where user_id = p_user),
    (select case when age(p_day, hire_date) >= interval '10 years' then 30 when age(p_day, hire_date) >= interval '1 year' then 21 else 15 end from pay_people where user_id = p_user)) end $$;
create or replace function public.pay_leaves(p_user text, p_day date) returns table (day date)
language sql stable security definer set search_path = public as $$
  select distinct left(l.work_date::text, 10)::date from hr_attendance_log l
   where l.employee_id::text = p_user and l.status::text = 'leave' and extract(dow from left(l.work_date::text, 10)::date) <> 5
     and left(l.work_date::text, 10)::date >= greatest(pay_year(p_user, p_day), pay_due(p_user))
     and left(l.work_date::text, 10)::date < pay_year(p_user, p_day) + interval '1 year' $$;
-- الإجازة دي بدون أجر؟
create or replace function public.pay_unpaid(p_user text, p_day date) returns boolean
language sql stable security definer set search_path = public as $$
  select p_day >= pay_start() and extract(dow from p_day) <> 5
     and coalesce(p_day < pay_due(p_user) or (select count(*) from pay_leaves(p_user, p_day) x where x.day <= p_day) > pay_quota(p_user, p_day), false) $$;
create or replace function public.pay_leave_json(p_user text, p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hire', pay_hire(p_user), 'due', pay_due(p_user), 'quota', pay_quota(p_user, p_day), 'manual', (select days from perm_quota where user_id = p_user),
    'taken', (select count(*) from pay_leaves(p_user, p_day)), 'last', (select max(x.day) from pay_leaves(p_user, p_day) x where x.day <= p_day),
    'renew', case when pay_hire(p_user) is null then null else (pay_year(p_user, p_day) + interval '1 year')::date end) $$;

-- شاشات طلب الإذن بتستعمل نفس الرصيد
create or replace function public.perm_taken(p_user text, p_day date) returns int
language sql stable security definer set search_path = public as $$ select count(*)::int from pay_leaves(p_user, p_day) $$;
create or replace function public.perm_json(q public.perm_requests) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(q) - 'file_data' - 'at_time' || jsonb_build_object('at_time', to_char(q.at_time, 'HH24:MI'), 'by', (select name from app_users where id::text = q.decided_by),
    'late_ask', q.created_at at time zone 'Africa/Cairo' > q.day + time '10:00',
    'used', perm_used(q.user_id, q.day), 'taken', perm_taken(q.user_id, q.day), 'quota', pay_quota(q.user_id, q.day), 'due', pay_due(q.user_id)) $$;
create or replace function public.perm_mine() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me();
begin
  return jsonb_build_object('used', perm_used(me, reg_day()), 'taken', perm_taken(me, reg_day()), 'quota', pay_quota(me, reg_day()), 'due', pay_due(me),
    'list', (select coalesce(jsonb_agg(perm_json(q) order by q.id desc), '[]'::jsonb) from (select * from perm_requests where user_id = me order by id desc limit 60) q));
end $$;

-- أول يوم بيتحسب فيه الغياب من غير تسجيل
create or replace function public.pay_att_start() returns date language sql immutable as $$ select date '2026-12-01' $$;
-- أيام الشغل اللي عدّت من غير أي تسجيل: من تاريخ بدء العمل (أو أول ديسمبر، أو يوم فتح الحساب لو اتفتح بعد 1/1/2027) لحد امبارح.
-- الجمعة، واليوم المتسجّل عطلة لأي حد، وأيام الإيقاف، والمدير العام: مش محسوبين
create or replace function public.pay_blank(p_user text, p_from date, p_to date) returns table (day date)
language plpgsql stable security definer set search_path = public as $$
declare a date; sus boolean := to_regclass('public.hr_suspensions') is not null; hit boolean;
begin
  select greatest(p_from, pay_att_start(), coalesce(pay_hire(p_user), case when u.created_at::date >= pay_start() then u.created_at::date end)) into a
    from app_users u where u.id::text = p_user and not coalesce(u.is_gm, false);
  if a is null then return; end if;
  for day in select g::date from generate_series(a, least(p_to, reg_day() - 1), interval '1 day') g
              where extract(dow from g) <> 5
                and not exists (select 1 from hr_attendance_log l where left(l.work_date::text, 10) = g::date::text and (l.employee_id::text = p_user or l.status::text = 'holiday')) loop
    if sus then
      execute 'select exists (select 1 from hr_suspensions s where s.employee_id::text = $1 and (s.kind = ''full'' or s.pay_stop) and not s.replaced and $2 >= s.date_from
        and (s.date_to is null or $2 <= s.date_to) and (s.lifted_at is null or $2 < (s.lifted_at at time zone ''Africa/Cairo'')::date))' into hit using p_user, day;
      continue when hit;
    end if;
    return next;
  end loop;
end $$;

-- ───── أيام الشهر والمخالفات ─────
-- كل يوم: التأخير والانصراف المبكر بالدقايق بعد الإذن وفترة السماح (نفس حساب الحضور والتقييم)
create or replace function public.pay_days(p_user text, p_from date, p_to date)
returns table (day date, st text, late int, early int, mis boolean, perm text[], ci text, co text)
language plpgsql stable security definer set search_path = public as $$
declare w jsonb; s int; e int; g int; su int;
begin
  select value into w from hr_settings where key = 'work' limit 1;
  w := '{"start":"10:00","end":"18:00","grace":15,"setup":5}'::jsonb || coalesce(w, '{}'::jsonb);
  s := extract(epoch from (w->>'start')::time)::int / 60; e := extract(epoch from (w->>'end')::time)::int / 60; g := coalesce(nullif(w->>'grace', '')::int, 0); su := coalesce(nullif(w->>'setup', '')::int, 0);
  return query
  with a0 as (
    select distinct on (left(l.work_date::text, 10)) left(l.work_date::text, 10)::date d, l.status::text t, coalesce((to_jsonb(l)->>'is_mission')::boolean, false) m,
           left(nullif(l.check_in::text, ''), 5) i, left(nullif(l.check_out::text, ''), 5) o
      from hr_attendance_log l where l.employee_id::text = p_user and left(l.work_date::text, 10) between p_from::text and p_to::text order by left(l.work_date::text, 10)),
  a as (select * from a0 union all select k.day, 'absent', false, null, null from pay_blank(p_user, p_from, p_to) k),
  p as (select q.day d, q.kind k, case when q.kind = 'late' then max(q.at_time) else min(q.at_time) end t from perm_requests q
         where q.user_id = p_user and q.status = 'ok' and q.kind in ('late', 'early') and q.day between p_from and p_to group by 1, 2),
  b as (select a.*, case when a.t = 'present' and a.i is not null and extract(dow from a.d) <> 5 then greatest(0, extract(epoch from a.i::time)::int / 60 - s
                      - case when a.d < pay_att_start() or a.m and a.d >= date '2026-12-24' then 0 else su end      -- مدة دخول المكتب وفتح الجهاز والبرنامج
                      - greatest(0, coalesce((select extract(epoch from p.t)::int / 60 - s from p where p.d = a.d and p.k = 'late'), 0))) else 0 end lt,
               case when a.t = 'present' and a.o is not null and extract(dow from a.d) <> 5 then greatest(0, e - extract(epoch from a.o::time)::int / 60
                      - greatest(0, coalesce((select e - extract(epoch from p.t)::int / 60 from p where p.d = a.d and p.k = 'early'), 0))) else 0 end er from a)
  select b.d, b.t, case when b.lt > case when b.m and b.d >= date '2026-12-24' then 0 else g end then b.lt else 0 end, b.er, b.m,
         (select coalesce(array_agg(p.k order by p.k), '{}') from p where p.d = b.d), b.i, b.o from b order by b.d;
end $$;

-- المخالفات من 1/1/2027 بترتيبها: رقم المرة خلال 6 شهور من المخالفة اللي قبلها، والجزاء من جدول اللائحة. المعفي مابيتعدش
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

-- ───── حساب المرتب ─────
-- اللي كان متاح للموظف وما حصلش عليه. الإجراء بيتحسب لو ميعاده لحد آخر الشهر وهو لسه عند الموظف:
-- اللي اتسلّم للمراجعة أو مستني مستندات من الممول مش محسوب عليه. والمراجع بيتحسب عليه اللي واقف عنده بس.
create or replace function public.pay_missed(p_user text, p_month text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    't', (select coalesce(jsonb_agg(jsonb_build_object('t', t.title, 'c', t.client, 'd', t.due_date, 'a', b.amount) order by t.due_date, t.title), '[]'::jsonb)
            from achievement_bonuses b join tasks t on t.id::text = b.task_id::text
           where b.employee_id::text = p_user and b.status::text = 'potential' and b.base_amount is not null and b.amount > 0
             and t.due_date <= ((p_month || '-01')::date + interval '1 month - 1 day')::date and t.due_date < reg_day()      -- ميعاده لسه ما فاتش = مش متأخر
             and case when b.share_role::text = 'reviewer' then t.status = 'بانتظار المراجعة' else t.status not in ('مكتمل', 'بانتظار المراجعة', 'بانتظار الاعتماد', 'بانتظار مستندات') end),
    'r', (select jsonb_build_object('full', q.full_amount, 's', q.people->p_user->'s', 'l', q.people->p_user->'l') from pay_ratings q
           where q.month = p_month and (q.people->p_user->>'n')::int >= 15)) $$;

-- المكافآت المتوقعة في الشهر الحالي: w = الشغل اتسلّم ومستني الاعتماد، o = لسه تحت التنفيذ وميعاده لحد آخر الشهر
create or replace function public.pay_expect(p_user text, p_month text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('t', x.title, 'c', x.client, 'd', x.due_date, 'a', x.amount, 's', x.s) order by x.s desc, x.due_date, x.title), '[]'::jsonb)
    from (select t.title, t.client, t.due_date, b.amount,
                 case when t.status in ('مكتمل', 'بانتظار الاعتماد') or (t.status = 'بانتظار المراجعة' and b.share_role::text <> 'reviewer') then 'w' else 'o' end s
            from achievement_bonuses b join tasks t on t.id::text = b.task_id::text
           where b.employee_id::text = p_user and b.status::text = 'potential' and b.base_amount is not null and b.amount > 0) x
   where p_month = to_char(reg_day(), 'YYYY-MM') and (x.s = 'w' or x.due_date <= ((p_month || '-01')::date + interval '1 month - 1 day')::date) $$;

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

-- الشاشة بتطلب الحساب بإنها تبعت pay_calc = -1 لمسودة، و-2 (زرار الاحتساب) بيحسب الغياب كمان من الأول. الخصومات بتدخل جوه «خصومات أخرى» عشان الصافي يتحسب زي الأول بالظبط.
-- الاسم بعد a_1_sus_pay وقبل أي حساب للصافي.
create or replace function public.pay_slip_calc() returns trigger
language plpgsql security definer set search_path = public as $$
declare d jsonb; ab boolean := new.pay_calc = -2;
begin
  if coalesce(new.pay_calc, 0) not in (-1, -2) then return new; end if;
  new.pay_calc := old.pay_calc;
  if new.status::text <> 'draft' then return new; end if;
  d := pay_data(new.employee_id::text, new.month::text, pay_dbase(new.base, new.allowances, new.pay_split), new.id::text, new.leave_fix);
  new.other_deductions := greatest(0, coalesce(new.other_deductions, 0) - old.late_deduction - old.penalty_deduction - old.leave_deduction);
  new.late_deduction := (d->'tot'->>'late')::numeric; new.penalty_deduction := (d->'tot'->>'pen')::numeric;
  if ab then
    new.absence_days := (select count(*) from jsonb_array_elements(d->'days') x where x->>'s' = 'absent');
    new.absence_deduction := round(pay_dbase(new.base, new.allowances, new.pay_split) / pay_div(new.month::text) * new.absence_days, 2);
  end if;
  new.leave_days := (d->'tot'->>'ln')::int; new.leave_deduction := (d->'tot'->>'leave')::numeric;
  new.other_deductions := new.other_deductions + new.late_deduction + new.penalty_deduction + new.leave_deduction;
  insert into pay_details(slip_id, user_id, month, data) values (new.id::text, new.employee_id::text, new.month::text, d)
    on conflict (slip_id) do update set data = excluded.data, at = now();
  return new;
end $$;
drop trigger if exists a_2_pay_calc on public.hr_payslips;
create trigger a_2_pay_calc before update on public.hr_payslips for each row execute function public.pay_slip_calc();

-- مراحل المرتب بتتسجّل لوحدها مع تغيير الحالة. التحويل بعد اطلاع الموظف، والمدير العام بس يقدر يحوّل من غيره
create or replace function public.pay_slip_flow() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text := app_uid()::text;
begin
  if tg_op = 'DELETE' then delete from pay_flow where slip_id = old.id::text; return null; end if;
  if new.status::text = old.status::text then return null; end if;
  if new.status::text = 'draft' then delete from pay_flow where slip_id = new.id::text;
  elsif new.status::text = 'approved' and old.status::text = 'draft' then
    insert into pay_flow(slip_id, user_id, ok_at, ok_by) values (new.id::text, new.employee_id::text, now(), me)
      on conflict (slip_id) do update set ok_at = now(), ok_by = me, seen_at = null, sent_at = null, got_at = null, ask = null, ask_at = null;
    if me is not null then perform reg_tell(me, new.employee_id::text, 'مرتب شهر ' || new.month || ' اتعتمد. افتح «ملفي» ← «المرتب»، وراجع البيان، وسجّل «تم الاطلاع» عشان يبدأ التحويل.'); end if;
  elsif new.status::text = 'paid' then
    if not exists (select 1 from pay_flow where slip_id = new.id::text and seen_at is not null) and not coalesce(app_is_gm(), false) and me is not null then
      raise exception 'الموظف لسه ما سجّلش «تم الاطلاع» على المرتب'; end if;
    insert into pay_flow(slip_id, user_id, sent_at) values (new.id::text, new.employee_id::text, now()) on conflict (slip_id) do update set sent_at = now(), got_at = null;
    if me is not null then perform reg_tell(me, new.employee_id::text, 'مرتب شهر ' || new.month || ' اتحوّل. لما يوصلك افتح «ملفي» ← «المرتب» ودوس «تم الاستلام».'); end if;
  else update pay_flow set sent_at = null, got_at = null where slip_id = new.id::text; end if;
  return null;
end $$;
drop trigger if exists z_pay_flow on public.hr_payslips;
create trigger z_pay_flow after update or delete on public.hr_payslips for each row execute function public.pay_slip_flow();

create or replace function public.pay_flow_json(p_slip text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', ok_at, 'by', (select u.name from app_users u where u.id::text = ok_by), 'seen', seen_at, 'sent', sent_at, 'got', got_at, 'ask', ask, 'ask_at', ask_at) from pay_flow where slip_id = p_slip $$;

-- الموظف على مرتبه هو بس: seen اطلع، got استلم، ask استفسار بيوصل للمدير العام رسالة
create or replace function public.pay_ack(p_slip text, p_do text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); s record; r text := nullif(btrim(coalesce(p_note, '')), ''); g text;
begin
  select id::text id, status::text st, month::text mo into s from hr_payslips where id::text = p_slip and employee_id::text = me and status::text <> 'draft' for update;
  if s.id is null then raise exception 'المرتب ده مش متاح'; end if;
  insert into pay_flow(slip_id, user_id) values (s.id, me) on conflict (slip_id) do nothing;
  if p_do = 'seen' then update pay_flow set seen_at = coalesce(seen_at, now()) where slip_id = s.id;
  elsif p_do = 'got' then
    if s.st <> 'paid' then raise exception 'المرتب لسه ما اتحوّلش'; end if;
    update pay_flow set seen_at = coalesce(seen_at, now()), got_at = coalesce(got_at, now()) where slip_id = s.id;
  elsif p_do = 'ask' then
    if r is null then raise exception 'اكتب استفسارك'; end if;
    if length(r) > 500 then raise exception 'الكلام طويل قوي'; end if;
    update pay_flow set ask = r, ask_at = now() where slip_id = s.id;
    for g in select id::text from app_users where coalesce(is_gm, false) and status = 'approved' loop perform reg_tell(me, g, 'استفسار عن مرتب شهر ' || s.mo || ': ' || r); end loop;
  else raise exception 'الخطوة مش معروفة'; end if;
  return pay_flow_json(s.id);
end $$;

-- ───── الشاشات ─────
-- المدير العام: تفاصيل كل مرتب في الشهر (المسودة محسوبة دلوقتي، والمعتمد زي ما اتثبت)، ورصيد كل موظف
create or replace function public.pay_month(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform reg_gm();
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'الشهر مش مظبوط'; end if;
  return jsonb_build_object('today', reg_day(), 'at', (select max(t.at) from pay_details t where t.month = p_month), 'full', (select full_amount from pay_ratings where month = p_month),
    'flow', (select coalesce(jsonb_object_agg(s.id::text, pay_flow_json(s.id::text)), '{}'::jsonb) from hr_payslips s join pay_flow f on f.slip_id = s.id::text where s.month::text = p_month),
    'exp', (select coalesce(jsonb_object_agg(s.id::text, pay_expect(s.employee_id::text, p_month)), '{}'::jsonb) from hr_payslips s where s.month::text = p_month and s.status::text = 'draft'),
    'slips', (select coalesce(jsonb_object_agg(s.id::text, case when s.status::text <> 'draft' and t.data is not null then t.data else pay_data(s.employee_id::text, p_month, pay_dbase(s.base, s.allowances, s.pay_split), s.id::text, s.leave_fix) end), '{}'::jsonb)
                from hr_payslips s left join pay_details t on t.slip_id = s.id::text where s.month::text = p_month),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id::text, 'name', u.name) || pay_leave_json(u.id::text, reg_day()) order by u.name), '[]'::jsonb)
                 from app_users u where u.status = 'approved' and not coalesce(u.is_gm, false)));
end $$;
-- الموظف: تفاصيل مرتباته هو بس بعد الاعتماد، من غير القرارات اللي لسه ما صدرتش
create or replace function public.pay_mine() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me();
begin
  return jsonb_build_object('bal', pay_leave_json(me, reg_day()),
    'flow', (select coalesce(jsonb_object_agg(f.slip_id, pay_flow_json(f.slip_id)), '{}'::jsonb) from pay_flow f join hr_payslips s on s.id::text = f.slip_id where s.employee_id::text = me and s.status::text <> 'draft'),
    'rows', (select coalesce(jsonb_agg(to_jsonb(s) order by s.month desc), '[]'::jsonb) from hr_payslips s where s.employee_id::text = me and s.status::text <> 'draft'),
    'slips', (select coalesce(jsonb_object_agg(s.id::text, t.data || jsonb_build_object('ev', (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(t.data->'ev') e where e->>'s' = 'ok'))), '{}'::jsonb)
                from hr_payslips s join pay_details t on t.slip_id = s.id::text where s.employee_id::text = me and s.status::text <> 'draft'));
end $$;

create or replace function public.pay_people_set(p_rows jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); k text; v jsonb; d date; q text;
begin
  for k, v in select * from jsonb_each(coalesce(p_rows, '{}'::jsonb)) loop
    if not exists (select 1 from app_users where id::text = k) then raise exception 'الموظف ده مش موجود'; end if;
    begin d := nullif(v->>'hire', '')::date; exception when others then raise exception 'تاريخ التعيين مش مظبوط'; end;
    if d is null then delete from pay_people where user_id = k;
    elsif d < date '1980-01-01' or d > reg_day() + 60 then raise exception 'تاريخ التعيين مش مظبوط';
    else insert into pay_people(user_id, hire_date, updated_by) values (k, d, me) on conflict (user_id) do update set hire_date = excluded.hire_date, updated_by = me, updated_at = now(); end if;
    q := nullif(btrim(coalesce(v->>'quota', '')), '');
    if q is null then delete from perm_quota where user_id = k;
    elsif q !~ '^[0-9]{1,2}$' or q::int > 60 then raise exception 'رصيد الإجازات من 0 لـ 60 يوم';
    else insert into perm_quota(user_id, days) values (k, q::int) on conflict (user_id) do update set days = excluded.days; end if;
  end loop;
end $$;

create or replace function public.pay_rating_set(p_month text, p_full numeric, p_people jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm();
begin
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'الشهر مش مظبوط'; end if;
  if coalesce(p_full, 0) <= 0 then delete from pay_ratings where month = p_month; return; end if;
  insert into pay_ratings(month, full_amount, people, by_user) values (p_month, p_full, coalesce(p_people, '{}'::jsonb), me)
    on conflict (month) do update set full_amount = excluded.full_amount, people = excluded.people, by_user = me, at = now();
end $$;

-- قرار المدير: ok موافقة على الجزاء، waive إعفاء بسبب، wait تراجع عن القرار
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
do $$ declare t text; f text; r text; begin
  foreach t in array array['pay_people', 'pay_penalties', 'pay_details', 'pay_ratings', 'pay_flow'] loop
    execute format('alter table public.%I enable row level security', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.%I from %I', t, r); end if;
    end loop;
    if to_regprocedure('public.sus_full_guard()') is not null then
      execute format('drop trigger if exists a_0_sus on public.%I', t);
      execute format('create trigger a_0_sus before insert or update or delete on public.%I for each statement execute function public.sus_full_guard()', t);
    end if;
  end loop;
  foreach f in array array['pay_hire(text)', 'pay_due(text)', 'pay_year(text, date)', 'pay_quota(text, date)', 'pay_leaves(text, date)', 'pay_unpaid(text, date)', 'pay_leave_json(text, date)', 'pay_blank(text, date, date)', 'pay_days(text, date, date)', 'pay_events(text, date, date)',
      'pay_data(text, text, numeric, text, integer)', 'pay_slip_calc()', 'perm_taken(text, date)', 'perm_json(public.perm_requests)',
      'pay_month(text)', 'pay_mine()', 'pay_missed(text, text)', 'pay_expect(text, text)', 'pay_slip_flow()', 'pay_flow_json(text)', 'pay_ack(text, text, text)', 'pay_rating_set(text, numeric, jsonb)', 'pay_people_set(jsonb)', 'pay_decide(text, date, text, text, text)', 'perm_mine()'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      continue when not exists (select 1 from pg_roles where rolname = r);
      if f ~ '^(pay_(month|mine|ack|people_set|decide|rating_set)|perm_mine)\(' then execute format('grant execute on function public.%s to %I', f, r);
      else execute format('revoke all on function public.%s from %I', f, r); end if;
    end loop;
  end loop;
end $$;

-- كشف المرتبات للمدير العام فقط، حتى لو حد واخد صلاحية «المرتبات» قبل كده. وكل موظف يشوف مرتبه بس، وبعد الاعتماد.
create or replace function public.pay_can() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(app_is_gm(), false) $$;
do $$ declare t text; begin      -- hr_salaries وhr_payroll جداول قديمة، ممكن ما تكونش موجودة
  foreach t in array array['hr_payslips', 'hr_pay_rates', 'hr_salaries', 'hr_payroll'] loop
    continue when not exists (select 1 from pg_class where oid = to_regclass('public.' || t) and relkind = 'r');
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists pay_private on public.%I', t);
    execute format('create policy pay_private on public.%I as restrictive for all using ((select public.pay_can()) %s) with check ((select public.pay_can()))', t,
      case when t in ('hr_payslips', 'hr_payroll') then 'or (employee_id::text = (select public.app_uid()) and status::text <> ''draft'')' else '' end);
  end loop;
end $$;

notify pgrst, 'reload schema';
