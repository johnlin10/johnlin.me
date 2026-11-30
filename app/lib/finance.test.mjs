// node --test app/lib/finance.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountGroups, accountStates } from './finance.ts'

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
