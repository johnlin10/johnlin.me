'use client'

import { useEffect, useMemo, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Link, useRouter } from '@/i18n/navigation'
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
  byOccurrence,
  categoryOrder,
  colorMap,
  dueRecurring,
  monthSummary,
  runway,
  staleAccounts,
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
import Icon from '@/app/components/Icon/Icon'
import { useToast } from '@/app/components/admin/Toast/ToastProvider'
import { useConfirm } from '@/app/components/admin/ConfirmDialog/ConfirmDialog'
import Donut from './Donut'
import Timeline, { type TimelineNode } from './Timeline'
import style from './finance.module.scss'

const KINDS: EntryKind[] = ['expense', 'income', 'transfer']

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

type Todo = {
  key: string
  tone: 'danger' | 'neutral' | 'check' | 'planned'
  tag: string
  title: string
  meta: string
  amount?: string
  actions: { label: string; run: () => void; primary?: boolean }[]
  onOpen?: () => void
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
 * 財務總覽：摘要、待辦、帳戶、紀錄。首屏資料由 page.tsx 在伺服器端抓好帶進來。
 * @param props.initial 全部資料；伺服器端沒抓到是 null
 */
export default function FinanceTool({ initial }: { initial: FinanceData | null }) {
  const t = useTranslations('ToolsPage.finance')
  const format = useFormatter()
  const toast = useToast()
  const confirm = useConfirm()
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const [data, setData] = useState<FinanceData>(
    initial ?? { accounts: [], categories: [], recurring: [], entries: [] },
  )
  const [form, setForm] = useState<EntryForm | null>(null)
  const [sheet, setSheet] = useState<string | null>(null)
  const [checkAmount, setCheckAmount] = useState('')
  const [saving, setSaving] = useState(false)
  const today = taipeiToday()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [filter, setFilter] = useState('')

  useEffect(() => {
    if (!initial) toast.error(t('loadError'))
  }, [])

  const states = useMemo(() => accountStates(data.entries), [data.entries])
  const groups = useMemo(() => accountGroups(data.accounts), [data.accounts])
  const ordered = groups.flatMap(({ parent, children }) => [parent, ...children])
  const accountName = new Map(data.accounts.map((account) => [account.id, account.name]))
  const categoryName = new Map(data.categories.map((category) => [category.id, category.name]))
  const gaps = new Map(
    [...states.values()].flatMap((state) => state.checks.map((check) => [check.id, check] as const)),
  )

  const accountOptions = groups.flatMap(({ parent, children }) => [
    { value: parent.id, label: parent.name },
    ...children.map((child) => ({ value: child.id, label: `　${child.name}` })),
  ])
  const balanceOf = (id: string) => states.get(id)?.balance ?? 0
  const money = (amount: number) => format.number(amount)
  const shortDate = (date: string) =>
    format.dateTime(new Date(`${date}T12:00:00+08:00`), { month: 'numeric', day: 'numeric' })

  const load = async () => setData(await getFinanceData(supabase))

  //* 記一筆

  const blankForm = (kind: EntryKind, account?: string): EntryForm => {
    const spending = ordered.find((a) => a.role === 'spending')
    const fallback = account ?? spending?.id ?? accountOptions[0]?.value ?? ''
    return {
      kind,
      amount: '',
      from: kind === 'income' ? '' : fallback,
      to: kind === 'income' ? fallback : '',
      category: '',
      date: today,
      note: '',
      planned: false,
      source_id: null,
      recurring_id: null,
    }
  }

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

  const openEdit = (entry: Entry) => {
    setSheet(null)
    setForm(formOf(entry))
  }

  // 預計的改成已發生：日期還沒到或未定就改成今天
  const settle = (entry: Entry) =>
    setForm({
      ...formOf(entry),
      planned: false,
      date: entry.occurred_on && entry.occurred_on <= today ? entry.occurred_on : today,
    })

  // 到期的固定支出：帶入設定的金額，每期不一樣的再改
  const payRecurring = (item: Recurring, on: string) =>
    setForm({
      ...blankForm('expense', item.account_id),
      amount: String(item.amount),
      category: item.category_id ?? '',
      date: on,
      note: item.name,
      recurring_id: item.id,
    })

  // 換種類時，帳戶盡量沿用：支出只有「從」，進帳只有「到」
  const changeKind = (kind: EntryKind) => {
    if (!form) return
    const account = form.from || form.to
    setForm({
      ...form,
      kind,
      from: kind === 'income' ? '' : account,
      to: kind === 'income' ? account : kind === 'transfer' ? form.to : '',
      category: kind === form.kind ? form.category : '',
      planned: kind !== 'transfer' && form.planned,
      date: form.date || (kind === 'income' && form.planned ? '' : today),
    })
  }

  const save = async (allocate = false) => {
    if (!form) return
    const amount = Number(form.amount)
    const min = form.kind === 'balance' ? 0 : 1
    if (!form.amount.trim() || !Number.isInteger(amount) || amount < min) {
      return toast.error(t('form.amountInvalid'))
    }
    const from = form.kind === 'expense' || form.kind === 'transfer' ? form.from : ''
    const to = form.kind === 'expense' ? '' : form.to
    if (
      (form.kind !== 'income' && form.kind !== 'balance' && !from) ||
      (form.kind !== 'expense' && !to)
    ) {
      return toast.error(t('form.accountRequired'))
    }
    if (form.kind === 'transfer' && from === to) return toast.error(t('form.sameAccount'))
    const planned = form.planned && form.kind !== 'balance'
    if (!form.date && !(planned && form.kind === 'income')) {
      return toast.error(t('form.dateRequired'))
    }

    setSaving(true)
    try {
      const id = await saveEntry(
        supabase,
        {
          kind: form.kind,
          amount,
          occurred_on: form.date || null,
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
      if (allocate) return router.push(`/finance/allocate/${id}`)
      await load()
      setForm(null)
      toast.success(t('saved'))
    } catch {
      toast.error(t('saveError'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!form?.id) return
    const ok = await confirm({ title: t('deleteTitle'), message: t('deleteMessage'), danger: true })
    if (!ok) return
    try {
      await deleteEntry(supabase, form.id)
      setForm(null)
      await load()
    } catch {
      toast.error(t('deleteError'))
    }
  }

  //* 帳戶面板與校正

  const openAccount = (id: string) => {
    setCheckAmount('')
    setSheet(id)
  }
  const sheetAccount = data.accounts.find((a) => a.id === sheet)
  const sheetState = sheet ? states.get(sheet) : undefined
  // 從沒校正過的帳戶，校正就是設定起始餘額
  const isStart = !!sheet && !sheetState?.checks.length

  const gapText = (gap: number) =>
    gap > 0
      ? t('gap.spent', { amount: money(gap) })
      : gap < 0
        ? t('gap.extra', { amount: money(-gap) })
        : t('gap.none')

  const saveCheck = async () => {
    if (!sheet) return
    const amount = Number(checkAmount)
    if (!checkAmount.trim() || !Number.isInteger(amount) || amount < 0) {
      return toast.error(t('form.amountInvalid'))
    }
    const start = isStart ? startingCheck(data.entries, sheet, amount, today) : null
    if (start && start.amount < 0) {
      return toast.error(t('sheet.startNegative', { amount: money(start.amount) }))
    }
    setSaving(true)
    try {
      await saveEntry(supabase, {
        kind: 'balance',
        amount: start?.amount ?? amount,
        occurred_on: start?.occurred_on ?? today,
        from_account_id: null,
        to_account_id: sheet,
        category_id: null,
        note: null,
        planned: false,
        source_id: null,
        recurring_id: null,
        })
      const fresh = await getFinanceData(supabase)
      setData(fresh)
      setCheckAmount('')
      if (start) {
        toast.success(
          t('sheet.startSaved', { date: shortDate(start.occurred_on), amount: money(start.amount) }),
        )
      } else {
        // 差額要等重新讀回來，拿到真正的順序才算得準
        const check = accountStates(fresh.entries)
          .get(sheet)
          ?.checks.findLast((c) => c.on === today)
        toast.success(check?.since ? gapText(check.gap) : t('checked'))
      }
    } catch {
      toast.error(t('saveError'))
    } finally {
      setSaving(false)
    }
  }

  //* 待辦

  const settleTransfers = async (ids: string[]) => {
    try {
      await settleEntries(supabase, ids, today)
      await load()
      toast.success(t('saved'))
    } catch {
      toast.error(t('saveError'))
    }
  }


  //* 顯示用

  const checkedText = (id: string) => {
    const on = states.get(id)?.checkedOn
    if (!on) return t('accounts.never')
    const days = daysBetween(on, today)
    return days === 0 ? t('accounts.checkedToday') : t('accounts.checkedAgo', { days })
  }

  const accountsOf = (entry: Entry) =>
    [entry.from_account_id, entry.to_account_id]
      .filter((id): id is string => !!id)
      .map((id) => accountName.get(id))
      .join(' → ')

  const titleOf = (entry: Entry) => {
    if (entry.kind === 'balance') {
      return gaps.get(entry.id)?.since ? t('kinds.balance') : t('gap.first')
    }
    if (entry.kind === 'transfer') return accountsOf(entry)
    return (
      entry.note ||
      (entry.category_id && categoryName.get(entry.category_id)) ||
      t(`kinds.${entry.kind}`)
    )
  }

  const metaOf = (entry: Entry) => {
    if (entry.kind === 'balance') {
      const check = gaps.get(entry.id)
      return [check?.since && gapText(check.gap), accountsOf(entry)].filter(Boolean).join(' · ')
    }
    if (entry.kind === 'transfer') return entry.note ?? ''
    return [entry.note && entry.category_id && categoryName.get(entry.category_id), accountsOf(entry)]
      .filter(Boolean)
      .join(' · ')
  }

  // 看單一帳戶時，轉帳也分得出進出
  const signedAmount = (entry: Entry, account = filter) => {
    if (entry.kind === 'balance') return `= ${money(entry.amount)}`
    const out = account ? entry.from_account_id === account : entry.kind === 'expense'
    const into = account ? entry.to_account_id === account : entry.kind === 'income'
    return `${out ? '−' : into ? '+' : ''}${money(entry.amount)}`
  }

  const spendingAccounts = ordered.filter((a) => a.role === 'spending')
  const reserveAccounts = ordered.filter((a) => a.role === 'reserve')
  const sumOf = (accounts: Account[]) => accounts.reduce((sum, a) => sum + balanceOf(a.id), 0)
  const plan = runway(data.accounts, data.categories, data.entries, today)
  const hasDaily = !!plan.daily && plan.daily > 0
  const accountColors = colorMap(ordered)
  const categoryColors = colorMap(categoryOrder(data.categories))
  // 轉帳和校正沒有分類，色點留空心
  const categoryColor = (entry: Entry) =>
    (entry.category_id && categoryColors.get(entry.category_id)) || 'transparent'

  //* 時間軸：今天、預計進帳、日常撐到哪天、加上後援撐到哪天；最少看 30 天、最多 120 天
  const timelineNodes: TimelineNode[] = [
    { key: 'today', date: today, label: t('timeline.today', { date: shortDate(today) }), tone: 'muted' },
    ...data.entries
      .filter((e) => e.planned && e.kind === 'income' && e.occurred_on && e.occurred_on >= today)
      .sort((a, b) => a.occurred_on!.localeCompare(b.occurred_on!))
      .slice(0, 4)
      .map(
        (e): TimelineNode => ({
          key: e.id,
          date: e.occurred_on!,
          label: `${titleOf(e)} ${shortDate(e.occurred_on!)}`,
          tone: 'income',
        }),
      ),
    ...(hasDaily
      ? [
          {
            key: 'spending',
            date: plan.spendingUntil!,
            label: t('timeline.spending', { date: shortDate(plan.spendingUntil!) }),
            tone: 'accent' as const,
          },
        ]
      : []),
    ...(hasDaily && reserveAccounts.length > 0 && plan.allUntil !== plan.spendingUntil
      ? [
          {
            key: 'all',
            date: plan.allUntil!,
            label: t('timeline.all', { date: shortDate(plan.allUntil!) }),
            tone: 'muted' as const,
          },
        ]
      : []),
  ]
  const latest = timelineNodes.reduce((max, node) => (node.date > max ? node.date : max), today)
  const timelineEnd = [shiftDate(today, 30), latest, shiftDate(today, 120)].sort()[1]
  const runwayNotes = [
    !hasDaily && { text: t('runway.noAverage') },
    plan.undated > 0 && { text: t('runway.undated', { amount: money(plan.undated) }) },
    plan.short > 0 && { text: t('runway.short', { amount: money(plan.short) }), alert: true },
    plan.transfer > 0 && { text: t('runway.transfer', { amount: money(plan.transfer) }) },
  ].filter((note): note is { text: string; alert?: boolean } => !!note)

  const planned = data.entries.filter((e) => e.planned)
  const transfers = planned.filter((e) => e.kind === 'transfer')
  const todos: Todo[] = [
    ...transfers.map(
      (entry): Todo => ({
        key: entry.id,
        tone: 'neutral',
        tag: t('todo.transfer'),
        title: accountsOf(entry),
        meta: entry.note ?? (entry.source_id ? t('todo.fromAllocation') : ''),
        amount: money(entry.amount),
        actions: [{ label: t('todo.transferred'), run: () => settleTransfers([entry.id]) }],
        onOpen: () => openEdit(entry),
      }),
    ),
    ...dueRecurring(data.recurring, data.entries, today).map(
      ({ item, on }): Todo => ({
        key: `due-${item.id}`,
        tone: 'danger',
        tag: t('todo.due'),
        title: item.name,
        meta: `${shortDate(on)} · ${accountName.get(item.account_id) ?? ''}`,
        amount: money(item.amount),
        actions: [{ label: t('todo.paid'), run: () => payRecurring(item, on) }],
      }),
    ),
    ...staleAccounts(data.accounts, states, today).map(
      ({ account, days }): Todo => ({
        key: `check-${account.id}`,
        tone: 'check',
        tag: t('todo.check'),
        title: account.name,
        meta: days === null ? t('accounts.never') : t('todo.stale', { days }),
        actions: [{ label: t('todo.check'), run: () => openAccount(account.id) }],
      }),
    ),
    ...planned
      .filter((e) => e.kind !== 'transfer')
      .sort(
        (a, b) =>
          (a.occurred_on ?? '9999').localeCompare(b.occurred_on ?? '9999') ||
          a.created_at.localeCompare(b.created_at),
      )
      .map(
        (entry): Todo => ({
          key: entry.id,
          tone: 'planned',
          tag: t('todo.planned'),
          title: titleOf(entry),
          meta: `${entry.occurred_on ? shortDate(entry.occurred_on) : t('todo.undated')} · ${accountsOf(entry)}`,
          amount: signedAmount(entry, ''),
          actions: [
            {
              label: entry.kind === 'income' ? t('todo.arrived') : t('todo.spent'),
              run: () => settle(entry),
            },
          ],
          onOpen: () => openEdit(entry),
        }),
      ),
  ]

  const rows = data.entries
    .filter(
      (entry) =>
        !entry.planned &&
        entry.occurred_on?.startsWith(month) &&
        (!filter || entry.from_account_id === filter || entry.to_account_id === filter),
    )
    .sort((a, b) => byOccurrence(b, a))
  const days = [...new Set(rows.map((entry) => entry.occurred_on!))].map((date) => {
    const dayRows = rows.filter((entry) => entry.occurred_on === date)
    const net = dayRows.reduce(
      (sum, e) => sum + (e.kind === 'income' ? e.amount : e.kind === 'expense' ? -e.amount : 0),
      0,
    )
    return { date, rows: dayRows, net }
  })
  const summary = monthSummary(data.entries, states, month)

  const isFlow = form && (form.kind === 'income' || form.kind === 'expense')
  // 已入帳、還沒分配過的進帳才能分配
  const canAllocate =
    form?.kind === 'income' &&
    !form.planned &&
    !data.entries.some((entry) => form.id && entry.source_id === form.id)
  const recent = sheet
    ? data.entries
        .filter((e) => !e.planned && (e.from_account_id === sheet || e.to_account_id === sheet))
        .sort((a, b) => byOccurrence(b, a))
        .slice(0, 6)
    : []

  const fullDate = (date: string) =>
    format.dateTime(new Date(`${date}T12:00:00+08:00`), {
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
    })

  return (
    <div className={style.page}>
      <div className={style.container}>
        <PageHeader
          title={t('title')}
          subtitle={format.dateTime(new Date(`${today}T12:00:00+08:00`), {
            month: 'long',
            day: 'numeric',
            weekday: 'short',
          })}
          action={
            <div className={style.headerActions}>
              <Link href="/finance/settings" className={style.settingsLink}>
                <Icon name="gear" size="xs" />
                {t('settingsLink')}
              </Link>
              {accountOptions.length > 0 && (
                <Button onClick={() => setForm(blankForm('expense'))}>{t('new')}</Button>
              )}
            </div>
          }
        />

        {groups.length === 0 ? (
          <section className={style.panel}>
            <div className={style.empty}>
              <p>{t('accounts.empty')}</p>
            </div>
          </section>
        ) : (
          <section className={style.summary} aria-label={t('summary.label')}>
            <div className={style.hero}>
              <div className={style.heroMain}>
                <span className={style.eyebrow}>{t('summary.available')}</span>
                <span className={style.heroValue}>{money(sumOf(spendingAccounts))}</span>
                <span className={style.meta}>
                  {[
                    t('summary.spendingCount', { count: spendingAccounts.length }),
                    hasDaily && t('runway.daily', { amount: money(Math.round(plan.daily!)) }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className={style.heroSide}>
                <span className={style.eyebrow}>{t('summary.reserve')}</span>
                <span className={style.heroSideValue}>{money(sumOf(reserveAccounts))}</span>
                <span className={style.meta}>
                  {reserveAccounts.map((a) => a.name).join('、') || t('summary.noReserve')}
                </span>
              </div>
              <div className={style.heroSide}>
                <span className={style.eyebrow}>{t('summary.next')}</span>
                <span className={style.heroSideValue}>
                  {plan.next ? shortDate(plan.next.occurred_on!) : '—'}
                </span>
                <span className={style.meta}>
                  {plan.next
                    ? `${titleOf(plan.next)} ${money(plan.next.amount)}`
                    : t('summary.noNext')}
                </span>
              </div>
            </div>
            {timelineNodes.length > 1 && (
              <Timeline
                from={today}
                to={timelineEnd}
                spendingUntil={plan.spendingUntil}
                allUntil={reserveAccounts.length > 0 ? plan.allUntil : plan.spendingUntil}
                nodes={timelineNodes}
                monthLabel={(date) =>
                  format.dateTime(new Date(`${date}T12:00:00+08:00`), { month: 'short' })
                }
              />
            )}
            {runwayNotes.length > 0 && (
              <div className={style.runway}>
                {runwayNotes.map((note) => (
                  <p key={note.text} className={note.alert ? style.runwayAlert : undefined}>
                    {note.text}
                  </p>
                ))}
              </div>
            )}
          </section>
        )}

        <div className={style.layout}>
          <div className={style.main}>
            <section className={style.card}>
              <header className={style.panelHeader}>
                <h2 className={style.panelTitle}>
                  {t('todo.title')}
                  {todos.length > 0 && <span className={style.count}>{todos.length}</span>}
                </h2>
                {transfers.length > 1 && (
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() => settleTransfers(transfers.map((e) => e.id))}
                  >
                    {t('todo.allTransferred')}
                  </Button>
                )}
              </header>
              {todos.length === 0 ? (
                <p className={style.hint}>{t('todo.empty')}</p>
              ) : (
                <ul className={style.ruled}>
                  {todos.map((todo) => (
                    <li key={todo.key} className={style.todo}>
                      <span className={style.todoDot} data-tone={todo.tone} aria-hidden="true" />
                      {todo.onOpen ? (
                        <button type="button" className={style.rowText} onClick={todo.onOpen}>
                          <span>{todo.title}</span>
                          <span className={style.meta}>{[todo.tag, todo.meta].filter(Boolean).join(' · ')}</span>
                        </button>
                      ) : (
                        <span className={style.rowText}>
                          <span>{todo.title}</span>
                          <span className={style.meta}>{[todo.tag, todo.meta].filter(Boolean).join(' · ')}</span>
                        </span>
                      )}
                      <span className={style.figure}>{todo.amount}</span>
                      <span className={style.todoActions}>
                        {todo.actions.map((action) => (
                          <Button
                            key={action.label}
                            size="small"
                            variant={action.primary ? 'primary' : 'secondary'}
                            onClick={action.run}
                          >
                            {action.label}
                          </Button>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={style.records}>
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
              <dl className={style.stats}>
                <div>
                  <dt>{t('entries.expense')}</dt>
                  <dd>{money(summary.expense)}</dd>
                </div>
                <div>
                  <dt>{t('entries.income')}</dt>
                  <dd data-kind="income">{money(summary.income)}</dd>
                </div>
                <div>
                  <dt>{t('entries.unlogged')}</dt>
                  <dd data-muted={summary.unlogged === null || undefined}>
                    {summary.unlogged === null ? t('entries.noUnlogged') : money(summary.unlogged)}
                  </dd>
                </div>
              </dl>
              {days.length === 0 ? (
                <p className={style.hint}>{t('entries.empty')}</p>
              ) : (
                days.map((day) => (
                  <div key={day.date}>
                    <h3 className={style.day}>
                      <span>{fullDate(day.date)}</span>
                      {day.net !== 0 && <span>{`${day.net > 0 ? '+' : '−'}${money(Math.abs(day.net))}`}</span>}
                    </h3>
                    <ul className={style.plain}>
                      {day.rows.map((entry) => (
                        <li key={entry.id}>
                          <button
                            type="button"
                            className={style.entry}
                            data-kind={entry.kind}
                            onClick={() => openEdit(entry)}
                          >
                            <span className={style.rowText}>
                              <span className={style.entryTitle}>{titleOf(entry)}</span>
                              <span className={style.meta}>
                                <span
                                  className={style.dot}
                                  style={{ background: categoryColor(entry) }}
                                  aria-hidden="true"
                                />
                                {metaOf(entry)}
                              </span>
                            </span>
                            <span className={style.amount} data-kind={entry.kind}>
                              {signedAmount(entry)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </section>
          </div>

          {groups.length > 0 && (
            <section className={`${style.card} ${style.side}`}>
              <header className={style.panelHeader}>
                <h2 className={style.panelTitle}>{t('accounts.title')}</h2>
              </header>
              <Donut
                size={168}
                segments={ordered.map((account) => ({
                  key: account.id,
                  value: balanceOf(account.id),
                  color: accountColors.get(account.id)!,
                }))}
              >
                <span className={style.meta}>{t('accounts.total')}</span>
                <span className={style.donutValue}>{money(sumOf(ordered))}</span>
              </Donut>
              <ul className={style.ruled}>
                {ordered.map((account) => (
                  <li key={account.id}>
                    <button
                      type="button"
                      className={style.accountRow}
                      data-child={
                        (account.parent_id && accountName.has(account.parent_id)) || undefined
                      }
                      onClick={() => openAccount(account.id)}
                    >
                      <span
                        className={style.swatch}
                        style={{ background: accountColors.get(account.id) }}
                        aria-hidden="true"
                      />
                      <span className={style.rowText}>
                        <span>{account.name}</span>
                        <span className={style.meta}>
                          {[account.role && t(`roles.${account.role}`), checkedText(account.id)]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <span className={style.balance}>{money(balanceOf(account.id))}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <Modal
          isOpen={!!sheetAccount}
          onClose={() => setSheet(null)}
          title={sheetAccount?.name ?? ''}
        >
          {sheetAccount && (
            <div className={style.form}>
              <div>
                <div className={style.sheetBalance}>{money(balanceOf(sheetAccount.id))}</div>
                <div className={style.meta}>
                  {[
                    sheetAccount.role && t(`roles.${sheetAccount.role}`),
                    sheetState?.checkedOn
                      ? t('sheet.lastCheck', { date: shortDate(sheetState.checkedOn) })
                      : t('accounts.never'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <div className={style.checkBox}>
                <Input
                  label={isStart ? t('sheet.start') : t('sheet.balance')}
                  type="number"
                  value={checkAmount}
                  onChange={setCheckAmount}
                  helper={
                    isStart
                      ? t('sheet.startHelper')
                      : t('sheet.balanceHelper', { amount: money(balanceOf(sheetAccount.id)) })
                  }
                />
                <Button onClick={saveCheck} disabled={saving}>
                  {isStart ? t('sheet.setStart') : t('sheet.check')}
                </Button>
              </div>
              {recent.length > 0 && (
                <div>
                  <h3 className={style.day}>{t('sheet.recent')}</h3>
                  <ul className={style.list}>
                    {recent.map((entry) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          className={style.entry}
                          onClick={() => openEdit(entry)}
                        >
                          <span className={style.rowText}>
                            <span className={style.entryTitle}>{titleOf(entry)}</span>
                            <span className={style.meta}>{shortDate(entry.occurred_on!)}</span>
                          </span>
                          <span className={style.amount} data-kind={entry.kind}>
                            {signedAmount(entry, sheetAccount.id)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className={style.formActions}>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setFilter(sheetAccount.id)
                    setSheet(null)
                  }}
                >
                  {t('sheet.allEntries')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSheet(null)
                    setForm(blankForm('expense', sheetAccount.id))
                  }}
                >
                  {t('new')}
                </Button>
              </div>
            </div>
          )}
        </Modal>

        <Modal
          isOpen={form !== null}
          onClose={() => setForm(null)}
          title={
            form?.kind === 'balance'
              ? t('form.checkTitle')
              : form?.id
                ? t('form.editTitle')
                : t('form.newTitle')
          }
        >
          {form && (
            <div className={style.form}>
              {form.kind !== 'balance' && (
                <div className={style.segment} role="radiogroup" aria-label={t('form.kind')}>
                  {KINDS.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      role="radio"
                      aria-checked={form.kind === kind}
                      className={style.segmentItem}
                      onClick={() => changeKind(kind)}
                    >
                      {t(`kinds.${kind}`)}
                    </button>
                  ))}
                </div>
              )}

              <Input
                label={form.kind === 'balance' ? t('sheet.balance') : t('form.amount')}
                type="number"
                value={form.amount}
                onChange={(amount) => setForm({ ...form, amount })}
                required
              />

              <div className={style.fieldRow}>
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
                          (c) => c.kind === form.kind && (!c.archived_at || c.id === form.category),
                        )
                        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
                        .map((c) => ({ value: c.id, label: c.name }))}
                      placeholder={t('form.noCategory')}
                    />
                  </div>
                )}
              </div>

              <div className={style.field}>
                <span className={style.fieldLabel}>{t('form.date')}</span>
                <div className={style.chips}>
                  {[0, -1, -2].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      className={style.chip}
                      aria-pressed={!form.planned && form.date === shiftDate(today, delta)}
                      onClick={() =>
                        setForm({ ...form, planned: false, date: shiftDate(today, delta) })
                      }
                    >
                      {t(`form.days.${-delta}`)}
                    </button>
                  ))}
                  {form.kind !== 'balance' && (
                    <button
                      type="button"
                      className={style.chip}
                      data-dashed
                      aria-pressed={form.planned}
                      onClick={() =>
                        setForm({ ...form, planned: !form.planned, date: form.date || today })
                      }
                    >
                      {t('form.planned')}
                    </button>
                  )}
                  {form.planned && form.kind === 'income' && (
                    <button
                      type="button"
                      className={style.chip}
                      data-dashed
                      aria-pressed={!form.date}
                      onClick={() => setForm({ ...form, date: form.date ? '' : today })}
                    >
                      {t('form.undated')}
                    </button>
                  )}
                </div>
                {(form.date || !form.planned) && (
                  <Input
                    type="date"
                    value={form.date}
                    onChange={(date) => setForm({ ...form, date })}
                  />
                )}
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
                {canAllocate && (
                  <Button variant="secondary" onClick={() => save(true)} disabled={saving}>
                    {t('form.saveAndAllocate')}
                  </Button>
                )}
                <Button onClick={() => save()} disabled={saving}>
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
