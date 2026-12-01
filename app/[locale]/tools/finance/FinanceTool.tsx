'use client'

import { useEffect, useMemo, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { createClient } from '@/app/lib/supabase/client'
import {
  deleteEntry,
  getFinanceData,
  saveEntry,
  settleEntries,
  type FinanceData,
} from '@/app/lib/supabase/finance'
import {
  accountGroups,
  accountStates,
  dueRecurring,
  runway,
  startingCheck,
  type Account,
  type Entry,
  type EntryKind,
  type Recurring,
} from '@/app/lib/finance'
import { shiftDate } from '@/app/lib/overview'
import PageHeader from '@/app/components/admin/PageHeader/PageHeader'
import Button from '@/app/components/admin/Button/Button'
import Input from '@/app/components/admin/Input/Input'
import Modal from '@/app/components/admin/Modal/Modal'
import DropdownSelect from '@/app/components/admin/Selector/DropdownSelect'
import DataTable, { type DataTableColumn } from '@/app/components/admin/DataTable/DataTable'
import Icon from '@/app/components/Icon/Icon'
import { useToast } from '@/app/components/admin/Toast/ToastProvider'
import { useConfirm } from '@/app/components/admin/ConfirmDialog/ConfirmDialog'
import style from './finance.module.scss'

const KINDS: EntryKind[] = ['expense', 'income', 'transfer', 'balance']

type EntryForm = {
  id?: string
  kind: EntryKind
  amount: string
  from: string
  to: string
  category: string
  /** 空字串代表日期未定，只有預計進帳可以 */
  date: string
  note: string
  planned: boolean
  source_id: string | null
  recurring_id: string | null
}

/**
 * 台北時間的今天。
 * @returns YYYY-MM-DD
 */
function taipeiToday(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
}

/**
 * 前後移動月份。
 * @param month YYYY-MM
 * @param delta 移動幾個月
 * @returns YYYY-MM
 */
function shiftMonth(month: string, delta: number): string {
  const [year, m] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, m - 1 + delta, 1))
  return date.toISOString().slice(0, 7)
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
 * 財務總覽：帳戶餘額、校正、記一筆、紀錄列表。首屏資料由 page.tsx 在伺服器端抓好帶進來。
 * @param props.initial 全部資料；伺服器端沒抓到是 null
 */
