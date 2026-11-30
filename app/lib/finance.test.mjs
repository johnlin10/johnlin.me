// node --test app/lib/finance.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountGroups, accountStates, dailyAverage, runway, startingCheck } from './finance.ts'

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
