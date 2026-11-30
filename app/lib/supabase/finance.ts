import type { SupabaseClient } from '@supabase/supabase-js'
import type { Account, Category, Entry } from '@/app/lib/finance'

export type FinanceData = { accounts: Account[]; categories: Category[]; entries: Entry[] }

export type AccountInput = Pick<Account, 'name' | 'parent_id' | 'role' | 'sort_order'>
export type CategoryInput = Pick<Category, 'name' | 'kind' | 'daily' | 'sort_order'>
export type EntryInput = Omit<Entry, 'id' | 'created_at'>

const ENTRY_COLUMNS =
  'id, kind, occurred_on, amount, from_account_id, to_account_id, category_id, note, planned, created_at'

/**
 * 財務工具要的全部資料。筆數很少，一次讀完在瀏覽器算。
 * @param supabase Supabase client
 * @returns 帳戶、分類、紀錄（含封存的帳戶和分類，舊紀錄要對得到名字）
 */
export async function getFinanceData(supabase: SupabaseClient): Promise<FinanceData> {
  // ponytail: PostgREST 一次最多 1000 列，紀錄破千再改成分頁或只讀近一年
  const [accounts, categories, entries] = await Promise.all([
    supabase.from('fin_accounts').select('id, name, parent_id, role, sort_order, archived_at'),
    supabase.from('fin_categories').select('id, name, kind, daily, sort_order, archived_at'),
    supabase
      .from('fin_entries')
      .select(ENTRY_COLUMNS)
      .order('occurred_on', { ascending: false, nullsFirst: true })
      .order('created_at', { ascending: false }),
  ])
  for (const result of [accounts, categories, entries]) if (result.error) throw result.error
  return {
    accounts: accounts.data as Account[],
    categories: categories.data as Category[],
    entries: entries.data as Entry[],
  }
}

/**
 * 新增或修改帳戶。
 * @param supabase Supabase client
 * @param input 帳戶欄位
 * @param id 要改的帳戶；沒給就新增
 */
export async function saveAccount(
  supabase: SupabaseClient,
  input: AccountInput,
  id?: string,
): Promise<void> {
  const { error } = id
    ? await supabase.from('fin_accounts').update(input).eq('id', id)
    : await supabase.from('fin_accounts').insert(input)
  if (error) throw error
}

/**
 * 新增或修改分類。
 * @param supabase Supabase client
 * @param input 分類欄位
 * @param id 要改的分類；沒給就新增
 */
export async function saveCategory(
  supabase: SupabaseClient,
  input: CategoryInput,
  id?: string,
): Promise<void> {
  const { error } = id
    ? await supabase.from('fin_categories').update(input).eq('id', id)
    : await supabase.from('fin_categories').insert(input)
  if (error) throw error
}

/**
 * 封存或取消封存帳戶、分類。有紀錄的不能刪，只能封存。
 * @param supabase Supabase client
 * @param table 帳戶或分類
 * @param id 要封存的那一列
 * @param archived true 封存，false 取消封存
 */
export async function setArchived(
  supabase: SupabaseClient,
  table: 'fin_accounts' | 'fin_categories',
  id: string,
  archived: boolean,
): Promise<void> {
  const { error } = await supabase
    .from(table)
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq('id', id)
  if (error) throw error
}

/**
 * 新增或修改一筆紀錄。
 * @param supabase Supabase client
 * @param input 紀錄欄位
 * @param id 要改的紀錄；沒給就新增
 */
export async function saveEntry(
  supabase: SupabaseClient,
  input: EntryInput,
  id?: string,
): Promise<void> {
  const { error } = id
    ? await supabase.from('fin_entries').update(input).eq('id', id)
    : await supabase.from('fin_entries').insert(input)
  if (error) throw error
}

/**
 * 刪除一筆紀錄。
 * @param supabase Supabase client
 * @param id 紀錄 id
 */
export async function deleteEntry(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from('fin_entries').delete().eq('id', id)
  if (error) throw error
}
