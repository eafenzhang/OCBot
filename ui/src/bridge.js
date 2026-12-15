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
// mode, the removed Usage/Plugins pages, the login item, and composer Scheduled task.
try {
  const deadItem = (text) => {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
    return /^(经典 Agent 模式|Classic Agent mode|用量|Usage|登录 OC Bot|Sign in( to OC Bot)?|插件|Plugins)$/i.test(clean)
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
  const deadCardTitle = /^(Code mode|Privacy|Connectors|Computer use|Capabilities|Memory|Mode|模式|代码模式|隐私|连接器|操控|电脑操控|记忆|能力)$/i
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
