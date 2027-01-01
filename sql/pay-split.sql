-- توزيع المرتب: الراتب المتفق عليه = الأساسي + حافز الالتزام (طلب حمادة 1 يناير 2027)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد payroll.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي مرتب متسجّل.
--   • hr_pay_rates.agreed: الراتب المتفق عليه. فاضي = المرتب مش متوزّع وكل حاجة زي الأول.
--     لو مكتوب: الأساسي لازم يكون أكبر من صفر ومايزيدش عنه، وحافز الالتزام (خانة allowances) = المتفق عليه − الأساسي، والسيرفر بيحسبه لوحده.
--   • hr_payslips.pay_split: بيتحط لوحده لما كشف جديد يتعمل لموظف مرتبه متوزّع. الكشوف القديمة والمعتمدة مابتتغيّرش.
--   • الخصم (الغياب والتأخير والجزاءات والساب والإجازة بدون أجر) قيمة اليوم فيه = الإجمالي ÷ 30 للمرتب المتوزّع بس.
--     الموظف اللي مرتبه مش متوزّع (حتى لو ليه بدلات قديمة) الخصم بتاعه على الأساسي زي الأول.
-- الدالتين pay_slip_calc وpay_month هنا نفس اللي في payroll.sql بالظبط (خليهم متطابقين).

alter table public.hr_pay_rates add column if not exists agreed numeric(12,2);
alter table public.hr_payslips  add column if not exists pay_split boolean not null default false;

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

-- للتأكد
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'hr_pay_rates' and column_name = 'agreed') = 1 as "خانة المتفق عليه",
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'hr_payslips' and column_name = 'pay_split') = 1 as "نوع المرتب في الكشف";
