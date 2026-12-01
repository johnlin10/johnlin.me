import { NextRequest, NextResponse } from 'next/server'
import { createPublicClient } from '@/app/lib/supabase/public'

/**
 * 從 Authorization: Bearer 取出金鑰。
 * @param request 請求
 * @returns 金鑰；沒帶是空字串
 */
function keyOf(request: NextRequest): string {
  return request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
}

/**
 * 把資料庫丟的錯轉成 HTTP 回應：金鑰錯是 401，資料不對是 400。
 * @param error Supabase 的錯誤
 * @returns 回應
 */
function failure(error: { code?: string; message: string }): NextResponse {
  if (error.code === '28000') return NextResponse.json({ error: 'invalid key' }, { status: 401 })
  if (error.code === '22023') return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ error: 'server error' }, { status: 500 })
}

/**
 * 金額可能是數字，也可能是捷徑給的「NT$1,200」字串。
 * @param value 收到的值
 * @returns 四捨五入到元；認不出來是 NaN
 */
function amountOf(value: unknown): number {
  if (typeof value === 'number') return Math.round(value)
  if (typeof value !== 'string') return NaN
  const digits = value.replace(/[^\d.]/g, '')
  return digits ? Math.round(Number(digits)) : NaN
}

/**
 * GET /api/finance：捷徑選單用的帳戶和支出分類名稱。
 * @param request 帶 Authorization: Bearer <金鑰>
 * @returns { accounts: string[], categories: string[] }
 */
export async function GET(request: NextRequest) {
  const { data, error } = await createPublicClient().rpc('fin_api_options', { p_key: keyOf(request) })
  return error ? failure(error) : NextResponse.json(data)
}

/**
 * POST /api/finance：記一筆支出。
 * @param request 帶 Authorization: Bearer <金鑰>，body 是 { amount, note?, account?, category?, date? }
 * @returns { id }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  const amount = amountOf(body.amount)
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: 'invalid amount' }, { status: 400 })
  }
  const text = (value: unknown) => (typeof value === 'string' ? value : null)
  const date = text(body.date)
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: 'invalid date' }, { status: 400 })
  }
  const { data, error } = await createPublicClient().rpc('fin_api_add_expense', {
    p_key: keyOf(request),
    p_amount: amount,
    p_note: text(body.note),
    p_account: text(body.account),
    p_category: text(body.category),
    p_date: date,
  })
  return error ? failure(error) : NextResponse.json({ id: data }, { status: 201 })
}
