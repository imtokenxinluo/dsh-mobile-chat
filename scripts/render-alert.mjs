// Render the two in-page alert sounds to a WAV so the tone can be auditioned
// on the desktop (same frequencies, envelope and harmonic as app.js).
import fs from 'node:fs'
import path from 'node:path'

const RATE = 44100

function tone(samples, freq, offset, duration, peak) {
  const start = Math.floor(offset * RATE)
  const count = Math.floor((duration + 0.03) * RATE)
  for (let i = 0; i < count; i += 1) {
    const t = i / RATE
    const at = start + i
    if (at >= samples.length) break
    const attack = 0.015
    const gain = t < attack ? t / attack : Math.exp(-(t - attack) / (duration * 0.45))
    const phase = 2 * Math.PI * freq * t
    // triangle from a sine series (first two terms) plus an octave harmonic
    const tri = Math.sin(phase) - Math.sin(3 * phase) / 9
    const harm = Math.sin(2 * phase) * 0.35
    samples[at] += peak * gain * (tri + harm)
  }
}

function render(sequence, padSeconds) {
  const total = padSeconds * RATE
  const samples = new Float32Array(total)
  for (const [freq, offset, duration, peak] of sequence) tone(samples, freq, offset, duration, peak ?? 0.55)
  return samples
}

const done = [ [1318, 0, 0.12], [1760, 0.16, 0.12], [2093, 0.32, 0.22] ]
const approval = [ [1046, 0, 0.14], [1318, 0.18, 0.14], [1046, 0.36, 0.14], [1318, 0.54, 0.22] ]

const parts = [
  render(done, 0.8),
  render(new Float32Array(0), 0),
  render(approval, 1.1),
  render(done, 0.8),
]

const gap = new Float32Array(Math.floor(ENTRY_GAP() * RATE))
function ENTRY_GAP() { return 0.7 }

const chunks = []
for (const [index, part] of parts.entries()) {
  if (part.length > 0) chunks.push(part)
  if (index < parts.length - 1) chunks.push(gap)
}

const totalLength = chunks.reduce((sum, c) => sum + c.length, 0)
const mono = new Float32Array(totalLength)
let cursor = 0
for (const chunk of chunks) {
  mono.set(chunk, cursor)
  cursor += chunk.length
}

// 16-bit PCM WAV, mono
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

const out = path.join('D:/tool/claude_code/dsh-mobile-chat/preview', 'alert-preview.wav')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, Buffer.concat([header, data]))
console.log('wrote', out, fs.statSync(out).size, 'bytes,', (totalLength / RATE).toFixed(1), 's')
