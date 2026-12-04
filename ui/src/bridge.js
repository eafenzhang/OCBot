// window.dsBotApp for CEF.
//
// Electron's preload.cjs exposes this object through contextBridge. CEF has no
// preload, so the same surface is re-created here and injected before the document
// script runs (see crates/ocbot-surface). Only the members the UI actually reads
// are implemented; the rest stay absent so feature-detect code takes its web path.

const call = async (path, body) => {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

const fire = (path, body) => { void call(path, body).catch(() => {}) }

const bridge = {
  // No start window: the team view is already mounted when this page loads.
  ready: () => {},

  systemLanguage: async () => navigator.language,
  onSystemLanguage: (run) => {
    if (typeof run !== 'function') return () => {}
    const handler = () => run(navigator.language)
    addEventListener('languagechange', handler)
    return () => removeEventListener('languagechange', handler)
  },

  // Notifications are decided by the shell (is the operator looking?), not the page.
  notify: (notice) => call('/internal/notify', notice).then(() => true).catch(() => false),
  notifyStatus: async () => 'granted',
  setBadge: (count) => fire('/internal/badge', { count: Number(count) || 0 }),
  onOpenSession: () => () => {},

  startDrag: (target) => fire('/internal/drag', target),
  openInApp: {
    list: (target) => call('/internal/open-in-app/list', target ?? {}).then((r) => r.value),
    open: (appId, target) => call('/internal/open-in-app/open', { appId, target }).then((r) => r.value),
  },
  copyImage: (base64, mime) => call('/internal/image/copy', { base64, mime }).then((r) => r.value),
  saveImage: (base64, name) => call('/internal/image/save', { base64, name }).then((r) => r.value),

  // Bot browser panel and computer use are out of scope; their absence makes the UI
  // hide the entry points instead of showing a broken panel.
}

if (typeof globalThis !== 'undefined') globalThis.dsBotApp = bridge

// The app writes "<Bot> — DS Bot" into the document title. Keep the product name.
try {
  const rewrite = () => {
    if (typeof document === 'undefined') return
    if (document.title.endsWith('— DS Bot')) {
      document.title = document.title.slice(0, -'— DS Bot'.length) + '— OC Bot'
    }
  }
  const start = () => {
    const el = document.querySelector('title')
    if (el && typeof MutationObserver === 'function') {
      new MutationObserver(rewrite).observe(el, { childList: true })
    }
    rewrite()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* title is cosmetic */ }
// Settings → About gets a small update row. DS Bot's own update UI is bound to a host
// this build does not have, but the engine can read the release manifest, so the check
// is wired here instead of being invisible.
try {
  // The browser locale is the product's language; the document may still say `en`.
  const LANG = (navigator.language || document.documentElement.lang || '').toLowerCase()
  const ZH = LANG.startsWith('zh')
  const text = {
    title: ZH ? 'OC Bot 更新' : 'OC Bot updates',
    check: ZH ? '检查更新' : 'Check for updates',
    checking: ZH ? '检查中…' : 'Checking…',
    latest: (v) => (ZH ? `已是最新版本 ${v}` : `Version ${v} is current`),
    found: (v) => (ZH ? `发现新版本 ${v}` : `Version ${v} is available`),
    download: ZH ? '下载' : 'Download',
    off: ZH ? '未配置更新地址' : 'No update source configured',
    failed: ZH ? '检查失败：' : 'Check failed: ',
    unsigned: ZH ? '（清单未签名）' : ' (manifest is not signed)',
  }

  const state = { row: null, busy: false }

  function rowHtml() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-update', '')
    wrap.style.cssText = 'margin:20px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const title = document.createElement('div')
    title.textContent = text.title
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a);margin-bottom:8px'
    const line = document.createElement('div')
    line.className = 'ocbot-update-line'
    line.style.cssText = 'color:inherit;margin-bottom:10px;min-height:18px'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'bt-soft bt-soft-sm'
    button.textContent = text.check
    button.addEventListener('click', () => { void check(line, button) })
    wrap.append(title, line, button)
    return wrap
  }

  async function check(line, button) {
    if (state.busy) return
    state.busy = true
    button.textContent = text.checking
    button.disabled = true
    try {
      const response = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ endpoint: 'update-check', payload: {} }),
      })
      const body = await response.json()
      const value = body?.value ?? {}
      line.replaceChildren()
      if (body?.ok !== true) {
        line.textContent = text.failed + (body?.error?.message ?? 'error')
        return
      }
      if (value.enabled === false) {
        line.textContent = text.off
        return
      }
      if (value.reason) {
        line.textContent = text.failed + value.reason
        return
      }
      const label = document.createElement('span')
      label.textContent = value.available ? text.found(value.latest) : text.latest(value.current)
      line.append(label)
      if (value.verified === undefined) {
        const note = document.createElement('span')
        note.textContent = text.unsigned
        note.style.cssText = 'opacity:.6;font-size:12px'
        line.append(note)
      }
      if (value.available && typeof value.url === 'string' && value.url !== '') {
        const link = document.createElement('a')
        link.href = value.url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = ' ' + text.download
        link.style.cssText = 'margin-left:6px'
        line.append(link)
      }
    } catch (error) {
      line.textContent = text.failed + (error?.message ?? String(error))
    } finally {
      state.busy = false
      button.textContent = text.check
      button.disabled = false
    }
  }

  function place() {
    const dialog = document.querySelector('.bt-settings')
    const page = dialog?.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) {
      state.row?.remove()
      state.row = null
      return
    }
    // DS Bot's own update row is bound to a host this build lacks and reads "off";
    // it would contradict the row below it.
    for (const section of page.querySelectorAll('section')) {
      const heading = section.querySelector('h1, h2, h3, .bt-set-title')
      const name = (heading?.textContent ?? '').trim()
      if (/^(updates|更新)$/i.test(name)) section.style.display = 'none'
    }
    if (state.row && page.contains(state.row)) return
    state.row = rowHtml()
    page.append(state.row)
  }

  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* the update row is optional */ }