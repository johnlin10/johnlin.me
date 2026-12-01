'use client'

import { useEffect, useMemo, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { createClient } from '@/app/lib/supabase/client'
import {
  getFinanceData,
  reorder,
  saveAccount,
  saveCategory,
  saveRecurring,
  setArchived,
  type FinanceData,
} from '@/app/lib/supabase/finance'
import {
  PALETTE,
  accountGroups,
  categoryOrder,
  colorMap,
  type Account,
  type AccountRole,
  type Category,
  type Recurring,
} from '@/app/lib/finance'
import PageHeader from '@/app/components/admin/PageHeader/PageHeader'
import Button from '@/app/components/admin/Button/Button'
import Icon from '@/app/components/Icon/Icon'
import Input from '@/app/components/admin/Input/Input'
import Modal from '@/app/components/admin/Modal/Modal'
import DropdownSelect from '@/app/components/admin/Selector/DropdownSelect'
import { useToast } from '@/app/components/admin/Toast/ToastProvider'
import SortableList from './SortableList'
import ApiKeys from './ApiKeys'
import style from '../finance.module.scss'

type AccountForm = {
  type: 'account'
  id?: string
  name: string
  parent: string
  role: string
  color: string
}
type CategoryForm = {
  type: 'category'
  id?: string
  name: string
  kind: Category['kind']
  daily: boolean
  color: string
}
type RecurringForm = {
  type: 'recurring'
  id?: string
  name: string
  amount: string
  account: string
  category: string
  cycle: Recurring['cycle']
  day: string
  month: string
}
type Form = AccountForm | CategoryForm | RecurringForm
type Table = 'fin_accounts' | 'fin_categories' | 'fin_recurring'

/**
 * 依排序欄位再依名稱排。
 * @param a 帳戶或分類
 * @param b 帳戶或分類
 * @returns 排序用的比較值
 */
function bySort(a: { sort_order: number; name: string }, b: { sort_order: number; name: string }) {
  return a.sort_order - b.sort_order || a.name.localeCompare(b.name)
}

/**
 * 帳戶、分類、固定支出的設定。帳戶和分類拖動排序；都不能刪，只能封存，舊紀錄才對得到名字。
 * @param props.initial 全部資料；伺服器端沒抓到是 null
 */
export default function FinanceSettings({ initial }: { initial: FinanceData | null }) {
  const t = useTranslations('ToolsPage.finance')
  const format = useFormatter()
  const toast = useToast()
  const supabase = useMemo(() => createClient(), [])
  const [data, setData] = useState<FinanceData>(
    initial ?? { accounts: [], categories: [], recurring: [], entries: [] },
  )
  const [form, setForm] = useState<Form | null>(null)
  const [showArchived, setShowArchived] = useState(false)

  useEffect(() => {
    if (!initial) toast.error(t('loadError'))
  }, [])

  const load = async () => setData(await getFinanceData(supabase))

  const accountName = new Map(data.accounts.map((account) => [account.id, account.name]))
  const categoryName = new Map(data.categories.map((category) => [category.id, category.name]))
  const groups = accountGroups(data.accounts).map(({ parent, children }) => ({
    id: parent.id,
    parent,
    children,
  }))
  const accountColors = colorMap(groups.flatMap(({ parent, children }) => [parent, ...children]))
  const categoryColors = colorMap(categoryOrder(data.categories))
  // 新的先配色票裡下一個顏色，存的時候一併寫進去
  const nextColor = (count: number) => PALETTE[count % PALETTE.length].value
  const activeCategories = (kind: Category['kind']) =>
    data.categories.filter((c) => c.kind === kind && !c.archived_at).sort(bySort)
  const recurring = data.recurring
    .filter((item) => !item.archived_at)
    .sort((a, b) => (a.month ?? 0) - (b.month ?? 0) || a.day - b.day)
  const archived: { table: Table; id: string; label: string }[] = [
    ...data.accounts
      .filter((a) => a.archived_at)
      .map((a) => ({ table: 'fin_accounts' as const, id: a.id, label: `${a.name}（${t('settings.accounts')}）` })),
    ...data.categories
      .filter((c) => c.archived_at)
      .map((c) => ({
        table: 'fin_categories' as const,
        id: c.id,
        label: `${c.name}（${t(`kinds.${c.kind}`)}）`,
      })),
    ...data.recurring
      .filter((r) => r.archived_at)
      .map((r) => ({ table: 'fin_recurring' as const, id: r.id, label: `${r.name}（${t('settings.recurring')}）` })),
  ]

  // 先在畫面上換好順序，再寫回資料庫；失敗就重新讀
  const saveOrder = async (table: 'fin_accounts' | 'fin_categories', ids: string[]) => {
    const order = new Map(ids.map((id, index) => [id, index]))
    const apply = <T extends { id: string; sort_order: number }>(rows: T[]) =>
      rows.map((row) => (order.has(row.id) ? { ...row, sort_order: order.get(row.id)! } : row))
    setData({
      ...data,
      accounts: table === 'fin_accounts' ? apply(data.accounts) : data.accounts,
      categories: table === 'fin_categories' ? apply(data.categories) : data.categories,
    })
    try {
      await reorder(supabase, table, ids)
    } catch {
      toast.error(t('saveError'))
      await load()
    }
  }

  // 帳戶拖的是一整組，子帳戶跟著主帳戶走
  const reorderGroups = (ids: string[]) =>
    saveOrder(
      'fin_accounts',
      ids.flatMap((id) => {
        const group = groups.find((g) => g.id === id)!
        return [id, ...group.children.map((child) => child.id)]
      }),
    )

  const save = async () => {
    if (!form) return
    const name = form.name.trim()
    if (!name) return toast.error(t('settings.nameRequired'))
    try {
      if (form.type === 'recurring') {
        const amount = Number(form.amount)
        const day = Number(form.day)
        const month = form.cycle === 'yearly' ? Number(form.month) : null
        if (
          !Number.isInteger(amount) ||
          amount <= 0 ||
          !Number.isInteger(day) ||
          day < 1 ||
          day > 31 ||
          (month !== null && (!Number.isInteger(month) || month < 1 || month > 12))
        ) {
          return toast.error(t('settings.recurringInvalid'))
        }
        if (!form.account) return toast.error(t('form.accountRequired'))
        await saveRecurring(
          supabase,
          {
            name,
            amount,
            account_id: form.account,
            category_id: form.category || null,
            cycle: form.cycle,
            day,
            month,
          },
          form.id,
        )
      } else if (form.type === 'account') {
        const current = data.accounts.find((a) => a.id === form.id)
        await saveAccount(
          supabase,
          {
            name,
            parent_id: form.parent || null,
            role: (form.role || null) as AccountRole | null,
            color: form.color || null,
            // 新的排最後
            sort_order: current?.sort_order ?? data.accounts.length,
          },
          form.id,
        )
      } else {
        const current = data.categories.find((c) => c.id === form.id)
        await saveCategory(
          supabase,
          {
            name,
            kind: form.kind,
            daily: form.kind === 'expense' && form.daily,
            color: form.color || null,
            sort_order: current?.sort_order ?? data.categories.length,
          },
          form.id,
        )
      }
      setForm(null)
      await load()
      toast.success(t('saved'))
    } catch {
      toast.error(t('saveError'))
    }
  }

  const toggleArchive = async (table: Table, id: string, archive: boolean) => {
    try {
      await setArchived(supabase, table, id, archive)
      setForm(null)
      await load()
    } catch {
      toast.error(t('saveError'))
    }
  }

  const editAccount = (account: Account) =>
    setForm({
      type: 'account',
      id: account.id,
      name: account.name,
      parent: account.parent_id ?? '',
      role: account.role ?? '',
      color: accountColors.get(account.id) ?? '',
    })

  const editCategory = (category: Category) =>
    setForm({
      type: 'category',
      id: category.id,
      name: category.name,
      kind: category.kind,
      daily: category.daily,
      color: categoryColors.get(category.id) ?? '',
    })

  const editRecurring = (item: Recurring) =>
    setForm({
      type: 'recurring',
      id: item.id,
      name: item.name,
      amount: String(item.amount),
      account: item.account_id,
      category: item.category_id ?? '',
      cycle: item.cycle,
      day: String(item.day),
      month: String(item.month ?? ''),
    })

  const pick = <T extends { id: string; name: string; archived_at: string | null; sort_order: number }>(
    rows: T[],
    current: string,
  ) =>
    rows
      .filter((row) => !row.archived_at || row.id === current)
      .sort(bySort)
      .map((row) => ({ value: row.id, label: row.name }))

  // 只有一層：有子帳戶的不能再掛到別人底下，上層只能選沒有上層的帳戶
  const parentOptions =
    form?.type === 'account' && !data.accounts.some((a) => a.parent_id === form.id && form.id)
      ? data.accounts
          .filter((a) => !a.parent_id && !a.archived_at && a.id !== form.id)
          .sort(bySort)
          .map((a) => ({ value: a.id, label: a.name }))
      : []

  const nameButton = (
    label: string,
    onClick: () => void,
    color: string | undefined,
    note: React.ReactNode = null,
  ) => (
    <button type="button" className={style.nameButton} onClick={onClick}>
      <span className={style.swatch} style={{ background: color }} aria-hidden="true" />
      <span>{label}</span>
      {note && <span className={style.role}>{note}</span>}
    </button>
  )

  const roleOf = (account: Account) => account.role && t(`roles.${account.role}`)

  const formTable: Table | null =
    form?.type === 'account'
      ? 'fin_accounts'
      : form?.type === 'category'
        ? 'fin_categories'
        : form?.type === 'recurring'
          ? 'fin_recurring'
          : null

  return (
    <div className={style.page}>
      <div className={style.container}>
        <PageHeader
          title={t('settings.title')}
          back={{ href: '/finance', label: t('settings.back') }}
        />

        <section className={style.settingsSection}>
          <div className={style.settingsIntro}>
            <h2 className={style.panelTitle}>{t('settings.accounts')}</h2>
            <p className={style.hint}>{t('settings.accountsHelper')}</p>
            <button
              type="button"
              className={style.addButton}
              onClick={() =>
                setForm({
                  type: 'account',
                  name: '',
                  parent: '',
                  role: '',
                  color: nextColor(accountColors.size),
                })
              }
            >
              <Icon name="plus" size="xs" />
              {t('settings.newAccount')}
            </button>
          </div>
          <div className={style.card}>
            {groups.length === 0 ? (
              <p className={style.hint}>{t('settings.noAccounts')}</p>
            ) : (
              <SortableList
                items={groups}
                onReorder={reorderGroups}
                handleLabel={(g) => t('settings.drag', { name: g.parent.name })}
                render={({ parent, children }) => (
                  <div className={style.rowText}>
                    {nameButton(parent.name, () => editAccount(parent), accountColors.get(parent.id), roleOf(parent))}
                    {children.map((child) => (
                      <div key={child.id} className={style.childRow}>
                        {nameButton(child.name, () => editAccount(child), accountColors.get(child.id), roleOf(child))}
                      </div>
                    ))}
                  </div>
                )}
              />
            )}
          </div>
        </section>

        <section className={style.settingsSection}>
          <div className={style.settingsIntro}>
            <h2 className={style.panelTitle}>{t('settings.categories')}</h2>
            <p className={style.hint}>{t('settings.categoriesHelper')}</p>
            <button
              type="button"
              className={style.addButton}
              onClick={() =>
                setForm({
                  type: 'category',
                  name: '',
                  kind: 'expense',
                  daily: false,
                  color: nextColor(categoryColors.size),
                })
              }
            >
              <Icon name="plus" size="xs" />
              {t('settings.newCategory')}
            </button>
          </div>
          <div className={`${style.card} ${style.columns}`}>
            {(['expense', 'income'] as const).map((kind) => {
              const items = activeCategories(kind)
              return (
                <div key={kind}>
                  <h3 className={style.columnTitle}>{t(`kinds.${kind}`)}</h3>
                  {items.length === 0 ? (
                    <p className={style.hint}>{t('settings.noCategories')}</p>
                  ) : (
                    <SortableList
                      items={items}
                      onReorder={(ids) => saveOrder('fin_categories', ids)}
                      handleLabel={(c) => t('settings.drag', { name: c.name })}
                      render={(category) =>
                        nameButton(
                          category.name,
                          () => editCategory(category),
                          categoryColors.get(category.id),
                          category.daily && t('settings.daily'),
                        )
                      }
                    />
                  )}
                </div>
              )
            })}
          </div>
        </section>

        <section className={style.settingsSection}>
          <div className={style.settingsIntro}>
            <h2 className={style.panelTitle}>{t('settings.recurring')}</h2>
            <p className={style.hint}>{t('settings.recurringHelper')}</p>
            <button
              type="button"
              className={style.addButton}
              onClick={() =>
                setForm({
                  type: 'recurring',
                  name: '',
                  amount: '',
                  account: '',
                  category: '',
                  cycle: 'monthly',
                  day: '',
                  month: '',
                })
              }
            >
              <Icon name="plus" size="xs" />
              {t('settings.newRecurring')}
            </button>
          </div>
          <div className={style.card}>
            {recurring.length === 0 ? (
              <p className={style.hint}>{t('settings.noRecurring')}</p>
            ) : (
              <ul className={style.ruled}>
                {recurring.map((item) => (
                  <li key={item.id}>
                    <button type="button" className={style.entry} onClick={() => editRecurring(item)}>
                      <span className={style.schedule}>
                        <span className={style.scheduleDay}>
                          {item.cycle === 'yearly' ? `${item.month}/${item.day}` : item.day}
                        </span>
                        <span className={style.meta}>{t(`settings.cycles.${item.cycle}`)}</span>
                      </span>
                      <span className={style.rowText}>
                        <span>{item.name}</span>
                        <span className={style.meta}>
                          {[
                            accountName.get(item.account_id),
                            item.category_id && categoryName.get(item.category_id),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <span className={style.figure}>{format.number(item.amount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <ApiKeys />

        {archived.length > 0 && (
          <section className={style.archived}>
            <button
              type="button"
              className={style.archivedToggle}
              aria-expanded={showArchived}
              onClick={() => setShowArchived(!showArchived)}
            >
              {showArchived
                ? t('settings.hideArchived')
                : t('settings.showArchived', { count: archived.length })}
            </button>
            {showArchived && (
              <ul className={style.list}>
                {archived.map((row) => (
                  <li key={row.id} className={style.sortRow} data-archived>
                    <span className={style.rowText}>{row.label}</span>
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => toggleArchive(row.table, row.id, false)}
                    >
                      {t('settings.unarchive')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <Modal
          isOpen={form !== null}
          onClose={() => setForm(null)}
          title={
            form?.type === 'recurring'
              ? t(form.id ? 'settings.editRecurring' : 'settings.newRecurring')
              : form?.type === 'category'
                ? t(form.id ? 'settings.editCategory' : 'settings.newCategory')
                : t(form?.id ? 'settings.editAccount' : 'settings.newAccount')
          }
        >
          {form && (
            <div className={style.form}>
              <Input
                label={t('settings.name')}
                value={form.name}
                onChange={(name) => setForm({ ...form, name })}
                required
              />
              {form.type === 'recurring' && (
                <>
                  <Input
                    label={t('form.amount')}
                    type="number"
                    value={form.amount}
                    onChange={(amount) => setForm({ ...form, amount })}
                    helper={t('settings.amountHelper')}
                    required
                  />
                  <div className={style.fieldRow}>
                    <div className={style.field}>
                      <span className={style.fieldLabel}>{t('settings.recurringAccount')}</span>
                      <DropdownSelect
                        value={form.account}
                        onChange={(account) => setForm({ ...form, account })}
                        options={pick(data.accounts, form.account)}
                        placeholder={t('form.pickAccount')}
                        clearable={false}
                      />
                    </div>
                    <div className={style.field}>
                      <span className={style.fieldLabel}>{t('form.category')}</span>
                      <DropdownSelect
                        value={form.category}
                        onChange={(category) => setForm({ ...form, category })}
                        options={pick(
                          data.categories.filter((c) => c.kind === 'expense'),
                          form.category,
                        )}
                        placeholder={t('form.noCategory')}
                      />
                    </div>
                  </div>
                  <div className={style.segment} role="radiogroup" aria-label={t('settings.cycle')}>
                    {(['monthly', 'yearly'] as const).map((cycle) => (
                      <button
                        key={cycle}
                        type="button"
                        role="radio"
                        aria-checked={form.cycle === cycle}
                        className={style.segmentItem}
                        onClick={() => setForm({ ...form, cycle })}
                      >
                        {t(`settings.cycles.${cycle}`)}
                      </button>
                    ))}
                  </div>
                  <div className={style.fieldRow}>
                    {form.cycle === 'yearly' && (
                      <Input
                        label={t('settings.month')}
                        type="number"
                        value={form.month}
                        onChange={(month) => setForm({ ...form, month })}
                        required
                      />
                    )}
                    <Input
                      label={t('settings.day')}
                      type="number"
                      value={form.day}
                      onChange={(day) => setForm({ ...form, day })}
                      helper={t('settings.dayHelper')}
                      required
                    />
                  </div>
                </>
              )}
              {form.type === 'account' && (
                <>
                  <div className={style.field}>
                    <span className={style.fieldLabel}>{t('settings.parent')}</span>
                    <DropdownSelect
                      value={form.parent}
                      onChange={(parent) => setForm({ ...form, parent })}
                      options={parentOptions}
                      placeholder={t('settings.noParent')}
                      disabled={parentOptions.length === 0}
                    />
                  </div>
                  <div className={style.field}>
                    <span className={style.fieldLabel}>{t('settings.role')}</span>
                    <DropdownSelect
                      value={form.role}
                      onChange={(role) => setForm({ ...form, role })}
                      options={(['spending', 'reserve'] as const).map((role) => ({
                        value: role,
                        label: t(`roles.${role}`),
                      }))}
                      placeholder={t('settings.noRole')}
                    />
                    <span className={style.meta}>{t('settings.roleHelper')}</span>
                  </div>
                </>
              )}
              {form.type === 'category' && (
                <>
                  <div className={style.segment} role="radiogroup" aria-label={t('settings.categoryKind')}>
                    {(['expense', 'income'] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        role="radio"
                        aria-checked={form.kind === kind}
                        className={style.segmentItem}
                        onClick={() => setForm({ ...form, kind })}
                      >
                        {t(`kinds.${kind}`)}
                      </button>
                    ))}
                  </div>
                  {form.kind === 'expense' && (
                    <div className={style.field}>
                      <div className={style.chips}>
                        <button
                          type="button"
                          className={style.chip}
                          aria-pressed={form.daily}
                          onClick={() => setForm({ ...form, daily: !form.daily })}
                        >
                          {t('settings.daily')}
                        </button>
                      </div>
                      <span className={style.meta}>{t('settings.dailyHelper')}</span>
                    </div>
                  )}
                </>
              )}
              {form.type !== 'recurring' && (
                <div className={style.field}>
                  <span className={style.fieldLabel}>
                    {t('settings.color')}
                    <span className={style.colorName}>
                      {PALETTE.find((c) => c.value === form.color) &&
                        t(`colors.${PALETTE.find((c) => c.value === form.color)!.key}`)}
                    </span>
                  </span>
                  <div className={style.palette} role="radiogroup" aria-label={t('settings.color')}>
                    {PALETTE.map((color) => (
                      <button
                        key={color.value}
                        type="button"
                        role="radio"
                        aria-checked={form.color === color.value}
                        aria-label={t(`colors.${color.key}`)}
                        className={style.paletteSwatch}
                        style={{ background: color.value, color: color.value }}
                        onClick={() => setForm({ ...form, color: color.value })}
                      >
                        {form.color === color.value && <Icon name="check" size="sm" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className={style.formActions}>
                {form.id && formTable && (
                  <Button
                    variant="ghost"
                    className={style.deleteButton}
                    onClick={() => toggleArchive(formTable, form.id!, true)}
                  >
                    {t('settings.archive')}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setForm(null)}>
                  {t('cancel')}
                </Button>
                <Button onClick={save}>{t('save')}</Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </div>
  )
}
