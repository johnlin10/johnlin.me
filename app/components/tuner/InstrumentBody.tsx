import type { Geometry } from '@/app/lib/tuner/instruments'
import style from './Tuner.module.scss'

/**
 * 樂器本體（琴身、琴頸、音孔、琴格），調音器與工具箱預覽共用。
 * 木色變數要由外層 .tuner 或 .preview 提供。
 * @param props.g 樂器幾何
 * @returns SVG 片段
 */
export default function InstrumentBody({ g }: { g: Geometry }) {
  return (
    <>
      <defs>
        <radialGradient id="tunerWood" gradientUnits="userSpaceOnUse" cx="430" cy="440" r="760">
          <stop offset="0" className={style.wood1} />
          <stop offset="1" className={style.wood2} />
        </radialGradient>
        <clipPath id="tunerBody">
          <path d={g.body} />
        </clipPath>
      </defs>
      <path d={g.body} transform="translate(12 20)" className={style.shade} />
      <path d={g.head} className={style.neck} />
      <path d={g.neck} className={style.neck} />
      <path d={g.body} className={style.body} />
      <path d={g.body} className={style.binding} />
      <path d={g.grain} className={style.grain} />
      {g.guards.map((d, i) => <path key={i} d={d} className={style.guard} />)}
      {g.rings.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={c.r} strokeWidth={c.w} className={style.ring} />)}
      {g.holes.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={c.r} className={style.hole} />)}
      {g.fholes.map((d, i) => <path key={i} d={d} className={style.fhole} />)}
      {g.dark.map((d, i) => <path key={i} d={d} className={style.fingerboard} />)}
      {g.frets.map((f, i) => <line key={i} x1={f.x} x2={f.x} y1={f.y1} y2={f.y2} className={style.fret} />)}
      {g.bone.map((d, i) => <path key={i} d={d} className={style.bone} />)}
    </>
  )
}
