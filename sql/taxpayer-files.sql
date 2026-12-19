-- ملف الممول جوه «دليل الحسابات»: الاسم المعتمد والكود والمحاسب وحالة الملف والكيان، واليوزرات والباسوردات في جدول لوحده مقفول.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة،
-- والبيانات المبدئية (من شيت «توحيد أسماء الممولين») بتتضاف مرة واحدة بس ومش بتكتب فوق أي تعديل.
-- مش بيعدّل أي جدول موجود.

-- ───── القوائم: حالات الملف والكيانات (بحرف الكود) وحالات المطابقة والأعمدة الإضافية ─────
create table if not exists public.taxpayer_lists (
  id text primary key,
  kind text not null check (kind in ('status','entity','match','column')),
  value text not null,
  code text default '',          -- حرف الكود للحالة والكيان (A / F ...)
  sort int not null default 0,
  unique (kind, value)
);

-- ───── ملف الممول ─────
create table if not exists public.taxpayer_files (
  id text primary key,
  client_id text,                       -- الممول في دليل الحسابات (billing_clients.id)
  serial int not null,                  -- م (رقم الممول في الكود)
  code text default '',                 -- كيان-حالة-مسلسل، مثال F-A-001
  approved_name text not null unique,   -- الاسم المعتمد
  task_name text,                       -- اسم الممول في التاسك
  portal_name text,                     -- اسم الممول في البورتال
  accountant text,                      -- المحاسب المسؤول
  file_status text,                     -- حالة الملف
  legal_entity text,                    -- الكيان القانوني
  notes text,
  match_status text,                    -- حالة المطابقة
  extra jsonb not null default '{}'::jsonb,   -- قيم الأعمدة الإضافية اللي بتتضاف من الصفحة
  updated_by text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists taxpayer_files_task_name on public.taxpayer_files(task_name);
create index if not exists taxpayer_files_client on public.taxpayer_files(client_id);
create index if not exists taxpayer_files_accountant on public.taxpayer_files(accountant);

alter table public.taxpayer_files add column if not exists client_id text;

-- ───── اليوزرات والباسوردات: جدول منفصل عشان يتقفل لوحده ─────
create table if not exists public.taxpayer_secrets (
  file_id text primary key references public.taxpayer_files(id) on delete cascade,
  sap_user text, sap_pass text,             -- يوزر وباسورد منظومة الساب
  einv_user text, einv_pass text,           -- الفاتورة الإلكترونية
  token_pass text,                          -- باسورد التوكن
  updated_by text,
  updated_at timestamptz not null default now()
);

-- ───── مين يشوف إيه ─────
-- المدير العام: كل الممولين وكل البيانات. أي حد تاني: الممولين اللي هو «المحاسب المسؤول» عنهم بس (بالاسم زي ما هو في حسابه).
-- بيانات الملف نفسها (الاسم والمحاسب والحالة...) المدير العام بس اللي يعدّلها. بيانات الدخول: المدير العام والمحاسب المسؤول يشوفوها،
-- والمحاسب يعدّل بس باسورد منظومة الساب وباسورد التوكن (التريجر تحت)، والباقي للمدير العام.
create or replace function public.tpf_mine(p_accountant text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_is_gm() or (p_accountant is not null and btrim(p_accountant) <> ''
    and exists (select 1 from app_users u where u.id = public.app_uid() and btrim(u.name) = btrim(p_accountant))) $$;
create or replace function public.tpf_file_mine(p_file text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_is_gm() or exists (select 1 from taxpayer_files f where f.id = p_file and public.tpf_mine(f.accountant)) $$;

alter table public.taxpayer_lists enable row level security;
alter table public.taxpayer_files enable row level security;
alter table public.taxpayer_secrets enable row level security;

drop policy if exists tpl_read on public.taxpayer_lists;
drop policy if exists tpl_write on public.taxpayer_lists;
create policy tpl_read on public.taxpayer_lists for select using (public.app_uid() is not null);
create policy tpl_write on public.taxpayer_lists for all using (public.app_is_gm()) with check (public.app_is_gm());

drop policy if exists tpf_read on public.taxpayer_files;
drop policy if exists tpf_write on public.taxpayer_files;
create policy tpf_read on public.taxpayer_files for select using (public.tpf_mine(accountant));
create policy tpf_write on public.taxpayer_files for all using (public.app_is_gm()) with check (public.app_is_gm());

drop policy if exists tps_read on public.taxpayer_secrets;
drop policy if exists tps_ins on public.taxpayer_secrets;
drop policy if exists tps_upd on public.taxpayer_secrets;
drop policy if exists tps_del on public.taxpayer_secrets;
create policy tps_read on public.taxpayer_secrets for select using (public.tpf_file_mine(file_id));
create policy tps_ins on public.taxpayer_secrets for insert with check (public.tpf_file_mine(file_id));
create policy tps_upd on public.taxpayer_secrets for update using (public.tpf_file_mine(file_id)) with check (public.tpf_file_mine(file_id));
create policy tps_del on public.taxpayer_secrets for delete using (public.app_is_gm());

-- المحاسب ميقدرش يغيّر غير باسورد منظومة الساب وباسورد التوكن
create or replace function public.tps_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.app_is_gm() then return new; end if;
  if tg_op = 'INSERT' then
    if coalesce(new.sap_user, '') <> '' or coalesce(new.einv_user, '') <> '' or coalesce(new.einv_pass, '') <> '' then
      raise exception 'المحاسب يعدّل باسورد منظومة الساب وباسورد التوكن بس';
    end if;
  elsif new.sap_user is distinct from old.sap_user or new.einv_user is distinct from old.einv_user
     or new.einv_pass is distinct from old.einv_pass or new.file_id is distinct from old.file_id then
    raise exception 'المحاسب يعدّل باسورد منظومة الساب وباسورد التوكن بس';
  end if;
  return new;
end $$;
drop trigger if exists tps_guard on public.taxpayer_secrets;
create trigger tps_guard before insert or update on public.taxpayer_secrets for each row execute function public.tps_guard();

-- ───── القوائم المبدئية ─────
insert into public.taxpayer_lists(id, kind, value, code, sort) values
  ('TPL-S1','status','مستمر','A',1), ('TPL-S2','status','ترك المكتب','X',2), ('TPL-S3','status','موقوف مؤقتاً','H',3),
  ('TPL-S4','status','ممول جديد','N',4), ('TPL-S5','status','شطب / إيقاف نشاط','D',5),
  ('TPL-E1','entity','فردي','F',1), ('TPL-E2','entity','شركة أشخاص','P',2), ('TPL-E3','entity','شركة ذات مسؤولية محدودة','L',3),
  ('TPL-E4','entity','شركة مساهمة','S',4), ('TPL-E5','entity','شركة الشخص الواحد','O',5),
  ('TPL-M1','match','تم التوحيد','',1), ('TPL-M2','match','مطابق','',2), ('TPL-M3','match','في التاسك بس','',3), ('TPL-M4','match','في البورتال بس','',4)
on conflict do nothing;

-- ───── بيانات الشيت المعتمد (68 ممول). مرة واحدة بس: لو الجدول فيه بيانات مش بيضيف حاجة ─────
do $seed$ begin
if not exists (select 1 from public.taxpayer_files) then
insert into public.taxpayer_files(id, serial, code, approved_name, task_name, portal_name, accountant, file_status, legal_entity, notes, match_status) values
  ('TPF-001', 1, 'F-A-001', 'Clinic - أحمد سعيد عبد الرحمن عطية', 'Clinic - أحمد سعيد عبد الرحمن عطية', 'Clinic - أحمد سعيد عبد الرحمن عطية', null, 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-002', 2, 'P-A-002', 'أحمد سعيد عبد الرحمن وشريكة-القنديل مدينة نصر للاستيراد', 'أحمد سعيد عبد الرحمن وشريكة-القنديل مدينة نصر للاستيراد', 'أحمد سعيد عبد الرحمن وشريكة-القنديل مدينة نصر للاستيراد', 'المدير العام', 'مستمر', 'شركة أشخاص', null, 'مطابق'),
  ('TPF-003', 3, 'F-A-003', 'احمد عزت ابراهيم حسين', 'احمد عزت ابراهيم حسين', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-004', 4, 'F-A-004', 'احمد عماد علي محمود', 'احمد عماد علي محمود', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-005', 5, 'F-A-005', 'احمد محمود عبد الرحمن (سكاي دنت)', 'احمد محمود عبد الرحمن (سكاي دنت)', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-006', 6, 'F-A-006', 'اسلام كمال عزب محمد', 'اسلام كمال عزب محمد', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-007', 7, 'P-A-007', 'الاصدقاء - ياسر حسين امام الحاوي', 'الاصدقاء - ياسر حسين امام الحاوي', 'الاصدقاء - ياسر حسين امام الحاوي', 'حمادة احمد علي', 'مستمر', 'شركة أشخاص', null, 'مطابق'),
  ('TPF-008', 8, 'P-A-008', 'الصفا-عادل عبداللطيف احمد قنديل', 'الصفا-عادل عبداللطيف احمد قنديل', 'الصفا-عادل عبداللطيف احمد قنديل', 'إسراء إسلام', 'مستمر', 'شركة أشخاص', null, 'مطابق'),
  ('TPF-009', 9, 'S-A-009', 'الطوبجي تريد-للاستيراد والتصدير', 'الطوبجي تريد-للاستيراد والتصدير', 'الطوبجي تريد-للاستيراد والتصدير', 'بثينة عبد العزيز', 'مستمر', 'شركة مساهمة', null, 'مطابق'),
  ('TPF-010', 10, 'P-A-010', 'العلوان - محمد ابراهيم محمد', 'العلوان - محمد ابراهيم محمد', 'العلوان - محمد ابراهيم محمد', 'المدير العام', 'مستمر', 'شركة أشخاص', null, 'تم التوحيد'),
  ('TPF-011', 11, 'F-A-011', 'الفت عبدالحليم عبدالسلام', 'الفت عبدالحليم عبدالسلام', 'الفت عبدالحليم عبدالسلام', null, 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-012', 12, '?-A-012', 'القوانبن واللوائح وحالات المثل', null, 'القوانبن واللوائح وحالات المثل', null, 'مستمر', null, null, 'في البورتال بس'),
  ('TPF-013', 13, 'P-A-013', 'الماسية -ياسر يسري ابراهيم وشركاه', 'الماسية -ياسر يسري ابراهيم وشركاه', 'الماسية -ياسر يسري ابراهيم وشركاه', 'محمد فتحي', 'مستمر', 'شركة أشخاص', null, 'مطابق'),
  ('TPF-014', 14, 'F-A-014', 'المحروسة حامد محمد سيد محمد', 'المحروسة حامد محمد سيد محمد', 'المحروسة حامد محمد سيد محمد', 'بثينة عبد العزيز', 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-015', 15, 'L-A-015', 'انشور سيرفيس', 'انشور سيرفيس', 'انشور سيرفيس', 'محمد فتحي', 'مستمر', 'شركة ذات مسؤولية محدودة', null, 'مطابق'),
  ('TPF-016', 16, 'P-A-016', 'اورثو كايرو -هاني عرفة', 'اورثو كايرو -هاني عرفة', 'اورثو كايرو -هاني عرفة', null, 'مستمر', 'شركة أشخاص', null, 'مطابق'),
  ('TPF-017', 17, 'F-A-017', 'ايلي وليام', 'ايلي وليام', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-018', 18, 'F-A-018', 'ايمن حسن', 'ايمن حسن', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-019', 19, 'L-A-019', 'بتروتيست -ايهاب منصور حامد عوض', 'بتروتيست -ايهاب منصور حامد عوض', 'بتروتيست -ايهاب منصور حامد عوض', null, 'مستمر', 'شركة ذات مسؤولية محدودة', null, 'مطابق'),
  ('TPF-020', 20, 'F-A-020', 'برايم دنت- محمود محمد خليفة', 'برايم دنت- محمود محمد خليفة', 'برايم دنت- محمود محمد خليفة', null, 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-021', 21, 'F-A-021', 'بلازا- كريم محمود', 'بلازا- كريم محمود', 'بلازا- كريم محمود', null, 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-022', 22, 'O-A-022', 'بلس للتوريدات', 'بلس للتوريدات', 'بلس للتوريدات', 'بثينة عبد العزيز', 'مستمر', 'شركة الشخص الواحد', null, 'مطابق'),
  ('TPF-023', 23, 'F-A-023', 'تسنيم عماد علي', 'تسنيم عماد علي', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-024', 24, 'S-A-024', 'جاست المحروسة-للاستيراد والتصدير', 'جاست المحروسة-للاستيراد والتصدير', 'جاست المحروسة-للاستيراد والتصدير', 'سلمي ايهاب', 'مستمر', 'شركة مساهمة', null, 'تم التوحيد'),
  ('TPF-025', 25, 'P-A-025', 'جاست للاستيراد والتصدير', 'جاست للاستيراد والتصدير', 'جاست للاستيراد والتصدير', 'سلمي ايهاب', 'مستمر', 'شركة أشخاص', null, 'تم التوحيد'),
  ('TPF-026', 26, 'F-A-026', 'جون حكيم حريص', 'جون حكيم حريص', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-027', 27, 'F-A-027', 'حمادة احمد علي', 'حمادة احمد علي', 'حمادة احمد علي', 'محمد ياسر', 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-028', 28, 'P-A-028', 'خالد مصطفي/وفاء فتحي', 'خالد مصطفي/وفاء فتحي', null, null, 'مستمر', 'شركة أشخاص', null, 'في التاسك بس'),
  ('TPF-029', 29, 'F-A-029', 'دايموند-ياسر يسرى ابراهيم داود', 'دايموند-ياسر يسرى ابراهيم داود', 'دايموند-ياسر يسرى ابراهيم داود', null, 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-030', 30, 'F-A-030', 'دعاء عاطف مصطفي مكاوي', 'دعاء عاطف مصطفي مكاوي', null, 'سلمي ايهاب', 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-031', 31, 'L-A-031', 'ريدنجتون إيجيبت', 'ريدنجتون إيجيبت', 'ريدنجتون إيجيبت', 'إسراء إسلام', 'مستمر', 'شركة ذات مسؤولية محدودة', null, 'مطابق'),
  ('TPF-032', 32, 'L-A-032', 'ريدنجتون للتوزيع -اميرة محمد عاصم', 'ريدنجتون للتوزيع -اميرة محمد عاصم', 'ريدنجتون للتوزيع -اميرة محمد عاصم', 'محمد ياسر', 'مستمر', 'شركة ذات مسؤولية محدودة', null, 'مطابق'),
  ('TPF-033', 33, 'F-A-033', 'سماح عطية ابراهيم', 'سماح عطية ابراهيم', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-034', 34, 'F-A-034', 'شريف صلاح حليم ميخائيل', 'شريف صلاح حليم ميخائيل', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-035', 35, 'F-A-035', 'شرين يوسف', 'شرين يوسف', 'شرين يوسف', null, 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-036', 36, 'F-A-036', 'عبد الرحمن اسامة - آب سفن', 'عبد الرحمن اسامة - آب سفن', 'عبد الرحمن اسامة - آب سفن', 'محمد فتحي', 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-037', 37, 'F-A-037', 'عزيزة صلاح  (مون فيس)', 'عزيزة صلاح  (مون فيس)', 'عزيزة صلاح  (مون فيس)', 'بثينة عبد العزيز', 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-038', 38, 'F-A-038', 'علاء وليد محمود فهمي قنديل', null, 'علاء وليد محمود فهمي قنديل', null, 'مستمر', 'فردي', null, 'في البورتال بس'),
  ('TPF-039', 39, 'F-A-039', 'علية شحاتة توفيق', 'علية شحاتة توفيق', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-040', 40, 'F-A-040', 'عماد علي محمود', 'عماد علي محمود', 'عماد علي محمود', 'سلمي ايهاب', 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-041', 41, 'F-A-041', 'عمر محمد علي -توينز', 'عمر محمد علي -توينز', 'عمر محمد علي -توينز', null, 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-042', 42, 'F-A-042', 'عمرو السعداوي محمد الطوخي', 'عمرو السعداوي محمد الطوخي', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-043', 43, 'F-A-043', 'فاطمة ناصر زكي سيد', 'فاطمة ناصر زكي سيد', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-044', 44, 'F-A-044', 'قنديل -وليد محمود فهمي قنديل', 'قنديل -وليد محمود فهمي قنديل', 'قنديل -وليد محمود فهمي قنديل', null, 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-045', 45, 'F-A-045', 'كمال السعداوى', 'كمال السعداوى', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-046', 46, 'F-A-046', 'لايف دنت - جميلة عدلان', 'لايف دنت - جميلة عدلان', 'لايف دنت - جميلة عدلان', 'محمد فتحي', 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-047', 47, 'F-A-047', 'محب صبحى رياض', 'محب صبحى رياض', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-048', 48, 'F-A-048', 'محمد ابراهيم ابراهيم العشماوى', 'محمد ابراهيم ابراهيم العشماوى', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-049', 49, 'F-A-049', 'محمد ابراهيم زكي', 'محمد ابراهيم زكي', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-050', 50, 'F-A-050', 'محمد احمد سليمان محمد المريجي', null, 'محمد احمد سليمان محمد المريجي', null, 'مستمر', 'فردي', null, 'في البورتال بس'),
  ('TPF-051', 51, 'F-A-051', 'محمد سعد توفيق (لمسة)', 'محمد سعد توفيق (لمسة)', 'محمد سعد توفيق (لمسة)', null, 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-052', 52, 'F-A-052', 'محمد عامر علي', 'محمد عامر علي', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-053', 53, 'F-A-053', 'محمد عبده حسن (الحوراني )', null, 'محمد عبده حسن (الحوراني )', null, 'مستمر', 'فردي', null, 'في البورتال بس'),
  ('TPF-054', 54, 'F-A-054', 'محمد عماد علي محمود', 'محمد عماد علي محمود', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-055', 55, 'F-A-055', 'محمود الطحان', 'محمود الطحان', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-056', 56, 'F-A-056', 'محمود عبد اللطيف', 'محمود عبد اللطيف', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-057', 57, 'F-A-057', 'محمود لطفي مصطفي الشرقاوي', 'محمود لطفي مصطفي الشرقاوي', 'محمود لطفي مصطفي الشرقاوي', null, 'مستمر', 'فردي', null, 'تم التوحيد'),
  ('TPF-058', 58, 'L-A-058', 'مصطفي اسوان تاسيس جديد', 'مصطفي اسوان تاسيس جديد', 'مصطفي اسوان تاسيس جديد', 'محمد فتحي', 'مستمر', 'شركة ذات مسؤولية محدودة', null, 'تم التوحيد'),
  ('TPF-059', 59, 'S-A-059', 'منرال بروسبيكتينج', 'منرال بروسبيكتينج', 'منرال بروسبيكتينج', 'محمد فتحي', 'مستمر', 'شركة مساهمة', null, 'تم التوحيد'),
  ('TPF-060', 60, 'F-A-060', 'نهي عبد التواب احمد', 'نهي عبد التواب احمد', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-061', 61, 'F-A-061', 'نيو دينتال هاني عرفة', 'نيو دينتال هاني عرفة', 'نيو دينتال هاني عرفة', 'إسراء إسلام', 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-062', 62, 'F-A-062', 'هشام احمد عيسي', 'هشام احمد عيسي', 'هشام احمد عيسي', 'محمد فتحي', 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-063', 63, 'F-A-063', 'ورثة الطوبجي-محمد عبده', 'ورثة الطوبجي-محمد عبده', null, 'محمد ياسر', 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-064', 64, 'F-A-064', 'ورثة محمد عمرو شحاته', 'ورثة محمد عمرو شحاته', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-065', 65, 'F-A-065', 'وليد الشبراوي', 'وليد الشبراوي', 'وليد الشبراوي', null, 'مستمر', 'فردي', null, 'مطابق'),
  ('TPF-066', 66, 'F-A-066', 'ياسين عامر علي محمود', 'ياسين عامر علي محمود', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-067', 67, 'F-A-067', 'يحيي احمد منصور', 'يحيي احمد منصور', null, null, 'مستمر', 'فردي', null, 'في التاسك بس'),
  ('TPF-068', 68, 'P-A-068', 'يوسف جلال معوض الزهراء', 'يوسف جلال معوض الزهراء', null, null, 'مستمر', 'شركة أشخاص', 'موقوف (غير نشط) في برنامج المهام', 'في التاسك بس');
end if;
end $seed$;

-- ربط كل ملف بالممول بتاعه في دليل الحسابات بالاسم (المعتمد، وإلا اسم التاسك، وإلا اسم البورتال)
update public.taxpayer_files f
   set client_id = (select c.id from public.billing_clients c
                     where btrim(c.name) in (btrim(f.approved_name), btrim(coalesce(f.task_name, '')), btrim(coalesce(f.portal_name, '')))
                     order by (btrim(c.name) = btrim(f.approved_name)) desc limit 1)
 where f.client_id is null;

-- للتأكد: لازم يطلع 68 ممول، والمربوطين بدليل الحسابات المفروض كلهم
select count(*) as "عدد الممولين في الملف", count(client_id) as "المربوطين بدليل الحسابات" from public.taxpayer_files;
