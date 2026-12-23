/**
 * Host half of dsh-mobile-chat.
 *
 * Serves the phone page at `/m`, the QR image at `/m/qr.png`, and a local-only
 * `/m/info` that hands the desktop panel a fresh pairing ticket.
 *
 * Scanning is a *pairing* step, not a login: the QR carries a single-use ticket
 * (`?k=<ticket>`, 5 minutes) that is consumed the first time it is redeemed.
 * Afterwards the phone uses the device credential it received, so a stale QR
 * screenshot is worthless and the URL is never a long-lived password.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import QRCode from 'qrcode'

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'web')

/** Only these files are reachable; anything else is a 404, so no path traversal. */
const FILES = new Map([
  ['/m', { name: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/m/', { name: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/m/index.html', { name: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/m/app.js', { name: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/m/style.css', { name: 'style.css', type: 'text/css; charset=utf-8' }],
  ['/m/manifest.json', { name: 'manifest.json', type: 'application/manifest+json; charset=utf-8' }],
  ['/m/icon-192.png', { name: 'icon-192.png', type: 'image/png' }],
  ['/m/icon-512.png', { name: 'icon-512.png', type: 'image/png' }],
])

export const name = 'dsh-mobile-chat'
export const inject = ['webServer']

/**
 * Whether the request comes from this machine (loopback or the bound address).
 * @param req - incoming request.
 * @param host - the server's bind address.
 * @returns true for same-machine callers.
 */
function isLocalRequest(req, host) {
  const raw = req.socket?.remoteAddress ?? ''
  const address = raw.startsWith('::ffff:') ? raw.slice(7) : raw
  return address === '127.0.0.1' || address === '::1' || address === host
}

/** Pairing code cache: the control plane rotates it, so keep the window short. */
let codeCache = { value: null, at: 0 }

/**
 * `/session-archive/list` scans the whole session store on every call (~7 s on
 * a busy profile). Serve the last answer immediately and refresh it in the
 * background once it turns stale, so no request ever waits for the scan.
 */
const ARCHIVE_STALE_MS = 60_000
const EMPTY_ARCHIVE = { items: [], at: 0, refreshing: false, refreshFailed: false }
let archiveCache = EMPTY_ARCHIVE

/**
 * Ask the archive plugin for a fresh list. Never rejects: a failure is recorded
 * on the cache so the next caller can tell the page its copy is stale.
 * @param origin - this server's own origin.
 */
async function refreshArchive(origin) {
  if (archiveCache.refreshing) return
  archiveCache = { ...archiveCache, refreshing: true }
  try {
    const response = await fetch(`${origin}/session-archive/list`, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`status ${String(response.status)}`)
    const body = await response.json()
    const items = Array.isArray(body.items) ? body.items : []
    archiveCache = { items, at: Date.now(), refreshing: false, refreshFailed: false }
  } catch {
    archiveCache = { ...archiveCache, refreshing: false, refreshFailed: true }
  }
}

/**
 * @param origin - this server's own origin.
 * @param force - wait for a fresh scan (used right after a restore).
 * @returns cached entries plus the age and refresh state of that copy.
 */
async function readArchive(origin, force = false) {
  const empty = archiveCache.at === 0
  if (force || empty) await refreshArchive(origin)
  else if (Date.now() - archiveCache.at > ARCHIVE_STALE_MS) void refreshArchive(origin)
  return {
    items: archiveCache.items,
    cached: !empty,
    ageMs: archiveCache.at === 0 ? null : Date.now() - archiveCache.at,
    refreshing: archiveCache.refreshing,
    refreshFailed: archiveCache.refreshFailed,
  }
}

/**
 * Read the current 6-digit pairing code from the mobile plugin's control plane.
 * @param origin - this server's own origin.
 * @returns the code, or null when the mobile plugin is not installed.
 */
async function readPairingCode(origin) {
  if (Date.now() - codeCache.at < 3000) return codeCache.value
  try {
    const response = await fetch(`${origin}/api/relay/status`, { signal: AbortSignal.timeout(2500) })
    if (!response.ok) throw new Error(`status ${String(response.status)}`)
    const body = await response.json()
    const value = typeof body.pairingCode === 'string' ? body.pairingCode : null
    codeCache = { value, at: Date.now() }
    return value
  } catch {
    codeCache = { value: null, at: Date.now() }
    return null
  }
}

/** Send a JSON body with no-store caching. */
function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/**
 * Pairing tickets: the QR carries a short-lived, single-use ticket, not a
 * long-lived key. Scanning therefore "matches" a device instead of logging in
 * with a URL; once paired the phone relies on its own device credential.
 */
const TICKET_TTL_MS = 5 * 60_000
const tickets = new Map()

/** Drop expired tickets so the map cannot grow without bound. */
function pruneTickets() {
  const now = Date.now()
  for (const [id, ticket] of tickets) {
    if (ticket.expiresAt < now) tickets.delete(id)
  }
}

/**
 * A ticket may pair a few devices (WeChat's webview and the system browser are
 * separate sandboxes on the same phone), but it stays short-lived.
 */
const TICKET_MAX_USES = 5

function createTicket() {
  pruneTickets()
  const id = randomUUID()
  tickets.set(id, { expiresAt: Date.now() + TICKET_TTL_MS, uses: 0 })
  return id
}

/** Redeem one use of a ticket; expired or exhausted tickets are refused. */
function consumeTicket(id) {
  if (typeof id !== 'string' || id === '') return false
  pruneTickets()
  const ticket = tickets.get(id)
  if (ticket === undefined) return false
  if (ticket.uses >= TICKET_MAX_USES) return false
  ticket.uses += 1
  return true
}

/** Device names are shown in the plugin's device list; keep them short and plain. */
function cleanDeviceName(value) {
  if (typeof value !== 'string') return 'phone'
  const trimmed = value.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40)
  return trimmed === '' ? 'phone' : trimmed
}

/** The 6-digit code rotates after every success, so pairings must not overlap. */
let pairQueue = Promise.resolve()

/**
 * One pairing attempt; retries once with a re-read code when the cached one was
 * already consumed by another phone.
 */
async function requestPair(origin, deviceName) {
  const code = await readPairingCode(origin)
  if (code === null) return null
  const post = async (pairingCode) => {
    const response = await fetch(`${origin}/api/mobile/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairingCode, device: { name: deviceName, platform: 'web' } }),
      signal: AbortSignal.timeout(10_000),
    })
    const body = await response.json().catch(() => ({}))
    return { ok: response.ok && body.ok !== false, status: response.status, body }
  }
  let result = await post(code)
  if (!result.ok && result.status === 401) {
    codeCache = { value: null, at: 0 }
    const fresh = await readPairingCode(origin)
    if (fresh !== null && fresh !== code) result = await post(fresh)
  }
  return result
}

/**
 * Exchange a pairing ticket for a real device credential (the 6-digit code
 * stays internal and is never shown anywhere).
 */
async function pairDevice(origin, ticketId, deviceName) {
  if (!consumeTicket(ticketId)) {
    return { status: 403, body: { ok: false, error: '二维码已失效（过期或用满了），请在电脑上重新打开面板' } }
  }
  const run = pairQueue.then(() => requestPair(origin, deviceName), () => requestPair(origin, deviceName))
  pairQueue = run.then(() => {}, () => {})
  let result
  try {
    result = await run
  } catch (error) {
    return { status: 502, body: { ok: false, error: String(error) } }
  }
  if (result === null) {
    return { status: 503, body: { ok: false, error: 'pairing unavailable' } }
  }
  if (!result.ok) {
    return {
      status: 502,
      body: { ok: false, error: result.body.error?.message ?? result.body.error ?? `pair ${String(result.status)}` },
    }
  }
  return { status: 200, body: result.body }
}

/**
 * @param ctx - host plugin context; needs `webServer`.
 */
export function apply(ctx) {
  const origin = ctx.webServer.getOrigin()

  /** Public base (tunnel/domain) for QR links; falls back to the LAN origin. */
  function externalOrigin() {
    const configured = process.env.DSH_MOBILE_PUBLIC_URL
    if (typeof configured === 'string' && configured.trim() !== '') return configured.trim().replace(/\/+$/, '')
    return origin
  }

  const handler = async (req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const path = url.pathname

    if (path === '/m/info') {
      if (!isLocalRequest(req, ctx.webServer.host)) return sendJson(res, 403, { ok: false, error: 'local only' })
      const ticket = createTicket()
      return sendJson(res, 200, {
        ok: true,
        base: `${externalOrigin()}/m/index.html`,
        url: `${externalOrigin()}/m/index.html?k=${encodeURIComponent(ticket)}`,
        expiresInMs: TICKET_TTL_MS,
      })
    }

    if (path === '/m/pair') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'use POST' })
      let body = ''
      for await (const chunk of req) body += chunk
      let payload = {}
      try {
        payload = JSON.parse(body)
      } catch {
        return sendJson(res, 400, { ok: false, error: 'bad json' })
      }
      const result = await pairDevice(origin, payload?.k, cleanDeviceName(payload?.name))
      return sendJson(res, result.status, result.body)
    }

    if (path === '/m/qr.png') {
      // Every render gets its own single-use ticket; `_=123` style cache
      // busters are ignored because only `k` is read.
      const given = url.searchParams.get('k')
      const ticket = given !== null && given !== '' ? given : createTicket()
      const target = `${externalOrigin()}/m/index.html?k=${encodeURIComponent(ticket)}`
      const png = await QRCode.toBuffer(target, { type: 'png', width: 560, margin: 1 })
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
      res.end(png)
      return
    }

    if (path === '/m/archive') {
      const fresh = url.searchParams.get('fresh') === '1'
      const result = await readArchive(origin, fresh)
      return sendJson(res, 200, { ok: true, ...result })
    }

    const file = FILES.get(path)
    if (file === undefined) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return
    }
    const body = await readFile(join(webRoot, file.name))
    res.writeHead(200, { 'content-type': file.type, 'cache-control': 'no-cache' })
    res.end(body)
  }

  // DSH 0.3 起，路由不声明 auth 就按 required 处理：手机没有桌面会话 Cookie，
  // 会在宿主网关层被 401，连配对页都看不到。这里显式匿名——安全由 handler 里的
  // 设备凭据校验（guarded）与 /m/info 的 localOnly 负责。
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/m', handler, auth: 'anonymous' }), 'dsh-mobile-chat: routes')

  // Warm the archive cache so the first phone hit is not the one paying for
  // the archive plugin's full scan.
  const warm = setTimeout(() => { void readArchive(origin) }, 4000)
  ctx.effect(() => () => clearTimeout(warm), 'dsh-mobile-chat: archive warmup')
}
