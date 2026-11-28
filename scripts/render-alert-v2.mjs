// Render the new bell-like chime to a WAV for auditioning.
import fs from 'node:fs'
import path from 'node:path'

const RATE = 44100

function chime(samples, freq, offset, duration, peak) {
  const partials = [[1, 1], [2, 0.4], [3, 0.18], [4.2, 0.08]]
  for (const [mult, amp] of partials) {
    const decay = duration / (1 + (mult - 1) * 0.7)
    const start = Math.floor(offset * RATE)
    const count = Math.floor((decay + 0.05) * RATE)
    for (let i = 0; i < count; i += 1) {
      const t = i / RATE
      const at = start + i
      if (at >= samples.length) break
      const attack = 0.006
      const gain = t < attack ? t / attack : Math.exp(-(t - attack) / (decay * 0.35))
      const value = Math.sin(2 * Math.PI * freq * mult * t) * peak * amp * gain
      samples[at] += value
    }
  }
}

function render(sequence, seconds) {
  const samples = new Float32Array(Math.floor(seconds * RATE))
  for (const [freq, offset, duration, peak] of sequence) chime(samples, freq, offset, duration, peak)
  return samples
}

const done = [[1046, 0, 0.6, 0.3], [1568, 0.16, 0.75, 0.26]]
const approval = [[880, 0, 0.55, 0.28], [1174, 0.18, 0.55, 0.26], [880, 0.5, 0.55, 0.24], [1174, 0.68, 0.7, 0.22]]

const gap = new Float32Array(Math.floor(0.8 * RATE))
const parts = [render(done, 1.2), gap, render(approval, 1.6), gap, render(done, 1.2)]
const total = parts.reduce((sum, part) => sum + part.length, 0)
const mono = new Float32Array(total)
let cursor = 0
for (const part of parts) {
  mono.set(part, cursor)
  cursor += part.length
}

const data = Buffer.alloc(mono.length * 2)
for (let i = 0; i < mono.length; i += 1) {
  const clamped = Math.max(-1, Math.min(1, mono[i]))
  data.writeInt16LE(Math.round(clamped * 32767), i * 2)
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

const out = path.join('D:/tool/claude_code/dsh-mobile-chat/preview', 'alert-preview-v2.wav')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, Buffer.concat([header, data]))
console.log('wrote', out, fs.statSync(out).size, 'bytes,', (total / RATE).toFixed(1), 's')
