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
// A compact toolbar in the chat header for the window's own drawers and actions.
// The buttons live beside the conversation's title pill instead of floating over the
// transcript, so they never cover messages or stack down the right edge.
try {
  const buttons = new Map()
  let bar = null
  const ensure = () => {
    const head = document.querySelector('.bt-head') || document.querySelector('.dsb-head')
    if (!head) return null
    const existing = [...head.children].find((child) => child.hasAttribute && child.hasAttribute('data-ocbot-toolbar'))
    if (existing) bar = existing
    else {
      bar = document.createElement('div')
      bar.setAttribute('data-ocbot-toolbar', '')
      bar.style.cssText = 'margin-left:auto;display:flex;align-items:center;gap:3px;flex-wrap:nowrap;flex:none;padding:0 8px 0 6px'
      head.append(bar)
    }
    for (const button of buttons.values()) if (!bar.contains(button)) bar.append(button)
    return bar
  }
  const add = (id, glyph, label, onclick) => {
    if (buttons.has(id)) return buttons.get(id)
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = glyph
    button.title = label
    button.setAttribute('aria-label', label)
    button.setAttribute('data-ocbot-tool', id)
    button.style.cssText = [
      'height:26px', 'min-width:26px', 'padding:0 5px', 'border-radius:13px',
      'border:1px solid rgba(128,128,128,.28)', 'background:transparent', 'color:inherit',
      'cursor:pointer', 'font:12px/1 ui-monospace,monospace', 'display:inline-flex',
      'align-items:center', 'justify-content:center', 'flex:none',
    ].join(';')
    button.addEventListener('click', onclick)
    buttons.set(id, button)
    ensure()
    return button
  }
  globalThis.__ocbotToolbar = { add, ensure }
  if (typeof setInterval === 'function') setInterval(() => { if (buttons.size > 0) ensure() }, 1200)
} catch { /* toolbar is optional */ }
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
      if (deadItem(label) || /^(定时任务|Scheduled task)$/i.test(label)) el.style.display = 'none'
      return
    }
    if (el.tagName === 'BUTTON' && /^(插件|Plugins)$/i.test(label)) el.style.display = 'none'
  }
  const sweep = (root = document) => {
    for (const el of root.querySelectorAll('[role="menuitem"], button')) hideOne(el)
  }
  // Cards in the Bot settings dialog whose host surface this build removed.
  const deadCardTitle = /^(Code mode|Privacy|Connectors|Computer use|Capabilities|Scheduled tasks|Memory|Mode|模式|代码模式|隐私|连接器|操控|电脑操控|定时任务|记忆|能力)$/i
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
// A command drawer at the bottom of the window. It runs one command per line in the
// Bot's folder through the engine, which keeps the output here instead of pretending to
// be a full terminal: interactive programs are a later step.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const text = {
    title: ZH ? '终端' : 'Terminal',
    clear: ZH ? '清空' : 'Clear',
    close: ZH ? '关闭' : 'Close',
    placeholder: ZH ? '输入命令，回车运行' : 'Type a command, press Enter',
    running: ZH ? '运行中…' : 'Running…',
    toggle: ZH ? '终端' : 'Terminal',
  }

  const state = { open: false, busy: false, root: null }
  let drawer = null
  let output = null
  let input = null
  let toggle = null

  const append = (line) => {
    if (!output) return
    output.textContent += line
    output.scrollTop = output.scrollHeight
  }

  async function run(command) {
    if (state.busy) return
    state.busy = true
    append('$ ' + command + '\n')
    try {
      const response = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ endpoint: 'terminal-run', payload: { command } }),
      })
      const body = await response.json()
      if (body?.ok !== true) append('! ' + (body?.error?.message ?? 'failed') + '\n')
      else {
        const value = body.value ?? {}
        if (value.output) append(value.output.endsWith('\n') ? value.output : value.output + '\n')
        if (value.code) append('(exit ' + value.code + ')\n')
      }
    } catch (error) {
      append('! ' + (error?.message ?? String(error)) + '\n')
    } finally {
      state.busy = false
      input?.focus()
    }
  }

  function build() {
    const box = document.createElement('div')
    box.setAttribute('data-ocbot-terminal', '')
    box.style.cssText = [
      'position:fixed', 'left:0', 'right:0', 'bottom:0', 'height:38vh', 'display:none',
      'background:#0f1115', 'color:#d7dae0', 'border-top:1px solid rgba(128,128,128,.3)',
      'z-index:2147483000', 'font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace',
      'box-shadow:0 -8px 24px rgba(0,0,0,.35)',
    ].join(';')

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2)'
    const title = document.createElement('span')
    title.textContent = text.title
    title.style.cssText = 'flex:1;opacity:.8'
    const clear = document.createElement('button')
    clear.type = 'button'
    clear.textContent = text.clear
    clear.style.cssText = 'background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:2px 8px;cursor:pointer'
    clear.onclick = () => { if (output) output.textContent = '' }
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = '×'
    close.setAttribute('aria-label', text.close)
    close.style.cssText = 'background:transparent;border:0;color:inherit;font-size:16px;cursor:pointer;padding:0 4px'
    close.onclick = () => setOpen(false)
    head.append(title, clear, close)

    const pre = document.createElement('pre')
    pre.style.cssText = 'margin:0;padding:8px 10px;height:calc(38vh - 76px);overflow:auto;white-space:pre-wrap;word-break:break-word'
    pre.textContent = ''

    const row = document.createElement('div')
    row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;border-top:1px solid rgba(128,128,128,.2)'
    const prompt = document.createElement('span')
    prompt.textContent = '>'
    prompt.style.cssText = 'opacity:.6'
    const field = document.createElement('input')
    field.type = 'text'
    field.placeholder = text.placeholder
    field.spellcheck = false
    field.style.cssText = 'flex:1;background:transparent;border:0;outline:0;color:inherit;font:inherit'
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        const value = field.value
        field.value = ''
        if (value.trim() !== '') void run(value)
      }
    })
    row.append(prompt, field)

    box.append(head, pre, row)
    document.body.append(box)
    output = pre
    input = field
    return box
  }

  function buildToggle() {
    return globalThis.__ocbotToolbar.add('terminal', '>_', text.toggle, () => setOpen(!state.open))
  }

  function setOpen(next) {
    state.open = next
    if (!drawer) drawer = build()
    drawer.style.display = next ? 'block' : 'none'
    if (next) input?.focus()
  }

  const start = () => {
    if (document.querySelector('[data-ocbot-terminal]')) return
    toggle = buildToggle()
    document.addEventListener('keydown', (event) => {
      if (event.ctrlKey && !event.shiftKey && !event.altKey && (event.key === '`' || event.code === 'Backquote')) {
        event.preventDefault()
        setOpen(!state.open)
      }
    })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* the terminal drawer is optional */ }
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
  // A character grid with the 16 ANSI colours. Positions, erases, inserts, scroll
  // regions and the alternate screen are applied to the grid; SGR colours are kept per
  // cell and drawn as spans. Extended (256/truecolour) codes are consumed but not shown.
  function createScreen(pre, cols, rows) {
    const FG = ['#1b1f27', '#e05561', '#3fb950', '#d29922', '#4c8dff', '#b083f0', '#39c5cf', '#d5d9e0']
    const FG_BRIGHT = ['#5c6370', '#ff6b6b', '#56d364', '#e3b341', '#79b8ff', '#d2a8ff', '#56d4dd', '#ffffff']
    const BG = ['#0f1115', '#5a1e22', '#1b3a24', '#3d2f12', '#16305a', '#3a2450', '#123a3d', '#c9ced6']
    const BG_BRIGHT = ['#3a3f4a', '#8b2b33', '#2a5a36', '#5c471b', '#234a86', '#573676', '#1d5a60', '#ffffff']
    const size = { cols: Math.max(20, cols || 100), rows: Math.max(6, rows || 30) }
    const blank = () => Array(size.cols).fill(' ')
    const zero = () => Array(size.cols).fill(0)
    let grid = Array.from({ length: size.rows }, () => blank())
    let attrs = Array.from({ length: size.rows }, () => zero())
    let style = { fg: '', bg: '', bold: false }
    const styles = [{ fg: '', bg: '', bold: false }]
    const index = new Map([['', 0]])
    let cx = 0
    let cy = 0
    let top = 0
    let bottom = size.rows - 1

    // xterm's 256-colour cube as rgb(); indices below 16 fall back to the palette.
    const xterm256 = (n) => {
      const index = Number(n) || 0
      if (index < 16) return FG[index] ?? ''
      if (index >= 232) {
        const grey = 8 + (index - 232) * 10
        return 'rgb(' + grey + ',' + grey + ',' + grey + ')'
      }
      const cube = index - 16
      const steps = [0, 95, 135, 175, 215, 255]
      const r = steps[Math.floor(cube / 36) % 6]
      const g = steps[Math.floor(cube / 6) % 6]
      const b = steps[cube % 6]
      return 'rgb(' + r + ',' + g + ',' + b + ')'
    }

    const styleId = () => {
      const key = style.fg + '|' + style.bg + '|' + (style.bold ? '1' : '')
      const known = index.get(key)
      if (known !== undefined) return known
      const id = styles.length
      styles.push({ ...style })
      index.set(key, id)
      return id
    }
    const resetRow = (y) => { grid[y] = blank(); attrs[y] = zero() }

    const render = () => {
      const fragment = document.createDocumentFragment()
      for (let y = 0; y < size.rows; y += 1) {
        let runStart = 0
        let runStyle = attrs[y][0] ?? 0
        const flush = (end) => {
          if (end <= runStart) return
          const text = grid[y].slice(runStart, end).join('')
          if (text.trim() !== '') {
            const span = document.createElement('span')
            const s = styles[runStyle]
            if (s?.fg) span.style.color = s.fg
            if (s?.bg) span.style.background = s.bg
            if (s?.bold) span.style.fontWeight = '600'
            span.textContent = text
            fragment.append(span)
          } else {
            fragment.append(document.createTextNode(text))
          }
        }
        for (let x = 1; x < size.cols; x += 1) {
          const id = attrs[y][x] ?? 0
          if (id === runStyle) continue
          flush(x)
          runStart = x
          runStyle = id
        }
        flush(size.cols)
        if (y < size.rows - 1) fragment.append(document.createTextNode('\n'))
      }
      pre.replaceChildren(fragment)
      pre.scrollTop = pre.scrollHeight
    }

    const resize = (nextCols, nextRows) => {
      const c = Math.max(20, nextCols || size.cols)
      const r = Math.max(6, nextRows || size.rows)
      if (c === size.cols && r === size.rows) return
      grid = Array.from({ length: r }, (_, y) => Array.from({ length: c }, (_, x) => grid[y]?.[x] ?? ' '))
      attrs = Array.from({ length: r }, (_, y) => Array.from({ length: c }, (_, x) => attrs[y]?.[x] ?? 0))
      size.cols = c
      size.rows = r
      top = 0
      bottom = r - 1
      cx = Math.min(cx, c - 1)
      cy = Math.min(cy, r - 1)
      render()
    }
    const scrollUp = () => { grid.splice(top, 1); grid.splice(bottom, 0, blank()); attrs.splice(top, 1); attrs.splice(bottom, 0, zero()) }
    const scrollDown = () => { grid.splice(bottom, 1); grid.splice(top, 0, blank()); attrs.splice(bottom, 1); attrs.splice(top, 0, zero()) }
    const lineFeed = () => { if (cy === bottom) scrollUp(); else if (cy < size.rows - 1) cy += 1 }
    const put = (ch) => {
      if (cx >= size.cols) { cx = 0; lineFeed() }
      grid[cy][cx] = ch
      attrs[cy][cx] = styleId()
      cx += 1
    }

    const csi = (raw, command) => {
      const args = raw.replace(/^[?>!]/, '').split(';').map((value) => {
        const n = Number.parseInt(value, 10)
        return Number.isFinite(n) ? n : 0
      })
      const n = args[0] || 1
      switch (command) {
        case 'H': case 'f':
          cy = Math.min(size.rows - 1, Math.max(0, (args[0] || 1) - 1))
          cx = Math.min(size.cols - 1, Math.max(0, (args[1] || 1) - 1))
          break
        case 'A': cy = Math.max(0, cy - n); break
        case 'B': cy = Math.min(size.rows - 1, cy + n); break
        case 'C': cx = Math.min(size.cols - 1, cx + n); break
        case 'D': cx = Math.max(0, cx - n); break
        case 'G': cx = Math.max(0, Math.min(size.cols - 1, n - 1)); break
        case 'd': cy = Math.max(0, Math.min(size.rows - 1, n - 1)); break
        case 'J':
          if (args[0] === 2 || args[0] === 3) { grid = Array.from({ length: size.rows }, () => blank()); attrs = Array.from({ length: size.rows }, () => zero()) }
          else if (args[0] === 1) {
            for (let y = 0; y < cy; y += 1) resetRow(y)
            for (let x = 0; x <= cx; x += 1) { grid[cy][x] = ' '; attrs[cy][x] = 0 }
          } else {
            for (let x = cx; x < size.cols; x += 1) { grid[cy][x] = ' '; attrs[cy][x] = 0 }
            for (let y = cy + 1; y < size.rows; y += 1) resetRow(y)
          }
          break
        case 'K': {
          const mode = args[0] || 0
          const from = mode === 1 ? 0 : cx
          const to = mode === 0 ? size.cols : cx + 1
          if (mode === 2) { grid[cy] = blank(); attrs[cy] = zero() }
          else for (let x = from; x < to; x += 1) { grid[cy][x] = ' '; attrs[cy][x] = 0 }
          break
        }
        case 'L': for (let k = 0; k < n; k += 1) { grid.splice(cy, 0, blank()); grid.splice(bottom + 1, 1); attrs.splice(cy, 0, zero()); attrs.splice(bottom + 1, 1) } break
        case 'M': for (let k = 0; k < n; k += 1) { grid.splice(cy, 1); grid.splice(bottom, 0, blank()); attrs.splice(cy, 1); attrs.splice(bottom, 0, zero()) } break
        case 'P': grid[cy].splice(cx, n); grid[cy].push(...Array(n).fill(' ')); attrs[cy].splice(cx, n); attrs[cy].push(...Array(n).fill(0)); break
        case '@': grid[cy].splice(cx, 0, ...Array(n).fill(' ')); grid[cy].length = size.cols; attrs[cy].splice(cx, 0, ...Array(n).fill(0)); attrs[cy].length = size.cols; break
        case 'X': for (let k = 0; k < n; k += 1) { grid[cy][cx + k] = ' '; attrs[cy][cx + k] = 0 } break
        case 'S': for (let k = 0; k < n; k += 1) scrollUp(); break
        case 'T': for (let k = 0; k < n; k += 1) scrollDown(); break
        case 'r':
          top = Math.max(0, (args[0] || 1) - 1)
          bottom = Math.min(size.rows - 1, (args[1] || size.rows) - 1)
          cx = 0
          cy = top
          break
        case 'm': {
          if (args.length === 0) { style = { fg: '', bg: '', bold: false }; break }
          for (let k = 0; k < args.length; k += 1) {
            const a = args[k]
            if (a === 0) style = { fg: '', bg: '', bold: false }
            else if (a === 1) style.bold = true
            else if (a === 22) style.bold = false
            else if (a === 39) style.fg = ''
            else if (a === 49) style.bg = ''
            else if (a >= 30 && a <= 37) style.fg = FG[a - 30]
            else if (a >= 90 && a <= 97) style.fg = FG_BRIGHT[a - 90]
            else if (a >= 40 && a <= 47) style.bg = BG[a - 40]
            else if (a >= 100 && a <= 107) style.bg = BG_BRIGHT[a - 100]
            else if (a === 38 || a === 48) {
              const mode = args[k + 1]
              let colour = ''
              if (mode === 5) {
                colour = xterm256(args[k + 2] ?? 0)
                k += 2
              } else if (mode === 2) {
                colour = 'rgb(' + (args[k + 2] ?? 0) + ',' + (args[k + 3] ?? 0) + ',' + (args[k + 4] ?? 0) + ')'
                k += 4
              }
              if (a === 38) style.fg = colour
              else style.bg = colour
            }
          }
          break
        }
        case 'h': case 'l':
          if (raw.includes('1049') || raw.includes('47') || raw.includes('1047')) {
            grid = Array.from({ length: size.rows }, () => blank())
            attrs = Array.from({ length: size.rows }, () => zero())
            cx = 0
            cy = 0
          }
          break
        default: break
      }
    }

    const write = (text) => {
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i]
        if (ch === '\u001b') {
          const next = text[i + 1]
          if (next === '[') {
            let j = i + 2
            while (j < text.length && !/[A-Za-z@`]/.test(text[j])) j += 1
            csi(text.slice(i + 2, j), text[j])
            i = j
            continue
          }
          if (next === ']') {
            const bell = text.indexOf('\u0007', i + 2)
            const st = text.indexOf('\u001b\\', i + 2)
            const end = bell >= 0 ? bell : st
            i = end >= 0 ? end : text.length
            continue
          }
          i += 1
          continue
        }
        if (ch === '\n') { lineFeed(); cx = 0; continue }
        if (ch === '\r') { cx = 0; continue }
        if (ch === '\b') { cx = Math.max(0, cx - 1); continue }
        if (ch === '\t') { cx = Math.min(size.cols - 1, (Math.floor(cx / 4) + 1) * 4); continue }
        if (ch === '\u0007' || ch === '\u0000') continue
        put(ch)
      }
      render()
    }
    return {
      write,
      resize,
      clear: () => {
        grid = Array.from({ length: size.rows }, () => blank())
        attrs = Array.from({ length: size.rows }, () => zero())
        cx = 0
        cy = 0
        render()
      },
      size,
    }
  }// Interactive mode for the drawer: keystrokes go to a PTY, output is appended after
// stripping ANSI. The command mode stays the default so nothing regresses.
try {
  const boot = () => {
    const drawer = document.querySelector('[data-ocbot-terminal]')
    if (!drawer || drawer.getAttribute('data-interactive-bound')) return
    drawer.setAttribute('data-interactive-bound', 'true')
    const head = drawer.firstElementChild
    const pre = drawer.querySelector('pre')
    const field = drawer.querySelector('input')
    const state = { id: null, after: 0, timer: null, on: false }
    let screen = createScreen(pre)

    const send = async (data) => {
      if (!state.id) return
      await fetch('/api/bot', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ endpoint: 'terminal-input', payload: { id: state.id, data } }),
      }).catch(() => {})
    }

    const poll = async () => {
      if (!state.on || !state.id) return
      try {
        const response = await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ endpoint: 'terminal-read', payload: { id: state.id, after: state.after } }),
        })
        const body = await response.json()
        if (body?.ok === true) {
          const value = body.value ?? {}
          state.after = value.seq ?? state.after
          const text = (value.chunks ?? []).map((chunk) => chunk.text).join('')
          if (text) screen.write(text)
          if (value.closed === true) { state.on = false; return }
        }
      } catch { /* keep polling */ }
      state.timer = setTimeout(poll, 300)
    }

    const stop = async () => {
      state.on = false
      if (state.timer) clearTimeout(state.timer)
      state.timer = null
      if (state.id) {
        const id = state.id
        state.id = null
        await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ endpoint: 'terminal-close', payload: { id } }),
        }).catch(() => {})
      }
    }

    const start = async () => {
      if (state.on) { await stop(); return }
      const cols = Math.max(40, Math.floor((window.innerWidth - 24) / 8))
      const rows = Math.max(10, Math.floor((window.innerHeight * 0.38 - 90) / 16))
      screen.clear()
      screen.resize(cols, rows)
      const response = await fetch('/api/bot', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        // cmd.exe echoes once and does its own line editing, which the line model
        // renders cleanly; PowerShell's PSReadLine redraws on every key.
        body: JSON.stringify({ endpoint: 'terminal-open', payload: { cols, rows, shell: 'cmd.exe' } }),
      })
      const body = await response.json()
      if (body?.ok !== true) { pre.textContent = '! ' + (body?.error?.message ?? 'terminal failed'); return }
      state.id = body.value.id
      state.after = 0
      state.on = true
      field.value = ''
      field.focus()
      void poll()
    }

    const keys = { Enter: '\r', Backspace: '\u007f', Tab: '\t', Escape: '\u001b', ArrowUp: '\u001b[A', ArrowDown: '\u001b[B', ArrowRight: '\u001b[C', ArrowLeft: '\u001b[D', Home: '\u001b[H', End: '\u001b[F', Delete: '\u001b[3~' }
    field.addEventListener('keydown', (event) => {
      if (!state.on) return
      if (event.ctrlKey && (event.key === 'c' || event.key === 'C')) { event.preventDefault(); void send('\u0003'); return }
      if (event.ctrlKey && (event.key === 'l' || event.key === 'L')) { event.preventDefault(); void send('\u000c'); return }
      if (keys[event.key] !== undefined) { event.preventDefault(); void send(keys[event.key]); return }
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) { event.preventDefault(); void send(event.key) }
    })

    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.textContent = '交互'
    toggle.style.cssText = 'background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:2px 8px;cursor:pointer'
    toggle.addEventListener('click', () => { void start(); toggle.textContent = state.on ? '交互中' : '交互' })
    head.insertBefore(toggle, head.querySelector('button'))

    const closeButton = [...head.querySelectorAll('button')].find((b) => b.textContent === '×')
    closeButton?.addEventListener('click', () => { void stop() })
  }

  const wait = setInterval(() => {
    if (document.querySelector('[data-ocbot-terminal]')) { boot(); }
  }, 500)
  setTimeout(() => clearInterval(wait), 60_000)
} catch { /* interactive mode is optional */ }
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
// Session changes: opencode's diff for the Bot's current session, in a drawer beside the
// terminal. Read-only, so a wrong guess about the session cannot damage anything.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const text = {
    title: ZH ? '改动' : 'Changes',
    refresh: ZH ? '刷新' : 'Refresh',
    empty: ZH ? '这个会话还没有改动文件' : 'This session has no changed files',
    loading: ZH ? '加载中…' : 'Loading…',
    failed: ZH ? '读取失败' : 'Could not read the diff',
  }

  let panel = null
  let list = null
  let pre = null
  let toggle = null
  let branchLabel = null
  let worktreeSelect = null
  let worktreeProject = null
  let switchingWorktree = false
  let files = []
  let selected = 0

  const fmt = (n) => (n > 999 ? (n / 1000).toFixed(1) + 'K' : String(n))

  function renderList() {
    if (!list) return
    list.replaceChildren()
    if (files.length === 0) {
      const empty = document.createElement('div')
      empty.textContent = text.empty
      empty.style.cssText = 'padding:10px;opacity:.6'
      list.append(empty)
      if (pre) pre.textContent = ''
      return
    }
    files.forEach((file, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.style.cssText = [
        'display:flex', 'gap:8px', 'align-items:center', 'width:100%', 'text-align:left',
        'background:transparent', 'border:0', 'border-bottom:1px solid rgba(128,128,128,.15)',
        'color:inherit', 'padding:6px 10px', 'cursor:pointer', 'font:inherit',
        index === selected ? 'background:rgba(128,128,128,.12)' : '',
      ].join(';')
      const name = document.createElement('span')
      name.textContent = file.file
      name.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
      const add = document.createElement('span')
      add.textContent = '+' + fmt(file.additions)
      add.style.cssText = 'color:#3fb950;font-size:11px'
      const del = document.createElement('span')
      del.textContent = '-' + fmt(file.deletions)
      del.style.cssText = 'color:#e05561;font-size:11px'
      button.append(name, add, del)
      button.addEventListener('click', () => { selected = index; renderList(); renderPatch() })
      list.append(button)
    })
  }

  function renderPatch() {
    if (!pre) return
    const file = files[selected]
    if (!file || !file.patch) { pre.textContent = ''; return }
    const fragment = document.createDocumentFragment()
    let shown = 0
    for (const line of file.patch.split('\n')) {
      if (shown > 3000) { fragment.append(document.createTextNode('\n…\n')); break }
      shown += 1
      const span = document.createElement('span')
      span.textContent = line + '\n'
      if (line.startsWith('+') && !line.startsWith('+++')) span.style.color = '#3fb950'
      else if (line.startsWith('-') && !line.startsWith('---')) span.style.color = '#e05561'
      else if (line.startsWith('@@')) span.style.color = '#79b8ff'
      else span.style.color = 'inherit'
      fragment.append(span)
    }
    pre.replaceChildren(fragment)
    pre.scrollTop = 0
  }

  // The chat on screen is the one whose messages carry a session attribute; the engine
  // falls back to the main Bot when there is none.
  function currentSession() {
    const marks = document.querySelectorAll('[data-bt-message-session]')
    const last = marks.length > 0 ? marks[marks.length - 1] : null
    return last?.getAttribute('data-bt-message-session') ?? ''
  }

  const callBot = async (endpoint, payload = {}) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }

  let toastEl = null
  let toastTimer = null
  const showToast = (message) => {
    if (!toastEl) {
      toastEl = document.createElement('div')
      toastEl.style.cssText = 'position:fixed;right:64px;bottom:100px;z-index:2147483001;background:#1a1d24;color:#d7dae0;border:1px solid rgba(128,128,128,.35);border-radius:8px;padding:6px 10px;font:12px/1.4 -apple-system,system-ui,sans-serif'
      document.body.append(toastEl)
    }
    toastEl.textContent = message
    toastEl.style.display = 'block'
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { if (toastEl) toastEl.style.display = 'none' }, 2400)
  }

  async function loadWorktrees(currentDir, projectID) {
    if (!worktreeSelect) return
    worktreeProject = projectID ?? worktreeProject
    let rows = []
    try {
      const answer = await callBot('worktree-list', { sessionId: currentSession() })
      if (answer?.ok === true) {
        rows = answer.value.worktrees ?? []
        worktreeProject = answer.value.projectID ?? worktreeProject
      }
    } catch { /* keep the header minimal */ }
    const dirs = []
    if (currentDir) dirs.push(currentDir)
    for (const row of rows) if (row?.directory && !dirs.includes(row.directory)) dirs.push(row.directory)
    worktreeSelect.replaceChildren()
    for (const dir of dirs) {
      const option = document.createElement('option')
      option.value = dir
      option.textContent = dir === currentDir ? dir.split(/[\\/]/).pop() + ' (当前)' : dir.split(/[\\/]/).pop()
      option.title = dir
      worktreeSelect.append(option)
    }
    worktreeSelect.value = currentDir ?? ''
    worktreeSelect.style.display = dirs.length > 1 ? '' : 'none'
  }

  async function load() {
    if (!list) return
    list.textContent = text.loading
    try {
      const sessionId = currentSession()
      const [body, vcs] = await Promise.all([
        callBot('session-diff', { sessionId }),
        callBot('vcs-info', { sessionId }),
      ])
      files = body?.ok === true ? (body.value.files ?? []) : []
      if (branchLabel) {
        const value = vcs?.ok === true ? vcs.value : {}
        branchLabel.textContent = value.branch ? '⎇ ' + value.branch : ''
        branchLabel.title = value.directory ?? ''
      }
      const vcsValue = vcs?.ok === true ? vcs.value : {}
      void loadWorktrees(vcsValue.directory, vcsValue.projectID)
      if (body?.ok !== true) {
        list.textContent = text.failed
        return
      }
      if (selected >= files.length) selected = 0
      renderList()
      renderPatch()
    } catch {
      list.textContent = text.failed
    }
  }

  function build() {
    const box = document.createElement('div')
    box.setAttribute('data-ocbot-changes', '')
    box.style.cssText = [
      'position:fixed', 'left:0', 'right:0', 'bottom:0', 'height:38vh', 'display:none',
      'background:#0f1115', 'color:#d7dae0', 'border-top:1px solid rgba(128,128,128,.3)',
      'z-index:2147483000', 'font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace',
      'box-shadow:0 -8px 24px rgba(0,0,0,.35)',
    ].join(';')
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2)'
    const title = document.createElement('span')
    title.textContent = text.title
    title.style.cssText = 'flex:1;opacity:.8'
    branchLabel = document.createElement('span')
    branchLabel.setAttribute('data-ocbot-branch', '')
    branchLabel.style.cssText = 'font-size:11px;opacity:.75;white-space:nowrap'
    worktreeSelect = document.createElement('select')
    worktreeSelect.setAttribute('data-ocbot-worktree', '')
    worktreeSelect.title = 'Worktree'
    worktreeSelect.style.cssText = 'max-width:220px;background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:2px 6px;font:inherit'
    worktreeSelect.onchange = async () => {
      if (switchingWorktree || !worktreeSelect) return
      const directory = worktreeSelect.value
      if (!directory) return
      switchingWorktree = true
      try {
        const answer = await callBot('worktree-switch', { sessionId: currentSession(), directory })
        if (answer?.ok === true) {
          showToast('已切换工作区')
          await load()
        } else {
          showToast(answer?.error?.message ?? '切换失败')
        }
      } catch { showToast('切换失败') }
      switchingWorktree = false
    }
    const addWorktree = document.createElement('button')
    addWorktree.type = 'button'
    addWorktree.textContent = '+'
    addWorktree.title = '新建 worktree'
    addWorktree.style.cssText = 'background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:0 7px;cursor:pointer'
    addWorktree.onclick = async () => {
      const name = typeof window.prompt === 'function' ? window.prompt('Worktree 名称 / 分支名') : ''
      if (!name || name.trim() === '') return
      try {
        const answer = await callBot('worktree-create', { sessionId: currentSession(), name: name.trim(), branch: name.trim() })
        if (answer?.ok === true) {
          showToast('已创建 worktree')
          await load()
        } else showToast(answer?.error?.message ?? '创建失败')
      } catch { showToast('创建失败') }
    }
    const refresh = document.createElement('button')
    refresh.type = 'button'
    refresh.textContent = text.refresh
    refresh.style.cssText = 'background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:2px 8px;cursor:pointer'
    refresh.onclick = () => { void load() }
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = '×'
    close.style.cssText = 'background:transparent;border:0;color:inherit;font-size:16px;cursor:pointer;padding:0 4px'
    close.onclick = () => setOpen(false)
    head.append(title, branchLabel, worktreeSelect, addWorktree, refresh, close)

    const body = document.createElement('div')
    body.style.cssText = 'display:flex;height:calc(38vh - 34px)'
    const filesPane = document.createElement('div')
    filesPane.style.cssText = 'width:38%;overflow:auto;border-right:1px solid rgba(128,128,128,.15)'
    const patch = document.createElement('pre')
    patch.style.cssText = 'flex:1;margin:0;padding:8px 10px;overflow:auto;white-space:pre;font:inherit'
    body.append(filesPane, patch)
    box.append(head, body)
    document.body.append(box)
    list = filesPane
    pre = patch
    return box
  }

  function setOpen(next) {
    if (next) {
      // One drawer at a time.
      for (const other of document.querySelectorAll('[data-ocbot-terminal],[data-ocbot-commands],[data-ocbot-automations]')) other.style.display = 'none'
    }
    if (!panel) panel = build()
    panel.style.display = next ? 'block' : 'none'
    if (next) void load()
  }

  function buildToggle() {
    return globalThis.__ocbotToolbar.add('changes', '±', text.title, () => {
      const open = panel !== null && panel.style.display !== 'none'
      setOpen(!open)
    })
  }

  const start = () => {
    if (document.querySelector('[data-ocbot-changes]')) return
    toggle = buildToggle()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* changes drawer is optional */ }
// Revert and compact: two small controls beside the terminal and changes toggles.
// Revert is two-step (arm, then confirm) instead of a modal confirm.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const labels = {
    revert: ZH ? '撤销上一轮' : 'Undo last turn',
    revertArm: ZH ? '再点一次确认撤销' : 'Click again to undo',
    reverted: ZH ? '已撤销上一轮' : 'Last turn undone',
    compact: ZH ? '压缩上下文' : 'Compact context',
    compacted: ZH ? '已排队压缩' : 'Compaction queued',
    failed: ZH ? '操作失败' : 'Failed',
    busy: ZH ? '会话正忙' : 'Session is busy',
  }

  let toast = null
  let toastTimer = null
  const show = (message) => {
    if (!toast) {
      toast = document.createElement('div')
      toast.setAttribute('data-ocbot-toast', '')
      toast.style.cssText = 'position:fixed;right:64px;bottom:180px;z-index:2147483001;background:#1a1d24;color:#d7dae0;border:1px solid rgba(128,128,128,.35);border-radius:8px;padding:6px 10px;font:12px/1.4 -apple-system,system-ui,sans-serif;opacity:0;transition:opacity .15s'
      document.body.append(toast)
    }
    toast.textContent = message
    toast.style.opacity = '1'
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { if (toast) toast.style.opacity = '0' }, 2600)
  }

  const currentSession = () => {
    const marks = document.querySelectorAll('[data-bt-message-session]')
    const last = marks.length > 0 ? marks[marks.length - 1] : null
    return last?.getAttribute('data-bt-message-session') ?? ''
  }

  const call = async (endpoint, payload) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }

  const button = (id, glyph, label) => globalThis.__ocbotToolbar.add(id, glyph, label, () => {})


  const start = () => {
    if (document.querySelector('[data-ocbot-revert]')) return
    const revert = button('revert', '↺', labels.revert)
    revert.setAttribute('data-ocbot-revert', '')
    const compact = button('compact', '⤵', labels.compact)
    compact.setAttribute('data-ocbot-compact', '')

    let armed = false
    let timer = null
    const disarm = () => {
      armed = false
      revert.textContent = '↺'
      revert.title = labels.revert
      if (timer) clearTimeout(timer)
    }
    revert.addEventListener('click', async () => {
      if (!armed) {
        armed = true
        revert.textContent = '!'
        revert.title = labels.revertArm
        timer = setTimeout(disarm, 4000)
        return
      }
      disarm()
      try {
        const answer = await call('session-revert', { sessionId: currentSession() })
        if (answer?.ok === true) {
          show(labels.reverted)
          // The follow stream appends events; it has no way to drop the messages a revert
          // removed. Reload so the transcript matches the session again.
          setTimeout(() => location.reload(), 800)
        } else {
          show((answer?.error?.message ?? '').includes('busy') ? labels.busy : labels.failed)
        }
      } catch { show(labels.failed) }
    })

    compact.addEventListener('click', async () => {
      try {
        const answer = await call('session-compact', { sessionId: currentSession() })
        show(answer?.ok === true ? labels.compacted : labels.failed)
      } catch { show(labels.failed) }
    })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* controls are optional */ }
// Commands and agents from opencode, in one small panel: the list is real data, and
// picking an agent only changes the session's agent.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const text = {
    title: ZH ? '命令与 Agent' : 'Commands & agents',
    agents: ZH ? 'Agent' : 'Agent',
    commands: ZH ? '命令' : 'Commands',
    run: ZH ? '运行' : 'Run',
    agentSet: ZH ? '已切换 Agent' : 'Agent switched',
    ran: ZH ? '已运行命令' : 'Command started',
    failed: ZH ? '操作失败' : 'Failed',
    loading: ZH ? '加载中…' : 'Loading…',
    args: ZH ? '参数（可选）' : 'Arguments (optional)',
  }

  let panel = null
  let agentsBox = null
  let commandsBox = null
  let argsInput = null
  let status = null
  let selected = null

  const currentSession = () => {
    const marks = document.querySelectorAll('[data-bt-message-session]')
    const last = marks.length > 0 ? marks[marks.length - 1] : null
    return last?.getAttribute('data-bt-message-session') ?? ''
  }

  const call = async (endpoint, payload) => {
    const response = await fetch('/api/bot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint, payload }),
    })
    return response.json()
  }

  const row = (label, hint, onClick) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.style.cssText = 'display:block;width:100%;text-align:left;background:transparent;border:0;border-bottom:1px solid rgba(128,128,128,.15);color:inherit;padding:6px 10px;cursor:pointer;font:inherit'
    const name = document.createElement('div')
    name.textContent = label
    button.append(name)
    if (hint) {
      const small = document.createElement('div')
      small.textContent = hint
      small.style.cssText = 'font-size:11px;opacity:.55;margin-top:2px'
      button.append(small)
    }
    button.addEventListener('click', onClick)
    return button
  }

  function renderAgents(agents) {
    agentsBox.replaceChildren()
    if (agents.length === 0) { agentsBox.textContent = '—'; return }
    for (const agent of agents) {
      agentsBox.append(row(agent.name, agent.description, async () => {
        const answer = await call('agent-set', { sessionId: currentSession(), agent: agent.id })
        status.textContent = answer?.ok === true ? text.agentSet + ' · ' + agent.name : text.failed
      }))
    }
  }

  function renderCommands(commands) {
    commandsBox.replaceChildren()
    if (commands.length === 0) { commandsBox.textContent = '—'; return }
    for (const command of commands) {
      const button = row(command.name, command.description, () => {
        selected = command.name
        for (const el of commandsBox.querySelectorAll('button')) el.style.background = 'transparent'
        button.style.background = 'rgba(128,128,128,.16)'
        status.textContent = '/' + command.name
      })
      commandsBox.append(button)
    }
  }

  async function load() {
    status.textContent = text.loading
    try {
      const [agents, commands] = await Promise.all([call('agent-list', {}), call('command-list', {})])
      renderAgents(agents?.ok === true ? (agents.value.agents ?? []) : [])
      renderCommands(commands?.ok === true ? (commands.value.commands ?? []) : [])
      status.textContent = ''
    } catch {
      status.textContent = text.failed
    }
  }

  function build() {
    const box = document.createElement('div')
    box.setAttribute('data-ocbot-commands', '')
    box.style.cssText = [
      'position:fixed', 'left:0', 'right:0', 'bottom:0', 'height:38vh', 'display:none',
      'background:#0f1115', 'color:#d7dae0', 'border-top:1px solid rgba(128,128,128,.3)',
      'z-index:2147483000', 'font:12px/1.5 -apple-system,system-ui,sans-serif',
      'box-shadow:0 -8px 24px rgba(0,0,0,.35)',
    ].join(';')

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2)'
    const title = document.createElement('span')
    title.textContent = text.title
    title.style.cssText = 'flex:1;opacity:.8'
    status = document.createElement('span')
    status.style.cssText = 'font-size:11px;opacity:.6;max-width:50%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = '×'
    close.style.cssText = 'background:transparent;border:0;color:inherit;font-size:16px;cursor:pointer;padding:0 4px'
    close.onclick = () => { box.style.display = 'none' }
    head.append(title, status, close)

    const body = document.createElement('div')
    body.style.cssText = 'display:flex;height:calc(38vh - 70px)'
    const left = document.createElement('div')
    left.style.cssText = 'width:40%;overflow:auto;border-right:1px solid rgba(128,128,128,.15)'
    const leftTitle = document.createElement('div')
    leftTitle.textContent = text.agents
    leftTitle.style.cssText = 'padding:6px 10px;opacity:.6'
    agentsBox = document.createElement('div')
    left.append(leftTitle, agentsBox)

    const right = document.createElement('div')
    right.style.cssText = 'flex:1;display:flex;flex-direction:column;overflow:hidden'
    const rightTitle = document.createElement('div')
    rightTitle.textContent = text.commands
    rightTitle.style.cssText = 'padding:6px 10px;opacity:.6'
    commandsBox = document.createElement('div')
    commandsBox.style.cssText = 'flex:1;overflow:auto'
    const runner = document.createElement('div')
    runner.style.cssText = 'display:flex;gap:8px;padding:6px 10px;border-top:1px solid rgba(128,128,128,.2)'
    argsInput = document.createElement('input')
    argsInput.type = 'text'
    argsInput.placeholder = text.args
    argsInput.style.cssText = 'flex:1;background:transparent;border:1px solid rgba(128,128,128,.3);border-radius:6px;padding:4px 8px;color:inherit;font:inherit'
    const runButton = document.createElement('button')
    runButton.type = 'button'
    runButton.textContent = text.run
    runButton.style.cssText = 'background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:4px 10px;cursor:pointer'
    runButton.onclick = async () => {
      if (selected === null) { status.textContent = text.failed; return }
      const answer = await call('command-run', { sessionId: currentSession(), name: selected, text: argsInput.value })
      status.textContent = answer?.ok === true ? text.ran + ' · /' + selected : text.failed
      argsInput.value = ''
    }
    runner.append(argsInput, runButton)
    right.append(rightTitle, commandsBox, runner)
    body.append(left, right)

    box.append(head, body)
    document.body.append(box)
    return box
  }

  function setOpen(next) {
    if (next) {
      for (const other of document.querySelectorAll('[data-ocbot-terminal],[data-ocbot-changes]')) other.style.display = 'none'
    }
    if (!panel) panel = build()
    panel.style.display = next ? 'block' : 'none'
    if (next) void load()
  }

  const start = () => {
    const toggle = globalThis.__ocbotToolbar.add('commands', '⌘', text.title, () => {
      const open = panel !== null && panel.style.display !== 'none'
      setOpen(!open)
    })
    toggle.setAttribute('data-ocbot-commands-toggle', '')
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* command panel is optional */ }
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

// Fork: create a new Bot bound to a forked opencode session.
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
  let toast = null
  const say = (message) => {
    if (!toast) {
      toast = document.createElement('div')
      toast.style.cssText = 'position:fixed;right:64px;bottom:100px;z-index:2147483001;background:#1a1d24;color:#d7dae0;border:1px solid rgba(128,128,128,.35);border-radius:8px;padding:6px 10px;font:12px/1.4 -apple-system,system-ui,sans-serif'
      document.body.append(toast)
    }
    toast.textContent = message
    toast.style.display = 'block'
    setTimeout(() => { if (toast) toast.style.display = 'none' }, 2600)
  }
  const start = () => {
    const button = globalThis.__ocbotToolbar.add('fork', '⑂', ZH ? '从此处创建分支' : 'Fork this chat', async () => {
      button.disabled = true
      try {
        const answer = await callBot('session-fork', { sessionId: currentSession() })
        if (answer?.ok === true) {
          say(ZH ? '已创建分支 Bot' : 'Forked into a new Bot')
          setTimeout(() => location.reload(), 700)
        } else {
          say(answer?.error?.message ?? (ZH ? '分支失败' : 'Fork failed'))
          button.disabled = false
        }
      } catch {
        say(ZH ? '分支失败' : 'Fork failed')
        button.disabled = false
      }
    })
    button.setAttribute('data-ocbot-fork', '')
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* fork button is optional */ }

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

// Scheduled tasks over opencode automations, in a drawer like Changes.
try {
  const ZH = (navigator.language || '').toLowerCase().startsWith('zh')
  const text = {
    title: ZH ? '定时任务' : 'Scheduled tasks',
    name: ZH ? '名称' : 'Name',
    prompt: ZH ? '要发送的内容' : 'Prompt to send',
    kind: ZH ? '频率' : 'Repeat',
    every: ZH ? '每隔' : 'Every',
    cron: 'Cron',
    at: ZH ? '指定时间' : 'At',
    create: ZH ? '新建' : 'Create',
    empty: ZH ? '还没有定时任务' : 'No scheduled tasks yet',
    loading: ZH ? '加载中…' : 'Loading…',
    failed: ZH ? '操作失败' : 'Failed',
    created: ZH ? '已创建' : 'Created',
    deleted: ZH ? '已删除' : 'Deleted',
  }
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
  let panel = null
  let list = null
  let status = null
  let nameInput = null
  let promptInput = null
  let kindSelect = null
  let whenInput = null

  const triggerText = (trigger) => {
    if (!trigger || typeof trigger !== 'object') return ''
    if (trigger.type === 'every') return (ZH ? '每隔 ' : 'every ') + (trigger.every ?? '')
    if (trigger.type === 'cron') return 'cron ' + (trigger.cron ?? '')
    if (trigger.type === 'at') return (ZH ? '在 ' : 'at ') + (trigger.at ?? '')
    if (trigger.type === 'event') return 'event ' + (trigger.event ?? '')
    return JSON.stringify(trigger)
  }
  const timeText = (ms) => {
    if (!Number.isFinite(ms)) return ''
    try { return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms) } catch { return '' }
  }

  function render(tasks) {
    if (!list) return
    list.replaceChildren()
    if (tasks.length === 0) {
      const empty = document.createElement('div')
      empty.textContent = text.empty
      empty.style.cssText = 'padding:10px;opacity:.6'
      list.append(empty)
      return
    }
    for (const task of tasks) {
      const row = document.createElement('div')
      row.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.15)'
      const copy = document.createElement('div')
      copy.style.cssText = 'flex:1;min-width:180px'
      const title = document.createElement('div')
      title.textContent = task.name ?? task.id ?? ''
      const hint = document.createElement('div')
      hint.style.cssText = 'font-size:11px;opacity:.6;margin-top:2px'
      const action = task.action?.type === 'prompt' ? (task.action.prompt ?? '') : (task.action?.type ?? '')
      hint.textContent = [
        triggerText(task.trigger),
        task.status,
        task.nextDueAt ? timeText(task.nextDueAt) : '',
        task.lastOutcome ? task.lastOutcome : '',
        action.slice(0, 80),
      ].filter(Boolean).join(' · ')
      title.title = action
      copy.append(title, hint)
      row.append(copy)

      const mk = (label, endpoint, payload, confirm) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = label
        button.style.cssText = 'background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:2px 7px;cursor:pointer;font-size:11px'
        button.onclick = async () => {
          if (confirm && button.dataset.armed !== '1') {
            button.dataset.armed = '1'
            button.textContent = ZH ? '确认' : 'Confirm'
            setTimeout(() => { if (button.isConnected) { button.dataset.armed = ''; button.textContent = label } }, 3000)
            return
          }
          button.disabled = true
          try {
            const answer = await callBot(endpoint, payload)
            if (answer?.ok !== true) status.textContent = answer?.error?.message ?? text.failed
            else if (endpoint === 'automation-delete') status.textContent = text.deleted
            await load()
          } catch { status.textContent = text.failed }
          button.disabled = false
        }
        return button
      }
      if (task.status === 'paused') row.append(mk(ZH ? '恢复' : 'Resume', 'automation-action', { id: task.id, action: 'resume' }))
      else if (task.status === 'active') row.append(mk(ZH ? '暂停' : 'Pause', 'automation-action', { id: task.id, action: 'pause' }))
      if (task.status !== 'done') row.append(mk(ZH ? '立即运行' : 'Run', 'automation-action', { id: task.id, action: 'run' }))
      row.append(mk(ZH ? '删除' : 'Delete', 'automation-delete', { id: task.id }, true))
      list.append(row)
    }
  }

  async function load() {
    if (!list) return
    const emptyTask = list.querySelector('[data-ocbot-automation-loading]')
    if (emptyTask) emptyTask.textContent = text.loading
    try {
      const answer = await callBot('automation-list', { sessionId: currentSession() })
      if (answer?.ok !== true) { status.textContent = answer?.error?.message ?? text.failed; return }
      render(answer.value.automations ?? [])
    } catch { status.textContent = text.failed }
  }

  function build() {
    const box = document.createElement('div')
    box.setAttribute('data-ocbot-automations', '')
    box.style.cssText = [
      'position:fixed', 'left:0', 'right:0', 'bottom:0', 'height:38vh', 'display:none',
      'background:#0f1115', 'color:#d7dae0', 'border-top:1px solid rgba(128,128,128,.3)',
      'z-index:2147483000', 'font:12px/1.5 -apple-system,system-ui,sans-serif',
      'box-shadow:0 -8px 24px rgba(0,0,0,.35)',
    ].join(';')
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2)'
    const title = document.createElement('span')
    title.textContent = text.title
    title.style.cssText = 'flex:1;opacity:.8'
    status = document.createElement('span')
    status.style.cssText = 'font-size:11px;opacity:.6;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = '×'
    close.style.cssText = 'background:transparent;border:0;color:inherit;font-size:16px;cursor:pointer;padding:0 4px'
    close.onclick = () => { box.style.display = 'none' }
    head.append(title, status, close)

    list = document.createElement('div')
    list.style.cssText = 'flex:1;overflow:auto'
    const loading = document.createElement('div')
    loading.setAttribute('data-ocbot-automation-loading', '')
    loading.textContent = text.loading
    loading.style.cssText = 'padding:10px;opacity:.6'
    list.append(loading)

    const form = document.createElement('div')
    form.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 10px;border-top:1px solid rgba(128,128,128,.2)'
    const inputStyle = 'background:transparent;border:1px solid rgba(128,128,128,.3);border-radius:6px;padding:4px 8px;color:inherit;font:inherit'
    nameInput = document.createElement('input')
    nameInput.type = 'text'
    nameInput.placeholder = text.name
    nameInput.style.cssText = inputStyle + ';width:120px'
    promptInput = document.createElement('input')
    promptInput.type = 'text'
    promptInput.placeholder = text.prompt
    promptInput.style.cssText = inputStyle + ';flex:1;min-width:160px'
    kindSelect = document.createElement('select')
    kindSelect.style.cssText = inputStyle
    for (const [value, label] of [['every', text.every], ['cron', text.cron], ['at', text.at]]) {
      const option = document.createElement('option')
      option.value = value
      option.textContent = label
      kindSelect.append(option)
    }
    whenInput = document.createElement('input')
    whenInput.type = 'text'
    whenInput.value = '1 hour'
    whenInput.style.cssText = inputStyle + ';width:130px'
    kindSelect.onchange = () => {
      if (kindSelect.value === 'every') { whenInput.value = '1 hour'; whenInput.placeholder = '1 hour' }
      else if (kindSelect.value === 'cron') { whenInput.value = '0 9 * * *'; whenInput.placeholder = '0 9 * * *' }
      else { whenInput.value = 'in 10 minutes'; whenInput.placeholder = '2026-12-20T09:00' }
    }
    const createButton = document.createElement('button')
    createButton.type = 'button'
    createButton.textContent = text.create
    createButton.style.cssText = 'background:transparent;border:1px solid rgba(128,128,128,.35);color:inherit;border-radius:6px;padding:4px 10px;cursor:pointer'
    createButton.onclick = async () => {
      const name = nameInput.value.trim()
      const prompt = promptInput.value.trim()
      const when = whenInput.value.trim()
      if (name === '' || prompt === '') { status.textContent = text.failed; return }
      const payload = { name, prompt, sessionId: currentSession() }
      if (kindSelect.value === 'cron') payload.kind = 'cron'
      else if (kindSelect.value === 'at') payload.kind = 'at'
      else payload.kind = 'every'
      if (payload.kind === 'cron') payload.expression = when
      else if (payload.kind === 'at') payload.at = when
      else payload.every = when
      createButton.disabled = true
      try {
        const answer = await callBot('automation-create', payload)
        if (answer?.ok === true) {
          nameInput.value = ''
          promptInput.value = ''
          status.textContent = text.created
          await load()
        } else status.textContent = answer?.error?.message ?? text.failed
      } catch { status.textContent = text.failed }
      createButton.disabled = false
    }
    form.append(nameInput, promptInput, kindSelect, whenInput, createButton)

    const body = document.createElement('div')
    body.style.cssText = 'display:flex;flex-direction:column;height:calc(38vh - 38px)'
    body.append(list, form)
    box.append(head, body)
    document.body.append(box)
    return box
  }

  function setOpen(next) {
    if (next) {
      for (const other of document.querySelectorAll('[data-ocbot-terminal],[data-ocbot-changes],[data-ocbot-commands]')) other.style.display = 'none'
    }
    if (!panel) panel = build()
    panel.style.display = next ? 'block' : 'none'
    if (next) void load()
  }

  const start = () => {
    const toggle = globalThis.__ocbotToolbar.add('automation', '◷', text.title, () => {
      const open = panel !== null && panel.style.display !== 'none'
      setOpen(!open)
    })
    toggle.setAttribute('data-ocbot-automations-toggle', '')
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} catch { /* automation drawer is optional */ }
