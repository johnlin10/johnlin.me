'use client'

import { useEffect, useMemo, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { createClient } from '@/app/lib/supabase/client'
import { insertEntries, type FinanceData } from '@/app/lib/supabase/finance'
import { accountGroups, colorMap, suggestAllocation, type AllocationRow } from '@/app/lib/finance'
import PageHeader from '@/app/components/admin/PageHeader/PageHeader'
import Button from '@/app/components/admin/Button/Button'
import { useToast } from '@/app/components/admin/Toast/ToastProvider'
import Donut from '../../Donut'
import style from '../../finance.module.scss'

/**
 * 分配一筆進帳：每個帳戶撥多少，送出後產生待轉帳。後援帳戶拿剩下的。
 * @param props.id 進帳的紀錄 id
 * @param props.initial 全部資料；伺服器端沒抓到是 null
 */
export default function Allocate({ id, initial }: { id: string; initial: FinanceData | null }) {
  const t = useTranslations('ToolsPage.finance')
  const format = useFormatter()
  const toast = useToast()
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const data = initial ?? { accounts: [], categories: [], recurring: [], entries: [] }
  const income = data.entries.find((e) => e.id === id && e.kind === 'income' && !e.planned)
  // 建議只在進來時算一次，之後由你改
  const [plan] = useState(
    () =>
      income &&
      suggestAllocation(data.accounts, data.categories, data.recurring, data.entries, income, today),
  )
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(plan?.rows.map((row) => [row.account.id, String(row.amount)]) ?? []),
  )
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!initial) toast.error(t('loadError'))
  }, [])

  const money = (amount: number) => format.number(amount)
  const shortDate = (date: string) =>
    format.dateTime(new Date(`${date}T12:00:00+08:00`), { month: 'numeric', day: 'numeric' })
  const back = { href: '/finance', label: t('settings.back') }

  if (!income || !plan) {
    return (
      <div className={style.page}>
        <div className={style.container}>
          <PageHeader title={t('allocate.title')} back={back} />
          <section className={style.panel}>
            <div className={style.empty}>
              <p>{t('allocate.notFound')}</p>
            </div>
          </section>
        </div>
      </div>
    )
  }

  const already = data.entries.some((e) => e.source_id === id)
  const accountColors = colorMap(accountGroups(data.accounts).flatMap(({ parent, children }) => [parent, ...children]))
  const incomeName =
    income.note ||
    data.categories.find((c) => c.id === income.category_id)?.name ||
    t('kinds.income')
  const reserveRow = plan.rows.find((row) => row.reserve)
  const valueOf = (row: AllocationRow) => Math.max(0, Math.floor(Number(amounts[row.account.id]) || 0))
  const assigned = plan.rows
    .filter((row) => !row.reserve)
    .reduce((sum, row) => sum + valueOf(row), 0)
  const left = income.amount - assigned
  const amountOf = (row: AllocationRow) => (row.reserve ? Math.max(0, left) : valueOf(row))
  const transferCount = plan.rows.filter(
    (row) => row.account.id !== income.to_account_id && amountOf(row) > 0,
  ).length

  const basis = (row: AllocationRow) => {
    if (row.reserve) return [t('allocate.basis.reserve')]
    const parts: string[] = []
    if (row.recurring) parts.push(t('allocate.basis.recurring', { amount: money(row.recurring) }))
    if (row.living) {
      parts.push(
        plan.daily && plan.daily > 0
          ? t('allocate.basis.spending', {
              daily: money(Math.round(plan.daily)),
              days: plan.days,
            })
          : t('allocate.basis.noAverage'),
      )
    }
    if (row.planned) parts.push(t('allocate.basis.planned', { amount: money(row.planned) }))
    const need = row.recurring + row.spending + row.planned
    if (need > 0 && row.have > 0) parts.push(t('allocate.basis.have', { amount: money(row.have) }))
    if (need === 0 && !row.living && row.last !== null) {
      parts.push(t('allocate.basis.last', { amount: money(row.last) }))
    }
    return parts.length ? parts : [t('allocate.basis.none')]
  }

  const submit = async () => {
    if (left < 0) return
    const transfers = plan.rows
      .filter((row) => row.account.id !== income.to_account_id && amountOf(row) > 0)
      .map((row) => ({
        kind: 'transfer' as const,
        occurred_on: today,
        amount: amountOf(row),
        from_account_id: income.to_account_id,
        to_account_id: row.account.id,
        category_id: null,
        note: null,
        planned: true,
        source_id: income.id,
        recurring_id: null,
      }))
    if (!transfers.length) return toast.error(t('allocate.nothing'))
    setSaving(true)
    try {
      await insertEntries(supabase, transfers)
      toast.success(t('allocate.saved', { count: transfers.length }))
      router.push('/finance')
    } catch {
      toast.error(t('saveError'))
      setSaving(false)
    }
  }

  return (
    <div className={style.page}>
      <div className={style.container}>
        <PageHeader title={t('allocate.title')} back={back} />

        <div className={style.hero}>
          <div className={style.heroMain}>
            <span className={style.eyebrow}>{incomeName}</span>
            <span className={style.heroValue}>{money(income.amount)}</span>
            <span className={style.meta}>
              {t('allocate.received', {
                date: shortDate(income.occurred_on!),
                account: data.accounts.find((a) => a.id === income.to_account_id)?.name ?? '',
              })}
            </span>
          </div>
        </div>

        <div className={style.allocationSummary}>
          <Donut
            size={112}
            segments={plan.rows.map((row) => ({
              key: row.account.id,
              value: amountOf(row),
              color: accountColors.get(row.account.id)!,
            }))}
          />
          <p className={style.hint}>
            {t('allocate.period', { date: shortDate(plan.until), days: plan.days })}
            {plan.daily && plan.daily > 0
              ? ` · ${t('runway.daily', { amount: money(Math.round(plan.daily)) })}`
              : ''}
          </p>
        </div>
        {already && <p className={style.runwayAlert}>{t('allocate.already')}</p>}

        <section className={style.card}>
          <ul className={style.ruled}>
            {plan.rows.map((row) => (
              <li
                key={row.account.id}
                className={style.allocation}
                data-child={row.account.parent_id ? true : undefined}
              >
                <span
                  className={style.swatch}
                  style={{ background: accountColors.get(row.account.id) }}
                  aria-hidden="true"
                />
                <div className={style.rowText}>
                  <span className={style.allocationName}>
                    {row.account.name}
                    {row.account.id === income.to_account_id && (
                      <span className={style.role}>{t('allocate.keep')}</span>
                    )}
                    {row.reserve && <span className={style.role}>{t('roles.reserve')}</span>}
                  </span>
                  <span className={style.meta}>{basis(row).join(' · ')}</span>
                </div>
                {row.reserve ? (
                  <span className={style.balance} data-negative={left < 0 || undefined}>
                    {money(left)}
                  </span>
                ) : (
                  <input
                    className={style.allocationInput}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    aria-label={row.account.name}
                    value={amounts[row.account.id]}
                    onChange={(e) => setAmounts({ ...amounts, [row.account.id]: e.target.value })}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
        {!reserveRow && left > 0 && (
          <p className={style.hint}>{t('allocate.leftover', { amount: money(left) })}</p>
        )}
        {left < 0 && (
          <p className={style.runwayAlert}>{t('allocate.over', { amount: money(-left) })}</p>
        )}
        <div className={style.formActions}>
          <span className={`${style.hint} ${style.deleteButton}`}>
            {t('allocate.note', { count: transferCount })}
          </span>
          <Button variant="secondary" onClick={() => router.push('/finance')}>
            {t('cancel')}
          </Button>
          <Button onClick={submit} disabled={saving || left < 0 || already}>
            {t('allocate.submit')}
          </Button>
        </div>
      </div>
    </div>
  )
}
