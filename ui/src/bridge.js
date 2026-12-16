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

  // Settings → General asks where data lives; this host does not move data from the
  // window, so the path is shown read-only.
  dataLocation: async () => {
    try {
      const answer = await call('/api/bot', { endpoint: 'folders', payload: {} })
      const value = answer?.value ?? {}
      return { path: String(value.data ?? ''), fixed: true }
    } catch {
      return { path: '', fixed: true }
    }
  },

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
// Upstream menus still offer a few surfaces this host does not serve. Hide those
// entries instead of letting the click fail with "not implemented": Classic Agent
// mode, the removed Plugins page, and the login item.
try {
  const deadItem = (text) => {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
    return /^(经典 Agent 模式|Classic Agent mode|登录 OC Bot|Sign in( to OC Bot)?|插件|Plugins)$/i.test(clean)
  }
  const hideOne = (el) => {
    if (!(el instanceof Element)) return
    const label = (el.getAttribute('aria-label') || el.innerText || '').trim()
    if (!label) return
    if (el.getAttribute('role') === 'menuitem') {
      if (deadItem(label)) el.style.display = 'none'
      return
    }
    if (el.tagName === 'BUTTON' && /^(插件|Plugins)$/i.test(label)) el.style.display = 'none'
  }
  const sweep = (root = document) => {
    for (const el of root.querySelectorAll('[role="menuitem"], button')) hideOne(el)
  }
  // Cards in the Bot settings dialog whose host surface this build removed.
  const deadCardTitle = /^(Code mode|Privacy|Connectors|Computer use|Capabilities|Mode|模式|代码模式|隐私|连接器|操控|电脑操控|能力)$/i
  const hideDeadCards = (root = document) => {
    for (const card of root.querySelectorAll('.bt-bs > *, .bt-set-card, .bt-set-section, .bt-settings-page section')) {
      const title = card.querySelector(':scope > .bt-set-title, :scope > h1, :scope > h2, :scope > h3, :scope > .bt-card-title')
      if (title && deadCardTitle.test((title.textContent || '').trim())) card.style.display = 'none'
    }
  }
  const start = () => {
    sweep()
    hideDeadCards()
    if (typeof MutationObserver !== 'function') return
    new MutationObserver((mutations) => {
      let touched = false
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) touched = true
        for (const node of mutation.addedNodes) {
          if (!(node instanceof Element)) continue
          hideOne(node)
          if (node.querySelectorAll) sweep(node)
        }
        if (mutation.type === 'characterData') hideOne(mutation.target.parentElement)
      }
      if (touched) hideDeadCards()
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* menu cleanup is optional */ }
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

    // The update source, editable here so the feature is usable without hand-editing
    // settings.json.
    const details = document.createElement('details')
    details.style.cssText = 'margin-top:10px'
    const summary = document.createElement('summary')
    summary.textContent = ZH ? '更新源' : 'Update source'
    summary.style.cssText = 'cursor:pointer;opacity:.7;font-size:12px'
    const form = document.createElement('div')
    form.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-top:8px'
    const urlInput = document.createElement('input')
    urlInput.type = 'text'
    urlInput.placeholder = 'https://example.com/ocbot/manifest.json'
    urlInput.spellcheck = false
    urlInput.style.cssText = 'width:100%;background:transparent;border:1px solid rgba(128,128,128,.35);border-radius:6px;padding:5px 8px;color:inherit;font-size:12px'
    const keyInput = document.createElement('input')
    keyInput.type = 'text'
    keyInput.placeholder = ZH ? '公钥（可选，base64）' : 'Public key (optional, base64)'
    keyInput.spellcheck = false
    keyInput.style.cssText = urlInput.style.cssText
    const saveRow = document.createElement('div')
    saveRow.style.cssText = 'display:flex;align-items:center;gap:8px'
    const save = document.createElement('button')
    save.type = 'button'
    save.className = 'bt-soft bt-soft-sm'
    save.textContent = ZH ? '保存' : 'Save'
    const status = document.createElement('span')
    status.style.cssText = 'font-size:12px;opacity:.7'
    saveRow.append(save, status)
    form.append(urlInput, keyInput, saveRow)
    details.append(summary, form)
    wrap.append(title, line, button, details)

    let loaded = false
    details.addEventListener('toggle', async () => {
      if (!details.open || loaded) return
      loaded = true
      try {
        const response = await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ endpoint: 'settings-get', payload: {} }),
        })
        const body = await response.json()
        if (body?.ok === true) {
          urlInput.value = body.value?.updateUrl ?? ''
          keyInput.value = body.value?.updatePublicKey ?? ''
        }
      } catch { /* leave empty */ }
    })

    save.addEventListener('click', async () => {
      save.disabled = true
      status.textContent = ZH ? '保存中…' : 'Saving…'
      try {
        const response = await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            endpoint: 'settings-set',
            payload: { updateUrl: urlInput.value.trim(), updatePublicKey: keyInput.value.trim() },
          }),
        })
        const body = await response.json()
        status.textContent = body?.ok === true
          ? (ZH ? '已保存' : 'Saved')
          : (ZH ? '保存失败' : 'Save failed')
      } catch (error) {
        status.textContent = ZH ? '保存失败' : 'Save failed'
      } finally {
        save.disabled = false
      }
    })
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
// Usage across every session, in the About page next to the update row. opencode exposes
// totals, not an hourly ledger, so this is a summary rather than a chart.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const fmt = (value) => {
    const n = Number(value) || 0
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
    if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K'
    return String(n)
  }
  const labels = {
    title: ZH ? '用量（全部会话）' : 'Usage (all sessions)',
    sessions: ZH ? '会话' : 'sessions',
    prompts: ZH ? '提问' : 'prompts',
    steps: ZH ? '步骤' : 'steps',
    tokens: ZH ? 'Token' : 'tokens',
    cost: ZH ? '花费' : 'cost',
    days: ZH ? '活跃天' : 'active days',
    refresh: ZH ? '刷新' : 'Refresh',
    failed: ZH ? '读取失败' : 'Could not read usage',
  }

  function buildRow() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-usage', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:8px'
    const title = document.createElement('span')
    title.textContent = labels.title
    title.style.cssText = 'flex:1;color:var(--ds-text-secondary,#8a8a8a)'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'bt-soft bt-soft-sm'
    button.textContent = labels.refresh
    head.append(title, button)
    const body = document.createElement('div')
    body.style.cssText = 'line-height:1.7;opacity:.9'
    body.textContent = '…'
    const recent = document.createElement('div')
    recent.style.cssText = 'margin-top:6px;font-size:12px;opacity:.65'
    wrap.append(head, body, recent)
    button.addEventListener('click', () => { void load(body, recent, button) })
    return { wrap, body, recent, load: () => load(body, recent, button) }
  }

  async function load(body, recent, button) {
    button.disabled = true
    try {
      const response = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ endpoint: 'usage-summary', payload: {} }),
      })
      const answer = await response.json()
      if (answer?.ok !== true) { body.textContent = labels.failed; return }
      const value = answer.value ?? {}
      const tokens = value.tokens ?? {}
      const total = (tokens.input || 0) + (tokens.output || 0) + (tokens.reasoning || 0)
      const activity = Array.isArray(value.activity) ? value.activity : []
      const peak = Math.max(1, ...activity.map((day) => day.steps || 0))
      const bars = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']
      const spark = activity.map((day) => bars[Math.min(7, Math.floor(((day.steps || 0) / peak) * 8))]).join('')
      body.textContent = [
        spark ? spark : '',
        `${fmt(total)} ${labels.tokens}`,
        `${(value.cost || 0).toFixed(3)} ${labels.cost}`,
        `${value.sessions || 0} ${labels.sessions}`,
        `${value.prompts || 0} ${labels.prompts}`,
        `${value.steps || 0} ${labels.steps}`,
        `${value.activeDays || 0} ${labels.days}`,
      ].join(' · ')
      try {
        const hourlyResponse = await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ endpoint: 'usage-hourly', payload: { hours: 24 } }),
        })
        const hourly = await hourlyResponse.json()
        const rows = hourly?.value?.hours ?? []
        if (rows.length === 0) {
          recent.textContent = ZH ? '近 24 小时：从本次启动开始记录' : 'Last 24h: recording since this start'
        } else {
          const sum = rows.reduce((acc, row) => {
            const t = row.tokens ?? {}
            acc.tokens += (t.input || 0) + (t.output || 0) + (t.reasoning || 0)
            acc.cost += row.cost || 0
            acc.steps += row.steps || 0
            return acc
          }, { tokens: 0, cost: 0, steps: 0 })
          recent.textContent = (ZH ? '近 24 小时：' : 'Last 24h: ') + fmt(sum.tokens) + ' Token · '
            + sum.cost.toFixed(3) + ' · ' + sum.steps + (ZH ? ' 步' : ' steps')
        }
      } catch {
        recent.textContent = ''
      }

      body.title = [
        'input ' + fmt(tokens.input),
        'output ' + fmt(tokens.output),
        'reasoning ' + fmt(tokens.reasoning),
        'cache read ' + fmt(tokens.cacheRead),
        'cache write ' + fmt(tokens.cacheWrite),
      ].join('\n')
    } catch {
      body.textContent = labels.failed
    } finally {
      button.disabled = false
    }
  }

  let row = null
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { row?.wrap.remove(); row = null; return }
    if (row && page.contains(row.wrap)) return
    row = buildRow()
    page.append(row.wrap)
    void row.load()
  }

  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* usage row is optional */ }
