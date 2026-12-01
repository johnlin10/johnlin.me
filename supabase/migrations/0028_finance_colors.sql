-- 0028_finance_colors.sql — 財務管理介面重整（v1.23 Beta 4）
--
-- 帳戶和分類可以選顏色（介面提供一組預設色）。沒選的是 null，介面依順序配一個。
-- 順手拿掉試做過又撤掉的 skip_allocation：分配改成自己按，不再自動列進待辦。

alter table public.fin_accounts
  add column if not exists color text,
  add constraint fin_accounts_color_check check (color is null or color ~ '^#[0-9a-f]{6}$');

alter table public.fin_categories
  add column if not exists color text,
  add constraint fin_categories_color_check check (color is null or color ~ '^#[0-9a-f]{6}$');

alter table public.fin_entries drop column if exists skip_allocation;
