-- متابعة استكمال خانات «وثيقة بيانات الممول»: كل خانة اتملت، امتى ومين ملاها
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد taxpayer-card.sql و exam-data.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيعدّل ولا بيمسح أي بيان من بيانات الممولين. السجل بيبدأ من لحظة أول تشغيل، واللي اتملى قبلها مالوش تاريخ متسجل.
-- بيتسجل اسم الخانة بس، من غير قيمتها. والسجل للمدير العام بس.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'taxpayer_files' and column_name = 'card') then
    raise exception 'شغّل ملف taxpayer-card.sql الأول، وبعده الملف ده'; end if;
  if to_regclass('public.exam_prep') is null then raise exception 'شغّل ملف required-exams.sql الأول، وبعده الملف ده'; end if;
end $$;

create table if not exists public.card_fill_cfg (id int primary key default 1 check (id = 1), start_at timestamptz not null default now());
create table if not exists public.card_fill_state (client_id text primary key, keys text[] not null default '{}');   -- الخانات المليانة دلوقتي
create table if not exists public.card_fill_log (
  id bigint generated always as identity primary key,
  client_id text not null,
  key text not null,                  -- نفس اسم الخانة في الوثيقة. «آخر إقرار» مش هنا: بييجي من مهام الإقرارات
  filled boolean not null,            -- true اتملت | false اتمسحت
  by_name text not null default '',
  at timestamptz not null default now()
);
create index if not exists card_fill_log_client on public.card_fill_log(client_id, at);
alter table public.card_fill_cfg enable row level security;
alter table public.card_fill_state enable row level security;
alter table public.card_fill_log enable row level security;
-- مفيش سياسات ولا صلاحيات مباشرة: القراءة بالدالة تحت بس، والكتابة من التريجرات بس
revoke all on public.card_fill_cfg, public.card_fill_state, public.card_fill_log from anon, authenticated;

-- الخانات المليانة عند الممول. نفس قواعد tcdVals و tcdData في index.html: أي تغيير هناك يتعمل هنا
create or replace function public.card_filled(p_client_id text) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare f jsonb; b jsonb; k jsonb; o text[] := '{}'; x text; p record;
begin
  select to_jsonb(t) into f from taxpayer_files t where t.client_id::text = p_client_id limit 1;
  select to_jsonb(t) into b from billing_clients t where t.id::text = p_client_id;
  f := coalesce(f, '{}'); b := coalesce(b, '{}'); k := coalesce(f->'card', '{}');
  select coalesce(array_agg(e.key), '{}') into o from jsonb_each_text(k) e where btrim(coalesce(e.value, '')) <> '';
  foreach x in array array['code', 'file_status', 'legal_entity', 'accountant', 'reviewer'] loop
    if btrim(coalesce(f->>x, '')) <> '' then o := o || x; end if;
  end loop;
  foreach x in array array['name', 'activity_start', 'vat_reg_date', 'payroll_reg_date'] loop
    if btrim(coalesce(b->>x, '')) <> '' then o := o || x; end if;
  end loop;
  if coalesce(b->>'report_whatsapp', '') <> '' or coalesce(b->>'portal_phone', '') <> '' then o := o || 'phone'::text; end if;
  if coalesce(b->>'report_email', '') <> '' or coalesce(b->>'portal_email', '') <> '' then o := o || 'email'::text; end if;
  if coalesce(b->>'tax_period', '') <> 'fiscal' or (coalesce(b->>'period_start', '') <> '' and coalesce(b->>'period_end', '') <> '') then o := o || 'tax_period'::text; end if;
  -- الرقم «لا يوجد» مالوش تاريخ انتهاء
  if btrim(k->>'tax_no') = 'لا يوجد' then o := o || 'tax_card_exp'::text; end if;
  if btrim(k->>'cr_no') = 'لا يوجد' then o := o || 'cr_exp'::text; end if;
  if btrim(k->>'imp_no') = 'لا يوجد' then o := o || 'imp_exp'::text; end if;
  if btrim(k->>'exp_no') = 'لا يوجد' then o := o || 'exp_exp'::text; end if;
  if k->>'law' = '6' then o := o || array['adv', 'vat_freq', 'payroll_freq']; end if;
  -- الفاتورة الإلكترونية: خانة واحدة في الوثيقة اسمها einv_date
  if k->>'einv' = 'no' then o := o || 'einv_date'::text; end if;
  for p in select tax, last_exam from exam_prep where client_id::text = p_client_id and coalesce(last_exam, '') <> '' loop
    o := o || ('last_' || p.tax);
    if p.last_exam = 'na' then o := o || array[p.tax || '_reg_date', p.tax || '_freq']; end if;      -- غير مسجل فيها: مفيش تاريخ ولا دورية
  end loop;
  return (select coalesce(array_agg(distinct e order by e), '{}') from unnest(o) e where e <> 'einv');