// Start with Windows: a checkbox in the About page, backed by a Startup shortcut.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const text = {
    title: ZH ? '启动' : 'Startup',
    auto: ZH ? '开机自启' : 'Start with Windows',
    unsupported: ZH ? '仅安装版可用' : 'Only in the installed app',
  }

  let row = null
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { row?.remove(); row = null; return }
    if (row && page.contains(row)) return
    row = document.createElement('div')
    row.setAttribute('data-ocbot-autostart', '')
    row.style.cssText = 'margin:12px 0 8px;padding:10px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px;display:flex;align-items:center;gap:10px'
    const label = document.createElement('label')
    label.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer'
    const box = document.createElement('input')
    box.type = 'checkbox'
    const name = document.createElement('span')
    name.textContent = text.auto
    label.append(box, name)
    const note = document.createElement('span')
    note.style.cssText = 'font-size:12px;opacity:.6'
    row.append(label, note)
    page.append(row)

    const refresh = async () => {
      try {
        const response = await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ endpoint: 'autostart-get', payload: {} }),
        })
        const body = await response.json()
        const value = body?.value ?? {}
        box.checked = value.enabled === true
        box.disabled = value.available !== true
        note.textContent = value.available === true ? '' : text.unsupported
      } catch { note.textContent = '' }
    }
    box.addEventListener('change', async () => {
      box.disabled = true
      try {
        await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ endpoint: 'autostart-set', payload: { enabled: box.checked } }),
        })
      } catch { /* keep the box as it was */ }
      box.disabled = false
      void refresh()
    })
    void refresh()
  }

  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* autostart row is optional */ }
// Quota, skills and MCP status, as one line on the About page. All read-only.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const text = {
    quota: ZH ? '额度' : 'Quota',
    month: ZH ? '月' : 'month',
    week: ZH ? '周' : 'week',
    rolling: ZH ? '滚动' : 'rolling',
    skills: ZH ? '技能' : 'skills',
    mcp: 'MCP',
    failed: ZH ? '读取失败' : 'unavailable',
  }

  let line = null
  let loaded = false

  async function call(endpoint, payload = {}) {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }

  async function load() {
    if (!line || loaded) return
    loaded = true
    const target = line
    try {
      const [limits, skills, mcp] = await Promise.all([
        call('usage-limits'),
        call('skill-list'),
        call('mcp-list'),
      ])
      const go = limits?.ok === true ? limits.value.go : null
      const skillCount = skills?.ok === true ? (skills.value.skills ?? []).length : 0
      const mcpCount = mcp?.ok === true ? (mcp.value.servers ?? []).length : 0
      const parts = []
      if (go) {
        const pct = (entry) => (entry ? entry.percent + '%' : '—')
        parts.push(text.quota + ' ' + text.month + ' ' + pct(go.monthly) + ' · ' + text.week + ' ' + pct(go.weekly) + ' · ' + text.rolling + ' ' + pct(go.rolling))
      }
      parts.push(text.skills + ' ' + skillCount, text.mcp + ' ' + mcpCount)
      target.textContent = parts.join(' · ')
      const hot = go && [go.monthly, go.weekly, go.rolling].some((entry) => entry && (entry.limited || entry.percent >= 90))
      target.style.color = hot ? '#e05561' : 'inherit'
    } catch {
      target.textContent = text.failed
    }
  }

  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { line?.remove(); line = null; loaded = false; return }
    if (line && page.contains(line)) return
    line = document.createElement('div')
    line.setAttribute('data-ocbot-extras', '')
    line.style.cssText = 'margin:0 0 8px;padding:0 14px;font-size:12px;opacity:.75'
    page.append(line)
    loaded = false
    void load()
  }

  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* extras are optional */ }

