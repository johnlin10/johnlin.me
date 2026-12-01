import type { ReactNode } from 'react'
import style from './finance.module.scss'

const RADIUS = 48
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
// 段與段之間留的空隙，沿圓周量
const GAP = 3

/**
 * 圓環比例圖：每段的長度照數值占總和的比例，從正上方順時針排。
 * @param props.segments 每段的數值和顏色；0 和負數不畫
 * @param props.size 直徑，px
 * @param props.children 圓環中間的內容
 * @returns 圓環
 */
export default function Donut({
  segments,
  size,
  children,
}: {
  segments: { key: string; value: number; color: string }[]
  size: number
  children?: ReactNode
}) {
  const shown = segments.filter((segment) => segment.value > 0)
  const total = shown.reduce((sum, segment) => sum + segment.value, 0)
  const gap = shown.length > 1 ? GAP : 0
  const lengths = shown.map((segment) => (segment.value / total) * CIRCUMFERENCE)
  const offsets = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, length) => sum + length, 0))
  return (
    <div className={style.donut} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true">
        <circle className={style.donutTrack} cx="60" cy="60" r={RADIUS} />
        <g transform="rotate(-90 60 60)">
          {shown.map((segment, i) => (
            <circle
              key={segment.key}
              className={style.donutSegment}
              cx="60"
              cy="60"
              r={RADIUS}
              stroke={segment.color}
              strokeDasharray={`${Math.max(lengths[i] - gap, 0)} ${CIRCUMFERENCE}`}
              strokeDashoffset={-offsets[i]}
            />
          ))}
        </g>
      </svg>
      {children && <div className={style.donutCenter}>{children}</div>}
    </div>
  )
}
