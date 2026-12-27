-- متابعة التحصيل: كلمت الممول إمتى، ووعد يدفع إمتى وكام (المدير العام فقط)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة.
-- جدول جديد بس، مش بيعدّل أي جدول موجود ولا بيأثر على أي رصيد.

create table if not exists public.collection_notes (
  id text primary key,
  client_id text not null,
  client_name text not null default '',
  note_date date not null default current_date,          -- يوم الكلام مع الممول
  note text not null default '',
  promise_date date,                                    -- ميعاد السداد اللي وعد بيه (فاضي = مفيش وعد)
  promise_amount numeric(12,2) check (promise_amount > 0),   -- فاضي = من غير تحديد مبلغ
  created_by text,
  created_at timestamptz not null default now(),
  check (promise_date is null or promise_date >= note_date),
  check (promise_amount is null or promise_date is not null)
);
create index if not exists collection_notes_client_idx on public.collection_notes(client_id, note_date);

alter table public.collection_notes enable row level security;
drop policy if exists gm_only on public.collection_notes;
create policy gm_only on public.collection_notes for all using (public.app_is_gm()) with check (public.app_is_gm());

notify pgrst, 'reload schema';
