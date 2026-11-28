/**
 * Browser half of dsh-mobile-chat.
 *
 * Adds one phone icon to the session header. Clicking it opens a QR sheet with
 * the phone URL (and the current pairing code, so scanning lands ready to use).
 */
window.__ModuleLoader__.load({
  id: 'dsh-mobile-chat',
  factory: (require) => {
    let React
    try {
      React = require('react')
    } catch {
      // Without the shared React module the icon cannot render; keep the row
      // harmless instead of failing the whole client composition.
      return { default: { name: 'dsh-mobile-chat', apply() {} } }
    }
    const h = React.createElement

    const STYLE_ID = 'dsh-mobile-chat-style'
    const CSS = `
.dshmw-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:inherit;cursor:pointer;opacity:.75}
.dshmw-btn:hover{opacity:1;background:color-mix(in srgb, currentColor 10%, transparent)}
.dshmw-fab{position:fixed;right:14px;bottom:calc(96px + env(safe-area-inset-bottom, 0px));width:44px;height:44px;border-radius:22px;border:1px solid rgba(127,127,127,.25);background:#fff;color:#1f2328;box-shadow:0 8px 24px rgba(0,0,0,.18);z-index:2147482900}
@media (prefers-color-scheme: dark){.dshmw-fab{background:#1d2026;color:#e6e8eb}}
.dshmw-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.42);z-index:2147483000;display:grid;place-items:center;padding:24px}
.dshmw-card{width:min(360px,92vw);background:#fff;color:#1f2328;border-radius:16px;padding:18px 18px 14px;box-shadow:0 24px 64px rgba(0,0,0,.28);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;position:relative}
@media (prefers-color-scheme: dark){.dshmw-card{background:#1d2026;color:#e6e8eb}}
.dshmw-card h3{margin:0 0 2px;font-size:16px;font-weight:600}
.dshmw-card p{margin:6px 0 0;color:#6b7280;font-size:12.5px}
.dshmw-qr{display:block;width:100%;max-width:240px;margin:12px auto;border-radius:10px;background:#fff}
.dshmw-url{word-break:break-all;font-size:12px;color:#6b7280;text-align:center}
.dshmw-code{margin:10px 0 0;text-align:center;font-size:13px;color:#6b7280}
.dshmw-code b{font-size:20px;letter-spacing:3px;color:inherit}
.dshmw-actions{display:flex;gap:8px;margin-top:14px}
.dshmw-actions button{flex:1;height:38px;border-radius:10px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;font-size:13.5px;cursor:pointer}
.dshmw-actions button.primary{background:#4d6bfe;border-color:transparent;color:#fff}
.dshmw-devices{margin-top:14px;border-top:1px solid rgba(127,127,127,.25);padding-top:10px}
.dshmw-dev-title{font-size:12.5px;font-weight:600;margin-bottom:6px}
.dshmw-dev-hint{font-weight:400;opacity:.6}
.dshmw-dev-list{max-height:150px;overflow:auto;font-size:12.5px}
.dshmw-dev-row{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px dashed rgba(127,127,127,.18)}
.dshmw-dev-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshmw-dev-when{opacity:.6;white-space:nowrap}
.dshmw-dev-revoke{border:1px solid rgba(127,127,127,.35);background:transparent;color:#d9534f;border-radius:999px;padding:2px 8px;font-size:11.5px;cursor:pointer}
.dshmw-dev-revoke:disabled{opacity:.5}
.dshmw-dev-tidy{margin-top:8px;width:100%;border:1px dashed rgba(127,127,127,.4);background:transparent;color:inherit;border-radius:8px;padding:6px 0;font-size:12px;cursor:pointer;opacity:.75}
.dshmw-dev-tidy:disabled{opacity:.4}.dshmw-close{position:absolute;top:8px;right:10px;border:0;background:transparent;color:inherit;font-size:20px;line-height:1;cursor:pointer;opacity:.6}
`

    /** Relative time for the device rows. */
    function ago(ts) {
      if (typeof ts !== 'number' || ts <= 0) return '未知'
      const diff = Date.now() - ts
      if (diff < 60_000) return '刚刚'
      if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
      if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
      return `${Math.floor(diff / 86_400_000)} 天前`
    }

    /** Paired devices live behind a local-only control-plane route. */
    async function loadDevices(sheet) {
      const list = sheet.querySelector('.dshmw-dev-list')
      if (list === null) return
      try {
        const response = await fetch('/api/relay/devices', { headers: { accept: 'application/json' } })
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        const body = await response.json()
        const devices = Array.isArray(body) ? body : (body.devices || [])
        if (devices.length === 0) {
          list.innerHTML = ''
          return
        }
        list.innerHTML = ''
        for (const device of devices) {
          const row = document.createElement('div')
          row.className = 'dshmw-dev-row'
          row.innerHTML = '<span class="dshmw-dev-name"></span><span class="dshmw-dev-when"></span><button class="dshmw-dev-revoke">断开</button>'
          row.querySelector('.dshmw-dev-name').textContent = device.name || String(device.deviceId || '').slice(0, 8) || '未命名'
          row.querySelector('.dshmw-dev-when').textContent = ago(device.lastSeenAt)
          row.querySelector('.dshmw-dev-revoke').addEventListener('click', async (event) => {
            const button = event.currentTarget
            const label = device.name || '这台设备'
            if (!window.confirm(`断开「${label}」？该设备会立即失效，需要重新扫码才能再连。`)) return
            button.disabled = true
            try {
              const res = await fetch('/api/relay/devices/revoke', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ deviceId: device.deviceId }),
              })
              const payload = await res.json().catch(() => ({}))
              if (payload.ok === false) throw new Error(payload.error?.message || '断开失败')
              await loadDevices(sheet)
            } catch (error) {
              button.disabled = false
              row.querySelector('.dshmw-dev-when').textContent = `失败：${error.message}`
            }
          })
          list.appendChild(row)
        }

        // Same phone rescanned from another browser sandbox shows up as a new
        // device with the same name; offer a one-click collapse per name.
        const groups = new Map()
        for (const device of devices) {
          const key = String(device.name || '(未命名)').split(' · ')[0]
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(device)
        }
        const duplicated = [...groups.values()].filter((group) => group.length > 1)
        if (duplicated.length > 0) {
          const tidy = document.createElement('button')
          tidy.type = 'button'
          tidy.className = 'dshmw-dev-tidy'
          tidy.textContent = '清理重复设备'
          tidy.addEventListener('click', async () => {
            if (!window.confirm('同名设备只保留最后活跃的一台，其余全部断开？')) return
            tidy.disabled = true
            for (const group of duplicated) {
              const sorted = [...group].sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
              for (const device of sorted.slice(1)) {
                try {
                  await fetch('/api/relay/devices/revoke', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ deviceId: device.deviceId }),
                  })
                } catch {
                  /* keep going: one failure should not stop the rest */
                }
              }
            }
            await loadDevices(sheet)
          })
          list.appendChild(tidy)
        }
      } catch (error) {
        list.textContent = `读不到设备列表（${error.message}）——请在本机浏览器打开此面板`
      }
    }
    function closeSheet() {
      const sheet = document.getElementById('dshmw-sheet')
      if (sheet !== null) {
        const timer = Number(sheet.dataset.timer || 0)
        if (timer > 0) window.clearInterval(timer)
        sheet.remove()
      }
      document.removeEventListener('keydown', onKey)
    }

    function onKey(event) {
      if (event.key === 'Escape') closeSheet()
    }

    async function openSheet() {
      if (document.getElementById('dshmw-sheet') !== null) return
      const qrSrc = `/m/qr.png?_=${String(Date.now())}`

      const sheet = document.createElement('div')
      sheet.id = 'dshmw-sheet'
      sheet.className = 'dshmw-backdrop'
      sheet.innerHTML = `
        <div class="dshmw-card" role="dialog" aria-modal="true" aria-label="扫描匹配访问">
          <button class="dshmw-close" aria-label="关闭">×</button>
          <h3>扫描匹配访问</h3>
          <img class="dshmw-qr" src="${qrSrc}" alt="扫描匹配访问二维码">
          <div class="dshmw-devices">
            <div class="dshmw-dev-list">加载中…</div>
          </div>
        </div>`
      document.body.appendChild(sheet)
      void loadDevices(sheet)
      // A ticket lives five minutes; refresh the image quietly so a panel left
      // open still shows a usable code.
      const timer = window.setInterval(() => {
        const image = sheet.querySelector('.dshmw-qr')
        if (image !== null) image.src = `/m/qr.png?_=${String(Date.now())}`
      }, 240_000)
      sheet.dataset.timer = String(timer)

      sheet.addEventListener('click', (event) => {
        const target = event.target
        if (target === sheet) return closeSheet()
        if (!(target instanceof HTMLElement)) return
        if (target.classList.contains('dshmw-close')) return closeSheet()
      })
      document.addEventListener('keydown', onKey)
    }

    const phoneIcon = () =>
      h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('rect', { x: 7, y: 2.5, width: 10, height: 19, rx: 2.2 }),
        h('path', { d: 'M11 5.5h2' }))

    function MobileWebButton() {
      return h('button', {
        className: 'dshmw-btn',
        type: 'button',
        title: '手机访问（二维码）',
        'aria-label': '手机访问',
        onClick: () => { void openSheet() },
      }, phoneIcon())
    }

    function apply(ctx) {
      ctx.effect(() => {
        const tag = document.createElement('style')
        tag.id = STYLE_ID
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => {
          tag.remove()
          closeSheet()
        }
      }, 'dsh-mobile-chat: styles')

      // Floating entry point: always present (home screen included), so the
      // QR is reachable even when no session header is on screen.
      ctx.effect(() => {
        const fab = document.createElement('button')
        fab.className = 'dshmw-btn dshmw-fab'
        fab.type = 'button'
        fab.title = '手机访问（二维码）'
        fab.setAttribute('aria-label', '手机访问')
        fab.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 5.5h2"/></svg>'
        fab.addEventListener('click', () => { void openSheet() })
        document.body.appendChild(fab)
        return () => fab.remove()
      }, 'dsh-mobile-chat: floating entry')

      ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
        name: 'conversation.session.header.actions',
        id: 'mobile-web-qr',
        order: 30,
      }, MobileWebButton))
    }

    return { default: { name: 'dsh-mobile-chat', inject: ['slots'], apply } }
  },
})
