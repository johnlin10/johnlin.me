export type EntryKind = 'income' | 'expense' | 'transfer' | 'balance'
export type AccountRole = 'spending' | 'reserve'

export type Account = {
  id: string
  name: string
  parent_id: string | null
  role: AccountRole | null
  /** PALETTE 裡的顏色；沒選是 null，依順序配一個 */
  color: string | null
  sort_order: number
  archived_at: string | null
}

export type Category = {
  id: string
  name: string
  kind: 'income' | 'expense'
  /** 支出分類：有記下來的也算進一天平均 */
  daily: boolean
  /** PALETTE 裡的顏色；沒選是 null，依順序配一個 */
  color: string | null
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
  /** 分配產生的轉帳，指向那筆進帳 */
  source_id: string | null
  /** 固定支出記下的支出，指向那條固定支出 */
  recurring_id: string | null
  created_at: string
}

export type Recurring = {
  id: string
  name: string
  amount: number
  account_id: string
  category_id: string | null
  cycle: 'monthly' | 'yearly'
  /** 那個月沒有這天就算月底 */
  day: number
  /** yearly 才有 */
  month: number | null
  archived_at: string | null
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

/** 帳戶和分類可選的顏色；key 是介面上的色名 */
export const PALETTE = [
  { value: '#e8964c', key: 'clay' },
  { value: '#d9b25f', key: 'ochre' },
  { value: '#9fb36b', key: 'olive' },
  { value: '#6fb3a0', key: 'teal' },
  { value: '#7aa2c9', key: 'mist' },
  { value: '#a58fcf', key: 'wisteria' },
  { value: '#d98a9e', key: 'rose' },
  { value: '#d9776b', key: 'brick' },
  { value: '#a07a5a', key: 'cocoa' },
  { value: '#8f8471', key: 'taupe' },
] as const

/**
 * 每個項目的顏色：有選就用選的，沒選依順序從 PALETTE 配。
 * @param items 照顯示順序排好的帳戶或分類
 * @returns id → 顏色
 */
export function colorMap(items: { id: string; color: string | null }[]): Map<string, string> {
  return new Map(
    items.map((item, index) => [item.id, item.color ?? PALETTE[index % PALETTE.length].value]),
  )
}

/**
 * 分類的顯示順序：支出在前、進帳在後，各自照排序。封存的不列。配色依這個順序。
 * @param categories 全部分類
 * @returns 排好的分類
 */
export function categoryOrder(categories: Category[]): Category[] {
  return categories
    .filter((category) => !category.archived_at)
    .sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === 'expense' ? -1 : 1) ||
        a.sort_order - b.sort_order ||
        a.name.localeCompare(b.name),
    )
}

export type TimelineLabel = {
  /** 節點在時間軸上的位置，px */
  at: number
  /** 標籤寬度，px */
  width: number
}

export type PlacedLabel = {
  /** 標籤左緣，px */
  left: number
  /** 第幾層，0 最靠近時間軸 */
  lane: number
  /** 靠右對齊（右邊放不下時） */
  end: boolean
}

/**
 * 時間軸節點標籤分層：標籤從節點往右展開，放不下就往左；同一層不重疊，
 * 引線也不穿過其他層的標籤。由右往左排，所以靠右的節點在上層。
 * @param labels 節點位置和標籤寬度
 * @param track 時間軸寬度，px
 * @param gap 同一層標籤之間至少留多少，px
 * @returns 跟 labels 同順序的擺放結果
 */
export function layoutLabels(labels: TimelineLabel[], track: number, gap = 12): PlacedLabel[] {
  const placed: (PlacedLabel & { at: number; right: number; index: number })[] = []
  const order = labels.map((label, index) => ({ ...label, index })).sort((a, b) => b.at - a.at)
  for (const { at, width, index } of order) {
    const end = at + width > track
    const left = end ? Math.max(0, at - width) : at
    const right = left + width
    const clash = (lane: number, strict: boolean) =>
      placed.some(
        (p) =>
          (p.lane === lane && left < p.right + gap && p.left < right + gap) ||
          (strict && p.lane > lane && p.at >= left && p.at <= right) ||
          (strict && p.lane < lane && at >= p.left && at <= p.right),
      )
    let lane = 0
    while (lane <= placed.length && clash(lane, true)) lane++
    // 節點落在別的標籤底下時怎麼排都會交叉，只求同層不重疊
    if (lane > placed.length) {
      lane = 0
      while (clash(lane, false)) lane++
    }
    placed.push({ at, left, right, lane, end, index })
  }
  return placed
    .sort((a, b) => a.index - b.index)
    .map(({ left, lane, end }) => ({ left, lane, end }))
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

/**
 * 前後移動月份，日子超過那個月的天數就算月底。
 * @param date YYYY-MM-DD
 * @param months 移動幾個月
 * @returns YYYY-MM-DD
 */
function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10)
}

