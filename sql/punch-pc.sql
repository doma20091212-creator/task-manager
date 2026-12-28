-- ═══════════════════ حضور وانصراف المكتب من الكمبيوتر بس ═══════════════════
-- من الموبايل: حضور المأمورية وانصرافها بس. حضور المكتب، ووصول المكتب بعد مأمورية، وانصراف المكتب بيترفضوا.
-- المدير العام مش متأثر، وتعديل الحضور من صفحة الموارد البشرية شغال من أي جهاز، وتسجيل أيام فاتت بأثر رجعي شغال من الموبايل.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد attendance-mission.sql. بيشتغل فوراً، وآمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.
-- الإيقاف والتشغيل: الموارد البشرية ← الحضور ← ⚙ المواعيد (للمدير العام).

alter table public.hr_attendance_log add column if not exists is_mission boolean not null default false;
alter table public.hr_attendance_log add column if not exists mission_entity text;
alter table public.hr_attendance_log add column if not exists office_in time;

insert into public.hr_settings(key, value)
select 'punch_pc', '{"on":true}'::jsonb where not exists (select 1 from public.hr_settings where key = 'punch_pc');

-- on: القاعدة شغالة على المستخدم ده؟
create or replace function public.punch_pc() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', app_uid() is not null and not coalesce(app_is_gm(), false)
    and coalesce((select (value->>'on')::boolean from hr_settings where key = 'punch_pc' limit 1), false)) $$;
revoke all on function public.punch_pc() from public;
grant execute on function public.punch_pc() to anon, authenticated;

create or replace function public.punch_pc_set(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  update hr_settings set value = value || jsonb_build_object('on', coalesce(p_on, false)) where key = 'punch_pc';
end $$;
revoke all on function public.punch_pc_set(boolean) from public;
grant execute on function public.punch_pc_set(boolean) to anon, authenticated;

-- نفس hr_punch2 اللي في attendance-mission.sql، زايد سطر واحد بيعلّم إن التسجيل مأمورية
create or replace function public.hr_punch2(p_kind text, p_entity text default null, p_date date default null, p_office text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me text := app_uid();
  v_now timestamp := now() at time zone 'Africa/Cairo';
  v_day text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
  v_t time := (now() at time zone 'Africa/Cairo')::time(0);
  v_ent text := nullif(btrim(coalesce(p_entity, '')), '');
  r public.hr_attendance_log;
begin
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  if v_ent is not null and length(v_ent) > 200 then raise exception 'مكان الجهة طويل قوي'; end if;

  if p_kind = 'backfill' then
    if p_date is null then raise exception 'التاريخ ناقص'; end if;
    select * into r from public.hr_attendance_log where employee_id::text = me and left(work_date::text, 10) = to_char(p_date, 'YYYY-MM-DD') limit 1 for update;
    if r.id is null or coalesce(r.source, '') <> 'backfill' then raise exception 'سجّل اليوم الأول'; end if;
    if v_ent is null then
      update public.hr_attendance_log set is_mission = false, mission_entity = null, office_in = null where id = r.id;
    else
      if nullif(p_office, '') is not null and (p_office::time <= r.check_in::text::time or (r.check_out is not null and p_office::time >= r.check_out::text::time)) then
        raise exception 'وقت وصول المكتب لازم يكون بين الحضور والانصراف';
      end if;
      update public.hr_attendance_log set is_mission = true, mission_entity = v_ent, office_in = nullif(p_office, '')::time where id = r.id;
    end if;
    select * into r from public.hr_attendance_log where id = r.id;
    return to_jsonb(r);
  end if;

  select * into r from public.hr_attendance_log where employee_id::text = me and left(work_date::text, 10) = v_day limit 1 for update;

  if p_kind = 'mission' then
    if r.id is not null then raise exception 'سجّلت حضورك النهارده قبل كده'; end if;
    perform set_config('app.punch_mission', '1', true);      -- عشان punch-pc.sql يعرف إنها مأمورية مش حضور مكتب
    perform public.hr_punch('in');
    update public.hr_attendance_log set is_mission = true, mission_entity = v_ent
     where employee_id::text = me and left(work_date::text, 10) = v_day;
  elsif p_kind = 'entity' then
    if r.id is null or not r.is_mission then raise exception 'مفيش مأمورية متسجّلة النهارده'; end if;
    if r.check_out is not null then raise exception 'اتسجّل الانصراف خلاص'; end if;
    if v_ent is null then raise exception 'اكتب مكان الجهة'; end if;
    update public.hr_attendance_log set mission_entity = v_ent where id = r.id;
  elsif p_kind = 'office' then
    if r.id is null then
      perform public.hr_punch('in');
    elsif r.is_mission and r.office_in is null and r.check_out is null then
      if r.mission_entity is null then raise exception 'اكتب مكان الجهة الأول'; end if;
      update public.hr_attendance_log set office_in = v_t where id = r.id;
    else
      raise exception 'سجّلت حضور المكتب قبل كده';
    end if;
  else
    raise exception 'نوع تسجيل غير معروف';
  end if;

  select * into r from public.hr_attendance_log where employee_id::text = me and left(work_date::text, 10) = v_day limit 1;
  return to_jsonb(r);
end $$;

revoke all on function public.hr_punch2(text, text, date, text) from public;
grant execute on function public.hr_punch2(text, text, date, text) to anon, authenticated;

-- ───── الرفض من السيرفر ─────
-- بيبص على تسجيل الموظف لنفسه النهارده بس، ونوع الجهاز من بيانات المتصفح اللي بتوصل مع الطلب.
create or replace function public.punch_pc_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ua text := coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'user-agent', '');
  v_day text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
begin
  if ua !~* 'android|iphone|ipad|ipod|mobile' or new.employee_id::text is distinct from app_uid()
     or left(new.work_date::text, 10) <> v_day or not (punch_pc()->>'on')::boolean then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.check_in is not null and not coalesce(new.is_mission, false) and coalesce(current_setting('app.punch_mission', true), '') <> '1'
       and not exists (select 1 from hr_attendance_log l where l.employee_id::text = new.employee_id::text and left(l.work_date::text, 10) = v_day) then
      raise exception 'حضور المكتب من كمبيوتر المكتب بس. من الموبايل سجّل حضور المأمورية';
    end if;
    return new;
  end if;
  if new.office_in is not null and old.office_in is null then
    raise exception 'سجّل وصولك للمكتب من كمبيوتر المكتب';
  end if;
  if new.check_out is not null and old.check_out is null and not (coalesce(new.is_mission, false) and new.office_in is null) then
    raise exception 'انصراف المكتب من كمبيوتر المكتب بس';
  end if;
  return new;
end $$;
drop trigger if exists a_0_pc_row on public.hr_attendance_log;
create trigger a_0_pc_row before insert or update on public.hr_attendance_log for each row execute function public.punch_pc_guard();

notify pgrst, 'reload schema';
