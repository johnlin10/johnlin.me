'use client'

import { useEffect, useMemo, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { createClient } from '@/app/lib/supabase/client'
import {
  deleteEntry,
  getFinanceData,
  saveEntry,
  type FinanceData,
} from '@/app/lib/supabase/finance'
import {
  accountGroups,
  accountStates,
  type Account,
  type Entry,
  type EntryKind,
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
  date: string
  note: string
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
    initial ?? { accounts: [], categories: [], entries: [] },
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
    })
  }

  const openEdit = (entry: Entry) =>
    setForm({
      id: entry.id,
      kind: entry.kind,
      amount: String(entry.amount),
      from: entry.from_account_id ?? '',
      to: entry.to_account_id ?? '',
      category: entry.category_id ?? '',
      date: entry.occurred_on ?? today,
      note: entry.note ?? '',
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
    })
  }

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
    if (!form.date) return toast.error(t('form.dateRequired'))

    setSaving(true)
    try {
      await saveEntry(
        supabase,
        {
          kind: form.kind,
          amount,
          occurred_on: form.date,
          from_account_id: from || null,
          to_account_id: to || null,
          category_id:
            (form.kind === 'income' || form.kind === 'expense') && form.category
              ? form.category
              : null,
          note: (form.kind !== 'balance' && form.note.trim()) || null,
          planned: false,
        },
        form.id,
      )
      const fresh = await getFinanceData(supabase)
      setData(fresh)
      setForm(null)
      if (form.kind === 'balance') {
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
      render: (entry) =>
        format.dateTime(new Date(`${entry.occurred_on}T12:00:00+08:00`), {
          month: 'numeric',
          day: 'numeric',
        }),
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
        {t('accounts.check')}
      </Button>
    </li>
  )

  const isFlow = form && (form.kind === 'income' || form.kind === 'expense')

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
        </section>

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
          title={form?.id ? t('form.editTitle') : t('form.newTitle')}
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
                  form.kind === 'balance' && form.to && !form.id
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

              <Input
                label={t('form.date')}
                type="date"
                value={form.date}
                onChange={(date) => setForm({ ...form, date })}
                required
              />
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
