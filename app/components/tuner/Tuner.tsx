'use client'

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import DropdownSelect from '@/app/components/admin/Selector/DropdownSelect'
import {
  CY,
  INSTRUMENTS,
  INSTRUMENT_KEYS,
  instrumentGeometry,
  type Geometry,
  type InstrumentKey,
  type Tuning,
} from '@/app/lib/tuner/instruments'
import {
  centsOff,
  detectPitch,
  hzToMidi,
  midiToHz,
  nearestString,
  noteParts,
  rmsGate,
  type Accidental,
  type Naming,
} from '@/app/lib/tuner/pitch'
import style from './Tuner.module.scss'

type Settings = {
  inst: InstrumentKey
  tuning: Partial<Record<InstrumentKey, string>>
  a4: number
  tol: number
  naming: Naming
  acc: Accidental
  sens: number
}

type Mode = 'idle' | 'mic' | 'demo'

type Live = {
  freq: number
  cents: number
  /** 刻度尺顯示用、平滑過的音差 */
  shown: number
  active: number
  lastSeen: number
  okTime: number
  amps: number[]
  phases: number[]
  hist: (number | null)[]
  tuned: Set<number>
  sim: { idx: number; off: number; t0: number; gap: boolean } | null
  frame: number
  lastDet: { f: number; env: number } | null
  now: number
}

type Audio = { stream: MediaStream; ctx: AudioContext; an: AnalyserNode; buf: Float32Array<ArrayBuffer> }

const STORAGE_KEY = 'tuner'
const DEFAULTS: Settings = { inst: 'guitar', tuning: {}, a4: 440, tol: 5, naming: 'letter', acc: 'sharp', sens: 60 }
const HIST_LEN = 240

/**
 * 每次換樂器或調弦法時重新開始的即時狀態。
 * @param n 弦數
 * @returns 新的即時狀態
 */
function freshLive(n: number): Live {
  return {
    freq: 0, cents: 0, shown: 0, active: -1, lastSeen: -9, okTime: 0,
    amps: new Array(n).fill(0), phases: new Array(n).fill(0), hist: [], tuned: new Set(),
    sim: null, frame: 0, lastDet: null, now: 0,
  }
}

/**
 * 取目前樂器選用的調弦法，找不到就用第一個。
 * @param s 設定
 * @returns 調弦法
 */
function currentTuning(s: Settings): Tuning {
  const list = INSTRUMENTS[s.inst].tunings
  return list.find((t) => t.id === s.tuning[s.inst]) ?? list[0]
}

/** 樂器本體：只隨樂器改變，不跟著每一格動畫重畫。 */
const InstrumentBody = memo(function InstrumentBody({ g }: { g: Geometry }) {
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
})

/**
 * 調音器：麥克風抓音高、自動判斷是哪條弦，樂器畫成背景、對應的弦跟著振動。
 * @returns 滿版的調音器畫面
 */
