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
