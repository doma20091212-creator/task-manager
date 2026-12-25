-- الفحوصات الضريبية المطلوبة ودورة الفحص:
--   1) مرحلة التجهيز وقائمة المستندات لكل ممول وكل ضريبة + آخر سنة اتفحصت (لو الفحص القديم مش متسجل كمهمة)
--   2) مهمة الفحص ما تتقفلش غير بورقة عمل الفحص وتقرير فحص معتمد من المراجع
--   3) مطالبة الفحص ما تتفوترش غير بعد تأكيد المدير العام
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد tax-position.sql و taxpayer-files.sql و review.sql و claims.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيمسح أي بيانات. التغيير الوحيد في الموجود: مطالبات الفحص المفتوحة (اللي لسه ما اتفوترتش) هتستنى تأكيد المدير العام.

create table if not exists public.exam_prep (
  id text primary key,                       -- كود الممول | الضريبة
  client_id text not null,
  client_name text not null,
  tax text not null,                         -- income | vat | payroll | stamp | مفتاح نوع مضاف
  stage text not null default 'none',        -- none لم يبدأ التجهيز | docs تجهيز مستندات | review عند المراجع | ready المستندات جاهزة
  stage_to int,                              -- آخر سنة كانت مطلوبة وقت التعليم: لو دخلت سنة جديدة «جاهزة» بترجع «تجهيز»
  last_exam text not null default '' check (last_exam ~ '^(|none|na|(19|20)[0-9]{2})$'),   -- سنة | none = لم يُفحص | na = لا ينطبق
  note text not null default '',
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.exam_prep add column if not exists docs jsonb not null default '[]'::jsonb;   -- حالة مستندات دليل الإجراءات: [{t المستند, q اتطلب, d استلمناه, g تاريخ الاستلام, w سبب النقص, x مضاف يدوي}]
alter table public.exam_prep add column if not exists method text not null default '';            -- regular | estimated | taysir: بيحدد أنهي قائمة من الدليل
alter table public.exam_prep add column if not exists sent_by text;                              -- المحاسب اللي رفع الملف للمراجع
alter table public.exam_prep add column if not exists ok_by text;                                -- المراجع اللي اعتمد الملف
alter table public.exam_prep add column if not exists ok_at timestamptz;
alter table public.exam_prep drop constraint if exists exam_prep_stage_check;
alter table public.exam_prep add constraint exam_prep_stage_check check (stage in ('none', 'docs', 'review', 'ready'));

-- المدير العام كل الممولين. غيره: الممولين اللي ليه معاهم مهمة أو هو المحاسب المسؤول عنهم
create or replace function public.exam_prep_mine(p_client_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_is_gm()
    or exists (select 1 from billing_clients b where b.id::text = p_client_id and public.tax_pos_mine(b.name))
    or exists (select 1 from taxpayer_files f where f.client_id::text = p_client_id and public.tpf_mine(f.accountant)) $$;

alter table public.exam_prep enable row level security;
drop policy if exists exp_read on public.exam_prep;
drop policy if exists exp_ins on public.exam_prep;
drop policy if exists exp_upd on public.exam_prep;
drop policy if exists exp_del on public.exam_prep;
create policy exp_read on public.exam_prep for select using (public.exam_prep_mine(client_id));
create policy exp_ins on public.exam_prep for insert with check (public.exam_prep_mine(client_id));
create policy exp_upd on public.exam_prep for update using (public.exam_prep_mine(client_id)) with check (public.exam_prep_mine(client_id));
create policy exp_del on public.exam_prep for delete using (public.app_is_gm());

-- «آخر سنة اتفحصت» يكتبها المدير العام، أو المحاسب المسؤول للممولين بتوعه، لأنها بتحدد السنوات المطلوبة.
-- «المستندات جاهزة» باعتماد المدير العام، أو مراجع الممول بشرط ما يكونش هو اللي رفع الملف. ولو القائمة اتعدلت بعد الاعتماد بترجع «تجهيز».
create or replace function public.exam_prep_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text; was text := ''; ok boolean;
begin
  if tg_op = 'UPDATE' then was := old.stage; end if;
  if not exists (select 1 from taxpayer_files f where f.client_id::text = new.client_id and public.tpf_mine(f.accountant))
     and not public.app_is_gm() and new.last_exam is distinct from (case when tg_op = 'UPDATE' then old.last_exam else '' end) then
    raise exception 'المدير العام أو المحاسب المسؤول عن الممول بس اللي يعدّل آخر سنة اتفحصت';
  end if;
  select u.name into me from app_users u where u.id::text = public.app_uid()::text;
  if tg_op = 'UPDATE' and was = 'ready' and new.stage = 'ready' and new.docs is distinct from old.docs then new.stage := 'docs'; end if;
  if new.stage = 'review' then
    if was <> 'review' then new.sent_by := me; else new.sent_by := old.sent_by; end if;
    new.ok_by := null; new.ok_at := null;
  elsif new.stage = 'ready' then
    if was = 'ready' then
      new.sent_by := old.sent_by; new.ok_by := old.ok_by; new.ok_at := old.ok_at;
    else
      if was <> 'review' then raise exception 'ارفع الملف للمراجع الأول'; end if;
      ok := public.app_is_gm() or (me is distinct from old.sent_by
        and exists (select 1 from tasks t where t.client = new.client_name and t.reviewer = me));
      if not ok then raise exception 'اعتماد الملف للمراجع أو المدير العام بس'; end if;
      new.sent_by := old.sent_by; new.ok_by := me; new.ok_at := now();
    end if;
  else
    new.sent_by := null; new.ok_by := null; new.ok_at := null;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists exam_prep_guard on public.exam_prep;
create trigger exam_prep_guard before insert or update on public.exam_prep for each row execute function public.exam_prep_guard();

grant select, insert, update, delete on public.exam_prep to anon, authenticated;
grant execute on function public.exam_prep_mine(text) to anon, authenticated;

-- ═════ قفل الفحص: ورقة عمل كاملة + تقرير فحص + اعتماد المراجع (على الكل، حتى المدير العام) ═════
-- الفحوصات المقفولة قبل كده و«إدراج فحص لغرض استكمال الموقف الضريبي» مش داخلين.
-- فحص قديم المدير العام قفله على طول، ومكتوب خلص فين. الورق بيتكمّل بعد القفل
create or replace function public.exam_old_ok(ex jsonb) returns boolean language sql immutable as $$
  select coalesce(ex->'late'->>'at', '') <> '' and coalesce(ex->'result'->>'ended', '') <> '' $$;
create or replace function public.exam_close_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb := to_jsonb(new); o jsonb; ex jsonb; ox jsonb; log jsonb; rev text; last_ok int := 0; last_other int := 0; x record;
begin
  if coalesce(new.title, '') !~ 'فحص|مكافحة التهرب' or btrim(new.title) = 'إدراج فحص لغرض استكمال الموقف الضريبي' then return new; end if;
  if public.app_uid() is null then return new; end if;                      -- تشغيل من SQL Editor
  ex := coalesce(nullif(n->'exam', 'null'::jsonb), '{}'::jsonb);
  if tg_op = 'INSERT' then
    if new.status = 'مكتمل' and not public.app_is_gm() then raise exception 'مهمة الفحص ما تتقفلش غير بورقة عمل وتقرير فحص معتمد من المراجع'; end if;
    return new;                                                              -- المدير العام: استيراد الفحوصات القديمة وسلة المحذوفات
  end if;
  o := to_jsonb(old); ox := coalesce(nullif(o->'exam', 'null'::jsonb), '{}'::jsonb);
  -- علامة «فحص قديم اتقفل من غير ورق» (exam.late) للمدير العام بس
  if ex->'late' is distinct from ox->'late' and not public.app_is_gm() then raise exception 'قفل الفحص القديم من غير ورقة عمل وتقرير للمدير العام بس'; end if;
  -- بعد الرفع للمراجع مفيش تعديل في ورقة العمل أو التقرير أو النتيجة غير لو المراجع رجّعها
  if (old.status in ('بانتظار المراجعة', 'بانتظار الاعتماد') and new.status in ('بانتظار المراجعة', 'بانتظار الاعتماد', 'مكتمل')
      and (ex->'ws' is distinct from ox->'ws' or ex->'report' is distinct from ox->'report' or ex->'result' is distinct from ox->'result') and ox ? 'report')
     or (old.status = 'مكتمل' and new.status = 'مكتمل' and ox ? 'ws' and not public.app_is_gm()
      and not (ox ? 'late' and coalesce(ox->'report'->>'at', '') = '')      -- الفحص القديم: ورقه بيتكمّل وهو مقفول لحد ما التقرير يخلص
      and (ex->'ws' is distinct from ox->'ws' or ex->'report' is distinct from ox->'report')) then
    raise exception 'ورقة العمل وتقرير الفحص مقفولين بعد الرفع للمراجع. لازم المهمة ترجع للتعديل الأول';
  end if;
  if new.status <> 'مكتمل' or old.status = 'مكتمل' then return new; end if;
  if public.app_is_gm() and ex->'late' is distinct from ox->'late' and public.exam_old_ok(ex) then return new; end if;      -- المدير العام بيقفل فحص قديم
  if coalesce(ex->'ws'->>'done', '') = '' then raise exception 'مهمة الفحص ما تتقفلش غير لما ورقة عمل الفحص تكمل'; end if;
  if coalesce(ex->'report'->>'at', '') = '' then raise exception 'مهمة الفحص ما تتقفلش غير بتقرير فحص من المحاسب'; end if;
  rev := btrim(coalesce(n->>'reviewer', ''));
  if rev = '' then raise exception 'حدد مراجع لمهمة الفحص الأول'; end if;
  if rev = btrim(coalesce(n->>'assignee', '')) then raise exception 'المراجع لازم يكون شخص تاني غير المحاسب'; end if;
  -- لو المدير العام هو نفسه المراجع: اعتماده النهائي هو اعتماد المراجع
  if public.app_is_gm() and exists (select 1 from app_users u where u.id::text = public.app_uid()::text and u.name = rev) then return new; end if;
  log := case when jsonb_typeof(n->'review_log') = 'array' then n->'review_log' else '[]'::jsonb end;
  for x in select e, i from jsonb_array_elements(log) with ordinality as l(e, i) loop
    if x.e->>'action' = 'approve' and x.e->>'by' = rev then last_ok := x.i;
    elsif x.e->>'action' in ('submit', 'return') then last_other := x.i; end if;
  end loop;
  if last_ok = 0 or last_ok < last_other then raise exception 'تقرير الفحص لسه ما اعتمدوش المراجع (%)', rev; end if;
  return new;
end $$;
drop trigger if exists exam_close_guard on public.tasks;
create trigger exam_close_guard before insert or update on public.tasks for each row execute function public.exam_close_guard();

-- ═════ مطالبة الفحص: تأكيد المدير العام قبل الفاتورة، وأي تعديل في البنود بيرجّعها تستنى التأكيد ═════
do $do$ begin
  if to_regclass('public.claims') is null then raise notice 'claims.sql لسه ما اتشغّلش: شغّله وبعدين شغّل الملف ده تاني'; return; end if;
  alter table public.claims add column if not exists needs_confirm boolean not null default false;
  alter table public.claims add column if not exists confirmed_at timestamptz;
  alter table public.claims add column if not exists confirmed_by text;
  create or replace function public.claims_exam_confirm() returns trigger
  language plpgsql security definer set search_path = public as $f$
  declare me text;
  begin
    select u.name into me from app_users u where u.id::text = public.app_uid()::text;
    if tg_op = 'INSERT' then
      new.needs_confirm := exists (select 1 from tasks t where t.id::text = new.task_id and t.title ~ 'فحص|مكافحة التهرب' and btrim(t.title) <> 'إدراج فحص لغرض استكمال الموقف الضريبي');
      new.confirmed_at := null; new.confirmed_by := null;
      return new;
    end if;
    if not new.needs_confirm then return new; end if;
    if new.items is distinct from old.items or new.total is distinct from old.total or new.client_id is distinct from old.client_id or new.client_name is distinct from old.client_name and new.client_id is null then
      new.confirmed_at := null; new.confirmed_by := null;
    elsif new.confirmed_at is not null and old.confirmed_at is null then
      new.confirmed_at := now(); new.confirmed_by := me;
    else
      new.confirmed_at := old.confirmed_at; new.confirmed_by := old.confirmed_by;
    end if;
    if new.status = 'invoiced' and old.status <> 'invoiced' and new.confirmed_at is null then
      raise exception 'المطالبة % بتاعة فحص ومستنية تأكيد المدير العام قبل الفاتورة', new.claim_no;
    end if;
    return new;
  end $f$;
  drop trigger if exists claims_exam_confirm on public.claims;
  update public.claims c set needs_confirm = true where c.status = 'open' and not c.needs_confirm
    and exists (select 1 from public.tasks t where t.id::text = c.task_id and t.title ~ 'فحص|مكافحة التهرب' and btrim(t.title) <> 'إدراج فحص لغرض استكمال الموقف الضريبي');
  create trigger claims_exam_confirm before insert or update on public.claims for each row execute function public.claims_exam_confirm();
end $do$;
notify pgrst, 'reload schema';
