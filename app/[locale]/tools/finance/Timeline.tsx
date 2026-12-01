'use client'

import { useEffect, useRef, useState } from 'react'
import { layoutLabels } from '@/app/lib/finance'
import style from './finance.module.scss'

export type TimelineNode = {
  key: string
  date: string
  label: string
  tone: 'muted' | 'accent' | 'income'
}

const LANE = 22

/**
 * 兩個日期差幾天。
 * @param from YYYY-MM-DD
 * @param to YYYY-MM-DD
 * @returns 天數
 */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

/**
 * 往後幾天。
 * @param date YYYY-MM-DD
 * @param days 天數
 * @returns YYYY-MM-DD
 */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * 估標籤寬度：中文一字約 12px，數字和符號約 7px，再加左右留白。
 * @param text 標籤文字
 * @returns px
 */
function labelWidth(text: string): number {
  return [...text].reduce((width, ch) => width + (ch.charCodeAt(0) > 255 ? 12 : 7), 0) + 8
}

/**
 * 錢撐到哪天的時間軸：每天一根短刻度，每月 1 日長一點並標月份，重要節點最長並標文字。
 * 刻度顏色：日常帳戶撐得到的是主色，要動用後援的較淡，連後援都撐不到的是警示色。
 * @param props.from 第一天（今天）
 * @param props.to 最後一天
 * @param props.spendingUntil 日常帳戶撐到哪天；算不出來是 null
 * @param props.allUntil 加上後援撐到哪天；算不出來是 null
 * @param props.nodes 要標文字的節點，超出範圍的畫在兩端
 * @param props.monthLabel 月份的寫法
 * @returns 時間軸
 */
export default function Timeline({
  from,
  to,
  spendingUntil,
  allUntil,
  nodes,
  monthLabel,
}: {
  from: string
  to: string
  spendingUntil: string | null
  allUntil: string | null
  nodes: TimelineNode[]
  monthLabel: (date: string) => string
}) {
  const track = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const element = track.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const span = Math.max(1, daysBetween(from, to))
  const dayOf = (date: string) => Math.min(span, Math.max(0, daysBetween(from, date)))
  const keyDays = new Map(nodes.map((node) => [dayOf(node.date), node.tone]))
  const zoneOf = (date: string) =>
    !spendingUntil
      ? 'none'
      : date <= spendingUntil
        ? 'spending'
        : allUntil && date <= allUntil
          ? 'reserve'
          : 'short'
  const days = Array.from({ length: span + 1 }, (_, i) => addDays(from, i))
  const xOf = (day: number) => (day / span) * width
  const placed =
    width > 0
      ? layoutLabels(
          nodes.map((node) => ({ at: xOf(dayOf(node.date)), width: labelWidth(node.label) })),
          width,
        )
      : []
  const lanes = Math.max(0, ...placed.map((p) => p.lane)) + 1

  return (
    <div className={style.timeline} role="img" aria-label={nodes.map((node) => node.label).join('，')}>
      <div className={style.timelineMonths} aria-hidden="true">
        {days.map(
          (date, i) =>
            date.endsWith('-01') && (
              <span key={date} style={{ left: `${(i / span) * 100}%` }}>
                {monthLabel(date)}
              </span>
            ),
        )}
      </div>
      <div ref={track} className={style.timelineTicks} aria-hidden="true">
        {days.map((date, i) => (
          <span
            key={date}
            data-kind={keyDays.has(i) ? 'key' : date.endsWith('-01') ? 'month' : 'day'}
            data-zone={zoneOf(date)}
            data-tone={keyDays.get(i)}
          />
        ))}
      </div>
      {width > 0 && (
        <div
          className={style.timelineLabels}
          style={{ height: lanes * LANE + 4 }}
          aria-hidden="true"
        >
          {nodes.map((node, i) => (
            <span key={node.key} data-tone={node.tone}>
              <span
                className={style.timelineLeader}
                style={{ left: xOf(dayOf(node.date)), height: placed[i].lane * LANE + 18 }}
              />
              <span
                className={style.timelineLabel}
                data-end={placed[i].end || undefined}
                style={{ left: placed[i].left, top: placed[i].lane * LANE + 4, width: labelWidth(node.label) }}
              >
                {node.label}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
