-- خطة الخدمات: عرض الخدمات بياخد من خطة الإيراد (أتعاب الممولين) وأي تعديل فيه بيرجع لها
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد service-offers.sql. آمن لو اتشغّل أكتر من مرة.
-- خانات جديدة بس: مش بيغيّر أي بيانات ولا أي مبلغ.

alter table public.service_offers add column if not exists plan_year int;             -- فاضي = عرض خدمة عادي
alter table public.service_offers add column if not exists central_account text;      -- الخطة لحساب مركزي كامل
alter table public.service_offers add column if not exists members jsonb not null default '[]'::jsonb;  -- [{id, name}] ممولين الخطة

alter table public.billing_service_types add column if not exists description text;   -- الشرح الأساسي للخدمة في خطة الخدمات

notify pgrst, 'reload schema';
