export type EntryKind = 'income' | 'expense' | 'transfer' | 'balance'
export type AccountRole = 'spending' | 'reserve'

export type Account = {
  id: string
  name: string
  parent_id: string | null
  role: AccountRole | null
  sort_order: number
  archived_at: string | null
}

export type Category = {
  id: string
  name: string
  kind: 'income' | 'expense'
  /** 支出分類：有記下來的也算進一天平均 */
  daily: boolean
  sort_order: number
  archived_at: string | null
}

export type Entry = {
  id: string
  kind: EntryKind
  occurred_on: string | null
  amount: number
  from_account_id: string | null
  to_account_id: string | null
  category_id: string | null
  note: string | null
  planned: boolean
  created_at: string
}

export type Check = {
  /** 這次校正的紀錄 id */
  id: string
  /** 上次校正的日期；從沒校正過是 null */
  since: string | null
  on: string
  /** 沒記到的花費；負數代表有錢進來沒記 */
  gap: number
}

export type AccountState = {
  balance: number
  /** 最後一次校正的日期 */
  checkedOn: string | null
  checks: Check[]
}

/**
 * 依發生順序排：先比日期，同一天照輸入先後。
 * @param a 紀錄
 * @param b 紀錄
 * @returns 排序用的比較值
 */
export function byOccurrence(a: Entry, b: Entry): number {
  return (
    (a.occurred_on ?? '').localeCompare(b.occurred_on ?? '') ||
    a.created_at.localeCompare(b.created_at)
  )
}

/**
 * 每個帳戶的餘額和每次校正算出的差額。預計的紀錄不算。
 * 餘額 = 最後一次校正 + 之後的流入 − 流出；從沒校正過就從 0 算起。
 * @param entries 全部紀錄，順序不拘
 * @returns 帳戶 id → 狀態；沒有任何紀錄的帳戶不在裡面
 */
export function accountStates(entries: Entry[]): Map<string, AccountState> {
  const states = new Map<string, AccountState>()
  const state = (id: string) => {
    let current = states.get(id)
    if (!current) states.set(id, (current = { balance: 0, checkedOn: null, checks: [] }))
    return current
  }

  for (const entry of entries.filter((e) => !e.planned).sort(byOccurrence)) {
    if (entry.kind === 'balance') {
      const account = state(entry.to_account_id!)
      account.checks.push({
        id: entry.id,
        since: account.checkedOn,
        on: entry.occurred_on!,
        gap: account.balance - entry.amount,
      })
      account.balance = entry.amount
      account.checkedOn = entry.occurred_on
      continue
    }
    if (entry.from_account_id) state(entry.from_account_id).balance -= entry.amount
    if (entry.to_account_id) state(entry.to_account_id).balance += entry.amount
  }
  return states
}

/**
 * 帳戶照顯示順序排好，子帳戶接在主帳戶後面。封存的不列。
 * @param accounts 全部帳戶
 * @returns 主帳戶和它的子帳戶
 */
export function accountGroups(accounts: Account[]): { parent: Account; children: Account[] }[] {
  const active = accounts
    .filter((account) => !account.archived_at)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
  const ids = new Set(active.map((account) => account.id))
  // 主帳戶封存了，子帳戶就自己成一組
  return active
    .filter((account) => !account.parent_id || !ids.has(account.parent_id))
    .map((parent) => ({
      parent,
      children: active.filter((account) => account.parent_id === parent.id),
    }))
}

/**
 * 前後移動日期。
 * @param date YYYY-MM-DD
 * @param days 移動幾天
 * @returns YYYY-MM-DD
 */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * 兩個日期差幾天。
 * @param from YYYY-MM-DD
 * @param to YYYY-MM-DD
 * @returns 天數
 */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

/**
 * 從沒校正過的帳戶，用現在的實際餘額反推起點，排在它第一筆紀錄的前一天。
 * @param entries 全部紀錄
 * @param accountId 帳戶
 * @param actual 現在的實際餘額
 * @param today 今天，帳戶還沒有紀錄時用
 * @returns 起點校正的日期和金額；金額是負的代表紀錄有記錯
 */
export function startingCheck(
  entries: Entry[],
  accountId: string,
  actual: number,
  today: string,
): { occurred_on: string; amount: number } {
  let net = 0
  let first: string | null = null
  for (const entry of entries) {
    if (entry.planned || !entry.occurred_on) continue
    const into = entry.to_account_id === accountId
    const out = entry.from_account_id === accountId
    if (!into && !out) continue
    if (into) net += entry.amount
    if (out) net -= entry.amount
    if (!first || entry.occurred_on < first) first = entry.occurred_on
  }
  return { occurred_on: first ? addDays(first, -1) : today, amount: actual - net }
}

