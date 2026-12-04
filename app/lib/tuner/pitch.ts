export type Naming = 'letter' | 'solfege'
export type Accidental = 'sharp' | 'flat'

export type NoteParts = {
  /** 不含升降記號的音名，例如 C、Sol */
  letter: string
  /** ♯、♭ 或空字串 */
  acc: string
  oct: number
  /** 音名加八度，例如 E2、Sol♯3 */
  full: string
}

const NAMES: Record<Naming, Record<Accidental, string[]>> = {
  letter: {
    sharp: ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'],
    flat: ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'],
  },
  solfege: {
    sharp: ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'],
    flat: ['Do', 'Re♭', 'Re', 'Mi♭', 'Mi', 'Fa', 'Sol♭', 'Sol', 'La♭', 'La', 'Si♭', 'Si'],
  },
}

/**
 * MIDI 音號轉頻率。
 * @param midi MIDI 音號，69 = A4
 * @param a4 A4 標準音（Hz）
 * @returns 頻率（Hz）
 */
export function midiToHz(midi: number, a4: number): number {
  return a4 * 2 ** ((midi - 69) / 12)
}

/**
 * 頻率轉最近的 MIDI 音號。
 * @param hz 頻率（Hz）
 * @param a4 A4 標準音（Hz）
 * @returns 四捨五入後的 MIDI 音號
 */
export function hzToMidi(hz: number, a4: number): number {
  return Math.round(69 + 12 * Math.log2(hz / a4))
}

/**
 * 兩個頻率差幾音分。
 * @param hz 聽到的頻率
 * @param target 目標頻率
 * @returns 音分，正值代表偏高
 */
export function centsOff(hz: number, target: number): number {
  return 1200 * Math.log2(hz / target)
}

/**
 * 拆出音名的各部分，給介面分開排版。
 * @param midi MIDI 音號
 * @param naming 字母或唱名
 * @param acc 黑鍵用升記號或降記號
 * @returns 音名、記號、八度與完整寫法
 */
export function noteParts(midi: number, naming: Naming, acc: Accidental): NoteParts {
  const name = NAMES[naming][acc][((midi % 12) + 12) % 12]
  const oct = Math.floor(midi / 12) - 1
  return {
    letter: name.replace(/[♯♭]/, ''),
    acc: name.match(/[♯♭]/)?.[0] ?? '',
    oct,
    full: name + oct,
  }
}

/**
 * 找出頻率最接近的弦（以音程比較，不是 Hz 差）。
 * @param hz 聽到的頻率
 * @param strings 各弦的目標頻率
 * @returns 弦的索引
 */
export function nearestString(hz: number, strings: number[]): number {
  let best = 0
  for (let i = 1; i < strings.length; i++) {
    if (Math.abs(Math.log2(hz / strings[i])) < Math.abs(Math.log2(hz / strings[best]))) best = i
  }
  return best
}

/**
 * 音量門檻：靈敏度越高，越小聲也算數。
 * @param sens 靈敏度 0–100
 * @returns RMS 門檻
 */
export function rmsGate(sens: number): number {
  return 0.03 * (1 - sens / 100) ** 2 + 0.001
}

/**
 * 用 McLeod 法（NSDF）找基頻：取第一個夠高的峰，避免抓到高八度。
 * @param buf 時域取樣
 * @param sampleRate 取樣率
 * @param minHz 要偵測的最低頻率
 * @returns 基頻（Hz），聽不出明確音高時回傳 null
 */
export function detectPitch(buf: Float32Array, sampleRate: number, minHz: number): number | null {
  const n = buf.length
  const maxLag = Math.min(Math.floor(sampleRate / minHz), n >> 1)
  const minLag = Math.floor(sampleRate / 1500)
  const ns = new Float32Array(maxLag + 2)
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let acf = 0
    let m = 0
    for (let i = 0; i < n - lag; i++) {
      const a = buf[i]
      const b = buf[i + lag]
      acf += a * b
      m += a * a + b * b
    }
    ns[lag] = m ? (2 * acf) / m : 0
  }

  // 跳過 lag 0 附近的第一段正值，之後每段正值取最高點當候選峰
  let lag = minLag
  while (lag < maxLag && ns[lag] > 0) lag++
  const peaks: [number, number][] = []
  let best = -1
  let bestLag = -1
  for (; lag <= maxLag; lag++) {
    if (ns[lag] > 0) {
      if (ns[lag] > best) {
        best = ns[lag]
        bestLag = lag
      }
    } else if (bestLag > 0) {
      peaks.push([bestLag, best])
      best = -1
      bestLag = -1
    }
  }
  if (bestLag > 0) peaks.push([bestLag, best])
  if (!peaks.length) return null

  const top = Math.max(...peaks.map((p) => p[1]))
  const pk = peaks.find((p) => p[1] >= 0.9 * top)!
  if (pk[1] < 0.6) return null

  const [L] = pk
  const x0 = ns[L - 1]
  const x1 = ns[L]
  const x2 = ns[L + 1]
  const den = x0 - 2 * x1 + x2
  return sampleRate / (L + (den ? (x0 - x2) / (2 * den) : 0))
}
