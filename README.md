# Task Manager — Hamada Ahmed Ali

نظام إدارة المهام والفواتير والعهدة والموارد البشرية للمكتب. موقع ثابت (من غير build) بيتكلم مع Supabase مباشرة.

## التشغيل
افتح `index.html` من أي استضافة ثابتة (GitHub Pages / Render / Netlify) أو محلياً:
```
npx serve .
```
قاعدة البيانات: شغّل ملفات `sql/` في Supabase → SQL Editor بالترتيب: `billing.sql` ثم `custody.sql` ثم `security.sql` ثم `sso.sql` (زرار التنقل بينه وبين بوابة المستندات) ثم `portal-staff.sql` (استيراد الموظفين كمشرفين في البوابة).
تسجيل الشغل كل ساعة داخل المكتب: `hourly-log.sql` (بعد `attendance-mission.sql`)، وبيبدأ من اليوم اللي بعد التشغيل.
الحضور إلزامي قبل استخدام البرنامج: `att-required.sql`.
تقييم المحاسبين: `rating.sql` ثم `procedures.sql` ثم `entities.sql` ثم `task-weight.sql` (الوزن اليدوي للمهمة).
الفحوصات الضريبية المطلوبة: `required-exams.sql` (بعد `tax-position.sql` و `taxpayer-files.sql` و `review.sql` و `claims.sql`).
حماية البيانات: `protect.sql` (بعد `security.sql`) بيقفل كل الجداول على اللي مسجّل دخول، ويخلي درجة الجودة للمدير العام بس، ويضيف دالة تغيير اسم الممول في كل السجلات.

## الملفات
| الملف | المحتوى |
|---|---|
| `index.html` | البرنامج كله: الشكل والتنسيقات والكود |
| `sql/` | ملفات قاعدة البيانات. شاشة «حالة النظام» في الإعدادات (للمدير العام) بتبين أنهي ملف اتشغّل وأنهي ناقص، وفيها زرار ينسخ الكود |
| `tests/` | الاختبار التلقائي: بيفتح كل الصفحات بقاعدة بيانات وهمية على كل تعديل (`.github/workflows/smoke.yml`) |
