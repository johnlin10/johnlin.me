-- 0027_finance_allocation.sql — 財務管理第 3 階段（v1.23 Beta 3）
--
-- 固定支出，以及紀錄指回它的來源：分配產生的轉帳指向那筆進帳，
-- 固定支出記下的支出指向那條固定支出。

create table if not exists public.fin_recurring (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  amount int not null,
  account_id uuid not null references public.fin_accounts(id) on delete restrict,
  category_id uuid references public.fin_categories(id) on delete set null,
  cycle text not null,         -- monthly | yearly
  day smallint not null,       -- 填 31 而那個月沒有 31 號，就算在月底
  month smallint,              -- yearly 才用
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  constraint fin_recurring_name_check check (btrim(name) <> ''),
  constraint fin_recurring_amount_check check (amount > 0),
  constraint fin_recurring_day_check check (day between 1 and 31),
  constraint fin_recurring_cycle_check check (
    (cycle = 'monthly' and month is null) or
    (cycle = 'yearly' and month between 1 and 12)
  )
);

alter table public.fin_entries
  add column if not exists source_id uuid references public.fin_entries(id) on delete set null,
  add column if not exists recurring_id uuid references public.fin_recurring(id) on delete set null;

alter table public.fin_recurring enable row level security;

drop policy if exists fin_recurring_admin_all on public.fin_recurring;
create policy fin_recurring_admin_all on public.fin_recurring
  for all using (public.is_admin()) with check (public.is_admin());
