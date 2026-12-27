-- مسؤول الإدارة المالية ومراجعها لممولين معينين
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد claims.sql و required-exams.sql و collection.sql. آمن لو اتشغّل أكتر من مرة.
--
-- المدير العام بيحدد لكل ممول مسؤول مالي، ومراجع مالي لو حب. الاتنين بيشوفوا حسابات الممول ده بس، والممول اللي مالوش مسؤول حساباته للمدير العام لوحده.
-- صلاحيات الجداول نفسها (الفواتير والتوريدات والمطالبات والمتابعة) بتفضل للمدير العام بس: الموظف بيقرا ويكتب بالدوال اللي هنا، وكل دالة بتراجع دوره على الممول.
-- الدورة: المسؤول يعمل المطالبة ← المراجع ← تأكيد المدير العام ← المسؤول يعمل مسودة الفاتورة ← تأكيد المدير العام للمسودة من صفحة الفواتير.
do $$ begin
  if to_regprocedure('public.invoice_claims(text[],text)') is null then raise exception 'شغّل ملف claims.sql الأول'; end if;
  if to_regprocedure('public.claims_exam_confirm()') is null then raise exception 'شغّل ملف required-exams.sql الأول'; end if;
  if to_regclass('public.collection_notes') is null then raise exception 'شغّل ملف collection.sql الأول'; end if;
end $$;

create table if not exists public.fin_resp (
  client_id text primary key references public.billing_clients(id) on delete cascade,
  owner_id text not null,                 -- المسؤول المالي
  reviewer_id text,                       -- المراجع المالي (اختياري)
  updated_by text,
  updated_at timestamptz not null default now(),
  check (reviewer_id is null or reviewer_id <> owner_id)
);
alter table public.fin_resp enable row level security;
drop policy if exists gm_only on public.fin_resp;
create policy gm_only on public.fin_resp for select using (public.app_is_gm());      -- الكتابة من fin_resp_save بس
revoke all on public.fin_resp from anon, authenticated;
grant select on public.fin_resp to anon, authenticated;

-- فاضي = مطالبة المدير العام بالطريقة القديمة · rev = عند المراجع · gm = مستنية المدير العام · back = راجعة للمسؤول بملاحظة
alter table public.claims add column if not exists fin_step text check (fin_step in ('rev', 'gm', 'back'));
alter table public.claims add column if not exists fin_note jsonb;                   -- آخر ملاحظة رجوع: {"by","text","at"}
alter table public.claims add column if not exists fin_rev_by text;
alter table public.claims add column if not exists fin_rev_at timestamptz;

-- دور موظف على ممول: own أو rev أو فاضي. الموظف اللي حسابه مش معتمد مالوش دور
create or replace function public.fin_role(p_user text, p_client text) returns text
language sql stable security definer set search_path = public as $$
  select case when r.owner_id = p_user then 'own' when r.reviewer_id = p_user then 'rev' end
    from fin_resp r join app_users u on u.id::text = p_user and u.status = 'approved' where r.client_id = p_client $$;
create or replace function public.fin_me() returns text
language sql stable security definer set search_path = public as $$ select name from app_users where id::text = public.app_uid()::text $$;

-- ───── شاشة التوزيع (المدير العام) ─────
create or replace function public.fin_resp_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', client_id, 'own', owner_id, 'rev', coalesce(reviewer_id, ''))) from fin_resp), '[]'::jsonb);
end $$;

