-- الحضور على مرحلتين: حضور مكتب (زي الأول) أو حضور مأمورية بمكان الجهة، وبعدها حضور المكتب لما يوصل
-- شغّله مرة واحدة في Supabase → SQL Editor. التسجيلات القديمة ما بتتغيّرش.
-- check_in بيفضل = أول تسجيل في اليوم (وقت المأمورية لو بدأ بمأمورية)، فالتأخير والتقييم والمرتبات شغالين زي ما هم.

alter table public.hr_attendance_log add column if not exists is_mission boolean not null default false;
alter table public.hr_attendance_log add column if not exists mission_entity text;
alter table public.hr_attendance_log add column if not exists office_in time;

-- p_kind:
--   'office'  : أول اليوم = نفس الحضور القديم (hr_punch in). بعد مأمورية = تسجيل وصول المكتب.
--   'mission' : تسجيل حضور مأمورية دلوقتي (بنفس hr_punch in) وتعليمه مأمورية، ومكان الجهة لو اتبعت.
--   'entity'  : حفظ/تعديل مكان الجهة لمأمورية النهارده (قبل الانصراف).
--   'backfill': بعد hr_backfill، يعلّم يوم p_date مأمورية بمكان الجهة ووقت وصول المكتب (لأيام الأثر الرجعي بتاعة الموظف نفسه بس).
-- الانصراف زي الأول: hr_punch('out').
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

notify pgrst, 'reload schema';
