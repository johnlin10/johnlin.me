export type InstrumentKey = 'guitar' | 'bass' | 'ukulele' | 'violin'

export type Tuning = {
  /** 也是翻譯鍵：TunerPage.tunings.<id> */
  id: string
  /** 由低音弦（畫面上方）到高音弦的 MIDI 音號 */
  notes: number[]
}

type Spec = {
  /** 焦點在 SVG 的 x，預設 470；小提琴沒有音孔，焦點是琴橋 */
  fx?: number
  /** 琴身長與下腰／腰／上腰的 [位置, 半寬]，單位 mm */
  L: number
  lo: [number, number]
  wa: [number, number]
  up: [number, number]
  /** 琴肩半寬，0 代表圓頭（小提琴） */
  sv: number
  scale: number
  /** 琴頸接琴身的格數；沒有琴格的樂器改用 neckLen */
  joint?: number
  neckLen?: number
  frets?: number
  /** 無琴格樂器的指板長 */
  fb?: number
  /** 音孔（或琴橋）離琴尾的距離 */
  focus: number
  hole: number
  nutW: number
  jW: number
  /** 弦在琴橋／上弦枕處的總寬 */
  sSad: number
  sNut: number
  /** 最粗、最細弦的線寬 */
  w: [number, number]
  guard: boolean
  bridge: 'pin' | 'tie' | 'violin'
  head: number
  tunings: Tuning[]
}

// 尺寸照常見規格（mm），畫出來的比例才像真的
export const INSTRUMENTS: Record<InstrumentKey, Spec> = {
  guitar: {
    L: 495, lo: [135, 195], wa: [285, 120], up: [390, 145], sv: 60, scale: 645, joint: 14, frets: 20,
    focus: 347, hole: 50, nutW: 43, jW: 56, sSad: 54, sNut: 36, w: [2.8, 1.1], guard: true, bridge: 'pin', head: 190,
    tunings: [
      { id: 'std', notes: [40, 45, 50, 55, 59, 64] },
      { id: 'dropd', notes: [38, 45, 50, 55, 59, 64] },
      { id: 'half', notes: [39, 44, 49, 54, 58, 63] },
      { id: 'dadgad', notes: [38, 45, 50, 55, 57, 62] },
      { id: 'openg', notes: [38, 43, 50, 55, 59, 62] },
    ],
  },
  bass: {
    L: 520, lo: [140, 212], wa: [300, 132], up: [405, 158], sv: 64, scale: 864, joint: 14, frets: 18,
    focus: 360, hole: 54, nutW: 42, jW: 56, sSad: 58, sNut: 34, w: [3.6, 2], guard: true, bridge: 'pin', head: 200,
    tunings: [
      { id: 'std', notes: [28, 33, 38, 43] },
      { id: 'dropd', notes: [26, 33, 38, 43] },
    ],
  },
  ukulele: {
    L: 300, lo: [85, 115], wa: [170, 80], up: [238, 94], sv: 40, scale: 381, joint: 14, frets: 17,
    focus: 215, hole: 31, nutW: 35, jW: 40, sSad: 40, sNut: 26, w: [1.5, 1.3], guard: false, bridge: 'tie', head: 120,
    tunings: [
      { id: 'std', notes: [67, 60, 64, 69] },
      { id: 'lowg', notes: [55, 60, 64, 69] },
    ],
  },
  violin: {
    fx: 300, L: 356, lo: [92, 103], wa: [185, 56], up: [268, 84], sv: 0, scale: 328, neckLen: 130, fb: 270,
    focus: 158, hole: 0, nutW: 24, jW: 30, sSad: 34, sNut: 17, w: [1.5, 1], guard: false, bridge: 'violin', head: 110,
    tunings: [{ id: 'std', notes: [55, 62, 69, 76] }],
  },
}

export const INSTRUMENT_KEYS = Object.keys(INSTRUMENTS) as InstrumentKey[]

export type Geometry = {
  CY: number
  nutX: number
  sadX: number
  /** 弦在琴橋後方的固定點 */
  anchorX: number
  aSpread: number
  /** 音名標籤的右緣 */
  labelX: number
  sSad: number
  sNut: number
  w: [number, number]
  body: string
  neck: string
  head: string
  dark: string[]
  bone: string[]
  frets: { x: number; y1: number; y2: number }[]
  guards: string[]
  rings: { x: number; y: number; r: number; w: number }[]
  holes: { x: number; y: number; r: number }[]
  fholes: string[]
  grain: string
}

