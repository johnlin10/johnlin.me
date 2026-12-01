'use client'

import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { createClient } from '@/app/lib/supabase/client'
import { createApiKey, listApiKeys, revokeApiKey, type ApiKey } from '@/app/lib/supabase/finance'
import Button from '@/app/components/admin/Button/Button'
import Icon from '@/app/components/Icon/Icon'
import Input from '@/app/components/admin/Input/Input'
import Modal from '@/app/components/admin/Modal/Modal'
import { useConfirm } from '@/app/components/admin/ConfirmDialog/ConfirmDialog'
import { useToast } from '@/app/components/admin/Toast/ToastProvider'
import style from '../finance.module.scss'

/**
 * 產生金鑰：32 位元組亂數，base64url，前面加 fin_ 方便認出來。
 * @returns 金鑰原文
 */
function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `fin_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
}

/**
 * SHA-256，十六進位小寫，跟資料庫 fin_api_check_key 的算法一樣。
 * @param text 金鑰原文
 * @returns 雜湊
 */
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 設定頁的 API 金鑰區：建立（原文只顯示一次）、列出、撤銷。
 * @returns 區塊
 */
export default function ApiKeys() {
  const t = useTranslations('ToolsPage.finance.apiKeys')
  const format = useFormatter()
  const toast = useToast()
  const confirm = useConfirm()
  const [keys, setKeys] = useState<ApiKey[] | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [created, setCreated] = useState<string | null>(null)

  useEffect(() => {
    listApiKeys(createClient())
      .then(setKeys)
      .catch(() => setKeys([]))
  }, [])

  const create = async () => {
    if (!name?.trim()) return toast.error(t('nameRequired'))
    const key = newKey()
    try {
      const supabase = createClient()
      await createApiKey(supabase, name.trim(), await sha256(key))
      setKeys(await listApiKeys(supabase))
      setName(null)
      setCreated(key)
    } catch {
      toast.error(t('error'))
    }
  }

  const revoke = async (key: ApiKey) => {
    const ok = await confirm({
      title: t('revokeTitle'),
      message: t('revokeMessage', { name: key.name }),
      confirmLabel: t('revoke'),
      danger: true,
    })
    if (!ok) return
    try {
      await revokeApiKey(createClient(), key.id)
      setKeys((list) => list?.filter((k) => k.id !== key.id) ?? null)
    } catch {
      toast.error(t('error'))
    }
  }

  const day = (iso: string) => format.dateTime(new Date(iso), { year: 'numeric', month: 'numeric', day: 'numeric' })

  return (
    <section className={style.settingsSection}>
      <div className={style.settingsIntro}>
        <h2 className={style.panelTitle}>{t('title')}</h2>
        <p className={style.hint}>{t('helper')}</p>
        <button type="button" className={style.addButton} onClick={() => setName('')}>
          <Icon name="plus" size="xs" />
          {t('new')}
        </button>
      </div>
      <div className={style.card}>
        {keys && keys.length === 0 && <p className={style.hint}>{t('empty')}</p>}
        {keys && keys.length > 0 && (
          <ul className={style.ruled}>
            {keys.map((key) => (
              <li key={key.id} className={style.keyRow}>
                <span className={style.rowText}>
                  <span>{key.name}</span>
                  <span className={style.meta}>
                    {t('created', { date: day(key.created_at) })}
                    {' · '}
                    {key.last_used_at ? t('used', { date: day(key.last_used_at) }) : t('unused')}
                  </span>
                </span>
                <Button variant="ghost" className={style.deleteButton} onClick={() => revoke(key)}>
                  {t('revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal
        isOpen={name !== null || created !== null}
        onClose={() => {
          setName(null)
          setCreated(null)
        }}
        title={t(created ? 'createdTitle' : 'new')}
      >
        <div className={style.form}>
          {created ? (
            <>
              <p className={style.hint}>{t('createdHelper')}</p>
              <code className={style.keyText}>{created}</code>
              <div className={style.formActions}>
                <Button
                  variant="secondary"
                  onClick={() =>
                    navigator.clipboard.writeText(created).then(() => toast.success(t('copied')))
                  }
                >
                  {t('copy')}
                </Button>
                <Button onClick={() => setCreated(null)}>{t('done')}</Button>
              </div>
            </>
          ) : (
            <>
              <Input
                label={t('name')}
                value={name ?? ''}
                onChange={setName}
                placeholder={t('namePlaceholder')}
                required
              />
              <div className={style.formActions}>
                <Button variant="secondary" onClick={() => setName(null)}>
                  {t('cancel')}
                </Button>
                <Button onClick={create}>{t('create')}</Button>
              </div>
            </>
          )}
        </div>
      </Modal>
    </section>
  )
}
