import { getTranslations, setRequestLocale } from 'next-intl/server'
import { Link } from '@/i18n/navigation'
import PageContainer from '@/app/components/PageContainer/PageContainer'
import PageHeader from '@/app/components/PageHeader/PageHeader'
import type { CSSProperties } from 'react'
import { metadata } from '@/app/lib/metadata'
import TunerPreview from '@/app/components/tuner/TunerPreview'
import style from './toolbox.module.scss'

type Props = { params: Promise<{ locale: string }> }

type Tool = {
  key: 'tuner'
  href: string
  Preview: () => React.ReactNode
  /** 卡片底色的色相／彩度（同文章卡片），取自預覽圖主色；不給就用第二層背景色 */
  tint?: { h: number; c: number }
}

const TOOLS: Tool[] = [{ key: 'tuner', href: '/toolbox/tuner', Preview: TunerPreview, tint: { h: 78, c: 0.045 } }]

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
    <PageContainer maxWidth="wide">
      <PageHeader size="md" title={t('title')} lead={t('description')} />
      <ul className={style.list}>
        {TOOLS.map(({ key, href, Preview, tint }) => (
          <li key={key}>
            <Link
              href={href}
              className={style.card}
              data-tint={tint ? 'image' : 'none'}
              style={tint ? ({ '--tint-h': String(tint.h), '--tint-c': String(tint.c) } as CSSProperties) : undefined}
            >
              <span className={style.cover}>
                <Preview />
              </span>
              <span className={style.text}>
                <span className={style.name}>{t(`${key}.name`)}</span>
                <span className={style.desc}>{t(`${key}.description`)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </PageContainer>
  )
}
