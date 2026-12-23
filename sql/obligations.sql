-- ═══════════════════ جدول الالتزامات: نموذج 41 والتأمينات وتسوية المرتبات والضريبة العقارية ═══════════════════
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد tax.sql و security.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيعدّل ولا بيمسح أي بيانات، ومفيش ممول بيتعلّم عليه لوحده: المدير العام بيختار الملزمين من «جدول الالتزامات».
-- الإقرارات الحالية (الدخل والقيمة المضافة والمرتبات) بتفضل بتنزل زي ما هي من tax.sql.

-- بيانات الالتزام في المهمة اللي نزلت لوحدها: {kind: f41 | ins | settle | prop, period, client_id, label}
-- عمود لوحده (مش tax_kind) عشان المزامنة بتاعة الإقرارات ماتلمسش المهام دي. تاريخ الإرسال والمبالغ بتتكتب في tax_data زي باقي الإقرارات.
alter table public.tasks add column if not exists oblig jsonb;

create table if not exists public.tax_obligations (
  client_id text not null,                   -- billing_clients.id
  kind text not null check (kind in ('f41', 'ins', 'settle', 'prop')),
  active boolean not null default true,
  accountant text not null default '',
  reviewer text not null default '',
  since date not null default current_date,  -- الالتزامات اللي ميعادها قبل اليوم ده مابتنزلش
  last_due date,                             -- آخر ميعاد نزلت له مهمة (عشان المهمة اللي تتحذف ماترجعش تاني)
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (client_id, kind)
);

alter table public.tax_obligations enable row level security;
drop policy if exists obl_read on public.tax_obligations;
drop policy if exists obl_write on public.tax_obligations;
create policy obl_read on public.tax_obligations for select using (public.app_uid() is not null);
create policy obl_write on public.tax_obligations for all using (public.app_is_gm()) with check (public.app_is_gm());
grant select, insert, update, delete on public.tax_obligations to anon, authenticated;

notify pgrst, 'reload schema';