/**
 * 固定支出在一段期間內的扣款日。
 * @param item 固定支出
 * @param from YYYY-MM-DD，含
 * @param to YYYY-MM-DD，含
 * @returns 扣款日，由早到晚
 */
export function occurrences(item: Recurring, from: string, to: string): string[] {
  const dates: string[] = []
  const [y, m] = from.split('-').map(Number)
  for (let i = 0; ; i++) {
    const first = new Date(Date.UTC(y, m - 1 + i, 1))
    if (first.toISOString().slice(0, 10) > to) break
    if (item.cycle === 'yearly' && first.getUTCMonth() + 1 !== item.month) continue
    const last = new Date(Date.UTC(y, m + i, 0)).getUTCDate()
    const date = new Date(Date.UTC(y, m - 1 + i, Math.min(item.day, last)))
      .toISOString()
      .slice(0, 10)
    if (date >= from && date <= to) dates.push(date)
  }
  return dates
}

/**
 * 扣款日到了、這期還沒記的固定支出。上一期扣款日之後記過一筆就算繳了，提早記也算。
 * @param recurring 全部固定支出
 * @param entries 全部紀錄
 * @param today 今天
 * @returns 到期的固定支出和這期的扣款日
 */
export function dueRecurring(
  recurring: Recurring[],
  entries: Entry[],
  today: string,
): { item: Recurring; on: string }[] {
  return recurring.flatMap((item) => {
    if (item.archived_at) return []
    const dates = occurrences(item, addMonths(today, -13), today)
    const on = dates.at(-1)
    // 建立之前的扣款日不算，免得一建好就跳出已經繳過的那期
    const created = new Date(item.created_at).toLocaleDateString('sv-SE', {
      timeZone: 'Asia/Taipei',
    })
    if (!on || on < created) return []
    const after = dates.at(-2) ?? ''
    const paid = entries.some(
      (entry) => !entry.planned && entry.recurring_id === item.id && entry.occurred_on! > after,
    )
    return paid ? [] : [{ item, on }]
  })
}

export type AllocationRow = {
  account: Account
  /** 建議撥多少；後援帳戶是 0，由畫面拿剩下的算 */
  amount: number
  /** 分配期間內的固定支出，含已到期還沒繳的，加一成餘量 */
  recurring: number
  /** 第一個日常帳戶：一天平均 × 天數；其他日常帳戶是 0，免得生活費重複撥 */
  spending: number
  /** 日常帳戶：還沒買的預計支出 */
  planned: number
  /** 這筆進帳之前已經有的錢 */
  have: number
  /** 上次分配撥給它的；沒有是 null */
  last: number | null
  reserve: boolean
  /** 拿生活費的那個日常帳戶 */
  living: boolean
}

export type Allocation = {
  /** 分配到哪天（不含）：下次有日期的預計進帳和一個月後，取早的 */
  until: string
  days: number
  daily: number | null
  rows: AllocationRow[]
}

/**
 * 固定支出多留一成，進位到百元：電信費這類每月金額會變。
 * @param amount 固定支出合計
 * @returns 要留的錢
 */
export function withMargin(amount: number): number {
  return amount > 0 ? Math.ceil((amount * 1.1) / 100) * 100 : 0
}

/**
 * 一筆進帳每個帳戶該撥多少：照需要算，扣掉帳戶已經有的錢；沒有需要的帳戶跟上次撥一樣；後援拿剩下的。
 * @param accounts 全部帳戶
 * @param categories 全部分類
 * @param recurring 全部固定支出
 * @param entries 全部紀錄
 * @param income 要分配的進帳
 * @param today 今天
 * @returns 分配期間和每個帳戶的建議
 */
