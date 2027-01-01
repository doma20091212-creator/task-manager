-- شرح الصفحات وجولة أول دخول (طلب حمادة 1 يناير 2027)
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.
--   • الشرح الأصلي لكل صفحة جوه البرنامج نفسه. الجدول ده بيحفظ بس الشرح اللي المدير العام عدّله من الشاشة (زرار ✏️ تعديل الشرح).
--   • help_tour: مين شاف الجولة التعريفية (خلّصها، اتخطّاها، أو بدأها ومكمّلهاش) عشان تظهر مرة واحدة بس، والمدير العام يشوف مين خلّصها.
--   • من غير الملف ده البرنامج شغال عادي: الشرح الأصلي بيظهر، بس مفيش تعديل ولا جولة تلقائية.

create table if not exists public.help_texts (
  key        text primary key,
  body       jsonb not null,                 -- {"t": "اسم الصفحة", "what": "بتعمل إيه", "how": [["السؤال", ["خطوة", "خطوة"]]]}
  updated_by text,
  updated_at timestamptz not null default now()
);
create table if not exists public.help_tour (
  user_id text primary key,
  state   text not null check (state in ('start', 'done', 'skip')),
  at      timestamptz not null default now()
);

-- كل اللي مسجّل دخول بياخد الشرح وحالة جولته هو
create or replace function public.help_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.app_uid() is null then null else jsonb_build_object(
    'texts', (select coalesce(jsonb_object_agg(h.key, h.body || jsonb_build_object('by', h.updated_by, 'at', h.updated_at)), '{}'::jsonb) from help_texts h),
    'tour', (select jsonb_build_object('state', t.state, 'at', t.at) from help_tour t where t.user_id = public.app_uid()::text)) end $$;

-- المدير العام بس: يحفظ شرح صفحة، أو يرجّع الأصلي (p_body = null)
create or replace function public.help_save(p_key text, p_body jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.app_is_gm() then raise exception 'تعديل الشرح للمدير العام بس'; end if;
  if p_key is null or btrim(p_key) = '' or length(p_key) > 60 then raise exception 'الصفحة مش معروفة'; end if;
  if p_body is null then delete from help_texts where key = p_key; return; end if;
  if jsonb_typeof(p_body) <> 'object' or length(p_body::text) > 20000 then raise exception 'الشرح طويل قوي أو مش مظبوط'; end if;
  insert into help_texts(key, body, updated_by, updated_at)
  values (p_key, p_body - 'by' - 'at', (select name from app_users where id::text = public.app_uid()::text), now())
  on conflict (key) do update set body = excluded.body, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- الموظف نفسه: حالة جولته. «خلّصها» مابترجعش «بدأها» لو فتحها تاني من الدليل
create or replace function public.help_tour_mark(p_state text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.app_uid()::text;
begin
  if me is null then raise exception 'سجّل دخول الأول'; end if;
  if p_state is null or p_state not in ('start', 'done', 'skip') then raise exception 'حالة مش معروفة'; end if;
  insert into help_tour(user_id, state, at) values (me, p_state, now())
  on conflict (user_id) do update set state = excluded.state, at = now()
   where not (help_tour.state = 'done' and excluded.state <> 'done');
end $$;

-- المدير العام بس: كل الموظفين الحاليين وحالة الجولة عندهم
create or replace function public.help_tour_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.app_is_gm() then raise exception 'للمدير العام بس'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'state', t.state, 'at', t.at) order by u.name), '[]'::jsonb)
            from app_users u left join help_tour t on t.user_id = u.id::text
           where u.status = 'approved' and not coalesce(u.is_gm, false));
end $$;

-- ───── الصلاحيات: الجداول مقفولة، والقراءة والكتابة بالدوال اللي فوق بس ─────
do $$ declare f text; r text; begin
  alter table public.help_texts enable row level security;
  alter table public.help_tour enable row level security;
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.help_texts from %I', r);
      execute format('revoke all on public.help_tour from %I', r);
    end if;
  end loop;
  foreach f in array array['help_state()', 'help_save(text, jsonb)', 'help_tour_mark(text)', 'help_tour_list()'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute 'grant execute on function public.' || f || ' to ' || r; end if;
    end loop;
  end loop;
end $$;

-- للتأكد
select 'help.sql اتشغّل ✓' as result;