export default function FinanceTool({ initial }: { initial: FinanceData | null }) {
  const t = useTranslations('ToolsPage.finance')
  const format = useFormatter()
  const toast = useToast()
  const confirm = useConfirm()
  const supabase = useMemo(() => createClient(), [])
  const [data, setData] = useState<FinanceData>(
    initial ?? { accounts: [], categories: [], recurring: [], entries: [] },
  )
  const [form, setForm] = useState<EntryForm | null>(null)
  const [saving, setSaving] = useState(false)
  const today = taipeiToday()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [filter, setFilter] = useState('')

  useEffect(() => {
    if (!initial) toast.error(t('loadError'))
  }, [])

  const states = useMemo(() => accountStates(data.entries), [data.entries])
  const groups = useMemo(() => accountGroups(data.accounts), [data.accounts])
  const accountName = useMemo(
    () => new Map(data.accounts.map((account) => [account.id, account.name])),
    [data.accounts],
  )
  const categoryName = useMemo(
    () => new Map(data.categories.map((category) => [category.id, category.name])),
    [data.categories],
  )
  const gaps = useMemo(
    () =>
      new Map(
        [...states.values()].flatMap((state) =>
          state.checks.map((check) => [check.id, check] as const),
        ),
      ),
    [states],
  )

  const accountOptions = groups.flatMap(({ parent, children }) => [
    { value: parent.id, label: parent.name },
    ...children.map((child) => ({ value: child.id, label: `　${child.name}` })),
  ])
  const balanceOf = (id: string) => states.get(id)?.balance ?? 0
  const money = (amount: number) => format.number(amount)

  const load = async () => setData(await getFinanceData(supabase))

  const openNew = (kind: EntryKind = 'expense', account?: Account) => {
    const spending = data.accounts.find((a) => a.role === 'spending' && !a.archived_at)
    const fallback = account?.id ?? spending?.id ?? accountOptions[0]?.value ?? ''
    setForm({
      kind,
      amount: '',
      from: kind === 'expense' || kind === 'transfer' ? fallback : '',
      to: kind === 'expense' ? '' : fallback,
      category: '',
      date: today,
      note: '',
      planned: false,
      source_id: null,
      recurring_id: null,
    })
  }

  // 到期的固定支出按「已扣款」：帶入設定的金額，電信費這種每月不一樣的再改
  const payRecurring = (item: Recurring, on: string) =>
    setForm({
      kind: 'expense',
      amount: String(item.amount),
      from: item.account_id,
      to: '',
      category: item.category_id ?? '',
      date: on,
      note: item.name,
      planned: false,
      source_id: null,
      recurring_id: item.id,
    })

  const formOf = (entry: Entry): EntryForm => ({
      id: entry.id,
      kind: entry.kind,
      amount: String(entry.amount),
      from: entry.from_account_id ?? '',
      to: entry.to_account_id ?? '',
      category: entry.category_id ?? '',
      date: entry.occurred_on ?? '',
      note: entry.note ?? '',
      planned: entry.planned,
      source_id: entry.source_id,
      recurring_id: entry.recurring_id,
    })

  const openEdit = (entry: Entry) => setForm(formOf(entry))

  // 預計的改成已發生：日期還沒到或未定就改成今天
  const settle = (entry: Entry) =>
    setForm({
      ...formOf(entry),
      planned: false,
      date: entry.occurred_on && entry.occurred_on <= today ? entry.occurred_on : today,
    })

  // 換種類時，帳戶盡量沿用：支出只有「從」，進帳和校正只有「到」
  const changeKind = (kind: EntryKind) => {
    if (!form) return
    const account = form.from || form.to
    setForm({
      ...form,
      kind,
      from: kind === 'expense' || kind === 'transfer' ? account : '',
      to: kind === 'expense' ? '' : kind === 'transfer' ? form.to : account,
      category: kind === form.kind ? form.category : '',
      planned: (kind === 'income' || kind === 'expense') && form.planned,
      date: form.date || (kind === 'income' && form.planned ? '' : today),
    })
  }

  // 從沒校正過的帳戶，校正就是設定起始餘額
  const isStart =
    !!form && form.kind === 'balance' && !form.id && !!form.to && !states.get(form.to)?.checks.length

  const save = async () => {
    if (!form) return
    const amount = Number(form.amount)
    const min = form.kind === 'balance' ? 0 : 1
    if (!form.amount.trim() || !Number.isInteger(amount) || amount < min) {
      return toast.error(t('form.amountInvalid'))
    }
    const from = form.kind === 'expense' || form.kind === 'transfer' ? form.from : ''
    const to = form.kind === 'expense' ? '' : form.to
    if ((form.kind !== 'income' && form.kind !== 'balance' && !from) || (form.kind !== 'expense' && !to)) {
      return toast.error(t('form.accountRequired'))
    }
    if (form.kind === 'transfer' && from === to) return toast.error(t('form.sameAccount'))
    const planned = form.planned && (form.kind === 'income' || form.kind === 'expense')
    if (!form.date && !isStart && !(planned && form.kind === 'income')) {
      return toast.error(t('form.dateRequired'))
    }
    const start = isStart ? startingCheck(data.entries, to, amount, today) : null
    if (start && start.amount < 0) {
      return toast.error(t('form.startNegative', { amount: money(start.amount) }))
    }

    setSaving(true)
    try {
      await saveEntry(
        supabase,
        {
          kind: form.kind,
          amount: start?.amount ?? amount,
          occurred_on: start?.occurred_on ?? (form.date || null),
          from_account_id: from || null,
          to_account_id: to || null,
          category_id:
            (form.kind === 'income' || form.kind === 'expense') && form.category
              ? form.category
              : null,
          note: (form.kind !== 'balance' && form.note.trim()) || null,
          planned,
          source_id: form.kind === 'transfer' ? form.source_id : null,
          recurring_id: form.kind === 'expense' ? form.recurring_id : null,
        },
        form.id,
      )
      const fresh = await getFinanceData(supabase)
      setData(fresh)
      setForm(null)
      if (start) {
        toast.success(
          t('startSaved', { date: shortDate(start.occurred_on), amount: money(start.amount) }),
        )
      } else if (form.kind === 'balance') {
        // 新校正的差額要等重新讀回來，拿到真正的順序才算得準
        const checks = accountStates(fresh.entries).get(to)?.checks ?? []
        const check = form.id
          ? checks.find((c) => c.id === form.id)
          : checks.findLast((c) => c.on === form.date)
        toast.success(check?.since ? gapText(check.gap) : t('checked'))
      } else {
        toast.success(t('saved'))
      }
    } catch {
      toast.error(t('saveError'))
    } finally {
      setSaving(false)
    }
  }

  // 轉帳沒什麼好改的，轉好直接勾掉，日期記今天
  const settleTransfers = async (ids: string[]) => {
    try {
      await settleEntries(supabase, ids, today)
      await load()
      toast.success(t('saved'))
    } catch {
      toast.error(t('saveError'))
    }
  }

  const remove = async () => {
    if (!form?.id) return
    const ok = await confirm({
      title: t('deleteTitle'),
      message: t('deleteMessage'),
      danger: true,
    })
    if (!ok) return
    try {
      await deleteEntry(supabase, form.id)
      setForm(null)
      await load()
    } catch {
      toast.error(t('deleteError'))
    }
  }

  const shortDate = (date: string) =>
    format.dateTime(new Date(`${date}T12:00:00+08:00`), { month: 'numeric', day: 'numeric' })

  const gapText = (gap: number) =>
    gap > 0
      ? t('gap.spent', { amount: money(gap) })
      : gap < 0
        ? t('gap.extra', { amount: money(-gap) })
        : t('gap.none')

  const checkedText = (id: string) => {
    const on = states.get(id)?.checkedOn
    if (!on) return t('accounts.never')
    const days = daysBetween(on, today)
    return days === 0 ? t('accounts.checkedToday') : t('accounts.checkedAgo', { days })
  }

  const describe = (entry: Entry) => {
    if (entry.kind === 'balance') {
      const check = gaps.get(entry.id)
      return check?.since ? gapText(check.gap) : t('gap.first')
    }
    return [entry.category_id && categoryName.get(entry.category_id), entry.note]
      .filter(Boolean)
      .join(' · ')
  }

  const accountsOf = (entry: Entry) =>
    [entry.from_account_id, entry.to_account_id]
      .filter((id): id is string => !!id)
      .map((id) => accountName.get(id))
      .join(' → ')

  // 看單一帳戶時，轉帳也分得出進出
  const signedAmount = (entry: Entry) => {
    if (entry.kind === 'balance') return `= ${money(entry.amount)}`
    const out = filter ? entry.from_account_id === filter : entry.kind === 'expense'
    const into = filter ? entry.to_account_id === filter : entry.kind === 'income'
    return `${out ? '−' : into ? '+' : ''}${money(entry.amount)}`
  }

  const rows = data.entries.filter(
    (entry) =>
      !entry.planned &&
      entry.occurred_on?.startsWith(month) &&
      (!filter || entry.from_account_id === filter || entry.to_account_id === filter),
  )

  const columns: DataTableColumn<Entry>[] = [
    {
      key: 'date',
      header: t('table.date'),
      render: (entry) => shortDate(entry.occurred_on!),
    },
    { key: 'kind', header: t('table.kind'), render: (entry) => t(`kinds.${entry.kind}`) },
    {
      key: 'detail',
      header: t('table.detail'),
      truncate: true,
      maxWidth: '16rem',
      render: (entry) => <span title={describe(entry)}>{describe(entry)}</span>,
    },
    { key: 'accounts', header: t('table.accounts'), render: accountsOf },
    {
      key: 'amount',
      header: t('table.amount'),
      className: style.amountCell,
      render: (entry) => (
        <span className={style.amount} data-kind={entry.kind}>
          {signedAmount(entry)}
        </span>
      ),
    },
  ]

  const accountRow = (account: Account, child = false) => (
    <li key={account.id} className={style.account} data-child={child || undefined}>
      <div className={style.accountName}>
        <span>{account.name}</span>
        <span className={style.accountMeta}>
          {account.role && <span className={style.role}>{t(`roles.${account.role}`)}</span>}
          {checkedText(account.id)}
        </span>
      </div>
      <span className={style.balance}>{money(balanceOf(account.id))}</span>
      <Button size="small" variant="secondary" onClick={() => openNew('balance', account)}>
        {states.get(account.id)?.checks.length ? t('accounts.check') : t('accounts.start')}
      </Button>
    </li>
  )

  const isFlow = form && (form.kind === 'income' || form.kind === 'expense')
  const hasSpending = data.accounts.some((a) => a.role === 'spending' && !a.archived_at)
  const plan = runway(data.accounts, data.categories, data.entries, today)
  const due = dueRecurring(data.recurring, data.entries, today)
  const pendingTransfers = data.entries.filter((e) => e.planned && e.kind === 'transfer')
  const allocated = new Set(data.entries.map((e) => e.source_id).filter(Boolean))
  const upcoming = data.entries
    .filter((entry) => entry.planned)
    .sort(
      (a, b) =>
        (a.occurred_on ?? '9999').localeCompare(b.occurred_on ?? '9999') ||
        a.created_at.localeCompare(b.created_at),
    )

  return (
    <div className={style.page}>
      <div className={style.container}>
        <PageHeader
          title={t('title')}
          subtitle={t('subtitle')}
          action={
            accountOptions.length > 0 && <Button onClick={() => openNew()}>{t('new')}</Button>
          }
        />

        <section className={style.panel}>
          <header className={style.panelHeader}>
            <h2 className={style.panelTitle}>{t('accounts.title')}</h2>
            <Link href="/finance/settings" className={style.settingsLink}>
              <Icon name="gear" size="xs" />
              {t('settingsLink')}
            </Link>
          </header>
          {groups.length === 0 ? (
            <div className={style.empty}>
              <p>{t('accounts.empty')}</p>
            </div>
          ) : (
            <ul className={style.accounts}>
              {groups.map(({ parent, children }) => [
                accountRow(parent),
                ...children.map((child) => accountRow(child, true)),
                children.length > 0 && (
                  <li key={`${parent.id}-total`} className={style.total}>
                    <span>{t('accounts.total', { name: parent.name })}</span>
                    <span className={style.balance}>
                      {money([parent, ...children].reduce((sum, a) => sum + balanceOf(a.id), 0))}
                    </span>
                  </li>
                ),
              ])}
            </ul>
          )}
          {hasSpending && (
            <div className={style.runway} data-short={plan.short > 0 || undefined}>
              {plan.daily && plan.daily > 0 ? (
                <>
                  <p>
                    {t('runway.daily', { amount: money(Math.round(plan.daily)) })} ·{' '}
                    {t('runway.spending', { date: shortDate(plan.spendingUntil!) })} ·{' '}
                    {t('runway.all', { date: shortDate(plan.allUntil!) })}
                  </p>
                  {plan.short > 0 && (
                    <p className={style.runwayAlert}>
                      {t('runway.short', { amount: money(plan.short) })}
                    </p>
                  )}
                  {plan.transfer > 0 && (
                    <p>{t('runway.transfer', { amount: money(plan.transfer) })}</p>
                  )}
                </>
              ) : (
                <p>{t('runway.noAverage')}</p>
              )}
              {plan.next && (
                <p>
                  {t('runway.next', {
                    date: shortDate(plan.next.occurred_on!),
                    amount: money(plan.next.amount),
                  })}
                </p>
              )}
              {plan.undated > 0 && <p>{t('runway.undated', { amount: money(plan.undated) })}</p>}
            </div>
          )}
        </section>

        {(upcoming.length > 0 || due.length > 0) && (
          <section className={style.panel}>
            <header className={style.panelHeader}>
              <h2 className={style.panelTitle}>{t('upcoming.title')}</h2>
              {pendingTransfers.length > 1 && (
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => settleTransfers(pendingTransfers.map((e) => e.id))}
                >
                  {t('upcoming.allTransferred')}
                </Button>
              )}
            </header>
            <ul className={style.accounts}>
              {due.map(({ item, on }) => (
                <li key={item.id} className={style.account}>
                  <div className={style.accountName}>
                    <span>{item.name}</span>
                    <span className={style.accountMeta}>
                      {t('upcoming.due', { date: shortDate(on) })} · {accountName.get(item.account_id)}
                    </span>
                  </div>
                  <span className={style.amount} data-kind="expense">
                    −{money(item.amount)}
                  </span>
                  <Button size="small" variant="secondary" onClick={() => payRecurring(item, on)}>
                    {t('upcoming.paid')}
                  </Button>
                </li>
              ))}
              {upcoming.map((entry) => (
                <li key={entry.id} className={style.account}>
                  <button type="button" className={style.upcoming} onClick={() => openEdit(entry)}>
                    <span>{describe(entry) || t(`kinds.${entry.kind}`)}</span>
                    <span className={style.accountMeta}>
                      {entry.occurred_on ? shortDate(entry.occurred_on) : t('upcoming.undated')} ·{' '}
                      {accountsOf(entry)}
                    </span>
                  </button>
                  <span className={style.amount} data-kind={entry.kind}>
                    {signedAmount(entry)}
                  </span>
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                      entry.kind === 'transfer' ? settleTransfers([entry.id]) : settle(entry)
                    }
                  >
                    {entry.kind === 'transfer' ? t('upcoming.transferred') : t('upcoming.settle')}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={style.panel}>
          <header className={style.panelHeader}>
            <h2 className={style.panelTitle}>{t('entries.title')}</h2>
            <div className={style.monthNav}>
              <button
                type="button"
                className={style.iconButton}
                aria-label={t('entries.prev')}
                onClick={() => setMonth(shiftMonth(month, -1))}
              >
                <Icon name="arrow-left" size="xs" />
              </button>
              <span className={style.month}>
                {format.dateTime(new Date(`${month}-15T12:00:00+08:00`), {
                  year: 'numeric',
                  month: 'long',
                })}
              </span>
              <button
                type="button"
                className={style.iconButton}
                aria-label={t('entries.next')}
                onClick={() => setMonth(shiftMonth(month, 1))}
              >
                <Icon name="arrow-right" size="xs" />
              </button>
            </div>
            <div className={style.filter}>
              <DropdownSelect
                value={filter}
                onChange={setFilter}
                options={accountOptions}
                placeholder={t('entries.allAccounts')}
                compact
              />
            </div>
          </header>
          {rows.length === 0 ? (
            <div className={style.empty}>
              <p>{t('entries.empty')}</p>
            </div>
          ) : (
            <DataTable columns={columns} data={rows} rowKey={(entry) => entry.id} onRowClick={openEdit} />
          )}
        </section>

        <Modal
          isOpen={form !== null}
          onClose={() => setForm(null)}
          title={
            isStart ? t('form.startTitle') : form?.id ? t('form.editTitle') : t('form.newTitle')
          }
        >
          {form && (
            <div className={style.form}>
              <div className={style.kinds} role="radiogroup" aria-label={t('table.kind')}>
                {KINDS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    role="radio"
                    aria-checked={form.kind === kind}
                    className={style.kind}
                    onClick={() => changeKind(kind)}
                  >
                    {t(`kinds.${kind}`)}
                  </button>
                ))}
              </div>

              <Input
                label={form.kind === 'balance' ? t('form.balance') : t('form.amount')}
                type="number"
                value={form.amount}
                onChange={(amount) => setForm({ ...form, amount })}
                helper={
                  isStart
                    ? t('form.startHelper')
                    : form.kind === 'balance' && form.to && !form.id
                      ? t('form.balanceHelper', { amount: money(balanceOf(form.to)) })
                      : undefined
                }
                required
              />

              {(form.kind === 'expense' || form.kind === 'transfer') && (
                <div className={style.field}>
                  <span className={style.fieldLabel}>{t('form.from')}</span>
                  <DropdownSelect
                    value={form.from}
                    onChange={(from) => setForm({ ...form, from })}
                    options={accountOptions}
                    placeholder={t('form.pickAccount')}
                    clearable={false}
                  />
                </div>
              )}
              {form.kind !== 'expense' && (
                <div className={style.field}>
                  <span className={style.fieldLabel}>
                    {form.kind === 'balance' ? t('form.account') : t('form.to')}
                  </span>
                  <DropdownSelect
                    value={form.to}
                    onChange={(to) => setForm({ ...form, to })}
                    options={accountOptions}
                    placeholder={t('form.pickAccount')}
                    clearable={false}
                  />
                </div>
              )}
              {isFlow && (
                <div className={style.field}>
                  <span className={style.fieldLabel}>{t('form.category')}</span>
                  <DropdownSelect
                    value={form.category}
                    onChange={(category) => setForm({ ...form, category })}
                    options={data.categories
                      .filter(
                        (c) =>
                          c.kind === form.kind && (!c.archived_at || c.id === form.category),
                      )
                      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
                      .map((c) => ({ value: c.id, label: c.name }))}
                    placeholder={t('form.noCategory')}
                  />
                </div>
              )}

              {isFlow && (
                <div className={style.kinds}>
                  <button
                    type="button"
                    className={style.kind}
                    aria-pressed={form.planned}
                    onClick={() =>
                      setForm({ ...form, planned: !form.planned, date: form.date || today })
                    }
                  >
                    {t('form.planned')}
                  </button>
                  {form.planned && form.kind === 'income' && (
                    <button
                      type="button"
                      className={style.kind}
                      aria-pressed={!form.date}
                      onClick={() => setForm({ ...form, date: form.date ? '' : today })}
                    >
                      {t('form.undated')}
                    </button>
                  )}
                </div>
              )}

              {!isStart && (form.date || !form.planned) && (
                <>
                  <Input
                    label={t('form.date')}
                    type="date"
                    value={form.date}
                    onChange={(date) => setForm({ ...form, date })}
                    required
                  />
                  {!form.planned && (
                    <div className={style.quickDates}>
                      {[0, -1, -2].map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          className={style.kind}
                          aria-pressed={form.date === shiftDate(today, delta)}
                          onClick={() => setForm({ ...form, date: shiftDate(today, delta) })}
                        >
                          {t(`form.days.${-delta}`)}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}

              {form.kind !== 'balance' && (
                <Input
                  label={t('form.note')}
                  value={form.note}
                  onChange={(note) => setForm({ ...form, note })}
                />
              )}

              <div className={style.formActions}>
                {form.id && (
                  <Button variant="danger" onClick={remove} className={style.deleteButton}>
                    {t('delete')}
                  </Button>
                )}
                {form.id &&
                  form.kind === 'income' &&
                  !data.entries.find((e) => e.id === form.id)?.planned &&
                  !allocated.has(form.id) && (
                    <Link href={`/finance/allocate/${form.id}`} className={style.settingsLink}>
                      {t('allocate.action')}
                    </Link>
                  )}
                <Button variant="secondary" onClick={() => setForm(null)}>
                  {t('cancel')}
                </Button>
                <Button onClick={save} disabled={saving}>
                  {t('save')}
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </div>
  )
}
