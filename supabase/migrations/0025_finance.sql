-- 0025_finance.sql — 財務管理第 1 階段（v1.23 Beta 1）
--
-- 帳戶、分類、紀錄三張表，只有管理員讀寫，沒有公開入口。
-- 餘額不存，看的時候從校正和紀錄現場算，設計見 docs/finance-plan.md。

create table if not exists public.fin_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- 只用來排在一起顯示，餘額各算各的
  parent_id uuid references public.fin_accounts(id) on delete restrict,
  role text,                   -- spending（日常）| reserve（後援）| null
  sort_order int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  constraint fin_accounts_name_check check (btrim(name) <> ''),
  constraint fin_accounts_role_check check (role in ('spending', 'reserve')),
  constraint fin_accounts_parent_check check (parent_id <> id)
);

create table if not exists public.fin_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null,          -- income | expense
  sort_order int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  constraint fin_categories_name_check check (btrim(name) <> ''),
  constraint fin_categories_kind_check check (kind in ('income', 'expense'))
);

create table if not exists public.fin_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null,          -- income | expense | transfer | balance
  -- 只有預計的紀錄可以沒有日期（日期未定的進帳）
  occurred_on date,
  -- balance 存校正當下的實際餘額，其他是流動的金額
  amount int not null,
  from_account_id uuid references public.fin_accounts(id) on delete restrict,
  to_account_id uuid references public.fin_accounts(id) on delete restrict,
  category_id uuid references public.fin_categories(id) on delete set null,
  note text,
  planned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fin_entries_kind_check
    check (kind in ('income', 'expense', 'transfer', 'balance')),
  constraint fin_entries_amount_check
    check (amount > 0 or (kind = 'balance' and amount = 0)),
  constraint fin_entries_date_check
    check (occurred_on is not null or planned),
  constraint fin_entries_accounts_check check (
    case kind
      when 'income' then from_account_id is null and to_account_id is not null
      when 'expense' then from_account_id is not null and to_account_id is null
      when 'transfer' then from_account_id is not null and to_account_id is not null
                           and from_account_id <> to_account_id
      when 'balance' then from_account_id is null and to_account_id is not null and not planned
    end
  ),
  constraint fin_entries_category_check
    check (category_id is null or kind in ('income', 'expense'))
);

create index if not exists fin_entries_occurred_on_idx
  on public.fin_entries (occurred_on desc, created_at desc);

drop trigger if exists fin_entries_set_updated_at on public.fin_entries;
create trigger fin_entries_set_updated_at
  before update on public.fin_entries
  for each row execute function public.set_updated_at();

alter table public.fin_accounts enable row level security;
alter table public.fin_categories enable row level security;
alter table public.fin_entries enable row level security;

drop policy if exists fin_accounts_admin_all on public.fin_accounts;
create policy fin_accounts_admin_all on public.fin_accounts
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists fin_categories_admin_all on public.fin_categories;
create policy fin_categories_admin_all on public.fin_categories
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists fin_entries_admin_all on public.fin_entries;
create policy fin_entries_admin_all on public.fin_entries
  for all using (public.is_admin()) with check (public.is_admin());
