-- تكليفات استكمال البيانات: المدير العام بيحوّل السجلات الناقصة لموظف بديدلاين، والموظف بيكمّل الخانات الفاضية دي بس.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد security.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيعدّل ولا بيمسح أي بيانات موجودة: جدول جديد + 6 دوال.
-- الحماية: التكليف مش بيدّي الموظف أي صلاحية على السجل. الدالة بتكتب في الخانات المطلوبة منه وهي فاضية بس، ومابتغيّرش قيمة مكتوبة.
-- الفواتير والتوريدات والأتعاب والمرتبات والحضور مابيتحوّلوش.

create table if not exists public.data_jobs (
  id bigserial primary key,
  kind text not null check (kind in ('task', 'exam', 'ret', 'client', 'start', 'pos')),
  rec_id text not null,
  title text not null default '',          -- اسم السجل زي ما بيظهر للموظف
  must text[] not null default '{}',       -- الخانات الأساسية الملزمة
  opt text[] not null default '{}',        -- التكميلية
  user_id text not null,
  user_name text not null default '',
  due date not null,
  note text not null default '',
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  reply text not null default '',          -- رد الموظف لو مش عارف يكمّل
  filled jsonb,                            -- اللي الموظف كتبه
  by_name text not null default '',
  at timestamptz not null default now(),
  done_at timestamptz
);
create unique index if not exists data_jobs_open on public.data_jobs(kind, rec_id) where status = 'open';
create index if not exists data_jobs_user on public.data_jobs(user_id, status);
alter table public.data_jobs enable row level security;
revoke all on public.data_jobs from anon, authenticated;      -- القراءة والكتابة بالدوال تحت بس

-- المدير العام: كل المفتوح + اللي خلص آخر 30 يوم. الموظف: المفتوح اللي عنده هو بس
create or replace function public.data_jobs_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is null then return null; end if;
  return coalesce((select jsonb_agg(to_jsonb(j) order by j.due, j.id) from data_jobs j
    where case when app_is_gm() then j.status = 'open' or (j.status = 'done' and j.done_at > now() - interval '30 days')
               else j.status = 'open' and j.user_id = app_uid()::text end), '[]'::jsonb);
end $$;

