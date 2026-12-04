import { getTranslations, setRequestLocale } from 'next-intl/server'
import { Link } from '@/i18n/navigation'
import PageContainer from '@/app/components/PageContainer/PageContainer'
import PageHeader from '@/app/components/PageHeader/PageHeader'
import { metadata } from '@/app/lib/metadata'
import style from './toolbox.module.scss'

type Props = { params: Promise<{ locale: string }> }

const TOOLS = [{ key: 'tuner', href: '/toolbox/tuner' }] as const

export async function generateMetadata({ params }: Props) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'ToolboxPage' })
  return metadata({ title: t('title'), description: t('description'), url: '/toolbox' })
}

/**
 * 公開工具箱：列出可以直接用的小工具。
 * @param props 路由參數
 * @returns 工具清單頁
 */
export default async function ToolboxPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations({ locale, namespace: 'ToolboxPage' })

  return (
    <PageContainer>
      <PageHeader size="md" title={t('title')} lead={t('description')} />
      <ul className={style.list}>
        {TOOLS.map(({ key, href }) => (
          <li key={key}>
            <Link href={href} className={style.card}>
              <span className={style.name}>{t(`${key}.name`)}</span>
              <span className={style.desc}>{t(`${key}.description`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </PageContainer>
  )
}
