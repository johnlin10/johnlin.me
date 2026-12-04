import { CY, INSTRUMENTS, instrumentGeometry } from '@/app/lib/tuner/instruments'
import { noteParts } from '@/app/lib/tuner/pitch'
import InstrumentBody from './InstrumentBody'
import style from './Tuner.module.scss'

// 取琴橋到音孔這一段，比例 3:2（同文章卡片封面）
const VIEW = { x: 76, y: 283, w: 560, h: 373 }
const GAP = 44
// 第 1 弦示意為已調準、第 2 弦正在振動
const TUNED = 0
const ACTIVE = 1

/**
 * 工具箱卡片用的調音器縮圖：跟調音器同一套吉他幾何，靜態畫出一條正在調的弦。
 * @returns 預覽圖
 */
export default function TunerPreview() {
  const g = instrumentGeometry('guitar')
  const notes = INSTRUMENTS.guitar.tunings[0].notes
  const n = notes.length

  return (
    <div className={style.preview} aria-hidden="true">
      <svg viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`} preserveAspectRatio="xMidYMid slice">
        <InstrumentBody g={g} />
        {notes.map((m, i) => {
          const k = i / (n - 1)
          const yS = CY - g.sSad / 2 + g.sSad * k
          const yN = CY - g.sNut / 2 + g.sNut * k
          const yA = CY - g.aSpread / 2 + g.aSpread * k
          const yL = CY + (i - (n - 1) / 2) * GAP
          const w = g.w[0] + (g.w[1] - g.w[0]) * k
          const tone = i === ACTIVE ? 'var(--accent)' : i === TUNED ? 'var(--success)' : undefined
          // 振動的弦：兩端固定、中間鼓起，外加淡淡的振幅包絡
          const pts = (amp: number) =>
            Array.from({ length: 29 }, (_, j) => {
              const u = j / 28
              const x = g.sadX + (g.nutX - g.sadX) * u
              return `${x.toFixed(1)} ${(yS + (yN - yS) * u + amp * Math.sin(Math.PI * u)).toFixed(2)}`
            })
          const d = 'M' + pts(i === ACTIVE ? 3 : 0).join('L')
          const lens = i === ACTIVE ? 'M' + pts(-5).join('L') + 'L' + pts(5).reverse().join('L') + 'Z' : ''
          return (
            <g key={i}>
              <path d={`M${g.labelX + 4} ${yL}L${g.anchorX} ${yA}`} className={style.lead} style={{ stroke: tone }} />
              <path d={`M${g.anchorX} ${yA}L${g.sadX} ${yS}`} className={style.str} strokeWidth={w} />
              {lens && <path d={lens} className={style.lens} style={{ fill: tone }} />}
              <path d={d} className={style.str} strokeWidth={w} style={{ stroke: tone }} />
              <rect x={g.labelX - 50} y={yL - 17} width="50" height="34" rx="17" className={style.previewPill} style={{ stroke: tone }} />
              <text x={g.labelX - 25} y={yL + 7} className={style.previewNote} style={{ fill: tone }}>
                {noteParts(m, 'letter', 'sharp').full}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
