-- التسوية الضريبية: «فروق أخرى» على أي فترة (مبالغ مستحقة غير فروق الفحص)
-- شغّل الملف ده مرة واحدة في Supabase → SQL Editor بعد tax-position.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات موجودة.
-- بيسمح بس بنوع حركة جديد (other) في جدول tax_position_entries.
alter table public.tax_position_entries drop constraint if exists tax_position_entries_kind_check;
alter table public.tax_position_entries add constraint tax_position_entries_kind_check
  check (kind in ('payment','prescribed','late_override','return','other'));
notify pgrst, 'reload schema';
