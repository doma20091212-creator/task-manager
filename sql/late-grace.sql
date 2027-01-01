-- سماح التأخير بعدد مرات في الشهر (طلب حمادة 1 يناير 2027)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد payroll.sql وpay-split.sql (وsap-move.sql لو متشغّل). آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي مرتب معتمد.
--   • السماح: التأخير لحد 15 دقيقة (بعد دقايق فتح الجهاز) مسموح 3 مرات في الشهر (work.gmax في الإعدادات، الافتراضي 3).
--   • بعد ما المرات تخلص: أول تأخير جوه السماح = إنذار (gwarn)، وكل تأخير بعده جوه السماح بيتخصم بدقايقه (lmin):
--     دقايق التأخير × (قيمة اليوم ÷ دقايق يوم العمل، من 10 لـ 6 = 480). العدّ بيتجدد كل شهر.
--   • التأخير أكتر من 15 دقيقة زي ما هو بجدول الجزاءات، ومابياكلش من مرات السماح. المأمورية والإذن المقبول زي ما هم.
--   • بتشتغل على كل موظف من يوم ما يوقّع على نسخة اللائحة اللي فيها مادة 10 الجديدة (reg-leave.sql)، ومش قبل يناير 2027.
--     قبل التوقيع السماح مفتوح كل يوم زي الأول.
--   • pay_events وpay_decide وpay_data هنا نفس اللي في payroll.sql وsap-move.sql بالظبط (خليهم متطابقين).

-- دقايق يوم العمل في حساب الدقيقة
create or replace function public.pay_grace_dm() returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(60, coalesce((select extract(epoch from coalesce(nullif(value->>'end', ''), '18:00')::time - coalesce(nullif(value->>'start', ''), '10:00')::time) / 60
                                 from hr_settings where key = 'work' limit 1), 480))::numeric $$;

-- من إمتى القاعدة بتشتغل على الموظف: أول توقيع على نسخة اللائحة اللي فيها مادة 10 الجديدة
create or replace function public.pay_grace_from(p_user text) returns date
language sql stable security definer set search_path = public as $$
  select greatest(date '2027-01-01', min((s.at at time zone 'Africa/Cairo')::date))
    from reg_signs s join reg_docs d on d.id = s.doc_id
   where s.user_id = p_user and s.code = 'reg' and position('ما يعادل دقائق تأخيره' in d.pages::text) > 0 $$;

-- كل يوم تأخير جوه السماح: k = g سماح (n = رقم المرة)، w إنذار، m بالدقايق. العدّ من أول الشهر
create or replace function public.pay_grace(p_user text, p_from date, p_to date)
returns table (day date, mins int, k text, n int)
language plpgsql stable security definer set search_path = public as $$
declare w jsonb; s int; su int; g int; mx int; gf date := pay_grace_from(p_user); r record; c int := 0; mo text := ''; lt int;
begin
  if gf is null or p_to < gf then return; end if;
  select value into w from hr_settings where key = 'work' limit 1;
  w := '{"start":"10:00","end":"18:00","grace":15,"setup":5,"gmax":3}'::jsonb || coalesce(w, '{}'::jsonb);
  s := extract(epoch from (w->>'start')::time)::int / 60; su := coalesce(nullif(w->>'setup', '')::int, 0);
  g := coalesce(nullif(w->>'grace', '')::int, 0); mx := coalesce(nullif(w->>'gmax', '')::int, 3);
  if g <= 0 then return; end if;
  for r in
    select distinct on (left(l.work_date::text, 10)) left(l.work_date::text, 10)::date d, left(nullif(l.check_in::text, ''), 5) i,
           coalesce((to_jsonb(l)->>'is_mission')::boolean, false) m
      from hr_attendance_log l
     where l.employee_id::text = p_user and l.status::text = 'present'
       and left(l.work_date::text, 10) between greatest(gf, date_trunc('month', p_from)::date)::text and p_to::text
     order by left(l.work_date::text, 10)
  loop
    if to_char(r.d, 'YYYY-MM') <> mo then mo := to_char(r.d, 'YYYY-MM'); c := 0; end if;
    continue when r.i is null or r.m or extract(dow from r.d) = 5;
    lt := greatest(0, extract(epoch from r.i::time)::int / 60 - s - su
            - greatest(0, coalesce((select max(extract(epoch from q.at_time)::int / 60) - s from perm_requests q
                                     where q.user_id = p_user and q.status = 'ok' and q.kind = 'late' and q.day = r.d), 0)));
    continue when lt <= 0 or lt > g;
    c := c + 1;
    if r.d >= p_from then day := r.d; mins := lt; n := c; k := case when c <= mx then 'g' when c = mx + 1 then 'w' else 'm' end; return next; end if;
  end loop;
end $$;

-- الموظف: أيام السماح بتاعته في الشهر
create or replace function public.pay_grace_mine(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me(); a date; gf date := pay_grace_from(me);
begin
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'الشهر مش مظبوط'; end if;
  a := (p_month || '-01')::date;
  return jsonb_build_object('on', gf is not null, 'from', gf,
    'max', coalesce(nullif((select value->>'gmax' from hr_settings where key = 'work' limit 1), '')::int, 3),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('d', g.day, 'm', g.mins, 'k', g.k, 'n', g.n) order by g.day), '[]'::jsonb)
               from pay_grace(me, a, (a + interval '1 month - 1 day')::date) g));
end $$;

-- التقييم: التأخير اللي اتحسب بعد مرات السماح لكل الموظفين الحاليين في فترة
create or replace function public.pay_grace_range(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform reg_me();
  if p_to - p_from > 400 then raise exception 'الفترة طويلة قوي'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('u', u.id::text, 'd', g.day, 'm', g.mins, 'k', g.k)), '[]'::jsonb)
            from app_users u cross join lateral pay_grace(u.id::text, p_from, p_to) g
           where u.status = 'approved' and not coalesce(u.is_gm, false) and g.k in ('w', 'm'));
end $$;

-- ───── خانات الجزاءات في كشف المرتبات تقبل «gwarn» و«lmin» ─────
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'public.pay_penalties'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%absent%' loop
    execute format('alter table public.pay_penalties drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.pay_penalties add constraint pay_penalties_grp_check check (grp in ('late', 'early', 'absent', 'sap'));
alter table public.pay_penalties add constraint pay_penalties_kind_check check (kind in ('late', 'late60', 'early', 'absent', 'sap', 'gwarn', 'lmin'));

-- ───── كشف المرتبات: نفس دوال payroll.sql بعد إضافة السماح ─────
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

do $$ declare f text; r text; begin
  foreach f in array array['pay_grace_dm()', 'pay_grace_from(text)', 'pay_grace(text, date, date)'] loop
    execute 'revoke all on function public.' || f || ' from public';
  end loop;
  foreach f in array array['pay_grace_mine(text)', 'pay_grace_range(date, date)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute 'grant execute on function public.' || f || ' to ' || r; end if;
    end loop;
  end loop;
end $$;

-- للتأكد
select public.pay_grace_dm() as "دقايق يوم العمل", to_regprocedure('public.pay_grace(text,date,date)') is not null as "السماح";