export function suggestAllocation(
  accounts: Account[],
  categories: Category[],
  recurring: Recurring[],
  entries: Entry[],
  income: Entry,
  today: string,
): Allocation {
  const nextIncome = entries
    .filter(
      (entry) =>
        entry.planned && entry.kind === 'income' && entry.occurred_on! > today && entry.id !== income.id,
    )
    .map((entry) => entry.occurred_on!)
    .sort()[0]
  const month = addMonths(today, 1)
  const until = nextIncome && nextIncome < month ? nextIncome : month
  const days = daysBetween(today, until)

  const states = accountStates(entries)
  const dailyCategories = new Set(categories.filter((c) => c.daily).map((c) => c.id))
  const daily = dailyAverage(accounts, states, entries, dailyCategories, today)
  const due = dueRecurring(recurring, entries, today)

  // 上次分配：最後建立的那批分配轉帳
  const lastSource = entries
    .filter((entry) => entry.source_id && entry.source_id !== income.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .at(-1)?.source_id
  const lastOf = (id: string) => {
    if (!lastSource) return null
    const sent = entries.filter((e) => e.source_id === lastSource && e.to_account_id === id)
    return sent.length ? sent.reduce((sum, e) => sum + e.amount, 0) : null
  }

  let reserveTaken = false
  let livingTaken = false
  const rows = accountGroups(accounts)
    .flatMap(({ parent, children }) => [parent, ...children])
    .map((account): AllocationRow => {
      const received = !income.planned && income.to_account_id === account.id ? income.amount : 0
      const have = Math.max(0, (states.get(account.id)?.balance ?? 0) - received)
      const mine = recurring.filter((r) => !r.archived_at && r.account_id === account.id)
      const recurringNeed = withMargin(
        mine.reduce(
          (sum, r) => sum + r.amount * occurrences(r, addDays(today, 1), until).length,
          0,
        ) +
          due.filter(({ item }) => item.account_id === account.id).reduce((s, { item }) => s + item.amount, 0),
      )
      // 一天平均是所有日常帳戶加總，生活費只撥給排第一個的日常帳戶
      const isSpending = account.role === 'spending' && !livingTaken
      if (isSpending) livingTaken = true
      const spending = isSpending && daily && daily > 0 ? Math.ceil(daily * days) : 0
      const planned = isSpending
        ? entries
            .filter((e) => e.planned && e.kind === 'expense' && e.from_account_id === account.id)
            .reduce((sum, e) => sum + e.amount, 0)
        : 0
      const last = lastOf(account.id)
      const reserve = account.role === 'reserve' && !reserveTaken
      if (reserve) reserveTaken = true
      const need = recurringNeed + spending + planned
      const amount = reserve
        ? 0
        : need > 0 || isSpending
          ? Math.max(0, need - have)
          : (last ?? 0)
      return {
        account,
        amount,
        recurring: recurringNeed,
        spending,
        planned,
        have,
        last,
        reserve,
        living: isSpending,
      }
    })
  return { until, days, daily, rows }
}


/**
 * 該校正的日常帳戶：從沒校正過，或上次校正超過幾天。
 * @param accounts 全部帳戶
 * @param states accountStates 的結果
 * @param today 今天
 * @param days 幾天沒校正就提醒
 * @returns 帳戶和幾天沒校正（從沒校正過是 null）
 */
export function staleAccounts(
  accounts: Account[],
  states: Map<string, AccountState>,
  today: string,
  days = 7,
): { account: Account; days: number | null }[] {
  return accountGroups(accounts)
    .flatMap(({ parent, children }) => [parent, ...children])
    .filter((account) => account.role === 'spending')
    .map((account) => {
      const on = states.get(account.id)?.checkedOn
      return { account, days: on ? daysBetween(on, today) : null }
    })
    .filter((item) => item.days === null || item.days >= days)
}

export type MonthSummary = {
  expense: number
  income: number
  /** 這個月校正算出的沒記到花費；這個月沒有可比的校正是 null */
  unlogged: number | null
}

/**
 * 一個月的支出、進帳和沒記到的花費。轉帳和預計的不算。
 * @param entries 全部紀錄
 * @param states accountStates 的結果
 * @param month YYYY-MM
 * @returns 合計
 */
export function monthSummary(
  entries: Entry[],
  states: Map<string, AccountState>,
  month: string,
): MonthSummary {
  let expense = 0
  let income = 0
  for (const entry of entries) {
    if (entry.planned || !entry.occurred_on?.startsWith(month)) continue
    if (entry.kind === 'expense') expense += entry.amount
    if (entry.kind === 'income') income += entry.amount
  }
  const checks = [...states.values()]
    .flatMap((state) => state.checks)
    .filter((check) => check.since && check.on.startsWith(month))
  return {
    expense,
    income,
    unlogged: checks.length ? checks.reduce((sum, check) => sum + check.gap, 0) : null,
  }
}
