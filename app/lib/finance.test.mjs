// node --test app/lib/finance.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  accountGroups,
  accountStates,
  colorMap,
  layoutLabels,
  dailyAverage,
  dueRecurring,
  monthSummary,
  occurrences,
  staleAccounts,
  runway,
  startingCheck,
  suggestAllocation,
} from './finance.ts'

let seq = 0
const entry = (kind, occurred_on, amount, from, to, extra = {}) => ({
  id: `e${++seq}`,
  kind,
  occurred_on,
  amount,
  from_account_id: from ?? null,
  to_account_id: to ?? null,
  category_id: null,
  note: null,
  planned: false,
  source_id: null,
  recurring_id: null,
  created_at: `2026-12-01T00:00:${String(seq).padStart(2, '0')}Z`,
  ...extra,
})

test('校正之間沒記到的差額，就是規劃書的例子', () => {
  const states = accountStates([
    entry('balance', '2026-12-15', 6200, null, 'main'),
    entry('expense', '2026-12-05', 3000, 'main'),
    entry('balance', '2026-12-01', 12650, null, 'main'),
  ])
  const main = states.get('main')
  assert.equal(main.balance, 6200)
  assert.equal(main.checkedOn, '2026-12-15')
  assert.deepEqual(
    main.checks.map(({ since, on, gap }) => ({ since, on, gap })),
    [
      { since: null, on: '2026-12-01', gap: -12650 },
      { since: '2026-12-01', on: '2026-12-15', gap: 3450 },
    ],
  )
})

test('轉帳兩邊都動，校正之後的流動接著算，預計的不算', () => {
  const states = accountStates([
    entry('income', '2026-11-30', 46560, null, 'tc'),
    entry('transfer', '2026-11-30', 34515, 'tc', 'main'),
    entry('expense', '2026-11-30', 15, 'tc'),
    entry('balance', '2026-12-01', 34000, null, 'main'),
    entry('expense', '2026-12-02', 500, 'main'),
    entry('income', null, 20000, null, 'tc', { planned: true }),
  ])
  assert.equal(states.get('tc').balance, 46560 - 34515 - 15)
  assert.equal(states.get('main').balance, 33500)
  assert.equal(states.get('main').checks[0].gap, 515)
})

test('同一天照輸入先後：校正之後才記的支出算在校正後', () => {
  const states = accountStates([
    entry('balance', '2026-12-10', 5000, null, 'main'),
    entry('expense', '2026-12-10', 300, 'main'),
  ])
  assert.equal(states.get('main').balance, 4700)
  assert.equal(states.get('main').checks[0].gap, -5000)
})

test('子帳戶接在主帳戶後面，封存的不列', () => {
  const account = (id, sort_order, parent_id = null, archived_at = null) => ({
    id,
    name: id,
    parent_id,
    role: null,
    sort_order,
    archived_at,
  })
  const groups = accountGroups([
    account('cross', 1, 'esun'),
    account('esun', 1),
    account('tc', 0),
    account('old', 2, null, '2026-01-01'),
    account('orphan', 3, 'old'),
  ])
  assert.deepEqual(
    groups.map((g) => [g.parent.id, g.children.map((c) => c.id)]),
    [
      ['tc', []],
      ['esun', ['cross']],
      ['orphan', []],
    ],
  )
})

test('起始餘額：從現在的實際餘額反推，排在第一筆紀錄前一天', () => {
  const entries = [
    entry('transfer', '2026-11-30', 34530, 'tc', 'esun'),
    entry('expense', '2026-11-30', 15, 'esun'),
    entry('transfer', '2026-11-30', 27500, 'esun', 'cross'),
    entry('expense', '2026-11-30', 220, 'esun'),
    entry('expense', '2026-11-30', 297, 'esun'),
    entry('income', null, 20000, null, 'esun', { planned: true }),
  ]
  assert.deepEqual(startingCheck(entries, 'esun', 6635, '2026-12-01'), {
    occurred_on: '2026-11-29',
    amount: 137,
  })
  assert.deepEqual(startingCheck(entries, 'cash', 115, '2026-12-01'), {
    occurred_on: '2026-12-01',
    amount: 115,
  })
})

const role = (id, r) => ({ id, name: id, parent_id: null, role: r, sort_order: 0, archived_at: null })

