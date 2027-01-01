-- توزيع المرتب + قيمة اليوم على 26 يوم (طلب حمادة 1 يناير 2027)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد payroll.sql (وsuspension.sql وsap-move.sql لو متشغّلين). آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي مرتب متسجّل.
--   • hr_pay_rates.agreed: الراتب المتفق عليه. فاضي = المرتب مش متوزّع وكل حاجة زي الأول.
--     لو مكتوب: الأساسي لازم يكون أكبر من صفر ومايزيدش عنه، وحافز الالتزام (خانة allowances) = المتفق عليه − الأساسي، والسيرفر بيحسبه لوحده.
--   • hr_payslips.pay_split: بيتحط لوحده لما كشف جديد يتعمل لموظف مرتبه متوزّع. الكشوف القديمة والمعتمدة مابتتغيّرش.
--   • الخصم (الغياب والتأخير والجزاءات والساب والإجازة بدون أجر) على الإجمالي للمرتب المتوزّع بس، والموظف اللي لسه ماتوزعش (حتى لو ليه بدلات قديمة) على الأساسي زي الأول.
--   • قيمة اليوم من مرتب يناير 2027 = ÷ 26 بدل ÷ 30 (الغياب والتأخير والجزاءات والساب والإجازة بدون أجر والإيقاف).
--     أيام الإيقاف وأيام أول شهر قبل بدء العمل بتتعدّ أيام عمل من غير الجمعة، بحد أقصى 26. الشهور المعتمدة مابتتغيّرش، والمسودات بتتحسب تاني.
-- الدوال هنا نفس اللي في payroll.sql وsap-move.sql وsuspension.sql بالظبط (خليهم متطابقين).

alter table public.hr_pay_rates add column if not exists agreed numeric(12,2);
alter table public.hr_payslips  add column if not exists pay_split boolean not null default false;

create or replace function public.pay_div(p_month text) returns numeric
language sql immutable as $$ select case when coalesce(p_month, '') >= '2027-01' then 26.0 else 30.0 end $$;
create or replace function public.pay_wdays(p_from date, p_to date) returns int
language sql immutable as $$ select count(*)::int from generate_series(p_from, p_to, interval '1 day') g where extract(dow from g) <> 5 $$;

create or replace function public.pay_dbase(p_base numeric, p_all numeric, p_split boolean) returns numeric
language sql immutable as $$ select coalesce(p_base, 0) + case when coalesce(p_split, false) then coalesce(p_all, 0) else 0 end $$;

-- المراجعة من السيرفر: الإجمالي = المتفق عليه دايماً
create or replace function public.pay_rate_split() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.agreed is null then return new; end if;
  if new.agreed <= 0 then raise exception 'الراتب المتفق عليه لازم يكون أكبر من صفر'; end if;
  if coalesce(new.base, 0) <= 0 then raise exception 'اكتب المرتب الأساسي'; end if;
  if new.base > new.agreed then raise exception 'الأساسي أكبر من الراتب المتفق عليه'; end if;
  new.allowances := new.agreed - new.base;
  return new;
end $$;
drop trigger if exists a_3_rate_split on public.hr_pay_rates;
create trigger a_3_rate_split before insert or update on public.hr_pay_rates for each row execute function public.pay_rate_split();

-- الكشف الجديد بياخد نوع المرتب من بيانات الموظف ساعة ما يتعمل
create or replace function public.pay_slip_split() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.pay_split := exists (select 1 from hr_pay_rates r where r.employee_id::text = new.employee_id::text and r.agreed is not null);
  return new;
end $$;
drop trigger if exists a_3_slip_split on public.hr_payslips;
create trigger a_3_slip_split before insert on public.hr_payslips for each row execute function public.pay_slip_split();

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
    new.absence_deduction := round(pay_dbase(new.base, new.allowances, new.pay_split) / 30.0 * new.absence_days, 2);
  end if;
  new.leave_days := (d->'tot'->>'ln')::int; new.leave_deduction := (d->'tot'->>'leave')::numeric;
  new.other_deductions := new.other_deductions + new.late_deduction + new.penalty_deduction + new.leave_deduction;
  insert into pay_details(slip_id, user_id, month, data) values (new.id::text, new.employee_id::text, new.month::text, d)
    on conflict (slip_id) do update set data = excluded.data, at = now();
  return new;
end $$;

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

-- الإيقاف (suspension.sql): من يناير 2027 أيام عمل و÷ 26
create or replace function public.sus_pay_days(p_uid text, p_month text) returns int
language plpgsql stable security definer set search_path = public as $$
declare a date := (p_month || '-01')::date; b date := (a + interval '1 month - 1 day')::date; n int; ab int;
begin
  with d as (
    select g::date as day from generate_series(a, b, interval '1 day') g
     where (p_month < '2027-01' or extract(dow from g) <> 5) and exists (select 1 from hr_suspensions s where s.employee_id = p_uid and s.pay_stop and not s.replaced
                    and g::date >= s.date_from and (s.date_to is null or g::date <= s.date_to)
                    and (s.lifted_at is null or g::date < (s.lifted_at at time zone 'Africa/Cairo')::date)))
  select count(*), count(*) filter (where exists (select 1 from hr_attendance_log l where l.employee_id::text = p_uid
           and left(l.work_date::text, 10) = d.day::text and l.status::text = 'absent')) into n, ab from d;
  if p_month >= '2027-01' then n := least(n, 26); elsif n > b - a then n := 30; end if;
  return greatest(0, n - ab);
end $$;
revoke all on function public.sus_pay_days(text, text) from public;

create or replace function public.sus_payslip() returns trigger
language plpgsql security definer set search_path = public as $$
declare d int; v numeric;
begin
  if new.sus_days is distinct from -1 then return new; end if;
  if new.status::text <> 'draft' then new.sus_days := old.sus_days; return new; end if;
  d := sus_pay_days(new.employee_id::text, new.month::text);
  v := round((coalesce(new.base, 0) + coalesce(new.allowances, 0)) / (case when new.month::text >= '2027-01' then 26.0 else 30.0 end) * d, 2);
  new.other_deductions := greatest(0, coalesce(new.other_deductions, 0) - coalesce(old.sus_deduction, 0)) + v;
  new.sus_days := d; new.sus_deduction := v;
  return new;
end $$;

-- للتأكد
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'hr_pay_rates' and column_name = 'agreed') = 1 as "خانة المتفق عليه",
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'hr_payslips' and column_name = 'pay_split') = 1 as "نوع المرتب في الكشف",
       public.pay_div('2027-01') = 26 as "قيمة اليوم ÷ 26";
