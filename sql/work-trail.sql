-- ═══════════════════ أثر الشغل: عشان «تقرير الساعات» يطلّع كل الشغل والوقت المهدر ═══════════════════
-- بيسجّل لوحده: الموظف فتح أنهي مهمة واشتغل عليها قد إيه، والحفظ اللي مالوش أثر في مكان تاني (الإقرارات، الدليل، الساب، الموقف، استكمال البيانات).
-- الوقت من السيرفر مش من جهاز الموظف. من غير أي مبالغ. كل موظف يشوف أثره هو بس، والمدير العام واللي معاه «كل المهام» يشوفوا الكل.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.
-- حساب الوقت المهدر بيبدأ من اليوم اللي بعد أول تشغيل، عشان يبقى يوم كامل.

create table if not exists public.work_trail (
  id bigint generated always as identity primary key,
  user_id text not null,
  at timestamptz not null default now(),          -- نهاية الشغل
  secs int not null default 0,                    -- مدته. صفر = لحظة حفظ
  kind text not null check (kind in ('open', 'save')),
  title text not null default '',
  details text not null default '',
  task_id text
);
create index if not exists work_trail_at on public.work_trail(at);
create index if not exists work_trail_user on public.work_trail(user_id, at);
create table if not exists public.work_trail_cfg (id int primary key default 1 check (id = 1), start_on date not null);
insert into public.work_trail_cfg(id, start_on) values (1, (now() at time zone 'Africa/Cairo')::date + 1) on conflict (id) do nothing;

-- مفيش سياسات ولا صلاحيات مباشرة: القراءة والكتابة بالدوال اللي تحت بس، ومفيش تعديل ولا مسح
alter table public.work_trail enable row level security;
alter table public.work_trail_cfg enable row level security;
revoke all on public.work_trail, public.work_trail_cfg from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on public.work_trail, public.work_trail_cfg from anon, authenticated; end if;
end $$;

-- p_ago: من كام ثانية خلص الشغل ده (الموظف وقف لمس الجهاز قبل ما التسجيل يوصل)
create or replace function public.work_add(p_kind text, p_title text, p_details text default '', p_task text default null, p_secs int default 0, p_ago int default 0) returns void
language plpgsql security definer set search_path = public as $$
declare me text := app_uid();
begin
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  if app_is_gm() then return; end if;
  insert into work_trail(user_id, at, secs, kind, title, details, task_id)
  values (me, now() - make_interval(secs => least(greatest(coalesce(p_ago, 0), 0), 900)), case when p_kind = 'open' then least(greatest(coalesce(p_secs, 0), 0), 1200) else 0 end,
          p_kind, left(coalesce(p_title, ''), 200), left(coalesce(p_details, ''), 600), nullif(left(coalesce(p_task, ''), 80), ''));
end $$;
revoke all on function public.work_add(text, text, text, text, int, int) from public;
grant execute on function public.work_add(text, text, text, text, int, int) to anon, authenticated;

create or replace function public.work_list(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid(); al boolean := app_is_gm() or app_can('tasks-all');
begin
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  return jsonb_build_object('from', (select to_char(start_on, 'YYYY-MM-DD') from work_trail_cfg where id = 1),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('u', user_id, 'at', at, 's', secs, 'k', kind, 't', title, 'd', details, 'id', task_id) order by at, id), '[]'::jsonb)
               from work_trail where (al or user_id = me)
                and at >= (p_from::timestamp at time zone 'Africa/Cairo') and at < (least(p_to, p_from + 62) + 1)::timestamp at time zone 'Africa/Cairo'));
end $$;
revoke all on function public.work_list(date, date) from public;
grant execute on function public.work_list(date, date) to anon, authenticated;

notify pgrst, 'reload schema';