test('一天平均只看日常帳戶 60 天內的校正，各帳戶加總', () => {
  const accounts = [role('main', 'spending'), role('cash', 'spending'), role('tc', null)]
  const entries = [
    entry('balance', '2026-08-01', 99999, null, 'main'),
    entry('balance', '2026-12-01', 12650, null, 'main'),
    entry('expense', '2026-12-05', 3000, 'main'),
    entry('balance', '2026-12-15', 6200, null, 'main'),
    entry('balance', '2026-12-01', 1000, null, 'cash'),
    entry('balance', '2026-12-11', 500, null, 'cash'),
    entry('balance', '2026-12-01', 5000, null, 'tc'),
    entry('balance', '2026-12-11', 0, null, 'tc'),
  ]
  // main 只算 12/01→12/15：3450 / 14；cash 500 / 10
  const none = new Set()
  const avg = dailyAverage(accounts, accountStates(entries), entries, none, '2026-12-15')
  assert.equal(avg, 3450 / 14 + 50)
  const one = entries.slice(5, 6)
  assert.equal(dailyAverage(accounts, accountStates(one), one, none, '2026-12-15'), null)
})

test('標了算進日常的分類，記下來的支出也算進一天平均', () => {
  const accounts = [role('main', 'spending')]
  const entries = [
    entry('balance', '2026-12-01', 5000, null, 'main'),
    entry('expense', '2026-12-03', 300, 'main', null, { category_id: 'food' }),
    entry('expense', '2026-12-04', 2000, 'main', null, { category_id: 'guitar' }),
    entry('expense', '2026-12-12', 999, 'main', null, { category_id: 'food' }),
    entry('balance', '2026-12-11', 2000, null, 'main'),
  ]
  // 沒記到 5000 − 300 − 2000 − 2000 = 700，加上記下的飲食 300；12/12 那筆在這段之後
  const avg = dailyAverage(accounts, accountStates(entries), entries, new Set(['food']), '2026-12-15')
  assert.equal(avg, 100)
})

test('撐到哪天：扣掉預計支出，差多少、該轉多少', () => {
  const accounts = [role('main', 'spending'), role('cross', 'reserve')]
  const base = [
    entry('balance', '2026-12-01', 3000, null, 'main'),
    entry('balance', '2026-12-11', 2000, null, 'main'),
    entry('balance', '2026-12-11', 3000, null, 'cross'),
    entry('expense', '2026-12-20', 500, 'main', null, { planned: true }),
    entry('income', '2027-01-10', 16000, null, 'main', { planned: true }),
    entry('income', null, 20000, null, 'main', { planned: true }),
  ]
  // 一天 100；日常剩 1500 → 15 天，加後援 4500 → 45 天；到 1/10 要 30 天 = 3000
  const r = runway(accounts, [], base, '2026-12-11')
  assert.equal(r.daily, 100)
  assert.equal(r.spendingUntil, '2026-12-26')
  assert.equal(r.allUntil, '2027-01-25')
  assert.equal(r.next.amount, 16000)
  assert.equal(r.undated, 20000)
  assert.equal(r.short, 0)
  assert.equal(r.transfer, 1500)

  const poor = runway(accounts, [], [...base, entry('expense', '2026-12-11', 2500, 'cross')], '2026-12-11')
  assert.equal(poor.short, 1000)
  assert.equal(poor.transfer, 0)
  assert.equal(runway(accounts, [], base.slice(1), '2026-12-11').spendingUntil, null)
})

const fixed = (id, amount, day, extra = {}) => ({
  id,
  name: id,
  amount,
  account_id: 'tc',
  category_id: null,
  cycle: 'monthly',
  day,
  month: null,
  archived_at: null,
  created_at: '2026-01-01T00:00:00Z',
  ...extra,
})

test('扣款日：沒有那天就算月底，每年的只在那個月', () => {
  assert.deepEqual(occurrences(fixed('a', 1, 31), '2027-01-15', '2027-04-30'), [
    '2027-01-31',
    '2027-02-28',
    '2027-03-31',
    '2027-04-30',
  ])
  assert.deepEqual(
    occurrences(fixed('y', 1, 10, { cycle: 'yearly', month: 3 }), '2026-01-01', '2027-12-31'),
    ['2026-03-10', '2027-03-10'],
  )
})