// Artifacts and media blobs on the About page: list, image thumbnails and downloads.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }
  const sizeText = (bytes) => {
    const n = Number(bytes) || 0
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB'
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
    return n + ' B'
  }
  let card = null
  function buildCard() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-media', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px'
    const title = document.createElement('div')
    title.textContent = ZH ? '产物与媒体' : 'Artifacts & media'
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a)'
    const refresh = document.createElement('button')
    refresh.type = 'button'
    refresh.className = 'bt-soft bt-soft-sm'
    refresh.textContent = ZH ? '刷新' : 'Refresh'
    head.append(title, refresh)
    const artifactsTitle = document.createElement('div')
    artifactsTitle.style.cssText = 'font-size:12px;opacity:.75;margin:2px 0 4px'
    const artifactsList = document.createElement('div')
    artifactsList.style.cssText = 'display:flex;flex-direction:column;gap:4px;margin-bottom:8px'
    const blobsTitle = document.createElement('div')
    blobsTitle.style.cssText = 'font-size:12px;opacity:.75;margin:2px 0 4px'
    const blobsList = document.createElement('div')
    blobsList.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:220px;overflow:auto'
    const note = document.createElement('div')
    note.style.cssText = 'font-size:12px;opacity:.7;margin-top:6px'
    note.textContent = ZH ? '来自 opencode artifacts / blob 存储；图片可预览，点击下载。' : 'From opencode artifacts and blob storage; images preview and files download.'
    const downloadBlob = async (blob, rowNote) => {
      rowNote.textContent = ZH ? '读取中…' : 'Loading…'
      try {
        const answer = await callBot('blob-read', { id: blob.id })
        if (answer?.ok !== true) throw new Error(answer?.error?.message || (ZH ? '读取失败' : 'Could not read blob'))
        const link = document.createElement('a')
        link.href = answer.value.dataUrl
        link.download = blob.name || blob.id
        document.body.append(link)
        link.click()
        link.remove()
        rowNote.textContent = ''
      } catch (failure) {
        rowNote.textContent = failure?.message || (ZH ? '读取失败' : 'Could not read blob')
      }
    }
    const renderArtifacts = (items) => {
      artifactsTitle.textContent = (ZH ? '产物' : 'Artifacts') + ' · ' + (Array.isArray(items) ? items.length : 0)
      artifactsList.textContent = ''
      if (!Array.isArray(items) || items.length === 0) {
        const empty = document.createElement('div')
        empty.style.cssText = 'font-size:12px;opacity:.65'
        empty.textContent = ZH ? '还没有产物。' : 'No artifacts yet.'
        artifactsList.append(empty)
        return
      }
      for (const item of items.slice(0, 20)) {
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
        const name = document.createElement('span')
        name.textContent = (item.title || item.id) + (item.provider ? ' · ' + item.provider : '') + (item.visibility ? ' · ' + item.visibility : '')
        name.style.cssText = 'flex:1;min-width:120px;word-break:break-word'
        row.append(name)
        if (typeof item.url === 'string' && item.url !== '') {
          const open = document.createElement('a')
          open.href = item.url
          open.target = '_blank'
          open.rel = 'noopener noreferrer'
          open.className = 'bt-soft bt-soft-sm'
          open.textContent = ZH ? '打开' : 'Open'
          row.append(open)
        }
        artifactsList.append(row)
      }
    }
    const renderBlobs = (items) => {
      blobsTitle.textContent = (ZH ? '媒体' : 'Media') + ' · ' + (Array.isArray(items) ? items.length : 0)
      blobsList.textContent = ''
      if (!Array.isArray(items) || items.length === 0) {
        const empty = document.createElement('div')
        empty.style.cssText = 'font-size:12px;opacity:.65'
        empty.textContent = ZH ? '还没有媒体文件。' : 'No media blobs yet.'
        blobsList.append(empty)
        return
      }
      let imagePreviews = 0
      for (const blob of items.slice(0, 30)) {
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
        const isImage = String(blob.mime || '').startsWith('image/')
        if (isImage && imagePreviews < 12 && (blob.bytes || 0) <= 1024 * 1024) {
          imagePreviews += 1
          const thumb = document.createElement('img')
          thumb.alt = ''
          thumb.style.cssText = 'width:40px;height:40px;object-fit:cover;border-radius:6px;border:1px solid rgba(128,128,128,.25);background:rgba(128,128,128,.12)'
          row.append(thumb)
          void callBot('blob-read', { id: blob.id }).then((answer) => {
            if (answer?.ok === true && answer.value?.dataUrl) thumb.src = answer.value.dataUrl
            else thumb.remove()
          }).catch(() => thumb.remove())
        }
        const text = document.createElement('span')
        const dims = blob.width && blob.height ? ' · ' + blob.width + '×' + blob.height : ''
        text.textContent = (blob.name || blob.type || 'blob') + ' · ' + (blob.mime || '') + ' · ' + sizeText(blob.bytes) + dims
        text.style.cssText = 'flex:1;min-width:140px;word-break:break-word;font-size:12px'
        const rowNote = document.createElement('span')
        rowNote.style.cssText = 'font-size:12px;opacity:.7'
        const download = document.createElement('button')
        download.type = 'button'
        download.className = 'bt-soft bt-soft-sm'
        download.textContent = ZH ? '下载' : 'Download'
        download.onclick = () => { download.disabled = true; void downloadBlob(blob, rowNote).finally(() => { download.disabled = false }) }
        row.append(text, rowNote, download)
        blobsList.append(row)
      }
    }
    const reload = async () => {
      refresh.disabled = true
      note.textContent = ZH ? '读取中…' : 'Loading…'
      try {
        const [artifacts, blobs] = await Promise.all([callBot('artifacts-list'), callBot('blobs-list', { limit: 50 })])
        renderArtifacts(artifacts?.ok === true ? artifacts.value?.artifacts : [])
        renderBlobs(blobs?.ok === true ? blobs.value?.blobs : [])
        note.textContent = (artifacts?.ok === true && blobs?.ok === true)
          ? (ZH ? '来自 opencode artifacts / blob 存储；图片可预览，点击下载。' : 'From opencode artifacts and blob storage; images preview and files download.')
          : ((artifacts?.error?.message || blobs?.error?.message) || (ZH ? '读取失败' : 'Could not load media'))
      } catch {
        note.textContent = ZH ? '读取失败' : 'Could not load media'
      } finally {
        refresh.disabled = false
      }
    }
    refresh.onclick = () => void reload()
    wrap.append(head, artifactsTitle, artifactsList, blobsTitle, blobsList, note)
    void reload()
    return wrap
  }
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { card?.remove(); card = null; return }
    if (card && page.contains(card)) return
    card = buildCard()
    const anchor = page.querySelector('[data-ocbot-sessions]') || page.querySelector('[data-ocbot-mcp]')
    if (anchor && anchor.parentNode === page) page.insertBefore(card, anchor)
    else page.append(card)
  }
  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* media card is optional */ }

