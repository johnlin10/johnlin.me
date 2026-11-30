'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { createClient } from '@/app/lib/supabase/client'
import {
  getFinanceData,
  saveAccount,
  saveCategory,
  setArchived,
  type FinanceData,
} from '@/app/lib/supabase/finance'
import type { Account, AccountRole, Category } from '@/app/lib/finance'
import PageHeader from '@/app/components/admin/PageHeader/PageHeader'
import Button from '@/app/components/admin/Button/Button'
import Input from '@/app/components/admin/Input/Input'
import Modal from '@/app/components/admin/Modal/Modal'
import DropdownSelect from '@/app/components/admin/Selector/DropdownSelect'
import DataTable, {
  type DataTableAction,
  type DataTableColumn,
} from '@/app/components/admin/DataTable/DataTable'
import { useToast } from '@/app/components/admin/Toast/ToastProvider'
import style from '../finance.module.scss'

type AccountForm = { type: 'account'; id?: string; name: string; parent: string; role: string; sort: string }
type CategoryForm = {
  type: 'category'
  id?: string
  name: string
  kind: Category['kind']
  daily: boolean
  sort: string
}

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
 * 帳戶和分類的設定。都不能刪，只能封存，舊紀錄才對得到名字。
 * @param props.initial 全部資料；伺服器端沒抓到是 null
 */
