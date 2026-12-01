import type { SupabaseClient } from '@supabase/supabase-js'
import type { Account, Category, Entry, Recurring } from '@/app/lib/finance'

export type FinanceData = {
  accounts: Account[]
  categories: Category[]
  recurring: Recurring[]
  entries: Entry[]
}

export type AccountInput = Pick<Account, 'name' | 'parent_id' | 'role' | 'color' | 'sort_order'>
export type CategoryInput = Pick<Category, 'name' | 'kind' | 'daily' | 'color' | 'sort_order'>
export type RecurringInput = Omit<Recurring, 'id' | 'archived_at' | 'created_at'>
export type EntryInput = Omit<Entry, 'id' | 'created_at'>

const ENTRY_COLUMNS =
  'id, kind, occurred_on, amount, from_account_id, to_account_id, category_id, note, planned, source_id, recurring_id, created_at'

/**
 * 財務工具要的全部資料。筆數很少，一次讀完在瀏覽器算。
 * @param supabase Supabase client
 * @returns 帳戶、分類、固定支出、紀錄（含封存的，舊紀錄要對得到名字）
 */
export async function getFinanceData(supabase: SupabaseClient): Promise<FinanceData> {
  // ponytail: PostgREST 一次最多 1000 列，紀錄破千再改成分頁或只讀近一年
  const [accounts, categories, recurring, entries] = await Promise.all([
    supabase.from('fin_accounts').select('id, name, parent_id, role, color, sort_order, archived_at'),
    supabase.from('fin_categories').select('id, name, kind, daily, color, sort_order, archived_at'),
    supabase
      .from('fin_recurring')
      .select('id, name, amount, account_id, category_id, cycle, day, month, archived_at, created_at')
      .order('created_at'),
    supabase
      .from('fin_entries')
      .select(ENTRY_COLUMNS)
      .order('occurred_on', { ascending: false, nullsFirst: true })
      .order('created_at', { ascending: false }),
  ])
  for (const result of [accounts, categories, recurring, entries]) if (result.error) throw result.error
  return {
    accounts: accounts.data as Account[],
    categories: categories.data as Category[],
    recurring: recurring.data as Recurring[],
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
 * 新增或修改固定支出。
 * @param supabase Supabase client
 * @param input 固定支出欄位
 * @param id 要改的那條；沒給就新增
 */
export async function saveRecurring(
  supabase: SupabaseClient,
  input: RecurringInput,
  id?: string,
): Promise<void> {
  const { error } = id
    ? await supabase.from('fin_recurring').update(input).eq('id', id)
    : await supabase.from('fin_recurring').insert(input)
  if (error) throw error
}

/**
 * 封存或取消封存帳戶、分類、固定支出。有紀錄的不能刪，只能封存。
 * @param supabase Supabase client
 * @param table 帳戶或分類
 * @param id 要封存的那一列
 * @param archived true 封存，false 取消封存
 */
export async function setArchived(
  supabase: SupabaseClient,
  table: 'fin_accounts' | 'fin_categories' | 'fin_recurring',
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
 * @returns 紀錄 id
 */
export async function saveEntry(
  supabase: SupabaseClient,
  input: EntryInput,
  id?: string,
): Promise<string> {
  const { data, error } = id
    ? await supabase.from('fin_entries').update(input).eq('id', id).select('id').single()
    : await supabase.from('fin_entries').insert(input).select('id').single()
  if (error) throw error
  return data.id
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

/**
 * 一次新增多筆紀錄，例如分配產生的轉帳。
 * @param supabase Supabase client
 * @param inputs 紀錄欄位
 */
export async function insertEntries(supabase: SupabaseClient, inputs: EntryInput[]): Promise<void> {
  const { error } = await supabase.from('fin_entries').insert(inputs)
  if (error) throw error
}

/**
 * 把預計的紀錄改成已發生，例如轉好的帳。
 * @param supabase Supabase client
 * @param ids 紀錄 id
 * @param date 發生日期 YYYY-MM-DD
 */
export async function settleEntries(
  supabase: SupabaseClient,
  ids: string[],
  date: string,
): Promise<void> {
  const { error } = await supabase
    .from('fin_entries')
    .update({ planned: false, occurred_on: date })
    .in('id', ids)
  if (error) throw error
}

/**
 * 照拖好的順序重寫排序欄位。
 * @param supabase Supabase client
 * @param table 帳戶或分類
 * @param ids 由前到後的 id
 */
export async function reorder(
  supabase: SupabaseClient,
  table: 'fin_accounts' | 'fin_categories',
  ids: string[],
): Promise<void> {
  const results = await Promise.all(
    ids.map((id, index) => supabase.from(table).update({ sort_order: index }).eq('id', id)),
  )
  const failed = results.find((result) => result.error)
  if (failed) throw failed.error
}


export type ApiKey = { id: string; name: string; created_at: string; last_used_at: string | null }

/**
 * 還有效的 API 金鑰，新的在前。只回名稱和時間，雜湊不出資料庫。
 * @param supabase Supabase client
 * @returns 金鑰列表
 */
export async function listApiKeys(supabase: SupabaseClient): Promise<ApiKey[]> {
  const { data, error } = await supabase
    .from('fin_api_keys')
    .select('id, name, created_at, last_used_at')
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data
}

/**
 * 存一把新金鑰的雜湊；原文由呼叫端顯示一次後就丟掉。
 * @param supabase Supabase client
 * @param name 用途，例如「iPhone 捷徑」
 * @param keyHash 金鑰的 SHA-256，十六進位小寫
 */
export async function createApiKey(supabase: SupabaseClient, name: string, keyHash: string): Promise<void> {
  const { error } = await supabase.from('fin_api_keys').insert({ name, key_hash: keyHash })
  if (error) throw error
}

/**
 * 撤銷金鑰，之後用它呼叫 API 一律 401。
 * @param supabase Supabase client
 * @param id 金鑰 id
 */
export async function revokeApiKey(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase
    .from('fin_api_keys')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}