// Repository status, review base, changed files and init on the About page.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }
  let card = null
  function buildCard() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-vcs', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px'
    const title = document.createElement('div')
    title.textContent = ZH ? '仓库' : 'Repository'
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a)'
    const refresh = document.createElement('button')
    refresh.type = 'button'
    refresh.className = 'bt-soft bt-soft-sm'
    refresh.textContent = ZH ? '刷新' : 'Refresh'
    head.append(title, refresh)
    const summary = document.createElement('div')
    summary.style.cssText = 'font-size:12px;opacity:.8;margin-bottom:6px;word-break:break-all'
    const list = document.createElement('div')
    list.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:180px;overflow:auto'
    const note = document.createElement('div')
    note.style.cssText = 'font-size:12px;opacity:.7;margin-top:6px'
    const renderFiles = (files) => {
      list.textContent = ''
      if (!Array.isArray(files) || files.length === 0) {
        const empty = document.createElement('div')
        empty.style.cssText = 'font-size:12px;opacity:.65'
        empty.textContent = ZH ? '工作区没有未提交改动。' : 'No working-tree changes.'
        list.append(empty)
        return
      }
      for (const file of files.slice(0, 30)) {
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12px;font-family:Consolas,monospace'
        const name = document.createElement('span')
        name.textContent = file.file
        name.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
        const stat = document.createElement('span')
        stat.textContent = (file.status || '') + ' +' + (file.additions || 0) + ' -' + (file.deletions || 0)
        stat.style.cssText = 'opacity:.75;white-space:nowrap'
        row.append(name, stat)
        list.append(row)
      }
    }
    const reload = async () => {
      refresh.disabled = true
      note.textContent = ''
      try {
        const info = await callBot('vcs-info')
        if (info?.ok !== true) throw new Error(info?.error?.message || (ZH ? '读取失败' : 'Could not read repository'))
        const value = info.value || {}
        summary.textContent = (ZH ? '目录：' : 'Folder: ') + (value.directory || '') + (value.branch ? ' · ' + (ZH ? '分支：' : 'branch: ') + value.branch : '')
        if (!value.branch) {
          list.textContent = ''
          const row = document.createElement('div')
          row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
          const text = document.createElement('span')
          text.style.cssText = 'font-size:12px;opacity:.75'
          text.textContent = ZH ? '当前目录还不是 Git 仓库。' : 'This folder is not a Git repository yet.'
          const init = document.createElement('button')
          init.type = 'button'
          init.className = 'bt-soft bt-soft-sm'
          init.textContent = ZH ? '初始化仓库' : 'Initialize repository'
          let armed = false
          init.onclick = async () => {
            if (!armed) {
              armed = true
              init.textContent = ZH ? '再点一次初始化' : 'Click again to initialize'
              setTimeout(() => { armed = false; if (init.isConnected) init.textContent = ZH ? '初始化仓库' : 'Initialize repository' }, 3000)
              return
            }
            init.disabled = true
            note.textContent = ZH ? '初始化中…' : 'Initializing…'
            try {
              const answer = await callBot('vcs-init')
              if (answer?.ok === true) void reload()
              else { note.textContent = answer?.error?.message || (ZH ? '初始化失败' : 'Initialize failed'); init.disabled = false }
            } catch { note.textContent = ZH ? '初始化失败' : 'Initialize failed'; init.disabled = false }
          }
          row.append(text, init)
          list.append(row)
          return
        }
        const [base, diff] = await Promise.all([callBot('vcs-base'), callBot('vcs-diff', { mode: 'working' })])
        const baseValue = base?.ok === true && base.value?.base ? base.value.base : null
        if (baseValue) {
          summary.textContent += ' · ' + (ZH ? '对比基线：' : 'base: ') + (baseValue.name || baseValue.ref || '')
        }
        renderFiles(diff?.ok === true ? diff.value?.files : [])
      } catch (failure) {
        note.textContent = failure?.message || (ZH ? '读取失败' : 'Could not read repository')
      } finally {
        refresh.disabled = false
      }
    }
    refresh.onclick = () => void reload()
    wrap.append(head, summary, list, note)
    void reload()
    return wrap
  }
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { card?.remove(); card = null; return }
    if (card && page.contains(card)) return
    card = buildCard()
    const anchor = page.querySelector('[data-ocbot-sessions]') || page.querySelector('[data-ocbot-mcp]')
    if (anchor && anchor.parentNode === page) page.insertBefore(card, anchor)
    else page.append(card)
  }
  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* repository card is optional */ }

