import { getTranslations, setRequestLocale } from 'next-intl/server'
import Tuner from '@/app/components/tuner/Tuner'
import { metadata } from '@/app/lib/metadata'

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'TunerPage' })
  return metadata({ title: t('title'), description: t('description'), url: '/toolbox/tuner' })
}

/**
 * 調音器頁：整頁交給客戶端元件，聲音只在瀏覽器裡分析。
 * @param props 路由參數
 * @returns 調音器
 */
export default async function TunerPage({ params }: Props) {
  setRequestLocale((await params).locale)
  return <Tuner />
}
