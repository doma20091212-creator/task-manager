-- إثبات حضور المأمورية بالموقع (نقطة ٩)
-- لما الموظف يسجّل حضور مأمورية أو يكتب مكان الجهة، الموبايل بيبعت موقعه (لو وافق)، ويتحفظ مع سجل اليوم.
-- لو رفض يدّي الموقع، بيتسجّل إنه رفض. المدير يشوف 📍 في جدول الحضور وكشف المأموريات.
-- آمن لو اتشغّل أكتر من مرة. مابيغيّرش أي بيانات موجودة، والحضور نفسه بيتسجّل زي الأول.

alter table public.hr_attendance_log add column if not exists mission_geo jsonb not null default '[]'::jsonb;

create or replace function public.hr_mission_geo(p_kind text, p_lat double precision default null, p_lng double precision default null,
                                                 p_acc double precision default null, p_err text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me text := app_uid(); v_day text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
begin
  if me is null then return; end if;
  if p_kind not in ('mission', 'entity') then raise exception 'نوع غير معروف'; end if;
  update public.hr_attendance_log
     set mission_geo = coalesce(mission_geo, '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
           'kind', p_kind, 'at', to_char(now() at time zone 'Africa/Cairo', 'HH24:MI'),
           'lat', round(p_lat::numeric, 6), 'lng', round(p_lng::numeric, 6), 'acc', round(p_acc::numeric), 'err', left(p_err, 60))))
   where employee_id::text = me and left(work_date::text, 10) = v_day and is_mission;
end $$;

revoke all on function public.hr_mission_geo(text, double precision, double precision, double precision, text) from public;
grant execute on function public.hr_mission_geo(text, double precision, double precision, double precision, text) to anon, authenticated;