export default function Tuner() {
  const t = useTranslations('TunerPage')
  const [settings, setSettings] = useState<Settings>(DEFAULTS)
  const [loaded, setLoaded] = useState(false)
  const [mode, setMode] = useState<Mode>('idle')
  const [micError, setMicError] = useState(false)
  const [auto, setAuto] = useState(true)
  const [locked, setLocked] = useState(-1)
  const [open, setOpen] = useState(false)
  const [size, setSize] = useState({ W: 1440, H: 900, stageH: 900, ready: false })
  const [, setTick] = useState(0)

  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const gearRef = useRef<HTMLButtonElement>(null)
  const audioRef = useRef<Audio | null>(null)
  const refCtxRef = useRef<AudioContext | null>(null)
  const tuning = currentTuning(settings)
  const liveRef = useRef<Live>(freshLive(tuning.notes.length))
  const ctlRef = useRef({ settings, mode, auto, locked })
  ctlRef.current = { settings, mode, auto, locked }

  // 設定存在瀏覽器，下次打開沿用同一把樂器
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
      if (saved.inst in INSTRUMENTS) {
        const next = { ...DEFAULTS, ...saved }
        setSettings(next)
        liveRef.current = freshLive(currentTuning(next).notes.length)
      }
    } catch {}
    setLoaded(true)
  }, [])

  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  }, [loaded, settings])

  useLayoutEffect(() => {
    const measure = () => {
      const root = rootRef.current
      const stage = stageRef.current
      if (!root || !stage) return
      setSize({ W: root.clientWidth, H: root.clientHeight, stageH: stage.clientHeight, ready: true })
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (rootRef.current) ro.observe(rootRef.current)
    if (stageRef.current) ro.observe(stageRef.current)
    return () => ro.disconnect()
  }, [])

  // 動畫與偵測主迴圈：狀態放 ref，只在畫面真的會變時才觸發重繪
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (step(dt, now / 1000)) setTick((n) => n + 1)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      stopMic()
      refCtxRef.current?.close()
    }
    // step 只讀 ref，迴圈掛一次就好
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element
      if (sheetRef.current?.contains(el) || gearRef.current?.contains(el) || el.closest('[data-popover]')) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  /**
   * 推進一格：取得偵測結果、更新弦振幅與歷史。
   * @param dt 距上一格的秒數
   * @param now 目前時間（秒）
   * @returns 畫面是否需要重繪
   */
  function step(dt: number, now: number): boolean {
    const { settings: S, mode: M, auto: A, locked: K } = ctlRef.current
    const L = liveRef.current
    const strs = currentTuning(S).notes.map((m) => midiToHz(m, S.a4))
    if (L.amps.length !== strs.length) return false
    let det: { f: number; env: number } | null = null
    if (M === 'demo') det = simStep(now, strs, A, K)
    else if (M === 'mic' && audioRef.current) det = micStep(audioRef.current, strs, S.sens)

    let idx = -1
    if (det) {
      idx = !A && K >= 0 ? K : nearestString(det.f, strs)
      const c = centsOff(det.f, strs[idx])
      if (idx !== L.active) L.okTime = 0
      L.active = idx
      L.freq = det.f
      L.cents = c
      L.lastSeen = now
      L.shown += (Math.max(-60, Math.min(60, c)) - L.shown) * Math.min(1, dt * 9)
      L.amps[idx] += (det.env - L.amps[idx]) * Math.min(1, dt * 20)
      if (Math.abs(c) <= S.tol) {
        L.okTime += dt
        if (L.okTime > 0.6) L.tuned.add(idx)
      } else L.okTime = 0
      L.hist.push(c)
    } else {
      L.hist.push(null)
      L.okTime = 0
      if (now - L.lastSeen > 0.6) L.shown -= L.shown * Math.min(1, dt * 2.5)
      if (now - L.lastSeen > 2.5) L.active = -1
    }
    if (L.hist.length > HIST_LEN) L.hist.shift()
    L.now = now
    let moving = false
    for (let i = 0; i < L.amps.length; i++) {
      if (i !== idx) L.amps[i] *= Math.exp(-dt * 3.5)
      if (L.amps[i] > 0.003) moving = true
      // 真實頻率太快看不出來，放慢到肉眼看得到的振動
      L.phases[i] += dt * Math.min(24, 8 + strs[i] / 25) * Math.PI * 2
    }
    return M !== 'idle' || moving || Math.abs(L.shown) > 0.05 || L.active >= 0 || L.hist.some((v) => v !== null)
  }

  /**
   * 示範模式：模擬一條一條撥弦、慢慢轉準的過程。
   * @param now 目前時間（秒）
   * @param strs 各弦目標頻率
   * @param A 是否自動判斷弦
   * @param K 鎖定的弦
   * @returns 模擬的偵測結果
   */
  function simStep(now: number, strs: number[], A: boolean, K: number) {
    const L = liveRef.current
    const fresh = () => (Math.random() < 0.5 ? -1 : 1) * (16 + Math.random() * 28)
    const s = (L.sim ??= { idx: 0, off: fresh(), t0: now, gap: false })
    if (!A && K >= 0) s.idx = K
    const age = now - s.t0
    if (s.gap) {
      if (age > 0.45) {
        s.gap = false
        s.t0 = now
      }
      return null
    }
    if (age > 1.8) {
      s.gap = true
      s.t0 = now
      if (Math.abs(s.off) < 2) {
        s.idx = (s.idx + 1) % strs.length
        s.off = fresh()
        if (s.idx === 0) L.tuned.clear()
      } else s.off *= 0.25 + Math.random() * 0.15
      return null
    }
    const env = Math.exp(-age / 0.8)
    if (env < 0.1) return null
    return { f: strs[s.idx] * 2 ** ((s.off + (Math.random() - 0.5) * 1.2) / 1200), env }
  }

  /**
   * 讀麥克風一格：音量過門檻才偵測，隔一格算一次省 CPU。
   * @param a 音訊節點
   * @param strs 各弦目標頻率
   * @param sens 靈敏度
   * @returns 偵測結果
   */
  function micStep(a: Audio, strs: number[], sens: number) {
    const L = liveRef.current
    a.an.getFloatTimeDomainData(a.buf)
    let sum = 0
    for (let i = 0; i < a.buf.length; i++) sum += a.buf[i] * a.buf[i]
    const rms = Math.sqrt(sum / a.buf.length)
    if (rms < rmsGate(sens)) return null
    L.frame++
    if (L.frame % 2 === 0 || !L.lastDet) {
      const f = detectPitch(a.buf, a.ctx.sampleRate, Math.min(...strs) * 0.7)
      L.lastDet = f ? { f, env: Math.min(1, rms * 14) } : null
    }
    return L.lastDet
  }

  /** 開麥克風；關掉瀏覽器的降噪與自動增益，音高才準。 */
  async function startMic() {
    // AudioContext 要在點擊當下建立，iOS Safari 才肯出聲音
    const ctx = new AudioContext()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
      await ctx.resume()
      const an = ctx.createAnalyser()
      an.fftSize = 4096
      ctx.createMediaStreamSource(stream).connect(an)
      audioRef.current = { stream, ctx, an, buf: new Float32Array(an.fftSize) }
      liveRef.current.sim = null
      setMicError(false)
      setMode('mic')
    } catch {
      ctx.close()
      setMicError(true)
      setMode('idle')
    }
  }

  /** 關麥克風並釋放裝置。 */
  function stopMic() {
    const a = audioRef.current
    if (!a) return
    a.stream.getTracks().forEach((tr) => tr.stop())
    a.ctx.close()
    audioRef.current = null
  }

  /**
   * 合併設定（存檔由 effect 處理）。
   * @param patch 要改的欄位
   */
  function update(patch: Partial<Settings>) {
    const next = { ...settings, ...patch }
    setSettings(next)
    // 換樂器或調弦法，弦數與目標音都變了，即時狀態從頭來
    if (patch.inst || patch.tuning) {
      liveRef.current = freshLive(currentTuning(next).notes.length)
      setLocked(-1)
    }
  }

  /**
   * 播放參考音（三角波，兩秒淡出）。
   * @param midi 要播的音
   */
  function playRef(midi: number) {
    const ctx = (refCtxRef.current ??= new AudioContext())
    const o = ctx.createOscillator()
    const gn = ctx.createGain()
    const t0 = ctx.currentTime
    o.type = 'triangle'
    o.frequency.value = midiToHz(midi, settings.a4)
    gn.gain.setValueAtTime(0.0001, t0)
    gn.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02)
    gn.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.2)
    o.connect(gn).connect(ctx.destination)
    o.start(t0)
    o.stop(t0 + 2.3)
  }

  // 寬版的設定面板掛在按鈕下方，高度量到畫面底為止，超過就內捲
  useLayoutEffect(() => {
    const el = sheetRef.current
    if (!el) return
    const wideNow = size.W >= 700 && size.W / size.H >= 1.15
    el.style.maxHeight = wideNow ? `${window.innerHeight - el.getBoundingClientRect().top - 16}px` : ''
  }, [open, size])

  // ---- 版面：SVG 座標 → 畫面 px 為 x = ox + X·sc、y = oy + Y·sc ----
  const g = instrumentGeometry(settings.inst)
  const { W, H } = size
  const wide = W >= 700 && W / H >= 1.15
  const short = wide && H < 640
  // 跟 Header 同一個斷點：>1024 是左側 64px 導軌，以下是頂列（CSS 的 --tuner-left／--tuner-top）
  const rail = W > 1024 ? 64 : 0
  let sc: number, ox: number, oy: number, sh: number
  if (wide) {
    sh = H
    sc = Math.max(W / 1440, H / 900)
    // 標籤右緣至少在導軌右邊 72px（小提琴琴橋很靠左）
    ox = Math.max(0, rail + 72 - g.labelX * sc)
    oy = (H - 900 * sc) / 2
  } else {
    // 直向：舞台高度由 CSS 分配，琴身盡量填滿，音名標籤右緣在導軌右邊 64px
    sh = size.stageH
    sc = Math.max((W - rail) / (W < 600 ? 700 : 940), sh / 720)
    ox = (rail + 64) - g.labelX * sc
    oy = -(CY - sh / sc / 2) * sc
  }
  const vb = [-ox / sc, -oy / sc, W / sc, sh / sc].map((v) => v.toFixed(1)).join(' ')

  const L = liveRef.current
  const { tol, a4, naming, acc } = settings
  const n = tuning.notes.length
  const live = L.active >= 0 && L.active < n
  const fresh = live && L.now - L.lastSeen < 0.3
  const inTune = live && Math.abs(L.cents) <= tol
  const tone = !live ? 'var(--border-strong)' : inTune ? 'var(--success)' : 'var(--accent)'
  const gapPx = Math.max(28, n > 1 ? (g.aSpread * sc) / (n - 1) : 0)

  const strings = tuning.notes.map((m, i) => {
    const k = n === 1 ? 0.5 : i / (n - 1)
    const yS = CY - g.sSad / 2 + g.sSad * k
    const yN = CY - g.sNut / 2 + g.sNut * k
    // 振幅約 4.5 個 SVG 單位，接近真實弦振動看起來的寬度
    const a = (L.amps[i] || 0) * 4.5
    const disp = a * Math.cos(L.phases[i] || 0)
    let d = ''
    let up = ''
    const dn: string[] = []
    for (let j = 0; j <= 28; j++) {
      const u = j / 28
      const x = (g.sadX + (g.nutX - g.sadX) * u).toFixed(1)
      const y0 = yS + (yN - yS) * u
      const sn = Math.sin(Math.PI * u)
      d += (j ? 'L' : 'M') + x + ' ' + (y0 + disp * sn).toFixed(2)
      up += (j ? 'L' : 'M') + x + ' ' + (y0 - a * sn).toFixed(2)
      dn.unshift('L' + x + ' ' + (y0 + a * sn).toFixed(2))
    }
    const act = i === L.active
    const tuned = L.tuned.has(i)
    const yA = CY - g.aSpread / 2 + g.aSpread * k
    const sx = ox + g.labelX * sc
    const sy = oy + CY * sc + (i - (n - 1) / 2) * gapPx
    return {
      full: noteParts(m, naming, acc).full,
      tuned,
      act,
      sx,
      sy,
      d,
      lens: a > 0.15 ? up + dn.join('') + 'Z' : '',
      lead: `M${((sx + 4 - ox) / sc).toFixed(1)} ${((sy - oy) / sc).toFixed(1)}L${g.anchorX} ${yA.toFixed(2)}`,
      tail: `M${g.anchorX} ${yA.toFixed(2)}L${g.sadX} ${yS.toFixed(2)}`,
      color: act ? tone : tuned ? 'var(--success)' : undefined,
      w: g.w[0] + (g.w[1] - g.w[0]) * k,
    }
  })

  // 刻度尺：刻度跟著音差移動，中央指標固定
  const dw = W < 560 ? 360 : 500
  const px = 5
  const cx = dw / 2
  const shown = L.shown
  const ticks: { x: number; major: boolean; mid: boolean; c: number }[] = []
  for (let c = Math.floor(shown) - 52; c <= Math.ceil(shown) + 52; c++) {
    const x = cx + (c - shown) * px
    if (x < -2 || x > dw + 2 || Math.abs(c) > 100) continue
    ticks.push({ x, c, major: c % 10 === 0, mid: c % 5 === 0 })
  }

  let histD = ''
  let pen = false
  L.hist.forEach((v, i) => {
    if (v === null) {
      pen = false
      return
    }
    const y = 18 - (Math.max(-50, Math.min(50, v)) / 50) * 16
    histD += (pen ? 'L' : 'M') + ((i * 500) / (HIST_LEN - 1)).toFixed(1) + ' ' + y.toFixed(1)
    pen = true
  })

  const heard = live ? noteParts(hzToMidi(L.freq, a4), naming, acc) : null
  const c = L.cents
  const ca = Math.abs(c)
  let hint = t(mode === 'idle' ? 'hints.idle' : 'hints.listening')
  if (live) hint = t(inTune ? 'hints.inTune' : ca > 50 ? (c < 0 ? 'hints.veryLow' : 'hints.veryHigh') : c < 0 ? 'hints.low' : 'hints.high')
  const refMidi = tuning.notes[locked >= 0 ? locked : live ? L.active : 0]
  const refName = noteParts(refMidi, naming, acc).full
  const micLabel = t(mode === 'mic' ? 'stop' : 'start')
  const toggleMic = () => {
    if (mode === 'mic') {
      stopMic()
      setMode('idle')
    } else startMic()
  }
  const pickString = (i: number) => {
    if (locked === i) {
      setLocked(-1)
      setAuto(true)
    } else {
      setLocked(i)
      setAuto(false)
    }
  }
  const lay = wide ? (short ? `${style.wide} ${style.short}` : style.wide) : style.narrow
  const fmt = (v: number) => (v > 0 ? '+' + v : v < 0 ? '−' + -v : '0')

  const micIcon = (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className={style.icon}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  )

  return (
    <div ref={rootRef} className={`${style.tuner} ${lay}`} data-ready={size.ready || undefined}>
      <div ref={stageRef} className={style.stage}>
        <svg viewBox={vb} preserveAspectRatio="none" aria-hidden="true" className={style.svg}>
          <InstrumentBody g={g} />
          {strings.map((s, i) => (
            <g key={i}>
              <path d={s.d} transform="translate(4 8)" className={style.strShade} strokeWidth={s.w} />
              <path d={s.lead} className={style.lead} style={{ stroke: s.act ? tone : undefined }} />
              <path d={s.tail} className={style.str} strokeWidth={s.w} />
              {s.lens && <path d={s.lens} className={style.lens} style={{ fill: s.color }} />}
              <path d={s.d} className={style.str} strokeWidth={s.w} style={{ stroke: s.color }} />
            </g>
          ))}
        </svg>
        <div className={style.fade} />
        <div role="group" aria-label={t('strings')} className={style.labels}>
          {strings.map((s, i) => (
            <button
              key={i}
              type="button"
              className={style.label}
              aria-pressed={locked === i}
              aria-label={t(s.tuned ? 'stringTuned' : 'stringLabel', { n: n - i, note: s.full })}
              title={t('lockHint')}
              onClick={() => pickString(i)}
              style={{
                left: s.sx,
                top: s.sy,
                color: s.act ? tone : s.tuned ? 'var(--success)' : undefined,
                borderColor: s.act ? tone : locked === i ? 'var(--accent)' : undefined,
              }}
            >
              {s.full}
            </button>
          ))}
        </div>
      </div>

      <div className={style.head}>
        <h1 className={style.title}>{t('heading')}</h1>
        <div className={style.instrument}>
          <DropdownSelect
            value={settings.inst}
            onChange={(v) => update({ inst: v as InstrumentKey })}
            options={INSTRUMENT_KEYS.map((key) => ({ value: key, label: t(`instruments.${key}`) }))}
            placeholder={t('instrument')}
            clearable={false}
          />
        </div>
      </div>

      <main className={style.panel}>
        <div className={style.acts}>
          <button
            type="button"
            className={`${style.btn} ${style.square}`}
            onClick={() => playRef(refMidi)}
            aria-label={t('refTone', { note: refName })}
            title={t('refTone', { note: refName })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" className={style.icon}>
              <path d="M4 9v6h4l5 4V5L8 9H4zM16.5 8.5a5 5 0 0 1 0 7" />
            </svg>
          </button>
          <button
            ref={gearRef}
            type="button"
            className={`${style.btn} ${style.square}`}
            aria-label={t('settings')}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" className={style.icon}>
              <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
              <circle cx="15" cy="7" r="2" />
              <circle cx="9" cy="17" r="2" />
            </svg>
          </button>
          <button type="button" className={`${style.btn} ${style.primary} ${style.mic}`} onClick={toggleMic}>
            {micIcon}
            {micLabel}
          </button>

          {open && (
            <div ref={sheetRef} className={style.sheet} role="dialog" aria-label={t('settings')}>
              <div className={style.field}>
                <span className={style.fieldLabel}>{t('tuning')}</span>
                <DropdownSelect
                  value={tuning.id}
                  onChange={(v) => update({ tuning: { ...settings.tuning, [settings.inst]: v } })}
                  options={INSTRUMENTS[settings.inst].tunings.map((tn) => ({
                    value: tn.id,
                    label: `${t(`tunings.${tn.id}`)}（${tn.notes.map((m) => noteParts(m, naming, acc).letter + noteParts(m, naming, acc).acc).join(' ')}）`,
                  }))}
                  placeholder={t('tuning')}
                  clearable={false}
                />
              </div>
              <div className={style.field}>
                <span className={style.fieldLabel}>{t('a4')}</span>
                <div className={style.stepper}>
                  <button type="button" className={`${style.btn} ${style.square}`} aria-label={t('a4Down')} onClick={() => update({ a4: Math.max(415, a4 - 1) })}>
                    −
                  </button>
                  <output>{a4} Hz</output>
                  <button type="button" className={`${style.btn} ${style.square}`} aria-label={t('a4Up')} onClick={() => update({ a4: Math.min(466, a4 + 1) })}>
                    +
                  </button>
                </div>
              </div>
              <div className={style.field}>
                <span className={style.fieldLabel}>{t('tolerance')}</span>
                <div className={style.seg} role="group" aria-label={t('tolerance')}>
                  {[3, 5, 10].map((v) => (
                    <button key={v} type="button" aria-pressed={tol === v} onClick={() => update({ tol: v })}>
                      ±{v}
                    </button>
                  ))}
                </div>
              </div>
              <div className={style.field}>
                <span className={style.fieldLabel}>{t('naming')}</span>
                <div className={style.seg} role="group" aria-label={t('naming')}>
                  {(['letter', 'solfege'] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={naming === v} onClick={() => update({ naming: v })}>
                      {v === 'letter' ? 'C D E' : 'Do Re Mi'}
                    </button>
                  ))}
                </div>
                <div className={style.seg} role="group" aria-label={t('accidental')}>
                  {(['sharp', 'flat'] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={acc === v} onClick={() => update({ acc: v })}>
                      {t(v)}
                    </button>
                  ))}
                </div>
              </div>
              <label className={style.field}>
                <span className={style.fieldLabel}>
                  {t('sensitivity')} {settings.sens}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={settings.sens}
                  onChange={(e) => update({ sens: Number(e.target.value) })}
                  className={style.range}
                />
              </label>
              <div className={style.toggles}>
                <button
                  type="button"
                  className={style.btn}
                  aria-pressed={auto}
                  onClick={() => {
                    setAuto((v) => !v)
                    setLocked(-1)
                  }}
                >
                  {t('autoString')}
                </button>
                <button
                  type="button"
                  className={style.btn}
                  aria-pressed={mode === 'demo'}
                  onClick={() => {
                    stopMic()
                    liveRef.current.sim = null
                    setMicError(false)
                    setMode(mode === 'demo' ? 'idle' : 'demo')
                  }}
                >
                  {t('demo')}
                </button>
              </div>
              <button type="button" className={`${style.btn} ${style.primary} ${style.done}`} onClick={() => setOpen(false)}>
                {t('done')}
              </button>
            </div>
          )}
        </div>

        {micError && <p className={style.error}>{t('micError')}</p>}

        <section aria-live="polite" className={style.readout} style={{ opacity: live && !fresh ? 0.55 : 1 }}>
          <div className={style.noteCol}>
            <div className={style.noteRow} style={{ color: live ? undefined : 'var(--border-strong)' }}>
              <span className={style.note}>{heard ? heard.letter : '—'}</span>
              <span className={style.side}>
                <span className={style.acc}>{heard?.acc}</span>
                <span className={style.oct}>{heard?.oct}</span>
              </span>
            </div>
            <p className={style.freq}>{live ? `${L.freq.toFixed(2)} Hz` : ''}</p>
          </div>
          <div className={style.centsCol}>
            <p className={style.centsRow} style={{ color: tone }}>
              <span className={style.cents}>{live ? `${c > 0.5 ? '+' : c < -0.5 ? '−' : ''}${ca.toFixed(0)}` : '—'}</span>
              <span className={style.unit}>{t('cents')}</span>
            </p>
            <p className={style.hint}>{hint}</p>
          </div>
        </section>

        <div className={style.meters}>
          <svg viewBox={`0 0 ${dw} 96`} aria-hidden="true" className={style.dial}>
            <rect x={cx + (-tol - shown) * px} y="30" width={tol * 2 * px} height="44" rx="3" className={style.zone} />
            <line x1="0" y1="74" x2={dw} y2="74" className={style.baseline} />
            {ticks.map((k) => (
              <line
                key={k.c}
                x1={k.x}
                x2={k.x}
                y1={k.major ? 40 : k.mid ? 52 : 62}
                y2="74"
                className={style.tick}
                strokeWidth={k.major ? 1.4 : 1}
                opacity={k.major ? 0.85 : k.mid ? 0.5 : 0.28}
              />
            ))}
            {ticks
              .filter((k) => k.major)
              .map((k) => (
                <text key={k.c} x={k.x} y="20" className={style.tickLabel}>
                  {fmt(k.c)}
                </text>
              ))}
            <line x1={cx} y1="4" x2={cx} y2="92" stroke={tone} strokeWidth="10" opacity=".14" />
            <line x1={cx} y1="26" x2={cx} y2="92" stroke={tone} strokeWidth="2" />
            <path d={`M${cx - 7} 24h14l-7 9z`} fill={tone} />
          </svg>
          <svg viewBox="0 0 500 36" preserveAspectRatio="none" aria-hidden="true" className={style.hist}>
            <rect x="0" y={18 - (tol / 50) * 16} width="500" height={(tol / 50) * 32} className={style.zone} />
            <path d={histD} vectorEffect="non-scaling-stroke" className={style.histLine} />
          </svg>
        </div>

        <button type="button" className={`${style.btn} ${style.primary} ${style.micb}`} onClick={toggleMic}>
          {micIcon}
          {micLabel}
        </button>
      </main>
    </div>
  )
}
