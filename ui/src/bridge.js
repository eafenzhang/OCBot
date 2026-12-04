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