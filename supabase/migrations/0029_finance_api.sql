-- 0029_finance_api.sql — 財務管理第 5 階段：捷徑用的 API 金鑰（v1.23 Beta 5）
--
-- 金鑰在設定頁產生，只存 SHA-256 雜湊，原文只在建立時顯示一次。
-- 訪客碰不到表，只能呼叫兩支函式，每支都先驗金鑰；撤銷的金鑰立刻失效。

create table if not exists public.fin_api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  constraint fin_api_keys_name_check check (btrim(name) <> ''),
  constraint fin_api_keys_hash_check check (key_hash ~ '^[0-9a-f]{64}$')
);

alter table public.fin_api_keys enable row level security;

drop policy if exists fin_api_keys_admin_all on public.fin_api_keys;
create policy fin_api_keys_admin_all on public.fin_api_keys
  for all using (public.is_admin()) with check (public.is_admin());

-- 驗金鑰並記下使用時間；不對就丟錯，API 路由把它轉成 401
create or replace function public.fin_api_check_key(p_key text)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $function$
begin
  update public.fin_api_keys
     set last_used_at = now()
   where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')
     and revoked_at is null;
  if not found then
    raise exception 'invalid key' using errcode = '28000';
  end if;
end;
$function$;

-- 捷徑選單用：帳戶和支出分類的名稱，照設定頁的順序
create or replace function public.fin_api_options(p_key text)
returns jsonb
language plpgsql
volatile
security definer
set search_path to 'public'
as $function$
begin
  perform public.fin_api_check_key(p_key);
  return jsonb_build_object(
    'accounts', coalesce((
      select jsonb_agg(a.name order by coalesce(p.sort_order, a.sort_order), a.parent_id is not null, a.sort_order, a.name)
        from public.fin_accounts a
        left join public.fin_accounts p on p.id = a.parent_id
       where a.archived_at is null
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(name order by sort_order, name)
        from public.fin_categories
       where kind = 'expense' and archived_at is null
    ), '[]'::jsonb)
  );
end;
$function$;

-- 記一筆支出。帳戶沒給就用第一個日常帳戶；名稱對不到就丟錯，不會記錯地方
create or replace function public.fin_api_add_expense(
  p_key text,
  p_amount int,
  p_note text,
  p_account text,
  p_category text,
  p_date date
)
returns uuid
language plpgsql
volatile
security definer
set search_path to 'public'
as $function$
declare
  v_account uuid;
  v_category uuid;
  v_id uuid;
begin
  perform public.fin_api_check_key(p_key);

  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;

  if nullif(btrim(p_account), '') is null then
    select a.id into v_account
      from public.fin_accounts a
      left join public.fin_accounts p on p.id = a.parent_id
     where a.role = 'spending' and a.archived_at is null
     order by coalesce(p.sort_order, a.sort_order), a.parent_id is not null, a.sort_order, a.name
     limit 1;
  else
    select id into v_account
      from public.fin_accounts
     where name = btrim(p_account) and archived_at is null
     limit 1;
  end if;
  if v_account is null then
    raise exception 'unknown account' using errcode = '22023';
  end if;

  if nullif(btrim(p_category), '') is not null then
    select id into v_category
      from public.fin_categories
     where name = btrim(p_category) and kind = 'expense' and archived_at is null
     limit 1;
    if v_category is null then
      raise exception 'unknown category' using errcode = '22023';
    end if;
  end if;

  insert into public.fin_entries (kind, occurred_on, amount, from_account_id, category_id, note)
  values (
    'expense',
    coalesce(p_date, (now() at time zone 'Asia/Taipei')::date),
    p_amount,
    v_account,
    v_category,
    nullif(left(btrim(p_note), 200), '')
  )
  returning id into v_id;
  return v_id;
end;
$function$;

revoke all on function public.fin_api_check_key(text) from public, anon, authenticated;
revoke all on function public.fin_api_options(text) from public;
revoke all on function public.fin_api_add_expense(text, int, text, text, text, date) from public;
grant execute on function public.fin_api_options(text) to anon, authenticated;
grant execute on function public.fin_api_add_expense(text, int, text, text, text, date) to anon, authenticated;
