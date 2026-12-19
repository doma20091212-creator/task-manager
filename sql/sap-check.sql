-- ═══════════════════ متابعة منظومة الساب (صفحة «مستنداتي») ═══════════════════
-- كل سبت وثلاثاء بتنزل مهمة واحدة فيها كل الممولين اللي حالة ملفهم «مستمر». كل محاسب بيشوف ويعلّم على ممولينه بس
-- (المحاسب المسؤول في ملف الممول جوه دليل الحسابات)، والمدير العام واللي في جدول sap_all_viewers بيشوفوا كل الممولين.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد taxpayer-files.sql. آمن لو اتشغّل أكتر من مرة، ومش بيعدّل أي جدول موجود.

-- ───── اللي بيشوفوا كل الممولين في المتابعة (غير المدير العام) — بالاسم زي ما هو في حسابه ─────
create table if not exists public.sap_all_viewers (user_name text primary key);
insert into public.sap_all_viewers(user_name) values ('سلمي ايهاب') on conflict do nothing;

-- ───── أيام المتابعة: صف لكل سبت وثلاثاء (البرنامج بيضيفه لوحده أول ما حد يفتح في اليوم ده) ─────
create table if not exists public.sap_checks (
  check_date date primary key,
  created_by text,
  created_at timestamptz not null default now()
);

-- ───── نتيجة المتابعة لكل ممول في كل يوم ─────
-- result: none = لا يوجد مستندات جديدة | docs = يوجد مستندات واردة
-- docs: [{kind: assessment (نموذج ربط) | other, tax, years_from, years_to, form_date, deadline, note, exam_task_id}]
create table if not exists public.sap_check_items (
  check_date date not null references public.sap_checks(check_date) on delete cascade,
  file_id text not null references public.taxpayer_files(id) on delete cascade,
  result text not null check (result in ('none', 'docs')),
  docs jsonb not null default '[]'::jsonb,
  done_by text,
  done_at timestamptz not null default now(),
  primary key (check_date, file_id)
);
create index if not exists sap_check_items_file on public.sap_check_items(file_id);

-- ───── مين يشوف إيه ─────
create or replace function public.sap_all() returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_is_gm() or exists (select 1 from app_users u join sap_all_viewers v on btrim(v.user_name) = btrim(u.name)
                                        where u.id = public.app_uid()) $$;
create or replace function public.sap_file_ok(p_file text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.sap_all() or public.tpf_file_mine(p_file) $$;

-- قايمة الممولين المستمرين اللي المستخدم يتابعهم، مع يوزر وباسورد منظومة الساب
create or replace function public.sap_files() returns table (id text, code text, name text, task_name text, accountant text, sap_user text, sap_pass text)
language sql stable security definer set search_path = public as $$
  select f.id, f.code, f.approved_name, f.task_name, f.accountant, s.sap_user, s.sap_pass
    from taxpayer_files f left join taxpayer_secrets s on s.file_id = f.id
   where btrim(coalesce(f.file_status, '')) = 'مستمر' and (public.sap_all() or public.tpf_mine(f.accountant))
   order by f.serial, f.id $$;
grant execute on function public.sap_files() to anon, authenticated;
grant execute on function public.sap_all() to anon, authenticated;

alter table public.sap_all_viewers enable row level security;
alter table public.sap_checks enable row level security;
alter table public.sap_check_items enable row level security;

drop policy if exists sapv_read on public.sap_all_viewers;
drop policy if exists sapv_write on public.sap_all_viewers;
create policy sapv_read on public.sap_all_viewers for select using (public.app_uid() is not null);
create policy sapv_write on public.sap_all_viewers for all using (public.app_is_gm()) with check (public.app_is_gm());

drop policy if exists sapc_read on public.sap_checks;
drop policy if exists sapc_ins on public.sap_checks;
drop policy if exists sapc_del on public.sap_checks;
create policy sapc_read on public.sap_checks for select using (public.app_uid() is not null);
create policy sapc_ins on public.sap_checks for insert with check (public.app_uid() is not null and extract(dow from check_date) in (2, 6));
create policy sapc_del on public.sap_checks for delete using (public.app_is_gm());

drop policy if exists sapi_read on public.sap_check_items;
drop policy if exists sapi_ins on public.sap_check_items;
drop policy if exists sapi_upd on public.sap_check_items;
drop policy if exists sapi_del on public.sap_check_items;
create policy sapi_read on public.sap_check_items for select using (public.sap_file_ok(file_id));
create policy sapi_ins on public.sap_check_items for insert with check (public.sap_file_ok(file_id));
create policy sapi_upd on public.sap_check_items for update using (public.sap_file_ok(file_id)) with check (public.sap_file_ok(file_id));
create policy sapi_del on public.sap_check_items for delete using (public.sap_file_ok(file_id));

-- ───── للتقييم اليومي: لكل يوم متابعة ولكل محاسب، عدد ممولينه المستمرين وكام اتعلّم عليهم وآخر ساعة تعليم (بتوقيت القاهرة) ─────
-- كل المحاسبين بيشوفوا الترتيب كامل، فالدالة دي بترجّع أعداد بس من غير أسماء ممولين ولا نتايج.
create or replace function public.sap_rating(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('d', x.d, 'who', x.who, 'n', x.n, 'done', x.done, 'last', x.last)), '[]'::jsonb) from (
    select c.check_date::text d, btrim(f.accountant) who, count(*) n, count(i.file_id) done,
           to_char(max(i.done_at) at time zone 'Africa/Cairo', 'YYYY-MM-DD"T"HH24:MI') last
      from sap_checks c
      cross join taxpayer_files f
      left join sap_check_items i on i.check_date = c.check_date and i.file_id = f.id
     where public.app_uid() is not null and c.check_date between p_from and p_to
       and btrim(coalesce(f.file_status, '')) = 'مستمر' and btrim(coalesce(f.accountant, '')) <> ''
     group by c.check_date, btrim(f.accountant)) x $$;
grant execute on function public.sap_rating(date, date) to anon, authenticated;

notify pgrst, 'reload schema';

-- للتأكد: اللي بيشوفوا كل الممولين
select user_name as "بيشوفوا كل الممولين في متابعة الساب" from public.sap_all_viewers;
