import { createClient } from '@/app/lib/supabase/server'
import { getFinanceData } from '@/app/lib/supabase/finance'
import Allocate from './Allocate'

/**
 * 分配一筆進帳。首屏資料在伺服器端抓。
 */
export default async function AllocatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const initial = await getFinanceData(await createClient()).catch(() => null)
  return <Allocate id={id} initial={initial} />
}