/**
 * 日常帳戶一天平均花多少：整段落在最近 60 天內的校正，沒記到的差額加上這段期間記下的日常支出，除以天數，各帳戶加總。
 * @param accounts 全部帳戶
 * @param states accountStates 的結果
 * @param entries 全部紀錄
 * @param dailyCategories 標了「算進日常」的分類 id
 * @param today 今天
 * @returns 一天幾元；沒有一個日常帳戶校正過兩次就是 null
 */
export function dailyAverage(
  accounts: Account[],
  states: Map<string, AccountState>,
  entries: Entry[],
  dailyCategories: Set<string>,
  today: string,
): number | null {
  const after = addDays(today, -60)
  let total: number | null = null
  for (const account of accounts) {
    if (account.role !== 'spending' || account.archived_at) continue
    const checks = (states.get(account.id)?.checks ?? []).filter(
      (check) => check.since && check.since >= after,
    )
    const days = checks.reduce((sum, check) => sum + daysBetween(check.since!, check.on), 0)
    if (days === 0) continue
    // ponytail: 用日期切段，跟校正同一天的日常支出一律算在這段
    const logged = entries
      .filter(
        (entry) =>
          !entry.planned &&
          entry.kind === 'expense' &&
          entry.from_account_id === account.id &&
          !!entry.category_id &&
          dailyCategories.has(entry.category_id) &&
          checks.some((check) => entry.occurred_on! > check.since! && entry.occurred_on! <= check.on),
      )
      .reduce((sum, entry) => sum + entry.amount, 0)
    total = (total ?? 0) + (checks.reduce((sum, check) => sum + check.gap, 0) + logged) / days
  }
  return total
}

export type Runway = {
  /** 一天平均；算不出來是 null，下面的日期也都是 null */
  daily: number | null
  /** 只用日常帳戶撐到哪天 */
  spendingUntil: string | null
  /** 加上後援帳戶撐到哪天 */
  allUntil: string | null
  /** 最早一筆有日期的預計進帳 */
  next: Entry | null
  /** 日期未定的預計進帳加總 */
  undated: number
  /** 全部的錢撐不到下次進帳時，大約差多少 */
  short: number
  /** 日常撐不到、加上後援撐得到時，建議從後援轉多少 */
  transfer: number
}

/**
 * 照一天平均推估錢撐到哪天。沒標「算進日常」的支出不算進一天平均，日常帳戶的預計支出先扣掉。
 * @param accounts 全部帳戶
 * @param categories 全部分類
 * @param entries 全部紀錄
 * @param today 今天
 * @returns 推估結果
 */
export function runway(
  accounts: Account[],
  categories: Category[],
  entries: Entry[],
  today: string,
): Runway {
  const states = accountStates(entries)
  const active = accounts.filter((account) => !account.archived_at)
  const ids = (role: AccountRole) =>
    new Set(active.filter((account) => account.role === role).map((account) => account.id))
  const spending = ids('spending')
  const reserve = ids('reserve')
  const sum = (set: Set<string>) =>
    [...set].reduce((total, id) => total + (states.get(id)?.balance ?? 0), 0)

  const planned = entries.filter((entry) => entry.planned)
  const upcomingSpend = planned
    .filter((entry) => entry.kind === 'expense' && spending.has(entry.from_account_id!))
    .reduce((total, entry) => total + entry.amount, 0)
  const incomes = planned.filter((entry) => entry.kind === 'income')
  const next =
    incomes
      .filter((entry) => entry.occurred_on)
      .sort((a, b) => a.occurred_on!.localeCompare(b.occurred_on!))[0] ?? null
  const undated = incomes
    .filter((entry) => !entry.occurred_on)
    .reduce((total, entry) => total + entry.amount, 0)

  const dailyCategories = new Set(categories.filter((c) => c.daily).map((c) => c.id))
  const daily = dailyAverage(accounts, states, entries, dailyCategories, today)
  const result: Runway = {
    daily,
    spendingUntil: null,
    allUntil: null,
    next,
    undated,
    short: 0,
    transfer: 0,
  }
  if (!daily || daily <= 0) return result

  const spendingLeft = sum(spending) - upcomingSpend
  const allLeft = spendingLeft + sum(reserve)
  const until = (left: number) => addDays(today, Math.max(0, Math.floor(left / daily)))
  result.spendingUntil = until(spendingLeft)
  result.allUntil = until(allLeft)
  if (next && next.occurred_on! > today) {
    const need = Math.ceil(daysBetween(today, next.occurred_on!) * daily)
    result.short = Math.max(0, need - allLeft)
    if (!result.short) result.transfer = Math.max(0, need - spendingLeft)
  }
  return result
}