// Background jobs on the About page: list opencode jobs and cancel running ones.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }
  const statusLabel = (status) => ({
    running: ZH ? '运行中' : 'Running',
    completed: ZH ? '已完成' : 'Completed',
    error: ZH ? '失败' : 'Error',
    cancelled: ZH ? '已取消' : 'Cancelled',
  }[status] || status)
  let card = null
  function buildCard() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-jobs', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px'
    const title = document.createElement('div')
    title.textContent = ZH ? '后台任务' : 'Background jobs'
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a)'
    const refresh = document.createElement('button')
    refresh.type = 'button'
    refresh.className = 'bt-soft bt-soft-sm'
    refresh.textContent = ZH ? '刷新' : 'Refresh'
    head.append(title, refresh)
    const list = document.createElement('div')
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px;max-height:220px;overflow:auto'
    const note = document.createElement('div')
    note.style.cssText = 'font-size:12px;opacity:.7;margin-top:6px'
    note.textContent = ZH ? 'opencode 中的 shell、子代理、图像等后台任务。' : 'Shell, subagent, image and other background jobs in opencode.'
    const render = (items) => {
      list.textContent = ''
      if (!Array.isArray(items) || items.length === 0) {
        const empty = document.createElement('div')
        empty.style.cssText = 'font-size:12px;opacity:.65'
        empty.textContent = ZH ? '没有后台任务。' : 'No background jobs.'
        list.append(empty)
        return
      }
      for (const job of items.slice(0, 20)) {
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
        const text = document.createElement('span')
        text.textContent = (job.kind || 'job') + (job.title ? ': ' + job.title : '') + (job.message ? ' — ' + job.message : '')
        text.style.cssText = 'flex:1;min-width:140px;word-break:break-word'
        const state = document.createElement('span')
        state.textContent = statusLabel(job.status)
        state.style.cssText = 'font-size:12px;opacity:.7'
        row.append(text, state)
        if (job.status === 'running') {
          const cancel = document.createElement('button')
          cancel.type = 'button'
          cancel.className = 'bt-soft bt-soft-sm'
          cancel.textContent = ZH ? '取消' : 'Cancel'
          cancel.onclick = async () => {
            cancel.disabled = true
            try {
              const answer = await callBot('job-cancel', { id: job.id })
              if (answer?.ok === true) void reload()
              else { note.textContent = answer?.error?.message || (ZH ? '取消失败' : 'Cancel failed'); cancel.disabled = false }
            } catch { note.textContent = ZH ? '取消失败' : 'Cancel failed'; cancel.disabled = false }
          }
          row.append(cancel)
        }
        list.append(row)
      }
    }
    const reload = async () => {
      refresh.disabled = true
      try {
        const answer = await callBot('job-list')
        if (answer?.ok === true) render(answer.value?.items || [])
        else note.textContent = answer?.error?.message || (ZH ? '读取失败' : 'Could not load jobs')
      } catch {
        note.textContent = ZH ? '读取失败' : 'Could not load jobs'
      } finally {
        refresh.disabled = false
      }
    }
    refresh.onclick = () => void reload()
    wrap.append(head, list, note)
    void reload()
    return wrap
  }
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { card?.remove(); card = null; return }
    if (card && page.contains(card)) return
    card = buildCard()
    const anchor = page.querySelector('[data-ocbot-sessions]') || page.querySelector('[data-ocbot-mcp]')
    if (anchor && anchor.parentNode === page) page.insertBefore(card, anchor)
    else page.append(card)
  }
  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* jobs card is optional */ }

// Per-session instruction entries on the About page (main Bot's session).
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }
  let card = null
  function buildCard() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-instructions', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px'
    const title = document.createElement('div')
    title.textContent = ZH ? '指令条目' : 'Instruction entries'
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a)'
    const refresh = document.createElement('button')
    refresh.type = 'button'
    refresh.className = 'bt-soft bt-soft-sm'
    refresh.textContent = ZH ? '刷新' : 'Refresh'
    head.append(title, refresh)
    const list = document.createElement('div')
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-bottom:8px'
    const note = document.createElement('div')
    note.style.cssText = 'font-size:12px;opacity:.7;margin-top:6px'
    note.textContent = ZH ? '附加到 Main Bot 当前会话的系统指令条目。' : 'Instruction entries attached to the Main Bot session.'
    const inputStyle = 'width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid rgba(128,128,128,.35);border-radius:6px;background:transparent;color:inherit;font:inherit'
    const form = document.createElement('form')
    form.style.cssText = 'display:flex;flex-direction:column;gap:6px'
    const key = document.createElement('input')
    key.type = 'text'
    key.placeholder = ZH ? '键名（小写字母、数字、. _ -）' : 'Key (lowercase, digits, . _ -)'
    key.autocomplete = 'off'
    key.spellcheck = false
    key.style.cssText = inputStyle
    const value = document.createElement('textarea')
    value.rows = 2
    value.placeholder = ZH ? '值（JSON 或纯文本）' : 'Value (JSON or plain text)'
    value.spellcheck = false
    value.style.cssText = inputStyle + ';resize:vertical;font-family:Consolas,monospace;font-size:12px'
    const line = document.createElement('div')
    line.style.cssText = 'display:flex;align-items:center;gap:8px'
    const save = document.createElement('button')
    save.type = 'submit'
    save.className = 'bt-soft bt-soft-sm'
    save.textContent = ZH ? '保存条目' : 'Save entry'
    const formNote = document.createElement('span')
    formNote.style.cssText = 'font-size:12px;opacity:.7'
    line.append(save, formNote)
    form.append(key, value, line)
    let sessionId = ''
    let sessionName = 'Main Bot'
    const describe = (v) => {
      let text
      try { text = JSON.stringify(v) } catch { text = String(v) }
      text = String(text ?? '')
      return text.length > 120 ? text.slice(0, 120) + '…' : text
    }
    const render = (entries) => {
      list.textContent = ''
      if (!Array.isArray(entries) || entries.length === 0) {
        const empty = document.createElement('div')
        empty.style.cssText = 'font-size:12px;opacity:.65'
        empty.textContent = ZH ? '还没有指令条目。' : 'No instruction entries yet.'
        list.append(empty)
        return
      }
      for (const entry of entries) {
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
        const text = document.createElement('span')
        text.textContent = entry.key + ' = ' + describe(entry.value)
        text.style.cssText = 'flex:1;min-width:140px;word-break:break-word;font-family:Consolas,monospace;font-size:12px'
        const del = document.createElement('button')
        del.type = 'button'
        del.className = 'bt-soft bt-soft-sm'
        del.textContent = ZH ? '删除' : 'Delete'
        let armed = false
        del.onclick = async () => {
          if (!armed) {
            armed = true
            del.textContent = ZH ? '再点一次删除' : 'Click again to delete'
            setTimeout(() => { armed = false; if (del.isConnected) del.textContent = ZH ? '删除' : 'Delete' }, 3000)
            return
          }
          del.disabled = true
          try {
            const answer = await callBot('session-instruction-delete', { sessionId, key: entry.key })
            if (answer?.ok === true) void reload()
            else { note.textContent = answer?.error?.message || (ZH ? '删除失败' : 'Delete failed'); del.disabled = false }
          } catch { note.textContent = ZH ? '删除失败' : 'Delete failed'; del.disabled = false }
        }
        row.append(text, del)
        list.append(row)
      }
    }
    const reload = async () => {
      refresh.disabled = true
      try {
        const state = await callBot('state')
        const bot = state?.ok === true ? (state.value?.bots ?? []).find(entry => entry.id === state.value?.mainBotId) || state.value?.bots?.[0] : undefined
        if (!bot?.sessionId) throw new Error(ZH ? '找不到 Main Bot' : 'No Main Bot found')
        sessionId = bot.sessionId
        sessionName = bot.name || 'Main Bot'
        title.textContent = (ZH ? '指令条目 · ' : 'Instruction entries · ') + sessionName
        const answer = await callBot('session-instructions', { sessionId })
        if (answer?.ok === true) render(answer.value?.entries || [])
        else note.textContent = answer?.error?.message || (ZH ? '读取失败' : 'Could not load instruction entries')
      } catch (failure) {
        note.textContent = failure?.message || (ZH ? '读取失败' : 'Could not load instruction entries')
      } finally {
        refresh.disabled = false
      }
    }
    form.onsubmit = async (event) => {
      event.preventDefault()
      const k = key.value.trim()
      if (k === '') { formNote.textContent = ZH ? '请输入键名' : 'Enter a key'; return }
      let parsed = value.value
      try { parsed = JSON.parse(value.value) } catch { /* keep plain text */ }
      formNote.textContent = ZH ? '保存中…' : 'Saving…'
      try {
        const answer = await callBot('session-instruction-set', { sessionId, key: k, value: parsed })
        if (answer?.ok !== true) throw new Error(answer?.error?.message || (ZH ? '保存失败' : 'Save failed'))
        key.value = ''
        value.value = ''
        formNote.textContent = ''
        void reload()
      } catch (failure) {
        formNote.textContent = failure?.message || (ZH ? '保存失败' : 'Save failed')
      }
    }
    refresh.onclick = () => void reload()
    wrap.append(head, list, form, note)
    void reload()
    return wrap
  }
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { card?.remove(); card = null; return }
    if (card && page.contains(card)) return
    card = buildCard()
    const anchor = page.querySelector('[data-ocbot-sessions]') || page.querySelector('[data-ocbot-mcp]')
    if (anchor && anchor.parentNode === page) page.insertBefore(card, anchor)
    else page.append(card)
  }
  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* instruction entries card is optional */ }