-- p = [{"id": كود الممول, "own": كود الموظف أو '', "rev": كود الموظف أو ''}]. من غير مسؤول = الممول يرجع للمدير العام بس
create or replace function public.fin_resp_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; o text; r text; u text; me text := public.fin_me();
begin
  if not coalesce(public.app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  if jsonb_typeof(p) is distinct from 'array' then raise exception 'بيانات مش مفهومة'; end if;
  for x in select * from jsonb_array_elements(p) loop
    o := btrim(coalesce(x->>'own', '')); r := btrim(coalesce(x->>'rev', ''));
    if not exists (select 1 from billing_clients where id::text = x->>'id') then raise exception 'ممول مش موجود'; end if;
    if o = '' and r <> '' then raise exception 'اختار مسؤول الإدارة المالية الأول، وبعده المراجع'; end if;
    if o <> '' and o = r then raise exception 'المراجع المالي لازم يكون شخص تاني غير المسؤول'; end if;
    foreach u in array array[o, r] loop
      if u <> '' and not exists (select 1 from app_users where id::text = u and status = 'approved') then raise exception 'الموظف مش موجود'; end if;
    end loop;
    if o = '' then delete from fin_resp where client_id = x->>'id';
    else insert into fin_resp(client_id, owner_id, reviewer_id, updated_by) values (x->>'id', o, nullif(r, ''), me)
      on conflict (client_id) do update set owner_id = excluded.owner_id, reviewer_id = excluded.reviewer_id, updated_by = excluded.updated_by, updated_at = now(); end if;
    if r = '' then update claims set fin_step = 'gm' where client_id = x->>'id' and status = 'open' and fin_step = 'rev'; end if;      -- مفيش مراجع: اللي كان عنده بيروح للمدير العام
  end loop;
  return public.fin_resp_list();
end $$;

-- ───── قراءة الحسابات ─────
-- الرسوم والمصروفات المحمّلة على الممول من مراحل المهمة، من غير باقي تفاصيل المراحل ومن غير المصروف الفعلي
create or replace function public.fin_stages(p_stages jsonb, p_notes text) returns jsonb
language plpgsql immutable set search_path = public as $$
declare s jsonb := p_stages; m text;
begin
  begin
    if jsonb_typeof(s) = 'string' then s := (s #>> '{}')::jsonb; end if;
    if jsonb_typeof(s) is distinct from 'array' or jsonb_array_length(s) = 0 then
      m := substring(coalesce(p_notes, '') from '<!--STAGES_JSON:(.*?)-->'); s := case when m is null then null else m::jsonb end;
    end if;
  exception when others then s := null; end;
  if jsonb_typeof(s) is distinct from 'array' then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(case when coalesce(e->>'bill', 'false') = 'true'
      then jsonb_build_object('date', e->'date', 'fee_type', e->'fee_type', 'fee_amount', e->'fee_amount', 'bill', true, 'bill_amount', e->'bill_amount', 'expense_type', e->'expense_type', 'expense_amount', e->'bill_amount')
      else jsonb_build_object('date', e->'date', 'fee_type', e->'fee_type', 'fee_amount', e->'fee_amount') end order by o)
    from jsonb_array_elements(s) with ordinality x(e, o)
    where jsonb_typeof(e) = 'object' and (coalesce(e->>'fee_amount', '') not in ('', '0') or coalesce(e->>'bill', 'false') = 'true')), '[]'::jsonb);
end $$;

-- كل حسابات ممولين الموظف. p_user للمدير العام بس (لما يشوف البرنامج بصفة الموظف)
create or replace function public.fin_data(p_user text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid text := public.app_uid()::text; ids text[]; nms text[];
begin
  if uid is null then raise exception 'سجّل دخولك الأول'; end if;
  if p_user is not null and p_user <> uid then
    if not coalesce(public.app_is_gm(), false) then raise exception 'غير مصرّح لك'; end if;
    uid := p_user;
  end if;
  select array_agg(r.client_id), array_agg(b.name) into ids, nms from fin_resp r join billing_clients b on b.id::text = r.client_id where public.fin_role(uid, r.client_id) is not null;
  if ids is null then return jsonb_build_object('rows', '[]'::jsonb); end if;
  return jsonb_build_object(
    'rows', (select jsonb_agg(jsonb_build_object('id', r.client_id, 'role', public.fin_role(uid, r.client_id),
        'own', coalesce((select name from app_users where id::text = r.owner_id), ''), 'rev', coalesce((select name from app_users where id::text = r.reviewer_id), ''),
        'plan', coalesce((select jsonb_agg(s.service_code) from billing_services s where s.client_id::text = r.client_id and s.frequency <> 'none' and s.amount > 0), '[]'::jsonb))) from fin_resp r where r.client_id = any(ids)),
    'clients', (select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'central_account', b.central_account, 'legal_entity', b.legal_entity, 'active', b.active,
        'report_whatsapp', to_jsonb(b)->>'report_whatsapp', 'report_email', to_jsonb(b)->>'report_email') order by b.name) from billing_clients b where b.id::text = any(ids)),
    'invoices', coalesce((select jsonb_agg(to_jsonb(i) - 'created_by' order by i.issue_date, i.id) from invoices i where i.client_name = any(nms) and i.status <> 'draft'), '[]'::jsonb),
    'receipts', coalesce((select jsonb_agg(to_jsonb(c) order by c.receipt_date desc, c.id) from cash_receipts c where c.client_name = any(nms)), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object('inv_no', i.invoice_no, 'inv_status', i.status, 'inv_date', i.issue_date) order by c.created_at desc, c.id)
        from claims c left join invoices i on i.id = c.invoice_id where c.client_id = any(ids) and c.status <> 'cancelled'), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(to_jsonb(n) order by n.note_date desc, n.created_at desc, n.id) from collection_notes n where n.client_id = any(ids)), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(x.j order by x.d desc nulls last) from (
        select to_jsonb(t)->>'completed_date' d, jsonb_build_object('id', t.id, 'title', t.title, 'client', t.client, 'category', t.category, 'status', t.status, 'assignee', t.assignee,
          'procedure_no', to_jsonb(t)->'procedure_no', 'tax_label', to_jsonb(t)->'tax_label', 'legal_entity', to_jsonb(t)->'legal_entity', 'completed_date', to_jsonb(t)->'completed_date',
          'stages', f.s, 'exam', case when jsonb_typeof(to_jsonb(t)->'exam') = 'object' then (select jsonb_object_agg(k, v) from jsonb_each(to_jsonb(t)->'exam') e(k, v) where k in ('tax', 'cls', 'method', 'years_from', 'years_to')) end) j
          from tasks t cross join lateral (select public.fin_stages(to_jsonb(t)->'stages', to_jsonb(t)->>'notes') s) f
         where t.client = any(nms) and (t.status = 'مكتمل' or jsonb_array_length(f.s) > 0)) x), '[]'::jsonb));