test('到期的固定支出：這期記過就消失，提早記也算，建立前的不算', () => {
  const items = [
    fixed('phone', 599, 5),
    fixed('music', 300, 10),
    fixed('new', 100, 1, { created_at: '2026-12-03T00:00:00Z' }),
  ]
  const entries = [
    entry('expense', '2026-11-05', 599, 'tc', null, { recurring_id: 'phone' }),
    entry('expense', '2026-12-04', 300, 'tc', null, { recurring_id: 'music' }),
  ]
  assert.deepEqual(
    dueRecurring(items, entries, '2026-12-11').map(({ item, on }) => [item.id, on]),
    [['phone', '2026-12-05']],
  )
})

test('分配：固定支出、日常照天數、其他跟上次一樣，扣掉已經有的', () => {
  const accounts = [
    role('tc', null),
    role('main', 'spending'),
    role('pocket', 'spending'),
    role('camera', null),
    role('cross', 'reserve'),
  ]
  const income = entry('income', '2026-11-30', 41000, null, 'tc')
  const entries = [
    entry('income', '2026-10-31', 1000, null, 'tc', { id: 'oct' }),
    entry('transfer', '2026-10-31', 1000, 'tc', 'camera', { source_id: 'oct' }),
    entry('balance', '2026-11-20', 4700, null, 'main'),
    entry('balance', '2026-11-30', 1200, null, 'main'),
    entry('expense', null, 3000, 'main', null, { planned: true }),
    entry('income', '2026-12-31', 16000, null, 'tc', { planned: true }),
    income,
  ]
  const since = { created_at: '2026-11-25T00:00:00Z' }
  const recurring = [fixed('phone', 599, 5, since), fixed('music', 300, 20, since)]
  const plan = suggestAllocation(accounts, [], recurring, entries, income, '2026-11-30')
  // 一個月後 12/30 比下次進帳 12/31 早
  assert.equal(plan.until, '2026-12-30')
  assert.equal(plan.days, 30)
  assert.equal(plan.daily, 350)
  assert.deepEqual(
    plan.rows.map((r) => [r.account.id, r.amount, r.reserve]),
    [
      ['camera', 1000, false],
      ['cross', 0, true],
      ['main', 350 * 30 + 3000 - 1200, false],
      ['pocket', 0, false],
      // 899 多留一成進位到百元
      ['tc', 1000, false],
    ],
  )
})


test('月合計：支出、進帳、校正算出的沒記到花費', () => {
  const entries = [
    entry('balance', '2026-11-25', 5000, null, 'main'),
    entry('expense', '2026-12-02', 1000, 'main'),
    entry('income', '2026-12-03', 300, null, 'main'),
    entry('transfer', '2026-12-03', 999, 'main', 'cross'),
    entry('expense', '2026-12-20', 50, 'main', null, { planned: true }),
    entry('balance', '2026-12-10', 2000, null, 'main'),
  ]
  const summary = monthSummary(entries, accountStates(entries), '2026-12')
  assert.deepEqual(summary, { expense: 1000, income: 300, unlogged: 5000 - 1000 + 300 - 999 - 2000 })
  assert.equal(monthSummary(entries, accountStates(entries), '2026-11').unlogged, null)
})

test('沒選顏色的依順序從色票配，選了的照用', () => {
  const colors = colorMap([
    { id: 'a', color: null },
    { id: 'b', color: '#123456' },
    { id: 'c', color: null },
  ])
  assert.equal(colors.get('a'), '#e8964c')
  assert.equal(colors.get('b'), '#123456')
  assert.equal(colors.get('c'), '#9fb36b')
})

test('時間軸標籤：離得遠的同一層，擠在一起的分層，引線不穿過別的標籤', () => {
  // 12/31、1/2、1/3 三個節點只差幾天，加上最左的今天、最右的 2/27
  const placed = layoutLabels(
    [
      { at: 0, width: 70 },
      { at: 365, width: 110 },
      { at: 390, width: 100 },
      { at: 402, width: 100 },
      { at: 1072, width: 120 },
    ],
    1072,
  )
  assert.deepEqual(
    placed.map((p) => p.lane),
    [0, 2, 1, 0, 0],
  )
  // 最右邊放不下，改成往左展開
  assert.deepEqual(placed[4], { left: 952, lane: 0, end: true })
})

test('時間軸標籤：節點落在別的標籤底下也排得完，同層不重疊', () => {
  const placed = layoutLabels(
    [
      { at: 0, width: 70 },
      { at: 0, width: 70 },
      { at: 20, width: 70 },
    ],
    1000,
  )
  assert.equal(new Set(placed.map((p) => p.lane)).size, 3)
})
