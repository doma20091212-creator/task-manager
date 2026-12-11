-- العهدة: جدول إيداعات العهدة للموظفين (شغّله مرة واحدة في Supabase → SQL Editor)
create table if not exists public.custody_deposits (
  id            text primary key,
  user_id       text not null,
  user_name     text,
  amount        numeric(12,2) not null check (amount > 0),
  method        text not null default 'cash',   -- cash | bank | wallet | visa | instapay
  reference     text default '',
  deposit_date  date not null default current_date,
  notes         text default '',
  created_by    text,
  created_at    timestamptz not null default now()
);
create index if not exists custody_deposits_user_idx on public.custody_deposits(user_id);
create index if not exists custody_deposits_date_idx on public.custody_deposits(deposit_date);

-- مصروفات الموظف المستقلة: تُخصم من العهدة ولا ترتبط بإجراء.
create table if not exists public.employee_disbursements (
  id text primary key, employee_id text not null, employee_name text,
  transaction_date date not null default current_date,
  amount numeric(12,2) not null check (amount > 0), description text not null,
  notes text default '', reference text default '', created_by text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists employee_disbursements_employee_idx on public.employee_disbursements(employee_id);
create index if not exists employee_disbursements_date_idx on public.employee_disbursements(transaction_date);

-- مصروفات المكتب منفصلة عن العهدة ومصروفات الإجراءات.
create table if not exists public.office_expenses (
  id text primary key, expense_date date not null default current_date,
  category text not null, description text not null,
  amount numeric(12,2) not null check (amount > 0), payment_method text default 'cash',
  notes text default '', created_by text, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists office_expenses_date_idx on public.office_expenses(expense_date);
create index if not exists office_expenses_category_idx on public.office_expenses(category);

-- الأتعاب المهنية منفصلة عن الرسوم الحكومية؛ procedure_id اختياري.
create table if not exists public.professional_fees (
  id text primary key, procedure_id text, procedure_no text, client_name text,
  fee_date date not null default current_date,
  amount numeric(12,2) not null check (amount > 0), description text not null,
  service_description text default '', notes text default '', recorded_by text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists professional_fees_procedure_idx on public.professional_fees(procedure_id);
create index if not exists professional_fees_client_idx on public.professional_fees(client_name);
create index if not exists professional_fees_date_idx on public.professional_fees(fee_date);

-- نفس طريقة الوصول المستخدمة في باقي جداول التطبيق (المفتاح العام)
alter table public.custody_deposits enable row level security;
alter table public.employee_disbursements enable row level security;
alter table public.office_expenses enable row level security;
alter table public.professional_fees enable row level security;
drop policy if exists custody_deposits_all on public.custody_deposits;
create policy custody_deposits_all on public.custody_deposits for all using (true) with check (true);
drop policy if exists employee_disbursements_all on public.employee_disbursements;
create policy employee_disbursements_all on public.employee_disbursements for all using (true) with check (true);
drop policy if exists office_expenses_all on public.office_expenses;
create policy office_expenses_all on public.office_expenses for all using (true) with check (true);
drop policy if exists professional_fees_all on public.professional_fees;
create policy professional_fees_all on public.professional_fees for all using (true) with check (true);