// Saved always-allow permission rules on the About page, with a revoke action.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }
  let card = null
  function buildCard() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-permission-rules', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px'
    const title = document.createElement('div')
    title.textContent = ZH ? '权限规则' : 'Permission rules'
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a)'
    const refresh = document.createElement('button')
    refresh.type = 'button'
    refresh.className = 'bt-soft bt-soft-sm'
    refresh.textContent = ZH ? '刷新' : 'Refresh'
    head.append(title, refresh)
    const list = document.createElement('div')
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px'
    const note = document.createElement('div')
    note.style.cssText = 'font-size:12px;opacity:.7;margin-top:6px'
    note.textContent = ZH ? '在审批卡选择“总是允许”后保存的规则。' : 'Rules saved by choosing Always allow on an approval.'
    const render = (rules) => {
      list.textContent = ''
      if (!Array.isArray(rules) || rules.length === 0) {
        const empty = document.createElement('div')
        empty.style.cssText = 'font-size:12px;opacity:.65'
        empty.textContent = ZH ? '还没有保存的权限规则。' : 'No saved permission rules yet.'
        list.append(empty)
        return
      }
      for (const rule of rules) {
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
        const name = document.createElement('span')
        name.textContent = (rule.action || '') + ' → ' + (rule.resource || '*')
        name.style.cssText = 'font-weight:500;flex:1;min-width:120px;word-break:break-all'
        const del = document.createElement('button')
        del.type = 'button'
        del.className = 'bt-soft bt-soft-sm'
        del.textContent = ZH ? '撤销' : 'Revoke'
        let armed = false
        del.onclick = async () => {
          if (!armed) {
            armed = true
            del.textContent = ZH ? '再点一次撤销' : 'Click again to revoke'
            setTimeout(() => { armed = false; if (del.isConnected) del.textContent = ZH ? '撤销' : 'Revoke' }, 3000)
            return
          }
          del.disabled = true
          try {
            const answer = await callBot('permission-delete', { id: rule.id })
            if (answer?.ok === true) void reload()
            else { note.textContent = answer?.error?.message || (ZH ? '撤销失败' : 'Revoke failed'); del.disabled = false }
          } catch { note.textContent = ZH ? '撤销失败' : 'Revoke failed'; del.disabled = false }
        }
        row.append(name, del)
        list.append(row)
      }
    }
    const reload = async () => {
      refresh.disabled = true
      try {
        const answer = await callBot('permission-list')
        if (answer?.ok === true) render(answer.value?.rules || [])
        else note.textContent = answer?.error?.message || (ZH ? '读取失败' : 'Could not load permission rules')
      } catch {
        note.textContent = ZH ? '读取失败' : 'Could not load permission rules'
      } finally {
        refresh.disabled = false
      }
    }
    refresh.onclick = () => void reload()
    wrap.append(head, list, note)
    void reload()
    return wrap
  }
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { card?.remove(); card = null; return }
    if (card && page.contains(card)) return
    card = buildCard()
    const anchor = page.querySelector('[data-ocbot-sessions]') || page.querySelector('[data-ocbot-mcp]')
    if (anchor && anchor.parentNode === page) page.insertBefore(card, anchor)
    else page.append(card)
  }
  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* permission card is optional */ }