export default function FinanceSettings({ initial }: { initial: FinanceData | null }) {
  const t = useTranslations('ToolsPage.finance')
  const toast = useToast()
  const supabase = useMemo(() => createClient(), [])
  const [data, setData] = useState<FinanceData>(
    initial ?? { accounts: [], categories: [], entries: [] },
  )
  const [form, setForm] = useState<AccountForm | CategoryForm | null>(null)

  useEffect(() => {
    if (!initial) toast.error(t('loadError'))
  }, [])

  const load = async () => setData(await getFinanceData(supabase))

  const accounts = [...data.accounts].sort(
    (a, b) => Number(!!a.archived_at) - Number(!!b.archived_at) || bySort(a, b),
  )
  const categories = [...data.categories].sort(
    (a, b) =>
      a.kind.localeCompare(b.kind) ||
      Number(!!a.archived_at) - Number(!!b.archived_at) ||
      bySort(a, b),
  )
  const accountName = new Map(data.accounts.map((account) => [account.id, account.name]))

  const save = async () => {
    if (!form) return
    const name = form.name.trim()
    const sort = Number(form.sort || 0)
    if (!name) return toast.error(t('settings.nameRequired'))
    if (!Number.isInteger(sort)) return toast.error(t('settings.sortInvalid'))
    try {
      if (form.type === 'account') {
        await saveAccount(
          supabase,
          {
            name,
            parent_id: form.parent || null,
            role: (form.role || null) as AccountRole | null,
            sort_order: sort,
          },
          form.id,
        )
      } else {
        await saveCategory(
          supabase,
          { name, kind: form.kind, daily: form.kind === 'expense' && form.daily, sort_order: sort },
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

  const toggleArchive = async (table: 'fin_accounts' | 'fin_categories', row: Account | Category) => {
    try {
      await setArchived(supabase, table, row.id, !row.archived_at)
      await load()
    } catch {
      toast.error(t('saveError'))
    }
  }

  const archivedTag = (row: Account | Category) =>
    row.archived_at && <span className={style.accountMeta}>{t('settings.archived')}</span>

  const accountColumns: DataTableColumn<Account>[] = [
    {
      key: 'name',
      header: t('settings.name'),
      render: (account) => (
        <span className={style.accountMeta}>
          <span className={style.fieldLabel}>{account.name}</span>
          {archivedTag(account)}
        </span>
      ),
    },
    {
      key: 'parent',
      header: t('settings.parent'),
      render: (account) => (account.parent_id ? accountName.get(account.parent_id) : ''),
    },
    {
      key: 'role',
      header: t('settings.role'),
      render: (account) => (account.role ? t(`roles.${account.role}`) : ''),
    },
    { key: 'sort', header: t('settings.sort'), render: (account) => account.sort_order },
  ]

  const categoryColumns: DataTableColumn<Category>[] = [
    {
      key: 'name',
      header: t('settings.name'),
      render: (category) => (
        <span className={style.accountMeta}>
          <span className={style.fieldLabel}>{category.name}</span>
          {archivedTag(category)}
        </span>
      ),
    },
    {
      key: 'kind',
      header: t('settings.categoryKind'),
      render: (category) =>
        category.daily ? `${t(`kinds.${category.kind}`)} · ${t('settings.daily')}` : t(`kinds.${category.kind}`),
    },
    { key: 'sort', header: t('settings.sort'), render: (category) => category.sort_order },
  ]

  const archiveAction = <T extends Account | Category>(
    table: 'fin_accounts' | 'fin_categories',
  ): DataTableAction<T>[] => [
    {
      label: t('settings.archive'),
      onClick: (row) => toggleArchive(table, row),
      hidden: (row) => !!row.archived_at,
    },
    {
      label: t('settings.unarchive'),
      onClick: (row) => toggleArchive(table, row),
      hidden: (row) => !row.archived_at,
    },
  ]

  const editAccount = (account: Account) =>
    setForm({
      type: 'account',
      id: account.id,
      name: account.name,
      parent: account.parent_id ?? '',
      role: account.role ?? '',
      sort: String(account.sort_order),
    })

  const editCategory = (category: Category) =>
    setForm({
      type: 'category',
      id: category.id,
      name: category.name,
      kind: category.kind,
      daily: category.daily,
      sort: String(category.sort_order),
    })

  // 只有一層：有子帳戶的不能再掛到別人底下，上層只能選沒有上層的帳戶
  const parentOptions =
    form?.type === 'account' && !data.accounts.some((a) => a.parent_id === form.id && form.id)
      ? data.accounts
          .filter((a) => !a.parent_id && !a.archived_at && a.id !== form.id)
          .sort(bySort)
          .map((a) => ({ value: a.id, label: a.name }))
      : []

  return (
    <div className={style.page}>
      <div className={style.container}>
        <PageHeader
          title={t('settings.title')}
          subtitle={t('settings.subtitle')}
          back={{ href: '/finance', label: t('settings.back') }}
        />

        <section className={style.panel}>
          <header className={style.panelHeader}>
            <h2 className={style.panelTitle}>{t('settings.accounts')}</h2>
            <Button
              size="small"
              onClick={() =>
                setForm({ type: 'account', name: '', parent: '', role: '', sort: String(accounts.length) })
              }
            >
              {t('settings.newAccount')}
            </Button>
          </header>
          {accounts.length === 0 ? (
            <div className={style.empty}>
              <p>{t('settings.noAccounts')}</p>
            </div>
          ) : (
            <DataTable
              columns={accountColumns}
              data={accounts}
              rowKey={(account) => account.id}
              actions={archiveAction<Account>('fin_accounts')}
              actionsAs="menu"
              actionsHeader={t('settings.actions')}
              onRowClick={editAccount}
            />
          )}
        </section>

        <section className={style.panel}>
          <header className={style.panelHeader}>
            <h2 className={style.panelTitle}>{t('settings.categories')}</h2>
            <Button
              size="small"
              onClick={() =>
                setForm({
                  type: 'category',
                  name: '',
                  kind: 'expense',
                  daily: false,
                  sort: String(categories.length),
                })
              }
            >
              {t('settings.newCategory')}
            </Button>
          </header>
          {categories.length === 0 ? (
            <div className={style.empty}>
              <p>{t('settings.noCategories')}</p>
            </div>
          ) : (
            <DataTable
              columns={categoryColumns}
              data={categories}
              rowKey={(category) => category.id}
              actions={archiveAction<Category>('fin_categories')}
              actionsAs="menu"
              actionsHeader={t('settings.actions')}
              onRowClick={editCategory}
            />
          )}
        </section>

        <Modal
          isOpen={form !== null}
          onClose={() => setForm(null)}
          title={
            form?.type === 'category'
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
              {form.type === 'account' ? (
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
                    <span className={style.accountMeta}>{t('settings.roleHelper')}</span>
                  </div>
                </>
              ) : (
                <div className={style.kinds} role="radiogroup" aria-label={t('settings.categoryKind')}>
                  {(['expense', 'income'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      role="radio"
                      aria-checked={form.kind === kind}
                      className={style.kind}
                      onClick={() => setForm({ ...form, kind })}
                    >
                      {t(`kinds.${kind}`)}
                    </button>
                  ))}
                </div>
              )}
              {form.type === 'category' && form.kind === 'expense' && (
                <div className={style.field}>
                  <div className={style.kinds}>
                    <button
                      type="button"
                      className={style.kind}
                      aria-pressed={form.daily}
                      onClick={() => setForm({ ...form, daily: !form.daily })}
                    >
                      {t('settings.daily')}
                    </button>
                  </div>
                  <span className={style.accountMeta}>{t('settings.dailyHelper')}</span>
                </div>
              )}
              <Input
                label={t('settings.sort')}
                type="number"
                value={form.sort}
                onChange={(sort) => setForm({ ...form, sort })}
                helper={t('settings.sortHelper')}
              />
              <div className={style.formActions}>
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
