-- وثيقة بيانات الممول: الخانات اللي ماكانتش متسجلة عند الممول (النشاط والعنوان ورقم التسجيل والسجل والقانون المتبع والمراجع...)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد taxpayer-perms.sql. آمن لو اتشغّل أكتر من مرة، ومش بيكتب فوق أي بيان متسجل.
-- البيانات بتتعدل من «دليل الحسابات» بس، والوثيقة تقرير منها. مفيش هنا أتعاب ولا باسوردات.
do $$ begin
  if to_regprocedure('public.tpm_file_edit(text)') is null then raise exception 'شغّل ملف taxpayer-perms.sql الأول، وبعده الملف ده'; end if;
end $$;

alter table public.taxpayer_files add column if not exists card jsonb not null default '{}'::jsonb;   -- خانات الوثيقة، الأسماء في tpf_card_keys
alter table public.taxpayer_files add column if not exists reviewer text;                             -- المراجع. فاضي ('') = المدير العام مسحه

create or replace function public.tpf_card_keys() returns text[] language sql immutable as $$
  select array['trade_name', 'activity', 'address', 'branches', 'end_date', 'tax_no', 'tax_office', 'file_no', 'tax_card_exp', 'cr_no', 'cr_exp', 'ins_no',
    'law', 'law_date', 'adv', 'adv_date', 'turnover', 'books', 'manager', 'partners', 'phone', 'email', 'einv', 'einv_date', 'vat_freq', 'payroll_freq',
    'act_kind', 'trade', 'imp_no', 'imp_exp', 'exp_no', 'exp_exp'] $$;

-- لو المدير العام كان ضايف خانة بنفس الاسم في «أعمدة إضافية» بتتنقل بدل ما تتكتب تاني
update public.taxpayer_files f set card = x.vals || f.card
  from (select t.id, jsonb_object_agg(m.k, btrim(t.extra->>l.id)) vals
          from public.taxpayer_files t join public.taxpayer_lists l on l.kind = 'column'
          join (values ('الاسم التجاري', 'trade_name'), ('النشاط', 'activity'), ('عنوان النشاط', 'address'), ('العنوان', 'address'), ('الفروع', 'branches'),
                 ('رقم التسجيل الضريبي', 'tax_no'), ('رقم التسجيل', 'tax_no'), ('المأمورية', 'tax_office'), ('المأمورية المختصة', 'tax_office'), ('رقم الملف الضريبي', 'file_no'), ('رقم الملف', 'file_no'),
                 ('رقم السجل التجاري', 'cr_no'), ('السجل التجاري', 'cr_no'), ('رقم منشأة التأمينات', 'ins_no'), ('المدير المسؤول', 'manager'), ('الشركاء', 'partners')) m(label, k)
            on m.label = btrim(l.value)
         where btrim(coalesce(t.extra->>l.id, '')) <> '' group by t.id) x
 where x.id = f.id and x.vals || f.card <> f.card;

-- المراجع: لو كل مهام الممول عليها نفس المراجع بيتسجل لوحده. غير كده بيتساب فاضي
update public.taxpayer_files f set reviewer = r.nm
  from (select b.id::text cid, min(btrim(t.reviewer)) nm
          from public.billing_clients b join public.tasks t on t.client = b.name join public.app_users u on btrim(u.name) = btrim(t.reviewer) and u.status = 'approved'
         group by b.id having count(distinct btrim(t.reviewer)) = 1) r
 where f.client_id = r.cid and f.reviewer is null;

-- الحفظ: اللي معاه «تعديل» على ملف الممول. بيغيّر الخانات المبعوتة بس. المراجع للمدير العام بس
create or replace function public.tpf_card_save(p_client_id text, p_row jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v text; d date; c jsonb; me text; today date := (now() at time zone 'Africa/Cairo')::date; gm boolean := coalesce(public.app_is_gm(), false);
begin
  if public.app_uid() is null or not coalesce(public.tpm_file_edit(p_client_id), false) then raise exception 'مش مسموح لك تعدّل بيانات الممول ده'; end if;
  if jsonb_typeof(p_row) is distinct from 'object' then raise exception 'بيانات مش مفهومة'; end if;
  select card into c from taxpayer_files where client_id = p_client_id for update;
  if not found then raise exception 'الممول ده لسه مالوش ملف. المدير العام ينشئه من دليل الحسابات'; end if;
  for k, v in select key, btrim(value) from jsonb_each_text(p_row) loop
    v := coalesce(v, '');
    if k = 'reviewer' then
      if not gm then raise exception 'المراجع يحدده المدير العام بس'; end if;
      if v <> '' and not exists (select 1 from app_users where btrim(name) = v) then raise exception 'المراجع مش موجود'; end if;
      continue;
    end if;
    if not k = any (public.tpf_card_keys()) then raise exception 'خانة مش معروفة: %', k; end if;
    if length(v) > 500 then raise exception 'الكلام طويل زيادة'; end if;
    if v <> '' and k in ('end_date', 'tax_card_exp', 'cr_exp', 'imp_exp', 'exp_exp', 'law_date', 'adv_date', 'einv_date') then
      if v !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'تاريخ مش صحيح: %', v; end if;
      d := v::date;
      if d < '1950-01-01' or d > (case when k in ('tax_card_exp', 'cr_exp', 'imp_exp', 'exp_exp') then today + 36525 else today end) then raise exception 'تاريخ مش منطقي: %', v; end if;
    end if;
    if (k = 'law' and v not in ('', '91', '6')) or (k in ('adv', 'einv') and v not in ('', 'yes', 'no')) or (k in ('vat_freq', 'payroll_freq') and v not in ('', 'monthly', 'quarterly', 'annual')) then
      raise exception 'اختيار مش معروف: %', v; end if;
    if (k = 'act_kind' and v not in ('', 'trade', 'doctor', 'pro', 'car')) or (k = 'trade' and v not in ('', 'no', 'imp', 'exp', 'both')) then raise exception 'اختيار مش معروف: %', v; end if;
    c := case when v = '' then c - k else c || jsonb_build_object(k, v) end;
  end loop;
  select name into me from app_users where id::text = public.app_uid()::text;
  update taxpayer_files set card = c, reviewer = case when p_row ? 'reviewer' then btrim(coalesce(p_row->>'reviewer', '')) else reviewer end,
    updated_by = me, updated_at = now() where client_id = p_client_id;
end $$;
revoke all on function public.tpf_card_save(text, jsonb) from public;
grant execute on function public.tpf_card_save(text, jsonb) to anon, authenticated;

-- الممولين اللي المستخدم الحالي يشوف ملفهم: البورتال بيسأل عنها قبل ما يرجّع تواريخ انتهاء البطاقة والسجل
create or replace function public.tpf_card_ids() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(b.id::text), '{}') from billing_clients b where public.app_uid() is not null and public.tpm_file_lvl(b.id::text) >= 1 $$;
revoke all on function public.tpf_card_ids() from public;
grant execute on function public.tpf_card_ids() to anon, authenticated;
-- علامة لشاشة «حالة النظام» إن النسخة دي فيها نوع النشاط والبطاقة الاستيرادية والتصديرية
create or replace function public.tpf_card_v2() returns boolean language sql immutable as $$ select true $$;
notify pgrst, 'reload schema';