-- p_items: [{k, i, t, m: [أساسي], o: [تكميلي]}]. السجل اللي متحوّل قبل كده بيتنقل للموظف الجديد
create or replace function public.data_jobs_give(p_items jsonb, p_user text, p_due date, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare u text; me text; x jsonb; n int := 0; ok text[]; m text[]; o text[];
begin
  if not app_is_gm() then raise exception 'للمدير العام فقط'; end if;
  select name into u from app_users where id::text = p_user and status = 'approved';
  if u is null then raise exception 'اختار الموظف'; end if;
  if p_due is null or p_due < (now() at time zone 'Africa/Cairo')::date then raise exception 'الديدلاين لازم يكون من النهارده'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'اختار السجلات'; end if;
  select name into me from app_users where id::text = app_uid()::text;
  for x in select * from jsonb_array_elements(p_items) loop
    ok := data_job_fields(x->>'k');
    if ok is null or coalesce(x->>'i', '') = '' then continue; end if;
    select coalesce(array_agg(v), '{}') into m from jsonb_array_elements_text(coalesce(x->'m', '[]')) v where v = any(ok);
    select coalesce(array_agg(v), '{}') into o from jsonb_array_elements_text(coalesce(x->'o', '[]')) v where v = any(ok);
    if m || o = '{}' then continue; end if;
    insert into data_jobs(kind, rec_id, title, must, opt, user_id, user_name, due, note, by_name)
    values (x->>'k', x->>'i', left(coalesce(x->>'t', ''), 300), m, o, p_user, u, p_due, left(coalesce(p_note, ''), 500), coalesce(me, ''))
    on conflict (kind, rec_id) where status = 'open' do update set title = excluded.title, must = excluded.must, opt = excluded.opt, user_id = excluded.user_id,
      user_name = excluded.user_name, due = excluded.due, note = excluded.note, by_name = excluded.by_name, reply = '', at = now();
    n := n + 1;
  end loop;
  return n;
end $$;

-- الخانات اللي ينفع موظف يكمّلها في كل نوع
create or replace function public.data_job_fields(p_kind text) returns text[] language sql immutable as $$
  select case p_kind
    when 'task' then array['client', 'category', 'assignee', 'reviewer', 'due_date', 'completed_date', 'priority']
    when 'exam' then array['tax', 'years', 'status', 'session_date', 'committee_no', 'court', 'committee_address']
    when 'ret' then array['assignee', 'reviewer', 'due_date', 'sent_date', 'amount']
    when 'client' then array['legal_entity', 'accountant', 'phone', 'email', 'central_account']
    when 'start' then array['activity_start']
    when 'pos' then array['amount', 'entry_date'] end $$;

-- إلغاء (p_done = false) أو قفل لأن البيانات كملت من مكان تاني (p_done = true)
create or replace function public.data_jobs_close(p_ids bigint[], p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app_is_gm() then raise exception 'للمدير العام فقط'; end if;
  update data_jobs set status = case when p_done then 'done' else 'cancelled' end, done_at = now() where id = any(p_ids) and status = 'open';
end $$;

create or replace function public.data_job_reply(p_id bigint, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(btrim(coalesce(p_text, ''))) < 3 then raise exception 'اكتب السبب'; end if;
  update data_jobs set reply = left(btrim(p_text), 500) where id = p_id and status = 'open' and user_id = app_uid()::text;
  if not found then raise exception 'التكليف ده مش عندك'; end if;
end $$;

-- الموظف بيكمّل. يا كله يتحفظ يا مفيش حاجة تتغيّر
create or replace function public.data_job_fill(p_id bigint, p_values jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  j public.data_jobs; f text; v text; t text; c text; ty text; ex jsonb; pt jsonb := '{}'; td jsonb; k text; cur jsonb; today date := (now() at time zone 'Africa/Cairo')::date; a text; r text; hit int; wrote boolean := false;
begin
  if app_uid() is null then raise exception 'سجّل دخول الأول'; end if;
  select * into j from data_jobs where id = p_id for update;
  if j.id is null or j.status <> 'open' or (j.user_id <> app_uid()::text and not app_is_gm()) then raise exception 'التكليف ده مش عندك أو خلص'; end if;
  t := case when j.kind in ('task', 'exam', 'ret') then 'tasks' when j.kind = 'pos' then 'tax_position_entries' else 'billing_clients' end;
  execute format('select to_jsonb(x) from public.%I x where id::text = $1 for update', t) into cur using j.rec_id;
  if cur is null then raise exception 'السجل ده اتحذف. بلّغ المدير يلغي التكليف'; end if;

  foreach f in array j.must || j.opt loop
    v := btrim(coalesce(p_values->>f, ''));
    -- الإقرار: المبلغ أجزاء (الضريبة / المسدد / تاريخ السداد)، والسنوات من وإلى
    if j.kind = 'ret' and f in ('sent_date', 'amount') then
      td := coalesce(nullif(cur->'tax_data', 'null'), '{}');
      if f = 'sent_date' then
        if v = '' then if coalesce(td->>'sent_date', '') = '' then raise exception 'كمّل تاريخ الإرسال'; end if; continue; end if;
        if v::date > today then raise exception 'تاريخ الإرسال لسه ما جاش'; end if;
        if coalesce(td->>'sent_date', '') = '' then pt := pt || jsonb_build_object('sent_date', v::date::text); end if;
      else
        hit := 0;
        for k in select jsonb_object_keys(case when jsonb_typeof(p_values->'amount') = 'object' then p_values->'amount' else '{}' end) loop
          v := btrim(coalesce(p_values->'amount'->>k, '')); if v = '' then continue; end if;
          if k !~ '^(tax|div|takaful|[a-z][a-z0-9]{0,15})(_paid|_date)?$' or k in ('sent', 'sent_date', 'notes') then raise exception 'خانة مش معروفة'; end if;
          if coalesce(td->>k, '') <> '' then continue; end if;
          if k like '%\_date' then pt := pt || jsonb_build_object(k, v::date::text);
          else if v::numeric < 0 then raise exception 'المبلغ لازم يكون رقم موجب'; end if; pt := pt || jsonb_build_object(k, v::numeric); if k not like '%\_paid' then hit := hit + 1; end if; end if;
        end loop;
        if hit = 0 and f = any(j.must) and not exists (select 1 from jsonb_each_text(td) e where e.key !~ '(_paid|_date|^notes)$' and e.key <> 'sent_date' and coalesce(e.value, '') <> '') then raise exception 'كمّل مبلغ الإقرار. لو مفيش ضريبة اكتب صفر'; end if;
      end if;
      continue;
    end if;
    if j.kind = 'exam' then
      ex := coalesce(nullif(cur->'exam', 'null'), '{}');
      if f = 'years' then
        if coalesce(ex->>'years_from', '') <> '' or coalesce(ex->>'years_to', '') <> '' then continue; end if;
        a := btrim(coalesce(p_values->>'years_from', '')); r := btrim(coalesce(p_values->>'years_to', ''));
        if a = '' and r = '' then raise exception 'كمّل سنوات الفحص'; end if;
        if a = '' then a := r; end if; if r = '' then r := a; end if;
        if a !~ '^(19|20)[0-9]{2}$' or r !~ '^(19|20)[0-9]{2}$' or a > r then raise exception 'سنوات الفحص مش مظبوطة'; end if;
        pt := pt || jsonb_build_object('years_from', a, 'years_to', r); continue;
      end if;
      if coalesce(ex->>f, '') <> '' then continue; end if;
      if v = '' then if f = any(j.must) then raise exception 'فيه خانة أساسية لسه فاضية'; end if; continue; end if;
      if f = 'session_date' then v := v::date::text; end if;
      pt := pt || jsonb_build_object(f, left(v, 200));
      if f = 'status' then          -- المرحلة الجديدة ممكن تحتاج تاريخ معاها
        foreach k in array array['session_date', 'assess_date'] loop
          if coalesce(p_values->>k, '') <> '' and coalesce(ex->>k, '') = '' then pt := pt || jsonb_build_object(k, (p_values->>k)::date::text); end if;
        end loop;
        if v in ('internal', 'appeal_committee', 'settle', 'dispute', 'reconsider', 'court') and coalesce(pt->>'session_date', ex->>'session_date', '') = '' then raise exception 'اكتب تاريخ الجلسة'; end if;
        if v = 'court' and coalesce(ex->>'court', '') = '' then
          if coalesce(btrim(p_values->>'court'), '') = '' then raise exception 'اختار المحكمة'; end if;
          pt := pt || jsonb_build_object('court', left(btrim(p_values->>'court'), 200)); end if;
        if v = 'assessed_open' and coalesce(pt->>'assess_date', ex->>'assess_date', '') = '' then raise exception 'اكتب تاريخ نموذج الربط'; end if;
      end if;
      continue;
    end if;
    if j.kind = 'client' and f = 'accountant' then
      if exists (select 1 from taxpayer_files where client_id::text = j.rec_id and btrim(coalesce(accountant, '')) <> '') then continue; end if;
      if v = '' then raise exception 'اختار المحاسب المسؤول'; end if;
      if not exists (select 1 from app_users where name = v and status = 'approved') then raise exception 'الموظف ده مش موجود'; end if;
      update taxpayer_files set accountant = v where client_id::text = j.rec_id; if not found then raise exception 'الممول ده لسه مالوش ملف. بلّغ المدير'; end if;
      wrote := true; continue;
    end if;
    c := case when f = 'phone' then 'report_whatsapp' when f = 'email' then 'report_email' else f end;
    if btrim(coalesce(cur->>c, '')) <> '' and not (f = 'amount' and coalesce((cur->>c)::numeric, 0) <= 0) then continue; end if;      -- اتملت من مكان تاني: مابتتغيّرش
    if v = '' then if f = any(j.must) then raise exception 'فيه خانة أساسية لسه فاضية'; end if; continue; end if;
    if f in ('assignee', 'reviewer') and not exists (select 1 from app_users where name = v and status = 'approved') then raise exception 'الموظف ده مش موجود'; end if;
    if f = 'reviewer' then a := coalesce(nullif(cur->>'assignee', ''), p_values->>'assignee'); if v = a then raise exception 'المراجع لازم يكون شخص تاني غير المحاسب'; end if; end if;
    if f = 'assignee' and v = cur->>'reviewer' then raise exception 'المحاسب لازم يكون شخص تاني غير المراجع'; end if;
    if f = 'client' and not exists (select 1 from billing_clients where name = v) then raise exception 'الممول ده مش موجود'; end if;
    if f = 'legal_entity' and v not in ('الفردي', 'الشركات') then raise exception 'اختار الكيان القانوني'; end if;
    if f in ('completed_date', 'activity_start', 'entry_date') and v::date > today then raise exception 'التاريخ لسه ما جاش'; end if;
    if f = 'amount' and v::numeric <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
    select format_type(atttypid, null) into ty from pg_attribute where attrelid = format('public.%I', t)::regclass and attname = c and not attisdropped;
    if ty is null then raise exception 'الخانة دي مش موجودة في قاعدة البيانات'; end if;
    execute format('update public.%I set %I = $1::%s where id::text = $2', t, c, ty) using left(v, 300), j.rec_id;
    wrote := true;
  end loop;

  if pt <> '{}' then
    wrote := true;
    if j.kind = 'ret' then update tasks set tax_data = coalesce(nullif(to_jsonb(tax_data), 'null'), '{}') || pt where id::text = j.rec_id;
    else update tasks set exam = coalesce(nullif(to_jsonb(exam), 'null'), '{}') || pt where id::text = j.rec_id; end if;
  end if;
  if j.must = '{}' and not wrote then raise exception 'كمّل خانة واحدة على الأقل'; end if;
  update data_jobs set status = 'done', done_at = now(), filled = p_values where id = j.id;
exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'فيه تاريخ أو رقم مش مكتوب صح';
end $$;

revoke all on function public.data_jobs_state() from public;
revoke all on function public.data_jobs_give(jsonb, text, date, text) from public;
revoke all on function public.data_jobs_close(bigint[], boolean) from public;
revoke all on function public.data_job_reply(bigint, text) from public;
revoke all on function public.data_job_fill(bigint, jsonb) from public;
grant execute on function public.data_jobs_state(), public.data_jobs_give(jsonb, text, date, text), public.data_jobs_close(bigint[], boolean),
  public.data_job_reply(bigint, text), public.data_job_fill(bigint, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
