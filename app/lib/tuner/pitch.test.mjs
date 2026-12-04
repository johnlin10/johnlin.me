// node --test app/lib/tuner/pitch.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectPitch, nearestString, noteParts, centsOff, midiToHz } from './pitch.ts'

const SR = 48000

/** 產生帶泛音的合成弦聲 */
function tone(f, harmonics = [1, 0.6, 0.4, 0.25]) {
  const buf = new Float32Array(4096)
  for (let i = 0; i < buf.length; i++) {
    buf[i] = harmonics.reduce((s, a, h) => s + a * Math.sin((2 * Math.PI * f * (h + 1) * i) / SR), 0) * 0.3
  }
  return buf
}

test('偵測吉他六條空弦，誤差在 1 音分內', () => {
  for (const m of [40, 45, 50, 55, 59, 64]) {
    const f = midiToHz(m, 440)
    const got = detectPitch(tone(f), SR, 82.41 * 0.7)
    assert.ok(got && Math.abs(centsOff(got, f)) < 1, `${m}: ${got} vs ${f}`)
  }
})

test('第二泛音比基頻強時不會抓成高八度', () => {
  const f = 110
  const got = detectPitch(tone(f, [0.5, 1, 0.3]), SR, 50)
  assert.ok(Math.abs(centsOff(got, f)) < 5, String(got))
})

test('貝斯低音 E1 也抓得到', () => {
  const f = midiToHz(28, 440)
  const got = detectPitch(tone(f), SR, f * 0.7)
  assert.ok(got && Math.abs(centsOff(got, f)) < 2, String(got))
})

test('雜訊不回傳音高', () => {
  const buf = new Float32Array(4096).map(() => Math.random() - 0.5)
  assert.equal(detectPitch(buf, SR, 50), null)
})

test('以音程判斷最近的弦', () => {
  const strs = [40, 45, 50, 55, 59, 64].map((m) => midiToHz(m, 440))
  assert.equal(nearestString(85, strs), 0)
  assert.equal(nearestString(midiToHz(58.4, 440), strs), 4)
})

test('音名拆解', () => {
  assert.deepEqual(noteParts(61, 'letter', 'flat'), { letter: 'D', acc: '♭', oct: 4, full: 'D♭4' })
  assert.equal(noteParts(40, 'solfege', 'sharp').full, 'Mi2')
})
