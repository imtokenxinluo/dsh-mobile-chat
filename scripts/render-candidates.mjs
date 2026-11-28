// Render three candidate alert sounds so the user can pick by ear.
import fs from 'node:fs'
import path from 'node:path'

const RATE = 44100

function note(samples, freq, offset, duration, peak, opts = {}) {
  const { attack = 0.008, decayShape = 0.32, harmonics = [[1, 1]] } = opts
  const start = Math.floor(offset * RATE)
  const count = Math.floor((duration + 0.1) * RATE)
  for (let i = 0; i < count; i += 1) {
    const t = i / RATE
    const at = start + i
    if (at >= samples.length) break
    const gain = t < attack ? t / attack : Math.exp(-(t - attack) / (duration * decayShape))
    let value = 0
    for (const [mult, amp] of harmonics) {
      value += Math.sin(2 * Math.PI * freq * mult * t) * amp
    }
    samples[at] += value * peak * gain
  }
}

function echo(samples, delayMs, feedback) {
  const out = Float32Array.from(samples)
  const delay = Math.floor((delayMs / 1000) * RATE)
  for (let i = delay; i < out.length; i += 1) {
    out[i] += out[i - delay] * feedback
  }
  return out
}

function render(seconds, draw) {
  const samples = new Float32Array(Math.floor(seconds * RATE))
  draw(samples)
  return samples
}

// A: single warm ding with a soft echo
const a = echo(render(1.6, (s) => {
  note(s, 1318, 0, 0.7, 0.32, { harmonics: [[1, 1], [2.01, 0.25], [3, 0.08]] })
}), 190, 0.28)

// B: rising arpeggio (C6-E6-G6), soft sines
const b = echo(render(1.7, (s) => {
  note(s, 1046, 0, 0.5, 0.24)
  note(s, 1318, 0.12, 0.5, 0.24)
  note(s, 1568, 0.24, 0.8, 0.22)
}), 160, 0.2)

// C: low wooden knock then a high ding
const c = echo(render(1.7, (s) => {
  note(s, 392, 0, 0.25, 0.3, { harmonics: [[1, 1], [2, 0.3]] })
  note(s, 1568, 0.16, 0.8, 0.26)
}), 210, 0.24)

const gap = new Float32Array(Math.floor(0.6 * RATE))
const parts = []
for (const [index, variant] of [a, b, c].entries()) {
  parts.push(variant)
  if (index < 2) parts.push(gap)
}
const total = parts.reduce((sum, part) => sum + part.length, 0)
const mono = new Float32Array(total)
let cursor = 0
for (const part of parts) {
  mono.set(part, cursor)
  cursor += part.length
}

const data = Buffer.alloc(mono.length * 2)
for (let i = 0; i < mono.length; i += 1) {
  data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mono[i])) * 32767), i * 2)
}
const header = Buffer.alloc(44)
header.write('RIFF', 0)
header.writeUInt32LE(36 + data.length, 4)
header.write('WAVE', 8)
header.write('fmt ', 12)
header.writeUInt32LE(16, 16)
header.writeUInt16LE(1, 20)
header.writeUInt16LE(1, 22)
header.writeUInt32LE(RATE, 24)
header.writeUInt32LE(RATE * 2, 28)
header.writeUInt16LE(2, 32)
header.writeUInt16LE(16, 34)
header.write('data', 36)
header.writeUInt32LE(data.length, 40)

const out = path.join('D:/tool/claude_code/dsh-mobile-chat/preview', 'alert-candidates.wav')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, Buffer.concat([header, data]))
console.log('wrote', out, fs.statSync(out).size, 'bytes,', (total / RATE).toFixed(1), 's')
