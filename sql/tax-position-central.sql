-- الحساب المركزي في تقرير الموقف الضريبي: بنرجّع حقل الحساب المركزي مع بيانات الممولين
-- شغّله مرة واحدة في Supabase SQL Editor (بعد sql/tax-position.sql)
create or replace function public.tax_pos_clients() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.app_uid() is null then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'legal_entity', legal_entity, 'activity_start', activity_start, 'vat_reg_date', vat_reg_date,
    'tax_period', coalesce(tax_period, 'calendar'), 'period_start', coalesce(period_start, ''), 'period_end', coalesce(period_end, ''),
    'central_account', coalesce(central_account, ''))
    order by name), '[]'::jsonb) end
  from billing_clients;
$$;
grant execute on function public.tax_pos_clients() to anon, authenticated;
notify pgrst, 'reload schema';
