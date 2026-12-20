-- بيانات إرسال التقارير لكل ممول: رقم واتساب وإيميل
-- لما تعمل «📤 تصدير» لتقرير ممول، نافذة الإرسال بتتملي منهم لوحدها وانت تأكد.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات.

alter table public.billing_clients add column if not exists report_whatsapp text not null default '';
alter table public.billing_clients add column if not exists report_email text not null default '';
notify pgrst, 'reload schema';
