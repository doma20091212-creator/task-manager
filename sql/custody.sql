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

-- نفس طريقة الوصول المستخدمة في باقي جداول التطبيق (المفتاح العام)
alter table public.custody_deposits enable row level security;
drop policy if exists custody_deposits_all on public.custody_deposits;
create policy custody_deposits_all on public.custody_deposits for all using (true) with check (true);