// MCP servers on the About page: list status, add or update, connect, disconnect, remove.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }
  const statusText = (server) => {
    const map = { connected: ZH ? '已连接' : 'Connected', pending: ZH ? '连接中…' : 'Connecting…', disabled: ZH ? '已停用' : 'Disabled', failed: ZH ? '失败' : 'Failed', needs_auth: ZH ? '需要登录' : 'Needs sign-in' }
    const label = map[server.status] || server.status || (ZH ? '未知' : 'Unknown')
    return server.error ? label + ': ' + server.error : label
  }
  let card = null
  let refreshCard = null

  function buildCard() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-mcp', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px'
    const title = document.createElement('div')
    title.textContent = ZH ? 'MCP 服务器' : 'MCP servers'
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a)'
    const tools = document.createElement('div')
    tools.style.cssText = 'display:flex;gap:6px'
    const refreshBtn = document.createElement('button')
    refreshBtn.type = 'button'
    refreshBtn.className = 'bt-soft bt-soft-sm'
    refreshBtn.textContent = ZH ? '刷新' : 'Refresh'
    const addBtn = document.createElement('button')
    addBtn.type = 'button'
    addBtn.className = 'bt-soft bt-soft-sm'
    addBtn.textContent = ZH ? '添加服务器' : 'Add server'
    tools.append(refreshBtn, addBtn)
    head.append(title, tools)

    const list = document.createElement('div')
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px'
    const note = document.createElement('div')
    note.style.cssText = 'font-size:12px;opacity:.7;margin-top:6px'
    note.textContent = ZH ? '连接状态与工具由 opencode 管理。' : 'Connections and tools are managed by opencode.'

    const form = document.createElement('form')
    form.style.cssText = 'display:none;flex-direction:column;gap:6px;margin-top:8px;padding-top:8px;border-top:1px solid rgba(128,128,128,.22)'
    const field = (label, node) => {
      const row = document.createElement('label')
      row.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px'
      const span = document.createElement('span')
      span.textContent = label
      span.style.opacity = '.75'
      row.append(span, node)
      return row
    }
    const inputStyle = 'width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid rgba(128,128,128,.35);border-radius:6px;background:transparent;color:inherit;font:inherit'
    const makeInput = (placeholder) => {
      const input = document.createElement('input')
      input.type = 'text'
      input.placeholder = placeholder || ''
      input.autocomplete = 'off'
      input.spellcheck = false
      input.style.cssText = inputStyle
      return input
    }
    const makeArea = (placeholder, rows) => {
      const area = document.createElement('textarea')
      area.placeholder = placeholder || ''
      area.rows = rows || 2
      area.spellcheck = false
      area.style.cssText = inputStyle + ';resize:vertical;font-family:Consolas,monospace;font-size:12px'
      return area
    }
    const nameInput = makeInput('my-tool')
    const typeSelect = document.createElement('select')
    typeSelect.style.cssText = inputStyle
    for (const [value, label] of [['stdio', ZH ? '本地命令' : 'Local command'], ['http', ZH ? 'HTTP 服务器' : 'HTTP server']]) {
      const option = document.createElement('option')
      option.value = value
      option.textContent = label
      typeSelect.append(option)
    }
    const commandInput = makeInput('npx')
    const argsInput = makeArea('@modelcontextprotocol/server-everything', 2)
    const envInput = makeArea('{"API_KEY":"..."}', 2)
    const urlInput = makeInput('https://example.com/mcp')
    const headersInput = makeArea('{"Authorization":"Bearer ..."}', 2)
    const localFields = document.createElement('div')
    localFields.style.cssText = 'display:flex;flex-direction:column;gap:6px'
    localFields.append(field(ZH ? '命令' : 'Command', commandInput), field(ZH ? '参数（每行一个）' : 'Arguments (one per line)', argsInput), field(ZH ? '环境变量 JSON' : 'Environment JSON', envInput))
    const remoteFields = document.createElement('div')
    remoteFields.style.cssText = 'display:none;flex-direction:column;gap:6px'
    remoteFields.append(field('URL', urlInput), field(ZH ? '请求头 JSON' : 'Headers JSON', headersInput))
    const formActions = document.createElement('div')
    formActions.style.cssText = 'display:flex;align-items:center;gap:8px'
    const saveBtn = document.createElement('button')
    saveBtn.type = 'submit'
    saveBtn.className = 'bt-send bt-soft-sm'
    saveBtn.textContent = ZH ? '保存' : 'Save'
    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'bt-soft bt-soft-sm'
    cancelBtn.textContent = ZH ? '取消' : 'Cancel'
    const formStatus = document.createElement('span')
    formStatus.style.cssText = 'font-size:12px;opacity:.75'
    formActions.append(saveBtn, cancelBtn, formStatus)
    form.append(field(ZH ? '名称' : 'Name', nameInput), field(ZH ? '类型' : 'Type', typeSelect), localFields, remoteFields, formActions)

    const syncType = () => {
      const local = typeSelect.value === 'stdio'
      localFields.style.display = local ? 'flex' : 'none'
      remoteFields.style.display = local ? 'none' : 'flex'
    }
    typeSelect.onchange = syncType
    const toggleForm = (show) => {
      form.style.display = show ? 'flex' : 'none'
      if (show) { formStatus.textContent = ''; nameInput.focus() }
    }
    addBtn.onclick = () => toggleForm(form.style.display === 'none')
    cancelBtn.onclick = () => toggleForm(false)

    const parseMap = (text, label) => {
      if (text.trim() === '') return {}
      let value
      try { value = JSON.parse(text) } catch { throw new Error((ZH ? label + ' 不是有效的 JSON' : label + ' must be valid JSON')) }
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error((ZH ? label + ' 必须是 JSON 对象' : label + ' must be a JSON object'))
      const out = {}
      for (const [key, item] of Object.entries(value)) out[key] = String(item)
      return out
    }

    form.onsubmit = async (event) => {
      event.preventDefault()
      formStatus.textContent = ZH ? '保存中…' : 'Saving…'
      try {
        const name = nameInput.value.trim()
        const payload = { name, transport: typeSelect.value }
        if (typeSelect.value === 'stdio') {
          payload.command = commandInput.value.trim()
          payload.args = argsInput.value.split('\n').map(line => line.trim()).filter(Boolean)
          payload.env = parseMap(envInput.value, ZH ? '环境变量' : 'Environment')
        } else {
          payload.url = urlInput.value.trim()
          payload.headers = parseMap(headersInput.value, ZH ? '请求头' : 'Headers')
        }
        const answer = await callBot('mcp-save', payload)
        if (answer?.ok !== true) throw new Error(answer?.error?.message || (ZH ? '保存失败' : 'Save failed'))
        form.reset()
        syncType()
        toggleForm(false)
        render(answer.value?.servers || [])
        formStatus.textContent = ''
      } catch (failure) {
        formStatus.textContent = failure?.message || String(failure)
      }
    }

    const render = (servers) => {
      list.textContent = ''
      if (!Array.isArray(servers) || servers.length === 0) {
        const empty = document.createElement('div')
        empty.style.cssText = 'font-size:12px;opacity:.65'
        empty.textContent = ZH ? '还没有 MCP 服务器。' : 'No MCP servers yet.'
        list.append(empty)
        return
      }
      for (const server of servers) {
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
        const name = document.createElement('span')
        name.textContent = server.name || server.id || ''
        name.style.cssText = 'font-weight:500'
        const state = document.createElement('span')
        state.textContent = statusText(server)
        state.style.cssText = 'font-size:12px;opacity:.7;flex:1;min-width:100px'
        row.append(name, state)
        if (server.status !== 'connected') {
          const connect = document.createElement('button')
          connect.type = 'button'
          connect.className = 'bt-soft bt-soft-sm'
          connect.textContent = ZH ? '连接' : 'Connect'
          connect.onclick = async () => {
            connect.disabled = true
            try {
              const answer = await callBot('mcp-connect', { name: server.name || server.id })
              if (answer?.ok === true) render(answer.value?.servers || [])
              else { state.textContent = answer?.error?.message || (ZH ? '连接失败' : 'Connect failed'); connect.disabled = false }
            } catch { state.textContent = ZH ? '连接失败' : 'Connect failed'; connect.disabled = false }
          }
          row.append(connect)
        }
        if (server.status === 'connected' || server.status === 'pending') {
          const disconnect = document.createElement('button')
          disconnect.type = 'button'
          disconnect.className = 'bt-soft bt-soft-sm'
          disconnect.textContent = ZH ? '断开' : 'Disconnect'
          disconnect.onclick = async () => {
            disconnect.disabled = true
            try {
              const answer = await callBot('mcp-disconnect', { name: server.name || server.id })
              if (answer?.ok === true) render(answer.value?.servers || [])
              else { state.textContent = answer?.error?.message || (ZH ? '断开失败' : 'Disconnect failed'); disconnect.disabled = false }
            } catch { state.textContent = ZH ? '断开失败' : 'Disconnect failed'; disconnect.disabled = false }
          }
          row.append(disconnect)
        }
        const del = document.createElement('button')
        del.type = 'button'
        del.className = 'bt-soft bt-soft-sm'
        del.textContent = ZH ? '删除' : 'Delete'
        let armed = false
        del.onclick = async () => {
          if (!armed) {
            armed = true
            del.textContent = ZH ? '再点一次删除' : 'Click again to delete'
            setTimeout(() => { armed = false; if (del.isConnected) del.textContent = ZH ? '删除' : 'Delete' }, 3000)
            return
          }
          del.disabled = true
          try {
            const answer = await callBot('mcp-delete', { name: server.name || server.id })
            if (answer?.ok === true) render(answer.value?.servers || [])
            else { state.textContent = answer?.error?.message || (ZH ? '删除失败' : 'Delete failed'); del.disabled = false }
          } catch { state.textContent = ZH ? '删除失败' : 'Delete failed'; del.disabled = false }
        }
        row.append(del)
        list.append(row)
      }
    }

    const reload = async () => {
      refreshBtn.disabled = true
      try {
        const answer = await callBot('mcp-list')
        if (answer?.ok === true) render(answer.value?.servers || [])
        else note.textContent = answer?.error?.message || (ZH ? '读取失败' : 'Could not load MCP servers')
      } catch {
        note.textContent = ZH ? '读取失败' : 'Could not load MCP servers'
      } finally {
        refreshBtn.disabled = false
      }
    }
    refreshBtn.onclick = () => void reload()
    wrap.append(head, list, form, note)
    void reload()
    refreshCard = reload
    return wrap
  }

  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { card?.remove(); card = null; return }
    if (card && page.contains(card)) return
    card = buildCard()
    const anchor = page.querySelector('[data-ocbot-sessions]')
    if (anchor && anchor.parentNode === page) page.insertBefore(card, anchor)
    else page.append(card)
  }
  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* MCP card is optional */ }