export const CY = 470
const NUTX = 1330

const cache = new Map<InstrumentKey, Geometry>()

/**
 * 依實際尺寸算出整把琴的 SVG 路徑。琴身橫放、琴頸朝右，焦點落在 (fx, 470)。
 * @param key 樂器
 * @returns 各部位的路徑與弦的端點座標
 */
export function instrumentGeometry(key: InstrumentKey): Geometry {
  const hit = cache.get(key)
  if (hit) return hit
  const p = INSTRUMENTS[key]
  const FX = p.fx ?? 470
  const fretPos = (n: number) => p.scale * (1 - 2 ** (-n / 12))
  const joint = p.neckLen ?? fretPos(p.joint!)
  const s = (NUTX - FX) / (p.L - p.focus + joint)
  const tailX = FX - p.focus * s
  const X = (u: number) => +(tailX + u * s).toFixed(1)
  const Y = (v: number) => +(CY + v * s).toFixed(1)
  const pt = (u: number, v: number) => `${X(u)} ${Y(v)}`
  const poly = (pts: number[][]) => 'M' + pts.map((q) => pt(q[0], q[1])).join('L') + 'Z'
  const circ = (u: number, v: number, r: number) =>
    `M${X(u) - r * s} ${Y(v)}a${r * s} ${r * s} 0 1 0 ${2 * r * s} 0a${r * s} ${r * s} 0 1 0 ${-2 * r * s} 0Z`

  // 琴身上半邊用三段（有肩再加兩段）貝茲曲線，下半邊鏡像回來
  const [lu, lv] = p.lo
  const [wu, wv] = p.wa
  const [uu, uv] = p.up
  const { L, sv } = p
  const segs: number[][][] = [
    [[0, -lv * 0.6], [lu * 0.45, -lv], [lu, -lv]],
    [[lu + (wu - lu) * 0.5, -lv], [wu - (wu - lu) * 0.3, -wv], [wu, -wv]],
    [[wu + (uu - wu) * 0.4, -wv], [uu - (uu - wu) * 0.45, -uv], [uu, -uv]],
  ]
  if (sv) {
    segs.push(
      [[uu + (L - uu) * 0.5, -uv], [L - 2, -uv * 0.85], [L, -sv]],
      [[L + 2, -sv * 0.5], [L + 1, -sv * 0.1], [L + 1, 0]],
    )
  } else {
    segs.push([[uu + (L - uu) * 0.55, -uv], [L, -uv * 0.55], [L, 0]])
  }
  let body = 'M' + pt(0, 0)
  for (const [a, b, c] of segs) body += 'C' + pt(a[0], a[1]) + ' ' + pt(b[0], b[1]) + ' ' + pt(c[0], c[1])
  for (let i = segs.length - 1; i >= 0; i--) {
    const [a, b] = segs[i]
    const st = i ? segs[i - 1][2] : [0, 0]
    body += 'C' + pt(b[0], -b[1]) + ' ' + pt(a[0], -a[1]) + ' ' + pt(st[0], -st[1])
  }
  body += 'Z'

  const top = L + joint
  const hw = (d: number) => (p.nutW + ((p.jW - p.nutW) * d) / joint) / 2
  const neck = poly([[L - 8, -hw(joint)], [top, -p.nutW / 2], [top, p.nutW / 2], [L - 8, hw(joint)]])
  const head =
    p.bridge === 'violin'
      ? poly([[top, -12], [top + p.head * 0.75, -11], [top + p.head * 0.75, 11], [top, 12]]) + circ(top + p.head * 0.85, 0, 20)
      : poly([[top - 1, -p.nutW / 2 - 1], [top + p.head, -p.nutW / 2 - 16], [top + p.head, p.nutW / 2 + 16], [top - 1, p.nutW / 2 + 1]])
  const fbLen = p.fb ?? fretPos(p.frets!) + 7
  const dark = [poly([[top, -hw(0)], [top - fbLen, -hw(fbLen)], [top - fbLen, hw(fbLen)], [top, hw(0)]])]
  const bone = [poly([[top, -p.nutW / 2], [top + 5, -p.nutW / 2], [top + 5, p.nutW / 2], [top, p.nutW / 2]])]
  const frets: Geometry['frets'] = []
  if (!p.fb) {
    for (let n = 1; n <= p.frets!; n++) {
      const d = fretPos(n)
      frets.push({ x: X(top - d), y1: Y(-hw(d)), y2: Y(hw(d)) })
    }
    for (const n of [3, 5, 7, 9, 12, 15, 17]) {
      if (n > p.frets!) continue
      const d = (fretPos(n - 1) + fretPos(n)) / 2
      if (n === 12) bone.push(circ(top - d, -hw(d) * 0.45, 2.6), circ(top - d, hw(d) * 0.45, 2.6))
      else bone.push(circ(top - d, 0, 2.6))
    }
  }

  const sad = top - p.scale
  const half = p.sSad / 2
  const count = p.tunings[0].notes.length
  let anchor: number
  let aSpread: number
  let labelU: number
  if (p.bridge === 'violin') {
    // 拉弦板寬端朝琴橋，中間留約 52mm 的後段弦長
    dark.push(poly([[sad - 150, -10], [sad - 60, -21], [sad - 52, 0], [sad - 60, 21], [sad - 150, 10]]))
    bone.push(poly([[sad - 2, -half - 6], [sad + 2, -half - 6], [sad + 2, half + 6], [sad - 2, half + 6]]))
    anchor = sad - 60
    labelU = anchor
    aSpread = 26
  } else {
    const pin = p.bridge === 'pin'
    const bw = half + (pin ? 46 : 26)
    const back = pin ? 24 : 16
    dark.push(poly([[sad - back, -bw + 8], [sad - back + 6, -bw], [sad + 5, -bw + 4], [sad + 5, bw - 4], [sad - back + 6, bw], [sad - back, bw - 8]]))
    bone.push(poly([[sad - 1.5, -half - 7], [sad + 1.5, -half - 7], [sad + 1.5, half + 7], [sad - 1.5, half + 7]]))
    if (pin) for (let i = 0; i < count; i++) bone.push(circ(sad - 13, -half * 0.92 + (half * 1.84 * i) / (count - 1), 2.8))
    anchor = sad - (pin ? 13 : 11)
    labelU = sad - back
    aSpread = p.sSad * 0.92
  }

  const guards: string[] = []
  const rings: Geometry['rings'] = []
  const holes: Geometry['holes'] = []
  const fholes: string[] = []
  if (p.hole) {
    const R = p.hole
    const hu = p.focus
    if (p.guard) {
      guards.push(
        'M' + pt(hu + R * 0.5, R * 0.96) +
          'C' + pt(hu + R * 0.15, R * 2.3) + ' ' + pt(hu - R * 1.35, R * 2.45) + ' ' + pt(hu - R * 1.65, R * 1.35) +
          'C' + pt(hu - R * 1.8, R * 0.7) + ' ' + pt(hu - R * 1.25, R * 0.3) + ' ' + pt(hu - R * 0.85, R * 0.55) + 'Z',
      )
    }
    for (const [r, w] of [[R + 6, 1], [R + 9, 3], [R + 14, 1]]) rings.push({ x: X(hu), y: Y(0), r: +(r * s).toFixed(1), w })
    holes.push({ x: X(hu), y: Y(0), r: +(R * s).toFixed(1) })
  } else {
    for (const sg of [-1, 1]) {
      fholes.push(
        'M' + pt(sad + 38, sg * 22) +
          'C' + pt(sad + 20, sg * 20) + ' ' + pt(sad + 12, sg * 36) + ' ' + pt(sad, sg * 37) +
          'C' + pt(sad - 12, sg * 38) + ' ' + pt(sad - 20, sg * 53) + ' ' + pt(sad - 36, sg * 50),
      )
      holes.push({ x: X(sad + 38), y: Y(sg * 22), r: +(2.8 * s).toFixed(1) }, { x: X(sad - 36), y: Y(sg * 50), r: +(3.8 * s).toFixed(1) })
    }
  }

  let grain = ''
  for (let k = 0; k < 48; k++) {
    const v = -240 + k * 10 + Math.sin(k * 7.3) * 3.5
    grain += 'M' + pt(-5, v) + 'L' + pt(L + 5, v + Math.sin(k) * 1.5)
  }

  const g: Geometry = {
    CY, nutX: X(top), sadX: X(sad), anchorX: X(anchor), aSpread: aSpread * s, labelX: X(labelU) - 26,
    sSad: p.sSad * s, sNut: p.sNut * s, w: p.w,
    body, neck, head, dark, bone, frets, guards, rings, holes, fholes, grain,
  }
  cache.set(key, g)
  return g
}