end $$;

-- ───── المطالبة ─────
-- p_id فاضي = مطالبة جديدة لمهمة اتعتمدت، وإلا تعديل مطالبة لسه ما اتأكدتش. الممول بيتاخد من المهمة نفسها، وبعد كل حفظ المراجعة بتبدأ من الأول
create or replace function public.fin_claim_save(p_id text, p_task text, p_date date, p_items jsonb, p_notes text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid text := public.app_uid()::text; c claims%rowtype; t record; cid text; nm text; it jsonb; tot numeric := 0; clean jsonb := '[]'; st text;
begin
  if uid is null then raise exception 'سجّل دخولك الأول'; end if;
  if coalesce(p_id, '') <> '' then
    select * into c from claims where id = p_id for update;
    if not found or public.fin_role(uid, c.client_id) is distinct from 'own' then raise exception 'المطالبة دي مش على ممول مسؤول عنه ماليًا'; end if;
    if c.fin_step is null then raise exception 'المطالبة دي عملها المدير العام، والتعديل من عنده'; end if;
    if c.status <> 'open' or c.confirmed_at is not null then raise exception 'المطالبة اتأكدت، ومش ممكن تتعدّل'; end if;
    cid := c.client_id;
  else
    select x.id::text id, x.client, x.title, x.status, x.category, coalesce(nullif(to_jsonb(x)->>'procedure_no', ''), x.id::text) no, coalesce(nullif(to_jsonb(x)->>'tax_label', ''), x.title) label into t from tasks x where x.id::text = p_task;
    if not found then raise exception 'المهمة مش موجودة'; end if;
    select b.id::text, b.name into cid, nm from billing_clients b where btrim(b.name) = btrim(coalesce(t.client, '')) and public.fin_role(uid, b.id::text) = 'own';
    if cid is null then raise exception 'المهمة دي مش على ممول مسؤول عنه ماليًا'; end if;
    if t.status is distinct from 'مكتمل' then raise exception 'المطالبة بتتعمل بعد ما المهمة تخلص وتتعتمد'; end if;
    if btrim(t.title) = 'إدراج فحص لغرض استكمال الموقف الضريبي' then raise exception 'المهمة دي مالهاش مطالبة'; end if;
    if exists (select 1 from claims where task_id = t.id and status <> 'cancelled') then raise exception 'المهمة دي عليها مطالبة بالفعل'; end if;
  end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Cairo')::date then raise exception 'تاريخ المطالبة لازم يكون النهارده أو قبله'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'لازم بند واحد على الأقل بقيمة'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if btrim(coalesce(it->>'description', '')) = '' or coalesce(it->>'amount', '') !~ '^\d{1,9}(\.\d+)?$' or round((it->>'amount')::numeric, 2) <= 0 then raise exception 'كل بند لازم له بيان ومبلغ'; end if;
    clean := clean || jsonb_build_object('code', case when it->>'code' = 'fee' then 'fee' else 'custom' end, 'description', left(btrim(it->>'description'), 500), 'amount', round((it->>'amount')::numeric, 2));
    tot := tot + round((it->>'amount')::numeric, 2);
  end loop;
  select case when reviewer_id is null or public.fin_role(reviewer_id, cid) is null then 'gm' else 'rev' end into st from fin_resp where client_id = cid;
  if c.id is not null then
    update claims set claim_date = p_date, items = clean, total = tot, notes = left(btrim(coalesce(p_notes, '')), 2000), fin_step = st, fin_note = null, fin_rev_by = null, fin_rev_at = null where id = c.id returning * into c;
  else
    insert into claims(id, task_id, procedure_no, task_title, category, client_id, client_name, claim_date, items, total, notes, created_by, fin_step)
    values ('CLM-' || replace(gen_random_uuid()::text, '-', ''), t.id, t.no, t.label, coalesce(t.category, ''), cid, nm, p_date, clean, tot, left(btrim(coalesce(p_notes, '')), 2000), public.fin_me(), st) returning * into c;
  end if;
  return jsonb_build_object('id', c.id, 'claim_no', c.claim_no, 'client_name', c.client_name, 'total', c.total, 'fin_step', c.fin_step);
end $$;

-- ok = المراجع وافق · back = رجوع بملاحظة (المراجع أو المدير العام) · cancel = المسؤول لغاها قبل التأكيد · invoice = مسودة فاتورة بعد التأكيد
create or replace function public.fin_claim_act(p_id text, p_act text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid text := public.app_uid()::text; gm boolean := coalesce(public.app_is_gm(), false); c claims%rowtype; rl text; inv text; me text := public.fin_me(); nt text := left(btrim(coalesce(p_note, '')), 1000);
begin
  if uid is null then raise exception 'سجّل دخولك الأول'; end if;
  select * into c from claims where id = p_id for update;
  rl := public.fin_role(uid, c.client_id);
  if c.id is null or (rl is null and not gm) then raise exception 'المطالبة دي مش على ممول مسؤول عنه ماليًا'; end if;
  if c.status <> 'open' then raise exception 'المطالبة اتفوترت أو اتلغت، حدّث الصفحة'; end if;
  if p_act = 'invoice' then
    if rl is distinct from 'own' then raise exception 'مسودة الفاتورة بيعملها المسؤول المالي'; end if;
    if c.needs_confirm and c.confirmed_at is null then raise exception 'المطالبة % مستنية تأكيد المدير العام قبل الفاتورة', c.claim_no; end if;
    inv := 'INV-' || replace(gen_random_uuid()::text, '-', '');
    insert into invoices(id, invoice_no, client_id, client_name, issue_date, period_key, period_label, items, total, status, auto, notes, created_by)
    select inv, 'مسودة-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), c.client_id, c.client_name, current_date, to_char(current_date, 'YYYY-MM'), 'مطالبات: ' || c.claim_no,
           jsonb_agg(jsonb_build_object('code', 'claim:' || c.id, 'description', c.claim_no || ' — ' || (e->>'description'), 'amount', (e->>'amount')::numeric) order by o), sum((e->>'amount')::numeric), 'draft', false, 'من المطالبات المالية', me
      from jsonb_array_elements(c.items) with ordinality x(e, o);
    update claims set status = 'invoiced', invoice_id = inv where id = c.id;
  else
    if c.fin_step is null then raise exception 'المطالبة دي عملها المدير العام'; end if;
    if p_act = 'ok' then
      if rl is distinct from 'rev' or c.fin_step <> 'rev' then raise exception 'المطالبة مش مستنية مراجعتك'; end if;
      update claims set fin_step = 'gm', fin_rev_by = me, fin_rev_at = now() where id = c.id;
    elsif p_act = 'back' then
      if c.fin_step = 'back' or not (gm or (rl = 'rev' and c.fin_step = 'rev')) then raise exception 'المطالبة مش عندك دلوقتي'; end if;
      if nt = '' then raise exception 'اكتب الملاحظة'; end if;
      update claims set fin_step = 'back', fin_note = jsonb_build_object('by', me, 'text', nt, 'at', now()) where id = c.id;
    elsif p_act = 'cancel' then
      if rl is distinct from 'own' or c.confirmed_at is not null then raise exception 'المطالبة بعد التأكيد بيلغيها المدير العام بس'; end if;
      update claims set status = 'cancelled' where id = c.id;
    else raise exception 'إجراء مش معروف'; end if;
  end if;
  return jsonb_build_object('id', c.id, 'claim_no', c.claim_no, 'client_name', c.client_name, 'total', c.total);
end $$;

-- بيشتغل بعد claims_exam_confirm (الترتيب بالحروف): مطالبة المسؤول المالي لازم تتأكد دايمًا، مش مطالبات الفحص بس
create or replace function public.claims_fin_flow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.fin_step is not null then new.needs_confirm := true; new.confirmed_at := null; new.confirmed_by := null; end if;
    return new;
  end if;
  if new.fin_step is null then return new; end if;
  if old.status = 'invoiced' and new.status = 'open' then             -- المدير العام رفض المسودة أو لغى الفاتورة: ترجع للمسؤول وتتأكد من الأول
    new.fin_step := 'back'; new.fin_note := jsonb_build_object('by', coalesce(public.fin_me(), 'المدير العام'), 'text', 'الفاتورة اترفضت أو اتلغت. راجع المطالبة وابعتها تاني.', 'at', now());
  elsif new.items is distinct from old.items and new.fin_step = old.fin_step and coalesce(public.app_is_gm(), false) then
    new.fin_step := 'gm'; new.fin_note := null;                       -- المدير العام عدّل المبلغ بنفسه: بقت عنده
  end if;
  if new.fin_step = 'back' and (old.fin_step is distinct from 'back' or old.status = 'invoiced') then new.confirmed_at := null; new.confirmed_by := null;
  elsif new.confirmed_at is not null and old.confirmed_at is null then new.fin_step := 'gm'; new.fin_note := null; end if;
  return new;
end $$;
drop trigger if exists claims_fin_flow on public.claims;
create trigger claims_fin_flow before insert or update on public.claims for each row execute function public.claims_fin_flow();

-- ───── متابعة التحصيل ─────
create or replace function public.fin_note_save(p_client text, p_date date, p_note text, p_promise date, p_amount numeric) returns void
language plpgsql security definer set search_path = public as $$
declare uid text := public.app_uid()::text;
begin
  if uid is null or public.fin_role(uid, p_client) is distinct from 'own' then raise exception 'المتابعة بيسجلها المسؤول المالي للممول'; end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Cairo')::date then raise exception 'اختار يوم الكلام، النهارده أو قبله'; end if;
  if p_promise is null and btrim(coalesce(p_note, '')) = '' then raise exception 'اكتب اتقال إيه، أو ميعاد السداد'; end if;
  if p_promise < p_date then raise exception 'ميعاد السداد لازم يكون بعد يوم الكلام'; end if;
  insert into collection_notes(id, client_id, client_name, note_date, note, promise_date, promise_amount, created_by)
  select 'COL-' || replace(gen_random_uuid()::text, '-', ''), b.id::text, b.name, p_date, left(btrim(coalesce(p_note, '')), 2000), p_promise, case when p_promise is not null and p_amount > 0 then p_amount end, public.fin_me()
    from billing_clients b where b.id::text = p_client;
end $$;
-- الموظف بيحذف اللي هو كتبه بس
create or replace function public.fin_note_del(p_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from collection_notes n where n.id = p_id and n.created_by = public.fin_me() and public.fin_role(public.app_uid()::text, n.client_id) = 'own';
  if not found then raise exception 'تقدر تحذف المتابعة اللي انت كتبتها بس'; end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['fin_role(text,text)', 'fin_me()', 'fin_stages(jsonb,text)', 'claims_fin_flow()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['fin_resp_list()', 'fin_resp_save(jsonb)', 'fin_data(text)', 'fin_claim_save(text,text,date,jsonb,text)', 'fin_claim_act(text,text,text)', 'fin_note_save(text,date,text,date,numeric)', 'fin_note_del(text)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    execute 'grant execute on function public.' || f || ' to anon, authenticated'; end loop;
end $$;
notify pgrst, 'reload schema';
select 'تمام: مسؤول الإدارة المالية جاهز' as "النتيجة";
