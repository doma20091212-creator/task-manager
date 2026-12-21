-- شاشة «حالة النظام» (الإعدادات ← للمدير العام بس)
-- دالتين للقراءة فقط، مابيغيّروش أي بيانات:
--   app_schema_status(): بترجع أسماء الدوال والأعمدة والسياسات والتريجرات الموجودة، عشان الشاشة تعرف أنهي ملف SQL اتشغّل.
--   app_schema_dump(): بترجع تعريف كل الجداول والدوال والسياسات كنص، عشان يتحفظ نسخة منه في المشروع.
-- شغّله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة.

create or replace function public.app_schema_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.app_is_gm() then raise exception 'للمدير العام فقط'; end if;
  return jsonb_build_object(
    'fn',  (select coalesce(jsonb_agg(distinct p.proname), '[]'::jsonb)
              from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'),
    'tbl', (select coalesce(jsonb_agg(c.relname), '[]'::jsonb)
              from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind in ('r','p','v')),
    'col', (select coalesce(jsonb_agg(table_name || '.' || column_name), '[]'::jsonb)
              from information_schema.columns where table_schema = 'public'),
    'pol', (select coalesce(jsonb_agg(tablename || '.' || policyname), '[]'::jsonb)
              from pg_policies where schemaname = 'public'),
    'rls', (select coalesce(jsonb_agg(c.relname), '[]'::jsonb)
              from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity),
    'trg', (select coalesce(jsonb_agg(distinct t.tgname), '[]'::jsonb)
              from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and not t.tgisinternal)
  );
end $$;

create or replace function public.app_schema_dump() returns text
language plpgsql stable security definer set search_path = public as $$
declare out text := ''; r record; cols text;
begin
  if not public.app_is_gm() then raise exception 'للمدير العام فقط'; end if;
  out := '-- نسخة من تعريف قاعدة البيانات (جداول + دوال + سياسات) بتاريخ ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') || E'\n-- للمرجع فقط: مفيش فيها أي بيانات.\n\n';
  for r in select c.oid, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r','p') order by c.relname loop
    select string_agg('  ' || quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod)
                      || case when a.attnotnull then ' not null' else '' end
                      || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), E',\n' order by a.attnum)
      into cols
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped;
    out := out || 'create table if not exists public.' || quote_ident(r.relname) || E' (\n' || coalesce(cols, '') || E'\n);\n';
    for cols in select 'alter table public.' || quote_ident(r.relname) || ' add constraint ' || quote_ident(conname) || ' ' || pg_get_constraintdef(oid) || ';'
                  from pg_constraint where conrelid = r.oid order by conname loop
      out := out || '-- ' || cols || E'\n';
    end loop;
    out := out || E'\n';
  end loop;
  out := out || E'-- ═══ الدوال ═══\n';
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' order by p.proname loop
    out := out || pg_get_functiondef(r.oid) || E';\n\n';
  end loop;
  out := out || E'-- ═══ السياسات ═══\n';
  for r in select * from pg_policies where schemaname = 'public' order by tablename, policyname loop
    out := out || format('-- policy %s on %s (%s, %s) using (%s) with check (%s)', r.policyname, r.tablename, r.permissive, r.cmd, r.qual, r.with_check) || E'\n';
  end loop;
  return out;
end $$;

revoke all on function public.app_schema_status() from public;
revoke all on function public.app_schema_dump() from public;
grant execute on function public.app_schema_status() to anon, authenticated;
grant execute on function public.app_schema_dump() to anon, authenticated;