end $$;

-- p_log = false: بيثبّت الوضع الحالي من غير ما يكتب في السجل (أول مرة، وفتح ملف جديد)
create or replace function public.card_fill_sync(p_client_id text, p_log boolean) returns void
language plpgsql security definer set search_path = public as $$
declare was text[]; now_k text[]; me text;
begin
  if p_client_id is null then return; end if;
  now_k := public.card_filled(p_client_id);
  select keys into was from card_fill_state where client_id = p_client_id for update;
  if not found or not p_log then
    insert into card_fill_state(client_id, keys) values (p_client_id, now_k) on conflict (client_id) do update set keys = excluded.keys;
    return;
  end if;
  if was = now_k then return; end if;
  select name into me from app_users where id::text = public.app_uid()::text;
  insert into card_fill_log(client_id, key, filled, by_name)
    select p_client_id, e, true, coalesce(me, '') from unnest(now_k) e where e <> all (was)
    union all select p_client_id, e, false, coalesce(me, '') from unnest(was) e where e <> all (now_k);
  update card_fill_state set keys = now_k where client_id = p_client_id;
end $$;

create or replace function public.card_fill_track() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; c text; c0 text;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  c := case when tg_table_name = 'billing_clients' then coalesce(n, o)->>'id' else coalesce(n, o)->>'client_id' end;
  if tg_table_name = 'billing_clients' and tg_op = 'DELETE' then
    delete from card_fill_state where client_id = c; delete from card_fill_log where client_id = c; return null;
  end if;
  -- ملف جديد أو اتربط بممول تاني: بداية، مش استكمال
  if tg_table_name = 'taxpayer_files' and tg_op = 'UPDATE' then c0 := o->>'client_id'; end if;
  perform public.card_fill_sync(c, not (tg_table_name = 'taxpayer_files' and (tg_op <> 'UPDATE' or c0 is distinct from c)));
  if c0 is distinct from c then perform public.card_fill_sync(c0, false); end if;
  return null;
exception when others then
  raise warning 'card_fill_track: %', sqlerrm; return null;       -- السجل مايوقفش حفظ البيانات أبداً
end $$;
revoke all on function public.card_filled(text) from public;
revoke all on function public.card_fill_sync(text, boolean) from public;
revoke all on function public.card_fill_track() from public;
-- Supabase بيدي الدوال الجديدة صلاحية لوحده: دي داخلية ومحدش يناديها من البرنامج
revoke all on function public.card_filled(text), public.card_fill_sync(text, boolean), public.card_fill_track() from anon, authenticated;

drop trigger if exists z_card_fill on public.taxpayer_files;
drop trigger if exists z_card_fill on public.billing_clients;
drop trigger if exists z_card_fill on public.exam_prep;
create trigger z_card_fill after insert or update or delete on public.taxpayer_files for each row execute function public.card_fill_track();
create trigger z_card_fill after insert or update or delete on public.billing_clients for each row execute function public.card_fill_track();
create trigger z_card_fill after insert or update or delete on public.exam_prep for each row execute function public.card_fill_track();

-- أول تشغيل: الوضع الحالي هو نقطة البداية. تشغيل تاني مش بيغيّرها ولا بيمسح السجل
insert into public.card_fill_cfg(id) values (1) on conflict (id) do nothing;
insert into public.card_fill_state(client_id, keys)
  select b.id::text, public.card_filled(b.id::text) from public.billing_clients b on conflict (client_id) do nothing;

create or replace function public.card_fill_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.app_is_gm(), false) then raise exception 'للمدير العام فقط'; end if;
  return jsonb_build_object('from', (select start_at from card_fill_cfg where id = 1),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('c', client_id, 'k', key, 'on', filled, 'by', by_name, 'at', at) order by id), '[]'::jsonb) from card_fill_log));
end $$;
revoke all on function public.card_fill_list() from public;
grant execute on function public.card_fill_list() to anon, authenticated;
notify pgrst, 'reload schema';
