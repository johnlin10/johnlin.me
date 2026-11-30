-- 0026_finance_daily_categories.sql — 財務管理第 2 階段（v1.23 Beta 2）
--
-- 支出分類可以標「算進日常」：有記下來的這類支出（例如飲食）也算進一天平均，
-- 跟校正時沒記到的差額加在一起。

alter table public.fin_categories
  add column if not exists daily boolean not null default false;
