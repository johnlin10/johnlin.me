import { createClient } from '@/app/lib/supabase/server'
import { getFinanceData } from '@/app/lib/supabase/finance'
import FinanceTool from './FinanceTool'

/**
 * 財務總覽。首屏資料在伺服器端抓。
 */
export default async function FinancePage() {
  const initial = await getFinanceData(await createClient()).catch(() => null)
  return <FinanceTool initial={initial} />
}