// Session export and import on the About page.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }
  const currentSession = () => {
    const marks = document.querySelectorAll('[data-bt-message-session]')
    const last = marks.length > 0 ? marks[marks.length - 1] : null
    return last?.getAttribute('data-bt-message-session') ?? ''
  }
  let row = null
  function buildRow() {
    const wrap = document.createElement('div')
    wrap.setAttribute('data-ocbot-sessions', '')
    wrap.style.cssText = 'margin:12px 0 8px;padding:12px 14px;border:1px solid rgba(128,128,128,.28);border-radius:10px;font-size:13px'
    const title = document.createElement('div')
    title.textContent = ZH ? '会话备份' : 'Session backup'
    title.style.cssText = 'color:var(--ds-text-secondary,#8a8a8a);margin-bottom:8px'
    const line = document.createElement('div')
    line.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap'
    const status = document.createElement('span')
    status.style.cssText = 'font-size:12px;opacity:.7'

    const exportButton = document.createElement('button')
    exportButton.type = 'button'
    exportButton.className = 'bt-soft bt-soft-sm'
    exportButton.textContent = ZH ? '导出当前对话' : 'Export this chat'
    exportButton.onclick = async () => {
      exportButton.disabled = true
      status.textContent = ZH ? '导出中…' : 'Exporting…'
      try {
        const answer = await callBot('session-export', { sessionId: currentSession() })
        if (answer?.ok !== true) {
          status.textContent = answer?.error?.message ?? (ZH ? '导出失败' : 'Export failed')
          return
        }
        const blob = new Blob([JSON.stringify(answer.value?.data ?? answer.value, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const link = Object.assign(document.createElement('a'), { href: url, download: 'ocbot-session-' + Date.now() + '.json' })
        document.body.append(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
        status.textContent = ZH ? '已导出' : 'Exported'
      } catch {
        status.textContent = ZH ? '导出失败' : 'Export failed'
      } finally {
        exportButton.disabled = false
      }
    }

    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'application/json,.json'
    fileInput.style.display = 'none'
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0]
      if (!file) return
      status.textContent = ZH ? '导入中…' : 'Importing…'
      try {
        const text = await file.text()
        const parsed = JSON.parse(text)
        const answer = await callBot('session-import', { data: parsed })
        if (answer?.ok === true) {
          status.textContent = ZH ? '已导入，刷新窗口…' : 'Imported; reloading…'
          setTimeout(() => location.reload(), 800)
        } else {
          status.textContent = answer?.error?.message ?? (ZH ? '导入失败' : 'Import failed')
        }
      } catch {
        status.textContent = ZH ? '文件不是有效的会话导出' : 'Not a valid session export'
      } finally {
        fileInput.value = ''
      }
    }
    const importButton = document.createElement('button')
    importButton.type = 'button'
    importButton.className = 'bt-soft bt-soft-sm'
    importButton.textContent = ZH ? '导入会话' : 'Import session'
    importButton.onclick = () => fileInput.click()

    line.append(exportButton, importButton, status)
    wrap.append(title, line, fileInput)
    return wrap
  }
  function place() {
    const page = document.querySelector('.bt-settings-page[data-page="about"]')
    if (!page) { row?.remove(); row = null; return }
    if (row && page.contains(row)) return
    row = buildRow()
    page.append(row)
  }
  const start = () => {
    if (typeof MutationObserver !== 'function') return
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* session backup row is optional */ }
