import { createClient } from '@/app/lib/supabase/server'
import { getFinanceData } from '@/app/lib/supabase/finance'
import FinanceSettings from './FinanceSettings'

/**
 * 財務設定：帳戶、分類、固定支出。首屏資料在伺服器端抓。
 */
export default async function FinanceSettingsPage() {
  const initial = await getFinanceData(await createClient()).catch(() => null)
  return <FinanceSettings initial={initial} />
}
