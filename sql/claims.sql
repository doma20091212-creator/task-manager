-- المطالبات المالية: مهمة ← مطالبة ← مسودة فاتورة ← فاتورة (المدير العام فقط)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد billing.sql و security.sql. آمن لو اتشغّل أكتر من مرة.
-- مش بيعدّل أي جدول موجود: جدول جديد + دالة الفوترة + تريجر بيرجّع المطالبة مفتوحة لو فاتورتها اتلغت.

create sequence if not exists public.claim_seq;
create table if not exists public.claims (
  id text primary key,
  claim_no text not null unique
    default ('CLM-' || to_char(current_date,'YYYY') || '-' || lpad(nextval('public.claim_seq')::text,5,'0')),
  task_id text not null,
  procedure_no text default '',
  task_title text default '',
  category text default '',
  client_id text,
  client_name text not null,
  claim_date date not null default current_date,
  items jsonb not null default '[]'::jsonb,     -- نفس شكل بنود الفاتورة: [{code, description, amount}]
  total numeric(12,2) not null default 0 check (total >= 0),
  status text not null default 'open' check (status in ('open','invoiced','cancelled')),
  invoice_id text,                              -- الفاتورة (أو المسودة) اللي اتعملت من المطالبة
  notes text default '',
  created_by text,
  created_at timestamptz not null default now()
);
-- مطالبة واحدة شغالة بس لكل مهمة
create unique index if not exists claims_task_active on public.claims(task_id) where status <> 'cancelled';
create index if not exists claims_client_idx on public.claims(client_id);
create index if not exists claims_invoice_idx on public.claims(invoice_id);

-- المدير العام فقط (نفس سياسة الفواتير)
alter table public.claims enable row level security;
drop policy if exists gm_only on public.claims;
create policy gm_only on public.claims for all using (public.app_is_gm()) with check (public.app_is_gm());

-- فوترة مطالبات مفتوحة: مسودة فاتورة واحدة لكل عميل، وبتستنى التأكيد في صفحة الفواتير.
-- يا كله يتم يا مفيش حاجة تتغيّر. بترجّع عدد المسودات اللي اتعملت.
create or replace function public.invoice_claims(p_ids text[], p_by text default '')
returns integer language plpgsql as $$
declare g record; inv_id text; n int := 0;
begin
  if not public.app_is_gm() then raise exception 'المطالبات للمدير العام فقط'; end if;
  for g in
    select coalesce(c.client_id, '') as client_id, c.client_name,
           -- كل مطالبة بتتكرر هنا مرة لكل بند، فبنستخدم distinct ومجموع البنود نفسها (مش c.total)
           array_agg(distinct c.id) as ids,
           string_agg(distinct c.claim_no, ' / ' order by c.claim_no) as nos,
           sum((x.item->>'amount')::numeric) as total,
           jsonb_agg(x.item order by c.claim_no, x.ord) as items
      from public.claims c
      cross join lateral (
        select jsonb_build_object('code', 'claim:' || c.id,
                                  'description', c.claim_no || ' — ' || (it->>'description'),
                                  'amount', (it->>'amount')::numeric) as item, ord
          from jsonb_array_elements(c.items) with ordinality as e(it, ord)) x
     where c.id = any(p_ids) and c.status = 'open'
     group by coalesce(c.client_id, ''), c.client_name
  loop
    inv_id := 'INV-' || replace(gen_random_uuid()::text, '-', '');
    insert into public.invoices(id, invoice_no, client_id, client_name, issue_date, period_key, period_label, items, total, status, auto, notes, created_by)
    values (inv_id, 'مسودة-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), nullif(g.client_id, ''), g.client_name,
            current_date, to_char(current_date, 'YYYY-MM'), 'مطالبات: ' || g.nos, g.items, g.total, 'draft', false, 'من المطالبات المالية', p_by);
    update public.claims set status = 'invoiced', invoice_id = inv_id where id = any(g.ids) and status = 'open';
    n := n + 1;
  end loop;
  return n;
end $$;

-- لو الفاتورة (أو مسودتها) اتلغت أو اتمسحت، مطالباتها ترجع مفتوحة عشان تتفوتر تاني
create or replace function public.claims_reopen_on_invoice() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    update public.claims set status = 'open', invoice_id = null where invoice_id = old.id and status = 'invoiced';
    return old;
  end if;
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.claims set status = 'open', invoice_id = null where invoice_id = new.id and status = 'invoiced';
  end if;
  return new;
end $$;
drop trigger if exists claims_reopen on public.invoices;
create trigger claims_reopen after update of status or delete on public.invoices
  for each row execute function public.claims_reopen_on_invoice();

-- تصليح لمرة واحدة: فواتير المطالبات اللي إجماليها اتحسب غلط (مضروب في عدد البنود) قبل التعديل ده.
-- بيرجّع الإجمالي = مجموع البنود، وبيشيل تكرار أرقام المطالبات من وصف الفترة. آمن لو اتشغّل تاني.
update public.invoices i
   set total = s.sum_items,
       period_label = 'مطالبات: ' || s.nos
  from (select inv.id,
               sum((it->>'amount')::numeric) as sum_items,
               (select string_agg(distinct split_part(it2->>'description', ' — ', 1), ' / ' order by split_part(it2->>'description', ' — ', 1))
                  from jsonb_array_elements(inv.items) it2) as nos
          from public.invoices inv, jsonb_array_elements(inv.items) it
         where inv.items::text like '%"claim:%'
         group by inv.id) s
 where i.id = s.id and i.total is distinct from s.sum_items;
